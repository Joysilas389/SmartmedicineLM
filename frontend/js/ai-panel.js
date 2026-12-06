/*
 * Owner dashboard → AI provider. Choose which AI everyone uses (Claude, DeepSeek or OpenAI);
 * the others are automatic backups, so if the chosen one runs out of credit or fails,
 * learners are moved to the next without noticing. Shows each provider's health, and the
 * live balance where the provider publishes it (DeepSeek).
 */
import { escapeHtml, toast } from './ui.js';

const ago = (t) => {
  if (!t) return 'never';
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

function statusOf(p, active) {
  if (!p.configured) return ['muted', 'bi-key', `Not set up. Add ${p.keyName} in Vercel.`];
  if (p.creditOut && p.skipping) return ['bad', 'bi-exclamation-octagon', `Out of credit (${ago(p.lastErrorAt)}). Backups are answering.`];
  if (p.skipping) return ['warn', 'bi-exclamation-triangle', `Failing (${ago(p.lastErrorAt)}). Backups are answering.`];
  if (active) return ['ok', 'bi-check-circle-fill', p.lastOk ? `Serving. Last answer ${ago(p.lastOk)}.` : 'Selected. Waiting for the first answer.'];
  return ['ok', 'bi-shield-check', p.lastOk ? `Ready as a backup. Last used ${ago(p.lastOk)}.` : 'Ready as a backup.'];
}

export async function renderAiPanel(box) {
  if (!box) return;
  let data;
  try {
    const res = await fetch('/api/ai-settings', { cache: 'no-store' });
    data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not load the AI settings.');
  } catch (err) {
    box.innerHTML = `<h3 class="h5 mb-2">AI provider</h3><div class="alert alert-warning small">${escapeHtml(err.message)}</div>`;
    return;
  }
  const active = data.choice?.primary || data.envDefault;
  box.innerHTML = `<h3 class="h5 mb-1">AI provider</h3>
    <p class="small text-body-secondary mb-2">The one you choose answers for everyone. The others are backups: if it runs out of credit or stops responding, learners are moved to the next one automatically. Changes take effect within a minute.</p>
    <div class="ai-list">${data.providers
      .map((p) => {
        const [tone, icon, text] = statusOf(p, p.id === active);
        return `<label class="ai-row ${p.id === active ? 'on' : ''} ${p.configured ? '' : 'off'}">
          <input class="form-check-input" type="radio" name="aiPrimary" value="${p.id}" ${p.id === active ? 'checked' : ''} ${p.configured ? '' : 'disabled'}>
          <span class="ai-main"><span><b>${escapeHtml(p.label)}</b>${p.model ? `<small class="text-body-secondary"> · ${escapeHtml(p.model)}</small>` : ''}</span>
            <span class="ai-status ${tone}"><i class="bi ${icon}"></i> ${escapeHtml(text)}</span>
            ${p.balance ? `<span class="ai-balance ${p.balance.amount < 2 ? 'low' : ''}"><i class="bi bi-wallet2"></i> Balance: ${escapeHtml(p.balance.amount.toFixed(2))} ${escapeHtml(p.balance.currency)}${p.balance.amount < 2 ? ' (top up soon)' : ''}</span>` : ''}
            ${p.lastError && !p.skipping ? `<small class="text-body-secondary d-block">Last problem ${ago(p.lastErrorAt)}: ${escapeHtml(p.lastError.slice(0, 120))}</small>` : ''}
          </span>
          ${p.id === 'medgemma' && p.configured ? `<button type="button" class="btn btn-sm btn-light ai-test" data-test="medgemma"><i class="bi bi-lightning me-1"></i>Test</button>` : ''}
          ${p.configured ? `<span class="ai-counts" title="Answers and failures recorded">${p.okCount ? `${p.okCount}✓` : ''}${p.errorCount ? ` ${p.errorCount}✗` : ''}</span>` : ''}
        </label>`;
      })
      .join('')}</div>
    ${active !== 'anthropic' && data.providers.find((p) => p.id === 'anthropic')?.configured ? `<label class="ai-draw"><span><b>Draw Illustrated notes with Claude</b><small>Claude draws far clearer medical illustrations. Only Illustrated notes use it; everything else stays on ${escapeHtml(data.providers.find((p) => p.id === active)?.label || 'your choice')}. Drawings cost more than text.</small></span>
      <span class="form-check form-switch m-0"><input class="form-check-input" type="checkbox" role="switch" id="aiDraw" ${data.choice?.drawWithClaude !== false ? 'checked' : ''}></span></label>` : ''}
    <p class="small text-body-secondary mt-2 mb-0"><i class="bi bi-info-circle me-1"></i>DeepSeek shows its live balance here. Claude and OpenAI don't publish balances to apps, so check them on <a href="https://console.anthropic.com/settings/billing" target="_blank" rel="noopener noreferrer">console.anthropic.com</a> and <a href="https://platform.openai.com/settings/organization/billing" target="_blank" rel="noopener noreferrer">platform.openai.com</a>; "Out of credit" appears here the moment one runs dry. DeepSeek cannot read images, so image questions always go to Claude, OpenAI or MedGemma. MedGemma sends text to MedGemma 27B and images to MedGemma 4B automatically; its spending shows on <a href="https://featherless.ai/account" target="_blank" rel="noopener noreferrer">featherless.ai/account</a>.</p><div id="aiTestOut"></div>`;
  box.querySelectorAll('input[name="aiPrimary"]').forEach((r) =>
    r.addEventListener('change', async () => {
      box.querySelectorAll('input[name="aiPrimary"]').forEach((x) => (x.disabled = true));
      try {
        const res = await fetch('/api/ai-settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ primary: r.value, order: data.choice?.order || [], drawWithClaude: data.choice?.drawWithClaude !== false }) });
        const j = await res.json();
        if (!res.ok) throw new Error(j.error || 'Could not switch.');
        toast(`Switched. ${data.providers.find((p) => p.id === r.value)?.label} now answers for everyone.`, 'success');
      } catch (err) {
        toast(err.message, 'danger', 6000);
      }
      renderAiPanel(box);
    }),
  );
  box.querySelector('[data-test]')?.addEventListener('click', async (e) => {
    e.preventDefault();
    const out = box.querySelector('#aiTestOut');
    out.innerHTML = '<div class="small text-body-secondary mt-2"><span class="spinner-border spinner-border-sm me-1"></span>Asking both MedGemma models…</div>';
    try {
      const res = await fetch('/api/ai-settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'test', provider: 'medgemma' }) });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || 'Test failed.');
      out.innerHTML = `<div class="note-box small mt-2">${j.results
        .map((r) => (r.ok ? `<div><i class="bi bi-check-circle-fill text-success me-1"></i><b>${r.kind === 'text' ? 'Text' : 'Images'}</b>: answered by <code>${escapeHtml(r.answeredBy)}</code> in ${(r.ms / 1000).toFixed(1)} s. “${escapeHtml(r.reply)}”</div>` : `<div><i class="bi bi-x-circle-fill text-danger me-1"></i><b>${r.kind === 'text' ? 'Text' : 'Images'}</b> (<code>${escapeHtml(r.model)}</code>): ${escapeHtml(r.error)}</div>`))
        .join('')}</div>`;
    } catch (err) {
      out.innerHTML = `<div class="alert alert-warning small mt-2">${escapeHtml(err.message)}</div>`;
    }
  });
  box.querySelector('#aiDraw')?.addEventListener('change', async (e) => {
    try {
      const res = await fetch('/api/ai-settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ primary: active, order: data.choice?.order || [], drawWithClaude: e.target.checked }) });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || 'Could not save.');
      toast(e.target.checked ? 'Illustrated notes will be drawn by Claude.' : `Illustrated notes will use ${data.providers.find((p) => p.id === active)?.label}.`, 'success');
    } catch (err) {
      e.target.checked = !e.target.checked;
      toast(err.message, 'danger', 5000);
    }
  });
}
