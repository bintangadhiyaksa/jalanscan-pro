"use client";

/**
 * Osiloskop tinggi profil jalan secara langsung.
 *
 * Menggambar gelombang bergulir dari TINGGI permukaan (milimeter) — bukan
 * percepatan mentah — sehingga terbaca langsung: berapa milimeter roda naik-
 * turun. Sumbu menskala otomatis mengikuti kekasaran; jalan mulus tampak garis
 * tenang, lubang tampak lonjakan bertanda tinggi puncaknya. Kanvas agar 60 fps
 * tanpa membanjiri React dengan ribuan pembaruan keadaan.
 */

import { useEffect, useRef } from "react";

export interface LiveChartHandle {
  push: (value: number) => void;
}

/** Membulatkan ke skala sumbu yang enak dilihat: 1·10ⁿ, 2·10ⁿ, 5·10ⁿ. */
function niceCeil(x: number): number {
  if (x <= 0) return 1;
  const exp = Math.floor(Math.log10(x));
  const base = Math.pow(10, exp);
  const f = x / base;
  const nf = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
  return nf * base;
}

export function LiveChart({
  height = 120,
  unit = "mm",
  minRange = 10,
  chartRef,
}: {
  height?: number;
  unit?: string;
  /** Rentang setengah-sumbu minimum agar jalan mulus tak tampak berisik. */
  minRange?: number;
  chartRef: React.MutableRefObject<LiveChartHandle | null>;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const buf = useRef<number[]>([]);
  const raf = useRef(0);
  const displayRange = useRef(minRange);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d")!;
    const cap = 300;

    chartRef.current = {
      push(value: number) {
        const b = buf.current;
        b.push(value);
        if (b.length > cap) b.shift();
      },
    };

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.clientWidth;
      canvas.width = w * dpr;
      canvas.height = height * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const css = getComputedStyle(document.documentElement);
    const draw = () => {
      const w = canvas.clientWidth;
      const h = height;
      const line = css.getPropertyValue("--line-soft").trim() || "#1b252b";
      const ink4 = css.getPropertyValue("--ink-4").trim() || "#5d6d75";
      const ink2 = css.getPropertyValue("--ink-2").trim() || "#b3c1c7";
      const marka = css.getPropertyValue("--marka").trim() || "#ffc23c";

      ctx.clearRect(0, 0, w, h);

      const b = buf.current;
      const mid = h / 2;

      // Skala otomatis mengikuti puncak terkini (naik cepat, turun perlahan).
      let peak = minRange;
      for (const v of b) peak = Math.max(peak, Math.abs(v));
      const target = niceCeil(peak);
      displayRange.current += (target - displayRange.current) * 0.08;
      const range = Math.max(minRange, displayRange.current);
      const scale = mid / range;

      // Kisi + garis nol.
      ctx.strokeStyle = line;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (const frac of [0.25, 0.75]) {
        ctx.moveTo(0, h * frac);
        ctx.lineTo(w, h * frac);
      }
      ctx.stroke();
      ctx.strokeStyle = ink4;
      ctx.beginPath();
      ctx.moveTo(0, mid);
      ctx.lineTo(w, mid);
      ctx.stroke();

      // Kurva.
      const n = b.length;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const x = w - (n - 1 - i) * (w / cap);
        const y = mid - Math.max(-range, Math.min(range, b[i])) * scale;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = marka;
      ctx.lineWidth = 1.8;
      ctx.lineJoin = "round";
      ctx.stroke();

      // Titik nilai terkini.
      if (n > 0) {
        const cur = b[n - 1];
        const y = mid - Math.max(-range, Math.min(range, cur)) * scale;
        ctx.fillStyle = marka;
        ctx.beginPath();
        ctx.arc(w - 2, y, 2.6, 0, Math.PI * 2);
        ctx.fill();
      }

      // Label skala.
      ctx.fillStyle = ink4;
      ctx.font = "10px ui-monospace, monospace";
      ctx.textAlign = "left";
      ctx.fillText(`+${Math.round(range)}`, 4, 12);
      ctx.fillText(`−${Math.round(range)}`, 4, h - 4);
      ctx.fillText(unit, 4, mid - 4);

      raf.current = requestAnimationFrame(draw);
    };
    raf.current = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(raf.current);
      ro.disconnect();
      chartRef.current = null;
    };
  }, [height, unit, minRange, chartRef]);

  return <canvas ref={canvasRef} style={{ width: "100%", height, display: "block" }} />;
}
