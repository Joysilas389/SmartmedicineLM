/*
 * Look-alike pairs (Flashcards page): two entities students confuse and the single feature
 * that separates them at the pivot point of a question. Generated for a topic, previewed,
 * then added to the deck as "Look-alike pair" cards (scheduled like every other card).
 */
import { db } from './store.js';
import { state } from './state.js';
import { escapeHtml, toast } from './ui.js';
import { addCards } from './flashcards.js';
import { generateJson, validatePairs, pairToCard, pairKey } from './ai-tasks.js';

let modal = null;

function ensureModal() {
  if (modal) return modal;
  const el = document.createElement('div');
  el.className = 'modal fade';
  el.id = 'pairsModal';
  el.tabIndex = -1;
  el.setAttribute('aria-labelledby', 'pairsTitle');
  el.innerHTML = `<div class="modal-dialog modal-dialog-scrollable"><div class="modal-content">
    <div class="modal-header"><h2 class="modal-title fs-5" id="pairsTitle"><i class="bi bi-intersect me-2"></i>Look-alike pairs</h2>
      <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button></div>
    <div class="modal-body">
      <p class="small text-body-secondary">Two conditions, organisms or drugs that questions use as distractors for each other, and the one feature that separates them.</p>
      <div class="row g-2 align-items-end mb-3">
        <div class="col-8"><label class="form-label small" for="pairsTopic">Topic</label><input class="form-control form-control-sm" id="pairsTopic" placeholder="e.g. fungal infections, glomerular disease"></div>
        <div class="col-4"><label class="form-label small" for="pairsCount">How many</label><select class="form-select form-select-sm" id="pairsCount"><option>3</option><option selected>5</option><option>8</option></select></div>
      </div>
      <button class="btn btn-primary btn-sm" id="pairsGo" type="button"><i class="bi bi-stars me-1"></i>Find look-alikes</button>
      <div id="pairsOut" class="mt-3"></div>
    </div>
    <div class="modal-footer"><button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">Close</button>
      <button type="button" class="btn btn-primary" id="pairsAdd" disabled><i class="bi bi-plus-lg me-1"></i>Add to my deck</button></div>
  </div></div>`;
  document.body.appendChild(el);
  modal = { el, instance: bootstrap.Modal.getOrCreateInstance(el), pairs: [], onAdded: null };
  el.querySelector('#pairsGo').addEventListener('click', generate);
  el.querySelector('#pairsTopic').addEventListener('keydown', (e) => e.key === 'Enter' && generate());
  el.querySelector('#pairsAdd').addEventListener('click', add);
  return modal;
}

/** Pairs already in the deck, so new ones are different. */
async function existingPairs() {
  return (await db.all('flashcards'))
    .filter((c) => c.type === 'Look-alike pair')
    .map((c) => c.q.match(/^(.+?) or (.+?)\?/))
    .filter(Boolean)
    .map((m) => `${m[1]} vs ${m[2]}`);
}

async function generate() {
  const el = modal.el;
  const topic = el.querySelector('#pairsTopic').value.trim();
  if (!topic) return el.querySelector('#pairsTopic').focus();
  const out = el.querySelector('#pairsOut');
  const go = el.querySelector('#pairsGo');
  go.disabled = true;
  el.querySelector('#pairsAdd').disabled = true;
  out.innerHTML = '<p class="small text-body-secondary"><span class="spinner-border spinner-border-sm me-2"></span>Finding the pairs examiners use…</p>';
  try {
    const obj = await generateJson('pairs', { topic, count: Number(el.querySelector('#pairsCount').value), exam: state.settings.exam || 'step1', avoid: await existingPairs() }, { accessCode: state.settings.accessCode });
    modal.pairs = validatePairs(obj);
    modal.topic = topic;
    if (!modal.pairs.length) throw new Error('No usable pairs came back. Try a broader topic.');
    out.innerHTML = `<div class="pairs-list">${modal.pairs
      .map(
        (p, i) => `<label class="pair-card"><input class="form-check-input" type="checkbox" data-pair="${i}" checked>
          <span><span class="pair-names"><b>${escapeHtml(p.a)}</b><i>vs</i><b>${escapeHtml(p.b)}</b></span>
          ${p.pivot ? `<span class="pair-pivot"><i class="bi bi-signpost-split me-1"></i>${escapeHtml(p.pivot)}</span>` : ''}
          <span class="pair-cols"><span><b>${escapeHtml(p.a)}</b>${escapeHtml(p.aFeature)}</span><span><b>${escapeHtml(p.b)}</b>${escapeHtml(p.bFeature)}</span></span>
          ${p.mechanism ? `<span class="pair-why"><b>Why:</b> ${escapeHtml(p.mechanism)}</span>` : ''}${p.also ? `<span class="pair-why"><b>Also:</b> ${escapeHtml(p.also)}</span>` : ''}</span></label>`,
      )
      .join('')}</div>`;
    el.querySelector('#pairsAdd').disabled = false;
  } catch (err) {
    out.innerHTML = `<div class="msg-error small">${escapeHtml(err.message)}</div>`;
  } finally {
    go.disabled = false;
  }
}

async function add() {
  const picked = [...modal.el.querySelectorAll('[data-pair]:checked')].map((i) => modal.pairs[Number(i.dataset.pair)]);
  if (!picked.length) return toast('Tick at least one pair.', 'warning');
  const n = await addCards(picked.map(pairToCard), { topic: modal.topic, source: 'pairs' });
  toast(n ? `${n} look-alike card${n === 1 ? '' : 's'} added.` : 'Those pairs are already in your deck.', n ? 'success' : 'info');
  modal.instance.hide();
  modal.onAdded?.();
}

export function openPairs({ topic = '', onAdded = null } = {}) {
  const m = ensureModal();
  m.onAdded = onAdded;
  m.el.querySelector('#pairsTopic').value = topic;
  m.el.querySelector('#pairsOut').innerHTML = '';
  m.el.querySelector('#pairsAdd').disabled = true;
  m.instance.show();
}

export { pairKey };
