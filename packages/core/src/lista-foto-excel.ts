import * as XLSX from 'xlsx';
import type { FilaComparada, FilaFoto } from './lista-foto.ts';

/** Excel de una lista (con la anterior al lado si la hay). */
export function libroListaFoto(l: { suplidor: string; vigencia: string | null; itbis: boolean; anterior: string | null; filas: FilaComparada[]; quitados: FilaFoto[] }): Uint8Array {
  const wb = XLSX.utils.book_new();
  const cab = ['Marca', 'Modelo', 'Precio', ...(l.anterior ? [`Antes (${l.anterior})`, 'Cambio'] : [])];
  const filas = l.filas.map(f => [f.marca, f.modelo, f.precio ?? 'consultar',
    ...(l.anterior ? [f.nuevo ? 'nuevo' : f.antes ?? '', f.precio != null && f.antes != null ? f.precio - f.antes : ''] : [])]);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    [`${l.suplidor} · lista ${l.vigencia ?? ''} · precios ${l.itbis ? 'con' : 'sin'} ITBIS`], [], cab, ...filas,
    ...(l.quitados.length ? [[], ['Ya no están en esta lista'], ...l.quitados.map(q => [q.marca, q.modelo, q.precio ?? ''])] : []),
  ]), 'Lista');
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as Uint8Array;
}
