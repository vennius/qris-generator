import { useEffect, useRef, useState } from "react";
import { parseQRIS, patchToDynamic } from "../lib/qris";
import ErrorBanner from "./ErrorBanner";
import "./QRISResult.css";

interface QRISResultProps {
  payload: string;
  amount: number;
  onChangeAmount: () => void;
  onReset: () => void;
}

export default function QRISResult({ payload, amount, onChangeAmount, onReset }: QRISResultProps) {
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

  useEffect(() => {
    if (!dynamicPayload) return;
    let cancelled = false;

    (async () => {
      try {
        const QRCode = (await import("qrcode")).default;
        const dataUrl = await QRCode.toDataURL(dynamicPayload, {
          width: 300,
          margin: 2,
          color: { dark: "#000000", light: "#ffffff" },
        });
        if (!cancelled) setQrDataUrl(dataUrl);
      } catch {
        if (!cancelled) setError("Failed to generate QR code image");
      }
    })();

    return () => { cancelled = true; };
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
    downloadLinkRef.current.href = qrDataUrl;
    downloadLinkRef.current.download = `dynamic-qris-${Date.now()}.png`;
    downloadLinkRef.current.click();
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
              width: 300, height: 300,
              border: "2px solid #000",
              display: "flex", alignItems: "center", justifyContent: "center",
              fontWeight: 700, fontSize: "0.875rem",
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
        <button className="btn btn-primary btn-full" onClick={onChangeAmount}>Change Amount</button>
        <button className="btn btn-full" onClick={onReset}>Convert Another</button>
      </div>

      <a ref={downloadLinkRef} style={{ display: "none" }} />
    </div>
  );
}
