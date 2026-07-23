/**
 * Pembangun berkas ekspor.
 *
 * Tiap sesi menjadi satu folder dalam ZIP, dinamai jalur–lajur–tanggal, berisi:
 *   laporan.html   — laporan profesional lengkap (grafik + peta + foto), cetak ke PDF
 *   laporan.xlsx   — Excel berformat (Ringkasan, Seksi, Anomali, Sampel)
 *   *.csv          — data mentah & turunannya
 *   rute.geojson   — rute berwarna per kondisi
 *   foto/lubang/   — foto anomali (lubang)
 *   foto/kilometer/— foto rutin per kilometer
 *   manifest.json + .sig — sidik SHA-256 tiap berkas, ditandatangani Ed25519
 */

import { ZipWriter } from "./zip";
import { buildXlsx, type Cell, type CellStyle, type Sheet } from "./xlsx";
import { sha256Hex, generateSigningKeys, signBytes } from "@/lib/store/crypto";
import { formatStationing, toGeoJsonRoute, type TrackPoint } from "@/lib/core/geo";
import { CONDITION_LABEL, iriGrade5, classifyIri, type ConditionClass, type IriThresholds } from "@/lib/core/iri";
import { BUMP_LABEL, type BumpEvent } from "@/lib/core/bumps";
import {
  deviationGraphSvg,
  iriBarsSvg,
  iriHistogramSvg,
  miniProfileSvg,
  routeSchematicSvg,
  locationThumbSvg,
  bumpSignatureSvg,
  vehicleDiagramSvg,
  CONDITION_HEX,
  LIGHT_THEME,
} from "@/lib/report/charts";
import { staticMapUrl, osmLink } from "@/lib/maps/staticmap";
import { DEFAULT_MOUNT, type MountGeometry } from "@/lib/core/geometry";
import type { Vault } from "@/lib/store/crypto";
import type { Project, SessionMeta, Sample, PhotoMeta } from "@/lib/store/types";
import { bumpSignatureSeries, perKmIri, type SessionAnalysis } from "@/lib/recording/analysis";
import { getPhotoBytes, getSessionVideo } from "@/lib/store/db";

export interface SessionBundle {
  meta: SessionMeta;
  samples: Sample[];
  bumps: BumpEvent[];
  photos: PhotoMeta[];
  analysis: SessionAnalysis;
  track: TrackPoint[];
  /** Geometri pemasangan untuk diagram kendaraan di laporan (opsional). */
  mount?: MountGeometry;
}

/**
 * Agregasi seksi menjadi bin 1 km (untuk "laporan per kilometer"). Nomor KM
 * mengikuti STA awal ruas agar sebaris dengan lembar acuan pengelola jalan.
 */
function perKmBins(
  a: SessionAnalysis,
  thresholds: IriThresholds,
  staOffsetM: number,
): { km: number; iri: number; condition: ConditionClass; lengthM: number }[] {
  return perKmIri(a, staOffsetM).map((k) => {
    const iri = k.iriRaw * (a.coefficient || 1);
    return { km: k.km, iri, condition: classifyIri(iri, thresholds), lengthM: k.lengthM };
  });
}

/**
 * Asal-usul koefisien K untuk laporan: daftar kilometer acuan yang dipakai
 * mencocokkannya, beserta mutu kecocokan. Tanpa ini, K hanya angka tanpa jejak —
 * pemeriksa laporan tak punya cara menilai apakah skalanya boleh dipercaya.
 */
function calibrationProvenance(project: Project, a: SessionAnalysis): string {
  const refs = project.referenceIri ?? [];
  if (refs.length === 0) {
    return `<p class="note">Koefisien K belum dicocokkan ke data acuan (K = ${a.coefficient}). Nilai IRI di laporan ini
      adalah keluaran model apa adanya: pola dan lokasi kekasaran sudah sahih, skala amplitudonya belum disetarakan
      ke alat acuan.</p>`;
  }
  const rows = refs
    .slice()
    .sort((x, y) => x.km - y.km)
    .map((r) => {
      const model = r.iri / (a.coefficient || 1); // model mentah yang menghasilkan acuan ini
      return `<tr><td class="n">KM ${r.km}–${r.km + 1}</td><td class="n">${r.iri.toFixed(2)}</td><td class="n">${model.toFixed(2)}</td></tr>`;
    })
    .join("");
  return `<p style="margin:.6rem 0 .3rem">K dicocokkan dengan kuadrat terkecil melalui titik asal atas
    <b>${refs.length} kilometer acuan</b> — dipaksa lewat titik asal agar jalan yang benar-benar rata tetap
    menghasilkan IRI nol:</p>
    <div class="fml">K = Σ(IRI<sub>model</sub> · IRI<sub>acuan</sub>) / Σ(IRI<sub>model</sub>²) = ${a.coefficient}</div>
    <table style="margin-top:.5rem"><thead><tr><th>Kilometer acuan</th><th class="n">IRI acuan m/km</th><th class="n">Setara model m/km</th></tr></thead><tbody>${rows}</tbody></table>`;
}

const COND_ORDER: ConditionClass[] = ["baik", "sedang", "rusak_ringan", "rusak_berat"];
const COND_STYLE: Record<ConditionClass, CellStyle> = {
  baik: "baik",
  sedang: "sedang",
  rusak_ringan: "rusak_ringan",
  rusak_berat: "rusak_berat",
};

function iso(t: number): string {
  return new Date(t).toISOString();
}
function dateStamp(t: number): string {
  const d = new Date(t);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function csvCell(v: unknown): string {
  const s = v == null ? "" : String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function csv(rows: unknown[][]): string {
  return rows.map((r) => r.map(csvCell).join(";")).join("\r\n") + "\r\n";
}

export function sessionFolderName(meta: SessionMeta): string {
  return `arah ${meta.arah} - lajur ${meta.lajur} - ${dateStamp(meta.startedAt)}`.toLowerCase();
}

/** Ekstensi berkas video dari tipe MIME. */
function videoExt(mime: string): string {
  if (mime.includes("mp4")) return "mp4";
  if (mime.includes("webm")) return "webm";
  return "bin";
}

/* --------------------------------- CSV ---------------------------------- */

function samplesCsv(samples: Sample[], staOffset: number): string {
  const rows: unknown[][] = [
    ["waktu_iso", "waktu_ms", "jarak_m", "sta", "kecepatan_kmj", "az_ms2", "roll_deg", "pitch_deg", "yaw_deg", "lat", "lon", "sah"],
  ];
  for (const s of samples) {
    rows.push([
      iso(s.t), s.t, s.distanceM.toFixed(3), formatStationing(s.distanceM + staOffset),
      s.speedKmh.toFixed(2), s.az.toFixed(4), s.roll.toFixed(2), s.pitch.toFixed(2), s.yaw.toFixed(2),
      s.lat?.toFixed(6) ?? "", s.lon?.toFixed(6) ?? "", s.valid ? "1" : "0",
    ]);
  }
  return csv(rows);
}

function sectionsCsv(a: SessionAnalysis, staOffset: number): string {
  const rows: unknown[][] = [
    ["sta_awal", "sta_akhir", "panjang_m", "iri_m_per_km", "kondisi", "sum_abs_dev_mm", "peak_mm", "kecepatan_kmj"],
  ];
  for (const s of a.sections) {
    rows.push([
      formatStationing(s.startM + staOffset), formatStationing(s.endM + staOffset),
      (s.endM - s.startM).toFixed(1), s.iri.toFixed(2), CONDITION_LABEL[s.condition],
      s.sumAbsDevMm.toFixed(1), s.peakDevMm.toFixed(1), s.meanSpeedKmh.toFixed(1),
    ]);
  }
  return csv(rows);
}

/** Rekap IRI per kilometer — untuk disandingkan dgn lembar acuan pengelola ruas. */
function perKmCsv(
  a: SessionAnalysis,
  meta: SessionMeta,
  thresholds: IriThresholds,
  staOffset: number,
): string {
  const rows: unknown[][] = [
    ["km", "segmen", "arah", "lajur", "iri_m_per_km", "kondisi", "kelas_internasional", "panjang_terekam_km", "penuh"],
  ];
  for (const k of perKmBins(a, thresholds, staOffset)) {
    rows.push([
      k.km, `KM ${k.km}-${k.km + 1}`, meta.arah, meta.lajur, k.iri.toFixed(2),
      CONDITION_LABEL[k.condition], iriGrade5(k.iri).en,
      (k.lengthM / 1000).toFixed(3), k.lengthM >= 950 ? "ya" : "tidak",
    ]);
  }
  return csv(rows);
}

function bumpsCsv(bumps: BumpEvent[], staOffset: number): string {
  const rows: unknown[][] = [
    ["id", "waktu_iso", "km_dari_start", "sta", "jarak_m", "keparahan", "puncak_g", "ternormal_g", "kecepatan_kmj", "lat", "lon"],
  ];
  for (const b of bumps) {
    rows.push([
      b.id, iso(b.timestamp), (b.distanceM / 1000).toFixed(3), formatStationing(b.distanceM + staOffset), b.distanceM.toFixed(1),
      BUMP_LABEL[b.severity], b.peakG.toFixed(3), b.normalizedG.toFixed(3), b.speedKmh.toFixed(1),
      b.latitude?.toFixed(6) ?? "", b.longitude?.toFixed(6) ?? "",
    ]);
  }
  return csv(rows);
}

function photosCsv(photos: PhotoMeta[], staOffset: number): string {
  const rows: unknown[][] = [
    ["id", "jenis", "posisi", "waktu_iso", "km_dari_start", "sta", "lat", "lon", "kecepatan_kmj", "keparahan", "mundur_dtk", "berkas"],
  ];
  for (const p of photos) {
    const folder = p.kind === "kilometer" ? "foto/kilometer" : "foto/lubang";
    const name =
      p.kind === "kilometer"
        ? `km_${formatStationing(p.distanceM + staOffset).replace("+", "_")}${p.label ? `_${p.label}` : ""}.jpg`
        : `lubang_${p.bumpId ?? p.id}.jpg`;
    rows.push([
      p.id, p.kind, p.label ?? "", iso(p.t), (p.distanceM / 1000).toFixed(3), formatStationing(p.distanceM + staOffset),
      p.lat?.toFixed(6) ?? "", p.lon?.toFixed(6) ?? "", p.speedKmh.toFixed(1),
      p.severity ?? "", p.leadTime != null ? p.leadTime.toFixed(2) : "", `${folder}/${name}`,
    ]);
  }
  return csv(rows);
}

/* ----------------------------- paket peran ------------------------------ */

/** Ambang gawat darurat (Very Poor internasional) — perlu tindakan segera. */
const URGENT_IRI = 7.5;

interface DamageItem {
  km: number;
  sta: string;
  lat?: number;
  lon?: number;
  jenis: string;
  keparahan: string;
  nilai: string;
  urgent: boolean;
}

function nearestTrack(track: TrackPoint[], distanceM: number): TrackPoint | undefined {
  let best: TrackPoint | undefined;
  let gap = Infinity;
  for (const p of track) {
    const g = Math.abs(p.distanceM - distanceM);
    if (g < gap) { gap = g; best = p; }
  }
  return best;
}

function collectDamages(project: Project, b: SessionBundle): DamageItem[] {
  const off = project.staOffsetM;
  const items: DamageItem[] = [];
  // Lubang (point defect) dari guncangan sedang & berat.
  for (const bp of b.bumps) {
    if (bp.severity === "ringan") continue;
    items.push({
      km: bp.distanceM / 1000,
      sta: formatStationing(bp.distanceM + off),
      lat: bp.latitude,
      lon: bp.longitude,
      jenis: "Lubang/guncangan",
      keparahan: BUMP_LABEL[bp.severity],
      nilai: `${bp.normalizedG.toFixed(2)} g`,
      urgent: bp.severity === "berat",
    });
  }
  // Seksi dengan kondisi buruk (rusak ringan/berat) dari IRI. Koordinat diambil
  // dari titik rute terdekat dengan tengah seksi bila tersedia.
  for (const s of b.analysis.sections) {
    if (s.condition !== "rusak_ringan" && s.condition !== "rusak_berat") continue;
    const midM = (s.startM + s.endM) / 2;
    const near = nearestTrack(b.track, midM);
    items.push({
      km: s.startM / 1000,
      sta: formatStationing(s.startM + off),
      lat: near?.latitude,
      lon: near?.longitude,
      jenis: "Ruas rusak (IRI)",
      keparahan: CONDITION_LABEL[s.condition],
      nilai: `IRI ${s.iri.toFixed(2)}`,
      urgent: s.iri >= URGENT_IRI,
    });
  }
  return items.sort((a, z) => a.km - z.km);
}

function rolePackets(project: Project, b: SessionBundle, folder: string): Array<{ path: string; data: string }> {
  const damages = collectDamages(project, b);
  const urgent = damages.filter((d) => d.urgent);

  const dmgRows = (list: DamageItem[]): unknown[][] => [
    ["prioritas", "km_dari_start", "sta", "jenis", "keparahan", "nilai", "lat", "lon"],
    ...list.map((d, i) => [
      d.urgent ? "GAWAT DARURAT" : `${i + 1}`,
      d.km.toFixed(2), d.sta, d.jenis, d.keparahan, d.nilai,
      d.lat?.toFixed(6) ?? "", d.lon?.toFixed(6) ?? "",
    ]),
  ];

  const roadTitle = `${esc(project.roadName)} · Jalur ${b.meta.arah} · Lajur ${b.meta.lajur} · ${dateStamp(b.meta.startedAt)}`;

  const roleHtml = (judul: string, sub: string, list: DamageItem[], aksi: string): string => {
    const rows = list
      .map(
        (d) =>
          `<tr class="${d.urgent ? "urg" : ""}"><td>${d.urgent ? "🔴 SEGERA" : "—"}</td><td class="n">KM ${d.km.toFixed(2)}</td><td>${d.sta}</td><td>${d.jenis}</td><td>${d.keparahan}</td><td class="n">${d.nilai}</td><td>${d.lat != null && d.lon != null ? `<a href="${osmLink(d.lat, d.lon)}">${d.lat.toFixed(5)}, ${d.lon.toFixed(5)}</a>` : "-"}</td></tr>`,
      )
      .join("");
    return `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${judul} — ${roadTitle}</title>
<style>body{font:14px/1.5 -apple-system,Segoe UI,Roboto,sans-serif;color:#0f171b;margin:0;padding:1.4rem;max-width:60rem;margin:auto}
h1{font-size:1.3rem;margin:0 0 .2rem}.sub{color:#6b7a81;margin:0 0 1rem}
table{border-collapse:collapse;width:100%;font-size:13px}th,td{border:1px solid #e1e5e7;padding:6px 9px;text-align:left}th{background:#f6f8f9}
.n{text-align:right;font-variant-numeric:tabular-nums}.urg{background:#fde8e6}.urg td:first-child{color:#d23b2e;font-weight:700}
.box{border:1px solid #e1e5e7;border-radius:8px;padding:.8rem 1rem;margin:.8rem 0;background:#f6f8f9}</style></head><body>
<h1>${judul}</h1><p class="sub">${roadTitle}</p>
<div class="box"><b>Tindakan:</b> ${aksi}<br><b>Total titik:</b> ${list.length} · <b>Gawat darurat:</b> ${list.filter((d) => d.urgent).length}</div>
${list.length ? `<table><thead><tr><th>Status</th><th class="n">KM</th><th>STA</th><th>Jenis</th><th>Keparahan</th><th class="n">Nilai</th><th>Koordinat</th></tr></thead><tbody>${rows}</tbody></table>` : "<p>Tidak ada titik yang memenuhi kriteria.</p>"}
<p class="sub" style="margin-top:1.4rem">Dibuat JalanScan Pro · ${new Date().toLocaleString("id-ID")}</p>
</body></html>`;
  };

  return [
    // ASSET (pelaksana perbaikan): semua kerusakan.
    { path: `${folder}/peran/asset_perbaikan.csv`, data: csv(dmgRows(damages)) },
    { path: `${folder}/peran/asset_perbaikan.html`, data: roleHtml("Perintah Kerja — ASSET (Perbaikan)", "", damages, "Perbaiki/lapisi titik-titik kerusakan berikut sesuai prioritas. Titik GAWAT DARURAT didahulukan.") },
    // SENKOM (pasang rambu): hanya gawat darurat.
    { path: `${folder}/peran/senkom_pasang_tanda.csv`, data: csv(dmgRows(urgent)) },
    { path: `${folder}/peran/senkom_pasang_tanda.html`, data: roleHtml("Pemasangan Rambu — SENKOM", "", urgent, "Pasang rambu peringatan / pengaman sementara di titik gawat darurat berikut sampai perbaikan selesai.") },
    // OPERATOR: pointer ke laporan lengkap.
    {
      path: `${folder}/peran/operator_baca_ini.txt`,
      data: [
        "PAKET UNTUK OPERATOR / SURVEYOR",
        "================================",
        `Ruas : ${project.roadName}`,
        `Sesi : Jalur ${b.meta.arah} · Lajur ${b.meta.lajur} · ${dateStamp(b.meta.startedAt)}`,
        "",
        "Laporan lengkap ada di laporan.html (buka lalu Print -> Save as PDF) dan laporan.xlsx.",
        "Bagikan folder peran/asset_perbaikan.* ke tim ASSET, dan peran/senkom_pasang_tanda.* ke SENKOM.",
        `Total kerusakan: ${damages.length}. Gawat darurat (perlu tindakan segera): ${urgent.length}.`,
      ].join("\n"),
    },
  ];
}

/* --------------------------------- JSON --------------------------------- */

function summaryJson(project: Project, b: SessionBundle): string {
  const a = b.analysis;
  return JSON.stringify(
    {
      proyek: { nama: project.name, ruas: project.roadName, staOffsetM: project.staOffsetM },
      sesi: { id: b.meta.id, jalur: b.meta.arah, lajur: b.meta.lajur, mulai: iso(b.meta.startedAt), selesai: b.meta.endedAt ? iso(b.meta.endedAt) : null },
      metode: { model: "quarter-car golden car (first-order hold)", koefisien_K: a.coefficient },
      hasil: {
        iri_m_per_km: Number(a.iri.toFixed(2)),
        iri_mentah_m_per_km: Number(a.iriRaw.toFixed(2)),
        kondisi: CONDITION_LABEL[a.condition],
        panjang_m: Number(a.lengthM.toFixed(1)),
        total_km: Number(a.totalKm.toFixed(3)),
        kecepatan_rata_kmj: Number(a.meanSpeedKmh.toFixed(1)),
        persen_data_sah: Number(a.validPercent.toFixed(1)),
        jumlah_guncangan: b.bumps.length,
        guncangan_per_km: a.lengthM > 0 ? Number(((b.bumps.length / a.lengthM) * 1000).toFixed(2)) : 0,
        jumlah_foto_lubang: b.photos.filter((p) => p.kind === "anomali").length,
        jumlah_foto_kilometer: b.photos.filter((p) => p.kind === "kilometer").length,
      },
      gps: { awal: a.gpsStart, akhir: a.gpsEnd },
      distribusi_kondisi_persen_seksi: Object.fromEntries(
        COND_ORDER.map((k) => [k, Number(a.distribution[k].percent.toFixed(1))]),
      ),
      ambang: project.thresholds,
    },
    null,
    2,
  );
}

/* --------------------------------- XLSX --------------------------------- */

function buildWorkbook(project: Project, b: SessionBundle): Blob {
  const a = b.analysis;
  const staOffset = project.staOffsetM;
  const H = (v: string): Cell => ({ v, s: "header" });
  const num = (v: number): Cell => ({ v: Number(v.toFixed(2)), s: "num2" });

  // Sheet 1 — Ringkasan
  const ringkasan: Cell[][] = [
    [{ v: "Laporan IRI — JalanScan Pro", s: "title" }],
    [],
    [{ v: "Proyek", s: "header" }, { v: project.name }],
    [{ v: "Ruas", s: "header" }, { v: project.roadName }],
    [{ v: "Jalur / Lajur", s: "header" }, { v: `${b.meta.arah} / ${b.meta.lajur}` }],
    [{ v: "Tanggal", s: "header" }, { v: dateStamp(b.meta.startedAt) }],
    [{ v: "Metode", s: "header" }, { v: `Quarter-car golden car (FOH), K=${a.coefficient}` }],
    [],
    [{ v: "IRI ruas (m/km)", s: "header" }, num(a.iri)],
    [{ v: "Kondisi", s: "header" }, { v: CONDITION_LABEL[a.condition] }],
    [{ v: "Panjang (m)", s: "header" }, num(a.lengthM)],
    [{ v: "Naik-turun rata (cm/m)", s: "header" }, num(a.cmPerMeter)],
    [{ v: "Total naik-turun (m)", s: "header" }, num(a.totalDeviationMm / 1000)],
    [{ v: "Per total km (m/km)", s: "header" }, num(a.mPerKm)],
    [{ v: "Kecepatan rata (km/j)", s: "header" }, num(a.meanSpeedKmh)],
    [{ v: "Data sah (%)", s: "header" }, num(a.validPercent)],
    [{ v: "Guncangan", s: "header" }, { v: b.bumps.length, s: "int" }],
    [{ v: "Foto lubang", s: "header" }, { v: b.photos.filter((p) => p.kind === "anomali").length, s: "int" }],
    [{ v: "Foto kilometer", s: "header" }, { v: b.photos.filter((p) => p.kind === "kilometer").length, s: "int" }],
    [],
    [{ v: "Distribusi kondisi (per seksi)", s: "title" }],
    [H("Kondisi"), H("Jumlah"), H("Persen")],
    ...COND_ORDER.map((k) => [
      { v: CONDITION_LABEL[k], s: COND_STYLE[k] } as Cell,
      { v: a.distribution[k].count, s: "int" } as Cell,
      num(a.distribution[k].percent),
    ]),
  ];

  // Sheet 2 — Seksi 100 m
  const seksi: Cell[][] = [
    [H("STA awal"), H("STA akhir"), H("Panjang m"), H("IRI m/km"), H("Kondisi"), H("Ʃ|Δ| mm"), H("Peak mm"), H("Kec km/j")],
    ...a.sections.map((s) => [
      { v: formatStationing(s.startM + staOffset) } as Cell,
      { v: formatStationing(s.endM + staOffset) } as Cell,
      num(s.endM - s.startM),
      { v: Number(s.iri.toFixed(2)), s: COND_STYLE[s.condition] } as Cell,
      { v: CONDITION_LABEL[s.condition] } as Cell,
      num(s.sumAbsDevMm),
      num(s.peakDevMm),
      num(s.meanSpeedKmh),
    ]),
  ];

  // Sheet 3 — Anomali (guncangan)
  const anomali: Cell[][] = [
    [H("ID"), H("STA"), H("Jarak m"), H("Keparahan"), H("Puncak g"), H("Ternormal g"), H("Kec km/j"), H("Lat"), H("Lon")],
    ...b.bumps.map((bp) => [
      { v: bp.id } as Cell,
      { v: formatStationing(bp.distanceM + staOffset) } as Cell,
      num(bp.distanceM),
      { v: BUMP_LABEL[bp.severity] } as Cell,
      num(bp.peakG),
      num(bp.normalizedG),
      num(bp.speedKmh),
      { v: bp.latitude ?? "" } as Cell,
      { v: bp.longitude ?? "" } as Cell,
    ]),
  ];

  // Sheet — IRI per kilometer: lembar yang paling mudah disandingkan dengan
  // data resmi pengelola ruas (satu baris per KM, sekolom dengan lajur pass ini).
  const perKm: Cell[][] = [
    [H("KM"), H("Segmen"), H("Lajur"), H("IRI m/km"), H("Kondisi"), H("Kelas int'l"), H("Panjang terekam km"), H("Penuh?")],
    ...perKmBins(a, project.thresholds, staOffset).map((k) => [
      { v: k.km, s: "int" } as Cell,
      { v: `KM ${k.km}–${k.km + 1}` } as Cell,
      { v: `${b.meta.arah} / ${b.meta.lajur}` } as Cell,
      { v: Number(k.iri.toFixed(2)), s: COND_STYLE[k.condition] } as Cell,
      { v: CONDITION_LABEL[k.condition] } as Cell,
      { v: iriGrade5(k.iri).en } as Cell,
      num(k.lengthM / 1000),
      { v: k.lengthM >= 950 ? "penuh" : "sebagian" } as Cell,
    ]),
  ];

  const sheets: Sheet[] = [
    { name: "Ringkasan", rows: ringkasan, colWidths: [26, 22, 12] },
    { name: "IRI per KM", rows: perKm, colWidths: [7, 14, 12, 10, 13, 12, 16, 10], freezeRows: 1 },
    { name: "Seksi 100m", rows: seksi, colWidths: [12, 12, 11, 10, 13, 10, 10, 10], freezeRows: 1 },
    { name: "Anomali", rows: anomali, colWidths: [12, 10, 10, 12, 10, 12, 10, 12, 12], freezeRows: 1 },
  ];

  // Sheet 4 — Sampel mentah (dibatasi agar berkas wajar).
  const MAX = 8000;
  const sampleRows: Cell[][] = [
    [H("Waktu ISO"), H("Jarak m"), H("STA"), H("Kec km/j"), H("az m/s²"), H("Roll"), H("Pitch"), H("Yaw"), H("Lat"), H("Lon"), H("Sah")],
  ];
  const step = Math.max(1, Math.ceil(b.samples.length / MAX));
  for (let i = 0; i < b.samples.length; i += step) {
    const s = b.samples[i];
    sampleRows.push([
      { v: iso(s.t) }, num(s.distanceM), { v: formatStationing(s.distanceM + staOffset) },
      num(s.speedKmh), num(s.az), num(s.roll), num(s.pitch), num(s.yaw),
      { v: s.lat ?? "" }, { v: s.lon ?? "" }, { v: s.valid ? 1 : 0, s: "int" },
    ]);
  }
  sheets.push({ name: "Sampel", rows: sampleRows, colWidths: [22, 10, 10, 10, 10, 8, 8, 8, 12, 12, 6], freezeRows: 1 });

  return buildXlsx(sheets);
}

/* --------------------------------- HTML --------------------------------- */

function bytesToDataUri(bytes: Uint8Array, mime: string): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return `data:${mime};base64,${btoa(bin)}`;
}

function reportHtml(
  project: Project,
  b: SessionBundle,
  concernPhotos: Record<string, string>,
  kmPhotos: { sta: string; uri: string; label?: string; km: string }[],
  anomaliPhotos: { distanceM: number; bumpId?: string; uri: string }[],
): string {
  const a = b.analysis;
  const off = project.staOffsetM;
  const th = LIGHT_THEME;

  // Cocokkan foto ke bump (via bumpId, jika tidak via jarak terdekat).
  const photoForBump = (bumpId: string, distanceM: number): string | undefined => {
    const byId = anomaliPhotos.find((p) => p.bumpId === bumpId);
    if (byId) return byId.uri;
    let best: string | undefined;
    let gap = Infinity;
    for (const p of anomaliPhotos) {
      const g = Math.abs(p.distanceM - distanceM);
      if (g < gap) { gap = g; best = p.uri; }
    }
    return gap < 40 ? best : undefined;
  };

  const topBumps = [...b.bumps].sort((x, y) => y.normalizedG - x.normalizedG);
  const bumpTable = topBumps
    .map((bp, i) => {
      const coord = bp.latitude != null && bp.longitude != null
        ? `<a href="${osmLink(bp.latitude, bp.longitude)}">${bp.latitude.toFixed(5)}, ${bp.longitude.toFixed(5)}</a>`
        : "-";
      return `<tr><td class="n">${i + 1}</td><td class="n">${(bp.distanceM / 1000).toFixed(2)}</td><td>${formatStationing(bp.distanceM + off)}</td><td style="color:${bp.severity === "berat" ? "#d23b2e" : bp.severity === "sedang" ? "#e0641f" : "#d99000"};font-weight:600">${BUMP_LABEL[bp.severity]}</td><td class="n">${bp.normalizedG.toFixed(2)}</td><td class="n">${bp.speedKmh.toFixed(0)}</td><td>${coord}</td></tr>`;
    })
    .join("");

  const bumpCards = topBumps
    .slice(0, 8)
    .map((bp) => {
      const photo = photoForBump(bp.id, bp.distanceM);
      const sig = bumpSignatureSvg(bumpSignatureSeries(b.samples, bp.timestamp, 2), { theme: th, height: 150 });
      const hasGps = bp.latitude != null && bp.longitude != null;
      const photoCell = photo
        ? `<img class="cphoto" src="${photo}" alt="foto lubang HP"/>`
        : `<div class="cphoto noimg">tanpa foto HP</div>`;
      const mapCell = hasGps
        ? `<a href="${osmLink(bp.latitude as number, bp.longitude as number)}"><img class="cphoto" src="${staticMapUrl(bp.latitude as number, bp.longitude as number, { w: 360, h: 220 })}" alt="screenshot peta lokasi" onerror="this.parentNode.innerHTML='peta gagal dimuat'"/></a>`
        : `<div class="cphoto noimg">tanpa GPS</div>`;
      const coord = hasGps ? `${(bp.latitude as number).toFixed(5)}, ${(bp.longitude as number).toFixed(5)}` : "-";
      return `<div class="concern${bp.severity === "berat" ? " urgent" : ""}">
        <div class="chead"><b style="color:${bp.severity === "berat" ? "#ec008c" : "#e0641f"}">${bp.severity === "berat" ? "⚠ " : ""}${BUMP_LABEL[bp.severity]}${bp.severity === "berat" ? " — perlu pembenahan" : ""}</b> · KM ${(bp.distanceM / 1000).toFixed(2)} dari start
          <span class="muted">STA ${formatStationing(bp.distanceM + off)} · ${bp.normalizedG.toFixed(2)} g · ${bp.speedKmh.toFixed(0)} km/j · ${coord}</span></div>
        <div class="cbody3">
          <figure class="cell"><figcaption>Foto HP (rewind)</figcaption>${photoCell}</figure>
          <figure class="cell"><figcaption>Screenshot peta</figcaption>${mapCell}</figure>
          <figure class="cell"><figcaption>Guncangan ±2 dtk</figcaption>${sig}</figure>
        </div>
      </div>`;
    })
    .join("");

  const bumpSection = b.bumps.length
    ? `<h2>Laporan per kerusakan (${b.bumps.length})</h2>
      <table><thead><tr><th class="n">#</th><th class="n">KM</th><th>STA</th><th>Keparahan</th><th class="n">g</th><th class="n">km/j</th><th>Koordinat</th></tr></thead><tbody>${bumpTable}</tbody></table>
      <p class="muted" style="margin:.6rem 0 0">Detail lubang terberat (foto hasil rewind + tanda-tangan guncangan ±2 dtk + lokasi):</p>
      ${bumpCards}`
    : "";

  const routePts = b.track.map((p) => ({ lat: p.latitude, lon: p.longitude, distanceM: p.distanceM }));
  // Penanda kerusakan di peta rute: lubang berat = paling mencolok (butuh pembenahan).
  const routeMarkers = b.bumps
    .filter((bp) => bp.latitude != null && bp.longitude != null)
    .map((bp) => ({ lat: bp.latitude as number, lon: bp.longitude as number, urgent: bp.severity === "berat" }));
  const route = routeSchematicSvg(routePts, a.sections, { theme: th, height: 280, markers: routeMarkers });
  const deviation = deviationGraphSvg(a.profileMm, a.sections, a.spacingM, { theme: th, height: 190 });
  const fineBars = iriBarsSvg(a.fineSegments, project.thresholds, { theme: th, height: 170 });
  const sectionBars = iriBarsSvg(a.sections, project.thresholds, { theme: th, height: 150 });
  const histogram = iriHistogramSvg(a.sections.map((s) => s.iri), project.thresholds, { theme: th, height: 180 });
  const vehicle = vehicleDiagramSvg(b.mount ?? DEFAULT_MOUNT, { theme: th });

  // Peta lokasi statik ruas (gambar peta asli, pusat = titik tengah rute).
  const mid = routePts.length ? routePts[Math.floor(routePts.length / 2)] : null;
  const routeMapImg = mid
    ? `<a href="${osmLink(mid.lat, mid.lon, 15)}"><img class="mapimg" src="${staticMapUrl(mid.lat, mid.lon, { zoom: 14, w: 420, h: 260 })}" alt="peta ruas" onerror="this.style.display='none'"/></a>`
    : "";

  // Laporan per kilometer. Bila ada nilai acuan pada kilometer yang sama,
  // sandingkan langsung + selisihnya — itu bukti mutu yang dicari pemeriksa.
  const kmBins = perKmBins(a, project.thresholds, off);
  const refByKm = new Map((project.referenceIri ?? []).map((r) => [r.km, r.iri]));
  const hasRef = kmBins.some((k) => refByKm.has(k.km));
  const perKmRows = kmBins
    .map((k) => {
      const ref = refByKm.get(k.km);
      const refCells = !hasRef
        ? ""
        : ref == null
          ? `<td class="n">–</td><td class="n">–</td>`
          : `<td class="n">${ref.toFixed(2)}</td><td class="n">${k.iri - ref >= 0 ? "+" : ""}${(((k.iri - ref) / ref) * 100).toFixed(0)}%</td>`;
      return `<tr><td class="n">KM ${k.km}–${k.km + 1}</td><td class="n" style="color:${CONDITION_HEX[k.condition]};font-weight:600">${k.iri.toFixed(2)}</td>${refCells}<td>${CONDITION_LABEL[k.condition]} · ${iriGrade5(k.iri).en}</td><td class="n">${(k.lengthM / 1000).toFixed(2)}</td><td>${k.lengthM >= 950 ? "penuh" : "sebagian"}</td></tr>`;
    })
    .join("");
  const refHead = hasRef ? `<th class="n">IRI acuan</th><th class="n">Selisih</th>` : "";
  const perKmSection = kmBins.length
    ? `<h2>Laporan per kilometer</h2>
      <p class="note">Nomor kilometer mengikuti STA awal ruas (${formatStationing(off)}), sehingga sebaris dengan
      lembar IRI pengelola jalan. Baris bertanda <b>sebagian</b> belum terekam satu kilometer penuh — jangan
      dibandingkan langsung dengan nilai acuan per kilometer.${hasRef ? " Kolom acuan berisi nilai alat pembanding yang dipakai mencocokkan koefisien K." : ""}</p>
      <table><thead><tr><th>Segmen</th><th class="n">IRI m/km</th>${refHead}<th>Kondisi (lokal · int'l)</th><th class="n">Panjang km</th><th>Cakupan</th></tr></thead><tbody>${perKmRows}</tbody></table>`
    : "";

  const distRows = COND_ORDER.map(
    (k) =>
      `<div class="qrow"><span class="sw" style="background:${CONDITION_HEX[k]}"></span>${CONDITION_LABEL[k]}<b>${a.distribution[k].count}</b><span class="muted">${a.distribution[k].percent.toFixed(1)}%</span></div>`,
  ).join("");

  const sectionTable = a.sections
    .map(
      (s) =>
        `<tr><td>${formatStationing(s.startM + off)}</td><td>${formatStationing(s.endM + off)}</td><td class="n" style="color:${CONDITION_HEX[s.condition]};font-weight:600">${s.iri.toFixed(2)}</td><td>${CONDITION_LABEL[s.condition]}</td><td class="n">${s.sumAbsDevMm.toFixed(1)}</td><td class="n">${s.peakDevMm.toFixed(1)}</td><td class="n">${s.meanSpeedKmh.toFixed(0)}</td></tr>`,
    )
    .join("");

  const routeLL = b.track.map((p) => ({ lat: p.latitude, lon: p.longitude }));
  const concerns = a.concerns
    .map((c) => {
      const photo = concernPhotos[`${c.rank}`];
      const midKm = ((c.startM + c.endM) / 2 / 1000).toFixed(2);
      const coord = c.midLat != null && c.midLon != null ? `${c.midLat.toFixed(5)}, ${c.midLon.toFixed(5)}` : "";
      const thumb = c.midLat != null && c.midLon != null && routeLL.length > 1
        ? locationThumbSvg(routeLL, { lat: c.midLat, lon: c.midLon }, { theme: th, height: 150 })
        : "";
      return `<div class="concern">
        <div class="chead">#${c.rank} <b style="color:${CONDITION_HEX[c.condition]}">IRI ${c.iri.toFixed(2)} m/km</b>
          <span class="muted">KM ${midKm} dari start · STA ${formatStationing(c.startM + off)}–${formatStationing(c.endM + off)} · ${c.meanSpeedKmh.toFixed(0)} km/j · ${CONDITION_LABEL[c.condition]}</span></div>
        <div class="cmeta">Ʃ|Δ|: <b>${c.sumAbsDevMm.toFixed(1)} mm</b> &nbsp; Peak: <b>${c.peakDevMm.toFixed(1)} mm</b>${coord ? ` &nbsp; <span class="muted">${coord}</span>` : ""}</div>
        <div class="cbody">
          ${photo ? `<img class="cphoto" src="${photo}" alt="foto lubang #${c.rank}"/>` : thumb ? `<div class="cphoto">${thumb}</div>` : `<div class="cphoto noimg">tanpa foto</div>`}
          <div class="cprofile">${miniProfileSvg(c.profileSliceMm, { theme: th })}</div>
        </div>
      </div>`;
    })
    .join("");

  // Kelompokkan foto kilometer jadi pasangan AWAL–AKHIR per kilometer.
  const kmGroups = new Map<string, { awal?: typeof kmPhotos[number]; akhir?: typeof kmPhotos[number] }>();
  for (const p of kmPhotos) {
    const key = String(Math.floor(Number(p.km)));
    const g = kmGroups.get(key) ?? {};
    if (p.label === "akhir") g.akhir = p;
    else g.awal = p;
    kmGroups.set(key, g);
  }
  const cellOf = (p: typeof kmPhotos[number] | undefined, tag: string) =>
    p
      ? `<figure><img src="${p.uri}" alt="${tag} km ${p.km}"/><figcaption>${tag.toUpperCase()} · KM ${p.km} · STA ${p.sta}</figcaption></figure>`
      : `<figure><div class="cphoto noimg">${tag} tidak terekam</div></figure>`;
  const kmGallery = kmGroups.size
    ? `<h2>Foto per kilometer — awal &amp; akhir tiap KM (${kmPhotos.length} foto)</h2>
       ${[...kmGroups.entries()]
         .sort((x, y) => Number(x[0]) - Number(y[0]))
         .map(([km, g]) => `<div class="kmpair"><h4>Kilometer ${km}</h4>${cellOf(g.awal, "awal")}${cellOf(g.akhir, "akhir")}</div>`)
         .join("")}`
    : "";

  return `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Laporan IRI — ${esc(project.roadName)} — Jalur ${b.meta.arah} Lajur ${b.meta.lajur}</title>
<style>
:root{--ink:#0f171b;--muted:#6b7a81;--line:#e1e5e7;--bg:#fff;--panel:#f6f8f9}
*{box-sizing:border-box}
body{font:14px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:var(--ink);margin:0;background:var(--bg)}
.wrap{max-width:60rem;margin:0 auto;padding:2rem 1.4rem}
h1{font-size:1.5rem;margin:0 0 .2rem}h2{font-size:1.05rem;margin:1.8rem 0 .7rem;padding-bottom:.3rem;border-bottom:2px solid var(--line)}
.sub{color:var(--muted);margin:0 0 1.2rem}
.note{color:var(--muted);font-size:.8rem;margin:.1rem 0 .7rem;line-height:1.5}
.plate{display:inline-block;border:1px solid var(--line);border-radius:5px;padding:.25rem .5rem;font:600 .68rem/1 monospace;letter-spacing:.14em;text-transform:uppercase;color:var(--muted)}
.kpi{display:grid;grid-template-columns:repeat(auto-fit,minmax(8rem,1fr));gap:.7rem;margin:1rem 0}
.kpi>div{border:1px solid var(--line);border-radius:8px;padding:.7rem .9rem;background:var(--panel)}
.kpi b{display:block;font-size:1.5rem;line-height:1.1}.kpi .u{color:var(--muted);font-size:.7rem;text-transform:uppercase;letter-spacing:.06em}
.two{display:grid;grid-template-columns:1fr 1fr;gap:1rem}
.card{border:1px solid var(--line);border-radius:8px;padding:.7rem;background:var(--bg)}
.card h3{margin:0 0 .5rem;font-size:.72rem;text-transform:uppercase;letter-spacing:.08em;color:var(--muted)}
.inputs{display:grid;grid-template-columns:1fr 1fr;gap:.3rem 1.2rem;font-size:.9rem}
.inputs .k{color:var(--muted)}
.qrow{display:flex;align-items:center;gap:.5rem;font-size:.9rem;padding:.15rem 0}.qrow b{margin-left:auto}.qrow .muted{color:var(--muted);width:3rem;text-align:right}
.sw{width:11px;height:11px;border-radius:2px;display:inline-block}
table{border-collapse:collapse;width:100%;font-size:12.5px}th,td{border:1px solid var(--line);padding:5px 9px;text-align:left}th{background:var(--panel)}
.n{text-align:right;font-variant-numeric:tabular-nums}
.muted{color:var(--muted)}
.concern{border:1px solid var(--line);border-radius:8px;padding:.7rem;margin:.7rem 0;break-inside:avoid}
.chead{font-size:.95rem}.cmeta{color:#d23b2e;font-size:.85rem;margin:.2rem 0 .5rem}
.cbody{display:grid;grid-template-columns:1fr 1fr;gap:.7rem;align-items:center}
.cbody3{display:grid;grid-template-columns:1fr 1fr 1fr;gap:.7rem;align-items:start}
.cell{margin:0}.cell figcaption{font:600 .66rem/1.4 monospace;color:var(--muted);margin-bottom:.25rem;text-transform:uppercase;letter-spacing:.05em}
.concern.urgent{border-color:#ec008c;box-shadow:0 0 0 2px #ec008c22}
.cphoto{width:100%;border-radius:6px;max-height:230px;object-fit:cover}
.mapimg{width:100%;border-radius:6px;display:block;border:1px solid var(--line)}
.legend{display:flex;flex-wrap:wrap;gap:.6rem;font-size:.74rem;color:var(--muted);margin-top:.5rem}
.legend span{display:inline-flex;align-items:center;gap:.3rem}.legend i{width:12px;height:12px;border-radius:3px;display:inline-block}
.fml{font-family:ui-monospace,monospace;font-size:13px;background:var(--panel);border:1px solid var(--line);border-radius:6px;padding:.5rem .7rem;overflow-x:auto;line-height:1.7}
.cphoto.noimg{display:grid;place-items:center;background:var(--panel);color:var(--muted);height:120px}
.kmgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(9rem,1fr));gap:.6rem}
.kmgrid figure{margin:0}.kmgrid img{width:100%;border-radius:6px;display:block}.kmgrid figcaption{font:600 .7rem/1.4 monospace;color:var(--muted);margin-top:.2rem}
.foot{margin-top:2rem;padding-top:1rem;border-top:1px solid var(--line);color:var(--muted);font-size:.78rem}
@media print{.wrap{max-width:none}.concern{break-inside:avoid}}
@media (max-width:640px){.two,.cbody,.cbody3{grid-template-columns:1fr}}

/* ---- poles keterbacaan & hasil cetak PDF ---- */
body{font-size:14.5px;counter-reset:sec}
.wrap{max-width:62rem}
h2{margin:2.1rem 0 .8rem;font-size:1.1rem;display:flex;align-items:center;gap:.55rem;border-bottom:2px solid var(--line);padding-bottom:.35rem}
h2::before{content:counter(sec);counter-increment:sec;background:var(--ink);color:#fff;font:700 .7rem/1 monospace;min-width:1.45rem;height:1.45rem;display:inline-grid;place-items:center;border-radius:5px;flex:none}
table{margin-top:.2rem}
table tbody tr:nth-child(odd){background:#fafbfc}
th,td{padding:6px 10px}
thead th{position:relative;font-size:.72rem;text-transform:uppercase;letter-spacing:.05em;color:var(--muted)}
.kpi>div{display:flex;flex-direction:column;justify-content:center;min-height:4.6rem}
.kmpair{display:grid;grid-template-columns:1fr 1fr;gap:.5rem;border:1px solid var(--line);border-radius:8px;padding:.6rem;margin:.6rem 0;break-inside:avoid}
.kmpair h4{grid-column:1/-1;margin:0 0 .2rem;font-size:.8rem;color:var(--muted);text-transform:uppercase;letter-spacing:.06em}
.kmpair figure{margin:0}.kmpair img{width:100%;border-radius:6px;display:block}
.kmpair figcaption{font:600 .68rem/1.4 monospace;color:var(--muted);margin-top:.25rem}
@media print{
  @page{margin:14mm}
  .card,.concern,figure,table,.kmpair,.cbody3{break-inside:avoid}
  h2{break-after:avoid}
  a{color:inherit;text-decoration:none}
}
</style></head><body><div class="wrap">
<span class="plate">JalanScan Pro</span>
<h1>Laporan IRI — ${esc(project.roadName)}</h1>
<p class="sub">Jalur ${b.meta.arah} · Lajur ${b.meta.lajur} · ${dateStamp(b.meta.startedAt)}${project.notes ? " · " + esc(project.notes) : ""} · dibuat ${new Date().toLocaleString("id-ID")}</p>

<h2>Ringkasan</h2>
<div class="kpi">
  <div><span class="u">IRI ruas</span><b style="color:${iriGrade5(a.iri).color}">${a.iri.toFixed(2)}</b>m/km · ${iriGrade5(a.iri).label} (${iriGrade5(a.iri).en})</div>
  <div><span class="u">Panjang</span><b>${(a.lengthM / 1000).toFixed(2)}</b>km</div>
  <div><span class="u">Kecepatan rata</span><b>${a.meanSpeedKmh.toFixed(0)}</b>km/j</div>
  <div><span class="u">Data sah</span><b>${a.validPercent.toFixed(0)}</b>%</div>
  <div><span class="u">Naik-turun</span><b>${a.cmPerMeter.toFixed(2)}</b>cm/m</div>
  <div><span class="u">Total naik-turun</span><b>${(a.totalDeviationMm / 1000).toFixed(2)}</b>m · ${a.mPerKm.toFixed(2)} m/km</div>
  <div><span class="u">Guncangan</span><b>${b.bumps.length}</b>${a.lengthM > 0 ? `${((b.bumps.length / a.lengthM) * 1000).toFixed(1)}/km` : ""}</div>
  <div><span class="u">Foto</span><b>${b.photos.length}</b>lubang ${b.photos.filter((p) => p.kind === "anomali").length} · km ${b.photos.filter((p) => p.kind === "kilometer").length}</div>
</div>

<div class="two">
  <div class="card"><h3>Masukan & metode</h3>
    <div class="inputs">
      <span class="k">Satuan</span><span>m/km (metrik)</span>
      <span class="k">Model</span><span>Quarter-car golden car (FOH)</span>
      <span class="k">Koefisien K</span><span>${a.coefficient} (IRI mentah ${a.iriRaw.toFixed(2)})</span>
      <span class="k">Baik ≤</span><span>${project.thresholds.baik} m/km</span>
      <span class="k">Sedang ≤</span><span>${project.thresholds.sedang} m/km</span>
      <span class="k">Rusak ringan ≤</span><span>${project.thresholds.rusakRingan} m/km</span>
      <span class="k">GPS awal</span><span>${a.gpsStart ? `${a.gpsStart.lat.toFixed(5)}, ${a.gpsStart.lon.toFixed(5)}` : "-"}</span>
      <span class="k">GPS akhir</span><span>${a.gpsEnd ? `${a.gpsEnd.lat.toFixed(5)}, ${a.gpsEnd.lon.toFixed(5)}` : "-"}</span>
    </div>
  </div>
  <div class="card"><h3>Distribusi kualitas (per seksi)</h3>${distRows}</div>
</div>

<div class="two" style="margin-top:1rem">
  <div class="card"><h3>Peta rute — jejak lewat, warna per keparahan</h3>${route}
    <div class="legend">
      <span><i style="background:${CONDITION_HEX.baik}"></i>Baik</span>
      <span><i style="background:${CONDITION_HEX.sedang}"></i>Sedang</span>
      <span><i style="background:${CONDITION_HEX.rusak_ringan}"></i>Rusak ringan</span>
      <span><i style="background:${CONDITION_HEX.rusak_berat}"></i>Rusak berat</span>
      <span><i style="background:#ec008c;border-radius:50%"></i>⚠ Lubang berat (perlu pembenahan)</span>
    </div>
    ${routeMapImg ? `<div style="margin-top:.6rem"><h3 style="margin:.2rem 0 .4rem">Screenshot peta lokasi ruas</h3>${routeMapImg}</div>` : ""}</div>
  <div class="card"><h3>Deviasi profil sepanjang rute (mm)</h3>${deviation}</div>
</div>

<div class="two" style="margin-top:1rem">
  <div class="card"><h3>Pemasangan kamera pada kendaraan</h3>${vehicle}
    <p class="muted" style="margin:.4rem 0 0;font-size:.78rem">Foto lubang diambil MUNDUR sesuai kecepatan (garis pandang menyerempet ujung kap), agar lubang tertangkap sebelum ban melewatinya.</p></div>
  <div class="card"><h3>Metrik kekasaran</h3>
    <div class="inputs">
      <span class="k">IRI ruas</span><span>${a.iri.toFixed(2)} m/km (${iriGrade5(a.iri).en})</span>
      <span class="k">Naik-turun</span><span>${a.cmPerMeter.toFixed(2)} cm/m</span>
      <span class="k">Total naik-turun</span><span>${(a.totalDeviationMm / 1000).toFixed(2)} m</span>
      <span class="k">Per total km</span><span>${a.mPerKm.toFixed(2)} m/km</span>
    </div>
  </div>
</div>

<h2>IRI per segmen halus</h2>
<div class="card">${fineBars}</div>
<h2>IRI per seksi 100 m</h2>
<div class="card">${sectionBars}</div>

<h2>Distribusi statistik IRI antar-seksi</h2>
<div class="card">${histogram}
  <p class="muted" style="margin:.4rem 0 0;font-size:.78rem">Jumlah seksi 100 m pada tiap rentang IRI, diwarnai per kelas kondisi. Melihat sebaran mutu, bukan hanya rata-rata.</p></div>

${perKmSection}

<h2>Segmen perlu perhatian (top ${a.concerns.length})</h2>
${concerns}

${bumpSection}

<h2>Tabel seksi 100 m</h2>
<table><thead><tr><th>STA awal</th><th>STA akhir</th><th class="n">IRI</th><th>Kondisi</th><th class="n">Ʃ|Δ| mm</th><th class="n">Peak mm</th><th class="n">km/j</th></tr></thead><tbody>${sectionTable}</tbody></table>

${kmGallery}

<h2>Metodologi &amp; rumus</h2>
<div class="card">
  <p style="margin:0 0 .6rem">Pengukuran mengikuti definisi IRI standar (ASTM E1926 / Sayers): simulasi <b>quarter-car "golden car"</b> dijalankan pada kecepatan tetap 80 km/j dengan sampel profil tiap 0,25 m.</p>
  <div class="fml">IRI = (1 / L) · Σ | ż<sub>s</sub> − ż<sub>u</sub> | · Δt ,&nbsp;&nbsp; Δt = 0,25 m ÷ (80/3,6 m/s)</div>
  <p style="margin:.6rem 0 .3rem">Keadaan kendaraan [z<sub>s</sub>, ż<sub>s</sub>, z<sub>u</sub>, ż<sub>u</sub>] mengikuti persamaan golden car (parameter baku, tak boleh diubah):</p>
  <div class="fml">z̈<sub>s</sub> = −k₂(z<sub>s</sub>−z<sub>u</sub>) − c(ż<sub>s</sub>−ż<sub>u</sub>)<br>z̈<sub>u</sub> = [ k₂(z<sub>s</sub>−z<sub>u</sub>) + c(ż<sub>s</sub>−ż<sub>u</sub>) − k₁(z<sub>u</sub>−y) ] / μ<br>k₁=653 s⁻² · k₂=63,3 s⁻² · c=6,0 s⁻¹ · μ=0,15</div>
  <p style="margin:.6rem 0 .3rem">Profil jalan y(x) direkonstruksi dari percepatan vertikal a<sub>z</sub> (kerangka kendaraan, sesudah zeroing orientasi) dengan integrasi ganda + penapisan high-pass fasa-nol (Butterworth orde-4, 0,5 Hz) tiap tahap, lalu di-resample ke jarak 0,25 m:</p>
  <div class="fml">y(x) = ∬ a<sub>z</sub> dt²&nbsp; (tiap tahap difilter maju-mundur agar bebas hanyut)</div>
  <p style="margin:.6rem 0 .3rem">IRI yang tampil saat merekam memakai quarter-car <b>streaming</b> (diskretisasi first-order hold) atas jendela bergulir 120 m — metode yang sama dengan hasil akhir, sehingga live ≈ laporan.</p>
  <p style="margin:.6rem 0 .3rem">Keparahan guncangan dinormalkan ke kecepatan acuan agar tak bergantung gaya menyetir:</p>
  <div class="fml">a<sub>ref</sub> = a<sub>puncak</sub> · (v<sub>ref</sub> / v)<sup>β</sup> ,&nbsp; v<sub>ref</sub> = 60 km/j</div>
  <p style="margin:.6rem 0 .3rem">Kalibrasi ke alat/standar acuan memakai koefisien K (proyek ini: <b>K = ${a.coefficient}</b>):</p>
  <div class="fml">IRI<sub>lapor</sub> = IRI<sub>model</sub> × K&nbsp;&nbsp;→&nbsp;&nbsp;${a.iriRaw.toFixed(2)} × ${a.coefficient} = ${a.iri.toFixed(2)} m/km</div>
  ${calibrationProvenance(project, a)}
  <p style="margin:.6rem 0 .3rem">Metrik kekasaran tambahan (dari profil, mm): Ʃ|Δ| = Σ|y<sub>i</sub>−y<sub>i−1</sub>|; cm/m = Ʃ|Δ|(cm)/L; m/km = Ʃ|Δ|(m)/L(km).</p>
  <p class="muted" style="margin:.6rem 0 0;font-size:.78rem">Kelas internasional: &lt;2 Sangat Baik · &lt;3,5 Baik · &lt;5 Sedang · &lt;7,5 Buruk · ≥7,5 Sangat Buruk. Catatan: IRI absolut sebaiknya dikalibrasi K sekali terhadap acuan; bentuk profil &amp; lokasi sudah presisi, skala amplitudo bergantung suspensi kendaraan.</p>
</div>

<div class="foot">Dihasilkan JalanScan Pro · IRI dihitung dengan model quarter-car golden car (ASTM E1926) diskretisasi first-order hold.
Verifikasi keaslian: cocokkan SHA-256 tiap berkas dengan manifest.json, lalu verifikasi manifest.sig (Ed25519) memakai kunci publik di manifest.</div>
</div></body></html>`;
}

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => (c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : "&quot;"));
}

/* ------------------------------- pembangun ------------------------------ */

export async function buildSessionZip(
  vault: Vault,
  project: Project,
  bundle: SessionBundle,
): Promise<Blob> {
  const zip = new ZipWriter();
  const folder = sessionFolderName(bundle.meta);
  const staOffset = project.staOffsetM;

  // Foto: dekripsi, tulis ke sub-folder terpisah lubang/kilometer, dan siapkan
  // data-URI untuk disematkan di laporan HTML.
  const anomaliByDist: { distanceM: number; bumpId?: string; uri: string }[] = [];
  const kmPhotos: { sta: string; uri: string; label?: string; km: string }[] = [];
  const files: Array<{ path: string; data: Uint8Array | string }> = [];

  for (const p of bundle.photos) {
    const bytes = await getPhotoBytes(vault, p.id);
    if (!bytes) continue;
    const uri = bytesToDataUri(bytes, p.mime);
    if (p.kind === "kilometer") {
      const sta = formatStationing(p.distanceM + staOffset);
      const suffix = p.label ? `_${p.label}` : "";
      files.push({ path: `${folder}/foto/kilometer/km_${sta.replace("+", "_")}${suffix}.jpg`, data: bytes });
      kmPhotos.push({ sta, uri, label: p.label, km: (p.distanceM / 1000).toFixed(2) });
    } else {
      files.push({ path: `${folder}/foto/lubang/lubang_${p.bumpId ?? p.id}.jpg`, data: bytes });
      anomaliByDist.push({ distanceM: p.distanceM, bumpId: p.bumpId, uri });
    }
  }

  // Cocokkan tiap segmen perhatian ke foto lubang terdekat.
  const concernPhotos: Record<string, string> = {};
  for (const c of bundle.analysis.concerns) {
    const mid = (c.startM + c.endM) / 2;
    let best: { distanceM: number; uri: string } | undefined;
    let gap = Infinity;
    for (const ph of anomaliByDist) {
      const g = Math.abs(ph.distanceM - mid);
      if (g < gap) {
        gap = g;
        best = ph;
      }
    }
    if (best && gap < Math.max(60, c.endM - c.startM)) concernPhotos[`${c.rank}`] = best.uri;
  }

  files.push(
    { path: `${folder}/laporan.html`, data: reportHtml(project, bundle, concernPhotos, kmPhotos, anomaliByDist) },
    { path: `${folder}/ringkasan.json`, data: summaryJson(project, bundle) },
    { path: `${folder}/sampel_mentah.csv`, data: samplesCsv(bundle.samples, staOffset) },
    { path: `${folder}/seksi_iri.csv`, data: sectionsCsv(bundle.analysis, staOffset) },
    {
      path: `${folder}/iri_per_km.csv`,
      data: perKmCsv(bundle.analysis, bundle.meta, project.thresholds, staOffset),
    },
    { path: `${folder}/anomali.csv`, data: bumpsCsv(bundle.bumps, staOffset) },
    { path: `${folder}/foto_lokasi.csv`, data: photosCsv(bundle.photos, staOffset) },
    {
      path: `${folder}/rute.geojson`,
      data: JSON.stringify(
        toGeoJsonRoute(
          bundle.track,
          bundle.analysis.sections.map((s) => ({
            startM: s.startM, endM: s.endM, iri: s.iri,
            condition: CONDITION_LABEL[s.condition], meanSpeedKmh: s.meanSpeedKmh,
          })),
        ),
        null, 2,
      ),
    },
  );

  // Excel (biner) — dibangun lalu ditambahkan sebagai byte.
  const xlsxBytes = new Uint8Array(await buildWorkbook(project, bundle).arrayBuffer());
  files.push({ path: `${folder}/laporan.xlsx`, data: xlsxBytes });

  // Video mentah (bila direkam) — disertakan apa adanya.
  const video = await getSessionVideo(vault, bundle.meta.id).catch(() => null);
  if (video) {
    files.push({ path: `${folder}/video.${videoExt(video.mime)}`, data: video.bytes });
  }

  // Paket per peran (senkom / asset / operator) untuk distribusi tindakan.
  for (const rf of rolePackets(project, bundle, folder)) files.push(rf);

  // Manifest: sidik SHA-256 tiap berkas.
  const manifestEntries: Array<{ path: string; sha256: string; bytes: number }> = [];
  for (const file of files) {
    const bytes = typeof file.data === "string" ? new TextEncoder().encode(file.data) : file.data;
    manifestEntries.push({ path: file.path, sha256: await sha256Hex(bytes), bytes: bytes.length });
    zip.add(file.path, file.data);
  }

  const keys = await generateSigningKeys();
  const manifest = {
    aplikasi: "JalanScan Pro",
    versi_manifest: 2,
    dibuat: new Date().toISOString(),
    proyek: project.name,
    ruas: project.roadName,
    sesi: bundle.meta.id,
    algoritma_tanda_tangan: "Ed25519",
    kunci_publik: keys.publicKeyB64,
    berkas: manifestEntries,
  };
  const manifestText = JSON.stringify(manifest, null, 2);
  const signature = await signBytes(keys.privateKey, manifestText);

  zip.add(`${folder}/manifest.json`, manifestText);
  zip.add(`${folder}/manifest.sig`, signature);
  zip.add(
    `${folder}/CARA_VERIFIKASI.txt`,
    [
      "Verifikasi keaslian data",
      "=========================",
      "1. Hitung SHA-256 tiap berkas, cocokkan dengan manifest.json.",
      "2. Verifikasi manifest.sig terhadap isi manifest.json memakai kunci publik",
      "   Ed25519 (field kunci_publik di manifest.json).",
      "Cocok keduanya = data tidak berubah sejak keluar dari perangkat.",
    ].join("\n"),
  );

  return zip.finish();
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
