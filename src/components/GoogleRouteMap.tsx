"use client";

/**
 * Peta rute Google Maps.
 *
 * Aktif hanya bila `NEXT_PUBLIC_GOOGLE_MAPS_KEY` terisi. Menggambar rute sebagai
 * Polyline berwarna per kondisi dan penanda kendaraan berbentuk panah yang
 * berputar mengikuti arah. Saat merekam, kamera mengikuti kendaraan (heading-up
 * bila peta vektor mendukung). Bila pemuatan gagal (kunci salah/kuota), memanggil
 * `onFail` agar pemanggil dapat jatuh ke MapLibre.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { loadGoogleMaps, GOOGLE_DARK_STYLE } from "@/lib/maps/google";
import type { MapPoint } from "./MapCanvas";

function isDark(): boolean {
  const attr = document.documentElement.getAttribute("data-theme");
  if (attr === "dark") return true;
  if (attr === "light") return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

/** Mengelompokkan titik berurutan sewarna menjadi ruas Polyline. */
function colorRuns(points: MapPoint[]): { color: string; path: google.maps.LatLngLiteral[] }[] {
  const runs: { color: string; path: google.maps.LatLngLiteral[] }[] = [];
  if (points.length < 2) return runs;
  let color = points[1].color || "#83959d";
  let path: google.maps.LatLngLiteral[] = [{ lat: points[0].lat, lng: points[0].lon }];
  for (let i = 1; i < points.length; i++) {
    const c = points[i].color || "#83959d";
    path.push({ lat: points[i].lat, lng: points[i].lon });
    if (c !== color || i === points.length - 1) {
      runs.push({ color, path });
      path = [{ lat: points[i].lat, lng: points[i].lon }];
      color = c;
    }
  }
  return runs;
}

export function GoogleRouteMap({
  points,
  heading = 0,
  live = true,
  interactive = false,
  height = "100%",
  onFail,
}: {
  points: MapPoint[];
  heading?: number;
  live?: boolean;
  interactive?: boolean;
  height?: number | string;
  onFail?: () => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<google.maps.Map | null>(null);
  const linesRef = useRef<google.maps.Polyline[]>([]);
  const markerRef = useRef<google.maps.Marker | null>(null);
  const readyRef = useRef(false);
  const fitDoneRef = useRef(false);
  const pointsRef = useRef(points);
  const headingRef = useRef(heading);
  const [failed, setFailed] = useState(false);
  // Ref ditulis di effect, bukan saat render: render harus bebas efek samping.
  useEffect(() => {
    pointsRef.current = points;
  }, [points]);
  useEffect(() => {
    headingRef.current = heading;
  }, [heading]);

  /** Gambar ulang garis rute & penanda dari titik terkini. */
  const redraw = useCallback(
    (maps: typeof google.maps) => {
      const map = mapRef.current;
      if (!map) return;
      const pts = pointsRef.current;

      linesRef.current.forEach((l) => l.setMap(null));
      linesRef.current = colorRuns(pts).map(
        (run) =>
          new maps.Polyline({
            map,
            path: run.path,
            strokeColor: run.color,
            strokeWeight: 5,
            strokeOpacity: 0.95,
          }),
      );

      const last = pts[pts.length - 1];
      if (last && markerRef.current) {
        markerRef.current.setPosition({ lat: last.lat, lng: last.lon });
        const icon = markerRef.current.getIcon() as google.maps.Symbol;
        markerRef.current.setIcon({ ...icon, rotation: headingRef.current });
      }

      if (live && last) {
        map.moveCamera({ center: { lat: last.lat, lng: last.lon }, zoom: Math.max(map.getZoom() ?? 16, 16) });
      } else if (!live && !fitDoneRef.current && pts.length > 1) {
        fitDoneRef.current = true;
        const bounds = new maps.LatLngBounds();
        for (const p of pts) bounds.extend({ lat: p.lat, lng: p.lon });
        map.fitBounds(bounds, 36);
      }
    },
    [live],
  );

  useEffect(() => {
    let disposed = false;
    loadGoogleMaps()
      .then((maps) => {
        if (disposed || !containerRef.current) return;
        const last = points[points.length - 1];
        const map = new maps.Map(containerRef.current, {
          center: last ? { lat: last.lat, lng: last.lon } : { lat: -6.97, lng: 110.42 },
          zoom: last ? 16 : 11,
          disableDefaultUI: !interactive,
          gestureHandling: interactive ? "greedy" : "none",
          styles: isDark() ? GOOGLE_DARK_STYLE : undefined,
          clickableIcons: false,
          keyboardShortcuts: false,
        });
        mapRef.current = map;
        readyRef.current = true;

        markerRef.current = new maps.Marker({
          map,
          position: last ? { lat: last.lat, lng: last.lon } : { lat: -6.97, lng: 110.42 },
          icon: {
            path: "M 0 -9 L 6 8 L 0 4 L -6 8 Z",
            fillColor: "#ffc23c",
            fillOpacity: 1,
            strokeColor: "#1a1200",
            strokeWeight: 1,
            rotation: heading,
            scale: 1.4,
            anchor: new maps.Point(0, 0),
          },
        });

        redraw(maps);
      })
      .catch(() => {
        setFailed(true);
        onFail?.();
      });

    return () => {
      disposed = true;
      readyRef.current = false;
      fitDoneRef.current = false;
      linesRef.current.forEach((l) => l.setMap(null));
      linesRef.current = [];
      markerRef.current?.setMap(null);
      markerRef.current = null;
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interactive]);

  // Perbarui gaya saat tema berganti.
  useEffect(() => {
    const obs = new MutationObserver(() => {
      mapRef.current?.setOptions({ styles: isDark() ? GOOGLE_DARK_STYLE : null });
    });
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    if (readyRef.current && window.google?.maps) redraw(window.google.maps);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [points, heading, live]);

  if (failed) return null;
  return <div ref={containerRef} style={{ width: "100%", height }} className="routemap" />;
}
