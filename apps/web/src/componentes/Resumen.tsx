import { useMemo } from 'react';
import { fmt, todosLosTraslados, type Estatus } from '@baldera/core/calculo';
import { titulo } from '@baldera/core/colores';
import { MODULOS } from '@baldera/core/tipos';
import { useEstado } from '../estado.ts';
import { BadgePrio, Ico } from './ui.tsx';
import { CLAVE_ALERTAS, VencidosEnTiendas } from './PorVencerLuis.tsx';

const COLOR_ESTATUS: Record<Estatus, string> = { Quiebre: '#E8023B', Reponer: '#F59E0B', Saludable: '#16A34A', Sobrestock: '#7C6FD6', 'Sin mov.': '#8b8592', Agotado: '#3d3740' };

export function Cabecera({ ceja, titulo: t, sub }: { ceja: string; titulo: React.ReactNode; sub?: React.ReactNode }) {
  return (<div><div className="eyebrow text-primary">{ceja}</div><h1 className="text-3xl font-extrabold tracking-tight">{t}</h1>{sub && <p className="opacity-60 text-sm mt-1">{sub}</p>}</div>);
}

export function Resumen({ irA }: { irA: (v: string) => void }) {
  const { modulo, modelos, ctx, an, lineas, abrirModelo } = useEstado();
  const datos = useMemo(() => {
    const v = modelos.reduce((a, x) => a + x.c.v, 0), e = modelos.reduce((a, x) => a + x.c.e, 0);
    const porEstatus = {} as Record<Estatus, number>;
    for (const x of modelos) porEstatus[x.c.estatus] = (porEstatus[x.c.estatus] || 0) + 1;
    const tras = todosLosTraslados(ctx, modelos.map(x => x.g), lineas, true);
    const porTienda = ctx.tiendas.map((t, i) => {
      let tv = 0, te = 0, q = 0, par = 0;
      for (const { c } of modelos) { const p = c.porTienda[i]; tv += p.v; te += p.e; if (p.estado === 'quiebre') q++; if (p.estado === 'parado') par++; }
      return { t, v: tv, e: te, q, par };
    }).filter(x => x.t.activa && !x.t.especial && x.t.zona !== 'Almacén' && x.t.lat != null);
    return {
      v, e, cobertura: v > 0 ? e / (v / ctx.dias) : 0, porEstatus,
      urgen: modelos.filter(x => x.c.prioridad === 'Urge').length,
      sugerido: modelos.reduce((a, x) => a + x.c.sugerido, 0),
      quiebres: modelos.reduce((a, x) => a + x.c.quiebres, 0),
      movs: tras.reduce((a, x) => a + x.moves.length, 0), unidadesMover: tras.reduce((a, x) => a + x.moves.reduce((s, m) => s + m.q, 0), 0),
      topVentas: modelos.slice().sort((a, b) => b.c.v - a.c.v).slice(0, 10),
      topSobre: modelos.filter(x => x.c.estatus === 'Sobrestock' || x.c.estatus === 'Sin mov.').sort((a, b) => b.c.e - a.c.e).slice(0, 10),
      tiendas: porTienda.sort((a, b) => b.v - a.v),
    };
  }, [modelos, ctx, lineas]);
  const maxV = Math.max(1, ...datos.topVentas.map(x => x.c.v)), maxE = Math.max(1, ...datos.topSobre.map(x => x.c.e)), maxT = Math.max(1, ...datos.tiendas.map(x => x.v));
  const totalModelos = modelos.length || 1;

  return (
    <main className="flex-1 px-6 pt-6 pb-28 space-y-5">
      <Cabecera ceja={`${MODULOS[modulo]} · Resumen`} titulo={<>Así está <span className="grad-text">{MODULOS[modulo]}</span></>} sub={`Período de ${an.dias} días · cobertura objetivo ${ctx.cob} días`} />

      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[['Vendidas', fmt(datos.v), 'en el período'], ['Stock', fmt(datos.e), `${fmt(datos.cobertura)} días de inventario`], ['Sugerido comprar', fmt(datos.sugerido), `${datos.urgen} modelos urgen`], ['Unidades para mover', fmt(datos.unidadesMover), `${datos.movs} traslados sugeridos`]].map(([a, b, s], k) => (
          <div key={a} className={`rounded-box p-4 ${k === 2 ? 'grad text-white shadow-lg shadow-primary/20' : 'bg-base-200/60 border border-base-300'}`}>
            <div className={`text-[11px] uppercase tracking-wider font-semibold ${k === 2 ? '' : 'opacity-60'}`}>{a}</div><div className="text-3xl font-extrabold num">{b}</div><div className={`text-xs ${k === 2 ? 'opacity-90' : 'opacity-60'}`}>{s}</div>
          </div>))}
      </section>

      <section className="rounded-box bg-base-100 border border-base-300 p-5">
        <div className="flex items-center mb-3"><div className="font-bold">Salud del inventario</div><span className="text-xs opacity-60 ml-2">{modelos.length} modelos</span></div>
        <div className="flex h-4 rounded-full overflow-hidden" role="img" aria-label="Modelos por estatus">
          {(Object.keys(COLOR_ESTATUS) as Estatus[]).map(k => datos.porEstatus[k] ? <div key={k} style={{ width: `${datos.porEstatus[k] / totalModelos * 100}%`, background: COLOR_ESTATUS[k] }} title={`${k}: ${datos.porEstatus[k]}`} /> : null)}
        </div>
        <div className="flex gap-4 flex-wrap mt-3 text-sm">
          {(Object.keys(COLOR_ESTATUS) as Estatus[]).map(k => <span key={k} className="inline-flex items-center gap-1.5"><i className="swatch" style={{ background: COLOR_ESTATUS[k] }} />{k} <b className="num">{datos.porEstatus[k] || 0}</b></span>)}
        </div>
      </section>

      {modulo === 'claro' && <VencidosEnTiendas verTodo={() => { sessionStorage.setItem(CLAVE_ALERTAS, 'vencer'); irA('alertas'); }}
        enLista={cod => { const m = modelos.find(x => x.g.variantes.some(v => String(v.codigo).trim() === cod)); return m ? () => abrirModelo(m.g.id) : null; }} />}

      <section className="grid lg:grid-cols-3 gap-4">
        <div className="rounded-box bg-base-100 border border-base-300 p-5">
          <div className="font-bold mb-3">Los 10 más vendidos</div>
          <ul className="space-y-2">{datos.topVentas.map(({ g, c }) => (
            <li key={g.id}><button className="w-full text-left group" onClick={() => abrirModelo(g.id)}>
              <div className="flex text-sm"><span className="truncate group-hover:text-primary">{titulo(g.nombre)}</span><span className="ml-auto num font-semibold pl-2">{fmt(c.v)}</span></div>
              <div className="h-1.5 bg-base-200 rounded-full mt-1"><div className="h-full grad rounded-full" style={{ width: `${c.v / maxV * 100}%` }} /></div>
            </button></li>))}</ul>
        </div>
        <div className="rounded-box bg-base-100 border border-base-300 p-5">
          <div className="font-bold mb-1">Mucho stock y poca venta</div>
          <div className="text-xs opacity-60 mb-3">Sobrestock o sin movimiento: no comprar, revisar traslados.</div>
          <ul className="space-y-2">{datos.topSobre.length ? datos.topSobre.map(({ g, c }) => (
            <li key={g.id}><button className="w-full text-left group" onClick={() => abrirModelo(g.id)}>
              <div className="flex text-sm"><span className="truncate group-hover:text-primary">{titulo(g.nombre)}</span><span className="ml-auto num font-semibold pl-2">{fmt(c.e)} <span className="opacity-50 font-normal">/ {fmt(c.v)} v</span></span></div>
              <div className="h-1.5 bg-base-200 rounded-full mt-1"><div className="h-full rounded-full" style={{ width: `${c.e / maxE * 100}%`, background: '#7C6FD6' }} /></div>
            </button></li>)) : <li className="text-sm opacity-60">No hay modelos con sobrestock.</li>}</ul>
        </div>
        <div className="rounded-box bg-base-100 border border-base-300 p-5">
          <div className="flex items-center mb-3"><div className="font-bold">Tiendas</div><button className="btn btn-link btn-xs ml-auto" onClick={() => irA('tiendas')}>Ver todas →</button></div>
          <ul className="space-y-2">{datos.tiendas.slice(0, 10).map(x => (
            <li key={x.t.id}>
              <div className="flex text-sm items-center"><span className="truncate">{x.t.corto}</span>
                {x.q > 0 && <span className="badge badge-error badge-xs ml-2">{x.q} en 0</span>}
                <span className="ml-auto num font-semibold pl-2">{fmt(x.v)}</span></div>
              <div className="h-1.5 bg-base-200 rounded-full mt-1"><div className="h-full rounded-full" style={{ width: `${x.v / maxT * 100}%`, background: x.t.zona === 'Metro' ? '#FF3A3B' : '#FB644B' }} /></div>
            </li>))}</ul>
        </div>
      </section>

      <section className="grid md:grid-cols-3 gap-3">
        <button onClick={() => irA('compra')} className="rounded-box bg-base-100 border border-base-300 p-4 text-left hover:border-primary">
          <div className="flex items-center gap-2 font-bold"><Ico n="cart" />Comprar</div>
          <div className="text-sm opacity-70 mt-1">{datos.urgen} modelos urgen · {fmt(datos.sugerido)} unidades sugeridas</div>
          <div className="flex gap-1 mt-2 flex-wrap">{modelos.filter(x => x.c.prioridad === 'Urge').slice(0, 4).map(x => <span key={x.g.id} className="badge badge-sm badge-ghost">{titulo(x.g.nombre)}</span>)}</div>
        </button>
        <button onClick={() => irA('traslados')} className="rounded-box bg-base-100 border border-base-300 p-4 text-left hover:border-primary">
          <div className="flex items-center gap-2 font-bold"><Ico n="truck" />Mover entre tiendas</div>
          <div className="text-sm opacity-70 mt-1">{datos.movs} traslados · {fmt(datos.unidadesMover)} unidades sin comprar</div>
        </button>
        <button onClick={() => irA('alertas')} className="rounded-box bg-base-100 border border-base-300 p-4 text-left hover:border-primary">
          <div className="flex items-center gap-2 font-bold"><Ico n="alert" />Quiebres</div>
          <div className="text-sm opacity-70 mt-1">{datos.quiebres} casos de modelo en cero en una tienda que lo vende</div>
          <div className="mt-2"><BadgePrio p={datos.quiebres > 20 ? 'Urge' : datos.quiebres ? 'Pronto' : 'Baja'} /></div>
        </button>
      </section>
    </main>
  );
}
