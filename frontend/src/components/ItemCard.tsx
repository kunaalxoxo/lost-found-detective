import React, { useState } from "react";
import { Clock, EyeOff, MapPin, MessageSquare, Package, ShieldCheck } from "lucide-react";
import { api, ItemPublic, MatchPublic, SightingComment } from "../api/client";
import { SpotlightCard } from "./ui/SpotlightCard";

interface ItemCardProps {
  item: ItemPublic;
  appealMatch: MatchPublic | undefined;
  foundToken: string | null;
  canReviewAppeal: boolean;
  relativeTime: string;
  onClaimFoundItem: (item: ItemPublic) => void;
  onOpenFinderModal: (match: MatchPublic, finderToken?: string | null) => void;
}

export const ItemCard: React.FC<ItemCardProps> = ({
  item,
  appealMatch,
  foundToken,
  canReviewAppeal,
  relativeTime,
  onClaimFoundItem,
  onOpenFinderModal,
}) => {
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [comments, setComments] = useState<SightingComment[]>([]);
  const [aliasInput, setAliasInput] = useState("");
  const [commentInput, setCommentInput] = useState("");
  const [commentError, setCommentError] = useState<string | null>(null);

  async function toggleComments() {
    if (commentsOpen) {
      setCommentsOpen(false);
      return;
    }
    setCommentsOpen(true);
    setCommentError(null);
    try {
      const list = await api.listComments(item.id);
      setComments(list);
    } catch {
      setCommentError("Could not load sighting comments.");
    }
  }

  async function handleAddComment(e: React.FormEvent) {
    e.preventDefault();
    setCommentError(null);
    try {
      const created = await api.addComment(
        item.id,
        aliasInput.trim() || "Campus Member",
        commentInput.trim(),
      );
      setComments((prev) => [...prev, created]);
      setCommentInput("");
    } catch (err) {
      setCommentError(err instanceof Error ? err.message : "Failed to post sighting.");
    }
  }

  return (
    <SpotlightCard className="item-card">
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
          <span className="relevance-pill">{Math.round(item.relevance_score * 100)}% match</span>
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
            {appealMatch && <span className="badge badge-verifying">Appeal Raised</span>}
          </div>
          <span className="row-wrap" style={{ gap: "4px" }}>
            <Clock size={12} strokeWidth={1.5} aria-hidden="true" />
            {relativeTime}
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
            onClick={() => onOpenFinderModal(appealMatch, foundToken)}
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
              aria-expanded={commentsOpen}
              onClick={() => void toggleComments()}
            >
              <MessageSquare size={15} strokeWidth={1.5} aria-hidden="true" />
              {commentsOpen ? "Hide Sighting Tips" : "Sighting Tips"}
            </button>

            {commentsOpen && (
              <div className="comment-drawer">
                {comments.length === 0 ? (
                  <p style={{ margin: 0, fontSize: "12px", color: "var(--text-secondary)" }}>
                    No sighting tips yet.
                  </p>
                ) : (
                  comments.map((c) => (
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
                <form className="stack-sm" onSubmit={(e) => void handleAddComment(e)}>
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
};
