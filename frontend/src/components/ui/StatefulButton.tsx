import React from "react";
import { AnimatePresence, motion } from "motion/react";
import { Loader2 } from "lucide-react";

interface StatefulButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  loading?: boolean;
  loadingLabel?: string;
  children: React.ReactNode;
}

export const StatefulButton: React.FC<StatefulButtonProps> = ({
  loading = false,
  loadingLabel = "Processing...",
  children,
  className = "btn btn-primary",
  disabled,
  ...rest
}) => {
  return (
    <button className={className} disabled={disabled || loading} {...rest}>
      <AnimatePresence mode="wait" initial={false}>
        {loading ? (
          <motion.span
            key="loading"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.15 }}
            className="row-wrap"
            style={{ gap: "6px" }}
          >
            <Loader2 size={14} strokeWidth={1.75} className="spin" aria-hidden="true" />
            {loadingLabel}
          </motion.span>
        ) : (
          <motion.span
            key="idle"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.15 }}
            className="row-wrap"
            style={{ gap: "6px" }}
          >
            {children}
          </motion.span>
        )}
      </AnimatePresence>
    </button>
  );
};
