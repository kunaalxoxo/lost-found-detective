import React from "react";
import { ArrowDown, ShieldCheck } from "lucide-react";
import CircularText from "./ui/CircularText";

interface HeroSectionProps {
  onScrollToWorkspace: () => void;
}

const WORKFLOW_STEPS = [
  {
    num: "[ 01 INTAKE VISION ]",
    title: "Privacy-First Analysis",
    desc: "Found photos are Gaussian-blurred publicly while private clues stay redacted.",
  },
  {
    num: "[ 02 EMBEDDING 2 ]",
    title: "Semantic Vector Gate",
    desc: "Multimodal embeddings filter unrelated items even at identical locations.",
  },
  {
    num: "[ 03 VERIFICATION ]",
    title: "3-Question Challenge",
    desc: "Human-memorable questions and manual review appeals verify rightful owners.",
  },
  {
    num: "[ 04 SAFE HANDOFF ]",
    title: "6-Digit PIN Pickup",
    desc: "Grounded campus safe zones with Google Maps links and one-time PIN confirmation.",
  },
];

export const HeroSection: React.FC<HeroSectionProps> = ({ onScrollToWorkspace }) => (
  <>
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
              onClick={onScrollToWorkspace}
            >
              <ArrowDown size={18} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </CircularText>
        </div>
      </div>
    </section>

    <section className="dark-band" aria-label="How Scout Works">
      <div className="dark-band-inner">
        {WORKFLOW_STEPS.map((step) => (
          <div key={step.num} className="dark-step">
            <div className="dark-step-num">{step.num}</div>
            <h2 className="dark-step-title">{step.title}</h2>
            <p className="dark-step-desc">{step.desc}</p>
          </div>
        ))}
      </div>
    </section>
  </>
);
