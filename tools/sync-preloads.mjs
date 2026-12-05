/*
 * Rewrites the <link rel="modulepreload"> list in frontend/index.html from the static import
 * graph of frontend/js/app.js, so every module needed at start is fetched in parallel.
 * Run after changing imports: node tools/sync-preloads.mjs (tests/fast-start.test.js checks it).
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const dir = new URL('../frontend/js/', import.meta.url);
const importRe = /(?:^|\n)\s*import\s[^'"]*?from\s+['"]\.\/([^'"]+)['"]|(?:^|\n)\s*import\s+['"]\.\/([^'"]+)['"]/g;
const graph = {};
for (const f of readdirSync(dir).filter((x) => x.endsWith('.js'))) graph[f] = [...readFileSync(new URL(f, dir), 'utf8').matchAll(importRe)].map((m) => m[1] || m[2]);
const order = ['app.js'];
for (let i = 0; i < order.length; i++) for (const g of graph[order[i]] || []) if (!order.includes(g)) order.push(g);
const file = new URL('../frontend/index.html', import.meta.url);
const html = readFileSync(file, 'utf8');
const block = order.map((f) => `  <link rel="modulepreload" href="js/${f}">\n`).join('');
const out = html.replace(/(  <link rel="modulepreload" href="js\/[^"]+">\n)+/, block);
writeFileSync(file, out);
console.log(`${order.length} modules preloaded; loaded on demand: ${Object.keys(graph).filter((f) => !order.includes(f)).join(', ')}`);
