import { writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const raw = execFileSync(
  'docker',
  ['compose', 'exec', '-T', 'postgres', 'psql', '-U', 'filmgo', '-d', 'filmgo', '-t', '-A', '-c', "SELECT payload::text FROM community_catalog WHERE id='stats';"],
  { cwd: root, encoding: 'utf8' },
).trim();

const d = JSON.parse(raw);
const incoming = d.stats && typeof d.stats === 'object' ? d.stats : {};
const out = {};
for (const [key, value] of Object.entries(incoming)) {
  if (!key.includes('/')) continue;
  const slug = key.slice(key.indexOf('/') + 1);
  const dest = `filmgo/${slug}`;
  const prev = out[dest] ?? {};
  if (value && typeof value === 'object') {
    for (const [metric, n] of Object.entries(value)) {
      if (typeof n === 'number' && Number.isFinite(n)) prev[metric] = (prev[metric] ?? 0) + n;
    }
  }
  out[dest] = prev;
}
d.stats = out;

const file = new URL('./.stats-rewritten.json', import.meta.url);
writeFileSync(file, JSON.stringify(d));
execFileSync(
  'docker',
  [
    'compose',
    'exec',
    '-T',
    'postgres',
    'psql',
    '-U',
    'filmgo',
    '-d',
    'filmgo',
    '-c',
    `UPDATE community_catalog SET payload = '${JSON.stringify(d).replace(/'/g, "''")}'::jsonb, updated_at = ${Date.now()} WHERE id = 'stats';`,
  ],
  { cwd: root, encoding: 'utf8', stdio: 'inherit' },
);
console.log('stats keys', Object.keys(out).sort());
