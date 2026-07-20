/**
 * Tata kelola kecepatan survei.
 *
 * Amplitudo percepatan bergantung pada kecepatan, jadi kecepatan yang berubah-
 * ubah membuat segmen tidak sebanding satu sama lain. Penanganannya bukan
 * menolak data, melainkan menandainya: sampel di luar jendela tetap disimpan
 * lengkap dengan alasannya, hanya dikeluarkan dari agregasi IRI.
 *
 * Itu yang membuat hasilnya bisa diaudit — pemeriksa dapat menghitung ulang
 * dari data mentah dan memperoleh angka yang sama persis.
 */

export type RecordingMode =
  /** Perekaman IRI baru dimulai setelah kecepatan stabil di dalam jendela. */
  | "saat_stabil"
  /** Merekam sejak tombol ditekan, termasuk fase akselerasi dari nol. */
  | "dari_nol";

export type SpeedState =
  /** Belum pernah masuk jendela sah. */
  | "menunggu"
  /** Di dalam jendela, data dihitung. */
  | "sah"
  /** Di luar jendela tapi belum melewati batas waktu peringatan. */
  | "menyimpang"
  /** Di luar jendela melewati batas waktu; operator diberi peringatan. */
  | "peringatan"
  /** Di bawah ambang berhenti; perekaman IRI ditangguhkan. */
  | "tertahan";

export interface SpeedPolicy {
  targetKmh: number;
  toleranceKmh: number;
  /** Lama menyimpang sebelum peringatan berbunyi, milidetik. */
  warnAfterMs: number;
  /** Lama harus stabil sebelum mode "saat stabil" mulai merekam, milidetik. */
  stableForMs: number;
  /** Di bawah ini dianggap berhenti atau macet, km/jam. */
  haltBelowKmh: number;
  mode: RecordingMode;
  /** Bagian sampel tak sah yang membuat satu pass ditandai perlu diulang. */
  rejectAbovePercent: number;
}

export const DEFAULT_SPEED_POLICY: SpeedPolicy = {
  targetKmh: 60,
  toleranceKmh: 5,
  warnAfterMs: 2000,
  stableForMs: 3000,
  haltBelowKmh: 15,
  mode: "saat_stabil",
  rejectAbovePercent: 20,
};

export interface SpeedVerdict {
  state: SpeedState;
  /** Benar bila sampel ini boleh masuk perhitungan IRI. */
  valid: boolean;
  /** Benar bila operator harus diberi peringatan getar dan nada sekarang. */
  warn: boolean;
  /** Alasan sampel ditolak, ikut tersimpan di CSV mentah. */
  reason?: string;
  /** Selisih terhadap target, km/jam. Negatif berarti terlalu lambat. */
  deviationKmh: number;
}

export class SpeedGovernor {
  private readonly policy: SpeedPolicy;
  private outsideSince: number | null = null;
  private insideSince: number | null = null;
  private armed = false;

  private total = 0;
  private invalid = 0;

  constructor(policy: SpeedPolicy = DEFAULT_SPEED_POLICY) {
    this.policy = policy;
    if (policy.mode === "dari_nol") this.armed = true;
  }

  get window(): { min: number; max: number } {
    return {
      min: this.policy.targetKmh - this.policy.toleranceKmh,
      max: this.policy.targetKmh + this.policy.toleranceKmh,
    };
  }

  /** Bagian sampel yang tidak sah sejauh ini, persen. */
  get invalidPercent(): number {
    return this.total > 0 ? (this.invalid / this.total) * 100 : 0;
  }

  /** Benar bila pass ini sudah terlalu banyak data tak sah untuk dilaporkan. */
  get needsRepeat(): boolean {
    return this.invalidPercent > this.policy.rejectAbovePercent;
  }

  evaluate(speedKmh: number, timestamp: number): SpeedVerdict {
    const { min, max } = this.window;
    const deviation = speedKmh - this.policy.targetKmh;
    this.total += 1;

    if (speedKmh < this.policy.haltBelowKmh) {
      this.outsideSince = null;
      this.insideSince = null;
      // Setelah berhenti (gerbang tol, macet), kecepatan harus mapan lagi
      // sebelum merekam — kecuali mode "dari nol" yang memang selalu siap.
      if (this.policy.mode === "saat_stabil") this.armed = false;
      this.invalid += 1;
      return {
        state: "tertahan",
        valid: false,
        warn: false,
        reason: "kendaraan berhenti atau merayap",
        deviationKmh: deviation,
      };
    }

    const inside = speedKmh >= min && speedKmh <= max;

    if (inside) {
      this.outsideSince = null;
      if (this.insideSince === null) this.insideSince = timestamp;

      if (!this.armed) {
        const stableFor = timestamp - this.insideSince;
        if (stableFor >= this.policy.stableForMs) {
          this.armed = true;
        } else {
          this.invalid += 1;
          return {
            state: "menunggu",
            valid: false,
            warn: false,
            reason: `menunggu kecepatan stabil (${Math.round(
              (this.policy.stableForMs - stableFor) / 100,
            ) / 10} s lagi)`,
            deviationKmh: deviation,
          };
        }
      }

      return { state: "sah", valid: true, warn: false, deviationKmh: deviation };
    }

    this.insideSince = null;
    if (this.outsideSince === null) this.outsideSince = timestamp;
    const outsideFor = timestamp - this.outsideSince;
    const warn = outsideFor >= this.policy.warnAfterMs;

    this.invalid += 1;
    return {
      state: warn ? "peringatan" : "menyimpang",
      valid: false,
      warn,
      reason:
        deviation > 0
          ? `terlalu cepat ${deviation.toFixed(1)} km/j di atas target`
          : `terlalu lambat ${Math.abs(deviation).toFixed(1)} km/j di bawah target`,
      deviationKmh: deviation,
    };
  }

  reset(): void {
    this.outsideSince = null;
    this.insideSince = null;
    this.armed = this.policy.mode === "dari_nol";
    this.total = 0;
    this.invalid = 0;
  }
}

/** Warna semantik untuk angka kecepatan di HUD. */
export function speedTone(state: SpeedState): "baik" | "peringatan" | "kritis" | "netral" {
  switch (state) {
    case "sah":
      return "baik";
    case "menyimpang":
      return "peringatan";
    case "peringatan":
      return "kritis";
    default:
      return "netral";
  }
}
