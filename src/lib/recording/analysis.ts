/**
 * Analisis pascaproses satu sesi.
 *
 * Angka yang tampil saat merekam (eIRI) cepat tapi bergantung kendaraan.
 * Angka yang masuk laporan (cIRI) dihitung di sini: profil elevasi
 * direkonstruksi dari percepatan, lalu simulasi quarter-car golden car yang
 * sesungguhnya dijalankan terhadapnya dengan penapisan fasa nol — sesuatu yang
 * mustahil dilakukan langsung saat data belum lengkap.
 */

import {
  reconstructProfile,
  quarterCar,
  segmentIri,
  weightedIri,
  conditionBreakdown,
  classifyIri,
  IRI_SAMPLE_SPACING,
  type SegmentIri,
  type IriThresholds,
  type ConditionClass,
} from "@/lib/core/iri";
import type { Sample } from "@/lib/store/types";

export interface SessionAnalysis {
  /** cIRI ruas tertimbang panjang, m/km. */
  iri: number;
  condition: ConditionClass;
  segments: SegmentIri[];
  breakdown: Record<ConditionClass, { lengthM: number; percent: number }>;
  lengthM: number;
  meanSpeedKmh: number;
  validPercent: number;
  /** Jumlah titik profil 0,25 m yang direkonstruksi. */
  profilePoints: number;
  /** Panjang total dalam kilometer, untuk metrik m/total-km. */
  totalKm: number;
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

/**
 * @param profileGain penguatan kalibrasi rekonstruksi; 1 memberi perpindahan
 *   massa terpegas apa adanya. Nilai sebenarnya berasal dari kalibrasi terhadap
 *   alat acuan bila tersedia.
 */
export function analyzeSession(
  samples: readonly Sample[],
  thresholds: IriThresholds,
  profileGain = 1,
): SessionAnalysis {
  const empty: SessionAnalysis = {
    iri: 0,
    condition: "baik",
    segments: [],
    breakdown: conditionBreakdown([]),
    lengthM: 0,
    meanSpeedKmh: 0,
    validPercent: 0,
    profilePoints: 0,
    totalKm: 0,
  };
  if (samples.length < 32) return empty;

  const hz = estimateSampleHz(samples);
  const az = samples.map((s) => s.az);
  const dist = samples.map((s) => s.distanceM);

  const recon = reconstructProfile(az, hz, dist, profileGain);
  if (recon.profile.length < 8) return { ...empty, ...speedAndValidity(samples) };

  const qc = quarterCar(recon.profile);
  const segments = segmentIri(qc, 100, IRI_SAMPLE_SPACING, thresholds);
  const iri = weightedIri(segments);

  return {
    iri,
    condition: classifyIri(iri, thresholds),
    segments,
    breakdown: conditionBreakdown(segments),
    lengthM: recon.lengthM,
    profilePoints: recon.profile.length,
    totalKm: recon.lengthM / 1000,
    ...speedAndValidity(samples),
  };
}

function speedAndValidity(samples: readonly Sample[]): {
  meanSpeedKmh: number;
  validPercent: number;
} {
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
