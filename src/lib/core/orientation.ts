/**
 * Orientasi perangkat dan pemindahan kerangka acuan.
 *
 * Ponsel dipasang miring di kaca depan, sementara IRI membutuhkan percepatan
 * yang benar-benar tegak lurus permukaan jalan. Modul ini menjembatani keduanya:
 * fusi giroskop dan akselerometer menjaga orientasi tetap terkunci, lalu matriks
 * hasil kalibrasi memutar bacaan dari kerangka ponsel ke kerangka kendaraan.
 *
 * Seluruh jalur perhitungan memakai kuaternion. Sudut Euler hanya dihasilkan
 * untuk ditampilkan dan dicatat, tidak pernah dipakai sebagai keadaan antara —
 * pada pitch curam sudut Euler kehilangan satu derajat kebebasan dan nilainya
 * melompat, sementara kuaternion tidak.
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Quat {
  w: number;
  x: number;
  y: number;
  z: number;
}

export interface Euler {
  /** Guling, derajat. Positif saat sisi kanan kendaraan turun. */
  roll: number;
  /** Angguk, derajat. Positif saat hidung kendaraan naik. */
  pitch: number;
  /** Oleng, derajat. Searah jarum jam dari utara. */
  yaw: number;
}

export const GRAVITY = 9.80665;

export const IDENTITY_QUAT: Quat = { w: 1, x: 0, y: 0, z: 0 };

export function normalizeQuat(q: Quat): Quat {
  const n = Math.hypot(q.w, q.x, q.y, q.z);
  if (n === 0) return { ...IDENTITY_QUAT };
  return { w: q.w / n, x: q.x / n, y: q.y / n, z: q.z / n };
}

export function quatToEuler(q: Quat): Euler {
  const { w, x, y, z } = normalizeQuat(q);

  const sinRoll = 2 * (w * x + y * z);
  const cosRoll = 1 - 2 * (x * x + y * y);
  const roll = Math.atan2(sinRoll, cosRoll);

  // Dijepit sebelum asin: galat pembulatan bisa membuat argumennya melewati ±1
  // dan menghasilkan NaN yang menular ke seluruh rekaman.
  const sinPitch = Math.max(-1, Math.min(1, 2 * (w * y - z * x)));
  const pitch = Math.asin(sinPitch);

  const sinYaw = 2 * (w * z + x * y);
  const cosYaw = 1 - 2 * (y * y + z * z);
  const yaw = Math.atan2(sinYaw, cosYaw);

  const deg = 180 / Math.PI;
  return { roll: roll * deg, pitch: pitch * deg, yaw: yaw * deg };
}

/** Memutar vektor dari kerangka acuan ke kerangka badan menurut kuaternion. */
export function rotateByQuat(v: Vec3, q: Quat): Vec3 {
  const { w, x, y, z } = normalizeQuat(q);

  const tx = 2 * (y * v.z - z * v.y);
  const ty = 2 * (z * v.x - x * v.z);
  const tz = 2 * (x * v.y - y * v.x);

  return {
    x: v.x + w * tx + (y * tz - z * ty),
    y: v.y + w * ty + (z * tx - x * tz),
    z: v.z + w * tz + (x * ty - y * tx),
  };
}

/**
 * Fusi Madgwick tanpa magnetometer.
 *
 * Magnetometer sengaja tidak dipakai: di dalam kabin logam, dekat pengeras
 * suara dudukan dan kabel pengisi daya, bacaannya menyimpang puluhan derajat.
 * Haluan diambil dari GNSS, yang di kecepatan survei jauh lebih dapat dipercaya.
 */
export class MadgwickFusion {
  private q: Quat = { ...IDENTITY_QUAT };
  private readonly beta: number;

  /**
   * @param beta laju koreksi terhadap gravitasi. Nilai besar cepat menyesuaikan
   *   tapi ikut menyerap guncangan jalan ke dalam estimasi orientasi; nilai
   *   kecil tenang tapi lambat pulih. 0,033 adalah kompromi baku Madgwick.
   */
  constructor(beta = 0.033) {
    this.beta = beta;
  }

  get quaternion(): Quat {
    return { ...this.q };
  }

  get euler(): Euler {
    return quatToEuler(this.q);
  }

  reset(q: Quat = IDENTITY_QUAT): void {
    this.q = normalizeQuat(q);
  }

  /**
   * @param gyro laju sudut dalam radian per detik
   * @param accel percepatan dalam satuan apa pun; hanya arahnya yang dipakai
   * @param dt selang waktu sejak pembaruan sebelumnya, detik
   */
  update(gyro: Vec3, accel: Vec3, dt: number): Quat {
    if (dt <= 0 || dt > 1) return this.quaternion;

    let { w: q0, x: q1, y: q2, z: q3 } = this.q;

    // Laju perubahan dari giroskop saja.
    let dq0 = 0.5 * (-q1 * gyro.x - q2 * gyro.y - q3 * gyro.z);
    let dq1 = 0.5 * (q0 * gyro.x + q2 * gyro.z - q3 * gyro.y);
    let dq2 = 0.5 * (q0 * gyro.y - q1 * gyro.z + q3 * gyro.x);
    let dq3 = 0.5 * (q0 * gyro.z + q1 * gyro.y - q2 * gyro.x);

    const an = Math.hypot(accel.x, accel.y, accel.z);
    if (an > 0) {
      const ax = accel.x / an;
      const ay = accel.y / an;
      const az = accel.z / an;

      // Turunan fungsi galat terhadap arah gravitasi yang diperkirakan.
      const f0 = 2 * (q1 * q3 - q0 * q2) - ax;
      const f1 = 2 * (q0 * q1 + q2 * q3) - ay;
      const f2 = 2 * (0.5 - q1 * q1 - q2 * q2) - az;

      let s0 = -2 * q2 * f0 + 2 * q1 * f1;
      let s1 = 2 * q3 * f0 + 2 * q0 * f1 - 4 * q1 * f2;
      let s2 = -2 * q0 * f0 + 2 * q3 * f1 - 4 * q2 * f2;
      let s3 = 2 * q1 * f0 + 2 * q2 * f1;

      const sn = Math.hypot(s0, s1, s2, s3);
      if (sn > 0) {
        s0 /= sn;
        s1 /= sn;
        s2 /= sn;
        s3 /= sn;
        dq0 -= this.beta * s0;
        dq1 -= this.beta * s1;
        dq2 -= this.beta * s2;
        dq3 -= this.beta * s3;
      }
    }

    q0 += dq0 * dt;
    q1 += dq1 * dt;
    q2 += dq2 * dt;
    q3 += dq3 * dt;

    this.q = normalizeQuat({ w: q0, x: q1, y: q2, z: q3 });
    return this.quaternion;
  }
}

export interface MountCalibration {
  /** Bias akselerometer yang terukur saat diam, m/s². */
  accelBias: Vec3;
  /** Bias giroskop yang terukur saat diam, rad/s. */
  gyroBias: Vec3;
  /** Kuaternion yang memutar kerangka ponsel ke kerangka kendaraan. */
  mountRotation: Quat;
  /** Waktu kalibrasi selesai. */
  completedAt: number;
  /** Sudut pemasangan saat kalibrasi, untuk mendeteksi ponsel bergeser. */
  referenceEuler: Euler;
}

/**
 * Menyusun kuaternion pemasangan dari vektor gravitasi saat diam dan arah maju
 * saat berjalan lurus.
 *
 * Gravitasi memberi dua dari tiga derajat kebebasan — dia menetapkan mana yang
 * "bawah" tapi tidak tahu mana yang "depan". Derajat ketiga datang dari arah
 * percepatan ketika kendaraan berjalan lurus.
 */
export function solveMountRotation(gravityInPhone: Vec3, forwardInPhone: Vec3): Quat {
  const down = normalizeVec(gravityInPhone);
  const up = { x: -down.x, y: -down.y, z: -down.z };

  // Buang komponen tegak dari vektor maju agar keduanya benar-benar tegak lurus.
  const dot = down.x * forwardInPhone.x + down.y * forwardInPhone.y + down.z * forwardInPhone.z;
  const forward = normalizeVec({
    x: forwardInPhone.x - dot * down.x,
    y: forwardInPhone.y - dot * down.y,
    z: forwardInPhone.z - dot * down.z,
  });

  // Kerangka kendaraan tangan-kanan: x maju, y kiri, z atas. Menyusun sumbu
  // dengan tangan kiri (memakai −down sebagai z tanpa membalik y) menghasilkan
  // matriks pencerminan ber-determinan −1, dan konversi ke kuaternion darinya
  // memberi rotasi yang salah.
  const left = normalizeVec(cross(up, forward));
  const trueForward = cross(left, up);

  // Baris matriks adalah sumbu kendaraan yang dinyatakan dalam kerangka ponsel.
  const m = [
    [trueForward.x, trueForward.y, trueForward.z],
    [left.x, left.y, left.z],
    [up.x, up.y, up.z],
  ];
  return matrixToQuat(m);
}

function normalizeVec(v: Vec3): Vec3 {
  const n = Math.hypot(v.x, v.y, v.z);
  if (n === 0) return { x: 0, y: 0, z: 1 };
  return { x: v.x / n, y: v.y / n, z: v.z / n };
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function matrixToQuat(m: number[][]): Quat {
  const trace = m[0][0] + m[1][1] + m[2][2];
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    return normalizeQuat({
      w: s / 4,
      x: (m[2][1] - m[1][2]) / s,
      y: (m[0][2] - m[2][0]) / s,
      z: (m[1][0] - m[0][1]) / s,
    });
  }
  if (m[0][0] > m[1][1] && m[0][0] > m[2][2]) {
    const s = Math.sqrt(1 + m[0][0] - m[1][1] - m[2][2]) * 2;
    return normalizeQuat({
      w: (m[2][1] - m[1][2]) / s,
      x: s / 4,
      y: (m[0][1] + m[1][0]) / s,
      z: (m[0][2] + m[2][0]) / s,
    });
  }
  if (m[1][1] > m[2][2]) {
    const s = Math.sqrt(1 + m[1][1] - m[0][0] - m[2][2]) * 2;
    return normalizeQuat({
      w: (m[0][2] - m[2][0]) / s,
      x: (m[0][1] + m[1][0]) / s,
      y: s / 4,
      z: (m[1][2] + m[2][1]) / s,
    });
  }
  const s = Math.sqrt(1 + m[2][2] - m[0][0] - m[1][1]) * 2;
  return normalizeQuat({
    w: (m[1][0] - m[0][1]) / s,
    x: (m[0][2] + m[2][0]) / s,
    y: (m[1][2] + m[2][1]) / s,
    z: s / 4,
  });
}

/**
 * Memindahkan percepatan mentah ponsel ke kerangka kendaraan, sesudah bias
 * dibuang. Komponen `z` hasilnya adalah percepatan vertikal yang dipakai
 * seluruh perhitungan IRI dan deteksi guncangan.
 */
export function toVehicleFrame(raw: Vec3, cal: MountCalibration): Vec3 {
  const debiased = {
    x: raw.x - cal.accelBias.x,
    y: raw.y - cal.accelBias.y,
    z: raw.z - cal.accelBias.z,
  };
  return rotateByQuat(debiased, cal.mountRotation);
}

/**
 * Sudut kemiringan kendaraan relatif bidang datar, dihitung dari percepatan
 * statik (estimasi gravitasi) yang SUDAH berada di kerangka kendaraan
 * [x maju, y kiri, z atas]. Saat kendaraan benar-benar datar gravitasi menunjuk
 * lurus ke +z, sehingga roll = pitch = 0 — inilah "titik nol" yang seharusnya
 * terbaca sesaat setelah kalibrasi. Menanjak/menurun memberi pitch (hidung naik
 * positif), memiring ke kanan memberi roll positif.
 */
export function levelAnglesFromGravity(gVehicle: Vec3): { roll: number; pitch: number } {
  const deg = 180 / Math.PI;
  const pitch = Math.atan2(-gVehicle.x, Math.hypot(gVehicle.y, gVehicle.z)) * deg;
  const roll = Math.atan2(-gVehicle.y, gVehicle.z) * deg;
  return { roll, pitch };
}

/**
 * Sudut kemiringan ponsel apa adanya terhadap gravitasi (bukan kerangka
 * kendaraan). Dipakai saat kalibrasi untuk menampilkan angka roll/pitch yang
 * bergerak sebelum matriks pemasangan tersusun, agar operator tahu ponsel sudah
 * mantap. `flat` = kemiringan total dari posisi tegak lurus gravitasi.
 */
export function phoneTiltAngles(accel: Vec3): { roll: number; pitch: number; flat: number } {
  const deg = 180 / Math.PI;
  const { x, y, z } = accel;
  const pitch = Math.atan2(-y, Math.hypot(x, z)) * deg;
  const roll = Math.atan2(x, z) * deg;
  const g = Math.hypot(x, y, z) || 1;
  const flat = Math.acos(Math.max(-1, Math.min(1, z / g))) * deg;
  return { roll, pitch, flat };
}

/**
 * Seberapa jauh orientasi sekarang menyimpang dari saat kalibrasi, derajat.
 * Lompatan besar berarti ponsel tersenggol atau lepas dari dudukan, dan
 * kalibrasi harus dinyatakan kedaluwarsa.
 */
export function mountDrift(current: Euler, reference: Euler): number {
  const d = (a: number, b: number) => {
    let diff = Math.abs(a - b) % 360;
    if (diff > 180) diff = 360 - diff;
    return diff;
  };
  return Math.max(d(current.roll, reference.roll), d(current.pitch, reference.pitch));
}
