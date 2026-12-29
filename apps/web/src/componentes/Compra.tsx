import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ESTADO_HEX, ESTADO_TXT, fmt, type Calculo } from '@baldera/core/calculo';
import { titulo } from '@baldera/core/colores';
import { ALMACENES_CLARO, claveSuplidor, ITBIS, origenPorDefecto, origenTexto, SUGERIDOS_EP, suplidoresDe } from '@baldera/core/pedido-ui';
import { preciosDeModelo } from '@baldera/core/comparativa';
import type { Contexto, Modelo, Modulo } from '@baldera/core/tipos';
import { api, type Precios } from '../api.ts';
import { conDisponible, conOrigen, conTotal, faltaClaro, origenModelo, textoModelo, totalModelo, useEstado, type Lineas } from '../estado.ts';
import { pesos, ponerItbis, useCostosClaro } from '../costos.ts';
import { Ayuda, BadgeEstatus, MarcaEnlazado, BadgePrio, Ico, Ventana } from './ui.tsx';
import { PopFiltro, describirFiltro, filtroActivo, pasaFiltro, type FiltroCol, type Valor } from './FiltroColumna.tsx';
import { CLAVE_ALERTAS, fechaCorta, useVencimientosLuis } from './PorVencerLuis.tsx';
import { CoberturaBarra } from './Cobertura.tsx';
import { AvisoPedidoAnterior } from './PedidoAnterior.tsx';

const RAPIDOS: Record<string, (c: Calculo, g: Modelo, t: number, r: boolean) => boolean> = {
  Todos: () => true,
  'Sin revisar': (_c, _g, _t, r) => !r,
  Urge: c => c.prioridad === 'Urge',
  Pronto: c => c.prioridad === 'Pronto',
  'Quiebre en tiendas': c => c.quiebres > 0,
  Parados: c => c.parados > 0,
  'En el pedido': (_c, _g, t) => t > 0,
  Descontinuados: (_c, g) => g.descontinuado,
  'Con sustitutos': c => !!c.grupo,
};

/* Columnas que se pueden ordenar y filtrar con el ▾ (como en el HTML de Jackson) */
type Col = 'nombre' | 'v' | 'e' | 'prioridad' | 'estatus' | 'sugerido' | 'precio' | 'comprar' | 'disp' | 'origen' | 'desc' | 'revisado';
const NUMERICAS = new Set<Col>(['v', 'e', 'sugerido', 'precio', 'comprar', 'disp']);
const ORDEN_PRIO = { Urge: 0, Pronto: 1, Baja: 2 } as const;
const ORDEN_EST = { Quiebre: 0, Reponer: 1, Saludable: 2, Sobrestock: 3, 'Sin mov.': 4, Agotado: 5 } as const;

const OTRO = '\u0000otro';
export function SelectorOrigen({ g, tam = 'select-sm', ancho = 'w-32' }: { g: Modelo; tam?: string; ancho?: string }) {
  const { modulo, lineas, setLineas } = useEstado(), [otro, setOtro] = useState(false), claro = modulo === 'claro';
  const { data: propios } = useQuery({ queryKey: ['suplidores', modulo], queryFn: () => api.suplidores(modulo), staleTime: 60_000, enabled: !claro });
  const val = origenModelo(g, lineas, origenPorDefecto(modulo));
  const ops: (readonly [string, string])[] = claro ? Object.entries(ALMACENES_CLARO) : [...suplidoresDe(modulo), ...propios ?? []].map(s => [s, s] as const);
  if (val && !ops.some(([k]) => k === val)) ops.push([val, origenTexto(modulo, val)]);   // un pedido empezado con otro suplidor lo sigue mostrando
  return (<>
    <select className={`select ${tam} ${ancho} editable`} value={val} onClick={e => e.stopPropagation()}
      onChange={e => { const v = e.target.value; if (v === OTRO) setOtro(true); else setLineas(L => conOrigen(g, v, L)); }}
      aria-label={claro ? 'Almacén Claro' : 'Suplidor'} title={val ? undefined : 'Ningún suplidor de tu lista tiene precio de este modelo. Puedes elegir uno.'}>
      {!val && <option value="" disabled>Elegir…</option>}
      {ops.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
      {!claro && <option value={OTRO}>+ Otro suplidor…</option>}
    </select>
    {otro && <OtroSuplidor g={g} modulo={modulo} propios={propios ?? []} elegir={n => { setLineas(L => conOrigen(g, n, L)); setOtro(false); }} onCerrar={() => setOtro(false)} />}
  </>);
}

/** «+ Otro suplidor…»: se escribe (o se toca uno de los que ya usa) y queda en la lista para las próximas compras. */
function OtroSuplidor({ g, modulo, propios, elegir, onCerrar }: { g: Modelo; modulo: Modulo; propios: string[]; elegir: (nombre: string) => void; onCerrar: () => void }) {
  const qc = useQueryClient(), [nombre, setNombre] = useState(''), [error, setError] = useState(''), [ocupado, setOcupado] = useState(false);
  const datos = qc.getQueryData<Precios>(['precios', modulo]);
  const conPrecio = (datos ? preciosDeModelo(datos, g) : []).map(p => ({ s: p.fuente.nombre, precio: p.item.precio }));   // los que venden este modelo, primero
  const ya = new Set([...suplidoresDe(modulo), ...propios].map(claveSuplidor));
  const sugeridos = [...conPrecio, ...(modulo === 'ep' ? SUGERIDOS_EP : []).map(s => ({ s, precio: 0 }))].filter(({ s }) => { const k = claveSuplidor(s); if (!k || ya.has(k)) return false; ya.add(k); return true; });
  const cambiar = async (c: { agregar: string } | { quitar: string }) => {
    setOcupado(true); setError('');
    try { const r = await api.cambiarSuplidores(modulo, c); qc.setQueryData(['suplidores', modulo], r.lista); if (r.nombre) elegir(r.nombre); }
    catch (e) { setError((e as Error).message); }
    setOcupado(false);
  };
  return createPortal(
    <div onClick={e => e.stopPropagation()} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); onCerrar(); } }}>
      <Ventana titulo="Otro suplidor" sub={`Para ${titulo(g.nombre)}. Queda en la lista para las próximas compras.`} onCerrar={onCerrar} ancho="max-w-md">
        <form className="p-6 space-y-4" onSubmit={e => { e.preventDefault(); if (nombre.trim()) void cambiar({ agregar: nombre }); }}>
          <div className="flex gap-2">
            <input className="input flex-1" autoFocus maxLength={40} value={nombre} onChange={e => setNombre(e.target.value)} aria-label="Nombre del suplidor" placeholder="Nombre del suplidor" />
            <button className="btn btn-primary" disabled={ocupado || !nombre.trim()}>Agregar</button>
          </div>
          {error && <div className="text-sm text-error" role="alert">{error}</div>}
          {sugeridos.length > 0 && <div><div className="text-xs opacity-60 mb-2">O toca uno de estos</div>
            <div className="flex flex-wrap gap-2">{sugeridos.map(({ s, precio }) => <button key={s} type="button" className="btn btn-sm" disabled={ocupado} onClick={() => void cambiar({ agregar: s })}>+ {s}{precio > 0 && <span className="opacity-70 font-normal">{pesos(precio)}</span>}</button>)}</div></div>}
          {propios.length > 0 && <div><div className="text-xs opacity-60 mb-2">Agregados por ti (quitarlo no cambia los pedidos hechos)</div>
            <div className="flex flex-wrap gap-2">{propios.map(s => <span key={s} className="badge badge-lg gap-1 pr-1">{s}<button type="button" className="btn btn-ghost btn-xs btn-circle" disabled={ocupado} onClick={() => void cambiar({ quitar: s })} aria-label={`Quitar ${s} de la lista`}><Ico n="x" className="w-3.5 h-3.5" /></button></span>)}</div></div>}
        </form>
      </Ventana>
    </div>, document.body);
}

function MiniTiendas({ c }: { c: Calculo }) {
  return (
    <div className="flex items-end gap-[2px] h-7 crece-y" aria-hidden>
      {c.porTienda.filter(x => x.t.lat != null && !x.t.especial).map(x => (
        <span key={x.i} title={`${x.t.corto}: V ${x.v} · S ${x.e} · ${ESTADO_TXT[x.estado]}`} className="w-1.5 rounded-sm"
          style={{ height: Math.max(3, Math.min(28, 4 + x.v / Math.max(1, c.v) * 120)), background: ESTADO_HEX[x.estado] }} />
      ))}
    </div>
  );
}

/** Precio del modelo: el de cada color (pueden ser distintos). min/max null si la lista no trae ninguno. */
function precioModelo(g: Modelo, lineas: Lineas, precio: (codigo: string) => number | null) {
  const ps = g.variantes.map(v => precio(v.codigo)).filter((p): p is number => p != null);
  const sub = g.variantes.reduce((a, v) => a + (lineas[v.codigo]?.cantidad ?? 0) * (precio(v.codigo) ?? 0), 0);
  const sinP = g.variantes.some(v => (lineas[v.codigo]?.cantidad ?? 0) > 0 && precio(v.codigo) == null);
  return { min: ps.length ? Math.min(...ps) : null, max: ps.length ? Math.max(...ps) : null, sub, sinP };
}

interface PropsFila {
  g: Modelo; c: Calculo; modulo: Modulo; ctx: Contexto; lineas: Lineas; revisado: boolean; vencer: { vencidos: number; porVencer: number; detalle: string } | null;
  precio: (codigo: string) => number | null; costos: ReturnType<typeof useCostosClaro>['costos']; hayPrecios: boolean; cargandoPrecios: boolean;
  setLineas: (f: (l: Lineas) => Lineas) => void; marcarRevisado: (id: string, valor?: boolean) => void; abrirModelo: (id: string) => void; descontinuar: (g: Modelo) => void;
}
/** Una fila solo se vuelve a dibujar si cambia algo suyo: del pedido se miran nada más las cantidades de sus colores. */
const igualFila = (a: PropsFila, b: PropsFila) => (Object.keys(b) as (keyof PropsFila)[]).every(k => k === 'lineas' || a[k] === b[k])
  && b.g.variantes.every(v => a.lineas[v.codigo] === b.lineas[v.codigo]);
const Fila = memo(function Fila({ g, c, modulo, ctx, lineas, revisado, vencer, precio, costos, hayPrecios, cargandoPrecios, setLineas, marcarRevisado, abrirModelo, descontinuar }: PropsFila) {
  const t = totalModelo(g, lineas), defecto = origenPorDefecto(modulo), usaDisp = modulo === 'claro', usaDesc = !usaDisp;
  return (
    <tr className={`cursor-pointer hover:bg-base-200/60 ${t ? 'bg-primary/5 shadow-[inset_3px_0_0_var(--color-primary)]' : ''} ${revisado && !t ? 'opacity-70' : ''}`} onClick={() => abrirModelo(g.id)}>
      <td>
        <div className={`font-semibold ${g.descontinuado ? 'line-through decoration-1 opacity-60' : ''}`}>{titulo(g.nombre)}</div>
        <MarcaEnlazado g={g} />
        <div className="flex items-center gap-1.5 mt-1">
          {g.variantes.map(v => <span key={v.codigo} className="swatch" style={{ background: v.hex }} title={v.color} />)}
          {g.descontinuado && <span className="badge badge-xs badge-warning">descontinuado</span>}
          {(() => { const vz = vencer; return vz ? <span className={`badge badge-xs ${vz.vencidos ? 'badge-error' : 'badge-warning'}`}
            title={`En consignación, según Luis: ${vz.vencidos} vencidos y ${vz.porVencer} por vencer en tienda. ${vz.detalle}`}>
            {vz.vencidos ? `${vz.vencidos} ${vz.vencidos === 1 ? 'vencido' : 'vencidos'}` : ''}{vz.vencidos && vz.porVencer ? ' · ' : ''}{vz.porVencer ? `${vz.porVencer} por vencer` : ''}</span> : null; })()}
          {c.grupo && <span className="badge badge-xs badge-secondary badge-outline" title={`Se compra junto con: ${c.grupo.miembros.filter(m => m.id !== g.id).map(m => titulo(m.nombre)).join(', ')}. Solo sugeriría ${c.grupo.sugInd}.`}>↔ {c.grupo.miembros.length - 1} sust.</span>}
        </div>
      </td>
      <td className="text-right num">{fmt(c.v)}</td>
      <td className="text-right num">{fmt(c.e)}</td>
      <td><BadgePrio p={c.prioridad} /></td>
      <td><BadgeEstatus e={c.estatus} /></td>
      <td><MiniTiendas c={c} /></td>
      <td className={`text-right num font-bold ${c.sugerido ? 'text-primary' : 'opacity-40'}`}>{c.sugerido || '—'}</td>
      {usaDisp && (() => { const p = precioModelo(g, lineas, precio);
        const tit = g.variantes.map(v => { const x = costos?.[String(v.codigo).trim()]; return `${v.color}: ${x ? `${pesos(x.costo)} sin ITBIS · ${pesos(x.costo * (1 + ITBIS))} con ITBIS${x.fecha ? ` · costo del ${x.fecha}` : ''}` : 'no está en la lista de precios'}`; }).join('\n');
        return <td className="text-right whitespace-nowrap" title={tit}>
          {p.min == null ? <span className="text-xs opacity-50">{cargandoPrecios ? '…' : hayPrecios ? 'sin precio' : '—'}</span>
            : <b className="num">{pesos(p.min)}{p.min !== p.max && <><br />a {Math.round(p.max!).toLocaleString('es-DO')}</>}</b>}
          {t > 0 && p.sub > 0 && <div className="text-[11px] font-bold text-primary num">× {t} = {pesos(p.sub)}{p.sinP ? ' + sin precio' : ''}</div>}
        </td>; })()}
      <td onClick={e => e.stopPropagation()}>
        <div className="join">
          <button className="btn btn-sm join-item editable" aria-label="Quitar uno" onClick={() => { marcarRevisado(g.id); setLineas(L => conTotal(ctx, g, t - 1, L, defecto)); }}>−</button>
          <input type="number" min={0} className="input input-sm join-item cant num editable" placeholder="0" aria-label={`Cantidad de ${titulo(g.nombre)}`}
            value={t || ''} onFocus={e => e.target.select()} onChange={e => { marcarRevisado(g.id); setLineas(L => conTotal(ctx, g, Number(e.target.value), L, defecto)); }} />
          <button className="btn btn-sm join-item editable" aria-label="Agregar uno" onClick={() => { marcarRevisado(g.id); setLineas(L => conTotal(ctx, g, t + 1, L, defecto)); }}>+</button>
        </div>
        {c.sugerido > 0 && !t && <button className="btn btn-link btn-xs px-1 editable" onClick={() => { marcarRevisado(g.id); setLineas(L => conTotal(ctx, g, c.sugerido, L, defecto)); }}>usar {c.sugerido}</button>}
        {t > 0 && g.variantes.length > 1 && <div className="text-[11px] opacity-70 mt-1">{g.variantes.filter(v => lineas[v.codigo]).map(v => `${v.color} ${lineas[v.codigo].cantidad}`).join(' · ')}</div>}
      </td>
      {usaDisp && <td onClick={e => e.stopPropagation()}>{t > 0 ? (() => {
        const pedidas = g.variantes.filter(v => (lineas[v.codigo]?.cantidad ?? 0) > 0), f = faltaClaro(g, lineas);
        return <div className="space-y-1">
          {pedidas.map(v => <label key={v.codigo} className="flex items-center gap-1.5" title={`Cuántas tiene Claro de ${v.color}. Vacío = no lo has preguntado o tiene todo.`}>
            {g.variantes.length > 1 && <span className="swatch shrink-0" style={{ background: v.hex }} />}
            <input type="number" min={0} className="input input-sm w-14 px-1 text-center num sin-flechas editable" placeholder="—" aria-label={`Disponible en Claro de ${titulo(g.nombre)} ${v.color}`}
              value={lineas[v.codigo]?.disponible ?? ''} onFocus={e => e.target.select()} onChange={e => { const n = e.target.value; setLineas(L => conDisponible(v.codigo, n, L)); }} /></label>)}
          {f && <div className={`text-[11px] whitespace-nowrap ${f.falta ? 'text-warning font-semibold' : 'text-success'}`}>{f.falta ? `${f.falta === 1 ? 'falta' : 'faltan'} ${f.falta}` : 'completo'}</div>}
        </div>; })() : <span className="text-xs opacity-40" title="Pon primero cuántas compras">—</span>}</td>}
      <td onClick={e => e.stopPropagation()}>{t > 0 ? <><SelectorOrigen g={g} ancho={usaDisp ? 'w-28 truncate' : 'w-32'} />
        {new Set(g.variantes.filter(v => lineas[v.codigo]).map(v => lineas[v.codigo].origen)).size > 1 && <div className="text-[11px] text-info mt-1">varios almacenes · ver detalle</div>}</> : <span className="text-xs opacity-40">—</span>}</td>
      {usaDesc && <td className="text-center" onClick={e => e.stopPropagation()}>
        <input type="checkbox" className="checkbox checkbox-sm checkbox-warning editable" checked={g.descontinuado} onChange={() => descontinuar(g)}
          title={g.descontinuado ? 'Descontinuado: no se sugiere comprar. Clic para quitarlo.' : 'Marcar como descontinuado (ya no viene)'} aria-label={`Descontinuado ${titulo(g.nombre)}`} /></td>}
      <td className="text-center" onClick={e => e.stopPropagation()}>
        <input type="checkbox" className="checkbox checkbox-sm checkbox-success editable" checked={revisado} onChange={e => marcarRevisado(g.id, e.target.checked)}
          aria-label={`Revisado ${titulo(g.nombre)}`} title={revisado ? 'Revisado en este pedido. Clic para quitarlo.' : 'Marcar como revisado'} /></td>
    </tr>);
}, igualFila);

/** Filas que se dibujan al entrar; las demás se añaden solas al bajar (dibujar cientos de golpe trababa la pantalla). */
const PRIMERAS = 40, MAS = 60;

export const Compra = memo(function Compra({ busqueda, setBusqueda, irA }: { busqueda: string; setBusqueda: (t: string) => void; irA: (v: string) => void }) {
  const { modulo, modelos, ctx, lineas, setLineas, abrirModelo, an, aviso, revisados, marcarRevisado, setCob } = useEstado();
  const qc = useQueryClient();
  const [rapidoR, setRapido] = useState('Todos');
  const [filtros, setFiltros] = useState<Partial<Record<Col, FiltroCol>>>({});
  const [orden, setOrden] = useState<{ col: Col; dir: 1 | -1 }>({ col: 'v', dir: -1 });
  const [abierto, setAbierto] = useState<{ col: Col; ancla: DOMRect } | null>(null);
  const cerrar = useCallback(() => setAbierto(null), []);
  const usaDesc = modulo !== 'claro';   // en Claro no se marcan descontinuados (igual que en el v34)
  // Claro: precio de cada equipo (costo de la lista del ERP), total de la compra y lo que Claro tiene disponible
  const cc = useCostosClaro(modulo);
  const usaDisp = modulo === 'claro';
  const defecto = origenPorDefecto(modulo);
  // equipos de este modelo que están vencidos o por vencer en alguna tienda (reporte de consignación de Luis)
  const venc = useVencimientosLuis();
  const vencerDe = useCallback((g: Modelo) => {
    let vencidos = 0, porVencer = 0;
    const tiendas = new Map<string, number>();
    for (const v of g.variantes) {
      const r = venc.porCodigo.get(String(v.codigo).trim());
      if (!r) continue;
      vencidos += r.vencidos; porVencer += r.porVencer;
      for (const t of r.tiendas) tiendas.set(t.tienda, (tiendas.get(t.tienda) ?? 0) + t.vencidos + t.porVencer);
    }
    if (!vencidos && !porVencer) return null;
    const corto = (erp: string) => ctx.tiendas.find(t => t.erp.toUpperCase() === erp.toUpperCase())?.corto ?? erp;
    return { vencidos, porVencer, detalle: [...tiendas].sort((a, b) => b[1] - a[1]).map(([t, n]) => `${corto(t)} ${n}`).join(' · ') };
  }, [venc.porCodigo, ctx.tiendas]);
  const vencer = useMemo(() => new Map(modelos.map(({ g }) => [g.id, vencerDe(g)] as const)), [modelos, vencerDe]);
  const conVencer = useMemo(() => modelos.filter(({ g }) => vencer.get(g.id)), [modelos, vencer]);
  const rapido = rapidoR === 'Por vencer' && !conVencer.length ? 'Todos' : rapidoR;   // en otro módulo sin equipos por vencer vuelve a «Todos»
  const rapidos = [...Object.keys(RAPIDOS), ...(modulo === 'claro' ? ['Por vencer'] : [])];   // solo en Claro (consignación, regla de los 45 días); sin equipos así queda apagado y dice por qué
  const TITULOS: Record<Col, string> = { nombre: 'Modelo', v: 'V', e: 'S', prioridad: 'Prioridad', estatus: 'Estatus', sugerido: 'Sugerido', precio: 'Precio', comprar: 'Comprar', disp: 'Disp. Claro', origen: modulo === 'claro' ? 'Almacén Claro' : 'Suplidor', desc: 'Desc.', revisado: 'Rev.' };

  /** Lo que muestra (d) y el número para ordenar o comparar (n) de cada columna. */
  const valor = useCallback((col: Col, { g, c }: { g: Modelo; c: Calculo }): Valor => {
    const t = totalModelo(g, lineas);
    switch (col) {
      case 'nombre': return { d: titulo(g.nombre), n: 0 };
      case 'v': return { d: fmt(c.v), n: c.v };
      case 'e': return { d: fmt(c.e), n: c.e };
      case 'prioridad': return { d: c.prioridad, n: ORDEN_PRIO[c.prioridad] };
      case 'estatus': return { d: c.estatus, n: ORDEN_EST[c.estatus] };
      case 'sugerido': return { d: c.sugerido ? String(c.sugerido) : '—', n: c.sugerido };
      case 'precio': { const p = precioModelo(g, lineas, cc.precio); return { d: p.min == null ? 'Sin precio' : pesos(p.min), n: p.min ?? 0 }; }
      case 'comprar': return { d: t ? String(t) : '(vacío)', n: t };
      case 'disp': { const f = faltaClaro(g, lineas); return { d: f ? String(f.tiene) : '(vacío)', n: f ? f.tiene : -1 }; }
      case 'origen': return { d: t ? origenTexto(modulo, origenModelo(g, lineas, defecto)) : '(vacío)', n: 0 };
      case 'desc': return { d: g.descontinuado ? 'Descontinuado' : 'Activo', n: g.descontinuado ? 1 : 0 };
      case 'revisado': return { d: revisados.has(g.id) ? 'Revisado' : 'Sin revisar', n: revisados.has(g.id) ? 1 : 0 };
    }
  }, [lineas, revisados, modulo, defecto, cc.precio]);

  // filas que pasan los chips rápidos y la búsqueda (sobre estas se aplican los filtros de columna)
  const base = useMemo(() => modelos.filter(({ g, c }) => (rapido === 'Por vencer' ? !!vencerDe(g) : (RAPIDOS[rapido] ?? RAPIDOS.Todos)(c, g, totalModelo(g, lineas), revisados.has(g.id)))
    && (!busqueda || textoModelo(g).includes(busqueda.toLowerCase()))), [modelos, rapido, busqueda, lineas, revisados, vencerDe]);
  const pasaTodo = useCallback((x: { g: Modelo; c: Calculo }, salvo?: Col) => (Object.keys(filtros) as Col[]).every(k => k === salvo || pasaFiltro(filtros[k], valor(k, x))), [filtros, valor]);
  const lista = useMemo(() => {
    const L = base.filter(x => pasaTodo(x));
    const { col, dir } = orden, num = NUMERICAS.has(col) || col === 'prioridad' || col === 'estatus' || col === 'desc' || col === 'revisado';
    return L.slice().sort((a, b) => { const va = valor(col, a), vb = valor(col, b); return dir * (num ? va.n - vb.n : va.d.localeCompare(vb.d, 'es')) || b.c.v - a.c.v; });
  }, [base, pasaTodo, orden, valor]);
  // se empieza por las primeras filas y al acercarse al final se añaden más; con otro filtro, orden o módulo se vuelve al principio
  const [visibles, setVisibles] = useState(PRIMERAS);
  const [visto, setVisto] = useState({ modulo, rapido, busqueda, filtros, orden });
  if (visto.modulo !== modulo || visto.rapido !== rapido || visto.busqueda !== busqueda || visto.filtros !== filtros || visto.orden !== orden) {
    setVisto({ modulo, rapido, busqueda, filtros, orden }); setVisibles(PRIMERAS);
  }
  const fondo = useRef<HTMLDivElement>(null);
  const faltan = lista.length > visibles;
  useEffect(() => {
    if (!faltan || !fondo.current) return;
    const o = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) setVisibles(n => n + MAS); }, { rootMargin: '1500px 0px' });
    o.observe(fondo.current);
    return () => o.disconnect();
  }, [faltan, visibles]);
  const cambiarFiltro = (col: Col, f: FiltroCol | undefined) => setFiltros(x => { const n = { ...x }; if (f) n[col] = f; else delete n[col]; return n; });

  // filtros activos como chips: siempre visibles y con × para quitarlos
  const activos: [string, () => void][] = [
    ...(Object.entries(filtros) as [Col, FiltroCol][]).filter(([, f]) => filtroActivo(f)).map(([k, f]) => [`${TITULOS[k]}: ${describirFiltro(f)}`, () => cambiarFiltro(k, undefined)] as [string, () => void]),
    ...(orden.col !== 'v' || orden.dir !== -1 ? [[`Orden: ${TITULOS[orden.col]} ${orden.dir === 1 ? '↑' : '↓'}`, () => setOrden({ col: 'v', dir: -1 })] as [string, () => void]] : []),
  ];
  const limpiarTodo = () => { setFiltros({}); setOrden({ col: 'v', dir: -1 }); };

  const tot = (k: 'v' | 'e' | 'sugerido') => modelos.reduce((a, x) => a + x.c[k], 0);
  const enPedido = Object.values(lineas).reduce((a, l) => a + l.cantidad, 0);
  const fecha = (s: string | null) => s ? new Date(s + 'T00:00').toLocaleDateString('es-DO', { day: 'numeric', month: 'short' }) : '';
  /* Encabezado: clic en el nombre ordena; el ▾ abre ordenar + filtrar (como en Excel). */
  const Th = ({ k, children, alinear = 'left' }: { k: Col; children?: React.ReactNode; alinear?: 'left' | 'right' | 'center' }) => {
    const activo = filtroActivo(filtros[k]), ord = orden.col === k;
    return (
      <th className={alinear === 'right' ? 'text-right' : alinear === 'center' ? 'text-center' : ''}>
        <span className="inline-flex items-center gap-0.5">
          <button className={`inline-flex items-center gap-1 hover:text-primary ${ord ? 'text-primary' : ''}`} title="Ordenar"
            onClick={() => setOrden(o => ({ col: k, dir: o.col === k ? (o.dir === 1 ? -1 : 1) : (NUMERICAS.has(k) ? -1 : 1) }))}>{children ?? TITULOS[k]}{ord ? (orden.dir === 1 ? ' ↑' : ' ↓') : ''}</button>
          <button data-colbtn className={`btn btn-xs btn-square h-5 min-h-5 w-5 ${activo ? 'btn-primary' : 'btn-ghost opacity-60 hover:opacity-100'}`} aria-label={`Ordenar y filtrar ${TITULOS[k]}`}
            title="Ordenar y filtrar esta columna" onClick={e => { const r = e.currentTarget.getBoundingClientRect(); setAbierto(a => a?.col === k ? null : { col: k, ancla: r }); }}>▾</button>
        </span>
      </th>);
  };

  const descontinuar = useCallback(async (g: Modelo) => {
    try {
      for (const v of g.variantes) await api.descontinuar(modulo, v.codigo, !g.descontinuado);
      await qc.invalidateQueries({ queryKey: ['analisis'] });
      aviso(g.descontinuado ? `${titulo(g.nombre)}: ya no está descontinuado` : `${titulo(g.nombre)}: descontinuado, no se sugerirá comprar`, 'success');
    } catch (e) { aviso((e as Error).message, 'error'); }
  }, [modulo, qc, aviso]);

  return (
    <main className="flex-1 px-6 pt-6 pb-28">
      <h1 className="sr-only">Comprar</h1>
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[['Vendidas', fmt(tot('v')), `en ${an.dias} días${an.desde ? `, del ${fecha(an.desde)} al ${fecha(an.hasta)}` : ''}`], ['Stock', fmt(tot('e')), 'en todas las tiendas'],
          ['Sugerido comprar', fmt(tot('sugerido')), `${tot('sugerido') === 1 ? 'unidad' : 'unidades'} · ${modelos.filter(m => m.c.prioridad === 'Urge').length || 'ningún'} ${modelos.filter(m => m.c.prioridad === 'Urge').length === 1 ? 'modelo urge' : 'modelos urgen'}`]].map(([a, b, sub]) => (
          <div key={a} className="tarjeta p-4">
            <div className="text-sm font-semibold opacity-60">{a}</div><div className="cifra text-3xl mt-1">{b}</div><div className="text-xs opacity-60 mt-0.5">{sub}</div>
          </div>))}
        <div className="rounded-[1.25rem] p-4 grad text-white shadow-lg shadow-primary/25">
          <div className="text-sm font-semibold opacity-90">En tu pedido</div><div className="cifra text-3xl mt-1">{fmt(enPedido)}</div>
          <div className="text-xs opacity-90 mt-0.5">{(() => { const n = new Set(Object.keys(lineas).map(cod => modelos.find(m => m.g.variantes.some(v => v.codigo === cod))?.g.id)).size; return `${n} ${n === 1 ? 'modelo' : 'modelos'}`; })()}</div>
        </div>
      </section>

      <AvisoPedidoAnterior />

      {modulo === 'claro' && venc.conectado && venc.vencidos + venc.porVencer > 0 && (() => {
        const vs = conVencer.map(({ g }) => vencerDe(g)!), venc0 = vs.reduce((a, x) => a + x.vencidos, 0), por0 = vs.reduce((a, x) => a + x.porVencer, 0);
        return (
          <div role="alert" className="alert alert-soft alert-error mt-4 text-sm">
            <Ico n="clock" /><span>En las tiendas hay <b>{venc.vencidos} teléfonos vencidos y {venc.porVencer} por vencer</b> (reporte de consignación de Luis{venc.fechaReporte ? ` del ${fechaCorta(venc.fechaReporte)}` : ''}).{' '}
              {conVencer.length ? <>De esta lista, <b>{conVencer.length} {conVencer.length === 1 ? 'modelo' : 'modelos'}</b> ({venc0} vencidos, {por0} por vencer). Antes de comprar más, mira si conviene moverlos.</> : <>Ninguno es de un modelo de esta lista.</>}</span>
            <div className="flex gap-2">
              {conVencer.length > 0 && <button className="btn btn-sm" onClick={() => setRapido('Por vencer')}>Ver en esta lista</button>}
              <button className="btn btn-sm" onClick={() => { sessionStorage.setItem(CLAVE_ALERTAS, 'vencer'); irA('alertas'); }}>Ver todos</button>
            </div>
          </div>);
      })()}

      {an.vendidosSinExistencia.length > 0 && (
        <div role="alert" className="alert alert-soft alert-warning mt-4 text-sm">
          <Ico n="alert" /><span><b>{an.vendidosSinExistencia.length} artículo(s) vendidos ya no tienen existencia</b> en ninguna tienda: {an.vendidosSinExistencia.slice(0, 6).map(c => {
            const m = modelos.find(x => x.g.variantes.some(v => v.codigo === c)); return m ? titulo(m.g.nombre) : c; }).join(', ')}{an.vendidosSinExistencia.length > 6 ? '…' : ''}</span>
        </div>)}

      <div className="tarjeta mt-5">
        <div className="px-4 pt-3 pb-3 border-b border-base-300 sticky top-16 bg-base-100 rounded-t-[1.25rem] z-20 space-y-3">
          <div className="desliza" role="group" aria-label="Ver">
            {rapidos.filter(k => usaDesc || k !== 'Descontinuados').map(k => {
              const n = k === 'Por vencer' ? conVencer.length : modelos.filter(({ g, c }) => (RAPIDOS[k] ?? RAPIDOS.Todos)(c, g, totalModelo(g, lineas), revisados.has(g.id))).length;
              return <button key={k} onClick={() => setRapido(k)} disabled={k === 'Por vencer' && !conVencer.length} aria-pressed={rapido === k}
                title={k === 'Por vencer' ? (conVencer.length ? 'Modelos con equipos vencidos o por vencer en las tiendas (reporte de consignación de Luis)' : !venc.conectado ? 'Sin conexión con la web de Luis' : 'Ningún modelo de este módulo tiene equipos vencidos o por vencer: el reporte de consignación de Luis no trae estos artículos') : undefined}
                className={`chip ${rapido === k ? 'on' : ''} ${k === 'Por vencer' && rapido !== k && conVencer.length ? 'text-error' : ''}`}>{k}{n ? <small className="num">{n}</small> : null}</button>; })}
          </div>
          <div className="flex items-center gap-3 flex-wrap">
            <label className="input input-sm w-64"><Ico n="search" className="w-4 h-4 opacity-50" /><input type="search" placeholder="Buscar modelo o código…" value={busqueda} onChange={e => setBusqueda(e.target.value)} /></label>
            <CoberturaBarra cob={ctx.cob} setCob={setCob} />
            <span className="text-xs opacity-60 hidden xl:inline">{lista.length} de {modelos.length} modelos · {(['quiebre', 'porq', 'ok', 'parado'] as const).map(k =>
              <span key={k} className="ml-2 inline-flex items-center gap-1"><i className="swatch" style={{ background: ESTADO_HEX[k] }} />{ESTADO_TXT[k]}</span>)}</span>
            {cc.usa && <div className="ml-auto flex items-center gap-2 text-xs">
              <span className="opacity-70" title={cc.lista ? `Costo de la lista de precios del ERP «${cc.lista.nombre}»` : 'Importa la lista de precios del ERP (Reportes › Importar a mano)'}>Precios</span>
              <div className="join" role="group" aria-label="Precios con o sin ITBIS">
                <button className={`btn btn-xs join-item ${cc.itbis ? 'btn-neutral' : ''}`} aria-pressed={cc.itbis} onClick={() => ponerItbis(true)}>con ITBIS</button>
                <button className={`btn btn-xs join-item ${!cc.itbis ? 'btn-neutral' : ''}`} aria-pressed={!cc.itbis} onClick={() => ponerItbis(false)}>sin ITBIS</button>
              </div>
            </div>}
            <div className={`${cc.usa ? '' : 'ml-auto '}flex items-center gap-2 text-xs`} title="Modelos que ya miraste en este pedido">
              <span className="opacity-70"><b className="num">{modelos.filter(m => revisados.has(m.g.id)).length}</b> de {modelos.length} revisados</span>
              <div className="w-28 h-1.5 rounded-full bg-base-300 overflow-hidden"><i className="block h-full bg-success transition-[width] duration-500" style={{ width: `${modelos.length ? modelos.filter(m => revisados.has(m.g.id)).length / modelos.length * 100 : 0}%` }} /></div>
            </div>
          </div>
          {activos.length > 0 && <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs opacity-60 mr-1">Filtros puestos:</span>
            {activos.map(([t, quitar]) => <span key={t} className="badge badge-primary badge-soft gap-1 py-3">{t}<button onClick={quitar} aria-label={`Quitar filtro ${t}`} className="opacity-70 hover:opacity-100"><Ico n="x" className="w-3 h-3" /></button></span>)}
            <button className="btn btn-ghost btn-xs" onClick={limpiarTodo}>Quitar todos</button>
          </div>}
        </div>
        <div className="overflow-x-auto fino">
        <table className={`table [&_th]:text-xs [&_th]:whitespace-nowrap ${usaDisp ? '[&_th]:px-1 [&_td]:px-1' : '[&_th]:px-1.5 [&_td]:px-1.5'}`}>
          <thead><tr>
            <Th k="nombre" /><Th k="v" alinear="right"><Ayuda k="V">V</Ayuda></Th><Th k="e" alinear="right"><Ayuda k="S">S</Ayuda></Th>
            <Th k="prioridad"><Ayuda k="prioridad">Prioridad</Ayuda></Th><Th k="estatus"><Ayuda k="estatus">Estatus</Ayuda></Th>
            <th><Ayuda k="tiendas">Tiendas</Ayuda></th><Th k="sugerido" alinear="right"><Ayuda k="sugerido">Sug.</Ayuda></Th>
            {cc.usa && <Th k="precio" alinear="right">Precio</Th>}
            <Th k="comprar"><Ayuda k="comprar">Comprar</Ayuda></Th>{usaDisp && <Th k="disp"><Ayuda k="disp">Disp.</Ayuda></Th>}<Th k="origen"><Ayuda k="suplidor">{usaDisp ? 'Almacén' : TITULOS.origen}</Ayuda></Th>
            {usaDesc && <Th k="desc" alinear="center"><Ayuda k="descont" der>Desc.</Ayuda></Th>}<Th k="revisado" alinear="center"><Ayuda k="revisado" der>Rev.</Ayuda></Th></tr></thead>
          <tbody>
            {lista.slice(0, visibles).map(({ g, c }) => <Fila key={g.id} g={g} c={c} modulo={modulo} ctx={ctx} lineas={lineas} revisado={revisados.has(g.id)} vencer={vencer.get(g.id) ?? null}
              precio={cc.precio} costos={cc.costos} hayPrecios={cc.hay} cargandoPrecios={cc.cargando} setLineas={setLineas} marcarRevisado={marcarRevisado} abrirModelo={abrirModelo} descontinuar={descontinuar} />)}
          </tbody>
        </table>
        </div>
        {faltan && <div ref={fondo} className="py-4 text-center text-xs opacity-60">Mostrando {visibles} de {lista.length}…</div>}
        {cc.usa && (() => { const r = cc.totalDe(lineas), nMod = modelos.filter(({ g }) => totalModelo(g, lineas) > 0).length;
          return <div className="flex items-baseline justify-end flex-wrap gap-x-4 gap-y-1 px-4 py-3 border-t-2 border-base-300" aria-live="polite">
            <span className="text-xs opacity-60">{r.equipos} {r.equipos === 1 ? 'equipo' : 'equipos'} · {nMod} {nMod === 1 ? 'modelo' : 'modelos'} · {cc.itbis ? 'con' : 'sin'} ITBIS
              {r.sinPrecio > 0 && <span className="text-warning font-semibold"> · {r.sinPrecio} sin precio (no suman)</span>}</span>
            <span className="font-semibold">Total de la compra <span className="text-xs opacity-60 font-normal">(solo compras, sin traslados)</span></span>
            <span className="cifra text-2xl text-primary">{cc.hay ? pesos(r.total) : '—'}</span>
            {!cc.hay && !cc.cargando && <span className="text-xs opacity-60 basis-full text-right">Para ver precios, importa la lista de precios del ERP en «Reportes» › «Importar a mano».</span>}
          </div>; })()}
        {!lista.length && <div className="p-10 text-center opacity-60">No hay modelos con estos filtros. <button className="btn btn-link btn-sm" onClick={() => { limpiarTodo(); setRapido('Todos'); }}>Quitar filtros</button></div>}
      </div>
      {abierto && <PopFiltro key={abierto.col} titulo={TITULOS[abierto.col]} numerico={NUMERICAS.has(abierto.col)} ancla={abierto.ancla}
        valores={base.filter(x => pasaTodo(x, abierto.col)).map(x => valor(abierto.col, x))} filtro={filtros[abierto.col]}
        onFiltro={f => cambiarFiltro(abierto.col, f)} onOrden={dir => setOrden({ col: abierto.col, dir })} onCerrar={cerrar} />}
    </main>
  );
});
