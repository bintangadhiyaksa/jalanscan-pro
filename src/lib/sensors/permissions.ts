/**
 * Perizinan sensor.
 *
 * iOS menuntut isyarat pengguna eksplisit untuk sensor gerak (DeviceMotionEvent
 * .requestPermission), yang tidak ada di Android maupun desktop. Modul ini
 * menyeragamkan perbedaan itu agar sisa aplikasi memperlakukan izin sebagai satu
 * konsep, dan mendeteksi kapan sebuah sensor memang tak tersedia.
 */

export type PermissionKind = "lokasi" | "gerak" | "kamera";
export type PermissionState = "belum" | "diminta" | "diberi" | "ditolak" | "tak_tersedia";

export interface PermissionStatus {
  lokasi: PermissionState;
  gerak: PermissionState;
  kamera: PermissionState;
}

interface MotionPermissionApi {
  requestPermission?: () => Promise<"granted" | "denied">;
}

export function motionNeedsPrompt(): boolean {
  return (
    typeof DeviceMotionEvent !== "undefined" &&
    typeof (DeviceMotionEvent as unknown as MotionPermissionApi).requestPermission === "function"
  );
}

export async function requestMotion(): Promise<PermissionState> {
  if (typeof DeviceMotionEvent === "undefined") return "tak_tersedia";
  const api = DeviceMotionEvent as unknown as MotionPermissionApi;
  if (typeof api.requestPermission === "function") {
    try {
      const res = await api.requestPermission();
      return res === "granted" ? "diberi" : "ditolak";
    } catch {
      return "ditolak";
    }
  }
  // Android/desktop: tak ada prompt; anggap tersedia bila peristiwanya ada.
  return "diberi";
}

export async function requestLocation(): Promise<PermissionState> {
  if (typeof navigator === "undefined" || !navigator.geolocation) return "tak_tersedia";
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      () => resolve("diberi"),
      (err) => resolve(err.code === err.PERMISSION_DENIED ? "ditolak" : "diberi"),
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  });
}

export async function requestCamera(): Promise<PermissionState> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    return "tak_tersedia";
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
    stream.getTracks().forEach((t) => t.stop());
    return "diberi";
  } catch (e) {
    const name = (e as DOMException)?.name;
    if (name === "NotAllowedError" || name === "SecurityError") return "ditolak";
    return "tak_tersedia";
  }
}

/** Membaca status izin tanpa memicu prompt, bila Permissions API tersedia. */
export async function queryPermissions(): Promise<Partial<PermissionStatus>> {
  const out: Partial<PermissionStatus> = {};
  if (typeof navigator === "undefined" || !navigator.permissions?.query) return out;
  try {
    const geo = await navigator.permissions.query({ name: "geolocation" as PermissionName });
    out.lokasi = geo.state === "granted" ? "diberi" : geo.state === "denied" ? "ditolak" : "belum";
  } catch {
    /* sebagian peramban tak mendukung kueri geolokasi */
  }
  try {
    const cam = await navigator.permissions.query({ name: "camera" as PermissionName });
    out.kamera = cam.state === "granted" ? "diberi" : cam.state === "denied" ? "ditolak" : "belum";
  } catch {
    /* Firefox tak mendukung kueri kamera */
  }
  return out;
}
