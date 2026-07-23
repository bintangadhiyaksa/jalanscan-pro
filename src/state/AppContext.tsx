"use client";

/**
 * State global aplikasi: identitas yang masuk, vault enkripsi, dan pengaturan.
 *
 * Vault sengaja hanya hidup di memori — begitu tab ditutup, kunci hilang dan
 * data kembali menjadi gumpalan tersandi di disk sampai kata sandi dimasukkan
 * lagi. Konteks ini tidak menyimpan navigasi; alur layar dikelola halaman.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Vault } from "@/lib/store/crypto";
import {
  loginOrRegister,
  markTutorialSeen,
  setTutorialUnseen,
  getSettings,
  saveSettings as dbSaveSettings,
  latestCalibration,
} from "@/lib/store/db";
import type { Identity, AppSettings, StoredCalibration } from "@/lib/store/types";
import { defaultSettings } from "@/lib/defaults";

type Status = "loading" | "login" | "ready";

interface AppState {
  status: Status;
  identity: Identity | null;
  vault: Vault | null;
  settings: AppSettings | null;
  calibration: StoredCalibration | null;
}

interface AppApi extends AppState {
  login: (
    name: string,
    email: string | undefined,
    password: string,
  ) => Promise<{ ok: boolean; wrongPassword: boolean }>;
  logout: () => void;
  completeTutorial: () => Promise<void>;
  replayTutorial: () => Promise<void>;
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  refreshCalibration: () => Promise<StoredCalibration | null>;
  setCalibration: (c: StoredCalibration) => void;
}

const Ctx = createContext<AppApi | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  // Mulai langsung di layar masuk: tak ada masuk otomatis karena kunci vault tak
  // dapat dipulihkan tanpa kata sandi, jadi tak ada apa pun yang perlu ditunggu.
  // (Status "loading" tetap ada untuk keadaan lain yang memerlukannya.)
  const [state, setState] = useState<AppState>({
    status: "login",
    identity: null,
    vault: null,
    settings: null,
    calibration: null,
  });
  const vaultRef = useRef<Vault | null>(null);

  // Terapkan tema terpilih ke elemen akar.
  useEffect(() => {
    const theme = state.settings?.theme ?? "auto";
    const root = document.documentElement;
    if (theme === "auto") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", theme);
  }, [state.settings?.theme]);

  const login = useCallback<AppApi["login"]>(async (name, email, password) => {
    const { identity, vault, wrongPassword } = await loginOrRegister(name, email, password);
    if (wrongPassword) return { ok: false, wrongPassword: true };

    vaultRef.current = vault;
    let settings = await getSettings(vault, identity.key);
    if (!settings) {
      settings = defaultSettings(identity.key);
      await dbSaveSettings(vault, settings);
    } else {
      // Gabungkan default untuk field yang ditambahkan setelah setelan lama dibuat
      // (mis. geometri kamera), agar setelan lama tidak kehilangan field baru.
      settings = { ...defaultSettings(identity.key), ...settings };
    }
    const calibration = (await latestCalibration(vault, identity.key)) ?? null;

    setState({ status: "ready", identity, vault, settings, calibration });
    return { ok: true, wrongPassword: false };
  }, []);

  const logout = useCallback(() => {
    vaultRef.current = null;
    setState({ status: "login", identity: null, vault: null, settings: null, calibration: null });
  }, []);

  const completeTutorial = useCallback(async () => {
    setState((s) => {
      if (!s.identity) return s;
      void markTutorialSeen(s.identity.key);
      return { ...s, identity: { ...s.identity, tutorialSeen: true } };
    });
  }, []);

  const replayTutorial = useCallback(async () => {
    setState((s) => {
      if (!s.identity) return s;
      void setTutorialUnseen(s.identity.key);
      return { ...s, identity: { ...s.identity, tutorialSeen: false } };
    });
  }, []);

  const updateSettings = useCallback<AppApi["updateSettings"]>(async (patch) => {
    const vault = vaultRef.current;
    setState((s) => {
      if (!s.settings || !vault) return s;
      const next = { ...s.settings, ...patch };
      void dbSaveSettings(vault, next);
      return { ...s, settings: next };
    });
  }, []);

  const refreshCalibration = useCallback<AppApi["refreshCalibration"]>(async () => {
    const vault = vaultRef.current;
    if (!vault || !state.identity) return null;
    const c = (await latestCalibration(vault, state.identity.key)) ?? null;
    setState((s) => ({ ...s, calibration: c }));
    return c;
  }, [state.identity]);

  const setCalibration = useCallback((c: StoredCalibration) => {
    setState((s) => ({ ...s, calibration: c }));
  }, []);

  const api = useMemo<AppApi>(
    () => ({
      ...state,
      login,
      logout,
      completeTutorial,
      replayTutorial,
      updateSettings,
      refreshCalibration,
      setCalibration,
    }),
    [
      state,
      login,
      logout,
      completeTutorial,
      replayTutorial,
      updateSettings,
      refreshCalibration,
      setCalibration,
    ],
  );

  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

export function useApp(): AppApi {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useApp harus di dalam AppProvider");
  return ctx;
}
