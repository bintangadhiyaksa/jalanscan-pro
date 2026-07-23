import { describe, it, expect } from "vitest";
import { Recorder } from "../recorder";
import { analyzeSession } from "../analysis";
import { project } from "@/lib/core/geo";
import { GRAVITY, IDENTITY_QUAT } from "@/lib/core/orientation";
import { DEFAULT_SPEED_POLICY } from "@/lib/core/speed";
import { DEFAULT_BUMP_THRESHOLDS } from "@/lib/core/bumps";
import { DEFAULT_THRESHOLDS, DEFAULT_EIRI_CALIBRATION } from "@/lib/core/iri";
import type { SensorSource, RawMotion, RawFix } from "@/lib/sensors/stream";
import type { StoredCalibration } from "@/lib/store/types";

/** Sumber yang dipompa manual agar wiring perekam teruji tanpa timer/RAF. */
class PumpSource implements SensorSource {
  readonly simulated = true;
  private m: ((x: RawMotion) => void) | null = null;
  private f: ((x: RawFix) => void) | null = null;
  async start() {}
  stop() {}
  onMotion(cb: (x: RawMotion) => void) {
    this.m = cb;
  }
  onFix(cb: (x: RawFix) => void) {
    this.f = cb;
  }
  emitMotion(x: RawMotion) {
    this.m?.(x);
  }
  emitFix(x: RawFix) {
    this.f?.(x);
  }
}

/** Kalibrasi identitas: kerangka ponsel = kerangka kendaraan, tanpa bias. */
const identityCal: StoredCalibration = {
  id: "cal-test",
  operatorKey: "op",
  accelBias: { x: 0, y: 0, z: 0 },
  gyroBias: { x: 0, y: 0, z: 0 },
  mountRotation: IDENTITY_QUAT,
  completedAt: Date.now(),
  referenceEuler: { roll: 0, pitch: 0, yaw: 0 },
  eiri: { ...DEFAULT_EIRI_CALIBRATION },
};

function drive(opts: { seconds: number; hz: number; speedKmh: number; bumpsAt: number[] }) {
  const { seconds, hz, speedKmh, bumpsAt } = opts;
  const n = seconds * hz;
  const motions: RawMotion[] = [];
  const fixes: RawFix[] = [];
  const t0 = 1_700_000_000_000;
  let pink = 0;
  let seed = 3;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff - 0.5;
  };
  let pos = { latitude: -6.97, longitude: 110.42 };

  for (let i = 0; i < n; i++) {
    const t = t0 + (i / hz) * 1000;
    const sec = i / hz;
    pink = 0.95 * pink + rand();
    let az = 0.06 * (pink + 0.4 * Math.sin(sec * 6)) * GRAVITY;
    for (const b of bumpsAt) {
      const dt = sec - b;
      if (dt >= 0 && dt < 0.5) az += 1.1 * GRAVITY * Math.exp(-dt * 13) * Math.sin(2 * Math.PI * 9 * dt);
    }
    // Kerangka identitas: gaya jetis tegak = GRAVITY + az pada sumbu z.
    motions.push({
      t,
      accel: { x: 0, y: 0, z: GRAVITY + az },
      gyro: { x: 0, y: 0, z: 0 },
      dt: 1 / hz,
    });
  }

  // Fix tiap detik sepanjang garis lurus ke timur pada kecepatan tetap.
  for (let s = 0; s <= seconds; s++) {
    pos = project(pos, 90, (speedKmh / 3.6) * (s === 0 ? 0 : 1));
    fixes.push({ t: t0 + s * 1000, lat: pos.latitude, lon: pos.longitude, accuracy: 4, altitude: 5, speedKmh });
  }
  return { motions, fixes };
}

describe("perekam end-to-end (dipompa)", () => {
  it("menghasilkan sampel, jarak, guncangan, dan IRI yang masuk akal", async () => {
    const source = new PumpSource();
    const bumps: string[] = [];
    let telemetryCount = 0;

    const recorder = new Recorder(
      source,
      {
        calibration: identityCal,
        speedPolicy: { ...DEFAULT_SPEED_POLICY, mode: "dari_nol" },
        bumpThresholds: DEFAULT_BUMP_THRESHOLDS,
        eiri: DEFAULT_EIRI_CALIBRATION,
        photoIntervalM: 100,
        sampleHz: 60,
      },
      {
        onBump: (e) => bumps.push(e.id),
        onTelemetry: () => telemetryCount++,
      },
      null,
    );

    await recorder.start();

    const { motions, fixes } = drive({ seconds: 30, hz: 60, speedKmh: 60, bumpsAt: [5, 12, 20, 26] });
    let fi = 0;
    for (let i = 0; i < motions.length; i++) {
      // Selipkan fix pada awal tiap detik.
      while (fi < fixes.length && fixes[fi].t <= motions[i].t) {
        source.emitFix(fixes[fi]);
        fi++;
      }
      source.emitMotion(motions[i]);
    }

    const { samples, track } = recorder.stop();

    // Sampel laju penuh terkumpul.
    expect(samples.length).toBe(30 * 60);
    // Odometer maju wajar: 60 km/j × 30 dtk ≈ 500 m (toleransi GPS/integrasi).
    const dist = samples[samples.length - 1].distanceM;
    expect(dist).toBeGreaterThan(400);
    expect(dist).toBeLessThan(600);
    // Jejak GPS terkumpul.
    expect(track.length).toBeGreaterThan(10);
    // Empat guncangan berat tersuntik terdeteksi; kekasaran latar bisa menambah
    // beberapa deteksi ringan — itu perilaku benar, bukan galat.
    expect(bumps.length).toBeGreaterThanOrEqual(4);
    expect(bumps.length).toBeLessThanOrEqual(10);
    // Telemetri mengalir.
    expect(telemetryCount).toBeGreaterThan(10);

    // Pascaproses memberi IRI di rentang jalan nyata.
    const a = analyzeSession(samples, DEFAULT_THRESHOLDS);
    expect(a.iri).toBeGreaterThan(0.5);
    expect(a.iri).toBeLessThan(30);
    expect(a.lengthM).toBeGreaterThan(300);
    expect(a.validPercent).toBeGreaterThan(90); // mode dari_nol, kecepatan tetap
    expect(a.sections.length).toBeGreaterThanOrEqual(3);
  });

  it("menandai data tak sah saat kecepatan di luar jendela", async () => {
    const source = new PumpSource();
    const recorder = new Recorder(
      source,
      {
        calibration: identityCal,
        speedPolicy: { ...DEFAULT_SPEED_POLICY, mode: "dari_nol", targetKmh: 60, toleranceKmh: 5 },
        bumpThresholds: DEFAULT_BUMP_THRESHOLDS,
        photoIntervalM: 0,
        sampleHz: 60,
      },
      {},
      null,
    );
    await recorder.start();

    // Kecepatan 90 km/j — jauh di atas jendela 55–65.
    const { motions, fixes } = drive({ seconds: 10, hz: 60, speedKmh: 90, bumpsAt: [] });
    let fi = 0;
    for (let i = 0; i < motions.length; i++) {
      while (fi < fixes.length && fixes[fi].t <= motions[i].t) source.emitFix(fixes[fi++]);
      source.emitMotion(motions[i]);
    }
    const { samples } = recorder.stop();
    const a = analyzeSession(samples, DEFAULT_THRESHOLDS);
    expect(a.validPercent).toBeLessThan(20);
  });

  it("snapshot() memberi salinan lepas di tengah rekaman (dasar titik simpan)", async () => {
    const source = new PumpSource();
    const recorder = new Recorder(
      source,
      {
        calibration: identityCal,
        speedPolicy: { ...DEFAULT_SPEED_POLICY, mode: "dari_nol" },
        bumpThresholds: DEFAULT_BUMP_THRESHOLDS,
        photoIntervalM: 0,
        sampleHz: 60,
      },
      {},
      null,
    );
    await recorder.start();

    const { motions, fixes } = drive({ seconds: 20, hz: 60, speedKmh: 60, bumpsAt: [4, 11] });
    const half = Math.floor(motions.length / 2);
    let fi = 0;
    const pump = (from: number, to: number) => {
      for (let i = from; i < to; i++) {
        while (fi < fixes.length && fixes[fi].t <= motions[i].t) source.emitFix(fixes[fi++]);
        source.emitMotion(motions[i]);
      }
    };

    pump(0, half);
    const mid = recorder.snapshot();
    expect(mid.samples.length).toBe(half);
    // Data separuh jalan sudah cukup untuk dianalisis — inilah yang menyelamatkan
    // survei bila tab tertutup sebelum sesi sempat dihentikan.
    const midAnalysis = analyzeSession(mid.samples, DEFAULT_THRESHOLDS);
    expect(midAnalysis.lengthM).toBeGreaterThan(50);

    // Perekaman TIDAK berhenti oleh snapshot, dan salinan tak ikut bertambah.
    pump(half, motions.length);
    expect(mid.samples.length).toBe(half);
    const { samples } = recorder.stop();
    expect(samples.length).toBe(motions.length);
  });
});
