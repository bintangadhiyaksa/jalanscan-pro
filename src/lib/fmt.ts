/**
 * Pemformatan angka untuk tampilan dan laporan.
 *
 * Dipusatkan agar satu selisih tampil sama di layar, di HTML, dan di CSV — angka
 * yang sama dengan bentuk berbeda membuat pembaca laporan ragu mana yang benar.
 */

/**
 * Selisih relatif berformat persen dengan tanda: "+25%", "−13%", "0%".
 *
 * Nol ditulis tanpa tanda: pembulatan gampang menghasilkan −0, dan "−0%" terbaca
 * seolah ada kekurangan padahal nilainya tepat sama.
 */
export function signedPct(value: number, digits = 0): string {
  if (!Number.isFinite(value)) return "–";
  const factor = Math.pow(10, digits);
  const rounded = Math.round(value * factor) / factor;
  if (rounded === 0) return "0%";
  return `${rounded > 0 ? "+" : ""}${rounded.toFixed(digits)}%`;
}

/** Selisih relatif (persen) nilai terhadap acuan; null bila acuan tak sah. */
export function relPct(value: number, reference: number): number | null {
  if (!Number.isFinite(value) || !Number.isFinite(reference) || reference === 0) return null;
  return ((value - reference) / reference) * 100;
}
