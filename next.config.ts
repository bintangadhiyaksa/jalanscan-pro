import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  // Ada beberapa lockfile di mesin ini; kunci akar workspace ke folder proyek
  // agar Next tidak menyimpulkan direktori induk yang keliru.
  turbopack: {
    root: path.resolve(__dirname),
  },
};

export default nextConfig;
