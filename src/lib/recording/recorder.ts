/**
 * Mesin perekaman.
 *
 * Ini simpul tempat semua bermuara: sampel IMU mentah masuk, lalu fusi
 * orientasi, pemindahan ke kerangka kendaraan, deteksi guncangan, odometer
 * GPS, tata kelola kecepatan, dan estimasi IRI langsung berjalan di atasnya.
 * Keluarannya dua: telemetri ringan untuk HUD (dibatasi ~15 Hz) dan sampel
 * laju penuh yang disimpan untuk perhitungan cIRI pascaproses.
 *
 * Kelas ini murni logika — tidak menyentuh React maupun penyimpanan. Itu yang
 * membuatnya dapat diuji dan dipakai ulang di luar UI.
 */

import {
  MadgwickFusion,
  toVehicleFrame,
  mountDrift,
  quatToEuler,
  levelAnglesFromGravity,
  GRAVITY,
  type Vec3,
} from "@/lib/core/orientation";
import { StreamingFilter, designBandpass } from "@/lib/core/filters";
import { StreamingElevation, RollingAmplitude } from "@/lib/core/elevation";
import { BumpDetector, type BumpEvent, type BumpThresholds, type BumpSeverity } from "@/lib/core/bumps";
import {
  StreamingQuarterCar,
  IRI_SAMPLE_SPACING,
  type EIriCalibration,
} from "@/lib/core/iri";
import {
  SpeedGovernor,
  speedTone,
  type SpeedPolicy,
  type SpeedState,
  type SpeedVerdict,
} from "@/lib/core/speed";
import {
  createTrack,
  pushPoint,
  bearing,
  haversine,
  fixQuality,
  type TrackAccumulator,
  type TrackPoint,
  type FixQuality,
} from "@/lib/core/geo";
import {
  planShot,
  shouldCaptureRoutine,
  DEFAULT_MOUNT,
  type MountGeometry,
} from "@/lib/core/geometry";
import type { SensorSource, RawMotion, RawFix } from "@/lib/sensors/stream";
import type { FrameGrabber, CapturedFrame } from "./frames";
import type { StoredCalibration, Sample } from "@/lib/store/types";

export interface LiveTelemetry {
  running: boolean;
  /** Perekaman IRI aktif (kecepatan mapan di dalam jendela). */
  armed: boolean;
  t: number;
  speedKmh: number;
  speedState: SpeedState;
  tone: "baik" | "peringatan" | "kritis" | "netral";
  deviationKmh: number;
  warn: boolean;
  reason?: string;
  distanceM: number;
  /** Percepatan vertikal dinamis kerangka kendaraan, m/s². */
  az: number;
  roll: number;
  pitch: number;
  yaw: number;
  eIri: number;
  rmsG: number;
  /** Tinggi profil terkini relatif garis dasar bergerak, milimeter. */
  profileMm: number;
  /** Amplitudo gelombang puncak-ke-puncak jendela pendek, milimeter. */
  profilePeakMm: number;
  bumpCount: number;
  lastBump?: BumpEvent;
  photoCount: number;
  fix?: { lat: number; lon: number; accuracy?: number; quality: FixQuality };
  driftDeg: number;
  validPercent: number;
  sampleCount: number;
  simulated: boolean;
}

export interface PhotoCapture {
  frame: CapturedFrame;
  kind: "anomali" | "kilometer";
  t: number;
  distanceM: number;
  lat?: number;
  lon?: number;
  speedKmh: number;
  bump?: BumpEvent;
  leadTime?: number;
  /** Untuk foto kilometer: "awal" atau "akhir" ruas kilometer tersebut. */
  label?: string;
}

export interface RecorderCallbacks {
  onTelemetry?: (t: LiveTelemetry) => void;
  onBump?: (e: BumpEvent) => void;
  onPhoto?: (p: PhotoCapture) => void;
  onTrackPoint?: (p: TrackPoint) => void;
}

export interface RecorderConfig {
  calibration: StoredCalibration;
  speedPolicy: SpeedPolicy;
  bumpThresholds: BumpThresholds;
  eiri?: EIriCalibration;
  /** Koefisien kalibrasi K (IRI live dilaporkan = model × K), agar konsisten laporan. */
  iriCoefficient?: number;
  mount?: MountGeometry;
  photoIntervalM: number;
  /** Ambil foto otomatis saat anomali terdeteksi. Baku true. */
  photoOnAnomaly?: boolean;
  /** Keparahan minimum agar bump difoto. Baku "ringan" (semua). */
  photoMinSeverity?: BumpSeverity;
  sampleHz: number;
}

const SEVERITY_RANK: Record<BumpSeverity, number> = { ringan: 1, sedang: 2, berat: 3 };

const TELEMETRY_INTERVAL_MS = 66; // ~15 Hz
const RMS_WINDOW_S = 1.5;
/** Jarak sebelum batas kilometer berikutnya untuk memotret "akhir km", meter. */
const KM_END_OFFSET_M = 40;

export class Recorder {
  private readonly source: SensorSource;
  private readonly cfg: RecorderConfig;
  private readonly cb: RecorderCallbacks;
  private grabber: FrameGrabber | null;

  private fusion = new MadgwickFusion(0.04);
  private bandpass: StreamingFilter;
  private elevation: StreamingElevation;
  private amplitude: RollingAmplitude;
  private qcLive = new StreamingQuarterCar(120);
  private detector: BumpDetector;
  private governor: SpeedGovernor;
  private track: TrackAccumulator = createTrack();

  private running = false;
  private startedAt = 0;
  private distanceM = 0;
  private lastFixDistance = 0;
  private speedKmh = 0;
  private lastFix: RawFix | null = null;
  private headingDeg = 0;
  private lastTelemetryAt = 0;
  private lastRoutinePhotoM = 0;
  private kmEndDone = false;

  private rmsSquares: number[] = [];
  private rmsMax = 0;
  private eIri = 0;
  private liveIri = 0;
  private lastGridDist = NaN;
  private profileMm = 0;
  private profilePeakMm = 0;
  private lastVerdict: SpeedVerdict | null = null;
  private lastBump?: BumpEvent;
  private bumpCount = 0;
  private photoCount = 0;
  private currentEuler = { roll: 0, pitch: 0, yaw: 0 };
  /** Sudut kendaraan yang sudah di-nol-kan ke kalibrasi (pitch/roll relatif datar). */
  private levelEuler = { roll: 0, pitch: 0 };
  /** Estimasi gravitasi di kerangka kendaraan (EMA lambat), untuk zeroing. */
  private gravVehicle: Vec3 = { x: 0, y: 0, z: GRAVITY };
  private gravInit = false;
  private currentAz = 0;

  private readonly samples: Sample[] = [];

  constructor(
    source: SensorSource,
    cfg: RecorderConfig,
    callbacks: RecorderCallbacks = {},
    grabber: FrameGrabber | null = null,
  ) {
    this.source = source;
    this.cfg = cfg;
    this.cb = callbacks;
    this.grabber = grabber;

    const nyquist = cfg.sampleHz / 2;
    this.bandpass = new StreamingFilter(
      designBandpass(0.5, Math.min(30, nyquist * 0.9), cfg.sampleHz, 4),
    );
    this.elevation = new StreamingElevation(cfg.sampleHz);
    this.amplitude = new RollingAmplitude(1.2, cfg.sampleHz);
    this.detector = new BumpDetector({
      sampleHz: cfg.sampleHz,
      thresholds: cfg.bumpThresholds,
      beta: cfg.calibration.eiri?.speedExponent ?? 1,
    });
    this.governor = new SpeedGovernor(cfg.speedPolicy);
  }

  setGrabber(grabber: FrameGrabber | null): void {
    this.grabber = grabber;
  }

  get isRunning(): boolean {
    return this.running;
  }

  async start(): Promise<void> {
    this.running = true;
    this.startedAt = performance.timeOrigin + performance.now();
    this.rmsMax = 0;

    this.source.onMotion((m) => this.onMotion(m));
    this.source.onFix((f) => this.onFix(f));
    await this.source.start();
  }

  /**
   * Salinan data terkumpul TANPA menghentikan perekaman — untuk titik simpan
   * berkala. Larik disalin dangkal supaya penulisan asinkron tidak membaca larik
   * yang masih bertambah isinya saat itu juga.
   */
  snapshot(): { samples: Sample[]; track: TrackPoint[] } {
    return { samples: [...this.samples], track: [...this.track.points] };
  }

  /** Menghentikan sensor dan mengembalikan sampel laju penuh yang terkumpul. */
  stop(): { samples: Sample[]; track: TrackPoint[]; governor: SpeedGovernor } {
    this.running = false;
    this.source.stop();
    return { samples: this.samples, track: this.track.points, governor: this.governor };
  }

  private onFix(f: RawFix): void {
    // Kecepatan: utamakan GNSS; bila tak ada, turunkan dari perpindahan posisi.
    let speed = f.speedKmh;
    if (this.lastFix && (Number.isNaN(speed) || speed == null)) {
      const dtS = (f.t - this.lastFix.t) / 1000;
      if (dtS > 0) {
        const d = haversine(
          { latitude: this.lastFix.lat, longitude: this.lastFix.lon },
          { latitude: f.lat, longitude: f.lon },
        );
        speed = (d / dtS) * 3.6;
      }
    }
    if (Number.isFinite(speed)) this.speedKmh = speed;

    if (this.lastFix) {
      this.headingDeg = bearing(
        { latitude: this.lastFix.lat, longitude: this.lastFix.lon },
        { latitude: f.lat, longitude: f.lon },
      );
    }

    const pt = pushPoint(
      this.track,
      { latitude: f.lat, longitude: f.lon, altitude: f.altitude, accuracy: f.accuracy, timestamp: f.t },
      this.speedKmh,
      true,
    );
    if (pt) {
      // Jarak GPS adalah kebenaran; sinkronkan odometer dan lanjut integrasi.
      this.distanceM = this.track.totalDistanceM;
      this.lastFixDistance = this.distanceM;
      this.lastFix = f;
      this.cb.onTrackPoint?.(pt);
    } else {
      this.lastFix = f;
    }
  }

  private onMotion(m: RawMotion): void {
    if (!this.running) return;
    const cal = this.cfg.calibration;

    // 1. Fusi orientasi dari giroskop + akselerometer (tanpa magnetometer).
    const debiasedGyro: Vec3 = {
      x: m.gyro.x - cal.gyroBias.x,
      y: m.gyro.y - cal.gyroBias.y,
      z: m.gyro.z - cal.gyroBias.z,
    };
    this.fusion.update(debiasedGyro, m.accel, m.dt);
    this.currentEuler = quatToEuler(this.fusion.quaternion);

    // 2. Pindahkan percepatan ke kerangka kendaraan; ambil sumbu tegak.
    const vehicle = toVehicleFrame(m.accel, cal);
    const azDynamic = vehicle.z - GRAVITY;
    this.currentAz = azDynamic;

    // Estimasi gravitasi kendaraan (EMA ~0,7 dtk) → sudut kemiringan ter-nol-kan.
    // Saat kendaraan datar, ini membaca pitch/roll ≈ 0 (titik nol kalibrasi).
    if (!this.gravInit) {
      this.gravVehicle = { ...vehicle };
      this.gravInit = true;
    } else {
      const a = Math.min(1, m.dt / 0.7);
      this.gravVehicle = {
        x: this.gravVehicle.x + a * (vehicle.x - this.gravVehicle.x),
        y: this.gravVehicle.y + a * (vehicle.y - this.gravVehicle.y),
        z: this.gravVehicle.z + a * (vehicle.z - this.gravVehicle.z),
      };
    }
    this.levelEuler = levelAnglesFromGravity(this.gravVehicle);

    // Tinggi profil langsung (mm): integrasi ganda kausal ber-highpass.
    const el = this.elevation.push(azDynamic, m.dt);
    this.profileMm = el.mm;
    this.profilePeakMm = this.amplitude.push(el.mm);

    // 3. Odometer antar-fix: teruskan jarak dari kecepatan terakhir.
    this.distanceM += (this.speedKmh / 3.6) * m.dt;

    // IRI live via quarter-car streaming: suapkan profil tiap 0,25 m (grid IRI),
    // memakai METODE YANG SAMA dengan cIRI pascaproses agar angka konsisten.
    if (Number.isNaN(this.lastGridDist)) this.lastGridDist = this.distanceM;
    let guard = 0;
    while (this.distanceM - this.lastGridDist >= IRI_SAMPLE_SPACING && guard++ < 64) {
      this.lastGridDist += IRI_SAMPLE_SPACING;
      this.liveIri = this.qcLive.push(el.mm / 1000);
    }

    // 4. Tata kelola kecepatan menandai sampel sah/tak sah.
    const verdict = this.governor.evaluate(this.speedKmh, m.t);
    this.lastVerdict = verdict;

    // 5. RMS bergulir dari percepatan ter-bandpass (dipertahankan untuk field
    //    rmsG di telemetri; IRI live kini dari quarter-car streaming di bawah).
    const filtered = this.bandpass.push(vehicle.z);
    const g = filtered / GRAVITY;
    this.pushRms(g * g);
    if (verdict.valid) {
      // IRI live = quarter-car streaming × koefisien K (sama seperti laporan).
      this.eIri = this.liveIri * (this.cfg.iriCoefficient ?? 1);
    }

    // 6. Deteksi guncangan (menyaring sendiri; feed sumbu tegak apa adanya).
    const bump = this.detector.push({
      timestamp: m.t,
      accelZ: vehicle.z,
      speedKmh: this.speedKmh,
      distanceM: this.distanceM,
      latitude: this.lastFix?.lat,
      longitude: this.lastFix?.lon,
    });
    if (bump) this.handleBump(bump);

    // 7. Foto rutin per kilometer: satu di AWAL km, satu di AKHIR km.
    const interval = this.cfg.photoIntervalM;
    if (interval > 0) {
      if (shouldCaptureRoutine(this.distanceM, this.lastRoutinePhotoM, interval)) {
        this.lastRoutinePhotoM = Math.floor(this.distanceM / interval) * interval;
        this.kmEndDone = false;
        this.captureRoutine(m.t, "awal");
      }
      // Akhir km: sedikit sebelum batas berikutnya, agar tetap di dalam km itu.
      const endAt = this.lastRoutinePhotoM + interval - KM_END_OFFSET_M;
      if (!this.kmEndDone && this.distanceM >= endAt && endAt > 0) {
        this.kmEndDone = true;
        this.captureRoutine(m.t, "akhir");
      }
    }

    // 8. Simpan sampel laju penuh untuk pascaproses.
    this.samples.push({
      t: m.t,
      az: azDynamic,
      roll: this.levelEuler.roll,
      pitch: this.levelEuler.pitch,
      yaw: Number.isFinite(this.headingDeg) ? this.headingDeg : this.currentEuler.yaw,
      speedKmh: this.speedKmh,
      distanceM: this.distanceM,
      lat: this.lastFix?.lat,
      lon: this.lastFix?.lon,
      valid: verdict.valid,
    });

    // 9. Telemetri untuk HUD, dibatasi lajunya.
    if (m.t - this.lastTelemetryAt >= TELEMETRY_INTERVAL_MS) {
      this.lastTelemetryAt = m.t;
      this.emitTelemetry(m.t, verdict);
    }
  }

  private handleBump(bump: BumpEvent): void {
    this.lastBump = bump;
    this.bumpCount += 1;
    this.cb.onBump?.(bump);

    if (this.cfg.photoOnAnomaly === false || !this.grabber?.available) return;
    // Hanya foto bump yang cukup parah (hindari foto tiap guncangan kecil).
    const minRank = SEVERITY_RANK[this.cfg.photoMinSeverity ?? "ringan"];
    if (SEVERITY_RANK[bump.severity] < minRank) return;
    const plan = planShot(bump.speedKmh, this.cfg.mount ?? DEFAULT_MOUNT);
    const targetMs = bump.timestamp - plan.leadTime * 1000;
    const frame = this.grabber.grabNearest(targetMs);
    if (frame) {
      this.photoCount += 1;
      this.cb.onPhoto?.({
        frame,
        kind: "anomali",
        t: bump.timestamp,
        distanceM: bump.distanceM,
        lat: bump.latitude,
        lon: bump.longitude,
        speedKmh: bump.speedKmh,
        bump,
        leadTime: plan.leadTime,
      });
    }
  }

  private captureRoutine(t: number, label: "awal" | "akhir"): void {
    if (!this.grabber?.available) return;
    const frame = this.grabber.grabNow();
    if (!frame) return;
    this.photoCount += 1;
    this.cb.onPhoto?.({
      frame,
      kind: "kilometer",
      t,
      distanceM: this.distanceM,
      lat: this.lastFix?.lat,
      lon: this.lastFix?.lon,
      speedKmh: this.speedKmh,
      label,
    });
  }

  private pushRms(square: number): void {
    const maxLen = Math.round(RMS_WINDOW_S * this.cfg.sampleHz);
    this.rmsSquares.push(square);
    if (this.rmsSquares.length > maxLen) this.rmsSquares.shift();
  }
  private rmsMean(): number {
    if (this.rmsSquares.length === 0) return 0;
    return this.rmsSquares.reduce((a, b) => a + b, 0) / this.rmsSquares.length;
  }

  private emitTelemetry(t: number, verdict: SpeedVerdict): void {
    const drift = mountDrift(this.currentEuler, this.cfg.calibration.referenceEuler);
    const rms = Math.sqrt(this.rmsMean());
    this.cb.onTelemetry?.({
      running: this.running,
      armed: verdict.valid,
      t,
      speedKmh: this.speedKmh,
      speedState: verdict.state,
      tone: speedTone(verdict.state),
      deviationKmh: verdict.deviationKmh,
      warn: verdict.warn,
      reason: verdict.reason,
      distanceM: this.distanceM,
      az: this.currentAz,
      roll: this.levelEuler.roll,
      pitch: this.levelEuler.pitch,
      yaw: Number.isFinite(this.headingDeg) ? this.headingDeg : this.currentEuler.yaw,
      eIri: this.eIri,
      rmsG: rms,
      profileMm: this.profileMm,
      profilePeakMm: this.profilePeakMm,
      bumpCount: this.bumpCount,
      lastBump: this.lastBump,
      photoCount: this.photoCount,
      fix: this.lastFix
        ? {
            lat: this.lastFix.lat,
            lon: this.lastFix.lon,
            accuracy: this.lastFix.accuracy,
            quality: fixQuality(this.lastFix.accuracy),
          }
        : undefined,
      driftDeg: drift,
      validPercent: 100 - this.governor.invalidPercent,
      sampleCount: this.samples.length,
      simulated: this.source.simulated,
    });
  }
}
