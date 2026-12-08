import React, { useEffect, useRef, useState } from "react";
import { MapPin, ShieldCheck, X } from "lucide-react";
import { api, VerificationStartResponse, VerificationSubmitResponse } from "../api/client";
import { useModalFocusTrap } from "../utils/useModalFocusTrap";
import { EncryptedPinReveal } from "./ui/EncryptedPinReveal";
import { StatefulButton } from "./ui/StatefulButton";

interface VerificationModalProps {
  matchId: string;
  token?: string | null;
  idToken?: string | null;
  mode?: "quiz" | "claim_pin";
  onClose: () => void;
  onPassed: (result: VerificationSubmitResponse) => void;
  onAppealed: () => void;
}

export const VerificationModal: React.FC<VerificationModalProps> = ({
  matchId,
  token = null,
  idToken = null,
  mode = "quiz",
  onClose,
  onPassed,
  onAppealed,
}) => {
  const [quiz, setQuiz] = useState<VerificationStartResponse | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [appealNote, setAppealNote] = useState("");
  const [appealSent, setAppealSent] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<VerificationSubmitResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const onPassedRef = useRef(onPassed);

  useModalFocusTrap(panelRef, closeBtnRef, onClose);

  useEffect(() => {
    onPassedRef.current = onPassed;
  });

  useEffect(() => {
    let active = true;
    const action =
      mode === "claim_pin"
        ? api.claimPin(matchId, token, idToken).then((res) => {
            if (active) {
              setResult(res);
              if (res.passed) onPassedRef.current(res);
            }
          })
        : api.startVerification(matchId, token, idToken).then((data) => {
            if (active) setQuiz(data);
          });

    action
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Could not load verification.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [matchId, token, idToken, mode]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!quiz) return;
    setSubmitting(true);
    setError(null);
    try {
      const payload = quiz.questions.map((q) => ({
        question_id: q.id,
        answer: (answers[q.id] ?? "").trim(),
      }));
      const res = await api.submitVerification(matchId, token, payload, idToken);
      setResult(res);
      if (res.passed) onPassedRef.current(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to grade answers.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAppealSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await api.submitAppeal(matchId, token, appealNote.trim(), idToken);
      setAppealSent(true);
      onAppealed();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit appeal.");
    } finally {
      setSubmitting(false);
    }
  }

  const isManualReview =
    result?.status === "manual_review" || quiz?.status === "manual_review";
  const stepIndex = result?.passed ? 3 : isManualReview ? 2 : 1;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="verify-modal-title"
    >
      <div ref={panelRef} className="modal-panel">
        <div className="row-between">
          <h2 id="verify-modal-title" style={{ margin: 0, fontSize: "17px" }}>
            Ownership Verification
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

        <ol className="stepper" aria-label="Verification progress">
          <li
            className={`step-dot ${stepIndex === 1 ? "active" : ""}`}
            aria-current={stepIndex === 1 ? "step" : undefined}
          >
            1. Quiz
          </li>
          <li
            className={`step-dot ${stepIndex === 2 ? "active" : ""}`}
            aria-current={stepIndex === 2 ? "step" : undefined}
          >
            2. Review
          </li>
          <li
            className={`step-dot ${stepIndex === 3 ? "active" : ""}`}
            aria-current={stepIndex === 3 ? "step" : undefined}
          >
            3. PIN &amp; Pickup
          </li>
        </ol>

        {loading && <p aria-live="polite">Loading verification challenge...</p>}

        {error && (
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        )}

        {quiz && !result?.passed && !isManualReview && (
          <form className="stack-md" onSubmit={handleSubmit}>
            <p style={{ margin: 0, fontSize: "13px", color: "var(--text-secondary)" }}>
              Attempts used: {result?.attempts_used ?? quiz.attempts_used} of {quiz.max_attempts}.
            </p>
            {quiz.questions.map((q, idx) => (
              <div key={q.id}>
                <label htmlFor={`verify-${q.id}`}>
                  Question {idx + 1}: {q.prompt}
                </label>
                <input
                  id={`verify-${q.id}`}
                  type="text"
                  required
                  value={answers[q.id] ?? ""}
                  onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                />
              </div>
            ))}

            {result && !result.passed && (
              <div className="alert alert-error" role="status" aria-live="polite">
                {result.feedback}
              </div>
            )}

            <StatefulButton type="submit" loading={submitting} loadingLabel="Grading Answers...">
              <ShieldCheck size={15} strokeWidth={1.5} aria-hidden="true" />
              Submit Answers
            </StatefulButton>
          </form>
        )}

        {isManualReview && !result?.passed && (
          <div className="stack-md">
            <div className="alert alert-info" role="status" aria-live="polite">
              2 quiz attempts were used. Send 1 short private appeal note to the finder for manual
              review.
            </div>
            {appealSent ? (
              <div className="alert alert-success">
                Appeal note sent! The finder can now approve or decline your claim.
              </div>
            ) : (
              <form className="stack-md" onSubmit={handleAppealSubmit}>
                <div>
                  <label htmlFor="appeal-note">Private Note to Finder</label>
                  <textarea
                    id="appeal-note"
                    required
                    minLength={5}
                    maxLength={400}
                    rows={3}
                    placeholder="Share any extra detail that proves ownership..."
                    value={appealNote}
                    onChange={(e) => setAppealNote(e.target.value)}
                  />
                </div>
                <StatefulButton type="submit" loading={submitting} loadingLabel="Sending Appeal...">
                  Send Manual Review Appeal
                </StatefulButton>
              </form>
            )}
          </div>
        )}

        {result?.passed && (
          <div className="stack-md" role="status" aria-live="polite">
            <div className="alert alert-success">{result.feedback}</div>
            {result.handoff_pin && (
              <div>
                <p style={{ fontWeight: 600, fontSize: "13px", margin: "0 0 6px" }}>
                  One-Time 6-Digit Recovery PIN (share in person with the finder):
                </p>
                <EncryptedPinReveal pin={result.handoff_pin} />
              </div>
            )}
            {result.safe_zone && (
              <div
                className="stack-sm"
                style={{
                  padding: "12px",
                  background: "var(--bg-canvas)",
                  border: "1px solid var(--border-subtle)",
                  borderRadius: "8px",
                }}
              >
                <div>
                  <strong>{result.safe_zone.name}</strong>
                  <div style={{ fontSize: "12.5px", color: "var(--text-secondary)" }}>
                    {result.safe_zone.address} ({result.safe_zone.suggested_window})
                  </div>
                </div>
                {result.safe_zone.maps_url && (
                  <a
                    href={result.safe_zone.maps_url}
                    target="_blank"
                    rel="noreferrer"
                    className="btn btn-outline"
                    style={{ textDecoration: "none" }}
                  >
                    <MapPin size={15} strokeWidth={1.5} aria-hidden="true" />
                    Open Safe Zone in Google Maps
                  </a>
                )}
              </div>
            )}
            {result.revealed_image_b64 && (
              <div>
                <p style={{ fontWeight: 600, fontSize: "13px", margin: "0 0 6px" }}>
                  Unblurred Found Item Photo:
                </p>
                <img
                  src={result.revealed_image_b64}
                  alt="Clear photo of verified found item"
                  style={{
                    width: "100%",
                    maxHeight: "200px",
                    objectFit: "cover",
                    borderRadius: "8px",
                    border: "1px solid var(--border-subtle)",
                  }}
                />
              </div>
            )}
            <button
              type="button"
              className="btn btn-primary"
              onClick={onClose}
            >
              Initiate Handoff &amp; Continue
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
