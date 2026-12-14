/* Tutor dialogue, pure helper (tested in node). */

/** The lesson text worth speaking: drawings, machine blocks and markup removed. */
export function lessonForDialogue(md = '') {
  return String(md)
    .replace(/```(svg|medscene|mermaid|concepts|errors|websources)[\s\S]*?```/g, '')
    .replace(/```[\w-]*\n?/g, '')
    .replace(/\[\[SM:[A-Z]+\]\]/g, '')
    .replace(/> \[![A-Z]+\]\s*/g, '')
    .replace(/==(?:[ygpb]:)?([^=]+)==/g, '$1')
    .replace(/\[S\d+(?:\s*[,;]\s*S\d+)*\]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
