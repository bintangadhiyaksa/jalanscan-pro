import { describe, it, expect } from "vitest";
import { buildSessionZip } from "../session";
import { analyzeSession } from "@/lib/recording/analysis";
import { DEFAULT_THRESHOLDS } from "@/lib/core/iri";
import { DEFAULT_BUMP_THRESHOLDS } from "@/lib/core/bumps";
import { DEFAULT_SPEED_POLICY } from "@/lib/core/speed";
import { GRAVITY } from "@/lib/core/orientation";
import type { Project, SessionMeta, Sample } from "@/lib/store/types";
import type { Vault } from "@/lib/store/crypto";

/**
 * Uji rakitan berkas ekspor sesi dari hulu ke hilir. Laporan adalah barang jadi
 * yang diserahkan ke pengelola jalan; cacat perakitannya (nilai kosong, tabel
 * yang saling bertentangan) tak akan ketahuan dari uji satuan tiap fungsi.
 */

const project: Project = {
  id: "p",
  name: "Tol Krian-Gresik",
  roadName: "krian - gresik",
  origin: "krian",
  destination: "gresik",
  operatorKey: "o",
  createdAt: 0,
  updatedAt: 0,
  thresholds: DEFAULT_THRESHOLDS,
  bumpThresholds: DEFAULT_BUMP_THRESHOLDS,
  speedPolicy: DEFAULT_SPEED_POLICY,
  staOffsetM: 21_000,
  iriCoefficient: 1.4,
  // Satu acuan pada kilometer yang dilalui, satu pada kilometer yang tidak.
  referenceIri: [
    { km: 21, iri: 5.6 },
    { km: 99, iri: 4.0 },
  ],
};

function drive(seconds: number, roughness = 0.06): Sample[] {
  const out: Sample[] = [];
  let dist = 0;
  let pink = 0;
  let seed = 7;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff - 0.5;
  };
  for (let i = 0; i < seconds * 60; i++) {
    dist += 60 / 3.6 / 60;
    pink = 0.95 * pink + rand();
    out.push({
      t: 1.7e12 + (i / 60) * 1000,
      az: roughness * (pink + 0.4 * Math.sin(dist / 2.5)) * GRAVITY,
      roll: 0,
      pitch: 0,
      yaw: 90,
      speedKmh: 60,
      distanceM: dist,
      lat: -7.3 + dist * 1e-5,
      lon: 112.6 + dist * 1e-5,
      valid: true,
    });
  }
  return out;
}

/** Vault palsu: sesi tanpa foto & video tak pernah menyentuh penyimpanan. */
const vault = {} as Vault;

async function buildReport(roughness = 0.06) {
  const samples = drive(120, roughness);
  const analysis = analyzeSession(samples, project.thresholds, { coefficient: project.iriCoefficient });
  const meta: SessionMeta = {
    id: "s",
    projectId: "p",
    operatorKey: "o",
    arah: "A",
    lajur: "l1",
    startedAt: samples[0].t,
    endedAt: samples[samples.length - 1].t,
    lengthM: analysis.lengthM,
    iri: analysis.iri,
    meanSpeedKmh: 60,
    bumpCount: 0,
    photoCount: 0,
    invalidPercent: 0,
    needsRepeat: false,
    fixQuality: "baik",
    device: { userAgent: "t", platform: "t", sampleHz: 60, screen: { w: 390, h: 844, dpr: 3 } },
  };
  const blob = await buildSessionZip(vault, project, {
    meta,
    samples,
    bumps: [],
    photos: [],
    analysis,
    track: samples.map((s) => ({
      latitude: s.lat!,
      longitude: s.lon!,
      distanceM: s.distanceM,
      t: s.t,
      accuracy: 5,
      speedKmh: 60,
      fixed: true,
    })),
  });
  const text = new TextDecoder().decode(new Uint8Array(await blob.arrayBuffer()));
  const html = text.slice(text.indexOf("<!doctype html>"), text.indexOf("</html>") + 7);
  return { text, html };
}

describe("perakitan ekspor sesi", () => {
  it("folder di dalam ZIP dinamai ruas, arah, lajur, tanggal — huruf kecil semua", async () => {
    const { text } = await buildReport();
    expect(text).toContain("krian - gresik - arah a - lajur l1 - ");
  });

  it("ZIP memuat seluruh berkas yang dijanjikan", async () => {
    const { text } = await buildReport();
    for (const f of [
      "laporan.html",
      "laporan.xlsx",
      "iri_per_km.csv",
      "seksi_iri.csv",
      "sampel_mentah.csv",
      "rute.geojson",
      "manifest.json",
    ]) {
      expect(text).toContain(f);
    }
  });

  it("HTML terbit utuh tanpa nilai rusak", async () => {
    const { html } = await buildReport();
    expect(html).toContain("Laporan per kilometer");
    for (const rusak of ["NaN", "undefined", "[object Object]"]) expect(html).not.toContain(rusak);
  });

  it("menomori kilometer menurut STA awal ruas", async () => {
    const { html } = await buildReport();
    expect(html).toContain("21+000");
    expect(html).toContain("KM 21–22"); // bukan KM 0–1 meski survei mulai dari nol meter
  });

  it("tabel per-kilometer dan tabel kalibrasi melaporkan selisih yang sama", async () => {
    const { html } = await buildReport();
    const cut = (from: string, len: number) => html.slice(html.indexOf(from), html.indexOf(from) + len);
    const pct = (s: string) => s.match(/[+-]?\d+%/g) ?? [];
    const perKm = pct(cut("Laporan per kilometer", 1500))[0];
    const cal = pct(cut("K dicocokkan", 1500))[0];
    expect(perKm).toBeTruthy();
    // Keduanya menyandingkan KM 21 dengan acuan yang sama, jadi angkanya wajib sama.
    expect(cal).toBe(perKm);
  });

  it("menyatakan apa adanya kilometer acuan yang tak dilalui sesi ini", async () => {
    const { html } = await buildReport();
    expect(html).toContain("tak dilalui sesi ini");
  });

  it("perintah kerja peran memakai kilometer absolut, sebaris dengan STA-nya", async () => {
    // Jalan sengaja dibuat kasar agar ada kerusakan yang masuk perintah kerja.
    const { text } = await buildReport(0.3);
    expect(text).toContain("peran/asset_perbaikan.csv");
    // Kolom KM pada perintah kerja tak boleh dihitung dari titik mulai: kru
    // lapangan membaca KM bersebelahan dengan STA, dan "KM 0,40 · STA 21+400"
    // akan mengirim mereka ke tempat yang salah.
    const start = text.indexOf("prioritas;km;sta;");
    expect(start).toBeGreaterThan(-1);
    const baris = text
      .slice(start, start + 4000)
      .split("\r\n")
      .filter((l) => /^(GAWAT DARURAT|\d+);/.test(l));
    expect(baris.length).toBeGreaterThan(0); // jangan lulus hanya karena tabelnya kosong
    for (const l of baris.slice(0, 5)) {
      const [, km, sta] = l.split(";");
      expect(sta).toContain("+");
      expect(Math.floor(Number(km))).toBe(Number(sta.split("+")[0]));
    }
  });
});
