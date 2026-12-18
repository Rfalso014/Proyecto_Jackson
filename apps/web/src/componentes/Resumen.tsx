import { useMemo } from 'react';
import { fmt, todosLosTraslados, type Estatus } from '@baldera/core/calculo';
import { titulo } from '@baldera/core/colores';
import { MODULOS } from '@baldera/core/tipos';
import { useEstado } from '../estado.ts';
import { Ico } from './ui.tsx';
import { CLAVE_ALERTAS, VencidosEnTiendas } from './PorVencerLuis.tsx';

const COLOR_ESTATUS: Record<Estatus, string> = { Quiebre: '#E8023B', Reponer: '#F59E0B', Saludable: '#16A34A', Sobrestock: '#7C6FD6', 'Sin mov.': '#8b8592', Agotado: '#3d3740' };

/* Título de cada pantalla (la sección y el módulo ya se ven arriba, en la barra). */
export function Cabecera({ titulo: t, sub }: { ceja?: string; titulo: React.ReactNode; sub?: React.ReactNode }) {
  return (<div><h1 className="text-3xl font-extrabold tracking-tight">{t}</h1>{sub && <p className="opacity-60 text-sm mt-1">{sub}</p>}</div>);
}

const ZONA_HEX = (z: string) => z === 'Metro' ? '#E8023B' : z === 'Norte' ? '#FB644B' : '#9A95A3';

/* Dona de la salud del inventario: cada estatus un tramo (con su número al lado: nunca solo color) */
function Dona({ partes, total }: { partes: { k: string; n: number; color: string }[]; total: number }) {
  const R = 52, C = 2 * Math.PI * R;
  let ac = 0;
  return (
    <svg viewBox="0 0 140 140" className="w-40 h-40 shrink-0 -rotate-90" role="img" aria-label={partes.map(p => `${p.k} ${p.n}`).join(', ')}>
      <circle cx="70" cy="70" r={R} fill="none" stroke="var(--color-base-200)" strokeWidth="16" />
      {partes.filter(p => p.n).map((p, k) => {
        const largo = p.n / total * C, sep = partes.filter(x => x.n).length > 1 ? 2.5 : 0;
        const el = <circle key={p.k} cx="70" cy="70" r={R} fill="none" stroke={p.color} strokeWidth="16" className="dona-tramo"
          style={{ strokeDasharray: `${Math.max(0, largo - sep)} ${C}`, strokeDashoffset: -ac, ['--c' as string]: C, animationDelay: `${k * 90}ms` }} />;
        ac += largo; return el;
      })}
    </svg>);
}

export function Resumen({ irA }: { irA: (v: string) => void }) {
  const { modulo, modelos, ctx, an, lineas, abrirModelo } = useEstado();
  const datos = useMemo(() => {
    const v = modelos.reduce((a, x) => a + x.c.v, 0), e = modelos.reduce((a, x) => a + x.c.e, 0);
    const porEstatus = {} as Record<Estatus, number>;
    for (const x of modelos) porEstatus[x.c.estatus] = (porEstatus[x.c.estatus] || 0) + 1;
    const tras = todosLosTraslados(ctx, modelos.map(x => x.g), lineas, true);
    const porTienda = ctx.tiendas.map((t, i) => {
      let tv = 0, te = 0, q = 0, pq = 0, par = 0;
      for (const { c } of modelos) { const p = c.porTienda[i]; tv += p.v; te += p.e; if (p.estado === 'quiebre') q++; if (p.estado === 'porq') pq++; if (p.estado === 'parado') par++; }
      return { t, v: tv, e: te, q, pq, par };
    }).filter(x => x.t.activa && !x.t.especial && x.t.zona !== 'Almacén' && x.t.lat != null);
    return {
      v, e, cobertura: v > 0 ? e / (v / ctx.dias) : 0, porEstatus,
      urgen: modelos.filter(x => x.c.prioridad === 'Urge').length,
      pronto: modelos.filter(x => x.c.prioridad === 'Pronto').length,
      sugerido: modelos.reduce((a, x) => a + x.c.sugerido, 0),
      quiebres: modelos.reduce((a, x) => a + x.c.quiebres, 0),
      movs: tras.reduce((a, x) => a + x.moves.length, 0), unidadesMover: tras.reduce((a, x) => a + x.moves.reduce((s, m) => s + m.q, 0), 0),
      topVentas: modelos.slice().sort((a, b) => b.c.v - a.c.v).slice(0, 8),
      topSobre: modelos.filter(x => x.c.estatus === 'Sobrestock' || x.c.estatus === 'Sin mov.').sort((a, b) => b.c.e - a.c.e).slice(0, 8),
      tiendas: porTienda.sort((a, b) => b.v - a.v),
    };
  }, [modelos, ctx, lineas]);
  const maxV = Math.max(1, ...datos.topVentas.map(x => x.c.v)), maxE = Math.max(1, ...datos.topSobre.map(x => x.c.e)), maxT = Math.max(1, ...datos.tiendas.map(x => x.v));
  const faltan = datos.tiendas.filter(x => x.q + x.pq > 0).sort((a, b) => b.q - a.q || b.pq - a.pq).slice(0, 6);
  const maxF = Math.max(1, ...faltan.map(x => x.q + x.pq));
  const tiendasCero = datos.tiendas.filter(x => x.q > 0).length;
  const partes = (Object.keys(COLOR_ESTATUS) as Estatus[]).map(k => ({ k, n: datos.porEstatus[k] || 0, color: COLOR_ESTATUS[k] }));
  const fecha = (s: string | null) => s ? new Date(s + 'T00:00').toLocaleDateString('es-DO', { day: 'numeric', month: 'short' }) : '';

  const Toca = ({ ico, n, t, sub, ir, fuerte }: { ico: string; n: number; t: string; sub: string; ir: string; fuerte?: boolean }) => (
    <button onClick={() => irA(ir)} className={`group text-left rounded-[1.25rem] p-4 flex items-start gap-3 transition-shadow ${fuerte ? 'grad text-white shadow-lg shadow-primary/25' : 'tarjeta hover:shadow-[var(--sombra),0_0_0_1.5px_var(--color-base-300)]'}`}>
      <span className={`w-10 h-10 rounded-xl grid place-items-center shrink-0 ${fuerte ? 'bg-white/20' : 'bg-primary/10 text-primary'}`}><Ico n={ico} /></span>
      <span className="min-w-0"><span className="cifra text-3xl block leading-none">{fmt(n)}</span><span className="font-bold block mt-1">{t}</span><span className={`text-xs block mt-0.5 ${fuerte ? 'opacity-90' : 'opacity-60'}`}>{sub}</span></span>
      <Ico n="arrowRight" className="w-4 h-4 ml-auto mt-1 opacity-50 group-hover:opacity-100 transition-opacity" />
    </button>);

  return (
    <main className="flex-1 px-6 pt-6 pb-16 space-y-5">
      <Cabecera titulo={<>Así está {MODULOS[modulo]}</>} sub={<>{fmt(datos.v)} vendidas en {an.dias} días{an.desde ? ` (del ${fecha(an.desde)} al ${fecha(an.hasta)})` : ''} · {fmt(datos.e)} en stock, alcanza para {fmt(datos.cobertura)} días</>} />

      <section aria-label="Hoy toca" className="grid md:grid-cols-3 gap-3">
        <Toca ico="store" n={tiendasCero} t={tiendasCero === 1 ? 'tienda con modelos en cero' : 'tiendas con modelos en cero'} sub={`${fmt(datos.quiebres)} casos de un modelo en cero donde se vende`} ir="tiendas" fuerte={tiendasCero > 0} />
        <Toca ico="truck" n={datos.movs} t={datos.movs === 1 ? 'traslado sugerido' : 'traslados sugeridos'} sub={`${fmt(datos.unidadesMover)} unidades que se mueven sin comprar`} ir="traslados" />
        <Toca ico="cart" n={datos.urgen} t={datos.urgen === 1 ? 'modelo urge comprar' : 'modelos urgen comprar'} sub={`${datos.pronto} para pronto · ${fmt(datos.sugerido)} unidades sugeridas`} ir="compra" />
      </section>

      {modulo === 'claro' && <VencidosEnTiendas verTodo={() => { sessionStorage.setItem(CLAVE_ALERTAS, 'vencer'); irA('alertas'); }}
        enLista={cod => { const m = modelos.find(x => x.g.variantes.some(v => String(v.codigo).trim() === cod)); return m ? () => abrirModelo(m.g.id) : null; }} />}

      <section className="grid lg:grid-cols-3 gap-4">
        <div className="tarjeta p-5 lg:col-span-2">
          <div className="flex items-baseline gap-2 flex-wrap"><h2 className="font-bold text-lg">Ventas por tienda</h2><span className="text-xs opacity-60">en el período</span>
            <span className="ml-auto text-xs flex gap-3"><span className="inline-flex items-center gap-1"><i className="swatch" style={{ background: '#E8023B' }} />Santo Domingo</span><span className="inline-flex items-center gap-1"><i className="swatch" style={{ background: '#FB644B' }} />Norte</span></span></div>
          <div className="flex items-end gap-1.5 h-52 mt-5" role="img" aria-label={datos.tiendas.map(x => `${x.t.corto} ${x.v}`).join(', ')}>
            {datos.tiendas.map((x, k) => (
              <div key={x.t.id} className="flex-1 min-w-0 h-full flex flex-col justify-end items-center group" title={`${x.t.corto}: ${fmt(x.v)} vendidas · ${fmt(x.e)} en stock${x.q ? ` · ${x.q} modelos en cero` : ''}`}>
                <span className="text-[11px] font-bold num opacity-70 group-hover:opacity-100 mb-1">{fmt(x.v)}</span>
                <div className="w-full max-w-9 rounded-t-lg crece-y" style={{ height: `${Math.max(2, x.v / maxT * 100)}%`, background: ZONA_HEX(x.t.zona), animationDelay: `${k * 35}ms` }} />
              </div>))}
          </div>
          <div className="flex gap-1.5 mt-1.5">{datos.tiendas.map(x => <span key={x.t.id} className="flex-1 min-w-0 text-[10px] text-center opacity-60 truncate" title={x.t.corto}>{x.t.corto}</span>)}</div>
        </div>
        <div className="tarjeta p-5">
          <h2 className="font-bold text-lg">Salud del inventario</h2><div className="text-xs opacity-60">{modelos.length} modelos según su estatus</div>
          <div className="flex items-center gap-4 mt-4">
            <div className="relative"><Dona partes={partes} total={modelos.length || 1} />
              <div className="absolute inset-0 grid place-items-center text-center"><div><div className="cifra text-2xl">{modelos.length}</div><div className="text-[11px] opacity-60">modelos</div></div></div></div>
            <ul className="space-y-1.5 text-sm flex-1 min-w-0">{partes.map(p => (
              <li key={p.k} className={`flex items-center gap-2 ${p.n ? '' : 'opacity-40'}`}><i className="swatch" style={{ background: p.color }} /><span className="truncate">{p.k}</span><b className="num ml-auto">{p.n}</b></li>))}</ul>
          </div>
        </div>
      </section>

      <section className="grid lg:grid-cols-3 gap-4">
        <div className="tarjeta p-5">
          <div className="flex items-center"><h2 className="font-bold text-lg">Dónde falta más</h2><button className="btn btn-link btn-xs ml-auto" onClick={() => irA('tiendas')}>Ver tiendas</button></div>
          <div className="text-xs opacity-60 flex gap-3 mt-0.5"><span className="inline-flex items-center gap-1"><i className="swatch" style={{ background: '#E8023B' }} />en cero</span><span className="inline-flex items-center gap-1"><i className="swatch" style={{ background: '#D97706' }} />por quebrarse</span></div>
          <ul className="space-y-3 mt-4">{faltan.length ? faltan.map((x, k) => (
            <li key={x.t.id}>
              <div className="flex text-sm"><span className="truncate font-semibold">{x.t.corto}</span><span className="ml-auto num text-xs opacity-70 pl-2">{x.q} en cero · {x.pq} por quebrarse</span></div>
              <div className="flex h-2.5 rounded-full overflow-hidden bg-base-200 mt-1.5 crece-x" style={{ width: `${(x.q + x.pq) / maxF * 100}%`, animationDelay: `${k * 60}ms` }}>
                <i style={{ width: `${x.q / Math.max(1, x.q + x.pq) * 100}%`, background: '#E8023B' }} /><i className="flex-1" style={{ background: '#D97706' }} /></div>
            </li>)) : <li className="text-sm opacity-60">Ninguna tienda tiene modelos en cero.</li>}</ul>
        </div>
        <div className="tarjeta p-5">
          <h2 className="font-bold text-lg mb-3">Los más vendidos</h2>
          <ul className="space-y-2.5">{datos.topVentas.map(({ g, c }, k) => (
            <li key={g.id}><button className="w-full text-left group" onClick={() => abrirModelo(g.id)}>
              <div className="flex text-sm"><span className="truncate group-hover:text-primary">{titulo(g.nombre)}</span><span className="ml-auto num font-semibold pl-2">{fmt(c.v)}</span></div>
              <div className="h-1.5 bg-base-200 rounded-full mt-1"><div className="h-full grad rounded-full crece-x" style={{ width: `${c.v / maxV * 100}%`, animationDelay: `${k * 50}ms` }} /></div>
            </button></li>))}</ul>
        </div>
        <div className="tarjeta p-5">
          <h2 className="font-bold text-lg">Mucho stock y poca venta</h2>
          <div className="text-xs opacity-60 mb-3">No comprar: mejor moverlos.</div>
          <ul className="space-y-2.5">{datos.topSobre.length ? datos.topSobre.map(({ g, c }, k) => (
            <li key={g.id}><button className="w-full text-left group" onClick={() => abrirModelo(g.id)}>
              <div className="flex text-sm"><span className="truncate group-hover:text-primary">{titulo(g.nombre)}</span><span className="ml-auto num font-semibold pl-2">{fmt(c.e)} <span className="opacity-50 font-normal">/ {fmt(c.v)} v</span></span></div>
              <div className="h-1.5 bg-base-200 rounded-full mt-1"><div className="h-full rounded-full crece-x" style={{ width: `${c.e / maxE * 100}%`, background: '#6D5FD3', animationDelay: `${k * 50}ms` }} /></div>
            </button></li>)) : <li className="text-sm opacity-60">No hay modelos con sobrestock.</li>}</ul>
        </div>
      </section>
    </main>
  );
}
