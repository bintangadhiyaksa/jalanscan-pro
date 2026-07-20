/**
 * Geometri pengambilan foto anomali.
 *
 * Saat akselerometer merasakan guncangan, lubang penyebabnya sudah berada di
 * bawah kendaraan dan hilang dari bingkai kamera. Bingkai yang benar adalah
 * bingkai dari beberapa saat SEBELUM deteksi, ketika lubang itu masih berada
 * di depan mobil pada jarak yang cukup dekat untuk dinilai kerusakannya.
 *
 * Besar mundurnya bukan angka tetap: dia turun berbanding terbalik dengan
 * kecepatan. Yang tetap adalah panjang penyangga bingkai yang harus disimpan.
 */

/** Dimensi pemasangan, semua dalam meter. Diisi saat kalibrasi kendaraan. */
export interface MountGeometry {
  /** Tinggi lensa kamera dari permukaan jalan. */
  cameraHeight: number;
  /** Tinggi ujung terdepan kap mesin dari permukaan jalan. */
  hoodHeight: number;
  /** Jarak mendatar kamera ke ujung terdepan kap mesin. */
  hoodDistance: number;
  /** Jarak mendatar kamera ke as roda depan. */
  axleDistance: number;
  /** Jarak tambahan di luar batas pandang, agar objek tidak terpotong tepi bingkai. */
  frameMargin: number;
}

export interface CameraOptics {
  /** Bidang pandang mendatar, derajat. */
  hfovDeg: number;
  /** Lebar tangkapan, piksel. */
  captureWidthPx: number;
}

export const DEFAULT_MOUNT: MountGeometry = {
  cameraHeight: 1.4,
  hoodHeight: 1.0,
  hoodDistance: 2.0,
  axleDistance: 1.5,
  frameMargin: 3.0,
};

export const DEFAULT_OPTICS: CameraOptics = {
  hfovDeg: 68,
  captureWidthPx: 3840,
};

/**
 * Tundaan antara guncangan terjadi dan puncaknya dikenali, dalam detik.
 * Berasal dari tundaan grup filter bandpass ditambah lebar jendela pencarian
 * puncak. Kecil, tapi pada 100 km/jam setara 3,3 meter di jalan.
 */
export const DETECTION_LATENCY_S = 0.12;

/** Kecepatan terendah yang masih dianggap survei; dipakai menghitung penyangga. */
export const MIN_SURVEY_SPEED_KMH = 20;

/** Batas kekaburan gerak yang masih dapat diterima untuk penilaian kerusakan. */
export const MAX_MOTION_BLUR_PX = 5;

/** Lebar acuan lubang saat menghitung kecukupan resolusi, meter. */
export const REFERENCE_DEFECT_M = 0.3;

export interface ShotPlan {
  /** Jarak terdekat yang masih terlihat kamera; lebih dekat dari ini tertutup kap. */
  occlusionDistance: number;
  /** Jarak yang dipilih untuk memotret anomali. */
  shotDistance: number;
  /** Mundur dari saat deteksi, detik. Inilah jawaban "berapa detik?". */
  leadTime: number;
  /** Panjang penyangga bingkai minimum yang wajib disimpan, detik. */
  bufferLength: number;
  /** Resolusi tanah di titik bidik, piksel per meter. */
  pixelsPerMeter: number;
  /** Lebar lubang acuan pada bingkai, piksel. */
  defectWidthPx: number;
  /** Waktu rana terlama yang masih menjaga blur di bawah ambang, detik. */
  maxShutterSeconds: number;
}

/**
 * Batas pandang akibat kap mesin.
 *
 * Garis pandang dari lensa menyerempet ujung kap lalu menyentuh jalan. Segala
 * sesuatu yang lebih dekat dari titik itu tidak pernah masuk bingkai, berapa
 * pun lebar lensanya.
 *
 *   d = L_kap · h_kam / (h_kam − h_kap)
 */
export function occlusionDistance(m: MountGeometry): number {
  const drop = m.cameraHeight - m.hoodHeight;
  if (drop <= 0) return Number.POSITIVE_INFINITY; // kamera tidak lebih tinggi dari kap
  return (m.hoodDistance * m.cameraHeight) / drop;
}

/**
 * Batas pandang akibat optik: tepi bawah bingkai saat kamera dimiringkan ke bawah.
 * Biasanya lebih dekat daripada batas kap, tapi ikut dihitung agar pemasangan
 * tinggi di bus atau truk tetap ditangani benar.
 */
export function opticalNearLimit(cameraHeight: number, tiltDownDeg: number, vfovDeg: number): number {
  const edge = ((tiltDownDeg + vfovDeg / 2) * Math.PI) / 180;
  if (edge <= 0 || edge >= Math.PI / 2) return Number.POSITIVE_INFINITY;
  return cameraHeight / Math.tan(edge);
}

/** Resolusi tanah pada jarak tertentu, piksel per meter. */
export function pixelsPerMeter(distance: number, optics: CameraOptics = DEFAULT_OPTICS): number {
  const halfWidth = distance * Math.tan((optics.hfovDeg * Math.PI) / 360);
  return optics.captureWidthPx / (2 * halfWidth);
}

/**
 * Rencana pengambilan bingkai untuk satu anomali.
 *
 * @param speedKmh kecepatan sesaat saat guncangan terdeteksi
 */
export function planShot(
  speedKmh: number,
  mount: MountGeometry = DEFAULT_MOUNT,
  optics: CameraOptics = DEFAULT_OPTICS,
): ShotPlan {
  const occ = occlusionDistance(mount);
  if (!Number.isFinite(occ)) {
    throw new Error(
      "Kamera harus terpasang lebih tinggi dari ujung kap mesin; " +
        "pada posisi sekarang jalan di depan mobil tidak pernah terlihat.",
    );
  }

  const shot = occ + mount.frameMargin;
  const v = Math.max(speedKmh, 1) / 3.6;

  // Saat guncangan terasa, lubang berada sejauh axleDistance di depan lensa.
  // Mundur sampai jaraknya sama dengan jarak bidik, lalu tambah tundaan deteksi.
  const leadTime = (shot - mount.axleDistance) / v + DETECTION_LATENCY_S;

  // Penyangga harus cukup untuk kasus terlambat: kecepatan survei paling rendah.
  const slowest = MIN_SURVEY_SPEED_KMH / 3.6;
  const worstCase = (shot - mount.axleDistance) / slowest + DETECTION_LATENCY_S;
  const bufferLength = Math.max(3, Math.ceil(worstCase * 2) / 2);

  const ppm = pixelsPerMeter(shot, optics);

  return {
    occlusionDistance: occ,
    shotDistance: shot,
    leadTime,
    bufferLength,
    pixelsPerMeter: ppm,
    defectWidthPx: ppm * REFERENCE_DEFECT_M,
    maxShutterSeconds: MAX_MOTION_BLUR_PX / (v * ppm),
  };
}

/**
 * Memilih bingkai dari penyangga bergulir.
 *
 * @param frames stempel waktu bingkai dalam penyangga, milidetik, menaik
 * @param detectedAtMs saat puncak guncangan dikenali
 * @returns indeks bingkai terdekat dengan sasaran, atau -1 bila penyangga kosong
 */
export function selectFrame(frames: number[], detectedAtMs: number, leadTimeS: number): number {
  if (frames.length === 0) return -1;
  const target = detectedAtMs - leadTimeS * 1000;

  let best = 0;
  let bestGap = Math.abs(frames[0] - target);
  for (let i = 1; i < frames.length; i++) {
    const gap = Math.abs(frames[i] - target);
    if (gap < bestGap) {
      best = i;
      bestGap = gap;
    }
  }
  return best;
}

/**
 * Jarak tempuh antar-foto rutin diukur dari odometer, bukan dari waktu, supaya
 * tiang KM tetap terpotret walau mobil sempat melambat.
 */
export function shouldCaptureRoutine(
  distanceM: number,
  lastCaptureM: number,
  intervalM: number,
): boolean {
  return distanceM - lastCaptureM >= intervalM;
}
