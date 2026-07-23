"use client";

import { useEffect, useMemo, useState } from "react";
import { useApp } from "@/state/AppContext";
import { getProject, listSessions, deleteSession, deleteProject, saveProject } from "@/lib/store/db";
import type { Project, SessionMeta } from "@/lib/store/types";
import { fitCoefficient, judgeFit, type CalPoint, type CalVerdict } from "@/lib/core/calibration";
import { formatStationing } from "@/lib/core/geo";
import { classifyIri, iriGrade5, type ConditionClass } from "@/lib/core/iri";
import { trendLineSvg, DARK_THEME } from "@/lib/report/charts";
import { ConditionChip, TopBar, EmptyState, Eyebrow } from "@/components/ui";
import type { Nav } from "./nav";

const CONDITION_COLOR: Record<ConditionClass, string> = {
  baik: "#35c08c", sedang: "#e7ae43", rusak_ringan: "#e97f3f", rusak_berat: "#eb5b4c",
};

type Period = "harian" | "mingguan" | "bulanan" | "tahunan";

interface PeriodGroup {
  key: string;
  label: string;
  sessions: SessionMeta[];
  avgIri: number;
  avgSpeed: number;
  totalKm: number;
  totalBumps: number;
}

function isoWeek(d: Date): { year: number; week: number } {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((t.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return { year: t.getUTCFullYear(), week };
}

function periodKey(ms: number, period: Period): { key: string; label: string } {
  const d = new Date(ms);
  const y = d.getFullYear();
  if (period === "tahunan") return { key: `${y}`, label: `${y}` };
  if (period === "bulanan") {
    const m = String(d.getMonth() + 1).padStart(2, "0");
    return { key: `${y}-${m}`, label: d.toLocaleDateString("id-ID", { month: "long", year: "numeric" }) };
  }
  if (period === "mingguan") {
    const { year, week } = isoWeek(d);
    return { key: `${year}-W${String(week).padStart(2, "0")}`, label: `Minggu ${week}, ${year}` };
  }
  return {
    key: `${y}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`,
    label: d.toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric" }),
  };
}

/** Kelompokkan sesi per periode (rekap: berapa kali uji, IRI/kecepatan rata, dll.). */
function groupByPeriod(sessions: SessionMeta[], period: Period): PeriodGroup[] {
  const map = new Map<string, { label: string; arr: SessionMeta[] }>();
  for (const s of sessions) {
    const { key, label } = periodKey(s.startedAt, period);
    if (!map.has(key)) map.set(key, { label, arr: [] });
    map.get(key)!.arr.push(s);
  }
  const out: PeriodGroup[] = [];
  for (const [key, { label, arr }] of map) {
    let iriW = 0, len = 0, spd = 0, km = 0, bumps = 0;
    for (const s of arr) {
      if (s.iri > 0 && s.lengthM > 0) { iriW += s.iri * s.lengthM; len += s.lengthM; }
      spd += s.meanSpeedKmh;
      km += s.lengthM / 1000;
      bumps += s.bumpCount;
    }
    out.push({
      key, label, sessions: arr,
      avgIri: len > 0 ? iriW / len : 0,
      avgSpeed: arr.length > 0 ? spd / arr.length : 0,
      totalKm: km, totalBumps: bumps,
    });
  }
  return out.sort((a, b) => (a.key < b.key ? 1 : -1)); // terbaru dulu
}

/** Satu kolom matriks: satu kombinasi arah × lajur, mis. "A · L1". */
interface LaneCol {
  key: string;
  label: string;
}

interface KmRow {
  km: number;
  /** IRI (sudah × K) per kolom lajur; kosong bila lajur itu belum disurvei. */
  cells: Map<string, { iri: number; partial: boolean }>;
  avg: number;
  /** Rata antar-lajur SEBELUM dikali K — masukan pencocokan koefisien. */
  avgRaw: number;
  /** Benar bila setiap lajur pada kilometer ini terekam penuh. */
  full: boolean;
}

/**
 * Rakit matriks KM × lajur dari rekap per kilometer tiap sesi — bentuk yang sama
 * dengan lembar acuan pengelola jalan ("KM 21 L1 = 5,6"). Bila satu lajur direkam
 * beberapa kali, nilai kilometer tersebut dirata-rata tertimbang panjang.
 */
function kmMatrix(sessions: SessionMeta[], coefficient: number): { cols: LaneCol[]; rows: KmRow[] } {
  const colMap = new Map<string, string>();
  const acc = new Map<number, Map<string, { iriLen: number; len: number }>>();
  for (const s of sessions) {
    if (!s.perKm?.length) continue;
    const key = `${s.arah}-${s.lajur}`;
    colMap.set(key, `${s.arah} · ${s.lajur}`);
    for (const k of s.perKm) {
      if (k.lengthM <= 0) continue;
      const row = acc.get(k.km) ?? new Map();
      const cell = row.get(key) ?? { iriLen: 0, len: 0 };
      cell.iriLen += k.iriRaw * k.lengthM;
      cell.len += k.lengthM;
      row.set(key, cell);
      acc.set(k.km, row);
    }
  }
  const cols = [...colMap.entries()]
    .map(([key, label]) => ({ key, label }))
    .sort((a, b) => a.label.localeCompare(b.label, "id"));
  const rows: KmRow[] = [...acc.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([km, row]) => {
      const cells = new Map<string, { iri: number; partial: boolean }>();
      let sumRaw = 0;
      let n = 0;
      let full = true;
      for (const [key, c] of row) {
        const raw = c.len > 0 ? c.iriLen / c.len : 0;
        const partial = c.len < 950;
        cells.set(key, { iri: raw * coefficient, partial });
        if (partial) full = false;
        sumRaw += raw;
        n++;
      }
      const avgRaw = n > 0 ? sumRaw / n : 0;
      return { km, cells, avg: avgRaw * coefficient, avgRaw, full };
    });
  return { cols, rows };
}

export function ProjectDetail({ nav, projectId }: { nav: Nav; projectId: string }) {
  const { vault } = useApp();
  const [project, setProject] = useState<Project | null>(null);
  const [sessions, setSessions] = useState<SessionMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [period, setPeriod] = useState<Period>("harian");
  const [showAll, setShowAll] = useState(false);
  const groups = useMemo(() => groupByPeriod(sessions, period), [sessions, period]);
  // Deret tren (terlama → terbaru) untuk grafik & kesimpulan.
  const trend = useMemo(
    () => [...groups].filter((g) => g.avgIri > 0).reverse().map((g) => ({ label: g.label, value: g.avgIri })),
    [groups],
  );
  const matrix = useMemo(
    () => kmMatrix(sessions, project?.iriCoefficient ?? 1),
    [sessions, project],
  );
  // Kalibrasi: nilai acuan per KM. Yang tersimpan di proyek jadi nilai dasar,
  // ketikan operator menimpanya — diturunkan, bukan disalin lewat effect.
  const [refEdits, setRefEdits] = useState<Record<number, string>>({});
  const [calMsg, setCalMsg] = useState<string | null>(null);
  const storedRefs = useMemo(() => {
    const m: Record<number, string> = {};
    for (const r of project?.referenceIri ?? []) m[r.km] = String(r.iri);
    return m;
  }, [project]);
  const refValue = (km: number) => refEdits[km] ?? storedRefs[km] ?? "";

  const fit = useMemo(() => {
    const pts: CalPoint[] = [];
    for (const row of matrix.rows) {
      const raw = parseFloat((refEdits[row.km] ?? storedRefs[row.km] ?? "").replace(",", "."));
      if (Number.isFinite(raw) && raw > 0 && row.avgRaw > 0) {
        pts.push({ km: row.km, model: row.avgRaw, ref: raw });
      }
    }
    return fitCoefficient(pts);
  }, [matrix, refEdits, storedRefs]);

  const applyFit = async () => {
    if (!vault || !project || !fit) return;
    const referenceIri = fit.residuals.map((r) => ({ km: r.km, iri: r.ref }));
    const updated = { ...project, iriCoefficient: fit.k, referenceIri, updatedAt: Date.now() };
    await saveProject(vault, updated);
    setProject(updated);
    setCalMsg(
      `K disetel ${fit.k.toFixed(3)} dari ${fit.n} kilometer acuan. ` +
        `Berlaku untuk seluruh sesi proyek ini — buka ringkasan sesi untuk melihat angka barunya.`,
    );
  };

  const clearRefs = async () => {
    if (!vault || !project) return;
    const updated = { ...project, iriCoefficient: 1, referenceIri: [], updatedAt: Date.now() };
    await saveProject(vault, updated);
    setProject(updated);
    setRefEdits({});
    setCalMsg("Acuan dihapus dan K dikembalikan ke 1,000 (tanpa kalibrasi).");
  };
  const overall = useMemo(() => {
    let iriW = 0, len = 0, spd = 0;
    for (const s of sessions) {
      if (s.iri > 0 && s.lengthM > 0) { iriW += s.iri * s.lengthM; len += s.lengthM; }
      spd += s.meanSpeedKmh;
    }
    return {
      avgIri: len > 0 ? iriW / len : 0,
      avgSpeed: sessions.length ? spd / sessions.length : 0,
      count: sessions.length,
    };
  }, [sessions]);

  const reload = async () => {
    if (!vault) return;
    setProject((await getProject(vault, projectId)) ?? null);
    setSessions(await listSessions(vault, projectId));
    setLoading(false);
  };

  useEffect(() => {
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vault, projectId]);

  const removeSession = async (id: string) => {
    if (!confirm("Hapus sesi ini beserta datanya?")) return;
    await deleteSession(id);
    reload();
  };

  const removeProject = async () => {
    if (!confirm("Hapus proyek ini dan SEMUA sesinya? Tak bisa dibatalkan.")) return;
    await deleteProject(projectId);
    nav.reset({ name: "home" });
  };

  return (
    <div className="screen">
      <TopBar
        title={project?.name ?? "Proyek"}
        onBack={nav.pop}
        right={
          <button className="btn btn-ghost btn-danger" style={{ minHeight: 38, padding: "0.3rem 0.6rem" }} onClick={removeProject}>
            Hapus
          </button>
        }
      />
      <div className="screen-scroll">
        <div className="container stack" style={{ gap: "1rem" }}>
          {project && (
            <div>
              <Eyebrow>Ruas</Eyebrow>
              <h1 style={{ fontSize: "1.25rem", margin: "0.2rem 0 0.3rem" }}>{project.roadName}</h1>
              <div className="muted mono" style={{ fontSize: "0.76rem" }}>
                mulai STA {formatStationing(project.staOffsetM)} · ambang baik &lt;{project.thresholds.baik} m/km
              </div>
            </div>
          )}

          <button className="btn btn-primary btn-block btn-lg" onClick={() => nav.push({ name: "setup", projectId })}>
            + Rekam sesi baru
          </button>

          {/* Ringkasan & tren */}
          {!loading && sessions.length > 0 && (
            <div className="card card-pad">
              <div style={{ display: "flex", gap: "0.5rem", justifyContent: "space-between", flexWrap: "wrap" }}>
                <StatMini label="Total uji" value={`${overall.count}×`} />
                {overall.avgIri > 0 && project && (
                  <StatMini label="IRI rata" value={overall.avgIri.toFixed(2)} color={CONDITION_COLOR[classifyIri(overall.avgIri, project.thresholds)]} />
                )}
                <StatMini label="Kec. rata" value={`${overall.avgSpeed.toFixed(0)} km/j`} />
                {overall.avgIri > 0 && <StatMini label="Kelas (int'l)" value={iriGrade5(overall.avgIri).label} color={iriGrade5(overall.avgIri).color} />}
              </div>
              {trend.length >= 2 && (
                <>
                  <div className="label" style={{ margin: "12px 0 4px" }}>Tren IRI rata per {period === "harian" ? "hari" : period === "mingguan" ? "minggu" : period === "bulanan" ? "bulan" : "tahun"}</div>
                  <div dangerouslySetInnerHTML={{ __html: trendLineSvg(trend, { theme: DARK_THEME, height: 150 }) }} />
                  <Conclusion trend={trend} />
                </>
              )}
            </div>
          )}

          {/* Matriks KM × lajur — sebentuk lembar acuan pengelola jalan. */}
          {matrix.rows.length > 0 && project && (
            <div className="card" style={{ overflow: "hidden" }}>
              <div style={{ padding: "0.8rem 0.9rem 0.1rem" }}>
                <div className="label">IRI per kilometer × lajur (m/km)</div>
                <div className="muted" style={{ fontSize: "0.7rem", marginTop: 2 }}>
                  Gabungan seluruh sesi. Nomor KM mengikuti STA awal ruas; nilai bertanda{" "}
                  <span className="mono">*</span> berarti kilometer itu belum terekam penuh.
                </div>
              </div>
              <div style={{ overflowX: "auto", padding: "0.6rem 0.9rem 0.9rem" }} className="thin-scroll">
                <table className="mono" style={{ borderCollapse: "collapse", fontSize: "0.76rem", minWidth: "100%" }}>
                  <thead>
                    <tr>
                      <th style={{ textAlign: "left", padding: "0.3rem 0.5rem 0.4rem 0", whiteSpace: "nowrap" }}>KM</th>
                      {matrix.cols.map((c) => (
                        <th key={c.key} style={{ textAlign: "right", padding: "0.3rem 0.5rem 0.4rem", whiteSpace: "nowrap" }}>
                          {c.label}
                        </th>
                      ))}
                      <th style={{ textAlign: "right", padding: "0.3rem 0 0.4rem 0.5rem", whiteSpace: "nowrap" }}>Rata</th>
                    </tr>
                  </thead>
                  <tbody>
                    {matrix.rows.map((r) => (
                      <tr key={r.km} style={{ borderTop: "1px solid var(--line-soft)" }}>
                        <td style={{ padding: "0.34rem 0.5rem 0.34rem 0", whiteSpace: "nowrap" }}>
                          {r.km}–{r.km + 1}
                        </td>
                        {matrix.cols.map((c) => {
                          const cell = r.cells.get(c.key);
                          return (
                            <td key={c.key} style={{ textAlign: "right", padding: "0.34rem 0.5rem", whiteSpace: "nowrap" }}>
                              {cell ? (
                                <b style={{ color: CONDITION_COLOR[classifyIri(cell.iri, project.thresholds)] }}>
                                  {cell.iri.toFixed(2)}
                                  {cell.partial && <span className="muted">*</span>}
                                </b>
                              ) : (
                                <span className="muted">–</span>
                              )}
                            </td>
                          );
                        })}
                        <td style={{ textAlign: "right", padding: "0.34rem 0 0.34rem 0.5rem", whiteSpace: "nowrap", fontWeight: 700 }}>
                          {r.avg.toFixed(2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Kalibrasi K dari beberapa kilometer acuan sekaligus. */}
          {matrix.rows.length > 0 && project && (
            <div className="card card-pad">
              <div className="label">Kalibrasi skala ke data acuan</div>
              <div className="muted" style={{ fontSize: "0.72rem", margin: "3px 0 10px", lineHeight: 1.5 }}>
                Isi IRI acuan (dari alat/lembar resmi) pada kilometer yang kamu punya datanya.
                Koefisien K dicocokkan dari seluruh titik sekaligus — makin banyak kilometer,
                makin dapat dipercaya. Kilometer yang belum terekam penuh sebaiknya dikosongkan.
              </div>

              <div className="stack" style={{ gap: "0.4rem" }}>
                {matrix.rows.map((row) => {
                  const res = fit?.residuals.find((x) => x.km === row.km);
                  return (
                    <div key={row.km} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span className="mono" style={{ width: 66, fontSize: "0.76rem", flexShrink: 0 }}>
                        KM {row.km}
                        {!row.full && <span className="muted">*</span>}
                      </span>
                      <span className="mono muted" style={{ width: 58, fontSize: "0.74rem", textAlign: "right", flexShrink: 0 }}>
                        {row.avgRaw.toFixed(2)}
                      </span>
                      <span className="muted" style={{ fontSize: "0.72rem", flexShrink: 0 }}>→</span>
                      <input
                        className="input mono"
                        inputMode="decimal"
                        placeholder="acuan"
                        value={refValue(row.km)}
                        onChange={(e) => setRefEdits((r) => ({ ...r, [row.km]: e.target.value }))}
                        style={{ width: 82, minHeight: 36, padding: "0.25rem 0.5rem", fontSize: "0.8rem", flexShrink: 0 }}
                      />
                      {res && (
                        <span
                          className="mono"
                          style={{
                            fontSize: "0.7rem",
                            color: Math.abs(res.errorPct) <= 15 ? "var(--baik)" : "var(--berat)",
                          }}
                        >
                          {res.fitted.toFixed(2)} ({res.errorPct >= 0 ? "+" : ""}
                          {res.errorPct.toFixed(0)}%)
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>

              {fit ? (
                <>
                  <div
                    className="mono"
                    style={{ display: "flex", gap: 14, flexWrap: "wrap", fontSize: "0.78rem", margin: "12px 0 6px" }}
                  >
                    <span>K <b>{fit.k.toFixed(3)}</b></span>
                    <span>r <b>{fit.r.toFixed(2)}</b></span>
                    <span>galat rata <b>{fit.mape.toFixed(1)}%</b></span>
                    <span className="muted">{fit.n} titik</span>
                  </div>
                  <FitVerdict fit={fit} />
                  <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                    <button className="btn btn-primary" style={{ minHeight: 40, flex: 1 }} onClick={applyFit}>
                      Simpan acuan &amp; terapkan K
                    </button>
                    <button className="btn btn-ghost" style={{ minHeight: 40 }} onClick={clearRefs}>
                      Reset
                    </button>
                  </div>
                </>
              ) : (
                <div className="muted" style={{ fontSize: "0.74rem", marginTop: 10 }}>
                  Kolom kiri = hasil aplikasi sebelum dikali K. Isi minimal satu nilai acuan untuk mencocokkan.
                </div>
              )}
              {calMsg && (
                <div className="muted" style={{ fontSize: "0.74rem", marginTop: 8, lineHeight: 1.5 }}>{calMsg}</div>
              )}
            </div>
          )}

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <Eyebrow>Rekap {showAll ? "semua sesi" : "per periode"}</Eyebrow>
            <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
              {(["harian", "mingguan", "bulanan", "tahunan"] as const).map((v) => (
                <button
                  key={v}
                  onClick={() => { setPeriod(v); setShowAll(false); }}
                  className="btn"
                  style={{
                    minHeight: 30, padding: "0.2rem 0.6rem", fontSize: "0.74rem",
                    background: !showAll && period === v ? "var(--marka)" : "transparent",
                    color: !showAll && period === v ? "var(--marka-ink)" : "var(--ink-2)",
                    border: !showAll && period === v ? "none" : "1px solid var(--line)",
                  }}
                >
                  {v === "harian" ? "Hari" : v === "mingguan" ? "Minggu" : v === "bulanan" ? "Bulan" : "Tahun"}
                </button>
              ))}
              <button
                onClick={() => setShowAll(true)}
                className="btn"
                style={{
                  minHeight: 30, padding: "0.2rem 0.6rem", fontSize: "0.74rem",
                  background: showAll ? "var(--marka)" : "transparent",
                  color: showAll ? "var(--marka-ink)" : "var(--ink-2)",
                  border: showAll ? "none" : "1px solid var(--line)",
                }}
              >
                Semua
              </button>
            </div>
          </div>

          {loading ? (
            <div className="muted">Memuat…</div>
          ) : sessions.length === 0 ? (
            <EmptyState title="Belum ada sesi">Rekam pass pertama untuk arah & lajur mana pun.</EmptyState>
          ) : showAll ? (
            <div className="stack" style={{ gap: "0.6rem" }}>
              {sessions.map((s) => (
                <SessionRow key={s.id} s={s} project={project} onOpen={() => nav.push({ name: "summary", projectId, sessionId: s.id })} onDelete={() => removeSession(s.id)} />
              ))}
            </div>
          ) : (
            <div className="stack" style={{ gap: "0.9rem" }}>
              {groups.map((g) => (
                <div key={g.key} className="card card-pad">
                  <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                    <b style={{ fontSize: "0.92rem" }}>{g.label}</b>
                    <span className="mono muted" style={{ fontSize: "0.74rem" }}>{g.sessions.length}× uji</span>
                  </div>
                  <div className="mono" style={{ fontSize: "0.76rem", margin: "6px 0 10px", display: "flex", gap: 12, flexWrap: "wrap" }}>
                    {g.avgIri > 0 && project && (
                      <span>IRI rata <b style={{ color: CONDITION_COLOR[classifyIri(g.avgIri, project.thresholds)] }}>{g.avgIri.toFixed(2)}</b> <span className="muted">m/km</span></span>
                    )}
                    <span>{g.avgSpeed.toFixed(0)} <span className="muted">km/j</span></span>
                    <span>{g.totalKm.toFixed(2)} <span className="muted">km</span></span>
                    <span>{g.totalBumps} <span className="muted">guncangan</span></span>
                  </div>
                  <div className="stack" style={{ gap: "0.5rem" }}>
                    {g.sessions.map((s) => (
                      <SessionRow key={s.id} s={s} project={project} compact onOpen={() => nav.push({ name: "summary", projectId, sessionId: s.id })} onDelete={() => removeSession(s.id)} />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
          <div style={{ height: "1.5rem" }} />
        </div>
      </div>
    </div>
  );
}

const VERDICT_TONE: Record<CalVerdict, { bg: string; border: string }> = {
  kurang_data: { bg: "var(--panel-2)", border: "var(--line)" },
  buruk: { bg: "var(--berat-bg)", border: "var(--berat)" },
  cukup: { bg: "var(--sedang-bg)", border: "var(--sedang)" },
  baik: { bg: "var(--baik-bg)", border: "var(--baik)" },
};

/** Penilaian mutu kecocokan — sengaja apa adanya, termasuk saat hasilnya jelek. */
function FitVerdict({ fit }: { fit: NonNullable<ReturnType<typeof fitCoefficient>> }) {
  const j = judgeFit(fit);
  const tone = VERDICT_TONE[j.verdict];
  return (
    <div
      className="card card-pad"
      style={{ background: tone.bg, borderColor: tone.border, fontSize: "0.78rem", lineHeight: 1.55, padding: "0.6rem 0.75rem" }}
    >
      {j.message}
    </div>
  );
}

function StatMini({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <div style={{ minWidth: 68 }}>
      <div className="label" style={{ fontSize: "0.58rem" }}>{label}</div>
      <div className="mono" style={{ fontSize: "0.98rem", fontWeight: 650, color }}>{value}</div>
    </div>
  );
}

function Conclusion({ trend }: { trend: { label: string; value: number }[] }) {
  if (trend.length < 2) return null;
  const first = trend[0];
  const last = trend[trend.length - 1];
  const diff = last.value - first.value;
  const pct = first.value > 0 ? (diff / first.value) * 100 : 0;
  const stabil = Math.abs(pct) < 3;
  const membaik = diff < 0; // IRI turun = jalan membaik
  const tone = stabil ? "var(--panel-2)" : membaik ? "var(--baik-bg)" : "var(--berat-bg)";
  const border = stabil ? "var(--line)" : membaik ? "var(--baik)" : "var(--berat)";
  return (
    <div className="card card-pad" style={{ marginTop: 8, background: tone, borderColor: border, fontSize: "0.82rem" }}>
      <b>Kesimpulan:</b> Dari {first.label} ke {last.label}, IRI rata{" "}
      {stabil ? (
        <>relatif <b>stabil</b> di sekitar {last.value.toFixed(2)} m/km ({iriGrade5(last.value).label}).</>
      ) : (
        <>
          berubah {first.value.toFixed(2)} → <b>{last.value.toFixed(2)}</b> m/km —{" "}
          <b style={{ color: membaik ? "var(--baik)" : "var(--berat)" }}>{membaik ? "membaik" : "memburuk"} {Math.abs(pct).toFixed(0)}%</b>{" "}
          (kelas {iriGrade5(first.value).label} → {iriGrade5(last.value).label}).
        </>
      )}
    </div>
  );
}

function SessionRow({
  s, project, compact, onOpen, onDelete,
}: {
  s: SessionMeta; project: Project | null; compact?: boolean; onOpen: () => void; onDelete: () => void;
}) {
  const dir = project?.origin && project?.destination
    ? s.arah === "A" ? `${project.origin} → ${project.destination}` : `${project.destination} → ${project.origin}`
    : `arah ${s.arah}`;
  return (
    <div className="card card-pad" style={{ display: "flex", alignItems: "center", gap: "0.7rem", padding: compact ? "0.5rem 0.7rem" : undefined, background: compact ? "var(--panel-2)" : undefined }}>
      <button
        style={{ flex: 1, textAlign: "left", background: "none", border: "none", color: "inherit", cursor: "pointer", font: "inherit", minWidth: 0 }}
        onClick={onOpen}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span style={{ fontWeight: 600, fontSize: compact ? "0.84rem" : undefined }}>{dir} · lajur {s.lajur}</span>
          {s.iri > 0 && project && <ConditionChip condition={classifyIri(s.iri, project.thresholds)} />}
          {s.needsRepeat && <span className="chip sedang">ulang?</span>}
        </div>
        <div className="muted mono" style={{ fontSize: "0.72rem", marginTop: 4, display: "flex", gap: 10, flexWrap: "wrap" }}>
          <span>{new Date(s.startedAt).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}</span>
          {s.iri > 0 && <span>IRI {s.iri.toFixed(2)}</span>}
          <span>{(s.lengthM / 1000).toFixed(2)} km</span>
          <span>{s.bumpCount} guncangan</span>
        </div>
      </button>
      <button className="btn btn-ghost btn-danger" style={{ minHeight: 34, padding: "0.3rem 0.5rem" }} onClick={onDelete} aria-label="Hapus sesi">
        ✕
      </button>
    </div>
  );
}
