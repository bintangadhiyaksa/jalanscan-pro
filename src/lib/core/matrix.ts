/**
 * Aljabar matriks kecil dan padat, khusus untuk mendiskretkan model quarter-car.
 * Hanya menangani matriks persegi berukuran kecil (4×4 dan 5×5), jadi memakai
 * larik datar baris-mayor tanpa pustaka luar.
 */

export type Mat = number[][];

export function zeros(n: number, m = n): Mat {
  return Array.from({ length: n }, () => new Array<number>(m).fill(0));
}

export function identity(n: number): Mat {
  const out = zeros(n);
  for (let i = 0; i < n; i++) out[i][i] = 1;
  return out;
}

export function multiply(a: Mat, b: Mat): Mat {
  const n = a.length;
  const k = b.length;
  const m = b[0].length;
  if (a[0].length !== k) throw new Error("Dimensi matriks tidak cocok untuk perkalian.");

  const out = zeros(n, m);
  for (let i = 0; i < n; i++) {
    for (let p = 0; p < k; p++) {
      const aip = a[i][p];
      if (aip === 0) continue;
      for (let j = 0; j < m; j++) out[i][j] += aip * b[p][j];
    }
  }
  return out;
}

export function add(a: Mat, b: Mat): Mat {
  return a.map((row, i) => row.map((v, j) => v + b[i][j]));
}

export function scale(a: Mat, s: number): Mat {
  return a.map((row) => row.map((v) => v * s));
}

export function maxAbs(a: Mat): number {
  let m = 0;
  for (const row of a) for (const v of row) m = Math.max(m, Math.abs(v));
  return m;
}

/**
 * Eksponensial matriks lewat penskalaan-dan-pengkuadratan dengan deret Taylor.
 *
 * Matriks diperkecil sampai normanya di bawah 0,5 supaya deret Taylor konvergen
 * cepat dan stabil secara numerik, dijumlahkan, lalu dikuadratkan kembali
 * sebanyak jumlah penskalaan. Untuk matriks 5×5 dengan langkah waktu sekecil
 * langkah IRI, ini akurat sampai batas presisi ganda.
 */
export function expm(a: Mat, terms = 24): Mat {
  const norm = maxAbs(a);
  let squarings = 0;
  if (norm > 0.5) squarings = Math.ceil(Math.log2(norm / 0.5));

  const scaled = scale(a, 1 / Math.pow(2, squarings));

  let result = identity(a.length);
  let term = identity(a.length);
  for (let k = 1; k <= terms; k++) {
    term = scale(multiply(term, scaled), 1 / k);
    result = add(result, term);
    if (maxAbs(term) < 1e-18) break;
  }

  for (let s = 0; s < squarings; s++) result = multiply(result, result);
  return result;
}

/**
 * Diskretisasi tahan-nol (zero-order hold) sistem kontinu ẋ = Ax + Bu.
 *
 * Memakai trik matriks blok: eksponensial dari [[A, B], [0, 0]] menghasilkan
 * A_d di blok kiri-atas dan B_d di blok kanan-atas dalam sekali hitung.
 */
export function discretize(a: Mat, b: number[], dt: number): { ad: Mat; bd: number[] } {
  const n = a.length;
  const m = zeros(n + 1);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) m[i][j] = a[i][j] * dt;
    m[i][n] = b[i] * dt;
  }

  const e = expm(m);
  const ad = zeros(n);
  const bd = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) ad[i][j] = e[i][j];
    bd[i] = e[i][n];
  }
  return { ad, bd };
}

export function applyState(ad: Mat, x: number[], bd: number[], u: number): number[] {
  const n = x.length;
  const out = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    let sum = bd[i] * u;
    for (let j = 0; j < n; j++) sum += ad[i][j] * x[j];
    out[i] = sum;
  }
  return out;
}

/**
 * Diskretisasi tahan-orde-satu (first-order hold) sistem kontinu ẋ = Ax + Bu.
 *
 * Berbeda dengan tahan-nol yang menganggap masukan tetap sepanjang langkah,
 * FOH menganggap masukan berubah LINEAR dari u[k] ke u[k+1]. Perhitungan IRI
 * baku mensyaratkan ini: profil jalan dianggap garis lurus antar-sampel, bukan
 * tangga. Tanpa FOH, tanjakan lurus yang mulus keliru terbaca kasar karena
 * galat pelacakan tangga.
 *
 * Memakai matriks blok berukuran (n+2): eksponensialnya menghasilkan Ad beserta
 * dua respons masukan Γ1 dan Γ2 sekaligus, lalu dipisah menjadi bobot untuk
 * u[k] dan u[k+1].
 *
 * @returns ad, serta bd0 (pengali u[k]) dan bd1 (pengali u[k+1])
 */
export function discretizeFOH(
  a: Mat,
  b: number[],
  dt: number,
): { ad: Mat; bd0: number[]; bd1: number[] } {
  const n = a.length;
  const m = zeros(n + 2);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) m[i][j] = a[i][j] * dt;
    m[i][n] = b[i] * dt;
  }
  m[n][n + 1] = dt; // laju masukan menyuapi masukan

  const e = expm(m);
  const ad = zeros(n);
  const gamma1 = new Array<number>(n).fill(0);
  const gamma2 = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) ad[i][j] = e[i][j];
    gamma1[i] = e[i][n];
    gamma2[i] = e[i][n + 1];
  }

  const bd0 = gamma1.map((g1, i) => g1 - gamma2[i] / dt);
  const bd1 = gamma2.map((g2) => g2 / dt);
  return { ad, bd0, bd1 };
}

/** Langkah keadaan dengan masukan linear antar-sampel: x⁺ = Ad·x + bd0·u₀ + bd1·u₁. */
export function applyStateFOH(
  ad: Mat,
  x: number[],
  bd0: number[],
  bd1: number[],
  u0: number,
  u1: number,
): number[] {
  const n = x.length;
  const out = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    let sum = bd0[i] * u0 + bd1[i] * u1;
    for (let j = 0; j < n; j++) sum += ad[i][j] * x[j];
    out[i] = sum;
  }
  return out;
}
