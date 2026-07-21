import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  // Ada beberapa lockfile di mesin ini; kunci akar workspace ke folder proyek
  // agar Next tidak menyimpulkan direktori induk yang keliru.
  turbopack: {
    root: path.resolve(__dirname),
  },
  // Penanda versi build (dibekukan saat build) agar bisa dipastikan dari HP
  // apakah situs sudah memuat versi terbaru. Di Vercel, SHA commit tersedia
  // lewat VERCEL_GIT_COMMIT_SHA; secara lokal jadi "local".
  env: {
    BUILD_TIME: new Date().toISOString(),
    BUILD_COMMIT: (process.env.VERCEL_GIT_COMMIT_SHA ?? "local").slice(0, 7),
  },
};

export default nextConfig;
