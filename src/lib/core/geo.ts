/**
 * Perhitungan jarak, haluan, dan stationing di permukaan bumi.
 *
 * Semua jarak memakai haversine pada bola berjari-jari rata-rata. Pada panjang
 * satu ruas jalan, selisihnya terhadap elipsoid WGS-84 di bawah 0,3 % —
 * jauh lebih kecil daripada ketidakpastian GNSS ponsel itu sendiri.
 */

export const EARTH_RADIUS_M = 6371008.8;

export interface GeoPoint {
  latitude: number;
  longitude: number;
  /** Ketinggian dari ellipsoid, meter. */
  altitude?: number;
  /** Ketidakpastian mendatar yang dilaporkan perangkat, meter. */
  accuracy?: number;
  timestamp?: number;
}

export interface TrackPoint extends GeoPoint {
  /** Jarak tempuh kumulatif dari titik awal, meter. */
  distanceM: number;
  speedKmh: number;
  /** Benar bila posisi berasal dari GNSS, salah bila hasil dead reckoning. */
  fixed: boolean;
}

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

export function haversine(a: GeoPoint, b: GeoPoint): number {
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const lat1 = rad(a.latitude);
  const lat2 = rad(b.latitude);

  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Haluan awal dari a ke b, derajat searah jarum jam dari utara. */
export function bearing(a: GeoPoint, b: GeoPoint): number {
  const lat1 = rad(a.latitude);
  const lat2 = rad(b.latitude);
  const dLon = rad(b.longitude - a.longitude);

  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

/** Titik baru sejauh `distanceM` pada haluan tertentu — dipakai saat dead reckoning. */
export function project(from: GeoPoint, bearingDeg: number, distanceM: number): GeoPoint {
  const d = distanceM / EARTH_RADIUS_M;
  const brg = rad(bearingDeg);
  const lat1 = rad(from.latitude);
  const lon1 = rad(from.longitude);

  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(brg));
  const lon2 =
    lon1 +
    Math.atan2(
      Math.sin(brg) * Math.sin(d) * Math.cos(lat1),
      Math.cos(d) - Math.sin(lat1) * Math.sin(lat2),
    );

  return { latitude: deg(lat2), longitude: ((deg(lon2) + 540) % 360) - 180 };
}

/**
 * Ambang lompatan posisi yang dianggap tidak masuk akal, meter per detik.
 * Pantulan sinyal di bawah jalan layang bisa melemparkan posisi ratusan meter
 * dalam satu detik; titik seperti itu dibuang, bukan dimasukkan ke odometer.
 */
export const MAX_PLAUSIBLE_SPEED_MS = 60;

export interface TrackAccumulator {
  points: TrackPoint[];
  totalDistanceM: number;
}

export function createTrack(): TrackAccumulator {
  return { points: [], totalDistanceM: 0 };
}

/**
 * Menambahkan satu titik ke jejak, menolak lompatan yang mustahil.
 * @returns titik yang tercatat, atau null bila ditolak
 */
export function pushPoint(
  track: TrackAccumulator,
  point: GeoPoint,
  speedKmh: number,
  fixed = true,
): TrackPoint | null {
  const last = track.points[track.points.length - 1];

  if (!last) {
    const first: TrackPoint = { ...point, distanceM: 0, speedKmh, fixed };
    track.points.push(first);
    return first;
  }

  const step = haversine(last, point);
  const dtS = ((point.timestamp ?? 0) - (last.timestamp ?? 0)) / 1000;
  if (dtS > 0 && step / dtS > MAX_PLAUSIBLE_SPEED_MS) return null;

  track.totalDistanceM += step;
  const next: TrackPoint = { ...point, distanceM: track.totalDistanceM, speedKmh, fixed };
  track.points.push(next);
  return next;
}

/**
 * Menuliskan jarak sebagai stationing, misalnya 3412 m menjadi "3+412".
 * Ini bentuk yang dipakai gambar kerja dan berita acara di lapangan.
 */
export function formatStationing(distanceM: number, prefix = ""): string {
  const safe = Math.max(0, distanceM);
  const km = Math.floor(safe / 1000);
  const m = Math.round(safe % 1000);
  // Pembulatan bisa mendorong sisa ke 1000; naikkan kilometernya.
  if (m === 1000) return `${prefix}${km + 1}+000`;
  return `${prefix}${km}+${String(m).padStart(3, "0")}`;
}

export function parseStationing(text: string): number | null {
  const m = /^(?:STA\s*)?(\d+)\s*\+\s*(\d{1,3})$/i.exec(text.trim());
  if (!m) return null;
  return Number(m[1]) * 1000 + Number(m[2]);
}

/** Mutu penentuan posisi, dipakai menandai ruas yang datanya kurang dapat dipercaya. */
export type FixQuality = "baik" | "cukup" | "buruk" | "hilang";

export function fixQuality(accuracyM: number | undefined): FixQuality {
  if (accuracyM === undefined || !Number.isFinite(accuracyM)) return "hilang";
  if (accuracyM <= 5) return "baik";
  if (accuracyM <= 15) return "cukup";
  return "buruk";
}

/**
 * Meneruskan posisi tanpa GNSS.
 *
 * Dipakai di terowongan dan di bawah jalan layang bertingkat. Hasilnya ditandai
 * `fixed: false` di seluruh rantai data supaya tidak pernah tampil seolah-olah
 * hasil pengukuran satelit.
 */
export function deadReckon(
  last: TrackPoint,
  headingDeg: number,
  speedKmh: number,
  dtS: number,
): TrackPoint {
  const step = (speedKmh / 3.6) * dtS;
  const next = project(last, headingDeg, step);
  return {
    ...next,
    timestamp: (last.timestamp ?? 0) + dtS * 1000,
    distanceM: last.distanceM + step,
    speedKmh,
    fixed: false,
  };
}

/** GeoJSON LineString bersegmen, tiap segmen membawa sifat kondisinya. */
export interface RouteSegmentProps {
  startM: number;
  endM: number;
  iri: number;
  condition: string;
  meanSpeedKmh: number;
}

export function toGeoJsonRoute(
  points: readonly TrackPoint[],
  segments: readonly RouteSegmentProps[],
): unknown {
  const features = segments.map((seg) => {
    const coords = points
      .filter((p) => p.distanceM >= seg.startM && p.distanceM <= seg.endM)
      .map((p) => [p.longitude, p.latitude]);

    return {
      type: "Feature",
      properties: {
        sta_awal: formatStationing(seg.startM),
        sta_akhir: formatStationing(seg.endM),
        iri_m_per_km: Number(seg.iri.toFixed(2)),
        kondisi: seg.condition,
        kecepatan_rata_kmj: Number(seg.meanSpeedKmh.toFixed(1)),
      },
      geometry: { type: "LineString", coordinates: coords },
    };
  });

  return { type: "FeatureCollection", features };
}
