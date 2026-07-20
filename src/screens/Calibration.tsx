"use client";

import { useEffect, useRef, useState } from "react";
import { useApp } from "@/state/AppContext";
import { saveCalibration } from "@/lib/store/db";
import { newId } from "@/lib/defaults";
import { DEFAULT_EIRI_CALIBRATION } from "@/lib/core/iri";
import { DeviceSensorSource, SimulatedSensorSource, hasRealMotionSensors, type SensorSource } from "@/lib/sensors/stream";
import { Calibrator, type CalibProgress } from "@/lib/recording/calibrator";
import type { StoredCalibration } from "@/lib/store/types";
import { requestMotion } from "@/lib/sensors/permissions";
import { TopBar } from "@/components/ui";
import type { Nav, View } from "./nav";

export function Calibration({ nav, then }: { nav: Nav; then?: View }) {
  const { vault, identity, setCalibration } = useApp();
  const [started, setStarted] = useState(false);
  const [progress, setProgress] = useState<CalibProgress>({ phase: "diam", progress: 0, stillness: 0, hint: "" });
  const [simulated, setSimulated] = useState(false);
  const [done, setDone] = useState(false);
  const sourceRef = useRef<SensorSource | null>(null);
  const calibRef = useRef<Calibrator | null>(null);

  useEffect(() => {
    return () => sourceRef.current?.stop();
  }, []);

  const finish = async (cal: Awaited<ReturnType<Calibrator["feed"]>>) => {
    if (!cal || !vault || !identity) return;
    sourceRef.current?.stop();
    const stored: StoredCalibration = {
      ...cal,
      id: newId("cal"),
      operatorKey: identity.key,
      eiri: { ...DEFAULT_EIRI_CALIBRATION },
    };
    await saveCalibration(vault, stored);
    setCalibration(stored);
    setDone(true);
  };

  const start = async () => {
    const real = hasRealMotionSensors();
    if (real) await requestMotion();
    const source: SensorSource = real
      ? new DeviceSensorSource()
      : new SimulatedSensorSource({ cruiseKmh: 4, bumpsPerKm: 0, targetIri: 1, mountPitchDeg: 22 });
    setSimulated(source.simulated);
    sourceRef.current = source;

    const calib = new Calibrator((p) => setProgress(p));
    calibRef.current = calib;

    source.onMotion((m) => {
      const res = calib.feed(m);
      if (res) void finish(res);
    });
    await source.start();
    setStarted(true);
  };

  const skipDrive = () => {
    const res = calibRef.current?.skipDrive();
    if (res) void finish(res);
  };

  const phaseText =
    progress.phase === "diam"
      ? "Fase 1 — Diam"
      : progress.phase === "berjalan"
        ? "Fase 2 — Jalan lurus"
        : "Selesai";
  const ring = progress.phase === "berjalan" ? progress.progress : progress.progress;
  const circ = 2 * Math.PI * 54;

  return (
    <div className="screen">
      <TopBar title="Kalibrasi" onBack={nav.pop} />
      <div className="screen-scroll">
        <div className="container" style={{ textAlign: "center" }}>
          {!started ? (
            <>
              <div className="card card-pad" style={{ textAlign: "left", marginBottom: "1.2rem" }}>
                <h2 style={{ margin: "0 0 0.5rem", fontSize: "1.1rem" }}>Sebelum mulai</h2>
                <ol className="muted" style={{ margin: 0, paddingLeft: "1.1rem", fontSize: "0.9rem", lineHeight: 1.7 }}>
                  <li>Pasang ponsel kaku di dudukan, menghadap depan.</li>
                  <li>Fase 1: mobil <b>berhenti</b> — tahan hingga penuh.</li>
                  <li>Fase 2: <b>jalan lurus pelan</b> beberapa detik.</li>
                </ol>
              </div>
              <button className="btn btn-primary btn-block btn-lg" onClick={start}>
                Mulai kalibrasi
              </button>
              {!hasRealMotionSensors() && (
                <p className="muted" style={{ fontSize: "0.78rem", marginTop: "1rem" }}>
                  Perangkat ini tanpa sensor gerak — kalibrasi memakai data simulasi untuk peragaan.
                </p>
              )}
            </>
          ) : (
            <>
              <div style={{ position: "relative", width: 160, height: 160, margin: "1.5rem auto 1rem" }}>
                <svg width="160" height="160" viewBox="0 0 120 120">
                  <circle cx="60" cy="60" r="54" fill="none" stroke="var(--line)" strokeWidth="6" />
                  <circle
                    cx="60"
                    cy="60"
                    r="54"
                    fill="none"
                    stroke={done ? "var(--baik)" : "var(--marka)"}
                    strokeWidth="6"
                    strokeLinecap="round"
                    strokeDasharray={circ}
                    strokeDashoffset={circ * (1 - (done ? 1 : ring))}
                    transform="rotate(-90 60 60)"
                    style={{ transition: "stroke-dashoffset 0.2s" }}
                  />
                </svg>
                <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center" }}>
                  <div>
                    <div className="mono" style={{ fontSize: "1.8rem", fontWeight: 650 }}>
                      {done ? "✓" : `${Math.round((done ? 1 : ring) * 100)}%`}
                    </div>
                  </div>
                </div>
              </div>

              <div className="eyebrow">{done ? "Kalibrasi tersimpan" : phaseText}</div>
              <p style={{ margin: "0.4rem 0 1rem", fontWeight: 500, minHeight: "3rem" }}>
                {done ? "Perangkat siap merekam." : progress.hint}
              </p>

              {!done && progress.phase === "diam" && (
                <div style={{ margin: "0 auto 1rem", maxWidth: 240 }}>
                  <div className="label" style={{ marginBottom: 4 }}>Kestabilan</div>
                  <div style={{ height: 8, background: "var(--panel-3)", borderRadius: 4, overflow: "hidden" }}>
                    <div
                      style={{
                        height: "100%",
                        width: `${progress.stillness * 100}%`,
                        background: progress.stillness > 0.7 ? "var(--baik)" : "var(--sedang)",
                        transition: "width 0.15s",
                      }}
                    />
                  </div>
                </div>
              )}

              {!done && progress.phase === "berjalan" && (
                <button className="btn btn-block" onClick={skipDrive}>
                  Lewati fase jalan (pakai perkiraan arah)
                </button>
              )}

              {done && (
                <button
                  className="btn btn-primary btn-block btn-lg"
                  onClick={() => (then ? nav.replace(then) : nav.pop())}
                >
                  Lanjut
                </button>
              )}

              {simulated && !done && (
                <p className="muted" style={{ fontSize: "0.75rem", marginTop: "1rem" }}>Mode simulasi</p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
