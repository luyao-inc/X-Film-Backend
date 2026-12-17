/**
 * Brand rewrites for community tutorial copy imported into Postgres.
 * OpenFilm / FilmGo → xfilm; drop GitHub and openfilm.dev jump links (they leave xfilm for the old site).
 *
 * Also inbound-rewrites hosted skill index fields (`via` / `repo`) so desktop Discover (hard-cut to
 * `via: xfilm`) accepts rows still stored or mirrored from OpenFilm / FilmGo.
 */

const GITHUB_HREF = /^https?:\/\/(?:www\.)?github\.com\b/i;
const OPENFILM_SITE_HREF = /^https?:\/\/(?:www\.)?openfilm\.dev\b/i;
const DROP_SITE_HREF = (href: string) => GITHUB_HREF.test(href) || OPENFILM_SITE_HREF.test(href);
const LEGACY_VIA = new Set(['openfilm', 'filmgo']);
const HOSTED_REPO = /^https?:\/\/(?:www\.)?(?:openfilm\.dev|xfilm\.dev)\/@([^/?#]+)/i;

/**
 * Display copy: OpenFilm / openfilm / openflim / FilmGo / filmgo → xfilm.
 * Leaves `openfilm.dev` alone so link-stripping can still match the old host.
 */
export function rewriteBrandText(input: string): string {
  return String(input || '')
    .replace(/openflim/gi, 'xfilm')
    .replace(/openfilm(?!\.dev)/gi, 'xfilm')
    .replace(/filmgo/gi, 'xfilm');
}

/**
 * Hosted community rows (skills + films) must advertise `via: xfilm` + `https://xfilm.dev/@owner`.
 * Legacy OpenFilm / FilmGo values are rewritten on the way out of the API.
 * GitHub-backed rows are left alone.
 */
export function rewriteHostedSkillFields(
  entry: Record<string, unknown>,
  owner?: string,
): Record<string, unknown> {
  const next = { ...entry };
  const handle =
    (typeof owner === 'string' && owner.trim()) ||
    (typeof next.owner === 'string' && next.owner.trim()) ||
    (typeof next.by === 'string' && next.by.trim()) ||
    '';
  if (!handle) return next;
  const via = typeof next.via === 'string' ? next.via.trim().toLowerCase() : '';
  const repo = typeof next.repo === 'string' ? next.repo : '';
  if (/^https:\/\/github\.com\//i.test(repo)) return next;
  if (LEGACY_VIA.has(via) || via === 'xfilm' || via === '' || HOSTED_REPO.test(repo)) {
    next.via = 'xfilm';
    next.repo = `https://xfilm.dev/@${handle}`;
  }
  return next;
}

/** @deprecated alias — same rewrite applies to films (`example`) and skills. */
export const rewriteHostedEntryFields = rewriteHostedSkillFields;

/** Remove markdown links that point at GitHub or openfilm.dev; tidy leftover separators and empty parentheses. */
export function stripGithubMarkdownLinks(input: string): string {
  let out = String(input || '');
  /* whole parenthetical that only held an openfilm.dev / GitHub jump: （[社区页面](https://openfilm.dev/…)） */
  out = out.replace(/[（(]\s*\[[^\]]*\]\(\s*https?:\/\/(?:www\.)?(?:github\.com|openfilm\.dev)[^)]*\)\s*[）)]/gi, '');
  out = out.replace(/\[[^\]]*\]\(\s*https?:\/\/(?:www\.)?(?:github\.com|openfilm\.dev)[^)]*\)/gi, '');
  out = out.replace(/\s*·\s*(?=[）)\]])/g, '');
  out = out.replace(/([（(])\s*·\s*/g, '$1');
  out = out.replace(/\s*·\s*·\s*/g, ' · ');
  out = out.replace(/[（(]\s*[）)]/g, '');
  out = out.replace(/[ \t]{2,}/g, ' ');
  out = out.replace(/ *\n/g, '\n');
  return out;
}

export function rewriteTutorialMarkdown(input: string): string {
  return stripGithubMarkdownLinks(rewriteBrandText(input));
}

function rewriteInlineNodes(nodes: unknown): unknown[] {
  if (!Array.isArray(nodes)) return [];
  const out: unknown[] = [];
  for (const node of nodes) {
    if (!node || typeof node !== 'object') {
      out.push(node);
      continue;
    }
    const n = node as Record<string, unknown>;
    if (n.type === 'link' && typeof n.href === 'string' && DROP_SITE_HREF(n.href)) {
      /* Drop GitHub / openfilm.dev jumps (labels were typically "GitHub" or "社区页面"). */
      continue;
    }
    if (n.type === 'link') {
      const content = rewriteInlineNodes(n.content);
      out.push({ ...n, href: n.href, content });
      continue;
    }
    if (typeof n.text === 'string') {
      out.push({ ...n, text: rewriteBrandText(n.text) });
      continue;
    }
    const next = { ...n };
    if ('content' in next) next.content = rewriteInlineNodes(next.content);
    if ('children' in next) next.children = rewriteBlockNodes(next.children);
    out.push(next);
  }
  /* Collapse leftover " · " and empty （） that sat around dropped site links. */
  const cleaned: unknown[] = [];
  for (let i = 0; i < out.length; i++) {
    const node = out[i];
    if (!node || typeof node !== 'object') { cleaned.push(node); continue; }
    const n = node as Record<string, unknown>;
    if (n.type === 'text' && typeof n.text === 'string') {
      const t = n.text.trim();
      if (t === '·') {
        const prev = cleaned[cleaned.length - 1];
        const next = out[i + 1];
        const prevLink = prev && typeof prev === 'object' && (prev as { type?: string }).type === 'link';
        const nextGoneOrEnd = !next || (typeof next === 'object' && (next as { type?: string }).type === 'text' && /^\s*[）)]/.test(String((next as { text?: string }).text || '')));
        if (prevLink && nextGoneOrEnd) continue;
      }
      /* “（” immediately followed by “）” after a dropped 社区页面 link */
      if (/[（(]\s*$/.test(n.text)) {
        const next = out[i + 1];
        if (next && typeof next === 'object' && (next as { type?: string }).type === 'text'
          && /^\s*[）)]/.test(String((next as { text?: string }).text || ''))) {
          const lead = n.text.replace(/[（(]\s*$/, '');
          const trail = String((next as { text: string }).text).replace(/^\s*[）)]/, '');
          if (lead) cleaned.push({ ...n, text: rewriteBrandText(lead) });
          if (trail) cleaned.push({ ...(next as object), text: rewriteBrandText(trail) });
          i += 1;
          continue;
        }
      }
    }
    cleaned.push(node);
  }
  return cleaned;
}

/** BlockNote tables keep `content: { type: 'tableContent', rows }` — not an inline array. */
function rewriteTableContent(content: unknown): unknown {
  if (!content || typeof content !== 'object' || Array.isArray(content)) return content;
  const c = content as Record<string, unknown>;
  if (c.type !== 'tableContent' || !Array.isArray(c.rows)) return content;
  return {
    ...c,
    rows: c.rows.map((row) => {
      if (!row || typeof row !== 'object') return row;
      const r = row as Record<string, unknown>;
      if (!Array.isArray(r.cells)) return row;
      return {
        ...r,
        cells: r.cells.map((cell) => {
          /* cell is InlineContent[] or a tableCell object with its own content */
          if (Array.isArray(cell)) return rewriteInlineNodes(cell);
          if (!cell || typeof cell !== 'object') return cell;
          const cellObj = cell as Record<string, unknown>;
          if ('content' in cellObj) return { ...cellObj, content: rewriteInlineNodes(cellObj.content) };
          return cell;
        }),
      };
    }),
  };
}

function rewriteBlockNodes(nodes: unknown): unknown[] {
  if (!Array.isArray(nodes)) return [];
  return nodes.map((node) => {
    if (!node || typeof node !== 'object') return node;
    const n = { ...(node as Record<string, unknown>) };
    if (n.type === 'table' && 'content' in n) n.content = rewriteTableContent(n.content);
    else if ('content' in n) n.content = rewriteInlineNodes(n.content);
    if ('children' in n) n.children = rewriteBlockNodes(n.children);
    if (n.props && typeof n.props === 'object') {
      const props = { ...(n.props as Record<string, unknown>) };
      for (const [k, v] of Object.entries(props)) {
        if (typeof v === 'string') props[k] = rewriteBrandText(v);
      }
      n.props = props;
    }
    return n;
  });
}

/** Rewrite a BlockNote-style tutorial `doc` tree in place (returns a new object). */
export function rewriteTutorialDoc(doc: unknown): unknown {
  if (!doc || typeof doc !== 'object') return doc;
  const d = { ...(doc as Record<string, unknown>) };
  if (Array.isArray(d.blocks)) d.blocks = rewriteBlockNodes(d.blocks);
  return d;
}

export function rewriteTutorialDocument(tutorial: Record<string, unknown>): Record<string, unknown> {
  const next = { ...tutorial };
  for (const key of ['title', 'about', 'description', 'summary'] as const) {
    if (typeof next[key] === 'string') next[key] = rewriteBrandText(String(next[key]));
  }
  if (typeof next.body === 'string') next.body = rewriteTutorialMarkdown(String(next.body));
  if (next.doc) next.doc = rewriteTutorialDoc(next.doc);
  return next;
}
