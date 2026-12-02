/* Lista de precios del ERP (report_xls): de aquí sale el nombre (articulo_descrip) y el precio (importe)
   contra los que se comparan los suplidores. También trae marca, tipo y red, que se usan para filtrar. */
import * as XLSX from 'xlsx';
import { separarColor } from './colores.ts';
import type { Modulo } from './tipos.ts';

export interface ArticuloErp { modulo: Modulo; codigo: string; descripcion: string; base: string; importe: number; marca: string; tipo: string; red: string }

const texto = (v: unknown) => (v == null ? '' : String(v)).trim();
/** Equipos propios = empiezan con "EP"; Accesorios = tipo de artículo accesorio; Claro = los demás equipos. Lo demás (SIM, servicios…) no se usa. */
export function moduloDeArticulo(descripcion: string, tipoArticulo: string): Modulo | null {
  if (/^\s*EP[\s-]/i.test(descripcion)) return 'ep';
  if (/ACCESORIO/i.test(tipoArticulo)) return 'acc';
  if (/^EQUIPO$/i.test(tipoArticulo.trim())) return 'claro';
  return null;
}

/** Lee el Excel de precios del ERP. Necesita las columnas articulo_descrip e importe. */
export function leerListaErp(datos: Uint8Array): { articulos: ArticuloErp[]; filas: number; sinPrecio: number } {
  const wb = XLSX.read(datos, { type: 'array' });
  const hoja = wb.Sheets[wb.SheetNames[0]];
  const filas = XLSX.utils.sheet_to_json<Record<string, unknown>>(hoja, { defval: null });
  if (!filas.length || !('articulo_descrip' in filas[0]) || !('importe' in filas[0]))
    throw new Error('El archivo no parece la lista de precios del ERP: faltan las columnas "articulo_descrip" e "importe".');
  const articulos: ArticuloErp[] = []; let sinPrecio = 0;
  const vistos = new Set<string>();
  for (const r of filas) {
    const descripcion = texto(r.articulo_descrip), importe = Number(r.importe) || 0;
    const modulo = moduloDeArticulo(descripcion, texto(r.articulo_tipo));
    if (!descripcion || !modulo) continue;
    if (importe <= 0) { sinPrecio++; continue; }
    const codigo = texto(r.articulo_cod) || texto(r.id) || descripcion;
    if (vistos.has(modulo + codigo)) continue; vistos.add(modulo + codigo);
    const red = texto(r.atributoGr5__atr_descrip);
    articulos.push({
      modulo, codigo, descripcion, importe: Math.round(importe * 100) / 100,
      base: separarColor(descripcion.replace(/^\s*EP[\s-]+/i, '')).base || descripcion,
      marca: texto(r.articuloMarca__artm_descrip).replace(/^PREDETERMINADA$/i, ''),
      tipo: texto(r.atributoGr4__atr_descrip),
      red: /^(2G|3G|4G|5G)$/i.test(red) ? red.toUpperCase() : /WIFI/i.test(red) ? 'WiFi' : '',
    });
  }
  return { articulos, filas: filas.length, sinPrecio };
}
