/**
 * Membagikan berkas laporan langsung dari ponsel.
 *
 * Di lapangan, laporan jarang dipindahkan lewat kabel: hasil survei dikirim saat
 * itu juga ke grup senkom atau tim aset lewat aplikasi pesan. Web Share API
 * memungkinkan itu tanpa server. Bila peramban tak mendukungnya (atau menolak
 * jenis berkasnya), berkas diunduh biasa — jangan sampai satu-satunya jalan
 * keluar data bergantung pada fitur yang belum tentu ada.
 */

export type ShareOutcome = "dibagikan" | "diunduh" | "dibatalkan";

/** Bagian navigator yang dipakai; dipisah agar keputusannya dapat diuji. */
export interface ShareCapableNavigator {
  share?: (data: { files?: File[]; title?: string; text?: string }) => Promise<void>;
  canShare?: (data: { files?: File[] }) => boolean;
}

/**
 * Benar bila peramban dapat membagikan berkas ini. Dua syarat harus dicek:
 * `share` ada, DAN `canShare` menyetujui berkasnya — sebagian peramban punya
 * `share` untuk teks/URL saja dan akan menolak lampiran.
 */
export function canShareFile(nav: ShareCapableNavigator, file: File): boolean {
  if (typeof nav.share !== "function") return false;
  if (typeof nav.canShare !== "function") return false;
  try {
    return nav.canShare({ files: [file] });
  } catch {
    return false;
  }
}

/**
 * Coba bagikan; bila tak bisa, jatuh ke unduhan. Pembatalan oleh pengguna
 * (AbortError) dibedakan dari kegagalan: membatalkan dialog berbagi bukan alasan
 * memaksakan unduhan yang tak diminta.
 */
export async function shareOrDownload(
  blob: Blob,
  filename: string,
  title: string,
  deps: {
    nav: ShareCapableNavigator;
    download: (blob: Blob, filename: string) => void;
    makeFile?: (blob: Blob, filename: string) => File;
  },
): Promise<ShareOutcome> {
  const makeFile =
    deps.makeFile ?? ((b: Blob, name: string) => new File([b], name, { type: b.type }));
  let file: File | null = null;
  try {
    file = makeFile(blob, filename);
  } catch {
    file = null;
  }

  if (file && canShareFile(deps.nav, file)) {
    try {
      await deps.nav.share!({ files: [file], title });
      return "dibagikan";
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return "dibatalkan";
      // Gagal karena sebab lain — pastikan data tetap bisa keluar.
    }
  }
  deps.download(blob, filename);
  return "diunduh";
}
