import { describe, it, expect } from "vitest";
import { analyzeSession, perKmIri } from "../analysis";
import { DEFAULT_THRESHOLDS } from "@/lib/core/iri";
import { GRAVITY } from "@/lib/core/orientation";
import type { Sample } from "@/lib/store/types";

/** Membuat sampel sintetis: jalan bergelombang + kecepatan tetap sepanjang garis. */
function makeSamples(opts: { seconds: number; hz: number; speedKmh: number; roughness: number }): Sample[] {
  const { seconds, hz, speedKmh, roughness } = opts;
  const n = seconds * hz;
  const out: Sample[] = [];
  const t0 = 1_700_000_000_000;
  let pink = 0;
  let seed = 5;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff - 0.5;
  };
  const v = speedKmh / 3.6;
  let dist = 0;
  for (let i = 0; i < n; i++) {
    const t = i / hz;
    dist += v / hz;
    pink = 0.95 * pink + rand();
    const az = roughness * (pink + 0.4 * Math.sin(dist / 2.5)) * GRAVITY;
    out.push({
      t: t0 + t * 1000,
      az,
      roll: 0,
      pitch: 0,
      yaw: 90,
      speedKmh,
      distanceM: dist,
      lat: -6.97 + dist * 1e-5,
      lon: 110.42 + dist * 1e-5,
      valid: true,
    });
  }
  return out;
}

describe("analisis sesi diperkaya", () => {
  const samples = makeSamples({ seconds: 60, hz: 60, speedKmh: 60, roughness: 0.06 });
  const a = analyzeSession(samples, DEFAULT_THRESHOLDS, { sectionLengthM: 100, fineLengthM: 25, concernCount: 10 });

  it("menghasilkan profil mm dan seksi", () => {
    expect(a.profileMm.length).toBeGreaterThan(100);
    expect(a.sections.length).toBeGreaterThanOrEqual(5);
    expect(a.lengthM).toBeGreaterThan(500);
  });

  it("tiap seksi punya metrik Ʃ|Δ| dan Peak dalam mm yang wajar", () => {
    for (const s of a.sections) {
      expect(s.sumAbsDevMm).toBeGreaterThanOrEqual(0);
      expect(s.peakDevMm).toBeGreaterThanOrEqual(0);
      // Ʃ|Δ| (total naik-turun) tak mungkin lebih kecil dari simpangan puncak.
      expect(s.sumAbsDevMm + 1e-6).toBeGreaterThanOrEqual(s.peakDevMm);
      expect(s.meanSpeedKmh).toBeGreaterThan(50);
      expect(s.meanSpeedKmh).toBeLessThan(70);
    }
  });

  it("segmen halus lebih banyak daripada seksi", () => {
    expect(a.fineSegments.length).toBeGreaterThan(a.sections.length);
  });

  it("distribusi kualitas berjumlah seratus persen", () => {
    const total = Object.values(a.distribution).reduce((s, v) => s + v.percent, 0);
    expect(total).toBeCloseTo(100, 6);
    const count = Object.values(a.distribution).reduce((s, v) => s + v.count, 0);
    expect(count).toBe(a.sections.length);
  });

  it("segmen perlu perhatian terurut menurun menurut IRI", () => {
    expect(a.concerns.length).toBeGreaterThan(0);
    for (let i = 1; i < a.concerns.length; i++) {
      expect(a.concerns[i].iri).toBeLessThanOrEqual(a.concerns[i - 1].iri);
    }
    expect(a.concerns[0].rank).toBe(1);
    expect(a.concerns[0].profileSliceMm.length).toBeGreaterThan(1);
    expect(a.concerns[0].midLat).toBeDefined();
  });

  it("merekam titik GPS awal dan akhir", () => {
    expect(a.gpsStart).toBeDefined();
    expect(a.gpsEnd).toBeDefined();
    expect(a.gpsEnd!.lat).toBeGreaterThan(a.gpsStart!.lat); // bergerak ke utara
  });

  it("koefisien K menskala IRI secara linear", () => {
    const base = analyzeSession(samples, DEFAULT_THRESHOLDS, { coefficient: 1 });
    const scaled = analyzeSession(samples, DEFAULT_THRESHOLDS, { coefficient: 2 });
    expect(scaled.iri).toBeCloseTo(base.iri * 2, 6);
    expect(scaled.iriRaw).toBeCloseTo(base.iriRaw, 6); // mentah tak terpengaruh K
    expect(scaled.sections[0].iri).toBeCloseTo(base.sections[0].iri * 2, 6);
  });

  it("kompatibel dengan pemanggilan lama (argumen angka = profileGain)", () => {
    const legacy = analyzeSession(samples, DEFAULT_THRESHOLDS, 1);
    expect(legacy.iri).toBeGreaterThan(0);
    expect(legacy.sections.length).toBeGreaterThan(0);
  });

  it("menangani sesi terlalu pendek tanpa galat", () => {
    const short = analyzeSession(samples.slice(0, 10), DEFAULT_THRESHOLDS);
    expect(short.iri).toBe(0);
    expect(short.sections).toHaveLength(0);
  });
});

describe("rekap IRI per kilometer", () => {
  const samples = makeSamples({ seconds: 150, hz: 60, speedKmh: 60, roughness: 0.06 });
  const a = analyzeSession(samples, DEFAULT_THRESHOLDS, { sectionLengthM: 100 });

  it("mengembalikan nilai mentah, bebas dari koefisien K", () => {
    const k1 = perKmIri(a, 0);
    const k2 = perKmIri(
      analyzeSession(samples, DEFAULT_THRESHOLDS, { sectionLengthM: 100, coefficient: 3 }),
      0,
    );
    expect(k1.length).toBeGreaterThan(0);
    expect(k2).toHaveLength(k1.length);
    for (let i = 0; i < k1.length; i++) expect(k2[i].iriRaw).toBeCloseTo(k1[i].iriRaw, 6);
  });

  it("menomori kilometer menurut STA awal ruas", () => {
    expect(perKmIri(a, 0)[0].km).toBe(0);
    expect(perKmIri(a, 21_000)[0].km).toBe(21); // survei mulai KM 21 → baris pertama KM 21
  });

  it("membagi seksi yang melewati batas kilometer ke kedua kilometer", () => {
    // STA awal 950 m: seksi 100 m pertama terbelah 50 m di KM 0 dan 50 m di KM 1.
    const bins = perKmIri(a, 950);
    expect(bins[0].km).toBe(0);
    expect(bins[0].lengthM).toBeCloseTo(50, 6);
    // Total panjang tetap kekal setelah pembelahan.
    const total = bins.reduce((s, k) => s + k.lengthM, 0);
    const sectionTotal = a.sections.reduce((s, x) => s + (x.endM - x.startM), 0);
    expect(total).toBeCloseTo(sectionTotal, 6);
  });

  it("merata-rata tertimbang panjang di dalam satu kilometer", () => {
    const bins = perKmIri(a, 0);
    const km0 = bins[0];
    const inKm0 = a.sections.filter((s) => s.startM < 1000);
    let num = 0;
    let den = 0;
    for (const s of inKm0) {
      const len = Math.min(s.endM, 1000) - s.startM;
      num += s.iri * len;
      den += len;
    }
    expect(km0.iriRaw).toBeCloseTo(num / den, 6);
  });
});
