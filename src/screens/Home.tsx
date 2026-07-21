"use client";

import { useEffect, useState } from "react";
import { useApp } from "@/state/AppContext";
import { listProjects, listSessions } from "@/lib/store/db";
import type { Project, SessionMeta } from "@/lib/store/types";
import { formatStationing } from "@/lib/core/geo";
import { classifyIri } from "@/lib/core/iri";
import { ConditionChip, Eyebrow, EmptyState } from "@/components/ui";
import type { Nav } from "./nav";

export function Home({ nav }: { nav: Nav }) {
  const { identity, vault, settings, calibration } = useApp();
  const [projects, setProjects] = useState<Project[]>([]);
  const [counts, setCounts] = useState<Record<string, { n: number; last?: SessionMeta }>>({});
  const [loading, setLoading] = useState(true);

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
      setLoading(false);
    })();
  }, [vault, identity]);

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
