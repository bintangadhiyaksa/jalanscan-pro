import { describe, it, expect } from "vitest";
import {
  BumpDetector,
  DEFAULT_BUMP_THRESHOLDS,
  bumpDensity,
  classifyBump,
  estimateDisplacementMm,
  normalizePeak,
  type BumpEvent,
  type DetectorSample,
} from "../bumps";
import { GRAVITY } from "../orientation";

/**
 * Membangkitkan aliran sampel dengan guncangan tersuntik pada waktu tertentu.
 * Guncangan dimodelkan sebagai getaran teredam, sebagaimana tanggapan suspensi
 * sesungguhnya terhadap lubang.
 */
function stream(opts: {
  sampleHz: number;
  seconds: number;
  speedKmh: number;
  bumps: Array<{ atS: number; peakG: number }>;
}): DetectorSample[] {
  const { sampleHz, seconds, speedKmh, bumps } = opts;
  const n = Math.round(sampleHz * seconds);
  const t0 = 1_700_000_000_000;
  const out: DetectorSample[] = [];

  for (let i = 0; i < n; i++) {
    const t = i / sampleHz;
    let a = Math.sin(2 * Math.PI * 12 * t) * 0.02 * GRAVITY; // getaran mesin latar

    for (const b of bumps) {
      const dt = t - b.atS;
      if (dt >= 0 && dt < 0.5) {
        a += b.peakG * GRAVITY * Math.exp(-dt * 14) * Math.sin(2 * Math.PI * 9 * dt);
      }
    }

    out.push({
      timestamp: t0 + t * 1000,
      accelZ: a,
      speedKmh,
      distanceM: (speedKmh / 3.6) * t,
    });
  }
  return out;
}

function runDetector(samples: DetectorSample[], sampleHz: number, beta = 1): BumpEvent[] {
  const d = new BumpDetector({ sampleHz, beta });
  const events: BumpEvent[] = [];
  for (const s of samples) {
    const e = d.push(s);
    if (e) events.push(e);
  }
  return events;
}

describe("normalisasi kecepatan", () => {
  it("tidak mengubah apa pun pada kecepatan acuan", () => {
    expect(normalizePeak(0.5, 60)).toBeCloseTo(0.5, 10);
  });

  it("mengecilkan puncak yang terukur saat melaju cepat", () => {
    expect(normalizePeak(1.0, 120)).toBeCloseTo(0.5, 10);
  });

  it("membesarkan puncak yang terukur saat melaju pelan", () => {
    expect(normalizePeak(0.25, 30)).toBeCloseTo(0.5, 10);
  });

  it("menyamakan lubang yang sama pada dua kecepatan berbeda", () => {
    // Lubang yang sama menghasilkan puncak kira-kira sebanding kecepatan.
    const pelan = normalizePeak(0.3, 40);
    const cepat = normalizePeak(0.6, 80);
    expect(pelan).toBeCloseTo(cepat, 6);
  });

  it("tidak meledak pada kecepatan mendekati nol", () => {
    expect(Number.isFinite(normalizePeak(0.5, 0))).toBe(true);
    expect(normalizePeak(0.5, 0)).toBe(normalizePeak(0.5, 5));
  });

  it("menghormati eksponen hasil kalibrasi", () => {
    expect(normalizePeak(1, 120, 2)).toBeCloseTo(0.25, 10);
  });
});

describe("penetapan kelas", () => {
  it("mengikuti ambang baku", () => {
    expect(classifyBump(0.19)).toBeNull();
    expect(classifyBump(0.2)).toBe("ringan");
    expect(classifyBump(0.34)).toBe("ringan");
    expect(classifyBump(0.35)).toBe("sedang");
    expect(classifyBump(0.59)).toBe("sedang");
    expect(classifyBump(0.6)).toBe("berat");
    expect(classifyBump(2.5)).toBe("berat");
  });

  it("menghormati ambang khusus proyek", () => {
    const peka = { ringan: 0.1, sedang: 0.15, berat: 0.25 };
    expect(classifyBump(0.12, peka)).toBe("ringan");
    expect(classifyBump(0.12, DEFAULT_BUMP_THRESHOLDS)).toBeNull();
  });
});

describe("pendeteksi berjalan", () => {
  const hz = 100;

  it("tidak menemukan apa pun pada jalan mulus", () => {
    expect(runDetector(stream({ sampleHz: hz, seconds: 20, speedKmh: 60, bumps: [] }), hz)).toHaveLength(0);
  });

  it("menemukan satu guncangan tunggal", () => {
    // Amplitudo suntik lebih besar dari ambang karena bandpass meredam sebagian
    // puncak getaran teredam sebelum sampai ke pembanding ambang.
    const s = stream({ sampleHz: hz, seconds: 10, speedKmh: 60, bumps: [{ atS: 4, peakG: 1.5 }] });
    const events = runDetector(s, hz);

    expect(events).toHaveLength(1);
    expect(events[0].severity).toBe("berat");
    expect(events[0].normalizedG).toBeGreaterThan(0.6);
  });

  it("tidak memecah satu lubang menjadi banyak kejadian", () => {
    // Getaran teredam punya beberapa puncak susulan; jeda tahan-ulang
    // memastikan hanya satu kejadian yang tercatat.
    const s = stream({ sampleHz: hz, seconds: 10, speedKmh: 60, bumps: [{ atS: 4, peakG: 1.2 }] });
    expect(runDetector(s, hz)).toHaveLength(1);
  });

  it("memisahkan lubang yang berjauhan", () => {
    const s = stream({
      sampleHz: hz,
      seconds: 20,
      speedKmh: 60,
      bumps: [
        { atS: 3, peakG: 0.8 },
        { atS: 9, peakG: 0.8 },
        { atS: 15, peakG: 0.8 },
      ],
    });
    expect(runDetector(s, hz)).toHaveLength(3);
  });

  it("mencatat jarak dan waktu kejadian mendekati letak sebenarnya", () => {
    const s = stream({ sampleHz: hz, seconds: 12, speedKmh: 60, bumps: [{ atS: 6, peakG: 0.9 }] });
    const [e] = runDetector(s, hz);

    const t0 = s[0].timestamp;
    const detikKejadian = (e.timestamp - t0) / 1000;
    expect(detikKejadian).toBeGreaterThan(5.9);
    expect(detikKejadian).toBeLessThan(6.4);
    expect(e.distanceM).toBeCloseTo((60 / 3.6) * detikKejadian, 1);
  });

  it("memberi kelas lebih tinggi pada guncangan lebih keras", () => {
    const ringan = runDetector(
      stream({ sampleHz: hz, seconds: 8, speedKmh: 60, bumps: [{ atS: 3, peakG: 0.3 }] }),
      hz,
    );
    const berat = runDetector(
      stream({ sampleHz: hz, seconds: 8, speedKmh: 60, bumps: [{ atS: 3, peakG: 1.5 }] }),
      hz,
    );
    expect(ringan[0].normalizedG).toBeLessThan(berat[0].normalizedG);
    expect(berat[0].severity).toBe("berat");
  });

  it("menomori kejadian secara berurutan", () => {
    const s = stream({
      sampleHz: hz,
      seconds: 16,
      speedKmh: 60,
      bumps: [
        { atS: 3, peakG: 0.9 },
        { atS: 8, peakG: 0.9 },
      ],
    });
    const events = runDetector(s, hz);
    expect(events[0].id).toBe("BUMP-0001");
    expect(events[1].id).toBe("BUMP-0002");
  });

  it("bekerja pada 60 Hz, laju yang sesungguhnya tersedia di peramban", () => {
    const s = stream({ sampleHz: 60, seconds: 10, speedKmh: 60, bumps: [{ atS: 4, peakG: 1.0 }] });
    expect(runDetector(s, 60)).toHaveLength(1);
  });

  it("bersih kembali setelah direset", () => {
    const d = new BumpDetector({ sampleHz: hz });
    const s = stream({ sampleHz: hz, seconds: 8, speedKmh: 60, bumps: [{ atS: 3, peakG: 1 }] });
    for (const x of s) d.push(x);
    d.reset();

    let found = 0;
    for (const x of stream({ sampleHz: hz, seconds: 4, speedKmh: 60, bumps: [] })) {
      if (d.push(x)) found++;
    }
    expect(found).toBe(0);
  });
});

describe("perkiraan perpindahan", () => {
  const hz = 100;

  it("mengembalikan nol untuk jendela terlalu pendek", () => {
    expect(estimateDisplacementMm([1, 2, 3], hz)).toBe(0);
  });

  it("naik seiring keparahan guncangan", () => {
    const buat = (amp: number) =>
      Array.from({ length: 200 }, (_, i) => {
        const t = i / hz;
        return amp * GRAVITY * Math.exp(-Math.abs(t - 1) * 8) * Math.sin(2 * Math.PI * 9 * t);
      });

    const kecil = estimateDisplacementMm(buat(0.3), hz);
    const besar = estimateDisplacementMm(buat(1.2), hz);
    expect(besar).toBeGreaterThan(kecil);
    expect(kecil).toBeGreaterThan(0);
  });
});

describe("kerapatan kejadian", () => {
  const events = [
    { severity: "ringan" },
    { severity: "ringan" },
    { severity: "sedang" },
    { severity: "berat" },
  ] as BumpEvent[];

  it("dihitung per kilometer dan dipisah per tingkat", () => {
    const d = bumpDensity(events, 2000);
    expect(d.ringan).toBeCloseTo(1, 10);
    expect(d.sedang).toBeCloseTo(0.5, 10);
    expect(d.berat).toBeCloseTo(0.5, 10);
    expect(d.total).toBeCloseTo(2, 10);
  });

  it("jatuh ke cacah mentah bila panjangnya nol", () => {
    expect(bumpDensity(events, 0).total).toBe(4);
  });
});
