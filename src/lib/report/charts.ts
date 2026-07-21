/**
 * Generator grafik sebagai string SVG murni.
 *
 * Sengaja tanpa React dan tanpa kanvas: string SVG yang sama dipakai di laporan
 * HTML (yang dicetak ke PDF) maupun di layar Ringkasan (lewat dangerouslySet-
 * InnerHTML). Satu sumber kebenaran untuk semua grafik, dapat diuji sebagai
 * fungsi biasa.
 */

import type { ConditionClass, IriThresholds } from "@/lib/core/iri";

export const CONDITION_HEX: Record<ConditionClass, string> = {
  baik: "#22a06b",
  sedang: "#d99000",
  rusak_ringan: "#e0641f",
  rusak_berat: "#d23b2e",
};

export interface SvgTheme {
  axis: string;
  zero: string;
  text: string;
  line: string;
}

export const LIGHT_THEME: SvgTheme = { axis: "#c9d1d5", zero: "#8a969c", text: "#6b7a81", line: "#22a06b" };
export const DARK_THEME: SvgTheme = { axis: "#253138", zero: "#5d6d75", text: "#83959d", line: "#ffc23c" };

const f = (n: number) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : 0);

/** Membulatkan ke skala sumbu yang enak: 1·10ⁿ, 2·10ⁿ, 5·10ⁿ. */
function niceCeil(x: number): number {
  if (x <= 0) return 1;
  const exp = Math.floor(Math.log10(x));
  const base = Math.pow(10, exp);
  const nf = x / base <= 1 ? 1 : x / base <= 2 ? 2 : x / base <= 5 ? 5 : 10;
  return nf * base;
}

/**
 * Grafik deviasi profil sepanjang rute (mm), diwarnai per kondisi seksi.
 * Meniru "Profile deviation graph" pada laporan acuan.
 */
export function deviationGraphSvg(
  profileMm: readonly number[],
  sections: readonly { startM: number; endM: number; condition: ConditionClass }[],
  spacingM: number,
  opt: { width?: number; height?: number; theme?: SvgTheme; minRange?: number } = {},
): string {
  const W = opt.width ?? 900;
  const H = opt.height ?? 200;
  const th = opt.theme ?? DARK_THEME;
  const n = profileMm.length;
  if (n < 2) return emptySvg(W, H, th, "Profil belum cukup data");

  let peak = opt.minRange ?? 5;
  for (const v of profileMm) peak = Math.max(peak, Math.abs(v));
  const range = niceCeil(peak);
  const mid = H / 2;
  const scale = (mid - 6) / range;
  const x = (i: number) => (i / (n - 1)) * W;
  const y = (v: number) => mid - Math.max(-range, Math.min(range, v)) * scale;

  // Warna per seksi.
  const idxAt = (m: number) => Math.max(0, Math.min(n - 1, Math.round(m / spacingM)));
  let paths = "";
  for (const s of sections) {
    const a = idxAt(s.startM);
    const b = idxAt(s.endM);
    if (b <= a) continue;
    let d = `M ${f(x(a))} ${f(y(profileMm[a]))}`;
    for (let i = a + 1; i <= b; i++) d += ` L ${f(x(i))} ${f(y(profileMm[i]))}`;
    paths += `<path d="${d}" fill="none" stroke="${CONDITION_HEX[s.condition]}" stroke-width="1.3" stroke-linejoin="round"/>`;
  }

  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;display:block">
    <rect width="${W}" height="${H}" fill="none"/>
    <line x1="0" y1="${mid}" x2="${W}" y2="${mid}" stroke="${th.zero}" stroke-width="1"/>
    <line x1="0" y1="${f(mid - range * scale * 0.5)}" x2="${W}" y2="${f(mid - range * scale * 0.5)}" stroke="${th.axis}" stroke-width="0.6"/>
    <line x1="0" y1="${f(mid + range * scale * 0.5)}" x2="${W}" y2="${f(mid + range * scale * 0.5)}" stroke="${th.axis}" stroke-width="0.6"/>
    ${paths}
    <text x="4" y="12" font-family="monospace" font-size="11" fill="${th.text}">+${f(range)} mm</text>
    <text x="4" y="${H - 4}" font-family="monospace" font-size="11" fill="${th.text}">−${f(range)} mm</text>
  </svg>`;
}

/**
 * Grafik batang IRI per segmen, diwarnai per kondisi, dengan garis ambang.
 * Meniru "IRI by segment / by fixed-length sections".
 */
export function iriBarsSvg(
  segments: readonly { iri: number; condition: ConditionClass }[],
  thresholds: IriThresholds,
  opt: { width?: number; height?: number; theme?: SvgTheme; unit?: string } = {},
): string {
  const W = opt.width ?? 900;
  const H = opt.height ?? 180;
  const th = opt.theme ?? DARK_THEME;
  const n = segments.length;
  if (n === 0) return emptySvg(W, H, th, "Belum ada segmen");

  const maxIri = Math.max(
    niceCeil(Math.max(...segments.map((s) => s.iri))),
    thresholds.rusakRingan * 1.15,
  );
  const barW = W / n;
  const yFor = (v: number) => H - Math.min(1, v / maxIri) * (H - 4);

  let bars = "";
  for (let i = 0; i < n; i++) {
    const s = segments[i];
    const h = H - yFor(s.iri);
    const w = Math.max(0.6, barW - (barW > 3 ? 0.6 : 0));
    bars += `<rect x="${f(i * barW)}" y="${f(yFor(s.iri))}" width="${f(w)}" height="${f(h)}" fill="${CONDITION_HEX[s.condition]}"/>`;
  }

  let guides = "";
  for (const [val, label] of [
    [thresholds.baik, "baik"],
    [thresholds.sedang, "sedang"],
    [thresholds.rusakRingan, "r.ringan"],
  ] as const) {
    const gy = yFor(val);
    guides += `<line x1="0" y1="${f(gy)}" x2="${W}" y2="${f(gy)}" stroke="${th.axis}" stroke-width="0.8" stroke-dasharray="4 4"/>
      <text x="${W - 4}" y="${f(gy - 3)}" text-anchor="end" font-family="monospace" font-size="10" fill="${th.text}">≤ ${val} · ${label}</text>`;
  }

  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;display:block">
    ${bars}${guides}
    <text x="4" y="12" font-family="monospace" font-size="10" fill="${th.text}">${opt.unit ?? "m/km"}</text>
  </svg>`;
}

/** Grafik kecil potongan profil satu segmen perhatian. */
export function miniProfileSvg(
  sliceMm: readonly number[],
  opt: { width?: number; height?: number; theme?: SvgTheme; color?: string } = {},
): string {
  const W = opt.width ?? 300;
  const H = opt.height ?? 90;
  const th = opt.theme ?? DARK_THEME;
  const n = sliceMm.length;
  if (n < 2) return emptySvg(W, H, th, "");

  let peak = 1;
  for (const v of sliceMm) peak = Math.max(peak, Math.abs(v));
  const range = niceCeil(peak);
  const mid = H / 2;
  const scale = (mid - 6) / range;
  const x = (i: number) => (i / (n - 1)) * W;
  const y = (v: number) => mid - Math.max(-range, Math.min(range, v)) * scale;

  let d = `M ${f(x(0))} ${f(y(sliceMm[0]))}`;
  for (let i = 1; i < n; i++) d += ` L ${f(x(i))} ${f(y(sliceMm[i]))}`;

  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;display:block">
    <line x1="0" y1="${mid}" x2="${W}" y2="${mid}" stroke="${th.zero}" stroke-width="0.8"/>
    <path d="${d}" fill="none" stroke="${opt.color ?? CONDITION_HEX.rusak_berat}" stroke-width="1.4" stroke-linejoin="round"/>
    <text x="4" y="12" font-family="monospace" font-size="10" fill="${th.text}">±${f(range)} mm</text>
  </svg>`;
}

/**
 * Peta rute skematik (proyeksi ekuirektangular), diwarnai per kondisi seksi.
 * Dipakai di laporan HTML sebagai peta yang tetap tampil tanpa koneksi.
 */
export function routeSchematicSvg(
  points: readonly { lat: number; lon: number; distanceM: number }[],
  sections: readonly { startM: number; endM: number; condition: ConditionClass }[],
  opt: { width?: number; height?: number; theme?: SvgTheme } = {},
): string {
  const W = opt.width ?? 900;
  const H = opt.height ?? 300;
  const th = opt.theme ?? DARK_THEME;
  if (points.length < 2) return emptySvg(W, H, th, "Rute belum cukup titik GPS");

  const lat0 = points.reduce((a, p) => a + p.lat, 0) / points.length;
  const cosLat = Math.cos((lat0 * Math.PI) / 180);
  const xs = points.map((p) => p.lon * cosLat);
  const ys = points.map((p) => -p.lat);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const spanX = maxX - minX || 1e-6;
  const spanY = maxY - minY || 1e-6;
  const pad = 20;
  const scale = Math.min((W - pad * 2) / spanX, (H - pad * 2) / spanY);
  const offX = (W - spanX * scale) / 2 - minX * scale;
  const offY = (H - spanY * scale) / 2 - minY * scale;
  const px = (i: number) => f(xs[i] * scale + offX);
  const py = (i: number) => f(ys[i] * scale + offY);

  const condAt = (d: number): ConditionClass => {
    const s = sections.find((x) => d >= x.startM && d < x.endM) ?? sections[sections.length - 1];
    return s ? s.condition : "baik";
  };

  let path = "";
  for (let i = 1; i < points.length; i++) {
    path += `<line x1="${px(i - 1)}" y1="${py(i - 1)}" x2="${px(i)}" y2="${py(i)}" stroke="${CONDITION_HEX[condAt(points[i].distanceM)]}" stroke-width="3.5" stroke-linecap="round"/>`;
  }

  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;display:block;background:${th.axis}22">
    ${path}
    <circle cx="${px(0)}" cy="${py(0)}" r="5" fill="${th.text}"/>
    <circle cx="${px(points.length - 1)}" cy="${py(points.length - 1)}" r="5" fill="#d23b2e"/>
  </svg>`;
}

/**
 * Grafik "tanda tangan" satu guncangan: percepatan vertikal 2 detik sebelum
 * hingga 2 detik sesudah puncak. Garis vertikal menandai saat puncak. Dipakai di
 * laporan agar tiap lubang punya bukti bentuk gelombangnya, bukan sekadar angka.
 */
export function bumpSignatureSvg(
  series: readonly { tRel: number; az: number }[],
  opt: { width?: number; height?: number; theme?: SvgTheme; windowS?: number } = {},
): string {
  const W = opt.width ?? 320;
  const H = opt.height ?? 120;
  const th = opt.theme ?? DARK_THEME;
  const win = opt.windowS ?? 2;
  if (series.length < 3) return emptySvg(W, H, th, "data guncangan kurang");

  let peak = 0.5;
  for (const p of series) peak = Math.max(peak, Math.abs(p.az));
  const range = niceCeil(peak);
  const mid = H / 2;
  const scale = (mid - 8) / range;
  const x = (tRel: number) => ((tRel + win) / (2 * win)) * W;
  const y = (v: number) => mid - Math.max(-range, Math.min(range, v)) * scale;

  let d = `M ${f(x(series[0].tRel))} ${f(y(series[0].az))}`;
  for (let i = 1; i < series.length; i++) d += ` L ${f(x(series[i].tRel))} ${f(y(series[i].az))}`;

  const zx = f(x(0));
  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;display:block">
    <line x1="0" y1="${mid}" x2="${W}" y2="${mid}" stroke="${th.zero}" stroke-width="0.8"/>
    <line x1="${zx}" y1="0" x2="${zx}" y2="${H}" stroke="${CONDITION_HEX.rusak_berat}" stroke-width="1" stroke-dasharray="3 3"/>
    <path d="${d}" fill="none" stroke="${CONDITION_HEX.rusak_berat}" stroke-width="1.5" stroke-linejoin="round"/>
    <text x="4" y="12" font-family="monospace" font-size="10" fill="${th.text}">±${f(range)} m/s²</text>
    <text x="${zx + 3}" y="${H - 4}" font-family="monospace" font-size="10" fill="${th.text}">puncak</text>
    <text x="4" y="${H - 4}" font-family="monospace" font-size="10" fill="${th.text}">−${win}s</text>
    <text x="${W - 4}" y="${H - 4}" text-anchor="end" font-family="monospace" font-size="10" fill="${th.text}">+${win}s</text>
  </svg>`;
}

/**
 * Peta lokasi mini: seluruh rute digambar samar, satu titik ditandai — dipakai
 * sebagai "screenshot lokasi di peta" tiap bump/anomali, on-device tanpa kunci.
 */
export function locationThumbSvg(
  points: readonly { lat: number; lon: number }[],
  marker: { lat: number; lon: number },
  opt: { width?: number; height?: number; theme?: SvgTheme } = {},
): string {
  const W = opt.width ?? 300;
  const H = opt.height ?? 200;
  const th = opt.theme ?? DARK_THEME;
  if (points.length < 2) return emptySvg(W, H, th, "lokasi belum ada GPS");

  const all = [...points, marker];
  const lat0 = all.reduce((a, p) => a + p.lat, 0) / all.length;
  const cosLat = Math.cos((lat0 * Math.PI) / 180);
  const xs = all.map((p) => p.lon * cosLat);
  const ys = all.map((p) => -p.lat);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const spanX = maxX - minX || 1e-6;
  const spanY = maxY - minY || 1e-6;
  const pad = 16;
  const scale = Math.min((W - pad * 2) / spanX, (H - pad * 2) / spanY);
  const offX = (W - spanX * scale) / 2 - minX * scale;
  const offY = (H - spanY * scale) / 2 - minY * scale;
  const px = (i: number) => f(xs[i] * scale + offX);
  const py = (i: number) => f(ys[i] * scale + offY);

  let path = "";
  for (let i = 1; i < points.length; i++) {
    path += `<line x1="${px(i - 1)}" y1="${py(i - 1)}" x2="${px(i)}" y2="${py(i)}" stroke="${th.axis}" stroke-width="2.5" stroke-linecap="round"/>`;
  }
  const mi = all.length - 1;
  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;display:block;background:${th.axis}22">
    ${path}
    <circle cx="${px(mi)}" cy="${py(mi)}" r="9" fill="none" stroke="#d23b2e" stroke-width="2"/>
    <circle cx="${px(mi)}" cy="${py(mi)}" r="4" fill="#d23b2e"/>
  </svg>`;
}

function emptySvg(W: number, H: number, th: SvgTheme, label: string): string {
  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;display:block">
    <text x="${W / 2}" y="${H / 2}" text-anchor="middle" font-family="monospace" font-size="12" fill="${th.text}">${label}</text>
  </svg>`;
}
