/* Precios de suplidores: el servidor visita los enlaces guardados, lee nombre y precio de cada producto y lo guarda.
   Claro va aparte (grupo "claro"): Claro solo permite comprarle a Claro, así que sus precios solo se ven en el módulo Claro.
   Los demás suplidores (grupo "otros") se ven en Equipos propios y Accesorios. */
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { esPaginaJs, extraerPrecios, extraerPreciosJson, huellaNombre, leerListaErp, mapaEnlaces, preciosParaCuadro, type Modelo, type Modulo, type Pedido, type PrecioLeido, type PreciosCuadro } from '@baldera/core';
import type { Db } from './db.ts';
import { listarEnlaces } from './datos.ts';
import { leerConNavegador } from './navegador.ts';

export type Grupo = 'claro' | 'otros';
export const grupoDe = (m: Modulo): Grupo => m === 'claro' ? 'claro' : 'otros';
export type EstadoLectura = 'ok' | 'vacia' | 'js' | 'pdf' | 'foto' | 'login' | 'error';

const MAX_BYTES = 6 * 1024 * 1024;
const err = (msg: string, code = 400) => Object.assign(new Error(msg), { statusCode: code });

/* Para que nadie use la app para entrar a equipos de la red interna, solo se aceptan direcciones públicas.
   PRECIOS_RED_LOCAL=si lo permite (solo para pruebas). */
function ipPrivada(ip: string): boolean {
  const v4 = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  if (isIP(v4) === 4) {
    const [a, b] = v4.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  const x = ip.toLowerCase();
  return x === '::1' || x === '::' || x.startsWith('fc') || x.startsWith('fd') || x.startsWith('fe80');
}
export function validarUrlTexto(u: string): URL {
  let url: URL;
  try { url = new URL(u.trim()); } catch { throw err('El enlace no es válido. Debe empezar con http:// o https://'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw err('Solo se aceptan enlaces http:// o https://');
  if (url.username || url.password) throw err('El enlace no puede llevar usuario ni contraseña.');
  return url;
}
async function validarDestino(url: URL) {
  if (process.env.PRECIOS_RED_LOCAL === 'si') return;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const ips = isIP(host) ? [host] : (await lookup(host, { all: true })).map(a => a.address);
  if (!ips.length || ips.some(ipPrivada)) throw err('Ese enlace apunta a la red interna; no se permite.');
}

async function leerCuerpo(r: Response): Promise<string> {
  if (!r.body) return '';
  const lector = r.body.getReader(), partes: Uint8Array[] = []; let total = 0;
  for (;;) {
    const { done, value } = await lector.read(); if (done) break;
    total += value.length; if (total > MAX_BYTES) { await lector.cancel(); break; }
    partes.push(value);
  }
  return new TextDecoder('utf-8').decode(Buffer.concat(partes));
}

/** Visita un enlace y lee los precios. Nunca lanza: devuelve el estado para mostrarlo en la lista de enlaces. */
export async function leerPagina(u: string): Promise<{ estado: EstadoLectura; detalle: string; items: PrecioLeido[] }> {
  try {
    let url = validarUrlTexto(u);
    for (let saltos = 0; saltos < 5; saltos++) {
      await validarDestino(url);
      const r = await fetch(url, {
        redirect: 'manual', signal: AbortSignal.timeout(20000),
        headers: { 'user-agent': 'Mozilla/5.0 (compatible; AsistenteCompras/1.0)', accept: 'text/html,application/xhtml+xml,application/json;q=0.9,application/pdf;q=0.8,*/*;q=0.5', 'accept-language': 'es-DO,es;q=0.9' },
      });
      const destino = r.headers.get('location');
      if (r.status >= 300 && r.status < 400 && destino) { url = validarUrlTexto(new URL(destino, url).toString()); continue; }
      if (r.status === 401 || r.status === 403) return { estado: 'login', detalle: `La página pide usuario o no deja entrar (${r.status}).`, items: [] };
      if (!r.ok) return { estado: 'error', detalle: `La página respondió con error ${r.status}.`, items: [] };
      const tipo = (r.headers.get('content-type') || '').toLowerCase();
      if (tipo.includes('pdf')) return { estado: 'pdf', detalle: 'Es un PDF: todavía no se leen precios de PDF.', items: [] };
      if (tipo.startsWith('image/')) return { estado: 'foto', detalle: 'Es una imagen: para leer precios de fotos hace falta OCR.', items: [] };
      const html = await leerCuerpo(r);
      // enlace de datos (JSON): lo usan las páginas que arman la lista con JavaScript
      if (tipo.includes('json') || /^\s*[[{]/.test(html)) {
        let datos: unknown = null; try { datos = JSON.parse(html); } catch { datos = null; }
        if (datos != null) {
          const items = extraerPreciosJson(datos);
          return items.length ? { estado: 'ok', detalle: `${items.length} producto(s) leídos (datos JSON).`, items }
            : { estado: 'vacia', detalle: 'Es un enlace de datos (JSON), pero no se encontró una lista con nombre y precio.', items: [] };
        }
      }
      const items = extraerPrecios(html);
      // la página no trae la lista en el HTML (la arma con JavaScript): se abre con el navegador y se copia lo que muestra
      if (!items.length && !/type=["']?password/i.test(html)) {
        const nav = await leerConNavegador(url.toString()).catch(e => ({ error: (e as Error).message }));
        if (!('error' in nav)) {
          let deDatos: PrecioLeido[] = [];
          for (const j of nav.jsons) { const l = extraerPreciosJson(j); if (l.length > deDatos.length) deDatos = l; }
          const deTexto = extraerPrecios(nav.html);
          const usados = deDatos.length >= deTexto.length ? deDatos : deTexto;
          if (usados.length) return { estado: 'ok', detalle: `${usados.length} producto(s) leídos abriendo la página con el navegador${usados === deDatos ? ' (datos de la página)' : ''}.`, items: usados };
          if (/type=["']?password/i.test(nav.html)) return { estado: 'login', detalle: 'La página pide iniciar sesión para ver los precios.', items: [] };
        }
        if (esPaginaJs(html)) return { estado: 'js', detalle: 'error' in nav
          ? `La página arma la lista con JavaScript y no se pudo abrir con el navegador: ${nav.error}`
          : 'Se abrió la página con el navegador, pero no apareció ninguna lista con nombre y precio. Puede que pida usuario o que la lista esté en otra dirección.', items: [] };
      }
      if (!items.length) return /type=["']?password/i.test(html)
        ? { estado: 'login', detalle: 'La página pide iniciar sesión para ver los precios.', items: [] }
        : { estado: 'vacia', detalle: 'No se encontraron precios. Puede que la página los cargue con JavaScript o que pida usuario.', items: [] };
      return { estado: 'ok', detalle: `${items.length} producto(s) leídos.`, items };
    }
    return { estado: 'error', detalle: 'Demasiadas redirecciones.', items: [] };
  } catch (e) {
    const m = (e as Error).name === 'TimeoutError' ? 'La página tardó demasiado en responder.' : (e as Error).message;
    return { estado: 'error', detalle: m, items: [] };
  }
}

/* ---------------- base de datos ---------------- */
export interface Fuente { id: number; nombre: string; url: string; grupo: Grupo; activo: boolean; estado: EstadoLectura | null; detalle: string | null; leida: string | null; tipo: 'enlace' | 'foto'; vigencia?: string | null; listaId?: number | null }
export interface ItemPrecio { id: number; fuente: number; nombre: string; precio: number; anterior: number | null; visto: string; modulo: string | null; modeloId: string | null; vinculo: 'pendiente' | 'confirmado' | 'ignorado'; codigo: string | null }

/** Accesorios enlazados: en la comparativa son un solo equipo (el del principal). Los precios de los suplidores que estaban
 *  unidos al otro nombre también cuentan. Solo cambia lo que se devuelve: al quitar el enlace todo vuelve a estar como antes. */
function unirEnlazadosEnLista(erp: { codigo: string; base: string; enlazado?: string }[], items: { modeloId: string | null }[], memoria: { modeloId: string | null }[], enlaces: Map<string, string>) {
  if (!enlaces.size) return;
  const baseDe = new Map(erp.map(a => [a.codigo, a.base])), nuevas = new Map<string, string>();   // principal → su equipo en la lista
  for (const a of erp) { const p = enlaces.get(a.codigo); if (p && !nuevas.has(p)) nuevas.set(p, baseDe.get(p) ?? a.base); }
  const cambio = new Map<string, string>();
  for (const a of erp) { const p = enlaces.get(a.codigo); if (!p) continue; const b = nuevas.get(p)!; if (b !== a.base) cambio.set(a.base, b); a.enlazado = a.base; a.base = b; }
  for (const a of erp) if (!enlaces.has(a.codigo)) cambio.delete(a.base);   // otro artículo sin enlazar sigue con ese nombre
  for (const x of [...items, ...memoria]) if (x.modeloId && cambio.has(x.modeloId)) x.modeloId = cambio.get(x.modeloId)!;
}

/** Enlaces del grupo del módulo y sus productos: los pendientes de vincular y los vinculados a este módulo. */
export async function listar(db: Db, modulo: Modulo) {
  const grupo = grupoDe(modulo);
  const fuentes = await db.q<Fuente>(`select f.id, f.nombre, f.url, f.grupo, f.activo, f.estado, f.detalle, f.leida, f.tipo, l.vigencia::text as vigencia, l.id as "listaId"
    from precio_fuentes f left join lateral (select id, vigencia from precio_listas where fuente_id = f.id order by vigencia desc nulls last, id desc limit 1) l on true
    where f.grupo = $1 order by f.nombre`, [grupo]);
  const items = await db.q<ItemPrecio>(`
    select i.id, i.fuente_id as fuente, i.nombre, i.precio::float8 as precio, i.codigo, i.visto, i.modulo, i.modelo_id as "modeloId", i.vinculo,
      (select r.anterior::float8 from precio_registro r where r.fuente_id = i.fuente_id and r.nombre = i.nombre order by r.visto desc, r.id desc limit 1) as anterior
    from precio_items i join precio_fuentes f on f.id = i.fuente_id
    where f.grupo = $1 and (i.vinculo = 'pendiente' or i.modulo = $2) order by i.nombre`, [grupo, modulo]);
  const [lista] = await db.q<{ nombre: string; creado: string; resumen: unknown }>('select nombre, creado, resumen from erp_listas where colocada order by creado desc limit 1');
  const erp = await db.q<{ codigo: string; descripcion: string; base: string; importe: number; marca: string; tipo: string; red: string; costo: number | null; fechaCosto: string | null; enlazado?: string }>(
    `select p.codigo, p.descripcion, p.base, p.importe::float8 as importe, p.marca, p.tipo, p.red, c.costo::float8 as costo, c.fecha as "fechaCosto"
     from erp_precios p left join erp_costos c on c.modulo = p.modulo and c.codigo = p.codigo where p.modulo = $1 order by p.base, p.codigo`, [modulo]);
  const memoria = await db.q<{ huella: string; modeloId: string | null; vinculo: 'confirmado' | 'ignorado'; ejemplo: string; creado: string }>(
    'select huella, modelo_id as "modeloId", vinculo, ejemplo, creado from precio_memoria where modulo = $1 order by creado desc', [modulo]);
  if (modulo === 'acc') unirEnlazadosEnLista(erp, items, memoria, mapaEnlaces(await listarEnlaces(db, modulo)));
  // contra qué se comparan los suplidores: en Accesorios, tu costo (si la lista cargada ya lo trae); en lo demás, tu precio
  const contra: 'costo' | 'precio' = modulo === 'acc' && erp.some(a => a.costo != null) ? 'costo' : 'precio';
  return { grupo, modulo, contra, fuentes, items, lista: lista ?? null, erp, memoria };
}

/** Sube la lista de precios del ERP: reemplaza la anterior entera. */
/* ---------------- historial de precios (precio_registro) ---------------- */
type Q = <T = Record<string, unknown>>(sql: string, p?: unknown[]) => Promise<T[]>;
export type Cambio = 'nuevo' | 'subio' | 'bajo';
export interface Cambios { nuevos: number; subieron: number; bajaron: number }
export const sinCambios = (): Cambios => ({ nuevos: 0, subieron: 0, bajaron: 0 });
export function contar(c: Cambios, x: Cambio | null) { if (x === 'nuevo') c.nuevos++; else if (x === 'subio') c.subieron++; else if (x === 'bajo') c.bajaron++; }
/** Anota el precio de un producto de un suplidor si es la primera vez que se ve o si cambió. */
export async function anotarPrecio(q: Q, f: { id: number; nombre: string; grupo: string }, nombre: string, precio: number): Promise<Cambio | null> {
  const [u] = await q<{ precio: number }>('select precio::float8 as precio from precio_registro where fuente_id = $1 and nombre = $2 order by visto desc, id desc limit 1', [f.id, nombre]);
  if (u && u.precio === precio) return null;
  await q('insert into precio_registro (grupo, fuente_id, fuente, nombre, precio, anterior) values ($1,$2,$3,$4,$5,$6)', [f.grupo, f.id, f.nombre, nombre, precio, u ? u.precio : null]);
  return !u ? 'nuevo' : precio > u.precio ? 'subio' : 'bajo';
}
/** La lista del ERP: se anota cada artículo cuyo precio cambió (la primera vez, todos). */
async function anotarErp(q: Q, articulos: { modulo: string; codigo: string; descripcion: string; importe: number }[]) {
  const ult = new Map((await q<{ codigo: string; precio: number }>(
    'select distinct on (codigo) codigo, precio::float8 as precio from precio_registro where fuente_id is null order by codigo, visto desc, id desc')).map(r => [r.codigo, r.precio]));
  const nuevos = articulos.filter(a => a.importe > 0 && ult.get(a.codigo) !== a.importe);
  const c = sinCambios();
  for (let k = 0; k < nuevos.length; k += 200) {
    const parte = nuevos.slice(k, k + 200);
    await q(`insert into precio_registro (grupo, fuente_id, fuente, nombre, modulo, codigo, precio, anterior) values ${parte.map((_, j) => `($${j * 7 + 1}, null, ${Array.from({ length: 6 }, (_, x) => '$' + (j * 7 + x + 2)).join(',')})`).join(',')}`,
      parte.flatMap(a => [a.modulo === 'claro' ? 'claro' : 'otros', 'Lista del ERP', a.descripcion, a.modulo, a.codigo, a.importe, ult.get(a.codigo) ?? null]));
  }
  for (const a of nuevos) { const u = ult.get(a.codigo); contar(c, u == null ? 'nuevo' : a.importe > u ? 'subio' : 'bajo'); }
  return c;
}
/** Todo el historial de un módulo: los suplidores de su grupo y la lista del ERP de ese módulo. */
export async function registroPrecios(db: Db, modulo: Modulo) {
  return db.q<{ id: number; fuenteId: number | null; fuente: string; nombre: string; codigo: string | null; precio: number; anterior: number | null; visto: string }>(
    `select id, fuente_id as "fuenteId", fuente, nombre, codigo, precio::float8 as precio, anterior::float8 as anterior, visto from precio_registro
     where (fuente_id is not null and grupo = $1) or (fuente_id is null and modulo = $2) order by visto desc, id desc limit 8000`, [grupoDe(modulo), modulo]);
}

export async function guardarListaErp(db: Db, nombre: string, datos: Uint8Array, enEspera = false) {
  const r = leerListaErp(datos);
  if (!r.articulos.length && !r.costos.length) throw err('La lista no trae artículos con precio (columna "importe") ni costos (columna "costo").');
  const resumen = { filas: r.filas, sinPrecio: r.sinPrecio, ep: r.articulos.filter(a => a.modulo === 'ep').length, claro: r.articulos.filter(a => a.modulo === 'claro').length, acc: r.articulos.filter(a => a.modulo === 'acc').length, costoClaro: r.costos.filter(c => c.modulo === 'claro').length, costoAcc: r.costos.filter(c => c.modulo === 'acc').length, costoEp: r.costos.filter(c => c.modulo === 'ep').length };
  if (enEspera && !(await db.q('select 1 from erp_listas where colocada limit 1')).length) enEspera = false;   // la primera lista se usa ya
  if (enEspera) {   // llegó sola: se guarda el archivo y se aplica al pulsar «Actualizar»
    await db.tx(async q => {
      await q('delete from erp_listas where not colocada');
      await q('insert into erp_listas (nombre, resumen, colocada, archivo) values ($1,$2,false,$3)', [nombre.slice(0, 200), JSON.stringify(resumen), datos]);
    });
    return resumen;
  }
  await db.tx(async q => {
    await q('delete from erp_listas where not colocada');   // la que esperaba es más vieja que esta
    await q('delete from erp_precios');
    for (let k = 0; k < r.articulos.length; k += 300) {
      const parte = r.articulos.slice(k, k + 300);
      await q(`insert into erp_precios (modulo, codigo, descripcion, base, importe, marca, tipo, red) values ${parte.map((_, j) => `(${Array.from({ length: 8 }, (_, c) => '$' + (j * 8 + c + 1)).join(',')})`).join(',')}`,
        parte.flatMap(a => [a.modulo, a.codigo, a.descripcion, a.base, a.importe, a.marca, a.tipo, a.red]));
    }
    await q('delete from erp_costos');
    for (let k = 0; k < r.costos.length; k += 300) {
      const parte = r.costos.slice(k, k + 300);
      await q(`insert into erp_costos (modulo, codigo, costo, fecha) values ${parte.map((_, j) => `($${j * 4 + 1},$${j * 4 + 2},$${j * 4 + 3},$${j * 4 + 4})`).join(',')}`, parte.flatMap(c => [c.modulo, c.codigo, c.costo, c.fecha || null]));
    }
    await q('insert into erp_listas (nombre, resumen) values ($1,$2)', [nombre.slice(0, 200), JSON.stringify(resumen)]);
    Object.assign(resumen, { cambios: await anotarErp(q, r.articulos) });
  });
  return resumen;
}

/** Para el Excel de la compra: los precios de cada modelo.
 *  Un pedido ya enviado sale con los precios que se guardaron ese día. */
export async function datosCuadro(db: Db, p: Pedido): Promise<(g: Modelo) => PreciosCuadro> {
  const datos = await listar(db, p.modulo);
  const costos = new Map((await db.q<{ codigo: string; costo: number; fecha: string | null }>('select codigo, costo::float8 as costo, fecha from erp_costos where modulo = $1', [p.modulo])).map(c => [c.codigo, c]));
  type Guardado = { erp: number | null; costo?: number; suplidores: { fuente: string; precio: number }[] };
  const guardado = new Map(p.estado !== 'enviado' ? [] : (await db.q<{ codigo: string; precios: Guardado | null }>('select codigo, precios from pedido_lineas where pedido_id = $1', [p.id])).flatMap(l => l.precios ? [[l.codigo, l.precios] as const] : []));
  const codigos = (g: Modelo) => g.variantes.flatMap(v => [v.codigo, ...(v.partes ?? []).map(x => x.codigo)]);
  return g => {
    const hoy = preciosParaCuadro(datos, g, costos), x = codigos(g).map(c => guardado.get(c)).find(Boolean);
    return x ? { codigo: hoy.codigo, venta: x.erp && (p.modulo !== 'claro' || x.erp > 100) ? x.erp : null, costo: x.costo ?? hoy.costo, suplidores: x.suplidores ?? [] } : hoy;
  };
}

/** Costo (sin ITBIS) de cada equipo de Claro, de la última lista del ERP colocada. */
export async function costosClaro(db: Db) {
  const [lista] = await db.q<{ nombre: string; creado: string }>('select nombre, creado from erp_listas where colocada order by creado desc limit 1');
  const filas = await db.q<{ codigo: string; costo: number; fecha: string | null }>(`select codigo, costo::float8 as costo, fecha from erp_costos where modulo = 'claro'`);
  return { lista: lista ?? null, costos: Object.fromEntries(filas.map(f => [f.codigo, { costo: f.costo, fecha: f.fecha }])) as Record<string, { costo: number; fecha: string | null }> };
}

export async function listaEnEspera(db: Db) {
  const [l] = await db.q<{ id: number; nombre: string; creado: string; resumen: { ep: number; claro: number; acc: number } }>('select id, nombre, creado, resumen from erp_listas where not colocada order by creado desc limit 1');
  return l ?? null;
}
/** Aplica la lista en espera: reemplaza la de precios del ERP (la anterior queda registrada en erp_listas). */
export async function colocarLista(db: Db, id: number) {
  const [l] = await db.q<{ nombre: string; archivo: Uint8Array }>('select nombre, archivo from erp_listas where id = $1 and not colocada', [id]);
  if (!l) throw err('Esa lista ya se colocó o ya no existe.', 404);
  const r = await guardarListaErp(db, l.nombre, new Uint8Array(l.archivo));
  await db.q('delete from erp_listas where id = $1', [id]);
  return r;
}
export async function descartarLista(db: Db, id: number) { await db.q('delete from erp_listas where id = $1 and not colocada', [id]); }

export async function crearFuente(db: Db, b: { nombre: string; url: string; grupo: Grupo }) {
  const nombre = String(b.nombre ?? '').trim().slice(0, 80);
  if (!nombre) throw err('Escribe el nombre del suplidor.');
  if (b.grupo !== 'claro' && b.grupo !== 'otros') throw err('Elige si el enlace es de Claro o de otro suplidor.');
  const u = validarUrlTexto(String(b.url ?? '')); await validarDestino(u).catch(e => { throw err((e as Error).message); });
  const url = u.toString();
  const [f] = await db.q<Fuente>('insert into precio_fuentes (nombre, url, grupo) values ($1,$2,$3) returning id, nombre, url, grupo, activo, estado, detalle, leida, tipo', [nombre, url, b.grupo]);
  return f;
}
export async function cambiarFuente(db: Db, id: number, b: { nombre?: string; url?: string; grupo?: Grupo; activo?: boolean }) {
  const [f] = await db.q<Fuente>('select * from precio_fuentes where id = $1', [id]); if (!f) throw err('Enlace no encontrado', 404);
  const nombre = b.nombre != null ? String(b.nombre).trim().slice(0, 80) || f.nombre : f.nombre;
  let url = f.url;
  if (b.url != null) { const u = validarUrlTexto(String(b.url)); await validarDestino(u).catch(e => { throw err((e as Error).message); }); url = u.toString(); }
  const grupo = b.grupo === 'claro' || b.grupo === 'otros' ? b.grupo : f.grupo;
  const activo = typeof b.activo === 'boolean' ? b.activo : f.activo;
  await db.q('update precio_fuentes set nombre = $2, url = $3, grupo = $4, activo = $5 where id = $1', [id, nombre, url, grupo, activo]);
  // si cambia de grupo, lo vinculado a modelos del otro grupo ya no sirve
  if (grupo !== f.grupo) await db.q(`update precio_items set vinculo = 'pendiente', modulo = null, modelo_id = null where fuente_id = $1`, [id]);
}
/* ---------------- papelera ---------------- */
export const DIAS_PAPELERA = 30;
/** Tablas de un suplidor, en el orden en que se restauran (cada una depende de la anterior). */
const TABLAS_SUPLIDOR: [string, string][] = [
  ['precio_fuentes', 'id = $1'],
  ['precio_items', 'fuente_id = $1'],
  ['precio_historial', 'item_id in (select id from precio_items where fuente_id = $1)'],
  ['precio_listas', 'fuente_id = $1'],
  ['precio_lista_filas', 'lista_id in (select id from precio_listas where fuente_id = $1)'],
];
/** «Quitar» un suplidor: se guarda entero (listas, fotos, precios e historial) en la papelera y luego se borra. */
export async function borrarFuente(db: Db, id: number) {
  return db.tx(async q => {
    const [f] = await q<{ nombre: string; grupo: string; tipo: string }>('select nombre, grupo, tipo from precio_fuentes where id = $1', [id]);
    if (!f) throw err('Suplidor no encontrado', 404);
    const datos: Record<string, unknown[]> = {};
    for (const [t, cond] of TABLAS_SUPLIDOR) datos[t] = (await q<{ f: unknown[] }>(`select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) as f from ${t} x where ${cond}`, [id]))[0].f;
    const detalle = f.tipo === 'foto' ? `${datos.precio_listas.length} lista(s) por foto o PDF` : `${datos.precio_items.length} precio(s) de su página`;
    await q('insert into papelera (tipo, grupo, nombre, detalle, datos) values ($1,$2,$3,$4,$5)', ['suplidor', f.grupo, f.nombre, detalle, JSON.stringify(datos)]);
    await q('delete from precio_fuentes where id = $1', [id]);   // borra en cascada sus listas, precios e historial
    return f;
  });
}
export async function papelera(db: Db, grupo: Grupo) {
  return db.q<{ id: number; nombre: string; detalle: string | null; borrado: string; vence: string }>(
    `select id, nombre, detalle, borrado, borrado + interval '${DIAS_PAPELERA} days' as vence from papelera where tipo = 'suplidor' and grupo = $1 order by borrado desc`, [grupo]);
}
/** Devuelve el suplidor tal como estaba (mismos ids, así sus vínculos y su historial vuelven a cuadrar). */
export async function restaurar(db: Db, id: number) {
  return db.tx(async q => {
    const [p] = await q<{ nombre: string; datos: Record<string, unknown[]> }>(`select nombre, datos from papelera where id = $1 and tipo = 'suplidor'`, [id]);
    if (!p) throw err('Ya no está en la papelera.', 404);
    const fid = (p.datos.precio_fuentes?.[0] as { id?: number } | undefined)?.id;
    if (fid == null) throw err('Lo guardado está incompleto.');
    if ((await q('select 1 from precio_fuentes where id = $1', [fid])).length) throw err(`${p.nombre} ya está restaurado.`, 409);
    for (const [t] of TABLAS_SUPLIDOR) if (p.datos[t]?.length)
      await q(`insert into ${t} select * from jsonb_populate_recordset(null::${t}, $1::jsonb)`, [JSON.stringify(p.datos[t])]);
    await q('delete from papelera where id = $1', [id]);
    return { nombre: p.nombre };
  });
}
/** Lo que lleva más de DIAS_PAPELERA días en la papelera se borra para siempre. */
export async function vaciarPapelera(db: Db) {
  return (await db.q<{ id: number }>(`delete from papelera where borrado < now() - interval '${DIAS_PAPELERA} days' returning id`)).length;
}

/** Lee un enlace y guarda lo que encontró. Los precios que cambian quedan en el historial. */
export async function actualizarFuente(db: Db, id: number) {
  const [f] = await db.q<Fuente>('select * from precio_fuentes where id = $1', [id]); if (!f) throw err('Enlace no encontrado', 404);
  if (f.tipo === 'foto') throw err(`${f.nombre} se actualiza con la foto de su lista, no con un enlace.`);
  const r = await leerPagina(f.url);
  const cambios = sinCambios();
  await db.tx(async q => {
    for (const it of r.items) {
      contar(cambios, await anotarPrecio(q, f, it.nombre, it.precio));
      const [ex] = await q<{ id: number; precio: number }>('select id, precio::float8 as precio from precio_items where fuente_id = $1 and nombre = $2', [id, it.nombre]);
      if (!ex) {
        const [n] = await q<{ id: number }>('insert into precio_items (fuente_id, nombre, precio) values ($1,$2,$3) returning id', [id, it.nombre, it.precio]);
        await q('insert into precio_historial (item_id, precio) values ($1,$2)', [n.id, it.precio]);
      } else {
        await q('update precio_items set precio = $2, visto = now() where id = $1', [ex.id, it.precio]);
        if (Number(ex.precio) !== it.precio) await q('insert into precio_historial (item_id, precio) values ($1,$2)', [ex.id, it.precio]);
      }
    }
    await q('update precio_fuentes set estado = $2, detalle = $3, leida = now() where id = $1', [id, r.estado, r.detalle]);
  });
  return { id, estado: r.estado, detalle: r.detalle, productos: r.items.length, cambios };
}
export async function actualizarGrupo(db: Db, grupo: Grupo) {
  const fs = await db.q<{ id: number }>(`select id from precio_fuentes where grupo = $1 and activo and tipo = 'enlace' order by id`, [grupo]);
  const out = [];
  for (const f of fs) out.push(await actualizarFuente(db, f.id));
  return out;
}
/** «Nueva comparativa»: se borran los precios guardados de los suplidores (los viejos ya no sirven) y se vuelven
    a leer los enlaces ahora. Con `fotos`, también se quitan las listas por foto (hay que volver a subirlas).
    Los suplidores y sus enlaces se quedan. Lo que se confirmó en «Por revisar» no se pierde: está en la memoria y se vuelve a unir solo. */
export async function renovar(db: Db, grupo: Grupo, fotos: boolean) {
  await db.tx(async q => {
    await q(`delete from precio_items where fuente_id in (select id from precio_fuentes where grupo = $1 and tipo = 'enlace')`, [grupo]);
    await q(`update precio_fuentes set estado = null, detalle = null, leida = null where grupo = $1 and tipo = 'enlace'`, [grupo]);
    if (fotos) {
      await q(`delete from precio_listas where fuente_id in (select id from precio_fuentes where grupo = $1 and tipo = 'foto')`, [grupo]);
      await q(`delete from precio_items where fuente_id in (select id from precio_fuentes where grupo = $1 and tipo = 'foto')`, [grupo]);
      await q(`update precio_fuentes set estado = null, detalle = 'Sin lista: sube la foto nueva.', leida = null where grupo = $1 and tipo = 'foto'`, [grupo]);
    }
  });
  return actualizarGrupo(db, grupo);
}
/** Una vez al día: lee los enlaces activos que no se leen hace más de 20 horas. */
export async function actualizarVencidas(db: Db, log: (m: string) => void) {
  const fs = await db.q<{ id: number; nombre: string }>(`select id, nombre from precio_fuentes where activo and tipo = 'enlace' and (leida is null or leida < now() - interval '20 hours') order by id`);
  for (const f of fs) { const r = await actualizarFuente(db, f.id); log(`Precios: ${f.nombre} → ${r.detalle}`); }
}

/** Vincula un producto leído a un modelo (o lo ignora, o lo devuelve a pendiente). */
export async function vincular(db: Db, id: number, modulo: Modulo, b: { modeloId?: string | null; vinculo: 'pendiente' | 'confirmado' | 'ignorado' }) {
  const [it] = await db.q<{ grupo: Grupo; nombre: string }>('select f.grupo, i.nombre from precio_items i join precio_fuentes f on f.id = i.fuente_id where i.id = $1', [id]);
  if (!it) throw err('Producto no encontrado', 404);
  if (it.grupo !== grupoDe(modulo)) throw err(it.grupo === 'claro' ? 'Los precios de Claro solo se usan en el módulo Claro.' : 'Los precios de otros suplidores no se usan en el módulo Claro.');
  if (b.vinculo === 'confirmado' && !b.modeloId) throw err('Elige el modelo.');
  if (b.vinculo === 'pendiente') await db.q(`update precio_items set vinculo = 'pendiente', modulo = null, modelo_id = null where id = $1`, [id]);
  else await db.q('update precio_items set vinculo = $2, modulo = $3, modelo_id = $4 where id = $1', [id, b.vinculo, modulo, b.vinculo === 'confirmado' ? String(b.modeloId) : null]);
  // se recuerda: lo que llegue después con la misma huella (cualquier suplidor, cualquier lista) se une solo
  const huella = huellaNombre(it.nombre);
  if (b.vinculo === 'pendiente') await db.q('delete from precio_memoria where modulo = $1 and huella = $2', [modulo, huella]);
  else await recordar(db, modulo, huella, b.vinculo, b.vinculo === 'confirmado' ? String(b.modeloId) : null, it.nombre);
}

async function recordar(db: Db, modulo: Modulo, huella: string, vinculo: 'confirmado' | 'ignorado', modeloId: string | null, ejemplo: string) {
  await db.q(`insert into precio_memoria (modulo, huella, modelo_id, vinculo, ejemplo) values ($1,$2,$3,$4,$5)
    on conflict (modulo, huella) do update set modelo_id = excluded.modelo_id, vinculo = excluded.vinculo, ejemplo = excluded.ejemplo, creado = now()`,
    [modulo, huella, modeloId, vinculo, ejemplo.slice(0, 200)]);
}
/** «Olvidar»: la app vuelve a preguntar por ese producto (y lo que ya estaba unido por esa memoria vuelve a «Por revisar»). */
export async function olvidar(db: Db, modulo: Modulo, huella: string) {
  await db.q('delete from precio_memoria where modulo = $1 and huella = $2', [modulo, huella]);
  const items = await db.q<{ id: number; nombre: string }>(`select id, nombre from precio_items where modulo = $1 and vinculo <> 'pendiente'`, [modulo]);
  for (const i of items) if (huellaNombre(i.nombre) === huella) await db.q(`update precio_items set vinculo = 'pendiente', modulo = null, modelo_id = null where id = $1`, [i.id]);
}
/** Una vez al arrancar: lo que ya se había confirmado antes de existir la memoria, se recuerda. */
export async function sembrarMemoria(db: Db) {
  const items = await db.q<{ nombre: string; modulo: Modulo; vinculo: 'confirmado' | 'ignorado'; modelo_id: string | null }>(
    `select nombre, modulo, vinculo, modelo_id from precio_items where vinculo <> 'pendiente' and modulo is not null`);
  for (const i of items) await db.q(`insert into precio_memoria (modulo, huella, modelo_id, vinculo, ejemplo) values ($1,$2,$3,$4,$5) on conflict do nothing`,
    [i.modulo, huellaNombre(i.nombre), i.modelo_id, i.vinculo, i.nombre.slice(0, 200)]);
}
