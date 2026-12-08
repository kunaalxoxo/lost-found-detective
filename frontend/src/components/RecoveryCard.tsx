import React, { useEffect, useRef, useState } from "react";
import { CheckCircle2, X } from "lucide-react";
import { api } from "../api/client";

interface RecoveryCardProps {
  matchId: string;
  matchStatus: string;
  finderToken?: string | null;
  idToken?: string | null;
  onClose: () => void;
  onUpdated: (msg: string, approved?: boolean) => void;
}

export const RecoveryCard: React.FC<RecoveryCardProps> = ({
  matchId,
  matchStatus,
  finderToken = null,
  idToken = null,
  onClose,
  onUpdated,
}) => {
  const [pin, setPin] = useState("");
  const [appealNote, setAppealNote] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeBtnRef.current?.focus();
    let active = true;
    if (matchStatus === "verifying") {
      api
        .getAppealDetails(matchId, finderToken, idToken)
        .then((res) => {
          if (active && res.appeal_note) {
            setAppealNote(res.appeal_note);
          }
        })
        .catch(() => {
          // fallback: user can still inspect alerts
        });
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      active = false;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [matchId, matchStatus, finderToken, idToken, onClose]);

  async function handleConfirm(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.confirmHandoff(matchId, pin.trim(), finderToken);
      setStatusMsg(res.message);
      onUpdated(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "PIN verification failed.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDecision(approved: boolean) {
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.finderDecision(matchId, finderToken, approved, idToken);
      setStatusMsg(res.message);
      onUpdated(res.message, approved);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to record decision.");
    } finally {
      setSubmitting(false);
    }
  }

  const isReviewMode = matchStatus === "verifying";

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="handoff-modal-title"
    >
      <div className="modal-panel">
        <div className="row-between">
          <h2 id="handoff-modal-title" style={{ margin: 0, fontSize: "17px" }}>
            {isReviewMode ? "Finder Manual Review" : "Confirm Handoff PIN"}
          </h2>
          <button
            ref={closeBtnRef}
            type="button"
            className="btn btn-ghost"
            onClick={onClose}
            aria-label="Close modal"
          >
            <X size={18} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>

        {error && (
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        )}
        {statusMsg && (
          <div className="alert alert-success" role="status" aria-live="polite">
            {statusMsg}
          </div>
        )}

        {isReviewMode ? (
          <div className="stack-md">
            {appealNote ? (
              <div
                style={{
                  padding: "12px",
                  background: "var(--bg-canvas)",
                  border: "1px solid var(--border-subtle)",
                  fontSize: "13.5px",
                }}
              >
                <div className="bracket" style={{ marginBottom: "6px" }}>
                  Claimant Appeal Note
                </div>
                <p style={{ margin: 0 }}>{appealNote}</p>
              </div>
            ) : (
              <p style={{ margin: 0, fontSize: "13.5px", color: "var(--text-secondary)" }}>
                Review the claimant&apos;s appeal note in your Alerts tab, then approve or decline
                their ownership claim.
              </p>
            )}
            <div className="row-wrap">
              <button
                type="button"
                className="btn btn-primary"
                disabled={submitting || Boolean(statusMsg)}
                onClick={() => handleDecision(true)}
              >
                <CheckCircle2 size={15} strokeWidth={1.5} aria-hidden="true" />
                Approve Claim
              </button>
              <button
                type="button"
                className="btn btn-outline"
                disabled={submitting || Boolean(statusMsg)}
                onClick={() => handleDecision(false)}
              >
                Decline Claim
              </button>
            </div>
          </div>
        ) : (
          <form className="stack-md" onSubmit={handleConfirm}>
            <p style={{ margin: 0, fontSize: "13.5px", color: "var(--text-secondary)" }}>
              Ask the verified claimant for their one-time 6-digit PIN in person at the safe zone,
              then enter it below to mark both items as recovered.
            </p>
            <div>
              <label htmlFor="handoff-pin-input">6-Digit Claimant PIN</label>
              <input
                id="handoff-pin-input"
                type="text"
                inputMode="numeric"
                pattern="\d{6}"
                maxLength={6}
                required
                className="mono"
                placeholder="482910"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
              />
            </div>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={submitting || Boolean(statusMsg)}
            >
              <CheckCircle2 size={15} strokeWidth={1.5} aria-hidden="true" />
              {submitting ? "Confirming..." : "Confirm In-Person Handoff"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
