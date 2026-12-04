/**
 * Donations go to the site owner's Paystack Payment Page. Set PAYSTACK_DONATE_URL in Vercel to the
 * page link (https://paystack.com/pay/your-page or a paystack.shop link); until then no button shows.
 * Only Paystack links are accepted, so a typo can never send learners somewhere else.
 */
export function donateUrl(env = {}) {
  const raw = String(env.PAYSTACK_DONATE_URL || '').trim();
  if (!raw) return null;
  let u;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  const ok = u.protocol === 'https:' && ((host === 'paystack.com' && /^\/pay\/[\w-]+\/?$/i.test(u.pathname)) || host === 'paystack.shop' || host.endsWith('.paystack.shop'));
  return ok ? u.toString() : null;
}
