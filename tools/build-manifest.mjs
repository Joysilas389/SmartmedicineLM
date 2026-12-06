/*
 * Build step (Vercel runs it on every deploy): lists the app's own files with a content hash
 * into frontend/asset-manifest.json. The service worker downloads that exact set as one
 * version, serves it from the phone, and swaps to a new set only once it is complete.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../frontend/', import.meta.url));
const SKIP = new Set(['sw.js', 'asset-manifest.json']);
const SKIP_EXT = /\.(png|jpe?g|webp|gif|map)$/i; // big images load on demand, not up front

export function collect(dir = root) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...collect(p));
    else {
      const rel = relative(root, p).split(sep).join('/');
      if (SKIP.has(rel) || rel.startsWith('zz-') || (SKIP_EXT.test(rel) && !rel.startsWith('assets/icons/'))) continue;
      out.push(rel);
    }
  }
  return out.sort();
}

export function buildManifest(dir = root) {
  const files = collect(dir);
  const hashes = {};
  const h = createHash('sha256');
  for (const f of files) {
    const buf = readFileSync(join(dir, f));
    hashes[`/${f}`] = createHash('sha256').update(buf).digest('hex').slice(0, 16);
    h.update(f).update(buf);
  }
  if (hashes['/index.html']) hashes['/'] = hashes['/index.html'];
  return { version: h.digest('hex').slice(0, 16), files: ['/', ...files.map((f) => `/${f}`)], hashes };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const m = buildManifest();
  writeFileSync(join(root, 'asset-manifest.json'), JSON.stringify(m));
  console.log(`asset-manifest.json: version ${m.version}, ${m.files.length} files`);
}
