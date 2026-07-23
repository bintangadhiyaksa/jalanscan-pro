import { describe, it, expect } from "vitest";
import { fitCoefficient, judgeFit, pearson, type CalPoint } from "../calibration";

describe("kalibrasi K dari beberapa kilometer acuan", () => {
  it("memulihkan skala yang diketahui secara persis pada data bersih", () => {
    const K = 1.8;
    const pts: CalPoint[] = [21, 22, 23, 24].map((km, i) => {
      const model = 3.1 + i * 0.4;
      return { km, model, ref: model * K };
    });
    const fit = fitCoefficient(pts)!;
    expect(fit.k).toBeCloseTo(K, 9);
    expect(fit.rmse).toBeCloseTo(0, 9);
    expect(fit.mape).toBeCloseTo(0, 9);
    expect(fit.r).toBeCloseTo(1, 9);
  });

  it("kuadrat terkecil melalui titik asal: K = Σ(model·ref)/Σ(model²)", () => {
    const pts: CalPoint[] = [
      { km: 1, model: 2, ref: 5 },
      { km: 2, model: 4, ref: 7 },
    ];
    // (2·5 + 4·7) / (2² + 4²) = 38/20 = 1,9
    expect(fitCoefficient(pts)!.k).toBeCloseTo(1.9, 12);
  });

  it("membuang titik tak sah dan menolak bila tak ada yang tersisa", () => {
    const fit = fitCoefficient([
      { km: 1, model: 0, ref: 5 },
      { km: 2, model: 3, ref: 0 },
      { km: 3, model: 2, ref: 4 },
    ])!;
    expect(fit.n).toBe(1);
    expect(fit.k).toBeCloseTo(2, 12);
    expect(fitCoefficient([{ km: 1, model: 0, ref: 0 }])).toBeNull();
    expect(fitCoefficient([])).toBeNull();
  });

  it("melaporkan galat per kilometer terhadap acuan", () => {
    const fit = fitCoefficient([
      { km: 21, model: 4, ref: 4 },
      { km: 22, model: 4, ref: 6 },
    ])!;
    expect(fit.k).toBeCloseTo(1.25, 12); // (16+24)/32
    const r21 = fit.residuals.find((r) => r.km === 21)!;
    expect(r21.fitted).toBeCloseTo(5, 12);
    expect(r21.errorAbs).toBeCloseTo(1, 12);
    expect(r21.errorPct).toBeCloseTo(25, 12);
    expect(fit.worstPct).toBeCloseTo(25, 12);
  });

  it("korelasi tak terpengaruh skala — K memperbaiki skala, bukan pola", () => {
    const model = [3, 4, 5, 6];
    expect(pearson(model, model.map((m) => m * 3))).toBeCloseTo(1, 12);
    expect(pearson(model, [6, 5, 4, 3])).toBeCloseTo(-1, 12);
    expect(pearson([1], [2])).toBe(0); // satu titik: tak bermakna
    expect(pearson([2, 2, 2], [1, 2, 3])).toBe(0); // tanpa ragam
  });

  it("menilai kecocokan dengan jujur menurut jumlah titik, korelasi, dan galat", () => {
    const perfect2 = fitCoefficient([
      { km: 1, model: 2, ref: 4 },
      { km: 2, model: 3, ref: 6 },
    ])!;
    expect(judgeFit(perfect2).verdict).toBe("kurang_data"); // 2 titik selalu 'pas'

    // Pola terbalik: tak ada K yang menolong.
    const inverted = fitCoefficient([
      { km: 1, model: 2, ref: 8 },
      { km: 2, model: 4, ref: 6 },
      { km: 3, model: 6, ref: 4 },
      { km: 4, model: 8, ref: 2 },
    ])!;
    expect(inverted.r).toBeLessThan(0);
    expect(judgeFit(inverted).verdict).toBe("buruk");

    const clean = fitCoefficient(
      [21, 22, 23, 24].map((km, i) => ({ km, model: 3 + i * 0.5, ref: (3 + i * 0.5) * 1.4 })),
    )!;
    expect(judgeFit(clean).verdict).toBe("baik");
  });
});
