/*
 * Concept GPS layout (no DOM): each system becomes a region; its concepts sit in rows by how
 * foundational they are (depth = longest chain of prerequisites inside the same system), so
 * the basics are at the top and what builds on them below.
 */
export const GPS = { gap: 30, r: 8, pad: 16, cols: 7 };

/** Depth of each concept within its own system (prerequisites in other systems do not count). */
export function depths(concepts) {
  const byId = new Map(concepts.map((c) => [c.id, c]));
  const memo = new Map();
  const depth = (id, seen = new Set()) => {
    if (memo.has(id)) return memo.get(id);
    if (seen.has(id)) return 0; // a cycle: treat as foundational
    seen.add(id);
    const c = byId.get(id);
    const inside = (c?.prereqs || []).filter((p) => byId.get(p)?.system === c.system);
    const d = inside.length ? 1 + Math.max(...inside.map((p) => depth(p, seen))) : 0;
    memo.set(id, d);
    return d;
  };
  for (const c of concepts) depth(c.id);
  return memo;
}

/** Regions with node positions (in each region's own coordinates) and in-system links. */
export function layoutRegions(concepts, systems, { cols = GPS.cols } = {}) {
  const d = depths(concepts);
  return systems
    .map((system) => {
      const members = concepts.filter((c) => c.system === system);
      if (!members.length) return null;
      const rows = new Map();
      for (const c of members) {
        const k = d.get(c.id) || 0;
        (rows.get(k) || rows.set(k, []).get(k)).push(c);
      }
      const nodes = [];
      let y = GPS.pad + GPS.r;
      for (const k of [...rows.keys()].sort((a, b) => a - b)) {
        const row = rows.get(k).sort((a, b) => a.name.localeCompare(b.name));
        for (let i = 0; i < row.length; i += cols) {
          const chunk = row.slice(i, i + cols);
          const offset = ((cols - chunk.length) * GPS.gap) / 2; // short rows are centred
          chunk.forEach((c, j) => nodes.push({ id: c.id, name: c.name, depth: k, x: GPS.pad + GPS.r + offset + j * GPS.gap, y }));
          y += GPS.gap;
        }
      }
      const at = new Map(nodes.map((n) => [n.id, n]));
      const links = [];
      for (const c of members) for (const p of c.prereqs || []) if (at.has(p)) links.push({ from: p, to: c.id });
      return { system, nodes, links, w: GPS.pad * 2 + GPS.r * 2 + (cols - 1) * GPS.gap, h: y - GPS.gap + GPS.r + GPS.pad };
    })
    .filter(Boolean);
}

/** Headline numbers for the map. */
export function summarise(concepts, statusOf) {
  const out = { strong: 0, moderate: 0, review: 0, critical: 0, unrated: 0 };
  for (const c of concepts) out[statusOf(c.id)] = (out[statusOf(c.id)] || 0) + 1;
  const mapped = concepts.length - out.unrated;
  return { ...out, total: concepts.length, mapped, pctStrong: mapped ? Math.round((out.strong / mapped) * 100) : 0 };
}
