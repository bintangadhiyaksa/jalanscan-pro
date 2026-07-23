"use client";

import { useEffect, useState } from "react";
import { useApp } from "@/state/AppContext";
import {
  listProjects,
  listSessions,
  loadCheckpoint,
  clearCheckpoint,
  saveSession,
  type RecordingCheckpoint,
} from "@/lib/store/db";
import type { Project, SessionMeta } from "@/lib/store/types";
import { formatStationing } from "@/lib/core/geo";
import { classifyIri } from "@/lib/core/iri";
import { analyzeSession, estimateSampleHz, perKmIri } from "@/lib/recording/analysis";
import { newId } from "@/lib/defaults";
import { ConditionChip, Eyebrow, EmptyState } from "@/components/ui";
import type { Nav } from "./nav";

export function Home({ nav }: { nav: Nav }) {
  const { identity, vault, settings, calibration } = useApp();
  const [projects, setProjects] = useState<Project[]>([]);
  const [counts, setCounts] = useState<Record<string, { n: number; last?: SessionMeta }>>({});
  const [loading, setLoading] = useState(true);

  const [recovery, setRecovery] = useState<RecordingCheckpoint | null>(null);
  const [recovering, setRecovering] = useState(false);
  const [recoverError, setRecoverError] = useState<string | null>(null);

  useEffect(() => {
    if (!vault || !identity) return;
    (async () => {
      const ps = await listProjects(vault, identity.key);
      setProjects(ps);
      const c: Record<string, { n: number; last?: SessionMeta }> = {};
      for (const p of ps) {
        const ss = await listSessions(vault, p.id);
        c[p.id] = { n: ss.length, last: ss[0] };
      }
      setCounts(c);
      // Rekaman yang tak sempat disimpan (tab tertutup / peramban dimuat ulang).
      const cp = await loadCheckpoint(vault);
      setRecovery(cp && cp.samples.length > 60 ? cp : null);
      if (cp && cp.samples.length <= 60) await clearCheckpoint(); // terlalu pendek, tak berguna
      setLoading(false);
    })();
  }, [vault, identity]);

  /** Ubah titik simpan menjadi sesi tersimpan biasa, lalu buka ringkasannya. */
  const recover = async () => {
    if (!vault || !identity || !recovery || !settings) return;
    setRecovering(true);
    setRecoverError(null);
    try {
      const project = projects.find((p) => p.id === recovery.info.projectId);
      if (!project) {
        // Titik simpan JANGAN dihapus diam-diam: itu membuang data survei tanpa
        // sepengetahuan operator. Katakan sebabnya, biarkan mereka yang memutuskan.
        setRecoverError(
          "Proyek asal rekaman ini sudah dihapus, jadi hasilnya tak punya tempat bernaung. " +
            "Buat lagi proyek ruas tersebut untuk memulihkannya, atau tekan Buang bila memang tak diperlukan.",
        );
        return;
      }
      const { samples, bumps, info } = recovery;
      const analysis = analyzeSession(samples, project.thresholds, {
        coefficient: project.iriCoefficient ?? 1,
        sectionLengthM: settings.sectionLengthM,
        fineLengthM: settings.segmentLengthM,
        concernCount: settings.concernCount,
      });
      const sessionId = newId("ses");
      const meta: SessionMeta = {
        id: sessionId,
        projectId: project.id,
        operatorKey: identity.key,
        arah: info.arah,
        lajur: info.lajur,
        startedAt: samples[0]?.t ?? info.startedAt,
        endedAt: samples[samples.length - 1]?.t ?? info.savedAt,
        lengthM: analysis.lengthM,
        iri: analysis.iri,
        meanSpeedKmh: analysis.meanSpeedKmh,
        bumpCount: bumps.length,
        photoCount: 0,
        invalidPercent: 100 - analysis.validPercent,
        needsRepeat: analysis.validPercent < 80,
        fixQuality: "pulihan",
        device: {
          userAgent: navigator.userAgent,
          platform: navigator.platform,
          sampleHz: estimateSampleHz(samples),
          screen: { w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio },
        },
        perKm: perKmIri(analysis, project.staOffsetM),
      };
      await saveSession(vault, meta, samples, bumps);
      await clearCheckpoint();
      setRecovery(null);
      nav.push({ name: "summary", projectId: project.id, sessionId });
    } catch (err) {
      // Titik simpan sengaja dibiarkan utuh: selama belum tersimpan sebagai sesi,
      // dialah satu-satunya salinan data survei tersebut.
      setRecoverError(
        `Pemulihan gagal: ${err instanceof Error ? err.message : String(err)}. ` +
          "Rekamannya masih tersimpan — kosongkan ruang penyimpanan lalu coba lagi.",
      );
    } finally {
      setRecovering(false);
    }
  };

  const discardRecovery = async () => {
    if (!confirm("Buang rekaman yang terputus ini? Tak bisa dikembalikan.")) return;
    await clearCheckpoint();
    setRecovery(null);
  };

  return (
    <div className="screen">
      <div className="screen-scroll">
        <div className="container fade-up">
          <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "1.4rem" }}>
            <div>
              <div className="plate">JalanScan Pro</div>
            </div>
            <button
              className="btn btn-ghost"
              style={{ minHeight: 40, padding: "0.4rem 0.7rem" }}
              onClick={() => nav.push({ name: "settings" })}
              aria-label="Pengaturan"
            >
              ⚙
            </button>
          </header>

          <div style={{ marginBottom: "1.2rem" }}>
            <Eyebrow>Selamat datang</Eyebrow>
            <h1 style={{ fontSize: "1.5rem", margin: "0.2rem 0 0" }}>{identity?.name}</h1>
          </div>

          {/* Rekaman terputus: tawarkan pemulihan sebelum hal lain. */}
          {recovery && (
            <div
              className="card card-pad"
              style={{ marginBottom: "1rem", background: "var(--sedang-bg)", borderColor: "var(--sedang)" }}
            >
              <div style={{ fontWeight: 600, fontSize: "0.95rem" }}>Rekaman terputus ditemukan</div>
              <div className="muted mono" style={{ fontSize: "0.75rem", margin: "5px 0 8px", display: "flex", gap: 12, flexWrap: "wrap" }}>
                <span>{(recovery.info.distanceM / 1000).toFixed(2)} km</span>
                <span>lajur {recovery.info.lajur}</span>
                <span>{new Date(recovery.info.savedAt).toLocaleString("id-ID")}</span>
              </div>
              <div className="muted" style={{ fontSize: "0.76rem", lineHeight: 1.5, marginBottom: 10 }}>
                Data pengukuran sampai titik simpan terakhir masih utuh dan bisa dijadikan sesi.
                Foto dan video sesi itu tidak ikut terpulihkan — keduanya baru ditulis saat sesi
                dihentikan secara normal.
              </div>
              {recoverError && (
                <div
                  className="card card-pad"
                  style={{ background: "var(--berat-bg)", borderColor: "var(--berat)", fontSize: "0.76rem", lineHeight: 1.5, marginBottom: 10 }}
                >
                  {recoverError}
                </div>
              )}
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button className="btn btn-primary" style={{ minHeight: 40, flex: 1 }} onClick={recover} disabled={recovering}>
                  {recovering ? "Memulihkan…" : "Pulihkan jadi sesi"}
                </button>
                <button className="btn btn-ghost btn-danger" style={{ minHeight: 40 }} onClick={discardRecovery} disabled={recovering}>
                  Buang
                </button>
              </div>
            </div>
          )}

          {/* Status kesiapan */}
          <div className="card card-pad" style={{ marginBottom: "1rem", display: "flex", gap: "0.9rem", alignItems: "center" }}>
            <span className={`dot ${calibration ? "ok" : "warn"}`} style={{ width: 12, height: 12 }} />
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 600, fontSize: "0.95rem" }}>
                {calibration ? "Perangkat terkalibrasi" : "Belum terkalibrasi"}
              </div>
              <div className="muted" style={{ fontSize: "0.8rem" }}>
                {calibration
                  ? `Terakhir ${new Date(calibration.completedAt).toLocaleString("id-ID")}`
                  : "Kalibrasi diperlukan sebelum merekam."}
              </div>
            </div>
            <button className="btn" style={{ minHeight: 40 }} onClick={() => nav.push({ name: "calibration" })}>
              {calibration ? "Ulang" : "Kalibrasi"}
            </button>
          </div>

          <button
            className="btn btn-primary btn-block btn-lg"
            style={{ marginBottom: "1.6rem" }}
            onClick={() =>
              nav.push(projects.length === 0 ? { name: "newProject" } : { name: "newProject" })
            }
          >
            + Survei / Proyek baru
          </button>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: "0.7rem" }}>
            <Eyebrow>Proyek</Eyebrow>
            {projects.length > 0 && <span className="muted" style={{ fontSize: "0.78rem" }}>{projects.length} ruas</span>}
          </div>

          {loading ? (
            <div className="muted" style={{ fontSize: "0.85rem" }}>Memuat…</div>
          ) : projects.length === 0 ? (
            <EmptyState title="Belum ada proyek">
              Buat proyek untuk mulai menyurvei satu ruas jalan. Tiap kombinasi jalur dan lajur
              tersimpan terpisah agar bisa dibandingkan.
            </EmptyState>
          ) : (
            <div className="stack" style={{ gap: "0.7rem" }}>
              {projects.map((p) => {
                const c = counts[p.id];
                const iri = c?.last?.iri;
                return (
                  <button
                    key={p.id}
                    className="card card-pad"
                    style={{ textAlign: "left", cursor: "pointer", color: "inherit", background: "var(--panel)" }}
                    onClick={() => nav.push({ name: "project", projectId: p.id })}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start", gap: 8 }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600 }}>{p.name}</div>
                        <div className="muted" style={{ fontSize: "0.8rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {p.roadName}
                        </div>
                      </div>
                      {iri != null && iri > 0 && <ConditionChip condition={classifyIri(iri, p.thresholds)} />}
                    </div>
                    <div className="muted mono" style={{ fontSize: "0.74rem", marginTop: 8, display: "flex", gap: 12 }}>
                      <span>{c?.n ?? 0} sesi</span>
                      {iri != null && iri > 0 && <span>IRI {iri.toFixed(2)} m/km</span>}
                      <span>mulai STA {formatStationing(p.staOffsetM)}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          <div style={{ height: "2rem" }} />
        </div>
      </div>
    </div>
  );
}
