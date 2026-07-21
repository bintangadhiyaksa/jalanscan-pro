/**
 * Perhitungan International Roughness Index.
 *
 * Dua tingkat, dan keduanya selalu dilaporkan berdampingan:
 *
 *   eIRI — estimasi langsung dari RMS percepatan vertikal. Muncul seketika di
 *          layar saat merekam. Bergantung pada kendaraan, jadi konstantanya
 *          berasal dari kalibrasi.
 *
 *   cIRI — hasil simulasi quarter-car "golden car" yang sesungguhnya terhadap
 *          profil elevasi yang direkonstruksi. Ini angka yang masuk laporan.
 *
 * Definisi IRI mensyaratkan simulasi dijalankan pada 80 km/jam dengan sampel
 * profil tiap 0,25 m, berapa pun kecepatan survei sebenarnya. Itu bagian dari
 * definisinya, bukan pilihan yang boleh disetel.
 */

import { discretizeFOH, applyStateFOH, type Mat } from "./matrix";
import {
  designHighpass,
  filtfilt,
  integrate,
  movingAverageByBaselength,
  resampleToDistance,
} from "./filters";

/** Tetapan golden car. Nilai baku dalam definisi IRI; jangan diubah. */
export const GOLDEN_CAR = {
  /** Kekakuan ban dibagi massa terpegas, s⁻². */
  k1: 653,
  /** Kekakuan suspensi dibagi massa terpegas, s⁻². */
  k2: 63.3,
  /** Redaman suspensi dibagi massa terpegas, s⁻¹. */
  c: 6.0,
  /** Rasio massa tak-terpegas terhadap massa terpegas. */
  mu: 0.15,
} as const;

/** Kecepatan simulasi baku IRI, meter per detik (80 km/jam). */
export const IRI_SIM_SPEED = 80 / 3.6;

/** Jarak antar-sampel profil yang disyaratkan, meter. */
export const IRI_SAMPLE_SPACING = 0.25;

/** Panjang dasar penghalusan sebelum simulasi, meter. */
export const IRI_BASELENGTH = 0.25;

/** Panjang jalan yang dipakai menebak keadaan awal kendaraan, meter. */
const INIT_LENGTH = 11;

export type ConditionClass = "baik" | "sedang" | "rusak_ringan" | "rusak_berat";

export interface IriThresholds {
  baik: number;
  sedang: number;
  rusakRingan: number;
}

/** Kelas kondisi Bina Marga. Dapat disetel per proyek dan ikut tersimpan di ekspor. */
export const DEFAULT_THRESHOLDS: IriThresholds = {
  baik: 4,
  sedang: 8,
  rusakRingan: 12,
};

/** Preset jalan tol: standar pelayanan umumnya menuntut IRI di bawah 4 m/km. */
export const TOLL_THRESHOLDS: IriThresholds = {
  baik: 3,
  sedang: 4,
  rusakRingan: 6,
};

/**
 * Preset standar IRI internasional (World Bank / ASTM), memetakan skala 5-tingkat
 * ke 4 kelas aplikasi: Baik = Sangat Baik+Baik (<3,5), Sedang = Fair (<5),
 * Rusak ringan = Poor (<7,5), Rusak berat = Very Poor (≥7,5).
 */
export const INTERNATIONAL_THRESHOLDS: IriThresholds = {
  baik: 3.5,
  sedang: 5.0,
  rusakRingan: 7.5,
};

export interface IriGrade {
  /** Label Indonesia. */
  label: string;
  /** Label Inggris (istilah standar internasional). */
  en: string;
  color: string;
}

/**
 * Tingkat kondisi 5-band menurut panduan IRI internasional, apa adanya:
 *   <2,0 Sangat Baik · 2,0–3,5 Baik · 3,5–5,0 Sedang · 5,0–7,5 Buruk · >7,5 Sangat Buruk.
 * Terpisah dari `classifyIri` (yang memakai ambang proyek yang dapat disetel);
 * fungsi ini selalu memakai ambang standar untuk pelabelan headline laporan.
 */
export function iriGrade5(iri: number): IriGrade {
  if (iri < 2.0) return { label: "Sangat Baik", en: "Very Good", color: "#159a6b" };
  if (iri < 3.5) return { label: "Baik", en: "Good", color: "#35c08c" };
  if (iri < 5.0) return { label: "Sedang", en: "Fair", color: "#e7ae43" };
  if (iri < 7.5) return { label: "Buruk", en: "Poor", color: "#e97f3f" };
  return { label: "Sangat Buruk", en: "Very Poor", color: "#eb5b4c" };
}

export function classifyIri(iri: number, t: IriThresholds = DEFAULT_THRESHOLDS): ConditionClass {
  if (iri < t.baik) return "baik";
  if (iri < t.sedang) return "sedang";
  if (iri < t.rusakRingan) return "rusak_ringan";
  return "rusak_berat";
}

export const CONDITION_LABEL: Record<ConditionClass, string> = {
  baik: "Baik",
  sedang: "Sedang",
  rusak_ringan: "Rusak Ringan",
  rusak_berat: "Rusak Berat",
};

/** Matriks keadaan kontinu golden car. Keadaan: [z_s, ż_s, z_u, ż_u]. */
export function goldenCarMatrices(): { a: Mat; b: number[] } {
  const { k1, k2, c, mu } = GOLDEN_CAR;
  const a: Mat = [
    [0, 1, 0, 0],
    [-k2, -c, k2, c],
    [0, 0, 0, 1],
    [k2 / mu, c / mu, -(k1 + k2) / mu, -c / mu],
  ];
  const b = [0, 0, 0, k1 / mu];
  return { a, b };
}

export interface QuarterCarResult {
  /** IRI keseluruhan untuk profil yang diberikan, m/km. */
  iri: number;
  /** Kemiringan terektifikasi tiap langkah, dipakai untuk agregasi per segmen. */
  rectifiedSlope: number[];
  /** Panjang profil yang disimulasikan, meter. */
  lengthM: number;
}

/**
 * Menjalankan simulasi quarter-car terhadap profil elevasi.
 *
 * @param profile elevasi dalam meter, bersamaan jarak seragam
 * @param spacingM jarak antar-sampel; harus 0,25 m untuk IRI yang sah
 */
export function quarterCar(
  profile: readonly number[],
  spacingM: number = IRI_SAMPLE_SPACING,
): QuarterCarResult {
  const n = profile.length;
  if (n < 2) return { iri: 0, rectifiedSlope: [], lengthM: 0 };

  const smoothed = movingAverageByBaselength(profile, spacingM, IRI_BASELENGTH);
  const dt = spacingM / IRI_SIM_SPEED;
  const { a, b } = goldenCarMatrices();
  const { ad, bd0, bd1 } = discretizeFOH(a, b, dt);

  // Keadaan awal ditebak dari kemiringan rata-rata 11 meter pertama. Tanpa ini,
  // suspensi "terkejut" di awal tiap pass dan 50 meter pertama terbaca kasar
  // padahal jalannya mulus.
  const initSamples = Math.min(n - 1, Math.round(INIT_LENGTH / spacingM));
  const slope0 = initSamples > 0 ? (smoothed[initSamples] - smoothed[0]) / (initSamples * spacingM) : 0;
  const v0 = slope0 * IRI_SIM_SPEED;

  let x = [smoothed[0], v0, smoothed[0], v0];

  const rectifiedSlope = new Array<number>(n - 1);
  let accumulated = 0;

  for (let i = 1; i < n; i++) {
    // Masukan dianggap linear dari sampel i−1 ke i (asumsi profil baku IRI).
    x = applyStateFOH(ad, x, bd0, bd1, smoothed[i - 1], smoothed[i]);
    const rs = Math.abs(x[1] - x[3]);
    rectifiedSlope[i - 1] = rs;
    accumulated += rs * dt;
  }

  const lengthM = (n - 1) * spacingM;
  const iri = lengthM > 0 ? accumulated / (lengthM / 1000) : 0;

  return { iri, rectifiedSlope, lengthM };
}

/**
 * Quarter-car "golden car" versi streaming.
 *
 * Memakan sampel profil satu per satu pada jarak IRI_SAMPLE_SPACING, menjaga
 * keadaan suspensi, dan melaporkan IRI bergulir atas jendela jarak terakhir.
 * Tujuannya: angka IRI yang tampil SAAT merekam memakai metode yang SAMA dengan
 * cIRI pascaproses (bukan taksiran RMS berskala lain), sehingga nilai live dan
 * hasil akhir konsisten — tidak lagi "live 8 tapi hasil 2".
 */
export class StreamingQuarterCar {
  private readonly ad: Mat;
  private readonly bd0: number[];
  private readonly bd1: number[];
  private readonly dt: number;
  private readonly spacing: number;
  private readonly windowSamples: number;
  private x: number[] | null = null;
  private prev = 0;
  private readonly buf: number[] = [];
  private sum = 0;

  constructor(windowM = 100, spacingM: number = IRI_SAMPLE_SPACING) {
    this.spacing = spacingM;
    this.dt = spacingM / IRI_SIM_SPEED;
    const { a, b } = goldenCarMatrices();
    const d = discretizeFOH(a, b, this.dt);
    this.ad = d.ad;
    this.bd0 = d.bd0;
    this.bd1 = d.bd1;
    this.windowSamples = Math.max(4, Math.round(windowM / spacingM));
  }

  /**
   * Memasukkan satu sampel profil dan mengembalikan IRI bergulir terkini (m/km).
   * @param profileM elevasi profil (meter) pada gridpoint berikutnya (0,25 m).
   */
  push(profileM: number): number {
    if (this.x === null) {
      this.x = [profileM, 0, profileM, 0];
      this.prev = profileM;
      return 0;
    }
    this.x = applyStateFOH(this.ad, this.x, this.bd0, this.bd1, this.prev, profileM);
    this.prev = profileM;
    const rs = Math.abs(this.x[1] - this.x[3]) * this.dt;
    this.buf.push(rs);
    this.sum += rs;
    if (this.buf.length > this.windowSamples) this.sum -= this.buf.shift()!;
    const lengthKm = (this.buf.length * this.spacing) / 1000;
    return lengthKm > 0 ? this.sum / lengthKm : 0;
  }

  reset(): void {
    this.x = null;
    this.prev = 0;
    this.buf.length = 0;
    this.sum = 0;
  }
}

export interface SegmentIri {
  startM: number;
  endM: number;
  iri: number;
  condition: ConditionClass;
  samples: number;
}

/**
 * Memecah hasil simulasi menjadi segmen pelaporan.
 * Resolusi baku 100 m mengikuti kebiasaan pelaporan kondisi jalan.
 */
export function segmentIri(
  result: QuarterCarResult,
  segmentLengthM = 100,
  spacingM: number = IRI_SAMPLE_SPACING,
  thresholds: IriThresholds = DEFAULT_THRESHOLDS,
): SegmentIri[] {
  const perSegment = Math.round(segmentLengthM / spacingM);
  if (perSegment < 1) throw new Error("Panjang segmen lebih pendek dari jarak antar-sampel.");

  const dt = spacingM / IRI_SIM_SPEED;
  const out: SegmentIri[] = [];

  for (let start = 0; start < result.rectifiedSlope.length; start += perSegment) {
    const slice = result.rectifiedSlope.slice(start, start + perSegment);
    if (slice.length === 0) break;

    const lengthM = slice.length * spacingM;
    const sum = slice.reduce((acc, v) => acc + v * dt, 0);
    const iri = sum / (lengthM / 1000);

    out.push({
      startM: start * spacingM,
      endM: start * spacingM + lengthM,
      iri,
      condition: classifyIri(iri, thresholds),
      samples: slice.length,
    });
  }
  return out;
}

/**
 * IRI satu ruas: rata-rata tertimbang panjang, bukan rata-rata biasa.
 * Segmen terakhir hampir selalu lebih pendek, dan rata-rata biasa akan
 * memberinya bobot yang sama dengan segmen penuh.
 */
export function weightedIri(segments: readonly SegmentIri[]): number {
  let num = 0;
  let den = 0;
  for (const s of segments) {
    const len = s.endM - s.startM;
    num += s.iri * len;
    den += len;
  }
  return den > 0 ? num / den : 0;
}

/** Sebaran panjang jalan per kelas kondisi — angka yang dipakai manajer aset. */
export function conditionBreakdown(
  segments: readonly SegmentIri[],
): Record<ConditionClass, { lengthM: number; percent: number }> {
  const acc: Record<ConditionClass, number> = {
    baik: 0,
    sedang: 0,
    rusak_ringan: 0,
    rusak_berat: 0,
  };
  let total = 0;
  for (const s of segments) {
    const len = s.endM - s.startM;
    acc[s.condition] += len;
    total += len;
  }

  const out = {} as Record<ConditionClass, { lengthM: number; percent: number }>;
  (Object.keys(acc) as ConditionClass[]).forEach((k) => {
    out[k] = { lengthM: acc[k], percent: total > 0 ? (acc[k] / total) * 100 : 0 };
  });
  return out;
}

export interface EIriCalibration {
  /** Kemiringan regresi terhadap RMS percepatan dalam g. */
  gain: number;
  /** Perpotongan regresi, m/km. */
  offset: number;
  /** Eksponen normalisasi kecepatan. */
  speedExponent: number;
  /** Kecepatan acuan normalisasi, km/jam. */
  referenceSpeedKmh: number;
}

/**
 * Nilai awal yang masuk akal untuk sedan penumpang, TAPI harus diganti hasil
 * kalibrasi tahap-c sebelum dipakai melaporkan apa pun. Dipasang di sini supaya
 * layar HUD punya angka sejak detik pertama, bukan supaya dipercaya.
 */
export const DEFAULT_EIRI_CALIBRATION: EIriCalibration = {
  gain: 60,
  offset: -1,
  speedExponent: 1,
  referenceSpeedKmh: 60,
};

/**
 * Estimasi IRI langsung dari RMS percepatan vertikal.
 *
 * @param rmsG RMS percepatan vertikal ter-bandpass, dalam g
 * @param speedKmh kecepatan sesaat
 */
export function estimateIri(
  rmsG: number,
  speedKmh: number,
  cal: EIriCalibration = DEFAULT_EIRI_CALIBRATION,
): number {
  const v = Math.max(speedKmh, 1);
  const normalized = rmsG * Math.pow(cal.referenceSpeedKmh / v, cal.speedExponent);
  return Math.max(0, cal.gain * normalized + cal.offset);
}

export interface ProfileReconstruction {
  /** Elevasi semu, meter, bersamaan jarak IRI_SAMPLE_SPACING. */
  profile: number[];
  /** Panjang yang berhasil direkonstruksi, meter. */
  lengthM: number;
}

/**
 * Merekonstruksi profil elevasi semu dari percepatan vertikal.
 *
 * Percepatan diintegrasikan dua kali, dengan penapisan high-pass fasa nol di
 * tiap tahap untuk membuang hanyutan yang selalu muncul pada integrasi ganda.
 * Hasilnya lalu dipindahkan dari kawasan waktu ke kawasan jarak.
 *
 * Batas yang harus disadari: yang terukur adalah gerak massa terpegas, bukan
 * profil jalan itu sendiri. Suspensi kendaraan berada di antara keduanya.
 * Karena itu keluarannya disebut profil SEMU, dan penskalaannya bergantung pada
 * `gain` hasil kalibrasi terhadap alat acuan. Tanpa kalibrasi, bentuk profilnya
 * benar tetapi amplitudonya belum tentu.
 */
export function reconstructProfile(
  accelZ: readonly number[],
  sampleHz: number,
  distanceAt: readonly number[],
  gain = 1,
): ProfileReconstruction {
  if (accelZ.length < 32) return { profile: [], lengthM: 0 };

  const dt = 1 / sampleHz;
  const hp = designHighpass(0.5, sampleHz, 4);

  const a = filtfilt(hp, accelZ);
  const v = filtfilt(hp, integrate(a, dt));
  const z = filtfilt(hp, integrate(v, dt));

  const scaled = gain === 1 ? z : z.map((s) => s * gain);
  const profile = resampleToDistance(scaled, distanceAt, IRI_SAMPLE_SPACING);

  return {
    profile,
    lengthM: profile.length > 0 ? (profile.length - 1) * IRI_SAMPLE_SPACING : 0,
  };
}
