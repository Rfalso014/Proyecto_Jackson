/* Accesorios enlazados: el mismo producto con dos (o más) códigos en el ERP.
   La persona los enlaza y elige el principal: en la web son uno solo (ventas y existencia sumadas) y se compra con el
   código principal. Lo que tiene cada tienda sigue sabiéndose por código, para que un traslado diga el que hay de verdad. */
import type { ArticuloDatos } from './agrupar.ts';
import type { Enlace, LineaPedido, Modelo, ParteEnlazada, Variante } from './tipos.ts';

/** código enlazado → código principal */
export type MapaEnlaces = Map<string, string>;
export const mapaEnlaces = (es: Enlace[] | undefined): MapaEnlaces => new Map((es ?? []).map(e => [e.codigo, e.principal]));
export const principalDe = (m: MapaEnlaces, codigo: string) => m.get(codigo) ?? codigo;

/** Junta los artículos enlazados en el principal, con sus datos sumados y `partes` (cada código con lo suyo).
 *  Si el reporte solo trae uno de ellos, igual sale con el código y el nombre del principal. */
export function unirEnlazados(arts: ArticuloDatos[], enlaces: MapaEnlaces, nombres: Map<string, string> = new Map()): ArticuloDatos[] {
  if (!enlaces.size) return arts;
  const grupos = new Map<string, string[]>();
  for (const [c, p] of enlaces) grupos.set(p, [...(grupos.get(p) ?? [p]), c]);
  const porCodigo = new Map(arts.map(a => [a.codigo, a])), out: ArticuloDatos[] = [], hechos = new Set<string>();
  for (const a of arts) {
    const p = principalDe(enlaces, a.codigo), miembros = grupos.get(p);
    if (!miembros) { out.push(a); continue; }
    if (hechos.has(p)) continue;
    hechos.add(p);
    const partes = miembros.map(c => porCodigo.get(c) ?? { codigo: c, nombre: nombres.get(c) ?? c, datos: {} });
    const datos: Record<number, [number, number]> = {};
    for (const x of partes) for (const [t, [v, e]] of Object.entries(x.datos)) { const y = datos[+t] ?? [0, 0]; datos[+t] = [y[0] + v, y[1] + e]; }
    out.push({ codigo: p, nombre: partes[0].nombre, datos, partes });
  }
  return out;
}

/** Las líneas de un pedido con los códigos enlazados pasados al principal (las cantidades se suman).
 *  Si una de las dos se repartía sola, el total se vuelve a repartir solo. Sin nada que cambiar devuelve la misma lista. */
export function unirLineas(lineas: LineaPedido[], enlaces: MapaEnlaces): LineaPedido[] {
  if (!lineas.some(l => enlaces.has(l.codigo))) return lineas;
  const out = new Map<string, LineaPedido>();
  // primero las del principal: su suplidor manda
  for (const l of [...lineas].sort((a, b) => Number(enlaces.has(a.codigo)) - Number(enlaces.has(b.codigo)))) {
    const codigo = principalDe(enlaces, l.codigo), ya = out.get(codigo);
    if (!ya) { out.set(codigo, { ...l, codigo }); continue; }
    let reparto: LineaPedido['reparto'] = null;
    if (ya.reparto && l.reparto) { reparto = { ...ya.reparto }; for (const [t, q] of Object.entries(l.reparto)) reparto[t] = (reparto[t] ?? 0) + q; }
    const tocadas = reparto ? [...new Set([...(ya.tocadas ?? []), ...(l.tocadas ?? [])])] : [];
    out.set(codigo, { ...ya, cantidad: ya.cantidad + l.cantidad, reparto, tocadas: tocadas.length ? tocadas : null });
  }
  return [...out.values()];
}

/** Busca por código, también por los enlazados (historial, lo aceptado…). `parte` solo viene si el código no es el principal. */
export function indiceCodigos(modelos: Modelo[]): Map<string, { g: Modelo; v: Variante; parte?: ParteEnlazada }> {
  const m = new Map<string, { g: Modelo; v: Variante; parte?: ParteEnlazada }>();
  for (const g of modelos) for (const v of g.variantes) {
    m.set(v.codigo, { g, v });
    for (const parte of v.partes ?? []) if (parte.codigo !== v.codigo) m.set(parte.codigo, { g, v, parte });
  }
  return m;
}
