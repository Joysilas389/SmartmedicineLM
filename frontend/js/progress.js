/* Progress dashboard (spec §52), weakness map (§53) and study plan (§54). */
import { state, saveSettings } from './state.js';
import { db } from './store.js';
import { $, $$, escapeHtml, toast } from './ui.js';
import { graph, records, loadKnowledge } from './knowledge-store.js';
import { mastery, status, systemSummary, bottlenecks, STATUS_LABEL, DIMENSIONS } from './learner-model.js';
import { fingerprint, PATTERNS } from './fingerprint.js';
import { SYSTEMS } from './graph-seed.js';
import { forecast } from './srs.js';
import { buildPlan, PHASE_LABEL } from './study-plan.js';
import { composeAndSend } from './chat.js';
import { examLabel } from './exams.js';
import { uid, formatDate } from './ui.js';
import { fitLine } from './notebook-pure.js';
import { addCards } from './flashcards.js';
import { startBankBlock } from './questions.js';
import { analyzeErrorDna, extractOpenMistakes, buildDiscriminatorCards, renderErrorDnaCard, wireErrorDnaCard } from './error-dna.js';

const pct = (v) => (v == null ? '–' : `${Math.round(v * 100)}%`);
const bar = (v, cls = '') => `<span class="mbar ${cls}"><span style="width:${v == null ? 0 : Math.round(v * 100)}%"></span></span>`;
const dayFmt = (t) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const DIM_LABEL = { understanding: 'Understanding', recall: 'Recall', application: 'Application' };

export async function renderProgress() {
  await loadKnowledge();
  const [attempts, cards, reviews, questions, messages] = await Promise.all([
    db.all('attempts'),
    db.all('flashcards'),
    db.all('reviews'),
    db.all('questions'),
    db.all('messages'),
  ]);
  const week = Date.now() - 7 * 86400000;
  const rated = graph.all().filter((c) => mastery(records.get(c.id)) != null);
  const overall = rated.length ? rated.reduce((a, c) => a + mastery(records.get(c.id)), 0) / rated.length : null;
  const dims = Object.fromEntries(
    DIMENSIONS.map((d) => {
      const vals = rated.map((c) => records.get(c.id)[d]).filter((v) => v != null);
      return [d, vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null];
    })
  );
  const summary = systemSummary(graph, records, SYSTEMS);
  const groups = { strong: [], moderate: [], review: [], critical: [] };
  for (const c of rated) groups[status(records.get(c.id))]?.push(c);
  const bn = bottlenecks(graph, records, 5);
  const fp = fingerprint(attempts);
  const openMisses = extractOpenMistakes(attempts);
  const lostMessages = messages.filter((m) => m.rating === 'lost');
  const dna = analyzeErrorDna({ attempts, questions, openMisses, lostMessages });
  const fc = forecast(cards, 7);
  const qWeek = attempts.filter((a) => a.at >= week);
  const empty = !rated.length;

  $('#progressPage').innerHTML = `
    <div class="page-head"><div>
      <h2 class="page-title">Progress</h2>
      <p class="page-sub">Your learner model: every concept is tracked for understanding, recall and application separately, because knowing a fact is not the same as using it.</p>
    </div></div>

    ${
      empty
        ? `<div class="note-box mb-4"><i class="bi bi-lightbulb me-2"></i>Nothing measured yet. Your map fills in as you <a href="#/learn">rate lessons</a>, <a href="#/questions">answer questions</a> and <a href="#/flashcards">review flashcards</a>.</div>`
        : ''
    }

    <section class="dash-hero">
      <div class="hero-main">
        <div class="small text-body-secondary">${escapeHtml(state.settings.studyPlan?.exam || examLabel())} · overall mastery</div>
        <div class="hero-num">${pct(overall)}</div>
        ${bar(overall, 'lg')}
        <div class="small text-body-secondary mt-1">Based on ${rated.length} of ${graph.size} concepts studied so far.</div>
      </div>
      <div class="hero-dims">${DIMENSIONS.map((d) => `<div class="dim"><span>${DIM_LABEL[d]}</span>${bar(dims[d], d)}<b>${pct(dims[d])}</b></div>`).join('')}</div>
    </section>

    <div class="stat-row">
      <div class="stat"><b>${qWeek.length}</b><span>questions this week</span></div>
      <div class="stat"><b>${qWeek.length ? Math.round((qWeek.filter((a) => a.correct).length / qWeek.length) * 100) + '%' : '–'}</b><span>correct this week</span></div>
      <div class="stat"><b>${reviews.filter((r) => r.at >= week).length}</b><span>cards reviewed this week</span></div>
      <div class="stat"><b>${fc[0]}</b><span>cards due today</span></div>
    </div>

    <h3 class="section-title">Systems</h3>
    <div class="table-responsive"><table class="table sys-table align-middle">
      <thead><tr><th>System</th><th>Mastery</th><th class="d-none d-md-table-cell">Understanding</th><th class="d-none d-md-table-cell">Recall</th><th class="d-none d-md-table-cell">Application</th><th class="text-end">Studied</th></tr></thead>
      <tbody>${summary
        .map(
          (s) => `<tr data-system="${escapeHtml(s.system)}" class="${s.rated ? '' : 'unrated'}">
          <td><a href="#/knowledge?system=${encodeURIComponent(s.system)}">${escapeHtml(s.system)}</a>
            <div class="d-md-none sys-mini">${DIMENSIONS.map((d) => `<span title="${DIM_LABEL[d]}">${DIM_LABEL[d][0]} ${pct(s[d])}</span>`).join('')}</div></td>
          <td class="w-bar">${bar(s.mastery)} <b>${pct(s.mastery)}</b></td>
          ${DIMENSIONS.map((d) => `<td class="d-none d-md-table-cell w-bar">${bar(s[d], d)} <span>${pct(s[d])}</span></td>`).join('')}
          <td class="text-end text-nowrap">${s.rated}/${s.total}</td></tr>`
        )
        .join('')}</tbody></table></div>

    <h3 class="section-title mt-4">Weakness map</h3>
    <div class="weak-map">${['critical', 'review', 'moderate', 'strong']
      .map(
        (k) => `<div class="wm-col st-${k}"><div class="wm-head">${STATUS_LABEL[k]} <span>${groups[k].length}</span></div>
          <div class="wm-body">${
            groups[k].length
              ? groups[k]
                  .sort((a, b) => mastery(records.get(a.id)) - mastery(records.get(b.id)))
                  .slice(0, 12)
                  .map((c) => `<a class="concept-chip wm-item st-${k}" href="#/knowledge/${c.id}" title="${escapeHtml(c.name)}"><span class="wm-name">${escapeHtml(c.name)}</span><small>${pct(mastery(records.get(c.id)))}</small></a>`)
                  .join('')
              : '<span class="small text-body-secondary">None yet</span>'
          }</div></div>`
      )
      .join('')}</div>

    ${
      bn.length
        ? `<h3 class="section-title mt-4">Prerequisite bottlenecks</h3>
      <p class="small text-body-secondary">Foundations that sit underneath several topics you're struggling with. Fixing one of these often fixes the topics above it.</p>
      <div class="bn-list">${bn
        .map(
          (b) => `<div class="bn-row"><div class="bn-chain">${b.chain
            .map((n, i) => `<span class="${i === b.chain.length - 1 ? 'bn-root' : ''}">${escapeHtml(n)}</span>`)
            .join('<i class="bi bi-arrow-right"></i><small>requires</small><i class="bi bi-arrow-right"></i>')}</div>
          <div class="small text-body-secondary">Underlies ${b.blocks.length} weak topic${b.blocks.length === 1 ? '' : 's'}: ${b.blocks.map((x) => escapeHtml(x.name)).join(', ')}</div>
          <button class="btn btn-sm btn-outline-primary" data-teach="${escapeHtml(b.concept.name)}"><i class="bi bi-mortarboard me-1"></i>Teach ${escapeHtml(b.concept.name)}</button></div>`
        )
        .join('')}</div>`
        : ''
    }

    <section class="mt-4" id="errorDnaSection">${renderErrorDnaCard(dna, { compact: false })}</section>

    <div class="dash-2col mt-4">
      <section><h3 class="section-title">Your mistake fingerprint</h3>${fingerprintHtml(fp)}</section>
      <section><h3 class="section-title">Review forecast</h3>
        <div class="forecast">${fc
          .map((n, i) => `<div class="fc-col"><span class="fc-bar" style="height:${Math.max(4, (n / Math.max(1, ...fc)) * 100)}%"></span><b>${n}</b><small>${i === 0 ? 'Today' : new Date(Date.now() + i * 86400000).toLocaleDateString(undefined, { weekday: 'short' })}</small></div>`)
          .join('')}</div></section>
    </div>

    <h3 class="section-title mt-4">Practice exam scores</h3>
    <div id="scoresBox"></div>

    <h3 class="section-title mt-4" id="plan">Study plan</h3>
    <div id="planBox"></div>`;

  wireErrorDnaCard($('#errorDnaSection', $('#progressPage')), dna, {
    onVisual: (prompt) => composeAndSend(prompt),
    onMakeCards: async () => {
      const generated = buildDiscriminatorCards(openMisses, questions);
      if (!generated.length) return toast('No open mistakes available for discriminator flashcards yet.', 'warning');
      const byConcept = new Map();
      for (const c of generated) {
        const key = `${c.concept || ''}||${c.system || ''}`;
        if (!byConcept.has(key)) byConcept.set(key, { concept: c.concept || '', system: c.system || '', list: [] });
        byConcept.get(key).list.push(c);
      }
      let added = 0;
      for (const g of byConcept.values()) {
        added += await addCards(g.list, { concept: g.concept, topic: g.concept, system: g.system, source: 'error-dna' });
      }
      toast(
        added
          ? `Added ${added} comparison flashcard${added === 1 ? '' : 's'} to your review deck.`
          : 'All comparison flashcards for your current misses are already in your deck.',
        added ? 'success' : 'dark',
        3000,
      );
    },
    onRetest: () => {
      const ids = [...new Set(openMisses.map((m) => m.questionId))].slice(0, 20);
      if (!ids.length) return toast('No open mistakes left to re-test.', 'dark');
      startBankBlock(ids, 'Mistake review re-test', 'tutor');
    },
    onNavigate: (href) => {
      location.hash = href;
    },
  });

  $$('[data-teach]', $('#progressPage')).forEach((b) => b.addEventListener('click', () => composeAndSend(`Teach me ${b.dataset.teach} from absolute zero.`)));
  $$('[data-fix]', $('#progressPage')).forEach((b) => b.addEventListener('click', () => runFix(b.dataset.fix, attempts)));
  renderPlan(fc);
  renderScores(overall);
}

function fingerprintHtml(fp) {
  if (fp.misses < 3)
    return '<p class="small text-body-secondary">Answer a few more questions. After a handful of misses, this shows how you tend to go wrong (mixing up look-alikes, missing the mechanism, rushing…) and what fixes each.</p>';
  if (!fp.rows.length)
    return `<p class="small text-body-secondary">You have ${fp.misses} missed questions but none analysed yet. After a miss, tap the reason in "What went wrong?" and your fingerprint appears here.</p>`;
  const top = PATTERNS[fp.top];
  const t = fp.trend;
  const trend = t ? `<p class="fp-trend ${t.after < t.before ? 'good' : 'bad'}"><i class="bi ${t.after < t.before ? 'bi-arrow-down-right' : 'bi-arrow-up-right'}"></i>${escapeHtml(PATTERNS[t.key].label)}: ${t.before}% of misses last month, ${t.after}% this month.</p>` : '';
  return `<div class="fp">
      <div class="fp-top"><small>Your biggest leak</small><b>${escapeHtml(top.label)}</b><span>${fp.rows[0].pct}% of your misses</span></div>
      ${trend}
      <div class="fp-rows">${fp.rows
        .map(
          (r) => `<div class="fp-row"><div class="fp-row-h"><span>${escapeHtml(PATTERNS[r.key].label)}</span><b>${r.pct}%</b></div>
            <span class="fp-bar"><span style="width:${r.pct}%"></span></span>
            <button type="button" class="btn btn-link btn-sm p-0" data-fix="${r.key}">${escapeHtml(PATTERNS[r.key].fixLabel)} <i class="bi bi-arrow-right-short"></i></button></div>`,
        )
        .join('')}</div>
      <div class="note-box small mt-2"><i class="bi bi-lightbulb me-1"></i>${escapeHtml(top.advice)}</div>
      ${fp.rushed ? `<p class="fp-rush"><i class="bi bi-stopwatch me-1"></i>${fp.rushed} miss${fp.rushed === 1 ? '' : 'es'} (${fp.rushedPct}%) came much faster than your usual answers. <button type="button" class="btn btn-link btn-sm p-0 align-baseline" data-fix="rushing">${state.settings.slowNudge ? 'Slow-down nudges are on' : 'Turn on slow-down nudges'}</button></p>` : ''}
      ${fp.overconfident ? `<p class="small text-body-secondary mt-2 mb-0"><i class="bi bi-exclamation-diamond me-1"></i>${fp.overconfident} miss${fp.overconfident === 1 ? ' was' : 'es were'} answered as "sure". Those are worth a second look: confident mistakes stick.</p>` : ''}
      ${fp.unclassified ? `<p class="small text-body-secondary mt-1 mb-0">Based on ${fp.classified} of ${fp.misses} misses; analyse the rest in your tests to sharpen it.</p>` : ''}
    </div>`;
}

/** The one-tap fix for a pattern. */
async function runFix(key, attempts) {
  const fix = PATTERNS[key]?.fix;
  if (fix === 'pairs') {
    location.hash = '#/flashcards';
    const { openPairs } = await import('./pairs.js');
    return openPairs({});
  }
  if (fix === 'mistakes') return void (location.hash = '#/questions?preset=mistakes');
  if (fix === 'cards') return void (location.hash = '#/flashcards');
  if (fix === 'learn') {
    // the concept missed most often for a mechanism reason
    const tally = new Map();
    for (const a of attempts) if (!a.correct && (a.errorType || a.suggestedError) === 'mechanism_gap' && a.concept) tally.set(a.concept, (tally.get(a.concept) || 0) + 1);
    const concept = [...tally.entries()].sort((x, y) => y[1] - x[1])[0]?.[0];
    return composeAndSend(concept ? `Teach me the mechanism of ${concept} from absolute zero, step by step, so I understand why each finding happens.` : 'Teach me how to reason from mechanism in USMLE questions, with one worked example.');
  }
  if (fix === 'nudge') {
    saveSettings({ slowNudge: true });
    toast('Slow-down nudges are on. When you answer much faster than usual, you get one gentle check before submitting.', 'success', 5000);
  }
}

function renderPlan(fc) {
  const box = $('#planBox');
  const input = state.settings.studyPlan || {};
  const plan = input.examDate ? buildPlan(input, { graph, records, systems: SYSTEMS, dueForecast: fc }) : null;
  const form = `<form class="plan-form" id="planForm">
      <div><label class="form-label small" for="pExam">Exam</label><input class="form-control form-control-sm" id="pExam" value="${escapeHtml(input.exam || examLabel())}"></div>
      <div><label class="form-label small" for="pDate">Exam date</label><input type="date" class="form-control form-control-sm" id="pDate" value="${escapeHtml(input.examDate || '')}" required></div>
      <div><label class="form-label small" for="pHours">Hours per day</label><input type="number" class="form-control form-control-sm" id="pHours" min="0.5" max="16" step="0.5" value="${escapeHtml(String(input.hours || 4))}"></div>
      <div><label class="form-label small" for="pTarget">Finish first pass by <span class="text-body-secondary">(optional)</span></label><input type="date" class="form-control form-control-sm" id="pTarget" value="${escapeHtml(input.targetDate || '')}"></div>
      <div class="plan-go"><button class="btn btn-sm btn-primary" type="submit">${plan ? 'Update plan' : 'Create plan'}</button></div>
    </form>`;

  if (!plan || plan.error) {
    box.innerHTML = `${plan?.error ? `<div class="alert alert-warning py-2 small">${escapeHtml(plan.error)}</div>` : '<p class="small text-body-secondary">Tell SmartMedicineLM when your exam is and how much time you have. The plan adapts every day to what your learner model shows.</p>'}${form}`;
  } else {
    box.innerHTML = `
      <div class="plan-head">
        <div><b>${plan.daysLeft} days</b> to ${escapeHtml(plan.exam)} · ${plan.hours} h/day · now in <b>${PHASE_LABEL[plan.phase]}</b></div>
        <div class="phase-bar">
          <span class="ph-first" style="flex:${plan.phases.firstPass}" title="First pass: ${plan.phases.firstPass} days">First pass</span>
          ${plan.phases.consolidation ? `<span class="ph-cons" style="flex:${plan.phases.consolidation}" title="Consolidation: ${plan.phases.consolidation} days">Consolidation</span>` : ''}
          <span class="ph-final" style="flex:${Math.max(plan.phases.final, 3)}" title="Final review: ${plan.phases.final} days">Final</span>
        </div>
      </div>
      <div class="dash-2col">
        <section class="plan-today"><h4>Today</h4>
          ${plan.today
            .map(
              (t, i) => `<div class="task"><i class="bi ${{ learn: 'bi-mortarboard', questions: 'bi-ui-checks', flashcards: 'bi-stack', remediate: 'bi-bandaid' }[t.kind]}"></i>
              <div class="min-w-0"><div>${escapeHtml(t.text)}</div><small class="text-body-secondary">~${t.minutes} min</small></div>
              <button class="btn btn-sm btn-outline-primary ms-auto" data-task="${i}">Start</button></div>`
            )
            .join('')}
        </section>
        <section><h4>System rotation</h4>
          <div class="rotation">${plan.rotation
            .map((r) => `<div class="rot ${r.system === plan.current ? 'current' : ''}"><span>${escapeHtml(r.system)}</span><small>${dayFmt(r.start)}–${dayFmt(r.end - 86400000)} · ${r.days} d</small></div>`)
            .join('')}</div></section>
      </div>
      <details class="mt-3"><summary class="fw-semibold">Weekly plan (${plan.weeks.length} weeks)</summary>
        <div class="table-responsive mt-2"><table class="table table-sm align-middle week-table"><thead><tr><th>Week</th><th>Phase</th><th>Focus</th><th class="text-end">Questions</th><th class="text-end d-none d-sm-table-cell">Cards due</th></tr></thead><tbody>
        ${plan.weeks
          .map((w, i) => `<tr><td class="text-nowrap">${i + 1} · ${dayFmt(w.start)}</td><td>${PHASE_LABEL[w.phase]}</td><td>${w.focus.map(escapeHtml).join(', ')}</td><td class="text-end">${w.questions}</td><td class="text-end d-none d-sm-table-cell">${i === 0 ? w.reviewCards : '–'}</td></tr>`)
          .join('')}</tbody></table></div></details>
      <details class="mt-2"><summary class="small">Change plan settings</summary>${form}</details>`;

    $$('[data-task]', box).forEach((b) =>
      b.addEventListener('click', () => {
        const t = plan.today[Number(b.dataset.task)];
        if (t.kind === 'learn' || t.kind === 'remediate') composeAndSend(`Teach me ${t.concept} from absolute zero.`);
        else if (t.kind === 'flashcards') location.hash = '#/flashcards';
        else {
          const q = new URLSearchParams();
          if (t.system) q.set('system', t.system);
          if (t.weak) q.set('source', 'weak');
          q.set('count', String(t.count <= 5 ? 5 : t.count <= 10 ? 10 : 20));
          q.set('mode', t.mode);
          location.hash = `#/questions?${q}`;
        }
      })
    );
  }

  $('#planForm', box).addEventListener('submit', (e) => {
    e.preventDefault();
    const examDate = $('#pDate', box).value;
    if (!examDate) return toast('Choose your exam date.', 'warning');
    saveSettings({ studyPlan: { exam: $('#pExam', box).value.trim() || examLabel(), examDate, hours: Number($('#pHours', box).value) || 4, targetDate: $('#pTarget', box).value || '' } });
    renderPlan(fc);
    toast('Study plan saved.', 'success', 2000);
  });
}

/* ---------------- practice exam anchoring ---------------- */
async function renderScores(overall) {
  const box = $('#scoresBox');
  if (!box) return;
  const scores = (await db.all('scores')).sort((a, b) => a.date - b.date);
  const pts = scores.filter((s) => s.appMastery != null && Number.isFinite(Number(s.score))).map((s) => ({ x: s.appMastery, y: Number(s.score) }));
  const line = fitLine(pts);
  const projected = line && overall != null ? line.predict(overall) : null;
  const ys = scores.map((s) => Number(s.score)).filter(Number.isFinite);
  const chart = ys.length >= 2 ? (() => {
    const W = 320, H = 110, lo = Math.min(...ys) - 5, hi = Math.max(...ys) + 5;
    const x = (i) => 16 + (i / (ys.length - 1)) * (W - 32);
    const y = (v) => H - 14 - ((v - lo) / (hi - lo || 1)) * (H - 28);
    return `<svg viewBox="0 0 ${W} ${H}" class="score-chart" role="img" aria-label="Practice exam scores over time"><polyline fill="none" stroke="var(--sm-hema)" stroke-width="2.5" points="${ys.map((v, i) => `${x(i)},${y(v)}`).join(' ')}"/>${ys.map((v, i) => `<circle cx="${x(i)}" cy="${y(v)}" r="4" fill="var(--sm-hema)"/><text x="${x(i)}" y="${y(v) - 8}" text-anchor="middle" font-size="10" fill="currentColor">${v}</text>`).join('')}</svg>`;
  })() : '';
  box.innerHTML = `<p class="small text-body-secondary">Enter your real practice-test results (NBME, UWSA, Free 120…). They anchor your progress to reality: the app's own percentages only describe what you have done inside the app.</p>
    ${chart}
    ${projected != null ? `<div class="note-box small mb-2"><i class="bi bi-graph-up me-1"></i>At your current app mastery (${pct(overall)}), your past results suggest a practice score of about <b>${Math.round(projected)}</b> (typical error ± ${Math.round(line.resid)}). This is a rough line through ${pts.length} of your own scores, not a prediction of the real exam.</div>`
      : scores.length ? `<p class="small text-body-secondary">Add ${Math.max(0, 3 - pts.length)} more score${3 - pts.length === 1 ? '' : 's'} to see a projection calibrated to your own results.</p>` : ''}
    ${scores.length ? `<div class="table-responsive"><table class="table table-sm week-table"><thead><tr><th>Date</th><th>Test</th><th class="text-end">Score</th><th class="text-end d-none d-sm-table-cell">App mastery then</th><th></th></tr></thead><tbody>
      ${scores.slice().reverse().map((s2) => `<tr><td>${formatDate(s2.date)}</td><td>${escapeHtml(s2.form || s2.exam)}</td><td class="text-end"><b>${escapeHtml(String(s2.score))}</b>${s2.scale ? ` <small class="text-body-secondary">${escapeHtml(s2.scale)}</small>` : ''}</td><td class="text-end d-none d-sm-table-cell">${pct(s2.appMastery)}</td><td class="text-end"><button class="btn btn-sm btn-link text-danger p-0" data-del-score="${s2.id}" aria-label="Delete">×</button></td></tr>`).join('')}</tbody></table></div>` : ''}
    <form class="plan-form" id="scoreForm">
      <div><label class="form-label small" for="scForm">Test</label><input class="form-control form-control-sm" id="scForm" placeholder="e.g. NBME 30" required></div>
      <div><label class="form-label small" for="scScore">Score</label><input class="form-control form-control-sm" id="scScore" inputmode="decimal" placeholder="e.g. 231 or 68" required></div>
      <div><label class="form-label small" for="scScale">Scale</label><select class="form-select form-select-sm" id="scScale"><option value="3-digit">3-digit</option><option value="%">% correct</option><option value="pass-prob">Pass probability %</option></select></div>
      <div><label class="form-label small" for="scDate">Date</label><input type="date" class="form-control form-control-sm" id="scDate" value="${new Date().toISOString().slice(0, 10)}"></div>
      <div class="plan-go"><button class="btn btn-sm btn-primary" type="submit">Add score</button></div>
    </form>`;
  $('#scoreForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const score = Number($('#scScore').value.replace(',', '.'));
    if (!Number.isFinite(score)) return;
    await db.put('scores', { id: uid('sc'), exam: examLabel(), form: $('#scForm').value.trim(), score, scale: $('#scScale').value, date: new Date(`${$('#scDate').value}T12:00:00`).getTime(), appMastery: overall });
    renderScores(overall);
  });
  box.querySelectorAll('[data-del-score]').forEach((b) => b.addEventListener('click', async () => {
    await db.del('scores', b.dataset.delScore);
    renderScores(overall);
  }));
}
