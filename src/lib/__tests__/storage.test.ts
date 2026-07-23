import { describe, it, expect } from "vitest";
import { formatBytes, judgeStorage, HOUR_BUDGET_BYTES } from "../storage";

describe("penilaian ruang penyimpanan", () => {
  it("memformat ukuran secara ringkas dan naik satuan pada 1024", () => {
    expect(formatBytes(null)).toBe("–");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1024)).toBe("1.0 KB");
    expect(formatBytes(1024 * 1024 * 1.5)).toBe("1.5 MB");
    expect(formatBytes(1024 * 1024 * 1024 * 42)).toBe("42 GB");
  });

  it("mengaku tidak tahu alih-alih menebak saat peramban bungkam", () => {
    expect(judgeStorage(null).verdict).toBe("tidak_diketahui");
  });

  it("menandai kritis jauh sebelum ruang benar-benar habis", () => {
    // Gagal simpan di akhir perjalanan = seluruh survei terbuang, jadi ambangnya
    // sengaja jauh di atas nol.
    expect(judgeStorage(HOUR_BUDGET_BYTES * 0.1).verdict).toBe("kritis");
    expect(judgeStorage(HOUR_BUDGET_BYTES * 0.5).verdict).toBe("menipis");
    expect(judgeStorage(HOUR_BUDGET_BYTES * 2).verdict).toBe("cukup");
  });

  it("menyebut angka sisa ruang di dalam pesannya", () => {
    expect(judgeStorage(HOUR_BUDGET_BYTES * 2).message).toContain(formatBytes(HOUR_BUDGET_BYTES * 2));
  });
});
