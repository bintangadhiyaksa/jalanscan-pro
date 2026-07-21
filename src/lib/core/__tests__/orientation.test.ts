import { describe, it, expect } from "vitest";
import {
  GRAVITY,
  IDENTITY_QUAT,
  MadgwickFusion,
  mountDrift,
  normalizeQuat,
  quatToEuler,
  rotateByQuat,
  solveMountRotation,
  toVehicleFrame,
  levelAnglesFromGravity,
  phoneTiltAngles,
  type MountCalibration,
  type Vec3,
} from "../orientation";

const norm = (v: Vec3) => Math.hypot(v.x, v.y, v.z);

describe("dasar kuaternion", () => {
  it("normalisasi menghasilkan panjang satu", () => {
    const q = normalizeQuat({ w: 2, x: 2, y: 2, z: 2 });
    expect(Math.hypot(q.w, q.x, q.y, q.z)).toBeCloseTo(1, 12);
  });

  it("kuaternion nol jatuh ke identitas alih-alih menghasilkan NaN", () => {
    expect(normalizeQuat({ w: 0, x: 0, y: 0, z: 0 })).toEqual(IDENTITY_QUAT);
  });

  it("identitas berarti seluruh sudut nol", () => {
    const e = quatToEuler(IDENTITY_QUAT);
    expect(e.roll).toBeCloseTo(0, 10);
    expect(e.pitch).toBeCloseTo(0, 10);
    expect(e.yaw).toBeCloseTo(0, 10);
  });

  it("tidak menghasilkan NaN pada pitch tegak lurus", () => {
    // Sudut Euler kehilangan satu derajat kebebasan di sini; hasilnya harus
    // tetap berupa angka, bukan NaN yang menular ke seluruh rekaman.
    const q = normalizeQuat({ w: Math.SQRT1_2, x: 0, y: Math.SQRT1_2, z: 0 });
    const e = quatToEuler(q);
    expect(Number.isFinite(e.roll)).toBe(true);
    expect(Number.isFinite(e.pitch)).toBe(true);
    expect(Number.isFinite(e.yaw)).toBe(true);
    expect(e.pitch).toBeCloseTo(90, 4);
  });

  it("rotasi mempertahankan panjang vektor", () => {
    const q = normalizeQuat({ w: 0.6, x: 0.3, y: -0.5, z: 0.2 });
    const v = { x: 1, y: 2, z: 3 };
    expect(norm(rotateByQuat(v, q))).toBeCloseTo(norm(v), 10);
  });

  it("rotasi identitas tidak mengubah apa pun", () => {
    const v = { x: 1.5, y: -2, z: 0.25 };
    const out = rotateByQuat(v, IDENTITY_QUAT);
    expect(out.x).toBeCloseTo(v.x, 12);
    expect(out.y).toBeCloseTo(v.y, 12);
    expect(out.z).toBeCloseTo(v.z, 12);
  });
});

describe("fusi Madgwick", () => {
  it("mengunci ke tegak saat ponsel diam mendatar", () => {
    const f = new MadgwickFusion(0.5);
    for (let i = 0; i < 2000; i++) {
      f.update({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: GRAVITY }, 1 / 100);
    }
    const e = f.euler;
    expect(Math.abs(e.roll)).toBeLessThan(1);
    expect(Math.abs(e.pitch)).toBeLessThan(1);
  });

  it("mengikuti kemiringan tetap yang terbaca akselerometer", () => {
    const f = new MadgwickFusion(0.5);
    const tilt = (20 * Math.PI) / 180;
    const accel = { x: 0, y: -GRAVITY * Math.sin(tilt), z: GRAVITY * Math.cos(tilt) };

    for (let i = 0; i < 4000; i++) f.update({ x: 0, y: 0, z: 0 }, accel, 1 / 100);
    expect(f.euler.roll).toBeCloseTo(-20, 0);
  });

  it("mengintegrasikan putaran giroskop", () => {
    const f = new MadgwickFusion(0); // tanpa koreksi gravitasi, giroskop murni
    const rate = Math.PI / 4; // 45 derajat per detik terhadap sumbu z

    for (let i = 0; i < 200; i++) {
      f.update({ x: 0, y: 0, z: rate }, { x: 0, y: 0, z: 0 }, 1 / 100);
    }
    expect(f.euler.yaw).toBeCloseTo(90, 0);
  });

  it("mengabaikan selang waktu yang tidak masuk akal", () => {
    const f = new MadgwickFusion();
    const before = f.quaternion;
    f.update({ x: 5, y: 5, z: 5 }, { x: 0, y: 0, z: GRAVITY }, 0);
    f.update({ x: 5, y: 5, z: 5 }, { x: 0, y: 0, z: GRAVITY }, 30);
    expect(f.quaternion).toEqual(before);
  });

  it("kuaternion tetap ternormalkan sepanjang ribuan langkah", () => {
    const f = new MadgwickFusion();
    for (let i = 0; i < 5000; i++) {
      f.update(
        { x: Math.sin(i / 30), y: Math.cos(i / 17), z: Math.sin(i / 11) },
        { x: Math.sin(i / 7), y: 1, z: GRAVITY },
        1 / 60,
      );
    }
    const q = f.quaternion;
    expect(Math.hypot(q.w, q.x, q.y, q.z)).toBeCloseTo(1, 9);
  });
});

describe("kalibrasi pemasangan", () => {
  it("ponsel terpasang tegak lurus memberi rotasi yang mengembalikan sumbu kendaraan", () => {
    // Ponsel dengan sumbu z menghadap ke atas dan sumbu y menghadap ke depan.
    const gravity = { x: 0, y: 0, z: -GRAVITY };
    const forward = { x: 0, y: 1, z: 0 };
    const q = solveMountRotation(gravity, forward);

    const majuKendaraan = rotateByQuat(forward, q);
    expect(majuKendaraan.x).toBeCloseTo(1, 6);
    expect(Math.abs(majuKendaraan.y)).toBeLessThan(1e-6);
    expect(Math.abs(majuKendaraan.z)).toBeLessThan(1e-6);
  });

  it("memindahkan gravitasi ke sumbu tegak kendaraan berapa pun kemiringan ponsel", () => {
    const tilt = (35 * Math.PI) / 180;
    // Ponsel dimiringkan ke belakang di dudukan kaca depan.
    const gravity = { x: 0, y: GRAVITY * Math.sin(tilt), z: -GRAVITY * Math.cos(tilt) };
    const forward = { x: 0, y: Math.cos(tilt), z: Math.sin(tilt) };

    const q = solveMountRotation(gravity, forward);
    const up = rotateByQuat({ x: -gravity.x, y: -gravity.y, z: -gravity.z }, q);

    expect(up.z).toBeCloseTo(GRAVITY, 5);
    expect(Math.abs(up.x)).toBeLessThan(1e-5);
    expect(Math.abs(up.y)).toBeLessThan(1e-5);
  });

  it("tetap bekerja walau arah maju tidak tegak lurus gravitasi", () => {
    // Percepatan saat berjalan lurus selalu tercampur sedikit komponen tegak.
    const gravity = { x: 0, y: 0, z: -GRAVITY };
    const kotor = { x: 0, y: 1, z: 0.3 };
    const q = solveMountRotation(gravity, kotor);

    const maju = rotateByQuat({ x: 0, y: 1, z: 0 }, q);
    expect(maju.x).toBeCloseTo(1, 5);
  });
});

describe("pemindahan ke kerangka kendaraan", () => {
  const cal: MountCalibration = {
    accelBias: { x: 0.1, y: -0.05, z: 0.2 },
    gyroBias: { x: 0, y: 0, z: 0 },
    mountRotation: IDENTITY_QUAT,
    completedAt: Date.now(),
    referenceEuler: { roll: 0, pitch: 0, yaw: 0 },
  };

  it("membuang bias sebelum memutar", () => {
    const out = toVehicleFrame({ x: 0.1, y: -0.05, z: GRAVITY + 0.2 }, cal);
    expect(out.x).toBeCloseTo(0, 10);
    expect(out.y).toBeCloseTo(0, 10);
    expect(out.z).toBeCloseTo(GRAVITY, 10);
  });
});

describe("sudut ter-nol-kan (titik nol kalibrasi)", () => {
  it("membaca nol saat kendaraan datar (gravitasi lurus ke atas)", () => {
    const a = levelAnglesFromGravity({ x: 0, y: 0, z: GRAVITY });
    expect(a.pitch).toBeCloseTo(0, 6);
    expect(a.roll).toBeCloseTo(0, 6);
  });

  it("hidung naik memberi pitch positif", () => {
    // Menanjak 10°: gravitasi condong ke −x sebesar sin(10°).
    const g = { x: -GRAVITY * Math.sin((10 * Math.PI) / 180), y: 0, z: GRAVITY * Math.cos((10 * Math.PI) / 180) };
    expect(levelAnglesFromGravity(g).pitch).toBeCloseTo(10, 4);
  });

  it("miring ke kanan memberi roll positif", () => {
    const g = { x: 0, y: -GRAVITY * Math.sin((7 * Math.PI) / 180), z: GRAVITY * Math.cos((7 * Math.PI) / 180) };
    expect(levelAnglesFromGravity(g).roll).toBeCloseTo(7, 4);
  });

  it("phoneTiltAngles: ponsel tegak lurus gravitasi = kemiringan 90°", () => {
    // Ponsel berdiri: gravitasi sepanjang −y (layar menghadap depan).
    const t = phoneTiltAngles({ x: 0, y: -GRAVITY, z: 0 });
    expect(t.flat).toBeCloseTo(90, 4);
  });
});

describe("deteksi ponsel bergeser", () => {
  const ref = { roll: 10, pitch: -5, yaw: 120 };

  it("nol saat orientasi tidak berubah", () => {
    expect(mountDrift(ref, ref)).toBeCloseTo(0, 12);
  });

  it("mengambil penyimpangan terbesar antara guling dan angguk", () => {
    expect(mountDrift({ roll: 10, pitch: 15, yaw: 120 }, ref)).toBeCloseTo(20, 6);
  });

  it("mengabaikan oleng, karena mobil memang berbelok", () => {
    expect(mountDrift({ roll: 10, pitch: -5, yaw: 300 }, ref)).toBeCloseTo(0, 6);
  });

  it("menangani lompatan melewati batas 360 derajat", () => {
    expect(mountDrift({ roll: 359, pitch: -5, yaw: 0 }, { ...ref, roll: 1 })).toBeCloseTo(2, 6);
  });
});
