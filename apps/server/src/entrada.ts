/* Carpeta vigilada (igual que en el sistema de Luis): cada Excel que llega a app/data/entrada se reconoce por su
   contenido y se carga solo.
   - Lista de precios del ERP → se carga de inmediato.
   - Ventas y existencia → se guardan en «pendientes» hasta que llega la pareja del mismo módulo; entonces se crea
     la carga (con el período que dice el .json que deja el bot, o el que dice el nombre del archivo).
   Lo que se cargó se mueve a data/procesados/AAAA/MM/{tipo}_{módulo}_{fecha}_{HHmm}.xlsx.
   Lo que no sirve va a data/errores/ con un .txt que dice por qué. */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { leerReporte, parecido, tipoDeReporte, type Modulo } from '@baldera/core';
import type { Db } from './db.ts';
import * as D from './datos.ts';
import * as P from './precios.ts';

const aqui = dirname(fileURLToPath(import.meta.url));
export const DATOS = process.env.DATOS_DIR || join(aqui, '../../../data');
/* La carpeta se puede elegir desde la app («Bot ERP» → Carpeta de descargas). Si se eligió una, todo va dentro de ella:
   lo que llega, «pendientes», «procesados» y «errores». Se guarda en data/ajustes.json. */
const AJUSTES = join(DATOS, 'ajustes.json');
const elegida = (): string | null => { try { return (JSON.parse(readFileSync(AJUSTES, 'utf-8')) as { carpetaEntrada?: string }).carpetaEntrada || null; } catch { return null; } };
export let ENTRADA = '', PENDIENTES = '', PROCESADOS = '', ERRORES = '', ESTADO = '';
function usar(c: string | null) {
  ENTRADA = c || process.env.CARPETA_ENTRADA || join(DATOS, 'entrada');
  PENDIENTES = join(ENTRADA, 'pendientes');
  PROCESADOS = c ? join(c, 'procesados') : join(DATOS, 'procesados');
  ERRORES = c ? join(c, 'errores') : join(DATOS, 'errores');
  ESTADO = join(ENTRADA, '.estado.json');
}
usar(elegida());
/** Cambia la carpeta donde llegan los Excel. null = la de siempre (app\data\entrada). */
export function cambiarCarpeta(ruta: string | null) {
  const c = ruta?.trim() || null;
  if (c) {
    if (!isAbsolute(c)) throw Object.assign(new Error('Elige una carpeta completa (por ejemplo C:\\Reportes ERP).'), { statusCode: 400 });
    mkdirSync(c, { recursive: true });
    if (!statSync(c).isDirectory()) throw Object.assign(new Error('Eso no es una carpeta.'), { statusCode: 400 });
  }
  let aj: Record<string, unknown> = {}; try { aj = JSON.parse(readFileSync(AJUSTES, 'utf-8')); } catch { /* no había */ }
  mkdirSync(DATOS, { recursive: true });
  writeFileSync(AJUSTES, JSON.stringify({ ...aj, carpetaEntrada: c }, null, 2));
  usar(c); asegurar();
  return estado();
}
/** Para elegir la carpeta: las subcarpetas de una carpeta de esta PC (solo nombres de carpetas, nunca archivos). */
export function carpetasDe(ruta?: string) {
  const unidades = 'CDEFGHIJ'.split('').map(l => `${l}:\\`).filter(u => { try { return statSync(u).isDirectory(); } catch { return false; } });
  const base = ruta && isAbsolute(ruta) ? ruta : homedir();
  let carpetas: string[];
  try { carpetas = readdirSync(base, { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith('.') && !d.name.startsWith('$')).map(d => d.name).sort((a, b) => a.localeCompare(b)).slice(0, 300); }
  catch { throw Object.assign(new Error('No se puede abrir esa carpeta.'), { statusCode: 400 }); }
  const padre = dirname(base);
  return { ruta: base, padre: padre !== base ? padre : null, carpetas, unidades, inicio: homedir() };
}
const QUIETO_MS = 3000;            // un archivo se toma cuando lleva 3 s sin cambiar (que termine de copiarse)
const SIN_PAREJA_H = 48;           // ventas o existencia que esperan su pareja más de 48 h van a errores

type Tipo = 'ventas' | 'existencia' | 'precios';
interface Meta { tipo?: Tipo | null; modulo?: Modulo | null; /** desde la app: el módulo en el que estabas al importar (para la existencia sin módulo en el nombre) */ moduloExistencia?: Modulo | null; desde?: string | null; hasta?: string | null; reporte?: string; origen?: string; recibido?: string; archivo?: string }
export interface Hecho { archivo: string; fecha: string; estado: 'ok' | 'error' | 'esperando'; mensaje: string; tipo?: string | null; modulo?: string | null; origen?: string }

const NOMBRE_TIPO: Record<Tipo, string> = { ventas: 'Ventas', existencia: 'Existencia', precios: 'Lista de precios' };
const NOMBRE_MOD: Record<Modulo, string> = { ep: 'Equipos propios', claro: 'Claro', acc: 'Accesorios' };
const esExcel = (f: string) => /\.(xlsx|xls)$/i.test(f) && !f.startsWith('~$') && !f.startsWith('.');
const leerJson = <T,>(ruta: string, defecto: T): T => { try { return JSON.parse(readFileSync(ruta, 'utf-8')) as T; } catch { return defecto; } };
const hoyIso = () => new Date().toISOString();

function asegurar() { for (const d of [ENTRADA, PENDIENTES, PROCESADOS, ERRORES]) mkdirSync(d, { recursive: true }); }
function libre(ruta: string) {
  if (!existsSync(ruta)) return ruta;
  const ext = extname(ruta), base = ruta.slice(0, -ext.length);
  for (let n = 2; ; n++) if (!existsSync(`${base} (${n})${ext}`)) return `${base} (${n})${ext}`;
}
function mover(origen: string, destino: string) { mkdirSync(dirname(destino), { recursive: true }); const d = libre(destino); renameSync(origen, d); return d; }
function quitarMeta(archivo: string) { try { unlinkSync(archivo + '.json'); } catch { /* no había */ } }

/** Lo que se sabe de un archivo: el .json del bot, o lo que dice su nombre («ventas_ep 2026-08-01 a 2026-11-26.xlsx»). */
function metaDe(ruta: string): Meta {
  const m = leerJson<Meta>(ruta + '.json', {});
  const n = basename(ruta).toLowerCase();
  const tipo = m.tipo ?? (/\bventas?\b|ventas_/.test(n) ? 'ventas' : /existencia/.test(n) ? 'existencia' : /precio|report_xls/.test(n) ? 'precios' : null);
  const modulo = m.modulo ?? (/(^|[\s_-])ep([\s_.-]|$)|equipos?[\s_]propios/.test(n) ? 'ep' : /claro/.test(n) ? 'claro' : /acc(esorios)?([\s_.-]|$)/.test(n) ? 'acc' : null);
  const f = n.match(/(\d{4}-\d{2}-\d{2})\s*(?:a|al|_|-|hasta)\s*(\d{4}-\d{2}-\d{2})/);
  return { ...m, tipo, modulo, desde: m.desde ?? f?.[1] ?? null, hasta: m.hasta ?? f?.[2] ?? null };
}

function registrar(h: Hecho) {
  const est = leerJson<{ ultimos: Hecho[]; revision?: string }>(ESTADO, { ultimos: [] });
  est.ultimos = [h, ...est.ultimos].slice(0, 60);
  writeFileSync(ESTADO, JSON.stringify(est, null, 2));
}
function aErrores(ruta: string, motivo: string, meta: Meta): Hecho {
  const destino = mover(ruta, join(ERRORES, basename(ruta)));
  writeFileSync(destino + '.txt', `${motivo}\r\n\r\nArchivo: ${basename(ruta)}\r\nFecha: ${new Date().toLocaleString('es-DO')}\r\n`);
  quitarMeta(ruta);
  const h: Hecho = { archivo: basename(ruta), fecha: hoyIso(), estado: 'error', mensaje: motivo, tipo: meta.tipo, modulo: meta.modulo, origen: meta.origen };
  registrar(h);
  return h;
}
function archivar(ruta: string, tipo: Tipo, modulo?: Modulo | null) {
  const d = new Date(), p = (x: number) => String(x).padStart(2, '0');
  const nombre = `${tipo}${modulo ? '_' + modulo : ''}_${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${extname(ruta).toLowerCase()}`;
  quitarMeta(ruta);
  return mover(ruta, join(PROCESADOS, String(d.getFullYear()), p(d.getMonth() + 1), nombre));
}

/** De qué módulo es una existencia que llegó sin decirlo (p. ej. «ExportXls(5).xlsx», tal como sale del ERP).
 *  No se mira si los artículos empiezan con «EP»: la existencia ya viene filtrada por módulo desde el ERP.
 *  1) Se compara con la última existencia cargada de cada módulo: si se parece mucho más a una, es de ese módulo.
 *  2) Si no: en qué módulo ya se conocen sus artículos (si casi todos están en uno solo).
 *  Si no está claro, no se adivina. */
async function moduloAdivinado(db: Db, datos: Uint8Array): Promise<{ modulo: Modulo | null; vacia: boolean; porque: string }> {
  let nueva: ReturnType<typeof leerReporte>;
  try { nueva = leerReporte(datos); } catch { return { modulo: null, vacia: false, porque: 'no se pudo leer.' }; }
  if (!nueva.filas.length) return { modulo: null, vacia: true, porque: '' };
  const pct = (x: number) => `${Math.round(x * 100)} %`;

  const ultimas = await db.q<{ modulo: Modulo; archivo_existencia: Uint8Array; creado: string }>(
    `select distinct on (modulo) modulo, archivo_existencia, creado from cargas where archivo_existencia is not null order by modulo, creado desc`);
  const notas: { modulo: Modulo; p: number }[] = [];
  for (const u of ultimas) { try { notas.push({ modulo: u.modulo, p: parecido(nueva, leerReporte(u.archivo_existencia)) }); } catch { /* una carga vieja que no se lee */ } }
  notas.sort((a, b) => b.p - a.p);
  const [mejor, segunda] = notas;
  if (mejor && mejor.p >= 0.6 && mejor.p - (segunda?.p ?? 0) >= 0.15)
    return { modulo: mejor.modulo, vacia: false, porque: `se parece ${pct(mejor.p)} a la última de ${NOMBRE_MOD[mejor.modulo]}${segunda ? ` (y ${pct(segunda.p)} a la de ${NOMBRE_MOD[segunda.modulo]})` : ''}.` };

  // según en qué módulo ya se conocen sus artículos
  const codigos = [...new Set(nueva.filas.map(f => f.codigo))];
  const n: Record<Modulo, number> = { claro: 0, ep: 0, acc: 0 };
  for (const r of await db.q<{ modulo: Modulo; n: number }>(
    `select modulo, count(distinct codigo)::int as n from articulos where codigo = any($1::text[]) group by modulo`, [codigos]))
    if (r.modulo in n) n[r.modulo] = r.n;
  const conocidos = n.claro + n.ep + n.acc;
  const m = (Object.keys(n) as Modulo[]).find(k => conocidos && n[k] >= conocidos * 0.8) ?? null;
  if (m) return { modulo: m, vacia: false, porque: `${n[m]} de sus ${codigos.length} artículos ya estaban en ${NOMBRE_MOD[m]}.` };
  const parecidos = notas.length ? ` Se parece ${notas.slice(0, 2).map(x => `${pct(x.p)} a la última de ${NOMBRE_MOD[x.modulo]}`).join(' y ')}.` : '';
  return { modulo: null, vacia: false, porque: (conocidos
    ? `sus artículos están en varios módulos (${(Object.keys(n) as Modulo[]).filter(k => n[k]).map(k => `${NOMBRE_MOD[k]}: ${n[k]}`).join(', ')}).`
    : 'no se parece a ninguna existencia cargada antes y ninguno de sus artículos se conoce todavía.') + parecidos };
}

/** Toma un archivo de la carpeta de entrada. */
async function procesarArchivo(db: Db, ruta: string) {
  const meta = metaDe(ruta);
  let datos: Uint8Array;
  try { datos = new Uint8Array(readFileSync(ruta)); } catch { return; }   // abierto en Excel: se intenta en la próxima vuelta
  const tipo = (tipoDeReporte(datos) ?? meta.tipo) as Tipo | null;
  if (!tipo) return aErrores(ruta, 'No se reconoce el archivo: no es el reporte de ventas, el de existencia ni la lista de precios del ERP.', meta);
  if (meta.tipo && meta.tipo !== tipo) return aErrores(ruta, `Se esperaba «${NOMBRE_TIPO[meta.tipo]}» y el archivo es «${NOMBRE_TIPO[tipo]}». Revisa el reporte del bot.`, meta);
  if (tipo === 'precios') {
    try {
      // lo que se importa a mano desde la app se usa al momento; lo que llega solo (bot, carpeta) espera «Actualizar»
      const aMano = meta.origen === 'web';
      const r = await P.guardarListaErp(db, basename(ruta), datos, !aMano);
      archivar(ruta, 'precios');
      registrar({ archivo: basename(ruta), fecha: hoyIso(), estado: 'ok', tipo, origen: meta.origen, mensaje: `Lista de precios ${aMano ? 'actualizada' : 'lista para colocar'}: ${r.ep} de Equipos propios, ${r.claro} de Claro, ${r.acc} accesorios, y el costo de ${r.costoClaro} equipos de Claro, ${r.costoEp} propios y ${r.costoAcc} accesorios.` });
    } catch (e) { aErrores(ruta, (e as Error).message, { ...meta, tipo }); }
    return;
  }
  // la existencia es de un módulo; las ventas (la facturación) se sacan una sola vez y sirven para todos.
  // Si no lo dice el nombre (p. ej. «ExportXls(3).xlsx», tal como sale del ERP), se mira qué artículos trae.
  let nota = '';
  // importada desde la app: es del módulo en el que estabas (no depende de lo que haya guardado en la base)
  if (!meta.modulo && tipo === 'existencia' && meta.moduloExistencia) meta.modulo = meta.moduloExistencia;
  if (!meta.modulo && tipo === 'existencia') {
    const g = await moduloAdivinado(db, datos);
    if (g.vacia) return aErrores(ruta, 'Esta existencia está vacía: solo trae los títulos, ningún artículo. Vuelve a sacarla del ERP y revisa los filtros (Marca, Proveedor, Estado, Origen…).', { ...meta, tipo });
    if (!g.modulo) return aErrores(ruta, `No se sabe de qué módulo es esta existencia: ${g.porque} Ponle en el nombre _claro, _ep o _acc (por ejemplo «existencia_claro.xlsx»), o descárgala con el bot.`, { ...meta, tipo });
    meta.modulo = g.modulo;
    nota = ` Se reconoció como ${NOMBRE_MOD[g.modulo]}: ${g.porque}`;
  }
  // unas ventas generales nuevas reemplazan a las que había
  if (tipo === 'ventas' && !meta.modulo) for (const p of pendientes()) if (p.tipo === 'ventas' && !p.modulo) archivar(p.ruta, 'ventas');
  // a pendientes, con lo que se sabe, hasta que llegue su pareja
  const destino = mover(ruta, join(PENDIENTES, basename(ruta)));
  writeFileSync(destino + '.json', JSON.stringify({ ...meta, tipo, recibido: hoyIso(), archivo: basename(destino) }, null, 2));
  quitarMeta(ruta);
  registrar({ archivo: basename(ruta), fecha: hoyIso(), estado: 'esperando', tipo, modulo: meta.modulo, origen: meta.origen,
    mensaje: tipo === 'ventas' && !meta.modulo ? 'Ventas recibidas (sirven para todos los módulos): se juntan con la existencia de cada módulo.'
      : `${NOMBRE_TIPO[tipo]} de ${NOMBRE_MOD[meta.modulo!]} recibido: espera ${tipo === 'ventas' ? 'la existencia' : 'las ventas'} para cargar.${nota}` });
}

function pendientes(): (Meta & { ruta: string })[] {
  if (!existsSync(PENDIENTES)) return [];
  return readdirSync(PENDIENTES).filter(esExcel).map(f => ({ ...leerJson<Meta>(join(PENDIENTES, f + '.json'), {}), ruta: join(PENDIENTES, f), archivo: f }))
    .sort((a, b) => (b.recibido ?? '').localeCompare(a.recibido ?? ''));
}

/** Si ya están ventas y existencia del mismo módulo, se crea la carga. */
async function juntarParejas(db: Db) {
  const ps = pendientes();
  for (const modulo of ['ep', 'claro', 'acc'] as Modulo[]) {
    // las ventas de ese módulo, o las generales (una sola facturación para todos los módulos)
    const v = ps.find(p => p.modulo === modulo && p.tipo === 'ventas') ?? ps.find(p => !p.modulo && p.tipo === 'ventas'), e = ps.find(p => p.modulo === modulo && p.tipo === 'existencia');
    if (!v || !e) continue;
    const general = !v.modulo;
    const desde = v.desde ?? e.desde, hasta = v.hasta ?? e.hasta;
    if (!desde || !hasta) { aErrores(v.ruta, 'Falta el período de las ventas (desde y hasta). Descárgalo con el bot, o pon las fechas en el nombre: «ventas_ep 2026-08-01 a 2026-11-26.xlsx».', v); continue; }
    const dias = Math.round((Date.parse(hasta) - Date.parse(desde)) / 86400000) + 1;
    try {
      const r = await D.guardarCarga(db, { modulo, desde, hasta, dias,
        ventas: { nombre: v.archivo ?? basename(v.ruta), datos: new Uint8Array(readFileSync(v.ruta)) },
        existencia: { nombre: e.archivo ?? basename(e.ruta), datos: new Uint8Array(readFileSync(e.ruta)) }, revision: null,
        // si una de las dos se importó a mano desde la app, se usa al momento (sin pulsar «Actualizar»)
        colocada: v.origen === 'web' || e.origen === 'web', origen: v.origen ?? e.origen ?? 'carpeta' });
      // las generales se quedan para la existencia de los otros módulos; se archiva una copia
      if (general) { copyFileSync(v.ruta, join(PROCESADOS, `ventas_${modulo}_${hoyIso().slice(0, 10)}${extname(v.ruta).toLowerCase()}`)); writeFileSync(v.ruta + '.json', JSON.stringify({ ...v, usado: true }, null, 2)); }
      else archivar(v.ruta, 'ventas', modulo);
      archivar(e.ruta, 'existencia', modulo);
      // los dos .json de pendientes se borran al archivar
      registrar({ archivo: `${v.archivo} + ${e.archivo}`, fecha: hoyIso(), estado: 'ok', tipo: 'carga', modulo, origen: v.origen ?? e.origen,
        mensaje: `${NOMBRE_MOD[modulo]} ${r.colocada ? 'actualizado' : 'listo: pulsa «Actualizar» para usarlo'} (${desde} a ${hasta}, ${dias} días): ${r.resumen.articulos} artículos, ${r.resumen.totales.ventas} vendidas.` });
    } catch (err) {
      const msg = (err as Error).message;
      aErrores(v.ruta, `No se pudo cargar: ${msg}`, v); aErrores(e.ruta, `No se pudo cargar: ${msg}`, e);
    }
  }
  // los que esperan su pareja demasiado tiempo
  for (const p of pendientes()) if (p.recibido && Date.now() - Date.parse(p.recibido) > SIN_PAREJA_H * 3600_000)
    if (p.tipo === 'ventas' && !p.modulo && (p as { usado?: boolean }).usado) archivar(p.ruta, 'ventas');   // ya se usaron: se guardan
    else aErrores(p.ruta, `Llegó ${p.tipo === 'ventas' ? 'el reporte de ventas' : 'la existencia'} de ${NOMBRE_MOD[p.modulo as Modulo] ?? p.modulo}, pero en ${SIN_PAREJA_H} h no llegó ${p.tipo === 'ventas' ? 'la existencia' : 'el de ventas'}.`, p);
}

let corriendo = false;
/** Una vuelta: toma lo que llegó y junta las parejas. */
export async function procesar(db: Db) {
  if (corriendo) return;
  corriendo = true;
  try {
    asegurar();
    const ahora = Date.now();
    for (const f of readdirSync(ENTRADA).filter(esExcel)) {
      const ruta = join(ENTRADA, f);
      try { if (ahora - statSync(ruta).mtimeMs < QUIETO_MS) continue; } catch { continue; }
      await procesarArchivo(db, ruta);
    }
    await juntarParejas(db);
    const est = leerJson<{ ultimos: Hecho[]; revision?: string }>(ESTADO, { ultimos: [] });
    writeFileSync(ESTADO, JSON.stringify({ ...est, revision: hoyIso() }, null, 2));
  } finally { corriendo = false; }
}

/** Archivos subidos desde la web (arrastrados a «Carpeta de entrada»): se dejan en la carpeta y se procesan al momento. */
export async function recibir(db: Db, archivos: { nombre: string; datos: Uint8Array }[], extra: { modulo?: Modulo | null; moduloExistencia?: Modulo | null; desde?: string | null; hasta?: string | null }) {
  asegurar();
  for (let n = 0; corriendo && n < 300; n++) await new Promise(r => setTimeout(r, 100));
  corriendo = true;
  // las ventas del ERP no traen las fechas y en la app no se preguntan: si no llegan, se usa lo mismo que la última carga
  // (tantos días como ella, hasta hoy) y, si todavía no hay ninguna, los últimos 3 meses como el ERP («Meses» = 3)
  if (!extra.desde || !extra.hasta) {
    const [u] = await db.q<{ dias: number }>('select dias from cargas where colocada and dias > 0 order by creado desc limit 1');
    const p = u ? periodoRelativo({ dias: u.dias, hasta: 'hoy' }, new Date()) : periodoRelativo({ meses: 3 }, new Date());
    extra = { ...extra, desde: p.desde, hasta: p.hasta };
  }
  try {
    for (const a of archivos) {
      const limpio = basename(a.nombre).replace(/[^\p{L}\p{N} ._()-]/gu, '_').slice(-120) || 'archivo.xlsx';
      if (!esExcel(limpio)) throw Object.assign(new Error(`"${a.nombre}" no es un Excel (.xlsx o .xls).`), { statusCode: 400 });
      const ruta = libre(join(ENTRADA, limpio));
      const meta: Meta = { origen: 'web' };
      if (extra.modulo) meta.modulo = extra.modulo;
      if (extra.moduloExistencia) meta.moduloExistencia = extra.moduloExistencia;
      if (extra.desde && extra.hasta) { meta.desde = extra.desde; meta.hasta = extra.hasta; }
      writeFileSync(ruta + '.json', JSON.stringify(meta, null, 2));
      writeFileSync(ruta, a.datos);
      await procesarArchivo(db, ruta);
    }
    await juntarParejas(db);
  } finally { corriendo = false; }
  return estado();
}

export function estado() {
  asegurar();
  const est = leerJson<{ ultimos: Hecho[]; revision?: string }>(ESTADO, { ultimos: [] });
  return {
    ruta: ENTRADA, carpetaProcesados: PROCESADOS, carpetaErrores: ERRORES, revision: est.revision ?? null,
    esperando: readdirSync(ENTRADA).filter(esExcel),
    pendientes: pendientes().map(p => ({ archivo: p.archivo, tipo: p.tipo, modulo: p.modulo, desde: p.desde, hasta: p.hasta, recibido: p.recibido, origen: p.origen })),
    ultimos: est.ultimos,
    errores: existsSync(ERRORES) ? readdirSync(ERRORES).filter(esExcel).sort().reverse().slice(0, 20) : [],
  };
}

export function iniciarVigilancia(db: Db, log: (m: string) => void) {
  asegurar();
  const vuelta = () => procesar(db).catch(e => log('Carpeta de entrada: ' + (e as Error).message));
  setTimeout(vuelta, 3000);
  setInterval(vuelta, 10_000);
  log(`Carpeta vigilada: ${ENTRADA}`);
}

/** «Borrar datos»: se vacía lo que esperaba en la carpeta de entrada (pendientes, errores y lo último que llegó).
    Lo archivado en «procesados» se queda: son copias de los Excel originales. */
export function vaciar() {
  asegurar();
  for (const dir of [ENTRADA, PENDIENTES, ERRORES]) for (const f of readdirSync(dir)) {
    const r = join(dir, f);
    try { if (statSync(r).isFile()) unlinkSync(r); } catch { /* en uso o ya no está */ }
  }
}

/** Cuando se indica a mano el período de las ventas (el ERP no lo trae y el bot no lo pudo leer): las últimas ventas que
    fueron a «errores» por eso vuelven a la carpeta con su período, y se cargan. */
export type PeriodoRel = { meses?: number; dias?: number; hasta?: 'ayer' | 'hoy' };
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** Igual que el bot: «Meses» del ERP → día 1 del mes de hace N-1 meses hasta ese día; o «hace N días hasta ayer/hoy». */
export function periodoRelativo(rel: PeriodoRel, hoy: Date) {
  if (rel.meses) return { desde: iso(new Date(hoy.getFullYear(), hoy.getMonth() - (rel.meses - 1), 1)), hasta: iso(hoy) };
  const fin = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() - (rel.hasta === 'hoy' ? 0 : 1));
  return { desde: iso(new Date(fin.getFullYear(), fin.getMonth(), fin.getDate() - ((rel.dias ?? 118) - 1))), hasta: iso(fin) };
}

export function recuperarVentas(rel: PeriodoRel) {
  asegurar();
  const candidatas = readdirSync(ERRORES).filter(f => esExcel(f) && /^ventas/i.test(f))
    .map(f => ({ f, t: statSync(join(ERRORES, f)).mtimeMs })).filter(x => Date.now() - x.t < 3 * 86400_000).sort((a, b) => b.t - a.t);
  const ultima = candidatas[0];
  if (!ultima) return null;
  const { desde, hasta } = periodoRelativo(rel, new Date(ultima.t));   // el período del día en que bajó
  const destino = libre(join(ENTRADA, ultima.f));
  writeFileSync(destino + '.json', JSON.stringify({ tipo: 'ventas', modulo: null, desde, hasta, origen: 'bot' }, null, 2));
  renameSync(join(ERRORES, ultima.f), destino);
  try { unlinkSync(join(ERRORES, ultima.f + '.txt')); } catch { /* no había */ }
  // las otras ventas que fallaron por lo mismo ya no hacen falta
  for (const x of candidatas.slice(1)) { try { unlinkSync(join(ERRORES, x.f)); unlinkSync(join(ERRORES, x.f + '.txt')); } catch { /* ya no está */ } }
  return basename(destino);
}
