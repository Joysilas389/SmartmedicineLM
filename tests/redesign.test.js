import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateFeedback, toPublicReview, firstName, isOwner, ownerEmails, OWNER_ACTIONS } from '../api/_feedback.js';
import { tabFor, navFor, pageTabsFor, accountItems, supportCardState, SUPPORT_EVERY, TABS, STUDY_ITEMS, ME_ITEMS } from '../frontend/js/nav-items.js';
import { ecgAt, plethAt, respAt, beatClock, cardPose, ringOffset, wrap } from '../frontend/js/monitor-pure.js';
import { installKind } from '../frontend/js/install.js';
import reviewsHandler from '../api/reviews.js';

/* ---- feedback ---- */
test('feedback is validated and cleaned', () => {
  assert.equal(validateFeedback({ kind: 'nope', message: 'hello there' }).ok, false);
  assert.equal(validateFeedback({ kind: 'idea', message: 'hi' }).ok, false, 'too short');
  assert.equal(validateFeedback({ kind: 'idea', message: 'Add more renal questions', rating: 9 }).ok, false);
  const ok = validateFeedback({ kind: 'idea', message: '  Add   more renal questions\u0000 ', rating: '4' });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.message, 'Add more renal questions');
  assert.equal(ok.value.rating, 4);
  assert.equal(ok.value.publicOk, false);
  assert.equal(validateFeedback({ kind: 'praise', message: 'Great app for physiology', rating: 5, publicOk: true }).ok, false, 'public needs a first name');
  const pub = validateFeedback({ kind: 'praise', message: 'Great app for physiology', rating: 5, publicOk: true, displayName: 'ama mensah', exam: 'zzz' });
  assert.equal(pub.value.displayName, 'Ama');
  assert.equal(pub.value.exam, 'other');
  const noRating = validateFeedback({ kind: 'praise', message: 'Great app for physiology', publicOk: true, displayName: 'Ama' });
  assert.equal(noRating.value.publicOk, false, 'a review needs stars');
  assert.equal(validateFeedback({ kind: 'bug', message: 'x'.repeat(5000) }).value.message.length, 2000);
});

test('public reviews never expose more than first name and exam', () => {
  assert.equal(firstName('kofi@example.com'), 'Kofi');
  assert.doesNotMatch(firstName('<b>Eve</b> Smith'), /[<>/ ]/);
  assert.doesNotMatch(firstName('<script>x</script>'), /[<>]/);
  const r = toPublicReview({ id: 7, rating: 5, message: 'Clear and kind teaching', display_name: 'Akosua Boateng', exam: 'step2', created_at: '2026-12-01T10:00:00Z', email: 'a@b.c' });
  assert.deepEqual(Object.keys(r).sort(), ['date', 'exam', 'id', 'name', 'rating', 'text']);
  assert.equal(r.name, 'Akosua');
  assert.equal(r.exam, 'USMLE Step 2 CK');
  assert.equal(r.date, '2026-12-01');
});

test('only OWNER_EMAIL is the owner', () => {
  const env = { OWNER_EMAIL: ' Silas@Example.com , other@x.org' };
  assert.deepEqual(ownerEmails(env), ['silas@example.com', 'other@x.org']);
  assert.equal(isOwner({ email: 'silas@example.com' }, env), true);
  assert.equal(isOwner({ email: 'stranger@example.com' }, env), false);
  assert.equal(isOwner({ email: 'silas@example.com' }, {}), false);
  assert.ok(OWNER_ACTIONS.approve && OWNER_ACTIONS.done && !OWNER_ACTIONS.drop);
});

test('reviews endpoint answers an empty list without a database', async () => {
  const res = await reviewsHandler(new Request('http://x/api/reviews'));
  assert.deepEqual(await res.json(), { reviews: [] });
});

/* ---- navigation ---- */
test('the three menus agree', () => {
  assert.deepEqual(TABS.map((t) => t.id), ['today', 'chat', 'study', 'library', 'me']);
  assert.equal(tabFor('flashcards'), 'study');
  assert.equal(tabFor('sources'), 'library');
  assert.equal(tabFor('knowledge'), 'me');
  assert.equal(tabFor('settings'), 'me');
  assert.equal(navFor('sources'), 'library');
  assert.equal(navFor('knowledge'), 'progress');
  assert.equal(navFor('today'), 'today');
  assert.deepEqual(pageTabsFor('knowledge').map((t) => t.view), ['progress', 'knowledge']);
  assert.deepEqual(pageTabsFor('library').map((t) => t.view), ['library', 'sources']);
  assert.equal(pageTabsFor('today'), null);
  const views = [...STUDY_ITEMS, ...ME_ITEMS].map((i) => i.view);
  assert.equal(new Set(views).size, views.length, 'no duplicates between Study and Me');
});

test('account menu shows what applies', () => {
  const ids = (o) => accountItems(o).filter((x) => !x.divider).map((x) => x.id);
  assert.deepEqual(ids({}), ['settings', 'share']);
  assert.deepEqual(ids({ enabled: true }), ['settings', 'share', 'signin']);
  assert.deepEqual(ids({ enabled: true, user: { email: 'a' }, donate: 'https://paystack.shop/pay/x', installable: true }), ['settings', 'install', 'feedback', 'share', 'support', 'signout']);
  assert.ok(ids({ enabled: true, user: { email: 'a', owner: true } }).includes('inbox'));
});

test('the support card shows at most once a month, only for active learners', () => {
  const d = 'https://paystack.shop/pay/x';
  const now = 100 * 86400000;
  assert.equal(supportCardState({ donate: null, active: true, now }).show, false);
  assert.equal(supportCardState({ donate: d, active: false, now }).show, false);
  assert.deepEqual(supportCardState({ donate: d, active: true, now }), { show: true, markShown: true });
  assert.deepEqual(supportCardState({ donate: d, active: true, shownAt: now - 3600000, now }), { show: true, markShown: false }, 'same day: still shown');
  assert.equal(supportCardState({ donate: d, active: true, shownAt: now - 3600000, dismissedAt: now - 60000, now }).show, false, 'dismissed');
  assert.equal(supportCardState({ donate: d, active: true, shownAt: now - 5 * 86400000, now }).show, false, 'not again for a month');
  assert.equal(supportCardState({ donate: d, active: true, shownAt: now - SUPPORT_EVERY, now }).show, true);
});

/* ---- monitor and carousel maths ---- */
test('waveforms look like a heartbeat', () => {
  const peak = Math.max(...Array.from({ length: 1000 }, (_, i) => ecgAt(i / 1000)));
  assert.ok(peak > 0.9 && peak < 1.1, 'R wave about 1 mV');
  assert.ok(Math.abs(ecgAt(0.95)) < 0.01, 'flat baseline after T');
  assert.ok(ecgAt(0.33) > ecgAt(0.57) && ecgAt(0.57) > ecgAt(0.16), 'R > T > P');
  assert.ok(plethAt(0.47) > plethAt(0.66) && plethAt(0.66) > plethAt(0.9), 'pleth peak then dicrotic notch');
  assert.ok(respAt(0) < 0.01 && respAt(2) > 0.99, 'breath peaks mid-cycle at 15/min');
  const a = beatClock(10);
  assert.ok(a.beat >= 10 && a.beat <= 14 && a.phase >= 0 && a.phase < 1);
});

test('carousel poses: centre in front, neighbours turned away, far ones hidden', () => {
  const c = cardPose(0);
  assert.deepEqual([c.x, c.z, c.scale, c.opacity, c.hidden], [0, 0, 1, 1, false]);
  const r = cardPose(1);
  assert.ok(r.x > 0 && r.z < 0 && r.rotateY < 0 && r.opacity < 1);
  const l = cardPose(-1);
  assert.equal(l.x, -r.x);
  assert.equal(cardPose(3).hidden, true);
  assert.ok(cardPose(0).z_index > cardPose(1).z_index);
  assert.equal(wrap(-1, 5), 4);
  assert.equal(ringOffset(0, 4, 5), 1, 'wraps the short way round');
  assert.equal(ringOffset(3, 0, 5), -2);
});

/* ---- install ---- */
test('install path per device', () => {
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1';
  const android = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36';
  const ipad = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15';
  assert.equal(installKind(iphone, { standalone: false, canPrompt: false }), 'ios');
  assert.equal(installKind(ipad, { standalone: false, canPrompt: false, touchMac: true }), 'ios', 'iPadOS reports as a Mac');
  assert.equal(installKind(android, { standalone: false, canPrompt: true }), 'prompt');
  assert.equal(installKind(android, { standalone: false, canPrompt: false }), 'android-menu');
  assert.equal(installKind(ipad, { standalone: false, canPrompt: false, touchMac: false }), 'desktop-menu');
  assert.equal(installKind(iphone, { standalone: true }), 'installed');
});

test('share links point at the site with a clear message', async () => {
  const { shareLink, SHARE_URL } = await import('../frontend/js/social-share.js');
  assert.match(shareLink('whatsapp'), /^https:\/\/wa\.me\/\?text=.*smartmedicinelm\.vercel\.app/);
  assert.match(shareLink('telegram'), /^https:\/\/t\.me\/share\/url\?url=https%3A%2F%2Fsmartmedicinelm/);
  assert.match(shareLink('facebook'), /facebook\.com\/sharer/);
  assert.match(shareLink('x'), /^https:\/\/x\.com\/intent\/post/);
  assert.match(shareLink('email'), /^mailto:/);
  assert.equal(shareLink('nope'), undefined);
  assert.equal(SHARE_URL, 'https://smartmedicinelm.vercel.app/');
});

test('questions can focus on one Step 1 subject', async () => {
  const { buildQuestionRequest } = await import('../ai/tasks/questions.js');
  const r = buildQuestionRequest({ subject: 'Embryology', count: 3 });
  assert.ok(!r.error);
  assert.match(JSON.stringify(r.messages), /Subject: Embryology/);
  assert.match(r.system + JSON.stringify(r.messages), /"subject"/);
  const bad = buildQuestionRequest({ subject: 'Astrology', count: 3 });
  assert.ok(bad.error, 'unknown subject is ignored, so a topic is still required');
  const { normalizeQuestion } = await import('../frontend/js/question-parse.js').catch(() => ({}));
  if (normalizeQuestion) {
    const q = normalizeQuestion({ stem: 'A 23-year-old woman presents with a neck mass that moves upward on tongue protrusion. What is it?', subject: 'Embryology', options: [{ text: 'Thyroglossal duct cyst', correct: true }, { text: 'Branchial cleft cyst' }, { text: 'Cystic hygroma' }, { text: 'Lymphoma' }] });
    assert.equal(q?.subject, 'Embryology');
  }
});

test('answers know their room, so they finish cleanly', async () => {
  const { buildTeachingRequest, lengthGuide } = await import('../ai/teacher/controller.js');
  const r = buildTeachingRequest({ messages: [{ role: 'user', content: 'Explain the renin-angiotensin system' }], controls: {} });
  assert.match(r.system, /LENGTH: you have room for about \d+ words/);
  assert.match(r.system, /never stop mid-sentence/);
  assert.equal(lengthGuide('concise', 2000), '');
  assert.match(lengthGuide('continue', 8000), /more words of room/);
});
