# Static QRIS → Dynamic QRIS Converter

**Date:** 2026-06-23
**Status:** Draft
**Stack:** React 19 + TypeScript + Vite

## Overview

A single-page React tool that converts Indonesian Static QRIS codes into Dynamic QRIS codes. Users upload a QR image OR paste the raw QRIS text payload. The app validates the QRIS structure, asks for a transaction amount, patches the payload to make it dynamic (set Point of Initiation Method to `12`, inject Transaction Amount), recalculates the CRC, and presents the result as both text and a downloadable QR image.

## Tech Stack

| Concern | Choice | Why |
|---------|--------|-----|
| UI Framework | React 19 + TypeScript | Project already set up |
| Build tool | Vite 8 | Already configured |
| QR decode (image) | `jsqr` | Pure JS, works in browser, no WASM |
| QR encode (generate) | `qrcode` package | Generates QR as canvas/data URL |
| Styling | Plain CSS (Neubrutalism) | No framework dependency |
| State management | React useState + useReducer | Simple step machine, no global state needed |

## Files & Component Tree

```
src/
├── main.tsx                 # Entry point
├── App.tsx                  # Step machine host + layout
├── index.css                # Global neubrutalism styles + resets
├── components/
│   ├── QRISInput.tsx        # Tabbed: upload image / paste text
│   ├── QRISInput.css
│   ├── AmountInput.tsx      # Amount entry with validation
│   ├── AmountInput.css
│   ├── QRISResult.tsx       # Output: text + generated QR image
│   ├── QRISResult.css
│   ├── StepIndicator.tsx    # "1 → 2 → 3" step bar
│   ├── StepIndicator.css
│   └── ErrorBanner.tsx      # Inline validation error
│   └── ErrorBanner.css
└── lib/
    └── qris.ts              # Core QRIS: parse, validate, patch, CRC
```

## QRIS Format (EMVCo Merchant Presented QR)

The QRIS payload is an EMVCo Merchant Presented QR string — a sequence of TLV (Tag-Length-Value) data objects.

### Key Tags

| Tag | Name | Length | Static Value | Dynamic Value |
|-----|------|--------|-------------|---------------|
| 00 | Payload Format Indicator | 2 | `01` | `01` |
| 01 | Point of Initiation Method | 2 | `11` | `12` |
| 26–51 | Merchant Account (ID `**`) | var | `**` is defined per standard (e.g. `29`=NICE, `24`=IVA, `21`=GPN) | same |
| 52 | Merchant Category Code | 4 | `0000`–`9999` | same |
| 53 | Transaction Currency | 3 | `360` (IDR) | `360` |
| 54 | Transaction Amount | var | — (absent in static) | populated |
| 58 | Country Code | 2 | `ID` | `ID` |
| 59 | Merchant Name | var | merchant legal name | same |
| 60 | Merchant City | var | city | same |
| 61 | Postal Code | var | optional | same |
| 62 | Additional Data | var | optional | same |
| 63 | CRC | 4 | 4-hex-char checksum | **recalculated** |

### Validation Rules

1. String starts with `000201` (tag 00 = `01`, tag 01 present)
2. All tags are valid length-encoded (LL or LLL format)
3. Merchant Account tag (26–51) contains a valid sub-format with PAN/GUI/NMID
4. Tag 63 CRC exists at the end and matches a CRC-16/CCITT-FALSE checksum over everything before `6304`
5. Tag 54 (amount) is absent for static, or validated format if present

### Patching Rules (Static → Dynamic)

1. Locate tag 01 — change value from `11` to `12`
2. Insert tag 54 (Transaction Amount) with formatted amount — position after tag 53 (Currency) or before tag 58 (Country)
3. Recalculate CRC (tag 63) over the entire new payload
4. Ensure no existing tag 54 (if present, replace it)

## State Machine (App.tsx)

```
INPUT → VALIDATE → [valid] → AMOUNT → PATCH → RESULT
                   [invalid] → show error, stay on INPUT
```
- `step: 'input' | 'amount' | 'result'`
- `qrisData: ParsedQRIS | null` — validated payload
- `error: string | null`
- `rawInput: string` — from upload or paste

## Component Details

### QRISInput
- Two tabs: "Scan QR Image" / "Paste QRIS Text"
- Image tab: hidden `<input type="file" accept="image/*">`, renders to `<canvas>`, runs `jsqr` to decode
- Text tab: `<textarea>` with monospace font, paste raw payload
- Common "Validate" button triggers `parseAndValidateQRIS()`
- On success: stores parsed data in parent, advances to amount step
- On error: renders `ErrorBanner` with specific message

### AmountInput
- Large numeric `<input>` with `Rp` prefix
- Validation: must be > 0, max 13 digits (EMVCo limit), numeric only
- "Generate Dynamic QRIS" button triggers patch
- Shows extracted merchant name from parsed data (to confirm it's the right QR)
- Goes back to input (edit) button

### QRISResult
- Left section: QR code rendered via `qrcode` (canvas → data URL → `<img>`) + "Download" button
- Right section: modified payload text in a `<textarea readonly>` + "Copy" button
- "Convert Another" button resets to input step

### StepIndicator
- `1. Input → 2. Amount → 3. Result`
- Each step rendered as a numbered badge, current step highlighted with yellow background
- Completed steps show a checkmark

### ErrorBanner
- Red background (`#FF6B6B`) with thick black border
- Icon + message text
- Dismissible (X button) that clears error state

## Neubrutalism Design Tokens

```css
--color-bg: #FFFFFF;
--color-text: #000000;
--color-accent: #FFD803;    /* bold yellow */
--color-secondary: #3D7EFF;  /* bold blue */
--color-error-bg: #FF6B6B;
--color-error-border: #000000;
--border-width: 3px;
--border-style: 3px solid #000;
--shadow: 5px 5px 0px #000;
--shadow-active: 2px 2px 0px #000;
--font-family: 'Inter', system-ui, -apple-system, sans-serif;
--font-mono: 'JetBrains Mono', 'Fira Code', monospace;
```

## Error Handling

| Scenario | Error Message |
|----------|---------------|
| Uploaded file is not an image | "Please upload a valid image file" |
| jsqr couldn't decode | "Could not read QR code from image" |
| Payload doesn't start with `000201` | "Not a valid QRIS code — must start with 000201" |
| CRC mismatch | "QRIS data integrity check failed (CRC mismatch)" |
| Tag 01 is not `11` | "This QRIS is not a static QRIS (Point of Initiation must be 11)" |
| Tag 54 already present with content | "This QRIS already has an amount set" |
| Amount > 13 digits | "Amount exceeds maximum length" |
| Amount ≤ 0 | "Amount must be greater than 0" |
| Invalid merchant account sub-format | "Invalid merchant account data in QRIS" |

## Edge Cases

- **Already dynamic QRIS** — detect and error: "This QRIS is already dynamic" (tag 01 = 12)
- **Already has amount** — detect and error or optionally replace
- **CRC valid but unknown tags** — warn but allow conversion (lenient parsing)
- **Image too small/blurry** — check canvas minimum dimensions (256×256 recommended)
- **Multiple QR codes in image** — decode only the first one found
- **Whitespace in pasted text** — trim before validation

## Non-Goals

- No server-side processing — everything in-browser
- No persistent storage, no history
- No authentication or user accounts
- No batch processing (one QR at a time)

## Implementation Order

1. Scaffold `qris.ts` lib — parse, validate, patch, CRC
2. Build `App.tsx` state machine shell
3. Build `StepIndicator` component
4. Build `ErrorBanner` component
5. Build `QRISInput` (image upload + text paste)
6. Build `AmountInput`
7. Build `QRISResult` (text + QR image)
8. Wire up `index.css` global neubrutalism styles
9. Install dependencies: `jsqr`, `qrcode`, `@types/qrcode`
10. Test full flow
