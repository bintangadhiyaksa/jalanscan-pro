"use client";

import { useState } from "react";

/**
 * Tutorial sekali-jalan. Muncul otomatis sesudah masuk pertama tiap identitas;
 * setelah itu hanya dari menu Pengaturan. Fokus pada hal yang menentukan mutu
 * data: pemasangan kaku, kalibrasi, dan menjaga kecepatan.
 */

interface Slide {
  eyebrow: string;
  title: string;
  body: string;
  art: React.ReactNode;
}

function Art({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="card"
      style={{
        height: 200,
        display: "grid",
        placeItems: "center",
        background: "var(--panel-2)",
        marginBottom: "1.2rem",
        overflow: "hidden",
      }}
    >
      {children}
    </div>
  );
}

const SLIDES: Slide[] = [
  {
    eyebrow: "Langkah 1",
    title: "Pasang ponsel kaku di dudukan",
    body: "Klip ponsel ke dudukan kaca depan menghadap ke depan. Harus KAKU — getaran dudukan yang longgar akan terbaca sebagai kerusakan jalan. Kamera belakang melihat jalan di depan mobil.",
    art: (
      <svg width="150" height="150" viewBox="0 0 150 150" fill="none">
        <rect x="30" y="20" width="60" height="110" rx="10" fill="#1a242a" stroke="#253138" strokeWidth="2" />
        <rect x="38" y="30" width="44" height="80" rx="4" fill="#0c1114" />
        <rect x="100" y="60" width="34" height="50" rx="6" fill="#141c21" stroke="#253138" />
        <line x1="90" y1="75" x2="100" y2="75" stroke="#ffc23c" strokeWidth="3" />
        <circle cx="60" cy="120" r="4" fill="#ffc23c" />
      </svg>
    ),
  },
  {
    eyebrow: "Langkah 2",
    title: "Kalibrasi arah pemasangan",
    body: "Ponsel selalu miring sedikit. Kalibrasi memakai gravitasi untuk menemukan arah 'tegak' yang sebenarnya, sehingga guncangan diukur tegak lurus jalan — bukan miring mengikuti dudukan.",
    art: (
      <svg width="150" height="150" viewBox="0 0 150 150" fill="none">
        <rect x="45" y="25" width="50" height="90" rx="8" fill="#1a242a" stroke="#253138" strokeWidth="2" transform="rotate(14 70 70)" />
        <line x1="75" y1="20" x2="75" y2="130" stroke="#253138" strokeWidth="2" strokeDasharray="4 4" />
        <path d="M75 130 L75 95" stroke="#ffc23c" strokeWidth="3" />
        <path d="M70 100 L75 92 L80 100" stroke="#ffc23c" strokeWidth="3" fill="none" />
      </svg>
    ),
  },
  {
    eyebrow: "Langkah 3",
    title: "Jaga kecepatan di jendela",
    body: "Guncangan yang sama terasa lebih keras saat cepat. Agar segmen sebanding, jaga kecepatan (mis. 60 km/j ± 5). HUD memberi peringatan bila menyimpang; data di luar jendela ditandai, tidak dibuang.",
    art: (
      <svg width="160" height="150" viewBox="0 0 160 150" fill="none">
        <text x="80" y="70" fontSize="40" fontFamily="monospace" fill="#35c08c" textAnchor="middle" fontWeight="700">60</text>
        <text x="80" y="92" fontSize="12" fontFamily="monospace" fill="#83959d" textAnchor="middle">km/j</text>
        <rect x="30" y="110" width="100" height="8" rx="4" fill="#1a242a" />
        <rect x="66" y="106" width="28" height="16" rx="4" fill="#35c08c" />
      </svg>
    ),
  },
  {
    eyebrow: "Langkah 4",
    title: "Rekam — sisanya otomatis",
    body: "Tekan mulai. Aplikasi merekam profil, menghitung IRI langsung, memotret anomali (mundur otomatis agar lubang masih di bingkai), dan foto tiap kilometer. Selesai, semua terekap rapi dan siap diekspor.",
    art: (
      <svg width="160" height="150" viewBox="0 0 160 150" fill="none">
        <circle cx="80" cy="70" r="40" fill="#141c21" stroke="#253138" strokeWidth="2" />
        <circle cx="80" cy="70" r="16" fill="#eb5b4c" />
        <circle cx="80" cy="70" r="52" fill="none" stroke="#eb5b4c" strokeWidth="2" opacity="0.3" />
      </svg>
    ),
  },
];

export function Tutorial({ onDone }: { onDone: () => void }) {
  const [i, setI] = useState(0);
  const last = i === SLIDES.length - 1;
  const s = SLIDES[i];

  return (
    <div className="screen">
      <div className="screen-scroll">
        <div className="container">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1.4rem" }}>
            <div className="plate">JalanScan Pro</div>
            <button className="btn btn-ghost" style={{ minHeight: 36 }} onClick={onDone}>
              Lewati
            </button>
          </div>

          <Art>{s.art}</Art>

          <div style={{ minHeight: 140 }}>
            <div className="eyebrow" style={{ marginBottom: 6 }}>{s.eyebrow}</div>
            <h1 style={{ fontSize: "1.35rem", margin: "0 0 0.6rem" }}>{s.title}</h1>
            <p className="muted" style={{ margin: 0, fontSize: "0.95rem" }}>{s.body}</p>
          </div>
        </div>
      </div>

      <div className="container" style={{ paddingTop: 0 }}>
        <div style={{ display: "flex", justifyContent: "center", gap: 8, margin: "1rem 0" }}>
          {SLIDES.map((_, k) => (
            <span
              key={k}
              style={{
                width: k === i ? 22 : 8,
                height: 8,
                borderRadius: 4,
                background: k === i ? "var(--marka)" : "var(--line)",
                transition: "width 0.2s",
              }}
            />
          ))}
        </div>
        <button
          className="btn btn-primary btn-block btn-lg"
          onClick={() => (last ? onDone() : setI(i + 1))}
        >
          {last ? "Mulai pakai JalanScan" : "Lanjut"}
        </button>
      </div>
    </div>
  );
}
