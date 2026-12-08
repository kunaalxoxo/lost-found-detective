import React, { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowLeftRight,
  CheckCircle2,
  Clock,
  EyeOff,
  MapPin,
  MessageSquare,
  Package,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { api, ItemPublic, MatchPublic, SightingComment } from "../api/client";
import { EncryptedPinReveal } from "./ui/EncryptedPinReveal";
import { SpotlightCard } from "./ui/SpotlightCard";

interface DetectiveFeedProps {
  activeTab: "found" | "lost" | "matches";
  items: ItemPublic[];
  allItems: ItemPublic[];
  matches: MatchPublic[];
  activeToken: string | null;
  activeItemId: string | null;
  tokenByItemId: Record<string, string>;
  ownedItemIds: Set<string>;
  idToken: string | null;
  pinsByMatch: Record<string, string>;
  onClaimFoundItem: (item: ItemPublic) => void;
  onStartVerification: (
    match: MatchPublic,
    mode?: "quiz" | "claim_pin",
    overrideToken?: string,
  ) => void;
  onOpenFinderModal: (match: MatchPublic, finderToken?: string | null) => void;
  onPinIssued: (matchId: string, pin: string) => void;
  onHandoffConfirmed: (message: string) => void;
  isLoading?: boolean;
}

function formatRelativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.max(1, Math.round(diffMs / 60000));
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.round(hrs / 24)}d ago`;
}

export const DetectiveFeed: React.FC<DetectiveFeedProps> = ({
  activeTab,
  items,
  allItems,
  matches,
  activeToken,
  activeItemId,
  tokenByItemId,
  ownedItemIds,
  idToken,
  pinsByMatch,
  onClaimFoundItem,
  onStartVerification,
  onOpenFinderModal,
  onPinIssued,
  onHandoffConfirmed,
  isLoading = false,
}) => {
  const [openCommentsFor, setOpenCommentsFor] = useState<string | null>(null);
  const [commentsByItem, setCommentsByItem] = useState<Record<string, SightingComment[]>>({});
  const [aliasInput, setAliasInput] = useState("");
  const [commentInput, setCommentInput] = useState("");
  const [commentError, setCommentError] = useState<string | null>(null);
  const [otpInputs, setOtpInputs] = useState<Record<string, string>>({});
  const [handoffBusyId, setHandoffBusyId] = useState<string | null>(null);
  const [handoffErrorByMatch, setHandoffErrorByMatch] = useState<Record<string, string>>({});

  const itemById = new Map(allItems.map((i) => [i.id, i]));

  async function toggleComments(itemId: string) {
    if (openCommentsFor === itemId) {
      setOpenCommentsFor(null);
      return;
    }
    setOpenCommentsFor(itemId);
    setCommentError(null);
    try {
      const list = await api.listComments(itemId);
      setCommentsByItem((prev) => ({ ...prev, [itemId]: list }));
    } catch {
      setCommentError("Could not load sighting comments.");
    }
  }

  async function handleAddComment(e: React.FormEvent, itemId: string) {
    e.preventDefault();
    setCommentError(null);
    try {
      const created = await api.addComment(
        itemId,
        aliasInput.trim() || "Campus Member",
        commentInput.trim(),
      );
      setCommentsByItem((prev) => ({
        ...prev,
        [itemId]: [...(prev[itemId] ?? []), created],
      }));
      setCommentInput("");
    } catch (err) {
      setCommentError(err instanceof Error ? err.message : "Failed to post sighting.");
    }
  }

  if (activeTab === "matches") {
    return (
      <section className="match-list" aria-label="AI Detective Matches">
        {matches.length === 0 ? (
          <div className="match-card" style={{ textAlign: "center", padding: "36px 16px" }}>
            <div style={{ color: "var(--text-secondary)", marginBottom: "6px" }}>
              <Sparkles size={22} strokeWidth={1.5} aria-hidden="true" />
            </div>
            <p style={{ margin: 0, color: "var(--text-secondary)" }}>
              No candidate matches yet. Submit a Lost or Found report to run DetectiveMatcherAgent.
            </p>
          </div>
        ) : (
          <AnimatePresence mode="popLayout">
            {matches.map((match) => {
              const lostItem = itemById.get(match.lost_item_id);
              const foundItem = itemById.get(match.found_item_id);
              const ownerToken =
                tokenByItemId[match.lost_item_id] ??
                (activeItemId === match.lost_item_id ? activeToken : null);
              const finderToken =
                tokenByItemId[match.found_item_id] ??
                (activeItemId === match.found_item_id ? activeToken : null);
              const isOwner = Boolean(ownerToken) || ownedItemIds.has(match.lost_item_id);
              const isFinder = Boolean(finderToken) || ownedItemIds.has(match.found_item_id);

              const vectorPct = Math.round(match.score_breakdown.vector * 100);
              const geoPct = Math.round(match.score_breakdown.geo * 100);
              const timePct = Math.round(match.score_breakdown.time * 100);

              return (
                <SpotlightCard key={match.id} className="match-card">
                  <div className="row-between">
                    <div className="row-wrap">
                      <span className={`badge badge-${match.status}`}>{match.status}</span>
                      <span className="badge badge-matched mono">
                        {Math.round(match.hybrid_score * 100)}% confidence
                      </span>
                    </div>
                    <span style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                      {formatRelativeTime(match.created_at)}
                    </span>
                  </div>

                  <div className="match-pair">
                    <div className="match-side">
                      <div
                        style={{ fontSize: "11px", fontWeight: 600, color: "var(--accent-amber)" }}
                      >
                        LOST REPORT
                      </div>
                      <div style={{ fontWeight: 600, fontSize: "14px" }}>
                        {lostItem?.title ?? "Lost Item"}
                      </div>
                      <div style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                        {lostItem?.location.label ?? "Campus"}
                      </div>
                    </div>

                    <div style={{ color: "var(--text-secondary)", textAlign: "center" }}>
                      <ArrowLeftRight size={16} strokeWidth={1.5} aria-hidden="true" />
                    </div>

                    <div className="match-side">
                      <div
                        style={{ fontSize: "11px", fontWeight: 600, color: "var(--accent-teal)" }}
                      >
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
                    <div>
                      <div className="row-between" style={{ fontSize: "12px" }}>
                        <span>Vector</span>
                        <span className="mono">{vectorPct}%</span>
                      </div>
                      <div className="signal-bar-track">
                        <motion.div
                          className="signal-bar-fill"
                          initial={{ width: 0 }}
                          animate={{ width: `${vectorPct}%` }}
                          transition={{ duration: 0.45, ease: "easeOut" }}
                        />
                      </div>
                    </div>
                    <div>
                      <div className="row-between" style={{ fontSize: "12px" }}>
                        <span>Location</span>
                        <span className="mono">{geoPct}%</span>
                      </div>
                      <div className="signal-bar-track">
                        <motion.div
                          className="signal-bar-fill"
                          initial={{ width: 0 }}
                          animate={{ width: `${geoPct}%` }}
                          transition={{ duration: 0.45, delay: 0.05, ease: "easeOut" }}
                        />
                      </div>
                    </div>
                    <div>
                      <div className="row-between" style={{ fontSize: "12px" }}>
                        <span>Time</span>
                        <span className="mono">{timePct}%</span>
                      </div>
                      <div className="signal-bar-track">
                        <motion.div
                          className="signal-bar-fill"
                          initial={{ width: 0 }}
                          animate={{ width: `${timePct}%` }}
                          transition={{ duration: 0.45, delay: 0.1, ease: "easeOut" }}
                        />
                      </div>
                    </div>
                  </div>

                  <details className="reasoning-details">
                    <summary>Detective Reasoning</summary>
                    <p style={{ margin: "6px 0 0" }}>{match.reasoning_trace}</p>
                  </details>

                  <div className="row-wrap">
                    {(match.status === "candidate" || match.status === "verifying") &&
                      Boolean(ownerToken) && (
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
                            Handoff Ready: Share 6-Digit OTP to Close Case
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

                        {handoffErrorByMatch[match.id] && (
                          <div className="alert alert-error" role="alert">
                            {handoffErrorByMatch[match.id]}
                          </div>
                        )}

                        {isOwner && (
                          <div className="stack-sm">
                            {pinsByMatch[match.id] ? (
                              <div className="row-between" style={{ flexWrap: "wrap" }}>
                                <EncryptedPinReveal pin={pinsByMatch[match.id]} />
                                <button
                                  type="button"
                                  className="pill-btn"
                                  disabled={handoffBusyId === match.id}
                                  onClick={async () => {
                                    if (!ownerToken && !idToken) return;
                                    setHandoffBusyId(match.id);
                                    setHandoffErrorByMatch((p) => ({ ...p, [match.id]: "" }));
                                    try {
                                      const res = await api.claimPin(
                                        match.id,
                                        ownerToken,
                                        idToken,
                                      );
                                      if (res.handoff_pin) {
                                        onPinIssued(match.id, res.handoff_pin);
                                      }
                                    } catch (err) {
                                      setHandoffErrorByMatch((p) => ({
                                        ...p,
                                        [match.id]:
                                          err instanceof Error ? err.message : "Could not issue OTP.",
                                      }));
                                    } finally {
                                      setHandoffBusyId(null);
                                    }
                                  }}
                                >
                                  Regenerate OTP
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                className="btn btn-primary"
                                disabled={handoffBusyId === match.id}
                                onClick={async () => {
                                  if (!ownerToken && !idToken) return;
                                  setHandoffBusyId(match.id);
                                  setHandoffErrorByMatch((p) => ({ ...p, [match.id]: "" }));
                                  try {
                                    const res = await api.claimPin(match.id, ownerToken, idToken);
                                    if (res.handoff_pin) {
                                      onPinIssued(match.id, res.handoff_pin);
                                    }
                                  } catch (err) {
                                    setHandoffErrorByMatch((p) => ({
                                      ...p,
                                      [match.id]:
                                        err instanceof Error ? err.message : "Could not initiate handoff.",
                                    }));
                                  } finally {
                                    setHandoffBusyId(null);
                                  }
                                }}
                              >
                                <Package size={15} strokeWidth={1.5} aria-hidden="true" />
                                Initiate Handoff &amp; Show 6-Digit OTP
                              </button>
                            )}
                          </div>
                        )}

                        <form
                          className="row-wrap"
                          style={{ flexWrap: "nowrap" }}
                          onSubmit={async (e) => {
                            e.preventDefault();
                            const pin = (otpInputs[match.id] ?? "").trim();
                            if (!/^\d{6}$/.test(pin)) {
                              setHandoffErrorByMatch((p) => ({
                                ...p,
                                [match.id]: "Enter the 6-digit OTP to confirm handoff and close this case.",
                              }));
                              return;
                            }
                            setHandoffBusyId(match.id);
                            setHandoffErrorByMatch((p) => ({ ...p, [match.id]: "" }));
                            try {
                              const tokenForCall = finderToken ?? ownerToken ?? undefined;
                              const res = await api.confirmHandoff(match.id, pin, tokenForCall);
                              setOtpInputs((p) => ({ ...p, [match.id]: "" }));
                              onHandoffConfirmed(res.message);
                            } catch (err) {
                              setHandoffErrorByMatch((p) => ({
                                ...p,
                                [match.id]:
                                  err instanceof Error ? err.message : "Invalid 6-digit OTP.",
                              }));
                            } finally {
                              setHandoffBusyId(null);
                            }
                          }}
                        >
                          <input
                            type="text"
                            inputMode="numeric"
                            pattern="\d{6}"
                            maxLength={6}
                            required
                            className="mono"
                            aria-label="Enter 6-digit handoff OTP"
                            placeholder="Other person: enter 6-digit OTP..."
                            value={otpInputs[match.id] ?? ""}
                            onChange={(e) =>
                              setOtpInputs((p) => ({ ...p, [match.id]: e.target.value }))
                            }
                          />
                          <button
                            type="submit"
                            className="btn btn-primary"
                            disabled={handoffBusyId === match.id}
                          >
                            <CheckCircle2 size={14} strokeWidth={1.5} aria-hidden="true" />
                            Enter OTP &amp; Close Case
                          </button>
                        </form>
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
            })}
          </AnimatePresence>
        )}
      </section>
    );
  }

  return (
    <section
      className="feed-grid"
      aria-label={activeTab === "found" ? "Found Feed" : "Lost Feed"}
    >
      {items.length === 0 ? (
            <div className="match-card" style={{ textAlign: "center", padding: "36px 16px" }}>
              <p style={{ margin: 0, color: "var(--text-secondary)" }}>
                {isLoading
                  ? `Loading live ${activeTab} reports...`
                  : `No ${activeTab} reports match the active search or filters.`}
              </p>
            </div>
      ) : (
        <AnimatePresence mode="popLayout">
          {items.map((item) => {
            const appealMatch =
              item.type === "found"
                ? matches.find((m) => m.found_item_id === item.id && m.status === "verifying")
                : undefined;
            const myFoundToken =
              tokenByItemId[item.id] ?? (activeItemId === item.id ? activeToken : null);
            const canReviewAppeal = Boolean(
              appealMatch && (Boolean(myFoundToken) || ownedItemIds.has(item.id)),
            );
            return (
              <SpotlightCard key={item.id} className="item-card">
              <div className="media-box">
              {item.image_thumbnail_b64 ? (
                <img
                  src={item.image_thumbnail_b64}
                  alt={
                    item.type === "found"
                      ? `Privacy-blurred preview of found item: ${item.title}`
                      : `Photo of lost item: ${item.title}`
                  }
                />
              ) : (
                <Package size={28} strokeWidth={1.5} color="#71717a" aria-hidden="true" />
              )}

              {item.relevance_score !== undefined && item.relevance_score !== null && (
                <span className="relevance-pill">
                  {Math.round(item.relevance_score * 100)}% match
                </span>
              )}

              {item.type === "found" && item.image_thumbnail_b64 && (
                <span className="privacy-pill">
                  <EyeOff size={12} strokeWidth={1.5} aria-hidden="true" />
                  <span className="bracket">Privacy Blur</span>
                </span>
              )}
            </div>

            <div className="card-body">
              <div className="meta-row">
                <div className="row-wrap" style={{ gap: "6px" }}>
                  <span className={`badge badge-${item.status}`}>{item.status}</span>
                  {appealMatch && (
                    <span className="badge badge-verifying">Appeal Raised</span>
                  )}
                </div>
                <span className="row-wrap" style={{ gap: "4px" }}>
                  <Clock size={12} strokeWidth={1.5} aria-hidden="true" />
                  {formatRelativeTime(item.event_timestamp)}
                </span>
              </div>

              <h3 className="card-title">{item.title}</h3>
              <p className="card-desc">{item.public_description}</p>

              <div className="meta-row" style={{ marginTop: "2px" }}>
                <span className="meta-loc" title={item.location.label}>
                  <MapPin size={12} strokeWidth={1.5} aria-hidden="true" />
                  {item.location.label}
                </span>
              </div>

              <div className="tag-row">
                <span className="tag">{item.category}</span>
                {item.public_traits.color !== "unknown" && (
                  <span className="tag">{item.public_traits.color}</span>
                )}
              </div>
            </div>

            <div className="card-footer">
              {canReviewAppeal && appealMatch ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ width: "100%" }}
                  onClick={() => onOpenFinderModal(appealMatch, myFoundToken)}
                >
                  <ShieldCheck size={15} strokeWidth={1.5} aria-hidden="true" />
                  Review Appeal
                </button>
              ) : (
                item.type === "found" &&
                item.status !== "recovered" && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ width: "100%" }}
                    onClick={() => onClaimFoundItem(item)}
                  >
                    <ShieldCheck size={15} strokeWidth={1.5} aria-hidden="true" />
                    Claim &amp; Verify
                  </button>
                )
              )}

              {item.type === "lost" && (
                <>
                  <button
                    type="button"
                    className="btn btn-outline"
                    style={{ width: "100%" }}
                    onClick={() => void toggleComments(item.id)}
                  >
                    <MessageSquare size={15} strokeWidth={1.5} aria-hidden="true" />
                    {openCommentsFor === item.id ? "Hide Sighting Tips" : "Sighting Tips"}
                  </button>

                  {openCommentsFor === item.id && (
                    <div className="comment-drawer">
                      {(commentsByItem[item.id] ?? []).length === 0 ? (
                        <p style={{ margin: 0, fontSize: "12px", color: "var(--text-secondary)" }}>
                          No sighting tips yet.
                        </p>
                      ) : (
                        (commentsByItem[item.id] ?? []).map((c) => (
                          <div key={c.id} style={{ fontSize: "12.5px" }}>
                            <strong>{c.author_alias}:</strong> {c.message}
                          </div>
                        ))
                      )}
                      {commentError && (
                        <div className="alert alert-error" role="alert">
                          {commentError}
                        </div>
                      )}
                      <form className="stack-sm" onSubmit={(e) => void handleAddComment(e, item.id)}>
                        <input
                          type="text"
                          aria-label="Your alias"
                          placeholder="Alias (optional)"
                          value={aliasInput}
                          onChange={(e) => setAliasInput(e.target.value)}
                        />
                        <div className="row-wrap" style={{ flexWrap: "nowrap" }}>
                          <input
                            type="text"
                            required
                            minLength={3}
                            aria-label="Sighting tip"
                            placeholder="Spotted near..."
                            value={commentInput}
                            onChange={(e) => setCommentInput(e.target.value)}
                          />
                          <button type="submit" className="btn btn-primary">
                            Post
                          </button>
                        </div>
                      </form>
                    </div>
                  )}
                </>
              )}
            </div>
              </SpotlightCard>
            );
          })}
        </AnimatePresence>
      )}
    </section>
  );
};
