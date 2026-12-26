/*
 * 1-tap Shareable "Exam Bottom Line" Takeaway Card (WhatsApp / Telegram / PNG).
 * Pure client-side Canvas rendering: zero AI tokens, instant (<50 ms), works 100% offline.
 */

const stripMd = (s = '') =>
  String(s)
    .replace(/==[a-z]:([^|=]+?)(?:\s*\|[^=]+?)?==/gi, '$1')
    .replace(/\[(?:S|W|M)\d+(?:\s*,\s*(?:S|W|M)\d+)*\]/g, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^>\s*/gm, '')
    .replace(/\s+/g, ' ')
    .trim();

/** Extracts { title, bottomLine, chain[] } from a lesson's Markdown (pure, testable in Node). */
export function extractTakeawayData(markdown = '', fallbackTitle = 'Medical Concept') {
  const src = String(markdown || '');

  // Title: first Markdown heading or fallback
  const headingMatch = src.match(/^#{1,3}\s+(.+)$/m);
  const title = stripMd(headingMatch ? headingMatch[1] : fallbackTitle).slice(0, 90) || 'Medical Concept';

  // Bottom line: prefer [!BOTTOMLINE], then [!ANSWER], [!SYNTHESIS], [!HIGHYIELD], [!MEMORY]
  let bottomLine = '';
  for (const tag of ['BOTTOMLINE', 'ANSWER', 'SYNTHESIS', 'HIGHYIELD', 'MEMORY']) {
    const re = new RegExp(`>\\s*\\[!${tag}\\][^\\n]*\\n((?:>[^\\n]*\\n?)+)`, 'i');
    const m = src.match(re);
    if (m) {
      bottomLine = stripMd(m[1]).slice(0, 240);
      if (bottomLine) break;
    }
  }
  if (!bottomLine) {
    // Fall back to first substantive non-heading prose sentence
    const plain = src
      .replace(/```[\s\S]*?```/g, '')
      .replace(/^#{1,6}\s+.*$/gm, '')
      .replace(/^>\s*\[![A-Z]+\].*$/gm, '');
    const sent = stripMd(plain).split(/(?<=[.!?])\s+/).find((s) => s.length >= 25);
    bottomLine = (sent || title).slice(0, 220);
  }

  // Causal chain: up to 5 crisp steps from the first ```chain block
  const chain = [];
  const cm = src.match(/```chain\s*\n([\s\S]*?)```/i);
  if (cm) {
    for (const line of cm[1].split('\n')) {
      const clean = stripMd(line.split('::')[0]).slice(0, 72);
      if (clean) chain.push(clean);
      if (chain.length >= 5) break;
    }
  }

  return { title, bottomLine, chain };
}

function wrapLines(ctx, text, maxWidth, maxLines = 6) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const test = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(test).width <= maxWidth) {
      cur = test;
    } else {
      if (cur) lines.push(cur);
      cur = w;
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length) {
    lines[maxLines - 1] = `${lines[maxLines - 1].replace(/[.,;:\s]+$/, '')}…`;
  }
  return lines;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Renders a crisp, phone-ready 900x1125 PNG takeaway card as a Blob. */
export async function renderTakeawayBlob({ markdown = '', title = '', examLabel = 'USMLE Step 1' } = {}) {
  const data = extractTakeawayData(markdown, title);
  const W = 900;
  const H = data.chain.length ? 1080 : 760;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // Background
  ctx.fillStyle = '#0f1021';
  ctx.fillRect(0, 0, W, H);

  // Subtle top radial glow
  const grad = ctx.createLinearGradient(0, 0, W, 320);
  grad.addColorStop(0, '#4c1d95');
  grad.addColorStop(1, '#1e1b4b');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, 280);

  // Exam badge pill
  const badgeText = String(examLabel || 'Medical Study').toUpperCase();
  ctx.font = '700 22px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  const bw = ctx.measureText(badgeText).width + 40;
  roundRect(ctx, 56, 48, bw, 42, 21);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.fill();
  ctx.fillStyle = '#e9d5ff';
  ctx.fillText(badgeText, 76, 77);

  // Title
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 42px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  const titleLines = wrapLines(ctx, data.title, W - 112, 3);
  let y = 148;
  for (const l of titleLines) {
    ctx.fillText(l, 56, y);
    y += 52;
  }

  // Causal chain card (if present)
  let curY = Math.max(308, y + 20);
  if (data.chain.length) {
    const chainH = data.chain.length * 70 + 64;
    roundRect(ctx, 56, curY, W - 112, chainH, 22);
    ctx.fillStyle = '#181a33';
    ctx.fill();
    ctx.strokeStyle = 'rgba(167, 139, 250, 0.28)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#c4b5fd';
    ctx.font = '700 20px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillText('MECHANISM CHAIN', 86, curY + 42);

    let sy = curY + 86;
    data.chain.forEach((step, idx) => {
      // Step circle
      ctx.beginPath();
      ctx.arc(104, sy - 8, 16, 0, Math.PI * 2);
      ctx.fillStyle = '#6d28d9';
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 18px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.fillText(String(idx + 1), 99, sy - 2);

      // Step text
      ctx.fillStyle = '#f1f5f9';
      ctx.font = '600 26px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      const stepLine = wrapLines(ctx, step, W - 220, 1)[0] || step;
      ctx.fillText(stepLine, 136, sy);

      // Connector line
      if (idx < data.chain.length - 1) {
        ctx.strokeStyle = 'rgba(167, 139, 250, 0.45)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(104, sy + 10);
        ctx.lineTo(104, sy + 44);
        ctx.stroke();
      }
      sy += 68;
    });
    curY += chainH + 28;
  }

  // Exam Bottom Line card
  const blMaxW = W - 172;
  ctx.font = '700 30px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  const blLines = wrapLines(ctx, data.bottomLine, blMaxW, 5);
  const blH = Math.max(170, blLines.length * 44 + 92);
  roundRect(ctx, 56, curY, W - 112, blH, 22);
  ctx.fillStyle = '#251a4a';
  ctx.fill();
  ctx.strokeStyle = '#a78bfa';
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.fillStyle = '#ddd6fe';
  ctx.font = '800 21px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText('EXAM BOTTOM LINE', 88, curY + 46);

  ctx.fillStyle = '#ffffff';
  ctx.font = '700 30px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  let by = curY + 94;
  for (const l of blLines) {
    ctx.fillText(l, 88, by);
    by += 44;
  }

  // Subtle footer watermark
  ctx.fillStyle = 'rgba(226, 232, 240, 0.65)';
  ctx.font = '600 22px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText('SmartMedicineLM · First-Principles Medical Tutor', 56, H - 36);

  return new Promise((resolve) => canvas.toBlob((blob) => resolve({ blob, data }), 'image/png'));
}

/** Shares the PNG via Web Share API (WhatsApp/Telegram) on phones, or downloads PNG on desktop. */
export async function shareTakeawayCard(opts) {
  const { blob, data } = await renderTakeawayBlob(opts);
  if (!blob) throw new Error('Could not create takeaway image.');
  const slug = data.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'takeaway';
  const filename = `smartmedicinelm-${slug}.png`;
  const file = new File([blob], filename, { type: 'image/png' });

  if (typeof navigator !== 'undefined' && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({
        files: [file],
        title: data.title,
        text: `${data.title} — ${data.bottomLine}`,
      });
      return 'shared';
    } catch (err) {
      if (err?.name === 'AbortError') return 'cancelled';
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return 'downloaded';
}
