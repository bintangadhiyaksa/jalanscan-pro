/**
 * Penyangga bingkai bergulir untuk foto anomali.
 *
 * Ketika guncangan terdeteksi, lubang penyebabnya sudah lewat di bawah mobil.
 * Bingkai yang benar berasal dari ~0,6 detik sebelumnya. Maka bingkai
 * berukuran kecil terus disimpan bersama stempel waktunya, dan saat guncangan
 * memicu, bingkai terdekat dengan waktu sasaran diambil dari penyangga —
 * bukan bingkai saat ini yang sudah terlambat.
 */

export interface CapturedFrame {
  jpeg: Uint8Array;
  width: number;
  height: number;
}

interface TimedFrame extends CapturedFrame {
  t: number;
}

export interface FrameGrabber {
  /** Bingkai terekam terdekat dengan waktu sasaran (untuk anomali). */
  grabNearest(targetMs: number): CapturedFrame | null;
  /** Bingkai terbaru (untuk foto rutin per kilometer). */
  grabNow(): CapturedFrame | null;
  readonly available: boolean;
}

/**
 * Menyimpan bingkai terkini dalam jendela waktu tetap.
 * Panjang jendela berasal dari `planShot().bufferLength` agar mencakup kasus
 * kecepatan survei paling lambat.
 */
export class RollingFrameBuffer implements FrameGrabber {
  private frames: TimedFrame[] = [];
  private windowMs: number;

  constructor(windowSeconds: number) {
    this.windowMs = windowSeconds * 1000;
  }

  get available(): boolean {
    return this.frames.length > 0;
  }

  setWindow(seconds: number): void {
    this.windowMs = seconds * 1000;
  }

  push(frame: TimedFrame): void {
    this.frames.push(frame);
    const cutoff = frame.t - this.windowMs;
    let drop = 0;
    while (drop < this.frames.length && this.frames[drop].t < cutoff) drop++;
    if (drop > 0) this.frames.splice(0, drop);
  }

  grabNearest(targetMs: number): CapturedFrame | null {
    if (this.frames.length === 0) return null;
    let best = 0;
    let gap = Math.abs(this.frames[0].t - targetMs);
    for (let i = 1; i < this.frames.length; i++) {
      const g = Math.abs(this.frames[i].t - targetMs);
      if (g < gap) {
        gap = g;
        best = i;
      }
    }
    const f = this.frames[best];
    return { jpeg: f.jpeg, width: f.width, height: f.height };
  }

  grabNow(): CapturedFrame | null {
    const f = this.frames[this.frames.length - 1];
    return f ? { jpeg: f.jpeg, width: f.width, height: f.height } : null;
  }

  clear(): void {
    this.frames = [];
  }
}
