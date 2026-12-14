/*
 * Memory Echo: cross-scenario recall engine.
 * Finds relevant earlier explanations from the learner's own chat history so
 * SmartMedicineLM can quote them verbatim ([M1], [M2]) and provide clickable
 * reference links back to the exact earlier clinical scenario.
 */
import { escapeHtml } from './ui.js';

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'has', 'had', 'were', 'was',
  'are', 'been', 'being', 'will', 'would', 'could', 'should', 'into', 'onto', 'over', 'under',
  'about', 'after', 'before', 'between', 'during', 'through', 'without', 'within', 'which',
  'what', 'when', 'where', 'while', 'their', 'there', 'these', 'those', 'they', 'them', 'your',
  'you', 'not', 'but', 'can', 'all', 'any', 'most', 'more', 'some', 'such', 'than', 'then',
  'also', 'only', 'very', 'just', 'like', 'make', 'made', 'does', 'did', 'doing', 'done',
  'patient', 'comes', 'office', 'clinic', 'hospital', 'emergency', 'department', 'history',
  'medical', 'examination', 'physical', 'shows', 'reveal', 'reveals', 'following', 'likely',
  'caused', 'cause', 'diagnosis', 'explain', 'teach', 'please', 'question', 'answer', 'option',
  'options', 'correct', 'wrong', 'vignette', 'scenario', 'concept', 'topic', 'step', 'usmle',
  'year', 'years', 'old', 'man', 'woman', 'boy', 'girl', 'male', 'female', 'day', 'days',
  'week', 'weeks', 'month', 'months', 'past', 'normal', 'other', 'symptoms', 'associated',
  // Generic learning / clinical framing words that otherwise cause false-positive echoes
  // (e.g. "Teach me Acute coronary syndrome from absolute zero" matching "Lesch-Nyhan Syndrome — From zero")
  'absolute', 'zero', 'scratch', 'start', 'basics', 'basic', 'first', 'principles', 'principle',
  'acute', 'chronic', 'syndrome', 'disease', 'disorder', 'condition', 'management', 'treatment',
  'therapy', 'clinical', 'approach', 'review', 'mechanism', 'pathway', 'severe', 'mild', 'moderate',
  'primary', 'secondary', 'system', 'common', 'general', 'type', 'stage', 'grade', 'class', 'level',
  'part', 'note', 'notes', 'case', 'cases', 'exam', 'board', 'high', 'yield', 'body', 'blood',
  'cell', 'cells', 'pain', 'fever', 'picture', 'story', 'know', 'nothing', 'understand', 'core',
  'clarity', 'head', 'need', 'want', 'give', 'tell', 'show', 'help', 'let', 'lets', 'real',
  'main', 'key', 'major', 'minor', 'best', 'next', 'last', 'new', 'same', 'different', 'early',
  'late', 'long', 'short', 'large', 'small', 'good', 'bad', 'well', 'still', 'back', 'down',
  'out', 'off', 'because', 'since', 'until', 'every', 'each', 'both', 'here', 'today', 'now',
  'cre', 'mdc', 'ghana', 'primaries', 'mcq', 'mcqs', 'presenting', 'presents', 'presentation',
  'sign', 'signs', 'finding', 'findings', 'test', 'tests', 'lab', 'labs', 'result', 'results',
  'patient\'s', 'using', 'used', 'take', 'takes', 'look', 'looks', 'seen', 'find', 'found',
  'breakdown', 'similar', 'previous', 'candidate', 'highlight', 'clues', 'clue', 'important',
  'prior', 'knowledge', 'jargon', 'jargons', 'clearly', 'happening', 'explaining', 'explanation',
  'explanations', 'differently', 'remember', 'assume', 'follow', 'study', 'studying', 'learn',
  'learning', 'lesson', 'lessons', 'student', 'students', 'doctor', 'clinician', 'response',
  'responses', 'answers', 'questions', 'tissue', 'organ', 'fluid', 'muscle', 'nerve', 'vessel',
  'protein', 'pressure', 'symptom', 'topic', 'topics', 'idea', 'ideas', 'core', 'point', 'points',
]);

const PROMPT_BOILERPLATE_RE =
  /\b(from absolute zero|from zero|from scratch|no prior knowledge|like i have no knowledge|first principles|step by step|simpler terms|plain english|follow similar breakdown|do not assume i know|remember i am an exam candidate)\b/gi;

/** Extracts meaningful medical/domain tokens (preserving hyphenated markers like il-2, cd28, hla-b). */
export function medicalTokens(text = '') {
  const clean = String(text || '')
    .replace(PROMPT_BOILERPLATE_RE, ' ')
    .toLowerCase()
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#*_>`~[\]()]/g, ' ');
  const raw = clean.match(/[a-z0-9]+(?:-[a-z0-9]+)*/g) || [];
  const out = [];
  for (const tok of raw) {
    if (tok.length < 3 && !/^(cd|il|ig|b7|bp|hr|rr|t3|t4|ph|k|na|ca|cl|mg|tb|ra|ms|mi|pe|hf|dm)$/.test(tok)) continue;
    if (/^\d+$/.test(tok)) continue;
    if (!STOPWORDS.has(tok)) out.push(tok);
    if (tok.includes('-')) {
      for (const part of tok.split('-')) {
        if (part.length >= 3 && !/^\d+$/.test(part) && !STOPWORDS.has(part)) out.push(part);
      }
    }
  }
  return out;
}

/** Strips fenced blocks and markdown syntax so verbatim quotes read cleanly. */
function cleanProse(md = '') {
  return String(md || '')
    .replace(/```[\s\S]*?```/g, '\n')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s*\[![A-Z]+\]\s*/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/==(?:[a-z]:)?([^=]+)==/gi, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Picks the 1–2 highest-overlap verbatim sentences from an earlier explanation. */
export function extractBestExcerpt(content = '', querySet = new Set(), maxChars = 180) {
  const prose = cleanProse(content);
  if (!prose) return '';
  const sentences = prose
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 35 && s.length <= 360 && !/^(offline answer|educational|sources\b)/i.test(s));
  if (!sentences.length) return prose.slice(0, maxChars).trim();

  let bestIdx = 0;
  let bestScore = -1;
  sentences.forEach((s, i) => {
    const toks = new Set(medicalTokens(s));
    let hits = 0;
    for (const t of toks) if (querySet.has(t)) hits++;
    const score = hits * 3 + (s.length >= 60 && s.length <= 220 ? 0.5 : 0);
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  });

  let excerpt = sentences[bestIdx];
  if (excerpt.length < 110 && sentences[bestIdx + 1] && excerpt.length + sentences[bestIdx + 1].length + 1 <= maxChars) {
    excerpt = `${excerpt} ${sentences[bestIdx + 1]}`;
  }
  if (excerpt.length > maxChars) excerpt = `${excerpt.slice(0, maxChars - 1).trim()}…`;
  return excerpt;
}

const MAX_SCAN_MESSAGES = 150;

/**
 * Finds up to `limit` past assistant explanations across the learner's history that
 * share a genuine core medical concept or mechanism with `query` (never generic framing words).
 */
export function findMemoryEchoes(query, { currentChatId = null, chats = [], messages = [], limit = 2 } = {}) {
  const qTokens = medicalTokens(query);
  const querySet = new Set(qTokens);
  if (querySet.size < 2) return [];

  const chatMap = new Map(chats.map((c) => [c.id, c]));
  const eligible = [];
  for (const m of messages) {
    if (!m || m.role !== 'assistant' || m.error || !m.content || m.content.length < 140) continue;
    if (m.mode === 'offline') continue;
    if (currentChatId && m.chatId === currentChatId) continue; // quote earlier separate scenarios
    const chat = chatMap.get(m.chatId);
    if (chat?.archived) continue;
    eligible.push(m);
  }
  if (eligible.length > MAX_SCAN_MESSAGES) {
    eligible.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    eligible.length = MAX_SCAN_MESSAGES;
  }

  const candidates = [];
  for (const m of eligible) {
    const chat = chatMap.get(m.chatId);
    const coreIdentity = `${chat?.title || ''} ${m.concept || ''}`;
    const coreTokens = new Set(medicalTokens(coreIdentity));
    const hay = `${coreIdentity} ${m.system || ''} ${m.content.slice(0, 2800)}`;
    const docTokens = new Set(medicalTokens(hay));

    let shared = 0;
    let coreHits = 0;
    const matchedTerms = [];
    for (const t of querySet) {
      if (docTokens.has(t)) {
        shared++;
        matchedTerms.push(t);
        if (coreTokens.has(t)) coreHits++;
      }
    }
    if (shared < 2) continue;

    const overlapRatio = shared / Math.max(4, Math.min(querySet.size, 16));
    // Core-concept gate: must either match the earlier lesson's core concept/title directly
    // OR share >= 3 specific medical terms (so incidental word overlap never wastes tokens).
    if (coreHits === 0 && (shared < 3 || overlapRatio < 0.2)) continue;

    const conceptBonus = coreHits * 2.5;
    const score = shared + conceptBonus + overlapRatio * 4;
    if (score < 3.5) continue;

    const excerpt = extractBestExcerpt(m.content, querySet, 180);
    if (!excerpt) continue;

    candidates.push({
      chatId: m.chatId,
      msgId: m.id,
      chatTitle: (chat?.title || m.concept || 'Earlier case').slice(0, 75),
      concept: m.concept || '',
      system: m.system || chat?.subject || '',
      createdAt: m.createdAt || 0,
      excerpt,
      matchedTerms: matchedTerms.slice(0, 5),
      score,
    });
  }

  candidates.sort((a, b) => b.score - a.score || b.createdAt - a.createdAt);

  // At most one echo per chat so we surface diverse earlier scenarios.
  const picked = [];
  const seenChats = new Set();
  for (const c of candidates) {
    if (seenChats.has(c.chatId)) continue;
    seenChats.add(c.chatId);
    picked.push({
      tag: `M${picked.length + 1}`,
      chatId: c.chatId,
      msgId: c.msgId,
      chatTitle: c.chatTitle,
      concept: c.concept,
      system: c.system,
      createdAt: c.createdAt,
      excerpt: c.excerpt,
    });
    if (picked.length >= limit) break;
  }
  return picked;
}

/** Renders a compact collapsible Memory Echo strip so it never pushes the streaming answer off-screen. */
export function renderMemoryEchoesHtml(echoes = []) {
  if (!Array.isArray(echoes) || !echoes.length) return '';
  const items = echoes
    .map(
      (e) => `<a class="mem-echo-card" href="#/chat/${encodeURIComponent(e.chatId)}?msg=${encodeURIComponent(e.msgId)}" data-echo-chat="${escapeHtml(e.chatId)}" data-echo-msg="${escapeHtml(e.msgId)}">
        <div class="mem-echo-top">
          <span class="mem-echo-tag">${escapeHtml(e.tag)}</span>
          <b class="mem-echo-title">${escapeHtml(e.chatTitle)}</b>
          ${e.concept || e.system ? `<span class="mem-echo-meta">${escapeHtml([e.concept, e.system].filter(Boolean).join(' · '))}</span>` : ''}
          <span class="mem-echo-jump"><i class="bi bi-box-arrow-up-right"></i> Open</span>
        </div>
        <blockquote class="mem-echo-quote">“${escapeHtml(e.excerpt)}”</blockquote>
      </a>`
    )
    .join('');
  const label = echoes.length === 1 ? '1 related earlier case' : `${echoes.length} related earlier cases`;
  return `<details class="mem-echo-box" aria-label="Related earlier study notes">
    <summary class="mem-echo-head"><i class="bi bi-diagram-3"></i><span>Prior study notes · ${escapeHtml(label)}</span><i class="bi bi-chevron-down mem-echo-chev" aria-hidden="true"></i></summary>
    <div class="mem-echo-list">${items}</div>
  </details>`;
}
