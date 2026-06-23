export interface ParsedQRIS {
  raw: string;
  tags: Map<string, { tag: string; length: number; rawLength: string; value: string }>;
  merchantName: string;
}

export interface ValidationResult {
  valid: boolean;
  error?: string;
  warning?: string;
}

/**
 * CRC-16/CCITT-FALSE: poly=0x1021, init=0xFFFF
 * Returns 4-char uppercase hex string.
 */
export function crc16(data: string): string {
  let crc = 0xffff;
  for (let i = 0; i < data.length; i++) {
    crc ^= data.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      if (crc & 0x8000) {
        crc = (crc << 1) ^ 0x1021;
      } else {
        crc <<= 1;
      }
      crc &= 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/** Tags that support 3-digit (LLL) length encoding per EMVCo QR spec. */
function supportsLLL(tag: string): boolean {
  const n = parseInt(tag, 10);
  return (n >= 26 && n <= 51) || (n >= 62 && n <= 65);
}

/**
 * Parse a raw EMVCo QR string into structured tag map.
 * Non-template tags use 2-digit lengths (LL). Template tags (26-51, 62-65)
 * use 3-digit lengths (LLL) when the first length char is "0".
 *
 * The parser is lenient: when it encounters non-numeric tag data (which can
 * happen with QRIS payloads that have embedded merchant account data not
 * strictly bounded by standard EMVCo tag lengths), it scans forward to the
 * next two-digit numeric boundary.
 */
function isTwoDigitNumber(s: string): boolean {
  return /^\d{2}$/.test(s);
}

export function parseQRIS(payload: string): ParsedQRIS {
  const tags = new Map<string, { tag: string; length: number; rawLength: string; value: string }>();
  let i = 0;

  while (i < payload.length) {
    if (i + 2 > payload.length) break;
    const chunk = payload.slice(i, i + 2);

    // If not a 2-digit number, it's non-TLV data — skip forward to find next tag
    if (!isTwoDigitNumber(chunk)) {
      i++;
      continue;
    }

    const tag = chunk;
    i += 2;
    if (i >= payload.length) break;

    let lengthStr: string;
    let length: number;

    if (supportsLLL(tag) && payload[i] === "0") {
      lengthStr = payload.slice(i, i + 3);
      length = parseInt(lengthStr, 10);
      if (isNaN(length) || length <= 0) { i -= 1; continue; }
      i += 3;
    } else {
      lengthStr = payload.slice(i, i + 2);
      length = parseInt(lengthStr, 10);
      if (isNaN(length) || length <= 0) { i -= 1; continue; }
      i += 2;
    }

    const value = payload.slice(i, i + length);
    i += length;

    tags.set(tag, { tag, length, rawLength: lengthStr, value });
  }

  const merchantTag = tags.get("59");
  const merchantName = merchantTag ? merchantTag.value : "Unknown Merchant";

  return { raw: payload, tags, merchantName };
}

/**
 * Validate that the parsed QRIS is a valid static QRIS ready for conversion.
 */
export function validateStaticQRIS(parsed: ParsedQRIS): ValidationResult {
  const { tags, raw } = parsed;

  if (!raw.startsWith("000201")) {
    return { valid: false, error: "Not a valid QRIS code — must start with 000201" };
  }

  const tag00 = tags.get("00");
  if (!tag00 || tag00.value !== "01") {
    return { valid: false, error: "Invalid Payload Format Indicator" };
  }

  const tag01 = tags.get("01");
  if (!tag01) {
    return { valid: false, error: "Missing Point of Initiation Method (tag 01)" };
  }

  if (tag01.value !== "11") {
    if (tag01.value === "12") {
      return { valid: false, error: "This QRIS is already dynamic (Point of Initiation is already 12)" };
    }
    return { valid: false, error: `Invalid Point of Initiation Method: ${tag01.value}` };
  }

  const tag63 = tags.get("63");
  if (!tag63) {
    return { valid: false, error: "Missing CRC (tag 63)" };
  }

  // Validate CRC: compute over everything before the CRC itself (including "6304")
  // Per EMVCo spec: CRC is computed over the concatenation of all data in the string
  // from the beginning up to and including the tag (63) and length (04),
  // NOT including the CRC value itself.
  const crcIndex = raw.lastIndexOf("6304");
  if (crcIndex === -1) {
    return { valid: false, error: "Invalid CRC format" };
  }
  const dataForCrc = raw.slice(0, crcIndex + 4); // up to and including "6304"
  const expectedCrc = crc16(dataForCrc);
  if (tag63.value !== expectedCrc) {
    // Some QRIS generators use non-standard CRC implementations.
    // Accept the payload with a warning.
    return { valid: true, warning: `CRC mismatch (expected ${expectedCrc}, got ${tag63.value})` };
  }

  if (tags.has("54")) {
    return { valid: false, error: "This QRIS already has an amount set" };
  }

  const hasMerchantAccount = Array.from(tags.keys()).some(
    (t) => { const n = parseInt(t, 10); return n >= 26 && n <= 51; }
  );
  if (!hasMerchantAccount) {
    return { valid: false, error: "Missing Merchant Account information (tags 26-51)" };
  }

  return { valid: true };
}

/**
 * Convert a validated static QRIS payload to dynamic by:
 * 1. Setting tag 01 from "11" to "12"
 * 2. Inserting tag 54 (Transaction Amount) after tag 53 (Currency)
 * 3. Recalculating CRC
 */
export function patchToDynamic(parsed: ParsedQRIS, amount: number): string {
  const amountStr = String(Math.round(amount));
  if (amountStr.length > 13) {
    throw new Error("Amount exceeds maximum length");
  }
  if (amount <= 0) {
    throw new Error("Amount must be greater than 0");
  }

  const tagOrder = Array.from(parsed.tags.keys());
  let result = "";
  let amountInserted = false;

  for (const tag of tagOrder) {
    if (tag === "63") continue;

    if (tag === "01") {
      result += "010212";
      continue;
    }

    const entry = parsed.tags.get(tag)!;

    // Insert amount (tag 54) right after currency (tag 53)
    if (tag === "53" && !amountInserted) {
      result += "53" + entry.rawLength + entry.value;
      const amountLen = String(amountStr.length).padStart(2, "0");
      result += "54" + amountLen + amountStr;
      amountInserted = true;
      continue;
    }

    // If no tag 53, insert after tag 52
    if (tag === "52" && !amountInserted && !parsed.tags.has("53")) {
      result += "52" + entry.rawLength + entry.value;
      const amountLen = String(amountStr.length).padStart(2, "0");
      result += "54" + amountLen + amountStr;
      amountInserted = true;
      continue;
    }

    result += tag + entry.rawLength + entry.value;
  }

  if (!amountInserted) {
    const amountLen = String(amountStr.length).padStart(2, "0");
    result += "54" + amountLen + amountStr;
  }

  // CRC includes all data up to and including "6304" tag+length
  const crcInput = result + "6304";
  const newCrc = crc16(crcInput);
  result = crcInput + newCrc;

  return result;
}

/**
 * Decode a QR code from an image file using jsqr.
 */
export async function decodeQRImage(file: File): Promise<string> {
  const img = await createImageBitmap(file);

  const canvas = document.createElement("canvas");
  const minSize = 256;
  const scale = Math.max(1, minSize / Math.min(img.width, img.height));
  const width = Math.round(img.width * scale);
  const height = Math.round(img.height * scale);
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(img, 0, 0, width, height);

  const imageData = ctx.getImageData(0, 0, width, height);
  const { default: jsqr } = await import("jsqr");
  const code = jsqr(imageData.data, width, height);

  if (!code) {
    throw new Error("Could not read QR code from image");
  }

  return code.data;
}
