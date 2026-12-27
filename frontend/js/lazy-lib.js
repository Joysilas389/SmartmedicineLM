/*
 * On-demand loaders for large optional CDN libraries (Mermaid ~2.7 MB, PDF.js ~315 KB).
 * Neither is needed to render the home page, chat shell, or flashcards, so loading them
 * only when a diagram or PDF is actually opened keeps initial page loads fast and light.
 * Once loaded, the Service Worker caches both in sm-cdn-v1 for offline use.
 */
const MERMAID_URL = 'https://cdn.jsdelivr.net/npm/mermaid@10.9.1/dist/mermaid.min.js';
const PDFJS_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
const PDFJS_WORKER = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
const PDFLIB_URL = 'https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js';
const SQLJS_BASE = 'https://cdn.jsdelivr.net/npm/sql.js@1.10.3/dist/';
const SQLJS_URL = `${SQLJS_BASE}sql-wasm.js`;
const FZSTD_URL = 'https://cdn.jsdelivr.net/npm/fzstd@0.1.1/umd/index.js';

const pending = new Map();

function loadScript(src) {
  if (typeof document === 'undefined') return Promise.resolve();
  if (pending.has(src)) return pending.get(src);
  const p = new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing?.dataset.loaded === '1') return resolve();
    const s = existing || document.createElement('script');
    s.src = src;
    s.async = true;
    s.addEventListener(
      'load',
      () => {
        s.dataset.loaded = '1';
        resolve();
      },
      { once: true },
    );
    s.addEventListener(
      'error',
      () => {
        pending.delete(src);
        s.remove();
        reject(new Error(`Could not load ${src}`));
      },
      { once: true },
    );
    if (!existing) document.head.appendChild(s);
  });
  pending.set(src, p);
  return p;
}

export async function loadMermaid() {
  if (typeof window === 'undefined') return null;
  if (window.mermaid) return window.mermaid;
  await loadScript(MERMAID_URL);
  return window.mermaid || null;
}

export async function loadPdfJs() {
  if (typeof window === 'undefined') return null;
  if (!window.pdfjsLib) await loadScript(PDFJS_URL);
  if (!window.pdfjsLib) throw new Error('The PDF engine did not load. Check your connection and reload.');
  if (!window.pdfjsLib.GlobalWorkerOptions.workerSrc) {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
  }
  return window.pdfjsLib;
}

export async function loadPdfLib() {
  if (typeof window === 'undefined') return null;
  if (!window.PDFLib) await loadScript(PDFLIB_URL);
  if (!window.PDFLib) throw new Error('The PDF export engine did not load. Check your connection and try again.');
  return window.PDFLib;
}

let sqlPromise = null;
export async function loadSqlJs() {
  if (typeof window === 'undefined') return null;
  if (sqlPromise) return sqlPromise;
  sqlPromise = (async () => {
    if (!window.initSqlJs) await loadScript(SQLJS_URL);
    if (!window.initSqlJs) throw new Error('The Anki SQLite engine did not load. Check your connection and try again.');
    return window.initSqlJs({ locateFile: (f) => `${SQLJS_BASE}${f}` });
  })().catch((err) => {
    sqlPromise = null;
    throw err;
  });
  return sqlPromise;
}

export async function loadFzstd() {
  if (typeof window === 'undefined') return null;
  if (!window.fzstd) await loadScript(FZSTD_URL);
  if (!window.fzstd) throw new Error('The Anki 2.1.50+ (zstd) decoder did not load. Check your connection and try again.');
  return window.fzstd;
}
