/*
 * Feedback from learners, and the owner's inbox.
 *   openFeedback()        – the form (stars, kind, message, optional public review)
 *   renderFeedbackInbox() – #/feedback, visible to the site owner only (OWNER_EMAIL)
 *   supportCardHtml()     – the gentle monthly Support card on Today
 */
import { renderAiPanel } from './ai-panel.js';
import { renderAccessPanel } from './access-panel.js';
import { state, saveSettings } from './state.js';
import { $, $$, escapeHtml, toast, formatDate } from './ui.js';
import { supportCardState } from './nav-items.js';

const KINDS = [
  ['praise', 'bi-emoji-smile', 'Praise'],
  ['idea', 'bi-lightbulb', 'Idea'],
  ['bug', 'bi-bug', 'Something broke'],
  ['content', 'bi-exclamation-diamond', 'Wrong content'],
];
const EXAMS = [
  ['step1', 'USMLE Step 1'],
  ['step2', 'USMLE Step 2 CK'],
  ['step3', 'USMLE Step 3'],
  ['comlex', 'COMLEX'],
  ['plab', 'PLAB'],
  ['other', 'Medical student'],
];

let modal = null;

export function openFeedback(preset = {}) {
  const user = state.account?.user;
  if (!user) {
    toast('Sign in to send feedback.', 'info');
    return;
  }
  let el = $('#feedbackModal');
  if (!el) {
    el = document.createElement('div');
    el.className = 'modal fade';
    el.id = 'feedbackModal';
    el.tabIndex = -1;
    el.setAttribute('aria-labelledby', 'feedbackTitle');
    document.body.appendChild(el);
  }
  const exam = EXAMS.some(([k]) => k === state.settings.exam) ? state.settings.exam : 'step1';
  el.innerHTML = `<div class="modal-dialog modal-dialog-centered modal-fullscreen-sm-down"><form class="modal-content fb-modal" id="fbForm" novalidate>
    <div class="modal-header"><h2 class="modal-title h5" id="feedbackTitle"><i class="bi bi-chat-heart me-2"></i>Help improve SmartMedicineLM</h2>
      <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button></div>
    <div class="modal-body">
      <p class="small text-body-secondary mb-2">How is it going so far?</p>
      <div class="fb-stars" role="radiogroup" aria-label="Rating">${[1, 2, 3, 4, 5]
        .map((n) => `<button type="button" class="fb-star" role="radio" aria-checked="false" data-n="${n}" aria-label="${n} star${n > 1 ? 's' : ''}"><i class="bi bi-star-fill"></i></button>`)
        .join('')}<span class="fb-star-note small text-body-secondary ms-2" id="fbStarNote">Optional</span></div>
      <div class="fb-kinds mt-3" role="radiogroup" aria-label="Kind of feedback">${KINDS.map(
        ([k, icon, label]) => `<button type="button" class="fb-kind${(preset.kind || 'idea') === k ? ' on' : ''}" role="radio" aria-checked="${(preset.kind || 'idea') === k}" data-k="${k}"><i class="bi ${icon}"></i>${label}</button>`,
      ).join('')}</div>
      <label class="form-label small mt-3" for="fbMsg">Your feedback</label>
      <textarea class="form-control" id="fbMsg" rows="4" maxlength="2000" placeholder="What works well, what is confusing, what should we add?">${escapeHtml(preset.message || '')}</textarea>
      <div class="form-text d-flex justify-content-between"><span>Please don't include patient details.</span><span id="fbCount">0/2000</span></div>
      <div class="fb-public mt-3">
        <div class="form-check"><input class="form-check-input" type="checkbox" id="fbPublic"><label class="form-check-label small" for="fbPublic">You may show this as a public review on the home page <span class="text-body-secondary">(first name and exam only, after we read it)</span></label></div>
        <div class="row g-2 mt-1" id="fbPublicFields" hidden>
          <div class="col-12 col-sm-6"><input class="form-control form-control-sm" id="fbName" maxlength="24" placeholder="First name" value="${escapeHtml((user.name || '').split(' ')[0])}"></div>
          <div class="col-12 col-sm-6"><select class="form-select form-select-sm" id="fbExam">${EXAMS.map(([k, l]) => `<option value="${k}"${k === exam ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
        </div>
      </div>
      <div class="alert alert-danger py-2 small mt-3 mb-0" id="fbError" hidden></div>
    </div>
    <div class="modal-footer"><button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">Cancel</button>
      <button type="submit" class="btn btn-primary" id="fbSend"><i class="bi bi-send me-1"></i>Send feedback</button></div>
  </form></div>`;

  let rating = null;
  let kind = preset.kind || 'idea';
  const paintStars = (n) => $$('.fb-star', el).forEach((s) => s.classList.toggle('on', Number(s.dataset.n) <= n));
  $$('.fb-star', el).forEach((s) => {
    s.addEventListener('click', () => {
      rating = Number(s.dataset.n);
      paintStars(rating);
      $$('.fb-star', el).forEach((x) => x.setAttribute('aria-checked', String(x === s)));
      $('#fbStarNote').textContent = ['', 'Poor', 'Fair', 'Good', 'Very good', 'Excellent'][rating];
      if (rating >= 4 && kind === 'idea' && !$('#fbMsg').value) {
        kind = 'praise';
        $$('.fb-kind', el).forEach((b) => b.classList.toggle('on', b.dataset.k === kind));
      }
    });
    s.addEventListener('mouseenter', () => paintStars(Number(s.dataset.n)));
    s.addEventListener('mouseleave', () => paintStars(rating || 0));
  });
  $$('.fb-kind', el).forEach((b) =>
    b.addEventListener('click', () => {
      kind = b.dataset.k;
      $$('.fb-kind', el).forEach((x) => {
        x.classList.toggle('on', x === b);
        x.setAttribute('aria-checked', String(x === b));
      });
    }),
  );
  $('#fbMsg').addEventListener('input', (e) => ($('#fbCount').textContent = `${e.target.value.length}/2000`));
  $('#fbPublic').addEventListener('change', (e) => ($('#fbPublicFields').hidden = !e.target.checked));
  $('#fbForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#fbError');
    const publicOk = $('#fbPublic').checked;
    err.hidden = true;
    if (publicOk && !rating) {
      err.textContent = 'Add a star rating to show this as a review.';
      err.hidden = false;
      return;
    }
    const btn = $('#fbSend');
    btn.disabled = true;
    const payload = { kind, rating, message: $('#fbMsg').value, publicOk, displayName: $('#fbName').value, exam: $('#fbExam').value, page: document.body.dataset.view || '' };
    // Instant: thank them and close at once; the message is sent in the background. If it
    // fails, the form comes back with their words still in it and the reason shown.
    modal.hide();
    toast(publicOk ? 'Thank you! Your review will appear once it has been read.' : 'Thank you! Your feedback was sent.', 'success');
    try {
      const res = await fetch('/api/feedback', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || 'Could not send feedback.');
    } catch (ex) {
      err.textContent = `${ex.message || 'Could not send feedback.'} Your message is still here; try again.`;
      err.hidden = false;
      btn.disabled = false;
      modal.show();
    }
  });
  modal = bootstrap.Modal.getOrCreateInstance(el);
  modal.show();
  el.addEventListener('shown.bs.modal', () => $('#fbMsg')?.focus(), { once: true });
}

/* ---------------- owner inbox ---------------- */
let accountReady = false;
document.addEventListener('account:ready', () => {
  accountReady = true;
  if (document.body.dataset.view === 'feedback') renderFeedbackInbox();
});
let inboxFilter = 'new';

export async function renderFeedbackInbox() {
  const page = $('#feedbackPage');
  if (!state.account?.user?.owner) {
    // Opened straight from a link: wait for the account check before deciding.
    if (!accountReady) {
      page.innerHTML = '<div class="text-body-secondary small p-3"><span class="spinner-border spinner-border-sm me-2"></span>Checking your account…</div>';
      return;
    }
    page.innerHTML = `<div class="empty-block"><i class="bi bi-lock"></i><p class="mb-0">Only the site owner can see feedback. Set <code>OWNER_EMAIL</code> in Vercel to your account's email.</p></div>`;
    return;
  }
  page.innerHTML = `<div class="page-head"><div><h2 class="page-title">Owner dashboard</h2><p class="page-sub">How many people use SmartMedicineLM, and what they tell you. For visits, page views and countries, open <a href="https://vercel.com/dashboard" target="_blank" rel="noopener noreferrer">Vercel → your project → Analytics</a>.</p></div></div>
    <div class="stat-grid mb-4" id="ownerStats">${['Total accounts', 'New this week', 'Active this week', 'Active this month'].map((l) => `<div class="stat-tile"><b>…</b><small>${l}</small></div>`).join('')}</div>
    <div id="accessBox" class="mb-4"></div>
    <div id="aiBox" class="mb-4"></div>
    <div id="ownerActivity"></div>
    <div id="improveBox"></div>
    <h3 class="h5 mb-2">Feedback inbox</h3><p class="small text-body-secondary">Approve a review to show it on the home page; only reviews whose author allowed it can be approved.</p>
    <div class="fb-filters mb-3" role="tablist">${[
      ['new', 'New'],
      ['reviews', 'Reviews to approve'],
      ['public', 'On the home page'],
      ['done', 'Done'],
      ['all', 'All'],
    ]
      .map(([k, l]) => `<button class="btn btn-sm ${inboxFilter === k ? 'btn-primary' : 'btn-outline-secondary'}" data-f="${k}">${l}</button>`)
      .join('')}</div><div id="fbList"><div class="text-body-secondary small"><span class="spinner-border spinner-border-sm me-2"></span>Loading…</div></div>`;
  $$('[data-f]', page).forEach((b) =>
    b.addEventListener('click', () => {
      inboxFilter = b.dataset.f;
      $$('[data-f]', page).forEach((x) => {
        const active = x.dataset.f === inboxFilter;
        x.classList.toggle('btn-primary', active);
        x.classList.toggle('btn-outline-secondary', !active);
      });
      paintInbox();
    }),
  );
  loadOwnerStats();
  renderAccessPanel($('#accessBox'));
  renderAiPanel($('#aiBox'));
  loadImprovements();
  await reloadFeedbackItems();
}

let inboxItems = [];
async function reloadFeedbackItems() {
  try {
    const res = await fetch('/api/feedback', { cache: 'no-store' });
    const j = await res.json();
    if (!res.ok) throw new Error(j.error);
    inboxItems = j.items || [];
  } catch (ex) {
    const list = $('#fbList');
    if (list) list.innerHTML = `<div class="alert alert-warning small">${escapeHtml(ex.message || 'Could not load feedback.')}</div>`;
    return;
  }
  paintInbox();
}

function paintInbox() {
  const list = $('#fbList');
  if (!list) return;
  const shown = inboxItems.filter((i) =>
    inboxFilter === 'new' ? i.status === 'new' : inboxFilter === 'reviews' ? i.publicOk && !i.approved : inboxFilter === 'public' ? i.approved : inboxFilter === 'done' ? i.status === 'done' : true,
  );
  const kindLabel = Object.fromEntries(KINDS.map(([k, , l]) => [k, l]));
  list.innerHTML = shown.length
    ? shown
        .map(
          (i) => `<article class="fb-item${i.status === 'done' ? ' done' : ''}" data-id="${i.id}">
      <div class="fb-item-head"><span class="fb-tag k-${i.kind}">${escapeHtml(kindLabel[i.kind] || i.kind)}</span>${i.rating ? `<span class="fb-rating">${'★'.repeat(i.rating)}<span>${'★'.repeat(5 - i.rating)}</span></span>` : ''}
        ${i.publicOk ? `<span class="fb-tag ${i.approved ? 'pub' : 'ok'}">${i.approved ? 'On home page' : 'May be public'}</span>` : ''}<small class="ms-auto text-body-secondary">${escapeHtml(formatDate(new Date(i.createdAt).getTime()))}</small></div>
      <p class="fb-msg">${escapeHtml(i.message)}</p>
      <div class="fb-item-foot small text-body-secondary">${escapeHtml(i.email || 'deleted account')}${i.publicOk ? ` · shows as <b>${escapeHtml(i.displayName || '')}</b>` : ''}${i.page ? ` · from ${escapeHtml(i.page)}` : ''}</div>
      <div class="fb-actions">${i.publicOk ? `<button class="btn btn-sm ${i.approved ? 'btn-outline-secondary' : 'btn-success'}" data-a="${i.approved ? 'unapprove' : 'approve'}"><i class="bi ${i.approved ? 'bi-eye-slash' : 'bi-check2-circle'} me-1"></i>${i.approved ? 'Remove from home page' : 'Approve review'}</button>` : ''}
        <button class="btn btn-sm btn-outline-secondary" data-a="${i.status === 'done' ? 'reopen' : 'done'}">${i.status === 'done' ? 'Reopen' : 'Mark done'}</button>
        <button class="btn btn-sm btn-outline-danger" data-a="delete" aria-label="Delete"><i class="bi bi-trash"></i></button></div></article>`,
        )
        .join('')
    : `<div class="empty-block"><i class="bi bi-inbox"></i><p class="mb-0">Nothing here.</p></div>`;
  $$('#fbList [data-a]').forEach((b) =>
    b.addEventListener('click', async () => {
      const id = b.closest('[data-id]').dataset.id;
      const action = b.dataset.a;
      b.disabled = true;
      const res =
        action === 'delete'
          ? await fetch(`/api/feedback?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
          : await fetch('/api/feedback', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, action }) });
      if (!res.ok) toast((await res.json().catch(() => ({}))).error || 'Could not update.', 'danger');
      await reloadFeedbackItems();
    }),
  );
}

async function loadOwnerStats() {
  const box = $('#ownerStats');
  try {
    const res = await fetch('/api/stats', { cache: 'no-store' });
    const j = await res.json();
    if (!res.ok) throw new Error(j.error);
    const u = j.users;
    const f = j.feedback;
    const tiles = [
      [u.total, 'Total accounts', `${u.new30} new in 30 days`],
      [u.new7, 'New this week', 'sign-ups'],
      [u.active7, 'Active this week', 'signed in or studied'],
      [u.active30, 'Active this month', `${u.total ? Math.round((u.active30 / u.total) * 100) : 0}% of accounts`],
      [f.open, 'Open feedback', `${f.total} received in total`],
      [f.reviewsPending, 'Reviews to approve', `${f.public} on the home page`],
    ];
    if (box) box.innerHTML = tiles.map(([n, l, sub]) => `<div class="stat-tile"><b>${Number(n).toLocaleString()}</b><small>${l}</small><span>${sub}</span></div>`).join('');
    renderActivity(j.daily || [], j.learners || []);
  } catch (ex) {
    if (box) box.innerHTML = `<div class="alert alert-warning small mb-0">${escapeHtml(ex.message || 'Could not load stats.')}</div>`;
  }
}

/* Daily activity (last 14 days) and the learners list: counts only, never what anyone wrote. */
let learnerQuery = '';
function renderActivity(daily, learners) {
  const box = $('#ownerActivity');
  if (!box) return;
  const metrics = [
    ['active', 'Active learners'],
    ['answers', 'Answers given'],
    ['questions', 'Questions practised'],
    ['signups', 'Sign-ups'],
  ];
  const dayLabel = (d) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' });
  const strip = ([key, label]) => {
    const vals = daily.map((d) => Number(d[key]) || 0);
    const max = Math.max(1, ...vals);
    const total = vals.reduce((a, b) => a + b, 0);
    return `<div class="act-row"><div class="act-head"><b>${label}</b><span>${total.toLocaleString()} in 14 days · ${vals.at(-1) ?? 0} today</span></div>
      <div class="act-bars" role="img" aria-label="${label} per day for the last 14 days: ${vals.join(', ')}">${daily
        .map((d, i) => `<span class="act-bar${i === daily.length - 1 ? ' today' : ''}" style="--h:${Math.round((vals[i] / max) * 100)}%" title="${escapeHtml(dayLabel(d.day))}: ${vals[i]}"><i></i></span>`)
        .join('')}</div></div>`;
  };
  const ago = (iso) => {
    const m = (Date.now() - new Date(iso).getTime()) / 60000;
    if (m < 60) return 'just now';
    if (m < 1440) return `${Math.round(m / 60)} h ago`;
    const d = Math.round(m / 1440);
    return d === 1 ? 'yesterday' : `${d} days ago`;
  };
  const rows = () => {
    const q = learnerQuery.trim().toLowerCase();
    const list = learners.filter((l) => !q || `${l.email} ${l.name}`.toLowerCase().includes(q));
    return list.length
      ? list
          .map(
            (l) => `<tr><td><b class="d-block text-truncate">${escapeHtml(l.name || l.email.split('@')[0])}</b><small class="text-body-secondary text-truncate d-block">${escapeHtml(l.email)}</small></td>
          <td>${escapeHtml(formatDate(new Date(l.joined).getTime()))}</td><td>${ago(l.lastSeen)}</td>
          <td class="num">${l.chats}</td><td class="num">${l.questions}</td><td class="num">${l.cards}</td><td class="num">${l.documents}</td>
          <td>${l.improve ? '<i class="bi bi-check2 text-success" title="Opted in to Help improve"></i>' : ''}</td></tr>`,
          )
          .join('')
      : `<tr><td colspan="8" class="text-body-secondary small">No learners match.</td></tr>`;
  };
  box.innerHTML = `<h3 class="h5 mb-1">Activity</h3>
    <p class="small text-body-secondary">The last 14 days. Counts only: learners' chats, notes and documents stay private.</p>
    <div class="act-grid mb-2">${metrics.map(strip).join('')}</div>
    <div class="act-days small text-body-secondary mb-4"><span>${daily[0] ? escapeHtml(dayLabel(daily[0].day)) : ''}</span><span>Today</span></div>
    <div class="d-flex flex-wrap align-items-center gap-2 mb-2"><h3 class="h5 mb-0">Learners <span class="text-body-secondary fs-6">(${learners.length.toLocaleString()})</span></h3>
      <div class="search-wrap ms-auto" style="min-width:220px"><i class="bi bi-search"></i><input type="search" class="form-control form-control-sm" id="learnerSearch" placeholder="Search name or email" value="${escapeHtml(learnerQuery)}"></div></div>
    <div class="table-responsive learners-table mb-4"><table class="table table-sm align-middle mb-0">
      <thead><tr><th>Learner</th><th>Joined</th><th>Last active</th><th class="num">Chats</th><th class="num">Questions</th><th class="num">Cards</th><th class="num">Docs</th><th title="Opted in to Help improve"><i class="bi bi-graph-up-arrow"></i></th></tr></thead>
      <tbody id="learnerRows">${rows()}</tbody></table></div>`;
  $('#learnerSearch').addEventListener('input', (e) => {
    learnerQuery = e.target.value;
    $('#learnerRows').innerHTML = rows();
  });
}

/* Proposals from the Python improvement pipeline (tools/improve), waiting for the owner. */
async function loadImprovements() {
  const box = $('#improveBox');
  if (!box) return;
  let data;
  try {
    const res = await fetch('/api/improvements?status=pending', { cache: 'no-store' });
    data = await res.json();
    if (!res.ok) throw new Error(data.error);
  } catch (ex) {
    box.innerHTML = '';
    return;
  }
  const items = data.items || [];
  const run = data.lastRun;
  const list = (rows, fmt) => (rows?.length ? `<ul class="mb-0 ps-3">${rows.map((r) => `<li>${fmt(r)}</li>`).join('')}</ul>` : '<span class="text-body-secondary">None yet</span>');
  const pct = (x) => `${Math.round(x * 100)}%`;
  const runHtml = run
    ? `<div class="run-card mb-3">
        <div class="d-flex flex-wrap align-items-center gap-2 mb-2"><b><i class="bi bi-robot me-1"></i>Latest automatic analysis</b>
          <span class="small text-body-secondary">${escapeHtml(formatDate(new Date(run.at).getTime()))} · ${run.learners} opted-in learner${run.learners === 1 ? '' : 's'} · ${run.proposals} new proposal${run.proposals === 1 ? '' : 's'}</span>
          <a class="btn btn-sm btn-outline-secondary ms-auto" href="https://github.com/Joysilas389/SmartmedicineLM/actions/workflows/improve.yml" target="_blank" rel="noopener noreferrer"><i class="bi bi-play-circle me-1"></i>Run now</a></div>
        <div class="run-grid small">
          <div><b>Where learners got lost</b>${list(run.confusing, (c) => `${escapeHtml(c.topic)} <span class="text-body-secondary">(${c.lost} × lost)</span>`)}</div>
          <div><b>Reported errors</b>${list(run.reported, (c) => `${escapeHtml(c.topic)} <span class="text-body-secondary">(${c.count})</span>`)}</div>
          <div><b>Weakest subjects</b>${list(run.weakSubjects, (c) => `${escapeHtml(c.subject)} <span class="text-body-secondary">${pct(c.accuracy)} of ${c.attempts}</span>`)}</div>
          <div><b>Most asked</b>${list(run.topTopics, ([t, n]) => `${escapeHtml(t)} <span class="text-body-secondary">(${n})</span>`)}</div>
        </div></div>`
    : `<div class="run-card mb-3 small"><b><i class="bi bi-robot me-1"></i>Automatic analysis</b><p class="mb-2 text-body-secondary">Runs every Monday on GitHub once its secrets are set (see tools/improve/README.md). No run yet.</p>
        <a class="btn btn-sm btn-outline-secondary" href="https://github.com/Joysilas389/SmartmedicineLM/actions/workflows/improve.yml" target="_blank" rel="noopener noreferrer"><i class="bi bi-play-circle me-1"></i>Run now</a></div>`;
  box.innerHTML = `<h3 class="h5 mb-1">Improvements to review</h3>${runHtml}
    <p class="small text-body-secondary">Proposed by the improvement pipeline from ${Number(data.optedIn).toLocaleString()} learner${data.optedIn === 1 ? '' : 's'} who opted in. Approved corrections and teaching notes are checked by every answer on that topic. Edit the wording before approving if needed.</p>
    ${
      items.length
        ? items
            .map(
              (i) => `<article class="fb-item imp-item" data-id="${i.id}">
        <div class="fb-item-head"><span class="fb-tag ${i.kind === 'correction' ? 'k-bug' : 'k-idea'}">${i.kind === 'correction' ? 'Correction' : 'Teaching note'}</span>
          <input class="form-control form-control-sm imp-topic" value="${escapeHtml(i.topic)}" aria-label="Topic"><small class="text-body-secondary ms-auto text-nowrap">${i.evidence} signal${i.evidence === 1 ? '' : 's'}</small></div>
        <textarea class="form-control form-control-sm imp-text mt-2" rows="2" aria-label="Wording">${escapeHtml(i.text)}</textarea>
        ${i.detail?.examples?.length ? `<details class="small mt-2"><summary>Why this was proposed</summary><ul class="mb-0">${i.detail.examples.slice(0, 5).map((x) => `<li>${escapeHtml(String(x).slice(0, 300))}</li>`).join('')}</ul></details>` : ''}
        <div class="fb-actions"><button class="btn btn-sm btn-success" data-imp="approve"><i class="bi bi-check2-circle me-1"></i>Approve</button>
          <button class="btn btn-sm btn-outline-secondary" data-imp="reject">Reject</button></div></article>`,
            )
            .join('')
        : `<div class="empty-block mb-3"><i class="bi bi-check2-all"></i><p class="mb-0">Nothing waiting. The next automatic run will look for new proposals.</p></div>`
    }`;
  $$('#improveBox [data-imp]').forEach((b) =>
    b.addEventListener('click', async () => {
      const card = b.closest('[data-id]');
      const id = card.dataset.id;
      b.disabled = true;
      const send = (body) => fetch('/api/improvements', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, ...body }) });
      let res = await send({ text: $('.imp-text', card).value, topic: $('.imp-topic', card).value });
      if (res.ok) res = await send({ action: b.dataset.imp });
      if (!res.ok) toast((await res.json().catch(() => ({}))).error || 'Could not update.', 'danger');
      else {
        card.classList.add('leaving');
        setTimeout(loadImprovements, 250);
      }
    }),
  );
}

/* ---------------- monthly Support card (Today) ---------------- */
export function supportCardHtml({ active }) {
  const donate = state.modelInfo?.donate;
  const sc = state.settings.supportCard || {};
  const st = supportCardState({ donate, active, shownAt: sc.shownAt || 0, dismissedAt: sc.dismissedAt || 0 });
  if (!st.show) return '';
  if (st.markShown) saveSettings({ supportCard: { ...sc, shownAt: Date.now() } });
  return `<aside class="support-card" id="supportCard">
    <i class="bi bi-heart-fill support-card-heart" aria-hidden="true"></i>
    <div><b>Enjoying SmartMedicineLM?</b><p class="mb-2 small">It's free for every student. A small donation pays for the AI that writes your lessons and keeps it free. Mobile money or card.</p>
    <a class="btn btn-sm btn-primary" href="${escapeHtml(donate)}" target="_blank" rel="noopener noreferrer" id="supportCardGo"><i class="bi bi-heart me-1"></i>Support</a>
    <button class="btn btn-sm btn-link text-body-secondary" type="button" id="supportCardLater">Not now</button></div></aside>`;
}

export function wireSupportCard() {
  const card = $('#supportCard');
  if (!card) return;
  const dismiss = () => {
    saveSettings({ supportCard: { ...(state.settings.supportCard || {}), dismissedAt: Date.now() } });
    card.classList.add('leaving');
    setTimeout(() => card.remove(), 300);
  };
  $('#supportCardLater').addEventListener('click', dismiss);
  $('#supportCardGo').addEventListener('click', () => setTimeout(dismiss, 500));
}
