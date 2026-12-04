/*
 * Tutor dialogue: an answer rewritten as a short tutor–student conversation and read aloud with
 * two voices (the browser's own speech synthesis), with the transcript highlighted as it plays.
 * Generated once per answer and kept with it, so replaying costs nothing.
 */
import { db } from './store.js';
import { state } from './state.js';
import { escapeHtml, toast } from './ui.js';
import { generateJson, validateDialogue } from './ai-tasks.js';
import { lessonForDialogue } from './dialogue-pure.js';

function pickVoices() {
  const all = ('speechSynthesis' in window ? speechSynthesis.getVoices() : []).filter((v) => /^en(-|_|$)/i.test(v.lang));
  const pool = all.length ? all : 'speechSynthesis' in window ? speechSynthesis.getVoices() : [];
  const local = pool.filter((v) => v.localService);
  const list = local.length >= 2 ? local : pool;
  return { tutor: list[0] || null, student: list.find((v) => v !== list[0]) || list[0] || null, distinct: list.length > 1 };
}

let modal = null;
let player = null;

function ensureModal() {
  if (modal) return modal;
  const el = document.createElement('div');
  el.className = 'modal fade';
  el.id = 'dialogueModal';
  el.tabIndex = -1;
  el.setAttribute('aria-labelledby', 'dialogueTitle');
  el.innerHTML = `<div class="modal-dialog modal-dialog-scrollable"><div class="modal-content">
    <div class="modal-header"><h2 class="modal-title fs-5" id="dialogueTitle"><i class="bi bi-headphones me-2"></i>Tutor dialogue</h2>
      <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button></div>
    <div class="modal-body"><div class="dlg-lines" id="dlgLines"></div></div>
    <div class="modal-footer dlg-controls">
      <button type="button" class="btn btn-primary" data-dlg="play"><i class="bi bi-play-fill me-1"></i>Play</button>
      <button type="button" class="btn btn-outline-secondary" data-dlg="stop"><i class="bi bi-stop-fill"></i><span class="visually-hidden">Stop</span></button>
      <label class="small ms-auto">Speed <select class="form-select form-select-sm d-inline-block w-auto" data-dlg="rate"><option value="0.85">0.85×</option><option value="1" selected>1×</option><option value="1.2">1.2×</option><option value="1.45">1.45×</option></select></label>
    </div></div></div>`;
  document.body.appendChild(el);
  modal = { el, instance: bootstrap.Modal.getOrCreateInstance(el) };
  el.addEventListener('hidden.bs.modal', stop);
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-dlg]');
    if (b?.dataset.dlg === 'play') togglePlay();
    else if (b?.dataset.dlg === 'stop') stop();
    const line = e.target.closest('[data-line]');
    if (line) playFrom(Number(line.dataset.line));
  });
  el.querySelector('[data-dlg="rate"]').addEventListener('change', () => player?.playing && playFrom(player.i));
  return modal;
}

function setButton(playing) {
  const b = modal.el.querySelector('[data-dlg="play"]');
  b.innerHTML = playing ? '<i class="bi bi-pause-fill me-1"></i>Pause' : '<i class="bi bi-play-fill me-1"></i>Play';
}

function mark(i) {
  modal.el.querySelectorAll('[data-line]').forEach((n) => n.classList.toggle('speaking', Number(n.dataset.line) === i));
  modal.el.querySelector(`[data-line="${i}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function playFrom(i) {
  if (!player) return;
  speechSynthesis.cancel();
  player.i = i;
  player.playing = true;
  setButton(true);
  const voices = pickVoices();
  const rate = Number(modal.el.querySelector('[data-dlg="rate"]').value) || 1;
  const speakLine = () => {
    if (!player?.playing) return;
    if (player.i >= player.lines.length) {
      player.playing = false;
      setButton(false);
      mark(-1);
      return;
    }
    const l = player.lines[player.i];
    mark(player.i);
    const u = new SpeechSynthesisUtterance(l.text);
    const v = l.who === 'student' ? voices.student : voices.tutor;
    if (v) u.voice = v;
    // with only one voice available, pitch keeps the two speakers apart
    u.pitch = voices.distinct ? 1 : l.who === 'student' ? 1.25 : 0.9;
    u.rate = rate;
    u.onend = () => {
      if (!player?.playing) return;
      player.i++;
      speakLine();
    };
    u.onerror = u.onend;
    speechSynthesis.speak(u);
  };
  speakLine();
}

function togglePlay() {
  if (!player) return;
  if (player.playing) {
    player.playing = false;
    speechSynthesis.cancel();
    setButton(false);
  } else playFrom(player.i || 0);
}

function stop() {
  if (!player) return;
  player.playing = false;
  player.i = 0;
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  setButton(false);
  mark(-1);
}

function show(dialogue) {
  ensureModal();
  player = { lines: dialogue.lines, i: 0, playing: false };
  modal.el.querySelector('#dialogueTitle').innerHTML = `<i class="bi bi-headphones me-2"></i>${escapeHtml(dialogue.title || 'Tutor dialogue')}`;
  modal.el.querySelector('#dlgLines').innerHTML = dialogue.lines
    .map((l, i) => `<button type="button" class="dlg-line dlg-${l.who}" data-line="${i}"><b>${l.who === 'student' ? 'Student' : 'Tutor'}</b>${escapeHtml(l.text)}</button>`)
    .join('');
  setButton(false);
  modal.instance.show();
}

/** Opens (generating once if needed) the tutor dialogue for an answer message. */
export async function openDialogue(msgId, btn) {
  if (!('speechSynthesis' in window)) return toast('This browser cannot read aloud.', 'warning');
  const msg = await db.get('messages', msgId);
  if (!msg?.content) return;
  if (msg.dialogue?.lines?.length) return show(msg.dialogue);
  btn?.classList.add('busy');
  if (btn) btn.disabled = true;
  toast('Writing the dialogue…', 'info', 2500);
  try {
    const obj = await generateJson('dialogue', { text: lessonForDialogue(msg.content), title: state.chats.find((c) => c.id === msg.chatId)?.title || '' }, { accessCode: state.settings.accessCode });
    const d = validateDialogue(obj);
    if (!d) throw new Error('The dialogue came back incomplete. Try again.');
    msg.dialogue = d;
    await db.put('messages', msg);
    show(d);
  } catch (err) {
    toast(err.message, 'warning', 5000);
  } finally {
    btn?.classList.remove('busy');
    if (btn) btn.disabled = false;
  }
}
