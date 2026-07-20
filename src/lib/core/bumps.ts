/**
 * Deteksi dan klasifikasi guncangan.
 *
 * Amplitudo yang terukur bergantung pada kecepatan: lubang yang sama terasa
 * jauh lebih keras saat dilewati cepat. Karena itu setiap puncak dinormalkan ke
 * kecepatan acuan sebelum dibandingkan dengan ambang — tanpa langkah ini,
 * tingkat keparahan yang dilaporkan lebih menggambarkan gaya menyetir operator
 * daripada kondisi jalannya.
 */

import { designBandpass, StreamingFilter, integrate, filtfilt, designHighpass } from "./filters";
import { GRAVITY } from "./orientation";

export type BumpSeverity = "ringan" | "sedang" | "berat";

export interface BumpThresholds {
  /** Batas bawah agar sebuah puncak dianggap kejadian, dalam g ternormalkan. */
  ringan: number;
  sedang: number;
  berat: number;
}

export const DEFAULT_BUMP_THRESHOLDS: BumpThresholds = {
  ringan: 0.2,
  sedang: 0.35,
  berat: 0.6,
};

export const BUMP_LABEL: Record<BumpSeverity, string> = {
  ringan: "Ringan",
  sedang: "Sedang",
  berat: "Berat",
};

/** Kecepatan acuan normalisasi, km/jam. */
export const BUMP_REFERENCE_SPEED = 60;

/**
 * Jeda minimum antar-kejadian, milidetik.
 *
 * Satu lubang menghasilkan getaran teredam dengan beberapa puncak susulan.
 * Tanpa jeda ini, satu lubang tercatat sebagai lima kejadian dan kerapatan
 * anomali per kilometer menjadi tidak berarti.
 */
export const BUMP_REFRACTORY_MS = 400;

export interface BumpEvent {
  id: string;
  /** Saat puncak terjadi, milidetik epoch. */
  timestamp: number;
  /** Percepatan puncak apa adanya, dalam g. */
  peakG: number;
  /** Percepatan puncak sesudah dinormalkan ke kecepatan acuan, dalam g. */
  normalizedG: number;
  severity: BumpSeverity;
  speedKmh: number;
  /** Jarak tempuh kumulatif saat kejadian, meter. */
  distanceM: number;
  latitude?: number;
  longitude?: number;
  /** Perkiraan tinggi atau kedalaman dari integrasi ganda, milimeter. */
  displacementMm?: number;
}

/**
 * Normalisasi kecepatan.
 *
 *   a_ref = a_puncak × (v_ref / v)^β
 *
 * β baku 1,0; nilai sebenarnya ditetapkan saat kalibrasi karena bergantung pada
 * suspensi dan tekanan ban kendaraan yang dipakai.
 */
export function normalizePeak(peakG: number, speedKmh: number, beta = 1): number {
  const v = Math.max(speedKmh, 5);
  return peakG * Math.pow(BUMP_REFERENCE_SPEED / v, beta);
}

export function classifyBump(
  normalizedG: number,
  t: BumpThresholds = DEFAULT_BUMP_THRESHOLDS,
): BumpSeverity | null {
  if (normalizedG >= t.berat) return "berat";
  if (normalizedG >= t.sedang) return "sedang";
  if (normalizedG >= t.ringan) return "ringan";
  return null;
}

export interface DetectorOptions {
  sampleHz: number;
  thresholds?: BumpThresholds;
  /** Eksponen normalisasi kecepatan hasil kalibrasi. */
  beta?: number;
  refractoryMs?: number;
}

export interface DetectorSample {
  timestamp: number;
  /** Percepatan vertikal dalam kerangka kendaraan, m/s². */
  accelZ: number;
  speedKmh: number;
  distanceM: number;
  latitude?: number;
  longitude?: number;
}

/**
 * Pendeteksi berjalan untuk dipakai saat merekam.
 *
 * Bekerja dengan satu arah penapisan — pemrosesan maju-mundur mustahil pada
 * data yang belum selesai. Tundaan grup akibatnya sudah diperhitungkan sebagai
 * `DETECTION_LATENCY_S` saat memilih bingkai foto.
 */
export class BumpDetector {
  private readonly filter: StreamingFilter;
  private readonly thresholds: BumpThresholds;
  private readonly beta: number;
  private readonly refractoryMs: number;

  private lastEventAt = -Infinity;
  private candidate: DetectorSample | null = null;
  private candidatePeak = 0;
  private counter = 0;

  constructor(opts: DetectorOptions) {
    const nyquist = opts.sampleHz / 2;
    const upper = Math.min(30, nyquist * 0.9);
    this.filter = new StreamingFilter(designBandpass(0.5, upper, opts.sampleHz, 4));
    this.thresholds = opts.thresholds ?? DEFAULT_BUMP_THRESHOLDS;
    this.beta = opts.beta ?? 1;
    this.refractoryMs = opts.refractoryMs ?? BUMP_REFRACTORY_MS;
  }

  /** @returns kejadian bila puncak baru saja selesai terbentuk, jika tidak null. */
  push(sample: DetectorSample): BumpEvent | null {
    const filtered = this.filter.push(sample.accelZ);
    const g = Math.abs(filtered) / GRAVITY;
    const normalized = normalizePeak(g, sample.speedKmh, this.beta);

    const withinRefractory = sample.timestamp - this.lastEventAt < this.refractoryMs;

    if (normalized >= this.thresholds.ringan && !withinRefractory) {
      // Ikuti puncaknya sampai mulai turun, supaya yang tercatat benar-benar
      // nilai tertinggi dan bukan sampel pertama yang kebetulan melewati ambang.
      if (!this.candidate || normalized > this.candidatePeak) {
        this.candidate = sample;
        this.candidatePeak = normalized;
      }
      return null;
    }

    if (this.candidate) {
      const peak = this.candidate;
      const normalizedPeak = this.candidatePeak;
      this.candidate = null;
      this.candidatePeak = 0;

      const severity = classifyBump(normalizedPeak, this.thresholds);
      if (!severity) return null;

      this.lastEventAt = peak.timestamp;
      this.counter += 1;

      return {
        id: `BUMP-${String(this.counter).padStart(4, "0")}`,
        timestamp: peak.timestamp,
        peakG: normalizedPeak / Math.pow(BUMP_REFERENCE_SPEED / Math.max(peak.speedKmh, 5), this.beta),
        normalizedG: normalizedPeak,
        severity,
        speedKmh: peak.speedKmh,
        distanceM: peak.distanceM,
        latitude: peak.latitude,
        longitude: peak.longitude,
      };
    }

    return null;
  }

  reset(): void {
    this.filter.reset();
    this.candidate = null;
    this.candidatePeak = 0;
    this.lastEventAt = -Infinity;
  }
}

/**
 * Perkiraan tinggi atau kedalaman satu kejadian, milimeter.
 *
 * Dihitung dari jendela pendek di sekitar puncak, diintegrasikan dua kali
 * dengan penapisan fasa nol. Dipakai sebagai pemeriksaan silang terhadap kelas
 * keparahan: kejadian yang dinilai "berat" tapi perpindahannya hanya beberapa
 * milimeter biasanya menandakan ponsel bergetar di dudukannya, bukan lubang.
 */
export function estimateDisplacementMm(
  window: readonly number[],
  sampleHz: number,
): number {
  if (window.length < 16) return 0;

  const dt = 1 / sampleHz;
  const hp = designHighpass(0.5, sampleHz, 4);

  const a = filtfilt(hp, window);
  const v = filtfilt(hp, integrate(a, dt));
  const z = filtfilt(hp, integrate(v, dt));

  const peak = z.reduce((m, s) => Math.max(m, Math.abs(s)), 0);
  return peak * 1000;
}

/** Kerapatan kejadian per kilometer, dipisah per tingkat keparahan. */
export function bumpDensity(
  events: readonly BumpEvent[],
  lengthM: number,
): Record<BumpSeverity, number> & { total: number } {
  const km = lengthM / 1000;
  const counts: Record<BumpSeverity, number> = { ringan: 0, sedang: 0, berat: 0 };
  for (const e of events) counts[e.severity] += 1;

  if (km <= 0) return { ...counts, total: events.length };
  return {
    ringan: counts.ringan / km,
    sedang: counts.sedang / km,
    berat: counts.berat / km,
    total: events.length / km,
  };
}
