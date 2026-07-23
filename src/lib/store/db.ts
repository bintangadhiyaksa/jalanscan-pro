/**
 * Penyimpanan bertahan di atas IndexedDB.
 *
 * Pembagian yang dijaga ketat: field yang dibutuhkan SEBELUM operator membuka
 * kunci (nama untuk layar masuk, kunci indeks untuk kueri) disimpan apa adanya;
 * seluruh isi pengukuran disegel dengan Vault dan hanya tampak sebagai gumpalan
 * acak. Basis data yang bocor tanpa kata sandi tidak membocorkan satu angka pun.
 */

import { Vault, passwordCheck, type Sealed } from "./crypto";
import type { BumpEvent } from "@/lib/core/bumps";
import type {
  Identity,
  Project,
  SessionMeta,
  Sample,
  StoredCalibration,
  PhotoMeta,
  AppSettings,
  Arah,
} from "./types";

const DB_NAME = "jalanscan";
const DB_VERSION = 3;

/** Kunci tunggal titik simpan; satu perangkat hanya merekam satu sesi pada satu saat. */
const CHECKPOINT_ID = "aktif";

type IdentityRecord = Identity & { saltB64: string; verifier: string };
interface SealedEnvelope {
  id: string;
  sealed: Sealed;
  [index: string]: unknown;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      // Identitas: metadata masuk yang tak rahasia, tak disegel.
      if (!db.objectStoreNames.contains("identities")) {
        db.createObjectStore("identities", { keyPath: "key" });
      }
      // Sisanya menyimpan gumpalan tersegel + field indeks tak rahasia.
      if (!db.objectStoreNames.contains("projects")) {
        const s = db.createObjectStore("projects", { keyPath: "id" });
        s.createIndex("operatorKey", "operatorKey", { unique: false });
      }
      if (!db.objectStoreNames.contains("sessions")) {
        const s = db.createObjectStore("sessions", { keyPath: "id" });
        s.createIndex("projectId", "projectId", { unique: false });
      }
      if (!db.objectStoreNames.contains("samples")) {
        db.createObjectStore("samples", { keyPath: "sessionId" });
      }
      if (!db.objectStoreNames.contains("bumps")) {
        db.createObjectStore("bumps", { keyPath: "sessionId" });
      }
      if (!db.objectStoreNames.contains("photos")) {
        const s = db.createObjectStore("photos", { keyPath: "id" });
        s.createIndex("sessionId", "sessionId", { unique: false });
      }
      if (!db.objectStoreNames.contains("photoBlobs")) {
        db.createObjectStore("photoBlobs", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("calibrations")) {
        const s = db.createObjectStore("calibrations", { keyPath: "id" });
        s.createIndex("operatorKey", "operatorKey", { unique: false });
      }
      if (!db.objectStoreNames.contains("settings")) {
        db.createObjectStore("settings", { keyPath: "operatorKey" });
      }
      // v2: video mentah per sesi (gumpalan tersegel + MIME tak rahasia).
      if (!db.objectStoreNames.contains("sessionVideos")) {
        db.createObjectStore("sessionVideos", { keyPath: "sessionId" });
      }
      // v3: titik simpan rekaman berjalan, agar survei panjang tidak hangus
      // bila tab tertutup, peramban dimuat ulang, atau ponsel kehabisan memori.
      if (!db.objectStoreNames.contains("checkpoints")) {
        db.createObjectStore("checkpoints", { keyPath: "id" });
      }
    };
    // Peningkatan versi tertahan bila tab lain masih memegang versi lama. Tanpa
    // penanganan ini, aplikasi menggantung diam-diam tanpa pesan apa pun.
    req.onblocked = () =>
      reject(
        new Error(
          "Basis data sedang dipakai tab lain dengan versi lama. Tutup tab JalanScan yang lain lalu muat ulang halaman ini.",
        ),
      );
    req.onsuccess = () => {
      const db = req.result;
      // Bila tab lain meningkatkan versi, lepaskan koneksi ini agar tak menghambat.
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(
  store: string,
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = fn(t.objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

function txIndexAll<T>(store: string, index: string, key: IDBValidKey): Promise<T[]> {
  return openDb().then(
    (db) =>
      new Promise<T[]>((resolve, reject) => {
        const t = db.transaction(store, "readonly");
        const req = t.objectStore(store).index(index).getAll(key);
        req.onsuccess = () => resolve(req.result as T[]);
        req.onerror = () => reject(req.error);
      }),
  );
}

/* ------------------------------- identitas ------------------------------- */

export async function listIdentities(): Promise<Identity[]> {
  const recs = await tx<IdentityRecord[]>("identities", "readonly", (s) => s.getAll());
  return recs
    .map(({ saltB64: _s, verifier: _v, ...id }) => id as Identity)
    .sort((a, b) => b.createdAt - a.createdAt);
}

export async function getIdentityRecord(key: string): Promise<IdentityRecord | undefined> {
  return tx<IdentityRecord | undefined>("identities", "readonly", (s) => s.get(key));
}

/**
 * Membuat atau membuka kunci identitas.
 *
 * Untuk sekarang kata sandi apa pun diterima (permintaan: "masukin apa aja dulu
 * gapapa"). Bila identitas baru, kata sandi menetapkan kunci enkripsinya. Bila
 * sudah ada, kata sandi diperiksa terhadap verifier; salah kata sandi tak bisa
 * membuka data lama karena kuncinya tak akan cocok.
 */
export async function loginOrRegister(
  name: string,
  email: string | undefined,
  password: string,
): Promise<{ identity: Identity; vault: Vault; wrongPassword: boolean }> {
  const key = (email?.trim().toLowerCase() || name.trim().toLowerCase()).replace(/\s+/g, "-");
  const existing = await getIdentityRecord(key);

  if (existing) {
    const verifier = await passwordCheck(password, existing.saltB64);
    if (verifier !== existing.verifier) {
      // Kata sandi salah untuk identitas yang ada.
      return { identity: strip(existing), vault: await Vault.create(password), wrongPassword: true };
    }
    const vault = await Vault.unlock(password, existing.saltB64);
    return { identity: strip(existing), vault, wrongPassword: false };
  }

  const vault = await Vault.create(password);
  const verifier = await passwordCheck(password, vault.saltB64);
  const identity: Identity = {
    key,
    name: name.trim(),
    email: email?.trim() || undefined,
    createdAt: Date.now(),
    tutorialSeen: false,
  };
  const rec: IdentityRecord = { ...identity, saltB64: vault.saltB64, verifier };
  await tx("identities", "readwrite", (s) => s.put(rec));
  return { identity, vault, wrongPassword: false };
}

function strip(rec: IdentityRecord): Identity {
  const { saltB64: _s, verifier: _v, ...id } = rec;
  return id as Identity;
}

export async function markTutorialSeen(key: string): Promise<void> {
  const rec = await getIdentityRecord(key);
  if (!rec) return;
  rec.tutorialSeen = true;
  await tx("identities", "readwrite", (s) => s.put(rec));
}

export async function setTutorialUnseen(key: string): Promise<void> {
  const rec = await getIdentityRecord(key);
  if (!rec) return;
  rec.tutorialSeen = false;
  await tx("identities", "readwrite", (s) => s.put(rec));
}

/* -------------------------------- proyek --------------------------------- */

export async function saveProject(vault: Vault, project: Project): Promise<void> {
  const sealed = await vault.seal(project);
  await tx("projects", "readwrite", (s) =>
    s.put({ id: project.id, operatorKey: project.operatorKey, sealed }),
  );
}

export async function listProjects(vault: Vault, operatorKey: string): Promise<Project[]> {
  const recs = await txIndexAll<SealedEnvelope>("projects", "operatorKey", operatorKey);
  const out = await Promise.all(recs.map((r) => vault.open<Project>(r.sealed)));
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getProject(vault: Vault, id: string): Promise<Project | undefined> {
  const rec = await tx<SealedEnvelope | undefined>("projects", "readonly", (s) => s.get(id));
  return rec ? vault.open<Project>(rec.sealed) : undefined;
}

export async function deleteProject(id: string): Promise<void> {
  const sessions = await txIndexAll<SealedEnvelope>("sessions", "projectId", id);
  await Promise.all(sessions.map((s) => deleteSession(s.id)));
  await tx("projects", "readwrite", (s) => s.delete(id));
}

/* -------------------------------- sesi ----------------------------------- */

export async function saveSession(
  vault: Vault,
  meta: SessionMeta,
  samples: Sample[],
  bumps: BumpEvent[] = [],
): Promise<void> {
  const sealedMeta = await vault.seal(meta);
  await tx("sessions", "readwrite", (s) =>
    s.put({ id: meta.id, projectId: meta.projectId, sealed: sealedMeta }),
  );
  const sealedSamples = await vault.seal(samples);
  await tx("samples", "readwrite", (s) => s.put({ sessionId: meta.id, sealed: sealedSamples }));
  const sealedBumps = await vault.seal(bumps);
  await tx("bumps", "readwrite", (s) => s.put({ sessionId: meta.id, sealed: sealedBumps }));
}

/**
 * Perbarui metadata sesi saja (sampel & anomali tidak disentuh). Dipakai untuk
 * melengkapi data turunan pada sesi lama tanpa menyandikan ulang ribuan sampel.
 */
export async function updateSessionMeta(vault: Vault, meta: SessionMeta): Promise<void> {
  const sealed = await vault.seal(meta);
  await tx("sessions", "readwrite", (s) =>
    s.put({ id: meta.id, projectId: meta.projectId, sealed }),
  );
}

export async function getSessionBumps(vault: Vault, sessionId: string): Promise<BumpEvent[]> {
  const rec = await tx<{ sealed: Sealed } | undefined>("bumps", "readonly", (s) => s.get(sessionId));
  return rec ? vault.open<BumpEvent[]>(rec.sealed) : [];
}

export async function listSessions(vault: Vault, projectId: string): Promise<SessionMeta[]> {
  const recs = await txIndexAll<SealedEnvelope>("sessions", "projectId", projectId);
  const out = await Promise.all(recs.map((r) => vault.open<SessionMeta>(r.sealed)));
  return out.sort((a, b) => b.startedAt - a.startedAt);
}

export async function getSessionSamples(vault: Vault, sessionId: string): Promise<Sample[]> {
  const rec = await tx<{ sealed: Sealed } | undefined>("samples", "readonly", (s) =>
    s.get(sessionId),
  );
  return rec ? vault.open<Sample[]>(rec.sealed) : [];
}

export async function deleteSession(sessionId: string): Promise<void> {
  await tx("sessions", "readwrite", (s) => s.delete(sessionId));
  await tx("samples", "readwrite", (s) => s.delete(sessionId));
  await tx("bumps", "readwrite", (s) => s.delete(sessionId));
  await tx("sessionVideos", "readwrite", (s) => s.delete(sessionId)).catch(() => {});
  const photos = await txIndexAll<SealedEnvelope>("photos", "sessionId", sessionId);
  await Promise.all(
    photos.map(async (p) => {
      await tx("photos", "readwrite", (s) => s.delete(p.id));
      await tx("photoBlobs", "readwrite", (s) => s.delete(p.id));
    }),
  );
}

/* -------------------------------- foto ----------------------------------- */

export async function savePhoto(
  vault: Vault,
  meta: PhotoMeta,
  jpeg: Uint8Array,
): Promise<void> {
  const sealedMeta = await vault.seal(meta);
  await tx("photos", "readwrite", (s) =>
    s.put({ id: meta.id, sessionId: meta.sessionId, sealed: sealedMeta }),
  );
  const blob = await vault.sealBytes(jpeg);
  await tx("photoBlobs", "readwrite", (s) => s.put({ id: meta.id, blob }));
}

export async function listPhotos(vault: Vault, sessionId: string): Promise<PhotoMeta[]> {
  const recs = await txIndexAll<SealedEnvelope>("photos", "sessionId", sessionId);
  const out = await Promise.all(recs.map((r) => vault.open<PhotoMeta>(r.sealed)));
  return out.sort((a, b) => a.distanceM - b.distanceM);
}

export async function getPhotoBytes(vault: Vault, id: string): Promise<Uint8Array | null> {
  const rec = await tx<{ blob: string } | undefined>("photoBlobs", "readonly", (s) => s.get(id));
  return rec ? vault.openBytes(rec.blob) : null;
}

/* -------------------------------- video ---------------------------------- */

export async function saveSessionVideo(
  vault: Vault,
  sessionId: string,
  bytes: Uint8Array,
  mime: string,
): Promise<void> {
  const blob = await vault.sealBytes(bytes);
  await tx("sessionVideos", "readwrite", (s) => s.put({ sessionId, blob, mime }));
}

export async function getSessionVideo(
  vault: Vault,
  sessionId: string,
): Promise<{ bytes: Uint8Array; mime: string } | null> {
  const rec = await tx<{ blob: string; mime: string } | undefined>("sessionVideos", "readonly", (s) =>
    s.get(sessionId),
  );
  if (!rec) return null;
  const bytes = await vault.openBytes(rec.blob);
  return bytes ? { bytes, mime: rec.mime } : null;
}

/* --------------------------- titik simpan -------------------------------- */

/**
 * Titik simpan rekaman yang sedang berjalan.
 *
 * Survei jalan berlangsung puluhan menit sambil menyetir; tab yang tertutup,
 * peramban yang memuat ulang, atau ponsel yang kehabisan memori akan menghanguskan
 * seluruh perjalanan bila data hanya ada di memori. Titik simpan ditulis berkala
 * sehingga yang hilang paling banyak beberapa puluh detik terakhir.
 *
 * Foto dan video TIDAK ikut disimpan di sini (terlalu besar untuk ditulis ulang
 * tiap kali); pemulihan menghasilkan sesi berisi data pengukuran saja.
 */
export interface CheckpointInfo {
  sessionId: string;
  projectId: string;
  operatorKey: string;
  arah: Arah;
  lajur: string;
  startedAt: number;
  savedAt: number;
  distanceM: number;
  sampleCount: number;
}

export interface RecordingCheckpoint {
  info: CheckpointInfo;
  samples: Sample[];
  bumps: BumpEvent[];
}

export async function saveCheckpoint(vault: Vault, cp: RecordingCheckpoint): Promise<void> {
  const sealed = await vault.seal(cp);
  await tx("checkpoints", "readwrite", (s) => s.put({ id: CHECKPOINT_ID, sealed }));
}

export async function loadCheckpoint(vault: Vault): Promise<RecordingCheckpoint | null> {
  const rec = await tx<{ sealed: Sealed } | undefined>("checkpoints", "readonly", (s) =>
    s.get(CHECKPOINT_ID),
  );
  if (!rec) return null;
  try {
    return await vault.open<RecordingCheckpoint>(rec.sealed);
  } catch {
    return null; // disegel operator lain / rusak — perlakukan sebagai tiada
  }
}

export async function clearCheckpoint(): Promise<void> {
  await tx("checkpoints", "readwrite", (s) => s.delete(CHECKPOINT_ID)).catch(() => {});
}

/* ----------------------------- kalibrasi --------------------------------- */

export async function saveCalibration(vault: Vault, cal: StoredCalibration): Promise<void> {
  const sealed = await vault.seal(cal);
  await tx("calibrations", "readwrite", (s) =>
    s.put({ id: cal.id, operatorKey: cal.operatorKey, sealed }),
  );
}

export async function latestCalibration(
  vault: Vault,
  operatorKey: string,
): Promise<StoredCalibration | undefined> {
  const recs = await txIndexAll<SealedEnvelope>("calibrations", "operatorKey", operatorKey);
  const out = await Promise.all(recs.map((r) => vault.open<StoredCalibration>(r.sealed)));
  return out.sort((a, b) => b.completedAt - a.completedAt)[0];
}

/* ----------------------------- pengaturan -------------------------------- */

export async function saveSettings(vault: Vault, settings: AppSettings): Promise<void> {
  const sealed = await vault.seal(settings);
  await tx("settings", "readwrite", (s) => s.put({ operatorKey: settings.operatorKey, sealed }));
}

export async function getSettings(
  vault: Vault,
  operatorKey: string,
): Promise<AppSettings | undefined> {
  const rec = await tx<{ sealed: Sealed } | undefined>("settings", "readonly", (s) =>
    s.get(operatorKey),
  );
  return rec ? vault.open<AppSettings>(rec.sealed) : undefined;
}
