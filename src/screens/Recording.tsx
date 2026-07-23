"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useApp } from "@/state/AppContext";
import {
  getProject,
  saveSession,
  savePhoto,
  saveSessionVideo,
  saveCheckpoint,
  clearCheckpoint,
} from "@/lib/store/db";
import { newId } from "@/lib/defaults";
import {
  DeviceSensorSource,
  SimulatedSensorSource,
  type SensorSource,
} from "@/lib/sensors/stream";
import { requestMotion } from "@/lib/sensors/permissions";
import { notify } from "@/lib/notify";
import { storageInfo, judgeStorage, requestPersistence, type StorageVerdict } from "@/lib/storage";
import { stampPhoto, clockOf } from "@/lib/recording/stamp";
import { Recorder, type LiveTelemetry, type PhotoCapture } from "@/lib/recording/recorder";
import { startCamera, startSimulatedCamera, type CameraController } from "@/lib/recording/camera";
import { analyzeSession, perKmIri } from "@/lib/recording/analysis";
import { planShot, DEFAULT_MOUNT } from "@/lib/core/geometry";
import { estimateSampleHz } from "@/lib/recording/analysis";
import { classifyIri, CONDITION_LABEL, type ConditionClass } from "@/lib/core/iri";
import { fixQuality, formatStationing } from "@/lib/core/geo";
import type { Project, Arah, SessionMeta, PhotoMeta, Sample } from "@/lib/store/types";
import type { BumpEvent } from "@/lib/core/bumps";
import { RouteMap } from "@/components/RouteMap";
import type { MapPoint } from "@/components/MapCanvas";
import { LiveChart, type LiveChartHandle } from "@/components/LiveChart";
import type { Nav } from "./nav";

const CONDITION_COLOR: Record<ConditionClass, string> = {
  baik: "#35c08c",
  sedang: "#e7ae43",
  rusak_ringan: "#e97f3f",
  rusak_berat: "#eb5b4c",
};

const BUMP_COLOR: Record<"ringan" | "sedang" | "berat", string> = {
  ringan: "#e7ae43",
  sedang: "#e97f3f",
  berat: "#eb5b4c",
};

export function Recording({
  nav,
  projectId,
  arah,
  lajur,
}: {
  nav: Nav;
  projectId: string;
  arah: Arah;
  lajur: string;
}) {
  const { vault, identity, settings, calibration } = useApp();
  const [project, setProject] = useState<Project | null>(null);
  const [phase, setPhase] = useState<"idle" | "recording" | "saving">("idle");
  const [tele, setTele] = useState<LiveTelemetry | null>(null);
  const [points, setPoints] = useState<MapPoint[]>([]);
  const [flash, setFlash] = useState<BumpEvent | null>(null);
  const [battery, setBattery] = useState<number | null>(null);
  const [sensorError, setSensorError] = useState<string | null>(null);
  const [videoNote, setVideoNote] = useState<string | null>(null);
  const [videoMb, setVideoMb] = useState<number | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  /** Terisi begitu sesi tersimpan — pembeda "sesi selamat" vs "sesi gagal". */
  const [savedSessionId, setSavedSessionId] = useState<string | null>(null);
  const [storage, setStorage] = useState<{ verdict: StorageVerdict; message: string; persisted: boolean }>({
    verdict: "tidak_diketahui",
    message: "Memeriksa ruang penyimpanan…",
    persisted: false,
  });

  const sourceRef = useRef<SensorSource | null>(null);
  const cameraRef = useRef<CameraController | null>(null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const recorderRef = useRef<Recorder | null>(null);
  const chartRef = useRef<LiveChartHandle | null>(null);
  const teleRef = useRef<LiveTelemetry | null>(null);
  const photosRef = useRef<PhotoCapture[]>([]);
  const bumpsRef = useRef<BumpEvent[]>([]);
  const lastWarnRef = useRef(0);
  const noDataTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);

  useEffect(() => {
    if (vault) getProject(vault, projectId).then((p) => p && setProject(p));
  }, [vault, projectId]);

  // Ruang penyimpanan diperiksa SEBELUM berangkat: gagal menyimpan di ujung
  // perjalanan berarti seluruh survei terbuang percuma.
  useEffect(() => {
    if (phase !== "idle") return;
    storageInfo().then((info) => {
      const j = judgeStorage(info.free);
      setStorage({ ...j, persisted: info.persisted });
    });
  }, [phase]);

  const askPersistence = async () => {
    const ok = await requestPersistence();
    const info = await storageInfo();
    const j = judgeStorage(info.free);
    setStorage({ ...j, persisted: ok || info.persisted });
  };

  useEffect(() => {
    const nav2 = navigator as Navigator & { getBattery?: () => Promise<{ level: number; addEventListener: (e: string, cb: () => void) => void }> };
    nav2.getBattery?.().then((b) => {
      setBattery(b.level);
      b.addEventListener("levelchange", () => setBattery(b.level));
    });
  }, []);

  useEffect(() => {
    return () => {
      recorderRef.current?.stop();
      sourceRef.current?.stop();
      cameraRef.current?.stop();
      if (noDataTimer.current) clearTimeout(noDataTimer.current);
      wakeLockRef.current?.release().catch(() => {});
      wakeLockRef.current = null;
    };
  }, []);

  // Jaga layar tetap menyala selama merekam (penting saat menyetir).
  const acquireWakeLock = useCallback(async () => {
    try {
      const wl = navigator as Navigator & {
        wakeLock?: { request: (t: "screen") => Promise<WakeLockSentinel> };
      };
      if (wl.wakeLock) wakeLockRef.current = await wl.wakeLock.request("screen");
    } catch {
      /* wake lock tak tersedia — tak fatal */
    }
  }, []);

  /**
   * Titik simpan berkala selama merekam. Tanpa ini, tab yang tertutup atau
   * ponsel yang kehabisan memori di tengah survei 20 km menghanguskan semuanya.
   * Ditulis tiap 30 detik dan dilewati bila penulisan sebelumnya belum selesai —
   * penyandian ribuan sampel jangan sampai menumpuk di belakang layar.
   */
  useEffect(() => {
    if (phase !== "recording" || !vault || !identity) return;
    let busy = false;
    const id = setInterval(async () => {
      const rec = recorderRef.current;
      if (!rec || busy) return;
      busy = true;
      try {
        const snapshot = rec.snapshot();
        if (snapshot.samples.length > 0) {
          await saveCheckpoint(vault, {
            info: {
              projectId,
              operatorKey: identity.key,
              arah,
              lajur,
              startedAt: snapshot.samples[0].t,
              savedAt: Date.now(),
              distanceM: snapshot.samples[snapshot.samples.length - 1].distanceM,
              sampleCount: snapshot.samples.length,
            },
            samples: snapshot.samples,
            bumps: [...bumpsRef.current],
          });
        }
        const vs = cameraRef.current?.videoStatus?.();
        setVideoMb(vs && vs.bytes > 0 ? vs.bytes / 1048576 : null);
      } catch {
        /* titik simpan gagal (mis. kuota) — rekaman tetap berjalan */
      } finally {
        busy = false;
      }
    }, 30_000);
    return () => clearInterval(id);
  }, [phase, vault, identity, projectId, arah, lajur]);

  // Wake lock lepas saat tab tersembunyi; ambil lagi saat kembali terlihat.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible" && phase === "recording" && !wakeLockRef.current) {
        void acquireWakeLock();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [phase, acquireWakeLock]);

  const colorForEiri = useCallback(
    (eiri: number): string => {
      const th = project?.thresholds;
      if (!th || eiri <= 0) return "#83959d";
      return CONDITION_COLOR[classifyIri(eiri, th)];
    },
    [project],
  );

  const start = async () => {
    if (!project || !calibration || !settings) return;
    // Sensor ASLI adalah default. Simulasi hanya bila Mode demo dinyalakan.
    const demo = settings.demoMode;
    const real = !demo;

    if (real) {
      const perm = await requestMotion();
      if (perm === "ditolak") {
        setSensorError("Izin sensor gerak ditolak. Buka lagi lewat ikon gembok di bilah alamat, atau nyalakan Mode demo di Setelan.");
        return;
      }
    }

    const sampleHz = 60;
    const mount = settings.mount ?? DEFAULT_MOUNT;
    const bufferSeconds = planShot(project.speedPolicy.targetKmh, mount).bufferLength;

    const source: SensorSource = real
      ? new DeviceSensorSource()
      : new SimulatedSensorSource({
          cruiseKmh: project.speedPolicy.targetKmh,
          targetIri: (project.thresholds.baik + project.thresholds.sedang) / 2,
          bumpsPerKm: 3,
        });
    sourceRef.current = source;

    // Kamera: asli bila mode nyata; simulasi berlabel hanya di mode demo.
    let camera: CameraController | null = null;
    try {
      camera = real
        ? await startCamera(bufferSeconds, {
            recordVideo: settings.saveVideo,
            videoMaxBytes: Math.max(50, settings.videoMaxMb ?? 300) * 1024 * 1024,
            onVideoLimit: (bytes) => {
              setVideoNote(
                `Video dihentikan di ${(bytes / 1048576).toFixed(0)} MB (batas setelan). ` +
                  `Pengukuran IRI dan foto tetap berjalan.`,
              );
              notify("Video mencapai batas ukuran", "Perekaman IRI tetap berjalan.");
            },
          })
        : startSimulatedCamera(bufferSeconds, () => ({
            distanceM: teleRef.current?.distanceM ?? 0,
            speedKmh: teleRef.current?.speedKmh ?? 0,
          }));
    } catch {
      camera = null; // kamera ditolak/absen — data tetap terekam tanpa foto
    }
    cameraRef.current = camera;
    // Tampilkan umpan kamera sebagai preview kecil saat merekam.
    if (camera?.attachVideo && videoElRef.current) camera.attachVideo(videoElRef.current);

    // Pengawas data: bila mode nyata tapi tak ada sampel dalam 4 detik
    // (mis. dibuka di komputer tanpa sensor), beri petunjuk.
    if (real) {
      if (noDataTimer.current) clearTimeout(noDataTimer.current);
      noDataTimer.current = setTimeout(() => {
        if (!teleRef.current) {
          setSensorError("Belum ada data sensor gerak. Buka aplikasi ini di HP, atau nyalakan Mode demo di Setelan untuk mencoba di komputer.");
        }
      }, 4000);
    }

    const recorder = new Recorder(
      source,
      {
        calibration,
        speedPolicy: project.speedPolicy,
        bumpThresholds: project.bumpThresholds,
        eiri: calibration.eiri,
        iriCoefficient: project.iriCoefficient ?? 1,
        mount,
        photoIntervalM: settings.photoIntervalM,
        photoOnAnomaly: settings.photoOnAnomaly,
        photoMinSeverity: settings.photoMinSeverity,
        sampleHz,
      },
      {
        onTelemetry: (t) => {
          if (!teleRef.current && noDataTimer.current) {
            clearTimeout(noDataTimer.current); // data sensor mengalir → batalkan peringatan
            noDataTimer.current = null;
          }
          teleRef.current = t;
          setTele(t);
          chartRef.current?.push(t.profileMm);
          if (t.warn && settings.hapticWarnings) {
            const now = performance.now();
            if (now - lastWarnRef.current > 1500) {
              lastWarnRef.current = now;
              navigator.vibrate?.([120, 60, 120]);
            }
          }
        },
        onBump: (e) => {
          bumpsRef.current.push(e);
          setFlash(e);
          if (e.severity === "berat") {
            // Gawat darurat: getar kuat + notifikasi lokal (best-effort).
            navigator.vibrate?.([200, 80, 200, 80, 200]);
            if (settings.urgentNotify) {
              notify("⚠ Lubang berat terdeteksi", `KM ${(e.distanceM / 1000).toFixed(2)} · ${e.normalizedG.toFixed(2)} g — perlu perhatian.`);
            }
          } else {
            navigator.vibrate?.(40);
          }
          setTimeout(() => setFlash((f) => (f === e ? null : f)), 900);
        },
        onPhoto: (p) => {
          photosRef.current.push(p);
        },
        onTrackPoint: (pt) => {
          const color = colorForEiri(teleRef.current?.eIri ?? 0);
          setPoints((prev) => [...prev, { lat: pt.latitude, lon: pt.longitude, color }]);
        },
      },
      camera?.buffer ?? null,
    );
    recorderRef.current = recorder;
    await recorder.start();
    void acquireWakeLock();
    setPhase("recording");
  };

  const stop = async () => {
    if (!recorderRef.current || !vault || !identity || !project || !settings) return;
    setPhase("saving");
    if (noDataTimer.current) clearTimeout(noDataTimer.current);
    wakeLockRef.current?.release().catch(() => {});
    wakeLockRef.current = null;
    const { samples } = recorderRef.current.stop();
    sourceRef.current?.stop();

    // Ambil video mentah (bila direkam) SEBELUM menutup kamera.
    let video: { bytes: Uint8Array; mime: string } | null = null;
    try {
      video = (await cameraRef.current?.stopVideo?.()) ?? null;
    } catch {
      video = null;
    }
    cameraRef.current?.stop();

    try {
      await persistSession(samples, video);
    } catch (err) {
      // Kegagalan paling mungkin: kuota penyimpanan habis. Jangan tinggalkan
      // operator menatap "menyimpan…" selamanya — katakan apa yang selamat dan
      // apa langkah berikutnya.
      setSaveError(err instanceof Error ? err.message : String(err));
    }
  };

  /** Menulis sesi, video, dan foto. Dipisah agar kegagalannya dapat ditangani utuh. */
  const persistSession = async (
    samples: Sample[],
    video: { bytes: Uint8Array; mime: string } | null,
  ) => {
    if (!vault || !identity || !project || !settings) return;
    const bumps = bumpsRef.current;
    const analysis = analyzeSession(samples, project.thresholds, {
      coefficient: project.iriCoefficient ?? 1,
      sectionLengthM: settings.sectionLengthM,
      fineLengthM: settings.segmentLengthM,
      concernCount: settings.concernCount,
    });
    const sessionId = newId("ses");
    const startedAt = samples[0]?.t ?? Date.now();
    const endedAt = samples[samples.length - 1]?.t ?? Date.now();

    const meta: SessionMeta = {
      id: sessionId,
      projectId,
      operatorKey: identity.key,
      arah,
      lajur,
      startedAt,
      endedAt,
      lengthM: analysis.lengthM,
      iri: analysis.iri,
      meanSpeedKmh: analysis.meanSpeedKmh,
      bumpCount: bumps.length,
      photoCount: photosRef.current.length,
      invalidPercent: 100 - analysis.validPercent,
      needsRepeat: analysis.validPercent < 80,
      fixQuality: fixQuality(tele?.fix?.accuracy),
      device: {
        userAgent: navigator.userAgent,
        platform: navigator.platform,
        sampleHz: estimateSampleHz(samples),
        screen: { w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio },
      },
      calibrationId: calibration?.id,
      videoMime: video?.mime,
      perKm: perKmIri(analysis, project.staOffsetM),
    };

    await saveSession(vault, meta, samples, bumps);
    // Data yang dijaga titik simpan (sampel + guncangan) kini sudah tersimpan
    // sebagai sesi. Hapus SEKARANG, jangan menunggu foto/video selesai: bila
    // penulisan foto gagal, titik simpan yang tertinggal akan menawarkan
    // pemulihan sesi yang sebenarnya sudah tersimpan — dan menghasilkan duplikat.
    await clearCheckpoint();
    setSavedSessionId(sessionId);
    if (video) {
      try {
        await saveSessionVideo(vault, sessionId, video.bytes, video.mime);
      } catch {
        /* video gagal disimpan — data lain tetap tersimpan */
      }
    }

    // Simpan foto: beri CAP (jam · KM · koordinat · ruas/lajur) lalu enkripsi.
    const dirText =
      project.origin && project.destination
        ? arah === "A"
          ? `${project.origin} → ${project.destination}`
          : `${project.destination} → ${project.origin}`
        : `arah ${arah}`;

    for (let i = 0; i < photosRef.current.length; i++) {
      const p = photosRef.current[i];
      const km = (p.distanceM / 1000).toFixed(2);
      const title =
        p.kind === "kilometer"
          ? `${(p.label ?? "").toUpperCase()} KM ${km}`
          : `LUBANG ${(p.bump?.severity ?? "").toUpperCase()} · KM ${km}`;
      const lines = [
        title,
        `${clockOf(p.t)}  ·  KM ${km}  ·  ${p.speedKmh.toFixed(0)} km/j`,
        p.lat != null && p.lon != null ? `${p.lat.toFixed(6)}, ${p.lon.toFixed(6)}` : "GPS tidak tersedia",
        `${project.roadName} · ${dirText} · lajur ${lajur}`,
      ];
      const stamped = await stampPhoto(p.frame, lines, p.kind === "anomali" ? "#ff5a5f" : "#ffc23c");

      const pm: PhotoMeta = {
        id: newId("pho"),
        sessionId,
        kind: p.kind,
        t: p.t,
        distanceM: p.distanceM,
        lat: p.lat,
        lon: p.lon,
        speedKmh: p.speedKmh,
        bumpId: p.bump?.id,
        severity: p.bump?.severity,
        leadTime: p.leadTime,
        label: p.label,
        width: stamped.width,
        height: stamped.height,
        mime: "image/jpeg",
      };
      await savePhoto(vault, pm, stamped.jpeg);
    }

    nav.replace({ name: "summary", projectId, sessionId });
  };

  const t = tele;
  const speedColor =
    t?.tone === "baik"
      ? "var(--baik)"
      : t?.tone === "peringatan"
        ? "var(--sedang)"
        : t?.tone === "kritis"
          ? "var(--berat)"
          : "var(--ink)";

  return (
    <div className="screen" style={{ position: "relative", overflow: "hidden" }}>
      {/* Peta latar */}
      <div style={{ position: "absolute", inset: 0 }}>
        <RouteMap points={points} heading={t?.yaw ?? 0} live={phase === "recording"} />
      </div>

      {/* Peringatan sensor (izin ditolak / tak ada data) */}
      {saveError && (
        <div
          className="fade-in"
          style={{ position: "absolute", inset: 0, zIndex: 21, display: "grid", placeItems: "center", padding: "1.2rem", background: "color-mix(in srgb, var(--ground) 80%, transparent)", backdropFilter: "blur(4px)" }}
        >
          <div className="card card-pad glass" style={{ maxWidth: "23rem" }}>
            <div style={{ fontSize: "1.6rem", marginBottom: 8, textAlign: "center" }}>💾</div>
            <h2 style={{ margin: "0 0 0.4rem", fontSize: "1.05rem" }}>
              {savedSessionId ? "Sesi tersimpan, sebagian lampiran gagal" : "Gagal menyimpan sesi"}
            </h2>
            <p className="muted" style={{ fontSize: "0.83rem", margin: "0 0 0.6rem", lineHeight: 1.55 }}>
              {savedSessionId
                ? "Data pengukuran (IRI, guncangan, jejak) sudah aman tersimpan. Yang gagal ditulis hanya sebagian foto atau video — kemungkinan ruang penyimpanan habis."
                : "Data pengukuran BELUM tersimpan sebagai sesi, tetapi masih utuh di titik simpan darurat. Kosongkan ruang penyimpanan, lalu pulihkan lewat banner di layar utama."}
            </p>
            <p className="mono muted" style={{ fontSize: "0.7rem", margin: "0 0 0.9rem", wordBreak: "break-word" }}>{saveError}</p>
            <div style={{ display: "flex", gap: 8 }}>
              {savedSessionId ? (
                <button
                  className="btn btn-primary btn-block"
                  onClick={() => nav.replace({ name: "summary", projectId, sessionId: savedSessionId! })}
                >
                  Buka ringkasan
                </button>
              ) : (
                <button className="btn btn-primary btn-block" onClick={() => nav.reset({ name: "home" })}>
                  Ke layar utama
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {sensorError && (
        <div
          className="fade-in"
          style={{ position: "absolute", inset: 0, zIndex: 20, display: "grid", placeItems: "center", padding: "1.2rem", background: "color-mix(in srgb, var(--ground) 75%, transparent)", backdropFilter: "blur(4px)" }}
        >
          <div className="card card-pad glass" style={{ maxWidth: "22rem", textAlign: "center" }}>
            <div style={{ fontSize: "1.6rem", marginBottom: 8 }}>📡</div>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>Sensor belum siap</div>
            <p className="muted" style={{ fontSize: "0.87rem", margin: "0 0 1rem" }}>{sensorError}</p>
            <div style={{ display: "flex", gap: 8 }}>
              <button className="btn btn-block" onClick={() => setSensorError(null)}>Tutup</button>
              <button className="btn btn-primary btn-block" onClick={() => nav.push({ name: "settings" })}>Buka Setelan</button>
            </div>
          </div>
        </div>
      )}
      {/* Scrim atas & bawah agar HUD terbaca di atas peta */}
      <div style={{ position: "absolute", top: 0, left: 0, right: 0, height: 120, pointerEvents: "none" }} className="scrim-top" />
      <div style={{ position: "absolute", bottom: 0, left: 0, right: 0, height: "62%", pointerEvents: "none" }} className="scrim-bottom" />

      {/* Preview kamera saat merekam (sudut kanan atas) */}
      <div
        style={{
          position: "absolute",
          top: "calc(3.2rem + var(--safe-t))",
          right: "0.7rem",
          width: 116,
          aspectRatio: "3/4",
          borderRadius: 10,
          overflow: "hidden",
          zIndex: 5,
          border: "1px solid var(--line)",
          boxShadow: "0 4px 14px rgba(0,0,0,0.4)",
          background: "#000",
          display: phase === "recording" && !tele?.simulated ? "block" : "none",
        }}
      >
        <video ref={videoElRef} muted playsInline autoPlay style={{ width: "100%", height: "100%", objectFit: "cover" }} />
        <span className="mono" style={{ position: "absolute", left: 4, bottom: 3, fontSize: "0.55rem", background: "rgba(0,0,0,0.55)", color: "#fff", padding: "1px 4px", borderRadius: 3 }}>
          kamera
        </span>
      </div>

      {/* Kilatan guncangan */}
      {flash && (
        <div
          className="fade-in"
          style={{
            position: "absolute",
            inset: 0,
            pointerEvents: "none",
            boxShadow: `inset 0 0 0 4px ${BUMP_COLOR[flash.severity]}, inset 0 0 60px -10px ${BUMP_COLOR[flash.severity]}`,
            zIndex: 3,
          }}
        />
      )}
      {/* Lencana guncangan sekejap */}
      {flash && (
        <div
          className="fade-in"
          style={{
            position: "absolute",
            top: "calc(3.4rem + var(--safe-t))",
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 4,
            pointerEvents: "none",
          }}
        >
          <span className="chip glass" style={{ color: BUMP_COLOR[flash.severity], borderColor: BUMP_COLOR[flash.severity], fontSize: "0.7rem", padding: "0.3rem 0.6rem" }}>
            Guncangan {flash.severity} · {flash.normalizedG.toFixed(2)}g
          </span>
        </div>
      )}

      {/* Bilah atas status */}
      <div
        style={{
          position: "relative",
          display: "flex",
          alignItems: "center",
          gap: "0.5rem",
          padding: "calc(0.7rem + var(--safe-t)) 0.9rem 0.7rem",
          background: "linear-gradient(var(--ground), transparent)",
        }}
      >
        {phase === "idle" ? (
          <button className="btn btn-ghost" style={{ minHeight: 38, padding: "0.3rem 0.6rem" }} onClick={nav.pop}>
            ‹
          </button>
        ) : (
          <span className="chip berat" style={{ background: "var(--berat-bg)" }}>
            <span className="rec-dot" style={{ width: 7, height: 7, borderRadius: "50%", background: "var(--berat)", display: "inline-block" }} />
            REC
          </span>
        )}
        <div className="mono" style={{ fontSize: "0.78rem", fontWeight: 600 }}>
          Jalur {arah} · Lajur {lajur}
        </div>
        <div style={{ flex: 1 }} />
        <SensorPill label="GPS" ok={t?.fix?.quality === "baik" || t?.fix?.quality === "cukup"} text={t?.fix?.quality ?? "…"} />
        {t?.simulated && <span className="chip netral">SIM</span>}
        {videoMb != null && (
          <span className="chip netral mono" title="Ukuran video sejauh ini">{videoMb.toFixed(0)} MB</span>
        )}
        {battery != null && (
          <span className="chip netral" title="Baterai">{Math.round(battery * 100)}%</span>
        )}
      </div>

      {videoNote && (
        <div
          className="card card-pad"
          style={{ margin: "0 0.9rem", background: "var(--sedang-bg)", borderColor: "var(--sedang)", fontSize: "0.76rem", lineHeight: 1.5 }}
          onClick={() => setVideoNote(null)}
        >
          {videoNote}
        </div>
      )}

      <div style={{ flex: 1 }} />

      {/* HUD utama */}
      <div style={{ position: "relative", padding: "0 0.9rem" }}>
        {t?.warn && (
          <div
            className="card card-pad"
            style={{
              marginBottom: "0.7rem",
              background: "var(--berat-bg)",
              borderColor: "var(--berat)",
              color: "var(--berat)",
              textAlign: "center",
              fontWeight: 600,
            }}
          >
            ⚠ {t.reason ?? "Kecepatan menyimpang"}
          </div>
        )}

        {t?.driftDeg != null && t.driftDeg > 8 && (
          <div className="card card-pad" style={{ marginBottom: "0.7rem", background: "var(--sedang-bg)", borderColor: "var(--sedang)", color: "var(--sedang)", textAlign: "center", fontSize: "0.85rem" }}>
            Ponsel bergeser {t.driftDeg.toFixed(0)}° dari kalibrasi — periksa dudukan.
          </div>
        )}

        {/* Kecepatan + IRI besar */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.6rem", marginBottom: "0.6rem" }}>
          <div className="card glass" style={{ padding: "0.7rem 0.9rem" }}>
            <div className="label">Kecepatan</div>
            <div className="mono" style={{ display: "flex", alignItems: "baseline", gap: 4 }}>
              <span style={{ fontSize: "2.4rem", fontWeight: 700, color: speedColor, lineHeight: 1 }}>
                {(t?.speedKmh ?? 0).toFixed(0)}
              </span>
              <span className="muted" style={{ fontSize: "0.8rem" }}>km/j</span>
            </div>
            <div className="muted mono" style={{ fontSize: "0.72rem" }}>
              target {project?.speedPolicy.targetKmh}±{project?.speedPolicy.toleranceKmh}
            </div>
          </div>
          <div className="card glass" style={{ padding: "0.7rem 0.9rem" }}>
            <div className="label">IRI live (quarter-car)</div>
            <div className="mono" style={{ display: "flex", alignItems: "baseline", gap: 4 }}>
              <span style={{ fontSize: "2.4rem", fontWeight: 700, lineHeight: 1, color: project && t ? colorForEiri(t.eIri) : "var(--ink)" }}>
                {(t?.eIri ?? 0).toFixed(1)}
              </span>
              <span className="muted" style={{ fontSize: "0.8rem" }}>m/km</span>
            </div>
            <div className="muted mono" style={{ fontSize: "0.72rem" }}>
              {t && project ? CONDITION_LABEL[classifyIri(t.eIri, project.thresholds)] : "metode = laporan"}
            </div>
          </div>
        </div>

        {/* Grafik tinggi profil jalan (mm) */}
        <div className="card glass" style={{ padding: "0.5rem 0.6rem 0.2rem", marginBottom: "0.6rem" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 2 }}>
            <span className="label">Tinggi profil jalan</span>
            <span className="mono" style={{ fontSize: "0.82rem" }}>
              <span className="muted" style={{ fontSize: "0.7rem" }}>gelombang </span>
              <b style={{ color: "var(--marka)" }}>{formatMm(t?.profilePeakMm ?? 0)}</b>
            </span>
          </div>
          <LiveChart chartRef={chartRef} height={90} unit="mm" minRange={10} />
        </div>

        {/* Baris data */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: "0.4rem", marginBottom: "0.6rem" }}>
          <MiniStat label="Jarak" value={t ? formatStationing(t.distanceM) : "0+000"} />
          <MiniStat label="Guncangan" value={String(t?.bumpCount ?? 0)} />
          <MiniStat label="Foto" value={String(t?.photoCount ?? 0)} />
          <MiniStat label="Sah" value={`${(t?.validPercent ?? 0).toFixed(0)}%`} />
        </div>

        {/* Orientasi */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "0.4rem", marginBottom: "0.7rem" }}>
          <MiniStat label="Roll" value={`${(t?.roll ?? 0).toFixed(0)}°`} />
          <MiniStat label="Pitch" value={`${(t?.pitch ?? 0).toFixed(0)}°`} />
          <MiniStat label="Yaw" value={`${(t?.yaw ?? 0).toFixed(0)}°`} />
        </div>
      </div>

      {/* Tombol aksi */}
      <div style={{ position: "relative", padding: "0 0.9rem calc(0.9rem + var(--safe-b))" }}>
        {phase === "idle" && (
          <>
            <div className="card card-pad" style={{ marginBottom: "0.6rem" }}>
              <div className="label" style={{ marginBottom: 6 }}>Periksa sebelum berangkat</div>
              <Check ok={!!calibration} label="Terkalibrasi" detail={calibration ? new Date(calibration.completedAt).toLocaleString("id-ID") : "belum — kembali dan kalibrasi dulu"} />
              <Check
                ok={!settings?.demoMode}
                label={settings?.demoMode ? "MODE DEMO menyala" : "Mode sensor asli"}
                detail={settings?.demoMode ? "hasil akan berupa data simulasi, bukan jalan sungguhan" : "sensor perangkat dipakai"}
              />
              <Check
                ok={storage.verdict === "cukup"}
                warn={storage.verdict === "menipis" || storage.verdict === "tidak_diketahui"}
                label="Ruang penyimpanan"
                detail={storage.message}
              />
              <Check
                ok={storage.persisted}
                warn={!storage.persisted}
                label={storage.persisted ? "Data ditandai tetap" : "Data belum ditandai tetap"}
                detail={
                  storage.persisted
                    ? "aman dari pembersihan otomatis peramban"
                    : "peramban boleh menghapusnya saat ruang menipis — ketuk untuk meminta izin"
                }
                onClick={storage.persisted ? undefined : askPersistence}
              />
              {battery != null && (
                <Check
                  ok={battery > 0.35}
                  warn={battery > 0.15 && battery <= 0.35}
                  label={`Baterai ${Math.round(battery * 100)}%`}
                  detail={battery > 0.35 ? "cukup untuk survei panjang" : "sambungkan pengisi daya — layar menyala terus saat merekam"}
                />
              )}
            </div>
            <button className="btn btn-primary btn-block btn-lg" onClick={start}>
              ● Mulai rekam
            </button>
          </>
        )}
        {phase === "recording" && (
          <button
            className="btn btn-block btn-lg"
            style={{ background: "var(--berat)", borderColor: "var(--berat)", color: "#fff" }}
            onClick={stop}
          >
            ■ Selesai & simpan
          </button>
        )}
        {phase === "saving" && (
          <button className="btn btn-block btn-lg" disabled>
            Memproses & menyimpan…
          </button>
        )}
      </div>
    </div>
  );
}

/** Amplitudo tinggi profil: mm di bawah 10 cm, cm di atasnya. */
function formatMm(mm: number): string {
  const v = Math.abs(mm);
  if (v >= 100) return `${(v / 10).toFixed(1)} cm`;
  if (v >= 10) return `${v.toFixed(0)} mm`;
  return `${v.toFixed(1)} mm`;
}

/** Satu baris daftar periksa pra-berangkat; dapat diketuk bila ada tindakannya. */
function Check({
  ok, warn, label, detail, onClick,
}: {
  ok: boolean;
  warn?: boolean;
  label: string;
  detail: string;
  onClick?: () => void;
}) {
  const color = ok ? "var(--baik)" : warn ? "var(--sedang)" : "var(--berat)";
  const body = (
    <div style={{ display: "flex", gap: 8, alignItems: "flex-start", padding: "0.3rem 0" }}>
      <span style={{ color, fontSize: "0.9rem", lineHeight: 1.3, flexShrink: 0 }}>{ok ? "✓" : warn ? "!" : "✕"}</span>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: "0.8rem", fontWeight: 550 }}>{label}</div>
        <div className="muted" style={{ fontSize: "0.71rem", lineHeight: 1.45 }}>{detail}</div>
      </div>
    </div>
  );
  if (!onClick) return body;
  return (
    <button
      onClick={onClick}
      style={{ display: "block", width: "100%", textAlign: "left", background: "none", border: "none", color: "inherit", font: "inherit", cursor: "pointer", padding: 0 }}
    >
      {body}
    </button>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="card glass" style={{ padding: "0.45rem 0.5rem", textAlign: "center" }}>
      <div className="label" style={{ fontSize: "0.58rem" }}>{label}</div>
      <div className="mono" style={{ fontSize: "0.95rem", fontWeight: 600, marginTop: 2 }}>{value}</div>
    </div>
  );
}

function SensorPill({ label, ok, text }: { label: string; ok: boolean; text: string }) {
  return (
    <span className={`chip ${ok ? "baik" : "netral"}`} title={label}>
      {label} {text}
    </span>
  );
}
