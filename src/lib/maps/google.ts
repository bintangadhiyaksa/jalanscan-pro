/**
 * Pemuat Google Maps JavaScript API.
 *
 * Google Maps butuh kunci API (dan penagihan aktif di Google Cloud). Kunci
 * dibaca dari variabel lingkungan `NEXT_PUBLIC_GOOGLE_MAPS_KEY` saat build.
 * Bila kosong, aplikasi memakai MapLibre gratis sebagai gantinya — jadi peta
 * selalu ada, dan Google menyala begitu kunci diisi tanpa mengubah kode.
 *
 * Pemuatan disaring menjadi satu janji tunggal agar skrip Google hanya dimuat
 * sekali walau banyak peta dibuka.
 */

export const GOOGLE_MAPS_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_KEY ?? "";

export function hasGoogleMaps(): boolean {
  return GOOGLE_MAPS_KEY.length > 0;
}

let loadPromise: Promise<typeof google.maps> | null = null;

export function loadGoogleMaps(): Promise<typeof google.maps> {
  if (typeof window === "undefined") return Promise.reject(new Error("bukan peramban"));
  if (!GOOGLE_MAPS_KEY) return Promise.reject(new Error("kunci Google Maps kosong"));
  if (window.google?.maps) return Promise.resolve(window.google.maps);
  if (loadPromise) return loadPromise;

  loadPromise = new Promise((resolve, reject) => {
    const cbName = "__jalanscanGmapsReady";
    (window as unknown as Record<string, unknown>)[cbName] = () => resolve(window.google.maps);

    const script = document.createElement("script");
    script.src =
      `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(GOOGLE_MAPS_KEY)}` +
      `&callback=${cbName}&libraries=geometry&loading=async&v=weekly`;
    script.async = true;
    script.onerror = () => {
      loadPromise = null;
      reject(new Error("gagal memuat Google Maps"));
    };
    document.head.appendChild(script);
  });
  return loadPromise;
}

/** Gaya gelap ringkas untuk Google Maps agar cocok dengan tema aplikasi. */
export const GOOGLE_DARK_STYLE: google.maps.MapTypeStyle[] = [
  { elementType: "geometry", stylers: [{ color: "#1b252b" }] },
  { elementType: "labels.text.stroke", stylers: [{ color: "#0c1114" }] },
  { elementType: "labels.text.fill", stylers: [{ color: "#83959d" }] },
  { featureType: "road", elementType: "geometry", stylers: [{ color: "#2a363d" }] },
  { featureType: "road", elementType: "geometry.stroke", stylers: [{ color: "#1b252b" }] },
  { featureType: "road.highway", elementType: "geometry", stylers: [{ color: "#3a4a52" }] },
  { featureType: "road.highway", elementType: "geometry.stroke", stylers: [{ color: "#20292f" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#0e161b" }] },
  { featureType: "poi", elementType: "labels", stylers: [{ visibility: "off" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
  { featureType: "poi.park", elementType: "geometry", stylers: [{ color: "#17241f" }] },
  { featureType: "administrative", elementType: "geometry", stylers: [{ color: "#3a4a52" }] },
];
