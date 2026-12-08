import React, { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";

interface EncryptedPinRevealProps {
  pin: string;
}

export const EncryptedPinReveal: React.FC<EncryptedPinRevealProps> = ({ pin }) => {
  const [displayPin, setDisplayPin] = useState("******");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let frame = 0;
    const totalFrames = 14;
    const timer = window.setInterval(() => {
      frame += 1;
      if (frame >= totalFrames) {
        setDisplayPin(pin);
        window.clearInterval(timer);
        return;
      }
      const lockedCount = Math.floor((frame / totalFrames) * pin.length);
      const next = pin
        .split("")
        .map((ch, i) => (i < lockedCount ? ch : String(Math.floor(Math.random() * 10))))
        .join("");
      setDisplayPin(next);
    }, 45);
    return () => window.clearInterval(timer);
  }, [pin]);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(pin);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard unavailable
    }
  }

  return (
    <div className="stack-sm">
      <div className="pin-box" aria-label={`One-time 6-digit recovery PIN ${pin}`}>
        {displayPin}
      </div>
      <button type="button" className="btn btn-outline" onClick={() => void handleCopy()}>
        {copied ? (
          <>
            <Check size={14} strokeWidth={1.75} color="var(--accent-teal)" aria-hidden="true" />
            Copied!
          </>
        ) : (
          <>
            <Copy size={14} strokeWidth={1.5} aria-hidden="true" />
            Copy PIN
          </>
        )}
      </button>
    </div>
  );
};
