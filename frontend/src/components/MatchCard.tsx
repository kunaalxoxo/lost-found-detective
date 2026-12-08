import React, { useState } from "react";
import { motion } from "motion/react";
import { ArrowLeftRight, CheckCircle2, MapPin, Package, ShieldCheck } from "lucide-react";
import { api, ItemPublic, MatchPublic } from "../api/client";
import { EncryptedPinReveal } from "./ui/EncryptedPinReveal";
import { SpotlightCard } from "./ui/SpotlightCard";

interface MatchCardProps {
  match: MatchPublic;
  lostItem: ItemPublic | undefined;
  foundItem: ItemPublic | undefined;
  ownerToken: string | null;
  finderToken: string | null;
  isOwner: boolean;
  isFinder: boolean;
  idToken: string | null;
  issuedPin: string | undefined;
  relativeTime: string;
  onStartVerification: (
    match: MatchPublic,
    mode?: "quiz" | "claim_pin",
    overrideToken?: string,
  ) => void;
  onOpenFinderModal: (match: MatchPublic, finderToken?: string | null) => void;
  onPinIssued: (matchId: string, pin: string) => void;
  onHandoffConfirmed: (message: string) => void;
}

export const MatchCard: React.FC<MatchCardProps> = ({
  match,
  lostItem,
  foundItem,
  ownerToken,
  finderToken,
  isOwner,
  isFinder,
  idToken,
  issuedPin,
  relativeTime,
  onStartVerification,
  onOpenFinderModal,
  onPinIssued,
  onHandoffConfirmed,
}) => {
  const [otpInput, setOtpInput] = useState("");
  const [handoffBusy, setHandoffBusy] = useState(false);
  const [handoffError, setHandoffError] = useState("");

  const signals = [
    { label: "Vector", pct: Math.round(match.score_breakdown.vector * 100), delay: 0 },
    { label: "Location", pct: Math.round(match.score_breakdown.geo * 100), delay: 0.05 },
    { label: "Time", pct: Math.round(match.score_breakdown.time * 100), delay: 0.1 },
  ];

  async function handleGenerateOtp() {
    if (!ownerToken && !idToken) return;
    setHandoffBusy(true);
    setHandoffError("");
    try {
      const res = await api.claimPin(match.id, ownerToken, idToken);
      if (res.handoff_pin) {
        onPinIssued(match.id, res.handoff_pin);
      }
    } catch (err) {
      setHandoffError(err instanceof Error ? err.message : "Could not initiate handoff.");
    } finally {
      setHandoffBusy(false);
    }
  }

  async function handleConfirmOtp(e: React.FormEvent) {
    e.preventDefault();
    const pin = otpInput.trim();
    if (!/^\d{6}$/.test(pin)) {
      setHandoffError("Enter the 6-digit OTP from the claimant to close this case.");
      return;
    }
    setHandoffBusy(true);
    setHandoffError("");
    try {
      const tokenForCall = finderToken ?? ownerToken ?? undefined;
      const res = await api.confirmHandoff(match.id, pin, tokenForCall);
      setOtpInput("");
      onHandoffConfirmed(res.message);
    } catch (err) {
      setHandoffError(err instanceof Error ? err.message : "Invalid 6-digit OTP.");
    } finally {
      setHandoffBusy(false);
    }
  }

  return (
    <SpotlightCard className="match-card">
      <div className="row-between">
        <div className="row-wrap">
          <span className={`badge badge-${match.status}`}>{match.status}</span>
          <span className="badge badge-matched mono">
            {Math.round(match.hybrid_score * 100)}% confidence
          </span>
        </div>
        <span style={{ fontSize: "12px", color: "var(--text-secondary)" }}>{relativeTime}</span>
      </div>

      <div className="match-pair">
        <div className="match-side">
          <div style={{ fontSize: "11px", fontWeight: 600, color: "var(--accent-amber)" }}>
            LOST REPORT
          </div>
          <div style={{ fontWeight: 600, fontSize: "14px" }}>{lostItem?.title ?? "Lost Item"}</div>
          <div style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
            {lostItem?.location.label ?? "Campus"}
          </div>
        </div>

        <div style={{ color: "var(--text-secondary)", textAlign: "center" }}>
          <ArrowLeftRight size={16} strokeWidth={1.5} aria-hidden="true" />
        </div>

        <div className="match-side">
          <div style={{ fontSize: "11px", fontWeight: 600, color: "var(--accent-teal)" }}>
            FOUND REPORT
          </div>
          <div style={{ fontWeight: 600, fontSize: "14px" }}>
            {foundItem?.title ?? "Found Item"}
          </div>
          <div style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
            {foundItem?.location.label ?? "Campus"}
          </div>
        </div>
      </div>

      <div className="signal-bars">
        {signals.map((sig) => (
          <div key={sig.label}>
            <div className="row-between" style={{ fontSize: "12px" }}>
              <span>{sig.label}</span>
              <span className="mono">{sig.pct}%</span>
            </div>
            <div className="signal-bar-track">
              <motion.div
                className="signal-bar-fill"
                initial={{ width: 0 }}
                animate={{ width: `${sig.pct}%` }}
                transition={{ duration: 0.45, delay: sig.delay, ease: "easeOut" }}
              />
            </div>
          </div>
        ))}
      </div>

      <details className="reasoning-details">
        <summary>Detective Reasoning</summary>
        <p style={{ margin: "6px 0 0" }}>{match.reasoning_trace}</p>
      </details>

      <div className="row-wrap">
        {(match.status === "candidate" || match.status === "verifying") && isOwner && (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => onStartVerification(match, "quiz", ownerToken ?? undefined)}
          >
            <ShieldCheck size={15} strokeWidth={1.5} aria-hidden="true" />
            Verify Ownership
          </button>
        )}
        {match.status === "verifying" && isFinder && (
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => onOpenFinderModal(match, finderToken)}
          >
            Review Appeal
          </button>
        )}
        {match.status === "verified" && (
          <div
            className="stack-sm"
            style={{
              width: "100%",
              padding: "12px",
              background: "var(--bg-surface)",
              border: "1px solid var(--border-subtle)",
            }}
          >
            <div className="row-between" style={{ flexWrap: "wrap" }}>
              <span style={{ fontSize: "12.5px", fontWeight: 600 }}>
                {isOwner && !isFinder
                  ? "Initiate Handoff & Share Your 6-Digit OTP"
                  : match.handoff_details || "Handoff Ready: Enter 6-Digit OTP to Close Case"}
              </span>
              {match.safe_zone?.maps_url && (
                <a
                  href={match.safe_zone.maps_url}
                  target="_blank"
                  rel="noreferrer"
                  className="pill-btn"
                  style={{ textDecoration: "none" }}
                >
                  <MapPin size={12} strokeWidth={1.5} aria-hidden="true" />
                  {match.safe_zone.name}
                </a>
              )}
            </div>

            {handoffError && (
              <div className="alert alert-error" role="alert">
                {handoffError}
              </div>
            )}

            {isOwner && (
              <div className="stack-sm">
                {issuedPin ? (
                  <>
                    <div className="row-between" style={{ flexWrap: "wrap" }}>
                      <EncryptedPinReveal pin={issuedPin} />
                      <button
                        type="button"
                        className="pill-btn"
                        disabled={handoffBusy}
                        onClick={() => void handleGenerateOtp()}
                      >
                        Regenerate OTP
                      </button>
                    </div>
                    <p style={{ margin: 0, fontSize: "12px", color: "var(--text-secondary)" }}>
                      Give this 6-digit OTP to the finder when you meet so they can enter it and
                      close the case.
                    </p>
                  </>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={handoffBusy}
                    onClick={() => void handleGenerateOtp()}
                  >
                    <Package size={15} strokeWidth={1.5} aria-hidden="true" />
                    Initiate Handoff &amp; Generate 6-Digit OTP
                  </button>
                )}
              </div>
            )}

            {(isFinder || !isOwner) && (
              <form
                className="row-wrap"
                style={{ flexWrap: "nowrap" }}
                onSubmit={(e) => void handleConfirmOtp(e)}
              >
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="\d{6}"
                  maxLength={6}
                  required
                  className="mono"
                  aria-label="Enter 6-digit handoff OTP"
                  placeholder="Finder: enter claimant 6-digit OTP..."
                  value={otpInput}
                  onChange={(e) => setOtpInput(e.target.value)}
                />
                <button type="submit" className="btn btn-primary" disabled={handoffBusy}>
                  <CheckCircle2 size={14} strokeWidth={1.5} aria-hidden="true" />
                  Enter OTP &amp; Close Case
                </button>
              </form>
            )}
          </div>
        )}
        {(match.status === "candidate" || match.status === "verifying") &&
          !isOwner &&
          !isFinder && (
            <span style={{ fontSize: "12.5px", color: "var(--text-secondary)" }}>
              Switch to the Owner or Finder Session pill above to act on this match.
            </span>
          )}
      </div>
    </SpotlightCard>
  );
};
