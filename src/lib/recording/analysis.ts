/**
 * Analisis pascaproses satu sesi.
 *
 * Angka yang tampil saat merekam (eIRI) cepat tapi bergantung kendaraan.
 * Angka yang masuk laporan (cIRI) dihitung di sini: profil elevasi
 * direkonstruksi dari percepatan, lalu simulasi quarter-car golden car yang
 * sesungguhnya dijalankan terhadapnya dengan penapisan fasa nol — sesuatu yang
 * mustahil dilakukan langsung saat data belum lengkap.
 *
 * Selain IRI, tiap seksi juga membawa metrik fisik yang bisa langsung dibaca:
 *   Ʃ|Δ|  — total naik-turun permukaan sepanjang seksi (mm)
 *   Peak  — simpangan tunggal terbesar dari rata-rata seksi (mm)
 * dan kecepatan rata-rata di seksi itu. Koefisien K (kalibrasi) dikalikan ke
 * hasil akhir untuk menyetarakan ke alat acuan bila ada.
 */

import {
  reconstructProfile,
  quarterCar,
  segmentIri,
  conditionBreakdown,
  classifyIri,
  CONDITION_LABEL,
  IRI_SAMPLE_SPACING,
  type IriThresholds,
  type ConditionClass,
} from "@/lib/core/iri";
import type { Sample } from "@/lib/store/types";

export interface SectionDetail {
  startM: number;
  endM: number;
  /** IRI seksi (sudah dikali koefisien K), m/km. */
  iri: number;
  condition: ConditionClass;
  samples: number;
  /** Total naik-turun permukaan sepanjang seksi, mm. */
  sumAbsDevMm: number;
  /** Simpangan tunggal terbesar dari rata-rata seksi, mm. */
  peakDevMm: number;
  meanSpeedKmh: number;
}

export interface FineSegment {
  startM: number;
  endM: number;
  iri: number;
  condition: ConditionClass;
}

export interface ConcernSegment extends SectionDetail {
  rank: number;
  midLat?: number;
  midLon?: number;
  /** Potongan profil (mm) untuk grafik kecil di laporan. */
  profileSliceMm: number[];
}

export interface SessionAnalysis {
  /** cIRI ruas tertimbang panjang (sudah × K), m/km. */
  iri: number;
  /** IRI sebelum dikali koefisien K. */
  iriRaw: number;
  coefficient: number;
  condition: ConditionClass;
  sections: SectionDetail[];
  fineSegments: FineSegment[];
  concerns: ConcernSegment[];
  breakdown: Record<ConditionClass, { lengthM: number; percent: number }>;
  /** Distribusi kualitas per seksi: jumlah & persen. */
  distribution: Record<ConditionClass, { count: number; percent: number }>;
  lengthM: number;
  meanSpeedKmh: number;
  validPercent: number;
  /** Total naik-turun permukaan sepanjang ruas (Σ|Δ|), mm. */
  totalDeviationMm: number;
  /** Kekasaran rata: cm naik-turun per meter ditempuh. */
  cmPerMeter: number;
  /** Kekasaran rata: meter naik-turun per km ditempuh (= 10 × cm/m). */
  mPerKm: number;
  /** Profil elevasi semu, mm, pada jarak IRI_SAMPLE_SPACING. */
  profileMm: number[];
  spacingM: number;
  profilePoints: number;
  totalKm: number;
  gpsStart?: { lat: number; lon: number };
  gpsEnd?: { lat: number; lon: number };
}

/**
 * Rekap IRI satu kilometer penuh — bentuk yang dipakai lembar acuan ruas tol
 * (mis. "KM 21 lajur L1 = 5,6 m/km"), agar hasil aplikasi dapat disandingkan
 * langsung dengan data resmi pengelola jalan.
 */
export interface KmIri {
  /** Nomor kilometer absolut: floor((STA awal ruas + jarak tempuh) / 1000). */
  km: number;
  /** IRI kilometer ini SEBELUM dikali koefisien K, m/km. */
  iriRaw: number;
  /** Panjang jalan yang benar-benar terekam di dalam kilometer ini, meter. */
  lengthM: number;
}

/**
 * Kelompokkan seksi menjadi IRI per kilometer absolut.
 *
 * Seksi yang melewati batas kilometer dipotong dan panjangnya dibagi ke kedua
 * kilometer, sehingga rata-rata tetap tertimbang panjang meski panjang seksi
 * tidak habis membagi 1000 m. Nilai dikembalikan MENTAH (dibagi K) supaya masih
 * sah dipakai kembali bila koefisien kalibrasi proyek berubah kemudian.
 */
export function perKmIri(analysis: SessionAnalysis, staOffsetM = 0): KmIri[] {
  const K = analysis.coefficient || 1;
  const bins = new Map<number, { iriLen: number; len: number }>();
  for (const s of analysis.sections) {
    let at = s.startM + staOffsetM;
    const end = s.endM + staOffsetM;
    while (at < end) {
      const km = Math.floor(at / 1000);
      const stop = Math.min(end, (km + 1) * 1000);
      const len = stop - at;
      const b = bins.get(km) ?? { iriLen: 0, len: 0 };
      b.iriLen += (s.iri / K) * len;
      b.len += len;
      bins.set(km, b);
      at = stop;
    }
  }
  return [...bins.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([km, b]) => ({ km, iriRaw: b.len > 0 ? b.iriLen / b.len : 0, lengthM: b.len }));
}

/**
 * Deret percepatan vertikal di sekitar satu waktu (mis. puncak guncangan),
 * dari −windowS sampai +windowS detik. Dipakai membuat grafik tanda-tangan bump.
 */
export function bumpSignatureSeries(
  samples: readonly Sample[],
  centerT: number,
  windowS = 2,
): { tRel: number; az: number }[] {
  const lo = centerT - windowS * 1000;
  const hi = centerT + windowS * 1000;
  const out: { tRel: number; az: number }[] = [];
  for (const s of samples) {
    if (s.t >= lo && s.t <= hi) out.push({ tRel: (s.t - centerT) / 1000, az: s.az });
  }
  return out;
}

/** Menaksir laju cuplik dari selang antar-sampel median. */
export function estimateSampleHz(samples: readonly Sample[]): number {
  if (samples.length < 4) return 60;
  const dts: number[] = [];
  for (let i = 1; i < Math.min(samples.length, 400); i++) {
    const dt = samples[i].t - samples[i - 1].t;
    if (dt > 0 && dt < 200) dts.push(dt);
  }
  if (dts.length === 0) return 60;
  dts.sort((a, b) => a - b);
  const medianMs = dts[Math.floor(dts.length / 2)];
  return Math.round(1000 / medianMs);
}

const CONDITIONS: ConditionClass[] = ["baik", "sedang", "rusak_ringan", "rusak_berat"];

export interface AnalyzeOptions {
  coefficient?: number;
  sectionLengthM?: number;
  fineLengthM?: number;
  concernCount?: number;
  profileGain?: number;
}

export function analyzeSession(
  samples: readonly Sample[],
  thresholds: IriThresholds,
  options: AnalyzeOptions | number = {},
): SessionAnalysis {
  // Kompatibilitas: dulu argumen ketiga adalah profileGain (angka).
  const opt: AnalyzeOptions = typeof options === "number" ? { profileGain: options } : options;
  const K = opt.coefficient ?? 1;
  const sectionLen = opt.sectionLengthM ?? 100;
  const fineLen = opt.fineLengthM ?? 25;
  const topN = opt.concernCount ?? 10;
  const gain = opt.profileGain ?? 1;

  const empty: SessionAnalysis = {
    iri: 0,
    iriRaw: 0,
    coefficient: K,
    condition: "baik",
    sections: [],
    fineSegments: [],
    concerns: [],
    breakdown: conditionBreakdown([]),
    distribution: emptyDistribution(),
    lengthM: 0,
    meanSpeedKmh: 0,
    validPercent: 0,
    totalDeviationMm: 0,
    cmPerMeter: 0,
    mPerKm: 0,
    profileMm: [],
    spacingM: IRI_SAMPLE_SPACING,
    profilePoints: 0,
    totalKm: 0,
  };
  if (samples.length < 32) return empty;

  const hz = estimateSampleHz(samples);
  const az = samples.map((s) => s.az);
  const dist = samples.map((s) => s.distanceM);

  const recon = reconstructProfile(az, hz, dist, gain);
  if (recon.profile.length < 8) return { ...empty, ...speedAndValidity(samples), ...gps(samples) };

  const profileMm = recon.profile.map((v) => v * 1000);
  const spacing = IRI_SAMPLE_SPACING;
  const qc = quarterCar(recon.profile);

  // Seksi 100 m dengan K + metrik mm + kecepatan.
  const baseSections = segmentIri(qc, sectionLen, spacing, thresholds);
  const meanSpeeds = sectionMeanSpeeds(samples, baseSections);
  const sections: SectionDetail[] = baseSections.map((s, i) => {
    const iri = s.iri * K;
    const dev = sectionDeviation(profileMm, s.startM, s.endM, spacing);
    return {
      startM: s.startM,
      endM: s.endM,
      iri,
      condition: classifyIri(iri, thresholds),
      samples: s.samples,
      sumAbsDevMm: dev.sumAbsMm,
      peakDevMm: dev.peakMm,
      meanSpeedKmh: meanSpeeds[i],
    };
  });

  // Segmen halus untuk grafik batang rinci.
  const fineSegments: FineSegment[] = segmentIri(qc, fineLen, spacing, thresholds).map((s) => {
    const iri = s.iri * K;
    return { startM: s.startM, endM: s.endM, iri, condition: classifyIri(iri, thresholds) };
  });

  const totalLen = sections.reduce((a, s) => a + (s.endM - s.startM), 0);
  const iriRaw = totalLen > 0 ? sections.reduce((a, s) => a + (s.iri / K) * (s.endM - s.startM), 0) / totalLen : 0;
  const iri = iriRaw * K;

  // Total naik-turun permukaan (Σ|Δ|) sepanjang seluruh profil, mm → satuan turunan.
  let totalDeviationMm = 0;
  for (let i = 1; i < profileMm.length; i++) totalDeviationMm += Math.abs(profileMm[i] - profileMm[i - 1]);
  const lenForRate = recon.lengthM > 0 ? recon.lengthM : 1;
  const cmPerMeter = totalDeviationMm / 10 / lenForRate;
  const mPerKm = totalDeviationMm / lenForRate; // (mm total)/(m) = mm/m = m/km

  // Segmen perlu perhatian: seksi ter-IRI-tertinggi.
  const concerns: ConcernSegment[] = [...sections]
    .map((s, idx) => ({ s, idx }))
    .sort((a, b) => b.s.iri - a.s.iri)
    .slice(0, topN)
    .map((e, rank) => {
      const s = e.s;
      const midM = (s.startM + s.endM) / 2;
      const g = sampleNearDistance(samples, midM);
      return {
        ...s,
        rank: rank + 1,
        midLat: g?.lat,
        midLon: g?.lon,
        profileSliceMm: profileSlice(profileMm, s.startM, s.endM, spacing),
      };
    });

  return {
    iri,
    iriRaw,
    coefficient: K,
    condition: classifyIri(iri, thresholds),
    sections,
    fineSegments,
    concerns,
    breakdown: breakdownFromSections(sections),
    distribution: distributionFromSections(sections),
    lengthM: recon.lengthM,
    totalDeviationMm,
    cmPerMeter,
    mPerKm,
    profileMm,
    spacingM: spacing,
    profilePoints: recon.profile.length,
    totalKm: recon.lengthM / 1000,
    ...speedAndValidity(samples),
    ...gps(samples),
  };
}

/* -------------------------------- helper -------------------------------- */

function idxAt(distanceM: number, spacing: number, len: number): number {
  return Math.max(0, Math.min(len - 1, Math.round(distanceM / spacing)));
}

function sectionDeviation(
  profileMm: number[],
  startM: number,
  endM: number,
  spacing: number,
): { sumAbsMm: number; peakMm: number } {
  const a = idxAt(startM, spacing, profileMm.length);
  const b = idxAt(endM, spacing, profileMm.length);
  if (b <= a) return { sumAbsMm: 0, peakMm: 0 };

  let sum = 0;
  for (let i = a + 1; i <= b; i++) sum += Math.abs(profileMm[i] - profileMm[i - 1]);

  let mean = 0;
  for (let i = a; i <= b; i++) mean += profileMm[i];
  mean /= b - a + 1;

  let peak = 0;
  for (let i = a; i <= b; i++) peak = Math.max(peak, Math.abs(profileMm[i] - mean));

  return { sumAbsMm: sum, peakMm: peak };
}

function profileSlice(profileMm: number[], startM: number, endM: number, spacing: number): number[] {
  const a = idxAt(startM, spacing, profileMm.length);
  const b = idxAt(endM, spacing, profileMm.length);
  return profileMm.slice(a, b + 1);
}

function sectionMeanSpeeds(
  samples: readonly Sample[],
  sections: { startM: number; endM: number }[],
): number[] {
  const sum = sections.map(() => 0);
  const cnt = sections.map(() => 0);
  let si = 0;
  for (const s of samples) {
    while (si < sections.length - 1 && s.distanceM >= sections[si].endM) si++;
    if (s.distanceM >= sections[si].startM && s.distanceM <= sections[si].endM) {
      sum[si] += s.speedKmh;
      cnt[si] += 1;
    }
  }
  return sections.map((_, i) => (cnt[i] > 0 ? sum[i] / cnt[i] : 0));
}

function sampleNearDistance(
  samples: readonly Sample[],
  distanceM: number,
): { lat: number; lon: number } | undefined {
  let best: Sample | undefined;
  let gap = Infinity;
  for (const s of samples) {
    if (s.lat == null || s.lon == null) continue;
    const g = Math.abs(s.distanceM - distanceM);
    if (g < gap) {
      gap = g;
      best = s;
    }
  }
  return best && best.lat != null && best.lon != null ? { lat: best.lat, lon: best.lon } : undefined;
}

function breakdownFromSections(
  sections: SectionDetail[],
): Record<ConditionClass, { lengthM: number; percent: number }> {
  const acc: Record<ConditionClass, number> = { baik: 0, sedang: 0, rusak_ringan: 0, rusak_berat: 0 };
  let total = 0;
  for (const s of sections) {
    const len = s.endM - s.startM;
    acc[s.condition] += len;
    total += len;
  }
  const out = {} as Record<ConditionClass, { lengthM: number; percent: number }>;
  for (const k of CONDITIONS) out[k] = { lengthM: acc[k], percent: total > 0 ? (acc[k] / total) * 100 : 0 };
  return out;
}

function distributionFromSections(
  sections: SectionDetail[],
): Record<ConditionClass, { count: number; percent: number }> {
  const acc: Record<ConditionClass, number> = { baik: 0, sedang: 0, rusak_ringan: 0, rusak_berat: 0 };
  for (const s of sections) acc[s.condition] += 1;
  const total = sections.length;
  const out = {} as Record<ConditionClass, { count: number; percent: number }>;
  for (const k of CONDITIONS) out[k] = { count: acc[k], percent: total > 0 ? (acc[k] / total) * 100 : 0 };
  return out;
}

function emptyDistribution(): Record<ConditionClass, { count: number; percent: number }> {
  const out = {} as Record<ConditionClass, { count: number; percent: number }>;
  for (const k of CONDITIONS) out[k] = { count: 0, percent: 0 };
  return out;
}

function speedAndValidity(samples: readonly Sample[]): { meanSpeedKmh: number; validPercent: number } {
  let sum = 0;
  let valid = 0;
  for (const s of samples) {
    sum += s.speedKmh;
    if (s.valid) valid += 1;
  }
  return {
    meanSpeedKmh: samples.length ? sum / samples.length : 0,
    validPercent: samples.length ? (valid / samples.length) * 100 : 0,
  };
}

function gps(samples: readonly Sample[]): {
  gpsStart?: { lat: number; lon: number };
  gpsEnd?: { lat: number; lon: number };
} {
  let start: { lat: number; lon: number } | undefined;
  let end: { lat: number; lon: number } | undefined;
  for (const s of samples) {
    if (s.lat != null && s.lon != null) {
      if (!start) start = { lat: s.lat, lon: s.lon };
      end = { lat: s.lat, lon: s.lon };
    }
  }
  return { gpsStart: start, gpsEnd: end };
}

export { CONDITION_LABEL };
