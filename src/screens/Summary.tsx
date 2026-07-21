"use client";

import { useEffect, useMemo, useState } from "react";
import { useApp } from "@/state/AppContext";
import {
  getProject,
  listSessions,
  getSessionSamples,
  getSessionBumps,
  listPhotos,
  getPhotoBytes,
} from "@/lib/store/db";
import { analyzeSession, type SessionAnalysis } from "@/lib/recording/analysis";
import { buildSessionZip, downloadBlob, sessionFolderName } from "@/lib/export/session";
import type { TrackPoint } from "@/lib/core/geo";
import { formatStationing } from "@/lib/core/geo";
import { classifyIri, CONDITION_LABEL, type ConditionClass } from "@/lib/core/iri";
import type { Project, SessionMeta, Sample, PhotoMeta } from "@/lib/store/types";
import type { BumpEvent } from "@/lib/core/bumps";
import { ConditionChip, ConditionBar, StatTile, TopBar, Eyebrow, BumpChip } from "@/components/ui";
import { RouteMap } from "@/components/RouteMap";
import type { MapPoint } from "@/components/MapCanvas";
import type { Nav } from "./nav";

const CONDITION_COLOR: Record<ConditionClass, string> = {
  baik: "#35c08c",
  sedang: "#e7ae43",
  rusak_ringan: "#e97f3f",
  rusak_berat: "#eb5b4c",
};

/** Membuat titik jejak dari sampel: satu tiap ~8 m yang punya koordinat. */
function trackFromSamples(samples: Sample[]): TrackPoint[] {
  const out: TrackPoint[] = [];
  let lastD = -Infinity;
  for (const s of samples) {
    if (s.lat == null || s.lon == null) continue;
    if (s.distanceM - lastD < 8) continue;
    lastD = s.distanceM;
    out.push({ latitude: s.lat, longitude: s.lon, distanceM: s.distanceM, speedKmh: s.speedKmh, fixed: true });
  }
  return out;
}

export function Summary({ nav, projectId, sessionId }: { nav: Nav; projectId: string; sessionId: string }) {
  const { vault } = useApp();
  const [project, setProject] = useState<Project | null>(null);
  const [meta, setMeta] = useState<SessionMeta | null>(null);
  const [samples, setSamples] = useState<Sample[]>([]);
  const [bumps, setBumps] = useState<BumpEvent[]>([]);
  const [photos, setPhotos] = useState<PhotoMeta[]>([]);
  const [analysis, setAnalysis] = useState<SessionAnalysis | null>(null);
  const [photoUrls, setPhotoUrls] = useState<Record<string, string>>({});
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    if (!vault) return;
    (async () => {
      const p = await getProject(vault, projectId);
      setProject(p ?? null);
      const ss = await listSessions(vault, projectId);
      const m = ss.find((s) => s.id === sessionId) ?? null;
      setMeta(m);
      const smp = await getSessionSamples(vault, sessionId);
      setSamples(smp);
      setBumps(await getSessionBumps(vault, sessionId));
      const ph = await listPhotos(vault, sessionId);
      setPhotos(ph);
      if (p) setAnalysis(analyzeSession(smp, p.thresholds));

      // Muat pratinjau foto (dekripsi ke object URL).
      const urls: Record<string, string> = {};
      for (const photo of ph.slice(0, 12)) {
        const bytes = await getPhotoBytes(vault, photo.id);
        if (bytes) urls[photo.id] = URL.createObjectURL(new Blob([bytes as BlobPart], { type: photo.mime }));
      }
      setPhotoUrls(urls);
    })();
    return () => {
      setPhotoUrls((u) => {
        Object.values(u).forEach((url) => URL.revokeObjectURL(url));
        return {};
      });
    };
  }, [vault, projectId, sessionId]);

  const mapPoints = useMemo<MapPoint[]>(() => {
    if (!analysis || samples.length === 0) return [];
    const segs = analysis.segments;
    const track = trackFromSamples(samples);
    return track.map((p) => {
      const seg = segs.find((s) => p.distanceM >= s.startM && p.distanceM < s.endM) ?? segs[segs.length - 1];
      return {
        lat: p.latitude,
        lon: p.longitude,
        color: seg ? CONDITION_COLOR[seg.condition] : "#83959d",
      };
    });
  }, [analysis, samples]);

  const doExport = async () => {
    if (!vault || !project || !meta || !analysis) return;
    setExporting(true);
    try {
      const zip = await buildSessionZip(vault, project, {
        meta,
        samples,
        bumps,
        photos,
        analysis,
        track: trackFromSamples(samples),
      });
      downloadBlob(zip, `${sessionFolderName(meta)}.zip`);
    } finally {
      setExporting(false);
    }
  };

  if (!analysis || !meta || !project) {
    return (
      <div className="screen">
        <TopBar title="Ringkasan sesi" onBack={() => nav.replace({ name: "project", projectId })} />
        <div className="container muted">Memuat & memproses…</div>
      </div>
    );
  }

  const a = analysis;
  const bumpsPerKm = a.lengthM > 0 ? (bumps.length / a.lengthM) * 1000 : 0;

  return (
    <div className="screen">
      <TopBar
        title="Ringkasan sesi"
        onBack={() => nav.replace({ name: "project", projectId })}
        right={<ConditionChip condition={a.condition} />}
      />
      <div className="screen-scroll">
        <div className="container stack fade-up" style={{ gap: "1rem" }}>
          <div>
            <Eyebrow>{project.roadName}</Eyebrow>
            <h1 style={{ fontSize: "1.3rem", margin: "0.2rem 0 0" }}>
              Jalur {meta.arah} · Lajur {meta.lajur}
            </h1>
            <div className="muted" style={{ fontSize: "0.82rem", marginTop: 2 }}>
              {new Date(meta.startedAt).toLocaleString("id-ID")}
            </div>
          </div>

          {meta.needsRepeat && (
            <div className="card card-pad" style={{ background: "var(--sedang-bg)", borderColor: "var(--sedang)", color: "var(--sedang)" }}>
              <strong>Disarankan diulang.</strong>
              <span style={{ color: "var(--ink-2)", fontSize: "0.85rem" }}> {(100 - a.validPercent).toFixed(0)}% data di luar jendela kecepatan.</span>
            </div>
          )}

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.6rem" }}>
            <StatTile label="IRI ruas (cIRI)" value={a.iri.toFixed(2)} unit="m/km" tone={a.condition === "baik" ? "baik" : a.condition === "rusak_berat" ? "kritis" : "peringatan"} />
            <StatTile label="Panjang" value={(a.lengthM / 1000).toFixed(2)} unit="km" />
            <StatTile label="Kecepatan rata" value={a.meanSpeedKmh.toFixed(0)} unit="km/j" />
            <StatTile label="Data sah" value={a.validPercent.toFixed(0)} unit="%" tone={a.validPercent >= 80 ? "baik" : "peringatan"} />
            <StatTile label="Guncangan" value={bumps.length} unit={`(${bumpsPerKm.toFixed(1)}/km)`} />
            <StatTile label="Foto" value={photos.length} />
          </div>

          <div className="card card-pad">
            <div className="label" style={{ marginBottom: 10 }}>Sebaran kondisi (panjang jalan)</div>
            <ConditionBar breakdown={a.breakdown} />
          </div>

          {mapPoints.length > 0 && (
            <div className="card" style={{ overflow: "hidden" }}>
              <div style={{ height: 240 }}>
                <RouteMap points={mapPoints} live={false} interactive />
              </div>
              <div className="muted" style={{ fontSize: "0.72rem", padding: "0.5rem 0.7rem" }}>
                Rute diwarnai per kondisi ruas 100 m. Geser & cubit untuk memperbesar.
              </div>
            </div>
          )}

          {/* Segmen */}
          <div className="card" style={{ overflow: "hidden" }}>
            <div className="label" style={{ padding: "0.8rem 0.9rem 0.4rem" }}>Segmen 100 m</div>
            <div style={{ maxHeight: 260, overflowY: "auto" }}>
              {a.segments.map((s, i) => (
                <div
                  key={i}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "0.6rem",
                    padding: "0.55rem 0.9rem",
                    borderTop: "1px solid var(--line-soft)",
                  }}
                >
                  <span style={{ width: 8, height: 22, borderRadius: 2, background: CONDITION_COLOR[s.condition], flexShrink: 0 }} />
                  <span className="mono muted" style={{ fontSize: "0.76rem", flex: 1 }}>
                    {formatStationing(s.startM + project.staOffsetM)} – {formatStationing(s.endM + project.staOffsetM)}
                  </span>
                  <span className="mono" style={{ fontWeight: 600 }}>{s.iri.toFixed(2)}</span>
                  <span className="muted" style={{ fontSize: "0.72rem", width: 74, textAlign: "right" }}>{CONDITION_LABEL[s.condition]}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Foto */}
          {photos.length > 0 && (
            <div>
              <div className="label" style={{ marginBottom: 8 }}>Foto ({photos.length})</div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 }}>
                {photos.slice(0, 12).map((p) => (
                  <div key={p.id} className="card" style={{ overflow: "hidden", aspectRatio: "4/3", position: "relative" }}>
                    {photoUrls[p.id] ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={photoUrls[p.id]} alt={p.kind} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                    ) : (
                      <div style={{ display: "grid", placeItems: "center", height: "100%" }} className="muted">…</div>
                    )}
                    <span
                      className={`chip ${p.kind === "anomali" ? "berat" : "netral"}`}
                      style={{ position: "absolute", left: 4, bottom: 4, fontSize: "0.56rem" }}
                    >
                      {p.kind === "anomali" ? p.severity ?? "anomali" : "KM"}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Guncangan teratas */}
          {bumps.length > 0 && (
            <div className="card" style={{ overflow: "hidden" }}>
              <div className="label" style={{ padding: "0.8rem 0.9rem 0.4rem" }}>Guncangan terberat</div>
              {[...bumps].sort((x, y) => y.normalizedG - x.normalizedG).slice(0, 6).map((b) => (
                <div key={b.id} style={{ display: "flex", alignItems: "center", gap: "0.6rem", padding: "0.5rem 0.9rem", borderTop: "1px solid var(--line-soft)" }}>
                  <BumpChip severity={b.severity} />
                  <span className="mono muted" style={{ fontSize: "0.76rem", flex: 1 }}>{formatStationing(b.distanceM + project.staOffsetM)}</span>
                  <span className="mono" style={{ fontSize: "0.8rem" }}>{b.normalizedG.toFixed(2)} g</span>
                </div>
              ))}
            </div>
          )}

          <button className="btn btn-primary btn-block btn-lg" onClick={doExport} disabled={exporting}>
            {exporting ? "Menyusun ZIP…" : "⤓ Ekspor ZIP (data + foto + tanda tangan)"}
          </button>
          <p className="muted" style={{ fontSize: "0.74rem", textAlign: "center", marginTop: "-0.3rem" }}>
            Berisi CSV, GeoJSON, laporan HTML, foto, dan manifest bertanda tangan Ed25519.
          </p>

          <div style={{ height: "1.5rem" }} />
        </div>
      </div>
    </div>
  );
}
