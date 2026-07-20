"use client";

/**
 * Osiloskop percepatan vertikal secara langsung.
 *
 * Menggambar gelombang bergulir dari percepatan tegak kerangka kendaraan —
 * inilah sinyal mentah yang menjadi IRI. Guncangan tampak sebagai lonjakan;
 * jalan mulus tampak sebagai garis tenang. Kanvas agar 60 fps tanpa membebani
 * React dengan ribuan pembaruan keadaan.
 */

import { useEffect, useRef } from "react";

export interface LiveChartHandle {
  push: (az: number) => void;
}

export function LiveChart({
  height = 120,
  range = 4,
  chartRef,
}: {
  height?: number;
  range?: number;
  chartRef: React.MutableRefObject<LiveChartHandle | null>;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const buf = useRef<number[]>([]);
  const raf = useRef(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d")!;
    const cap = 320;

    chartRef.current = {
      push(az: number) {
        const b = buf.current;
        b.push(az);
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
      const ink3 = css.getPropertyValue("--ink-4").trim() || "#5d6d75";
      const marka = css.getPropertyValue("--marka").trim() || "#ffc23c";

      ctx.clearRect(0, 0, w, h);

      // Garis nol dan kisi.
      ctx.strokeStyle = line;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (const frac of [0.25, 0.5, 0.75]) {
        ctx.moveTo(0, h * frac);
        ctx.lineTo(w, h * frac);
      }
      ctx.stroke();

      const b = buf.current;
      const mid = h / 2;
      const scale = mid / range;

      // Isi lembut di bawah kurva.
      ctx.beginPath();
      ctx.moveTo(w, mid);
      const n = b.length;
      for (let i = 0; i < n; i++) {
        const x = w - (n - 1 - i) * (w / cap);
        const y = mid - Math.max(-range, Math.min(range, b[i])) * scale;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = marka;
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Nilai terkini sebagai titik.
      if (n > 0) {
        const y = mid - Math.max(-range, Math.min(range, b[n - 1])) * scale;
        ctx.fillStyle = marka;
        ctx.beginPath();
        ctx.arc(w - 1, y, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }

      // Label skala.
      ctx.fillStyle = ink3;
      ctx.font = "10px ui-monospace, monospace";
      ctx.fillText(`+${range} m/s²`, 4, 12);
      ctx.fillText(`−${range}`, 4, h - 4);

      raf.current = requestAnimationFrame(draw);
    };
    raf.current = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(raf.current);
      ro.disconnect();
      chartRef.current = null;
    };
  }, [height, range, chartRef]);

  return <canvas ref={canvasRef} style={{ width: "100%", height, display: "block" }} />;
}
