import { useCallback, useEffect, useState } from "react";
import { motion, MotionConfig } from "motion/react";
import type { Auth, User } from "firebase/auth";
import {
  Bell,
  LogOut,
  Menu,
  PackageSearch,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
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
import {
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
const CATEGORIES = ["", "electronics", "wallet", "keys", "bag", "accessory", "other"];
const STATUS_FILTERS = [
  { value: "", label: "All" },
  { value: "open", label: "Open" },
  { value: "matched", label: "Matched" },
  { value: "recovered", label: "Recovered" },
];

function loadSubmittedReports(): SubmittedReport[] {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [safeZones, setSafeZones] = useState<SafeZone[]>([]);
  const [personas, setPersonas] = useState<Record<string, DemoPersona>>({});
  const [submittedReports, setSubmittedReports] = useState<SubmittedReport[]>(loadSubmittedReports);
  const [activePersonaKey, setActivePersonaKey] = useState<string>("owner");

  const [activeTab, setActiveTab] = useState<NavTab>("found");
  const [searchQuery, setSearchQuery] = useState("");
  const [zoneFilter, setZoneFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [feedItems, setFeedItems] = useState<ItemPublic[]>([]);
  const [allItems, setAllItems] = useState<ItemPublic[]>([]);
  const [matches, setMatches] = useState<MatchPublic[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  const [reportModalType, setReportModalType] = useState<"lost" | "found" | null>(null);
  const [isSubmittingReport, setIsSubmittingReport] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [verifyState, setVerifyState] = useState<{
    matchId: string;
    token: string;
    mode: "quiz" | "claim_pin";
  } | null>(null);
  const [finderModalMatch, setFinderModalMatch] = useState<MatchPublic | null>(null);
  const [lastPin, setLastPin] = useState<string | null>(null);
  const [firebaseAuth, setFirebaseAuth] = useState<Auth | null>(null);
  const [googleAuthEnabled, setGoogleAuthEnabled] = useState(false);
  const [googleUser, setGoogleUser] = useState<User | null>(null);

  const selectedCustom = activePersonaKey.startsWith("custom:")
    ? submittedReports.find((r) => `custom:${r.itemId}` === activePersonaKey) ?? null
    : null;

  const activeToken = selectedCustom
    ? selectedCustom.token
    : (personas[activePersonaKey]?.reporter_token ?? null);

  const activeItemId = selectedCustom
    ? selectedCustom.itemId
    : (personas[activePersonaKey]?.item_id ?? null);

  const unreadCount = notifications.filter((n) => !n.read).length;
  const foundCount = allItems.filter((i) => i.type === "found").length;
  const lostCount = allItems.filter((i) => i.type === "lost").length;

  const saveSessionReport = useCallback((entry: SubmittedReport) => {
    setSubmittedReports((prev) => {
      const next = [entry, ...prev.filter((r) => r.itemId !== entry.itemId)];
      try {
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
    setActivePersonaKey(`custom:${entry.itemId}`);
  }, []);

  const fetchFilteredItems = useCallback(
    async (tab: NavTab, q: string, zone: string, cat: string, status: string) => {
      if (tab === "matches" || tab === "alerts") return;
      const list = await api.listItems({
        type: tab,
        q: q.trim() || undefined,
        zone: zone || undefined,
        category: cat || undefined,
        status: status || undefined,
      });
      setFeedItems(list);
    },
    [],
  );

  const refreshCoreData = useCallback(async () => {
    const [allList, matchList] = await Promise.all([api.listItems(), api.listMatches()]);
    setAllItems(allList);
    setMatches(matchList);
  }, []);

  useEffect(() => {
    Promise.all([api.getSafeZones(), api.getDemoPersonas()])
      .then(([zones, demo]) => {
        setSafeZones(zones);
        setPersonas(demo);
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

  useEffect(() => {
    void fetchFilteredItems(activeTab, searchQuery, zoneFilter, categoryFilter, statusFilter);
  }, [activeTab, searchQuery, zoneFilter, categoryFilter, statusFilter, fetchFilteredItems]);

  useEffect(() => {
    if (!activeToken) {
      setNotifications([]);
      return;
    }
    void api.listNotifications(activeToken).then(setNotifications);
  }, [activeToken]);

  function handleCreated(res: ItemCreateResponse) {
    const prefix = res.item.type === "lost" ? "My Lost" : "My Found";
    saveSessionReport({
      label: `${prefix}: ${res.item.title}`,
      type: res.item.type,
      itemId: res.item.id,
      token: res.reporter_token,
    });
    setStatusBanner(
      `Report "${res.item.title}" processed. DetectiveMatcherAgent found ${res.matches_found} match(es).`,
    );
    const nextTab: NavTab = res.matches_found > 0 ? "matches" : res.item.type;
    setActiveTab(nextTab);
    void refreshCoreData();
    void fetchFilteredItems(nextTab, searchQuery, zoneFilter, categoryFilter, statusFilter);
  }

  async function handleClaimFoundItem(item: ItemPublic) {
    try {
      const res = await api.claimFoundItem(item.id);
      saveSessionReport({
        label: `Claim: ${item.title}`,
        type: "lost",
        itemId: res.lost_item_id,
        token: res.claimant_token,
      });
      await refreshCoreData();
      setVerifyState({ matchId: res.match.id, token: res.claimant_token, mode: "quiz" });
    } catch (err) {
      setStatusBanner(err instanceof Error ? err.message : "Could not initiate claim.");
    }
  }

  function handleVerificationPassed(res: VerificationSubmitResponse) {
    if (res.handoff_pin) {
      setLastPin(res.handoff_pin);
    }
    setStatusBanner(
      "Ownership verified! Switch to the Finder persona in the sidebar to confirm the 6-digit PIN.",
    );
    void refreshCoreData();
    if (activeToken) {
      void api.listNotifications(activeToken).then(setNotifications);
    }
  }

  async function handleMarkRead(id: string) {
    if (!activeToken) return;
    await api.markNotificationRead(id, activeToken);
    const updated = await api.listNotifications(activeToken);
    setNotifications(updated);
  }

  return (
    <MotionConfig reducedMotion="user">
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>

      <div className="app-shell">
        <div
          className={`sidebar-backdrop ${sidebarOpen ? "open" : ""}`}
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />

        <aside className={`sidebar ${sidebarOpen ? "open" : ""}`} aria-label="Primary Navigation">
          <div>
            <div className="brand">
              <span className="brand-mark" aria-hidden="true">
                <ShieldCheck size={18} strokeWidth={1.5} />
              </span>
              <div>
                <h1 className="brand-title">Unlost</h1>
                <p className="brand-sub">AI Lost &amp; Found</p>
              </div>
            </div>

            <div className="cta-stack">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  setReportModalType("found");
                  setSidebarOpen(false);
                }}
              >
                <Plus size={15} strokeWidth={1.5} aria-hidden="true" />
                Found Something
              </button>
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => {
                  setReportModalType("lost");
                  setSidebarOpen(false);
                }}
              >
                <Plus size={15} strokeWidth={1.5} aria-hidden="true" />
                Lost Something
              </button>
            </div>

            <nav className="nav-list" aria-label="Sections">
              {(
                [
                  { id: "found", label: "Found Feed", icon: PackageSearch, count: foundCount },
                  { id: "lost", label: "Lost Feed", icon: Search, count: lostCount },
                  { id: "matches", label: "AI Matches", icon: Sparkles, count: matches.length },
                  {
                    id: "alerts",
                    label: "Alerts",
                    icon: Bell,
                    count: unreadCount,
                    isAlert: unreadCount > 0,
                  },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    className="nav-item"
                    aria-current={isActive ? "page" : undefined}
                    onClick={() => {
                      setActiveTab(tab.id);
                      setSidebarOpen(false);
                    }}
                  >
                    {isActive && (
                      <motion.span
                        layoutId="nav-active-pill"
                        className="nav-active-bg"
                        transition={{ type: "spring", stiffness: 420, damping: 32 }}
                      />
                    )}
                    <span className="nav-item-left">
                      <Icon size={16} strokeWidth={1.5} aria-hidden="true" />
                      {tab.label}
                    </span>
                    <span
                      className={`count-pill ${
                        "isAlert" in tab && tab.isAlert ? "count-pill-alert" : ""
                      }`}
                    >
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </nav>

            <div className="stack-md">
              <div>
                <p className="sidebar-section-label">Campus Zone</p>
                <select
                  aria-label="Filter by campus zone"
                  value={zoneFilter}
                  onChange={(e) => setZoneFilter(e.target.value)}
                >
                  <option value="">All Zones</option>
                  {safeZones.map((z) => (
                    <option key={z.name} value={z.name}>
                      {z.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <p className="sidebar-section-label">Category</p>
                <div className="category-pills" role="group" aria-label="Filter by category">
                  {CATEGORIES.map((c) => (
                    <button
                      key={c || "all"}
                      type="button"
                      className="pill-btn"
                      aria-pressed={categoryFilter === c}
                      onClick={() => setCategoryFilter(c)}
                    >
                      {c ? c.charAt(0).toUpperCase() + c.slice(1) : "All"}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="persona-card" aria-label="Active Account and Demo Persona">
            <p className="sidebar-section-label">Active Session</p>
            <div className="persona-list">
              {Object.entries(personas).map(([key, persona]) => (
                <button
                  key={key}
                  type="button"
                  className="persona-btn"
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
                    className="persona-btn"
                    aria-pressed={activePersonaKey === key}
                    onClick={() => setActivePersonaKey(key)}
                  >
                    {report.label}
                  </button>
                );
              })}
            </div>
          </div>
        </aside>

        <div className="workspace">
          <header className="top-bar">
            <button
              type="button"
              className="btn btn-outline mobile-menu-btn"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation menu"
            >
              <Menu size={18} strokeWidth={1.5} aria-hidden="true" />
            </button>

            <SearchBar value={searchQuery} onChange={setSearchQuery} />

            <div className="topbar-right">
              <div className="status-pills" role="group" aria-label="Filter by status">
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
                    style={{ padding: "6px 10px" }}
                    onClick={() => {
                      if (firebaseAuth) void signOutGoogle(firebaseAuth);
                    }}
                    aria-label="Sign out of Google"
                  >
                    <LogOut size={14} strokeWidth={1.5} aria-hidden="true" />
                    Sign out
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
                  <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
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
          </header>

          <main id="main-content" className="main-content">
            {statusBanner && (
              <div
                className="alert alert-info row-between"
                role="status"
                aria-live="polite"
                style={{ marginBottom: "16px" }}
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

            {activeTab === "alerts" ? (
              <NotificationTray notifications={notifications} onMarkRead={handleMarkRead} />
            ) : (
              <>
                <div className="page-header">
                  <div>
                    <h2 className="page-title">
                      {activeTab === "found"
                        ? "Found Items"
                        : activeTab === "lost"
                          ? "Lost Items"
                          : "AI Detective Matches"}
                    </h2>
                    <p className="page-hint">
                      {activeTab === "found"
                        ? "Photos are privacy-blurred until ownership is verified."
                        : activeTab === "lost"
                          ? "Share sighting tips to help owners locate their items."
                          : "Ranked by multimodal vector, campus location, and causal time."}
                    </p>
                  </div>
                </div>

                <DetectiveFeed
                  activeTab={activeTab}
                  items={feedItems}
                  allItems={allItems}
                  matches={matches}
                  activeToken={activeToken}
                  activeItemId={activeItemId}
                  onClaimFoundItem={(item) => void handleClaimFoundItem(item)}
                  onStartVerification={(match, mode = "quiz") => {
                    if (activeToken) {
                      setVerifyState({ matchId: match.id, token: activeToken, mode });
                    }
                  }}
                  onOpenFinderModal={(match) => setFinderModalMatch(match)}
                />
              </>
            )}
          </main>
        </div>
      </div>

      {reportModalType && (
        <ReportForm
          initialType={reportModalType}
          safeZones={safeZones}
          contactEmail={googleUser?.email ?? null}
          onClose={() => setReportModalType(null)}
          onSubmittingChange={setIsSubmittingReport}
          onCreated={handleCreated}
        />
      )}

      <MultiStepLoader active={isSubmittingReport} />

      {verifyState && (
        <VerificationModal
          matchId={verifyState.matchId}
          token={verifyState.token}
          mode={verifyState.mode}
          onClose={() => setVerifyState(null)}
          onPassed={handleVerificationPassed}
          onAppealed={() => {
            setStatusBanner(
              "Manual review appeal sent! Switch to the Finder persona to approve or decline.",
            );
            void refreshCoreData();
          }}
        />
      )}

      {finderModalMatch && activeToken && (
        <RecoveryCard
          matchId={finderModalMatch.id}
          matchStatus={finderModalMatch.status}
          finderToken={activeToken}
          onClose={() => setFinderModalMatch(null)}
          onUpdated={(msg) => {
            setStatusBanner(msg);
            void refreshCoreData();
            void api.listNotifications(activeToken).then(setNotifications);
          }}
        />
      )}
    </MotionConfig>
  );
}
