import * as XLSX from 'xlsx';
import { repartoAuto, trasladosModelo, nombreTraslado } from './calculo.ts';
import { indiceCodigos } from './enlaces.ts';
import { titulo } from './colores.ts';
import { MODULOS, type Analisis, type Contexto, type Pedido } from './tipos.ts';

import { origenTexto } from './pedido-ui.ts';
export * from './pedido-ui.ts';

export interface LineaDetallada {
  codigo: string; modelo: string; modeloId: string; color: string; hex: string; cantidad: number; origen: string;
  reparto: { tiendaId: number; tienda: string; erp: string; q: number }[];
}

/** Junta el pedido con el análisis: modelo, color y reparto efectivo (manual o automático) por línea. */
export function detallarPedido(an: Analisis, ctx: Contexto, p: Pedido): LineaDetallada[] {
  const out: LineaDetallada[] = [], indice = indiceCodigos(an.modelos);
  for (const l of p.lineas) {
    if (l.cantidad <= 0) continue;
    const y = indice.get(l.codigo); if (!y) continue;
    const { g, v: x, parte } = y;   // parte: un pedido de antes de enlazar sale con el código y el nombre que se pidió
    let rep: Record<number, number>;
    if (l.reparto) { rep = {}; for (const [id, q] of Object.entries(l.reparto)) { const i = an.tiendas.findIndex(t => t.id === +id); if (i >= 0 && q > 0) rep[i] = q; } }
    else rep = repartoAuto(ctx, g, x.color, l.cantidad);
    out.push({
      codigo: l.codigo, modelo: titulo(parte?.nombre ?? g.nombre), modeloId: g.id, color: parte?.color ?? x.color, hex: x.hex, cantidad: l.cantidad, origen: origenTexto(p.modulo, l.origen),
      reparto: Object.entries(rep).filter(([, q]) => q > 0).map(([i, q]) => ({ tiendaId: an.tiendas[+i].id, tienda: an.tiendas[+i].corto, erp: an.tiendas[+i].erp, q })),
    });
  }
  return out;
}

export function libroPedido(an: Analisis, ctx: Contexto, p: Pedido, fecha = new Date()): Uint8Array {
  const L = detallarPedido(an, ctx, p), wb = XLSX.utils.book_new(), hoy = fecha.toLocaleDateString('es-DO');
  const etiquetaOrigen = p.modulo === 'claro' ? 'Almacén Claro' : 'Suplidor';
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    [`Compra · ${MODULOS[p.modulo]} · ${hoy}`], [],
    ['Código', 'Modelo', 'Color', 'Cantidad', etiquetaOrigen],
    ...L.map(l => [l.codigo, l.modelo, l.color, l.cantidad, l.origen]),
    [], ['', '', 'Total', L.reduce((a, l) => a + l.cantidad, 0)],
  ]), 'Compra');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ['Código', 'Modelo', 'Color', 'Tienda', 'Unidades'],
    ...L.flatMap(l => l.reparto.map(r => [l.codigo, l.modelo, l.color, r.erp, r.q])),
  ]), 'Reparto a tiendas');
  const tr: (string | number)[][] = [];
  for (const g of an.modelos) for (const m of trasladosModelo(ctx, g)) if (m.q > 0) tr.push([nombreTraslado(g, m), m.color, an.tiendas[m.de].erp, an.tiendas[m.a].erp, m.q, Math.round(m.min), +m.km.toFixed(1), m.motivo]);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Modelo', 'Color', 'Desde', 'Hacia', 'Unidades', 'Minutos', 'Km', 'Motivo'], ...tr]), 'Traslados');
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as Uint8Array;
}

export function correoPedido(an: Analisis, ctx: Contexto, p: Pedido, fecha = new Date()): { asunto: string; cuerpo: string } {
  const L = detallarPedido(an, ctx, p), hoy = fecha.toLocaleDateString('es-DO');
  const quien = p.modulo === 'claro' ? 'Claro' : 'suplidores';
  const total = L.reduce((a, l) => a + l.cantidad, 0);
  const disp = new Map(p.lineas.map(l => [l.codigo, l.disponible]));
  let t = `Hola Luis,\n\nCompra a ${quien}${p.modulo === 'claro' ? '' : ` (${MODULOS[p.modulo]})`} del ${hoy}. Total: ${total} unidades.\n`;
  const por: Record<string, LineaDetallada[]> = {};
  for (const l of L) (por[l.origen] ||= []).push(l);
  for (const [o, ls] of Object.entries(por)) {
    t += `\n${o.toUpperCase()} — ${ls.reduce((a, l) => a + l.cantidad, 0)} unidades\n`;
    for (const l of ls) {
      const d = disp.get(l.codigo);
      t += `  • ${l.codigo}  ${l.modelo} ${l.color}: ${l.cantidad}`;
      if (p.modulo === 'claro' && d != null && d < l.cantidad) t += `  (Claro solo tenía ${d}: faltan ${l.cantidad - d}, mover de tiendas)`;
      t += `\n    Cuando llegue, enviar a: ${l.reparto.map(r => `${r.tienda} ${r.q}`).join(', ') || 'almacén'}\n`;
    }
  }
  t += `\nEl Excel con el detalle va adjunto.\n\nGracias.`;
  return { asunto: `Compra a ${quien} – ${hoy}`, cuerpo: t };
}

type Movs = { g: { nombre: string }; moves: { color: string; de: number; a: number; q: number; min: number; km: number; motivo: string; nombre?: string }[] }[];

export function libroTraslados(an: Analisis, grupos: Movs, fecha = new Date()): Uint8Array {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    [`Traslados · ${MODULOS[an.modulo]} · ${fecha.toLocaleDateString('es-DO')}`], [],
    ['Modelo', 'Color', 'Desde', 'Hacia', 'Unidades', 'Minutos', 'Km', 'Motivo'],
    ...grupos.flatMap(x => x.moves.map(m => [nombreTraslado(x.g, m), m.color, an.tiendas[m.de].erp, an.tiendas[m.a].erp, m.q, Math.round(m.min), +m.km.toFixed(1), m.motivo])),
  ]), 'Traslados');
  // hoja por tienda de origen: lo que cada tienda tiene que despachar
  const porOrigen: (string | number)[][] = [['Desde', 'Hacia', 'Modelo', 'Color', 'Unidades']];
  grupos.flatMap(x => x.moves.map(m => ({ x, m }))).sort((a, b) => an.tiendas[a.m.de].erp.localeCompare(an.tiendas[b.m.de].erp))
    .forEach(({ x, m }) => porOrigen.push([an.tiendas[m.de].erp, an.tiendas[m.a].erp, nombreTraslado(x.g, m), m.color, m.q]));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(porOrigen), 'Por tienda que envía');
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as Uint8Array;
}

/** Hoja de ruta de traslados en Excel: las filas ya vienen armadas desde la pantalla (parada, tienda, hora, qué recoger y dejar). */
export function libroRuta(titulo: string, encabezado: string[], filas: (string | number)[][]): Uint8Array {
  const wb = XLSX.utils.book_new();
  const hoja = XLSX.utils.aoa_to_sheet([[titulo], [], encabezado, ...filas]);
  hoja['!cols'] = encabezado.map((h, i) => ({ wch: Math.min(48, Math.max(h.length, ...filas.map(f => String(f[i] ?? '').length)) + 2) }));
  XLSX.utils.book_append_sheet(wb, hoja, 'Ruta');
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as Uint8Array;
}
