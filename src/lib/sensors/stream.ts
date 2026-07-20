/**
 * Sumber sensor terpadu.
 *
 * Perekam tidak peduli data berasal dari IMU sungguhan atau dari simulasi
 * berkendara — keduanya memenuhi antarmuka yang sama. Sumber simulasi membuat
 * seluruh aplikasi dapat diperagakan di komputer meja tanpa sensor, dan menjadi
 * data uji yang dapat diulang untuk pipeline pengukuran.
 */

import type { Vec3 } from "@/lib/core/orientation";
import { GRAVITY } from "@/lib/core/orientation";
import { project, type GeoPoint } from "@/lib/core/geo";

export interface RawMotion {
  /** Milidetik epoch. */
  t: number;
  /** Percepatan termasuk gravitasi, kerangka ponsel, m/s². */
  accel: Vec3;
  /** Laju sudut, kerangka ponsel, rad/s. */
  gyro: Vec3;
  /** Selang sejak sampel sebelumnya, detik. */
  dt: number;
}

export interface RawFix {
  t: number;
  lat: number;
  lon: number;
  accuracy?: number;
  altitude?: number;
  /** Kecepatan dari GNSS bila ada, km/jam; jika tidak, NaN. */
  speedKmh: number;
}

export interface SensorSource {
  readonly simulated: boolean;
  start(): Promise<void>;
  stop(): void;
  onMotion(cb: (m: RawMotion) => void): void;
  onFix(cb: (f: RawFix) => void): void;
}

interface MotionEventLike {
  accelerationIncludingGravity: { x: number | null; y: number | null; z: number | null } | null;
  rotationRate: { alpha: number | null; beta: number | null; gamma: number | null } | null;
  interval: number;
}

const DEG2RAD = Math.PI / 180;

/** Sumber sensor perangkat nyata: DeviceMotion untuk IMU, Geolocation untuk fix. */
export class DeviceSensorSource implements SensorSource {
  readonly simulated = false;
  private motionCb: ((m: RawMotion) => void) | null = null;
  private fixCb: ((f: RawFix) => void) | null = null;
  private lastMotionT = 0;
  private watchId: number | null = null;
  private readonly onDeviceMotion = (e: Event) => {
    const ev = e as unknown as MotionEventLike;
    const a = ev.accelerationIncludingGravity;
    const r = ev.rotationRate;
    if (!a) return;

    const now = performance.timeOrigin + performance.now();
    let dt = ev.interval || (this.lastMotionT ? (now - this.lastMotionT) / 1000 : 1 / 60);
    if (dt <= 0 || dt > 0.5) dt = 1 / 60;
    this.lastMotionT = now;

    this.motionCb?.({
      t: now,
      accel: { x: a.x ?? 0, y: a.y ?? 0, z: a.z ?? 0 },
      // rotationRate dalam derajat/detik; Madgwick memakai radian/detik.
      gyro: {
        x: (r?.beta ?? 0) * DEG2RAD,
        y: (r?.gamma ?? 0) * DEG2RAD,
        z: (r?.alpha ?? 0) * DEG2RAD,
      },
      dt,
    });
  };

  async start(): Promise<void> {
    window.addEventListener("devicemotion", this.onDeviceMotion);
    if (navigator.geolocation) {
      this.watchId = navigator.geolocation.watchPosition(
        (pos) => {
          const s = pos.coords.speed;
          this.fixCb?.({
            t: pos.timestamp,
            lat: pos.coords.latitude,
            lon: pos.coords.longitude,
            accuracy: pos.coords.accuracy,
            altitude: pos.coords.altitude ?? undefined,
            speedKmh: s != null && !Number.isNaN(s) ? s * 3.6 : NaN,
          });
        },
        () => {
          /* galat fix diteruskan lewat kualitas fix di lapisan atas */
        },
        { enableHighAccuracy: true, maximumAge: 0, timeout: 15_000 },
      );
    }
  }

  stop(): void {
    window.removeEventListener("devicemotion", this.onDeviceMotion);
    if (this.watchId != null) navigator.geolocation.clearWatch(this.watchId);
    this.watchId = null;
  }

  onMotion(cb: (m: RawMotion) => void): void {
    this.motionCb = cb;
  }
  onFix(cb: (f: RawFix) => void): void {
    this.fixCb = cb;
  }
}

export interface SimOptions {
  sampleHz: number;
  /** Kecepatan jelajah, km/jam. */
  cruiseKmh: number;
  /** Kekasaran jalan sebagai IRI kira-kira yang ditargetkan, m/km. */
  targetIri: number;
  /** Kejadian guncangan per kilometer. */
  bumpsPerKm: number;
  /** Titik awal berkendara. */
  origin: GeoPoint;
  /** Sudut pemasangan ponsel (miring ke belakang), derajat. */
  mountPitchDeg: number;
  seed: number;
}

export const DEFAULT_SIM: SimOptions = {
  sampleHz: 60,
  cruiseKmh: 60,
  targetIri: 4.5,
  bumpsPerKm: 3,
  origin: { latitude: -6.9667, longitude: 110.42 }, // sekitar Semarang
  mountPitchDeg: 22,
  seed: 7,
};

/**
 * Sumber simulasi berkendara.
 *
 * Menyusun jalan yang membelok perlahan dengan kekasaran acak berskala menuju
 * IRI sasaran, menyuntik guncangan berkala, lalu memutar gravitasi + gerak
 * vertikal ke kerangka ponsel yang dimiringkan. Kalibrasi di aplikasi harus
 * mampu memulihkan sudut pemasangan itu dari data yang sama.
 */
export class SimulatedSensorSource implements SensorSource {
  readonly simulated = true;
  private motionCb: ((m: RawMotion) => void) | null = null;
  private fixCb: ((f: RawFix) => void) | null = null;
  private raf = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private fixTimer: ReturnType<typeof setInterval> | null = null;
  private readonly o: SimOptions;

  private seed: number;
  private t0 = 0;
  private distance = 0;
  private heading = 20;
  private pos: GeoPoint;
  private pink = 0;
  private nextBumpAt = 0;
  private bumpUntil = -1;
  private bumpPeak = 0;
  private roughScale: number;

  constructor(opts: Partial<SimOptions> = {}) {
    this.o = { ...DEFAULT_SIM, ...opts };
    this.seed = this.o.seed;
    this.pos = { ...this.o.origin };
    // Skala kekasaran dikalibrasi kasar agar RMS percepatan sepadan IRI sasaran.
    this.roughScale = (this.o.targetIri / 4) * 0.11;
    this.nextBumpAt = this.bumpSpacing();
  }

  private rand(): number {
    this.seed = (this.seed * 1103515245 + 12345) & 0x7fffffff;
    return this.seed / 0x7fffffff;
  }
  private gauss(): number {
    return this.rand() + this.rand() + this.rand() - 1.5;
  }
  private bumpSpacing(): number {
    const mean = 1000 / Math.max(this.o.bumpsPerKm, 0.1);
    return this.distance + mean * (0.5 + this.rand());
  }

  async start(): Promise<void> {
    this.t0 = performance.timeOrigin + performance.now();
    const stepMs = 1000 / this.o.sampleHz;

    const tick = () => {
      const now = performance.timeOrigin + performance.now();
      this.step(now, stepMs / 1000);
    };
    this.timer = setInterval(tick, stepMs);

    this.fixTimer = setInterval(() => {
      const now = performance.timeOrigin + performance.now();
      this.fixCb?.({
        t: now,
        lat: this.pos.latitude,
        lon: this.pos.longitude,
        accuracy: 4 + this.rand() * 4,
        altitude: 8,
        speedKmh: this.o.cruiseKmh + this.gauss() * 1.5,
      });
    }, 1000);
  }

  private step(now: number, dt: number): void {
    const v = (this.o.cruiseKmh / 3.6) * (1 + this.gauss() * 0.01);
    const ds = v * dt;
    this.distance += ds;

    // Jalan membelok perlahan.
    this.heading += this.gauss() * 0.15;
    this.pos = project(this.pos, this.heading, ds);

    // Kekasaran: derau merah-muda + dua nada, berskala menuju IRI sasaran.
    this.pink = 0.96 * this.pink + this.gauss() * 0.5;
    const x = this.distance;
    let av =
      this.roughScale *
      (this.pink + 0.5 * Math.sin(x / 2.7) + 0.3 * Math.sin(x / 0.8) + 0.2 * Math.sin(x / 0.31)) *
      GRAVITY;

    // Guncangan tersuntik: getaran teredam saat ban melewati lubang.
    if (this.distance >= this.nextBumpAt && this.bumpUntil < 0) {
      this.bumpUntil = now + 500;
      this.bumpPeak = 0.5 + this.rand() * 1.4;
      this.nextBumpAt = this.bumpSpacing();
    }
    if (this.bumpUntil > 0) {
      const remain = (this.bumpUntil - now) / 1000;
      if (remain <= 0) {
        this.bumpUntil = -1;
      } else {
        const tb = 0.5 - remain;
        av += this.bumpPeak * GRAVITY * Math.exp(-tb * 13) * Math.sin(2 * Math.PI * 9 * tb);
      }
    }

    // Putar gravitasi + gerak vertikal ke kerangka ponsel yang dimiringkan.
    const p = this.o.mountPitchDeg * DEG2RAD;
    const up = GRAVITY + av; // besar percepatan sepanjang sumbu tegak sebenarnya
    const accel: Vec3 = {
      x: this.gauss() * 0.05,
      y: up * Math.sin(p) + this.gauss() * 0.03,
      z: up * Math.cos(p) + this.gauss() * 0.03,
    };
    const gyro: Vec3 = {
      x: this.gauss() * 0.02 + (av / GRAVITY) * 0.1,
      y: this.gauss() * 0.02,
      z: this.gauss() * 0.01,
    };

    this.motionCb?.({ t: now, accel, gyro, dt });
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.fixTimer) clearInterval(this.fixTimer);
    cancelAnimationFrame(this.raf);
    this.timer = null;
    this.fixTimer = null;
  }

  onMotion(cb: (m: RawMotion) => void): void {
    this.motionCb = cb;
  }
  onFix(cb: (f: RawFix) => void): void {
    this.fixCb = cb;
  }
}

/** Apakah perangkat ini punya sensor gerak sungguhan? Menentukan sumber baku. */
export function hasRealMotionSensors(): boolean {
  return typeof window !== "undefined" && "DeviceMotionEvent" in window && "ontouchstart" in window;
}
