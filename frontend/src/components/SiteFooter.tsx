import React from "react";

export const SiteFooter: React.FC = () => (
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
);
