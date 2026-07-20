"use client";

import { useCallback, useMemo, useState } from "react";
import { useApp } from "@/state/AppContext";
import type { Nav, View } from "./nav";
import { Home } from "./Home";
import { Tutorial } from "./Tutorial";
import { NewProject } from "./NewProject";
import { ProjectDetail } from "./ProjectDetail";
import { SessionSetup } from "./SessionSetup";
import { Permissions } from "./Permissions";
import { Calibration } from "./Calibration";
import { Recording } from "./Recording";
import { Summary } from "./Summary";
import { Settings } from "./Settings";

/**
 * Cangkang navigasi untuk keadaan "sudah masuk".
 *
 * Alih-alih rute Next, alur dikelola tumpukan tampilan di sisi klien — semua
 * layar butuh sensor, kamera, dan vault yang hanya hidup di klien, jadi rute
 * server tidak memberi keuntungan dan hanya menambah kerumitan params async.
 */
export function Shell() {
  const { identity, completeTutorial } = useApp();
  const [stack, setStack] = useState<View[]>([{ name: "home" }]);

  const nav = useMemo<Nav>(
    () => ({
      view: stack[stack.length - 1],
      push: (v) => setStack((s) => [...s, v]),
      replace: (v) => setStack((s) => [...s.slice(0, -1), v]),
      pop: () => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s)),
      reset: (v = { name: "home" }) => setStack([v]),
    }),
    [stack],
  );

  const finishTutorial = useCallback(() => {
    void completeTutorial();
  }, [completeTutorial]);

  // Tutorial sekali-jalan mendahului segalanya sesudah masuk.
  if (identity && !identity.tutorialSeen) {
    return <Tutorial onDone={finishTutorial} />;
  }

  const view = nav.view;
  switch (view.name) {
    case "home":
      return <Home nav={nav} />;
    case "tutorial":
      return <Tutorial onDone={() => nav.pop()} />;
    case "newProject":
      return <NewProject nav={nav} />;
    case "project":
      return <ProjectDetail nav={nav} projectId={view.projectId} />;
    case "setup":
      return <SessionSetup nav={nav} projectId={view.projectId} />;
    case "permissions":
      return <Permissions nav={nav} then={view.then} />;
    case "calibration":
      return <Calibration nav={nav} then={view.then} />;
    case "recording":
      return <Recording nav={nav} projectId={view.projectId} arah={view.arah} lajur={view.lajur} />;
    case "summary":
      return <Summary nav={nav} projectId={view.projectId} sessionId={view.sessionId} />;
    case "settings":
      return <Settings nav={nav} />;
    default:
      return <Home nav={nav} />;
  }
}
