import React from "react";
import { Bell, CheckCircle2, MapPin } from "lucide-react";
import { NotificationItem } from "../api/client";

interface NotificationTrayProps {
  notifications: NotificationItem[];
  onMarkRead: (id: string) => void;
}

export const NotificationTray: React.FC<NotificationTrayProps> = ({
  notifications,
  onMarkRead,
}) => {
  const unreadCount = notifications.filter((n) => !n.read).length;

  return (
    <section className="stack-md" aria-labelledby="alerts-heading">
      <div className="section-heading-row" style={{ marginBottom: 0 }}>
        <div>
          <h2 id="alerts-heading" className="section-heading">
            Alerts <span className="hero-bracket">Live Feed</span>
          </h2>
          <p className="section-sub">
            {unreadCount} unread notification{unreadCount === 1 ? "" : "s"} for the active session
          </p>
        </div>
      </div>

      <div aria-live="polite" className="stack-sm">
        {notifications.length === 0 ? (
          <div className="match-card" style={{ textAlign: "center", padding: "32px 16px" }}>
            <div style={{ color: "var(--text-secondary)", marginBottom: "6px" }}>
              <Bell size={22} strokeWidth={1.5} aria-hidden="true" />
            </div>
            <p style={{ margin: 0, color: "var(--text-secondary)" }}>
              No alerts yet for this session. Switch personas in the sidebar or submit a report.
            </p>
          </div>
        ) : (
          notifications.map((n) => (
            <article
              key={n.id}
              className="match-card"
              style={{
                borderColor: n.read ? "var(--border-subtle)" : "var(--accent-indigo-border)",
                background: n.read ? "var(--bg-surface)" : "var(--accent-indigo-bg)",
              }}
            >
              <div className="row-between">
                <strong style={{ fontSize: "14px" }}>{n.title}</strong>
                {!n.read ? (
                  <button
                    type="button"
                    className="btn btn-outline"
                    style={{ padding: "4px 10px", fontSize: "12px" }}
                    onClick={() => onMarkRead(n.id)}
                  >
                    <CheckCircle2 size={14} strokeWidth={1.5} aria-hidden="true" />
                    Mark Read
                  </button>
                ) : (
                  <span className="tag">Read</span>
                )}
              </div>
              <p style={{ margin: 0, fontSize: "13.5px", color: "var(--text-secondary)" }}>
                {n.message}
              </p>
              {n.maps_url && (
                <div>
                  <a
                    href={n.maps_url}
                    target="_blank"
                    rel="noreferrer"
                    className="btn btn-outline"
                    style={{ textDecoration: "none", display: "inline-flex" }}
                  >
                    <MapPin size={14} strokeWidth={1.5} aria-hidden="true" />
                    Open Safe Zone in Google Maps
                  </a>
                </div>
              )}
            </article>
          ))
        )}
      </div>
    </section>
  );
};
