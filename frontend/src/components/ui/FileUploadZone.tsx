import React, { useRef, useState } from "react";
import { ImagePlus, Trash2 } from "lucide-react";
import { CompressedImage, compressImageFile } from "../../utils/imageCompress";

interface FileUploadZoneProps {
  label: string;
  previewUrl: string | null;
  compressionStats: { originalBytes: number; compressedBytes: number; mimeType: string } | null;
  onSelect: (compressed: CompressedImage) => void;
  onClear: () => void;
  onError: (msg: string) => void;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export const FileUploadZone: React.FC<FileUploadZoneProps> = ({
  label,
  previewUrl,
  compressionStats,
  onSelect,
  onClear,
  onError,
}) => {
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  async function processFile(file: File | undefined) {
    if (!file) return;
    try {
      const compressed = await compressImageFile(file);
      onSelect(compressed);
    } catch {
      onError("Could not process image. Please choose a valid PNG, JPEG, or WebP file.");
    }
  }

  return (
    <div>
      <label htmlFor="item-photo">{label}</label>
      <div
        className={`upload-dropzone ${dragging ? "dragging" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          void processFile(e.dataTransfer.files?.[0]);
        }}
      >
        <input
          ref={inputRef}
          id="item-photo"
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="upload-input-hidden"
          onChange={(e) => void processFile(e.target.files?.[0])}
        />

        {!previewUrl ? (
          <button
            type="button"
            className="upload-trigger"
            onClick={() => inputRef.current?.click()}
          >
            <ImagePlus size={20} strokeWidth={1.5} aria-hidden="true" />
            <span>Drop a photo here or click to browse</span>
            <span style={{ fontSize: "11.5px", color: "var(--text-secondary)" }}>
              Auto-compressed client-side to WebP
            </span>
          </button>
        ) : (
          <div className="stack-sm" style={{ width: "100%" }}>
            <img
              src={previewUrl}
              alt="Compressed preview ready for upload"
              style={{
                width: "100%",
                maxHeight: "160px",
                objectFit: "cover",
                borderRadius: "6px",
                border: "1px solid var(--border-subtle)",
              }}
            />
            <div className="row-between">
              {compressionStats && (
                <span className="mono" style={{ fontSize: "11.5px", color: "var(--accent-teal)" }}>
                  {formatBytes(compressionStats.originalBytes)} -&gt;{" "}
                  {formatBytes(compressionStats.compressedBytes)}{" "}
                  {compressionStats.mimeType === "image/webp" ? "WebP" : "JPEG"}
                </span>
              )}
              <button
                type="button"
                className="btn btn-outline"
                style={{ padding: "4px 10px", fontSize: "12px" }}
                onClick={() => {
                  if (inputRef.current) inputRef.current.value = "";
                  onClear();
                }}
              >
                <Trash2 size={13} strokeWidth={1.5} aria-hidden="true" />
                Remove
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
