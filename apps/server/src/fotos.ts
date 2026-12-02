/* Listas de precios por foto (lo mismo que el programa «Lista de precios», dentro de la app).
   - leerFoto: guarda la foto un rato en data/fotos-tmp y la lee con app/ocr/leer.py (OCR de Windows, 4 lecturas).
   - guardarLista: la lista revisada queda con su foto; si es la más nueva del suplidor, sus filas pasan a
     precio_items y entran en la comparativa igual que los enlaces.
   La foto nunca sale de esta PC. */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { claveFila, compararConAnterior, conItbis, libroListaFoto, nombreParaComparar, type Modulo } from '@baldera/core';
import type { Db } from './db.ts';
import { DATOS } from './entrada.ts';
import * as P from './precios.ts';
import { grupoDe } from './precios.ts';

const aqui = dirname(fileURLToPath(import.meta.url));
const PYTHON = process.platform === 'win32' ? join(aqui, '../../../bot/.venv/Scripts/python.exe') : join(aqui, '../../../bot/.venv/bin/python');
const LECTOR = join(aqui, '../../../ocr/leer.py');
const TMP = join(DATOS, 'fotos-tmp');
const err = (msg: string, code = 400) => Object.assign(new Error(msg), { statusCode: code });

/* ---------------- leer ---------------- */
const TIPOS: [string, (b: Uint8Array) => boolean][] = [
  ['jpg', b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['png', b => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47],
  ['webp', b => String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP'],
  ['gif', b => String.fromCharCode(...b.slice(0, 4)) === 'GIF8'],
  ['bmp', b => b[0] === 0x42 && b[1] === 0x4d],
];
const MIME: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp' };
const tipoDe = (b: Uint8Array) => TIPOS.find(([, ok]) => ok(b))?.[0] ?? null;
const TOKEN = /^[0-9a-f]{32}$/;

export interface FilaLeida { marca: string; modelo: string; precio: number | null; dudoso: boolean; motivo: string; columna: number; caja: [number, number, number, number] }
export interface Lectura { token: string; proveedor: string; vigencia: string; filas: FilaLeida[]; ancho: number; alto: number; segundos: number }

export const lectorDisponible = () => existsSync(PYTHON) && existsSync(LECTOR);

function limpiarTmp() {
  try { for (const f of readdirSync(TMP)) { const r = join(TMP, f); if (Date.now() - statSync(r).mtimeMs > 24 * 3600_000) unlinkSync(r); } } catch { /* no hay carpeta */ }
}

let cola: Promise<unknown> = Promise.resolve();   // una lectura a la vez: el OCR usa mucha CPU
export async function leerFoto(datos: Uint8Array): Promise<Lectura> {
  const tipo = tipoDe(datos);
  if (!tipo) throw err('Eso no es una foto (JPG, PNG, WEBP, GIF o BMP).');
  if (!lectorDisponible()) throw err('El lector de fotos no está instalado: falta app\\bot\\.venv con pillow (ver README).', 503);
  mkdirSync(TMP, { recursive: true }); limpiarTmp();
  const token = randomBytes(16).toString('hex');
  const ruta = join(TMP, `${token}.${tipo}`);
  writeFileSync(ruta, datos);
  const trabajo = cola.then(() => ejecutar(ruta));
  cola = trabajo.catch(() => null);
  const inicio = Date.now();
  const r = await trabajo as Omit<Lectura, 'token' | 'segundos'> & { error?: string };
  if (r.error) throw err(r.error);
  return { token, proveedor: r.proveedor, vigencia: r.vigencia, filas: r.filas, ancho: r.ancho, alto: r.alto, segundos: Math.round((Date.now() - inicio) / 100) / 10 };
}

function ejecutar(ruta: string): Promise<unknown> {
  return new Promise((resolver, fallar) => {
    const p = spawn(PYTHON, ['-I', LECTOR, ruta], { windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    let out = '', errTxt = '';
    const reloj = setTimeout(() => { p.kill(); fallar(err('La lectura tardó demasiado (más de 3 minutos).', 504)); }, 180_000);
    p.stdout.on('data', b => { out += String(b); });
    p.stderr.on('data', b => { errTxt += String(b); });
    p.on('close', () => {
      clearTimeout(reloj);
      try { resolver(JSON.parse(out.trim().split('\n').pop() || '{}')); }
      catch { fallar(err(`No se pudo leer la foto. ${errTxt.trim().split('\n').pop() ?? ''}`.trim(), 500)); }
    });
  });
}

/* ---------------- guardar y aplicar ---------------- */
interface FilaGuardar { marca?: string; modelo?: string; precio?: number | string | null; revisada?: boolean; duda?: string | null }
const entero = (v: unknown) => { const d = String(v ?? '').replace(/[^\d.]/g, ''); return d ? Math.round(Number(d)) : null; };

export async function guardarLista(db: Db, b: { token?: string; fuenteId?: number | null; nombre?: string; vigencia?: string | null; itbis?: boolean; filas?: FilaGuardar[] }) {
  const filas = (b.filas ?? []).map(f => ({ marca: String(f.marca ?? '').trim().slice(0, 80), modelo: String(f.modelo ?? '').trim().slice(0, 160), precio: entero(f.precio), revisada: !!f.revisada, duda: f.duda ? String(f.duda).slice(0, 300) : null }));
  if (filas.some(f => f.precio != null && !f.modelo)) throw err('Hay una fila con precio y sin modelo. Escribe el modelo o quita la fila.');
  const validas = filas.filter(f => f.modelo);
  if (!validas.length) throw err('La lista no tiene filas.');
  const vigencia = b.vigencia && /^\d{4}-\d{2}-\d{2}$/.test(b.vigencia) ? b.vigencia : null;
  let foto: Uint8Array | null = null, fotoTipo: string | null = null;
  if (b.token) {
    if (!TOKEN.test(b.token)) throw err('Foto no válida.');
    const f = existsSync(TMP) ? readdirSync(TMP).find(x => x.startsWith(b.token + '.')) : undefined;
    if (f) { foto = new Uint8Array(readFileSync(join(TMP, f))); fotoTipo = MIME[f.split('.').pop()!] ?? null; }
  }
  const id: { id: number; fuenteId: number; cambios: P.Cambios } = await db.tx(async q => {
    let fuenteId = b.fuenteId ? Number(b.fuenteId) : null;
    if (fuenteId) {
      const [f] = await q<{ tipo: string; grupo: string }>('select tipo, grupo from precio_fuentes where id = $1', [fuenteId]);
      if (!f) throw err('Suplidor no encontrado.', 404);
      if (f.tipo !== 'foto') throw err('Ese suplidor se lee por enlace. Elige uno por foto o crea uno nuevo.');
    } else {
      const nombre = String(b.nombre ?? '').trim().slice(0, 80);
      if (!nombre) throw err('Escribe el nombre del suplidor.');
      const [ya] = await q<{ id: number }>(`select id from precio_fuentes where tipo = 'foto' and lower(nombre) = lower($1)`, [nombre]);
      fuenteId = ya?.id ?? (await q<{ id: number }>(`insert into precio_fuentes (nombre, url, grupo, tipo) values ($1, '', 'otros', 'foto') returning id`, [nombre]))[0].id;
    }
    // la lista que había: se guarda una copia de sus precios en la nueva (para «qué cambió») y después se borra
    const [vieja] = await q<{ id: number; vigencia: string | null; creado: string }>('select id, vigencia::text as vigencia, creado from precio_listas where fuente_id = $1 order by vigencia desc nulls last, id desc limit 1', [fuenteId]);
    const anteriores = vieja ? (await q<{ marca: string; modelo: string; precio: string | null }>('select marca, modelo, precio from precio_lista_filas where lista_id = $1 order by orden', [vieja.id]))
      .map(f => ({ marca: f.marca, modelo: f.modelo, precio: f.precio == null ? null : Number(f.precio) })) : null;
    const [l] = await q<{ id: number }>('insert into precio_listas (fuente_id, vigencia, itbis, foto, foto_tipo, anterior_vigencia, anterior_filas) values ($1,$2,$3,$4,$5,$6,$7) returning id',
      [fuenteId, vigencia, b.itbis !== false, foto, fotoTipo, vieja ? (vieja.vigencia ?? vieja.creado.slice(0, 10)) : null, anteriores ? JSON.stringify(anteriores) : null]);
    let orden = 0;
    for (const f of validas) await q('insert into precio_lista_filas (lista_id, orden, marca, modelo, precio, clave, revisada, duda) values ($1,$2,$3,$4,$5,$6,$7,$8)',
      [l.id, orden++, f.marca, f.modelo, f.precio, claveFila(f.modelo), f.revisada, f.duda]);
    await q('delete from precio_listas where fuente_id = $1 and id <> $2', [fuenteId, l.id]);   // las viejas (y sus fotos) se van
    const cambios = await aplicar(q, fuenteId);
    return { id: l.id, fuenteId, cambios };
  });
  if (b.token) for (const f of readdirSync(TMP).filter(x => x.startsWith(b.token + '.'))) try { unlinkSync(join(TMP, f)); } catch { /* ya no está */ }
  return id;
}

type Q = <T = Record<string, unknown>>(sql: string, p?: unknown[]) => Promise<T[]>;
/** La lista más nueva del suplidor pasa a precio_items (lo que usa la comparativa). Lo que ya no está en ella se quita. */
async function aplicar(q: Q, fuenteId: number): Promise<P.Cambios> {
  const cambios = P.sinCambios();
  const [sup] = await q<{ id: number; nombre: string; grupo: string }>('select id, nombre, grupo from precio_fuentes where id = $1', [fuenteId]);
  const [l] = await q<{ id: number; vigencia: string | null; itbis: boolean }>('select id, vigencia::text as vigencia, itbis from precio_listas where fuente_id = $1 order by vigencia desc nulls last, id desc limit 1', [fuenteId]);
  if (!l) { await q('delete from precio_items where fuente_id = $1', [fuenteId]); await q(`update precio_fuentes set estado = null, detalle = null, leida = null where id = $1`, [fuenteId]); return cambios; }
  const filas = await q<{ marca: string; modelo: string; precio: string | null }>('select marca, modelo, precio from precio_lista_filas where lista_id = $1 and precio is not null order by orden', [l.id]);
  const nombres = new Set<string>();
  for (const f of filas) {
    const nombre = nombreParaComparar(f.marca, f.modelo).slice(0, 200), precio = conItbis(Number(f.precio), l.itbis);
    if (nombres.has(nombre)) continue; nombres.add(nombre);
    if (sup) P.contar(cambios, await P.anotarPrecio(q, sup, nombre, precio));
    const [ex] = await q<{ id: number; precio: string }>('select id, precio from precio_items where fuente_id = $1 and nombre = $2', [fuenteId, nombre]);
    if (!ex) {
      const [n] = await q<{ id: number }>('insert into precio_items (fuente_id, nombre, precio) values ($1,$2,$3) returning id', [fuenteId, nombre, precio]);
      await q('insert into precio_historial (item_id, precio) values ($1,$2)', [n.id, precio]);
    } else {
      await q('update precio_items set precio = $2, visto = now() where id = $1', [ex.id, precio]);
      if (Number(ex.precio) !== precio) await q('insert into precio_historial (item_id, precio) values ($1,$2)', [ex.id, precio]);
    }
  }
  const viejos = (await q<{ id: number; nombre: string }>('select id, nombre from precio_items where fuente_id = $1', [fuenteId])).filter(x => !nombres.has(x.nombre));
  for (const v of viejos) await q('delete from precio_items where id = $1', [v.id]);
  const fecha = l.vigencia ? new Date(l.vigencia + 'T00:00').toLocaleDateString('es-DO', { day: 'numeric', month: 'short', year: 'numeric' }) : 'sin fecha';
  await q(`update precio_fuentes set estado = 'ok', detalle = $2, leida = now() where id = $1`, [fuenteId, `Lista del ${fecha}: ${nombres.size} precio(s).`]);
  return cambios;
}

/* ---------------- consultar ---------------- */
export async function listasDe(db: Db, fuenteId: number) {
  return db.q<{ id: number; vigencia: string | null; creado: string; filas: number; precios: number }>(`
    select l.id, l.vigencia::text as vigencia, l.creado, count(f.orden)::int as filas, count(f.precio)::int as precios
    from precio_listas l left join precio_lista_filas f on f.lista_id = l.id where l.fuente_id = $1
    group by l.id order by l.vigencia desc nulls last, l.id desc`, [fuenteId]);
}

async function filasDe(db: Db, id: number) {
  return (await db.q<{ marca: string; modelo: string; precio: string | null; revisada: boolean; duda: string | null }>('select marca, modelo, precio, revisada, duda from precio_lista_filas where lista_id = $1 order by orden', [id]))
    .map(f => ({ ...f, precio: f.precio == null ? null : Number(f.precio) }));
}

export async function lista(db: Db, id: number) {
  const [l] = await db.q<{ id: number; fuente_id: number; nombre: string; vigencia: string | null; itbis: boolean; creado: string; con_foto: boolean;
    anterior_vigencia: string | null; anterior_filas: { marca: string; modelo: string; precio: number | null }[] | null }>(`
    select l.id, l.fuente_id, f.nombre, l.vigencia::text as vigencia, l.itbis, l.creado, l.foto is not null as con_foto,
      l.anterior_vigencia::text as anterior_vigencia, l.anterior_filas
    from precio_listas l join precio_fuentes f on f.id = l.fuente_id where l.id = $1`, [id]);
  if (!l) throw err('Lista no encontrada.', 404);
  const filas = await filasDe(db, id);
  // la anterior ya no existe: se compara con la copia de sus precios que se guardó al reemplazarla
  const comp = compararConAnterior(filas, l.anterior_filas ?? null);
  const listas = await listasDe(db, l.fuente_id);
  return {
    id: l.id, fuenteId: l.fuente_id, suplidor: l.nombre, vigencia: l.vigencia, itbis: l.itbis, creado: l.creado, conFoto: l.con_foto, enUso: listas[0]?.id === l.id,
    anterior: l.anterior_filas ? { id: 0, vigencia: l.anterior_vigencia } : null,
    filas: comp.filas.map((f, k) => ({ ...f, revisada: filas[k].revisada, duda: filas[k].duda, nombre: nombreParaComparar(f.marca, f.modelo) })),
    quitados: comp.quitados, listas,
  };
}

export async function foto(db: Db, id: number) {
  const [l] = await db.q<{ foto: Uint8Array | null; foto_tipo: string | null }>('select foto, foto_tipo from precio_listas where id = $1', [id]);
  if (!l?.foto) throw err('Esta lista no tiene foto.', 404);
  return { datos: Buffer.from(l.foto), tipo: l.foto_tipo ?? 'application/octet-stream' };
}

export async function excel(db: Db, id: number) {
  const l = await lista(db, id);
  return { nombre: `Lista ${l.suplidor} ${l.vigencia ?? ''}`.trim().replace(/[^\p{L}\p{N} ._-]/gu, '') + '.xlsx',
    datos: libroListaFoto({ suplidor: l.suplidor, vigencia: l.vigencia, itbis: l.itbis, anterior: l.anterior?.vigencia ?? (l.anterior ? 'anterior' : null), filas: l.filas, quitados: l.quitados }) };
}

/** Una vez al arrancar: si un suplidor tiene varias listas (de antes de este cambio), queda solo la más nueva,
    con la copia de los precios de la anterior para «qué cambió». */
export async function dejarSoloLaNueva(db: Db) {
  const fuentes = await db.q<{ fuente_id: number }>('select fuente_id from precio_listas group by fuente_id having count(*) > 1');
  for (const { fuente_id } of fuentes) await db.tx(async q => {
    const ls = await q<{ id: number; vigencia: string | null; creado: string }>('select id, vigencia::text as vigencia, creado from precio_listas where fuente_id = $1 order by vigencia desc nulls last, id desc', [fuente_id]);
    const [nueva, previa] = ls;
    const filas = (await q<{ marca: string; modelo: string; precio: string | null }>('select marca, modelo, precio from precio_lista_filas where lista_id = $1 order by orden', [previa.id]))
      .map(f => ({ marca: f.marca, modelo: f.modelo, precio: f.precio == null ? null : Number(f.precio) }));
    await q('update precio_listas set anterior_vigencia = $2, anterior_filas = $3 where id = $1 and anterior_filas is null', [nueva.id, previa.vigencia ?? previa.creado.slice(0, 10), JSON.stringify(filas)]);
    await q('delete from precio_listas where fuente_id = $1 and id <> $2', [fuente_id, nueva.id]);
  });
}

export async function borrarLista(db: Db, id: number) {
  await db.tx(async q => {
    const [l] = await q<{ fuente_id: number }>('delete from precio_listas where id = $1 returning fuente_id', [id]);
    if (!l) throw err('Lista no encontrada.', 404);
    await aplicar(q, l.fuente_id);   // si era la que estaba en uso, vuelve a usarse la anterior
  });
}

/** Busca un modelo en todas las listas por foto (de la más nueva a la más vieja) y en lo leído de los enlaces. */
export async function buscar(db: Db, texto: string, modulo: Modulo) {
  const trozos = texto.split(/\s+/).map(claveFila).filter(Boolean).slice(0, 6);
  if (!trozos.length) return [];
  const grupo = grupoDe(modulo);
  const params: unknown[] = [grupo];
  const cond = (col: string) => trozos.map(t => { params.push(`%${t}%`); return `${col} like $${params.length}`; }).join(' and ');
  const deFotos = await db.q<{ fuente: string; fuente_id: number; lista_id: number; fecha: string | null; marca: string; modelo: string; precio: string | null; itbis: boolean; en_uso: boolean }>(`
    select f.nombre as fuente, f.id as fuente_id, l.id as lista_id, l.vigencia::text as fecha, x.marca, x.modelo, x.precio, l.itbis,
      l.id = (select id from precio_listas where fuente_id = f.id order by vigencia desc nulls last, id desc limit 1) as en_uso
    from precio_lista_filas x join precio_listas l on l.id = x.lista_id join precio_fuentes f on f.id = l.fuente_id
    where f.grupo = $1 and ${cond(`(x.clave || lower(regexp_replace(x.marca, '[^A-Za-z0-9]', '', 'g')))`)}
    order by l.vigencia desc nulls last, l.id desc limit 200`, params);
  const params2: unknown[] = [grupo];
  const cond2 = trozos.map(t => { params2.push(`%${t}%`); return `lower(regexp_replace(i.nombre, '[^A-Za-z0-9+./"]', '', 'g')) like $${params2.length}`; }).join(' and ');
  const deEnlaces = await db.q<{ fuente: string; fuente_id: number; fecha: string; modelo: string; precio: string }>(`
    select f.nombre as fuente, f.id as fuente_id, i.visto as fecha, i.nombre as modelo, i.precio
    from precio_items i join precio_fuentes f on f.id = i.fuente_id where f.grupo = $1 and f.tipo = 'enlace' and ${cond2} order by i.precio limit 100`, params2);
  return [
    ...deFotos.map(r => ({ via: 'foto' as const, fuente: r.fuente, fuenteId: r.fuente_id, listaId: r.lista_id, fecha: r.fecha, modelo: [r.marca && !r.modelo.toLowerCase().includes(r.marca.split(/\s+/)[0].toLowerCase()) ? r.marca : '', r.modelo].filter(Boolean).join(' '),
      precio: r.precio == null ? null : conItbis(Number(r.precio), r.itbis), enUso: r.en_uso })),
    ...deEnlaces.map(r => ({ via: 'enlace' as const, fuente: r.fuente, fuenteId: r.fuente_id, listaId: null, fecha: r.fecha, modelo: r.modelo, precio: Number(r.precio), enUso: true })),
  ];
}

