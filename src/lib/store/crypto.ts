/**
 * Kriptografi di sisi perangkat.
 *
 * Data survei bersifat rahasia — sebelum diserahkan, angkanya bisa memengaruhi
 * anggaran pemeliharaan miliaran rupiah. Maka seluruh isi yang bertahan
 * dienkripsi diam (at rest) dengan AES-256-GCM, dan kuncinya diturunkan dari
 * kata sandi operator memakai PBKDF2. Tanpa kata sandi, isi basis data hanya
 * gumpalan acak.
 *
 * Berkas ekspor ditandatangani dengan Ed25519 sehingga penerima dapat
 * membuktikan datanya tidak diubah setelah keluar dari perangkat.
 *
 * Semua lewat WebCrypto bawaan peramban; tidak ada pustaka kripto pihak ketiga.
 */

const enc = new TextEncoder();
const dec = new TextDecoder();

const PBKDF2_ITERATIONS = 210_000; // sejalan anjuran OWASP untuk PBKDF2-SHA256
const SALT_BYTES = 16;
const IV_BYTES = 12;

export interface Sealed {
  /** Gumpalan tersandi: salt ‖ iv ‖ ciphertext, disandikan base64. */
  blob: string;
  v: 1;
}

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

function fromBase64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/**
 * Menurunkan kunci AES dari kata sandi dan salt.
 * Salt yang sama menghasilkan kunci yang sama, jadi salt disimpan bersama data.
 */
async function deriveKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey(
    "raw",
    enc.encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: salt as BufferSource,
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/**
 * Kunci sesi yang sudah diturunkan, dipegang di memori selama operator masuk.
 *
 * Menyimpan CryptoKey (bukan kata sandinya) berarti kata sandi mentah hanya ada
 * sesaat saat login, lalu hilang. Salt tetap sehingga membuka kembali basis
 * data yang sama menghasilkan kunci yang cocok.
 */
export class Vault {
  private constructor(
    private readonly key: CryptoKey,
    readonly salt: Uint8Array,
  ) {}

  /** Membuka vault untuk operator baru: membangkitkan salt segar. */
  static async create(password: string): Promise<Vault> {
    const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
    return new Vault(await deriveKey(password, salt), salt);
  }

  /** Membuka kembali vault yang ada memakai salt tersimpan. */
  static async unlock(password: string, saltB64: string): Promise<Vault> {
    const salt = fromBase64(saltB64);
    return new Vault(await deriveKey(password, salt), salt);
  }

  get saltB64(): string {
    return toBase64(this.salt);
  }

  async seal(data: unknown): Promise<Sealed> {
    const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
    const plaintext = enc.encode(JSON.stringify(data));
    const cipher = new Uint8Array(
      await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv as BufferSource }, this.key, plaintext),
    );

    const packed = new Uint8Array(this.salt.length + iv.length + cipher.length);
    packed.set(this.salt, 0);
    packed.set(iv, this.salt.length);
    packed.set(cipher, this.salt.length + iv.length);
    return { blob: toBase64(packed), v: 1 };
  }

  async open<T>(sealed: Sealed): Promise<T> {
    const packed = fromBase64(sealed.blob);
    const iv = packed.slice(SALT_BYTES, SALT_BYTES + IV_BYTES);
    const cipher = packed.slice(SALT_BYTES + IV_BYTES);
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: iv as BufferSource },
      this.key,
      cipher as BufferSource,
    );
    return JSON.parse(dec.decode(plain)) as T;
  }

  /** Menyandikan gumpalan biner (mis. bingkai JPEG) alih-alih JSON. */
  async sealBytes(bytes: Uint8Array): Promise<string> {
    const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
    const cipher = new Uint8Array(
      await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv as BufferSource }, this.key, bytes as BufferSource),
    );
    const packed = new Uint8Array(iv.length + cipher.length);
    packed.set(iv, 0);
    packed.set(cipher, iv.length);
    return toBase64(packed);
  }

  async openBytes(blob: string): Promise<Uint8Array> {
    const packed = fromBase64(blob);
    const iv = packed.slice(0, IV_BYTES);
    const cipher = packed.slice(IV_BYTES);
    return new Uint8Array(
      await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: iv as BufferSource },
        this.key,
        cipher as BufferSource,
      ),
    );
  }
}

/** Pemeriksa kata sandi: hash yang disimpan tak bisa dibalik ke kata sandinya. */
export async function passwordCheck(password: string, saltB64: string): Promise<string> {
  const salt = fromBase64(saltB64);
  const baseKey = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: salt as BufferSource, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
    baseKey,
    256,
  );
  return toBase64(new Uint8Array(bits));
}

/** Sidik SHA-256 sebuah gumpalan, disandikan heksadesimal — untuk manifest ekspor. */
export async function sha256Hex(bytes: Uint8Array | string): Promise<string> {
  const data = typeof bytes === "string" ? enc.encode(bytes) : bytes;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data as BufferSource));
  return Array.from(digest)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export interface SigningKeyPair {
  publicKeyB64: string;
  privateKey: CryptoKey;
}

/**
 * Membangkitkan pasangan kunci Ed25519 untuk menandatangani ekspor.
 *
 * Kunci publik disematkan di manifest agar penerima dapat memverifikasi tanpa
 * bertukar apa pun lebih dulu; ini membuktikan integritas (data tidak diubah),
 * bukan identitas — penambatan ke identitas tepercaya adalah pekerjaan lanjutan.
 */
export async function generateSigningKeys(): Promise<SigningKeyPair> {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  return { publicKeyB64: toBase64(raw), privateKey: pair.privateKey };
}

export async function signBytes(privateKey: CryptoKey, bytes: Uint8Array | string): Promise<string> {
  const data = typeof bytes === "string" ? enc.encode(bytes) : bytes;
  const sig = new Uint8Array(
    await crypto.subtle.sign({ name: "Ed25519" }, privateKey, data as BufferSource),
  );
  return toBase64(sig);
}

export async function verifySignature(
  publicKeyB64: string,
  signatureB64: string,
  bytes: Uint8Array | string,
): Promise<boolean> {
  const data = typeof bytes === "string" ? enc.encode(bytes) : bytes;
  const key = await crypto.subtle.importKey(
    "raw",
    fromBase64(publicKeyB64) as BufferSource,
    { name: "Ed25519" },
    false,
    ["verify"],
  );
  return crypto.subtle.verify(
    { name: "Ed25519" },
    key,
    fromBase64(signatureB64) as BufferSource,
    data as BufferSource,
  );
}

export { toBase64, fromBase64 };
