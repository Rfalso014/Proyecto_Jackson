import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { fmtMin, paradosSinDestino, trasladosModelo, type ParadoSinDestino, type Traslado } from '@baldera/core/calculo';
import { titulo } from '@baldera/core/colores';
import { MODULOS, type Analisis, type Modelo } from '@baldera/core/tipos';
import { api } from '../api.ts';
import { useEstado } from '../estado.ts';
import { Cabecera } from './Resumen.tsx';
import { Matriz } from './Tiendas.tsx';
import { ChipEstado } from './ui.tsx';

type Pestana = 'quiebres' | 'parados' | 'sinventa' | 'descont';
/** días sin vender en ninguna tienda para avisar «deja de enviarlo» */
export const DIAS_SIN_VENTA = 30;
const fecha = (s: string | null) => s ? new Date(s + 'T00:00').toLocaleDateString('es-DO', { day: 'numeric', month: 'short' }) : '';

export function Alertas() {
  const { modulo, modelos, ctx, an } = useEstado();
  const [pestana, setPestana] = useState<Pestana>('quiebres');
  const usaDesc = modulo !== 'claro';
  const datos = useMemo(() => {
    const parados: { g: Modelo; p: ParadoSinDestino }[] = [], descont: { g: Modelo; moves: Traslado[] }[] = [];
    for (const { g } of modelos) {
      const mv = trasladosModelo(ctx, g);
      if (g.descontinuado) { const ms = mv.filter(m => m.motivo === 'descontinuado'); if (ms.length) descont.push({ g, moves: ms }); }
      for (const p of paradosSinDestino(ctx, g, mv)) parados.push({ g, p });
    }
    return { parados, descont, sinVenta: sinVentaLargo(an, modelos.map(m => m.g)) };
  }, [modelos, ctx, an]);
  const q = modelos.reduce((a, m) => a + m.c.quiebres, 0), p = modelos.reduce((a, m) => a + m.c.porQuebrar, 0);
  const pendientes = datos.parados.filter(x => !x.p.decision).length;
  const P: [Pestana, string, number][] = [['quiebres', 'Quiebres y por quebrarse', q + p], ['parados', 'Parados sin destino', pendientes], ['sinventa', `Sin venta en ${DIAS_SIN_VENTA} días`, datos.sinVenta.length], ...(usaDesc ? [['descont', 'Descontinuados con exceso', datos.descont.length] as [Pestana, string, number]] : [])];

  return (
    <main className="flex-1 px-6 pt-6 pb-28 space-y-5">
      <Cabecera ceja={`${MODULOS[modulo]} · Alertas`} titulo={<>Lo que hay que <span className="grad-text">atender</span></>}
        sub={pestana === 'quiebres' ? <><b className="text-error">{q}</b> veces un modelo está en cero en una tienda que lo vende · <b className="text-warning">{p}</b> tiendas con menos stock que lo que vendieron. Las columnas con más alertas van primero.</>
          : pestana === 'parados' ? 'Equipos que no se venden donde están y que ningún traslado está moviendo, porque ninguna tienda los necesita ahora. Decide qué hacer con cada uno.'
          : pestana === 'sinventa' ? `Modelos con existencia que no vendieron ni una unidad en ninguna tienda en ${DIAS_SIN_VENTA} días o más. Deja de comprarlos y de enviarlos${usaDesc ? ': márcalos como descontinuados' : ''}.`
          : 'Descontinuados: ninguna tienda debería guardar más de 30 días de venta. Lo que sobra va a las tiendas que lo venden, o al almacén si viene de una tienda que no lo vende.'} />
      <div role="tablist" className="tabs tabs-box w-fit">
        {P.map(([k, t, n]) => <button key={k} role="tab" aria-selected={pestana === k} className={`tab gap-2 ${pestana === k ? 'tab-active' : ''}`} onClick={() => setPestana(k)}>
          {t}<span className={`badge badge-sm ${n ? (k === 'quiebres' ? 'badge-error' : 'badge-warning') : 'badge-ghost'}`}>{n}</span></button>)}
      </div>
      {pestana === 'quiebres' ? <Matriz soloAlertas />
        : pestana === 'parados' ? <Parados lista={datos.parados} an={an} />
        : pestana === 'sinventa' ? <SinVenta lista={datos.sinVenta} />
        : <Descontinuados lista={datos.descont} />}
    </main>
  );
}

/* ---------- Parados sin destino ---------- */
function Parados({ lista, an }: { lista: { g: Modelo; p: ParadoSinDestino }[]; an: Analisis }) {
  const { modulo, ctx, aviso, abrirModelo } = useEstado();
  const qc = useQueryClient();
  const [verDecididos, setVerDecididos] = useState(false);
  const desde = useMemo(() => new Map((an.paradosDesde ?? []).map(d => [`${d.codigo}|${d.tienda}`, d])), [an.paradosDesde]);
  const al = ctx.tiendas.findIndex(t => t.zona === 'Almacén' && t.lat != null);
  const pend = lista.filter(x => !x.p.decision).sort((a, b) => b.p.resto - a.p.resto);
  const dec = lista.filter(x => x.p.decision);

  const decidir = async (p: ParadoSinDestino, accion: 'mover' | 'dejar' | null, destinoIdx: number | null = null) => {
    if (!an.cargaId) return;
    const cargaId = an.cargaId, tienda = ctx.tiendas[p.i].id, destino = destinoIdx == null ? null : ctx.tiendas[destinoIdx].id;
    qc.setQueriesData<Analisis>({ queryKey: ['analisis', modulo] }, d => !d || d.cargaId !== cargaId ? d : {
      ...d, decisionesParado: [...(d.decisionesParado ?? []).filter(x => !(x.codigo === p.codigo && x.tienda === tienda)), ...(accion ? [{ codigo: p.codigo, tienda, accion, destino }] : [])],
    });
    try { await api.decisionParado(modulo, cargaId, { codigo: p.codigo, tienda, accion, destino }); }
    catch (e) { aviso('No se pudo guardar: ' + (e as Error).message, 'error'); qc.invalidateQueries({ queryKey: ['analisis', modulo] }); }
  };
  const textoDesde = (p: ParadoSinDestino) => {
    const d = desde.get(`${p.codigo}|${ctx.tiendas[p.i].id}`);
    if (!d || d.cargas <= 1) return <span className="opacity-70">sin ventas en los {an.dias} días del reporte</span>;
    return <><b>desde {fecha(d.desde)}</b> <span className="opacity-60">· {d.cargas} cargas seguidas</span></>;
  };
  const Fila = ({ g, p }: { g: Modelo; p: ParadoSinDestino }) => {
    const t = ctx.tiendas[p.i], m = p.mejor != null ? ctx.tiendas[p.mejor] : null, vm = p.mejor != null ? Math.max(0, g.variantes.find(v => v.codigo === p.codigo)?.s[p.mejor]?.[0] ?? 0) : 0;
    return (
      <tr>
        <td><button className="font-semibold hover:text-primary text-left" onClick={() => abrirModelo(g.id)}>{titulo(g.nombre)}</button>
          <div className="text-[11px] opacity-70 inline-flex items-center gap-1.5"><span className="swatch" style={{ width: '.55rem', height: '.55rem', background: p.hex }} />{p.color}</div></td>
        <td>{t.corto}{!t.activa && <span className="badge badge-xs ml-1">inactiva</span>}<div className="text-[10px] opacity-60">{t.zona}</div></td>
        <td className="text-right num font-semibold">{p.decision ? p.e : p.resto}</td>
        <td className="text-sm">{textoDesde(p)}</td>
        <td>{p.decision
          ? <div className="flex items-center gap-2 text-sm">{p.decision.accion === 'dejar' ? <span className="badge badge-ghost">Se deja ahí</span>
              : <span className="badge badge-success badge-soft">Se mueve a {ctx.tiendas.find(z => z.id === p.decision!.destino)?.corto ?? '—'}</span>}
              <button className="btn btn-ghost btn-xs editable" onClick={() => decidir(p, null)}>Deshacer</button></div>
          : <div className="flex flex-wrap gap-1">
              {m && <button className="btn btn-xs btn-primary btn-outline editable" onClick={() => decidir(p, 'mover', p.mejor)} title={`${m.corto} es la tienda que más vende este color (${vm})`}>→ {m.corto} <span className="opacity-70">(vende {vm}{ctx.ruta(p.i, p.mejor!).min < 9000 ? ` · ${fmtMin(ctx.ruta(p.i, p.mejor!).min)}` : ''})</span></button>}
              {al >= 0 && <button className="btn btn-xs btn-ghost border border-base-300 editable" onClick={() => decidir(p, 'mover', al)}>→ Almacén</button>}
              <button className="btn btn-xs btn-ghost editable" onClick={() => decidir(p, 'dejar')}>Dejar</button>
            </div>}</td>
      </tr>);
  };
  return (
    <section className="rounded-box bg-base-100 border border-base-300">
      {!pend.length ? <div className="p-8 text-center opacity-70">No hay parados sin destino. Todo lo parado tiene un traslado o una decisión.</div> : (
        <table className="table table-sm">
          <thead><tr><th>Modelo</th><th>Tienda</th><th className="text-right">Tiene</th><th>Parado</th><th>Qué hacer</th></tr></thead>
          <tbody>{pend.map(x => <Fila key={`${x.p.codigo}-${x.p.i}`} {...x} />)}</tbody>
        </table>)}
      {dec.length > 0 && <div className="border-t border-base-300">
        <button className="w-full text-left px-4 py-2.5 text-sm font-semibold hover:bg-base-200/50" onClick={() => setVerDecididos(v => !v)}>{verDecididos ? '▾' : '▸'} Ya decididos ({dec.length})</button>
        {verDecididos && <table className="table table-sm"><tbody>{dec.map(x => <Fila key={`${x.p.codigo}-${x.p.i}`} {...x} />)}</tbody></table>}
      </div>}
      <p className="text-[11px] opacity-60 px-4 py-3 border-t border-base-300">Lo que decidas mover aparece en Traslados y en su Excel. “Dejar” lo saca de esta lista hasta la próxima carga. “Parado desde” sale de comparar las cargas guardadas: mientras más seguido cargues, más exacto.</p>
    </section>
  );
}

/* ---------- Sin venta en 30 días ---------- */
export interface SinVentaLargo { g: Modelo; existencia: number; tiendas: number; dias: number; desde: string | null }
/** Modelos (no descontinuados) con existencia que no vendieron nada en ninguna tienda en DIAS_SIN_VENTA días o más.
 *  Los días son los del reporte; si las cargas anteriores muestran que ya estaba parado antes, se cuenta desde ahí
 *  (desde la tienda que dejó de vender más tarde, para no exagerar). */
export function sinVentaLargo(an: Pick<Analisis, 'dias' | 'hasta' | 'paradosDesde' | 'tiendas'>, modelos: Modelo[]): SinVentaLargo[] {
  const desde = new Map<string, string[]>();
  for (const d of an.paradosDesde ?? []) if (d.desde && d.cargas > 1) { const l = desde.get(d.codigo) ?? []; l.push(d.desde); desde.set(d.codigo, l); }
  const fin = an.hasta ? new Date(an.hasta + 'T12:00').getTime() : Date.now();
  const out: SinVentaLargo[] = [];
  for (const g of modelos) {
    if (g.descontinuado) continue;
    let v = 0, e = 0; const conStock = new Set<number>();
    for (const x of g.variantes) x.s.forEach(([vv, ee], i) => { if (an.tiendas[i]?.especial) return; v += Math.max(0, vv); if (ee > 0) { e += ee; conStock.add(i); } });
    if (v > 0 || e <= 0) continue;
    // ya parado desde antes: la fecha más reciente entre sus colores (si alguno no tiene historia, valen los días del reporte)
    const fechas = g.variantes.map(x => desde.get(x.codigo)).filter(Boolean).flat() as string[];
    const ultima = fechas.length && g.variantes.every(x => desde.has(x.codigo)) ? fechas.sort().at(-1)! : null;
    const porCargas = ultima ? Math.round((fin - new Date(ultima + 'T12:00').getTime()) / 864e5) : 0;
    const dias = Math.max(an.dias, porCargas);
    // la fecha solo se muestra si las cargas anteriores alargan el período del reporte
    if (dias >= DIAS_SIN_VENTA) out.push({ g, existencia: e, tiendas: conStock.size, dias, desde: porCargas > an.dias ? ultima : null });
  }
  return out.sort((a, b) => b.existencia - a.existencia);
}
function SinVenta({ lista }: { lista: SinVentaLargo[] }) {
  const { modulo, aviso, abrirModelo } = useEstado();
  const qc = useQueryClient();
  const [ocupado, setOcupado] = useState<string | null>(null);
  const usaDesc = modulo !== 'claro';
  const marcar = async (g: Modelo) => {
    setOcupado(g.id);
    try { for (const v of g.variantes) await api.descontinuar(modulo, v.codigo, true); await qc.invalidateQueries({ queryKey: ['analisis'] }); aviso(`${titulo(g.nombre)}: descontinuado. No se sugerirá comprarlo y lo que sobra se reparte.`, 'success'); }
    catch (e) { aviso((e as Error).message, 'error'); } finally { setOcupado(null); }
  };
  if (!lista.length) return <div className="rounded-box bg-base-100 border border-base-300 p-8 text-center opacity-70">Todo lo que tiene existencia vendió algo en los últimos {DIAS_SIN_VENTA} días.</div>;
  return (
    <section className="rounded-box bg-base-100 border border-base-300">
      <table className="table table-sm">
        <thead><tr><th>Modelo</th><th className="text-right">Existencia</th><th className="text-right">En tiendas</th><th>Sin vender</th>{usaDesc && <th />}</tr></thead>
        <tbody>{lista.map(({ g, existencia, tiendas, dias, desde }) => (
          <tr key={g.id}>
            <td><button className="font-semibold hover:text-primary text-left" onClick={() => abrirModelo(g.id)}>{titulo(g.nombre)}</button>
              <div className="text-[11px] opacity-60">{g.variantes.length} color{g.variantes.length === 1 ? '' : 'es'}</div></td>
            <td className="text-right num font-semibold">{existencia}</td>
            <td className="text-right num">{tiendas}</td>
            <td className="text-sm">{desde ? <><b>{dias} días</b> <span className="opacity-60">· desde {fecha(desde)}</span></> : <><b>{dias} días</b> <span className="opacity-60">(todo el reporte)</span></>}</td>
            {usaDesc && <td className="text-right"><button className="btn btn-xs btn-warning btn-outline editable" disabled={!!ocupado} onClick={() => marcar(g)}>
              {ocupado === g.id ? <span className="loading loading-spinner loading-xs" /> : null}Marcar descontinuado</button></td>}
          </tr>))}</tbody>
      </table>
      <p className="text-[11px] opacity-60 px-4 py-3 border-t border-base-300">Cuenta los {DIAS_SIN_VENTA} días con el período del reporte y, si cargas seguido, con las cargas anteriores. {usaDesc ? 'Al marcarlo descontinuado no se sugiere comprarlo y lo que sobra en las tiendas pasa a «Descontinuados con exceso».' : 'En Claro no se marca descontinuado: simplemente no lo pidas ni lo envíes.'}</p>
    </section>
  );
}

/* ---------- Descontinuados con exceso ---------- */
function Descontinuados({ lista }: { lista: { g: Modelo; moves: Traslado[] }[] }) {
  const { ctx, abrirModelo } = useEstado();
  if (!lista.length) return <div className="rounded-box bg-base-100 border border-base-300 p-8 text-center opacity-70">Ningún descontinuado tiene stock de más en una tienda.</div>;
  return (
    <div className="space-y-3">{lista.map(({ g, moves }) => (
      <section key={g.id} className="rounded-box bg-base-100 border border-base-300">
        <button className="w-full flex items-center gap-2 px-4 py-3 border-b border-base-300 text-left hover:bg-base-200/50" onClick={() => abrirModelo(g.id)}>
          <span className="badge badge-warning badge-sm">descontinuado</span><span className="font-bold">{titulo(g.nombre)}</span>
          <span className="ml-auto badge badge-sm">{moves.reduce((a, m) => a + m.q, 0)} u. · {moves.length} mov.</span><span className="text-xs opacity-60">Ver detalle →</span></button>
        <ul className="px-4">{moves.map((m, k) => (
          <li key={k} className="flex items-center gap-3 py-2 border-b border-base-300/60 last:border-0 text-sm">
            <span className="swatch" style={{ background: m.hex }} title={m.color} />
            <span className="font-medium w-40 truncate">{ctx.tiendas[m.de].corto}</span>
            <span className="text-primary font-bold">→ {m.q} →</span>
            <span className="font-medium w-40 truncate">{ctx.tiendas[m.a].corto}</span><ChipEstado e={m.destino} />
            <span className="ml-auto text-xs num opacity-70">{fmtMin(m.min)}</span>
          </li>))}</ul>
      </section>))}</div>
  );
}
