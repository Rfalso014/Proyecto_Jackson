import { lazy, Suspense, useMemo, useState } from 'react';
import { ESTADO_HEX, ESTADO_TXT, fmt, type Estado } from '@baldera/core/calculo';
import { titulo } from '@baldera/core/colores';
import { MODULOS, type Tienda } from '@baldera/core/tipos';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../api.ts';
import { useEstado } from '../estado.ts';
import { Cabecera } from './Resumen.tsx';

// el mapa (MapLibre, lo más pesado de la web) se descarga solo cuando se abre la pestaña «Mapa»
const MapaTiendas = lazy(() => import('./MapaTiendas.tsx').then(m => ({ default: m.MapaTiendas })));

export const colorZona = (t: Tienda) => t.zona === 'Metro' ? '#FF3A3B' : t.zona === 'Norte' ? '#FB644B' : '#94A3B8';

/* ---------- Matriz modelos × tiendas (se usa en Tiendas y en Alertas) ---------- */
export function Matriz({ soloAlertas }: { soloAlertas: boolean }) {
  const { modelos, ctx, abrirModelo } = useEstado();
  const cols = useMemo(() => {
    const visibles = ctx.tiendas.map((t, i) => ({ t, i })).filter(x => x.t.lat != null && !x.t.especial && (x.t.activa || x.t.zona === 'Almacén' || modelos.some(m => m.c.porTienda[x.i].e > 0)));
    if (!soloAlertas) return visibles;
    const cuenta = (i: number) => modelos.reduce((a, m) => a + (['quiebre', 'porq'].includes(m.c.porTienda[i].estado) ? 1 : 0), 0);
    return visibles.sort((a, b) => (a.t.zona === 'Almacén' ? -1 : b.t.zona === 'Almacén' ? 1 : cuenta(b.i) - cuenta(a.i)));
  }, [ctx, modelos, soloAlertas]);
  const filas = useMemo(() => modelos.filter(m => (soloAlertas ? m.c.quiebres + m.c.porQuebrar > 0 : m.c.v > 0 || m.c.e > 0))
    .sort((a, b) => soloAlertas ? (b.c.quiebres - a.c.quiebres || b.c.porQuebrar - a.c.porQuebrar || b.c.v - a.c.v) : b.c.v - a.c.v), [modelos, soloAlertas]);
  const fondo = (e: Estado) => soloAlertas && !['quiebre', 'porq'].includes(e) ? (e === 'vacio' ? 'transparent' : 'color-mix(in oklab, currentColor 8%, transparent)') : e === 'vacio' ? 'transparent' : ESTADO_HEX[e];
  const resumenCol = (i: number) => ({ q: modelos.filter(m => m.c.porTienda[i].estado === 'quiebre').length, p: modelos.filter(m => m.c.porTienda[i].estado === 'porq').length });

  return (
    <div className="rounded-box bg-base-100 border border-base-300 p-4 overflow-auto fino">
      <div className="flex gap-4 text-xs mb-3 flex-wrap">
        {(soloAlertas ? ['quiebre', 'porq'] as Estado[] : ['quiebre', 'porq', 'ok', 'parado', 'almacen', 'inactiva'] as Estado[]).map(k => <span key={k} className="inline-flex items-center gap-1"><i className="swatch" style={{ background: ESTADO_HEX[k] }} />{ESTADO_TXT[k]}</span>)}
        <span className="opacity-60">· el número es el stock · clic en un modelo para ver el detalle</span>
      </div>
      <table className="w-full" style={{ borderCollapse: 'separate', borderSpacing: 3 }}>
        <thead>
          <tr><th className="text-left text-xs font-semibold opacity-60 align-bottom w-56">Modelo ({filas.length})</th>
            {cols.map(({ t, i }) => { const r = resumenCol(i); return (
              <th key={t.id} className="align-bottom px-0">
                <div className={`text-[11px] font-semibold whitespace-nowrap ${t.activa ? '' : 'opacity-50'}`} style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)' }}>{t.corto}</div>
                {soloAlertas && <div className="text-[10px] num mt-1">{r.q ? <span className="text-error font-bold">{r.q}</span> : '·'}{r.p ? <span className="text-warning"> {r.p}</span> : ''}</div>}
                <div className="h-1 rounded-full mt-1" style={{ background: colorZona(t) }} />
              </th>); })}</tr>
        </thead>
        <tbody>{filas.map(({ g, c }) => (
          <tr key={g.id} className="cursor-pointer group" onClick={() => abrirModelo(g.id)}>
            <td className="text-xs font-medium pr-2 truncate max-w-56 group-hover:text-primary">{titulo(g.nombre)}{soloAlertas && <span className="opacity-50"> · {c.quiebres}/{c.porQuebrar}</span>}</td>
            {cols.map(({ i }) => { const x = c.porTienda[i]; return (
              <td key={i} className="p-0"><div title={`${x.t.corto}: V ${x.v} · S ${x.e} · ${ESTADO_TXT[x.estado]}`}
                className="h-[22px] min-w-[26px] rounded grid place-items-center text-[10px] font-semibold num"
                style={{ background: fondo(x.estado), color: ['quiebre', 'porq', 'ok', 'parado', 'almacen', 'inactiva'].includes(x.estado) && (!soloAlertas || ['quiebre', 'porq'].includes(x.estado)) ? '#fff' : undefined }}>
                {x.e || (x.estado === 'quiebre' ? '0' : '')}</div></td>); })}
          </tr>))}</tbody>
      </table>
      {!filas.length && <div className="p-8 text-center opacity-60">{soloAlertas ? 'No hay quiebres ni tiendas por quebrarse. 🎉' : 'Sin datos.'}</div>}
    </div>
  );
}

/* ---------- Agregados por tienda ---------- */
export function usePorTienda() {
  const { modelos, ctx } = useEstado();
  return useMemo(() => ctx.tiendas.map((t, i) => {
    let v = 0, e = 0, q = 0, pq = 0, par = 0;
    for (const { c } of modelos) { const p = c.porTienda[i]; v += p.v; e += p.e; if (p.estado === 'quiebre') q++; if (p.estado === 'porq') pq++; if (p.estado === 'parado' || p.estado === 'inactiva') par++; }
    return { t, i, v, e, q, pq, par };
  }).filter(x => x.t.lat != null && !x.t.especial && (x.t.activa || x.e > 0)), [modelos, ctx]);
}

function Tarjetas() {
  const datos = usePorTienda();
  const { ctx, aviso } = useEstado();
  const qc = useQueryClient();
  const cambiar = async (t: Tienda) => {
    try { await api.tiendaActiva(t.id, !t.activa); await qc.invalidateQueries({ queryKey: ['analisis'] }); aviso(`${t.corto}: ${t.activa ? 'inactiva (solo dona)' : 'activa (puede recibir)'}`, 'success'); }
    catch (e) { aviso((e as Error).message, 'error'); }
  };
  const maxV = Math.max(1, ...datos.map(x => x.v));
  return (
    <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(220px,1fr))' }}>
      {datos.slice().sort((a, b) => b.v - a.v).map(x => (
        <div key={x.t.id} className={`rounded-box bg-base-100 border border-base-300 p-4 ${x.t.activa ? '' : 'opacity-70'}`}>
          <div className="flex items-center gap-2"><span className="w-2 h-2 rounded-full" style={{ background: colorZona(x.t) }} /><div className="font-bold truncate">{x.t.corto}</div>
            <span className="ml-auto text-[10px] opacity-60">{x.t.ciudad}</span>
            {x.t.zona !== 'Almacén' && <input type="checkbox" className="toggle toggle-xs toggle-success editable" checked={x.t.activa} onChange={() => cambiar(x.t)}
              title={x.t.activa ? 'Activa: recibe y dona. Clic para marcarla inactiva.' : 'Inactiva: solo dona. Clic para activarla.'} aria-label={`${x.t.corto} activa`} />}</div>
          {!x.t.activa && x.v > 0 && <div className="text-[11px] text-warning mt-1">Marcada inactiva pero vendió {fmt(x.v)} en el período.</div>}
          <div className="flex items-end gap-4 mt-3">
            <div><div className="text-[10px] uppercase opacity-60">Vendidas</div><div className="text-2xl font-extrabold num">{fmt(x.v)}</div></div>
            <div><div className="text-[10px] uppercase opacity-60">Stock</div><div className="text-lg font-bold num opacity-80">{fmt(x.e)}</div></div>
            <div className="ml-auto text-right"><div className="text-[10px] uppercase opacity-60">Días</div><div className="text-sm font-semibold num">{x.v ? fmt(x.e / (x.v / ctx.dias)) : '—'}</div></div>
          </div>
          <div className="h-1.5 bg-base-200 rounded-full mt-2 overflow-hidden"><div className="h-full grad" style={{ width: `${x.v / maxV * 100}%` }} /></div>
          <div className="flex gap-1.5 mt-3 flex-wrap text-[11px]">
            <span className="est" style={{ color: ESTADO_HEX.quiebre, background: 'color-mix(in oklab,#E8023B 14%,transparent)' }}>{x.q} en quiebre</span>
            <span className="est" style={{ color: '#B45309', background: 'color-mix(in oklab,#F59E0B 18%,transparent)' }}>{x.pq} por quebrar</span>
            <span className="est" style={{ color: ESTADO_HEX.parado, background: 'color-mix(in oklab,#7C6FD6 14%,transparent)' }}>{x.par} parados</span>
          </div>
        </div>))}
    </div>
  );
}

export function Tiendas({ tema }: { tema: string }) {
  const { modulo } = useEstado();
  const [v, setV] = useState<'calor' | 'tarjetas' | 'mapa'>('calor');
  return (
    <main className="flex-1 px-6 pt-6 pb-28 space-y-5">
      <div className="flex items-end gap-4 flex-wrap">
        <Cabecera ceja={`${MODULOS[modulo]} · Tiendas`} titulo={<>Todas las <span className="grad-text">tiendas</span></>} sub="Raya roja = Metro (Santo Domingo) · coral = Norte · gris = almacén." />
        <div role="tablist" className="tabs tabs-box ml-auto">
          {([['calor', 'Mapa de calor'], ['tarjetas', 'Tarjetas'], ['mapa', 'Mapa']] as const).map(([k, t]) => <button key={k} role="tab" aria-selected={v === k} className={`tab ${v === k ? 'tab-active' : ''}`} onClick={() => setV(k)}>{t}</button>)}
        </div>
      </div>
      {v === 'calor' ? <Matriz soloAlertas={false} /> : v === 'tarjetas' ? <Tarjetas /> : <Suspense fallback={<div className="h-[620px] rounded-box border border-base-300 grid place-items-center"><span className="loading loading-spinner" /></div>}><MapaTiendas tema={tema} /></Suspense>}
    </main>
  );
}
