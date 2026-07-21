import { describe, it, expect } from "vitest";
import { StreamingElevation, RollingAmplitude } from "../elevation";

describe("estimasi tinggi profil streaming", () => {
  it("memulihkan amplitudo gelombang dalam milimeter", () => {
    // Jalan bergelombang z = A sin(ωt) → percepatan a = −Aω² sin(ωt).
    const hz = 100;
    const freq = 2; // di atas potong high-pass 0,6 Hz
    const omega = 2 * Math.PI * freq;
    const ampM = 0.008; // 8 mm
    const el = new StreamingElevation(hz);

    let lastPeak = 0;
    for (let i = 0; i < 100 * 12; i++) {
      const t = i / hz;
      const a = -ampM * omega * omega * Math.sin(omega * t);
      const s = el.push(a, 1 / hz);
      if (t > 6) lastPeak = Math.max(lastPeak, Math.abs(s.mm));
    }
    // Harus mendekati 8 mm (toleransi peredaman high-pass).
    expect(lastPeak).toBeGreaterThan(5);
    expect(lastPeak).toBeLessThan(11);
  });

  it("tidak hanyut pada bias percepatan tetap", () => {
    const hz = 100;
    const el = new StreamingElevation(hz);
    let maxAfterSettle = 0;
    for (let i = 0; i < 100 * 20; i++) {
      const s = el.push(0.05, 1 / hz); // bias 0,05 m/s² tetap
      if (i > 100 * 5) maxAfterSettle = Math.max(maxAfterSettle, Math.abs(s.mm));
    }
    // High-pass membuang komponen tetap → tinggi tetap dekat nol, tak meledak.
    expect(maxAfterSettle).toBeLessThan(5);
  });

  it("kembali ke nol saat jalan mulus setelah guncangan", () => {
    const hz = 100;
    const el = new StreamingElevation(hz);
    // Satu guncangan lalu diam.
    for (let i = 0; i < 30; i++) el.push(Math.sin((i / 30) * Math.PI) * 5, 1 / hz);
    let last = 0;
    for (let i = 0; i < 100 * 4; i++) last = el.push(0, 1 / hz).mm;
    expect(Math.abs(last)).toBeLessThan(0.5);
  });

  it("mengabaikan dt tak wajar tanpa merusak keadaan", () => {
    const el = new StreamingElevation(100);
    el.push(1, 1 / 100);
    const before = el.push(0, 0); // dt nol diabaikan
    expect(Number.isFinite(before.mm)).toBe(true);
  });
});

describe("amplitudo bergulir", () => {
  it("mengukur rentang puncak-ke-puncak jendela", () => {
    const amp = new RollingAmplitude(1, 100);
    amp.push(-3);
    const pp = amp.push(5);
    expect(pp).toBeCloseTo(8, 6);
  });

  it("melupakan nilai lama di luar jendela", () => {
    const amp = new RollingAmplitude(0.1, 100); // jendela 10 sampel
    amp.push(100);
    for (let i = 0; i < 20; i++) amp.push(1);
    expect(amp.push(1)).toBeLessThan(1); // lonjakan lama sudah keluar jendela
  });
});
