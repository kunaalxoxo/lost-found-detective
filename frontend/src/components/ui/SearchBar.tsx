import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Search, Sparkles, X } from "lucide-react";

const PLACEHOLDERS = [
  "silver laptop near Main Library",
  "steel water bottle Student Union",
  "brass keys on blue lanyard",
  "black headphones with sticker",
];

interface SearchBarProps {
  value: string;
  onChange: (next: string) => void;
}

export const SearchBar: React.FC<SearchBarProps> = ({ value, onChange }) => {
  const [placeholderIdx, setPlaceholderIdx] = useState(0);
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setPlaceholderIdx((prev) => (prev + 1) % PLACEHOLDERS.length);
    }, 3400);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "/") return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      e.preventDefault();
      inputRef.current?.focus();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div className="search-wrap" role="search" aria-label="AI Semantic Search">
      <span className="search-icon" aria-hidden="true">
        <Search size={16} strokeWidth={1.5} />
      </span>

      <input
        ref={inputRef}
        type="search"
        className="search-input"
        aria-label="AI semantic search"
        value={value}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(e) => onChange(e.target.value)}
      />

      {!value && !focused && (
        <div className="search-placeholder-overlay" aria-hidden="true">
          <AnimatePresence mode="wait">
            <motion.span
              key={placeholderIdx}
              initial={{ y: 6, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: -6, opacity: 0 }}
              transition={{ duration: 0.22 }}
            >
              Try &ldquo;{PLACEHOLDERS[placeholderIdx]}&rdquo;
            </motion.span>
          </AnimatePresence>
        </div>
      )}

      {value ? (
        <button
          type="button"
          className="btn btn-ghost"
          style={{ position: "absolute", right: "4px", padding: "4px 6px" }}
          onClick={() => {
            onChange("");
            inputRef.current?.focus();
          }}
          aria-label="Clear search"
        >
          <X size={14} strokeWidth={1.5} aria-hidden="true" />
        </button>
      ) : (
        <div className="search-right-hints" aria-hidden="true">
          <kbd className="kbd-hint">/</kbd>
          <span className="search-badge">
            <Sparkles size={11} strokeWidth={1.5} />
            AI Search
          </span>
        </div>
      )}
    </div>
  );
};
