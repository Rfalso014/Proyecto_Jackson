/* Conexión a la base de datos.
   - Con DATABASE_URL (archivo .env): PostgreSQL real (Postgres 18 de esta PC).
   - Sin DATABASE_URL: PGlite, un Postgres embebido en app/data/pglite (solo para desarrollo y pruebas). */
import { readdirSync, readFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface Db {
  q<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  tx<T>(fn: (q: Db['q']) => Promise<T>): Promise<T>;
  tipo: 'postgres' | 'pglite';
  cerrar(): Promise<void>;
  /** Solo PGlite: copia comprimida de la carpeta de datos */
  volcar?(): Promise<Uint8Array>;
}

const aqui = dirname(fileURLToPath(import.meta.url));

export async function conectar(): Promise<Db> {
  return abrir({ url: process.env.DATABASE_URL, dir: process.env.PGLITE_DIR });
}

/** Abre una base y le aplica las migraciones. url = PostgreSQL; si no, PGlite en `dir` (o en memoria con dir = 'memory://'). */
export async function abrir(o: { url?: string; dir?: string }): Promise<Db> {
  const url = o.url;
  let db: Db;
  if (url) {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({ connectionString: url, max: 8 });
    db = {
      tipo: 'postgres',
      q: async (sql, params) => (await pool.query(sql, params as unknown[])).rows,
      tx: async fn => {
        const c = await pool.connect();
        try { await c.query('begin'); const r = await fn(async (s, p) => (await c.query(s, p as unknown[])).rows); await c.query('commit'); return r; }
        catch (e) { await c.query('rollback'); throw e; } finally { c.release(); }
      },
      cerrar: () => pool.end(),
    };
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    // PGLITE_DIR permite usar otra carpeta (por ejemplo, una base de prueba que no toca los datos reales)
    const dir = o.dir || join(aqui, '../../../data/pglite'); if (!dir.startsWith('memory://')) mkdirSync(dir, { recursive: true });
    const pgl = new PGlite(dir);
    db = {
      tipo: 'pglite',
      q: async (sql, params) => (await pgl.query(sql, params as unknown[])).rows as never,
      tx: fn => pgl.transaction(async t => fn(async (s, p) => (await t.query(s, p as unknown[])).rows as never)),
      cerrar: () => pgl.close(),
      volcar: async () => new Uint8Array(await (await pgl.dumpDataDir('gzip')).arrayBuffer()),
    };
  }
  await migrar(db);
  return db;
}

async function migrar(db: Db) {
  await db.q('create table if not exists _migraciones (nombre text primary key, aplicada timestamptz not null default now())');
  const hechas = new Set((await db.q<{ nombre: string }>('select nombre from _migraciones')).map(r => r.nombre));
  const dir = join(aqui, 'migraciones');
  for (const f of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
    if (hechas.has(f)) continue;
    const sql = readFileSync(join(dir, f), 'utf-8');
    await db.tx(async q => {
      for (const s of sql.split(/;\s*(?:\r?\n|$)/).map(x => x.replace(/^\s*--.*$/gm, '').trim()).filter(Boolean)) await q(s);
      await q('insert into _migraciones (nombre) values ($1)', [f]);
    });
    console.log('Migración aplicada:', f);
  }
}
