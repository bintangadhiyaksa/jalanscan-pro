# JalanScan Pro

Profilometer jalan berbasis ponsel. Ponsel dipasang di kaca depan mobil,
akselerometer + GPS membaca ketidakrataan jalan, lalu aplikasi menghitung
**IRI (International Roughness Index)** beserta foto anomali dan laporan lengkap.

## Pakai beneran (bukan demo)

Aplikasi memakai **sensor asli secara default**. "Mode demo" (simulasi) MATI
kecuali kamu nyalakan sendiri di **Setelan** — hanya untuk mencoba di komputer
yang tak punya sensor.

Syarat sensor gerak & kamera di iOS/Android: aplikasi **harus lewat HTTPS**.
Di `http://localhost` sensor gerak iPhone akan ditolak.

### Sebar ke Vercel (disarankan)

1. Buat repo Git dan push proyek ini.
2. Buka [vercel.com](https://vercel.com) → **New Project** → impor repo → **Deploy**.
   (Next.js terdeteksi otomatis; tak perlu setelan khusus.)
3. Buka alamat `https://<proyek>.vercel.app` di HP.
4. iPhone (Safari): **Bagikan → Tambahkan ke Layar Utama**. Buka dari ikon,
   lalu izinkan **Lokasi, Gerak, dan Kamera** saat diminta.

### Uji cepat di WiFi yang sama (tanpa sebar)

```bash
npm run dev        # jalankan server
npm run tunnel     # di terminal lain → dapat alamat https://xxx.loca.lt
```

Buka alamat `loca.lt` itu di HP. (Tunnel mengekspos server lokalmu ke internet
selama berjalan — matikan bila selesai.)

## Google Maps (opsional)

Tanpa kunci, peta memakai MapLibre gratis. Untuk memakai Google Maps:

```bash
cp .env.local.example .env.local
# isi NEXT_PUBLIC_GOOGLE_MAPS_KEY=... lalu jalankan/-build ulang
```

Kunci dari [Google Cloud Console](https://console.cloud.google.com) → aktifkan
**Maps JavaScript API** + penagihan, lalu batasi kunci ke domain aplikasimu.
Di Vercel, set variabel lingkungan yang sama di **Project Settings → Environment Variables**.

## Perintah

| Perintah | Fungsi |
|---|---|
| `npm run dev` | Server pengembangan (http://localhost:3000) |
| `npm run dev:https` | Server dengan HTTPS lokal (sensor iOS di WiFi sama) |
| `npm run tunnel` | Alamat HTTPS publik sementara untuk uji HP |
| `npm run build` / `npm start` | Build & jalankan produksi |
| `npm test` | Uji inti pengukuran (Vitest) |
| `npm run icons` | Bangun ulang ikon PNG dari SVG |

## Cara kerja singkat

1. **Masuk** (nama + kata sandi; data terenkripsi AES-256 di perangkat).
2. **Kalibrasi** — memulihkan sudut pemasangan ponsel dari gravitasi.
3. **Rekam** — HUD menampilkan kecepatan, IRI langsung, dan **tinggi profil jalan
   dalam mm/cm**; peta menampilkan rute berwarna per kondisi; foto anomali diambil
   otomatis (mundur ~0,6 dtk agar lubang masih di bingkai) dan foto tiap kilometer.
4. **Ringkasan & ekspor** — ZIP berisi CSV, GeoJSON, laporan HTML, foto, dan
   **manifest bertanda tangan Ed25519** (bukti data tak diubah).

Angka **cIRI** (pascaproses quarter-car golden car) adalah angka laporan; **eIRI**
langsung di layar adalah estimasi cepat. Data mentah lengkap tersimpan sehingga
hasil dapat dihitung ulang dan diaudit.
