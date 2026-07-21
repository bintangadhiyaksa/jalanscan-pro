"use client";

import { useEffect, useMemo, useState } from "react";
import { useApp } from "@/state/AppContext";
import { getProject, listSessions, deleteSession, deleteProject } from "@/lib/store/db";
import type { Project, SessionMeta } from "@/lib/store/types";
import { formatStationing } from "@/lib/core/geo";
import { classifyIri, type ConditionClass } from "@/lib/core/iri";
import { ConditionChip, TopBar, EmptyState, Eyebrow } from "@/components/ui";
import type { Nav } from "./nav";

const CONDITION_COLOR: Record<ConditionClass, string> = {
  baik: "#35c08c", sedang: "#e7ae43", rusak_ringan: "#e97f3f", rusak_berat: "#eb5b4c",
};

interface DayGroup {
  key: string;
  label: string;
  sessions: SessionMeta[];
  avgIri: number;
  totalKm: number;
  totalBumps: number;
}

/** Kelompokkan sesi per hari (rekap harian: berapa kali uji, IRI rata, dll.). */
function groupByDay(sessions: SessionMeta[]): DayGroup[] {
  const map = new Map<string, SessionMeta[]>();
  for (const s of sessions) {
    const d = new Date(s.startedAt);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    (map.get(key) ?? map.set(key, []).get(key)!).push(s);
  }
  const out: DayGroup[] = [];
  for (const [key, arr] of map) {
    let iriW = 0, len = 0, km = 0, bumps = 0;
    for (const s of arr) {
      if (s.iri > 0 && s.lengthM > 0) { iriW += s.iri * s.lengthM; len += s.lengthM; }
      km += s.lengthM / 1000;
      bumps += s.bumpCount;
    }
    out.push({
      key,
      label: new Date(arr[0].startedAt).toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric" }),
      sessions: arr,
      avgIri: len > 0 ? iriW / len : 0,
      totalKm: km,
      totalBumps: bumps,
    });
  }
  return out.sort((a, b) => (a.key < b.key ? 1 : -1));
}

export function ProjectDetail({ nav, projectId }: { nav: Nav; projectId: string }) {
  const { vault } = useApp();
  const [project, setProject] = useState<Project | null>(null);
  const [sessions, setSessions] = useState<SessionMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<"harian" | "semua">("harian");
  const days = useMemo(() => groupByDay(sessions), [sessions]);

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

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <Eyebrow>Rekap uji</Eyebrow>
            <div style={{ display: "flex", gap: 4 }}>
              {(["harian", "semua"] as const).map((v) => (
                <button
                  key={v}
                  onClick={() => setView(v)}
                  className="btn"
                  style={{
                    minHeight: 32, padding: "0.25rem 0.7rem", fontSize: "0.78rem",
                    background: view === v ? "var(--marka)" : "transparent",
                    color: view === v ? "var(--marka-ink)" : "var(--ink-2)",
                    border: view === v ? "none" : "1px solid var(--line)",
                  }}
                >
                  {v === "harian" ? "Harian" : `Semua (${sessions.length})`}
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="muted">Memuat…</div>
          ) : sessions.length === 0 ? (
            <EmptyState title="Belum ada sesi">Rekam pass pertama untuk arah & lajur mana pun.</EmptyState>
          ) : view === "semua" ? (
            <div className="stack" style={{ gap: "0.6rem" }}>
              {sessions.map((s) => (
                <SessionRow key={s.id} s={s} project={project} onOpen={() => nav.push({ name: "summary", projectId, sessionId: s.id })} onDelete={() => removeSession(s.id)} />
              ))}
            </div>
          ) : (
            <div className="stack" style={{ gap: "0.9rem" }}>
              {days.map((day) => (
                <div key={day.key} className="card card-pad">
                  <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                    <b style={{ fontSize: "0.92rem" }}>{day.label}</b>
                    <span className="mono muted" style={{ fontSize: "0.74rem" }}>{day.sessions.length}× uji</span>
                  </div>
                  <div className="mono" style={{ fontSize: "0.76rem", margin: "6px 0 10px", display: "flex", gap: 12, flexWrap: "wrap" }}>
                    {day.avgIri > 0 && project && (
                      <span>IRI rata <b style={{ color: CONDITION_COLOR[classifyIri(day.avgIri, project.thresholds)] }}>{day.avgIri.toFixed(2)}</b> <span className="muted">m/km</span></span>
                    )}
                    <span>{day.totalKm.toFixed(2)} <span className="muted">km</span></span>
                    <span>{day.totalBumps} <span className="muted">guncangan</span></span>
                  </div>
                  <div className="stack" style={{ gap: "0.5rem" }}>
                    {day.sessions.map((s) => (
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
