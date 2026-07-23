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
  saveProject,
  updateSessionMeta,
} from "@/lib/store/db";
import { analyzeSession, bumpSignatureSeries, perKmIri, type SessionAnalysis } from "@/lib/recording/analysis";
import { buildSessionZip, downloadBlob, sessionFolderName } from "@/lib/export/session";
import { shareOrDownload } from "@/lib/share";
import type { TrackPoint } from "@/lib/core/geo";
import { formatStationing } from "@/lib/core/geo";
import { CONDITION_LABEL, iriGrade5, classifyIri, type ConditionClass } from "@/lib/core/iri";
import {
  deviationGraphSvg,
  iriBarsSvg,
  miniProfileSvg,
  locationThumbSvg,
  bumpSignatureSvg,
  DARK_THEME,
} from "@/lib/report/charts";
import { staticMapUrl, osmLink } from "@/lib/maps/staticmap";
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

function Svg({ html }: { html: string }) {
  return <div dangerouslySetInnerHTML={{ __html: html }} />;
}

export function Summary({ nav, projectId, sessionId }: { nav: Nav; projectId: string; sessionId: string }) {
  const { vault, settings } = useApp();
  const [project, setProject] = useState<Project | null>(null);
  const [meta, setMeta] = useState<SessionMeta | null>(null);
  const [samples, setSamples] = useState<Sample[]>([]);
  const [bumps, setBumps] = useState<BumpEvent[]>([]);
  const [photos, setPhotos] = useState<PhotoMeta[]>([]);
  const [analysis, setAnalysis] = useState<SessionAnalysis | null>(null);
  const [photoUrls, setPhotoUrls] = useState<Record<string, string>>({});
  const [exporting, setExporting] = useState(false);
  const [tab, setTab] = useState<"ringkasan" | "grafik" | "seksi" | "foto">("ringkasan");
  const [refIri, setRefIri] = useState("");
  const [kMsg, setKMsg] = useState<string | null>(null);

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
      if (p) {
        const a = analyzeSession(smp, p.thresholds, {
          coefficient: p.iriCoefficient ?? 1,
          sectionLengthM: settings?.sectionLengthM ?? 100,
          fineLengthM: settings?.segmentLengthM ?? 25,
          concernCount: settings?.concernCount ?? 10,
        });
        setAnalysis(a);
        // Sesi lama belum menyimpan rekap per kilometer; lengkapi sekali di sini
        // agar matriks KM × lajur di layar proyek juga memuat sesi tersebut.
        if (m && !m.perKm && a.sections.length > 0) {
          const filled = { ...m, perKm: perKmIri(a, p.staOffsetM) };
          try {
            await updateSessionMeta(vault, filled);
            setMeta(filled);
          } catch {
            /* gagal melengkapi bukan alasan menggagalkan tampilan ringkasan */
          }
        }
      }
      const urls: Record<string, string> = {};
      for (const photo of ph.slice(0, 40)) {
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
  }, [vault, projectId, sessionId, settings]);

  const mapPoints = useMemo<MapPoint[]>(() => {
    if (!analysis || samples.length === 0) return [];
    const segs = analysis.sections;
    return trackFromSamples(samples).map((p) => {
      const seg = segs.find((s) => p.distanceM >= s.startM && p.distanceM < s.endM) ?? segs[segs.length - 1];
      return { lat: p.latitude, lon: p.longitude, color: seg ? CONDITION_COLOR[seg.condition] : "#83959d" };
    });
  }, [analysis, samples]);

  const anomaliPhotos = useMemo(() => photos.filter((p) => p.kind === "anomali"), [photos]);
  const kmPhotos = useMemo(() => photos.filter((p) => p.kind === "kilometer"), [photos]);
  const routeLL = useMemo(
    () => trackFromSamples(samples).map((p) => ({ lat: p.latitude, lon: p.longitude })),
    [samples],
  );
  // Kilometer ABSOLUT (ikut STA awal ruas) agar sama dengan laporan dan lembar
  // acuan pengelola; STA tetap ditampilkan di tabel seksi untuk rincian meter.
  const kmAbs = (m: number) => ((m + (project?.staOffsetM ?? 0)) / 1000).toFixed(2);
  // Agregasi IRI per kilometer absolut — untuk disandingkan dgn data acuan ruas.
  const perKm = useMemo(() => {
    if (!analysis || !project) return [] as { km: number; iri: number; lengthM: number }[];
    const K = project.iriCoefficient ?? 1;
    return perKmIri(analysis, project.staOffsetM).map((k) => ({
      km: k.km,
      iri: k.iriRaw * K,
      lengthM: k.lengthM,
    }));
  }, [analysis, project]);
  const topBumps = useMemo(() => [...bumps].sort((x, y) => y.normalizedG - x.normalizedG), [bumps]);
  const photoForBump = (distanceM: number): PhotoMeta | undefined => {
    let best: PhotoMeta | undefined;
    let gap = Infinity;
    for (const p of anomaliPhotos) {
      const g = Math.abs(p.distanceM - distanceM);
      if (g < gap) {
        gap = g;
        best = p;
      }
    }
    return best && gap < 40 ? best : undefined;
  };

  const concernPhotoFor = (midM: number): PhotoMeta | undefined => {
    let best: PhotoMeta | undefined;
    let gap = Infinity;
    for (const p of anomaliPhotos) {
      const g = Math.abs(p.distanceM - midM);
      if (g < gap) {
        gap = g;
        best = p;
      }
    }
    return best && gap < 80 ? best : undefined;
  };

  const reanalyzeWith = (thresholds: Project["thresholds"], coefficient: number) =>
    analyzeSession(samples, thresholds, {
      coefficient,
      sectionLengthM: settings?.sectionLengthM ?? 100,
      fineLengthM: settings?.segmentLengthM ?? 25,
      concernCount: settings?.concernCount ?? 10,
    });

  const applyK = async () => {
    if (!vault || !project || !analysis) return;
    const ref = parseFloat(refIri.replace(",", "."));
    if (!Number.isFinite(ref) || ref <= 0 || analysis.iriRaw <= 0) {
      setKMsg("Masukkan IRI acuan yang valid (mis. 5.2).");
      return;
    }
    const K = ref / analysis.iriRaw;
    const updated = { ...project, iriCoefficient: K, updatedAt: Date.now() };
    await saveProject(vault, updated);
    setProject(updated);
    setAnalysis(reanalyzeWith(updated.thresholds, K));
    setRefIri("");
    setKMsg(`K disetel ${K.toFixed(2)} — IRI ruas kini ≈ ${ref.toFixed(2)} m/km. Berlaku untuk seluruh sesi proyek ini.`);
  };

  const resetK = async () => {
    if (!vault || !project) return;
    const updated = { ...project, iriCoefficient: 1, updatedAt: Date.now() };
    await saveProject(vault, updated);
    setProject(updated);
    setAnalysis(reanalyzeWith(updated.thresholds, 1));
    setKMsg("K dikembalikan ke 1,00 (tanpa kalibrasi).");
  };

  const doExport = async () => {
    if (!vault || !project || !meta || !analysis) return;
    setExporting(true);
    try {
      const zip = await buildSessionZip(vault, project, {
        meta, samples, bumps, photos, analysis, track: trackFromSamples(samples), mount: settings?.mount,
      });
      // Di lapangan laporan dikirim saat itu juga lewat aplikasi pesan; unduhan
      // tetap menjadi jalan cadangan bila peramban tak bisa membagikan berkas.
      await shareOrDownload(zip, `${sessionFolderName(meta, project.roadName)}.zip`, `Laporan IRI ${project.roadName}`, {
        nav: navigator,
        download: downloadBlob,
      });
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
  const off = project.staOffsetM;
  const bumpsPerKm = a.lengthM > 0 ? (bumps.length / a.lengthM) * 1000 : 0;
  const urgentCount =
    bumps.filter((b) => b.severity === "berat").length +
    a.sections.filter((s) => s.iri >= 7.5).length;

  const TABS = [
    { id: "ringkasan", label: "Ringkasan" },
    { id: "grafik", label: "Grafik" },
    { id: "seksi", label: "Seksi" },
    { id: "foto", label: "Foto" },
  ] as const;

  return (
    <div className="screen">
      <TopBar
        title="Ringkasan sesi"
        onBack={() => nav.replace({ name: "project", projectId })}
        right={<ConditionChip condition={a.condition} />}
      />
      {/* tab */}
      <div style={{ display: "flex", gap: 4, padding: "0.6rem 1rem", borderBottom: "1px solid var(--line-soft)", overflowX: "auto" }}>
        {TABS.map((tb) => (
          <button
            key={tb.id}
            onClick={() => setTab(tb.id)}
            className="btn"
            style={{
              minHeight: 36, padding: "0.35rem 0.8rem", fontSize: "0.82rem",
              background: tab === tb.id ? "var(--marka)" : "transparent",
              color: tab === tb.id ? "var(--marka-ink)" : "var(--ink-2)",
              border: tab === tb.id ? "none" : "1px solid var(--line)",
            }}
          >
            {tb.label}
          </button>
        ))}
      </div>

      <div className="screen-scroll">
        <div className="container stack fade-up" style={{ gap: "1rem" }}>
          <div>
            <Eyebrow>{project.roadName}</Eyebrow>
            <h1 style={{ fontSize: "1.3rem", margin: "0.2rem 0 0" }}>Jalur {meta.arah} · Lajur {meta.lajur}</h1>
            <div className="muted" style={{ fontSize: "0.82rem", marginTop: 2 }}>{new Date(meta.startedAt).toLocaleString("id-ID")}</div>
          </div>

          {meta.needsRepeat && (
            <div className="card card-pad" style={{ background: "var(--sedang-bg)", borderColor: "var(--sedang)", color: "var(--sedang)" }}>
              <strong>Disarankan diulang.</strong>
              <span style={{ color: "var(--ink-2)", fontSize: "0.85rem" }}> {(100 - a.validPercent).toFixed(0)}% data di luar jendela kecepatan.</span>
            </div>
          )}

          {urgentCount > 0 && (
            <div className="card card-pad" style={{ background: "var(--berat-bg)", borderColor: "var(--berat)", color: "var(--berat)" }}>
              <strong>🔴 {urgentCount} titik gawat darurat</strong>
              <span style={{ color: "var(--ink-2)", fontSize: "0.85rem" }}> (lubang berat / IRI ≥ 7,5). Ekspor berisi paket SENKOM untuk pemasangan rambu & ASSET untuk perbaikan.</span>
            </div>
          )}

          {tab === "ringkasan" && (
            <>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.6rem" }}>
                <StatTile label="IRI ruas (cIRI)" value={a.iri.toFixed(2)} unit="m/km" tone={a.condition === "baik" ? "baik" : a.condition === "rusak_berat" ? "kritis" : "peringatan"} />
                <StatTile label="Panjang" value={(a.lengthM / 1000).toFixed(2)} unit="km" />
                <StatTile label="Kecepatan rata" value={a.meanSpeedKmh.toFixed(0)} unit="km/j" />
                <StatTile label="Data sah" value={a.validPercent.toFixed(0)} unit="%" tone={a.validPercent >= 80 ? "baik" : "peringatan"} />
                <StatTile label="Lubang (anomali)" value={bumps.length} unit={`(${bumpsPerKm.toFixed(1)}/km)`} />
                <StatTile label="Foto" value={photos.length} unit={`L${anomaliPhotos.length}·KM${kmPhotos.length}`} />
              </div>

              {a.coefficient !== 1 && (
                <div className="muted mono" style={{ fontSize: "0.74rem" }}>
                  IRI mentah {a.iriRaw.toFixed(2)} × K {a.coefficient} = {a.iri.toFixed(2)} m/km
                </div>
              )}

              {/* Grade menurut skala IRI internasional (5 tingkat) */}
              <div className="card card-pad" style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span style={{ width: 12, height: 12, borderRadius: 3, background: iriGrade5(a.iri).color, flexShrink: 0 }} />
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 600 }}>{iriGrade5(a.iri).label} <span className="muted" style={{ fontWeight: 400 }}>· {iriGrade5(a.iri).en}</span></div>
                  <div className="muted" style={{ fontSize: "0.72rem" }}>Skala IRI internasional (&lt;2 Sangat Baik · &lt;3,5 Baik · &lt;5 Sedang · &lt;7,5 Buruk · ≥7,5 Sangat Buruk)</div>
                </div>
                <b className="mono" style={{ color: iriGrade5(a.iri).color }}>{a.iri.toFixed(2)}</b>
              </div>

              {/* Kalibrasi akurasi (koefisien K) — bikin IRI cocok ke acuan */}
              <div className="card card-pad">
                <div className="label" style={{ marginBottom: 6 }}>Kalibrasi akurasi (koefisien K)</div>
                <p className="muted" style={{ fontSize: "0.78rem", margin: "0 0 8px" }}>
                  IRI = model × K. Sekarang K = <b>{a.coefficient.toFixed(2)}</b> (IRI model mentah {a.iriRaw.toFixed(2)}). Punya IRI acuan untuk ruas ini (dari alat/aplikasi lain)? Masukkan — K disetel otomatis agar hasil cocok.
                </p>
                <p className="muted" style={{ fontSize: "0.73rem", margin: "0 0 8px", lineHeight: 1.5 }}>
                  Ini pencocokan satu titik untuk seluruh sesi. Bila punya acuan beberapa kilometer, pakai
                  panel <b>Kalibrasi skala ke data acuan</b> di layar proyek — hasilnya lebih dapat dipercaya
                  dan mutunya (korelasi) ikut dinilai.
                </p>
                <div style={{ display: "flex", gap: 8 }}>
                  <input
                    className="input mono"
                    inputMode="decimal"
                    placeholder="IRI acuan, mis. 5.2"
                    value={refIri}
                    onChange={(e) => setRefIri(e.target.value)}
                    style={{ flex: 1 }}
                  />
                  <button className="btn btn-primary" onClick={applyK} disabled={!refIri.trim()}>Setel K</button>
                </div>
                {a.coefficient !== 1 && (
                  <button className="btn btn-block" style={{ marginTop: 6 }} onClick={resetK}>Reset K = 1,00</button>
                )}
                {kMsg && <div className="mono" style={{ fontSize: "0.74rem", marginTop: 6, color: "var(--baik)" }}>{kMsg}</div>}
                <p className="muted" style={{ fontSize: "0.72rem", marginTop: 6 }}>Cukup sekali per kendaraan/ruas acuan. Berlaku untuk seluruh sesi proyek ini.</p>
              </div>

              {/* Metrik kekasaran multi-satuan */}
              <div className="card card-pad">
                <div className="label" style={{ marginBottom: 8 }}>Kekasaran (multi-satuan)</div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.5rem 0.8rem" }}>
                  <Metric label="IRI ruas" value={a.iri.toFixed(2)} unit="m/km" />
                  <Metric label="Naik-turun rata" value={a.cmPerMeter.toFixed(2)} unit="cm/m" />
                  <Metric label="Total naik-turun" value={(a.totalDeviationMm / 1000).toFixed(2)} unit="m" />
                  <Metric label="Per total km" value={a.mPerKm.toFixed(2)} unit="m/km" />
                </div>
                <div className="muted" style={{ fontSize: "0.72rem", marginTop: 8 }}>
                  Sepanjang {(a.lengthM / 1000).toFixed(2)} km ditempuh. IRI = model quarter-car; naik-turun = akumulasi Σ|Δ| profil.
                </div>
              </div>

              <div className="card card-pad">
                <div className="label" style={{ marginBottom: 10 }}>Distribusi kondisi (per seksi 100 m)</div>
                <ConditionBar breakdown={a.breakdown} />
                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", marginTop: 10 }}>
                  {(["baik", "sedang", "rusak_ringan", "rusak_berat"] as ConditionClass[]).map((k) => (
                    <span key={k} className="mono muted" style={{ fontSize: "0.72rem" }}>
                      {CONDITION_LABEL[k]}: <b style={{ color: CONDITION_COLOR[k] }}>{a.distribution[k].count}</b> ({a.distribution[k].percent.toFixed(0)}%)
                    </span>
                  ))}
                </div>
              </div>

              {mapPoints.length > 0 && (
                <div className="card" style={{ overflow: "hidden" }}>
                  <div style={{ height: 240 }}><RouteMap points={mapPoints} live={false} interactive /></div>
                  <div className="muted" style={{ fontSize: "0.72rem", padding: "0.5rem 0.7rem" }}>Rute diwarnai per kondisi ruas 100 m.</div>
                </div>
              )}

              {a.gpsStart && a.gpsEnd && (
                <div className="card card-pad mono" style={{ fontSize: "0.74rem", display: "grid", gridTemplateColumns: "auto 1fr", gap: "0.3rem 0.8rem" }}>
                  <span className="muted">GPS awal</span><span>{a.gpsStart.lat.toFixed(5)}, {a.gpsStart.lon.toFixed(5)}</span>
                  <span className="muted">GPS akhir</span><span>{a.gpsEnd.lat.toFixed(5)}, {a.gpsEnd.lon.toFixed(5)}</span>
                  <span className="muted">Metode</span><span>Quarter-car golden car (FOH)</span>
                </div>
              )}
            </>
          )}

          {tab === "grafik" && (
            <>
              <div className="card card-pad">
                <div className="label" style={{ marginBottom: 8 }}>Deviasi profil sepanjang rute (mm)</div>
                <Svg html={deviationGraphSvg(a.profileMm, a.sections, a.spacingM, { theme: DARK_THEME, height: 170 })} />
              </div>
              <div className="card card-pad">
                <div className="label" style={{ marginBottom: 8 }}>IRI per segmen halus ({settings?.segmentLengthM ?? 25} m)</div>
                <Svg html={iriBarsSvg(a.fineSegments, project.thresholds, { theme: DARK_THEME, height: 150 })} />
              </div>
              <div className="card card-pad">
                <div className="label" style={{ marginBottom: 8 }}>IRI per seksi 100 m</div>
                <Svg html={iriBarsSvg(a.sections, project.thresholds, { theme: DARK_THEME, height: 130 })} />
              </div>
            </>
          )}

          {tab === "seksi" && (
            <>
              <div className="label">Segmen perlu perhatian (top {a.concerns.length})</div>
              {a.concerns.map((c) => {
                const photo = concernPhotoFor((c.startM + c.endM) / 2);
                const url = photo ? photoUrls[photo.id] : undefined;
                return (
                  <div key={c.rank} className="card card-pad">
                    <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
                      <span className="mono muted">#{c.rank}</span>
                      <b className="mono" style={{ color: CONDITION_COLOR[c.condition] }}>IRI {c.iri.toFixed(2)}</b>
                      <span className="mono muted" style={{ fontSize: "0.74rem" }}>KM {kmAbs((c.startM + c.endM) / 2)} · {c.meanSpeedKmh.toFixed(0)} km/j</span>
                    </div>
                    <div className="mono muted" style={{ fontSize: "0.7rem", marginTop: 2 }}>
                      STA {formatStationing(c.startM + off)}–{formatStationing(c.endM + off)}
                      {c.midLat != null && c.midLon != null && <> · {c.midLat.toFixed(5)}, {c.midLon.toFixed(5)}</>}
                    </div>
                    <div className="mono" style={{ fontSize: "0.76rem", color: "var(--berat)", margin: "4px 0 8px" }}>
                      Ʃ|Δ|: <b>{c.sumAbsDevMm.toFixed(1)} mm</b> · Peak: <b>{c.peakDevMm.toFixed(1)} mm</b>
                      {photo?.leadTime != null && <> · foto mundur <b>{photo.leadTime.toFixed(2)} dtk</b></>}
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: url ? "1fr 1fr" : "1fr 1fr", gap: 8, alignItems: "center" }}>
                      <Svg html={miniProfileSvg(c.profileSliceMm, { theme: DARK_THEME, height: 80 })} />
                      {url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={url} alt={`lubang #${c.rank}`} style={{ width: "100%", borderRadius: 6, maxHeight: 150, objectFit: "cover" }} />
                      ) : c.midLat != null && c.midLon != null && routeLL.length > 1 ? (
                        <Svg html={locationThumbSvg(routeLL, { lat: c.midLat, lon: c.midLon }, { theme: DARK_THEME, height: 80 })} />
                      ) : null}
                    </div>
                  </div>
                );
              })}

              {perKm.length > 0 && (
                <div className="card" style={{ overflow: "hidden" }}>
                  <div className="label" style={{ padding: "0.8rem 0.9rem 0.2rem" }}>IRI per kilometer</div>
                  <div className="muted" style={{ fontSize: "0.7rem", padding: "0 0.9rem 0.5rem" }}>
                    Bandingkan langsung dengan data acuan ruasmu untuk cek akurasi.
                  </div>
                  {perKm.map((k) => (
                    <div key={k.km} style={{ display: "flex", alignItems: "center", gap: "0.6rem", padding: "0.5rem 0.9rem", borderTop: "1px solid var(--line-soft)" }}>
                      <span style={{ width: 7, height: 20, borderRadius: 2, background: CONDITION_COLOR[classifyIri(k.iri, project.thresholds)], flexShrink: 0 }} />
                      <span className="mono" style={{ flex: 1, fontSize: "0.8rem" }}>
                        KM {k.km}–{k.km + 1}
                        {k.lengthM < 950 && (
                          <span className="muted" style={{ fontSize: "0.66rem" }}> · sebagian ({(k.lengthM / 1000).toFixed(2)} km)</span>
                        )}
                      </span>
                      <span className="mono" style={{ fontWeight: 700, width: 52, textAlign: "right" }}>{k.iri.toFixed(2)}</span>
                      <span className="muted mono" style={{ fontSize: "0.66rem", width: 74, textAlign: "right" }}>{iriGrade5(k.iri).en}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="card" style={{ overflow: "hidden" }}>
                <div className="label" style={{ padding: "0.8rem 0.9rem 0.4rem" }}>Tabel seksi 100 m</div>
                <div style={{ maxHeight: 340, overflowY: "auto" }} className="thin-scroll">
                  {a.sections.map((s, i) => (
                    <div key={i} style={{ display: "flex", alignItems: "center", gap: "0.5rem", padding: "0.5rem 0.9rem", borderTop: "1px solid var(--line-soft)" }}>
                      <span style={{ width: 7, height: 22, borderRadius: 2, background: CONDITION_COLOR[s.condition], flexShrink: 0 }} />
                      <span className="mono muted" style={{ fontSize: "0.72rem", flex: 1, minWidth: 0 }}>{formatStationing(s.startM + off)}</span>
                      <span className="mono" style={{ fontWeight: 600, width: 44, textAlign: "right" }}>{s.iri.toFixed(2)}</span>
                      <span className="mono muted" style={{ fontSize: "0.68rem", width: 58, textAlign: "right" }}>Δ{s.sumAbsDevMm.toFixed(0)}mm</span>
                      <span className="mono muted" style={{ fontSize: "0.68rem", width: 54, textAlign: "right" }}>P{s.peakDevMm.toFixed(0)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}

          {tab === "foto" && (
            <>
              <div className="label">Foto lubang / anomali ({anomaliPhotos.length})</div>
              {anomaliPhotos.length === 0 ? (
                <div className="muted" style={{ fontSize: "0.85rem" }}>Tidak ada foto lubang pada sesi ini.</div>
              ) : (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 }}>
                  {anomaliPhotos.map((p) => (
                    <PhotoCell
                      key={p.id}
                      url={photoUrls[p.id]}
                      badge={p.severity ?? "lubang"}
                      badgeClass="berat"
                      sub={`KM ${kmAbs(p.distanceM)}`}
                      sub2={p.leadTime != null ? `↩ ${p.leadTime.toFixed(2)}s` : undefined}
                    />
                  ))}
                </div>
              )}

              <div className="label" style={{ marginTop: 6 }}>Foto per kilometer ({kmPhotos.length})</div>
              {kmPhotos.length === 0 ? (
                <div className="muted" style={{ fontSize: "0.85rem" }}>Belum ada foto per kilometer.</div>
              ) : (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 }}>
                  {kmPhotos.map((p) => (
                    <PhotoCell
                      key={p.id}
                      url={photoUrls[p.id]}
                      badge={p.label ? p.label : "KM"}
                      badgeClass="netral"
                      sub={`KM ${kmAbs(p.distanceM)}`}
                    />
                  ))}
                </div>
              )}
            </>
          )}

          {bumps.length > 0 && tab === "seksi" && (
            <>
              <div className="label">Lubang / anomali terberat ({Math.min(topBumps.length, 8)})</div>
              {topBumps.slice(0, 8).map((b) => {
                const photo = photoForBump(b.distanceM);
                const url = photo ? photoUrls[photo.id] : undefined;
                const sig = bumpSignatureSeries(samples, b.timestamp, 2);
                return (
                  <div key={b.id} className="card card-pad">
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <BumpChip severity={b.severity} />
                      <b className="mono">KM {kmAbs(b.distanceM)}</b>
                      <span className="mono muted" style={{ fontSize: "0.72rem" }}>{b.normalizedG.toFixed(2)} g · {b.speedKmh.toFixed(0)} km/j</span>
                    </div>
                    <div className="mono muted" style={{ fontSize: "0.68rem", margin: "3px 0 8px" }}>
                      STA {formatStationing(b.distanceM + off)}
                      {b.latitude != null && b.longitude != null && <> · <a href={osmLink(b.latitude, b.longitude)} target="_blank" rel="noreferrer" style={{ color: "var(--marka)" }}>{b.latitude.toFixed(5)}, {b.longitude.toFixed(5)}</a></>}
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, alignItems: "start" }}>
                      {/* Foto HP */}
                      <div>
                        <div className="label" style={{ fontSize: "0.54rem", marginBottom: 3 }}>Foto HP</div>
                        {url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={url} alt={`lubang KM ${kmAbs(b.distanceM)}`} style={{ width: "100%", borderRadius: 6, maxHeight: 130, objectFit: "cover" }} />
                        ) : (
                          <div className="muted" style={{ fontSize: "0.68rem" }}>tanpa foto</div>
                        )}
                      </div>
                      {/* Screenshot peta lokasi */}
                      <div>
                        <div className="label" style={{ fontSize: "0.54rem", marginBottom: 3 }}>Peta lokasi</div>
                        {b.latitude != null && b.longitude != null ? (
                          <MapThumb lat={b.latitude} lon={b.longitude} route={routeLL} />
                        ) : (
                          <div className="muted" style={{ fontSize: "0.68rem" }}>tanpa GPS</div>
                        )}
                      </div>
                      {/* Grafik guncangan ±2 dtk */}
                      <div>
                        <div className="label" style={{ fontSize: "0.54rem", marginBottom: 3 }}>Guncangan ±2s</div>
                        <Svg html={bumpSignatureSvg(sig, { theme: DARK_THEME, height: 100 })} />
                      </div>
                    </div>
                  </div>
                );
              })}
            </>
          )}

          <button className="btn btn-primary btn-block btn-lg" onClick={doExport} disabled={exporting}>
            {exporting ? "Menyusun ZIP…" : "⤓ Ekspor / bagikan lengkap (Excel, HTML, CSV, foto, tanda tangan)"}
          </button>
          <p className="muted" style={{ fontSize: "0.74rem", textAlign: "center", marginTop: "-0.3rem" }}>
            laporan.html (→PDF) · laporan.xlsx (audit) · CSV · rute.geojson · foto lubang & kilometer · video · peran/ (senkom·asset·operator) · manifest Ed25519
          </p>
          <div style={{ height: "1.5rem" }} />
        </div>
      </div>
    </div>
  );
}

function PhotoCell({ url, badge, badgeClass, sub, sub2 }: { url?: string; badge: string; badgeClass: string; sub: string; sub2?: string }) {
  return (
    <div className="card" style={{ overflow: "hidden", aspectRatio: "3/4", position: "relative" }}>
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt={badge} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
      ) : (
        <div style={{ display: "grid", placeItems: "center", height: "100%" }} className="muted">…</div>
      )}
      <span className={`chip ${badgeClass}`} style={{ position: "absolute", left: 4, top: 4, fontSize: "0.54rem" }}>{badge}</span>
      {sub2 && <span className="mono" style={{ position: "absolute", right: 4, top: 4, fontSize: "0.54rem", background: "rgba(0,0,0,0.5)", color: "#fff", padding: "1px 4px", borderRadius: 3 }}>{sub2}</span>}
      <span className="mono" style={{ position: "absolute", left: 4, bottom: 4, fontSize: "0.6rem", background: "rgba(0,0,0,0.5)", color: "#fff", padding: "1px 4px", borderRadius: 3 }}>{sub}</span>
    </div>
  );
}

function MapThumb({ lat, lon, route }: { lat: number; lon: number; route: { lat: number; lon: number }[] }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return <Svg html={locationThumbSvg(route, { lat, lon }, { theme: DARK_THEME, height: 110 })} />;
  }
  return (
    <a href={osmLink(lat, lon)} target="_blank" rel="noreferrer" style={{ display: "block" }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={staticMapUrl(lat, lon, { w: 320, h: 150 })}
        alt="lokasi di peta"
        onError={() => setFailed(true)}
        style={{ width: "100%", borderRadius: 6, maxHeight: 150, objectFit: "cover", display: "block" }}
      />
    </a>
  );
}

function Metric({ label, value, unit }: { label: string; value: string; unit: string }) {
  return (
    <div>
      <div className="label" style={{ fontSize: "0.6rem" }}>{label}</div>
      <div className="mono" style={{ fontSize: "1.05rem", fontWeight: 650 }}>
        {value} <span className="muted" style={{ fontSize: "0.68rem", fontWeight: 400 }}>{unit}</span>
      </div>
    </div>
  );
}
