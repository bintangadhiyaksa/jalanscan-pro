import { describe, it, expect } from "vitest";
import { signedPct, relPct } from "../fmt";

describe("format selisih persen", () => {
  it("memberi tanda hanya bila bukan nol", () => {
    expect(signedPct(25)).toBe("+25%");
    expect(signedPct(-13)).toBe("-13%");
    expect(signedPct(0)).toBe("0%");
  });

  it("tidak pernah menampilkan −0% dari galat pembulatan", () => {
    // (4.9 − 4.9)/4.9 kerap menghasilkan −8,9e−16 dalam aritmetika titik-mengambang.
    expect(signedPct(-8.88e-16)).toBe("0%");
    expect(signedPct(-0.4)).toBe("0%");
    expect(signedPct(-0.04, 1)).toBe("0%");
  });

  it("menghormati jumlah angka di belakang koma", () => {
    expect(signedPct(12.34, 1)).toBe("+12.3%");
    expect(signedPct(-0.06, 1)).toBe("-0.1%");
  });

  it("menolak nilai tak hingga alih-alih mencetak sampah", () => {
    expect(signedPct(Infinity)).toBe("–");
    expect(signedPct(NaN)).toBe("–");
  });

  it("relPct menghitung selisih relatif dan menjaga pembagian nol", () => {
    expect(relPct(7, 5.6)).toBeCloseTo(25, 9);
    expect(relPct(4.9, 4.9)).toBeCloseTo(0, 9);
    expect(relPct(5, 0)).toBeNull();
    expect(relPct(NaN, 5)).toBeNull();
  });
});
