import { describe, it, expect, vi } from "vitest";
import { canShareFile, shareOrDownload, type ShareCapableNavigator } from "../share";

const file = () => new File([new Blob(["x"])], "laporan.zip", { type: "application/zip" });
const blob = () => new Blob(["x"], { type: "application/zip" });

describe("kemampuan berbagi berkas", () => {
  it("menolak peramban tanpa share atau tanpa canShare", () => {
    expect(canShareFile({}, file())).toBe(false);
    // share ada tapi hanya untuk teks/URL — lampiran akan ditolak, jadi jangan dicoba
    expect(canShareFile({ share: async () => {} }, file())).toBe(false);
  });

  it("menghormati penolakan canShare atas jenis berkas", () => {
    const nav: ShareCapableNavigator = { share: async () => {}, canShare: () => false };
    expect(canShareFile(nav, file())).toBe(false);
  });

  it("menganggap canShare yang melempar sebagai tidak mampu", () => {
    const nav: ShareCapableNavigator = {
      share: async () => {},
      canShare: () => {
        throw new Error("tak didukung");
      },
    };
    expect(canShareFile(nav, file())).toBe(false);
  });

  it("menerima peramban yang lengkap", () => {
    expect(canShareFile({ share: async () => {}, canShare: () => true }, file())).toBe(true);
  });
});

describe("bagikan atau unduh", () => {
  it("membagikan bila didukung, tanpa mengunduh", async () => {
    const share = vi.fn(async () => {});
    const download = vi.fn();
    const out = await shareOrDownload(blob(), "laporan.zip", "Laporan", {
      nav: { share, canShare: () => true },
      download,
    });
    expect(out).toBe("dibagikan");
    expect(share).toHaveBeenCalledOnce();
    expect(download).not.toHaveBeenCalled();
  });

  it("mengunduh bila peramban tak mendukung berbagi berkas", async () => {
    const download = vi.fn();
    const out = await shareOrDownload(blob(), "laporan.zip", "Laporan", { nav: {}, download });
    expect(out).toBe("diunduh");
    expect(download).toHaveBeenCalledWith(expect.any(Blob), "laporan.zip");
  });

  it("pembatalan pengguna tidak memaksakan unduhan", async () => {
    const download = vi.fn();
    const abort = Object.assign(new Error("dibatalkan"), { name: "AbortError" });
    const out = await shareOrDownload(blob(), "laporan.zip", "Laporan", {
      nav: {
        share: async () => {
          throw abort;
        },
        canShare: () => true,
      },
      download,
    });
    expect(out).toBe("dibatalkan");
    expect(download).not.toHaveBeenCalled();
  });

  it("kegagalan berbagi selain pembatalan tetap menyelamatkan data lewat unduhan", async () => {
    const download = vi.fn();
    const out = await shareOrDownload(blob(), "laporan.zip", "Laporan", {
      nav: {
        share: async () => {
          throw new Error("gagal");
        },
        canShare: () => true,
      },
      download,
    });
    expect(out).toBe("diunduh");
    expect(download).toHaveBeenCalledOnce();
  });

  it("gagal membuat File pun tetap berakhir dengan unduhan", async () => {
    const download = vi.fn();
    const out = await shareOrDownload(blob(), "laporan.zip", "Laporan", {
      nav: { share: async () => {}, canShare: () => true },
      download,
      makeFile: () => {
        throw new Error("File tak tersedia");
      },
    });
    expect(out).toBe("diunduh");
    expect(download).toHaveBeenCalledOnce();
  });
});
