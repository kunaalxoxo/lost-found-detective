import React, { useEffect, useRef, useState } from "react";
import { MapPin, Plus, Trash2, X } from "lucide-react";
import { api, ItemCreateResponse, SafeZone } from "../api/client";
import { compressImageFile } from "../utils/imageCompress";

interface CustomQuestionDraft {
  prompt: string;
  expected_answer: string;
}

interface ReportFormProps {
  initialType: "lost" | "found";
  safeZones: SafeZone[];
  onClose: () => void;
  onCreated: (res: ItemCreateResponse) => void;
}

export const ReportForm: React.FC<ReportFormProps> = ({
  initialType,
  safeZones,
  onClose,
  onCreated,
}) => {
  const [type, setType] = useState<"lost" | "found">(initialType);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [selectedZoneIdx, setSelectedZoneIdx] = useState(0);
  const [customCoords, setCustomCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [geoNote, setGeoNote] = useState("");
  const [timestamp, setTimestamp] = useState(() => new Date().toISOString().slice(0, 16));
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [imagePayload, setImagePayload] = useState<{
    dataUrl: string;
    mimeType: "image/webp" | "image/jpeg";
  } | null>(null);
  const [customQuestions, setCustomQuestions] = useState<CustomQuestionDraft[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeBtnRef.current?.focus();
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const activeZone = safeZones[selectedZoneIdx] ?? {
    name: "Main Library Security Desk",
    lat: 37.4275,
    lng: -122.1697,
  };

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    try {
      const compressed = await compressImageFile(file);
      setImagePayload(compressed);
      setImagePreview(compressed.dataUrl);
    } catch {
      setError("Could not process image. Please choose a valid PNG, JPEG, or WebP file.");
    }
  }

  function handleUseGeolocation() {
    if (!navigator.geolocation) {
      setGeoNote("Geolocation is not supported by your browser.");
      return;
    }
    setGeoNote("Detecting coordinates...");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCustomCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setGeoNote(
          `Using GPS (${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)})`,
        );
      },
      () => {
        setGeoNote("Location permission denied; using selected campus zone.");
      },
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const coords = customCoords ?? { lat: activeZone.lat, lng: activeZone.lng };
      const validCustom =
        type === "found"
          ? customQuestions.filter((q) => q.prompt.trim().length >= 5 && q.expected_answer.trim())
          : [];
      const res = await api.createItem({
        type,
        title: title.trim() || null,
        user_description: description.trim(),
        location: {
          label: activeZone.name,
          lat: coords.lat,
          lng: coords.lng,
        },
        event_timestamp: new Date(timestamp).toISOString(),
        image_b64: imagePayload?.dataUrl ?? null,
        image_mime_type: imagePayload?.mimeType ?? null,
        custom_questions: validCustom,
      });
      onCreated(res);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit report.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="report-modal-heading"
    >
      <div className="modal-panel">
        <div className="row-between">
          <h2 id="report-modal-heading" style={{ margin: 0, fontSize: "17px" }}>
            Report {type === "found" ? "Found" : "Lost"} Item
          </h2>
          <button
            ref={closeBtnRef}
            type="button"
            className="btn btn-ghost"
            onClick={onClose}
            aria-label="Close modal"
          >
            <X size={18} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>

        <form className="stack-md" onSubmit={handleSubmit}>
          <div className="row-wrap" role="group" aria-label="Report type">
            <button
              type="button"
              className="pill-btn"
              aria-pressed={type === "found"}
              onClick={() => setType("found")}
            >
              Found Something
            </button>
            <button
              type="button"
              className="pill-btn"
              aria-pressed={type === "lost"}
              onClick={() => setType("lost")}
            >
              Lost Something
            </button>
          </div>

          <div>
            <label htmlFor="item-title">Short Title (optional)</label>
            <input
              id="item-title"
              type="text"
              maxLength={120}
              placeholder="e.g., Blue Milton Water Bottle"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          <div>
            <label htmlFor="item-desc">Description &amp; Memorable Details</label>
            <textarea
              id="item-desc"
              required
              minLength={10}
              maxLength={2000}
              rows={3}
              placeholder="Describe color, brand, and human-memorable traits (stickers, dents, contents, accessories)."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <div>
            <label htmlFor="campus-zone">Campus Location Zone</label>
            <select
              id="campus-zone"
              value={selectedZoneIdx}
              onChange={(e) => {
                setSelectedZoneIdx(Number(e.target.value));
                setCustomCoords(null);
                setGeoNote("");
              }}
            >
              {safeZones.map((zone, idx) => (
                <option key={zone.name} value={idx}>
                  {zone.name}
                </option>
              ))}
            </select>
            <div className="row-wrap" style={{ marginTop: "6px" }}>
              <button type="button" className="btn btn-outline" onClick={handleUseGeolocation}>
                <MapPin size={14} strokeWidth={1.5} aria-hidden="true" />
                Use GPS Location
              </button>
              {geoNote && (
                <span style={{ fontSize: "12px", color: "var(--text-secondary)" }} aria-live="polite">
                  {geoNote}
                </span>
              )}
            </div>
          </div>

          <div>
            <label htmlFor="event-time">When Lost or Found</label>
            <input
              id="event-time"
              type="datetime-local"
              required
              value={timestamp}
              onChange={(e) => setTimestamp(e.target.value)}
            />
          </div>

          <div>
            <label htmlFor="item-photo">
              Photo {type === "lost" ? "(Optional)" : "(Blurred publicly for privacy)"}
            </label>
            <input
              id="item-photo"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleFileChange}
            />
            {imagePreview && (
              <img
                src={imagePreview}
                alt="Compressed preview ready for upload"
                style={{
                  marginTop: "8px",
                  width: "100%",
                  maxHeight: "160px",
                  objectFit: "cover",
                  borderRadius: "8px",
                  border: "1px solid var(--border-subtle)",
                }}
              />
            )}
          </div>

          {type === "found" && (
            <div
              className="stack-sm"
              style={{
                padding: "12px",
                background: "var(--bg-canvas)",
                border: "1px solid var(--border-subtle)",
                borderRadius: "8px",
              }}
            >
              <div className="row-between">
                <strong style={{ fontSize: "12.5px" }}>
                  Custom Verification Questions (Private, max 3)
                </strong>
                {customQuestions.length < 3 && (
                  <button
                    type="button"
                    className="btn btn-outline"
                    style={{ padding: "4px 8px", fontSize: "12px" }}
                    onClick={() =>
                      setCustomQuestions((prev) => [...prev, { prompt: "", expected_answer: "" }])
                    }
                  >
                    <Plus size={13} strokeWidth={1.5} aria-hidden="true" />
                    Add
                  </button>
                )}
              </div>
              {customQuestions.map((cq, idx) => (
                <div key={idx} className="stack-sm">
                  <input
                    type="text"
                    aria-label={`Custom question ${idx + 1}`}
                    placeholder="Question (e.g., What sticker is on the cap?)"
                    value={cq.prompt}
                    onChange={(e) =>
                      setCustomQuestions((prev) =>
                        prev.map((q, i) => (i === idx ? { ...q, prompt: e.target.value } : q)),
                      )
                    }
                  />
                  <div className="row-wrap" style={{ flexWrap: "nowrap" }}>
                    <input
                      type="text"
                      aria-label={`Expected private answer ${idx + 1}`}
                      placeholder="Private expected answer"
                      value={cq.expected_answer}
                      onChange={(e) =>
                        setCustomQuestions((prev) =>
                          prev.map((q, i) =>
                            i === idx ? { ...q, expected_answer: e.target.value } : q,
                          ),
                        )
                      }
                    />
                    <button
                      type="button"
                      className="btn btn-ghost"
                      aria-label={`Remove question ${idx + 1}`}
                      onClick={() =>
                        setCustomQuestions((prev) => prev.filter((_, i) => i !== idx))
                      }
                    >
                      <Trash2 size={14} strokeWidth={1.5} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {error && (
            <div className="alert alert-error" role="alert">
              {error}
            </div>
          )}

          <button type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting ? "Running Intake & Detective Agents..." : "Submit Report"}
          </button>
        </form>
      </div>
    </div>
  );
};
