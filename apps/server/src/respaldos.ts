/* Respaldos automáticos de la base de datos.
   - PostgreSQL: pg_dump en formato personalizado (.dump). La contraseña va por variable de entorno, no en la línea de comandos.
   - PGlite (base de prueba): copia comprimida de la carpeta de datos (.tar.gz).
   Se guarda uno al arrancar si el último tiene más de 24 h, y luego uno cada día a la hora RESPALDO_HORA.
   Se conservan los últimos RESPALDOS_MANTENER. */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Db } from './db.ts';

const aqui = dirname(fileURLToPath(import.meta.url));
export const DIR_RESPALDOS = process.env.RESPALDOS_DIR || join(aqui, '../../../respaldos');
const MANTENER = Number(process.env.RESPALDOS_MANTENER || 30);
const HORA = Number(process.env.RESPALDO_HORA || 22);

function pgDump(): string {
  if (process.env.PG_DUMP) return process.env.PG_DUMP;
  for (const v of ['18', '17', '16']) { const p = `C:\\Program Files\\PostgreSQL\\${v}\\bin\\pg_dump.exe`; if (existsSync(p)) return p; }
  return 'pg_dump';
}

export function listarRespaldos() {
  if (!existsSync(DIR_RESPALDOS)) return [];
  return readdirSync(DIR_RESPALDOS).filter(f => /^asistente_.*\.(dump|tar\.gz)$/.test(f))
    .map(f => { const s = statSync(join(DIR_RESPALDOS, f)); return { archivo: f, fecha: s.mtime.toISOString(), bytes: s.size }; })
    .sort((a, b) => b.fecha.localeCompare(a.fecha));
}

function limpiar() {
  for (const r of listarRespaldos().slice(MANTENER)) { try { unlinkSync(join(DIR_RESPALDOS, r.archivo)); } catch { /* ya no existe */ } }
}

export async function respaldarAhora(db: Db): Promise<{ archivo: string; bytes: number }> {
  mkdirSync(DIR_RESPALDOS, { recursive: true });
  const sello = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '').replace(/^(\d{8})/, '$1_');
  if (db.tipo === 'pglite') {
    const archivo = `asistente_prueba_${sello}.tar.gz`;
    const datos = await db.volcar!();
    writeFileSync(join(DIR_RESPALDOS, archivo), datos);
    limpiar();
    return { archivo, bytes: datos.length };
  }
  const url = new URL(process.env.DATABASE_URL!);
  const password = decodeURIComponent(url.password); url.password = '';
  const archivo = `asistente_${sello}.dump`, destino = join(DIR_RESPALDOS, archivo);
  await new Promise<void>((ok, mal) => {
    const p = spawn(pgDump(), ['-F', 'c', '-f', destino, '--dbname', url.toString()], { env: { ...process.env, PGPASSWORD: password }, windowsHide: true });
    let err = ''; p.stderr.on('data', d => { err += d; });
    p.on('error', e => mal(new Error('No se pudo ejecutar pg_dump: ' + e.message)));
    p.on('close', c => c === 0 ? ok() : mal(new Error('pg_dump falló: ' + err.trim())));
  });
  limpiar();
  return { archivo, bytes: statSync(destino).size };
}

export function iniciarRespaldos(db: Db, log: (m: string) => void) {
  const hacer = (motivo: string) => respaldarAhora(db)
    .then(r => { log(`Respaldo (${motivo}): ${r.archivo} · ${(r.bytes / 1024 / 1024).toFixed(1)} MB`); return db.q('insert into eventos (tipo, detalle) values ($1,$2)', ['respaldo', JSON.stringify({ ...r, motivo })]); })
    .catch(e => log('Respaldo falló: ' + (e as Error).message));
  const ultimo = listarRespaldos()[0];
  if (!ultimo || Date.now() - Date.parse(ultimo.fecha) > 24 * 3600 * 1000) void hacer('al arrancar');
  const programar = () => {
    const ahora = new Date(), prox = new Date(ahora); prox.setHours(HORA, 0, 0, 0);
    if (prox <= ahora) prox.setDate(prox.getDate() + 1);
    setTimeout(() => { void hacer('diario'); programar(); }, prox.getTime() - ahora.getTime()).unref();
  };
  programar();
}
