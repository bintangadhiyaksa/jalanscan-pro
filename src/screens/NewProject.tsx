"use client";

import { useState } from "react";
import { useApp } from "@/state/AppContext";
import { saveProject } from "@/lib/store/db";
import { newId } from "@/lib/defaults";
import { parseStationing } from "@/lib/core/geo";
import { TOLL_THRESHOLDS, DEFAULT_THRESHOLDS } from "@/lib/core/iri";
import type { Project } from "@/lib/store/types";
import { Field, TopBar, Segmented } from "@/components/ui";
import type { Nav } from "./nav";

export function NewProject({ nav }: { nav: Nav }) {
  const { vault, identity, settings } = useApp();
  const [name, setName] = useState("");
  const [road, setRoad] = useState("");
  const [sta, setSta] = useState("0+000");
  const [preset, setPreset] = useState<"jalan" | "tol">("jalan");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (!vault || !identity || !settings) return;
    if (!name.trim() || !road.trim()) return;
    setBusy(true);
    const now = Date.now();
    const project: Project = {
      id: newId("prj"),
      name: name.trim(),
      roadName: road.trim(),
      operatorKey: identity.key,
      createdAt: now,
      updatedAt: now,
      thresholds: preset === "tol" ? { ...TOLL_THRESHOLDS } : { ...DEFAULT_THRESHOLDS },
      bumpThresholds: { ...settings.bumpThresholds },
      speedPolicy: { ...settings.speedPolicy },
      staOffsetM: parseStationing(sta) ?? 0,
      iriCoefficient: settings.iriCoefficient ?? 1,
      notes: notes.trim() || undefined,
    };
    await saveProject(vault, project);
    nav.replace({ name: "project", projectId: project.id });
  };

  return (
    <div className="screen">
      <TopBar title="Proyek baru" onBack={nav.pop} />
      <div className="screen-scroll">
        <div className="container stack" style={{ gap: "1rem" }}>
          <Field label="Nama proyek" hint="Bebas, untuk membedakan pekerjaan.">
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="mis. Survei Q3 Pantura" />
          </Field>
          <Field label="Nama ruas / jalan">
            <input className="input" value={road} onChange={(e) => setRoad(e.target.value)} placeholder="mis. Tol Semarang–Batang" />
          </Field>
          <Field label="STA awal" hint="Stationing titik mulai, format KM+M.">
            <input className="input mono" value={sta} onChange={(e) => setSta(e.target.value)} placeholder="0+000" />
          </Field>

          <div className="field">
            <span className="label">Ambang IRI</span>
            <Segmented
              value={preset}
              onChange={setPreset}
              options={[
                { value: "jalan", label: "Jalan umum" },
                { value: "tol", label: "Jalan tol" },
              ]}
            />
            <span className="muted" style={{ fontSize: "0.75rem" }}>
              {preset === "tol"
                ? "Baik <3, Sedang <4, Rusak ringan <6 m/km."
                : "Baik <4, Sedang <8, Rusak ringan <12 m/km (Bina Marga)."}
            </span>
          </div>

          <Field label="Catatan (opsional)">
            <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="cuaca, kendaraan, dsb." />
          </Field>

          <button className="btn btn-primary btn-block btn-lg" disabled={busy || !name.trim() || !road.trim()} onClick={save}>
            {busy ? "Menyimpan…" : "Buat proyek"}
          </button>
        </div>
      </div>
    </div>
  );
}
