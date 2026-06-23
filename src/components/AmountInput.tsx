import { useState, useCallback, useEffect } from "react";
import { parseQRIS } from "../lib/qris";
import ErrorBanner from "./ErrorBanner";
import "./AmountInput.css";

interface AmountInputProps {
  payload: string;
  initialAmount?: number;
  onBack: () => void;
  onGenerate: (amount: number) => void;
}

export default function AmountInput({ payload, initialAmount, onBack, onGenerate }: AmountInputProps) {
  const [amount, setAmount] = useState(initialAmount ? String(initialAmount) : "");
  const [error, setError] = useState<string | null>(null);
  const [merchant, setMerchant] = useState("");

  useEffect(() => {
    const parsed = parseQRIS(payload);
    setMerchant(parsed.merchantName);
  }, [payload]);

  const handleGenerate = useCallback(() => {
    // Remove thousand separators and normalize decimal
    const normalized = amount.replace(/\./g, "").replace(",", ".");
    const numeric = parseFloat(normalized);
    if (isNaN(numeric) || numeric <= 0) {
      setError("Amount must be greater than 0");
      return;
    }
    if (String(Math.round(numeric)).length > 13) {
      setError("Amount exceeds maximum allowed length");
      return;
    }
    setError(null);
    onGenerate(numeric);
  }, [amount, onGenerate]);

  return (
    <div className="amount-input">
      {merchant && (
        <div className="amount-merchant">
          Merchant: <strong>{merchant}</strong>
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
        <button className="btn" onClick={onBack}>Back</button>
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
