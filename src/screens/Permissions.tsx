"use client";

import { useEffect, useState } from "react";
import {
  requestLocation,
  requestMotion,
  requestCamera,
  queryPermissions,
  motionNeedsPrompt,
  type PermissionState,
} from "@/lib/sensors/permissions";
import { hasRealMotionSensors } from "@/lib/sensors/stream";
import { TopBar } from "@/components/ui";
import type { Nav, View } from "./nav";

interface Row {
  key: "lokasi" | "gerak" | "kamera";
  title: string;
  why: string;
  required: boolean;
}

const ROWS: Row[] = [
  { key: "lokasi", title: "Lokasi (GPS)", why: "Menempatkan tiap pengukuran di peta dan mengukur jarak. Wajib.", required: true },
  { key: "gerak", title: "Sensor gerak", why: "Membaca guncangan dan orientasi — inti pengukuran IRI. Wajib.", required: true },
  { key: "kamera", title: "Kamera", why: "Memotret anomali dan tiap kilometer. Opsional; tanpa ini data tetap terekam.", required: false },
];

const STATE_LABEL: Record<PermissionState, string> = {
  belum: "Belum diminta",
  diminta: "Meminta…",
  diberi: "Diizinkan",
  ditolak: "Ditolak",
  tak_tersedia: "Tak tersedia",
};

export function Permissions({ nav, then }: { nav: Nav; then?: View }) {
  const [status, setStatus] = useState<Record<Row["key"], PermissionState>>({
    lokasi: "belum",
    gerak: hasRealMotionSensors() || motionNeedsPrompt() ? "belum" : "tak_tersedia",
    kamera: "belum",
  });

  useEffect(() => {
    queryPermissions().then((q) => setStatus((s) => ({ ...s, ...q })));
  }, []);

  const set = (k: Row["key"], v: PermissionState) => setStatus((s) => ({ ...s, [k]: v }));

  const request = async (k: Row["key"]) => {
    set(k, "diminta");
    const fn = k === "lokasi" ? requestLocation : k === "gerak" ? requestMotion : requestCamera;
    set(k, await fn());
  };

  const locationDenied = status.lokasi === "ditolak";
  const requiredOk =
    status.lokasi === "diberi" &&
    (status.gerak === "diberi" || status.gerak === "tak_tersedia");

  const next = then ?? { name: "home" };

  return (
    <div className="screen">
      <TopBar title="Izin sensor" onBack={nav.pop} />
      <div className="screen-scroll">
        <div className="container stack" style={{ gap: "0.8rem" }}>
          <p className="muted" style={{ fontSize: "0.9rem", margin: "0 0 0.4rem" }}>
            JalanScan butuh beberapa izin agar bisa mengukur. Izinkan di bawah ini.
          </p>

          {locationDenied && (
            <div
              className="card card-pad"
              style={{ borderColor: "var(--berat)", background: "var(--berat-bg)", color: "var(--berat)" }}
            >
              <strong>Lokasi ditolak.</strong>
              <div style={{ fontSize: "0.85rem", marginTop: 4, color: "var(--ink-2)" }}>
                Perekaman tidak bisa jalan tanpa GPS. Silakan izinkan lokasi di pengaturan situs
                peramban (ikon gembok di bilah alamat), lalu coba lagi.
              </div>
            </div>
          )}

          {ROWS.map((r) => {
            const st = status[r.key];
            return (
              <div key={r.key} className="card card-pad" style={{ display: "flex", gap: "0.9rem", alignItems: "center" }}>
                <span
                  className={`dot ${st === "diberi" ? "ok" : st === "ditolak" ? "bad" : "off"}`}
                  style={{ width: 12, height: 12, flexShrink: 0 }}
                />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, display: "flex", alignItems: "center", gap: 6 }}>
                    {r.title}
                    {r.required && <span className="chip netral">wajib</span>}
                  </div>
                  <div className="muted" style={{ fontSize: "0.8rem" }}>{r.why}</div>
                  <div className="muted mono" style={{ fontSize: "0.72rem", marginTop: 3 }}>{STATE_LABEL[st]}</div>
                </div>
                {st !== "diberi" && st !== "tak_tersedia" && (
                  <button className="btn" style={{ minHeight: 40 }} onClick={() => request(r.key)}>
                    Izinkan
                  </button>
                )}
              </div>
            );
          })}

          <button
            className="btn btn-primary btn-block btn-lg"
            style={{ marginTop: "0.6rem" }}
            disabled={!requiredOk}
            onClick={() => nav.replace(next)}
          >
            {requiredOk ? "Lanjut" : "Izinkan lokasi & gerak dulu"}
          </button>

          <p className="muted" style={{ fontSize: "0.75rem", textAlign: "center" }}>
            Di komputer tanpa sensor gerak, aplikasi memakai mode simulasi berkendara untuk peragaan.
          </p>
        </div>
      </div>
    </div>
  );
}
