/*
 * Tap-to-hear pronunciation: medical terms said out loud by the device's own speech voice
 * (no network, no cost). Used by the selection toolbar ("Say it") and flashcards.
 */
export const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;

/** Symbols read the way a clinician would say them. */
export function speakable(text = '') {
  return String(text)
    .replace(/↑/g, ' increased ')
    .replace(/↓/g, ' decreased ')
    .replace(/→/g, ' leads to ')
    .replace(/≥/g, ' at least ')
    .replace(/≤/g, ' at most ')
    .replace(/±/g, ' plus or minus ')
    .replace(/\bμg\b/g, ' micrograms ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

let voice = null;
const pickVoice = () => {
  const all = speechSynthesis.getVoices();
  voice = all.find((v) => /en[-_](US|GB)/i.test(v.lang) && /natural|premium|enhanced|google/i.test(v.name)) || all.find((v) => /^en[-_]/i.test(v.lang)) || null;
};

/** Says the text; a short single term is said a little slower, so each syllable is clear. */
export function say(text) {
  if (!canSpeak()) return false;
  const words = speakable(text);
  if (!words) return false;
  if (!voice) pickVoice();
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(words);
  if (voice) u.voice = voice;
  u.lang = voice?.lang || 'en-US';
  u.rate = words.split(' ').length <= 3 ? 0.78 : 0.95;
  speechSynthesis.speak(u);
  return true;
}
if (canSpeak()) speechSynthesis.addEventListener?.('voiceschanged', pickVoice);
