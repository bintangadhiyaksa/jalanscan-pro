/**
 * Laporan tingkat RUAS: satu dokumen yang merangkum seluruh sesi sebuah proyek.
 *
 * Laporan per sesi menjawab "bagaimana satu pass tadi"; yang dibutuhkan pengelola
 * jalan adalah "bagaimana ruas ini sekarang" — gabungan semua lajur, semua
 * tanggal, dalam bentuk yang sama dengan lembar IRI mereka: satu baris per
 * kilometer, satu kolom per lajur.
 *
 * Seluruh isinya dirakit dari METADATA sesi saja (SessionMeta.perKm dan kawan-
 * kawan), tanpa membuka satu pun sampel mentah — sehingga laporan ruas berpuluh
 * sesi tetap terbit seketika di ponsel.
 */

import { ZipWriter } from "./zip";
import { REPORT_CSS } from "./style";
import { classifyIri, iriGrade5, CONDITION_LABEL, type ConditionClass, type IriThresholds } from "@/lib/core/iri";
import { trendLineSvg, iriHistogramSvg, LIGHT_THEME } from "@/lib/report/charts";
import { fitCoefficient, judgeFit } from "@/lib/core/calibration";
import { signedPct, relPct } from "@/lib/fmt";
import type { Project, SessionMeta } from "@/lib/store/types";

/** IRI ruas yang dianggap gawat darurat (butuh penanganan segera), m/km. */
const URGENT_IRI = 7.5;
/** Panjang minimum agar satu kilometer disebut terekam penuh, meter. */
const FULL_KM_M = 950;

const CONDITION_HEX: Record<ConditionClass, string> = {
  baik: "#22a06b",
  sedang: "#c9911d",
  rusak_ringan: "#d2762c",
  rusak_berat: "#d23b2e",
};

export interface LaneCol {
  key: string;
  label: string;
}

export interface KmRow {
  km: number;
  /** IRI per lajur (sudah × K). */
  cells: Map<string, { iri: number; partial: boolean }>;
  /** Rata antar-lajur, sudah × K. */
  avg: number;
  /** Rata antar-lajur sebelum × K — masukan pencocokan koefisien. */
  avgRaw: number;
  /** Seluruh lajur pada kilometer ini terekam penuh? */
  full: boolean;
}

export interface ProjectMatrix {
  cols: LaneCol[];
  rows: KmRow[];
}

/**
 * Rakit matriks kilometer × lajur dari rekap per-km tiap sesi.
 *
 * Bila satu lajur direkam berulang kali (survei ulang), nilainya dirata-rata
 * TERTIMBANG PANJANG, bukan sekadar dirata-rata: pass yang hanya menempuh 200 m
 * di kilometer itu tak boleh berbobot sama dengan pass yang menempuh penuh.
 */
export function projectMatrix(sessions: readonly SessionMeta[], coefficient: number): ProjectMatrix {
  const colMap = new Map<string, string>();
  const acc = new Map<number, Map<string, { iriLen: number; len: number }>>();
  for (const s of sessions) {
    if (!s.perKm?.length) continue;
    const key = `${s.arah}-${s.lajur}`;
    colMap.set(key, `${s.arah} · ${s.lajur}`);
    for (const k of s.perKm) {
      if (k.lengthM <= 0) continue;
      const row = acc.get(k.km) ?? new Map<string, { iriLen: number; len: number }>();
      const cell = row.get(key) ?? { iriLen: 0, len: 0 };
      cell.iriLen += k.iriRaw * k.lengthM;
      cell.len += k.lengthM;
      row.set(key, cell);
      acc.set(k.km, row);
    }
  }
  const cols = [...colMap.entries()]
    .map(([key, label]) => ({ key, label }))
    .sort((a, b) => a.label.localeCompare(b.label, "id"));
  const rows: KmRow[] = [...acc.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([km, row]) => {
      const cells = new Map<string, { iri: number; partial: boolean }>();
      let sumRaw = 0;
      let n = 0;
      let full = true;
      for (const [key, c] of row) {
        const raw = c.len > 0 ? c.iriLen / c.len : 0;
        const partial = c.len < FULL_KM_M;
        cells.set(key, { iri: raw * coefficient, partial });
        if (partial) full = false;
        sumRaw += raw;
        n++;
      }
      const avgRaw = n > 0 ? sumRaw / n : 0;
      return { km, cells, avg: avgRaw * coefficient, avgRaw, full };
    });
  return { cols, rows };
}

export interface ProjectRollup {
  sessionCount: number;
  /** Jumlah kilometer jalan yang tercakup (bukan jarak tempuh total). */
  kmCovered: number;
  /** Total jarak yang direkam seluruh sesi, km. */
  kmDriven: number;
  /** IRI ruas tertimbang panjang, m/km. */
  avgIri: number;
  meanSpeedKmh: number;
  bumpCount: number;
  firstAt: number;
  lastAt: number;
  /**
   * Kilometer yang punya SETIDAKNYA SATU lajur ≥ URGENT_IRI, terparah dulu.
   * Sengaja memakai lajur terburuk, bukan rata antar-lajur: satu lajur rusak
   * berat tetap membahayakan pengguna jalan walau lajur sebelahnya mulus, dan
   * perata-rataan akan menyembunyikannya dari daftar penanganan.
   */
  urgent: { km: number; iri: number; lane: string }[];
}

export function projectRollup(sessions: readonly SessionMeta[], matrix: ProjectMatrix): ProjectRollup {
  let iriW = 0;
  let len = 0;
  let spd = 0;
  let bumps = 0;
  let first = Infinity;
  let last = 0;
  for (const s of sessions) {
    if (s.iri > 0 && s.lengthM > 0) {
      iriW += s.iri * s.lengthM;
      len += s.lengthM;
    }
    spd += s.meanSpeedKmh;
    bumps += s.bumpCount;
    first = Math.min(first, s.startedAt);
    last = Math.max(last, s.endedAt ?? s.startedAt);
  }
  const laneLabel = new Map(matrix.cols.map((c) => [c.key, c.label]));
  const urgent = matrix.rows
    .map((r) => {
      let worst = 0;
      let key = "";
      for (const [k, c] of r.cells) {
        if (c.iri > worst) {
          worst = c.iri;
          key = k;
        }
      }
      return { km: r.km, iri: worst, lane: laneLabel.get(key) ?? key };
    })
    .filter((u) => u.iri >= URGENT_IRI)
    .sort((a, b) => b.iri - a.iri);
  return {
    sessionCount: sessions.length,
    kmCovered: matrix.rows.length,
    kmDriven: len / 1000,
    avgIri: len > 0 ? iriW / len : 0,
    meanSpeedKmh: sessions.length > 0 ? spd / sessions.length : 0,
    bumpCount: bumps,
    firstAt: Number.isFinite(first) ? first : 0,
    lastAt: last,
    urgent,
  };
}

/** Rangkum sesi menjadi deret bulanan (terlama → terbaru) untuk grafik tren. */
export function monthlyTrend(sessions: readonly SessionMeta[]): { label: string; value: number }[] {
  const bins = new Map<string, { iriW: number; len: number; label: string }>();
  for (const s of sessions) {
    if (!(s.iri > 0 && s.lengthM > 0)) continue;
    const d = new Date(s.startedAt);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const b = bins.get(key) ?? {
      iriW: 0,
      len: 0,
      label: d.toLocaleDateString("id-ID", { month: "short", year: "2-digit" }),
    };
    b.iriW += s.iri * s.lengthM;
    b.len += s.lengthM;
    bins.set(key, b);
  }
  return [...bins.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([, b]) => ({ label: b.label, value: b.len > 0 ? b.iriW / b.len : 0 }));
}

/* --------------------------------- CSV ----------------------------------- */

function csvCell(v: unknown): string {
  const s = v == null ? "" : String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function csv(rows: unknown[][]): string {
  return rows.map((r) => r.map(csvCell).join(";")).join("\r\n") + "\r\n";
}

export function matrixCsv(matrix: ProjectMatrix, thresholds: IriThresholds): string {
  const head = ["km", "segmen", ...matrix.cols.map((c) => c.label), "rata", "kondisi", "cakupan"];
  const rows: unknown[][] = [head];
  for (const r of matrix.rows) {
    rows.push([
      r.km,
      `KM ${r.km}-${r.km + 1}`,
      ...matrix.cols.map((c) => r.cells.get(c.key)?.iri.toFixed(2) ?? ""),
      r.avg.toFixed(2),
      CONDITION_LABEL[classifyIri(r.avg, thresholds)],
      r.full ? "penuh" : "sebagian",
    ]);
  }
  return csv(rows);
}

export function sessionsCsv(sessions: readonly SessionMeta[]): string {
  const rows: unknown[][] = [
    ["tanggal", "jam", "arah", "lajur", "panjang_km", "iri_m_per_km", "kecepatan_rata_kmj", "guncangan", "foto", "data_sah_persen", "perlu_ulang"],
  ];
  for (const s of [...sessions].sort((a, b) => a.startedAt - b.startedAt)) {
    const d = new Date(s.startedAt);
    rows.push([
      d.toLocaleDateString("id-ID"),
      d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }),
      s.arah,
      s.lajur,
      (s.lengthM / 1000).toFixed(3),
      s.iri.toFixed(2),
      s.meanSpeedKmh.toFixed(1),
      s.bumpCount,
      s.photoCount,
      (100 - s.invalidPercent).toFixed(1),
      s.needsRepeat ? "ya" : "tidak",
    ]);
  }
  return csv(rows);
}

/* --------------------------------- HTML ---------------------------------- */

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

function dateRange(a: number, b: number): string {
  if (!a) return "—";
  const f = (t: number) => new Date(t).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" });
  return f(a) === f(b) ? f(a) : `${f(a)} – ${f(b)}`;
}

export function projectReportHtml(project: Project, sessions: readonly SessionMeta[]): string {
  const K = project.iriCoefficient ?? 1;
  const matrix = projectMatrix(sessions, K);
  const roll = projectRollup(sessions, matrix);
  const th = LIGHT_THEME;
  const grade = iriGrade5(roll.avgIri);

  const arahLabel = (a: string) =>
    project.origin && project.destination
      ? a === "A"
        ? `${project.origin} → ${project.destination}`
        : `${project.destination} → ${project.origin}`
      : `arah ${a}`;

  const matrixTable = matrix.rows.length
    ? `<table><thead><tr><th>Kilometer</th>${matrix.cols
        .map((c) => `<th class="n">${esc(c.label)}</th>`)
        .join("")}<th class="n">Rata</th><th>Kondisi</th></tr></thead><tbody>${matrix.rows
        .map((r) => {
          const cells = matrix.cols
            .map((c) => {
              const cell = r.cells.get(c.key);
              if (!cell) return `<td class="n muted">–</td>`;
              return `<td class="n" style="color:${CONDITION_HEX[classifyIri(cell.iri, project.thresholds)]};font-weight:600">${cell.iri.toFixed(2)}${cell.partial ? "*" : ""}</td>`;
            })
            .join("");
          const cls = classifyIri(r.avg, project.thresholds);
          return `<tr${r.avg >= URGENT_IRI ? ' class="urg"' : ""}><td class="n">KM ${r.km}–${r.km + 1}</td>${cells}<td class="n"><b>${r.avg.toFixed(2)}</b></td><td>${CONDITION_LABEL[cls]} · ${iriGrade5(r.avg).en}</td></tr>`;
        })
        .join("")}</tbody></table>
      <p class="note">Tanda <b>*</b> berarti kilometer tersebut belum terekam penuh pada lajur itu, sehingga
      nilainya belum sebanding dengan nilai acuan satu kilometer penuh. Baris bersorot merah adalah kilometer
      yang mencapai ambang gawat darurat (IRI ≥ ${URGENT_IRI} m/km).</p>`
    : `<p class="note">Belum ada sesi dengan rekap per kilometer.</p>`;

  const urgentSection = roll.urgent.length
    ? `<h2>Prioritas penanganan</h2>
       <p class="note">Kilometer yang punya setidaknya satu lajur dengan IRI ≥ ${URGENT_IRI} m/km (kelas Sangat Buruk),
       terparah lebih dulu. Yang dipakai adalah <b>lajur terburuk</b>, bukan rata antar-lajur: satu lajur rusak berat
       tetap membahayakan pengguna jalan walau lajur sebelahnya mulus.</p>
       <table><thead><tr><th>Kilometer</th><th>Lajur terburuk</th><th class="n">IRI m/km</th><th>Kelas</th></tr></thead><tbody>${roll.urgent
         .map(
           (u) =>
             `<tr class="urg"><td class="n">KM ${u.km}–${u.km + 1}</td><td>${esc(u.lane)}</td><td class="n"><b>${u.iri.toFixed(2)}</b></td><td>${iriGrade5(u.iri).en}</td></tr>`,
         )
         .join("")}</tbody></table>`
    : `<h2>Prioritas penanganan</h2><p class="note">Tidak ada lajur yang mencapai ambang gawat darurat (IRI ≥ ${URGENT_IRI} m/km) pada survei ini.</p>`;

  const trend = monthlyTrend(sessions);
  const trendSection =
    trend.length >= 2
      ? `<h2>Tren antar-waktu</h2>${trendLineSvg(trend, { theme: th, height: 190 })}
         <p class="note">IRI ruas rata-rata per bulan survei. Garis menurun berarti kondisi membaik.</p>`
      : "";

  const histogram = matrix.rows.length
    ? `<h2>Sebaran mutu antar-kilometer</h2>${iriHistogramSvg(
        matrix.rows.map((r) => r.avg),
        project.thresholds,
        { theme: th, height: 190 },
      )}`
    : "";

  const sessionRows = [...sessions]
    .sort((a, b) => b.startedAt - a.startedAt)
    .map((s) => {
      const d = new Date(s.startedAt);
      return `<tr><td>${d.toLocaleDateString("id-ID")} ${d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}</td><td>${esc(arahLabel(s.arah))}</td><td>${esc(s.lajur)}</td><td class="n">${(s.lengthM / 1000).toFixed(2)}</td><td class="n" style="color:${CONDITION_HEX[classifyIri(s.iri, project.thresholds)]};font-weight:600">${s.iri.toFixed(2)}</td><td class="n">${s.meanSpeedKmh.toFixed(0)}</td><td class="n">${s.bumpCount}</td><td class="n">${(100 - s.invalidPercent).toFixed(0)}%</td><td>${s.needsRepeat ? "perlu diulang" : "layak"}</td></tr>`;
    })
    .join("");

  // Mutu kalibrasi: dihitung ulang dari acuan tersimpan vs hasil model mentah,
  // supaya pembaca laporan bisa menilai sendiri kelayakan skalanya.
  const refs = project.referenceIri ?? [];
  let calSection: string;
  if (refs.length === 0) {
    calSection = `<h2>Kalibrasi skala</h2>
      <p class="note">Koefisien kalibrasi masih <b>K = ${K}</b> tanpa data acuan. Pola dan lokasi kekasaran
      pada laporan ini sudah sahih, tetapi skala amplitudonya belum disetarakan ke alat acuan — angka mutlaknya
      belum layak dipakai sebagai dasar kontraktual.</p>`;
  } else {
    const pts = refs
      .map((r) => {
        const row = matrix.rows.find((x) => x.km === r.km);
        return row ? { km: r.km, model: row.avgRaw, ref: r.iri } : null;
      })
      .filter((x): x is { km: number; model: number; ref: number } => x !== null);
    const fit = fitCoefficient(pts);
    // Tabel memakai K YANG TERPASANG, bukan K hasil pencocokan ulang: pembaca
    // laporan harus melihat selisih angka yang benar-benar dilaporkan aplikasi.
    // Mencampur keduanya membuat kolom nilai dan kolom selisih saling bertentangan.
    let sumAbsPct = 0;
    const table = pts.length
      ? `<table><thead><tr><th>Kilometer</th><th class="n">Acuan</th><th class="n">Aplikasi (×K)</th><th class="n">Selisih</th></tr></thead><tbody>${pts
          .slice()
          .sort((a, b) => a.km - b.km)
          .map((p) => {
            const applied = p.model * K;
            const errPct = relPct(applied, p.ref) ?? 0;
            sumAbsPct += Math.abs(errPct);
            return `<tr><td class="n">KM ${p.km}–${p.km + 1}</td><td class="n">${p.ref.toFixed(2)}</td><td class="n">${applied.toFixed(2)}</td><td class="n">${signedPct(errPct)}</td></tr>`;
          })
          .join("")}</tbody></table>
        <p class="note">Galat rata terhadap acuan dengan K terpasang: <b>${(sumAbsPct / pts.length).toFixed(1)}%</b>.</p>`
      : `<p class="note">Nilai acuan tersimpan belum beririsan dengan kilometer yang sudah disurvei, sehingga mutu kalibrasi tak dapat diperiksa dari data ini.</p>`;

    // Korelasi tak bergantung skala, jadi tetap sahih walau K terpasang berbeda
    // dari hasil pencocokan ulang. Bila keduanya berbeda jauh, katakan terus terang.
    const verdict = fit ? `<p class="note">${esc(judgeFit(fit).message)}</p>` : "";
    const drift =
      fit && K > 0 && Math.abs(fit.k - K) / K > 0.05
        ? `<p class="note">Catatan: koefisien yang terpasang (<b>${K}</b>) berbeda dari kecocokan terbaik untuk
           data acuan saat ini (<b>${fit.k.toFixed(3)}</b>). Setel ulang K di aplikasi bila titik acuan sudah
           bertambah sejak kalibrasi terakhir.</p>`
        : "";
    calSection = `<h2>Kalibrasi skala</h2>
      <p class="note">Koefisien <b>K = ${K}</b> dicocokkan dengan kuadrat terkecil melalui titik asal terhadap
      ${refs.length} kilometer acuan. Yang menentukan kelayakan alat bukan nilai K melainkan korelasinya: bila
      korelasi tinggi, urutan dan proporsi kekasaran antar-kilometer sudah benar dan K hanya menggeser skala.</p>
      ${table}${verdict}${drift}`;
  }

  return `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Laporan Ruas — ${esc(project.roadName)}</title>
<style>${REPORT_CSS}</style></head><body><div class="wrap">
<div class="plate">JalanScan Pro · laporan ruas</div>
<h1>${esc(project.name)}</h1>
<p class="sub">${esc(project.roadName)}${project.origin && project.destination ? ` · ${esc(project.origin)} ⇄ ${esc(project.destination)}` : ""}
 · ${roll.sessionCount} sesi · ${dateRange(roll.firstAt, roll.lastAt)} · dibuat ${new Date().toLocaleString("id-ID")}</p>

<div class="kpi">
  <div><span class="u">IRI ruas</span><b style="color:${CONDITION_HEX[classifyIri(roll.avgIri, project.thresholds)]}">${roll.avgIri.toFixed(2)}</b><span class="u">m/km · ${grade.en}</span></div>
  <div><span class="u">Kilometer tercakup</span><b>${roll.kmCovered}</b><span class="u">km</span></div>
  <div><span class="u">Jarak direkam</span><b>${roll.kmDriven.toFixed(1)}</b><span class="u">km total</span></div>
  <div><span class="u">Kecepatan rata</span><b>${roll.meanSpeedKmh.toFixed(0)}</b><span class="u">km/j</span></div>
  <div><span class="u">Guncangan</span><b>${roll.bumpCount}</b><span class="u">kejadian</span></div>
  <div><span class="u">Perlu penanganan</span><b style="color:${roll.urgent.length ? "#d23b2e" : "#22a06b"}">${roll.urgent.length}</b><span class="u">kilometer</span></div>
</div>

<h2>IRI per kilometer &times; lajur</h2>
<p class="note">Nomor kilometer mengikuti STA awal ruas, sehingga sebaris dengan lembar IRI pengelola jalan.
Nilai satu kilometer yang disurvei berulang dirata-rata tertimbang panjang.</p>
${matrixTable}

${urgentSection}

${histogram}

${trendSection}

${calSection}

<h2>Daftar sesi</h2>
<table><thead><tr><th>Waktu</th><th>Arah</th><th>Lajur</th><th class="n">Panjang km</th><th class="n">IRI</th><th class="n">km/j</th><th class="n">Guncangan</th><th class="n">Data sah</th><th>Status</th></tr></thead><tbody>${sessionRows}</tbody></table>

<div class="foot">Dihasilkan JalanScan Pro · IRI dihitung dengan model quarter-car golden car (ASTM E1926), diskretisasi first-order hold.
Rincian metode, foto, dan bukti tiap perjalanan ada pada laporan per sesi; berkas ini merangkum seluruhnya untuk tingkat ruas.</div>
</div></body></html>`;
}

/** ZIP laporan ruas: HTML siap cetak + dua CSV untuk diolah lebih lanjut. */
export function buildProjectZip(project: Project, sessions: readonly SessionMeta[]): Blob {
  const matrix = projectMatrix(sessions, project.iriCoefficient ?? 1);
  const folder = projectFolderName(project);
  const zip = new ZipWriter();
  zip.add(`${folder}/laporan_ruas.html`, projectReportHtml(project, sessions));
  zip.add(`${folder}/iri_per_km_lajur.csv`, matrixCsv(matrix, project.thresholds));
  zip.add(`${folder}/daftar_sesi.csv`, sessionsCsv(sessions));
  return zip.finish();
}

export function projectFolderName(project: Project): string {
  const stamp = new Date().toISOString().slice(0, 10);
  return `${project.roadName} - laporan ruas - ${stamp}`.toLowerCase().replace(/[\\/:*?"<>|]/g, "-");
}
