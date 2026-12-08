import React from "react";
import { motion } from "motion/react";
import type { User } from "firebase/auth";
import { LogOut, Plus } from "lucide-react";

export type NavTab = "found" | "lost" | "matches" | "alerts";

interface SiteHeaderProps {
  scrolled: boolean;
  activeTab: NavTab;
  foundCount: number;
  lostCount: number;
  matchCount: number;
  unreadCount: number;
  googleUser: User | null;
  googleAuthEnabled: boolean;
  onSelectTab: (tab: NavTab) => void;
  onOpenReport: (type: "lost" | "found") => void;
  onSignIn: () => void;
  onSignOut: () => void;
}

export const SiteHeader: React.FC<SiteHeaderProps> = ({
  scrolled,
  activeTab,
  foundCount,
  lostCount,
  matchCount,
  unreadCount,
  googleUser,
  googleAuthEnabled,
  onSelectTab,
  onOpenReport,
  onSignIn,
  onSignOut,
}) => {
  const navTabs = [
    { id: "found", label: "Found", count: foundCount, isAlert: false },
    { id: "lost", label: "Lost", count: lostCount, isAlert: false },
    { id: "matches", label: "Matches", count: matchCount, isAlert: false },
    { id: "alerts", label: "Alerts", count: unreadCount, isAlert: unreadCount > 0 },
  ] as const;

  return (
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
            {navTabs.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  className="nav-tab"
                  aria-current={isActive ? "page" : undefined}
                  onClick={() => onSelectTab(tab.id)}
                >
                  {tab.label}
                  <span className={`nav-count ${tab.isAlert ? "nav-count-alert" : ""}`}>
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
              onClick={() => onOpenReport("found")}
            >
              <Plus size={14} strokeWidth={1.75} aria-hidden="true" />
              Found
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => onOpenReport("lost")}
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
                  onClick={onSignOut}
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
                onClick={onSignIn}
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
  );
};
