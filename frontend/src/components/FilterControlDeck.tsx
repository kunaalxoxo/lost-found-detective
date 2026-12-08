import React from "react";
import { motion } from "motion/react";
import { DemoPersona, SafeZone } from "../api/client";
import { SearchBar } from "./ui/SearchBar";

export interface SubmittedReport {
  label: string;
  type: "lost" | "found";
  itemId: string;
  token: string;
}

const CATEGORIES = ["", "electronics", "wallet", "keys", "bag", "accessory", "other"];
const STATUS_FILTERS = [
  { value: "", label: "All" },
  { value: "open", label: "Open" },
  { value: "matched", label: "Matched" },
  { value: "recovered", label: "Recovered" },
];

interface FilterControlDeckProps {
  searchQuery: string;
  zoneFilter: string;
  statusFilter: string;
  categoryFilter: string;
  safeZones: SafeZone[];
  personas: Record<string, DemoPersona>;
  submittedReports: SubmittedReport[];
  activePersonaKey: string;
  onSearchChange: (value: string) => void;
  onZoneChange: (value: string) => void;
  onStatusChange: (value: string) => void;
  onCategoryChange: (value: string) => void;
  onSelectPersona: (key: string) => void;
}

export const FilterControlDeck: React.FC<FilterControlDeckProps> = ({
  searchQuery,
  zoneFilter,
  statusFilter,
  categoryFilter,
  safeZones,
  personas,
  submittedReports,
  activePersonaKey,
  onSearchChange,
  onZoneChange,
  onStatusChange,
  onCategoryChange,
  onSelectPersona,
}) => (
  <section className="control-deck" aria-label="Search, Filters, and Active Session">
    <div className="deck-top">
      <SearchBar value={searchQuery} onChange={onSearchChange} />

      <select
        aria-label="Filter by campus zone"
        value={zoneFilter}
        onChange={(e) => onZoneChange(e.target.value)}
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
                onClick={() => onStatusChange(sf.value)}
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
            onClick={() => onCategoryChange(c)}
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
              onClick={() => onSelectPersona(key)}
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
                onClick={() => onSelectPersona(key)}
              >
                {report.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  </section>
);
