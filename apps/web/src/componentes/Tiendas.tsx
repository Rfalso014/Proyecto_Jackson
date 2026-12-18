import { lazy, Suspense, useMemo, useState } from 'react';
import { ESTADO_HEX, ESTADO_TXT, fmt, type Estado } from '@baldera/core/calculo';
import { titulo } from '@baldera/core/colores';
import type { Tienda } from '@baldera/core/tipos';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../api.ts';
import { useEstado } from '../estado.ts';
import { Cabecera } from './Resumen.tsx';
import { Ico } from './ui.tsx';

// el mapa (MapLibre, lo más pesado de la web) se descarga solo cuando se abre la pestaña «Mapa»
const MapaTiendas = lazy(() => import('./MapaTiendas.tsx').then(m => ({ default: m.MapaTiendas })));

export const colorZona = (t: Tienda) => t.zona === 'Metro' ? '#E8023B' : t.zona === 'Norte' ? '#FB644B' : '#94A3B8';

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

/* ---------- Lista: qué tienda necesita más, y su detalle al lado ---------- */
function Lista() {
  const datos = usePorTienda();
  const { modelos, ctx, abrirModelo, aviso } = useEstado();
  const qc = useQueryClient();
  const [orden, setOrden] = useState<'cero' | 'ventas'>('cero');
  const lista = useMemo(() => datos.filter(x => x.t.zona !== 'Almacén').slice().sort((a, b) => orden === 'cero' ? b.q - a.q || b.pq - a.pq || b.v - a.v : b.v - a.v), [datos, orden]);
  const [selId, setSelId] = useState<number | null>(null);
  const sel = lista.find(x => x.t.id === selId) ?? lista[0];
  const maxF = Math.max(1, ...lista.map(x => x.q + x.pq + x.par)), maxV = Math.max(1, ...lista.map(x => x.v));
  const cambiar = async (t: Tienda) => {
    try { await api.tiendaActiva(t.id, !t.activa); await qc.invalidateQueries({ queryKey: ['analisis'] }); aviso(`${t.corto}: ${t.activa ? 'inactiva (solo dona)' : 'activa (puede recibir)'}`, 'success'); }
    catch (e) { aviso((e as Error).message, 'error'); }
  };
  const deTienda = (estado: Estado) => sel ? modelos.filter(m => m.c.porTienda[sel.i]?.estado === estado).sort((a, b) => b.c.porTienda[sel.i].v - a.c.porTienda[sel.i].v) : [];
  const enCero = deTienda('quiebre'), porQ = deTienda('porq');
  if (!lista.length) return <div className="tarjeta p-10 text-center opacity-60">Sin tiendas con datos.</div>;
  return (
    <div className="grid lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-4 items-start">
      <div className="tarjeta">
        <div className="flex items-center gap-3 px-4 py-3 border-b border-base-300 flex-wrap">
          <div className="seg" role="group" aria-label="Ordenar tiendas">
            {([['cero', 'Más en cero'], ['ventas', 'Más ventas']] as const).map(([k, t]) => <button key={k} className={orden === k ? 'on' : ''} aria-pressed={orden === k} onClick={() => setOrden(k)}>{t}</button>)}</div>
          <span className="ml-auto text-xs flex gap-3 flex-wrap">{(['quiebre', 'porq', 'parado'] as Estado[]).map(k => <span key={k} className="inline-flex items-center gap-1"><i className="swatch" style={{ background: ESTADO_HEX[k] }} />{ESTADO_TXT[k]}</span>)}</span>
        </div>
        <ul>{lista.map((x, k) => { const on = sel?.t.id === x.t.id; return (
          <li key={x.t.id}><button onClick={() => setSelId(x.t.id)} aria-pressed={on}
            className={`w-full grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)_4.5rem] items-center gap-4 px-4 py-2.5 text-left border-b border-base-300/60 transition-colors ${on ? 'bg-primary/8 shadow-[inset_3px_0_0_var(--color-primary)]' : 'hover:bg-base-200/60'} ${x.t.activa ? '' : 'opacity-60'}`}>
            <span className="flex items-center gap-2 min-w-0"><span className="w-1.5 h-6 rounded-full shrink-0" style={{ background: colorZona(x.t) }} /><b className="truncate text-sm">{x.t.corto}</b></span>
            {orden === 'cero'
              ? <span className="flex items-center gap-2 min-w-0"><span className="flex h-2.5 rounded-full overflow-hidden bg-base-200 crece-x" style={{ width: `${Math.max(2, (x.q + x.pq + x.par) / maxF * 100)}%`, animationDelay: `${k * 25}ms` }}>
                  <i style={{ width: `${x.q / Math.max(1, x.q + x.pq + x.par) * 100}%`, background: ESTADO_HEX.quiebre }} /><i style={{ width: `${x.pq / Math.max(1, x.q + x.pq + x.par) * 100}%`, background: ESTADO_HEX.porq }} /><i className="flex-1" style={{ background: ESTADO_HEX.parado }} /></span>
                  <span className="text-xs num opacity-70 whitespace-nowrap">{x.q} en cero</span></span>
              : <span className="h-2.5 rounded-full grad crece-x" style={{ width: `${Math.max(2, x.v / maxV * 100)}%`, animationDelay: `${k * 25}ms` }} />}
            <span className="text-right"><b className="num">{fmt(x.v)}</b><span className="block text-[10px] opacity-60">vendidas</span></span>
          </button></li>); })}</ul>
      </div>
      {sel && <div className="tarjeta p-5 lg:sticky lg:top-20 space-y-4">
        <div className="flex items-start gap-2">
          <div className="min-w-0"><h2 className="font-bold text-xl truncate">{sel.t.corto}</h2><div className="text-xs opacity-60">{sel.t.zona === 'Metro' ? 'Santo Domingo' : sel.t.zona}{sel.t.ciudad ? ` · ${sel.t.ciudad}` : ''}</div></div>
          <label className="ml-auto flex items-center gap-2 text-xs font-semibold cursor-pointer" title={sel.t.activa ? 'Activa: recibe y dona. Clic para marcarla inactiva.' : 'Inactiva: solo dona. Clic para activarla.'}>
            {sel.t.activa ? 'Activa' : 'Inactiva'}<input type="checkbox" className="toggle toggle-sm toggle-success editable" checked={sel.t.activa} onChange={() => cambiar(sel.t)} aria-label={`${sel.t.corto} activa`} /></label>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {[['Vendidas', fmt(sel.v)], ['Stock', fmt(sel.e)], ['Le alcanza', sel.v ? `${fmt(sel.e / (sel.v / ctx.dias))} días` : '—']].map(([a, b]) => (
            <div key={a} className="rounded-2xl bg-base-200 p-3"><div className="text-xs font-semibold opacity-60">{a}</div><div className="cifra text-xl">{b}</div></div>))}
        </div>
        {[['En cero', enCero, 'quiebre'], ['Por quebrarse', porQ, 'porq']].map(([t, xs, k]) => { const l = xs as typeof enCero; return (
          <div key={t as string}>
            <div className="flex items-center gap-2 font-semibold text-sm"><i className="swatch" style={{ background: ESTADO_HEX[k as Estado] }} />{t as string}<span className="opacity-60 num">{l.length}</span></div>
            {l.length ? <ul className="mt-1.5 divide-y divide-base-300/60">{l.slice(0, 8).map(({ g, c }) => (
              <li key={g.id}><button className="w-full flex items-center gap-2 py-1.5 text-sm text-left hover:text-primary" onClick={() => abrirModelo(g.id)}>
                <span className="truncate">{titulo(g.nombre)}</span><span className="ml-auto text-xs opacity-60 num whitespace-nowrap">vendió {c.porTienda[sel.i].v} · tiene {c.porTienda[sel.i].e}</span><Ico n="arrowRight" className="w-3.5 h-3.5 opacity-40" /></button></li>))}
              {l.length > 8 && <li className="text-xs opacity-60 pt-1.5">y {l.length - 8} más</li>}</ul>
              : <div className="text-xs opacity-60 mt-1">Ninguno.</div>}
          </div>); })}
      </div>}
    </div>
  );
}

export function Tiendas({ tema }: { tema: string }) {
  const [v, setV] = useState<'lista' | 'calor' | 'tarjetas' | 'mapa'>('lista');
  return (
    <main className="flex-1 px-6 pt-6 pb-16 space-y-5">
      <div className="flex items-end gap-4 flex-wrap">
        <Cabecera titulo="Todas las tiendas" sub="Raya roja = Santo Domingo · coral = Norte · gris = almacén." />
        <div role="tablist" className="seg ml-auto">
          {([['lista', 'Lista'], ['calor', 'Mapa de calor'], ['tarjetas', 'Tarjetas'], ['mapa', 'Mapa']] as const).map(([k, t]) => <button key={k} role="tab" aria-selected={v === k} className={v === k ? 'on' : ''} onClick={() => setV(k)}>{t}</button>)}
        </div>
      </div>
      {v === 'lista' ? <Lista /> : v === 'calor' ? <Matriz soloAlertas={false} /> : v === 'tarjetas' ? <Tarjetas /> : <Suspense fallback={<div className="h-[620px] rounded-box border border-base-300 grid place-items-center"><span className="loading loading-spinner" /></div>}><MapaTiendas tema={tema} /></Suspense>}
    </main>
  );
}
