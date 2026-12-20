#!/usr/bin/env node
// Purpose: render the favicon and PWA icons from one SVG drawing.
// Status: active
// Last verified: 2026-12-20
// Usage: npm run icons
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";

const INK = "#141210";
const COPPER = "#e08a45";
const PAPER = "#f3eee6";

// Everything stays within 205px of the centre, the maskable safe zone.
const hearth = `
  <path d="M136 376V248a120 120 0 0 1 240 0v128" fill="none" stroke="${COPPER}" stroke-width="32" stroke-linecap="round"/>
  <path d="M120 376h272" stroke="${COPPER}" stroke-width="32" stroke-linecap="round"/>
  <path d="M258 194c10 38 58 62 58 112a60 60 0 0 1-120 0c0-28 16-48 34-60 0 16 6 28 18 36-10-32-6-62 10-88z" fill="${COPPER}"/>
  <path d="M256 290c6 18 26 28 26 48a26 26 0 0 1-52 0c0-20 18-30 26-48z" fill="${PAPER}"/>`;

const svg = (corner) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="${corner}" fill="${INK}"/>${hearth}\n</svg>\n`;

const out = (path) => fileURLToPath(new URL(`../public/${path}`, import.meta.url));

function png(name, size, corner) {
  const image = new Resvg(svg(corner), { fitTo: { mode: "width", value: size } }).render();
  writeFileSync(out(`icons/${name}`), image.asPng());
  console.log(`icons/${name} ${image.width}x${image.height}`);
}

mkdirSync(out("icons"), { recursive: true });
writeFileSync(out("favicon.svg"), svg(112));
png("icon-192.png", 192, 112);
png("icon-512.png", 512, 112);
// Maskable and Apple icons are full-bleed; the platform applies its own mask.
png("maskable-512.png", 512, 0);
png("apple-touch-icon.png", 180, 0);
