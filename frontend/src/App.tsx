import { useCallback, useEffect, useRef, useState } from "react";
import { motion, MotionConfig } from "motion/react";
import type { Auth, User } from "firebase/auth";
import { ArrowDown, LogOut, Plus, RefreshCw, ShieldCheck, X } from "lucide-react";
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
import { NotificationTray } from "./components/NotificationTray";
import { RecoveryCard } from "./components/RecoveryCard";
import { ReportForm } from "./components/ReportForm";
import { VerificationModal } from "./components/VerificationModal";
import { MultiStepLoader } from "./components/ui/MultiStepLoader";
import { SearchBar } from "./components/ui/SearchBar";
import CircularText from "./components/ui/CircularText";
import {
  getFirebaseIdToken,
  initFirebaseAuth,
  signInWithGoogle,
  signOutGoogle,
  subscribeAuthState,
} from "./utils/firebaseAuth";

interface SubmittedReport {
  label: string;
  type: "lost" | "found";
  itemId: string;
  token: string;
}

type NavTab = "found" | "lost" | "matches" | "alerts";

const STORAGE_KEY = "lfd_submitted_reports";
const PINS_STORAGE_KEY = "lfd_match_pins";
const CATEGORIES = ["", "electronics", "wallet", "keys", "bag", "accessory", "other"];
const STATUS_FILTERS = [
  { value: "", label: "All" },
  { value: "open", label: "Open" },
  { value: "matched", label: "Matched" },
  { value: "recovered", label: "Recovered" },
];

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
    ? submittedReports.find((r) => `custom:${r.itemId}` === activePersonaKey) ?? null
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
      .catch(() => {
        // handled cleanly
      });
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
        for (const n of batch) {
          byId.set(n.id, n);
        }
      }
      const merged = Array.from(byId.values()).sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
      );
      setNotifications(merged);
    } catch {
      // handled cleanly
    }
  }, [activeToken, submittedReports, googleIdToken]);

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

  // Auto-refresh feed & appeals across sessions on focus or gentle 10s interval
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
      if (document.visibilityState === "visible") {
        handleRefresh();
      }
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
    // Reuse an existing active claim from this browser instead of creating duplicate Direct Claims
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

  return (
    <MotionConfig reducedMotion="user">
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>

      <header className={`studio-header ${scrolled ? "is-scrolled" : ""}`}>
        <div className="header-shell">
          <div className="header-inner">
            <button
              type="button"
              className="brand-link"
              onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
            >
              <span className="brand-wordmark">SCOUT&reg;</span>
              <span className="bracket">AI Lost &amp; Found</span>
            </button>

            <nav className="studio-nav" aria-label="Primary Sections">
              {(
                [
                  { id: "found", label: "Found", count: foundCount },
                  { id: "lost", label: "Lost", count: lostCount },
                  { id: "matches", label: "Matches", count: activeMatches.length },
                  {
                    id: "alerts",
                    label: "Alerts",
                    count: unreadCount,
                    isAlert: unreadCount > 0,
                  },
                ] as const
              ).map((tab) => {
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    className="nav-tab"
                    aria-current={isActive ? "page" : undefined}
                    onClick={() => {
                      setActiveTab(tab.id);
                      workspaceRef.current?.scrollIntoView({ behavior: "smooth" });
                    }}
                  >
                    {tab.label}
                    <span
                      className={`nav-count ${"isAlert" in tab && tab.isAlert ? "nav-count-alert" : ""}`}
                    >
                      ({tab.count})
                    </span>
                    {isActive && (
                      <motion.span
                        layoutId="nav-active-underline"
                        className="nav-active-underline"
                        transition={{ type: "spring", stiffness: 420, damping: 32 }}
                      />
                    )}
                  </button>
                );
              })}
            </nav>

            <div className="header-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setReportModalType("found")}
              >
                <Plus size={14} strokeWidth={1.75} aria-hidden="true" />
                Found
              </button>
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => setReportModalType("lost")}
              >
                <Plus size={14} strokeWidth={1.75} aria-hidden="true" />
                Lost
              </button>

              {googleUser ? (
                <div className="row-wrap" style={{ gap: "6px" }}>
                  <span className="auth-user-pill">
                    {googleUser.photoURL && (
                      <img
                        src={googleUser.photoURL}
                        alt=""
                        className="auth-avatar"
                        referrerPolicy="no-referrer"
                      />
                    )}
                    <span>{googleUser.displayName ?? googleUser.email ?? "Signed in"}</span>
                  </span>
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => {
                      if (firebaseAuth) void signOutGoogle(firebaseAuth);
                    }}
                    aria-label="Sign out of Google"
                  >
                    <LogOut size={13} strokeWidth={1.5} aria-hidden="true" />
                    Out
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="btn btn-outline auth-btn"
                  aria-disabled={!googleAuthEnabled}
                  title={
                    googleAuthEnabled
                      ? "Sign in with your Google account"
                      : "Google Sign-In unavailable: configure VITE_FIREBASE_* env vars"
                  }
                  onClick={() => {
                    if (!googleAuthEnabled || !firebaseAuth) {
                      setStatusBanner(
                        "Google Sign-In is not configured yet (set VITE_FIREBASE_* env vars).",
                      );
                      return;
                    }
                    void signInWithGoogle(firebaseAuth).catch((err) => {
                      setStatusBanner(
                        err instanceof Error ? err.message : "Google Sign-In failed.",
                      );
                    });
                  }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.91 6.72-4.91Z"
                    />
                  </svg>
                  Continue with Google
                </button>
              )}
            </div>
          </div>
        </div>
      </header>

      <section className="hero-band" aria-label="Overview">
        <div className="hero-inner">
          <div className="hero-top-meta">
            <span className="bracket">Autonomous Recovery</span>
            <span>Google GenAI / ADK / Firestore</span>
          </div>

          <div className="hero-headline-wrap">
            <h1 className="hero-headline">
              Not Here
              <br />
              <span className="hero-inline-pill">
                <ShieldCheck size={13} strokeWidth={1.75} aria-hidden="true" />
                Scout
              </span>
              To Lose
              <br />
              What&apos;s <span className="hero-bracket">Yours</span>
            </h1>
          </div>

          <div className="hero-bottom-stamp">
            <CircularText
              text="SCOUT ✦ AI LOST & FOUND ✦ SCROLL DOWN ✦ "
              onHover="speedUp"
              direction="clockwise"
              spinDuration={18}
              size={136}
              fontSize={10.5}
              fontWeight={700}
              color="#111111"
              ring
              ringColor="#b92b1c"
              draggable
              hoverTilt={16}
              className="mono"
            >
              <button
                type="button"
                className="hero-stamp-btn"
                aria-label="Scroll to live feed"
                onClick={() => workspaceRef.current?.scrollIntoView({ behavior: "smooth" })}
              >
                <ArrowDown size={18} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </CircularText>
          </div>
        </div>
      </section>

      <section className="dark-band" aria-label="How Scout Works">
        <div className="dark-band-inner">
          <div className="dark-step">
            <div className="dark-step-num">[ 01 INTAKE VISION ]</div>
            <h2 className="dark-step-title">Privacy-First Analysis</h2>
            <p className="dark-step-desc">
              Found photos are Gaussian-blurred publicly while private clues stay redacted.
            </p>
          </div>
          <div className="dark-step">
            <div className="dark-step-num">[ 02 EMBEDDING 2 ]</div>
            <h2 className="dark-step-title">Semantic Vector Gate</h2>
            <p className="dark-step-desc">
              Multimodal embeddings filter unrelated items even at identical locations.
            </p>
          </div>
          <div className="dark-step">
            <div className="dark-step-num">[ 03 VERIFICATION ]</div>
            <h2 className="dark-step-title">3-Question Challenge</h2>
            <p className="dark-step-desc">
              Human-memorable questions and manual review appeals verify rightful owners.
            </p>
          </div>
          <div className="dark-step">
            <div className="dark-step-num">[ 04 SAFE HANDOFF ]</div>
            <h2 className="dark-step-title">6-Digit PIN Pickup</h2>
            <p className="dark-step-desc">
              Grounded campus safe zones with Google Maps links and one-time PIN confirmation.
            </p>
          </div>
        </div>
      </section>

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

        <section className="control-deck" aria-label="Search, Filters, and Active Session">
          <div className="deck-top">
            <SearchBar value={searchQuery} onChange={setSearchQuery} />

            <select
              aria-label="Filter by campus zone"
              value={zoneFilter}
              onChange={(e) => setZoneFilter(e.target.value)}
            >
              <option value="">All Campus Zones</option>
              {safeZones.map((z) => (
                <option key={z.name} value={z.name}>
                  {z.name}
                </option>
              ))}
            </select>

            <div className="filter-group" role="group" aria-label="Filter by status">
              {STATUS_FILTERS.map((sf) => {
                const isSelected = statusFilter === sf.value;
                return (
                  <span key={sf.value || "all"} className="status-pill-wrap">
                    {isSelected && (
                      <motion.span
                        layoutId="status-active-pill"
                        className="status-pill-bg"
                        transition={{ type: "spring", stiffness: 420, damping: 32 }}
                      />
                    )}
                    <button
                      type="button"
                      className="pill-btn"
                      aria-pressed={isSelected}
                      onClick={() => setStatusFilter(sf.value)}
                    >
                      {sf.label}
                    </button>
                  </span>
                );
              })}
            </div>
          </div>

          <div className="deck-bottom">
            <div className="filter-group" role="group" aria-label="Filter by category">
              <span className="bracket" style={{ marginRight: "4px" }}>
                Category
              </span>
              {CATEGORIES.map((c) => (
                <button
                  key={c || "all"}
                  type="button"
                  className="pill-btn"
                  aria-pressed={categoryFilter === c}
                  onClick={() => setCategoryFilter(c)}
                >
                  {c ? c : "All"}
                </button>
              ))}
            </div>

            {(Object.keys(personas).length > 0 || submittedReports.length > 0) && (
              <div className="filter-group" role="group" aria-label="Active Session">
                <span className="bracket" style={{ marginRight: "4px" }}>
                  Session
                </span>
                {Object.entries(personas).map(([key, persona]) => (
                  <button
                    key={key}
                    type="button"
                    className="pill-btn"
                    aria-pressed={activePersonaKey === key}
                    onClick={() => setActivePersonaKey(key)}
                  >
                    {persona.label}
                  </button>
                ))}
                {submittedReports.map((report) => {
                  const key = `custom:${report.itemId}`;
                  return (
                    <button
                      key={key}
                      type="button"
                      className="pill-btn"
                      aria-pressed={activePersonaKey === key}
                      onClick={() => setActivePersonaKey(key)}
                    >
                      {report.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {activeTab === "alerts" ? (
          <NotificationTray notifications={notifications} onMarkRead={handleMarkRead} />
        ) : (
          <>
            <div className="section-heading-row">
              <div>
                <h2 className="section-heading">
                  {activeTab === "found" ? (
                    <>
                      Found Items <span className="hero-bracket">On Record</span>
                    </>
                  ) : activeTab === "lost" ? (
                    <>
                      Lost Reports <span className="hero-bracket">Sightings</span>
                    </>
                  ) : (
                    <>
                      AI Detective <span className="hero-bracket">Matches</span>
                    </>
                  )}
                </h2>
              </div>
              <div className="row-wrap">
                <p className="section-sub">
                  {activeTab === "found"
                    ? "Blurred previews protect private ownership traits"
                    : activeTab === "lost"
                      ? "Post sighting tips to help locate lost items"
                      : "Hybrid vector, geo-decay, and causal timestamp ranking"}
                </p>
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
              onPinIssued={(matchId, pin) => {
                saveMatchPin(matchId, pin);
              }}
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

      <footer className="studio-footer">
        <div className="footer-grid">
          <div>
            <p className="footer-col-title">Scout Platform</p>
            <p style={{ margin: 0, maxWidth: "360px" }}>
              Autonomous multi-agent lost and found recovery built with Google GenAI, Google ADK,
              Cloud Firestore, and Firebase Auth.
            </p>
          </div>
          <div>
            <p className="footer-col-title">Safe Zones</p>
            <div className="stack-sm" style={{ gap: "4px" }}>
              <span>Main Library Security Desk</span>
              <span>Student Union Hub</span>
              <span>Engineering Quad Desk</span>
              <span>Campus Athletics Desk</span>
            </div>
          </div>
          <div>
            <p className="footer-col-title">Architecture</p>
            <div className="stack-sm" style={{ gap: "4px" }}>
              <span>FastAPI + Pydantic v2</span>
              <span>React 18 + Motion</span>
              <span>WCAG 2.1 AA Compliant</span>
            </div>
          </div>
        </div>
        <div
          className="footer-giant-wordmark"
          aria-hidden="true"
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            e.currentTarget.style.setProperty("--mx", `${e.clientX - rect.left}px`);
            e.currentTarget.style.setProperty("--my", `${e.clientY - rect.top}px`);
            e.currentTarget.dataset.hovered = "true";
          }}
          onMouseLeave={(e) => {
            delete e.currentTarget.dataset.hovered;
          }}
        >
          <span className="footer-wordmark-base">SCOUT</span>
          <span className="footer-wordmark-glow">SCOUT</span>
        </div>
      </footer>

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
            setStatusBanner(
              "Manual review appeal sent to the finder for approval.",
            );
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
            if (approved) {
              setActiveTab("matches");
            }
            void refreshCoreData();
            void fetchFilteredItems(activeTab, searchQuery, zoneFilter, categoryFilter, statusFilter);
            void refreshNotifications();
          }}
        />
      )}
    </MotionConfig>
  );
}
