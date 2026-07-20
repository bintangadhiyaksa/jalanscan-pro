/**
 * Pengait kamera: mengalirkan bingkai kamera belakang ke penyangga bergulir.
 *
 * Bingkai diperkecil sebelum disimpan — penilaian kerusakan tidak butuh
 * resolusi penuh, dan menyimpan bingkai penuh selama tiga detik akan menghabis-
 * kan memori ponsel. Saat guncangan memicu, perekam mengambil bingkai dari
 * penyangga yang stempel waktunya paling dekat dengan sasaran mundur.
 *
 * Tanpa kamera (mis. di komputer meja), pembangkit bingkai simulasi menghasilkan
 * gambar berlabel jelas agar galeri dan ekspor tetap terisi untuk peragaan.
 */

import { RollingFrameBuffer, type CapturedFrame } from "./frames";
import { formatStationing } from "@/lib/core/geo";

const CAPTURE_WIDTH = 1280;
const CAPTURE_FPS = 15;
const JPEG_QUALITY = 0.72;

async function canvasToJpeg(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob: Blob | null = await new Promise((res) =>
    canvas.toBlob((b) => res(b), "image/jpeg", JPEG_QUALITY),
  );
  if (!blob) return new Uint8Array();
  return new Uint8Array(await blob.arrayBuffer());
}

export interface CameraController {
  buffer: RollingFrameBuffer;
  stop(): void;
  readonly simulated: boolean;
  attachVideo?(el: HTMLVideoElement): void;
}

/** Kamera perangkat sungguhan: memasang aliran ke elemen video dan mencuplik bingkai. */
export async function startCamera(windowSeconds: number): Promise<CameraController> {
  const buffer = new RollingFrameBuffer(windowSeconds);

  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1080 } },
    audio: false,
  });

  const video = document.createElement("video");
  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  await video.play().catch(() => undefined);

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  let stopped = false;
  let attached: HTMLVideoElement | null = null;

  const grab = async () => {
    if (stopped) return;
    if (video.videoWidth > 0) {
      const scale = CAPTURE_WIDTH / video.videoWidth;
      canvas.width = CAPTURE_WIDTH;
      canvas.height = Math.round(video.videoHeight * scale);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const jpeg = await canvasToJpeg(canvas);
      buffer.push({
        jpeg,
        width: canvas.width,
        height: canvas.height,
        t: performance.timeOrigin + performance.now(),
      });
    }
    if (!stopped) setTimeout(grab, 1000 / CAPTURE_FPS);
  };
  grab();

  return {
    buffer,
    simulated: false,
    attachVideo(el) {
      attached = el;
      el.srcObject = stream;
      el.muted = true;
      el.playsInline = true;
      el.play().catch(() => undefined);
    },
    stop() {
      stopped = true;
      stream.getTracks().forEach((t) => t.stop());
      if (attached) attached.srcObject = null;
    },
  };
}

/**
 * Kamera simulasi: menggambar bingkai "tampak jalan" bertanda SIMULASI, lengkap
 * dengan garis lajur bergerak dan penanda jarak, sehingga foto yang tersimpan
 * jelas bukan tangkapan nyata namun tetap membuktikan pipeline foto berjalan.
 */
export function startSimulatedCamera(
  windowSeconds: number,
  getState: () => { distanceM: number; speedKmh: number },
): CameraController {
  const buffer = new RollingFrameBuffer(windowSeconds);
  const canvas = document.createElement("canvas");
  canvas.width = CAPTURE_WIDTH;
  canvas.height = 720;
  const ctx = canvas.getContext("2d")!;
  let stopped = false;
  let phase = 0;

  const draw = async () => {
    if (stopped) return;
    const { distanceM, speedKmh } = getState();
    phase = (phase + speedKmh / 40) % 120;

    const g = ctx.createLinearGradient(0, 0, 0, canvas.height);
    g.addColorStop(0, "#243038");
    g.addColorStop(0.42, "#2e3b44");
    g.addColorStop(0.42, "#20262b");
    g.addColorStop(1, "#12161a");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Marka tengah menghilang ke titik lenyap; bergerak sesuai kecepatan.
    ctx.fillStyle = "#c9a94a";
    const cx = canvas.width / 2;
    const horizon = canvas.height * 0.42;
    for (let i = 0; i < 14; i++) {
      const p = ((i * 40 - phase) % 560) / 560;
      if (p < 0) continue;
      const y = horizon + p * (canvas.height - horizon);
      const w = 4 + p * 26;
      const h = 10 + p * 46;
      ctx.globalAlpha = 0.25 + p * 0.6;
      ctx.fillRect(cx - w / 2, y, w, h);
    }
    ctx.globalAlpha = 1;

    ctx.fillStyle = "rgba(0,0,0,0.5)";
    ctx.fillRect(0, canvas.height - 66, canvas.width, 66);
    ctx.fillStyle = "#ffc23c";
    ctx.font = "600 22px ui-monospace, monospace";
    ctx.fillText("● SIMULASI — bukan tangkapan kamera nyata", 20, canvas.height - 38);
    ctx.fillStyle = "#e7edef";
    ctx.font = "500 20px ui-monospace, monospace";
    ctx.fillText(
      `STA ${formatStationing(distanceM)}   ${speedKmh.toFixed(0)} km/j`,
      20,
      canvas.height - 12,
    );

    const jpeg = await canvasToJpeg(canvas);
    buffer.push({ jpeg, width: canvas.width, height: canvas.height, t: performance.timeOrigin + performance.now() });
    if (!stopped) setTimeout(draw, 1000 / CAPTURE_FPS);
  };
  draw();

  return {
    buffer,
    simulated: true,
    stop() {
      stopped = true;
    },
  };
}

export type { CapturedFrame };
