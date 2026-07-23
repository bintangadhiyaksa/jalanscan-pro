/**
 * Kalibrasi skala IRI terhadap alat acuan.
 *
 * Batas fisik semua sistem berbasis ponsel: profil jalan direkonstruksi dari
 * massa TERPEGAS (bodi kendaraan), sehingga amplitudonya teratenuasi suspensi.
 * Bentuk relatifnya benar — ruas kasar tetap terbaca lebih kasar — tetapi
 * skalanya perlu disetarakan sekali ke alat acuan (profilometer laser / data
 * resmi pengelola ruas). Itulah koefisien K: IRI_lapor = K × IRI_model.
 *
 * Modul ini mencocokkan K dari BEBERAPA kilometer acuan sekaligus, bukan satu
 * titik, dan melaporkan mutu kecocokannya. Yang menentukan alat ini layak pakai
 * atau tidak bukan nilai K-nya, melainkan KORELASI: bila r tinggi, urutan dan
 * proporsi kekasaran antar-kilometer sudah benar dan K cukup menggeser skala;
 * bila r rendah, tidak ada K yang bisa menolong — pemasangan atau pengukurannya
 * yang bermasalah.
 */

/** Satu pasangan: hasil model (mentah, sebelum K) vs nilai acuan untuk satu KM. */
export interface CalPoint {
  km: number;
  /** IRI hasil aplikasi SEBELUM dikali K, m/km. */
  model: number;
  /** IRI acuan dari alat/lembar resmi, m/km. */
  ref: number;
}

export interface CalResidual extends CalPoint {
  /** Nilai model setelah dikali K. */
  fitted: number;
  /** Selisih terhadap acuan, m/km (positif = aplikasi melebihi acuan). */
  errorAbs: number;
  /** Selisih relatif terhadap acuan, persen. */
  errorPct: number;
}

export interface CalFit {
  /** Koefisien kalibrasi hasil kuadrat terkecil melalui titik asal. */
  k: number;
  n: number;
  /** Korelasi Pearson model vs acuan (butuh n ≥ 3 agar bermakna). */
  r: number;
  /** Akar rata kuadrat galat setelah K diterapkan, m/km. */
  rmse: number;
  /** Rata galat mutlak relatif setelah K diterapkan, persen. */
  mape: number;
  /** Galat terbesar satu kilometer setelah K diterapkan, persen. */
  worstPct: number;
  residuals: CalResidual[];
}

/**
 * Cocokkan K dengan kuadrat terkecil MELALUI TITIK ASAL: K = Σ(model·ref) / Σ(model²).
 *
 * Dipaksa lewat titik asal karena jalan yang benar-benar rata harus menghasilkan
 * IRI nol pada kedua alat — garis dengan intersep bebas boleh saja lebih pas
 * secara angka, tetapi memberi IRI tak-nol pada jalan sempurna dan membuat hasil
 * tak sah dipakai di luar rentang kekasaran yang dikalibrasi.
 *
 * Mengembalikan null bila titik yang sah kurang dari satu atau semua model nol.
 */
export function fitCoefficient(points: readonly CalPoint[]): CalFit | null {
  const valid = points.filter(
    (p) => Number.isFinite(p.model) && Number.isFinite(p.ref) && p.model > 0 && p.ref > 0,
  );
  if (valid.length === 0) return null;

  let sxy = 0;
  let sxx = 0;
  for (const p of valid) {
    sxy += p.model * p.ref;
    sxx += p.model * p.model;
  }
  if (sxx <= 0) return null;
  const k = sxy / sxx;

  const residuals: CalResidual[] = valid.map((p) => {
    const fitted = p.model * k;
    const errorAbs = fitted - p.ref;
    return { ...p, fitted, errorAbs, errorPct: (errorAbs / p.ref) * 100 };
  });

  let se = 0;
  let sape = 0;
  let worst = 0;
  for (const r of residuals) {
    se += r.errorAbs * r.errorAbs;
    sape += Math.abs(r.errorPct);
    worst = Math.max(worst, Math.abs(r.errorPct));
  }

  return {
    k,
    n: valid.length,
    r: pearson(valid.map((p) => p.model), valid.map((p) => p.ref)),
    rmse: Math.sqrt(se / residuals.length),
    mape: sape / residuals.length,
    worstPct: worst,
    residuals,
  };
}

/** Korelasi Pearson; 0 bila salah satu deret tak punya ragam (mis. n = 1). */
export function pearson(xs: readonly number[], ys: readonly number[]): number {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return 0;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    mx += xs[i];
    my += ys[i];
  }
  mx /= n;
  my /= n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    sxy += dx * dy;
    sxx += dx * dx;
    syy += dy * dy;
  }
  const den = Math.sqrt(sxx * syy);
  return den > 0 ? sxy / den : 0;
}

export type CalVerdict = "kurang_data" | "buruk" | "cukup" | "baik";

export interface CalJudgement {
  verdict: CalVerdict;
  /** Kalimat siap tampil, menjelaskan arti angka bagi pemakai. */
  message: string;
}

/**
 * Terjemahkan mutu kecocokan menjadi penilaian yang jujur.
 *
 * Ambang dipilih konservatif: dengan < 3 kilometer acuan, korelasi belum berarti
 * apa-apa (dua titik selalu berkorelasi sempurna), jadi K boleh dipakai tetapi
 * tak boleh diklaim tervalidasi.
 */
export function judgeFit(fit: CalFit): CalJudgement {
  if (fit.n < 3) {
    return {
      verdict: "kurang_data",
      message:
        `Baru ${fit.n} kilometer acuan. K sudah bisa dipakai, tapi belum teruji — ` +
        `korelasi baru bermakna mulai 3 kilometer. Tambah titik acuan bila ada.`,
    };
  }
  if (fit.r < 0.7) {
    return {
      verdict: "buruk",
      message:
        `Korelasi lemah (r = ${fit.r.toFixed(2)}): urutan kekasaran antar-kilometer belum ` +
        `sejalan dengan acuan. Tidak ada nilai K yang bisa memperbaiki ini — periksa ` +
        `pemasangan ponsel, kalibrasi titik nol, dan jaga kecepatan tetap saat merekam.`,
    };
  }
  if (fit.mape > 15) {
    return {
      verdict: "cukup",
      message:
        `Pola kekasaran terbaca benar (r = ${fit.r.toFixed(2)}), tapi sebaran galat masih ` +
        `${fit.mape.toFixed(0)}% setelah K. Layak untuk penapisan awal ruas, belum untuk ` +
        `angka kontraktual.`,
    };
  }
  return {
    verdict: "baik",
    message:
      `Cocok baik: r = ${fit.r.toFixed(2)}, galat rata ${fit.mape.toFixed(1)}% ` +
      `(terburuk ${fit.worstPct.toFixed(0)}%) setelah K = ${fit.k.toFixed(3)}.`,
  };
}
