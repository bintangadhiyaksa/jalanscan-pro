"use client";

/**
 * Peta rute berbasis kanvas.
 *
 * Menggambar jejak GPS dalam proyeksi lokal ekuirektangular, diwarnai per
 * kondisi ruas, dengan penanda posisi dan arah kini. Sengaja tanpa peta jalan
 * daring: perekaman harus jalan walau sinyal lemah atau tak ada kuota, dan
 * jejak berwarna inilah yang menjawab "sudah lewat mana saja". Seam untuk peta
 * Google/MapLibre tersedia di lapisan pemanggil.
 */

import { useEffect, useRef } from "react";

export interface MapPoint {
  lat: number;
  lon: number;
  /** Warna kondisi CSS, atau undefined untuk jejak netral. */
  color?: string;
}

export function MapCanvas({
  points,
  heading = 0,
  live = true,
  height,
}: {
  points: MapPoint[];
  heading?: number;
  live?: boolean;
  height?: number | string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Titik & arah dialirkan lewat ref supaya gelung gambar (rAF) selalu membaca
  // nilai terbaru tanpa perlu dipasang ulang tiap sampel GPS masuk. Penulisannya
  // di dalam effect, bukan saat render — render harus bebas efek samping.
  const ptsRef = useRef(points);
  const headRef = useRef(heading);
  useEffect(() => {
    ptsRef.current = points;
  }, [points]);
  useEffect(() => {
    headRef.current = heading;
  }, [heading]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d")!;
    let raf = 0;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = canvas.clientWidth * dpr;
      canvas.height = canvas.clientHeight * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const css = getComputedStyle(document.documentElement);

    const draw = () => {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      const pts = ptsRef.current;

      const bg = css.getPropertyValue("--panel-2").trim() || "#10171b";
      const grid = css.getPropertyValue("--line-soft").trim() || "#1b252b";
      const marka = css.getPropertyValue("--marka").trim() || "#ffc23c";
      const ink3 = css.getPropertyValue("--ink-3").trim() || "#83959d";

      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      // Kisi latar.
      ctx.strokeStyle = grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 0; x <= w; x += 40) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
      }
      for (let y = 0; y <= h; y += 40) {
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
      }
      ctx.stroke();

      if (pts.length === 0) {
        ctx.fillStyle = ink3;
        ctx.font = "12px ui-monospace, monospace";
        ctx.textAlign = "center";
        ctx.fillText("Menunggu posisi GPS…", w / 2, h / 2);
        ctx.textAlign = "left";
        raf = requestAnimationFrame(draw);
        return;
      }

      // Proyeksi ekuirektangular; skala agar seluruh jejak muat dengan tepi.
      const lat0 = pts.reduce((a, p) => a + p.lat, 0) / pts.length;
      const cosLat = Math.cos((lat0 * Math.PI) / 180);
      const xs = pts.map((p) => p.lon * cosLat);
      const ys = pts.map((p) => -p.lat);
      const minX = Math.min(...xs), maxX = Math.max(...xs);
      const minY = Math.min(...ys), maxY = Math.max(...ys);
      const spanX = maxX - minX || 1e-6;
      const spanY = maxY - minY || 1e-6;
      const pad = 26;
      const scale = Math.min((w - pad * 2) / spanX, (h - pad * 2) / spanY);
      // Pusatkan.
      const offX = (w - spanX * scale) / 2 - minX * scale;
      const offY = (h - spanY * scale) / 2 - minY * scale;
      const px = (i: number) => xs[i] * scale + offX;
      const py = (i: number) => ys[i] * scale + offY;

      // Jejak per segmen warna.
      ctx.lineWidth = 3.5;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      for (let i = 1; i < pts.length; i++) {
        ctx.strokeStyle = pts[i].color || ink3;
        ctx.beginPath();
        ctx.moveTo(px(i - 1), py(i - 1));
        ctx.lineTo(px(i), py(i));
        ctx.stroke();
      }

      // Titik awal.
      ctx.fillStyle = ink3;
      ctx.beginPath();
      ctx.arc(px(0), py(0), 4, 0, Math.PI * 2);
      ctx.fill();

      // Posisi kini + arah.
      const li = pts.length - 1;
      const cx = px(li), cy = py(li);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate((headRef.current * Math.PI) / 180);
      ctx.fillStyle = marka;
      ctx.beginPath();
      ctx.moveTo(0, -9);
      ctx.lineTo(6, 7);
      ctx.lineTo(0, 3);
      ctx.lineTo(-6, 7);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      if (live) {
        ctx.strokeStyle = marka;
        ctx.globalAlpha = 0.4;
        ctx.beginPath();
        ctx.arc(cx, cy, 12, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [live]);

  return <canvas ref={canvasRef} style={{ width: "100%", height: height ?? "100%", display: "block" }} />;
}
