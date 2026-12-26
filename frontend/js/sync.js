/*
 * Cross-device sync for signed-in users. Local-first: IndexedDB stays the source the UI
 * reads; this module pushes the outbox and pulls other devices' changes with a cursor.
 */
import { db } from './store.js';
import { state, saveSettings } from './state.js';
import { readStudy, writeStudy, mergeStudy, stableJson, addsToRemote, clearStudy, deviceStudyId } from './study-sync.js';

const LOCAL_ONLY_SETTINGS = ['accessCode', 'sidebarCollapsed'];
const BATCH_BYTES = 2_500_000;
const BATCH_ITEMS = 800;
const IDLE_POLL_MS = 5 * 60 * 1000;
const VISIBILITY_COOLDOWN_MS = 5 * 60 * 1000;
const KEEPALIVE_MAX_BYTES = 55_000;
const GZIP_MIN_BYTES = 1024;

export const sync = { status: 'idle', lastSync: null, error: null, pending: 0 };
let running = null;
let applyingRemote = false;
let timer = null;

const emit = () => document.dispatchEvent(new CustomEvent('sync:status'));
const meta = async (id, fallback = null) => (await db.get('meta', id))?.value ?? fallback;
const setMeta = (id, value) => db.put('meta', { id, value });

function syncableSettings() {
  const s = { ...state.settings };
  for (const k of LOCAL_ONLY_SETTINGS) delete s[k];
  return s;
}

/** Strips fields that are device-specific or too heavy to sync. */
function forSync(store, rec) {
  const { _u, ...data } = rec;
  if (store === 'messages' && data.imageData) delete data.imageData; // full-size images stay local
  if (store === 'boards' && data.thumb) delete data.thumb; // regenerated locally on save
  return data;
}

async function encodePayload(jsonStr) {
  const headers = { 'content-type': 'application/json' };
  if (typeof CompressionStream === 'undefined' || jsonStr.length < GZIP_MIN_BYTES) {
    return { headers, body: jsonStr };
  }
  try {
    const raw = new TextEncoder().encode(jsonStr);
    const cs = new CompressionStream('gzip');
    const w = cs.writable.getWriter();
    w.write(raw);
    w.close();
    const buf = new Uint8Array(await new Response(cs.readable).arrayBuffer());
    if (buf.byteLength < raw.byteLength) {
      return { headers: { ...headers, 'content-encoding': 'gzip' }, body: buf };
    }
  } catch { /* fall back to plain JSON */ }
  return { headers, body: jsonStr };
}

async function buildBatch(entries, { maxBytes = BATCH_BYTES, maxItems = BATCH_ITEMS } = {}) {
  const toRead = new Map();
  for (const e of entries) {
    if (e.store === 'settings' || e.store === 'study' || e.deleted) continue;
    if (!toRead.has(e.store)) toRead.set(e.store, []);
    toRead.get(e.store).push(e.id);
  }
  const fetched = new Map();
  await Promise.all(
    [...toRead.entries()].map(async ([store, ids]) => {
      const unique = [...new Set(ids)];
      const recs = await db.getMany(store, unique);
      const map = new Map();
      unique.forEach((id, i) => map.set(id, recs[i]));
      fetched.set(store, map);
    }),
  );

  const changes = [];
  const sent = [];
  let bytes = 0;
  for (const e of entries) {
    let change;
    if (e.store === 'study') change = { store: 'study', id: e.id, data: readStudy(), updatedAt: e.at };
    else if (e.store === 'settings') change = { store: 'settings', id: 'settings', data: syncableSettings(), updatedAt: e.at };
    else if (e.deleted) change = { store: e.store, id: e.id, deleted: true, updatedAt: e.at };
    else {
      const rec = fetched.get(e.store)?.get(e.id);
      change = rec ? { store: e.store, id: e.id, data: forSync(e.store, rec), updatedAt: rec._u || e.at } : { store: e.store, id: e.id, deleted: true, updatedAt: e.at };
    }
    const size = JSON.stringify(change).length;
    if (size > 950_000) {
      sent.push(e); // too large to sync (e.g. a huge board background); acknowledge and skip
      continue;
    }
    if (changes.length && (bytes + size > maxBytes || changes.length >= maxItems)) break;
    if (!changes.length && size > maxBytes) break;
    changes.push(change);
    sent.push(e);
    bytes += size;
  }
  return { changes, sent };
}

async function applyChanges(changes) {
  const byStore = new Map();
  const touched = new Set();
  let applied = 0;
  for (const c of changes) {
    if (c.store === 'study') {
      // Each device keeps its own copy of the progress; any remote copy (including this device's
      // earlier cloud copy after a sign-out/sign-in) is merged in without overwriting.
      if (c.deleted || !c.data) continue;
      const mine = readStudy();
      const merged = mergeStudy(mine, c.data);
      if (stableJson(merged) !== stableJson(mergeStudy({}, mine))) {
        writeStudy(merged);
        touched.add('study');
        applied++;
      }
      continue;
    }
    if (c.store === 'settings') {
      const localAt = await meta('settingsAt', 0);
      if (!c.deleted && c.updatedAt > localAt && c.data) {
        applyingRemote = true;
        try {
          const keep = Object.fromEntries(LOCAL_ONLY_SETTINGS.map((k) => [k, state.settings[k]]));
          saveSettings({ ...c.data, ...keep });
        } finally {
          applyingRemote = false;
        }
        await setMeta('settingsAt', c.updatedAt);
        touched.add('settings');
        applied++;
      }
      continue;
    }
    if (!byStore.has(c.store)) byStore.set(c.store, []);
    byStore.get(c.store).push(c);
  }
  for (const [store, list] of byStore) {
    const n = await db.applyRemote(store, list);
    if (n > 0) {
      applied += n;
      touched.add(store);
    }
  }
  return { applied, touched };
}

/** One full sync round: push everything queued, pull everything new. */
export function syncNow() {
  if (!state.account?.user) return Promise.resolve(false);
  if (running) return running;
  running = (async () => {
    sync.status = 'syncing';
    emit();
    let applied = 0;
    const appliedStores = new Set();
    try {
      let cursor = await meta('cursor', 0);
      for (let round = 0; round < 200; round++) {
        const outbox = (await db.all('outbox')).sort((a, b) => a.at - b.at);
        const { changes, sent } = await buildBatch(outbox);
        // expect: the account this device's data belongs to; the server refuses a mismatch.
        const payload = JSON.stringify({ cursor, changes, expect: state.account.user.id });
        const { headers, body } = await encodePayload(payload);
        const res = await fetch('/api/sync', {
          method: 'POST',
          headers,
          body,
        });
        if (res.status === 409) throw new Error('Waiting for the account check'); // initAccount sorts it out
        if (res.status === 401) {
          state.account.user = null;
          document.dispatchEvent(new CustomEvent('account:signedout'));
          throw new Error('Signed out');
        }
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Sync failed (${res.status})`);
        const r = await res.json();
        const resApply = await applyChanges(r.changes || []);
        applied += resApply.applied;
        for (const s of resApply.touched) appliedStores.add(s);
        await db.ackOutbox(sent);
        cursor = r.cursor ?? cursor;
        await setMeta('cursor', cursor);
        if (!r.more && sent.length >= outbox.length) break;
      }
      sync.status = 'ok';
      sync.error = null;
      sync.lastSync = Date.now();
    } catch (err) {
      sync.status = navigator.onLine === false ? 'offline' : 'error';
      sync.error = err.message;
    } finally {
      sync.pending = await db.count('outbox');
      running = null;
      emit();
      if (applied) document.dispatchEvent(new CustomEvent('sync:applied', { detail: { stores: [...appliedStores] } }));
    }
    return sync.status === 'ok';
  })();
  return running;
}

/** Flushes pending outbox edits with keepalive when the tab is hidden or closing. */
async function flushOnHide() {
  if (!state.account?.user || running || navigator.onLine === false) return;
  try {
    const outbox = (await db.all('outbox')).sort((a, b) => a.at - b.at);
    if (!outbox.length) return;
    const cursor = await meta('cursor', 0);
    const { changes, sent } = await buildBatch(outbox, { maxBytes: KEEPALIVE_MAX_BYTES, maxItems: 100 });
    if (!changes.length) return;
    const payload = JSON.stringify({ cursor, changes, expect: state.account.user.id });
    const { headers, body } = await encodePayload(payload);
    const byteLen = typeof body === 'string' ? new TextEncoder().encode(body).byteLength : body.byteLength;
    if (byteLen > 60_000) return; // browser keepalive limit is 64 KB
    const res = await fetch('/api/sync', { method: 'POST', headers, body, keepalive: true });
    if (res.ok) {
      await db.ackOutbox(sent);
      // Do not advance the pull cursor here without applying r.changes; the next syncNow() will pull and apply any remote changes safely.
      sync.lastSync = Date.now();
      sync.pending = await db.count('outbox');
    }
  } catch { /* best-effort hide flush */ }
}

/** Starts automatic sync: on changes (debounced), every 5 minutes, on hide-flush, and when coming back online. */
/** Puts this device's study progress in the outbox. */
async function queueStudy() {
  const id = deviceStudyId();
  await db.put('outbox', { key: `study:${id}`, store: 'study', id, deleted: false, at: Date.now() });
}

export function startAutoSync() {
  if (timer) return;
  const soon = () => {
    clearTimeout(soon.t);
    soon.t = setTimeout(syncNow, 4000);
  };
  document.addEventListener('db:changed', soon);
  document.addEventListener('study:changed', async () => {
    if (!state.account?.user) return;
    await queueStudy();
    soon();
  });
  // Progress made before this device first synced goes up once (only if non-empty, so a fresh or
  // signed-out device never overwrites its saved cloud copy before pulling it down).
  meta('studySent', false).then(async (sent) => {
    if (sent || !state.account?.user) return;
    if (addsToRemote(readStudy(), {})) {
      await queueStudy();
      soon();
    }
    await setMeta('studySent', true);
  });
  document.addEventListener('settings:changed', async () => {
    if (applyingRemote || !state.account?.user) return;
    const at = Date.now();
    await setMeta('settingsAt', at);
    await db.put('outbox', { key: 'settings:settings', store: 'settings', id: 'settings', deleted: false, at });
    soon();
  });
  window.addEventListener('online', syncNow);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      clearTimeout(soon.t);
      flushOnHide();
      return;
    }
    if (document.visibilityState === 'visible') {
      if (sync.pending > 0 || !sync.lastSync || Date.now() - sync.lastSync >= VISIBILITY_COOLDOWN_MS) syncNow();
    }
  });
  timer = setInterval(() => document.visibilityState === 'visible' && syncNow(), IDLE_POLL_MS);
  syncNow();
}

/**
 * Called after sign-in. Makes sure this device's data belongs to this account:
 *   - data from another account is removed from the device first;
 *   - data created before signing in is added to the account if the learner agrees.
 */
const FILES_OWNER = 'sm.filesOwner';
const filesOwner = () => {
  try {
    return localStorage.getItem(FILES_OWNER);
  } catch {
    return null;
  }
};

export async function adoptDevice(user, askToMerge) {
  // PDFs kept on this device after signing out belong to whoever signed out. Anyone else signing
  // in starts without them; the same learner gets them back, so their PDFs open straight away.
  const keeper = filesOwner();
  if (keeper && keeper !== user.id) await db.clear('files');
  try {
    localStorage.setItem(FILES_OWNER, user.id);
  } catch { /* storage blocked */ }
  const owner = await meta('owner');
  if (owner === user.id) return;
  const hasData = await db.hasUserData();
  if (owner && owner !== user.id) {
    await db.wipe();
    clearStudy(); // someone else's progress never carries into this account
  } else if (hasData) {
    if (await askToMerge()) await db.queueAll();
    else {
      await db.wipe();
      clearStudy();
    }
  } else {
    await db.clear('outbox');
  }
  await setMeta('owner', user.id);
  await setMeta('cursor', 0);
  await setMeta('settingsAt', 0);
}

/** Signing out: account data leaves this device; the learner's own PDF files stay for their return. */
export async function forgetDevice({ keepFiles = true } = {}) {
  clearStudy(); // it is in the account and comes back on sign-in
  if (keepFiles) return db.wipeKeepingFiles();
  await db.wipe(); // account deleted: nothing of it stays on this device
  try {
    localStorage.removeItem(FILES_OWNER);
  } catch { /* storage blocked */ }
}
