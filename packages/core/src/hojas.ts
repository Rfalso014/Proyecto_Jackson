/* Los reportes que alimentan la app: de cada Excel que se sube se mira hoja por hoja qué es (ventas, existencia o la
   lista de precios del ERP), de qué período y de qué módulo parece. Un libro puede traer varias hojas. */
import * as XLSX from 'xlsx';
import { leerReporte, perteneceAModulo, tipoDeReporte } from './erp.ts';

export type TipoHoja = 'ventas' | 'existencia' | 'precios';
export interface Hoja {
  hoja: string;
  tipo: TipoHoja | null;
  /** la hoja sola, como un libro de Excel aparte (así se carga igual que un archivo) */
  datos: Uint8Array;
  desde: string | null; hasta: string | null;
  /** artículos de Equipos propios («EP…») y de los demás: para saber de qué módulo es la existencia */
  ep: number; otros: number; filas: number;
}

/** «04/08/2026 al 29/11/2026» → ['2026-08-04', '2026-11-29'] */
export function periodoDeTexto(t: string | null): [string | null, string | null] {
  const m = t?.match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})\s*al\s*(\d{1,2})\/(\d{1,2})\/(\d{2,4})/i);
  if (!m) return [null, null];
  const f = (d: string, mes: string, a: string) => `${a.length === 2 ? '20' + a : a}-${mes.padStart(2, '0')}-${d.padStart(2, '0')}`;
  return [f(m[1], m[2], m[3]), f(m[4], m[5], m[6])];
}

export function hojasDeLibro(datos: Uint8Array): Hoja[] {
  let wb: XLSX.WorkBook;
  try { wb = XLSX.read(datos, { type: 'array' }); } catch { return []; }
  const out: Hoja[] = [];
  for (const nombre of wb.SheetNames) {
    const ws = wb.Sheets[nombre];
    if (!ws['!ref']) continue;
    const solo = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(solo, ws, nombre.slice(0, 31) || 'Hoja');
    const bytes = new Uint8Array(XLSX.write(solo, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);
    const tipo = tipoDeReporte(bytes);
    let desde: string | null = null, hasta: string | null = null, ep = 0, otros = 0, filas = 0;
    if (tipo === 'ventas' || tipo === 'existencia') {
      try {
        const r = leerReporte(bytes);
        [desde, hasta] = periodoDeTexto(r.periodo);
        filas = r.filas.length;
        for (const f of r.filas) { if (perteneceAModulo(f.nombre, 'ep')) ep++; else otros++; }
      } catch { /* se queda sin detalle */ }
    }
    out.push({ hoja: nombre, tipo, datos: bytes, desde, hasta, ep, otros, filas });
  }
  return out;
}
