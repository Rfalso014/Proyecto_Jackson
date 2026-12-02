/* Aprender cómo reparte la persona.
   - Distribuciones (sus Excel): hoja «modelo» con, por tienda, tripletas Ventas | Existencia | Distribucion
     (fila 1 = rótulos, fila 2 = nombre ERP de la tienda en la columna de Ventas; código en B y nombre en C).
   - Análisis de ventas («Equipos mas vendidos - detalle», hoja «Datos»): una venta por fila → ventas por mes → temporada.
   De cada distribución se guarda, por tienda: lo que recibió frente a lo que le tocaba por sus ventas, y cuántas
   muestras (1 unidad a una tienda que no vendía ni tenía el artículo) recibió. El perfil pesa más lo reciente. */
import * as XLSX from 'xlsx';
import { perteneceAModulo } from './erp.ts';
import { SESGO_MAX, SESGO_MIN } from './calculo.ts';
import type { Modulo, Perfil } from './tipos.ts';

/* ---------------- distribuciones ---------------- */
export interface EnvioTienda<K> { tienda: K; v: number; e: number; q: number }
export interface ArticuloDistribuido<K = string> { codigo: string; nombre: string; t: EnvioTienda<K>[] }
export interface Distribucion { tiendas: string[]; articulos: ArticuloDistribuido[] }

/** Archivos que no son distribuciones reales: pruebas («ia», «Prueba»), plantillas («Modelo(act …») y análisis. */
export const esDistribucionReal = (nombre: string) => !/(^|[^a-z])ia([^a-z]|$)|prueba|modelo\s*\(|analisis|análisis/i.test(nombre);

/** Fecha d-m-aa del nombre del archivo («Distribucion de equipos 25-6-26.xlsx» → 2026-06-25).
 *  anio: si se sabe el año (carpeta «2026»), manda sobre el del nombre (hay nombres como «16-1-25» o «28-9-216»). */
export function fechaDeNombre(nombre: string, anio?: number | null): string | null {
  const m = nombre.match(/(\d{1,2})-(\d{1,2})-(\d{2,3})(?!\d)/); if (!m) return null;
  const d = +m[1], mes = +m[2], a = anio ?? 2000 + +m[3].slice(0, 2);
  if (mes < 1 || mes > 12 || d < 1 || d > 31) return null;
  const f = new Date(Date.UTC(a, mes - 1, d));
  return f.getUTCMonth() === mes - 1 ? f.toISOString().slice(0, 10) : null;
}

/** Tipo por el nombre del archivo: «accesorios» → acc; lo demás son equipos (Claro o EP según el artículo). */
export const tipoDistribucion = (nombre: string): 'acc' | 'equipos' => /acces/i.test(nombre) ? 'acc' : 'equipos';

const num = (x: unknown) => typeof x === 'number' && isFinite(x) ? x : 0;

/** Lee la hoja «modelo» de una distribución. null si el libro no la tiene. */
export function leerDistribucion(datos: ArrayBuffer | Uint8Array): Distribucion | null {
  const wb = XLSX.read(datos, { type: 'array', sheets: ['modelo', 'Modelo', 'MODELO'], sheetRows: 5000, dense: true, cellFormula: false, cellHTML: false, cellText: false });
  const nombre = wb.SheetNames.find(n => n.trim().toLowerCase() === 'modelo');
  const ws = nombre ? wb.Sheets[nombre] : undefined; if (!ws) return null;
  const filas = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, blankrows: true, defval: null });
  const r1 = filas[0] ?? [], r2 = filas[1] ?? [];
  const cols: { cv: number; ce: number; cd: number; tienda: string }[] = [];
  r1.forEach((v, c) => {
    if (typeof v === 'string' && v.trim().toLowerCase().startsWith('distribuc') && c >= 2 && typeof r2[c - 2] === 'string' && (r2[c - 2] as string).trim())
      cols.push({ cv: c - 2, ce: c - 1, cd: c, tienda: (r2[c - 2] as string).trim() });
  });
  if (!cols.length) return null;
  const articulos: ArticuloDistribuido[] = [];
  let vacias = 0;
  for (const f of filas.slice(2)) {
    const cod = f?.[1], nom = f?.[2];
    if (cod == null && nom == null) { if (++vacias > 50) break; continue; }
    vacias = 0;
    const t = cols.map(c => ({ tienda: c.tienda, v: Math.max(0, num(f[c.cv])), e: num(f[c.ce]), q: Math.max(0, num(f[c.cd])) }));
    if (t.some(x => x.q > 0)) articulos.push({ codigo: String(cod ?? '').trim(), nombre: String(nom ?? '').trim(), t });
  }
  return { tiendas: cols.map(c => c.tienda), articulos };
}

/** Lo que una distribución dice de una tienda. */
export interface Habito { recibe: number; tocaba: number; sinVenta: number; muestras: number }

/** Resume artículos repartidos por tienda:
 *  - entre las tiendas que vendieron el artículo, lo que recibió cada una frente a lo que le tocaba por su parte de las ventas;
 *  - entre las que no lo vendieron ni lo tenían, en cuántos le mandó algo (muestra). */
export function resumirHabitos<K>(arts: ArticuloDistribuido<K>[]): Map<K, Habito> {
  const out = new Map<K, Habito>();
  const de = (k: K) => { let h = out.get(k); if (!h) out.set(k, h = { recibe: 0, tocaba: 0, sinVenta: 0, muestras: 0 }); return h; };
  for (const a of arts) {
    const venden = a.t.filter(x => x.v > 0), V = venden.reduce((s, x) => s + x.v, 0), Q = venden.reduce((s, x) => s + x.q, 0);
    if (V > 0 && Q > 0) for (const x of venden) { const h = de(x.tienda); h.recibe += x.q; h.tocaba += Q * x.v / V; }
    for (const x of a.t) if (x.v <= 0 && x.e <= 0) { const h = de(x.tienda); h.sinVenta++; if (x.q > 0) h.muestras++; }
  }
  return out;
}

/** Separa los artículos de una distribución por módulo (accesorios, o Claro/EP según el nombre del artículo). */
export function porModulo<K>(arts: ArticuloDistribuido<K>[], tipo: 'acc' | 'equipos'): Partial<Record<Modulo, ArticuloDistribuido<K>[]>> {
  const out: Partial<Record<Modulo, ArticuloDistribuido<K>[]>> = {};
  for (const a of arts) (out[tipo === 'acc' ? 'acc' : perteneceAModulo(a.nombre, 'ep') ? 'ep' : 'claro'] ||= []).push(a);
  return out;
}

/* ---------------- perfil aprendido ---------------- */
export interface RegistroHabito extends Habito { fecha: string; tiendaId: number }
export interface PerfilTienda { sesgo: number; muestra: number; recibe: number; tocaba: number; sinVenta: number; muestras: number }

/** Vida media del peso: una distribución de hace 180 días pesa la mitad que una de hoy. */
export const VIDA_MEDIA_DIAS = 180;
/** Unidades «neutras» (sesgo 1) que se suman a cada tienda para que pocos datos no muevan mucho el sesgo. */
const K_SESGO = 10, K_MUESTRA = 3;

export function aprenderTiendas(regs: RegistroHabito[], hoy = new Date()): Record<number, PerfilTienda> {
  const acc = new Map<number, Habito>();
  for (const r of regs) {
    const dias = Math.max(0, (hoy.getTime() - Date.parse(r.fecha)) / 86_400_000), w = 0.5 ** (dias / VIDA_MEDIA_DIAS);
    const h = acc.get(r.tiendaId) ?? { recibe: 0, tocaba: 0, sinVenta: 0, muestras: 0 };
    h.recibe += w * r.recibe; h.tocaba += w * r.tocaba; h.sinVenta += w * r.sinVenta; h.muestras += w * r.muestras;
    acc.set(r.tiendaId, h);
  }
  const out: Record<number, PerfilTienda> = {};
  for (const [id, h] of acc) out[id] = {
    ...h,
    sesgo: Math.min(SESGO_MAX, Math.max(SESGO_MIN, (h.recibe + K_SESGO) / (h.tocaba + K_SESGO))),
    muestra: h.muestras / (h.sinVenta + K_MUESTRA),
  };
  return out;
}

/* ---------------- temporada (análisis de ventas) ---------------- */
export interface VentaMes { mes: string; unidades: number; dias: number }   // mes = AAAA-MM; dias = días del mes con datos

const sinAcentos = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

export interface VentasDetalle {
  /** ventas por mes, por módulo */
  meses: Record<Modulo, VentaMes[]>;
  /** unidades por tienda (nombre corto del análisis) y marca, por módulo */
  marcas: Record<Modulo, { tienda: string; marca: string; unidades: number }[]>;
  /** marca de cada código vendido, por módulo */
  articulos: Record<Modulo, Record<string, string>>;
}

/** Lee la hoja «Datos» del detalle de ventas: ventas por módulo y mes, y por tienda y marca (sin «Sin tienda asignada» ni Call Center). */
export function leerVentasDetalle(datos: ArrayBuffer | Uint8Array): VentasDetalle | null {
  const wb = XLSX.read(datos, { type: 'array', sheets: ['Datos', 'datos', 'DATOS'], dense: true, cellDates: true });
  const nombre = wb.SheetNames.find(n => sinAcentos(n) === 'datos');
  const ws = nombre ? wb.Sheets[nombre] : undefined; if (!ws) return null;
  const filas = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: null });
  const cab = (filas[0] ?? []).map(x => sinAcentos(String(x ?? '')));
  const col = (p: string) => cab.findIndex(c => c.startsWith(p));
  const cF = col('fecha'), cT = col('tienda'), cC = col('categor'), cA = col('articulo'), cM = col('marca'), cK = col('codigo');
  if (cF < 0 || cC < 0 || cA < 0) return null;
  const MODS: Modulo[] = ['claro', 'ep', 'acc'];
  const cuenta = Object.fromEntries(MODS.map(m => [m, new Map<string, number>()])) as Record<Modulo, Map<string, number>>;
  const porMarca = Object.fromEntries(MODS.map(m => [m, new Map<string, number>()])) as Record<Modulo, Map<string, number>>;
  const articulos = Object.fromEntries(MODS.map(m => [m, {}])) as Record<Modulo, Record<string, string>>;
  let min = '', max = '';
  for (const f of filas.slice(1)) {
    const fv = f?.[cF]; if (fv == null) continue;
    const dia = fv instanceof Date ? fv.toISOString().slice(0, 10) : String(fv).trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) continue;
    const tiendaTxt = String(cT >= 0 ? f[cT] ?? '' : '').trim(), tienda = sinAcentos(tiendaTxt);
    if (tienda.startsWith('sin tienda') || tienda === 'call center') continue;
    const m: Modulo = /accesorio/.test(sinAcentos(String(f[cC] ?? ''))) ? 'acc' : perteneceAModulo(String(f[cA] ?? ''), 'ep') ? 'ep' : 'claro';
    cuenta[m].set(dia.slice(0, 7), (cuenta[m].get(dia.slice(0, 7)) ?? 0) + 1);
    const marca = cM >= 0 ? String(f[cM] ?? '').trim().toUpperCase() : '';
    if (marca && !/^(otras?|otros?|generic[oa]?|\W*)$/i.test(marca) && tiendaTxt) {
      const k = `${tiendaTxt}\u0000${marca}`; porMarca[m].set(k, (porMarca[m].get(k) ?? 0) + 1);
      const cod = cK >= 0 ? String(f[cK] ?? '').trim() : ''; if (cod) articulos[m][cod] = marca;
    }
    if (!min || dia < min) min = dia; if (!max || dia > max) max = dia;
  }
  if (!min) return null;
  const diasCon = (mes: string) => {
    const [a, mm] = mes.split('-').map(Number), ini = `${mes}-01`, fin = new Date(Date.UTC(a, mm, 0)).toISOString().slice(0, 10);
    const d0 = Date.parse(ini < min ? min : ini), d1 = Date.parse(fin > max ? max : fin);
    return Math.max(0, Math.round((d1 - d0) / 86_400_000) + 1);
  };
  const meses = {} as Record<Modulo, VentaMes[]>, marcas = {} as VentasDetalle['marcas'];
  for (const m of MODS) {
    meses[m] = [...cuenta[m]].sort().map(([mes, unidades]) => ({ mes, unidades, dias: diasCon(mes) })).filter(x => x.dias >= 7);
    marcas[m] = [...porMarca[m]].map(([k, unidades]) => { const [tienda, marca] = k.split('\u0000'); return { tienda, marca, unidades }; });
  }
  return { meses, marcas, articulos };
}

/* ---------------- especialidad de marca ---------------- */
const K_MARCA = 5;
/** Índice de marca por tienda: su parte de las ventas de esa marca ÷ su parte de todas las ventas (1 = como el promedio).
 *  Con pocas ventas se acerca a 1. Acotado a 0.5–2. */
export function indicesMarca(filas: { tiendaId: number; marca: string; unidades: number }[]): Record<number, Record<string, number>> {
  const U = filas.reduce((a, f) => a + f.unidades, 0); if (!U) return {};
  const porT = new Map<number, number>(), porM = new Map<string, number>();
  for (const f of filas) { porT.set(f.tiendaId, (porT.get(f.tiendaId) ?? 0) + f.unidades); porM.set(f.marca, (porM.get(f.marca) ?? 0) + f.unidades); }
  const out: Record<number, Record<string, number>> = {};
  for (const f of filas) {
    const esperado = (porT.get(f.tiendaId)! * porM.get(f.marca)!) / U;
    (out[f.tiendaId] ||= {})[f.marca] = +Math.min(2, Math.max(0.5, (f.unidades + K_MARCA) / (esperado + K_MARCA))).toFixed(2);
  }
  return out;
}
/** Marca de un artículo por su nombre, entre las marcas conocidas («EP SAMSUNG A15» → SAMSUNG). */
export function marcaDeNombre(nombre: string, marcas: string[]): string | null {
  const n = ' ' + nombre.toUpperCase().replace(/^\s*EP[\s-]+/, '').replace(/[^A-Z0-9Ñ]+/g, ' ').trim() + ' ';
  for (const m of [...marcas].sort((a, b) => b.length - a.length)) if (n.includes(' ' + m.replace(/[^A-Z0-9Ñ]+/g, ' ').trim() + ' ')) return m;
  return null;
}

/** Índice de cada mes del año (1–12): venta diaria de ese mes ÷ venta diaria promedio. Solo meses con datos. */
export function indicesMes(ventas: VentaMes[]): Record<number, number> {
  const porMes = new Map<number, { u: number; d: number }>();
  for (const v of ventas) { const k = +v.mes.slice(5, 7), x = porMes.get(k) ?? { u: 0, d: 0 }; x.u += v.unidades; x.d += v.dias; porMes.set(k, x); }
  const diarias = [...porMes].filter(([, x]) => x.d > 0).map(([k, x]) => [k, x.u / x.d] as const);
  if (diarias.length < 3) return {};
  const media = diarias.reduce((a, [, d]) => a + d, 0) / diarias.length;
  return Object.fromEntries(diarias.map(([k, d]) => [k, d / media]));
}

export const TEMPORADA_MIN = 0.7, TEMPORADA_MAX = 1.6;
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** Cuánto más (o menos) se va a vender en los próximos `cob` días que en el período del reporte (desde–hasta),
 *  según el índice de cada mes. Acotado a TEMPORADA_MIN–TEMPORADA_MAX. */
export function temporada(ind: Record<number, number>, desde: string | null, hasta: string | null, cob: number, hoy = new Date()): { factor: number; txt: string | null } {
  if (!Object.keys(ind).length || !hasta) return { factor: 1, txt: null };
  const prom = (d0: number, n: number) => {
    let s = 0, k = 0;
    for (let i = 0; i < n; i++) { const m = new Date(d0 + i * 86_400_000).getUTCMonth() + 1; if (ind[m] != null) { s += ind[m]; k++; } }
    return k ? s / k : null;
  };
  const h = Date.parse(hasta), d = desde ? Date.parse(desde) : h - 29 * 86_400_000;
  const antes = prom(d, Math.max(1, Math.round((h - d) / 86_400_000) + 1));
  const hoyUtc = Date.UTC(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
  const despues = prom(hoyUtc, Math.max(1, Math.round(cob)));
  if (antes == null || despues == null || antes <= 0) return { factor: 1, txt: null };
  const factor = Math.min(TEMPORADA_MAX, Math.max(TEMPORADA_MIN, despues / antes));
  if (Math.abs(factor - 1) < 0.05) return { factor: 1, txt: null };
  const mD = new Date(d).getUTCMonth(), mH = new Date(h).getUTCMonth(), mesD = MESES[new Date(hoyUtc + cob / 2 * 86_400_000).getUTCMonth()];
  const periodo = mD === mH ? MESES[mH] : `el período del reporte (${MESES[mD].slice(0, 3)}–${MESES[mH].slice(0, 3)})`;
  const p = Math.round(Math.abs(factor - 1) * 100);
  return { factor: +factor.toFixed(2), txt: `en ${mesD} se vende un ${p} % ${factor > 1 ? 'más' : 'menos'} que en ${periodo}` };
}

/** Arma el perfil que usa el cálculo, con los interruptores de Ajustes. null si no hay nada que aplicar. */
export function armarPerfil(tiendas: Record<number, PerfilTienda>, temp: { factor: number; txt: string | null }, usar: { sesgo: boolean; muestras: boolean; temporada: boolean },
  marcas?: { indices: Record<number, Record<string, number>>; deArticulo: Record<string, string> }): Perfil | null {
  const p: Perfil = {
    ...(usar.muestras && marcas && Object.keys(marcas.indices).length ? { marcas: marcas.indices, marcaDe: marcas.deArticulo } : {}),
    sesgo: usar.sesgo ? Object.fromEntries(Object.entries(tiendas).map(([id, t]) => [id, +t.sesgo.toFixed(3)])) : {},
    muestra: usar.muestras ? Object.fromEntries(Object.entries(tiendas).map(([id, t]) => [id, +t.muestra.toFixed(3)])) : {},
    temporada: usar.temporada ? temp.factor : 1,
    temporadaTxt: usar.temporada ? temp.txt : null,
  };
  return Object.keys(p.sesgo).length || Object.keys(p.muestra).length || p.temporada !== 1 ? p : null;
}
