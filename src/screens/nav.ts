import type { Arah } from "@/lib/store/types";

/** Tumpukan tampilan aplikasi setelah masuk. */
export type View =
  | { name: "home" }
  | { name: "tutorial" }
  | { name: "newProject" }
  | { name: "project"; projectId: string }
  | { name: "setup"; projectId: string }
  | { name: "calibration"; then?: View }
  | { name: "permissions"; then?: View }
  | { name: "recording"; projectId: string; arah: Arah; lajur: string }
  | { name: "summary"; projectId: string; sessionId: string }
  | { name: "settings" };

export interface Nav {
  view: View;
  push: (v: View) => void;
  replace: (v: View) => void;
  pop: () => void;
  reset: (v?: View) => void;
}
