/*
 * Ultra-fast 100% client-side Anki (.apkg / .colpkg / .txt / .tsv) importer for SmartMedicineLM.
 *
 * Speed design:
 *  - Zero server upload: reads the file directly from disk in the browser (no network latency,
 *    no 4.5 MB serverless limit — even huge AnKing decks unzip locally in milliseconds).
 *  - Uses the browser's native C++ DecompressionStream('deflate-raw') to unzip only the SQLite
 *    collection database (skips extracting thousands of unused media files during card parsing!).
 *  - Uses WebAssembly SQLite (sql.js, lazy-loaded & cached offline) + optional zstd (fzstd) for
 *    Anki 2.1.50+ `collection.anki21b` exports.
 *  - Writes imported cards into IndexedDB in non-blocking 500-card chunks with live progress.
 */
import { loadSqlJs, loadFzstd } from './lazy-lib.js';
import { db } from './store.js';
import { uid } from './ui.js';

const ZIP_EOCD_SIG = 0x06054b50;
const ZIP_CD_SIG = 0x02014b50;
const ZIP_LFH_SIG = 0x04034b50;

/**
 * Parses the ZIP Central Directory without decompressing any entries (O(entries), < 10 ms even on 500 MB .apkg).
 * @param {ArrayBuffer | Uint8Array} input
 * @returns {Map<string, { name: string, method: number, compSize: number, uncompSize: number, localOffset: number }>}
 */
export function readZipDirectory(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Locate End of Central Directory (EOCD) scanning backward from end (max comment = 65535)
  const minPos = Math.max(0, bytes.length - 65557);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= minPos; i--) {
    if (view.getUint32(i, true) === ZIP_EOCD_SIG) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('This file is not a valid .apkg (ZIP) archive.');

  const cdSize = view.getUint32(eocd + 12, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  const dec = new TextDecoder('utf-8');
  const entries = new Map();

  let pos = cdOffset;
  const end = Math.min(bytes.length, cdOffset + cdSize);
  while (pos + 46 <= end && view.getUint32(pos, true) === ZIP_CD_SIG) {
    const method = view.getUint16(pos + 10, true);
    const compSize = view.getUint32(pos + 20, true);
    const uncompSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);
    const name = dec.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    entries.set(name, { name, method, compSize, uncompSize, localOffset });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** Extracts a single entry from a ZIP archive using native DecompressionStream('deflate-raw'). */
export async function extractZipEntry(input, entry) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const off = entry.localOffset;
  if (off + 30 > bytes.length || view.getUint32(off, true) !== ZIP_LFH_SIG) {
    throw new Error(`Corrupt ZIP entry: ${entry.name}`);
  }
  const nameLen = view.getUint16(off + 26, true);
  const extraLen = view.getUint16(off + 28, true);
  const dataStart = off + 30 + nameLen + extraLen;
  const raw = bytes.subarray(dataStart, dataStart + entry.compSize);

  if (entry.method === 0) return raw.slice(); // STORE (uncompressed)
  if (entry.method === 8) {
    if (typeof DecompressionStream !== 'undefined') {
      const ds = new DecompressionStream('deflate-raw');
      const writer = ds.writable.getWriter();
      writer.write(raw);
      writer.close();
      const buf = await new Response(ds.readable).arrayBuffer();
      return new Uint8Array(buf);
    }
    throw new Error('Your browser does not support native ZIP decompression (DecompressionStream). Please update your browser.');
  }
  throw new Error(`Unsupported ZIP compression method (${entry.method}) in ${entry.name}.`);
}

const ENTITY_MAP = {
  '&nbsp;': ' ',
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&mdash;': '—',
  '&ndash;': '–',
  '&rarr;': '→',
  '&larr;': '←',
  '&uarr;': '↑',
  '&darr;': '↓',
  '&plusmn;': '±',
  '&mu;': 'μ',
  '&alpha;': 'α',
  '&beta;': 'β',
  '&gamma;': 'γ',
  '&delta;': 'δ',
};

/** Converts Anki HTML field content into clean, readable plain text while preserving structure. */
export function cleanAnkiHtml(html) {
  if (!html) return '';
  let s = String(html);
  // Strip style/script blocks and [sound:...] tags
  s = s.replace(/<(style|script)[^>]*>[\s\S]*?<\/\1>/gi, '');
  s = s.replace(/\[sound:[^\]]+\]/gi, '');
  // Preserve alt text from images if meaningful, otherwise remove broken <img> tags
  s = s.replace(/<img[^>]*alt=["']([^"']+)["'][^>]*>/gi, '[$1]');
  s = s.replace(/<img[^>]*>/gi, '');
  // Convert structural breaks to newlines/bullets
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<\/(p|div|tr|h[1-6]|blockquote)>/gi, '\n');
  s = s.replace(/<li[^>]*>/gi, '\n• ');
  s = s.replace(/<\/li>/gi, '');
  s = s.replace(/<td[^>]*>/gi, ' · ');
  // Strip remaining HTML tags
  s = s.replace(/<[^>]+>/g, '');
  // Decode named & numeric HTML entities
  s = s.replace(/&[a-z]+;|&#\d+;|&#x[0-9a-f]+;/gi, (m) => {
    const low = m.toLowerCase();
    if (ENTITY_MAP[low]) return ENTITY_MAP[low];
    if (low.startsWith('&#x')) {
      const code = parseInt(low.slice(3, -1), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    if (low.startsWith('&#')) {
      const code = parseInt(low.slice(2, -1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return m;
  });
  // Normalize whitespace & blank lines
  return s
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

const CLOZE_RE = /\{\{c(\d+)::([\s\S]*?)(?:::([\s\S]*?))?\}\}/g;

/**
 * Renders an Anki Cloze template for a specific card ordinal (`ord` is 0-indexed: ord=0 → c1).
 * Returns `{ q, a, clozeAnswers, isCloze }`.
 */
export function renderClozeCard(rawText, ord = 0, extraText = '') {
  const targetNum = ord + 1;
  const clozeAnswers = [];
  let hasCloze = false;

  const frontRaw = String(rawText || '').replace(CLOZE_RE, (_, numStr, ans, hint) => {
    hasCloze = true;
    const n = Number(numStr);
    if (n === targetNum) {
      const cleanAns = cleanAnkiHtml(ans);
      if (cleanAns) clozeAnswers.push(cleanAns);
      const cleanHint = hint ? cleanAnkiHtml(hint) : '';
      return cleanHint ? `[${cleanHint}]` : '[...]';
    }
    return ans;
  });

  if (!hasCloze) return null;

  const q = cleanAnkiHtml(frontRaw);
  const fullRevealed = cleanAnkiHtml(String(rawText || '').replace(CLOZE_RE, (_, _n, ans) => ans));
  const extra = cleanAnkiHtml(extraText);
  const answerHead = clozeAnswers.length ? clozeAnswers.join(' · ') : fullRevealed;
  const a = [answerHead, extra ? `\n${extra}` : ''].join('').trim();

  return {
    q,
    a: a || fullRevealed,
    extra,
    clozeAnswers,
    fullRevealed,
    isCloze: true,
  };
}

/**
 * Parses a plain-text Anki export (`.txt` / `.tsv`, tab or semicolon separated).
 * Supports `#separator:`, `#deck:`, `#tags` headers and Cloze syntax automatically!
 */
export function parseAnkiTextExport(text, fileName = 'Anki Deck') {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  let sep = '\t';
  let defaultDeck = fileName.replace(/\.(txt|tsv|csv)$/i, '').trim() || 'Anki Deck';
  const cards = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      const sepMatch = line.match(/^#separator:\s*(tab|semicolon|comma|space|.)/i);
      if (sepMatch) {
        const v = sepMatch[1].toLowerCase();
        sep = v === 'tab' ? '\t' : v === 'semicolon' ? ';' : v === 'comma' ? ',' : v === 'space' ? ' ' : sepMatch[1];
      }
      const deckMatch = line.match(/^#deck:\s*(.+)$/i);
      if (deckMatch) defaultDeck = deckMatch[1].trim();
      continue;
    }
    const cols = rawLine.split(sep);
    if (cols.length < 2 && !CLOZE_RE.test(cols[0])) continue;
    CLOZE_RE.lastIndex = 0;

    const first = cols[0] || '';
    const second = cols[1] || '';
    const tags = cols[2] ? cols[2].trim().split(/\s+/).filter(Boolean) : [];

    // Check if cloze note
    const clozeNums = new Set();
    for (const m of first.matchAll(CLOZE_RE)) clozeNums.add(Number(m[1]));
    if (clozeNums.size) {
      for (const n of [...clozeNums].sort((a, b) => a - b)) {
        const rendered = renderClozeCard(first, n - 1, second);
        if (rendered?.q && rendered?.a) {
          cards.push({
            q: rendered.q,
            a: rendered.a,
            extra: rendered.extra,
            deck: defaultDeck,
            type: 'cloze',
            tags,
          });
        }
      }
    } else {
      const q = cleanAnkiHtml(first);
      const a = cleanAnkiHtml(second);
      if (q && a) {
        cards.push({ q, a, extra: '', deck: defaultDeck, type: 'basic', tags });
      }
    }
  }

  const decks = summarizeDecks(cards);
  return { cards, decks, format: 'text' };
}

function summarizeDecks(cards) {
  const map = new Map();
  for (const c of cards) {
    const name = c.deck || 'Anki Deck';
    map.set(name, (map.get(name) || 0) + 1);
  }
  return [...map.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

const NUMERIC_ID_RE = /^\s*(?:\d{6,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\s*$/i;
const isIdField = (raw) => NUMERIC_ID_RE.test(cleanAnkiHtml(raw));

/**
 * Extracts cards & subdecks from an already-opened sql.js `Database` instance.
 * Supports both classic Anki 2.0/2.1 (`col.decks` JSON) and Anki 2.1.50+ (`decks` table),
 * plus note types (like JAnki/AnKing) where field 0 is a numeric Note ID and field 1+ holds Cloze text.
 */
function formatAnkiOptionsHtml(html = '') {
  const items = [...String(html || '').matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)].map((m) => cleanAnkiHtml(m[1])).filter(Boolean);
  if (items.length >= 2) {
    const letters = 'ABCDEFGHIJ';
    return items.map((txt, i) => `${letters[i] || i + 1}. ${txt}`).join('\n');
  }
  return cleanAnkiHtml(html);
}

const META_FIELDS = new Set(['key', 'id', 'note id', 'noteid', 'topic', 'kind', 'kindid', 'images', 'frontimages', 'tags', 'sort']);

export function extractCardsFromAnkiDb(sqlDb, fallbackDeckName = 'Anki Deck') {
  // 1. Read deck map (did -> deck name) and model field map (mid -> [lowercase field names])
  const deckMap = new Map();
  const modelFields = new Map();
  try {
    const res = sqlDb.exec('SELECT decks, models FROM col LIMIT 1');
    if (res[0]?.values?.[0]?.[0]) {
      const parsed = JSON.parse(res[0].values[0][0]);
      for (const [id, info] of Object.entries(parsed || {})) {
        if (info?.name) deckMap.set(String(id), String(info.name));
      }
    }
    if (res[0]?.values?.[0]?.[1]) {
      const parsedModels = JSON.parse(res[0].values[0][1]);
      for (const [id, info] of Object.entries(parsedModels || {})) {
        if (Array.isArray(info?.flds)) {
          modelFields.set(String(id), info.flds.map((f) => String(f?.name || '').trim().toLowerCase()));
        }
      }
    }
  } catch {
    // Anki 2.1.50+ schema may store decks in a dedicated `decks` table
  }
  if (!deckMap.size) {
    try {
      const res = sqlDb.exec('SELECT id, name FROM decks');
      for (const [id, name] of res[0]?.values || []) {
        deckMap.set(String(id), String(name || '').replace(/\x1f/g, '::'));
      }
    } catch {
      // Fallback deck name will be used
    }
  }

  // 2. Read all notes into a fast Map (nid -> { mid, fields, tags })
  const noteMap = new Map();
  let notesRows = [];
  let hasMid = true;
  try {
    const notesRes = sqlDb.exec('SELECT id, mid, flds, tags FROM notes');
    notesRows = notesRes[0]?.values || [];
    if (notesRows.length && notesRows[0].length < 4) hasMid = false;
  } catch {
    hasMid = false;
    const notesRes = sqlDb.exec('SELECT id, flds, tags FROM notes');
    notesRows = notesRes[0]?.values || [];
  }
  for (const row of notesRows) {
    const [id, mid, flds, tags] = hasMid ? row : [row[0], null, row[1], row[2]];
    noteMap.set(String(id), {
      mid: mid != null ? String(mid) : null,
      fields: String(flds || '').split('\x1f'),
      tags: String(tags || '').trim().split(/\s+/).filter(Boolean),
    });
  }

  // 3. Read cards joined to notes + decks
  const cardsRes = sqlDb.exec('SELECT nid, did, ord, ivl, reps, lapses FROM cards');
  const cards = [];
  const seenNoteOrd = new Set();

  for (const [nid, did, ordRaw, ivl, reps, lapses] of cardsRes[0]?.values || []) {
    const note = noteMap.get(String(nid));
    if (!note) continue;
    const ord = Number(ordRaw) || 0;
    const dedupKey = `${nid}:${ord}`;
    if (seenNoteOrd.has(dedupKey)) continue;
    seenNoteOrd.add(dedupKey);

    let deckName = deckMap.get(String(did)) || fallbackDeckName;
    if (deckName === 'Default' && fallbackDeckName && fallbackDeckName !== 'Default') {
      deckName = fallbackDeckName;
    }

    const fields = note.fields;
    const fNames = note.mid ? modelFields.get(note.mid) : null;
    const byName = fNames && fNames.length === fields.length
      ? Object.fromEntries(fNames.map((nm, idx) => [nm, fields[idx] || '']))
      : null;

    // Collect any embedded <img src="..."> filenames referenced by this note so tables & diagrams stay intact
    const mediaNames = [];
    for (const rawF of fields) {
      for (const m of String(rawF || '').matchAll(/<img[^>]+src=["']([^"']+)["']/gi)) {
        const fname = m[1].trim();
        if (fname && !/^https?:|^data:/i.test(fname) && !mediaNames.includes(fname)) mediaNames.push(fname);
      }
    }

    let q = '';
    let a = '';
    let extra = '';
    let why = '';
    let type = 'basic';

    // Model-aware mapping for structured Anki note types (e.g. AnaesPrim Card/Past Question/Read/Cloze, AnKing)
    if (byName && (byName.stem !== undefined || byName.front !== undefined || (byName.title !== undefined && byName.body !== undefined))) {
      if (byName.stem !== undefined && (byName.explain !== undefined || byName.options !== undefined)) {
        // Past Question / MCQ note type
        const stemTxt = cleanAnkiHtml(byName.stem);
        const optTxt = formatAnkiOptionsHtml(byName.options || '');
        const expTxt = cleanAnkiHtml(byName.explain || byName.answered || '');
        const papersTxt = cleanAnkiHtml(byName.papers || '');
        const srcTxt = cleanAnkiHtml(byName.source || '');
        q = [stemTxt, optTxt].filter(Boolean).join('\n\n');
        a = [expTxt, papersTxt ? `Exam record: ${papersTxt}` : '', srcTxt ? `Source: ${srcTxt}` : ''].filter(Boolean).join('\n\n');
        why = cleanAnkiHtml(byName.why || '');
        type = 'mcq';
      } else if (byName.title !== undefined && byName.body !== undefined) {
        // Read-first / Lesson note type
        const titleTxt = cleanAnkiHtml(byName.title);
        const topicTxt = cleanAnkiHtml(byName.topic || '');
        const bodyTxt = cleanAnkiHtml(byName.body);
        const checkTxt = cleanAnkiHtml(byName.check || '');
        const srcTxt = cleanAnkiHtml(byName.source || '');
        q = topicTxt && topicTxt.toLowerCase() !== titleTxt.toLowerCase() ? `Read first (${topicTxt}): ${titleTxt}` : `Read first: ${titleTxt}`;
        a = [bodyTxt, checkTxt ? `Check yourself: ${checkTxt}` : '', srcTxt ? `Source: ${srcTxt}` : ''].filter(Boolean).join('\n\n');
        type = 'read';
      } else if (byName.front !== undefined) {
        // Structured Front/Back/Why/Bedside card
        q = cleanAnkiHtml(byName.front);
        const backTxt = cleanAnkiHtml(byName.back || '');
        const bedsideTxt = cleanAnkiHtml(byName.bedside || '');
        const noteTxt = cleanAnkiHtml(byName.note || '');
        const srcTxt = cleanAnkiHtml(byName.source || '');
        why = cleanAnkiHtml(byName.why || '');
        const baseAns = backTxt || (mediaNames.length ? 'Inspect the high-resolution figure/table below (tap image to enlarge).' : '');
        a = [baseAns, bedsideTxt ? `Bedside: ${bedsideTxt}` : '', noteTxt, srcTxt ? `Source: ${srcTxt}` : ''].filter(Boolean).join('\n\n');
        type = 'basic';
      }
    }

    // Fallback / Cloze extraction (handles AnKing, JAnki, AnaesPrim Cloze, and classic Basic/Reversed decks)
    if (!q || !a) {
      const clozeIdx = fields.findIndex((f) => {
        CLOZE_RE.lastIndex = 0;
        return CLOZE_RE.test(f || '');
      });

      if (clozeIdx >= 0) {
        const clozeField = fields[clozeIdx] || '';
        const otherExtras = fields
          .map((f, idx) => ({ f, idx, name: fNames?.[idx] || '' }))
          .filter(({ f, idx, name }) => idx !== clozeIdx && !isIdField(f) && !META_FIELDS.has(name) && name !== 'why')
          .map(({ f, name }) => {
            const c = cleanAnkiHtml(f);
            return c && name === 'source' ? `Source: ${c}` : c;
          })
          .filter(Boolean);
        if (byName?.why) why = cleanAnkiHtml(byName.why);
        const combinedExtra = otherExtras.join('\n\n');
        CLOZE_RE.lastIndex = 0;
        const cloze = renderClozeCard(clozeField, ord, combinedExtra);
        if (cloze) {
          q = cloze.q;
          a = cloze.a;
          extra = cloze.extra;
          type = 'cloze';
        }
      } else {
        const contentFields = fields.filter((f, idx) => cleanAnkiHtml(f) && !isIdField(f) && !META_FIELDS.has(fNames?.[idx] || ''));
        const f0 = contentFields[0] || fields[0] || '';
        const f1 = contentFields[1] || fields[1] || '';
        const extraFields = contentFields.slice(2).map(cleanAnkiHtml).filter(Boolean);
        const isReversed = ord === 1 && contentFields.length >= 2;
        q = cleanAnkiHtml(isReversed ? f1 : f0);
        a = cleanAnkiHtml(isReversed ? f0 : f1);
        extra = extraFields.join('\n\n');
        if (extra) a = `${a}\n\n${extra}`.trim();
      }
    }

    if (!q || !a) continue;

    cards.push({
      q,
      a,
      extra,
      why,
      deck: deckName,
      type,
      tags: note.tags,
      mediaNames,
      ankiIvl: Math.max(0, Number(ivl) || 0),
      ankiReps: Math.max(0, Number(reps) || 0),
      ankiLapses: Math.max(0, Number(lapses) || 0),
    });
  }

  return { cards, decks: summarizeDecks(cards), format: 'apkg' };
}

function guessImageMime(name) {
  const low = String(name || '').toLowerCase();
  if (low.endsWith('.png')) return 'image/png';
  if (low.endsWith('.webp')) return 'image/webp';
  if (low.endsWith('.gif')) return 'image/gif';
  if (low.endsWith('.svg')) return 'image/svg+xml';
  return 'image/jpeg';
}

/**
 * Parses any Anki file (`.apkg`, `.colpkg`, `.txt`, `.tsv`) 100% locally in the browser.
 * @param {File} file
 * @param {(msg: string) => void} [onStatus]
 */
export async function parseAnkiFile(file, onStatus = () => {}) {
  const t0 = performance.now();
  const name = file?.name || 'Anki Deck';
  const fallbackDeck = name.replace(/\.(apkg|colpkg|txt|tsv|csv)$/i, '').trim() || 'Anki Deck';

  if (/\.(txt|tsv|csv)$/i.test(name)) {
    onStatus('Reading text deck locally…');
    const text = await file.text();
    const res = parseAnkiTextExport(text, fallbackDeck);
    return { ...res, elapsedMs: Math.round(performance.now() - t0), fileName: name };
  }

  onStatus('Reading .apkg archive locally (zero upload)…');
  const buf = await file.arrayBuffer();
  const entries = readZipDirectory(buf);

  // Prefer collection.anki21 > collection.anki21b (zstd) > collection.anki2
  let dbEntry = entries.get('collection.anki21') || entries.get('collection.anki21b') || entries.get('collection.anki2');
  if (!dbEntry) {
    for (const [k, v] of entries) {
      if (/collection\.anki21b?$|collection\.anki2$/i.test(k)) {
        dbEntry = v;
        break;
      }
    }
  }
  if (!dbEntry) {
    throw new Error('Could not find an Anki collection database inside this .apkg file.');
  }

  onStatus(`Unzipping ${dbEntry.name}…`);
  let dbBytes = await extractZipEntry(buf, dbEntry);

  // Handle Anki 2.1.50+ zstd-compressed SQLite (`collection.anki21b`)
  if (dbEntry.name.endsWith('.anki21b') || (dbBytes[0] === 0x28 && dbBytes[1] === 0xb5 && dbBytes[2] === 0x2f && dbBytes[3] === 0xfd)) {
    onStatus('Decompressing Anki 2.1.50+ (zstd) database…');
    const fzstd = await loadFzstd();
    dbBytes = fzstd.decompress(dbBytes);
  }

  // Parse optional Anki `media` manifest (maps numeric zip entry -> image filename)
  const mediaRevMap = new Map();
  const mediaEntry = entries.get('media');
  if (mediaEntry) {
    try {
      const mBytes = await extractZipEntry(buf, mediaEntry);
      const mText = new TextDecoder('utf-8').decode(mBytes);
      if (mText.trim().startsWith('{')) {
        const parsed = JSON.parse(mText);
        for (const [zipKey, fname] of Object.entries(parsed || {})) {
          if (fname && entries.has(zipKey)) mediaRevMap.set(String(fname), zipKey);
        }
      }
    } catch {
      // Modern protobuf media manifest or absent media — cards still import cleanly
    }
  }

  onStatus('Opening SQLite database in WebAssembly…');
  const SQL = await loadSqlJs();
  const sqlDb = new SQL.Database(dbBytes);
  try {
    onStatus('Extracting cards, clozes & subdecks…');
    const res = extractCardsFromAnkiDb(sqlDb, fallbackDeck);
    return {
      ...res,
      elapsedMs: Math.round(performance.now() - t0),
      fileName: name,
      mediaContext: mediaRevMap.size ? { buf, entries, mediaRevMap } : null,
    };
  } finally {
    sqlDb.close();
  }
}

/**
 * Writes selected parsed Anki cards (and any referenced high-res images/tables) into IndexedDB
 * in fast, non-blocking 500-card chunks. Deduplicates against existing flashcards in O(1).
 */
export async function importAnkiCards(cards, { selectedDecks = null, preserveProgress = false, mediaContext = null, onProgress = () => {} } = {}) {
  const now = Date.now();
  const DAY_MS = 86_400_000;
  const allow = selectedDecks ? new Set(selectedDecks) : null;
  const filtered = allow ? cards.filter((c) => allow.has(c.deck)) : cards;

  // Extract unique referenced images/tables once into local IndexedDB `files` store
  const savedMediaIds = new Map();
  if (mediaContext?.mediaRevMap?.size) {
    const needed = new Set();
    for (const c of filtered) for (const fn of c.mediaNames || []) if (mediaContext.mediaRevMap.has(fn)) needed.add(fn);
    let mDone = 0;
    for (const fname of needed) {
      const zipKey = mediaContext.mediaRevMap.get(fname);
      const entry = mediaContext.entries.get(zipKey);
      if (!entry) continue;
      try {
        const bytes = await extractZipEntry(mediaContext.buf, entry);
        const mime = guessImageMime(fname);
        const mediaId = uid('amedia');
        await db.put('files', { id: mediaId, blob: new Blob([bytes], { type: mime }), mime, name: fname });
        savedMediaIds.set(fname, mediaId);
      } catch {
        // Skip corrupt media entry without failing card import
      }
      mDone++;
      if (mDone % 25 === 0) {
        onProgress(mDone, needed.size, 'images');
        await new Promise((r) => setTimeout(r, 0));
      }
    }
  }

  const existing = new Set(
    (await db.all('flashcards')).map((c) => `${String(c.deck || '').toLowerCase()}::${String(c.q || '').trim().toLowerCase()}`),
  );

  const toAdd = [];
  let skipped = 0;
  for (const c of filtered) {
    const key = `${String(c.deck || '').toLowerCase()}::${c.q.trim().toLowerCase()}`;
    if (existing.has(key)) {
      skipped++;
      continue;
    }
    existing.add(key);
    const ivl = preserveProgress ? Math.max(0, Number(c.ankiIvl) || 0) : 0;
    const mediaIds = (c.mediaNames || []).map((fn) => savedMediaIds.get(fn)).filter(Boolean);
    toAdd.push({
      id: uid('anki'),
      q: c.q,
      a: c.a,
      extra: c.extra || '',
      why: c.why || '',
      whyCheck: c.why ? 'Explain WHY this happens from first principles before flipping.' : '',
      type: c.type || 'basic',
      tags: Array.isArray(c.tags) ? c.tags.slice(0, 12) : [],
      mediaId: mediaIds[0] || null,
      mediaIds: mediaIds.length ? mediaIds : undefined,
      deck: c.deck || 'Anki Deck',
      category: 'anki',
      topic: c.deck || 'Anki Deck',
      conceptId: null,
      source: 'anki',
      chatId: null,
      createdAt: now,
      due: ivl > 0 ? now + ivl * DAY_MS : now,
      interval: ivl,
      state: ivl > 0 ? 'review' : 'new',
      reps: preserveProgress ? Number(c.ankiReps) || 0 : 0,
      lapses: preserveProgress ? Number(c.ankiLapses) || 0 : 0,
      successes: preserveProgress ? Number(c.ankiReps) || 0 : 0,
      failures: preserveProgress ? Number(c.ankiLapses) || 0 : 0,
    });
  }

  const CHUNK = 500;
  for (let i = 0; i < toAdd.length; i += CHUNK) {
    const slice = toAdd.slice(i, i + CHUNK);
    await db.putMany('flashcards', slice);
    onProgress(Math.min(toAdd.length, i + slice.length), toAdd.length, 'cards');
    if (i + CHUNK < toAdd.length) await new Promise((r) => setTimeout(r, 0));
  }

  return { added: toAdd.length, skipped, imagesSaved: savedMediaIds.size, firstDeck: toAdd[0]?.deck || filtered[0]?.deck || null };
}
