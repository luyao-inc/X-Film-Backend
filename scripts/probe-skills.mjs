import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const sql = `SELECT slug, COALESCE(source_owner,''), COALESCE(payload->>'via',''), CASE WHEN payload ? 'files' THEN 'files' ELSE 'nofiles' END, COALESCE(payload->>'kind','') FROM community_entries WHERE kind='skill' ORDER BY slug`;
const rows = execFileSync(
  'docker',
  ['compose', 'exec', '-T', 'postgres', 'psql', '-U', 'filmgo', '-d', 'filmgo', '-t', '-A', '-c', sql],
  { cwd: root, encoding: 'utf8' },
)
  .trim()
  .split(/\r?\n/)
  .filter(Boolean);

const results = [];
for (const row of rows) {
  const [slug, source, via, files, kind] = row.split('|');
  let code = 'err';
  try {
    const res = await fetch(`http://127.0.0.1:5300/v1/community/skills/filmgo/${encodeURIComponent(slug)}`, {
      signal: AbortSignal.timeout(30_000),
    });
    code = String(res.status);
  } catch (e) {
    code = String(e).slice(0, 60);
  }
  results.push({ slug, source, via, files, kind, code });
  console.log(`${code}\t${files}\t${kind}\t${source}/${slug}`);
}

writeFileSync(new URL('./.skill-probe.json', import.meta.url), JSON.stringify(results, null, 2));
const bad = results.filter((r) => r.code !== '200');
console.log('\nfailing', bad.length, bad.map((r) => r.slug));
