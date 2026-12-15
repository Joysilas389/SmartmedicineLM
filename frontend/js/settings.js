/* Settings (spec §67) and the roadmap page for Phase 2 sections (spec §72). */
import { accountSectionHtml, accountAction } from './account.js';
import { refreshInstallButtons } from './install.js';
import { semanticStatus } from './embeddings.js';
import { dataSectionHtml, dataAction } from './data-ui.js';
import { EXAMS } from './exams.js';
import { LEVELS } from './levels.js';
import { formatUsd } from './cost.js';
import { renderAiPanel } from './ai-panel.js';

const ROTATIONS = [['none', 'No current rotation'], ['internal', 'Internal medicine'], ['surgery', 'Surgery'], ['pediatrics', 'Pediatrics'], ['obgyn', 'Obstetrics & gynecology'], ['psychiatry', 'Psychiatry'], ['emergency', 'Emergency medicine'], ['family', 'Family medicine'], ['neurology', 'Neurology']];
import { state, saveSettings, resetSettings, POLICY_TOGGLES, isOwnerView } from './state.js';
import { db } from './store.js';
import { $, escapeHtml, toast, confirmDialog } from './ui.js';
import { invalidateIndex } from './retrieval.js';

/** Night hours for "Night after 10 pm": 22:00 to 06:00 on this device's clock. */
export const isNightHour = (d = new Date()) => d.getHours() >= 22 || d.getHours() < 6;

export function applyTheme({ fade = false } = {}) {
  const t = state.settings.theme;
  const html = document.documentElement;
  if (fade && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    html.classList.add('theme-fade');
    clearTimeout(applyTheme.t);
    applyTheme.t = setTimeout(() => html.classList.remove('theme-fade'), 1500);
  }
  const night = t === 'night' || (t === 'night-auto' && isNightHour());
  const dark = night || t === 'dark' || ((t === 'auto' || t === 'night-auto') && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.setAttribute('data-bs-theme', dark ? 'dark' : 'light');
  document.documentElement.classList.toggle('night', night);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', night ? '#17120d' : dark ? '#16141f' : '#fbfbfd');
  const moon = document.getElementById('nightToggle');
  if (moon) {
    moon.setAttribute('aria-pressed', String(night));
    moon.title = night ? 'Leave night mode' : 'Night mode';
    moon.innerHTML = `<i class="bi ${night ? 'bi-sun' : 'bi-moon-stars'}"></i>`;
  }
}

/** The moon button in the top bar: night mode on, or back to the theme you had. */
export function toggleNight() {
  const s = state.settings;
  const night = document.documentElement.classList.contains('night');
  saveSettings(night ? { theme: s.themeBeforeNight && !s.themeBeforeNight.startsWith('night') ? s.themeBeforeNight : 'auto' } : { theme: 'night', themeBeforeNight: s.theme });
  applyTheme({ fade: true });
}
// "Night after 10 pm" switches by itself as the evening goes on.
if (typeof document !== 'undefined') setInterval(() => state.settings?.theme === 'night-auto' && applyTheme({ fade: true }), 5 * 60 * 1000);

const row = (id, label, hint, control) => `
  <div class="setting-row">
    <div><label for="${id}">${label}</label>${hint ? `<small>${hint}</small>` : ''}</div>
    ${control}
  </div>`;

const toggle = (id, checked) =>
  `<div class="form-check form-switch m-0"><input class="form-check-input" type="checkbox" role="switch" id="${id}" ${checked ? 'checked' : ''}></div>`;

const select = (id, value, options) =>
  `<select class="form-select form-select-sm" id="${id}">${options
    .map(([v, l]) => `<option value="${v}" ${String(v) === String(value) ? 'selected' : ''}>${l}</option>`)
    .join('')}</select>`;

function providerBox() {
  const m = state.modelInfo;
  if (!m) return '<div class="provider-box">Could not reach <code>/api/models</code>. Check your deployment.</div>';
  const status = m.configured
    ? `<span class="text-success"><i class="bi bi-check-circle me-1"></i>Connected</span>`
    : `<span class="text-warning"><i class="bi bi-exclamation-triangle me-1"></i>Demo mode: no API key set</span>`;
  return `<div class="provider-box">
    <div class="d-flex justify-content-between flex-wrap gap-2"><b>${escapeHtml(m.name)}</b>${status}</div>
    <div class="text-body-secondary mt-1">Model: <code>${escapeHtml(m.model || 'n/a')}</code> · Images: ${m.vision ? 'supported' : m.fallback ? `sent to ${escapeHtml(m.fallback.model)}` : 'not supported'}</div>
    ${m.questions ? `<div class="text-body-secondary">Question writing: <code>${escapeHtml(m.questions.model)}</code></div>` : ''}
    ${m.fallback ? `<div class="text-body-secondary">Backup if it is unavailable: <code>${escapeHtml(m.fallback.model)}</code></div>` : ''}
    ${m.configured ? '' : `<div class="mt-2">To connect a real model, add <code>ANTHROPIC_API_KEY</code>, <code>GEMINI_API_KEY</code>, <code>OPENAI_API_KEY</code> + <code>OPENAI_BASE_URL</code>, or <code>HF_TOKEN</code> + <code>HF_ENDPOINT_URL</code> (MedGemma) in Vercel → Project → Settings → Environment Variables, then redeploy.</div>`}
  </div>`;
}

export function renderSettings() {
  const s = state.settings;
  // Owner controls: the site owner (OWNER_EMAIL), or anyone running a copy without accounts.
  const admin = isOwnerView();
  const page = $('#settingsPage');
  page.innerHTML = `
    <div class="page-head"><div>
      <h2 class="page-title">Settings</h2>
      <p class="page-sub">Make SmartMedicineLM teach the way you learn.${state.account?.user ? ' Your settings sync with your account.' : ' Your settings are stored on this device.'}</p>
    </div></div>

    ${dataSectionHtml(admin)}

    ${accountSectionHtml()}

    <section class="settings-section">
      <h3>Study</h3>
      ${row('setExam', 'Exam you are preparing for', 'Changes what lessons and questions emphasise. ' + (EXAMS[s.exam] || EXAMS.step1).hint + '.',
        select('setExam', s.exam || 'step1', Object.entries(EXAMS).map(([k, v]) => [k, v.label])))}
      ${row('setLevel', 'Teach me as a', 'Sets how much is assumed and how deep the explanation goes. "Detect" reads it from how you ask.',
        select('setLevel', s.level || 'auto', LEVELS))}
      ${row('setRotation', 'Current clinical rotation', 'Adds a short "On the ward" note to lessons: bedside checks, what to present, and what the shelf exam asks.',
        select('setRotation', s.rotation || 'none', ROTATIONS))}
      ${row('setDepth', 'Default depth', 'Used when a full lesson is requested.',
        select('setDepth', s.depth, [['quick', 'Quick'], ['standard', 'Standard'], ['deep', 'Deep'], ['comprehensive', 'Comprehensive']]))}
      ${row('setAutoCards', 'Add lesson flashcards to my deck automatically', 'Cards at the end of an answer go straight into Flashcards (duplicates are skipped). Turn off to add them yourself with "Add to my deck".', toggle('setAutoCards', s.autoAddCards !== false))}
      ${row('setAmbientRecall', 'Study Reminders (spaced recall cards)', 'Quietly displays a recall card (due flashcards, past case answers, and concept links) at spaced intervals when you are not busy typing or testing.', toggle('setAmbientRecall', s.ambientRecall !== false))}
    </section>

    <section class="settings-section">
      <h3>Sources</h3>
      ${row('setKnow', 'Where answers come from', '“My library only” answers strictly from your uploaded documents. “Hybrid” uses your library first and fills gaps with general medical knowledge.',
        select('setKnow', s.knowledgeMode, [['hybrid', 'Hybrid (recommended)'], ['library', 'My library only'], ['general', 'General knowledge']]))}
    </section>

    ${admin ? `<section class="settings-section admin-section">
      <h3><i class="bi bi-shield-lock me-1"></i>Owner controls <span class="admin-badge">Only you see this</span></h3>
      <p class="small text-body-secondary">The AI model, cost, search and teaching settings. Learners never see this section; they get sensible defaults.</p>
      ${providerBox()}
      ${state.account?.user?.owner ? '<div class="settings-ai-box mt-3 mb-3" id="setAiBox"></div>' : ''}
      ${state.modelInfo?.accessCodeRequired ? row('setAccess', 'Access code', 'This deployment has no accounts, so it is protected by the code in APP_ACCESS_CODE.',
        `<input type="password" class="form-control form-control-sm" id="setAccess" value="${escapeHtml(s.accessCode)}" autocomplete="off">`) : ''}
      ${row('setTemp', `Temperature <span class="text-body-secondary" id="tempVal">${s.temperature}</span>`, 'Lower is more precise; higher is more varied. Newer models manage this themselves and ignore it.',
        `<input type="range" class="form-range" style="max-width:220px" id="setTemp" min="0" max="1" step="0.1" value="${s.temperature}">`)}
      ${row('setAnswerMode', 'How questions are answered', '"Save credits" answers every question from your own documents, earlier lessons and flashcards, with no AI cost. Switch back for full explanations.',
        select('setAnswerMode', s.answerMode || 'ai', [['ai', 'AI tutor (uses API credit)'], ['offline', 'Save credits: from my own material']]))}
      ${row('setFallback', 'Answer from my material if AI is unavailable', 'When credit runs out or the connection drops, you still get an answer built from your library and past lessons instead of an error.', toggle('setFallback', s.offlineFallback !== false))}
      ${row('setShowCost', 'Show estimated cost under answers', 'An estimate from the length of what is sent and received (about 4 characters per token). Your provider\'s bill is the real figure.', toggle('setShowCost', s.showCost !== false))}
      <div class="price-row">
        <label class="small">Input $/million tokens <input class="form-control form-control-sm" id="setPriceIn" inputmode="decimal" value="${escapeHtml(String(s.prices?.input ?? 3))}"></label>
        <label class="small">Output $/million tokens <input class="form-control form-control-sm" id="setPriceOut" inputmode="decimal" value="${escapeHtml(String(s.prices?.output ?? 15))}"></label>
      </div>
      <p class="small text-body-secondary mt-2 mb-0" id="costTotal">Estimated spend: calculating…</p>
      <h4 class="admin-sub">Answers and search</h4>
      ${row('setWeb', 'Web evidence', 'When your library has nothing on a question, search reputable medical sources (guidelines, NIH and StatPearls, CDC, WHO, major journals) and cite them.',
        select('setWeb', s.webMode || 'fallback', [['fallback', 'When my library has nothing'], ['always', 'Always add web references'], ['off', 'Off']]))}
        ${row('setK', 'Passages per answer', 'How many passages from your library are used for each answer.',
          select('setK', s.retrievalK, [[4, '4'], [6, '6'], [8, '8'], [10, '10'], [12, '12']]))}
        ${row('setSem', 'Search by meaning', 'Finds passages by meaning as well as by words (e.g. “why do the ankles swell” finds text about oncotic pressure). Downloads a 23 MB model once, then works offline in this browser.',
          toggle('setSem', s.semanticSearch))}
        <div class="small text-body-secondary mt-1" id="semStatus">${escapeHtml(semanticStatus())}</div>
      <h4 class="admin-sub">Your teaching defaults</h4>
        ${row('setMode', 'Response mode', 'Auto adapts to how you ask (short question, from zero, review, test me).',
          select('setMode', s.mode, [['auto', 'Auto'], ['learn', 'Learn'], ['review', 'Review'], ['recall', 'Active recall'], ['vignette', 'Case breakdown (paste a question)'], ['booklet', 'Illustrated notes'], ['spoterror', 'Spot the error']]))}
        ${POLICY_TOGGLES.map((p) => row(`pol_${p.key}`, p.label, p.hint, toggle(`pol_${p.key}`, s.policy[p.key]))).join('')}
        ${row('setSched', 'Flashcard scheduler', 'FSRS models each card’s difficulty and memory stability; SM-2 is the classic Anki-style algorithm.',
          select('setSched', s.scheduler, [['fsrs', 'FSRS (recommended)'], ['sm2', 'SM-2']]))}
      ${state.account?.user?.owner ? '<a class="btn btn-sm btn-outline-primary mt-3" href="#/feedback"><i class="bi bi-speedometer2 me-1"></i>Open the Owner dashboard</a>' : ''}
    </section>` : ''}

    <section class="settings-section">
      <h3>Appearance</h3>
      ${row('setGroupChats', 'Group chats by subject', 'Files chat history into collapsible subjects (Cardiovascular, Renal…) so the list stays short. Use "Move to subject…" in a chat\'s menu to change where one is filed.', toggle('setGroupChats', s.chatGrouping !== 'flat'))}
      ${row('setTheme', 'Theme', 'Night is warm and dim, easier on the eyes late at night.', select('setTheme', s.theme, [['auto', 'Match device'], ['light', 'Light'], ['dark', 'Dark'], ['night', 'Night'], ['night-auto', 'Night after 10 pm']]))}
      ${row('setHaptics', 'Vibrate on answers', 'A short buzz for right, a double buzz for wrong (Android phones).', toggle('setHaptics', s.haptics !== false))}
    </section>

    <section class="settings-section" data-install-hide>
      <h3><i class="bi bi-phone me-1"></i>Install the app</h3>
      <p class="small text-body-secondary">Add SmartMedicineLM to your home screen on Android or iPhone (or install it on your computer). It opens full screen like an app, and flashcards and saved lessons work offline.</p>
      <button class="btn btn-sm btn-outline-primary" type="button" data-install><i class="bi bi-plus-square me-1"></i>Add to Home Screen</button>
    </section>

    ${state.account?.user ? `<section class="settings-section">
      <h3><i class="bi bi-graph-up-arrow me-1"></i>Help improve SmartMedicineLM</h3>
      <div class="form-check form-switch mb-2"><input class="form-check-input" type="checkbox" role="switch" id="setImprove" ${state.account.user.improve ? 'checked' : ''}>
        <label class="form-check-label" for="setImprove">Let SmartMedicineLM learn from how I use it</label></div>
      <p class="small text-body-secondary mb-1">When on, the developer's improvement process may read your questions, the answers you got, your lesson ratings, the errors you report and your question results, with your name and email removed. It looks for answers that were wrong or confusing so they can be fixed for everyone.</p>
      <p class="small text-body-secondary mb-0"><b>Never read:</b> your uploaded documents and notes, highlights or whiteboards. Nothing is used to train an AI model, nothing about you is shown to other learners, and every change is reviewed by a person first. You can switch this off at any time.</p>
    </section>

    <section class="settings-section">
      <h3><i class="bi bi-chat-heart me-1"></i>Feedback</h3>
      <p class="small text-body-secondary">Tell us what works, what is confusing or what is wrong. Every message is read and shapes what gets built next.</p>
      <button class="btn btn-sm btn-outline-primary" type="button" data-menu="feedback"><i class="bi bi-send me-1"></i>Send feedback</button>
    </section>` : ''}

    ${state.modelInfo?.donate ? `<section class="settings-section support-section">
      <h3><i class="bi bi-heart-fill me-1"></i>Support SmartMedicineLM</h3>
      <p class="small text-body-secondary">SmartMedicineLM is free for students. Donations pay for the AI that writes your lessons, questions and illustrations, and keep it free for everyone preparing for the USMLE. Any amount helps.</p>
      <a class="btn btn-sm btn-primary" href="${escapeHtml(state.modelInfo.donate)}" target="_blank" rel="noopener noreferrer"><i class="bi bi-heart me-1"></i>Donate</a>
      <span class="small text-body-secondary ms-2">Mobile money or card · secure checkout by Paystack</span>
    </section>` : ''}

    <section class="settings-section">
      <h3>About</h3>
      <p class="small text-body-secondary mb-0">SmartMedicineLM is an educational tool. It is not a substitute for professional clinical judgement, and it should not be used to make decisions about real patients.</p>
    </section>`;

  const on = (id, ev, fn) => $(`#${id}`)?.addEventListener(ev, fn);
  // Owner with accounts: choose the AI everyone uses (Claude, DeepSeek, OpenAI or Gemini) right here.
  if ($('#setAiBox')) renderAiPanel($('#setAiBox'));
  on('setAccess', 'change', (e) => saveSettings({ accessCode: e.target.value.trim() }));
  on('setTemp', 'input', (e) => {
    $('#tempVal').textContent = e.target.value;
    saveSettings({ temperature: Number(e.target.value) });
  });
  on('setMode', 'change', (e) => saveSettings({ mode: e.target.value }));
  on('setWeb', 'change', (e) => saveSettings({ webMode: e.target.value }));
  refreshInstallButtons();
  on('setImprove', 'change', async (e) => {
    const want = e.target.checked;
    e.target.disabled = true;
    try {
      const res = await fetch('/api/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'improve', on: want }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || 'Could not save.');
      state.account.user.improve = j.improve;
      toast(j.improve ? 'Thank you! Your use will help improve SmartMedicineLM.' : 'Switched off. Your use will not be read for improvements.', 'success');
    } catch (ex) {
      e.target.checked = !want;
      toast(ex.message, 'danger');
    }
    e.target.disabled = false;
  });
  on('setDepth', 'change', (e) => saveSettings({ depth: e.target.value }));
  on('setKnow', 'change', (e) => saveSettings({ knowledgeMode: e.target.value }));
  on('setK', 'change', (e) => saveSettings({ retrievalK: Number(e.target.value) }));
  on('setSem', 'change', (e) => {
    saveSettings({ semanticSearch: e.target.checked });
    document.dispatchEvent(new CustomEvent('semantic:toggle'));
  });
  page.querySelectorAll('[data-acct]').forEach((b) => b.addEventListener('click', () => accountAction(b.dataset.acct, renderSettings)));
  page.querySelectorAll('[data-data]').forEach((b) => b.addEventListener('click', () => dataAction(b.dataset.data, renderSettings)));
  page.querySelector('#restoreFile')?.addEventListener('change', (e) => dataAction('restore', renderSettings, e.target.files?.[0]));
  on('setSched', 'change', (e) => saveSettings({ scheduler: e.target.value }));
  on('setLevel', 'change', (e) => saveSettings({ level: e.target.value }));
  on('setRotation', 'change', (e) => saveSettings({ rotation: e.target.value }));
  on('setAnswerMode', 'change', (e) => {
    saveSettings({ answerMode: e.target.value });
    document.dispatchEvent(new CustomEvent('ai:status'));
  });
  on('setFallback', 'change', (e) => saveSettings({ offlineFallback: e.target.checked }));
  on('setAutoCards', 'change', (e) => saveSettings({ autoAddCards: e.target.checked }));
  on('setGroupChats', 'change', (e) => {
    saveSettings({ chatGrouping: e.target.checked ? 'grouped' : 'flat' });
    document.dispatchEvent(new CustomEvent('chats:regroup'));
  });
  on('setShowCost', 'change', (e) => saveSettings({ showCost: e.target.checked }));
  const savePrices = () => {
    const input = Number(document.getElementById('setPriceIn').value.replace(',', '.'));
    const output = Number(document.getElementById('setPriceOut').value.replace(',', '.'));
    if (Number.isFinite(input) && Number.isFinite(output) && input >= 0 && output >= 0) saveSettings({ prices: { input, output } });
  };
  on('setPriceIn', 'change', savePrices);
  on('setPriceOut', 'change', savePrices);
  db.all('messages').then((msgs) => {
    const month = new Date();
    month.setDate(1);
    month.setHours(0, 0, 0, 0);
    const withCost = msgs.filter((m) => m.cost);
    const sum = (list) => list.reduce((a, m) => a + (m.cost.usd || 0), 0);
    const el = document.getElementById('costTotal');
    if (el) el.textContent = withCost.length ? `Estimated spend: ${formatUsd(sum(withCost.filter((m) => m.createdAt >= month.getTime())))} this month, ${formatUsd(sum(withCost))} in total (${withCost.length} answers).` : 'No answers with a cost estimate yet.';
  });
  on('setExam', 'change', (e) => {
    saveSettings({ exam: e.target.value });
    renderSettings();
  });
  on('setTheme', 'change', (e) => {
    saveSettings({ theme: e.target.value });
    applyTheme();
  });
  on('setHaptics', 'change', (e) => saveSettings({ haptics: e.target.checked }));
  on('setAmbientRecall', 'change', (e) => saveSettings({ ambientRecall: e.target.checked }));
  POLICY_TOGGLES.forEach((p) =>
    on(`pol_${p.key}`, 'change', (e) => saveSettings({ policy: { ...state.settings.policy, [p.key]: e.target.checked } })));

  on('resetSettings', 'click', () => {
    resetSettings();
    applyTheme();
    renderSettings();
    toast('Settings reset.');
  });
  on('wipeData', 'click', async () => {
    if (!(await confirmDialog('Delete all local data?', 'This permanently removes every chat, document, flashcard, question and all progress data stored in this browser.'))) return;
    await db.wipe();
    invalidateIndex();
    location.hash = '#/chat';
    location.reload();
  });
}
