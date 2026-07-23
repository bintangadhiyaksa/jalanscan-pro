import { describe, it, expect } from "vitest";
import { projectMatrix, projectRollup, monthlyTrend, matrixCsv, projectReportHtml, buildProjectZip } from "../project";
import { DEFAULT_THRESHOLDS } from "@/lib/core/iri";
import { DEFAULT_BUMP_THRESHOLDS } from "@/lib/core/bumps";
import { DEFAULT_SPEED_POLICY } from "@/lib/core/speed";
import type { Project, SessionMeta } from "@/lib/store/types";

const project: Project = {
  id: "prj_1",
  name: "Tol contoh",
  roadName: "lebani - bunder",
  origin: "lebani",
  destination: "bunder",
  operatorKey: "op",
  createdAt: 0,
  updatedAt: 0,
  thresholds: DEFAULT_THRESHOLDS,
  bumpThresholds: DEFAULT_BUMP_THRESHOLDS,
  speedPolicy: DEFAULT_SPEED_POLICY,
  staOffsetM: 21_000,
  iriCoefficient: 1,
};

function session(over: Partial<SessionMeta>): SessionMeta {
  return {
    id: "ses",
    projectId: "prj_1",
    operatorKey: "op",
    arah: "A",
    lajur: "l1",
    startedAt: Date.UTC(2026, 0, 15, 8),
    endedAt: Date.UTC(2026, 0, 15, 9),
    lengthM: 2000,
    iri: 4,
    meanSpeedKmh: 60,
    bumpCount: 3,
    photoCount: 2,
    invalidPercent: 5,
    needsRepeat: false,
    fixQuality: "baik",
    device: { userAgent: "t", platform: "t", sampleHz: 60, screen: { w: 390, h: 844, dpr: 3 } },
    ...over,
  };
}

describe("matriks ruas dari metadata sesi", () => {
  const sessions: SessionMeta[] = [
    session({
      id: "a",
      lajur: "l1",
      perKm: [
        { km: 21, iriRaw: 5.6, lengthM: 1000 },
        { km: 22, iriRaw: 4.9, lengthM: 1000 },
      ],
    }),
    session({
      id: "b",
      lajur: "r1",
      perKm: [{ km: 21, iriRaw: 5.0, lengthM: 400 }],
    }),
  ];

  it("membuat satu kolom per kombinasi arah×lajur dan satu baris per kilometer", () => {
    const m = projectMatrix(sessions, 1);
    expect(m.cols.map((c) => c.label)).toEqual(["A · l1", "A · r1"]);
    expect(m.rows.map((r) => r.km)).toEqual([21, 22]);
    expect(m.rows[0].cells.get("A-l1")!.iri).toBeCloseTo(5.6, 6);
    expect(m.rows[1].cells.get("A-r1")).toBeUndefined(); // lajur itu tak menempuh KM 22
  });

  it("menandai kilometer yang belum terekam penuh", () => {
    const m = projectMatrix(sessions, 1);
    expect(m.rows[0].cells.get("A-l1")!.partial).toBe(false); // 1000 m
    expect(m.rows[0].cells.get("A-r1")!.partial).toBe(true); // 400 m
    expect(m.rows[0].full).toBe(false); // satu lajur belum penuh → baris tak penuh
    expect(m.rows[1].full).toBe(true);
  });

  it("merata-rata survei berulang pada lajur yang sama secara tertimbang panjang", () => {
    const repeated = [
      session({ id: "a", lajur: "l1", perKm: [{ km: 21, iriRaw: 6, lengthM: 900 }] }),
      session({ id: "b", lajur: "l1", perKm: [{ km: 21, iriRaw: 3, lengthM: 100 }] }),
    ];
    // Pass 100 m tak boleh berbobot sama dengan pass 900 m: (6·900 + 3·100)/1000 = 5,7
    expect(projectMatrix(repeated, 1).rows[0].cells.get("A-l1")!.iri).toBeCloseTo(5.7, 9);
  });

  it("menerapkan koefisien K pada nilai tampil tetapi menyimpan nilai mentah", () => {
    const m = projectMatrix(sessions, 2);
    expect(m.rows[0].avgRaw).toBeCloseTo((5.6 + 5.0) / 2, 9);
    expect(m.rows[0].avg).toBeCloseTo(5.6 + 5.0, 9); // rata mentah × 2
  });

  it("mengabaikan sesi tanpa rekap per kilometer", () => {
    expect(projectMatrix([session({ perKm: undefined })], 1).rows).toHaveLength(0);
  });
});

describe("rangkuman ruas", () => {
  const sessions = [
    session({ id: "a", iri: 4, lengthM: 3000, bumpCount: 5, perKm: [{ km: 21, iriRaw: 4, lengthM: 1000 }] }),
    session({ id: "b", iri: 8, lengthM: 1000, bumpCount: 2, perKm: [{ km: 22, iriRaw: 8, lengthM: 1000 }] }),
  ];

  it("menimbang IRI ruas dengan panjang, bukan rata sederhana", () => {
    const roll = projectRollup(sessions, projectMatrix(sessions, 1));
    // (4·3000 + 8·1000) / 4000 = 5, bukan (4+8)/2 = 6
    expect(roll.avgIri).toBeCloseTo(5, 9);
    expect(roll.kmDriven).toBeCloseTo(4, 9);
    expect(roll.bumpCount).toBe(7);
  });

  it("memakai lajur TERBURUK, bukan rata antar-lajur, agar lajur rusak tak tersembunyi", () => {
    // KM 21: satu lajur 9,8 (sangat buruk) dan satu lajur 3,0 (baik). Rata = 6,4
    // dan tak akan masuk daftar — padahal lajur 9,8 jelas membahayakan.
    const mixed = [
      session({ id: "a", lajur: "l1", perKm: [{ km: 21, iriRaw: 9.8, lengthM: 1000 }] }),
      session({ id: "b", lajur: "r1", perKm: [{ km: 21, iriRaw: 3.0, lengthM: 1000 }] }),
    ];
    const roll = projectRollup(mixed, projectMatrix(mixed, 1));
    expect(roll.urgent).toHaveLength(1);
    expect(roll.urgent[0].iri).toBeCloseTo(9.8, 9);
    expect(roll.urgent[0].lane).toBe("A · l1"); // lajur yang harus ditangani ikut disebut
  });

  it("mendaftar kilometer gawat darurat, terparah dulu", () => {
    const many = [
      session({ id: "a", perKm: [{ km: 21, iriRaw: 8.0, lengthM: 1000 }] }),
      session({ id: "b", lajur: "r1", perKm: [{ km: 22, iriRaw: 9.5, lengthM: 1000 }] }),
      session({ id: "c", lajur: "r2", perKm: [{ km: 23, iriRaw: 3.0, lengthM: 1000 }] }),
    ];
    const roll = projectRollup(many, projectMatrix(many, 1));
    expect(roll.urgent.map((u) => u.km)).toEqual([22, 21]); // 9,5 lalu 8,0; KM 23 tak masuk
  });
});

describe("tren bulanan", () => {
  it("mengelompokkan per bulan dan mengurut terlama → terbaru", () => {
    const t = monthlyTrend([
      session({ startedAt: Date.UTC(2026, 2, 3), iri: 3, lengthM: 1000 }),
      session({ startedAt: Date.UTC(2026, 0, 9), iri: 5, lengthM: 1000 }),
      session({ startedAt: Date.UTC(2026, 0, 20), iri: 7, lengthM: 1000 }),
    ]);
    expect(t).toHaveLength(2);
    expect(t[0].value).toBeCloseTo(6, 9); // Januari: (5+7)/2
    expect(t[1].value).toBeCloseTo(3, 9); // Maret
  });
});

describe("berkas laporan ruas", () => {
  const sessions = [
    session({ id: "a", perKm: [{ km: 21, iriRaw: 5.6, lengthM: 1000 }] }),
    session({ id: "b", lajur: "r1", perKm: [{ km: 21, iriRaw: 9.9, lengthM: 1000 }] }),
  ];

  it("CSV memuat satu kolom per lajur dan satu baris per kilometer", () => {
    const lines = matrixCsv(projectMatrix(sessions, 1), DEFAULT_THRESHOLDS).trim().split("\r\n");
    expect(lines[0]).toBe("km;segmen;A · l1;A · r1;rata;kondisi;cakupan");
    expect(lines[1]).toContain("KM 21-22");
    expect(lines[1]).toContain("5.60");
    expect(lines[1]).toContain("9.90");
  });

  it("HTML memuat nomor KM absolut, nilai tiap lajur, dan bagian prioritas", () => {
    const html = projectReportHtml(project, sessions);
    expect(html).toContain("KM 21–22");
    expect(html).toContain("Prioritas penanganan");
    expect(html).toContain("lebani - bunder");
    expect(html).toContain("9.90"); // lajur r1 gawat darurat ikut tampil
  });

  it("HTML menyatakan terus terang saat skala belum dikalibrasi", () => {
    const html = projectReportHtml(project, sessions);
    expect(html).toContain("belum disetarakan");
  });

  it("HTML menampilkan sandingan acuan bila kalibrasi sudah ada", () => {
    const calibrated: Project = { ...project, iriCoefficient: 1.2, referenceIri: [{ km: 21, iri: 7.5 }] };
    const html = projectReportHtml(calibrated, sessions);
    expect(html).toContain("Kalibrasi skala");
    expect(html).toContain("7.50"); // nilai acuan tersandingkan
  });

  it("kolom nilai dan kolom selisih pada tabel kalibrasi memakai K yang sama", () => {
    // Model KM 21 = rata dua lajur (5,6 + 9,9)/2 = 7,75 mentah. Dengan K = 2:
    // tampil 15,50 dan selisih terhadap acuan 10,00 = +55%. Bila selisih diam-diam
    // dihitung dari K hasil pencocokan ulang, angkanya tak akan cocok — persis
    // cacat yang pernah terjadi.
    const calibrated: Project = { ...project, iriCoefficient: 2, referenceIri: [{ km: 21, iri: 10 }] };
    const html = projectReportHtml(calibrated, sessions);
    const cal = html.slice(html.indexOf("Kalibrasi skala"), html.indexOf("Daftar sesi"));
    expect(cal).toContain("15.50");
    expect(cal).toContain("+55%");
  });

  it("selisih tepat nol ditulis 0%, bukan -0%", () => {
    // Acuan disetel persis sama dengan keluaran model × K.
    const exact: Project = { ...project, iriCoefficient: 1, referenceIri: [{ km: 21, iri: 7.75 }] };
    const cal = projectReportHtml(exact, sessions);
    expect(cal).toContain("0%");
    expect(cal).not.toContain("-0%");
  });

  it("memberi tahu bila K terpasang menyimpang dari kecocokan terbaik data acuan", () => {
    const stale: Project = { ...project, iriCoefficient: 3, referenceIri: [{ km: 21, iri: 8 }] };
    expect(projectReportHtml(stale, sessions)).toContain("kecocokan terbaik");
  });

  it("terbit sebagai HTML utuh tanpa nilai rusak", () => {
    const html = projectReportHtml(project, sessions);
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html.trimEnd().endsWith("</html>")).toBe(true);
    for (const rusak of ["undefined", "NaN", "[object Object]"]) expect(html).not.toContain(rusak);
  });

  it("ZIP berisi laporan dan kedua CSV", async () => {
    const blob = buildProjectZip(project, sessions);
    expect(blob.size).toBeGreaterThan(1000);
    const text = new TextDecoder().decode(new Uint8Array(await blob.arrayBuffer()));
    for (const f of ["laporan_ruas.html", "iri_per_km_lajur.csv", "daftar_sesi.csv"]) {
      expect(text).toContain(f);
    }
  });
});
