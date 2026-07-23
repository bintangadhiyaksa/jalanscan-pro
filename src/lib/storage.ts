/**
 * Ruang penyimpanan perangkat & keawetan data.
 *
 * Aplikasi ini menyimpan SELURUH hasil survei di perangkat. Tanpa izin
 * penyimpanan tetap (persistent storage), peramban berhak membuang IndexedDB
 * kapan saja saat ruang menipis — data survei berhari-hari bisa lenyap tanpa
 * peringatan. Karena itu izin diminta sedini mungkin, dan sisa ruang diperiksa
 * SEBELUM berangkat, bukan saat penyimpanan gagal di ujung perjalanan.
 */

export interface StorageInfo {
  /** Terpakai oleh aplikasi ini, bita; null bila peramban tak memberitahu. */
  usage: number | null;
  /** Kuota yang tersedia, bita; null bila tak diketahui. */
  quota: number | null;
  /** Sisa ruang, bita; null bila tak diketahui. */
  free: number | null;
  /** Data sudah ditandai tetap (aman dari pembersihan otomatis)? */
  persisted: boolean;
}

/** Perkiraan kasar kebutuhan penyimpanan satu jam survei, bita. */
export const HOUR_BUDGET_BYTES = 1_200 * 1024 * 1024;

export async function storageInfo(): Promise<StorageInfo> {
  const s = typeof navigator !== "undefined" ? navigator.storage : undefined;
  if (!s?.estimate) return { usage: null, quota: null, free: null, persisted: false };
  try {
    const est = await s.estimate();
    const usage = est.usage ?? null;
    const quota = est.quota ?? null;
    const persisted = s.persisted ? await s.persisted() : false;
    return {
      usage,
      quota,
      free: usage != null && quota != null ? Math.max(0, quota - usage) : null,
      persisted,
    };
  } catch {
    return { usage: null, quota: null, free: null, persisted: false };
  }
}

/**
 * Minta peramban menandai data sebagai tetap. Pada sebagian peramban permintaan
 * dikabulkan diam-diam berdasarkan keterlibatan pengguna (aplikasi terpasang,
 * sering dibuka); pada yang lain memunculkan dialog. Mengembalikan status akhir.
 */
export async function requestPersistence(): Promise<boolean> {
  const s = typeof navigator !== "undefined" ? navigator.storage : undefined;
  if (!s?.persist) return false;
  try {
    if (s.persisted && (await s.persisted())) return true;
    return await s.persist();
  } catch {
    return false;
  }
}

export function formatBytes(n: number | null): string {
  if (n == null) return "–";
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

export type StorageVerdict = "tidak_diketahui" | "cukup" | "menipis" | "kritis";

/**
 * Nilai kelayakan sisa ruang untuk survei. Ambang dipatok pada perkiraan
 * kebutuhan satu jam merekam (video + foto + sampel); di bawah seperempatnya
 * dianggap kritis karena survei singkat pun berisiko gagal simpan di akhir —
 * kegagalan yang paling mahal, sebab perjalanan sudah terlanjur ditempuh.
 */
export function judgeStorage(free: number | null): { verdict: StorageVerdict; message: string } {
  if (free == null) {
    return {
      verdict: "tidak_diketahui",
      message: "Sisa ruang penyimpanan tak dapat dibaca peramban ini. Pastikan ponsel masih lega sebelum berangkat.",
    };
  }
  if (free < HOUR_BUDGET_BYTES * 0.25) {
    return {
      verdict: "kritis",
      message: `Sisa ruang tinggal ${formatBytes(free)} — terlalu sedikit. Kosongkan ruang atau ekspor lalu hapus sesi lama sebelum merekam.`,
    };
  }
  if (free < HOUR_BUDGET_BYTES) {
    return {
      verdict: "menipis",
      message: `Sisa ruang ${formatBytes(free)} — cukup untuk survei pendek. Untuk perjalanan panjang dengan video, kosongkan ruang dulu.`,
    };
  }
  return { verdict: "cukup", message: `Sisa ruang ${formatBytes(free)} — cukup untuk survei panjang.` };
}
