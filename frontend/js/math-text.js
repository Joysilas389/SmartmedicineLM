/*
 * Safety net for TeX-style maths the model sometimes writes ($\text{CHA}_2\text{DS}_2$, $\ge 75$,
 * $<80\text{ bpm}$). The app has no maths renderer, so these showed raw; they are turned into
 * plain Unicode text (CHA₂DS₂, ≥ 75, <80 bpm). Code blocks are left alone, and prices such as
 * "$5 and $10" are not touched. Pure (tested in node).
 */

const SUB = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉', '+': '₊', '-': '₋', '=': '₌', '(': '₍', ')': '₎', a: 'ₐ', e: 'ₑ', o: 'ₒ', x: 'ₓ', h: 'ₕ', k: 'ₖ', l: 'ₗ', m: 'ₘ', n: 'ₙ', p: 'ₚ', s: 'ₛ', t: 'ₜ' };
const SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '+': '⁺', '-': '⁻', '=': '⁼', '(': '⁽', ')': '⁾', n: 'ⁿ', i: 'ⁱ' };

const SYMBOLS = {
  ge: '≥', geq: '≥', geqslant: '≥', le: '≤', leq: '≤', leqslant: '≤', gt: '>', lt: '<', neq: '≠', ne: '≠',
  approx: '≈', sim: '≈', times: '×', cdot: '·', div: '÷', pm: '±', mp: '∓', infty: '∞', degree: '°', circ: '°',
  to: '→', rightarrow: '→', Rightarrow: '⇒', leftarrow: '←', leftrightarrow: '↔', uparrow: '↑', downarrow: '↓',
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', Delta: 'Δ', epsilon: 'ε', theta: 'θ', kappa: 'κ', lambda: 'λ',
  mu: 'μ', pi: 'π', rho: 'ρ', sigma: 'σ', Sigma: 'Σ', tau: 'τ', phi: 'φ', chi: 'χ', omega: 'ω', Omega: 'Ω',
  percent: '%', ldots: '…', dots: '…', quad: ' ', qquad: ' ',
};

/** Turns X into ₓ/ˣ characters where Unicode has them; otherwise keeps a readable fallback. */
function script(str, map, mark) {
  const chars = [...str];
  if (chars.length && chars.every((c) => map[c])) return chars.map((c) => map[c]).join('');
  return mark === '_' ? str : `^${str}`;
}

/** Converts the inside of one $…$ expression to plain text. */
export function texToText(tex) {
  let t = String(tex);
  // \text{…}, \mathrm{…}, \textbf{…} and similar: keep the words
  for (let i = 0; i < 4; i++) t = t.replace(/\\(?:text|textrm|textit|textbf|mathrm|mathbf|mathit|operatorname|mbox)\s*\{([^{}]*)\}/g, '$1');
  t = t.replace(/\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '$1/$2');
  t = t.replace(/\\sqrt\s*\{([^{}]*)\}/g, '√($1)');
  t = t.replace(/\^\s*\{?\\circ\}?/g, '°');
  t = t.replace(/\\([%$#&_{}])/g, '$1');
  t = t.replace(/\\([,;:!> ])/g, ' ');
  t = t.replace(/\\([A-Za-z]+)/g, (m, name) => (SYMBOLS[name] !== undefined ? SYMBOLS[name] : name === 'left' || name === 'right' ? '' : m));
  t = t.replace(/_\s*\{([^{}]*)\}|_\s*([A-Za-z0-9+\-])/g, (m, a, b) => script(a ?? b, SUB, '_'));
  t = t.replace(/\^\s*\{([^{}]*)\}|\^\s*([A-Za-z0-9+\-])/g, (m, a, b) => script(a ?? b, SUP, '^'));
  t = t.replace(/[{}]/g, '');
  return t.replace(/\s{2,}/g, ' ').trim();
}

const looksLikeTex = (inner) => /[\\_^]/.test(inner) || /^[A-Za-z]$/.test(inner.trim());

/** Replaces $…$ and $$…$$ maths in Markdown text (outside code) with plain text. */
export function replaceTexMath(text) {
  const parts = String(text ?? '').split(/(^ {0,3}```[\s\S]*?^ {0,3}```[^\n]*$|`[^`\n]*`)/m);
  return parts
    .map((part, i) => {
      if (i % 2 === 1) return part; // a fenced block or inline code span
      return part
        .replace(/\$\$([^$]{1,400}?)\$\$/g, (m, inner) => (looksLikeTex(inner) ? texToText(inner) : m))
        .replace(/\$(?!\s)([^$\n]{1,160}?)(?<!\s)\$(?!\d)/g, (m, inner) => (looksLikeTex(inner) ? texToText(inner) : m));
    })
    .join('');
}
