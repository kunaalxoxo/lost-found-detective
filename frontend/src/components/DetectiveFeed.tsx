import React from "react";
import { AnimatePresence } from "motion/react";
import { Sparkles } from "lucide-react";
import { ItemPublic, MatchPublic } from "../api/client";
import { ItemCard } from "./ItemCard";
import { MatchCard } from "./MatchCard";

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
  const itemById = new Map(allItems.map((i) => [i.id, i]));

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
              const ownerToken =
                tokenByItemId[match.lost_item_id] ??
                (activeItemId === match.lost_item_id ? activeToken : null);
              const finderToken =
                tokenByItemId[match.found_item_id] ??
                (activeItemId === match.found_item_id ? activeToken : null);

              return (
                <MatchCard
                  key={match.id}
                  match={match}
                  lostItem={itemById.get(match.lost_item_id)}
                  foundItem={itemById.get(match.found_item_id)}
                  ownerToken={ownerToken}
                  finderToken={finderToken}
                  isOwner={Boolean(ownerToken) || ownedItemIds.has(match.lost_item_id)}
                  isFinder={Boolean(finderToken) || ownedItemIds.has(match.found_item_id)}
                  idToken={idToken}
                  issuedPin={pinsByMatch[match.id]}
                  relativeTime={formatRelativeTime(match.created_at)}
                  onStartVerification={onStartVerification}
                  onOpenFinderModal={onOpenFinderModal}
                  onPinIssued={onPinIssued}
                  onHandoffConfirmed={onHandoffConfirmed}
                />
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
            const foundToken =
              tokenByItemId[item.id] ?? (activeItemId === item.id ? activeToken : null);

            return (
              <ItemCard
                key={item.id}
                item={item}
                appealMatch={appealMatch}
                foundToken={foundToken}
                canReviewAppeal={Boolean(
                  appealMatch && (Boolean(foundToken) || ownedItemIds.has(item.id)),
                )}
                relativeTime={formatRelativeTime(item.event_timestamp)}
                onClaimFoundItem={onClaimFoundItem}
                onOpenFinderModal={onOpenFinderModal}
              />
            );
          })}
        </AnimatePresence>
      )}
    </section>
  );
};
