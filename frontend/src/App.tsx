import { useCallback, useEffect, useState } from "react";
import {
  Bell,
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
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [verifyState, setVerifyState] = useState<{
    matchId: string;
    token: string;
    mode: "quiz" | "claim_pin";
  } | null>(null);
  const [finderModalMatch, setFinderModalMatch] = useState<MatchPublic | null>(null);
  const [lastPin, setLastPin] = useState<string | null>(null);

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
    <>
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
                <h1 className="brand-title">Lost &amp; Found</h1>
                <p className="brand-sub">AI Campus Detective</p>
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
              <button
                type="button"
                className="nav-item"
                aria-current={activeTab === "found" ? "page" : undefined}
                onClick={() => {
                  setActiveTab("found");
                  setSidebarOpen(false);
                }}
              >
                <span className="nav-item-left">
                  <PackageSearch size={16} strokeWidth={1.5} aria-hidden="true" />
                  Found Feed
                </span>
                <span className="count-pill">{foundCount}</span>
              </button>

              <button
                type="button"
                className="nav-item"
                aria-current={activeTab === "lost" ? "page" : undefined}
                onClick={() => {
                  setActiveTab("lost");
                  setSidebarOpen(false);
                }}
              >
                <span className="nav-item-left">
                  <Search size={16} strokeWidth={1.5} aria-hidden="true" />
                  Lost Feed
                </span>
                <span className="count-pill">{lostCount}</span>
              </button>

              <button
                type="button"
                className="nav-item"
                aria-current={activeTab === "matches" ? "page" : undefined}
                onClick={() => {
                  setActiveTab("matches");
                  setSidebarOpen(false);
                }}
              >
                <span className="nav-item-left">
                  <Sparkles size={16} strokeWidth={1.5} aria-hidden="true" />
                  AI Matches
                </span>
                <span className="count-pill">{matches.length}</span>
              </button>

              <button
                type="button"
                className="nav-item"
                aria-current={activeTab === "alerts" ? "page" : undefined}
                onClick={() => {
                  setActiveTab("alerts");
                  setSidebarOpen(false);
                }}
              >
                <span className="nav-item-left">
                  <Bell size={16} strokeWidth={1.5} aria-hidden="true" />
                  Alerts
                </span>
                <span className={`count-pill ${unreadCount > 0 ? "count-pill-alert" : ""}`}>
                  {unreadCount}
                </span>
              </button>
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

            <div className="search-wrap" role="search" aria-label="AI Semantic Search">
              <span className="search-icon" aria-hidden="true">
                <Search size={16} strokeWidth={1.5} />
              </span>
              <input
                type="search"
                className="search-input"
                aria-label="AI semantic search"
                placeholder="Search items semantically (e.g., silver laptop, blue bottle)..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              {searchQuery ? (
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ position: "absolute", right: "4px", padding: "4px 6px" }}
                  onClick={() => setSearchQuery("")}
                  aria-label="Clear search"
                >
                  <X size={14} strokeWidth={1.5} aria-hidden="true" />
                </button>
              ) : (
                <span className="search-badge">
                  <Sparkles size={11} strokeWidth={1.5} aria-hidden="true" />
                  AI Search
                </span>
              )}
            </div>

            <div className="status-pills" role="group" aria-label="Filter by status">
              {STATUS_FILTERS.map((sf) => (
                <button
                  key={sf.value || "all"}
                  type="button"
                  className="pill-btn"
                  aria-pressed={statusFilter === sf.value}
                  onClick={() => setStatusFilter(sf.value)}
                >
                  {sf.label}
                </button>
              ))}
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
          onClose={() => setReportModalType(null)}
          onCreated={handleCreated}
        />
      )}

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
    </>
  );
}
