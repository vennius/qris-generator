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
      if (validation.warning) {
        console.warn(validation.warning);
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
        if (err instanceof Error) {
          setError(err.message);
        } else {
          setError("An unexpected error occurred");
        }
      } finally {
        setLoading(false);
      }
    },
    [processQRPayload]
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
    if (dragCounter.current === 0) setIsDragover(false);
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
