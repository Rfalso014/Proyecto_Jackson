/* Lectura de los reportes del ERP (ventas por tienda y existencia por tienda).
   Basado en parseSheet/buildFromRows del v34, adaptado a los Excel reales (ExportXls). */
import * as XLSX from 'xlsx';
import type { Tienda } from './tipos.ts';

export interface FilaReporte { codigo: string; nombre: string; total: number; por: Record<string, number> }
export interface Reporte { columnas: string[]; filas: FilaReporte[]; periodo: string | null; encabezado: number; hoja: string }

const num = (x: unknown): number => {
  if (typeof x === 'number' && isFinite(x)) return x;
  if (typeof x === 'string') { const n = Number(x.replace(/,/g, '')); return isFinite(n) ? n : 0; }
  return 0;
};
const txt = (x: unknown) => (x === null || x === undefined ? '' : String(x)).trim();
const esCodigo = (h: string) => /^(mod\.?|art[íi]culo\s*cod\.?|cod\.?|c[óo]digo)$/i.test(h);
const esNombre = (h: string) => /^(modelo|art[íi]culo|descripci[óo]n)$/i.test(h);
const esTotal = (h: string) => h.toLowerCase() === 'total';

export function leerReporte(datos: ArrayBuffer | Uint8Array): Reporte {
  const wb = XLSX.read(datos, { type: 'array' });
  // la hoja con más filas
  let hoja = wb.SheetNames[0], max = -1;
  for (const n of wb.SheetNames) { const r = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1 }).length; if (r > max) { max = r; hoja = n; } }
  const filas = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[hoja], { header: 1, defval: null, raw: true });

  let hr = -1;
  for (let i = 0; i < Math.min(10, filas.length); i++) if ((filas[i] || []).some(c => esTotal(txt(c)))) { hr = i; break; }
  if (hr < 0) throw new Error('No encontré la fila de encabezados (la que tiene la columna "Total").');

  const h = filas[hr] || [];
  let cCod = -1, cNom = -1, cTot = -1; const columnas: { nombre: string; i: number }[] = [];
  h.forEach((x, i) => {
    const t = txt(x); if (!t) return;
    if (esCodigo(t) && cCod < 0) cCod = i;
    else if (esTotal(t)) cTot = i;
    else if (esNombre(t) && cNom < 0) cNom = i;
    else columnas.push({ nombre: t.toUpperCase().replace(/\s+/g, ' '), i });
  });
  if (cCod < 0) cCod = 0;
  if (cNom < 0) cNom = 3;

  const out: FilaReporte[] = [];
  for (let r = hr + 1; r < filas.length; r++) {
    const row = filas[r] || [];
    const codigo = txt(row[cCod]);
    if (!codigo || esTotal(codigo)) continue;
    let nombre = txt(row[cNom]);
    if (!nombre) continue;
    nombre = nombre.replace(new RegExp('^' + codigo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s+'), '').replace(/^\s*\d{5,}\s+/, '').trim();
    const por: Record<string, number> = {};
    for (const c of columnas) { const v = num(row[c.i]); if (v) por[c.nombre] = v; }
    out.push({ codigo, nombre, total: cTot >= 0 ? num(row[cTot]) : Object.values(por).reduce((a, b) => a + b, 0), por });
  }

  let periodo: string | null = null;
  for (const row of filas.slice(0, 12)) for (const c of row || []) {
    if (typeof c === 'string') { const m = c.match(/\d{1,2}\/\d{1,2}\/\d{2,4}\s*al\s*\d{1,2}\/\d{1,2}\/\d{2,4}/i); if (m && !periodo) periodo = m[0]; }
  }
  return { columnas: columnas.map(c => c.nombre), filas: out, periodo, encabezado: hr + 1, hoja };
}

/** A qué módulo pertenece un artículo según su nombre en el ERP:
 *  los que empiezan con "EP" son Equipos propios; los demás equipos son de Claro.
 *  Accesorios no se filtra por nombre (viene en su propio reporte). */
export function perteneceAModulo(nombre: string, modulo: 'claro' | 'ep' | 'acc'): boolean {
  const ep = /^\s*EP[\s-]/i.test(nombre);
  return modulo === 'ep' ? ep : modulo === 'claro' ? !ep : true;
}

/** De qué módulo es una existencia que llegó sin decirlo (sin _ep/_claro/_acc en el nombre), mirando sus artículos.
 *  Si trae artículos «EP» es de Equipos propios (si además trae otros, al cargar solo se usan los «EP»).
 *  Si no trae ninguno no se puede saber: puede ser de Claro o de Accesorios. */
export function moduloDeExistencia(datos: ArrayBuffer | Uint8Array): { modulo: 'ep' | null; ep: number; otros: number } {
  let ep = 0, otros = 0;
  try { for (const f of leerReporte(datos).filas) if (perteneceAModulo(f.nombre, 'ep')) ep++; else otros++; } catch { /* no se pudo leer */ }
  return { modulo: ep > 0 ? 'ep' : null, ep, otros };
}

/** Cuánto se parecen dos existencias (0 a 1): por cada artículo, lo que tienen en común sobre lo que tienen entre las dos
 *  (Jaccard con las cantidades). Sirve para saber de qué módulo es una existencia que llegó sin decirlo: la de Claro y la de
 *  Equipos propios traen los mismos artículos «EP», pero la de Equipos propios trae además cientos de equipos que no son «EP». */
export function parecido(a: Reporte, b: Reporte): number {
  const ma = new Map<string, number>(), mb = new Map<string, number>();
  for (const f of a.filas) ma.set(f.codigo, (ma.get(f.codigo) ?? 0) + Math.max(0, f.total));
  for (const f of b.filas) mb.set(f.codigo, (mb.get(f.codigo) ?? 0) + Math.max(0, f.total));
  let comun = 0, total = 0;
  for (const k of new Set([...ma.keys(), ...mb.keys()])) {
    const x = ma.get(k) ?? 0, y = mb.get(k) ?? 0;
    // un artículo sin unidades cuenta como 1 (está en la lista)
    const [p, q] = [ma.has(k) ? Math.max(x, 1) : 0, mb.has(k) ? Math.max(y, 1) : 0];
    comun += Math.min(p, q); total += Math.max(p, q);
  }
  return total ? comun / total : 0;
}

/** Columnas de los reportes que no son tiendas. */
export const NO_TIENDAS = ['BCN CONTABILIDAD', 'VENTAS MASIVAS'];

export interface Combinado {
  articulos: { codigo: string; nombre: string }[];
  /** codigo -> tiendaId -> [v, e] */
  datos: Record<string, Record<number, [number, number]>>;
  desconocidas: string[];            // columnas que no se pudieron asociar a una tienda
  ignoradasVentas: number;           // filas de ventas que no son de este módulo (recargas, otros módulos…)
  vendidosSinExistencia: string[];   // códigos vendidos que ya no tienen ninguna existencia
  totales: { ventas: number; existencia: number };
}

/**
 * Une ventas y existencia por código.
 * - La lista de artículos sale de la existencia (que viene filtrada por módulo).
 * - Además entran los códigos vendidos que ya no tienen existencia si están en el catálogo del módulo.
 */
export function combinar(ventas: Reporte, existencia: Reporte, tiendas: Tienda[], catalogo: Set<string>, ignorar: string[] = []): Combinado {
  const noTiendas = new Set([...NO_TIENDAS, ...ignorar.map(x => x.toUpperCase())]);
  const porNombre = new Map<string, number>();
  for (const t of tiendas) { porNombre.set(t.erp.toUpperCase(), t.id); for (const a of t.alias) porNombre.set(a.toUpperCase(), t.id); }
  const desconocidas = new Set<string>();
  const idDe = (col: string) => { if (noTiendas.has(col)) return null; const id = porNombre.get(col); if (id === undefined) { desconocidas.add(col); return null; } return id; };

  const datos: Combinado['datos'] = {};
  const articulos = new Map<string, string>();
  let totE = 0, totV = 0;
  for (const f of existencia.filas) {
    articulos.set(f.codigo, f.nombre);
    const d = (datos[f.codigo] ||= {});
    for (const [col, e] of Object.entries(f.por)) { const id = idDe(col); if (id === null) continue; (d[id] ||= [0, 0])[1] += e; totE += e; }
  }
  let ignoradas = 0; const sinExist: string[] = [];
  for (const f of ventas.filas) {
    if (!articulos.has(f.codigo)) {
      if (!catalogo.has(f.codigo)) { ignoradas++; continue; }
      articulos.set(f.codigo, f.nombre); sinExist.push(f.codigo);
    }
    const d = (datos[f.codigo] ||= {});
    for (const [col, v] of Object.entries(f.por)) { const id = idDe(col); if (id === null) continue; (d[id] ||= [0, 0])[0] += v; totV += v; }
  }
  // los que están en existencia pero con 0 unidades y sí vendieron también son "vendidos sin existencia"
  for (const [cod, d] of Object.entries(datos)) {
    const v = Object.values(d).reduce((a, x) => a + Math.max(0, x[0]), 0), e = Object.values(d).reduce((a, x) => a + x[1], 0);
    if (v > 0 && e <= 0 && !sinExist.includes(cod)) sinExist.push(cod);
  }
  return {
    articulos: [...articulos].map(([codigo, nombre]) => ({ codigo, nombre })),
    datos, desconocidas: [...desconocidas], ignoradasVentas: ignoradas, vendidosSinExistencia: sinExist,
    totales: { ventas: totV, existencia: totE },
  };
}

/** Qué reporte es un Excel, por sus columnas: ventas por tienda («Artículo Cod.»), existencia por tienda («Mod.»)
 *  o la lista de precios del ERP (articulo_descrip + importe). null si no se reconoce. */
export function tipoDeReporte(datos: ArrayBuffer | Uint8Array): 'ventas' | 'existencia' | 'precios' | null {
  let wb: XLSX.WorkBook;
  try { wb = XLSX.read(datos, { type: 'array', sheetRows: 15 }); } catch { return null; }
  for (const n of wb.SheetNames) {
    const filas = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[n], { header: 1, defval: null, raw: true });
    const primera = (filas[0] || []).map(txt);
    if (primera.includes('articulo_descrip') && primera.includes('importe')) return 'precios';
    const enc = filas.slice(0, 10).find(r => (r || []).some(c => esTotal(txt(c))));
    if (!enc) continue;
    const cab = enc.map(txt).filter(Boolean);
    if (cab.some(h => /^mod\.?$/i.test(h))) return 'existencia';
    if (cab.some(h => /^art[íi]culo\s*cod\.?$/i.test(h))) return 'ventas';
  }
  return null;
}
