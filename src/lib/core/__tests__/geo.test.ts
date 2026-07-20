import { describe, it, expect } from "vitest";
import {
  bearing,
  createTrack,
  deadReckon,
  fixQuality,
  formatStationing,
  haversine,
  parseStationing,
  project,
  pushPoint,
  toGeoJsonRoute,
} from "../geo";

const semarang = { latitude: -6.9932, longitude: 110.4203 };
const kendal = { latitude: -6.9214, longitude: 110.2027 };

describe("jarak dan haluan", () => {
  it("nol untuk titik yang sama", () => {
    expect(haversine(semarang, semarang)).toBeCloseTo(0, 9);
  });

  it("cocok dengan jarak Semarang–Kendal yang diketahui", () => {
    // Jarak garis lurus sekitar 25 km.
    const d = haversine(semarang, kendal);
    expect(d).toBeGreaterThan(24000);
    expect(d).toBeLessThan(27000);
  });

  it("simetris", () => {
    expect(haversine(semarang, kendal)).toBeCloseTo(haversine(kendal, semarang), 6);
  });

  it("satu derajat lintang kira-kira 111 km", () => {
    const d = haversine({ latitude: 0, longitude: 0 }, { latitude: 1, longitude: 0 });
    expect(d).toBeGreaterThan(110000);
    expect(d).toBeLessThan(112000);
  });

  it("haluan ke utara adalah nol derajat", () => {
    expect(bearing({ latitude: 0, longitude: 0 }, { latitude: 1, longitude: 0 })).toBeCloseTo(0, 6);
  });

  it("haluan ke timur adalah sembilan puluh derajat", () => {
    expect(bearing({ latitude: 0, longitude: 0 }, { latitude: 0, longitude: 1 })).toBeCloseTo(90, 6);
  });

  it("selalu berada di rentang nol sampai 360", () => {
    const b = bearing(semarang, kendal);
    expect(b).toBeGreaterThanOrEqual(0);
    expect(b).toBeLessThan(360);
  });
});

describe("proyeksi titik", () => {
  it("memindahkan titik sejauh jarak yang diminta", () => {
    const p = project(semarang, 90, 1000);
    expect(haversine(semarang, p)).toBeCloseTo(1000, 1);
  });

  it("mempertahankan haluan yang diminta", () => {
    const p = project(semarang, 135, 500);
    expect(bearing(semarang, p)).toBeCloseTo(135, 2);
  });

  it("bujur hasil tetap di rentang yang sah", () => {
    const p = project({ latitude: 0, longitude: 179.99 }, 90, 5000);
    expect(p.longitude).toBeGreaterThanOrEqual(-180);
    expect(p.longitude).toBeLessThanOrEqual(180);
  });
});

describe("pengumpulan jejak", () => {
  it("titik pertama berjarak nol", () => {
    const t = createTrack();
    const p = pushPoint(t, { ...semarang, timestamp: 1000 }, 60);
    expect(p?.distanceM).toBe(0);
  });

  it("menjumlahkan jarak antar-titik", () => {
    const t = createTrack();
    pushPoint(t, { ...semarang, timestamp: 0 }, 60);
    const b = project(semarang, 90, 100);
    pushPoint(t, { ...b, timestamp: 6000 }, 60);
    const c = project(b, 90, 100);
    pushPoint(t, { ...c, timestamp: 12000 }, 60);

    expect(t.totalDistanceM).toBeCloseTo(200, 0);
    expect(t.points).toHaveLength(3);
  });

  it("menolak lompatan posisi yang mustahil", () => {
    const t = createTrack();
    pushPoint(t, { ...semarang, timestamp: 0 }, 60);

    // Pantulan sinyal melempar posisi 5 km dalam satu detik.
    const lompat = project(semarang, 0, 5000);
    const hasil = pushPoint(t, { ...lompat, timestamp: 1000 }, 60);

    expect(hasil).toBeNull();
    expect(t.points).toHaveLength(1);
    expect(t.totalDistanceM).toBe(0);
  });

  it("menerima perpindahan cepat yang masih masuk akal", () => {
    const t = createTrack();
    pushPoint(t, { ...semarang, timestamp: 0 }, 100);
    const maju = project(semarang, 0, 28); // ~100 km/jam selama satu detik
    expect(pushPoint(t, { ...maju, timestamp: 1000 }, 100)).not.toBeNull();
  });

  it("menandai titik yang bukan hasil GNSS", () => {
    const t = createTrack();
    const p = pushPoint(t, { ...semarang, timestamp: 0 }, 60, false);
    expect(p?.fixed).toBe(false);
  });
});

describe("stationing", () => {
  it("menuliskan meter sebagai kilometer plus sisa", () => {
    expect(formatStationing(3412)).toBe("3+412");
    expect(formatStationing(0)).toBe("0+000");
    expect(formatStationing(999)).toBe("0+999");
    expect(formatStationing(1000)).toBe("1+000");
    expect(formatStationing(12045)).toBe("12+045");
  });

  it("menaikkan kilometer saat pembulatan mencapai seribu", () => {
    expect(formatStationing(999.7)).toBe("1+000");
  });

  it("menjepit jarak negatif", () => {
    expect(formatStationing(-50)).toBe("0+000");
  });

  it("menerima awalan", () => {
    expect(formatStationing(3412, "STA ")).toBe("STA 3+412");
  });

  it("dapat dibaca kembali", () => {
    expect(parseStationing("3+412")).toBe(3412);
    expect(parseStationing("STA 12+045")).toBe(12045);
    expect(parseStationing("  7 + 003 ")).toBe(7003);
    expect(parseStationing("bukan stationing")).toBeNull();
    expect(parseStationing("3+4123")).toBeNull();
  });
});

describe("mutu penentuan posisi", () => {
  it("memetakan ketidakpastian ke tingkatan", () => {
    expect(fixQuality(3)).toBe("baik");
    expect(fixQuality(10)).toBe("cukup");
    expect(fixQuality(40)).toBe("buruk");
    expect(fixQuality(undefined)).toBe("hilang");
    expect(fixQuality(NaN)).toBe("hilang");
  });
});

describe("dead reckoning", () => {
  it("meneruskan posisi memakai haluan dan kecepatan terakhir", () => {
    const last = { ...semarang, distanceM: 500, speedKmh: 60, fixed: true, timestamp: 1000 };
    const next = deadReckon(last, 90, 60, 2);

    expect(next.distanceM).toBeCloseTo(500 + (60 / 3.6) * 2, 6);
    expect(haversine(last, next)).toBeCloseTo((60 / 3.6) * 2, 1);
  });

  it("selalu menandai hasilnya bukan GNSS", () => {
    const last = { ...semarang, distanceM: 0, speedKmh: 60, fixed: true, timestamp: 0 };
    expect(deadReckon(last, 0, 60, 1).fixed).toBe(false);
  });
});

describe("ekspor GeoJSON", () => {
  it("membangun satu ruas per segmen dengan sifatnya", () => {
    const points = Array.from({ length: 21 }, (_, i) => ({
      ...project(semarang, 90, i * 10),
      distanceM: i * 10,
      speedKmh: 60,
      fixed: true,
    }));

    const fc = toGeoJsonRoute(points, [
      { startM: 0, endM: 100, iri: 3.2, condition: "baik", meanSpeedKmh: 60 },
      { startM: 100, endM: 200, iri: 9.4, condition: "rusak_ringan", meanSpeedKmh: 58 },
    ]) as {
      type: string;
      features: Array<{
        properties: Record<string, unknown>;
        geometry: { coordinates: number[][] };
      }>;
    };

    expect(fc.type).toBe("FeatureCollection");
    expect(fc.features).toHaveLength(2);
    expect(fc.features[0].properties.sta_awal).toBe("0+000");
    expect(fc.features[0].properties.iri_m_per_km).toBe(3.2);
    expect(fc.features[1].properties.kondisi).toBe("rusak_ringan");
    expect(fc.features[0].geometry.coordinates.length).toBeGreaterThan(1);
  });
});
