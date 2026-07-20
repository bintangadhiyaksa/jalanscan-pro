import { describe, it, expect } from "vitest";
import { DEFAULT_SPEED_POLICY, SpeedGovernor, speedTone } from "../speed";

describe("jendela kecepatan", () => {
  it("dihitung dari target dan toleransi", () => {
    expect(new SpeedGovernor().window).toEqual({ min: 55, max: 65 });
  });
});

describe("mode saat stabil", () => {
  it("menahan data sampai kecepatan stabil selama ambang waktu", () => {
    const g = new SpeedGovernor();

    expect(g.evaluate(60, 0).valid).toBe(false);
    expect(g.evaluate(60, 0).state).toBe("menunggu");
    expect(g.evaluate(60, 2900).valid).toBe(false);
    expect(g.evaluate(60, 3000).valid).toBe(true);
  });

  it("mengulang hitungan stabil bila sempat keluar jendela", () => {
    const g = new SpeedGovernor();
    g.evaluate(60, 0);
    g.evaluate(60, 2000);
    g.evaluate(70, 2500); // keluar jendela
    g.evaluate(60, 3000); // hitungan dimulai ulang dari sini
    expect(g.evaluate(60, 5000).valid).toBe(false);
    expect(g.evaluate(60, 6000).valid).toBe(true);
  });
});

describe("mode dari nol", () => {
  const policy = { ...DEFAULT_SPEED_POLICY, mode: "dari_nol" as const };

  it("langsung siap merekam tanpa menunggu stabil", () => {
    const g = new SpeedGovernor(policy);
    expect(g.evaluate(60, 0).valid).toBe(true);
  });

  it("tetap menandai sampel di luar jendela sebagai tidak sah", () => {
    const g = new SpeedGovernor(policy);
    const v = g.evaluate(40, 0);
    expect(v.valid).toBe(false);
    expect(v.reason).toMatch(/terlalu lambat/);
  });
});

describe("peringatan", () => {
  const armed = () => {
    const g = new SpeedGovernor({ ...DEFAULT_SPEED_POLICY, mode: "dari_nol" });
    g.evaluate(60, 0);
    return g;
  };

  it("belum berbunyi sebelum melewati batas waktu", () => {
    const g = armed();
    expect(g.evaluate(70, 1000).warn).toBe(false);
    expect(g.evaluate(70, 1000).state).toBe("menyimpang");
  });

  it("berbunyi setelah menyimpang melewati batas waktu", () => {
    const g = armed();
    g.evaluate(70, 1000);
    const v = g.evaluate(70, 3100);
    expect(v.warn).toBe(true);
    expect(v.state).toBe("peringatan");
  });

  it("berhenti berbunyi setelah kembali ke jendela", () => {
    const g = armed();
    g.evaluate(70, 1000);
    g.evaluate(70, 4000);
    const v = g.evaluate(60, 4500);
    expect(v.warn).toBe(false);
    expect(v.state).toBe("sah");
  });

  it("menjelaskan arah penyimpangan", () => {
    const g = armed();
    expect(g.evaluate(75, 100).reason).toMatch(/terlalu cepat/);
    expect(g.evaluate(45, 200).reason).toMatch(/terlalu lambat/);
  });

  it("melaporkan besar penyimpangan dengan tandanya", () => {
    const g = armed();
    expect(g.evaluate(72, 100).deviationKmh).toBeCloseTo(12, 6);
    expect(g.evaluate(48, 200).deviationKmh).toBeCloseTo(-12, 6);
  });
});

describe("penangguhan saat berhenti", () => {
  it("menahan perekaman di bawah ambang berhenti", () => {
    const g = new SpeedGovernor({ ...DEFAULT_SPEED_POLICY, mode: "dari_nol" });
    const v = g.evaluate(5, 0);
    expect(v.state).toBe("tertahan");
    expect(v.valid).toBe(false);
    expect(v.warn).toBe(false); // macet bukan salah operator, jangan diteriaki
    expect(v.reason).toMatch(/berhenti|merayap/);
  });

  it("meminta stabil ulang setelah kembali berjalan", () => {
    const g = new SpeedGovernor();
    g.evaluate(60, 0);
    g.evaluate(60, 3000);
    expect(g.evaluate(60, 3100).valid).toBe(true);

    g.evaluate(0, 4000); // berhenti di gerbang tol
    expect(g.evaluate(60, 5000).valid).toBe(false);
    expect(g.evaluate(60, 8100).valid).toBe(true);
  });
});

describe("mutu pass keseluruhan", () => {
  it("menghitung bagian sampel tidak sah", () => {
    const g = new SpeedGovernor({ ...DEFAULT_SPEED_POLICY, mode: "dari_nol" });
    for (let i = 0; i < 90; i++) g.evaluate(60, i * 100);
    for (let i = 0; i < 10; i++) g.evaluate(90, 9000 + i * 100);

    expect(g.invalidPercent).toBeCloseTo(10, 6);
    expect(g.needsRepeat).toBe(false);
  });

  it("menandai pass perlu diulang bila terlalu banyak yang tidak sah", () => {
    const g = new SpeedGovernor({ ...DEFAULT_SPEED_POLICY, mode: "dari_nol" });
    for (let i = 0; i < 70; i++) g.evaluate(60, i * 100);
    for (let i = 0; i < 30; i++) g.evaluate(90, 7000 + i * 100);

    expect(g.invalidPercent).toBeCloseTo(30, 6);
    expect(g.needsRepeat).toBe(true);
  });

  it("kembali bersih setelah direset", () => {
    const g = new SpeedGovernor({ ...DEFAULT_SPEED_POLICY, mode: "dari_nol" });
    for (let i = 0; i < 50; i++) g.evaluate(100, i * 100);
    expect(g.needsRepeat).toBe(true);

    g.reset();
    expect(g.invalidPercent).toBe(0);
    expect(g.needsRepeat).toBe(false);
  });
});

describe("warna di layar", () => {
  it("memetakan keadaan ke nada semantik", () => {
    expect(speedTone("sah")).toBe("baik");
    expect(speedTone("menyimpang")).toBe("peringatan");
    expect(speedTone("peringatan")).toBe("kritis");
    expect(speedTone("tertahan")).toBe("netral");
    expect(speedTone("menunggu")).toBe("netral");
  });
});
