"use client";

import { useEffect, useState } from "react";
import { useApp } from "@/state/AppContext";
import { getProject, listSessions } from "@/lib/store/db";
import type { Project, SessionMeta, Arah } from "@/lib/store/types";
import { Field, TopBar, Segmented } from "@/components/ui";
import type { Nav } from "./nav";

/** Urutan pass yang disarankan agar tiap kombinasi jalur×lajur tertutup. */
const COMBOS: { arah: Arah; lajur: string; label: string }[] = [
  { arah: "A", lajur: "1", label: "Jalur A · Lajur 1" },
  { arah: "A", lajur: "2", label: "Jalur A · Lajur 2" },
  { arah: "B", lajur: "1", label: "Jalur B · Lajur 1" },
  { arah: "B", lajur: "2", label: "Jalur B · Lajur 2" },
];

export function SessionSetup({ nav, projectId }: { nav: Nav; projectId: string }) {
  const { vault, calibration } = useApp();
  const [project, setProject] = useState<Project | null>(null);
  const [sessions, setSessions] = useState<SessionMeta[]>([]);
  const [arah, setArah] = useState<Arah>("A");
  const [lajur, setLajur] = useState("1");

  useEffect(() => {
    if (!vault) return;
    getProject(vault, projectId).then((p) => p && setProject(p));
    listSessions(vault, projectId).then(setSessions);
  }, [vault, projectId]);

  const doneCombos = new Set(sessions.map((s) => `${s.arah}-${s.lajur}`));

  const startRecording = () => {
    if (!calibration) {
      nav.push({ name: "calibration", then: { name: "setup", projectId } });
      return;
    }
    nav.push({ name: "permissions", then: { name: "recording", projectId, arah, lajur } });
  };

  return (
    <div className="screen">
      <TopBar title="Sesi rekam baru" onBack={nav.pop} />
      <div className="screen-scroll">
        <div className="container stack" style={{ gap: "1.1rem" }}>
          {project && (
            <div>
              <div className="eyebrow">{project.name}</div>
              <h1 style={{ fontSize: "1.2rem", margin: "0.2rem 0 0" }}>{project.roadName}</h1>
            </div>
          )}

          <div className="field">
            <span className="label">Jalur (arah)</span>
            <Segmented
              value={arah}
              onChange={setArah}
              options={[
                { value: "A" as Arah, label: "Jalur A" },
                { value: "B" as Arah, label: "Jalur B" },
              ]}
            />
          </div>

          <Field label="Lajur">
            <input className="input" value={lajur} onChange={(e) => setLajur(e.target.value.replace(/[^0-9A-Za-z]/g, ""))} placeholder="1" />
          </Field>

          {/* Matriks kombinasi jalur×lajur */}
          <div className="card card-pad">
            <div className="label" style={{ marginBottom: 8 }}>Kombinasi yang sudah direkam</div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              {COMBOS.map((c) => {
                const done = doneCombos.has(`${c.arah}-${c.lajur}`);
                const active = c.arah === arah && c.lajur === lajur;
                return (
                  <button
                    key={c.label}
                    className="card"
                    onClick={() => {
                      setArah(c.arah);
                      setLajur(c.lajur);
                    }}
                    style={{
                      padding: "0.6rem",
                      textAlign: "left",
                      cursor: "pointer",
                      color: "inherit",
                      background: active ? "var(--marka-glow)" : "var(--panel-2)",
                      borderColor: active ? "var(--marka)" : "var(--line)",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: "0.82rem", fontWeight: 550 }}>
                      <span className={`dot ${done ? "ok" : "off"}`} />
                      {c.label}
                    </div>
                    <div className="muted" style={{ fontSize: "0.72rem", marginTop: 2 }}>
                      {done ? "selesai" : "belum"}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div
            className="card card-pad"
            style={{ display: "flex", gap: "0.7rem", alignItems: "center" }}
          >
            <span className={`dot ${calibration ? "ok" : "warn"}`} style={{ width: 11, height: 11 }} />
            <div style={{ flex: 1, fontSize: "0.85rem" }}>
              {calibration ? "Terkalibrasi — siap." : "Belum terkalibrasi. Akan diminta sebelum rekam."}
            </div>
          </div>

          <button className="btn btn-primary btn-block btn-lg" onClick={startRecording}>
            {calibration ? `Rekam Jalur ${arah} · Lajur ${lajur}` : "Kalibrasi lalu rekam"}
          </button>
        </div>
      </div>
    </div>
  );
}
