/** Renders the iPhone launch images: `npx tsx scripts/splash.ts`. */
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { SPLASH_SCHEMES, SPLASH_SIZES, splashPath } from "../src/lib/splash-screens";
import { PAGE_COLOR, STATUS_BAR_COLOR } from "../src/lib/theme-color";

const PUBLIC = path.join(__dirname, "../public");
const ICON_PT = 88; // same size as the launch screen in public/sw.js

async function main() {
  mkdirSync(path.join(PUBLIC, "icons/splash"), { recursive: true });
  const svg = readFileSync(path.join(PUBLIC, "icons/icon.svg"));
  for (const [w, h, ratio] of SPLASH_SIZES) {
    const icon = await sharp(svg).resize(ICON_PT * ratio).png().toBuffer();
    for (const scheme of SPLASH_SCHEMES) {
      const background = Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${w * ratio}" height="${h * ratio}">
          <linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="${STATUS_BAR_COLOR[scheme]}"/>
            <stop offset="0.6" stop-color="${PAGE_COLOR[scheme]}"/>
          </linearGradient>
          <rect width="100%" height="100%" fill="url(#g)"/>
        </svg>`,
      );
      await sharp(background)
        .composite([{ input: icon, gravity: "centre" }])
        .png({ compressionLevel: 9 })
        .toFile(path.join(PUBLIC, splashPath(w, h, ratio, scheme)));
    }
  }
}

void main();
