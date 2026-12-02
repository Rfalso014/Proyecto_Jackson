import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { calcModelo, claveTraslado, fmt, fmtKm, fmtMin, repartoAutoMotivos, sugColores, trasladosModelo, type Traslado } from '@baldera/core/calculo';
import { titulo } from '@baldera/core/colores';
import { ALMACENES_CLARO, origenPorDefecto } from '@baldera/core/pedido-ui';
import { MODULOS, type Analisis, type Modelo, type Tienda } from '@baldera/core/tipos';
import { api } from '../api.ts';
import { conDisponible, conEnvio, conOrigenVariante, conTotal, conVariante, faltaClaro, origenModelo, repartoDe, sinRepartoManual, totalModelo, useEstado } from '../estado.ts';
import { SelectorOrigen } from './Compra.tsx';
import { preciosDeModelo, rd } from './Precios.tsx';
import { Ayuda, BadgePrio, ChipEstado, Ico } from './ui.tsx';

// el mapa (MapLibre) se descarga la primera vez que se abre un traslado, no al abrir la web
const MapaRuta = lazy(() => import('./MapaRuta.tsx').then(m => ({ default: m.MapaRuta })));

/* Detalle del modelo (diseño del boceto 4):
   arriba siempre "Comprar"; abajo dos secciones: "Repartir por tiendas" y "Sugerencias de traslado". */
type Seccion = 'repartir' | 'sugerencias';
const colorTiempo = (m: number) => m > 120 ? '#F59E0B' : m > 45 ? '#FB644B' : '#16A34A';
const diasInv = (v: number, e: number, dias: number) => v ? String(Math.round(e / (v / dias))) : '—';

export function OverlayModelo({ g, onCerrar }: { g: Modelo; onCerrar: () => void }) {
  const { ctx, lineas } = useEstado();
  const [seccion, setSeccion] = useState<Seccion>('repartir');
  const movs = useMemo(() => trasladosModelo(ctx, g), [ctx, g]);
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onCerrar(); addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, [onCerrar]);
  const t = totalModelo(g, lineas);
  const repartidas = g.variantes.reduce((a, v) => a + Object.values(repartoDe(ctx, g, v.codigo, lineas)).reduce((s, n) => s + n, 0), 0);

  return (<>
    <div className="velo" onClick={onCerrar} />
    <div className="capa fixed inset-0 m-auto z-[60] w-[min(1240px,95vw)] h-[min(900px,93vh)] bg-base-100 rounded-[1.5rem] shadow-2xl overflow-hidden border border-base-300 flex flex-col" role="dialog" aria-modal="true" aria-label={titulo(g.nombre)}>
      <Cabecera g={g} onCerrar={onCerrar} />
      <div className="px-6 pt-3 flex gap-2 flex-wrap" role="tablist">
        {([['repartir', 'Repartir por tiendas', 'store', null], ['sugerencias', 'Sugerencias de traslado', 'truck', movs.length]] as const).map(([k, txt, ico, n]) => (
          <button key={k} role="tab" aria-selected={seccion === k} className={`pestana ${seccion === k ? 'activa' : ''}`} onClick={() => setSeccion(k)}>
            <Ico n={ico} className="w-4 h-4" />{txt}{n != null && <span className={`badge badge-sm ${seccion === k ? 'bg-white/25 border-0 text-white' : 'badge-ghost'}`}>{n}</span>}
          </button>))}
      </div>
      <div className="flex-1 min-h-0 overflow-auto fino px-6 py-4">
        {seccion === 'repartir' ? <SeccionRepartir g={g} /> : <SeccionSugerencias g={g} movs={movs} />}
      </div>
      <div className="border-t border-base-300 px-6 py-3 flex items-center gap-5">
        <div className="text-sm"><span className="opacity-60">Total a comprar</span> <b className="text-lg num">{t}</b></div>
        <div className="text-sm"><span className="opacity-60">Repartidas</span> <b className="text-lg num">{repartidas}</b></div>
        <div className="text-sm">{!t ? <span className="opacity-60">Escribe en “Comprar” o directamente en la columna “Enviar”.</span>
          : repartidas === t ? <span className="text-success font-semibold">✓ Todo repartido</span>
          : <span className="text-warning font-semibold">El reparto no cuadra con lo que compras</span>}</div>
        <span className="text-xs opacity-50 ml-auto hidden lg:block">Se guarda solo</span>
        <button className="btn btn-primary" onClick={onCerrar}>Listo</button>
      </div>
    </div>
  </>);
}

/* − número + */
function Contador({ valor, onCambio, etiqueta, tam = 'xs' }: { valor: number; onCambio: (n: number) => void; etiqueta: string; tam?: 'xs' | 'sm' }) {
  return (
    <div className="join editable">
      <button className={`btn btn-${tam} join-item`} onClick={() => onCambio(Math.max(0, valor - 1))} aria-label={`Menos: ${etiqueta}`}>−</button>
      <input type="number" min={0} className={`input input-${tam} join-item ${tam === 'sm' ? 'w-16' : 'w-14'} text-center font-bold num sin-flechas ${valor ? 'input-primary' : ''}`}
        placeholder="0" value={valor || ''} aria-label={etiqueta} onChange={e => onCambio(Math.max(0, Math.round(Number(e.target.value) || 0)))} />
      <button className={`btn btn-${tam} join-item`} onClick={() => onCambio(valor + 1)} aria-label={`Más: ${etiqueta}`}>+</button>
    </div>
  );
}

/* Cabecera: nombre, suplidor, descontinuado y la franja de "Comprar" */
function Cabecera({ g, onCerrar }: { g: Modelo; onCerrar: () => void }) {
  const { modulo, ctx, lineas, setLineas, aviso, marcarRevisado } = useEstado();
  const qc = useQueryClient();
  const cg = useMemo(() => calcModelo(ctx, g), [ctx, g]);
  const sc = useMemo(() => sugColores(ctx, g), [ctx, g]);
  const t = totalModelo(g, lineas), defecto = origenPorDefecto(modulo);
  const descontinuar = async () => {
    try { for (const v of g.variantes) await api.descontinuar(modulo, v.codigo, !g.descontinuado); await qc.invalidateQueries({ queryKey: ['analisis'] }); aviso(g.descontinuado ? 'Ya no está descontinuado' : 'Marcado como descontinuado: no se sugerirá comprar', 'success'); }
    catch (e) { aviso((e as Error).message, 'error'); }
  };
  const fc = modulo === 'claro' ? faltaClaro(g, lineas) : null;

  return (
    <div className="px-6 pt-4 pb-3 border-b border-base-300 space-y-3">
      <div className="flex items-center gap-3 flex-wrap">
        <div className="min-w-0">
          <div className="eyebrow text-primary">{MODULOS[modulo]} · {g.variantes.map(v => v.codigo).join(' · ')}</div>
          <h2 className={`text-2xl font-extrabold tracking-tight ${g.descontinuado ? 'line-through opacity-60' : ''}`}>{titulo(g.nombre)}</h2>
        </div>
        <div className="ml-auto flex items-center gap-2 flex-wrap">
          <BadgePrio p={cg.prioridad} />
          {modulo !== 'claro' && <Sustitutos g={g} />}
          <label className="flex items-center gap-1.5 text-xs" title={t ? '' : 'Escribe cuántas compras para elegirlo'}>
            <span className="opacity-70 font-semibold">{modulo === 'claro' ? 'Almacén (todos los colores)' : 'Suplidor'}</span>
            <span className={t ? '' : 'opacity-50 pointer-events-none'}><SelectorOrigen g={g} /></span></label>
          {modulo !== 'claro' && <label className={`flex items-center gap-1.5 rounded-field border px-2.5 py-1.5 cursor-pointer editable ${g.descontinuado ? 'border-warning bg-warning/15' : 'border-base-300'}`} title="Los descontinuados no reciben sugerencia de compra">
            <input type="checkbox" className="checkbox checkbox-sm checkbox-warning" checked={g.descontinuado} onChange={descontinuar} /><span className="text-sm font-semibold">Descontinuado</span></label>}
          <button className="btn btn-circle btn-ghost btn-sm" onClick={onCerrar} aria-label="Cerrar"><Ico n="x" /></button>
        </div>
      </div>

      <div className="rounded-box bg-base-200/60 border border-base-300 px-4 py-3 flex items-center gap-x-6 gap-y-3 flex-wrap">
        <div><div className="text-lg font-extrabold leading-none">Comprar</div><div className="text-[11px] opacity-60 mt-1">sugerido para {ctx.cob} días: <b>{cg.sugerido}</b></div></div>
        {g.variantes.map(v => { const cv = calcModelo(ctx, g, v.color), q = lineas[v.codigo]?.cantidad || 0; return (
          <div key={v.codigo} className="flex items-center gap-2">
            <span className="swatch" style={{ background: v.hex }} />
            <div className="leading-tight"><div className="text-sm font-semibold">{v.color}</div><div className="text-[11px] opacity-60 num">V {fmt(cv.v)} · S {fmt(cv.e)} · sug. {sc[v.color] || 0}</div></div>
            <Contador tam="sm" valor={q} etiqueta={`Comprar ${v.color}`} onCambio={n => { marcarRevisado(g.id); setLineas(L => conVariante(g, v.codigo, n, L, defecto)); }} />
            {modulo === 'claro' && <select className="select select-xs w-44 editable" disabled={!lineas[v.codigo]} aria-label={`Almacén de ${v.color}`}
              title={lineas[v.codigo] ? 'Almacén de Claro para este color' : 'Escribe cuántas compras de este color para elegir el almacén'}
              value={lineas[v.codigo]?.origen ?? origenModelo(g, lineas, defecto)} onChange={e => setLineas(L => conOrigenVariante(v.codigo, e.target.value, L))}>
              {Object.entries(ALMACENES_CLARO).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>}
            {modulo === 'claro' && <label className="flex flex-col text-[10px] opacity-80">Claro tiene
              <input type="number" min={0} className="input input-xs w-16 text-center num sin-flechas editable" placeholder="—" disabled={!lineas[v.codigo]} aria-label={`Claro tiene ${v.color}`}
                value={lineas[v.codigo]?.disponible ?? ''} onChange={e => setLineas(L => conDisponible(v.codigo, e.target.value, L))} /></label>}
          </div>); })}
        <div className="ml-auto flex items-end gap-5 text-right">
          <div><div className="text-[11px] opacity-60">Vendió en total</div><div className="text-lg font-bold num">{fmt(cg.v)}</div></div>
          <div><div className="text-[11px] opacity-60">Tiene en total</div><div className="text-lg font-bold num">{fmt(cg.e)}</div></div>
          <div><div className="text-[11px] opacity-60">Total a comprar</div><div className={`text-2xl font-extrabold num ${t ? 'text-primary' : 'opacity-40'}`}>{t}</div></div>
        </div>
        {cg.sugerido > 0 && !t && <button className="btn btn-sm btn-outline btn-primary editable" onClick={() => { marcarRevisado(g.id); setLineas(L => conTotal(ctx, g, cg.sugerido, L, defecto)); }}>Usar sugerido ({cg.sugerido})</button>}
      </div>
      <PreciosModelo g={g} />
      {fc && fc.falta > 0 && <div className="alert alert-soft alert-warning text-xs py-2">Claro solo tenía {fc.tiene} de {fc.pedido}: <b>faltan {fc.falta}, muévelas entre tiendas</b> (mira “Sugerencias de traslado”).</div>}
      {modulo === 'claro' && !fc && t > 0 && <div className="text-xs opacity-60">Cuando Claro te confirme, escribe en “Claro tiene” cuánto había.</div>}
    </div>
  );
}

/* Precios de suplidores (o de Claro) de este modelo, si ya se vincularon */
function PreciosModelo({ g }: { g: Modelo }) {
  const { modulo } = useEstado();
  const q = useQuery({ queryKey: ['precios', modulo], queryFn: () => api.precios(modulo), staleTime: 60_000 });
  const ps = preciosDeModelo(q.data, g);
  if (!ps.length) return null;
  return (
    <div className="text-xs flex items-center gap-2 flex-wrap"><Ico n="tag" className="w-3.5 h-3.5 opacity-60" />
      <span className="opacity-70">{modulo === 'claro' ? 'Precio Claro:' : 'Precios:'}</span>
      {ps.map((x, k) => <span key={x.fuente.id} className={k === 0 && ps.length > 1 ? 'text-success font-bold' : 'opacity-80'} title={x.item.nombre}>{x.fuente.nombre} {rd(x.item.precio)}{k === 0 && ps.length > 1 ? ' (más barato)' : ''}</span>)
        .reduce<React.ReactNode[]>((a, el, k) => k ? [...a, <span key={'s' + k} className="opacity-40">·</span>, el] : [el], [])}
    </div>
  );
}

/* ---------------- Sección 1: Repartir por tiendas ("Enviar" se puede escribir desde el inicio) ---------------- */
const FILTROS: [string, string, (e: string, q: number) => boolean][] = [
  ['todas', 'Todas', () => true],
  ['reciben', 'Reciben', (_e, q) => q > 0],
  ['quiebre', 'En quiebre', e => e === 'quiebre'],
  ['porq', 'Por quebrarse', e => e === 'porq'],
  ['parado', 'Parados', e => e === 'parado' || e === 'inactiva'],
  ['ok', 'Bien', e => e === 'ok'],
];
const ORDEN: Record<string, number> = { quiebre: 0, porq: 1, ok: 2, parado: 3, inactiva: 4, almacen: 5, especial: 6, vacio: 7 };

function SeccionRepartir({ g }: { g: Modelo }) {
  const { modulo, ctx, lineas, setLineas, marcarRevisado } = useEstado();
  const [color, setColor] = useState(() => (g.variantes.find(v => lineas[v.codigo]?.cantidad) ?? g.variantes[0]).color);
  const [filtro, setFiltro] = useState('todas');
  const v = g.variantes.find(x => x.color === color) ?? g.variantes[0];
  const c = useMemo(() => calcModelo(ctx, g, v.color), [ctx, g, v.color]);
  const r = repartoDe(ctx, g, v.codigo, lineas), q = lineas[v.codigo]?.cantidad || 0, rep = Object.values(r).reduce((a, b) => a + b, 0);
  // por qué va cada cantidad (solo con el reparto sugerido; si lo cambiaste a mano, manda lo tuyo)
  const motivos = q > 0 && !lineas[v.codigo]?.reparto ? repartoAutoMotivos(ctx, g, v.color, q) : null;
  const multi = g.variantes.length > 1, defecto = origenPorDefecto(modulo);
  const todas = c.porTienda.filter(x => !x.t.especial && (x.t.activa || x.t.zona === 'Almacén' || x.e > 0));
  const pasa = FILTROS.find(f => f[0] === filtro)![2];
  // orden fijo (no por "Enviar") para que la fila no salte mientras escribes
  const filas = todas.filter(x => pasa(x.estado, r[x.i] || 0)).sort((a, b) => ORDEN[a.estado] - ORDEN[b.estado] || b.v - a.v);
  const sum = (k: 'v' | 'e') => filas.reduce((a, x) => a + x[k], 0), tv = sum('v'), te = sum('e'), tq = filas.reduce((a, x) => a + (r[x.i] || 0), 0);
  // todos los colores, en las mismas tiendas
  const cTodos = useMemo(() => calcModelo(ctx, g), [ctx, g]);
  const repTodos = g.variantes.map(y => repartoDe(ctx, g, y.codigo, lineas));
  const tvAll = filas.reduce((a, x) => a + cTodos.porTienda[x.i].v, 0), teAll = filas.reduce((a, x) => a + cTodos.porTienda[x.i].e, 0);
  const tqAll = filas.reduce((a, x) => a + repTodos.reduce((s, rr) => s + (rr[x.i] || 0), 0), 0);

  return (<>
    <div className="flex items-center gap-3 flex-wrap">
      {multi && <div className="flex items-center gap-1.5"><span className="text-xs opacity-70 font-semibold">Repartir el color</span>
        {g.variantes.map(y => <button key={y.codigo} onClick={() => setColor(y.color)} className={`btn btn-xs rounded-full gap-1.5 ${y.color === v.color ? 'btn-primary' : 'btn-ghost border border-base-300'}`}>
          <span className="swatch" style={{ background: y.hex }} />{y.color}</button>)}</div>}
      <div className={`text-sm rounded-field px-3 py-1.5 ${!q ? 'bg-base-200' : rep === q ? 'bg-success/15' : 'bg-warning/15'}`}>
        {q ? <>Compras <b>{q}</b> · repartidas <b>{rep}</b>{rep === q && <> · <span className="text-success font-semibold">✓ cuadra</span></>}</>
          : <>Escribe en “Enviar” cuántas van a cada tienda: el total a comprar se suma solo.</>}</div>
      {lineas[v.codigo]?.reparto ? <button className="btn btn-ghost btn-xs border border-base-300 editable" onClick={() => setLineas(L => sinRepartoManual(v.codigo, L))}>Volver al reparto sugerido</button>
        : q > 0 && <span className="badge badge-ghost badge-sm">reparto sugerido</span>}
      <div className="ml-auto flex flex-wrap gap-1.5">{FILTROS.map(([k, txt, f]) => { const n = todas.filter(x => f(x.estado, r[x.i] || 0)).length; return (
        <button key={k} onClick={() => setFiltro(k)} disabled={k !== 'todas' && !n} className={`btn btn-xs rounded-full ${filtro === k ? 'btn-primary' : 'btn-ghost border border-base-300'}`}>
          {txt} <span className="opacity-70 num">{n}</span></button>); })}</div>
    </div>
    {!filas.length ? <div className="text-sm opacity-60 py-8 text-center">Ninguna tienda en este estado.</div> :
    <table className="table mt-3">
      <thead><tr><th>Tienda</th><th>Ciudad</th><th className="text-right">Vendió</th><th className="text-right">Tiene</th><th className="text-right"><Ayuda k="dias">Días de inventario</Ayuda></th><th>Estado</th><th className="text-center w-44"><Ayuda k="enviar" der>Enviar</Ayuda></th></tr></thead>
      <tbody>{filas.map(x => { const n = r[x.i] || 0; return (
        <tr key={x.i} className={n ? 'bg-primary/5' : ''}>
          <td><div className="font-semibold">{x.t.corto}</div><div className="text-[10px] opacity-60">{x.t.activa ? x.t.zona : 'inactiva'}</div>
            {n > 0 && motivos?.[x.i] && <div className="text-[10px] text-primary/90 leading-tight max-w-56" title="Por qué el reparto sugerido le manda esto">{motivos[x.i].motivo}</div>}</td>
          <td className="text-sm opacity-80">{x.t.ciudad}</td>
          <td className="text-right num">{fmt(x.v)}</td>
          <td className={`text-right num font-semibold ${x.e === 0 && x.v > 0 ? 'text-primary' : ''}`}>{fmt(x.e)}</td>
          <td className="text-right num opacity-80">{diasInv(x.v, x.e, ctx.dias)}</td>
          <td>{x.estado !== 'vacio' && <ChipEstado e={x.estado} />}</td>
          <td className="text-center">{x.t.activa || x.t.zona === 'Almacén'
            ? <Contador valor={n} etiqueta={`Enviar a ${x.t.corto}`} onCambio={k => { marcarRevisado(g.id); setLineas(L => conEnvio(ctx, g, v.codigo, x.i, k, L, defecto)); }} />
            : <span className="text-xs opacity-50">inactiva</span>}</td>
        </tr>); })}</tbody>
      <tfoot>
        <tr className="font-bold text-sm border-t-2 border-base-300 bg-base-200/60 text-base-content">
          <td colSpan={2}>Total {multi ? `${v.color} · ` : ''}{filas.length} tiendas</td>
          <td className="text-right num">{fmt(tv)}</td><td className="text-right num">{fmt(te)}</td><td className="text-right num">{diasInv(tv, te, ctx.dias)}</td><td />
          <td className="text-center num text-primary text-base">{tq}</td>
        </tr>
        {multi && <tr className="font-semibold text-sm text-base-content/80">
          <td colSpan={2}>Todos los colores</td>
          <td className="text-right num">{fmt(tvAll)}</td><td className="text-right num">{fmt(teAll)}</td><td className="text-right num">{diasInv(tvAll, teAll, ctx.dias)}</td><td />
          <td className="text-center num">{tqAll}</td>
        </tr>}
      </tfoot>
    </table>}
    <p className="text-[11px] opacity-60 mt-2">Si escribes en “Comprar”, “Enviar” se llena con el reparto sugerido (quiebre → por quebrarse → las que más venden; lo que sobra queda en el almacén).
      {ctx.perfil && <> Usa lo aprendido de tus distribuciones: a cada tienda le da más o menos según como sueles darle{Object.keys(ctx.perfil.muestra).length ? ', y si sobra manda 1 de muestra a las tiendas donde sueles sembrar' : ''}{ctx.perfil.temporadaTxt ? ` (temporada: ${ctx.perfil.temporadaTxt})` : ''}. Se cambia en Ajustes → Reparto aprendido.</>}
      {' '}Si escribes directo en “Enviar”, el total a comprar se suma solo, y la app aprende de ese cambio al marcar el pedido como enviado.</p>
  </>);
}

/* ---------------- Sección 2: Sugerencias de traslado ("Carrefour → Aila") ----------------
   Cada una tiene su cantidad editable (se guarda para esta carga). Clic en una: al lado, direcciones y distancia. */
function SeccionSugerencias({ g, movs }: { g: Modelo; movs: Traslado[] }) {
  const { modulo, an, ctx, aviso } = useEstado();
  const qc = useQueryClient();
  const [sel, setSel] = useState(0);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const cambiar = (m: Traslado, n: number | null) => {
    if (!an.cargaId) return;
    const cargaId = an.cargaId, de = ctx.tiendas[m.de].id, a = ctx.tiendas[m.a].id;
    const cantidad = n == null || n === m.sugerido ? null : Math.max(0, Math.round(n));
    // se ve al instante; se guarda en el servidor un momento después
    qc.setQueriesData<Analisis>({ queryKey: ['analisis', modulo] }, d => !d || d.cargaId !== cargaId ? d : {
      ...d, traslados: [...(d.traslados ?? []).filter(x => !(x.codigo === m.codigo && x.de === de && x.a === a)), ...(cantidad == null ? [] : [{ codigo: m.codigo, de, a, cantidad }])],
    });
    const k = claveTraslado(m.codigo, de, a), prev = timers.current.get(k);
    if (prev) clearTimeout(prev);
    timers.current.set(k, setTimeout(() => {
      timers.current.delete(k);
      api.cantidadTraslado(modulo, cargaId, { codigo: m.codigo, de, a, cantidad })
        .catch(e => { aviso('No se pudo guardar la cantidad: ' + (e as Error).message, 'error'); qc.invalidateQueries({ queryKey: ['analisis', modulo] }); });
    }, 400));
  };

  if (!movs.length) return <div className="py-16 text-center opacity-70"><div className="text-lg font-bold">No hay traslados sugeridos para este modelo</div><div className="text-sm">Ninguna tienda en quiebre tiene de dónde recibir.</div></div>;
  const m = movs[sel] ?? movs[0], total = movs.reduce((s, x) => s + x.q, 0), cambiadas = movs.filter(x => x.q !== x.sugerido);
  const multi = g.variantes.length > 1;

  return (
    <div className="grid gap-5" style={{ gridTemplateColumns: 'minmax(0,7fr) minmax(0,5fr)' }}>
      <div>
        <div className="flex items-center gap-2 mb-2 flex-wrap">
          <span className="badge badge-primary">{total} u. · {movs.length} traslados</span>
          <span className="text-xs opacity-60">Clic en una para ver la dirección y la distancia. Puedes cambiar la cantidad.</span>
          {cambiadas.length > 0 && <button className="btn btn-ghost btn-xs border border-base-300 ml-auto editable" onClick={() => cambiadas.forEach(x => cambiar(x, null))}>Volver a las cantidades sugeridas</button>}
        </div>
        <ul className="rounded-box border border-base-300 divide-y divide-base-300">{movs.map((x, k) => (
          <li key={`${x.codigo}-${x.de}-${x.a}`} onClick={() => setSel(k)}
            className={`grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 items-center px-3 py-2.5 cursor-pointer ${k === sel ? 'bg-primary/15' : 'hover:bg-base-200/60'} ${x.q ? '' : 'opacity-60'}`}>
            <span className="swatch" style={{ background: x.hex }} title={x.color} />
            <div className="min-w-0">
              <div className="font-semibold truncate">{ctx.tiendas[x.de].corto} → {ctx.tiendas[x.a].corto}{multi && <span className="text-xs opacity-60 font-normal"> · {x.color}</span>}</div>
              <div className="text-xs opacity-70 flex items-center gap-1.5 flex-wrap">sale porque {x.motivo === 'exceso' ? 'le sobra' : 'es ' + x.motivo} · <ChipEstado e={x.destino} /></div>
              <div className="text-[11px] num mt-0.5 font-semibold" style={{ color: colorTiempo(x.min) }}>{fmtMin(x.min)} · {fmtKm(x.km)}{!x.real && ' (aprox.)'}</div>
            </div>
            <div className="text-center">
              <Contador valor={x.q} etiqueta={`Cantidad de ${ctx.tiendas[x.de].corto} a ${ctx.tiendas[x.a].corto}`} onCambio={n => { setSel(k); cambiar(x, n); }} />
              <div className="text-[10px] opacity-60 mt-0.5">{x.q !== x.sugerido ? `sugerido ${x.sugerido}` : 'unidades'}</div>
            </div>
          </li>))}</ul>
      </div>
      <div className="self-start sticky top-0">
        <TarjetaDireccion de={m.de} a={m.a} km={m.km} q={m.q} />
        <div className="text-[11px] opacity-60 mt-2">Ruta por carretera. En la lista, el tiempo va en verde (menos de 45 min), naranja (hasta 2 h) o amarillo (más de 2 h).</div>
      </div>
    </div>
  );
}

function TarjetaDireccion({ de, a, km, q }: { de: number; a: number; km: number; q: number }) {
  const { ctx } = useEstado();
  const A: Tienda = ctx.tiendas[de], B: Tienda = ctx.tiendas[a];
  const link = A.lat != null && B.lat != null ? `https://www.google.com/maps/dir/?api=1&origin=${A.lat},${A.lng}&destination=${B.lat},${B.lng}&travelmode=driving` : null;
  return (
    <div className="rounded-box border-2 border-primary/50 p-4 space-y-3">
      <div className="text-lg font-extrabold">{A.corto} → {B.corto}</div>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 items-start text-sm">
        <span className="badge badge-ghost badge-sm mt-0.5">Sale de</span><div><div className="font-bold">{A.corto}</div><div className="text-xs opacity-80">{A.direccion || 'sin dirección registrada'}</div></div>
        <span className="badge badge-primary badge-sm mt-0.5">Llega a</span><div><div className="font-bold">{B.corto}</div><div className="text-xs opacity-80">{B.direccion || 'sin dirección registrada'}</div></div>
      </div>
      <div className="flex items-baseline gap-2 border-t border-base-300 pt-3"><span className="text-[11px] opacity-60">Unidades</span><span className="text-2xl font-extrabold text-primary num">{q}</span></div>
      <Suspense fallback={<div className="h-60 rounded-field border border-base-300 grid place-items-center"><span className="loading loading-spinner" /></div>}><MapaRuta de={de} a={a} km={km} /></Suspense>
      {link && <a className="btn btn-sm btn-ghost border border-base-300 w-full" href={link} target="_blank" rel="noopener noreferrer">Ver ruta en Google Maps ↗</a>}
    </div>
  );
}

/* Sustitutos (EP y Accesorios): modelos parecidos que se compran mirando el stock del grupo */
function Sustitutos({ g }: { g: Modelo }) {
  const { modulo, modelos, ctx, aviso } = useEstado();
  const qc = useQueryClient();
  const [buscar, setBuscar] = useState('');
  const [abierto, setAbierto] = useState(false);
  const c = calcModelo(ctx, g);
  const miembros = c.grupo?.miembros.filter(m => m.id !== g.id) ?? [];
  const opciones = buscar.length >= 2 ? modelos.filter(x => x.g.id !== g.id && !miembros.some(m => m.id === x.g.id) && x.g.nombre.toLowerCase().includes(buscar.toLowerCase())).slice(0, 8) : [];
  const cambiar = async (cambio: { a: string; b: string } | { quitar: string }) => {
    try { await api.sustitutos(modulo, cambio); setBuscar(''); await qc.invalidateQueries({ queryKey: ['analisis'] }); }
    catch (e) { aviso((e as Error).message, 'error'); }
  };
  return (
    <div className="relative">
      <button className={`btn btn-sm gap-1 ${miembros.length ? 'btn-secondary btn-outline' : 'btn-ghost border border-base-300'}`} onClick={() => setAbierto(a => !a)} aria-expanded={abierto}>
        <Ico n="link" className="w-3.5 h-3.5" />Sustitutos{miembros.length > 0 && <span className="badge badge-xs badge-secondary">{miembros.length}</span>}</button>
      {abierto && <div className="absolute right-0 top-full mt-2 w-96 z-30 bg-base-100 rounded-box border border-base-300 shadow-2xl p-3 editable">
      <div className="flex items-center gap-2 text-sm"><Ico n="link" className="w-4 h-4" /><b>Sustitutos</b>
        <button className="btn btn-ghost btn-xs btn-circle ml-auto" onClick={() => setAbierto(false)} aria-label="Cerrar sustitutos"><Ico n="x" className="w-3.5 h-3.5" /></button></div>
      <div className="text-xs opacity-60">Modelos parecidos: se compra mirando el stock de todos juntos.</div>
      {miembros.length > 0 && <>
        <div className="flex flex-wrap gap-1.5 mt-2">{miembros.map(m => (
          <span key={m.id} className="badge badge-secondary badge-outline gap-1">{titulo(m.nombre)}
            <button onClick={() => cambiar({ quitar: m.id })} aria-label={`Quitar ${titulo(m.nombre)}`} className="opacity-70 hover:opacity-100">×</button></span>))}
          <button className="btn btn-ghost btn-xs" onClick={() => cambiar({ quitar: g.id })}>Sacar este del grupo</button></div>
        <div className="text-xs opacity-70 mt-2">Grupo: {fmt(c.grupo!.v)} vendidas · {fmt(c.grupo!.e)} en stock · necesita {c.grupo!.necesidad}. A este le tocan <b>{c.sugerido}</b> (solo, sugeriría {c.grupo!.sugInd}).</div>
      </>}
      <div className="relative mt-2">
        <input className="input input-xs w-full" placeholder="Agregar sustituto: buscar modelo…" value={buscar} onChange={e => setBuscar(e.target.value)} />
        {opciones.length > 0 && <ul className="absolute z-10 left-0 right-0 mt-1 bg-base-100 border border-base-300 rounded-box shadow-xl max-h-56 overflow-auto">
          {opciones.map(x => <li key={x.g.id}><button className="w-full text-left px-3 py-1.5 text-sm hover:bg-base-200" onClick={() => cambiar({ a: g.id, b: x.g.id })}>
            {titulo(x.g.nombre)} <span className="opacity-50 text-xs">· V {x.c.v} · S {x.c.e}</span></button></li>)}
        </ul>}
      </div>
      </div>}
    </div>
  );
}

