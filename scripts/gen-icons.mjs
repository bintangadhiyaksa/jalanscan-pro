// Membuat ikon PNG untuk PWA dari SVG sumber.
// iOS "Tambah ke Layar Utama" menuntut apple-touch-icon PNG, bukan SVG.
// Jalankan: node scripts/gen-icons.mjs
import sharp from "sharp";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pub = join(root, "public");
const svg = readFileSync(join(pub, "icon.svg"));
const maskable = readFileSync(join(pub, "icon-maskable.svg"));

const jobs = [
  { src: svg, size: 180, out: "apple-touch-icon.png" },
  { src: svg, size: 192, out: "icon-192.png" },
  { src: svg, size: 512, out: "icon-512.png" },
  { src: maskable, size: 512, out: "icon-maskable-512.png" },
];

for (const j of jobs) {
  await sharp(j.src, { density: 384 })
    .resize(j.size, j.size)
    .png()
    .toFile(join(pub, j.out));
  console.log("tulis", j.out, `${j.size}px`);
}
console.log("selesai.");
