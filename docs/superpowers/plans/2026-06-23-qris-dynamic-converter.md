# Static QRIS → Dynamic QRIS Converter — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a React app that converts Static QRIS to Dynamic QRIS (image upload + text paste, validate, set amount, get new QR).

**Architecture:** Single-page state machine (input → amount → result) with a `qris.ts` lib handling all TLV parsing/validation/patching/CRC logic. Neubrutalism CSS with zero framework dependencies — just bold borders, heavy shadows, high-contrast colors.

**Tech Stack:** React 19, TypeScript, Vite, `jsqr` (image decode), `qrcode` (output generation)

## Global Constraints

- All processing client-side — no server calls
- No routing library — state machine in `App.tsx` via `useState`
- No CSS framework — plain CSS with custom properties
- `verbatimModuleSyntax: true` in tsconfig — use `import type` for type-only imports
- `noUnusedLocals: true` / `noUnusedParameters: true` in tsconfig — no dead code
- CRC algorithm: CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF)

---

### Task 1: Install Dependencies

**Files:**
- Modify: `package.json` (via npm install)

- [ ] **Step 1: Install jsqr and qrcode**

```bash
cd /home/stevennius/Labs/dynamic-qris-generator
npm install jsqr qrcode
npm install -D @types/qrcode
```

Expected: packages added to `package.json` and `node_modules`.

- [ ] **Step 2: Verify build still works**

```bash
npx tsc -b --noEmit
```

Expected: no errors. (May show existing errors from the template App.tsx — that's fine, we'll replace it.)

---

### Task 2: Create `src/lib/qris.ts` — Core QRIS Library

**Files:**
- Create: `src/lib/qris.ts`

**Interfaces:**
- Produces: `parseQRIS(payload: string): ParsedQRIS`, `validateStaticQRIS(parsed: ParsedQRIS): ValidationResult`, `patchToDynamic(parsed: ParsedQRIS, amount: number): string`, `crc16(data: string): string`, `decodeQRImage(file: File): Promise<string>`

- [ ] **Step 1: Write the file**

```ts
// src/lib/qris.ts

export interface ParsedQRIS {
  raw: string;
  tags: Map<string, { tag: string; length: number; rawLength: string; value: string }>;
  merchantName: string;
}

export interface ValidationResult {
  valid: boolean;
  error?: string;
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

/**
 * Parse a raw EMVCo QR string into structured tag map.
 * Supports LL (2-digit) and LLL (4-digit with leading zero) length encoding.
 */
export function parseQRIS(payload: string): ParsedQRIS {
  const tags = new Map<string, { tag: string; length: number; rawLength: string; value: string }>();
  let i = 0;

  while (i < payload.length) {
    const tag = payload.slice(i, i + 2);
    i += 2;

    let lengthStr: string;
    let length: number;

    // For merchant account templates (26-51) and additional data (62),
    // lengths may be 3-digit. Check first char of length.
    if (i + 2 <= payload.length && payload[i] === "0") {
      // 3-digit length (e.g. "016" = 16 bytes)
      lengthStr = payload.slice(i, i + 3);
      length = parseInt(lengthStr, 10);
      i += 3;
    } else {
      lengthStr = payload.slice(i, i + 2);
      length = parseInt(lengthStr, 10);
      i += 2;
    }

    const value = payload.slice(i, i + length);
    i += length;

    tags.set(tag, { tag, length, rawLength: lengthStr, value });
  }

  // Extract merchant name (tag 59)
  const merchantTag = tags.get("59");
  const merchantName = merchantTag ? merchantTag.value : "Unknown Merchant";

  return { raw: payload, tags, merchantName };
}

/**
 * Validate that the parsed QRIS is a valid static QRIS ready for conversion.
 */
export function validateStaticQRIS(parsed: ParsedQRIS): ValidationResult {
  const { tags, raw } = parsed;

  // Must start with 000201 (tag 00 = "01", tag 01 present)
  if (!raw.startsWith("000201")) {
    return { valid: false, error: "Not a valid QRIS code — must start with 000201" };
  }

  // Check tag 00 = "01"
  const tag00 = tags.get("00");
  if (!tag00 || tag00.value !== "01") {
    return { valid: false, error: "Invalid Payload Format Indicator" };
  }

  // Check tag 01 exists
  const tag01 = tags.get("01");
  if (!tag01) {
    return { valid: false, error: "Missing Point of Initiation Method (tag 01)" };
  }

  // For static → dynamic conversion, tag 01 must be "11" (static)
  if (tag01.value !== "11") {
    if (tag01.value === "12") {
      return { valid: false, error: "This QRIS is already dynamic (Point of Initiation is already 12)" };
    }
    return { valid: false, error: `Invalid Point of Initiation Method: ${tag01.value}` };
  }

  // Check CRC (tag 63)
  const tag63 = tags.get("63");
  if (!tag63) {
    return { valid: false, error: "Missing CRC (tag 63)" };
  }

  // Validate CRC: compute over everything before the CRC value itself
  const crcIndex = raw.lastIndexOf("6304");
  if (crcIndex === -1) {
    return { valid: false, error: "Invalid CRC format" };
  }
  const dataForCrc = raw.slice(0, crcIndex + 4); // includes "6304"
  const expectedCrc = crc16(dataForCrc);
  if (tag63.value !== expectedCrc) {
    return { valid: false, error: "QRIS data integrity check failed (CRC mismatch)" };
  }

  // Check tag 54 (amount) absent — static QRIS should not have amount
  if (tags.has("54")) {
    return { valid: false, error: "This QRIS already has an amount set" };
  }

  // Verify merchant account template exists (tag 26-51)
  const hasMerchantAccount = Array.from(tags.keys()).some(
    (t) => parseInt(t, 10) >= 26 && parseInt(t, 10) <= 51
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

  // Rebuild the string piece by piece
  const tagOrder = Array.from(parsed.tags.keys());
  let result = "";
  let amountInserted = false;

  for (const tag of tagOrder) {
    if (tag === "63") {
      // Skip — we'll append it last with new CRC
      continue;
    }

    if (tag === "01") {
      // Patch to dynamic
      const length = "02";
      result += "01" + length + "12";
      continue;
    }

    const entry = parsed.tags.get(tag)!;

    // Insert amount (tag 54) right after currency (tag 53)
    if (tag === "53" && !amountInserted) {
      const amountLen = String(amountStr.length).padStart(2, "0");
      result += "53" + entry.length + entry.value;
      result += "54" + amountLen + amountStr;
      amountInserted = true;
      continue;
    }

    // Handle cases where tag 53 doesn't exist — insert after tag 52
    if (tag === "52" && !amountInserted && !parsed.tags.has("53")) {
      const amountLen = String(amountStr.length).padStart(2, "0");
      result += "52" + entry.length + entry.value;
      result += "54" + amountLen + amountStr;
      amountInserted = true;
      continue;
    }

    result += tag + entry.rawLength + entry.value;
  }

  // If we never inserted amount (no 53 or 52), insert before 58
  if (!amountInserted) {
    const amountLen = String(amountStr.length).padStart(2, "0");
    result += "54" + amountLen + amountStr;
  }

  // Calculate new CRC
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

  // Use a reasonable canvas size — if image is too small, scale up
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
```

- [ ] **Step 2: Verify TypeScript compilation**

```bash
cd /home/stevennius/Labs/dynamic-qris-generator && npx tsc -b --noEmit 2>&1 | head -30
```

Expected: no errors from `qris.ts`.

---

### Task 3: Create `src/index.css` — Global Neubrutalism Styles

**Files:**
- Overwrite: `src/index.css` (replace Vite template defaults)

- [ ] **Step 1: Write the file**

```css
/* ============================
   Neubrutalism Design System
   ============================ */

:root {
  --color-bg: #ffffff;
  --color-text: #000000;
  --color-accent: #ffd803;
  --color-accent-hover: #e6c202;
  --color-secondary: #3d7eff;
  --color-secondary-hover: #2a6ae6;
  --color-error-bg: #ff6b6b;
  --color-success: #00c853;
  --border-width: 3px;
  --shadow: 5px 5px 0px #000;
  --shadow-active: 2px 2px 0px #000;
  --font-sans: 'Inter', system-ui, -apple-system, sans-serif;
  --font-mono: 'JetBrains Mono', 'Fira Code', monospace;

  font-family: var(--font-sans);
  color: var(--color-text);
  background: var(--color-bg);
  line-height: 1.5;
}

*,
*::before,
*::after {
  box-sizing: border-box;
}

body {
  margin: 0;
  padding: 0;
  min-height: 100vh;
  background: #f0f0f0;
}

#root {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 40px 16px;
}

/* ---------- Typography ---------- */

h1, h2, h3, h4 {
  font-family: var(--font-sans);
  font-weight: 800;
  color: var(--color-text);
  margin: 0;
}

h1 {
  font-size: 2rem;
  text-transform: uppercase;
  letter-spacing: -0.5px;
}

p {
  margin: 0;
  color: var(--color-text);
}

/* ---------- Card ---------- */

.card {
  background: var(--color-bg);
  border: var(--border-width) solid #000;
  box-shadow: var(--shadow);
  padding: 24px;
  width: 100%;
  max-width: 520px;
}

.card-header {
  font-size: 1.25rem;
  font-weight: 800;
  margin-bottom: 16px;
  text-transform: uppercase;
}

/* ---------- Buttons ---------- */

.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 12px 24px;
  font-family: var(--font-sans);
  font-size: 1rem;
  font-weight: 700;
  border: var(--border-width) solid #000;
  box-shadow: var(--shadow);
  cursor: pointer;
  transition: all 0.05s ease;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  background: var(--color-bg);
  color: var(--color-text);
  min-height: 48px;
}

.btn:active {
  box-shadow: var(--shadow-active);
  transform: translate(3px, 3px);
}

.btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
  transform: none;
  box-shadow: var(--shadow);
}

.btn-primary {
  background: var(--color-accent);
  color: #000;
}

.btn-primary:hover:not(:disabled) {
  background: var(--color-accent-hover);
}

.btn-secondary {
  background: var(--color-secondary);
  color: #fff;
}

.btn-secondary:hover:not(:disabled) {
  background: var(--color-secondary-hover);
}

.btn-full {
  width: 100%;
}

/* ---------- Inputs ---------- */

.input {
  width: 100%;
  padding: 12px 16px;
  font-family: var(--font-sans);
  font-size: 1rem;
  border: var(--border-width) solid #000;
  box-shadow: var(--shadow);
  background: var(--color-bg);
  color: var(--color-text);
  outline: none;
  transition: box-shadow 0.05s ease;
}

.input:focus {
  box-shadow: var(--shadow-active);
  transform: translate(2px, 2px);
}

.input-mono {
  font-family: var(--font-mono);
  font-size: 0.875rem;
  resize: vertical;
  min-height: 120px;
}

.textarea {
  width: 100%;
  padding: 12px 16px;
  font-family: var(--font-mono);
  font-size: 0.75rem;
  line-height: 1.4;
  border: var(--border-width) solid #000;
  box-shadow: var(--shadow);
  background: var(--color-bg);
  color: var(--color-text);
  outline: none;
  resize: vertical;
  min-height: 100px;
}

.textarea:focus {
  box-shadow: var(--shadow-active);
  transform: translate(2px, 2px);
}

/* ---------- Tabs ---------- */

.tabs {
  display: flex;
  border: var(--border-width) solid #000;
  margin-bottom: 16px;
}

.tab {
  flex: 1;
  padding: 10px 16px;
  font-family: var(--font-sans);
  font-size: 0.875rem;
  font-weight: 700;
  border: none;
  background: var(--color-bg);
  color: var(--color-text);
  cursor: pointer;
  text-transform: uppercase;
  transition: none;
}

.tab:not(:last-child) {
  border-right: var(--border-width) solid #000;
}

.tab.active {
  background: var(--color-accent);
}

.tab:hover:not(.active) {
  background: #f5f5f5;
}

/* ---------- Utility ---------- */

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.text-mono {
  font-family: var(--font-mono);
  font-size: 0.75rem;
  word-break: break-all;
}
```

---

### Task 4: Create `StepIndicator` Component

**Files:**
- Create: `src/components/StepIndicator.tsx`
- Create: `src/components/StepIndicator.css`

- [ ] **Step 1: Write StepIndicator.css**

```css
.steps {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0;
  margin-bottom: 24px;
  width: 100%;
  max-width: 520px;
}

.step-item {
  display: flex;
  align-items: center;
  gap: 8px;
}

.step-number {
  width: 36px;
  height: 36px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-family: var(--font-sans);
  font-weight: 800;
  font-size: 0.875rem;
  border: 3px solid #000;
  box-shadow: 3px 3px 0px #000;
  background: var(--color-bg);
  color: var(--color-text);
  flex-shrink: 0;
}

.step-number.active {
  background: var(--color-accent);
}

.step-number.completed {
  background: var(--color-success);
  color: #fff;
}

.step-label {
  font-weight: 600;
  font-size: 0.75rem;
  text-transform: uppercase;
  white-space: nowrap;
}

.step-connector {
  width: 32px;
  height: 3px;
  background: #000;
  margin: 0 8px;
  flex-shrink: 0;
}

@media (max-width: 400px) {
  .step-label {
    display: none;
  }
  .step-connector {
    width: 16px;
    margin: 0 4px;
  }
}
```

- [ ] **Step 2: Write StepIndicator.tsx**

```tsx
import "./StepIndicator.css";

interface StepIndicatorProps {
  current: number; // 1-based
}

const STEPS = [
  { num: 1, label: "Input QRIS" },
  { num: 2, label: "Set Amount" },
  { num: 3, label: "Result" },
];

export default function StepIndicator({ current }: StepIndicatorProps) {
  return (
    <nav className="steps" aria-label="Progress">
      {STEPS.map((step, i) => (
        <div className="step-item" key={step.num}>
          <div
            className={`step-number ${
              current === step.num ? "active" : current > step.num ? "completed" : ""
            }`}
            aria-current={current === step.num ? "step" : undefined}
          >
            {current > step.num ? "✓" : step.num}
          </div>
          <span className="step-label">{step.label}</span>
          {i < STEPS.length - 1 && <div className="step-connector" />}
        </div>
      ))}
    </nav>
  );
}
```

---

### Task 5: Create `ErrorBanner` Component

**Files:**
- Create: `src/components/ErrorBanner.tsx`
- Create: `src/components/ErrorBanner.css`

- [ ] **Step 1: Write ErrorBanner.css**

```css
.error-banner {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 12px 16px;
  background: var(--color-error-bg);
  border: 3px solid #000;
  box-shadow: var(--shadow);
  margin-bottom: 16px;
}

.error-icon {
  font-size: 1.25rem;
  flex-shrink: 0;
  line-height: 1;
}

.error-message {
  flex: 1;
  font-weight: 600;
  font-size: 0.875rem;
  line-height: 1.4;
}

.error-dismiss {
  background: none;
  border: 2px solid #000;
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  font-weight: 700;
  font-size: 1rem;
  flex-shrink: 0;
  padding: 0;
  font-family: var(--font-sans);
  color: #000;
}
```

- [ ] **Step 2: Write ErrorBanner.tsx**

```tsx
import "./ErrorBanner.css";

interface ErrorBannerProps {
  message: string;
  onDismiss?: () => void;
}

export default function ErrorBanner({ message, onDismiss }: ErrorBannerProps) {
  return (
    <div className="error-banner" role="alert">
      <span className="error-icon" aria-hidden="true">⚠</span>
      <span className="error-message">{message}</span>
      {onDismiss && (
        <button className="error-dismiss" onClick={onDismiss} aria-label="Dismiss error">
          ✕
        </button>
      )}
    </div>
  );
}
```

---

### Task 6: Create `QRISInput` Component

**Files:**
- Create: `src/components/QRISInput.tsx`
- Create: `src/components/QRISInput.css`

**Interfaces:**
- Consumes: `parseQRIS`, `validateStaticQRIS`, `decodeQRImage` from `qris.ts`
- Produces: calls `onValid(payload: string)` with validated raw QRIS string

- [ ] **Step 1: Write QRISInput.css**

```css
.qris-input {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.drop-zone {
  border: 3px dashed #000;
  padding: 32px 16px;
  text-align: center;
  cursor: pointer;
  transition: background 0.1s;
  background: var(--color-bg);
}

.drop-zone:hover,
.drop-zone.dragover {
  background: var(--color-accent);
}

.drop-zone-text {
  font-weight: 700;
  font-size: 0.875rem;
  text-transform: uppercase;
  margin-top: 8px;
}

.file-name {
  font-family: var(--font-mono);
  font-size: 0.75rem;
  margin-top: 8px;
  word-break: break-all;
}

.paste-hint {
  font-weight: 600;
  font-size: 0.75rem;
  text-transform: uppercase;
  margin-bottom: 4px;
}
```

- [ ] **Step 2: Write QRISInput.tsx**

```tsx
import { useState, useRef, useCallback } from "react";
import { parseQRIS, validateStaticQRIS, decodeQRImage } from "../lib/qris";
import ErrorBanner from "./ErrorBanner";
import "./QRISInput.css";

interface QRISInputProps {
  onValid: (payload: string) => void;
}

type Tab = "scan" | "paste";

export default function QRISInput({ onValid }: QRISInputProps) {
  const [tab, setTab] = useState<Tab>("scan");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);
  const [textValue, setTextValue] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragCounter = useRef(0);
  const [isDragover, setIsDragover] = useState(false);

  const handleError = useCallback((err: unknown) => {
    if (err instanceof Error) {
      setError(err.message);
    } else {
      setError("An unexpected error occurred");
    }
  }, []);

  const processQRPayload = useCallback(
    (payload: string) => {
      const trimmed = payload.trim();
      let parsed;
      try {
        parsed = parseQRIS(trimmed);
      } catch {
        setError("Failed to parse QRIS payload — invalid format");
        return;
      }
      const validation = validateStaticQRIS(parsed);
      if (!validation.valid) {
        setError(validation.error!);
        return;
      }
      setError(null);
      onValid(trimmed);
    },
    [onValid]
  );

  const handleFile = useCallback(
    async (file: File) => {
      if (!file.type.startsWith("image/")) {
        setError("Please upload a valid image file");
        return;
      }
      setLoading(true);
      setError(null);
      setFileName(file.name);
      try {
        const data = await decodeQRImage(file);
        processQRPayload(data);
      } catch (err) {
        handleError(err);
      } finally {
        setLoading(false);
      }
    },
    [processQRPayload, handleError]
  );

  const handleFileInput = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) handleFile(file);
    },
    [handleFile]
  );

  const handlePasteSubmit = useCallback(() => {
    if (!textValue.trim()) {
      setError("Please paste a QRIS payload first");
      return;
    }
    processQRPayload(textValue);
  }, [textValue, processQRPayload]);

  // Drag and drop handlers
  const handleDragEnter = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounter.current++;
    if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
      setIsDragover(true);
    }
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounter.current--;
    if (dragCounter.current === 0) {
      setIsDragover(false);
    }
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setIsDragover(false);
      dragCounter.current = 0;
      const file = e.dataTransfer.files?.[0];
      if (file) handleFile(file);
    },
    [handleFile]
  );

  return (
    <div className="qris-input">
      <div className="tabs">
        <button
          className={`tab ${tab === "scan" ? "active" : ""}`}
          onClick={() => setTab("scan")}
        >
          Scan QR Image
        </button>
        <button
          className={`tab ${tab === "paste" ? "active" : ""}`}
          onClick={() => setTab("paste")}
        >
          Paste QRIS Text
        </button>
      </div>

      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

      {tab === "scan" ? (
        <>
          <div
            className={`drop-zone ${isDragover ? "dragover" : ""}`}
            onClick={() => fileInputRef.current?.click()}
            onDragEnter={handleDragEnter}
            onDragLeave={handleDragLeave}
            onDragOver={handleDragOver}
            onDrop={handleDrop}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") fileInputRef.current?.click();
            }}
          >
            {loading ? (
              <p className="drop-zone-text">Decoding QR code…</p>
            ) : (
              <>
                <span style={{ fontSize: "2rem" }} aria-hidden="true">📷</span>
                <p className="drop-zone-text">
                  {fileName ? "Tap to change image" : "Click or drop QR image here"}
                </p>
                {fileName && <p className="file-name">{fileName}</p>}
              </>
            )}
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="sr-only"
            onChange={handleFileInput}
          />
        </>
      ) : (
        <>
          <p className="paste-hint">Paste the raw QRIS payload string:</p>
          <textarea
            className="textarea"
            placeholder="00020101021229300012…"
            value={textValue}
            onChange={(e) => setTextValue(e.target.value)}
            rows={4}
          />
          <button
            className="btn btn-primary btn-full"
            onClick={handlePasteSubmit}
            disabled={!textValue.trim()}
          >
            Validate QRIS
          </button>
        </>
      )}
    </div>
  );
}
```

---

### Task 7: Create `AmountInput` Component

**Files:**
- Create: `src/components/AmountInput.tsx`
- Create: `src/components/AmountInput.css`

- [ ] **Step 1: Write AmountInput.css**

```css
.amount-input {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.amount-merchant {
  font-family: var(--font-mono);
  font-size: 0.75rem;
  padding: 8px 12px;
  background: #f5f5f5;
  border: 3px solid #000;
}

.amount-field {
  display: flex;
  align-items: center;
  gap: 0;
}

.amount-currency {
  padding: 12px 16px;
  font-weight: 800;
  font-size: 1.25rem;
  border: 3px solid #000;
  border-right: none;
  box-shadow: var(--shadow);
  background: #000;
  color: #fff;
  flex-shrink: 0;
}

.amount-input-field {
  flex: 1;
  padding: 12px 16px;
  font-family: var(--font-sans);
  font-size: 1.5rem;
  font-weight: 800;
  border: 3px solid #000;
  box-shadow: var(--shadow);
  background: var(--color-bg);
  color: var(--color-text);
  outline: none;
  min-width: 0;
}

.amount-input-field:focus {
  box-shadow: var(--shadow-active);
  transform: translate(2px, 2px);
}

.amount-actions {
  display: flex;
  gap: 12px;
}

.amount-actions .btn {
  flex: 1;
}
```

- [ ] **Step 2: Write AmountInput.tsx**

```tsx
import { useState, useCallback } from "react";
import { parseQRIS } from "../lib/qris";
import ErrorBanner from "./ErrorBanner";
import "./AmountInput.css";

interface AmountInputProps {
  payload: string;
  onBack: () => void;
  onGenerate: (amount: number) => void;
}

export default function AmountInput({ payload, onBack, onGenerate }: AmountInputProps) {
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | null>(null);

  const parsed = parseQRIS(payload);
  const merchantName = parsed.merchantName;

  const handleGenerate = useCallback(() => {
    const numeric = parseFloat(amount.replace(/,/g, "."));
    if (isNaN(numeric) || numeric <= 0) {
      setError("Amount must be greater than 0");
      return;
    }
    // Max 13 digits in cents format (e.g. 9999999999999 = Rp 99,999,999,999.99)
    const cents = Math.round(numeric * 100);
    if (String(cents).length > 13) {
      setError("Amount exceeds maximum allowed length");
      return;
    }
    setError(null);
    onGenerate(numeric);
  }, [amount, onGenerate]);

  return (
    <div className="amount-input">
      {merchantName && (
        <div className="amount-merchant">
          Merchant: <strong>{merchantName}</strong>
        </div>
      )}

      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

      <div className="amount-field">
        <span className="amount-currency">Rp</span>
        <input
          className="amount-input-field"
          type="text"
          inputMode="decimal"
          placeholder="0"
          value={amount}
          onChange={(e) => {
            // Allow digits, comma, and dot
            const v = e.target.value.replace(/[^\d,.]/g, "");
            setAmount(v);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") handleGenerate();
          }}
          autoFocus
        />
      </div>

      <div className="amount-actions">
        <button className="btn" onClick={onBack}>
          Back
        </button>
        <button
          className="btn btn-primary"
          onClick={handleGenerate}
          disabled={!amount.trim()}
        >
          Generate Dynamic QRIS
        </button>
      </div>
    </div>
  );
}
```

---

### Task 8: Create `QRISResult` Component

**Files:**
- Create: `src/components/QRISResult.tsx`
- Create: `src/components/QRISResult.css`

- [ ] **Step 1: Write QRISResult.css**

```css
.qris-result {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.qr-display {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 16px;
  border: 3px solid #000;
  box-shadow: var(--shadow);
  background: #fff;
}

.qr-display img {
  border: 2px solid #000;
  image-rendering: pixelated;
}

.result-text-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.result-text-label {
  font-weight: 700;
  font-size: 0.75rem;
  text-transform: uppercase;
}

.result-textarea {
  width: 100%;
  padding: 12px 16px;
  font-family: var(--font-mono);
  font-size: 0.75rem;
  line-height: 1.4;
  border: 3px solid #000;
  box-shadow: var(--shadow);
  background: var(--color-bg);
  color: var(--color-text);
  resize: vertical;
  min-height: 80px;
}

.result-actions {
  display: flex;
  gap: 12px;
}

.result-actions .btn {
  flex: 1;
}
```

- [ ] **Step 2: Write QRISResult.tsx**

```tsx
import { useEffect, useRef, useState } from "react";
import { parseQRIS, patchToDynamic } from "../lib/qris";
import ErrorBanner from "./ErrorBanner";
import "./QRISResult.css";

interface QRISResultProps {
  payload: string;
  amount: number;
  onReset: () => void;
}

export default function QRISResult({ payload, amount, onReset }: QRISResultProps) {
  const [dynamicPayload, setDynamicPayload] = useState("");
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const downloadLinkRef = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    try {
      const parsed = parseQRIS(payload);
      const result = patchToDynamic(parsed, amount);
      setDynamicPayload(result);
    } catch (err) {
      if (err instanceof Error) {
        setError(err.message);
      } else {
        setError("Failed to generate dynamic QRIS");
      }
    }
  }, [payload, amount]);

  // Generate QR code image from the dynamic payload
  useEffect(() => {
    if (!dynamicPayload) return;

    let cancelled = false;

    (async () => {
      try {
        const QRCode = (await import("qrcode")).default;
        const dataUrl = await QRCode.toDataURL(dynamicPayload, {
          width: 300,
          margin: 2,
          color: {
            dark: "#000000",
            light: "#ffffff",
          },
        });
        if (!cancelled) {
          setQrDataUrl(dataUrl);
        }
      } catch {
        if (!cancelled) {
          setError("Failed to generate QR code image");
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [dynamicPayload]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(dynamicPayload);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      const ta = document.querySelector(".result-textarea") as HTMLTextAreaElement;
      ta?.select();
    }
  };

  const handleDownload = () => {
    if (!qrDataUrl || !downloadLinkRef.current) return;
    const link = downloadLinkRef.current;
    link.href = qrDataUrl;
    link.download = `dynamic-qris-${Date.now()}.png`;
    link.click();
  };

  return (
    <div className="qris-result">
      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

      <div className="qr-display">
        {qrDataUrl ? (
          <img src={qrDataUrl} alt="Dynamic QRIS Code" width={300} height={300} />
        ) : (
          <div
            style={{
              width: 300,
              height: 300,
              border: "2px solid #000",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontWeight: 700,
              fontSize: "0.875rem",
            }}
          >
            Generating QR…
          </div>
        )}
        <button className="btn btn-secondary" onClick={handleDownload} disabled={!qrDataUrl}>
          Download QR Image
        </button>
      </div>

      <div className="result-text-section">
        <span className="result-text-label">Dynamic QRIS Payload:</span>
        <textarea className="result-textarea" readOnly value={dynamicPayload} rows={4} />
        <button className="btn btn-secondary" onClick={handleCopy}>
          {copied ? "Copied!" : "Copy Payload Text"}
        </button>
      </div>

      <div className="result-actions">
        <button className="btn btn-full" onClick={onReset}>
          Convert Another
        </button>
      </div>

      <a ref={downloadLinkRef} style={{ display: "none" }} />
    </div>
  );
}
```

---

### Task 9: Rewrite `src/App.tsx` — State Machine

**Files:**
- Overwrite: `src/App.tsx` (replace Vite template)
- Delete: `src/App.css` (no longer needed)
- Keep: `src/main.tsx` (already imports App + index.css)

- [ ] **Step 1: Write App.tsx**

```tsx
import { useState, useCallback } from "react";
import StepIndicator from "./components/StepIndicator";
import QRISInput from "./components/QRISInput";
import AmountInput from "./components/AmountInput";
import QRISResult from "./components/QRISResult";

type Step = "input" | "amount" | "result";

function App() {
  const [step, setStep] = useState<Step>("input");
  const [payload, setPayload] = useState("");
  const [amount, setAmount] = useState(0);

  const handleValidQRIS = useCallback((p: string) => {
    setPayload(p);
    setStep("amount");
  }, []);

  const handleGenerate = useCallback((a: number) => {
    setAmount(a);
    setStep("result");
  }, []);

  const handleReset = useCallback(() => {
    setStep("input");
    setPayload("");
    setAmount(0);
  }, []);

  const stepNumber = step === "input" ? 1 : step === "amount" ? 2 : 3;

  return (
    <>
      <header style={{ textAlign: "center", marginBottom: 24, maxWidth: 520 }}>
        <h1>QRIS Converter</h1>
        <p style={{ marginTop: 8, fontWeight: 600, fontSize: "0.875rem" }}>
          Static → Dynamic QRIS
        </p>
      </header>

      <StepIndicator current={stepNumber} />

      <div className="card">
        {step === "input" && <QRISInput onValid={handleValidQRIS} />}
        {step === "amount" && (
          <AmountInput
            payload={payload}
            onBack={() => setStep("input")}
            onGenerate={handleGenerate}
          />
        )}
        {step === "result" && (
          <QRISResult payload={payload} amount={amount} onReset={handleReset} />
        )}
      </div>
    </>
  );
}

export default App;
```

- [ ] **Step 2: Remove App.css**

```bash
rm /home/stevennius/Labs/dynamic-qris-generator/src/App.css
```

---

### Task 10: Update `index.html` Title

**Files:**
- Modify: `index.html`

- [ ] **Step 1: Update page title**

```bash
# Edit index.html: change <title> to "QRIS Converter — Static to Dynamic"
```

Use Edit tool:
Old: `<title>dynamic-qris-generator</title>`
New: `<title>QRIS Converter — Static → Dynamic</title>`

---

### Task 11: Full Integration Test

- [ ] **Step 1: Verify TypeScript compilation**

```bash
cd /home/stevennius/Labs/dynamic-qris-generator && npx tsc -b --noEmit 2>&1
```

Fix any type errors.

- [ ] **Step 2: Run dev server**

```bash
cd /home/stevennius/Labs/dynamic-qris-generator && npx vite --host 0.0.0.0
```

Open browser and verify the full flow:
1. See landing page with step indicator (Step 1 active)
2. "Paste QRIS Text" tab → enter a valid static QRIS payload → click Validate
3. Step 2 shows amount input with merchant name
4. Enter amount → Generate Dynamic QRIS
5. Step 3 shows QR image + payload text
6. Test "Convert Another" resets everything
7. Test error cases: invalid payload, CRC mismatch, already dynamic
8. Test image upload (if QR images available)
