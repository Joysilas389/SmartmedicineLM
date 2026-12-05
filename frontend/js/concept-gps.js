/*
 * Concept GPS: the learner's whole syllabus as a map. Each system is a region, each concept a
 * dot coloured by mastery, with lines for "builds on". Weak foundations that other weak topics
 * depend on are marked as cracks. Tap a dot to see what it builds on and unlocks (across all
 * systems) and to start a 3-minute lesson or a quick quiz.
 */
import { $, $$, escapeHtml } from './ui.js';
import { graph, records } from './knowledge-store.js';
import { mastery, status, STATUS_LABEL, bottlenecks } from './learner-model.js';
import { SYSTEMS } from './graph-seed.js';
import { layoutRegions, summarise, GPS } from './gps-layout.js';

const statusOf = (id) => status(records.get(id));

export function renderGps(host, { system = '' } = {}) {
  const systems = system ? [system] : SYSTEMS;
  const concepts = graph.all().filter((c) => systems.includes(c.system));
  const regions = layoutRegions(concepts, systems);
  const s = summarise(concepts, statusOf);
  const cracks = bottlenecks(graph, records, 8).filter((b) => systems.includes(b.concept.system));
  const crackIds = new Set(cracks.map((b) => b.concept.id));

  host.innerHTML = `
    <div class="gps-summary">
      <div class="gps-ring" style="--p:${s.total ? (s.mapped / s.total) * 100 : 0}"><b>${s.mapped}</b><small>of ${s.total}</small></div>
      <div class="min-w-0"><b>${s.mapped ? `${s.pctStrong}% of what you've studied is solid` : 'Your map is still blank'}</b>
        <p>${s.mapped ? `${s.strong} strong · ${s.moderate} shaky · ${s.review + s.critical} weak · ${s.unrated} not studied yet.` : 'Every lesson, question and flashcard lights up a concept. Start anywhere: tap a dot.'}</p></div>
    </div>
    ${cracks.length ? `<button type="button" class="gps-crack-banner" data-gps="${cracks[0].concept.id}"><i class="bi bi-exclamation-octagon"></i><span><b>${cracks.length} crack${cracks.length === 1 ? '' : 's'} in your foundations.</b> The biggest: ${escapeHtml(cracks[0].concept.name)}, under ${cracks[0].blocks.length} weak topic${cracks[0].blocks.length === 1 ? '' : 's'}. Tap to fix it.</span></button>` : ''}
    <div class="gps-grid">${regions.map((r) => regionHtml(r, crackIds)).join('')}</div>
    <aside class="gps-sheet" hidden role="dialog" aria-modal="false" aria-labelledby="gpsTitle"></aside>`;

  host.addEventListener('click', (e) => {
    const n = e.target.closest('[data-gps]');
    if (n) return select(host, n.dataset.gps, crackIds);
    if (e.target.closest('[data-gps-close]')) return clear(host);
  });
  host.addEventListener('keydown', (e) => {
    const n = e.target.closest('[data-gps]');
    if (n && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      select(host, n.dataset.gps, crackIds);
    }
    if (e.key === 'Escape') clear(host);
  });
}

function regionHtml(r, crackIds) {
  const at = new Map(r.nodes.map((n) => [n.id, n]));
  const st = summarise(r.nodes.map((n) => ({ id: n.id })), statusOf);
  return `<section class="gps-region"><header><b>${escapeHtml(r.system)}</b><small>${st.mapped ? `${st.pctStrong}% solid · ` : ''}${r.nodes.length} concepts</small></header>
    <svg viewBox="0 0 ${r.w} ${r.h}" width="${r.w}" height="${r.h}" role="group" aria-label="${escapeHtml(r.system)} concepts">
      ${r.links.map((l) => `<line class="gps-link" data-from="${l.from}" data-to="${l.to}" x1="${at.get(l.from).x}" y1="${at.get(l.from).y}" x2="${at.get(l.to).x}" y2="${at.get(l.to).y}"/>`).join('')}
      ${r.nodes
        .map((n) => {
          const k = statusOf(n.id);
          return `<g class="gps-node st-${k}${crackIds.has(n.id) ? ' crack' : ''}" data-gps="${n.id}" tabindex="0" role="button" aria-label="${escapeHtml(n.name)}: ${STATUS_LABEL[k]}">
            <title>${escapeHtml(n.name)} · ${STATUS_LABEL[k]}</title>
            ${crackIds.has(n.id) ? `<circle class="gps-crack-ring" cx="${n.x}" cy="${n.y}" r="${GPS.r + 5}"/>` : ''}
            <circle cx="${n.x}" cy="${n.y}" r="${GPS.r}"/></g>`;
        })
        .join('')}
    </svg></section>`;
}

function clear(host) {
  host.classList.remove('gps-focus');
  $$('.gps-node, .gps-link', host).forEach((el) => el.classList.remove('on', 'pre', 'dep'));
  const sheet = $('.gps-sheet', host);
  if (sheet) sheet.hidden = true;
}

function select(host, id, crackIds) {
  const c = graph.get(id);
  if (!c) return;
  clear(host);
  host.classList.add('gps-focus');
  const pre = c.prereqs.map((p) => graph.get(p)).filter(Boolean);
  const dep = graph.dependents(id);
  const mark = (ids, cls) => ids.forEach((x) => $$(`[data-gps="${x}"]`, host).forEach((el) => el.classList.add(cls)));
  mark([id], 'on');
  mark(pre.map((p) => p.id), 'pre');
  mark(dep.map((d) => d.id), 'dep');
  $$('.gps-link', host).forEach((l) => {
    if (l.dataset.to === id || l.dataset.from === id) l.classList.add('on');
  });
  const k = statusOf(id);
  const m = mastery(records.get(id));
  const dot = (x) => `<span class="gps-chip"><i class="dot st-${statusOf(x.id)}"></i>${escapeHtml(x.name)}</span>`;
  const sheet = $('.gps-sheet', host);
  sheet.innerHTML = `<div class="gps-sheet-h"><span class="xs-grip" aria-hidden="true"></span><i class="dot st-${k}"></i><b id="gpsTitle">${escapeHtml(c.name)}</b><button type="button" class="btn-close" data-gps-close aria-label="Close"></button></div>
    <p class="small text-body-secondary mb-2">${escapeHtml(c.system)} · ${m == null ? 'Not studied yet' : `${Math.round(m * 100)}% · ${STATUS_LABEL[k]}`}${crackIds.has(id) ? ' · <b class="text-danger">a crack under other weak topics</b>' : ''}</p>
    ${pre.length ? `<div class="gps-rel"><small>Builds on</small><div>${pre.slice(0, 6).map(dot).join('')}</div></div>` : ''}
    ${dep.length ? `<div class="gps-rel"><small>Unlocks ${dep.length}</small><div>${dep.slice(0, 6).map(dot).join('')}${dep.length > 6 ? `<span class="gps-chip">+${dep.length - 6}</span>` : ''}</div></div>` : ''}
    <div class="d-flex flex-wrap gap-2 mt-2">
      <button type="button" class="btn btn-sm btn-primary" data-gps-act="lesson"><i class="bi bi-lightning-charge me-1"></i>3-minute lesson</button>
      <a class="btn btn-sm btn-outline-primary" href="#/questions?concept=${encodeURIComponent(c.name)}&count=3"><i class="bi bi-ui-checks me-1"></i>Quick quiz</a>
      <a class="btn btn-sm btn-light" href="#/knowledge/${c.id}">Open</a>
    </div>`;
  sheet.hidden = false;
  sheet.querySelector('[data-gps-act="lesson"]').addEventListener('click', async () => {
    const { composeAndSend } = await import('./chat.js');
    composeAndSend(`Teach me ${c.name} in about 3 minutes: the core idea from first principles, one clinical picture, and one exam trap. Keep it short, then give me one quick recall question.`);
  });
}
