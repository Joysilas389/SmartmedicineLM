/*
 * Owner dashboard → Sign-ups and daily limits. Who can join (code, open or closed, a cap on
 * accounts) and how many AI answers each learner gets per day, with today's use.
 */
import { escapeHtml, toast } from './ui.js';

async function save(box, patch) {
  try {
    const res = await fetch('/api/access', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) });
    const j = await res.json();
    if (!res.ok) throw new Error(j.error || 'Could not save.');
    toast('Saved.', 'success', 1500);
    paint(box, j.status);
  } catch (err) {
    toast(err.message, 'danger', 5000);
  }
}

function paint(box, d) {
  const full = d.maxAccounts && d.accounts.total >= d.maxAccounts;
  box.innerHTML = `<h3 class="h5 mb-1">Sign-ups and daily limits</h3>
    <p class="small text-body-secondary mb-2">Control who can join with your code and how many AI answers each learner gets per day. You are never limited. Changes apply within a minute.</p>
    <div class="acc-grid">
      <div class="acc-stat"><b>${d.accounts.total}</b><small>accounts${d.maxAccounts ? ` of ${d.maxAccounts}` : ''}</small></div>
      <div class="acc-stat"><b>${d.accounts.day}</b><small>joined today</small></div>
      <div class="acc-stat"><b>${d.today.answers}</b><small>AI answers today</small></div>
      <div class="acc-stat ${d.today.at_limit ? 'warn' : ''}"><b>${d.today.at_limit}</b><small>at today's limit</small></div>
    </div>
    ${full ? '<div class="alert alert-warning small py-2 mb-2">The account cap is reached: new sign-ups are refused until you raise it.</div>' : ''}
    <div class="acc-rows">
      <div class="acc-row acc-switch">
        <div><b>Sign-ups</b><small>${d.signupsOpen ? 'Open: anyone with the code can join.' : 'Closed: nobody new can join.'}</small></div>
        <div class="form-check form-switch m-0"><input class="form-check-input" type="checkbox" role="switch" id="accOpen" ${d.signupsOpen ? 'checked' : ''} aria-label="Sign-ups open"></div>
      </div>
      <div class="acc-row">
        <div><b>Sign-up code</b><small>${d.codeSource === 'vercel' ? 'From Vercel (SIGNUP_CODE). Set one here to replace it.' : d.codeSource === 'dashboard' ? 'Set here. Clear it to fall back to Vercel.' : 'No code: anyone can sign up.'}</small></div>
        <div class="acc-ctl"><input class="form-control form-control-sm" id="accCode" value="${escapeHtml(d.signupCode || '')}" placeholder="no code" autocomplete="off" spellcheck="false"><button class="btn btn-sm btn-outline-primary" id="accCodeSave">Save</button></div>
      </div>
      <div class="acc-row">
        <div><b>Maximum accounts</b><small>Stops sign-ups when this many accounts exist, in case the code spreads. Empty for no cap.</small></div>
        <div class="acc-ctl"><input class="form-control form-control-sm" id="accMax" type="number" min="1" inputmode="numeric" value="${d.maxAccounts ?? ''}" placeholder="no cap"><button class="btn btn-sm btn-outline-primary" id="accMaxSave">Save</button></div>
      </div>
      <div class="acc-row">
        <div><b>AI answers per learner per day</b><small>Resets at midnight GMT. Each question, lesson or practice case counts as one. 0 means no limit. Today's busiest learner used ${d.today.most}.</small></div>
        <div class="acc-ctl"><input class="form-control form-control-sm" id="accDaily" type="number" min="0" max="5000" inputmode="numeric" value="${d.dailyLimit}"><button class="btn btn-sm btn-outline-primary" id="accDailySave">Save</button></div>
      </div>
      <div class="acc-row">
        <div><b>Reset a learner's password</b><small>Type their email and create a one-time code. Send it to them; they tap "Forgot password?" on the sign-in screen. It works once, for one hour.</small></div>
        <div class="acc-ctl"><input class="form-control form-control-sm" id="accResetEmail" type="email" inputmode="email" placeholder="learner@email.com" autocomplete="off"><button class="btn btn-sm btn-outline-primary text-nowrap" id="accResetGo">Create code</button></div>
      </div>
      <div class="acc-code" id="accResetOut" hidden></div>
    </div>`;
  box.querySelector('#accOpen').addEventListener('change', (e) => save(box, { signupsOpen: e.target.checked }));
  box.querySelector('#accCodeSave').addEventListener('click', () => save(box, { signupCode: box.querySelector('#accCode').value }));
  box.querySelector('#accMaxSave').addEventListener('click', () => save(box, { maxAccounts: box.querySelector('#accMax').value || null }));
  box.querySelector('#accDailySave').addEventListener('click', () => save(box, { dailyLimit: box.querySelector('#accDaily').value }));
  box.querySelector('#accResetGo').addEventListener('click', async () => {
    const email = box.querySelector('#accResetEmail').value.trim();
    const out = box.querySelector('#accResetOut');
    if (!email) return toast('Type the learner\'s email first.', 'warning');
    try {
      const res = await fetch('/api/access', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'reset', email }) });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || 'Could not create a code.');
      const msg = `Your SmartMedicineLM reset code is ${j.code}. On the sign-in screen tap "Forgot password?", enter your email, this code and a new password. It works once, within the next hour.`;
      out.hidden = false;
      out.innerHTML = `<div><small>Reset code for ${escapeHtml(email)}</small><b>${escapeHtml(j.code)}</b><small>Expires at ${new Date(j.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</small></div>
        <button class="btn btn-sm btn-primary" id="accResetCopy"><i class="bi bi-clipboard me-1"></i>Copy message</button>`;
      out.querySelector('#accResetCopy').addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(msg);
          toast('Copied. Paste it to them on WhatsApp.', 'success', 2500);
        } catch {
          toast(msg, 'dark', 15000);
        }
      });
    } catch (err) {
      out.hidden = true;
      toast(err.message, 'danger', 5000);
    }
  });
}

export async function renderAccessPanel(box) {
  if (!box) return;
  try {
    const res = await fetch('/api/access', { cache: 'no-store' });
    const d = await res.json();
    if (!res.ok) throw new Error(d.error || 'Could not load sign-up settings.');
    paint(box, d);
  } catch (err) {
    box.innerHTML = `<h3 class="h5 mb-2">Sign-ups and daily limits</h3><div class="alert alert-warning small">${escapeHtml(err.message)}</div>`;
  }
}
