import { claveModelo, separarColor } from './colores.ts';
import type { Modelo, Tienda, VS } from './tipos.ts';

export interface ArticuloDatos { codigo: string; nombre: string; datos: Record<number, [number, number]>; partes?: ArticuloDatos[] }

/**
 * Arma los modelos agrupando los colores del mismo equipo.
 * @param manual codigo -> base elegida a mano (para unir o separar lo que la regla automática no acierta)
 */
export function agrupar(arts: ArticuloDatos[], tiendas: Tienda[], manual: Record<string, string> = {}, descontinuados: Set<string> = new Set()): Modelo[] {
  const grupos = new Map<string, Modelo>();
  for (const a of arts) {
    const sep = separarColor(a.nombre);
    const base = manual[a.codigo] || sep.base;
    const clave = claveModelo(base);   // lo manual se normaliza igual: así "unir a X" cae en el grupo de X
    let g = grupos.get(clave);
    if (!g) { g = { id: clave, nombre: base, variantes: [], descontinuado: false }; grupos.set(clave, g); }
    else if (base.length > g.nombre.length) g.nombre = base;   // muestra el nombre más completo
    const vs = (datos: ArticuloDatos['datos']): VS[] => tiendas.map(t => { const d = datos[t.id]; return d ? [d[0], d[1]] : [0, 0]; });
    let color = sep.color;
    // dos códigos con el mismo color dentro del grupo: se distinguen por código
    if (g.variantes.some(v => v.color === color)) color = `${color} (${a.codigo})`;
    g.variantes.push({ codigo: a.codigo, nombre: a.nombre, color, hex: sep.hex, s: vs(a.datos),
      ...(a.partes ? { partes: a.partes.map(p => { const x = separarColor(p.nombre); return { codigo: p.codigo, nombre: x.base, color: x.color, hex: x.hex, s: vs(p.datos) }; }) } : {}) });
  }
  for (const g of grupos.values()) g.descontinuado = g.variantes.every(v => descontinuados.has(v.codigo));
  return [...grupos.values()];
}
