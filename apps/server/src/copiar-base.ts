/* Copia todos los datos de una base a otra (de la base de prueba PGlite a PostgreSQL).
   La de destino debe tener las mismas migraciones; se vacía antes de copiar. Los ids se conservan. */
import type { Db } from './db.ts';

const LOTE = 2000;

/** Tablas de la app ordenadas para que cada una vaya después de las que referencia. */
export async function tablasEnOrden(db: Db): Promise<string[]> {
  const tablas = (await db.q<{ t: string }>(`select table_name as t from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' and table_name <> '_migraciones' order by 1`)).map(r => r.t);
  const deps = await db.q<{ hija: string; madre: string }>(`select c.conrelid::regclass::text as hija, c.confrelid::regclass::text as madre from pg_constraint c join pg_namespace n on n.oid = c.connamespace where c.contype = 'f' and n.nspname = 'public'`);
  const quedan = new Set(tablas), orden: string[] = [];
  while (quedan.size) {
    const listas = [...quedan].filter(t => !deps.some(d => d.hija === t && d.madre !== t && quedan.has(d.madre)));
    if (!listas.length) throw new Error('Referencias circulares entre tablas: ' + [...quedan].join(', '));
    for (const t of listas) { orden.push(t); quedan.delete(t); }
  }
  return orden;
}

export interface ResultadoCopia { tablas: { tabla: string; filas: number }[]; segundos: number }

export async function copiarBase(origen: Db, destino: Db, log: (m: string) => void = () => {}): Promise<ResultadoCopia> {
  const t0 = Date.now();
  const orden = await tablasEnOrden(origen);
  const enDestino = new Set(await tablasEnOrden(destino));
  const faltan = orden.filter(t => !enDestino.has(t));
  if (faltan.length) throw new Error('A la base de destino le faltan tablas (¿otra versión?): ' + faltan.join(', '));
  const out: ResultadoCopia['tablas'] = [];
  await destino.tx(async q => {
    await q(`truncate table ${orden.map(t => `"${t}"`).join(', ')} restart identity cascade`);
    for (const t of orden) {
      const [{ n }] = await origen.q<{ n: number }>(`select count(*)::int as n from "${t}"`);
      for (let k = 0; k < n; k += LOTE) {
        const [{ f }] = await origen.q<{ f: unknown[] }>(`select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) as f from (select * from "${t}" order by 1 limit ${LOTE} offset ${k}) x`);
        await q(`insert into "${t}" select * from jsonb_populate_recordset(null::"${t}", $1::jsonb)`, [JSON.stringify(f)]);
      }
      out.push({ tabla: t, filas: n });
      if (n) log(`${t}: ${n} filas`);
    }
    // los contadores de ids siguen desde el último copiado
    const seriales = await q<{ t: string; c: string }>(`select table_name as t, column_name as c from information_schema.columns where table_schema = 'public' and column_default like 'nextval(%'`);
    for (const s of seriales) await q(`select setval(pg_get_serial_sequence('"${s.t}"', '${s.c}'), coalesce((select max("${s.c}") from "${s.t}"), 1), (select count(*) > 0 from "${s.t}"))`);
  });
  return { tablas: out, segundos: Math.round((Date.now() - t0) / 1000) };
}
