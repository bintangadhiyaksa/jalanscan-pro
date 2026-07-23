"use client";

/**
 * Peta jalan asli berbasis MapLibre GL.
 *
 * Memakai gaya vektor gratis tanpa kunci API (CARTO dark-matter / positron),
 * jadi peta langsung hidup tanpa menyiapkan billing. Rute digambar sebagai
 * garis berwarna per kondisi; penanda kendaraan mengikuti arah. Bila tile gagal
 * dimuat — sinyal lemah, tanpa kuota — komponen jatuh ke peta kanvas luring
 * sehingga perekaman tetap menampilkan jejak. Seam untuk Google Maps ada di
 * pemilihan `styleUrl`: ganti sumber gaya bila kelak memakai kunci Google.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import "maplibre-gl/dist/maplibre-gl.css";
import type MapLibre from "maplibre-gl";
import { MapCanvas, type MapPoint } from "./MapCanvas";
import { GoogleRouteMap } from "./GoogleRouteMap";
import { hasGoogleMaps } from "@/lib/maps/google";

interface RouteMapProps {
  points: MapPoint[];
  heading?: number;
  live?: boolean;
  interactive?: boolean;
  height?: number | string;
}

/**
 * Pemilih penyedia peta. Urutan: Google Maps (bila kunci terpasang) →
 * MapLibre gratis → peta kanvas luring. Setiap tingkat jatuh ke tingkat
 * berikutnya bila gagal, jadi peta selalu tampil.
 */
export function RouteMap(props: RouteMapProps) {
  const [googleFailed, setGoogleFailed] = useState(false);
  if (hasGoogleMaps() && !googleFailed) {
    return <GoogleRouteMap {...props} onFail={() => setGoogleFailed(true)} />;
  }
  return <MapLibreRouteMap {...props} />;
}

const STYLE_DARK = "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json";
const STYLE_LIGHT = "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json";

function isDark(): boolean {
  const attr = document.documentElement.getAttribute("data-theme");
  if (attr === "dark") return true;
  if (attr === "light") return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

/** Mengelompokkan titik berurutan yang sewarna menjadi ruas garis. */
function routeFeatures(points: MapPoint[]) {
  const features: GeoJSON.Feature[] = [];
  if (points.length < 2) return { type: "FeatureCollection", features } as GeoJSON.FeatureCollection;
  let run: number[][] = [[points[0].lon, points[0].lat]];
  let color = points[1].color || "#83959d";
  for (let i = 1; i < points.length; i++) {
    const c = points[i].color || "#83959d";
    run.push([points[i].lon, points[i].lat]);
    if (c !== color || i === points.length - 1) {
      features.push({
        type: "Feature",
        properties: { color },
        geometry: { type: "LineString", coordinates: run },
      });
      run = [[points[i].lon, points[i].lat]];
      color = c;
    }
  }
  return { type: "FeatureCollection", features } as GeoJSON.FeatureCollection;
}

function MapLibreRouteMap({
  points,
  heading = 0,
  live = true,
  interactive = false,
  height = "100%",
}: RouteMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibre.Map | null>(null);
  const markerRef = useRef<MapLibre.Marker | null>(null);
  const readyRef = useRef(false);
  const pointsRef = useRef(points);
  const headingRef = useRef(heading);
  const fitDoneRef = useRef(false);
  const [failed, setFailed] = useState(false);
  // Titik & arah lewat ref agar peta membacanya tanpa dipasang ulang; ditulis di
  // effect, sebab render harus bebas efek samping.
  useEffect(() => {
    pointsRef.current = points;
  }, [points]);
  useEffect(() => {
    headingRef.current = heading;
  }, [heading]);

  /** Arahkan kamera & penanda mengikuti titik terakhir (dipakai beberapa effect). */
  const applyView = useCallback(
    (initial: boolean) => {
      const m = mapRef.current;
      if (!m) return;
      const pts = pointsRef.current;
      const last = pts[pts.length - 1];
      if (last && markerRef.current) markerRef.current.setLngLat([last.lon, last.lat]);

      if (live) {
        // Peta heading-up: kendaraan selalu menghadap atas layar.
        markerRef.current?.setRotation(0);
        if (last) {
          m.easeTo({
            center: [last.lon, last.lat],
            bearing: headingRef.current,
            zoom: Math.max(m.getZoom(), 16),
            pitch: 50,
            duration: initial ? 0 : 600,
          });
        }
      } else if (!fitDoneRef.current && pts.length > 1) {
        // Utara-atas: penanda diputar ke arah tempuh.
        markerRef.current?.setRotation(headingRef.current);
        // Ringkasan: pas-kan seluruh rute sekali.
        fitDoneRef.current = true;
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const p of pts) {
          minX = Math.min(minX, p.lon); maxX = Math.max(maxX, p.lon);
          minY = Math.min(minY, p.lat); maxY = Math.max(maxY, p.lat);
        }
        m.fitBounds([[minX, minY], [maxX, maxY]], { padding: 40, duration: 0, maxZoom: 17 });
      }
    },
    [live],
  );

  useEffect(() => {
    let disposed = false;
    let map: MapLibre.Map | null = null;

    (async () => {
      const maplibre = (await import("maplibre-gl")).default;
      if (disposed || !containerRef.current) return;

      const last = points[points.length - 1];
      try {
        map = new maplibre.Map({
          container: containerRef.current,
          style: isDark() ? STYLE_DARK : STYLE_LIGHT,
          center: last ? [last.lon, last.lat] : [110.42, -6.97],
          zoom: last ? 16 : 11,
          attributionControl: { compact: true },
          interactive,
          fadeDuration: 120,
        });
      } catch {
        setFailed(true);
        return;
      }
      mapRef.current = map;

      // Bila gaya gagal (luring), jatuh ke kanvas.
      const failTimer = setTimeout(() => {
        if (!readyRef.current) setFailed(true);
      }, 6000);

      map.on("error", (e: { error?: { status?: number } }) => {
        // Galat tile tunggal bukan alasan gagal; hanya gaya yang gagal total.
        if (!readyRef.current && e?.error?.status === 0) setFailed(true);
      });

      map.on("load", () => {
        if (disposed || !map) return;
        clearTimeout(failTimer);
        readyRef.current = true;

        map.addSource("route", { type: "geojson", data: routeFeatures(pointsRef.current) });
        map.addLayer({
          id: "route-casing",
          type: "line",
          source: "route",
          layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": "#0c1114", "line-width": 7, "line-opacity": 0.55 },
        });
        map.addLayer({
          id: "route-line",
          type: "line",
          source: "route",
          layout: { "line-cap": "round", "line-join": "round" },
          paint: {
            "line-color": ["get", "color"],
            "line-width": 4,
          },
        });

        // Penanda kendaraan: segitiga kuning marka.
        const el = document.createElement("div");
        el.innerHTML = `<svg width="26" height="26" viewBox="0 0 26 26">
          <circle cx="13" cy="13" r="12" fill="rgba(255,194,60,0.18)"/>
          <path d="M13 3 L20 21 L13 17 L6 21 Z" fill="#ffc23c" stroke="#1a1200" stroke-width="1"/>
        </svg>`;
        el.style.willChange = "transform";
        markerRef.current = new maplibre.Marker({ element: el, rotationAlignment: "viewport" });
        if (last) markerRef.current.setLngLat([last.lon, last.lat]).addTo(map);

        applyView(true);
      });
    })();

    return () => {
      disposed = true;
      readyRef.current = false;
      fitDoneRef.current = false;
      markerRef.current?.remove();
      markerRef.current = null;
      map?.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interactive]);

  // Perbarui gaya saat tema berubah.
  useEffect(() => {
    const obs = new MutationObserver(() => {
      const m = mapRef.current;
      if (m && readyRef.current) {
        // setStyle membuang layer; muat ulang rute sesudah gaya baru siap.
        m.setStyle(isDark() ? STYLE_DARK : STYLE_LIGHT);
        m.once("styledata", () => {
          if (!m.getSource("route")) {
            m.addSource("route", { type: "geojson", data: routeFeatures(pointsRef.current) });
            m.addLayer({
              id: "route-casing", type: "line", source: "route",
              layout: { "line-cap": "round", "line-join": "round" },
              paint: { "line-color": "#0c1114", "line-width": 7, "line-opacity": 0.55 },
            });
            m.addLayer({
              id: "route-line", type: "line", source: "route",
              layout: { "line-cap": "round", "line-join": "round" },
              paint: { "line-color": ["get", "color"], "line-width": 4 },
            });
          }
        });
      }
    });
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => obs.disconnect();
  }, []);

  // Perbarui rute + penanda + kamera saat titik berubah.
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !readyRef.current) return;
    const src = m.getSource("route") as MapLibre.GeoJSONSource | undefined;
    src?.setData(routeFeatures(points));
    applyView(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [points, heading, live]);


  if (failed) {
    return <MapCanvas points={points} heading={heading} live={live} height={height} />;
  }

  return (
    <div
      ref={containerRef}
      style={{ width: "100%", height, position: "relative" }}
      className="routemap"
    />
  );
}
