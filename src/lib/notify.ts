/**
 * Notifikasi lokal (Web Notifications API) untuk peringatan gawat darurat.
 *
 * Sengaja best-effort: di iOS Safari notifikasi web hanya jalan bila aplikasi
 * dipasang ke Layar Utama (PWA) dan versi cukup baru. Karena itu peringatan
 * utama tetap berupa getaran + tampilan di layar; notifikasi ini pelengkap agar
 * tetap terlihat bila operator sempat memindah tab.
 */

export function notifySupported(): boolean {
  return typeof window !== "undefined" && "Notification" in window;
}

export async function requestNotify(): Promise<boolean> {
  try {
    if (!notifySupported()) return false;
    if (Notification.permission === "granted") return true;
    if (Notification.permission === "denied") return false;
    const p = await Notification.requestPermission();
    return p === "granted";
  } catch {
    return false;
  }
}

export function notify(title: string, body: string): void {
  try {
    if (notifySupported() && Notification.permission === "granted") {
      new Notification(title, { body, tag: "jalanscan-urgent" });
    }
  } catch {
    /* diabaikan — bukan jalur kritis */
  }
}
