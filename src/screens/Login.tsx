"use client";

import { useState } from "react";
import { useApp } from "@/state/AppContext";
import { Field } from "@/components/ui";

/**
 * Layar masuk. Untuk sekarang menerima nama + kata sandi apa pun (isyarat
 * "masukin apa aja dulu"); kata sandi tetap menurunkan kunci enkripsi, jadi
 * membuka kembali data yang sama menuntut kata sandi yang sama. Slot Google
 * disiapkan namun dinonaktifkan sesuai permintaan.
 */
export function Login() {
  const { login } = useApp();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !password) {
      setError("Isi nama dan kata sandi dulu.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await login(name, email.trim() || undefined, password);
      if (!res.ok && res.wrongPassword) {
        setError("Kata sandi salah untuk identitas ini. Data lama terkunci hingga kata sandinya benar.");
      }
    } catch {
      setError("Gagal masuk. Coba lagi.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="center-screen">
      <div className="container fade-up" style={{ maxWidth: "26rem" }}>
        <div style={{ textAlign: "center", marginBottom: "1.6rem" }}>
          <div className="plate" style={{ margin: "0 auto 1rem", display: "inline-flex" }}>
            JalanScan Pro
          </div>
          <h1 style={{ fontSize: "1.5rem", margin: "0 0 0.3rem" }}>Profilometer jalan saku</h1>
          <p className="muted" style={{ margin: 0, fontSize: "0.9rem" }}>
            Ukur ketidakrataan jalan (IRI) dari kaca depan. Pasang ponsel di dudukan, kalibrasi, jalan.
          </p>
        </div>

        {/* autoComplete=off di seluruh form: peramban tidak menawarkan menyimpan
            atau mengisi-otomatis email/kata sandi (permintaan: jangan disimpan). */}
        <form onSubmit={submit} className="card card-pad stack" style={{ gap: "0.9rem" }} autoComplete="off">
          <Field label="Nama operator">
            <input
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="mis. adij"
              autoComplete="off"
            />
          </Field>
          <Field label="Email (opsional)" hint="Dipakai sebagai identitas bila diisi. Tidak diminta disimpan peramban.">
            <input
              className="input"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="nama@contoh.com"
              autoComplete="off"
            />
          </Field>
          <Field label="Kata sandi" hint="Bebas — jadi kunci enkripsi data, tidak disimpan/ditawarkan peramban.">
            <input
              className="input"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••"
              autoComplete="new-password"
            />
          </Field>

          {error && (
            <div className="chip berat" style={{ padding: "0.5rem 0.6rem", whiteSpace: "normal" }}>
              {error}
            </div>
          )}

          <button className="btn btn-primary btn-block btn-lg" disabled={busy} type="submit">
            {busy ? "Membuka…" : "Masuk"}
          </button>

          <button className="btn btn-block" type="button" disabled title="Belum diaktifkan">
            <span style={{ opacity: 0.6 }}>Lanjutkan dengan Google</span>
            <span className="chip netral" style={{ marginLeft: 6 }}>segera</span>
          </button>
        </form>

        <p className="muted" style={{ fontSize: "0.72rem", textAlign: "center", marginTop: "1rem" }}>
          Data tersimpan terenkripsi di perangkat ini (AES-256). Tanpa kata sandi, isinya tak terbaca.
        </p>
      </div>
    </div>
  );
}
