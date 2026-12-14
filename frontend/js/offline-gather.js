/* Gathers the learner's own material for an offline answer (see offline-answer.js). */
import { db } from './store.js';
import { search } from './retrieval.js';
import { graph, records, loadKnowledge } from './knowledge-store.js';
import { mastery } from './learner-model.js';
import { buildOfflineAnswer, termsOf } from './offline-answer.js';
import { scoreText } from './notebook-pure.js';
import { docsForExam, currentExam } from './exams.js';

export async function offlineAnswer(question, reason, { docIds = null } = {}) {
  await loadKnowledge();
  const docs = await db.all('documents');
  const scopedIds = docIds ?? docsForExam(docs.filter((d) => d.status === 'ready'), currentExam()).map((d) => d.id);
  let hits = [];
  if (!scopedIds || scopedIds.length) {
    try {
      hits = await search(question, { k: 10, docIds: scopedIds, minScore: 0.8 });
    } catch { /* library search is optional */ }
  }
  const passages = hits.map((h, i) => ({
    tag: `S${i + 1}`,
    docId: h.chunk.docId,
    docName: docs.find((d) => d.id === h.chunk.docId)?.title || 'Document',
    page: h.chunk.page,
    section: h.chunk.section || '',
    text: h.chunk.text,
  }));
  const terms = termsOf(question);
  const chats = new Map((await db.all('chats')).map((c) => [c.id, c]));
  const lessons = (await db.all('messages'))
    .filter((m) => m.role === 'assistant' && !m.error && m.mode !== 'offline' && m.content)
    .map((m) => ({ chatId: m.chatId, title: chats.get(m.chatId)?.title || 'Lesson', text: m.content, s: scoreText(m.content, terms) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, 12);
  const node = graph.match(question);
  const concept = node
    ? { name: node.name, system: node.system, prereqs: node.prereqs.map((id) => graph.get(id)?.name).filter(Boolean), relations: node.relations, mastery: mastery(records.get(node.id)) }
    : null;
  const cards = (await db.all('flashcards'))
    .map((c) => ({ c, s: scoreText(`${c.q} ${c.a}`, terms) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, 4)
    .map((x) => ({ q: x.c.q, a: x.c.a }));
  const out = buildOfflineAnswer({ question, reason, passages, lessons, concept, cards });
  return { ...out, sources: passages.filter((p) => out.usedTags.includes(p.tag)) };
}
