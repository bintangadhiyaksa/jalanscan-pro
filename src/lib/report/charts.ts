/**
 * Generator grafik sebagai string SVG murni.
 *
 * Sengaja tanpa React dan tanpa kanvas: string SVG yang sama dipakai di laporan
 * HTML (yang dicetak ke PDF) maupun di layar Ringkasan (lewat dangerouslySet-
 * InnerHTML). Satu sumber kebenaran untuk semua grafik, dapat diuji sebagai
 * fungsi biasa.
 */

import { classifyIri, type ConditionClass, type IriThresholds } from "@/lib/core/iri";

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

/**
 * Histogram distribusi nilai IRI antar-seksi (berapa banyak seksi jatuh di tiap
 * rentang IRI), tiap batang diwarnai menurut kelas kondisinya. Memberi gambaran
 * sebaran mutu ruas secara statistik, bukan sekadar rata-rata.
 */
export function iriHistogramSvg(
  values: readonly number[],
  thresholds: IriThresholds,
  opt: { width?: number; height?: number; theme?: SvgTheme; binWidth?: number } = {},
): string {
  const W = opt.width ?? 640;
  const H = opt.height ?? 200;
  const th = opt.theme ?? DARK_THEME;
  if (values.length === 0) return emptySvg(W, H, th, "belum ada data seksi");

  const binW = opt.binWidth ?? 1;
  const maxV = Math.max(...values, thresholds.rusakRingan * 1.2, binW);
  const nBins = Math.max(1, Math.ceil(maxV / binW));
  const counts = new Array<number>(nBins).fill(0);
  for (const v of values) counts[Math.min(nBins - 1, Math.max(0, Math.floor(v / binW)))]++;
  const maxCount = Math.max(...counts, 1);

  const padL = 26, padB = 22, padT = 10;
  const plotW = W - padL - 8;
  const plotH = H - padT - padB;
  const bw = plotW / nBins;
  const y0 = padT + plotH;

  let bars = "";
  for (let i = 0; i < nBins; i++) {
    if (counts[i] === 0) continue;
    const h = (counts[i] / maxCount) * plotH;
    const x = padL + i * bw;
    const center = (i + 0.5) * binW;
    bars += `<rect x="${f(x + 1)}" y="${f(y0 - h)}" width="${f(bw - 2)}" height="${f(h)}" fill="${CONDITION_HEX[classifyIri(center, thresholds)]}"/>
      <text x="${f(x + bw / 2)}" y="${f(y0 - h - 3)}" text-anchor="middle" font-family="monospace" font-size="9" fill="${th.text}">${counts[i]}</text>`;
  }
  // Label sumbu-x tiap 2 bin.
  let xl = "";
  for (let i = 0; i <= nBins; i += 2) {
    xl += `<text x="${f(padL + i * bw)}" y="${H - 6}" text-anchor="middle" font-family="monospace" font-size="9" fill="${th.text}">${f(i * binW)}</text>`;
  }

  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;display:block">
    <line x1="${padL}" y1="${f(y0)}" x2="${W - 8}" y2="${f(y0)}" stroke="${th.axis}" stroke-width="0.8"/>
    ${bars}${xl}
    <text x="4" y="${padT + 8}" font-family="monospace" font-size="9" fill="${th.text}">seksi</text>
    <text x="${W - 8}" y="${H - 6}" text-anchor="end" font-family="monospace" font-size="9" fill="${th.text}">IRI m/km</text>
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
  opt: {
    width?: number;
    height?: number;
    theme?: SvgTheme;
    /** Titik kerusakan yang ditandai di atas rute (urgent = paling mencolok). */
    markers?: readonly { lat: number; lon: number; urgent?: boolean }[];
  } = {},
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

  // Penanda kerusakan. Proyeksikan lat/lon marker ke bidang yang sama.
  const mpx = (lon: number) => f(lon * cosLat * scale + offX);
  const mpy = (lat: number) => f(-lat * scale + offY);
  let marks = "";
  for (const m of opt.markers ?? []) {
    if (m.urgent) {
      // Paling mencolok: bintang magenta bertepi putih → "butuh pembenahan".
      const cx = Number(mpx(m.lon)), cy = Number(mpy(m.lat));
      marks += `<circle cx="${cx}" cy="${cy}" r="8" fill="#ec008c" stroke="#fff" stroke-width="2"/><text x="${cx}" y="${cy + 3.5}" text-anchor="middle" font-family="monospace" font-size="10" font-weight="700" fill="#fff">!</text>`;
    } else {
      marks += `<circle cx="${mpx(m.lon)}" cy="${mpy(m.lat)}" r="3.5" fill="#111" stroke="#fff" stroke-width="1"/>`;
    }
  }

  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;display:block;background:${th.axis}22">
    ${path}
    <circle cx="${px(0)}" cy="${py(0)}" r="5" fill="${th.text}"/>
    <circle cx="${px(points.length - 1)}" cy="${py(points.length - 1)}" r="5" fill="#d23b2e"/>
    ${marks}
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
 * Grafik garis tren nilai antar-periode (mis. IRI rata per minggu/bulan), untuk
 * melihat jalan membaik atau memburuk dari waktu ke waktu.
 */
export function trendLineSvg(
  series: readonly { label: string; value: number }[],
  opt: { width?: number; height?: number; theme?: SvgTheme; unit?: string } = {},
): string {
  const W = opt.width ?? 640;
  const H = opt.height ?? 180;
  const th = opt.theme ?? DARK_THEME;
  const n = series.length;
  if (n < 1) return emptySvg(W, H, th, "belum ada data periode");
  if (n === 1) {
    return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;display:block">
      <text x="${W / 2}" y="${H / 2 - 6}" text-anchor="middle" font-family="monospace" font-size="22" fill="${th.text}">${f(series[0].value)}</text>
      <text x="${W / 2}" y="${H / 2 + 16}" text-anchor="middle" font-family="monospace" font-size="11" fill="${th.text}">${esc(series[0].label)} · ${opt.unit ?? "m/km"}</text>
    </svg>`;
  }
  const padL = 34, padB = 22, padT = 12;
  const maxV = niceCeil(Math.max(...series.map((s) => s.value), 1));
  const x = (i: number) => padL + (i / (n - 1)) * (W - padL - 8);
  const y = (v: number) => padT + (1 - Math.min(1, v / maxV)) * (H - padT - padB);

  let d = `M ${f(x(0))} ${f(y(series[0].value))}`;
  for (let i = 1; i < n; i++) d += ` L ${f(x(i))} ${f(y(series[i].value))}`;

  let dots = "";
  for (let i = 0; i < n; i++) {
    dots += `<circle cx="${f(x(i))}" cy="${f(y(series[i].value))}" r="3" fill="${th.line}"/>`;
  }
  // Label sumbu-x: hanya pertama & terakhir agar tak berdesakan.
  const xlabels = `<text x="${f(x(0))}" y="${H - 6}" font-family="monospace" font-size="10" fill="${th.text}">${esc(series[0].label)}</text>
    <text x="${f(x(n - 1))}" y="${H - 6}" text-anchor="end" font-family="monospace" font-size="10" fill="${th.text}">${esc(series[n - 1].label)}</text>`;

  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;display:block">
    <line x1="${padL}" y1="${f(y(0))}" x2="${W - 8}" y2="${f(y(0))}" stroke="${th.axis}" stroke-width="0.8"/>
    <text x="4" y="${padT + 8}" font-family="monospace" font-size="10" fill="${th.text}">${f(maxV)}</text>
    <text x="4" y="${f(y(0))}" font-family="monospace" font-size="10" fill="${th.text}">0</text>
    <path d="${d}" fill="none" stroke="${th.line}" stroke-width="2" stroke-linejoin="round"/>
    ${dots}${xlabels}
  </svg>`;
}

/**
 * Diagram skematik pemasangan kamera pada kendaraan (tampak samping), memakai
 * geometri kalibrasi. Dipakai di laporan agar terlihat konfigurasi pengambilan
 * gambar: tinggi kamera, ujung kap, dan as roda depan.
 */
export function vehicleDiagramSvg(
  mount: { cameraHeight: number; hoodHeight: number; hoodDistance: number; axleDistance: number },
  opt: { width?: number; height?: number; theme?: SvgTheme } = {},
): string {
  const W = opt.width ?? 520;
  const H = opt.height ?? 220;
  const th = opt.theme ?? LIGHT_THEME;
  // Skala: jalan di bawah, kamera di dalam kabin. Petakan meter → piksel.
  const maxX = Math.max(mount.hoodDistance + 1.5, mount.axleDistance + 1.5, 4);
  const maxY = Math.max(mount.cameraHeight + 0.5, 2);
  const padL = 46, padB = 34, padR = 14, padT = 14;
  const sx = (W - padL - padR) / maxX;
  const sy = (H - padT - padB) / maxY;
  const px = (m: number) => padL + m * sx;
  const py = (m: number) => H - padB - m * sy;

  const road = `<line x1="${padL}" y1="${py(0)}" x2="${W - padR}" y2="${py(0)}" stroke="${th.text}" stroke-width="2"/>`;
  // Bodi mobil sederhana (kotak kabin + kap miring).
  const body = `<path d="M ${px(0)} ${py(mount.cameraHeight + 0.15)} L ${px(mount.hoodDistance * 0.55)} ${py(mount.cameraHeight + 0.15)} L ${px(mount.hoodDistance)} ${py(mount.hoodHeight)} L ${px(mount.hoodDistance)} ${py(0.35)} L ${px(0)} ${py(0.35)} Z" fill="${th.axis}55" stroke="${th.text}" stroke-width="1.2"/>`;
  const wheel = (cx: number) => `<circle cx="${px(cx)}" cy="${py(0.32)}" r="${0.32 * sy}" fill="none" stroke="${th.text}" stroke-width="2"/>`;
  const cam = `<circle cx="${px(0.15)}" cy="${py(mount.cameraHeight)}" r="5" fill="#d23b2e"/><text x="${px(0.15) + 8}" y="${py(mount.cameraHeight) + 4}" font-family="monospace" font-size="11" fill="${th.text}">kamera ${mount.cameraHeight} m</text>`;
  // Garis pandang menyerempet ujung kap ke jalan.
  const sight = `<line x1="${px(0.15)}" y1="${py(mount.cameraHeight)}" x2="${px(mount.hoodDistance)}" y2="${py(mount.hoodHeight)}" stroke="#d23b2e" stroke-width="1" stroke-dasharray="4 3"/>`;
  const axle = `<line x1="${px(mount.axleDistance)}" y1="${py(0)}" x2="${px(mount.axleDistance)}" y2="${py(mount.cameraHeight)}" stroke="${th.axis}" stroke-width="0.8" stroke-dasharray="3 3"/><text x="${px(mount.axleDistance) + 3}" y="${py(mount.cameraHeight) + 12}" font-family="monospace" font-size="10" fill="${th.text}">as roda ${mount.axleDistance} m</text>`;

  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;display:block">
    ${road}${body}${wheel(mount.hoodDistance * 0.85)}${wheel(0.6)}${sight}${axle}${cam}
    <text x="${padL}" y="${H - 8}" font-family="monospace" font-size="10" fill="${th.text}">arah maju →</text>
  </svg>`;
}

function esc(s: string): string {
  return s.replace(/[&<>]/g, (c) => (c === "&" ? "&amp;" : c === "<" ? "&lt;" : "&gt;"));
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
