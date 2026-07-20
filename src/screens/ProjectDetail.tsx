"use client";

import { useEffect, useState } from "react";
import { useApp } from "@/state/AppContext";
import { getProject, listSessions, deleteSession, deleteProject } from "@/lib/store/db";
import type { Project, SessionMeta } from "@/lib/store/types";
import { formatStationing } from "@/lib/core/geo";
import { classifyIri } from "@/lib/core/iri";
import { ConditionChip, TopBar, EmptyState, Eyebrow } from "@/components/ui";
import type { Nav } from "./nav";

export function ProjectDetail({ nav, projectId }: { nav: Nav; projectId: string }) {
  const { vault } = useApp();
  const [project, setProject] = useState<Project | null>(null);
  const [sessions, setSessions] = useState<SessionMeta[]>([]);
  const [loading, setLoading] = useState(true);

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

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
            <Eyebrow>Sesi rekam</Eyebrow>
            <span className="muted" style={{ fontSize: "0.78rem" }}>{sessions.length}</span>
          </div>

          {loading ? (
            <div className="muted">Memuat…</div>
          ) : sessions.length === 0 ? (
            <EmptyState title="Belum ada sesi">Rekam pass pertama untuk jalur & lajur mana pun.</EmptyState>
          ) : (
            <div className="stack" style={{ gap: "0.6rem" }}>
              {sessions.map((s) => (
                <div key={s.id} className="card card-pad" style={{ display: "flex", alignItems: "center", gap: "0.7rem" }}>
                  <button
                    style={{ flex: 1, textAlign: "left", background: "none", border: "none", color: "inherit", cursor: "pointer", font: "inherit", minWidth: 0 }}
                    onClick={() => nav.push({ name: "summary", projectId, sessionId: s.id })}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span style={{ fontWeight: 600 }}>Jalur {s.arah} · Lajur {s.lajur}</span>
                      {s.iri > 0 && project && <ConditionChip condition={classifyIri(s.iri, project.thresholds)} />}
                      {s.needsRepeat && <span className="chip sedang">ulang?</span>}
                    </div>
                    <div className="muted mono" style={{ fontSize: "0.73rem", marginTop: 4, display: "flex", gap: 10, flexWrap: "wrap" }}>
                      <span>{new Date(s.startedAt).toLocaleDateString("id-ID")}</span>
                      {s.iri > 0 && <span>IRI {s.iri.toFixed(2)}</span>}
                      <span>{(s.lengthM / 1000).toFixed(2)} km</span>
                      <span>{s.bumpCount} guncangan</span>
                    </div>
                  </button>
                  <button className="btn btn-ghost btn-danger" style={{ minHeight: 38, padding: "0.3rem 0.55rem" }} onClick={() => removeSession(s.id)} aria-label="Hapus sesi">
                    ✕
                  </button>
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
