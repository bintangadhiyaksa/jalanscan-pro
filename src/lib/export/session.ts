/**
 * Pembangun berkas ekspor.
 *
 * Setiap sesi menjadi satu folder di dalam ZIP, dinamai jalur–lajur–tanggal
 * seperti diminta, berisi data mentah dan turunannya dalam bentuk yang bisa
 * dibuka Excel (CSV), dipetakan (GeoJSON), dan dibaca manusia (HTML). Sebuah
 * manifest mencatat sidik SHA-256 tiap berkas lalu ditandatangani Ed25519,
 * sehingga penerima dapat membuktikan tidak ada satu byte pun yang berubah
 * setelah data meninggalkan perangkat.
 */

import { ZipWriter } from "./zip";
import { sha256Hex, generateSigningKeys, signBytes } from "@/lib/store/crypto";
import { formatStationing, toGeoJsonRoute, type TrackPoint } from "@/lib/core/geo";
import { CONDITION_LABEL, type SegmentIri } from "@/lib/core/iri";
import { BUMP_LABEL, type BumpEvent } from "@/lib/core/bumps";
import type { Vault } from "@/lib/store/crypto";
import type { Project, SessionMeta, Sample, PhotoMeta } from "@/lib/store/types";
import type { SessionAnalysis } from "@/lib/recording/analysis";
import { getPhotoBytes } from "@/lib/store/db";

export interface SessionBundle {
  meta: SessionMeta;
  samples: Sample[];
  bumps: BumpEvent[];
  photos: PhotoMeta[];
  analysis: SessionAnalysis;
  track: TrackPoint[];
}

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

/** Nama folder satu sesi, mis. "Jalur A - Lajur 1 - 2026-07-21". */
export function sessionFolderName(meta: SessionMeta): string {
  return `Jalur ${meta.arah} - Lajur ${meta.lajur} - ${dateStamp(meta.startedAt)}`;
}

function samplesCsv(samples: Sample[], staOffset: number): string {
  const header = [
    "waktu_iso",
    "waktu_ms",
    "jarak_m",
    "sta",
    "kecepatan_kmj",
    "az_ms2",
    "roll_deg",
    "pitch_deg",
    "yaw_deg",
    "lat",
    "lon",
    "sah",
  ];
  const rows: unknown[][] = [header];
  for (const s of samples) {
    rows.push([
      iso(s.t),
      s.t,
      s.distanceM.toFixed(3),
      formatStationing(s.distanceM + staOffset),
      s.speedKmh.toFixed(2),
      s.az.toFixed(4),
      s.roll.toFixed(2),
      s.pitch.toFixed(2),
      s.yaw.toFixed(2),
      s.lat?.toFixed(6) ?? "",
      s.lon?.toFixed(6) ?? "",
      s.valid ? "1" : "0",
    ]);
  }
  return csv(rows);
}

function segmentsCsv(segments: SegmentIri[], staOffset: number): string {
  const rows: unknown[][] = [
    ["sta_awal", "sta_akhir", "panjang_m", "iri_m_per_km", "kondisi"],
  ];
  for (const s of segments) {
    rows.push([
      formatStationing(s.startM + staOffset),
      formatStationing(s.endM + staOffset),
      (s.endM - s.startM).toFixed(1),
      s.iri.toFixed(2),
      CONDITION_LABEL[s.condition],
    ]);
  }
  return csv(rows);
}

function bumpsCsv(bumps: BumpEvent[], staOffset: number): string {
  const rows: unknown[][] = [
    ["id", "waktu_iso", "sta", "jarak_m", "keparahan", "puncak_g", "ternormal_g", "kecepatan_kmj", "lat", "lon"],
  ];
  for (const b of bumps) {
    rows.push([
      b.id,
      iso(b.timestamp),
      formatStationing(b.distanceM + staOffset),
      b.distanceM.toFixed(1),
      BUMP_LABEL[b.severity],
      b.peakG.toFixed(3),
      b.normalizedG.toFixed(3),
      b.speedKmh.toFixed(1),
      b.latitude?.toFixed(6) ?? "",
      b.longitude?.toFixed(6) ?? "",
    ]);
  }
  return csv(rows);
}

function summaryJson(project: Project, b: SessionBundle): string {
  const a = b.analysis;
  return JSON.stringify(
    {
      proyek: { nama: project.name, ruas: project.roadName, staOffsetM: project.staOffsetM },
      sesi: {
        id: b.meta.id,
        jalur: b.meta.arah,
        lajur: b.meta.lajur,
        mulai: iso(b.meta.startedAt),
        selesai: b.meta.endedAt ? iso(b.meta.endedAt) : null,
      },
      hasil: {
        iri_m_per_km: Number(a.iri.toFixed(2)),
        kondisi: CONDITION_LABEL[a.condition],
        panjang_m: Number(a.lengthM.toFixed(1)),
        total_km: Number(a.totalKm.toFixed(3)),
        kecepatan_rata_kmj: Number(a.meanSpeedKmh.toFixed(1)),
        persen_data_sah: Number(a.validPercent.toFixed(1)),
        jumlah_guncangan: b.bumps.length,
        guncangan_per_km:
          a.lengthM > 0 ? Number(((b.bumps.length / a.lengthM) * 1000).toFixed(2)) : 0,
        jumlah_foto: b.photos.length,
      },
      sebaran_kondisi: Object.fromEntries(
        Object.entries(a.breakdown).map(([k, v]) => [
          k,
          { panjang_m: Number(v.lengthM.toFixed(1)), persen: Number(v.percent.toFixed(1)) },
        ]),
      ),
      ambang: project.thresholds,
    },
    null,
    2,
  );
}

function reportHtml(project: Project, b: SessionBundle): string {
  const a = b.analysis;
  const rows = a.segments
    .map(
      (s) =>
        `<tr><td>${formatStationing(s.startM + project.staOffsetM)}</td><td>${formatStationing(
          s.endM + project.staOffsetM,
        )}</td><td class="n">${s.iri.toFixed(2)}</td><td>${CONDITION_LABEL[s.condition]}</td></tr>`,
    )
    .join("");
  return `<!doctype html><html lang="id"><head><meta charset="utf-8">
<title>Laporan ${project.roadName} — Jalur ${b.meta.arah} Lajur ${b.meta.lajur}</title>
<style>
body{font:14px/1.5 system-ui,sans-serif;color:#111;margin:2rem;max-width:60rem}
h1{font-size:1.4rem;margin:0 0 .2rem}.sub{color:#666;margin:0 0 1.5rem}
table{border-collapse:collapse;width:100%;font-size:13px}th,td{border:1px solid #ddd;padding:6px 10px;text-align:left}
th{background:#f4f4f4}.n{text-align:right;font-variant-numeric:tabular-nums}
.kpi{display:flex;gap:1.5rem;flex-wrap:wrap;margin:1rem 0}.kpi div{border:1px solid #ddd;padding:.7rem 1rem;border-radius:6px}
.kpi b{display:block;font-size:1.6rem}.muted{color:#888;font-size:12px}
</style></head><body>
<h1>${project.roadName}</h1>
<p class="sub">Jalur ${b.meta.arah} · Lajur ${b.meta.lajur} · ${dateStamp(b.meta.startedAt)}${
    project.notes ? " · " + project.notes : ""
  }</p>
<div class="kpi">
  <div><span class="muted">IRI RUAS</span><b>${a.iri.toFixed(2)}</b>m/km — ${CONDITION_LABEL[a.condition]}</div>
  <div><span class="muted">PANJANG</span><b>${(a.lengthM / 1000).toFixed(2)}</b>km</div>
  <div><span class="muted">GUNCANGAN</span><b>${b.bumps.length}</b>${
    a.lengthM > 0 ? ` (${((b.bumps.length / a.lengthM) * 1000).toFixed(1)}/km)` : ""
  }</div>
  <div><span class="muted">DATA SAH</span><b>${a.validPercent.toFixed(0)}</b>%</div>
</div>
<h2>Segmen 100 m</h2>
<table><thead><tr><th>STA awal</th><th>STA akhir</th><th class="n">IRI</th><th>Kondisi</th></tr></thead>
<tbody>${rows}</tbody></table>
<p class="muted">Dihasilkan JalanScan Pro. Verifikasi keaslian melalui manifest.json + manifest.sig.</p>
</body></html>`;
}

/**
 * Menyusun ZIP satu sesi lengkap dengan manifest bertanda tangan.
 * @param vault untuk mendekripsi bingkai foto
 */
export async function buildSessionZip(
  vault: Vault,
  project: Project,
  bundle: SessionBundle,
): Promise<Blob> {
  const zip = new ZipWriter();
  const folder = sessionFolderName(bundle.meta);
  const staOffset = project.staOffsetM;

  const files: Array<{ path: string; data: Uint8Array | string }> = [
    { path: `${folder}/ringkasan.json`, data: summaryJson(project, bundle) },
    { path: `${folder}/laporan.html`, data: reportHtml(project, bundle) },
    { path: `${folder}/sampel_mentah.csv`, data: samplesCsv(bundle.samples, staOffset) },
    { path: `${folder}/segmen_iri.csv`, data: segmentsCsv(bundle.analysis.segments, staOffset) },
    { path: `${folder}/guncangan.csv`, data: bumpsCsv(bundle.bumps, staOffset) },
    {
      path: `${folder}/rute.geojson`,
      data: JSON.stringify(
        toGeoJsonRoute(
          bundle.track,
          bundle.analysis.segments.map((s) => ({
            startM: s.startM,
            endM: s.endM,
            iri: s.iri,
            condition: CONDITION_LABEL[s.condition],
            meanSpeedKmh: bundle.analysis.meanSpeedKmh,
          })),
        ),
        null,
        2,
      ),
    },
  ];

  // Foto: dekripsi tiap bingkai lalu tulis ke sub-folder.
  for (const p of bundle.photos) {
    const bytes = await getPhotoBytes(vault, p.id);
    if (!bytes) continue;
    const label =
      p.kind === "kilometer"
        ? `km_${formatStationing(p.distanceM + staOffset).replace("+", "_")}`
        : `anomali_${p.bumpId ?? p.id}`;
    files.push({ path: `${folder}/foto/${label}.jpg`, data: bytes });
  }

  // Manifest: sidik SHA-256 tiap berkas.
  const manifestEntries: Array<{ path: string; sha256: string; bytes: number }> = [];
  for (const f of files) {
    const bytes = typeof f.data === "string" ? new TextEncoder().encode(f.data) : f.data;
    manifestEntries.push({
      path: f.path,
      sha256: await sha256Hex(bytes),
      bytes: bytes.length,
    });
    zip.add(f.path, f.data);
  }

  const keys = await generateSigningKeys();
  const manifest = {
    aplikasi: "JalanScan Pro",
    versi_manifest: 1,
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
      "1. Hitung SHA-256 tiap berkas, cocokkan dengan nilai di manifest.json.",
      "2. Verifikasi manifest.sig terhadap isi manifest.json memakai kunci publik",
      "   Ed25519 yang tercantum di manifest.json (field kunci_publik).",
      "Bila keduanya cocok, data tidak berubah sejak keluar dari perangkat.",
      "",
      "Catatan: tanda tangan membuktikan INTEGRITAS (data utuh), belum menautkan",
      "ke identitas tepercaya — penambatan kunci ke operator adalah langkah lanjutan.",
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
