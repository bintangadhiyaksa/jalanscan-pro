/**
 * Model data yang bertahan di perangkat.
 *
 * Semuanya disimpan terenkripsi (lihat crypto.ts + db.ts). Bentuk data di sini
 * adalah bentuk SETELAH didekripsi — lapisan penyimpanan tidak pernah menyentuh
 * isinya, hanya menyandikan gumpalan tersandi.
 */

import type { IriThresholds } from "@/lib/core/iri";
import type { BumpThresholds, BumpSeverity } from "@/lib/core/bumps";
import type { SpeedPolicy } from "@/lib/core/speed";
import type { MountCalibration } from "@/lib/core/orientation";
import type { MountGeometry } from "@/lib/core/geometry";
import type { EIriCalibration } from "@/lib/core/iri";
import type { KmIri } from "@/lib/recording/analysis";

/** Identitas operator. Untuk sekarang lokal; kelak dapat ditautkan ke akun Google. */
export interface Identity {
  /** Kunci stabil per identitas; dari email bila ada, jika tidak dari nama. */
  key: string;
  name: string;
  email?: string;
  createdAt: number;
  /** Sudah pernah menonton tutorial? Sekali per identitas. */
  tutorialSeen: boolean;
}

export type Arah = "A" | "B";
export type Lajur = string;

/** Nilai IRI acuan satu kilometer dari alat/lembar resmi pengelola ruas. */
export interface KmReference {
  /** Nomor kilometer absolut, sama dengan penomoran KmIri. */
  km: number;
  /** IRI acuan, m/km. */
  iri: number;
}

/** Wadah satu ruas yang disurvei; menampung banyak sesi rekam per kombinasi jalur/lajur. */
export interface Project {
  id: string;
  name: string;
  /** Nama ruas atau jalan, mis. "lebani - bunder". Selalu huruf kecil. */
  roadName: string;
  /** Titik awal ruas (huruf kecil), mis. "lebani". Untuk arah A→B. */
  origin?: string;
  /** Titik akhir ruas (huruf kecil), mis. "bunder". */
  destination?: string;
  operatorKey: string;
  createdAt: number;
  updatedAt: number;
  /** Ambang yang berlaku untuk proyek ini; ikut tersimpan agar dapat diaudit. */
  thresholds: IriThresholds;
  bumpThresholds: BumpThresholds;
  speedPolicy: SpeedPolicy;
  /** Titik awal stationing bila survei tidak dimulai dari KM 0. */
  staOffsetM: number;
  /**
   * Koefisien kalibrasi IRI (K). IRI dilaporkan = IRI hasil model × K. Baku 1,0.
   * Dipakai menyetarakan hasil ke alat acuan bila tersedia (mengikuti konvensi
   * konversi RCI→IRI). Ikut tersimpan agar hasil dapat diaudit dan dihitung ulang.
   */
  iriCoefficient: number;
  /**
   * Nilai IRI acuan per kilometer (bila ada) yang dipakai mencocokkan K.
   * Disimpan agar kalibrasi dapat diperiksa ulang dan diaudit, bukan sekadar
   * meninggalkan satu angka K tanpa jejak asal-usul.
   */
  referenceIri?: KmReference[];
  notes?: string;
}

/** Metadata satu pass rekam; sampel besar disimpan terpisah agar daftar tetap ringan. */
export interface SessionMeta {
  id: string;
  projectId: string;
  operatorKey: string;
  arah: Arah;
  lajur: Lajur;
  startedAt: number;
  endedAt?: number;
  /** Panjang total yang direkam, meter. */
  lengthM: number;
  /** IRI ruas tertimbang panjang, m/km. */
  iri: number;
  meanSpeedKmh: number;
  bumpCount: number;
  photoCount: number;
  /** Bagian sampel yang ditandai tidak sah (kecepatan di luar jendela). */
  invalidPercent: number;
  /** Ditandai perlu diulang bila mutu pass di bawah ambang. */
  needsRepeat: boolean;
  fixQuality: string;
  device: DeviceInfo;
  calibrationId?: string;
  /** Tipe MIME video mentah bila direkam (mis. "video/webm"); jika tidak, absen. */
  videoMime?: string;
  /**
   * IRI tiap kilometer absolut, nilai MENTAH (sebelum dikali K). Disimpan agar
   * matriks KM × lajur di layar proyek dapat dirakit tanpa memuat ulang seluruh
   * sampel tiap sesi. Absen pada sesi lama; diisi otomatis saat sesi dibuka.
   */
  perKm?: KmIri[];
  /** Sidik ringkas terverifikasi, dari manifest bertanda tangan. */
  digest?: string;
}

export interface DeviceInfo {
  userAgent: string;
  platform: string;
  /** Laju cuplik akselerometer efektif yang terukur, Hz. */
  sampleHz: number;
  screen: { w: number; h: number; dpr: number };
}

/** Satu titik sampel pada laju IMU penuh. Banyak; disimpan sebagai kolom terpaket. */
export interface Sample {
  t: number;
  /** Percepatan vertikal kerangka kendaraan, m/s². */
  az: number;
  roll: number;
  pitch: number;
  yaw: number;
  speedKmh: number;
  distanceM: number;
  lat?: number;
  lon?: number;
  /** Sah untuk perhitungan IRI (kecepatan di dalam jendela). */
  valid: boolean;
}

export interface StoredCalibration extends MountCalibration {
  id: string;
  operatorKey: string;
  /** Geometri kendaraan untuk perencanaan foto anomali. */
  eiri: EIriCalibration;
  vehicleLabel?: string;
}

/** Foto anomali atau tiang KM; gumpalan gambar disimpan terpisah dari metadata. */
export interface PhotoMeta {
  id: string;
  sessionId: string;
  kind: "anomali" | "kilometer";
  t: number;
  distanceM: number;
  lat?: number;
  lon?: number;
  speedKmh: number;
  /** Untuk anomali: id kejadian guncangan terkait. */
  bumpId?: string;
  severity?: string;
  /** Waktu mundur yang dipakai memilih bingkai, detik. */
  leadTime?: number;
  /** Untuk foto kilometer: "awal" atau "akhir" kilometer tersebut. */
  label?: string;
  width: number;
  height: number;
  mime: string;
}

/** Pengaturan global operator; sebagian menjadi nilai awal proyek baru. */
export interface AppSettings {
  operatorKey: string;
  thresholds: IriThresholds;
  bumpThresholds: BumpThresholds;
  speedPolicy: SpeedPolicy;
  /** Simpan berkas video mentah selain data terekap? */
  saveVideo: boolean;
  /**
   * Batas keras besar video satu sesi, MB. Video ditahan di memori sampai sesi
   * berhenti; tanpa batas, survei panjang bisa menjatuhkan tab dan menghanguskan
   * data IRI. Saat batas tercapai video berhenti, pengukuran jalan terus.
   */
  videoMaxMb: number;
  /** Ambil foto rutin tiap sekian meter. */
  photoIntervalM: number;
  /** Ambil foto otomatis saat anomali (lubang) terdeteksi. */
  photoOnAnomaly: boolean;
  /** Keparahan minimum agar sebuah bump difoto: hanya foto bump yang cukup parah. */
  photoMinSeverity: BumpSeverity;
  /** Panjang segmen halus untuk grafik & tabel rinci, meter. */
  segmentLengthM: number;
  /** Panjang seksi pelaporan (baku 100 m). */
  sectionLengthM: number;
  /** Jumlah "segmen perlu perhatian" teratas di laporan. */
  concernCount: number;
  /** Koefisien kalibrasi IRI baku untuk proyek baru. */
  iriCoefficient: number;
  /** Geometri kamera/kendaraan untuk perencanaan foto anomali (rewind). */
  mount: MountGeometry;
  /** Nyalakan peringatan getar/nada saat kecepatan menyimpang. */
  hapticWarnings: boolean;
  /** Notifikasi + getar kuat saat lubang berat (gawat darurat) terdeteksi. */
  urgentNotify: boolean;
  /**
   * Mode demo: pakai simulasi berkendara alih-alih sensor asli. MATI secara
   * baku — untuk pemakaian nyata di HP harus mati. Berguna hanya untuk mencoba
   * aplikasi di komputer tanpa sensor.
   */
  demoMode: boolean;
  theme: "auto" | "dark" | "light";
  /** Nama perusahaan untuk kop laporan. */
  companyName?: string;
}
