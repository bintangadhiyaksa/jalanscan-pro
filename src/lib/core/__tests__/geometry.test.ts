import { describe, it, expect } from "vitest";
import {
  DEFAULT_MOUNT,
  DETECTION_LATENCY_S,
  occlusionDistance,
  opticalNearLimit,
  pixelsPerMeter,
  planShot,
  selectFrame,
  shouldCaptureRoutine,
} from "../geometry";

describe("batas pandang akibat kap mesin", () => {
  it("cocok dengan hitungan tangan pada pemasangan baku", () => {
    // 2,00 × 1,40 / (1,40 − 1,00) = 7,00 m
    expect(occlusionDistance(DEFAULT_MOUNT)).toBeCloseTo(7, 6);
  });

  it("menjauh ketika kap mendekati tinggi kamera", () => {
    const rendah = occlusionDistance({ ...DEFAULT_MOUNT, hoodHeight: 1.3 });
    expect(rendah).toBeGreaterThan(occlusionDistance(DEFAULT_MOUNT));
  });

  it("tak hingga bila kamera tidak lebih tinggi dari kap", () => {
    expect(occlusionDistance({ ...DEFAULT_MOUNT, hoodHeight: 1.4 })).toBe(Infinity);
    expect(occlusionDistance({ ...DEFAULT_MOUNT, hoodHeight: 1.6 })).toBe(Infinity);
  });

  it("menolak merencanakan bidikan pada pemasangan yang mustahil", () => {
    expect(() => planShot(60, { ...DEFAULT_MOUNT, hoodHeight: 1.5 })).toThrow(/lebih tinggi/);
  });
});

describe("waktu mundur pengambilan bingkai", () => {
  it("sekitar 0,63 detik pada 60 km/jam dengan pemasangan baku", () => {
    const plan = planShot(60);
    expect(plan.shotDistance).toBeCloseTo(10, 6);
    // (10 − 1,5) / 16,667 + 0,12 = 0,630
    expect(plan.leadTime).toBeCloseTo(0.63, 2);
  });

  it("jauh lebih pendek dari tebakan dua detik", () => {
    expect(planShot(60).leadTime).toBeLessThan(1);
  });

  it("mengecil saat kecepatan naik, tapi tidak pernah di bawah tundaan deteksi", () => {
    const kecepatan = [30, 40, 60, 80, 100, 120];
    const lead = kecepatan.map((v) => planShot(v).leadTime);

    for (let i = 1; i < lead.length; i++) {
      expect(lead[i]).toBeLessThan(lead[i - 1]);
    }
    for (const t of lead) {
      expect(t).toBeGreaterThan(DETECTION_LATENCY_S);
    }
  });

  it("menghasilkan angka tabel cetak biru", () => {
    const harapan: Array<[number, number]> = [
      [30, 1.14],
      [40, 0.885],
      [60, 0.63],
      [80, 0.5],
      [100, 0.43],
    ];
    for (const [v, t] of harapan) {
      expect(planShot(v).leadTime).toBeCloseTo(t, 2);
    }
  });
});

describe("penyangga bingkai", () => {
  it("minimal tiga detik agar bingkai pada kecepatan rendah tetap tersedia", () => {
    expect(planShot(60).bufferLength).toBeGreaterThanOrEqual(3);
    expect(planShot(120).bufferLength).toBeGreaterThanOrEqual(3);
  });

  it("tidak bergantung pada kecepatan sesaat, karena mengikuti kasus terburuk", () => {
    expect(planShot(30).bufferLength).toBe(planShot(110).bufferLength);
  });

  it("memanjang bila jarak bidik ditambah melewati batas dasar tiga detik", () => {
    // Pada margin kecil, penyangga terkunci di batas dasar 3 detik; margin besar
    // mendorong kasus terburuk (kecepatan survei terendah) melewati batas itu.
    const jauh = planShot(60, { ...DEFAULT_MOUNT, frameMargin: 18 });
    expect(jauh.bufferLength).toBeGreaterThan(planShot(60).bufferLength);
  });
});

describe("kecukupan optik", () => {
  it("resolusi berbanding terbalik dengan jarak", () => {
    const dekat = pixelsPerMeter(10);
    const jauh = pixelsPerMeter(20);
    expect(dekat / jauh).toBeCloseTo(2, 6);
  });

  it("lubang 30 cm melewati batas 50 piksel pada jarak bidik baku", () => {
    const plan = planShot(60);
    expect(plan.pixelsPerMeter).toBeCloseTo(285, 0);
    expect(plan.defectWidthPx).toBeGreaterThan(50);
  });

  it("menuntut rana lebih cepat dari 1/1000 detik pada 60 km/jam", () => {
    const plan = planShot(60);
    expect(plan.maxShutterSeconds).toBeLessThan(1 / 900);
    expect(plan.maxShutterSeconds).toBeGreaterThan(1 / 1100);
  });

  it("menuntut rana makin cepat saat kendaraan makin kencang", () => {
    expect(planShot(100).maxShutterSeconds).toBeLessThan(planShot(60).maxShutterSeconds);
  });

  it("batas optik ikut diperhitungkan untuk pemasangan tinggi", () => {
    // Kamera bus setinggi 2,4 m dengan kemiringan 12 derajat dan bidang 50 derajat.
    expect(opticalNearLimit(2.4, 12, 50)).toBeCloseTo(2.4 / Math.tan((37 * Math.PI) / 180), 6);
  });
});

describe("pemilihan bingkai dari penyangga", () => {
  it("mengambil bingkai terdekat dengan sasaran mundur", () => {
    const t0 = 1_000_000;
    const frames = Array.from({ length: 90 }, (_, i) => t0 + i * 33); // ~30 fps, 3 detik
    const detectedAt = frames[frames.length - 1];

    const idx = selectFrame(frames, detectedAt, 0.63);
    const actual = (detectedAt - frames[idx]) / 1000;

    expect(Math.abs(actual - 0.63)).toBeLessThan(0.033);
  });

  it("mengembalikan -1 bila penyangga kosong", () => {
    expect(selectFrame([], Date.now(), 0.63)).toBe(-1);
  });

  it("jatuh ke bingkai tertua bila penyangga belum cukup panjang", () => {
    const t0 = 1_000_000;
    const frames = [t0, t0 + 33, t0 + 66];
    expect(selectFrame(frames, t0 + 66, 5)).toBe(0);
  });
});

describe("foto rutin per jarak", () => {
  it("dipicu odometer, bukan waktu", () => {
    expect(shouldCaptureRoutine(1000, 0, 1000)).toBe(true);
    expect(shouldCaptureRoutine(999.9, 0, 1000)).toBe(false);
    expect(shouldCaptureRoutine(1999, 1000, 1000)).toBe(false);
    expect(shouldCaptureRoutine(2000, 1000, 1000)).toBe(true);
  });
});
