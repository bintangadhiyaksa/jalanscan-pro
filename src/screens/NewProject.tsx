"use client";

import { useState } from "react";
import { useApp } from "@/state/AppContext";
import { saveProject } from "@/lib/store/db";
import { newId } from "@/lib/defaults";
import { parseStationing } from "@/lib/core/geo";
import { TOLL_THRESHOLDS, DEFAULT_THRESHOLDS, INTERNATIONAL_THRESHOLDS } from "@/lib/core/iri";
import type { Project } from "@/lib/store/types";
import { Field, TopBar, Segmented } from "@/components/ui";
import type { Nav } from "./nav";

export function NewProject({ nav }: { nav: Nav }) {
  const { vault, identity, settings } = useApp();
  const [name, setName] = useState("");
  const [origin, setOrigin] = useState("");
  const [destination, setDestination] = useState("");
  const [sta, setSta] = useState("0+000");
  const [preset, setPreset] = useState<"jalan" | "tol" | "internasional">("internasional");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);

  // Penamaan huruf kecil semua sesuai permintaan.
  const lc = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
  const roadName = origin.trim() && destination.trim() ? `${lc(origin)} - ${lc(destination)}` : lc(origin || destination);
  const valid = name.trim() && origin.trim() && destination.trim();

  const save = async () => {
    if (!vault || !identity || !settings) return;
    if (!valid) return;
    setBusy(true);
    const now = Date.now();
    const project: Project = {
      id: newId("prj"),
      name: name.trim(),
      roadName,
      origin: lc(origin),
      destination: lc(destination),
      operatorKey: identity.key,
      createdAt: now,
      updatedAt: now,
      thresholds:
        preset === "tol"
          ? { ...TOLL_THRESHOLDS }
          : preset === "internasional"
            ? { ...INTERNATIONAL_THRESHOLDS }
            : { ...DEFAULT_THRESHOLDS },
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
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="mis. survei q3 pantura" />
          </Field>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.5rem" }}>
            <Field label="Dari (titik awal)" hint="Arah A = awal → akhir.">
              <input className="input" value={origin} onChange={(e) => setOrigin(e.target.value)} placeholder="lebani" />
            </Field>
            <Field label="Ke (titik akhir)">
              <input className="input" value={destination} onChange={(e) => setDestination(e.target.value)} placeholder="bunder" />
            </Field>
          </div>
          {roadName && (
            <div className="muted mono" style={{ fontSize: "0.78rem", marginTop: "-0.4rem" }}>
              Ruas tersimpan sebagai: <b>{roadName}</b>
            </div>
          )}
          <Field
            label="STA awal"
            hint="Stationing titik mulai, format KM+M. Ini yang menentukan penomoran kilometer di laporan: isi 21+000 bila survei dimulai di KM 21, agar hasilnya sebaris dengan lembar IRI pengelola ruas."
          >
            <input className="input mono" value={sta} onChange={(e) => setSta(e.target.value)} placeholder="21+000" />
          </Field>

          <div className="field">
            <span className="label">Ambang IRI</span>
            <Segmented
              value={preset}
              onChange={setPreset}
              options={[
                { value: "internasional", label: "Internasional" },
                { value: "tol", label: "Jalan tol" },
                { value: "jalan", label: "Bina Marga" },
              ]}
            />
            <span className="muted" style={{ fontSize: "0.75rem" }}>
              {preset === "tol"
                ? "Baik <3, Sedang <4, Rusak ringan <6 m/km."
                : preset === "internasional"
                  ? "Standar internasional: Sangat Baik <2, Baik <3,5, Sedang <5, Buruk <7,5, Sangat Buruk ≥7,5 m/km."
                  : "Baik <4, Sedang <8, Rusak ringan <12 m/km (Bina Marga)."}
            </span>
          </div>

          <Field label="Catatan (opsional)">
            <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="cuaca, kendaraan, dsb." />
          </Field>

          <button className="btn btn-primary btn-block btn-lg" disabled={busy || !valid} onClick={save}>
            {busy ? "Menyimpan…" : "Buat proyek"}
          </button>
        </div>
      </div>
    </div>
  );
}
