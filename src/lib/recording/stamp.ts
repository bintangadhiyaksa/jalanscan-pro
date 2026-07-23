/**
 * Pemberi cap pada foto: jam, kilometer, koordinat, dan konteks lain dituliskan
 * langsung di atas gambar sebelum disimpan.
 *
 * Dilakukan saat menyimpan (bukan saat bingkai masuk penyangga) karena metadata
 * yang benar — jarak, koordinat, waktu — baru pasti ketika bingkai itu terpilih.
 * Dengan begitu foto tetap sah dipakai sebagai bukti lapangan walau lepas dari
 * berkas laporannya.
 */

import type { CapturedFrame } from "./frames";

export async function stampPhoto(
  frame: CapturedFrame,
  lines: readonly string[],
  accent = "#ffc23c",
): Promise<CapturedFrame> {
  try {
    if (typeof document === "undefined" || typeof createImageBitmap === "undefined") return frame;
    const blob = new Blob([frame.jpeg as BlobPart], { type: "image/jpeg" });
    const bmp = await createImageBitmap(blob);

    const canvas = document.createElement("canvas");
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return frame;
    ctx.drawImage(bmp, 0, 0);
    bmp.close?.();

    const pad = Math.max(8, Math.round(canvas.width * 0.014));
    const fs = Math.max(13, Math.round(canvas.width * 0.026));
    const lh = Math.round(fs * 1.32);
    const boxH = lh * lines.length + pad * 2;
    const y0 = canvas.height - boxH;

    ctx.fillStyle = "rgba(0,0,0,0.58)";
    ctx.fillRect(0, y0, canvas.width, boxH);
    ctx.fillStyle = accent;
    ctx.fillRect(0, y0, Math.round(pad * 0.35), boxH);

    ctx.font = `600 ${fs}px ui-monospace, "SF Mono", Menlo, monospace`;
    ctx.textBaseline = "top";
    lines.forEach((t, i) => {
      ctx.fillStyle = i === 0 ? accent : "#ffffff";
      ctx.fillText(t, pad * 1.6, y0 + pad + i * lh);
    });

    const out: Blob | null = await new Promise((res) =>
      canvas.toBlob((b) => res(b), "image/jpeg", 0.82),
    );
    if (!out) return frame;
    return { jpeg: new Uint8Array(await out.arrayBuffer()), width: canvas.width, height: canvas.height };
  } catch {
    return frame; // gagal memberi cap bukan alasan kehilangan foto
  }
}

/** Format jam lokal HH:MM:SS untuk cap foto. */
export function clockOf(ms: number): string {
  return new Date(ms).toLocaleTimeString("id-ID", { hour12: false });
}
