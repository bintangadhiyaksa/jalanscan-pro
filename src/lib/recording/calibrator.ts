/**
 * Prosedur kalibrasi pemasangan.
 *
 * Dua fase. DIAM: ponsel terpasang, mobil berhenti — gravitasi menunjuk "bawah"
 * dan giroskop yang seharusnya nol memberi biasnya. BERJALAN: mobil maju lurus
 * sebentar — bila operator sempat menambah gas, arah percepatan mendatar
 * memberi "depan"; bila tidak (kecepatan tetap), sumbu layar ponsel dipakai
 * sebagai perkiraan depan. Untuk perhitungan IRI, yang menentukan hanyalah sumbu
 * tegak dari gravitasi; arah depan hanya menyempurnakan roll/pitch dan geometri
 * foto.
 */

import {
  solveMountRotation,
  quatToEuler,
  phoneTiltAngles,
  type Vec3,
  type MountCalibration,
} from "@/lib/core/orientation";
import type { RawMotion } from "@/lib/sensors/stream";

export type CalibPhase = "diam" | "berjalan" | "selesai";

export interface CalibProgress {
  phase: CalibPhase;
  /** 0..1 untuk fase berjalan. */
  progress: number;
  /** Kestabilan saat diam: 0 (goyang) .. 1 (mantap). */
  stillness: number;
  hint: string;
  /** Kemiringan ponsel live terhadap gravitasi, derajat (untuk readout). */
  roll: number;
  pitch: number;
  /** Kemiringan total dari tegak lurus gravitasi, derajat. */
  flat: number;
}

const STILL_MS = 2600;
const DRIVE_MS = 4200;
const MIN_FORWARD_ACCEL = 0.3; // m/s², ambang untuk memakai depan terukur

export class Calibrator {
  private phase: CalibPhase = "diam";
  private stillStart = 0;
  private driveStart = 0;

  private accelSum: Vec3 = { x: 0, y: 0, z: 0 };
  private gyroSum: Vec3 = { x: 0, y: 0, z: 0 };
  private stillCount = 0;

  private gravity: Vec3 = { x: 0, y: 0, z: 0 };
  private gyroBias: Vec3 = { x: 0, y: 0, z: 0 };

  private driveAccelSum: Vec3 = { x: 0, y: 0, z: 0 };
  private driveCount = 0;

  private recentAccel: Vec3[] = [];
  private lastTilt = { roll: 0, pitch: 0, flat: 0 };
  private onProgress?: (p: CalibProgress) => void;
  private result: MountCalibration | null = null;

  constructor(onProgress?: (p: CalibProgress) => void) {
    this.onProgress = onProgress;
  }

  /** @returns kalibrasi selesai bila kedua fase tuntas, jika tidak null. */
  feed(m: RawMotion): MountCalibration | null {
    if (this.phase === "selesai") return this.result;

    // Ukuran goyang: sebaran percepatan sesaat terhadap rata-rata bergulir.
    this.recentAccel.push(m.accel);
    if (this.recentAccel.length > 20) this.recentAccel.shift();
    const jitter = this.jitter();
    const stillness = Math.max(0, 1 - jitter / 1.5);
    const tilt = phoneTiltAngles(m.accel);
    this.lastTilt = tilt;

    if (this.phase === "diam") {
      const now = m.t;
      // Mulai/ulang jendela diam bila goyang.
      if (jitter > 1.5) {
        this.stillStart = now;
        this.accelSum = { x: 0, y: 0, z: 0 };
        this.gyroSum = { x: 0, y: 0, z: 0 };
        this.stillCount = 0;
      } else {
        if (this.stillStart === 0) this.stillStart = now;
        this.accelSum.x += m.accel.x;
        this.accelSum.y += m.accel.y;
        this.accelSum.z += m.accel.z;
        this.gyroSum.x += m.gyro.x;
        this.gyroSum.y += m.gyro.y;
        this.gyroSum.z += m.gyro.z;
        this.stillCount += 1;

        if (now - this.stillStart >= STILL_MS && this.stillCount > 20) {
          this.finishStill();
        }
      }
      this.onProgress?.({
        phase: "diam",
        progress: this.stillStart ? Math.min(1, (m.t - this.stillStart) / STILL_MS) : 0,
        stillness,
        hint:
          jitter > 1.5
            ? "Tahan ponsel diam di dudukan…"
            : "Bagus — pertahankan hingga penuh.",
        roll: tilt.roll,
        pitch: tilt.pitch,
        flat: tilt.flat,
      });
      return null;
    }

    if (this.phase === "berjalan") {
      if (this.driveStart === 0) this.driveStart = m.t;
      // Kumpulkan percepatan mendatar (dikurangi gravitasi) untuk cari arah depan.
      this.driveAccelSum.x += m.accel.x - this.gravity.x;
      this.driveAccelSum.y += m.accel.y - this.gravity.y;
      this.driveAccelSum.z += m.accel.z - this.gravity.z;
      this.driveCount += 1;

      const p = Math.min(1, (m.t - this.driveStart) / DRIVE_MS);
      this.onProgress?.({
        phase: "berjalan",
        progress: p,
        stillness,
        hint: "Jalan lurus pelan, boleh tambah gas sedikit…",
        roll: tilt.roll,
        pitch: tilt.pitch,
        flat: tilt.flat,
      });
      if (m.t - this.driveStart >= DRIVE_MS) return this.finishDrive();
    }

    return null;
  }

  /** Melewati fase berjalan (mis. tak ada ruang jalan) dengan perkiraan depan baku. */
  skipDrive(): MountCalibration | null {
    if (this.phase !== "berjalan") return null;
    return this.finishDrive(true);
  }

  private jitter(): number {
    if (this.recentAccel.length < 4) return 0;
    const mean = this.recentAccel.reduce(
      (a, v) => ({ x: a.x + v.x, y: a.y + v.y, z: a.z + v.z }),
      { x: 0, y: 0, z: 0 },
    );
    const n = this.recentAccel.length;
    mean.x /= n;
    mean.y /= n;
    mean.z /= n;
    let s = 0;
    for (const v of this.recentAccel) {
      s += (v.x - mean.x) ** 2 + (v.y - mean.y) ** 2 + (v.z - mean.z) ** 2;
    }
    return Math.sqrt(s / n);
  }

  private finishStill(): void {
    const n = this.stillCount;
    // Percepatan rata-rata saat diam = gaya jetis (arah ATAS di dunia).
    this.gravity = { x: this.accelSum.x / n, y: this.accelSum.y / n, z: this.accelSum.z / n };
    this.gyroBias = { x: this.gyroSum.x / n, y: this.gyroSum.y / n, z: this.gyroSum.z / n };
    this.phase = "berjalan";
    this.driveStart = 0;
  }

  private finishDrive(forceDefault = false): MountCalibration {
    let forward: Vec3;
    const measured =
      this.driveCount > 0
        ? {
            x: this.driveAccelSum.x / this.driveCount,
            y: this.driveAccelSum.y / this.driveCount,
            z: this.driveAccelSum.z / this.driveCount,
          }
        : { x: 0, y: 0, z: 0 };
    const mag = Math.hypot(measured.x, measured.y, measured.z);

    if (!forceDefault && mag >= MIN_FORWARD_ACCEL) {
      forward = measured; // arah percepatan maju terukur
    } else {
      // Perkiraan: sumbu layar ponsel (atas layar) sebagai depan.
      forward = { x: 0, y: 1, z: 0 };
    }

    // solveMountRotation menerima arah gravitasi (BAWAH); gaya jetis adalah ATAS.
    const gravityField: Vec3 = { x: -this.gravity.x, y: -this.gravity.y, z: -this.gravity.z };
    const mountRotation = solveMountRotation(gravityField, forward);

    this.result = {
      accelBias: { x: 0, y: 0, z: 0 },
      gyroBias: this.gyroBias,
      mountRotation,
      completedAt: Date.now(),
      referenceEuler: quatToEuler(mountRotation),
    };
    this.phase = "selesai";
    this.onProgress?.({
      phase: "selesai",
      progress: 1,
      stillness: 1,
      hint: "Kalibrasi selesai.",
      roll: this.lastTilt.roll,
      pitch: this.lastTilt.pitch,
      flat: this.lastTilt.flat,
    });
    return this.result;
  }

  get currentPhase(): CalibPhase {
    return this.phase;
  }
}
