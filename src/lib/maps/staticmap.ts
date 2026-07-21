/**
 * URL peta statik gratis (tanpa kunci API) untuk "screenshot lokasi" di laporan.
 *
 * Memakai layanan komunitas OpenStreetMap. Tidak menuntut billing, tapi juga
 * tidak dijamin selalu tersedia — karena itu di UI selalu disertai fallback peta
 * skematik on-device (locationThumbSvg) bila gambar gagal dimuat.
 */
export function staticMapUrl(
  lat: number,
  lon: number,
  opt: { zoom?: number; w?: number; h?: number } = {},
): string {
  const zoom = opt.zoom ?? 17;
  const w = opt.w ?? 320;
  const h = opt.h ?? 200;
  const c = `${lat.toFixed(6)},${lon.toFixed(6)}`;
  return `https://staticmap.openstreetmap.de/staticmap.php?center=${c}&zoom=${zoom}&size=${w}x${h}&markers=${c},red-pushpin`;
}

/** Tautan ke peta interaktif (OSM) pada koordinat tertentu. */
export function osmLink(lat: number, lon: number, zoom = 18): string {
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=${zoom}/${lat}/${lon}`;
}
