"use client";

import { useEffect, useState } from "react";
import { useApp } from "@/state/AppContext";
import { Field, TopBar, Toggle, Segmented, Eyebrow } from "@/components/ui";
import { storageInfo, requestPersistence, formatBytes, type StorageInfo } from "@/lib/storage";
import { hasGoogleMaps } from "@/lib/maps/google";
import { planShot } from "@/lib/core/geometry";
import { requestNotify } from "@/lib/notify";
import type { Nav } from "./nav";

export function Settings({ nav }: { nav: Nav }) {
  const { settings, updateSettings, identity, logout, replayTutorial } = useApp();
  const [store, setStore] = useState<StorageInfo>({ usage: null, quota: null, free: null, persisted: false });
  useEffect(() => {
    storageInfo().then(setStore);
  }, []);
  if (!settings) return null;

  const th = settings.thresholds;
  const sp = settings.speedPolicy;
  let leadPreview = 0;
  try {
    leadPreview = planShot(sp.targetKmh, settings.mount).leadTime;
  } catch {
    leadPreview = 0;
  }

  return (
    <div className="screen">
      <TopBar title="Pengaturan" onBack={nav.pop} />
      <div className="screen-scroll">
        <div className="container stack" style={{ gap: "1.4rem" }}>
          {/* Ambang IRI */}
          <section className="stack" style={{ gap: "0.7rem" }}>
            <Eyebrow>Ambang IRI (m/km)</Eyebrow>
            <p className="muted" style={{ fontSize: "0.8rem", margin: 0 }}>
              Batas kelas kondisi. Di bawah “Baik” = baik; di atas “Rusak ringan” = rusak berat.
            </p>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "0.5rem" }}>
              <Field label="Baik <">
                <input className="input mono" type="number" step="0.5" value={th.baik} onChange={(e) => updateSettings({ thresholds: { ...th, baik: Number(e.target.value) } })} />
              </Field>
              <Field label="Sedang <">
                <input className="input mono" type="number" step="0.5" value={th.sedang} onChange={(e) => updateSettings({ thresholds: { ...th, sedang: Number(e.target.value) } })} />
              </Field>
              <Field label="R.ringan <">
                <input className="input mono" type="number" step="0.5" value={th.rusakRingan} onChange={(e) => updateSettings({ thresholds: { ...th, rusakRingan: Number(e.target.value) } })} />
              </Field>
            </div>
          </section>

          {/* Kecepatan */}
          <section className="stack" style={{ gap: "0.7rem" }}>
            <Eyebrow>Kecepatan survei</Eyebrow>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.5rem" }}>
              <Field label="Target (km/j)">
                <input className="input mono" type="number" value={sp.targetKmh} onChange={(e) => updateSettings({ speedPolicy: { ...sp, targetKmh: Number(e.target.value) } })} />
              </Field>
              <Field label="Toleransi ±">
                <input className="input mono" type="number" value={sp.toleranceKmh} onChange={(e) => updateSettings({ speedPolicy: { ...sp, toleranceKmh: Number(e.target.value) } })} />
              </Field>
            </div>
            <div className="field">
              <span className="label">Mulai merekam</span>
              <Segmented
                value={sp.mode}
                onChange={(m) => updateSettings({ speedPolicy: { ...sp, mode: m } })}
                options={[
                  { value: "saat_stabil", label: "Saat 60 stabil" },
                  { value: "dari_nol", label: "Dari 0 (akselerasi)" },
                ]}
              />
              <span className="muted" style={{ fontSize: "0.75rem" }}>
                “Saat stabil” menunggu kecepatan mapan di jendela sebelum menghitung IRI. “Dari nol” merekam sejak tombol ditekan.
              </span>
            </div>
            <Field label={`Peringatan setelah menyimpang ${(sp.warnAfterMs / 1000).toFixed(1)} dtk`}>
              <input type="range" min={500} max={5000} step={250} value={sp.warnAfterMs} onChange={(e) => updateSettings({ speedPolicy: { ...sp, warnAfterMs: Number(e.target.value) } })} />
            </Field>
            <Toggle label="Getar & peringatan kecepatan" hint="Getarkan ponsel saat kecepatan keluar jendela." checked={settings.hapticWarnings} onChange={(v) => updateSettings({ hapticWarnings: v })} />
          </section>

          {/* Ambang keparahan lubang */}
          <section className="stack" style={{ gap: "0.7rem" }}>
            <Eyebrow>Keparahan lubang (g ternormalkan)</Eyebrow>
            <p className="muted" style={{ fontSize: "0.8rem", margin: 0 }}>
              Ambang klasifikasi guncangan: ringan/sedang/berat. Dinormalkan ke 60 km/j agar tak bergantung kecepatan menyetir.
            </p>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "0.5rem" }}>
              <Field label="Ringan ≥">
                <input className="input mono" type="number" step="0.05" value={settings.bumpThresholds.ringan} onChange={(e) => updateSettings({ bumpThresholds: { ...settings.bumpThresholds, ringan: Number(e.target.value) } })} />
              </Field>
              <Field label="Sedang ≥">
                <input className="input mono" type="number" step="0.05" value={settings.bumpThresholds.sedang} onChange={(e) => updateSettings({ bumpThresholds: { ...settings.bumpThresholds, sedang: Number(e.target.value) } })} />
              </Field>
              <Field label="Berat ≥">
                <input className="input mono" type="number" step="0.05" value={settings.bumpThresholds.berat} onChange={(e) => updateSettings({ bumpThresholds: { ...settings.bumpThresholds, berat: Number(e.target.value) } })} />
              </Field>
            </div>
            <p className="muted" style={{ fontSize: "0.74rem", margin: 0 }}>Berlaku untuk proyek BARU (tiap proyek menyimpan ambangnya sendiri agar dapat diaudit).</p>
          </section>

          {/* Geometri kamera & kendaraan (akurasi rewind foto) */}
          <section className="stack" style={{ gap: "0.7rem" }}>
            <Eyebrow>Geometri kamera & kendaraan</Eyebrow>
            <p className="muted" style={{ fontSize: "0.8rem", margin: 0 }}>
              Dipakai menghitung MUNDUR foto: saat guncangan terasa, lubang sudah di bawah mobil, jadi foto diambil dari beberapa saat sebelumnya. Makin tepat ukuran ini, makin pas foto menangkap lubang. Di {settings.speedPolicy.targetKmh} km/j ≈ {leadPreview.toFixed(2)} dtk mundur.
            </p>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.5rem" }}>
              <Field label="Tinggi kamera (m)">
                <input className="input mono" type="number" step="0.05" value={settings.mount.cameraHeight} onChange={(e) => updateSettings({ mount: { ...settings.mount, cameraHeight: Number(e.target.value) } })} />
              </Field>
              <Field label="Tinggi ujung kap (m)">
                <input className="input mono" type="number" step="0.05" value={settings.mount.hoodHeight} onChange={(e) => updateSettings({ mount: { ...settings.mount, hoodHeight: Number(e.target.value) } })} />
              </Field>
              <Field label="Kamera→ujung kap (m)">
                <input className="input mono" type="number" step="0.1" value={settings.mount.hoodDistance} onChange={(e) => updateSettings({ mount: { ...settings.mount, hoodDistance: Number(e.target.value) } })} />
              </Field>
              <Field label="Kamera→as roda depan (m)">
                <input className="input mono" type="number" step="0.1" value={settings.mount.axleDistance} onChange={(e) => updateSettings({ mount: { ...settings.mount, axleDistance: Number(e.target.value) } })} />
              </Field>
            </div>
          </section>

          {/* Foto & video */}
          <section className="stack" style={{ gap: "0.7rem" }}>
            <Eyebrow>Foto & video</Eyebrow>
            <Toggle label="Foto otomatis saat ada lubang" hint="Ambil foto (mundur sesuai kecepatan) hanya untuk bump yang cukup parah." checked={settings.photoOnAnomaly} onChange={(v) => updateSettings({ photoOnAnomaly: v })} />
            {settings.photoOnAnomaly && (
              <div className="field">
                <span className="label">Foto hanya bila keparahan minimal</span>
                <Segmented
                  value={settings.photoMinSeverity}
                  onChange={(v) => updateSettings({ photoMinSeverity: v })}
                  options={[
                    { value: "ringan" as const, label: "Ringan (semua)" },
                    { value: "sedang" as const, label: "Sedang" },
                    { value: "berat" as const, label: "Berat" },
                  ]}
                />
                <span className="muted" style={{ fontSize: "0.75rem" }}>
                  Bump kecil di bawah ambang ini tidak difoto — foto hanya untuk lubang yang berarti.
                </span>
              </div>
            )}
            <Field label={`Foto rutin tiap ${settings.photoIntervalM} m`} hint="Foto berkala per jarak, terpisah dari foto lubang. 0 = mati.">
              <input type="range" min={0} max={2000} step={100} value={settings.photoIntervalM} onChange={(e) => updateSettings({ photoIntervalM: Number(e.target.value) })} />
            </Field>
            <Toggle label="Simpan video mentah" hint="Selain data terekap. Menambah ukuran ekspor secara signifikan." checked={settings.saveVideo} onChange={(v) => updateSettings({ saveVideo: v })} />
            {settings.saveVideo && (
              <Field
                label={`Batas ukuran video ${settings.videoMaxMb} MB`}
                hint="Video ditahan di memori sampai sesi berhenti. Saat batas tercapai, video berhenti sendiri — pengukuran IRI dan foto tetap jalan. Pada 2,5 Mbps, 300 MB ≈ 16 menit."
              >
                <input
                  type="range"
                  min={50}
                  max={1000}
                  step={50}
                  value={settings.videoMaxMb}
                  onChange={(e) => updateSettings({ videoMaxMb: Number(e.target.value) })}
                />
              </Field>
            )}
            <Toggle
              label="Notifikasi gawat darurat"
              hint="Getar kuat + notifikasi saat lubang BERAT terdeteksi ketika merekam."
              checked={settings.urgentNotify}
              onChange={async (v) => {
                if (v) await requestNotify();
                updateSettings({ urgentNotify: v });
              }}
            />
          </section>

          {/* Analisis & akurasi */}
          <section className="stack" style={{ gap: "0.7rem" }}>
            <Eyebrow>Analisis & akurasi (IRI)</Eyebrow>
            <Field
              label={`Koefisien kalibrasi K = ${settings.iriCoefficient.toFixed(2)}`}
              hint="IRI dilaporkan = IRI model × K. Setel 1,00 bila belum dikalibrasi. Ubah untuk menyetarakan ke alat acuan. Berlaku untuk proyek BARU."
            >
              <input type="range" min={0.5} max={2} step={0.01} value={settings.iriCoefficient} onChange={(e) => updateSettings({ iriCoefficient: Number(e.target.value) })} />
            </Field>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.5rem" }}>
              <Field label="Panjang segmen halus (m)" hint="Untuk grafik & tabel rinci.">
                <input className="input mono" type="number" min={5} max={100} step={5} value={settings.segmentLengthM} onChange={(e) => updateSettings({ segmentLengthM: Math.max(5, Number(e.target.value)) })} />
              </Field>
              <Field label="Panjang seksi laporan (m)">
                <input className="input mono" type="number" min={20} max={500} step={10} value={settings.sectionLengthM} onChange={(e) => updateSettings({ sectionLengthM: Math.max(20, Number(e.target.value)) })} />
              </Field>
            </div>
            <Field label={`Segmen perlu perhatian di laporan: ${settings.concernCount}`}>
              <input type="range" min={3} max={30} step={1} value={settings.concernCount} onChange={(e) => updateSettings({ concernCount: Number(e.target.value) })} />
            </Field>
          </section>

          {/* Tampilan & akun */}
          <section className="stack" style={{ gap: "0.7rem" }}>
            <Eyebrow>Tampilan & akun</Eyebrow>
            <div className="field">
              <span className="label">Tema</span>
              <Segmented
                value={settings.theme}
                onChange={(t) => updateSettings({ theme: t })}
                options={[
                  { value: "auto", label: "Ikuti sistem" },
                  { value: "dark", label: "Gelap" },
                  { value: "light", label: "Terang" },
                ]}
              />
            </div>
            <Field label="Nama perusahaan (kop laporan)">
              <input className="input" value={settings.companyName ?? ""} onChange={(e) => updateSettings({ companyName: e.target.value })} placeholder="mis. PT Jalan Sejahtera" />
            </Field>
            <button
              className="btn btn-block"
              onClick={() => {
                replayTutorial();
                nav.reset({ name: "home" });
              }}
            >
              Tonton ulang tutorial
            </button>
          </section>

          {/* Pemasangan & peta */}
          <section className="stack" style={{ gap: "0.7rem" }}>
            <Eyebrow>Pemasangan & peta</Eyebrow>

            <Toggle
              label="Mode demo (simulasi)"
              hint="MATIKAN untuk pemakaian nyata di HP. Nyalakan hanya untuk mencoba di komputer tanpa sensor."
              checked={settings.demoMode}
              onChange={(v) => updateSettings({ demoMode: v })}
            />
            {settings.demoMode && (
              <div className="card card-pad" style={{ background: "var(--sedang-bg)", borderColor: "var(--sedang)", color: "var(--sedang)", fontSize: "0.82rem" }}>
                ⚠ Mode demo aktif — data berasal dari simulasi, bukan sensor asli. Matikan sebelum survei sungguhan.
              </div>
            )}

            <div className="card card-pad" style={{ display: "flex", alignItems: "center", gap: "0.7rem" }}>
              <span className={`dot ${hasGoogleMaps() ? "ok" : "warn"}`} style={{ width: 11, height: 11 }} />
              <div style={{ flex: 1, fontSize: "0.85rem" }}>
                Peta: <b>{hasGoogleMaps() ? "Google Maps" : "MapLibre (gratis)"}</b>
                <div className="muted" style={{ fontSize: "0.76rem" }}>
                  {hasGoogleMaps()
                    ? "Kunci Google terpasang."
                    : "Isi NEXT_PUBLIC_GOOGLE_MAPS_KEY di .env.local untuk memakai Google Maps."}
                </div>
              </div>
            </div>

            <details className="card card-pad">
              <summary style={{ cursor: "pointer", fontWeight: 600 }}>Cara pakai di iPhone / Android</summary>
              <ol className="muted" style={{ margin: "0.7rem 0 0", paddingLeft: "1.1rem", fontSize: "0.85rem", lineHeight: 1.7 }}>
                <li>Aplikasi harus diakses lewat <b>HTTPS</b> — sensor gerak iOS menolak HTTP biasa.</li>
                <li>
                  Cara tercepat: sebar ke <b>Vercel</b> (gratis) → dapat alamat https, buka di HP.
                  Atau untuk uji cepat di WiFi yang sama, jalankan <span className="mono">npm run tunnel</span> lalu
                  buka alamat <span className="mono">loca.lt</span> yang muncul.
                </li>
                <li>Di iPhone (Safari): tombol <b>Bagikan</b> → <b>Tambahkan ke Layar Utama</b>.</li>
                <li>Buka dari ikon layar utama → izinkan Lokasi, Gerak & Kamera saat diminta.</li>
              </ol>
            </details>
          </section>

          <div className="card card-pad">
            <div className="label" style={{ marginBottom: 6 }}>Penyimpanan perangkat</div>
            <div className="mono" style={{ fontSize: "0.78rem", display: "flex", gap: 14, flexWrap: "wrap" }}>
              <span>terpakai <b>{formatBytes(store.usage)}</b></span>
              <span>sisa <b>{formatBytes(store.free)}</b></span>
              <span className="muted">kuota {formatBytes(store.quota)}</span>
            </div>
            <div className="muted" style={{ fontSize: "0.73rem", marginTop: 6, lineHeight: 1.55 }}>
              {store.persisted
                ? "Data ditandai TETAP — peramban tidak akan menghapusnya sendiri saat ruang menipis."
                : "Data BELUM ditandai tetap. Peramban boleh menghapus seluruh hasil survei saat ruang menipis, tanpa peringatan."}
            </div>
            {!store.persisted && (
              <button
                className="btn btn-block"
                style={{ marginTop: 8, minHeight: 40 }}
                onClick={async () => {
                  await requestPersistence();
                  setStore(await storageInfo());
                }}
              >
                Amankan data di perangkat ini
              </button>
            )}
          </div>

          <div className="card card-pad" style={{ display: "flex", alignItems: "center", gap: "0.7rem" }}>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 600 }}>{identity?.name}</div>
              {identity?.email && <div className="muted" style={{ fontSize: "0.8rem" }}>{identity.email}</div>}
            </div>
            <button className="btn btn-danger" onClick={logout}>Keluar</button>
          </div>

          <p className="muted" style={{ fontSize: "0.72rem", textAlign: "center" }}>
            JalanScan Pro · data terenkripsi AES-256 di perangkat · ekspor bertanda tangan Ed25519
          </p>
          <p className="muted mono" style={{ fontSize: "0.68rem", textAlign: "center", marginTop: "-0.6rem" }}>
            versi build {process.env.BUILD_TIME ? new Date(process.env.BUILD_TIME).toLocaleString("id-ID") : "?"} · {process.env.BUILD_COMMIT ?? "?"}
          </p>
          <div style={{ height: "1.5rem" }} />
        </div>
      </div>
    </div>
  );
}
