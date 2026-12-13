import { mkdirSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import pg from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { config } from '../config.ts';

type QueryResult<T> = { rows: T[]; rowCount: number | null };

export type DbClient = {
  query: <T extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    params?: unknown[],
  ) => Promise<QueryResult<T>>;
};

const usePglite =
  process.env.USE_PGLITE === '1' ||
  !config.databaseUrl ||
  config.databaseUrl.startsWith('pglite:');

let pgPool: pg.Pool | null = null;
let pglite: PGlite | null = null;
let ready: Promise<void> | null = null;

function mapParams(text: string, params?: unknown[]) {
  // PGlite supports $1 style; keep as-is.
  return { text, params: params ?? [] };
}

async function ensureReady() {
  if (!ready) {
    ready = (async () => {
      if (usePglite) {
        let path = config.databaseUrl.startsWith('pglite:')
          ? config.databaseUrl.slice('pglite:'.length) || join(config.root, '.data', 'pglite')
          : join(config.root, '.data', 'pglite');
        if (!isAbsolute(path)) path = join(config.root, path);
        mkdirSync(path, { recursive: true });
        pglite = new PGlite(path);
        await pglite.waitReady;
        console.log(`[db] using PGlite at ${path}`);
      } else {
        pgPool = new pg.Pool({ connectionString: config.databaseUrl, max: 20 });
        console.log('[db] using PostgreSQL');
      }
    })();
  }
  await ready;
}

export async function query<T extends Record<string, unknown> = Record<string, unknown>>(
  text: string,
  params?: unknown[],
) {
  await ensureReady();
  if (pglite) {
    const { text: sql, params: values } = mapParams(text, params);
    const result = await pglite.query<T>(sql, values);
    return { rows: result.rows, rowCount: result.rows.length };
  }
  const result = await pgPool!.query<T>(text, params);
  return { rows: result.rows, rowCount: result.rowCount };
}

/** Run multi-statement SQL (migrations). */
export async function exec(sql: string) {
  await ensureReady();
  if (pglite) {
    await pglite.exec(sql);
    return;
  }
  await pgPool!.query(sql);
}

export async function withTransaction<T>(fn: (client: DbClient) => Promise<T>) {
  await ensureReady();
  if (pglite) {
    await pglite!.exec('BEGIN');
    try {
      const result = await fn({
        query: async (text, params) => {
          const r = await pglite!.query(text, params ?? []);
          return { rows: r.rows as never[], rowCount: r.rows.length };
        },
      });
      await pglite!.exec('COMMIT');
      return result;
    } catch (e) {
      await pglite!.exec('ROLLBACK');
      throw e;
    }
  }

  const client = await pgPool!.connect();
  try {
    await client.query('BEGIN');
    const result = await fn({
      query: async (text, params) => {
        const r = await client.query(text, params);
        return { rows: r.rows as never[], rowCount: r.rowCount };
      },
    });
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

export async function closeDb() {
  await ready;
  if (pgPool) await pgPool.end();
  if (pglite) await pglite.close();
}

// Compatibility export (some scripts expect pool.end)
export const pool = {
  async end() {
    await closeDb();
  },
  async query(text: string, params?: unknown[]) {
    return query(text, params);
  },
};
