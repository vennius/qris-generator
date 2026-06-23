import "./StepIndicator.css";

interface StepIndicatorProps {
  current: number;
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
