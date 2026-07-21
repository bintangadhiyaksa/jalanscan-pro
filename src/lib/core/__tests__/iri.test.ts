import { describe, it, expect } from "vitest";
import {
  DEFAULT_THRESHOLDS,
  GOLDEN_CAR,
  IRI_SAMPLE_SPACING,
  IRI_SIM_SPEED,
  classifyIri,
  conditionBreakdown,
  estimateIri,
  goldenCarMatrices,
  quarterCar,
  reconstructProfile,
  segmentIri,
  weightedIri,
  StreamingQuarterCar,
} from "../iri";
import { discretizeFOH, applyStateFOH } from "../matrix";

/** Profil derau merah-muda sederhana dengan amplitudo yang dapat diatur. */
function syntheticProfile(lengthM: number, amplitude: number, seed = 42): number[] {
  const n = Math.round(lengthM / IRI_SAMPLE_SPACING) + 1;
  let s = seed;
  const rand = () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff - 0.5;
  };

  const out: number[] = [];
  let walk = 0;
  for (let i = 0; i < n; i++) {
    walk = 0.94 * walk + rand();
    const x = i * IRI_SAMPLE_SPACING;
    out.push(amplitude * (walk + 0.4 * Math.sin(x / 3.1) + 0.2 * Math.sin(x / 0.9)));
  }
  return out;
}

describe("tetapan golden car", () => {
  it("memakai nilai baku definisi IRI", () => {
    expect(GOLDEN_CAR.k1).toBe(653);
    expect(GOLDEN_CAR.k2).toBe(63.3);
    expect(GOLDEN_CAR.c).toBe(6);
    expect(GOLDEN_CAR.mu).toBe(0.15);
    expect(IRI_SIM_SPEED).toBeCloseTo(22.222, 3);
    expect(IRI_SAMPLE_SPACING).toBe(0.25);
  });

  it("menghasilkan sistem yang stabil: masukan tetap mengendap ke titik tetap", () => {
    // Uji stabilitas yang bermakna: dijalankan dengan masukan konstan, suspensi
    // harus mengendap sehingga posisi terpegas dan tak-terpegas menyamai jalan
    // dan kecepatannya menuju nol. (Elemen matriks bisa besar tanpa berarti tak
    // stabil — yang menentukan adalah jari-jari spektral di dalam lingkaran satuan.)
    const { a, b } = goldenCarMatrices();
    const { ad, bd0, bd1 } = discretizeFOH(a, b, IRI_SAMPLE_SPACING / IRI_SIM_SPEED);

    let x = [0, 0, 0, 0];
    for (let i = 0; i < 4000; i++) x = applyStateFOH(ad, x, bd0, bd1, 1, 1);

    expect(x[0]).toBeCloseTo(1, 4); // posisi terpegas → tinggi jalan
    expect(x[2]).toBeCloseTo(1, 4); // posisi tak-terpegas → tinggi jalan
    expect(Math.abs(x[1])).toBeLessThan(1e-3); // kecepatan terpegas → nol
    expect(Math.abs(x[3])).toBeLessThan(1e-3); // kecepatan tak-terpegas → nol
  });

  it("mendiskretkan integrator ganda dengan masukan linear secara tepat", () => {
    // ẋ = [[0,1],[0,0]]x + [0,1]u dengan u linear naik dari 0: solusi analitik
    // kecepatan x2 = ∫u dt. Untuk u yang naik 1 per langkah, FOH harus tepat.
    const { ad, bd0, bd1 } = discretizeFOH(
      [
        [0, 1],
        [0, 0],
      ],
      [0, 1],
      1,
    );
    // Satu langkah dengan u:0→1 (linear): x2 bertambah rata-rata 0,5.
    const x = applyStateFOH(ad, [0, 0], bd0, bd1, 0, 1);
    expect(x[1]).toBeCloseTo(0.5, 10);
  });
});

describe("simulasi quarter-car", () => {
  it("jalan sempurna rata memberi IRI nol", () => {
    const flat = new Array(4001).fill(0);
    expect(quarterCar(flat).iri).toBeCloseTo(0, 10);
  });

  it("jalan menanjak lurus tetap memberi IRI mendekati nol", () => {
    // Kemiringan tetap bukan ketidakrataan; suspensi diam setelah mapan.
    const ramp = Array.from({ length: 4001 }, (_, i) => i * IRI_SAMPLE_SPACING * 0.02);
    expect(quarterCar(ramp).iri).toBeLessThan(0.2);
  });

  it("bersifat linear: amplitudo dua kali memberi IRI dua kali", () => {
    const dasar = syntheticProfile(400, 0.01);
    const ganda = dasar.map((v) => v * 2);

    const a = quarterCar(dasar).iri;
    const b = quarterCar(ganda).iri;

    expect(a).toBeGreaterThan(0);
    expect(b / a).toBeCloseTo(2, 6);
  });

  it("naik secara monoton terhadap kekasaran", () => {
    const nilai = [0.002, 0.005, 0.01, 0.02].map((amp) => quarterCar(syntheticProfile(400, amp)).iri);
    for (let i = 1; i < nilai.length; i++) {
      expect(nilai[i]).toBeGreaterThan(nilai[i - 1]);
    }
  });

  it("menempatkan jalan yang wajar di rentang nilai yang masuk akal", () => {
    // Jalan aspal terpelihara ada di sekitar 2–6 m/km.
    const iri = quarterCar(syntheticProfile(1000, 0.006)).iri;
    expect(iri).toBeGreaterThan(0.5);
    expect(iri).toBeLessThan(20);
  });

  it("melaporkan panjang yang disimulasikan dengan benar", () => {
    const r = quarterCar(syntheticProfile(500, 0.005));
    expect(r.lengthM).toBeCloseTo(500, 6);
    expect(r.rectifiedSlope).toHaveLength(Math.round(500 / IRI_SAMPLE_SPACING));
  });

  it("tidak terkejut di awal berkat penebakan keadaan awal", () => {
    // Profil miring tajam sejak sampel pertama; tanpa inisialisasi yang benar,
    // segmen pertama akan jauh lebih kasar daripada sisanya.
    const profil = Array.from({ length: 2001 }, (_, i) => i * IRI_SAMPLE_SPACING * 0.05);
    const seg = segmentIri(quarterCar(profil), 100);
    expect(seg[0].iri).toBeLessThan(1);
  });

  it("menangani profil terlalu pendek tanpa melempar galat", () => {
    expect(quarterCar([]).iri).toBe(0);
    expect(quarterCar([0.01]).iri).toBe(0);
  });
});

describe("quarter-car streaming (IRI live)", () => {
  it("konvergen ke nilai batch pada profil yang sama", () => {
    const profil = syntheticProfile(600, 0.007);
    const batch = quarterCar(profil).iri;
    // Jendela mencakup seluruh panjang agar sebanding dengan batch.
    const qc = new StreamingQuarterCar(1000);
    let live = 0;
    for (const p of profil) live = qc.push(p);
    // Metode sama; hanya beda tebakan keadaan awal → toleransi longgar.
    expect(live).toBeGreaterThan(batch * 0.75);
    expect(live).toBeLessThan(batch * 1.25);
  });

  it("jalan mulus mendekati nol", () => {
    const qc = new StreamingQuarterCar(200);
    let live = 0;
    for (let i = 0; i < 800; i++) live = qc.push(0);
    expect(live).toBeCloseTo(0, 6);
  });

  it("jalan lebih kasar memberi IRI lebih tinggi", () => {
    const halus = new StreamingQuarterCar(1000);
    const kasar = new StreamingQuarterCar(1000);
    let ih = 0, ik = 0;
    for (const p of syntheticProfile(500, 0.004)) ih = halus.push(p);
    for (const p of syntheticProfile(500, 0.012)) ik = kasar.push(p);
    expect(ik).toBeGreaterThan(ih);
  });

  it("reset mengosongkan keadaan", () => {
    const qc = new StreamingQuarterCar(100);
    for (const p of syntheticProfile(200, 0.01)) qc.push(p);
    qc.reset();
    expect(qc.push(0)).toBe(0);
  });
});

describe("agregasi segmen", () => {
  const hasil = quarterCar(syntheticProfile(1000, 0.008));

  it("memecah menjadi segmen 100 meter", () => {
    const seg = segmentIri(hasil, 100);
    expect(seg).toHaveLength(10);
    expect(seg[0].startM).toBe(0);
    expect(seg[0].endM).toBe(100);
    expect(seg[9].endM).toBe(1000);
  });

  it("IRI ruas tertimbang panjang, bukan rata-rata biasa", () => {
    const seg = [
      { startM: 0, endM: 900, iri: 2, condition: "baik" as const, samples: 3600 },
      { startM: 900, endM: 1000, iri: 12, condition: "rusak_berat" as const, samples: 400 },
    ];
    // Tertimbang: (2×900 + 12×100)/1000 = 3,0. Rata-rata biasa keliru memberi 7,0.
    expect(weightedIri(seg)).toBeCloseTo(3, 10);
  });

  it("segmen terakhir yang lebih pendek tidak diberi bobot penuh", () => {
    const seg = [
      { startM: 0, endM: 100, iri: 2, condition: "baik" as const, samples: 400 },
      { startM: 100, endM: 110, iri: 22, condition: "rusak_berat" as const, samples: 40 },
    ];
    expect(weightedIri(seg)).toBeCloseTo((2 * 100 + 22 * 10) / 110, 10);
  });

  it("sebaran kondisi berjumlah seratus persen", () => {
    const sebaran = conditionBreakdown(segmentIri(hasil, 100));
    const total = Object.values(sebaran).reduce((s, v) => s + v.percent, 0);
    expect(total).toBeCloseTo(100, 6);
  });

  it("menolak segmen yang lebih pendek dari jarak antar-sampel", () => {
    expect(() => segmentIri(hasil, 0.1)).toThrow(/lebih pendek/);
  });
});

describe("kelas kondisi", () => {
  it("mengikuti ambang Bina Marga", () => {
    expect(classifyIri(3.9)).toBe("baik");
    expect(classifyIri(4)).toBe("sedang");
    expect(classifyIri(7.9)).toBe("sedang");
    expect(classifyIri(8)).toBe("rusak_ringan");
    expect(classifyIri(11.9)).toBe("rusak_ringan");
    expect(classifyIri(12)).toBe("rusak_berat");
  });

  it("menghormati ambang khusus proyek", () => {
    const ketat = { baik: 2, sedang: 3, rusakRingan: 4 };
    expect(classifyIri(2.5, ketat)).toBe("sedang");
    expect(classifyIri(2.5, DEFAULT_THRESHOLDS)).toBe("baik");
  });
});

describe("eIRI langsung", () => {
  it("naik seiring RMS percepatan", () => {
    expect(estimateIri(0.15, 60)).toBeGreaterThan(estimateIri(0.05, 60));
  });

  it("dinormalkan terhadap kecepatan, sehingga guncangan sama pada laju berbeda setara", () => {
    // Pada 120 km/jam percepatan terukur kira-kira dua kali lipat untuk jalan
    // yang sama; sesudah normalisasi hasilnya harus kembali sepadan.
    expect(estimateIri(0.2, 120)).toBeCloseTo(estimateIri(0.1, 60), 6);
  });

  it("tidak pernah negatif walau jalan sangat mulus", () => {
    expect(estimateIri(0, 60)).toBe(0);
    expect(estimateIri(0.001, 60)).toBe(0);
  });
});

describe("rekonstruksi profil", () => {
  it("mengembalikan hasil kosong bila sampelnya terlalu sedikit", () => {
    expect(reconstructProfile([1, 2, 3], 60, [0, 1, 2]).profile).toHaveLength(0);
  });

  it("memulihkan bentuk gelombang dari percepatannya", () => {
    // Jalan bergelombang: elevasi z = A sin(ωt) menghasilkan percepatan −Aω² sin(ωt).
    const hz = 100;
    const n = 3000;
    const freq = 2;
    const omega = 2 * Math.PI * freq;
    const amp = 0.01;
    const speedMs = 16.667;

    const accel: number[] = [];
    const distance: number[] = [];
    for (let i = 0; i < n; i++) {
      const t = i / hz;
      accel.push(-amp * omega * omega * Math.sin(omega * t));
      distance.push(t * speedMs);
    }

    const { profile } = reconstructProfile(accel, hz, distance);
    expect(profile.length).toBeGreaterThan(100);

    // Buang tepi tempat transien penapis masih terasa, lalu bandingkan amplitudo.
    const inti = profile.slice(50, -50);
    const puncak = inti.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    expect(puncak).toBeGreaterThan(amp * 0.6);
    expect(puncak).toBeLessThan(amp * 1.5);
  });

  it("meneruskan penguatan kalibrasi secara linear", () => {
    const hz = 100;
    const accel = Array.from({ length: 2000 }, (_, i) => Math.sin((2 * Math.PI * 3 * i) / hz) * 0.5);
    const distance = Array.from({ length: 2000 }, (_, i) => (i / hz) * 16.667);

    const satu = reconstructProfile(accel, hz, distance, 1).profile;
    const dua = reconstructProfile(accel, hz, distance, 2).profile;

    const idx = Math.floor(satu.length / 2);
    expect(dua[idx] / satu[idx]).toBeCloseTo(2, 6);
  });
});
