export interface CompressedImage {
  dataUrl: string;
  mimeType: "image/webp" | "image/jpeg";
  originalBytes: number;
  compressedBytes: number;
}

/**
 * Resize and compress an image client-side before upload to minimize bandwidth and cold-start latency.
 */
export async function compressImageFile(
  file: File,
  maxDimension = 1024,
  quality = 0.8,
): Promise<CompressedImage> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas 2D context unavailable.");
  }
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  const webpUrl = canvas.toDataURL("image/webp", quality);
  const isWebp = webpUrl.startsWith("data:image/webp");
  const finalUrl = isWebp ? webpUrl : canvas.toDataURL("image/jpeg", quality);
  const base64Part = finalUrl.split(",")[1] ?? "";
  const compressedBytes = Math.round((base64Part.length * 3) / 4);

  return {
    dataUrl: finalUrl,
    mimeType: isWebp ? "image/webp" : "image/jpeg",
    originalBytes: file.size,
    compressedBytes,
  };
}
