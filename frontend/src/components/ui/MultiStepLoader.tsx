import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { CheckCircle2, Loader2 } from "lucide-react";

const AGENT_STEPS = [
  {
    name: "IntakeVisionAgent",
    detail: "Extracting traits & blurring public preview",
  },
  {
    name: "Gemini Embedding 2",
    detail: "Indexing multimodal vector",
  },
  {
    name: "DetectiveMatcherAgent",
    detail: "Scoring spatial, time & semantic matches",
  },
  {
    name: "Notifications",
    detail: "Dispatching match alerts",
  },
];

interface MultiStepLoaderProps {
  active: boolean;
}

export const MultiStepLoader: React.FC<MultiStepLoaderProps> = ({ active }) => {
  const [currentStep, setCurrentStep] = useState(0);

  useEffect(() => {
    if (!active) {
      setCurrentStep(0);
      return;
    }
    const timer = window.setInterval(() => {
      setCurrentStep((prev) => (prev < AGENT_STEPS.length - 1 ? prev + 1 : prev));
    }, 650);
    return () => window.clearInterval(timer);
  }, [active]);

  return (
    <AnimatePresence>
      {active && (
        <motion.div
          className="loader-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          role="status"
          aria-live="polite"
          aria-label="Multi-agent pipeline progress"
        >
          <motion.div
            className="loader-card"
            initial={{ scale: 0.96, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.96, opacity: 0 }}
          >
            <p className="sidebar-section-label" style={{ marginBottom: "10px" }}>
              Running ADK Pipeline
            </p>
            <div className="stack-sm">
              {AGENT_STEPS.map((step, idx) => {
                const done = idx < currentStep;
                const running = idx === currentStep;
                return (
                  <div
                    key={step.name}
                    className={`loader-step ${done ? "done" : running ? "running" : ""}`}
                  >
                    <span className="loader-icon" aria-hidden="true">
                      {done ? (
                        <CheckCircle2 size={16} strokeWidth={1.75} color="var(--accent-teal)" />
                      ) : running ? (
                        <Loader2 size={16} strokeWidth={1.75} className="spin" />
                      ) : (
                        <span className="loader-dot" />
                      )}
                    </span>
                    <div>
                      <div style={{ fontSize: "13px", fontWeight: 600 }}>{step.name}</div>
                      <div style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                        {step.detail}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
