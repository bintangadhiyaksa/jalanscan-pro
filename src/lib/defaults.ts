/**
 * Nilai awal yang masuk akal untuk pengaturan baru dan proyek baru.
 * Semua dapat disetel; ini hanya titik mula.
 */

import { DEFAULT_THRESHOLDS } from "@/lib/core/iri";
import { DEFAULT_BUMP_THRESHOLDS } from "@/lib/core/bumps";
import { DEFAULT_SPEED_POLICY } from "@/lib/core/speed";
import { DEFAULT_MOUNT } from "@/lib/core/geometry";
import type { AppSettings } from "@/lib/store/types";

export function defaultSettings(operatorKey: string): AppSettings {
  return {
    operatorKey,
    thresholds: { ...DEFAULT_THRESHOLDS },
    bumpThresholds: { ...DEFAULT_BUMP_THRESHOLDS },
    speedPolicy: { ...DEFAULT_SPEED_POLICY },
    saveVideo: false,
    videoMaxMb: 300,
    photoIntervalM: 1000,
    photoOnAnomaly: true,
    photoMinSeverity: "berat",
    segmentLengthM: 25,
    sectionLengthM: 100,
    concernCount: 10,
    iriCoefficient: 1,
    mount: { ...DEFAULT_MOUNT },
    hapticWarnings: true,
    urgentNotify: true,
    demoMode: false,
    theme: "auto",
  };
}

export function newId(prefix: string): string {
  const rnd =
    typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rnd}`;
}
