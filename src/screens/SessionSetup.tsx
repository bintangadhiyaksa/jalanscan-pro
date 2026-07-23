"use client";

import { useEffect, useState } from "react";
import { useApp } from "@/state/AppContext";
import { getProject, listSessions } from "@/lib/store/db";
import type { Project, SessionMeta, Arah } from "@/lib/store/types";
import { Field, TopBar, Segmented } from "@/components/ui";
import type { Nav } from "./nav";

/** Urutan pass yang disarankan agar tiap kombinasi jalur×lajur tertutup. */
const COMBOS: { arah: Arah; lajur: string }[] = [
  { arah: "A", lajur: "kiri" },
  { arah: "A", lajur: "kanan" },
  { arah: "B", lajur: "kiri" },
  { arah: "B", lajur: "kanan" },
];

const LANES = ["kiri", "tengah", "kanan"];

/**
 * Penamaan lajur ala jalan tol: l = left, r = right, angka = nomor lajur
 * (l1 = lajur 1 dari kiri). Dipakai agar hasil bisa disandingkan dengan lembar
 * IRI resmi pengelola yang memakai kode L1/R1. Selalu huruf kecil.
 */
const TOL_LANES = ["l1", "l2", "l3", "r1", "r2", "r3"];

export function SessionSetup({ nav, projectId }: { nav: Nav; projectId: string }) {
  const { vault, calibration } = useApp();
  const [project, setProject] = useState<Project | null>(null);
  const [sessions, setSessions] = useState<SessionMeta[]>([]);
  const [arah, setArah] = useState<Arah>("A");
  const [lajur, setLajur] = useState("kiri");

  useEffect(() => {
    if (!vault) return;
    getProject(vault, projectId).then((p) => p && setProject(p));
    listSessions(vault, projectId).then(setSessions);
  }, [vault, projectId]);

  const doneCombos = new Set(sessions.map((s) => `${s.arah}-${s.lajur}`));

  const o = project?.origin;
  const d = project?.destination;
  const dirLabel = (a: Arah) =>
    o && d ? (a === "A" ? `${o} → ${d}` : `${d} → ${o}`) : `Jalur ${a}`;
  const comboLabel = (c: { arah: Arah; lajur: string }) => `${dirLabel(c.arah)} · ${c.lajur}`;

  // Kalibrasi TEPAT sebelum rekam (izin dulu agar tak ada dialog setelah kalibrasi
  // yang bisa menggeser ponsel), lalu langsung ke perekaman — tanpa mengetik di
  // antaranya. Urutan: izin → kalibrasi → rekam.
  const calibrateAndRecord = () => {
    nav.push({
      name: "permissions",
      then: { name: "calibration", then: { name: "recording", projectId, arah, lajur } },
    });
  };
  // Lewati kalibrasi ulang bila sudah ada (posisi ponsel diyakini sama).
  const recordUsingLast = () => {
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
            <span className="label">Arah</span>
            <Segmented
              value={arah}
              onChange={setArah}
              options={[
                { value: "A" as Arah, label: dirLabel("A") },
                { value: "B" as Arah, label: dirLabel("B") },
              ]}
            />
          </div>

          <div className="field">
            <span className="label">Lajur</span>
            <Segmented
              value={lajur}
              onChange={setLajur}
              options={LANES.map((l) => ({ value: l, label: l }))}
            />
            <div style={{ display: "flex", gap: 5, flexWrap: "wrap", marginTop: 7, alignItems: "center" }}>
              <span className="muted" style={{ fontSize: "0.7rem" }}>kode tol:</span>
              {TOL_LANES.map((l) => (
                <button
                  key={l}
                  type="button"
                  className="btn mono"
                  onClick={() => setLajur(l)}
                  style={{
                    minHeight: 30,
                    padding: "0.2rem 0.6rem",
                    fontSize: "0.74rem",
                    background: lajur === l ? "var(--marka)" : "transparent",
                    color: lajur === l ? "var(--marka-ink)" : "var(--ink-2)",
                    border: lajur === l ? "none" : "1px solid var(--line)",
                  }}
                >
                  {l}
                </button>
              ))}
            </div>
            <div className="muted" style={{ fontSize: "0.68rem", marginTop: 5 }}>
              l = kiri (left), r = kanan (right), angka = nomor lajur — samakan dengan
              penamaan pada lembar IRI pengelola ruas.
            </div>
          </div>

          {/* Matriks kombinasi jalur×lajur */}
          <div className="card card-pad">
            <div className="label" style={{ marginBottom: 8 }}>Kombinasi yang sudah direkam</div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              {COMBOS.map((c) => {
                const done = doneCombos.has(`${c.arah}-${c.lajur}`);
                const active = c.arah === arah && c.lajur === lajur;
                return (
                  <button
                    key={`${c.arah}-${c.lajur}`}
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
                      {comboLabel(c)}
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
              Kalibrasi otomatis tepat sebelum rekam — pasang ponsel dulu, baru tekan tombol di bawah.
              Jangan geser ponsel setelah kalibrasi.
            </div>
          </div>

          <button className="btn btn-primary btn-block btn-lg" onClick={calibrateAndRecord}>
            Kalibrasi &amp; rekam · {dirLabel(arah)} · lajur {lajur}
          </button>
          {calibration && (
            <button className="btn btn-block" onClick={recordUsingLast}>
              Langsung rekam (pakai kalibrasi terakhir)
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
