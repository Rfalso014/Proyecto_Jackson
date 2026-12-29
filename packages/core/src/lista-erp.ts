/* Lista de precios del ERP (report_xls): de aquí sale el nombre (articulo_descrip) y el precio (importe)
   contra los que se comparan los suplidores. También trae marca, tipo y red, que se usan para filtrar. */
import * as XLSX from 'xlsx';
import { separarColor } from './colores.ts';
import type { Modulo } from './tipos.ts';

export interface ArticuloErp { modulo: Modulo; codigo: string; descripcion: string; base: string; importe: number; marca: string; tipo: string; red: string }

/** Costo (columna «costo», sin ITBIS) y su fecha («fecha_costo») de cada artículo. En Claro el «importe» viene
    en 0 o 100, así que el precio útil es el costo; en Accesorios los suplidores se comparan contra lo que te cuesta,
    y en el Excel de compra sale lo que te costó cada equipo. */
export interface CostoErp { modulo: Modulo; codigo: string; costo: number; fecha: string }

/** fecha_costo puede venir como texto ("26/11/2026"), como fecha o como número de Excel. */
function fechaTexto(v: unknown): string {
  if (v == null || v === '') return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'number' && v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10);
  return String(v).trim().slice(0, 30);
}
const texto = (v: unknown) => (v == null ? '' : String(v)).trim();
/** Equipos propios = empiezan con "EP"; Accesorios = tipo de artículo accesorio; Claro = los demás equipos. Lo demás (SIM, servicios…) no se usa. */
export function moduloDeArticulo(descripcion: string, tipoArticulo: string): Modulo | null {
  if (/^\s*EP[\s-]/i.test(descripcion)) return 'ep';
  if (/ACCESORIO/i.test(tipoArticulo)) return 'acc';
  if (/^EQUIPO$/i.test(tipoArticulo.trim())) return 'claro';
  return null;
}

/** Lee el Excel de precios del ERP. Necesita las columnas articulo_descrip e importe. */
export function leerListaErp(datos: Uint8Array): { articulos: ArticuloErp[]; costos: CostoErp[]; filas: number; sinPrecio: number } {
  const wb = XLSX.read(datos, { type: 'array' });
  const hoja = wb.Sheets[wb.SheetNames[0]];
  const filas = XLSX.utils.sheet_to_json<Record<string, unknown>>(hoja, { defval: null });
  if (!filas.length || !('articulo_descrip' in filas[0]) || !('importe' in filas[0]))
    throw new Error('El archivo no parece la lista de precios del ERP: faltan las columnas "articulo_descrip" e "importe".');
  const articulos: ArticuloErp[] = []; const costos: CostoErp[] = []; let sinPrecio = 0;
  const vistos = new Set<string>(), conCosto = new Set<string>();
  for (const r of filas) {
    const descripcion = texto(r.articulo_descrip), importe = Number(r.importe) || 0;
    const modulo = moduloDeArticulo(descripcion, texto(r.articulo_tipo));
    if (!descripcion || !modulo) continue;
    const costo = Number(r.costo) || 0, cod = texto(r.articulo_cod);
    if (costo > 0 && cod && !conCosto.has(modulo + cod)) { conCosto.add(modulo + cod); costos.push({ modulo, codigo: cod, costo: Math.round(costo * 100) / 100, fecha: fechaTexto(r.fecha_costo) }); }
    if (importe <= 0) { sinPrecio++; if (modulo !== 'acc' || costo <= 0) continue; }   // un accesorio sin precio de venta pero con costo sí se compara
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
  return { articulos, costos, filas: filas.length, sinPrecio };
}
