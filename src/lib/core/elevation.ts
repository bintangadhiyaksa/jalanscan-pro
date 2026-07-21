/**
 * Estimasi tinggi profil jalan secara langsung (streaming), untuk grafik dan
 * HUD saat merekam — BUKAN untuk laporan akhir.
 *
 * Laporan akhir memakai `reconstructProfile` + `filtfilt` (fasa-nol, perlu
 * seluruh data sekaligus). Saat merekam, data belum lengkap, jadi dipakai
 * versi satu-arah (kausal): percepatan diintegrasikan dua kali dengan penapis
 * high-pass berjenjang di tiap tahap, sehingga hanyut (drift) akibat bias kecil
 * terus "dilupakan" dan grafik selalu kembali ke garis nol — persis prinsip
 * yang sama dengan `reconstructProfile`, hanya tanpa syarat data lengkap.
 *
 * Angka yang keluar dari sini adalah TINGGI PERMUKAAN dalam milimeter — bukan
 * IRI. Naik 8 mm berarti roda memang naik ~8 mm relatif garis dasar bergerak;
 * ini melengkapi angka IRI dengan gambaran fisik yang bisa langsung dibaca.
 */

import { StreamingFilter, designHighpass } from "./filters";

export interface ElevationSample {
  /** Tinggi profil terkini relatif garis dasar bergerak, milimeter. */
  mm: number;
  /** Kecepatan vertikal relatif, mm/detik. */
  velocityMms: number;
}

/** Ambang high-pass; komponen di bawah ini (hanyut, kemiringan jalan) dibuang. */
const HP_HZ = 0.6;
const HP_ORDER = 2;

/** Batas kewarasan numerik; di atas ini state dianggap tak wajar dan direset. */
const SANITY_LIMIT_M = 5;

export class StreamingElevation {
  private readonly hpAccel: StreamingFilter;
  private readonly hpVelocity: StreamingFilter;
  private readonly hpPosition: StreamingFilter;
  private velocity = 0;
  private position = 0;

  constructor(sampleHz: number) {
    this.hpAccel = new StreamingFilter(designHighpass(HP_HZ, sampleHz, HP_ORDER));
    this.hpVelocity = new StreamingFilter(designHighpass(HP_HZ, sampleHz, HP_ORDER));
    this.hpPosition = new StreamingFilter(designHighpass(HP_HZ, sampleHz, HP_ORDER));
  }

  /**
   * @param az percepatan vertikal dinamis (gravitasi sudah dibuang), m/s²
   * @param dt selang waktu sejak sampel sebelumnya, detik
   */
  push(az: number, dt: number): ElevationSample {
    if (dt <= 0 || dt > 1 || !Number.isFinite(az)) {
      return { mm: this.position * 1000, velocityMms: this.velocity * 1000 };
    }

    const af = this.hpAccel.push(az);
    this.velocity += af * dt;
    const vf = this.hpVelocity.push(this.velocity);
    this.position += vf * dt;
    const pf = this.hpPosition.push(this.position);

    // Jaring pengaman: sesi berjam-jam bisa menumpuk galat pembulatan pada
    // akumulator mentah walau keluaran ter-highpass tetap wajar. Bila
    // akumulator internal jadi tak masuk akal, mulai ulang dari nol.
    if (!Number.isFinite(this.position) || Math.abs(this.position) > SANITY_LIMIT_M) {
      this.reset();
      return { mm: 0, velocityMms: 0 };
    }

    return { mm: pf * 1000, velocityMms: vf * 1000 };
  }

  reset(): void {
    this.hpAccel.reset();
    this.hpVelocity.reset();
    this.hpPosition.reset();
    this.velocity = 0;
    this.position = 0;
  }
}

/** Jendela amplitudo bergulir: seberapa tinggi "gelombang" sesaat ini, mm. */
export class RollingAmplitude {
  private buf: number[] = [];
  private readonly maxLen: number;

  constructor(windowSeconds: number, sampleHz: number) {
    this.maxLen = Math.max(1, Math.round(windowSeconds * sampleHz));
  }

  push(mm: number): number {
    this.buf.push(mm);
    if (this.buf.length > this.maxLen) this.buf.shift();
    let min = Infinity;
    let max = -Infinity;
    for (const v of this.buf) {
      if (v < min) min = v;
      if (v > max) max = v;
    }
    return max - min; // puncak-ke-puncak, mm
  }

  reset(): void {
    this.buf = [];
  }
}
