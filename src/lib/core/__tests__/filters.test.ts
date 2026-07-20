import { describe, it, expect } from "vitest";
import {
  StreamingFilter,
  butterworthQs,
  designBandpass,
  designHighpass,
  designLowpass,
  filtfilt,
  integrate,
  movingAverageByBaselength,
  resampleToDistance,
} from "../filters";

/** Penguatan tunak penapis pada satu frekuensi, diukur dari sinyal uji. */
function gainAt(sections: ReturnType<typeof designLowpass>, freqHz: number, sampleHz: number): number {
  const n = Math.round(sampleHz * 8);
  const input = Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * freqHz * i) / sampleHz));
  const output = filtfilt(sections, input);

  const tail = output.slice(Math.floor(n / 2));
  const peak = tail.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  return peak;
}

describe("rancangan Butterworth", () => {
  it("faktor kualitas orde empat sesuai nilai baku", () => {
    const qs = butterworthQs(4);
    expect(qs).toHaveLength(2);
    expect(qs[0]).toBeCloseTo(0.5412, 4);
    expect(qs[1]).toBeCloseTo(1.3066, 4);
  });

  it("orde dua adalah satu tingkat dengan Q = 1/√2", () => {
    expect(butterworthQs(2)[0]).toBeCloseTo(Math.SQRT1_2, 6);
  });

  it("menolak orde ganjil", () => {
    expect(() => butterworthQs(3)).toThrow(/genap/);
    expect(() => butterworthQs(0)).toThrow();
  });

  it("menolak frekuensi potong di atas Nyquist", () => {
    expect(() => designLowpass(40, 60)).toThrow(/Nyquist/);
    expect(() => designHighpass(30, 60)).toThrow(/Nyquist/);
    expect(() => designLowpass(0, 60)).toThrow(/positif/);
  });

  it("menolak pita yang terbalik", () => {
    expect(() => designBandpass(30, 0.5, 100)).toThrow(/lebih kecil/);
  });
});

describe("tanggapan frekuensi", () => {
  const fs = 100;

  it("lowpass meloloskan di bawah potong dan meredam di atasnya", () => {
    const lp = designLowpass(10, fs, 4);
    expect(gainAt(lp, 2, fs)).toBeGreaterThan(0.95);
    expect(gainAt(lp, 30, fs)).toBeLessThan(0.1);
  });

  it("highpass membuang komponen sangat lambat", () => {
    const hp = designHighpass(0.5, fs, 4);
    expect(gainAt(hp, 5, fs)).toBeGreaterThan(0.95);
    expect(gainAt(hp, 0.1, fs)).toBeLessThan(0.1);
  });

  it("bandpass meloloskan pita kerja dan menolak kedua sisinya", () => {
    const bp = designBandpass(0.5, 30, fs, 4);
    expect(gainAt(bp, 8, fs)).toBeGreaterThan(0.9);
    expect(gainAt(bp, 0.05, fs)).toBeLessThan(0.1);
    expect(gainAt(bp, 47, fs)).toBeLessThan(0.15);
  });

  it("membuang komponen tetap, yang penting karena gravitasi sisa selalu ada", () => {
    const hp = designHighpass(0.5, fs, 4);
    const dc = new Array(2000).fill(9.81);
    const out = filtfilt(hp, dc);
    const tengah = out.slice(200, -200);
    for (const v of tengah) expect(Math.abs(v)).toBeLessThan(1e-6);
  });
});

describe("penapisan maju-mundur", () => {
  const fs = 100;

  it("tidak menggeser letak puncak", () => {
    const n = 1200;
    const input = new Array(n).fill(0);
    for (let i = 590; i < 610; i++) {
      input[i] = Math.sin(((i - 590) / 20) * Math.PI);
    }

    const out = filtfilt(designLowpass(20, fs, 4), input);

    let idx = 0;
    let best = 0;
    out.forEach((v, i) => {
      if (Math.abs(v) > best) {
        best = Math.abs(v);
        idx = i;
      }
    });

    // Satu arah akan menggeser puncak beberapa sampel; maju-mundur tidak.
    expect(Math.abs(idx - 599)).toBeLessThanOrEqual(2);
  });

  it("satu arah memang menggeser puncak — pembanding untuk uji di atas", () => {
    const n = 1200;
    const input = new Array(n).fill(0);
    for (let i = 590; i < 610; i++) input[i] = Math.sin(((i - 590) / 20) * Math.PI);

    const f = new StreamingFilter(designLowpass(20, fs, 4));
    const out = input.map((v) => f.push(v));

    let idx = 0;
    let best = 0;
    out.forEach((v, i) => {
      if (Math.abs(v) > best) {
        best = Math.abs(v);
        idx = i;
      }
    });
    expect(idx).toBeGreaterThan(600);
  });

  it("tidak menimbulkan lonjakan transien di ujung rekaman", () => {
    const fsLocal = 100;
    const input = Array.from({ length: 1500 }, (_, i) =>
      Math.sin((2 * Math.PI * 5 * i) / fsLocal) + 3,
    );
    const out = filtfilt(designHighpass(0.5, fsLocal, 4), input);

    const awal = Math.max(...out.slice(0, 40).map(Math.abs));
    const tengah = Math.max(...out.slice(700, 740).map(Math.abs));
    expect(awal).toBeLessThan(tengah * 2);
  });

  it("menangani masukan kosong dan sangat pendek", () => {
    const hp = designHighpass(0.5, 100, 4);
    expect(filtfilt(hp, [])).toEqual([]);
    expect(filtfilt(hp, [1, 2, 3])).toHaveLength(3);
  });
});

describe("penapis berjalan", () => {
  it("dapat disiapkan dari nilai tunak agar keluaran awal tidak melonjak", () => {
    const f = new StreamingFilter(designHighpass(0.5, 100, 4));
    f.primeWith(9.81);
    expect(Math.abs(f.push(9.81))).toBeLessThan(0.01);
  });

  it("kembali bersih setelah direset", () => {
    const f = new StreamingFilter(designLowpass(10, 100, 4));
    for (let i = 0; i < 500; i++) f.push(100);
    f.reset();
    expect(Math.abs(f.push(0))).toBeLessThan(1e-9);
  });
});

describe("rata-rata bergerak per panjang dasar", () => {
  it("menghaluskan lonjakan tunggal", () => {
    const p = new Array(101).fill(0);
    p[50] = 1;
    const out = movingAverageByBaselength(p, 0.25, 1.0);
    expect(out[50]).toBeLessThan(1);
    expect(out[50]).toBeGreaterThan(0);
    expect(out[49]).toBeGreaterThan(0);
  });

  it("mempertahankan nilai tetap", () => {
    const p = new Array(50).fill(0.4);
    for (const v of movingAverageByBaselength(p, 0.25, 0.25)) expect(v).toBeCloseTo(0.4, 12);
  });

  it("mengembalikan salinan bila panjang dasar lebih pendek dari jarak sampel", () => {
    const p = [1, 2, 3];
    const out = movingAverageByBaselength(p, 0.25, 0.1);
    expect(out).toEqual(p);
    expect(out).not.toBe(p);
  });
});

describe("integrasi", () => {
  it("percepatan tetap menghasilkan kecepatan linear", () => {
    const a = new Array(101).fill(2);
    const v = integrate(a, 0.1);
    expect(v[100]).toBeCloseTo(20, 6);
  });

  it("mulai dari nol", () => {
    expect(integrate([5, 5, 5], 0.1)[0]).toBe(0);
  });
});

describe("pencuplikan ulang ke kawasan jarak", () => {
  it("memetakan sinyal waktu ke jarak seragam", () => {
    const n = 200;
    const signal = Array.from({ length: n }, (_, i) => i);
    const distance = Array.from({ length: n }, (_, i) => i * 0.5); // 0,5 m per sampel

    const out = resampleToDistance(signal, distance, 0.25);
    expect(out.length).toBeGreaterThan(n);
    expect(out[0]).toBeCloseTo(0, 6);
    expect(out[2]).toBeCloseTo(1, 6); // 0,5 m = sampel ke-1
  });

  it("menangani kecepatan tidak seragam", () => {
    // Melambat lalu mempercepat; jarak tidak linear terhadap waktu.
    const signal = [0, 1, 2, 3, 4];
    const distance = [0, 1, 1.2, 3, 8];
    const out = resampleToDistance(signal, distance, 1);
    expect(out[0]).toBeCloseTo(0, 6);
    expect(out[1]).toBeCloseTo(1, 6);
    expect(out.length).toBe(9);
  });

  it("menolak panjang larik yang tidak sepadan", () => {
    expect(() => resampleToDistance([1, 2], [0], 1)).toThrow(/sama/);
  });

  it("mengembalikan larik kosong bila jaraknya belum cukup", () => {
    expect(resampleToDistance([1], [0], 0.25)).toEqual([]);
  });
});
