import React, { useState } from "react";
import { CheckCircle2, MapPin, PackageCheck, Truck } from "lucide-react";
import { api, ItemPublic, MatchPublic } from "../api/client";
import { EncryptedPinReveal } from "./ui/EncryptedPinReveal";
import { SpotlightCard } from "./ui/SpotlightCard";

interface HandoffSectionProps {
  matches: MatchPublic[];
  allItems: ItemPublic[];
  activeToken: string | null;
  activeItemId: string | null;
  pinsByMatch: Record<string, string>;
  onPinIssued: (matchId: string, pin: string) => void;
  onUpdated: (message: string) => void;
}

export const HandoffSection: React.FC<HandoffSectionProps> = ({
  matches,
  allItems,
  activeToken,
  activeItemId,
  pinsByMatch,
  onPinIssued,
  onUpdated,
}) => {
  const [deliveryNotes, setDeliveryNotes] = useState<Record<string, string>>({});
  const [pinInputs, setPinInputs] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorByMatch, setErrorByMatch] = useState<Record<string, string>>({});

  const itemById = new Map(allItems.map((i) => [i.id, i]));
  const handoffMatches = matches.filter(
    (m) => m.status === "verified" || m.status === "recovered",
  );

  async function handleSelectMode(
    match: MatchPublic,
    mode: "pickup" | "delivery",
    note?: string,
  ) {
    if (!activeToken) return;
    setBusyId(match.id);
    setErrorByMatch((prev) => ({ ...prev, [match.id]: "" }));
    try {
      await api.setHandoffMode(match.id, activeToken, mode, note);
      onUpdated(
        mode === "pickup"
          ? "Handoff set to Campus Safe-Zone Pickup. The other party has been notified."
          : "Delivery meetup details sent to the other party.",
      );
    } catch (err) {
      setErrorByMatch((prev) => ({
        ...prev,
        [match.id]: err instanceof Error ? err.message : "Could not update handoff mode.",
      }));
    } finally {
      setBusyId(null);
    }
  }

  async function handleClaimPin(matchId: string) {
    if (!activeToken) return;
    setBusyId(matchId);
    setErrorByMatch((prev) => ({ ...prev, [matchId]: "" }));
    try {
      const res = await api.claimPin(matchId, activeToken);
      if (res.handoff_pin) {
        onPinIssued(matchId, res.handoff_pin);
      }
      onUpdated("New 6-digit recovery PIN issued for handoff.");
    } catch (err) {
      setErrorByMatch((prev) => ({
        ...prev,
        [matchId]: err instanceof Error ? err.message : "Could not issue PIN.",
      }));
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmPin(e: React.FormEvent, matchId: string, defaultPin = "") {
    e.preventDefault();
    if (!activeToken) return;
    const pin = (pinInputs[matchId] ?? defaultPin).trim();
    if (!/^\d{6}$/.test(pin)) {
      setErrorByMatch((prev) => ({
        ...prev,
        [matchId]: "Please enter a valid 6-digit PIN (or click Reveal / Issue PIN above first).",
      }));
      return;
    }
    setBusyId(matchId);
    setErrorByMatch((prev) => ({ ...prev, [matchId]: "" }));
    try {
      const res = await api.confirmHandoff(matchId, activeToken, pin);
      setPinInputs((prev) => ({ ...prev, [matchId]: "" }));
      onUpdated(res.message);
    } catch (err) {
      setErrorByMatch((prev) => ({
        ...prev,
        [matchId]: err instanceof Error ? err.message : "Invalid 6-digit PIN.",
      }));
    } finally {
      setBusyId(null);
    }
  }

  if (handoffMatches.length === 0) {
    return (
      <div className="match-card" style={{ textAlign: "center", padding: "36px 16px" }}>
        <div style={{ color: "var(--text-secondary)", marginBottom: "6px" }}>
          <PackageCheck size={22} strokeWidth={1.5} aria-hidden="true" />
        </div>
        <p style={{ margin: 0, color: "var(--text-secondary)" }}>
          No verified items ready for pickup or delivery yet. Verify an item in Found or Matches to
          coordinate handoff here.
        </p>
      </div>
    );
  }

  return (
    <section className="match-list" aria-label="Pickup and Delivery Handoff">
      {handoffMatches.map((match) => {
        const lostItem = itemById.get(match.lost_item_id);
        const foundItem = itemById.get(match.found_item_id);
        const isOwner = Boolean(activeToken && activeItemId === match.lost_item_id);
        const isFinder = Boolean(activeToken && activeItemId === match.found_item_id);
        const isParticipant = isOwner || isFinder;
        const currentMode = match.handoff_mode ?? "pickup";
        const issuedPin = pinsByMatch[match.id];
        const errMsg = errorByMatch[match.id];

        return (
          <SpotlightCard key={match.id} className="match-card">
            <div className="row-between">
              <div className="row-wrap">
                <span className={`badge badge-${match.status}`}>
                  {match.status === "verified" ? "Ready for Handoff" : "Recovered"}
                </span>
                <span className="bracket">
                  {currentMode === "delivery" ? "Direct Delivery" : "Safe-Zone Pickup"}
                </span>
              </div>
              <span className="mono" style={{ fontSize: "11px", color: "var(--text-secondary)" }}>
                MATCH #{match.id.slice(0, 8)}
              </span>
            </div>

            <div>
              <h3 className="card-title" style={{ marginBottom: "4px" }}>
                {foundItem?.title ?? "Found Item"}
              </h3>
              <p style={{ margin: 0, fontSize: "13px", color: "var(--text-secondary)" }}>
                Claimed by: {lostItem?.title ?? "Verified Owner"} |{" "}
                {match.handoff_details ?? "Coordinate pickup or delivery below."}
              </p>
            </div>

            {errMsg && (
              <div className="alert alert-error" role="alert">
                {errMsg}
              </div>
            )}

            {match.status === "verified" && (
              <div className="stack-md">
                <div className="row-wrap" role="group" aria-label="Choose handoff mode">
                  <button
                    type="button"
                    className="pill-btn"
                    aria-pressed={currentMode === "pickup"}
                    disabled={!isParticipant || busyId === match.id}
                    onClick={() => void handleSelectMode(match, "pickup")}
                  >
                    <MapPin size={12} strokeWidth={1.75} aria-hidden="true" /> Pickup at Safe Zone
                  </button>
                  <button
                    type="button"
                    className="pill-btn"
                    aria-pressed={currentMode === "delivery"}
                    disabled={!isParticipant || busyId === match.id}
                    onClick={() =>
                      void handleSelectMode(
                        match,
                        "delivery",
                        deliveryNotes[match.id] ||
                          "Deliver / meet directly on campus (coordinate spot below).",
                      )
                    }
                  >
                    <Truck size={12} strokeWidth={1.75} aria-hidden="true" /> Deliver / Meetup
                  </button>
                </div>

                {currentMode === "pickup" && match.safe_zone && (
                  <div
                    className="row-between"
                    style={{
                      padding: "12px",
                      background: "var(--bg-surface)",
                      border: "1px solid var(--border-subtle)",
                      flexWrap: "wrap",
                    }}
                  >
                    <div>
                      <strong style={{ fontSize: "13px" }}>{match.safe_zone.name}</strong>
                      <div style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                        {match.safe_zone.address} ({match.safe_zone.suggested_window})
                      </div>
                    </div>
                    <a
                      href={match.safe_zone.maps_url}
                      target="_blank"
                      rel="noreferrer"
                      className="btn btn-outline"
                      style={{ textDecoration: "none" }}
                    >
                      <MapPin size={14} strokeWidth={1.5} aria-hidden="true" />
                      Open Google Maps
                    </a>
                  </div>
                )}

                {currentMode === "delivery" && isParticipant && (
                  <form
                    className="row-wrap"
                    style={{ flexWrap: "nowrap" }}
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleSelectMode(match, "delivery", deliveryNotes[match.id]);
                    }}
                  >
                    <input
                      type="text"
                      required
                      minLength={5}
                      aria-label="Campus delivery location and time"
                      placeholder="Enter campus delivery spot & time (e.g., Student Union 2F at 4 PM)..."
                      value={deliveryNotes[match.id] ?? ""}
                      onChange={(e) =>
                        setDeliveryNotes((prev) => ({ ...prev, [match.id]: e.target.value }))
                      }
                    />
                    <button
                      type="submit"
                      className="btn btn-primary"
                      disabled={busyId === match.id}
                    >
                      Send Meetup Details
                    </button>
                  </form>
                )}

                {isOwner && (
                  <div
                    className="stack-sm"
                    style={{
                      padding: "12px",
                      background: "var(--bg-surface)",
                      border: "1px solid var(--border-subtle)",
                    }}
                  >
                    <div className="row-between">
                      <strong style={{ fontSize: "12.5px" }}>
                        Your 6-Digit Pickup / Delivery PIN
                      </strong>
                      <button
                        type="button"
                        className="pill-btn"
                        disabled={busyId === match.id}
                        onClick={() => void handleClaimPin(match.id)}
                      >
                        {issuedPin ? "Regenerate PIN" : "Reveal / Issue PIN"}
                      </button>
                    </div>
                    {issuedPin ? (
                      <EncryptedPinReveal pin={issuedPin} />
                    ) : (
                      <p style={{ margin: 0, fontSize: "12px", color: "var(--text-secondary)" }}>
                        Click &ldquo;Reveal / Issue PIN&rdquo; to display your one-time 6-digit PIN
                        to share in person at pickup or delivery.
                      </p>
                    )}
                  </div>
                )}

                {isParticipant && (
                  <form
                    className="row-wrap"
                    style={{ flexWrap: "nowrap" }}
                    onSubmit={(e) => void handleConfirmPin(e, match.id, isOwner ? (issuedPin ?? "") : "")}
                  >
                    <input
                      type="text"
                      inputMode="numeric"
                      pattern="\d{6}"
                      maxLength={6}
                      required
                      className="mono"
                      aria-label={
                        isOwner
                          ? "Confirm 6-digit pickup or delivery PIN"
                          : "Enter claimant 6-digit PIN"
                      }
                      placeholder={
                        isOwner
                          ? "Enter 6-digit PIN to confirm & close..."
                          : "Finder: Enter claimant 6-digit PIN..."
                      }
                      value={pinInputs[match.id] ?? (isOwner ? (issuedPin ?? "") : "")}
                      onChange={(e) =>
                        setPinInputs((prev) => ({ ...prev, [match.id]: e.target.value }))
                      }
                    />
                    <button
                      type="submit"
                      className="btn btn-primary"
                      disabled={busyId === match.id}
                    >
                      <CheckCircle2 size={14} strokeWidth={1.5} aria-hidden="true" />
                      {currentMode === "delivery" ? "Confirm Delivery & Close" : "Confirm Pickup & Close"}
                    </button>
                  </form>
                )}

                {!isParticipant && (
                  <p style={{ margin: 0, fontSize: "12px", color: "var(--text-secondary)" }}>
                    Switch to the Owner or Finder session pill above to choose Pickup/Delivery or
                    confirm the 6-digit PIN.
                  </p>
                )}
              </div>
            )}

            {match.status === "recovered" && (
              <div
                className="alert alert-success row-between"
                role="status"
                style={{ marginTop: "4px" }}
              >
                <span>
                  <CheckCircle2
                    size={14}
                    strokeWidth={1.75}
                    aria-hidden="true"
                    style={{ verticalAlign: "text-bottom", marginRight: "6px" }}
                  />
                  Handoff confirmed and case closed as recovered.
                </span>
              </div>
            )}
          </SpotlightCard>
        );
      })}
    </section>
  );
};
