/* Estado compartido de la app y operaciones sobre el pedido. */
import { createContext, useContext } from 'react';
import { calcModelo, repartirEntero, repartoAuto, sugColores, type Calculo } from '@baldera/core/calculo';
import type { Analisis, Contexto, LineaPedido, Modelo, Modulo } from '@baldera/core/tipos';

export type Lineas = Record<string, LineaPedido>;   // por código

export interface Estado {
  modulo: Modulo;
  an: Analisis;
  ctx: Contexto;
  modelos: { g: Modelo; c: Calculo }[];
  geo: (a: number, b: number) => [number, number][] | null;   // por índice de tienda
  lineas: Lineas;
  setLineas: (f: (l: Lineas) => Lineas) => void;
  pedidoId: number | null;
  /** Guarda ya lo último que se escribió (normalmente espera 450 ms). Falla si el pedido ya no es el actual. */
  guardarYa: () => Promise<void>;
  aviso: (texto: string, tipo?: 'info' | 'success' | 'warning' | 'error') => void;
  abrirModelo: (id: string) => void;
  setCob: (dias: number) => void;
  /** modelos revisados en el pedido en curso */
  revisados: Set<string>;
  marcarRevisado: (modeloId: string, valor?: boolean) => void;
}
export const Ctx = createContext<Estado | null>(null);
export const useEstado = () => { const e = useContext(Ctx); if (!e) throw new Error('sin estado'); return e; };

/** Texto para buscar un modelo: su nombre y los nombres y códigos de sus colores (y de los accesorios enlazados). */
export const textoModelo = (g: Modelo) => (g.nombre + ' ' + g.variantes.flatMap(v => [v, ...(v.partes ?? [])]).map(v => v.codigo + ' ' + v.nombre).join(' ')).toLowerCase();
export const totalModelo = (g: Modelo, L: Lineas) => g.variantes.reduce((a, v) => a + (L[v.codigo]?.cantidad || 0), 0);
export const origenModelo = (g: Modelo, L: Lineas, defecto: string) => g.variantes.map(v => L[v.codigo]?.origen).find(Boolean) || defecto;

/** Si ya marcaste a mano a qué tiendas va un color y cambias cuántas compras, se respetan esas tiendas: la cantidad
 *  nueva se reparte entre ellas en la misma proporción (nunca aparece una tienda que no marcaste).
 *  null = no había reparto a mano (se usa el sugerido). */
export function ajustarReparto(reparto: Record<string, number> | null | undefined, n: number): Record<string, number> | null {
  if (!reparto) return null;
  const ids = Object.keys(reparto).filter(k => reparto[k] > 0);
  if (!ids.length || n <= 0) return null;
  const out = Object.fromEntries(Object.entries(repartirEntero(n, ids.map(k => reparto[k]), ids)).filter(([, q]) => q > 0));
  return Object.keys(out).length ? out : null;
}

/** Las tiendas que tocaste en «Enviar» siguen valiendo mientras haya reparto a mano. */
const conTocadas = (l: LineaPedido, antes: LineaPedido | undefined): LineaPedido => ({ ...l, tocadas: l.reparto ? antes?.tocadas ?? null : null });

/** Reparte un total entre los colores según lo que vende cada uno. */
export function conTotal(ctx: Contexto, g: Modelo, n: number, L: Lineas, defecto: string): Lineas {
  n = Math.max(0, Math.round(n || 0));
  // se reparte según lo que necesita cada color (sugerido por color); si no hay sugerido, según lo que vende
  const sc = sugColores(ctx, g);
  let pesos = g.variantes.map(v => sc[v.color] || 0);
  if (!pesos.some(Boolean)) pesos = g.variantes.map(v => calcModelo(ctx, g, v.color).v);
  const rep = repartirEntero(n, pesos, g.variantes.map(v => v.codigo));
  const origen = origenModelo(g, L, defecto);
  const out = { ...L };
  for (const v of g.variantes) {
    const q = rep[v.codigo] || 0;
    if (q > 0) out[v.codigo] = conTocadas({ codigo: v.codigo, cantidad: q, origen, reparto: ajustarReparto(L[v.codigo]?.reparto, q), disponible: L[v.codigo]?.disponible ?? null }, L[v.codigo]); else delete out[v.codigo];
  }
  return out;
}
export function conVariante(g: Modelo, codigo: string, n: number, L: Lineas, defecto: string): Lineas {
  n = Math.max(0, Math.round(n || 0));
  const out = { ...L };
  if (n > 0) out[codigo] = conTocadas({ codigo, cantidad: n, origen: origenModelo(g, L, defecto), reparto: ajustarReparto(L[codigo]?.reparto, n), disponible: L[codigo]?.disponible ?? null }, L[codigo]); else delete out[codigo];
  return out;
}
export function conDisponible(codigo: string, valor: string, L: Lineas): Lineas {
  const l = L[codigo]; if (!l) return L;
  return { ...L, [codigo]: { ...l, disponible: valor === '' ? null : Math.max(0, Math.round(Number(valor) || 0)) } };
}
/** Claro: lo que falta (pedido − lo que Claro tenía) por modelo; null si no se ha indicado.
 *  Se cuenta color por color: lo que sobra de uno no tapa lo que falta de otro. */
export function faltaClaro(g: Modelo, L: Lineas): { pedido: number; tiene: number; falta: number } | null {
  const ls = g.variantes.map(v => L[v.codigo]).filter(l => l && l.disponible != null);
  if (!ls.length) return null;
  const pedido = ls.reduce((a, l) => a + l.cantidad, 0), tiene = ls.reduce((a, l) => a + (l.disponible as number), 0);
  return { pedido, tiene, falta: ls.reduce((a, l) => a + Math.max(0, l.cantidad - (l.disponible as number)), 0) };
}
/** Claro: el almacén puede ser distinto en cada color. */
export function conOrigenVariante(codigo: string, origen: string, L: Lineas): Lineas {
  return L[codigo] ? { ...L, [codigo]: { ...L[codigo], origen } } : L;
}
export function conOrigen(g: Modelo, origen: string, L: Lineas): Lineas {
  const out = { ...L };
  for (const v of g.variantes) if (out[v.codigo]) out[v.codigo] = { ...out[v.codigo], origen };
  return out;
}

/** Reparto efectivo de una línea, por índice de tienda. */
export function repartoDe(ctx: Contexto, g: Modelo, codigo: string, L: Lineas): Record<number, number> {
  const l = L[codigo]; if (!l || l.cantidad <= 0) return {};
  const v = g.variantes.find(x => x.codigo === codigo)!;
  if (!l.reparto) return repartoAuto(ctx, g, v.color, l.cantidad);
  const out: Record<number, number> = {};
  for (const [id, q] of Object.entries(l.reparto)) { const i = ctx.tiendas.findIndex(t => t.id === +id); if (i >= 0 && q > 0) out[i] = q; }
  return out;
}
/** Escribir en "Enviar": guarda el reparto a mano y la cantidad a comprar de ese color pasa a ser la suma.
 *  Funciona aunque todavía no haya nada en "Comprar". */
export function conEnvio(ctx: Contexto, g: Modelo, codigo: string, tiendaIdx: number, q: number, L: Lineas, defecto: string): Lineas {
  const actual = repartoDe(ctx, g, codigo, L);
  actual[tiendaIdx] = Math.max(0, Math.round(q || 0));
  const reparto: Record<string, number> = {};
  for (const [i, n] of Object.entries(actual)) if (n > 0) reparto[String(ctx.tiendas[+i].id)] = n;
  const cantidad = Object.values(reparto).reduce((a, b) => a + b, 0);
  const out = { ...L };
  if (!cantidad) { delete out[codigo]; return out; }
  // esta tienda la decidiste tú: cuenta para el reparto aprendido (las demás siguen con lo sugerido y no cuentan)
  const tocadas = [...new Set([...(L[codigo]?.reparto ? L[codigo]?.tocadas ?? [] : []), String(ctx.tiendas[tiendaIdx].id)])];
  out[codigo] = { codigo, cantidad, origen: L[codigo]?.origen || origenModelo(g, L, defecto), reparto, disponible: L[codigo]?.disponible ?? null, tocadas };
  return out;
}
export const sinRepartoManual = (codigo: string, L: Lineas): Lineas => L[codigo] ? { ...L, [codigo]: { ...L[codigo], reparto: null, tocadas: null } } : L;
