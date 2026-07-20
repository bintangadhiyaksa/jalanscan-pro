"use client";

/** Primitif antarmuka bersama. Menjaga chrome tetap akromatik; warna = data. */

import type { ConditionClass } from "@/lib/core/iri";
import type { BumpSeverity } from "@/lib/core/bumps";

const CONDITION_CLASS: Record<ConditionClass, string> = {
  baik: "baik",
  sedang: "sedang",
  rusak_ringan: "ringan",
  rusak_berat: "berat",
};
const CONDITION_TEXT: Record<ConditionClass, string> = {
  baik: "Baik",
  sedang: "Sedang",
  rusak_ringan: "Rusak Ringan",
  rusak_berat: "Rusak Berat",
};

export function ConditionChip({ condition }: { condition: ConditionClass }) {
  return <span className={`chip ${CONDITION_CLASS[condition]}`}>{CONDITION_TEXT[condition]}</span>;
}

const BUMP_CLASS: Record<BumpSeverity, string> = { ringan: "ringan", sedang: "sedang", berat: "berat" };
export function BumpChip({ severity }: { severity: BumpSeverity }) {
  return <span className={`chip ${BUMP_CLASS[severity]}`}>{severity}</span>;
}

export function Eyebrow({ children }: { children: React.ReactNode }) {
  return <div className="eyebrow">{children}</div>;
}

export function StatTile({
  label,
  value,
  unit,
  tone = "netral",
  mono = true,
}: {
  label: string;
  value: React.ReactNode;
  unit?: string;
  tone?: "netral" | "baik" | "peringatan" | "kritis";
  mono?: boolean;
}) {
  const color =
    tone === "baik"
      ? "var(--baik)"
      : tone === "peringatan"
        ? "var(--sedang)"
        : tone === "kritis"
          ? "var(--berat)"
          : "var(--ink)";
  return (
    <div className="card card-pad" style={{ padding: "0.8rem 0.9rem" }}>
      <div className="label" style={{ marginBottom: 4 }}>
        {label}
      </div>
      <div className={mono ? "mono" : ""} style={{ display: "flex", alignItems: "baseline", gap: 4 }}>
        <span style={{ fontSize: "1.5rem", fontWeight: 650, color, lineHeight: 1 }}>{value}</span>
        {unit && <span className="muted" style={{ fontSize: "0.75rem" }}>{unit}</span>}
      </div>
    </div>
  );
}

/** Pilihan tersegmen (mis. Jalur A | B). */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: `repeat(${options.length}, 1fr)`,
        gap: 4,
        border: "1px solid var(--line)",
        borderRadius: "var(--r-sm)",
        padding: 4,
        background: "var(--panel-2)",
      }}
    >
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            onClick={() => onChange(o.value)}
            className="btn"
            style={{
              minHeight: 42,
              padding: "0.5rem",
              border: "none",
              background: active ? "var(--marka)" : "transparent",
              color: active ? "var(--marka-ink)" : "var(--ink-2)",
              fontWeight: active ? 650 : 500,
            }}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  hint?: string;
}) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className="card"
      style={{
        display: "flex",
        alignItems: "center",
        gap: "0.8rem",
        padding: "0.8rem 0.9rem",
        textAlign: "left",
        cursor: "pointer",
        width: "100%",
        background: "var(--panel)",
        color: "inherit",
        font: "inherit",
      }}
    >
      <span style={{ flex: 1 }}>
        <span style={{ fontWeight: 550, display: "block" }}>{label}</span>
        {hint && <span className="muted" style={{ fontSize: "0.8rem" }}>{hint}</span>}
      </span>
      <span
        aria-hidden
        style={{
          width: 44,
          height: 26,
          borderRadius: 13,
          background: checked ? "var(--marka)" : "var(--panel-3)",
          border: "1px solid var(--line)",
          position: "relative",
          flexShrink: 0,
          transition: "background 0.15s",
        }}
      >
        <span
          style={{
            position: "absolute",
            top: 2,
            left: checked ? 20 : 2,
            width: 20,
            height: 20,
            borderRadius: "50%",
            background: checked ? "var(--marka-ink)" : "var(--ink-3)",
            transition: "left 0.15s",
          }}
        />
      </span>
    </button>
  );
}

/** Bilah sebaran kondisi: proporsi panjang jalan per kelas, warna = data. */
export function ConditionBar({
  breakdown,
}: {
  breakdown: Record<ConditionClass, { percent: number }>;
}) {
  const order: ConditionClass[] = ["baik", "sedang", "rusak_ringan", "rusak_berat"];
  const colors: Record<ConditionClass, string> = {
    baik: "var(--baik)",
    sedang: "var(--sedang)",
    rusak_ringan: "var(--ringan)",
    rusak_berat: "var(--berat)",
  };
  return (
    <div>
      <div
        style={{
          display: "flex",
          height: 14,
          borderRadius: 4,
          overflow: "hidden",
          border: "1px solid var(--line)",
        }}
      >
        {order.map((k) => {
          const pct = breakdown[k]?.percent ?? 0;
          if (pct <= 0) return null;
          return <div key={k} style={{ width: `${pct}%`, background: colors[k] }} title={`${CONDITION_TEXT[k]} ${pct.toFixed(0)}%`} />;
        })}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.6rem", marginTop: 8 }}>
        {order.map((k) => (
          <span key={k} style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: "0.72rem" }} className="muted">
            <span style={{ width: 9, height: 9, borderRadius: 2, background: colors[k] }} />
            {CONDITION_TEXT[k]} {(breakdown[k]?.percent ?? 0).toFixed(0)}%
          </span>
        ))}
      </div>
    </div>
  );
}

export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: React.ReactNode;
  hint?: string;
}) {
  return (
    <label className="field">
      <span className="label">{label}</span>
      {children}
      {hint && <span className="muted" style={{ fontSize: "0.75rem" }}>{hint}</span>}
    </label>
  );
}

export function TopBar({
  title,
  onBack,
  right,
}: {
  title: string;
  onBack?: () => void;
  right?: React.ReactNode;
}) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: "0.75rem",
        padding: "calc(0.9rem + var(--safe-t)) 1rem 0.9rem",
        borderBottom: "1px solid var(--line-soft)",
        position: "sticky",
        top: 0,
        background: "color-mix(in srgb, var(--ground) 86%, transparent)",
        backdropFilter: "blur(10px)",
        zIndex: 5,
      }}
    >
      {onBack && (
        <button type="button" onClick={onBack} className="btn btn-ghost" style={{ minHeight: 40, padding: "0.4rem 0.6rem" }} aria-label="Kembali">
          ‹
        </button>
      )}
      <h2 style={{ margin: 0, fontSize: "1.05rem", flex: 1 }}>{title}</h2>
      {right}
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="card card-pad" style={{ textAlign: "center", padding: "2rem 1.2rem" }}>
      <div style={{ fontWeight: 600, marginBottom: 6 }}>{title}</div>
      <div className="muted" style={{ fontSize: "0.85rem" }}>{children}</div>
    </div>
  );
}
