import { useCallback, useEffect, useRef, useState } from "react";
import { MotionConfig } from "motion/react";
import type { Auth, User } from "firebase/auth";
import { RefreshCw, X } from "lucide-react";
import {
  api,
  DemoPersona,
  ItemCreateResponse,
  ItemPublic,
  MatchPublic,
  NotificationItem,
  SafeZone,
  VerificationSubmitResponse,
} from "./api/client";
import { DetectiveFeed } from "./components/DetectiveFeed";
import { FilterControlDeck, SubmittedReport } from "./components/FilterControlDeck";
import { HeroSection } from "./components/HeroSection";
import { NotificationTray } from "./components/NotificationTray";
import { RecoveryCard } from "./components/RecoveryCard";
import { ReportForm } from "./components/ReportForm";
import { SiteFooter } from "./components/SiteFooter";
import { NavTab, SiteHeader } from "./components/SiteHeader";
import { VerificationModal } from "./components/VerificationModal";
import { MultiStepLoader } from "./components/ui/MultiStepLoader";
import {
  getFirebaseIdToken,
  initFirebaseAuth,
  signInWithGoogle,
  signOutGoogle,
  subscribeAuthState,
} from "./utils/firebaseAuth";

const STORAGE_KEY = "lfd_submitted_reports";
const PINS_STORAGE_KEY = "lfd_match_pins";

function loadSubmittedReports(): SubmittedReport[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) ?? sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadMatchPins(): Record<string, string> {
  try {
    const raw = localStorage.getItem(PINS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export default function App() {
  const [safeZones, setSafeZones] = useState<SafeZone[]>([]);
  const [personas, setPersonas] = useState<Record<string, DemoPersona>>({});
  const [submittedReports, setSubmittedReports] = useState<SubmittedReport[]>(loadSubmittedReports);
  const [activePersonaKey, setActivePersonaKey] = useState<string>(() => {
    const saved = loadSubmittedReports();
    return saved[0] ? `custom:${saved[0].itemId}` : "owner";
  });

  const [activeTab, setActiveTab] = useState<NavTab>("found");
  const [searchQuery, setSearchQuery] = useState("");
  const [zoneFilter, setZoneFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");

  const [feedItems, setFeedItems] = useState<ItemPublic[]>([]);
  const [isFeedLoading, setIsFeedLoading] = useState(true);
  const [allItems, setAllItems] = useState<ItemPublic[]>([]);
  const [matches, setMatches] = useState<MatchPublic[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  const [reportModalType, setReportModalType] = useState<"lost" | "found" | null>(null);
  const [isSubmittingReport, setIsSubmittingReport] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [verifyState, setVerifyState] = useState<{
    matchId: string;
    token: string | null;
    mode: "quiz" | "claim_pin";
  } | null>(null);
  const [finderModalState, setFinderModalState] = useState<{
    match: MatchPublic;
    finderToken: string | null;
  } | null>(null);
  const [pinsByMatch, setPinsByMatch] = useState<Record<string, string>>(loadMatchPins);
  const [lastPin, setLastPin] = useState<string | null>(null);

  const [firebaseAuth, setFirebaseAuth] = useState<Auth | null>(null);
  const [googleAuthEnabled, setGoogleAuthEnabled] = useState(false);
  const [googleUser, setGoogleUser] = useState<User | null>(null);
  const [googleIdToken, setGoogleIdToken] = useState<string | null>(null);
  const [ownedItemIds, setOwnedItemIds] = useState<Set<string>>(() => new Set());
  const [scrolled, setScrolled] = useState(false);
  const [storageBackend, setStorageBackend] = useState<"memory" | "firestore" | null>(null);

  const workspaceRef = useRef<HTMLElement>(null);

  const tokenByItemId: Record<string, string> = {};
  for (const rep of submittedReports) {
    tokenByItemId[rep.itemId] = rep.token;
  }
  const selectedCustom = activePersonaKey.startsWith("custom:")
    ? (submittedReports.find((r) => `custom:${r.itemId}` === activePersonaKey) ?? null)
    : null;
  const activeToken = selectedCustom
    ? selectedCustom.token
    : (personas[activePersonaKey]?.reporter_token ?? null);
  const activeItemId = selectedCustom
    ? selectedCustom.itemId
    : (personas[activePersonaKey]?.item_id ?? null);
  if (activeItemId && activeToken && !tokenByItemId[activeItemId]) {
    tokenByItemId[activeItemId] = activeToken;
  }

  const unreadCount = notifications.filter((n) => !n.read).length;
  const activeMatches = matches.filter(
    (m) => m.status !== "recovered" && m.status !== "rejected",
  );
  const foundCount = allItems.filter(
    (i) => i.type === "found" && i.status !== "verified" && i.status !== "recovered",
  ).length;
  const lostCount = allItems.filter(
    (i) =>
      i.type === "lost" &&
      i.status !== "verified" &&
      i.status !== "recovered" &&
      !i.title.startsWith("Direct Claim:"),
  ).length;

  const saveSessionReport = useCallback((entry: SubmittedReport) => {
    setSubmittedReports((prev) => {
      const next = [entry, ...prev.filter((r) => r.itemId !== entry.itemId)];
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
    setActivePersonaKey(`custom:${entry.itemId}`);
  }, []);

  const saveMatchPin = useCallback((matchId: string, pin: string) => {
    setLastPin(pin);
    setPinsByMatch((prev) => {
      const next = { ...prev, [matchId]: pin };
      try {
        localStorage.setItem(PINS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  }, []);

  const fetchFilteredItems = useCallback(
    async (tab: NavTab, q: string, zone: string, cat: string, status: string) => {
      if (tab === "matches" || tab === "alerts") return;
      setIsFeedLoading(true);
      try {
        const list = await api.listItems({
          type: tab,
          q: q.trim() || undefined,
          zone: zone || undefined,
          category: cat || undefined,
          status: status || undefined,
          active_only: status === "",
        });
        setFeedItems(list);
      } finally {
        setIsFeedLoading(false);
      }
    },
    [],
  );

  const refreshCoreData = useCallback(async () => {
    const [allList, matchList] = await Promise.all([api.listItems(), api.listMatches()]);
    setAllItems(allList);
    setMatches(matchList);
  }, []);

  const refreshNotifications = useCallback(async () => {
    const tokens = Array.from(
      new Set([activeToken, ...submittedReports.map((r) => r.token)].filter(Boolean) as string[]),
    );
    if (tokens.length === 0 && !googleIdToken) {
      setNotifications([]);
      return;
    }
    try {
      const results =
        tokens.length > 0
          ? await Promise.all(
              tokens.map((tok, idx) =>
                api
                  .listNotifications(tok, idx === 0 ? googleIdToken : null)
                  .catch(() => [] as NotificationItem[]),
              ),
            )
          : [await api.listNotifications(null, googleIdToken).catch(() => [] as NotificationItem[])];
      const byId = new Map<string, NotificationItem>();
      for (const batch of results) {
        for (const n of batch) byId.set(n.id, n);
      }
      setNotifications(
        Array.from(byId.values()).sort(
          (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
        ),
      );
    } catch {
      // handled cleanly
    }
  }, [activeToken, submittedReports, googleIdToken]);

  useEffect(() => {
    function onScroll() {
      const y = window.scrollY;
      setScrolled((prev) => (prev ? y > 24 : y > 64));
    }
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    Promise.all([api.getSafeZones(), api.getDemoPersonas(), api.getHealth()])
      .then(([zones, demo, health]) => {
        setSafeZones(zones);
        setPersonas(demo);
        setStorageBackend(health.storage_backend);
      })
      .catch(() => {});
    void refreshCoreData();

    let unsubscribe: (() => void) | undefined;
    void initFirebaseAuth().then(({ enabled, auth }) => {
      setGoogleAuthEnabled(enabled);
      setFirebaseAuth(auth);
      if (auth) {
        unsubscribe = subscribeAuthState(auth, (user) => setGoogleUser(user));
      }
    });
    return () => {
      unsubscribe?.();
    };
  }, [refreshCoreData]);

  useEffect(() => {
    let cancelled = false;
    if (!googleUser) {
      setGoogleIdToken(null);
      setOwnedItemIds(new Set());
      return;
    }
    void getFirebaseIdToken(googleUser).then(async (tok) => {
      if (cancelled) return;
      setGoogleIdToken(tok);
      if (tok) {
        try {
          const ids = await api.getMyItemIds(tok);
          if (!cancelled) setOwnedItemIds(new Set(ids));
        } catch {
          // ignore
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, [googleUser]);

  useEffect(() => {
    function handleRefresh() {
      void refreshCoreData();
      void fetchFilteredItems(activeTab, searchQuery, zoneFilter, categoryFilter, statusFilter);
      void refreshNotifications();
      if (googleIdToken) {
        void api
          .getMyItemIds(googleIdToken)
          .then((ids) => setOwnedItemIds(new Set(ids)))
          .catch(() => {});
      }
    }
    window.addEventListener("focus", handleRefresh);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") handleRefresh();
    }, 10000);
    return () => {
      window.removeEventListener("focus", handleRefresh);
      window.clearInterval(timer);
    };
  }, [
    activeTab,
    searchQuery,
    zoneFilter,
    categoryFilter,
    statusFilter,
    googleIdToken,
    fetchFilteredItems,
    refreshCoreData,
    refreshNotifications,
  ]);

  useEffect(() => {
    void fetchFilteredItems(activeTab, searchQuery, zoneFilter, categoryFilter, statusFilter);
  }, [activeTab, searchQuery, zoneFilter, categoryFilter, statusFilter, fetchFilteredItems]);

  useEffect(() => {
    void refreshNotifications();
  }, [refreshNotifications]);

  function handleCreated(res: ItemCreateResponse) {
    const prefix = res.item.type === "lost" ? "My Lost" : "My Found";
    saveSessionReport({
      label: `${prefix}: ${res.item.title}`,
      type: res.item.type,
      itemId: res.item.id,
      token: res.reporter_token,
    });
    setStatusBanner(
      `Report "${res.item.title}" analyzed. DetectiveMatcherAgent found ${res.matches_found} match(es).`,
    );
    const nextTab: NavTab = res.matches_found > 0 ? "matches" : res.item.type;
    setActiveTab(nextTab);
    void refreshCoreData();
    void fetchFilteredItems(nextTab, searchQuery, zoneFilter, categoryFilter, statusFilter);
    workspaceRef.current?.scrollIntoView({ behavior: "smooth" });
  }

  async function handleClaimFoundItem(item: ItemPublic) {
    for (const report of submittedReports) {
      if (report.type !== "lost") continue;
      const existing = matches.find(
        (m) =>
          m.lost_item_id === report.itemId &&
          m.found_item_id === item.id &&
          (m.status === "candidate" || m.status === "verifying"),
      );
      if (existing) {
        setActivePersonaKey(`custom:${report.itemId}`);
        setVerifyState({ matchId: existing.id, token: report.token, mode: "quiz" });
        return;
      }
    }
    try {
      const res = await api.claimFoundItem(item.id, googleIdToken);
      saveSessionReport({
        label: `Claim: ${item.title}`,
        type: "lost",
        itemId: res.lost_item_id,
        token: res.claimant_token,
      });
      await refreshCoreData();
      if (googleIdToken) {
        void api
          .getMyItemIds(googleIdToken)
          .then((ids) => setOwnedItemIds(new Set(ids)))
          .catch(() => {});
      }
      setVerifyState({ matchId: res.match.id, token: res.claimant_token, mode: "quiz" });
    } catch (err) {
      setStatusBanner(err instanceof Error ? err.message : "Could not initiate claim.");
    }
  }

  function handleVerificationPassed(res: VerificationSubmitResponse) {
    if (res.handoff_pin) {
      saveMatchPin(res.match_id, res.handoff_pin);
    }
    setStatusBanner(
      "Ownership verified! Share your 6-digit OTP below so the other person can enter it and close the case.",
    );
    setActiveTab("matches");
    void refreshCoreData();
    void fetchFilteredItems(activeTab, searchQuery, zoneFilter, categoryFilter, statusFilter);
    void refreshNotifications();
  }

  async function handleMarkRead(id: string) {
    const tokens = Array.from(
      new Set([activeToken, ...submittedReports.map((r) => r.token)].filter(Boolean) as string[]),
    );
    for (const tok of tokens) {
      try {
        await api.markNotificationRead(id, tok, googleIdToken);
        await refreshNotifications();
        return;
      } catch {
        // try next token
      }
    }
    if (googleIdToken) {
      try {
        await api.markNotificationRead(id, null, googleIdToken);
        await refreshNotifications();
      } catch {
        // ignore
      }
    }
  }

  const sectionMeta =
    activeTab === "found"
      ? { title: "Found Items", bracket: "On Record", sub: "Blurred previews protect private ownership traits" }
      : activeTab === "lost"
        ? { title: "Lost Reports", bracket: "Sightings", sub: "Post sighting tips to help locate lost items" }
        : { title: "AI Detective", bracket: "Matches", sub: "Hybrid vector, geo-decay, and causal timestamp ranking" };

  return (
    <MotionConfig reducedMotion="user">
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>

      <SiteHeader
        scrolled={scrolled}
        activeTab={activeTab}
        foundCount={foundCount}
        lostCount={lostCount}
        matchCount={activeMatches.length}
        unreadCount={unreadCount}
        googleUser={googleUser}
        googleAuthEnabled={googleAuthEnabled}
        onSelectTab={(tab) => {
          setActiveTab(tab);
          workspaceRef.current?.scrollIntoView({ behavior: "smooth" });
        }}
        onOpenReport={setReportModalType}
        onSignIn={() => {
          if (!googleAuthEnabled || !firebaseAuth) {
            setStatusBanner("Google Sign-In is not configured yet (set VITE_FIREBASE_* env vars).");
            return;
          }
          void signInWithGoogle(firebaseAuth).catch((err) => {
            setStatusBanner(err instanceof Error ? err.message : "Google Sign-In failed.");
          });
        }}
        onSignOut={() => {
          if (firebaseAuth) void signOutGoogle(firebaseAuth);
        }}
      />

      <HeroSection
        onScrollToWorkspace={() => workspaceRef.current?.scrollIntoView({ behavior: "smooth" })}
      />

      <main id="main-content" ref={workspaceRef} className="workspace-wrap">
        {storageBackend === "memory" && (
          <div className="alert alert-info row-between" style={{ marginBottom: "14px" }}>
            <span>
              <strong>Note:</strong> Running with ephemeral in-memory storage. Set{" "}
              <code>STORAGE_BACKEND=firestore</code> + <code>FIREBASE_SERVICE_ACCOUNT_JSON</code>{" "}
              in your deployment environment so items persist across all accounts and devices.
            </span>
          </div>
        )}

        {statusBanner && (
          <div
            className="alert alert-info row-between"
            role="status"
            aria-live="polite"
            style={{ marginBottom: "18px" }}
          >
            <div>
              {statusBanner}
              {lastPin && (
                <span className="mono" style={{ marginLeft: "8px", fontWeight: 700 }}>
                  PIN: {lastPin}
                </span>
              )}
            </div>
            <button
              type="button"
              className="btn btn-ghost"
              style={{ padding: "2px 6px" }}
              onClick={() => setStatusBanner(null)}
              aria-label="Dismiss status message"
            >
              <X size={14} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>
        )}

        <FilterControlDeck
          searchQuery={searchQuery}
          zoneFilter={zoneFilter}
          statusFilter={statusFilter}
          categoryFilter={categoryFilter}
          safeZones={safeZones}
          personas={personas}
          submittedReports={submittedReports}
          activePersonaKey={activePersonaKey}
          onSearchChange={setSearchQuery}
          onZoneChange={setZoneFilter}
          onStatusChange={setStatusFilter}
          onCategoryChange={setCategoryFilter}
          onSelectPersona={setActivePersonaKey}
        />

        {activeTab === "alerts" ? (
          <NotificationTray notifications={notifications} onMarkRead={handleMarkRead} />
        ) : (
          <>
            <div className="section-heading-row">
              <div>
                <h2 className="section-heading">
                  {sectionMeta.title} <span className="hero-bracket">{sectionMeta.bracket}</span>
                </h2>
              </div>
              <div className="row-wrap">
                <p className="section-sub">{sectionMeta.sub}</p>
                <button
                  type="button"
                  className="pill-btn"
                  onClick={() => {
                    void refreshCoreData();
                    void fetchFilteredItems(
                      activeTab,
                      searchQuery,
                      zoneFilter,
                      categoryFilter,
                      statusFilter,
                    );
                  }}
                >
                  <RefreshCw size={11} strokeWidth={1.75} aria-hidden="true" />
                  Refresh
                </button>
              </div>
            </div>

            <DetectiveFeed
              activeTab={activeTab}
              items={feedItems}
              allItems={allItems}
              matches={activeMatches}
              activeToken={activeToken}
              activeItemId={activeItemId}
              tokenByItemId={tokenByItemId}
              ownedItemIds={ownedItemIds}
              idToken={googleIdToken}
              pinsByMatch={pinsByMatch}
              onClaimFoundItem={(item) => void handleClaimFoundItem(item)}
              onStartVerification={(match, mode = "quiz", overrideToken) => {
                const tok =
                  overrideToken ?? tokenByItemId[match.lost_item_id] ?? activeToken ?? null;
                if (tok || googleIdToken) {
                  setVerifyState({ matchId: match.id, token: tok, mode });
                }
              }}
              onOpenFinderModal={(match, finderToken) =>
                setFinderModalState({
                  match,
                  finderToken: finderToken ?? tokenByItemId[match.found_item_id] ?? null,
                })
              }
              onPinIssued={saveMatchPin}
              onHandoffConfirmed={(msg) => {
                setStatusBanner(msg);
                setLastPin(null);
                void refreshCoreData();
                void refreshNotifications();
              }}
              isLoading={isFeedLoading}
            />
          </>
        )}
      </main>

      <SiteFooter />

      {reportModalType && (
        <ReportForm
          initialType={reportModalType}
          safeZones={safeZones}
          contactEmail={googleUser?.email ?? null}
          idToken={googleIdToken}
          onClose={() => setReportModalType(null)}
          onSubmittingChange={setIsSubmittingReport}
          onCreated={(res) => {
            handleCreated(res);
            if (googleIdToken) {
              setOwnedItemIds((prev) => new Set(prev).add(res.item.id));
            }
          }}
        />
      )}

      <MultiStepLoader active={isSubmittingReport} />

      {verifyState && (
        <VerificationModal
          matchId={verifyState.matchId}
          token={verifyState.token}
          idToken={googleIdToken}
          mode={verifyState.mode}
          onClose={() => setVerifyState(null)}
          onPassed={handleVerificationPassed}
          onAppealed={() => {
            setStatusBanner("Manual review appeal sent to the finder for approval.");
            void refreshCoreData();
          }}
        />
      )}

      {finderModalState && (finderModalState.finderToken || googleIdToken) && (
        <RecoveryCard
          matchId={finderModalState.match.id}
          matchStatus={finderModalState.match.status}
          finderToken={finderModalState.finderToken}
          idToken={googleIdToken}
          onClose={() => setFinderModalState(null)}
          onUpdated={(msg, approved) => {
            setStatusBanner(msg);
            if (approved) setActiveTab("matches");
            void refreshCoreData();
            void fetchFilteredItems(activeTab, searchQuery, zoneFilter, categoryFilter, statusFilter);
            void refreshNotifications();
          }}
        />
      )}
    </MotionConfig>
  );
}
