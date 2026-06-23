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
            initialAmount={amount || undefined}
            onBack={() => setStep("input")}
            onGenerate={handleGenerate}
          />
        )}
        {step === "result" && (
          <QRISResult
            payload={payload}
            amount={amount}
            onChangeAmount={() => setStep("amount")}
            onReset={handleReset}
          />
        )}
      </div>
    </>
  );
}

export default App;
