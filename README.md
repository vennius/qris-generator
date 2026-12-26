# QRIS Converter — Static → Dynamic

An in-browser tool that converts an Indonesian **Static QRIS** (EMVCo Merchant Presented QR) into a **Dynamic QRIS** with a fixed transaction amount.

Everything runs client-side — no server, no uploads, no storage.

## Preview

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/01-input.png" width="260" alt="Step 1: upload a QR image or paste QRIS text"><br><sub><b>1. Input</b> — scan or paste QRIS</sub></td>
    <td align="center"><img src="docs/screenshots/02-amount.png" width="260" alt="Step 2: enter transaction amount"><br><sub><b>2. Amount</b> — enter the amount in Rp</sub></td>
    <td align="center"><img src="docs/screenshots/03-result.png" width="260" alt="Step 3: generated dynamic QRIS with QR image and payload"><br><sub><b>3. Result</b> — QR image + payload to download/copy</sub></td>
  </tr>
</table>

## Features

- **Two input methods** — upload/drag-and-drop a QR image (decoded with `jsqr`) or paste the raw QRIS payload text.
- **Static QRIS validation** — checks payload format indicator (`000201`), Point of Initiation Method (`01` = `11`), Merchant Account tags (`26–51`), absence of tag `54`, and the CRC-16/CCITT-FALSE checksum (tag `63`).
- **Amount entry** — shows the extracted merchant name (tag `59`) and accepts Indonesian or decimal separators.
- **Dynamic payload generation** — sets tag `01` to `12`, inserts tag `54` (Transaction Amount) after currency (tag `53`), and recalculates the CRC.
- **Result output** — rendered QR image (300×300), downloadable PNG, and the patched payload text with copy-to-clipboard.
- **Plain CSS Neubrutalism UI** — no styling framework.

## Tech stack

| Concern | Choice |
|---------|--------|
| UI | React 19 + TypeScript |
| Build | Vite 8 |
| QR decoding | `jsqr` |
| QR generation | `qrcode` |
| Lint | ESLint |

## Getting started

```bash
npm install
npm run dev      # start dev server with HMR
npm run build    # type-check (tsc -b) and build to dist/
npm run preview  # preview the production build
npm run lint     # run ESLint
```

## How it works

The app is a 3-step flow (`input → amount → result`):

1. **Input** — upload a QR image or paste raw QRIS text. The payload is trimmed, parsed into a TLV tag map, and validated as a static QRIS. Invalid payloads show an inline error and stay on this step.
2. **Amount** — enter the transaction amount (Rp). Must be greater than 0 and at most 13 digits. The merchant name is displayed for confirmation.
3. **Result** — the payload is patched to dynamic, re-encoded as a QR image, and shown alongside the raw payload for download/copy.

### QRIS payload changes

| Tag | Name | Static | Dynamic |
|-----|------|--------|---------|
| `00` | Payload Format Indicator | `01` | `01` |
| `01` | Point of Initiation Method | `11` | `12` |
| `53` | Transaction Currency | `360` (IDR) | `360` |
| `54` | Transaction Amount | absent | inserted (integer IDR) |
| `59` | Merchant Name | merchant | unchanged |
| `63` | CRC | valid | recalculated |

> A CRC mismatch on input produces a warning (some generators use non-standard CRC implementations) rather than a hard failure.

## Project structure

```
src/
├── main.tsx                 # Entry point
├── App.tsx                  # Step machine host + layout
├── index.css                # Global neubrutalism styles
├── components/
│   ├── QRISInput.tsx        # Tabs: scan/drop image | paste text
│   ├── AmountInput.tsx      # Amount entry + validation
│   ├── QRISResult.tsx       # QR image + payload output
│   ├── StepIndicator.tsx    # 1 → 2 → 3 step bar
│   └── ErrorBanner.tsx      # Dismissible inline error
└── lib/
    └── qris.ts              # Parse, validate, patch, CRC, image decode
docs/
├── screenshots/             # App preview images used in this README
└── superpowers/             # Design spec and implementation plan
```

## Limitations

- One QR at a time; batch processing, history and accounts are out of scope.
- Requires the source QRIS to still be static (tag `01` = `11`) and to not already have an amount (tag `54`).
- QR decoding happens in the browser; low-resolution or blurry images may fail to decode.
