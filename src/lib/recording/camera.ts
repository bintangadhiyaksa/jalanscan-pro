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

/**
 * Laju bit video dibatasi tegas. MediaRecorder menahan seluruh potongan di MEMORI
 * sampai perekaman berhenti; pada laju baku peramban (kerap ~5–8 Mbps untuk 1080p)
 * survei setengah jam sudah melewati satu gigabita dan menjatuhkan tab ponsel —
 * yang berarti data IRI ikut hilang. 2,5 Mbps masih cukup untuk bukti visual jalan.
 */
const VIDEO_BITRATE = 2_500_000;

export interface VideoStatus {
  /** Perkiraan besar berkas video sejauh ini, bita. */
  bytes: number;
  /** Perekaman video masih berjalan? */
  active: boolean;
  /** Dihentikan lebih awal karena mencapai batas ukuran? */
  truncated: boolean;
}

export interface CameraController {
  buffer: RollingFrameBuffer;
  stop(): void;
  readonly simulated: boolean;
  attachVideo?(el: HTMLVideoElement): void;
  /** Menghentikan perekaman video (bila aktif) dan mengembalikan berkasnya. */
  stopVideo?(): Promise<{ bytes: Uint8Array; mime: string } | null>;
  /** Keadaan perekaman video berjalan; absen bila video tak direkam. */
  videoStatus?(): VideoStatus;
}

/** Memilih tipe video yang didukung peramban; null bila MediaRecorder tak ada. */
function pickVideoMime(): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  const cands = ["video/mp4", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];
  for (const c of cands) {
    try {
      if (MediaRecorder.isTypeSupported(c)) return c;
    } catch {
      /* lanjut */
    }
  }
  return null;
}

/** Kamera perangkat sungguhan: memasang aliran ke elemen video dan mencuplik bingkai. */
export async function startCamera(
  windowSeconds: number,
  opts: {
    recordVideo?: boolean;
    /** Batas keras besar video; setelah tercapai video berhenti, survei jalan terus. */
    videoMaxBytes?: number;
    /** Dipanggil sekali saat batas tercapai (untuk memberi tahu operator). */
    onVideoLimit?: (bytes: number) => void;
  } = {},
): Promise<CameraController> {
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

  // Perekaman video mentah opsional (beriringan dengan cuplikan bingkai).
  let recorder: MediaRecorder | null = null;
  const chunks: BlobPart[] = [];
  let videoBytes = 0;
  let videoTruncated = false;
  const videoMime = opts.recordVideo ? pickVideoMime() : null;
  if (videoMime) {
    try {
      recorder = new MediaRecorder(stream, { mimeType: videoMime, videoBitsPerSecond: VIDEO_BITRATE });
      recorder.ondataavailable = (e) => {
        if (!e.data || e.data.size === 0) return;
        chunks.push(e.data);
        videoBytes += e.data.size;
        // Batas ukuran: hentikan VIDEO saja, jangan sentuh survei. Kehilangan
        // rekaman visual jauh lebih ringan daripada kehilangan seluruh data IRI
        // karena tab kehabisan memori.
        if (opts.videoMaxBytes && videoBytes >= opts.videoMaxBytes && !videoTruncated) {
          videoTruncated = true;
          try {
            const rec = recorder;
            if (rec && rec.state === "recording") rec.stop();
          } catch {
            /* abaikan */
          }
          opts.onVideoLimit?.(videoBytes);
        }
      };
      recorder.start(1000); // kumpulkan potongan tiap detik agar aman jika terputus
    } catch {
      recorder = null; // tak didukung — tetap jalan tanpa video
    }
  }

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
    videoStatus() {
      return {
        bytes: videoBytes,
        active: !!recorder && recorder.state === "recording",
        truncated: videoTruncated,
      };
    },
    async stopVideo() {
      if (!recorder || !videoMime) return null;
      const rec = recorder;
      recorder = null;
      if (rec.state === "inactive") {
        if (chunks.length === 0) return null;
        const blob = new Blob(chunks, { type: videoMime });
        return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: videoMime };
      }
      return new Promise((resolve) => {
        rec.onstop = async () => {
          if (chunks.length === 0) return resolve(null);
          const blob = new Blob(chunks, { type: videoMime });
          resolve({ bytes: new Uint8Array(await blob.arrayBuffer()), mime: videoMime });
        };
        try {
          rec.stop();
        } catch {
          resolve(null);
        }
      });
    },
    stop() {
      stopped = true;
      if (recorder && recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          /* abaikan */
        }
      }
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
