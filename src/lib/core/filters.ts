/**
 * Penapis digital untuk jalur pemrosesan percepatan.
 *
 * Semua penapis di sini dirancang sebagai kaskade biquad (bentuk langsung II
 * transposed) agar stabil pada orde tinggi. Untuk pemrosesan luring dipakai
 * `filtfilt` maju-mundur sehingga fasanya nol — penting karena pergeseran fasa
 * akan menggeser letak lubang terhadap koordinat GPS-nya.
 */

export interface Biquad {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

/**
 * Faktor kualitas tiap tingkat kaskade Butterworth orde genap.
 * Q_k = 1 / (2 cos((2k+1)π / 4n)) untuk k = 0..n−1, dengan orde = 2n.
 */
export function butterworthQs(order: number): number[] {
  if (order % 2 !== 0 || order < 2) {
    throw new Error("Orde Butterworth harus genap dan minimal 2.");
  }
  const n = order / 2;
  const qs: number[] = [];
  for (let k = 0; k < n; k++) {
    qs.push(1 / (2 * Math.cos(((2 * k + 1) * Math.PI) / (4 * n))));
  }
  return qs;
}

function lowpassSection(cutoffHz: number, sampleHz: number, q: number): Biquad {
  const w0 = (2 * Math.PI * cutoffHz) / sampleHz;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  return {
    b0: ((1 - cos) / 2) / a0,
    b1: (1 - cos) / a0,
    b2: ((1 - cos) / 2) / a0,
    a1: (-2 * cos) / a0,
    a2: (1 - alpha) / a0,
  };
}

function highpassSection(cutoffHz: number, sampleHz: number, q: number): Biquad {
  const w0 = (2 * Math.PI * cutoffHz) / sampleHz;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  return {
    b0: ((1 + cos) / 2) / a0,
    b1: (-(1 + cos)) / a0,
    b2: ((1 + cos) / 2) / a0,
    a1: (-2 * cos) / a0,
    a2: (1 - alpha) / a0,
  };
}

export function designLowpass(cutoffHz: number, sampleHz: number, order = 4): Biquad[] {
  guardCutoff(cutoffHz, sampleHz);
  return butterworthQs(order).map((q) => lowpassSection(cutoffHz, sampleHz, q));
}

export function designHighpass(cutoffHz: number, sampleHz: number, order = 4): Biquad[] {
  guardCutoff(cutoffHz, sampleHz);
  return butterworthQs(order).map((q) => highpassSection(cutoffHz, sampleHz, q));
}

/** Bandpass sebagai kaskade highpass lalu lowpass — cukup untuk pita lebar 0,5–30 Hz. */
export function designBandpass(
  lowHz: number,
  highHz: number,
  sampleHz: number,
  order = 4,
): Biquad[] {
  if (lowHz >= highHz) throw new Error("Batas bawah pita harus lebih kecil dari batas atas.");
  return [...designHighpass(lowHz, sampleHz, order), ...designLowpass(highHz, sampleHz, order)];
}

function guardCutoff(cutoffHz: number, sampleHz: number) {
  if (cutoffHz <= 0) throw new Error("Frekuensi potong harus positif.");
  if (cutoffHz >= sampleHz / 2) {
    throw new Error(
      `Frekuensi potong ${cutoffHz} Hz melebihi Nyquist ${sampleHz / 2} Hz ` +
        `pada laju cuplik ${sampleHz} Hz.`,
    );
  }
}

/** Penapis satu arah, untuk pemakaian langsung saat merekam. */
export class StreamingFilter {
  private readonly sections: Biquad[];
  private readonly z1: number[];
  private readonly z2: number[];

  constructor(sections: Biquad[]) {
    this.sections = sections;
    this.z1 = new Array(sections.length).fill(0);
    this.z2 = new Array(sections.length).fill(0);
  }

  push(x: number): number {
    let out = x;
    for (let i = 0; i < this.sections.length; i++) {
      const s = this.sections[i];
      const y = s.b0 * out + this.z1[i];
      this.z1[i] = s.b1 * out - s.a1 * y + this.z2[i];
      this.z2[i] = s.b2 * out - s.a2 * y;
      out = y;
    }
    return out;
  }

  reset(): void {
    this.z1.fill(0);
    this.z2.fill(0);
  }

  /**
   * Menyetel register penapis ke keadaan tunak untuk masukan konstan `x0`,
   * sehingga keluaran langsung mapan tanpa lonjakan transien di awal.
   *
   * Untuk masukan tetap x dan keluaran tunak y = H(1)·x, register bentuk
   * langsung II transposed bernilai z1 = (b1+b2)x − (a1+a2)y dan z2 = b2·x − a2·y.
   * Masukan tiap tingkat kaskade adalah keluaran tunak tingkat sebelumnya.
   */
  primeWith(x0: number): void {
    let stageInput = x0;
    for (let i = 0; i < this.sections.length; i++) {
      const s = this.sections[i];
      const dcGain = (s.b0 + s.b1 + s.b2) / (1 + s.a1 + s.a2);
      const y0 = dcGain * stageInput;
      this.z1[i] = (s.b1 + s.b2) * stageInput - (s.a1 + s.a2) * y0;
      this.z2[i] = s.b2 * stageInput - s.a2 * y0;
      stageInput = y0;
    }
  }
}

function applyOnce(sections: Biquad[], input: readonly number[]): number[] {
  const f = new StreamingFilter(sections);
  f.primeWith(input[0]); // mulai dari keadaan tunak agar tak ada transien awal
  const out = new Array<number>(input.length);
  for (let i = 0; i < input.length; i++) out[i] = f.push(input[i]);
  return out;
}

/**
 * Berapa banyak sampel yang diperlukan kaskade untuk mapan hingga ~1e-4.
 *
 * Jari-jari kutub tiap tingkat adalah √a2; tingkat paling lambat menentukan
 * waktu mapan. Bantalan `filtfilt` harus melebihi ini, jika tidak refleksi
 * ganjil di tepi (yang menyuntikkan offset searah) diloloskan penapis dan
 * mengotori beberapa sampel terakhir hasil.
 */
function settlingSamples(sections: Biquad[]): number {
  let maxRadius = 0;
  for (const s of sections) {
    maxRadius = Math.max(maxRadius, Math.sqrt(Math.min(Math.abs(s.a2), 0.999999)));
  }
  if (maxRadius <= 0) return 6;
  return Math.ceil(Math.log(1e-4) / Math.log(maxRadius)) + 4;
}

/**
 * Penapisan maju-mundur: fasa nol, redaman dua kali lipat.
 *
 * Ujung sinyal diperpanjang secara cermin agar tidak muncul lonjakan transien
 * di awal dan akhir rekaman — tanpa ini, 100 meter pertama tiap pass akan
 * terbaca jauh lebih kasar dari kenyataan.
 */
export function filtfilt(sections: Biquad[], input: readonly number[]): number[] {
  const n = input.length;
  if (n === 0) return [];
  if (n < 12) return applyOnce(sections, input);

  // Bantalan harus melebihi waktu mapan penapis agar transien tepi meluruh
  // sepenuhnya di dalam wilayah yang nanti dipangkas.
  const pad = Math.min(settlingSamples(sections), Math.floor(n / 2));

  // Refleksi genap (cermin), bukan ganjil. Refleksi ganjil "2·x[tepi] − x[…]"
  // menyuntikkan offset searah sebesar 2·x[tepi] pada bantalan; penapis yang
  // meloloskan komponen searah (lowpass, sisi bawah bandpass) akan meneruskan
  // offset itu dan mengotori sampel-sampel terakhir hasil. Cermin menjaga nilai
  // tetap sinambung di tepi tanpa menambah komponen searah.
  const head: number[] = [];
  const tail: number[] = [];
  for (let i = pad; i >= 1; i--) head.push(input[i]);
  for (let i = 1; i <= pad; i++) tail.push(input[n - 1 - i]);

  const extended = [...head, ...input, ...tail];
  const forward = applyOnce(sections, extended);
  const backward = applyOnce(sections, [...forward].reverse()).reverse();

  return backward.slice(pad, pad + n);
}

/**
 * Rata-rata bergerak dengan panjang dasar dalam meter, dipakai untuk
 * penghalusan 250 mm sebelum perhitungan IRI.
 */
export function movingAverageByBaselength(
  profile: readonly number[],
  sampleSpacingM: number,
  baselengthM: number,
): number[] {
  const half = Math.max(0, Math.round(baselengthM / sampleSpacingM / 2));
  if (half === 0) return [...profile];

  const n = profile.length;
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    let count = 0;
    for (let k = i - half; k <= i + half; k++) {
      const idx = k < 0 ? 0 : k >= n ? n - 1 : k;
      sum += profile[idx];
      count++;
    }
    out[i] = sum / count;
  }
  return out;
}

/** Integrasi trapesium dengan langkah waktu seragam. */
export function integrate(signal: readonly number[], dt: number): number[] {
  const out = new Array<number>(signal.length);
  let acc = 0;
  out[0] = 0;
  for (let i = 1; i < signal.length; i++) {
    acc += ((signal[i] + signal[i - 1]) / 2) * dt;
    out[i] = acc;
  }
  return out;
}

/**
 * Mencuplik ulang sinyal dari kawasan waktu ke kawasan jarak.
 *
 * @param signal nilai per sampel waktu
 * @param distanceAt jarak tempuh kumulatif pada tiap sampel, meter, menaik
 * @param spacingM jarak antar-sampel keluaran, meter
 */
export function resampleToDistance(
  signal: readonly number[],
  distanceAt: readonly number[],
  spacingM: number,
): number[] {
  if (signal.length !== distanceAt.length) {
    throw new Error("Panjang sinyal dan jarak harus sama.");
  }
  if (signal.length < 2) return [];

  const total = distanceAt[distanceAt.length - 1] - distanceAt[0];
  const count = Math.floor(total / spacingM) + 1;
  if (count < 2) return [];

  const out = new Array<number>(count);
  let cursor = 0;
  for (let i = 0; i < count; i++) {
    const target = distanceAt[0] + i * spacingM;
    while (cursor < distanceAt.length - 2 && distanceAt[cursor + 1] < target) cursor++;

    const d0 = distanceAt[cursor];
    const d1 = distanceAt[cursor + 1];
    const span = d1 - d0;
    const t = span > 0 ? (target - d0) / span : 0;
    out[i] = signal[cursor] + (signal[cursor + 1] - signal[cursor]) * t;
  }
  return out;
}
