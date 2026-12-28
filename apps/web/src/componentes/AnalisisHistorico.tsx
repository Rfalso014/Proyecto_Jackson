import { indiceCodigos } from '@baldera/core/enlaces';
import { useContext, useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fmt } from '@baldera/core/calculo';
import { titulo } from '@baldera/core/colores';
import type { Modelo, Modulo, Tienda } from '@baldera/core/tipos';
import { api } from '../api.ts';
import { Ctx } from '../estado.ts';
import { QuiebresHistorico } from './QuiebresHistorico.tsx';
import { Cargando } from './ui.tsx';

/* Histórico ordenado en pestañas (boceto A): una pregunta por pestaña, con pocos números, una gráfica y una tabla corta.
   Envíos · Ventas · Quiebres · Tiendas · Registro. El período y la tienda se eligen una sola vez arriba. */
type Pestana = 'envios' | 'ventas' | 'quiebres' | 'tiendas' | 'registro';
const PESTANAS: [Pestana, string][] = [['envios', '📦 Envíos'], ['ventas', '📈 Ventas'], ['quiebres', '⚠ Quiebres'], ['tiendas', '🏬 Tiendas'], ['registro', '🗂 Registro']];
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const claveMes = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const nombreMes = (k: string) => { const [a, m] = k.split('-'); return `${MESES[+m - 1]} ${a.slice(2)}`; };
const mesesHasta = (fin: Date, n: number) => Array.from({ length: n }, (_, k) => claveMes(new Date(fin.getFullYear(), fin.getMonth() - (n - 1 - k), 1)));
const pct = (a: number, b: number) => b ? Math.round((a - b) / b * 100) : null;
const fechaCorta = (s: string | null) => s ? new Date(s + 'T00:00').toLocaleDateString('es-DO', { day: 'numeric', month: 'short' }) : '—';
const Crec = ({ v }: { v: number | null }) => v == null ? <span className="opacity-40">—</span>
  : <span className={v > 0 ? 'text-success' : v < 0 ? 'text-error' : 'opacity-60'}>{v > 0 ? '▲' : v < 0 ? '▼' : '='} {Math.abs(v)}%</span>;
const signo = (v: number | null) => v == null ? '—' : `${v > 0 ? '+' : ''}${v}%`;

const Kpi = ({ et, val, sub, cls = '' }: { et: string; val: ReactNode; sub: ReactNode; cls?: string }) => (
  <div className="rounded-box p-4 bg-base-100 border border-base-300 min-w-0"><div className="text-[11px] uppercase tracking-wider font-semibold opacity-60">{et}</div>
    <div className={`text-3xl font-extrabold num truncate ${cls}`}>{val}</div><div className="text-xs opacity-60">{sub}</div></div>);
const Tarjeta = ({ titulo: t, sub, children, extra }: { titulo: string; sub?: string; children: ReactNode; extra?: ReactNode }) => (
  <section className="rounded-box bg-base-100 border border-base-300 p-4 min-w-0">
    <div className="flex items-start gap-3 mb-3"><div><div className="font-bold">{t}</div>{sub && <div className="text-xs opacity-60">{sub}</div>}</div><div className="ml-auto">{extra}</div></div>
    {children}
  </section>);
const Vacio = ({ children }: { children: ReactNode }) => <div className="text-sm opacity-60 text-center py-8">{children}</div>;
/* barras por mes (o por carga) con el % contra el anterior */
function Barras({ datos, color = 'var(--color-primary)', alto = 190, sufijo = '' }: { datos: { et: string; v: number; extra?: number }[]; color?: string; alto?: number; sufijo?: string }) {
  const max = Math.max(1, ...datos.map(d => d.v + (d.extra ?? 0)));
  return (
    <div className="flex items-end gap-3 pt-5" style={{ height: alto }}>{datos.map((d, k) => (
      <div key={d.et + k} className="flex-1 flex flex-col items-center justify-end h-full min-w-0">
        <div className="text-xs font-bold num mb-1">{d.v + (d.extra ?? 0) ? `${fmt(d.v + (d.extra ?? 0))}${sufijo}` : ''}</div>
        <div className="w-full max-w-12 flex flex-col justify-end" style={{ height: `${(d.v + (d.extra ?? 0)) / max * 78}%` }}>
          {!!d.extra && <div className="border-2 border-dashed rounded-t-md" style={{ borderColor: color, height: `${d.extra / (d.v + d.extra) * 100}%` }} title={`En curso: ${d.extra}`} />}
          {d.v > 0 && <div className={d.extra ? '' : 'rounded-t-md'} style={{ background: color, height: `${d.v / (d.v + (d.extra ?? 0)) * 100}%` }} />}
        </div>
        <div className="text-[11px] opacity-70 mt-1.5 text-center leading-tight">{d.et}</div>
        <div className="text-[10px] h-4">{k > 0 && (d.v || datos[k - 1].v) ? <Crec v={pct(d.v, datos[k - 1].v)} /> : null}</div>
      </div>))}</div>);
}
const Mini = ({ vals }: { vals: number[] }) => { const max = Math.max(1, ...vals); return <div className="flex items-end gap-[2px] h-6">{vals.map((v, k) => <i key={k} className="w-1.5 rounded-sm bg-primary" style={{ height: `${Math.max(8, v / max * 100)}%`, opacity: v ? 1 : 0.25 }} />)}</div>; };

export function AnalisisHistorico({ modulo, cob, registro }: { modulo: Modulo; cob: number; registro: ReactNode }) {
  const e = useContext(Ctx);
  const qE = useQuery({ queryKey: ['envios', modulo, cob], queryFn: () => api.envios(modulo, cob) });
  const qV = useQuery({ queryKey: ['ventasHist', modulo], queryFn: () => api.ventasHist(modulo) });
  const qQ = useQuery({ queryKey: ['quiebres', modulo], queryFn: () => api.quiebres(modulo) });
  const [pestana, setPestana] = useState<Pestana>(() => (localStorage.getItem('ac_hist_pestana') as Pestana) || 'envios');
  const elegir = (p: Pestana) => { setPestana(p); localStorage.setItem('ac_hist_pestana', p); };
  const [periodo, setPeriodo] = useState<3 | 6 | 12 | 0>(6);
  const [tienda, setTienda] = useState<number | null>(null);
  const [modeloSel, setModeloSel] = useState('');
  const [todasTiendas, setTodasTiendas] = useState(false);

  const an = e?.an;
  const tiendas: Tienda[] = an?.tiendas ?? [];
  const normales = tiendas.filter(t => !t.especial && t.zona !== 'Almacén');
  const nombreT = (id: number) => tiendas.find(t => t.id === id)?.corto ?? `Tienda ${id}`;
  const porCodigo = useMemo(() => new Map([...indiceCodigos((e?.modelos ?? []).map(m => m.g))].map(([c, x]) => [c, x.g] as const)), [e?.modelos]);

  /* ---- envíos: una fila por código y tienda ---- */
  const envios = useMemo(() => (qE.data ?? []).flatMap(p => p.lineas.flatMap(l => Object.entries(l.reparto).map(([tid, n]) => ({
    estado: p.estado, fecha: new Date(p.fecha), mes: claveMes(new Date(p.fecha)), tid: +tid, codigo: l.codigo, modeloId: porCodigo.get(l.codigo)?.id ?? l.codigo, n,
  })))), [qE.data, porCodigo]);
  const hoy = new Date();
  const primero = envios.length ? envios.reduce((a, x) => x.fecha < a ? x.fecha : a, envios[0].fecha) : hoy;
  const meses = mesesHasta(hoy, periodo || Math.max(1, (hoy.getFullYear() - primero.getFullYear()) * 12 + hoy.getMonth() - primero.getMonth() + 1));
  const enPeriodo = envios.filter(x => x.mes >= meses[0] && (tienda == null || x.tid === tienda));
  const enviados = enPeriodo.filter(x => x.estado === 'enviado'), enCurso = enPeriodo.filter(x => x.estado === 'borrador');
  const suma = (xs: { n: number }[]) => xs.reduce((a, x) => a + x.n, 0);
  const porMes = meses.map(m => ({ m, env: suma(enviados.filter(x => x.mes === m)), curso: suma(enCurso.filter(x => x.mes === m)) }));
  const totalEnv = suma(enviados), totalCurso = suma(enCurso);
  const mesActual = claveMes(hoy), cerrados = porMes.filter(x => x.m < mesActual);
  const crecEnv = cerrados.length >= 2 ? pct(cerrados[cerrados.length - 1].env, cerrados[cerrados.length - 2].env) : null;

  /* ---- ventas por carga ---- */
  const ventas = (qV.data ?? []).map(c => ({ ...c, v: tienda == null ? c.total : c.porTienda[tienda] ?? 0 })).map(c => ({ ...c, porDia: c.v / c.dias }));
  const ultV = ventas[ventas.length - 1], antV = ventas.length > 1 ? ventas[ventas.length - 2] : null;
  const topModelos = useMemo(() => !an ? [] : an.modelos.map(g => ({ g, v: an.tiendas.reduce((a, t, i) => (t.especial || (tienda != null && t.id !== tienda)) ? a : a + g.variantes.reduce((b, x) => b + Math.max(0, x.s[i]?.[0] ?? 0), 0), 0) }))
    .filter(x => x.v > 0).sort((a, b) => b.v - a.v).slice(0, 8), [an, tienda]);

  /* ---- qué se quiebra más rápido (venta de la última carga) ---- */
  const rapidos = useMemo(() => {
    if (!an) return [];
    const veces = new Map<string, number>();
    for (const c of qQ.data ?? []) for (const id of new Set(c.pares.filter(([, t]) => tienda == null || t === tienda).map(([cod]) => porCodigo.get(cod)?.id).filter(Boolean) as string[])) veces.set(id, (veces.get(id) ?? 0) + 1);
    // del envío al quiebre: primera carga posterior al envío en la que esa tienda quedó en cero con ese código
    const cargasQ = (qQ.data ?? []).map(c => ({ fin: new Date(c.hasta ? c.hasta + 'T23:59' : c.creado), pares: new Set(c.pares.map(([cod, t]) => `${cod}|${t}`)) }));
    const alQuiebre = new Map<string, number[]>();
    for (const x of envios.filter(y => y.estado === 'enviado' && (tienda == null || y.tid === tienda))) {
      const c = cargasQ.filter(z => z.fin > x.fecha).sort((a, b) => +a.fin - +b.fin).find(z => z.pares.has(`${x.codigo}|${x.tid}`));
      if (c) { const l = alQuiebre.get(x.modeloId) ?? []; l.push(Math.max(1, Math.round((+c.fin - +x.fecha) / 86400000))); alQuiebre.set(x.modeloId, l); }
    }
    return an.modelos.map((g: Modelo) => {
      const dias: number[] = []; let v = 0;
      an.tiendas.forEach((t, i) => {
        if (t.especial || t.zona === 'Almacén' || !t.activa || (tienda != null && t.id !== tienda)) return;
        const vi = g.variantes.reduce((a, x) => a + Math.max(0, x.s[i]?.[0] ?? 0), 0), s = g.variantes.reduce((a, x) => a + (x.s[i]?.[1] ?? 0), 0);
        if (vi > 0) { dias.push(Math.max(0, s) / (vi / an.dias)); v += vi; }
      });
      if (!dias.length) return null;
      const o = dias.slice().sort((a, b) => a - b), dq = alQuiebre.get(g.id);
      return { g, v, mediana: o[Math.floor(o.length / 2)], cero: dias.filter(d => d === 0).length, tiendas: dias.length, veces: veces.get(g.id) ?? 0, alQuiebre: dq ? Math.round(dq.reduce((a, b) => a + b, 0) / dq.length) : null };
    }).filter((x): x is NonNullable<typeof x> => !!x).sort((a, b) => b.cero / b.tiendas - a.cero / a.tiendas || a.mediana - b.mediana || b.v - a.v);
  }, [an, qQ.data, envios, porCodigo, tienda]);
  const enCeroTotal = rapidos.reduce((a, r) => a + r.cero, 0);
  const tiendasAfectadas = useMemo(() => !an ? 0 : an.tiendas.filter((t, i) => !t.especial && t.zona !== 'Almacén' && t.activa && (tienda == null || t.id === tienda)
    && an.modelos.some(g => g.variantes.reduce((a, x) => a + Math.max(0, x.s[i]?.[0] ?? 0), 0) > 0 && g.variantes.reduce((a, x) => a + (x.s[i]?.[1] ?? 0), 0) <= 0)).length, [an, tienda]);

  /* ---- tiendas que más venden ---- */
  const ranking = useMemo(() => {
    if (!an) return [];
    const g = modeloSel ? an.modelos.find(m => m.id === modeloSel) : null, ms = g ? [g] : an.modelos;
    return an.tiendas.map((t, i) => {
      if (t.especial || t.zona === 'Almacén') return null;
      const v = ms.reduce((a, m) => a + m.variantes.reduce((b, x) => b + Math.max(0, x.s[i]?.[0] ?? 0), 0), 0);
      const cero = ms.filter(m => m.variantes.reduce((a, x) => a + Math.max(0, x.s[i]?.[0] ?? 0), 0) > 0 && m.variantes.reduce((a, x) => a + (x.s[i]?.[1] ?? 0), 0) <= 0).length;
      const rec = suma(envios.filter(x => x.estado === 'enviado' && x.mes >= meses[0] && x.tid === t.id && (!g || x.modeloId === g.id)));
      return { t, v, porMes: v / an.dias * 30, rec, cero };
    }).filter((x): x is NonNullable<typeof x> => !!x && (x.v > 0 || x.rec > 0)).sort((a, b) => b.v - a.v);
  }, [an, modeloSel, envios, meses]);
  const totalRank = ranking.reduce((a, x) => a + x.v, 0), maxRank = Math.max(1, ...ranking.map(x => x.v));

  /* ---- a qué tiendas se envió ---- */
  const ultimos = meses.slice(-6);
  const filasTienda = [...new Set(enPeriodo.map(x => x.tid))].map(tid => {
    const env = enviados.filter(x => x.tid === tid);
    const porM = ultimos.map(m => suma(env.filter(x => x.mes === m)));
    const cerr = ultimos.filter(m => m < mesActual).map(m => suma(env.filter(x => x.mes === m)));
    return { tid, porM, total: suma(env), curso: suma(enCurso.filter(x => x.tid === tid)), crec: cerr.length >= 2 ? pct(cerr[cerr.length - 1], cerr[cerr.length - 2]) : null };
  }).sort((a, b) => b.total - a.total || b.curso - a.curso);

  const cargando = qE.isLoading || qV.isLoading || qQ.isLoading;
  let cuerpo: ReactNode;
  if (pestana === 'registro') cuerpo = registro;
  else if (cargando) cuerpo = <Cargando texto="Armando el historial…" />;
  else if (pestana === 'envios') cuerpo = <>
    <div className="grid grid-cols-3 gap-3">
      <Kpi et={`Enviadas · ${periodo ? periodo + ' meses' : 'todo'}`} val={fmt(totalEnv)} sub={totalCurso ? `+ ${fmt(totalCurso)} en el pedido en curso` : 'unidades a tiendas'} />
      <Kpi et="Promedio por mes" val={fmt(totalEnv / Math.max(1, meses.length))} sub="unidades" />
      <Kpi et="Crecimiento" val={signo(crecEnv)} cls={crecEnv == null ? '' : crecEnv >= 0 ? 'text-success' : 'text-error'}
        sub={crecEnv != null ? `${nombreMes(cerrados[cerrados.length - 1].m)} contra ${nombreMes(cerrados[cerrados.length - 2].m)}` : 'hacen falta dos meses seguidos con envíos'} />
    </div>
    <div className="grid gap-4 mt-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <Tarjeta titulo="Unidades enviadas por mes" sub="el % es contra el mes anterior · punteado = pedido en curso">
        {!totalEnv && !totalCurso ? <Vacio>Todavía no hay pedidos enviados. Al marcar un pedido como enviado, sus unidades por tienda aparecen aquí.</Vacio>
          : <Barras datos={porMes.map(x => ({ et: nombreMes(x.m), v: x.env, extra: x.curso }))} />}
      </Tarjeta>
      <Tarjeta titulo="A qué tiendas" sub="clic en una tienda para ver solo esa">
        {!filasTienda.length ? <Vacio>Sin envíos en este período.</Vacio> : <>
          <table className="table table-sm">
            <thead><tr><th>Tienda</th><th className="text-right">{periodo ? `${periodo} meses` : 'Total'}</th><th>Tendencia</th><th className="text-right">vs. mes ant.</th></tr></thead>
            <tbody>{filasTienda.slice(0, todasTiendas ? undefined : 8).map(f => (
              <tr key={f.tid} className={`cursor-pointer hover:bg-base-200/60 ${tienda === f.tid ? 'bg-primary/10' : ''}`} onClick={() => setTienda(tienda === f.tid ? null : f.tid)}>
                <td className="font-semibold">{nombreT(f.tid)}{f.curso > 0 && <div className="text-[10px] opacity-60">+{f.curso} en curso</div>}</td>
                <td className="text-right num font-bold">{fmt(f.total)}</td><td><Mini vals={f.porM} /></td><td className="text-right text-xs"><Crec v={f.crec} /></td>
              </tr>))}</tbody>
          </table>
          {filasTienda.length > 8 && <button className="btn btn-ghost btn-xs mt-1" onClick={() => setTodasTiendas(v => !v)}>{todasTiendas ? 'Ver menos' : `Ver las ${filasTienda.length} tiendas →`}</button>}
        </>}
      </Tarjeta>
    </div>
  </>;
  else if (pestana === 'ventas') cuerpo = <>
    <div className="grid grid-cols-3 gap-3">
      <Kpi et="Venta por día" val={ultV ? (ultV.porDia >= 10 ? fmt(ultV.porDia) : ultV.porDia.toFixed(1)) : '—'} sub={ultV ? `última carga (${fechaCorta(ultV.desde)} – ${fechaCorta(ultV.hasta)})` : 'sin cargas'} />
      <Kpi et="Crecimiento" val={signo(antV ? pct(ultV.porDia, antV.porDia) : null)} cls={antV ? (ultV.porDia >= antV.porDia ? 'text-success' : 'text-error') : ''} sub={antV ? 'venta por día contra la carga anterior' : 'hace falta otra carga para comparar'} />
      <Kpi et="Vendidas" val={ultV ? fmt(ultV.v) : '—'} sub={ultV ? `en ${ultV.dias} días` : ''} />
    </div>
    <div className="grid gap-4 mt-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <Tarjeta titulo="Venta por día en cada carga" sub="así se comparan cargas de distinto largo">
        {!ventas.length ? <Vacio>Todavía no hay cargas.</Vacio> : <>
          <Barras color="var(--color-secondary)" datos={ventas.map(c => ({ et: `${fechaCorta(c.desde)} – ${fechaCorta(c.hasta)}`, v: Math.round(c.porDia * 10) / 10 }))} sufijo="/día" />
          {ventas.length < 2 && <p className="text-xs opacity-60 mt-2">Hay una sola carga. Si cargas los reportes un mes a la vez, aquí verás cómo crece la venta mes a mes.</p>}
        </>}
      </Tarjeta>
      <Tarjeta titulo="Lo que más se vende" sub={tienda != null ? nombreT(tienda) : 'todas las tiendas · última carga'}>
        {!topModelos.length ? <Vacio>Sin ventas.</Vacio> :
        <table className="table table-sm"><tbody>{topModelos.map((x, k) => (
          <tr key={x.g.id} className="cursor-pointer hover:bg-base-200/60" onClick={() => e?.abrirModelo(x.g.id)}>
            <td className="opacity-50 num w-6">{k + 1}</td><td className="font-semibold">{titulo(x.g.nombre)}</td><td className="text-right num font-bold">{fmt(x.v)}</td></tr>))}</tbody></table>}
      </Tarjeta>
    </div>
  </>;
  else if (pestana === 'quiebres') cuerpo = <>
    <div className="grid grid-cols-3 gap-3">
      <Kpi et="Equipos en cero" val={fmt(enCeroTotal)} cls="text-error" sub="modelo × tienda que lo vende" />
      <Kpi et="Tiendas afectadas" val={String(tiendasAfectadas)} sub={tienda != null ? nombreT(tienda) : `de ${normales.filter(t => t.activa).length} tiendas activas`} />
      <Kpi et="Se quiebra más rápido" val={<span className="text-xl">{rapidos[0] ? titulo(rapidos[0].g.nombre) : '—'}</span>} sub={rapidos[0] ? (rapidos[0].cero ? `en cero en ${rapidos[0].cero} de ${rapidos[0].tiendas} tiendas` : `alcanza para ${Math.round(rapidos[0].mediana)} días`) : ''} />
    </div>
    <div className="mt-4">
      <Tarjeta titulo="Qué se quiebra más rápido" sub="primero lo que está en cero en más tiendas; después, para cuántos días alcanza lo que hay donde se vende">
        {!rapidos.length ? <Vacio>Sin ventas para calcularlo.</Vacio> :
        <table className="table table-sm">
          <thead><tr><th>Modelo</th><th>Se acaba en</th><th>En cero</th><th className="text-right">Vendidas</th><th className="text-right" title="En cuántas cargas estuvo en quiebre">Veces en quiebre</th><th className="text-right" title="Días desde que se envió hasta que esa tienda quedó en cero">Del envío al quiebre</th></tr></thead>
          <tbody>{rapidos.slice(0, 10).map(r => (
            <tr key={r.g.id} className="cursor-pointer hover:bg-base-200/60" onClick={() => e?.abrirModelo(r.g.id)}>
              <td className="font-semibold">{titulo(r.g.nombre)}</td>
              <td><div className="flex items-center gap-2"><div className="w-24 h-1.5 rounded-full bg-base-300 overflow-hidden"><i className="block h-full" style={{ width: `${r.cero ? 100 : Math.max(6, 100 - r.mediana / (cob * 4) * 100)}%`, background: r.mediana < cob / 2 ? '#E8023B' : r.mediana < cob ? '#F59E0B' : '#16A34A' }} /></div>
                <span className="text-xs font-bold num">{r.mediana < 1 ? 'en cero' : `${Math.round(r.mediana)} días`}</span></div></td>
              <td className="text-xs">{r.cero ? <span className="text-error font-semibold">{r.cero} de {r.tiendas} tiendas</span> : <span className="opacity-50">ninguna</span>}</td>
              <td className="text-right num">{fmt(r.v)}</td>
              <td className="text-right num text-xs">{r.veces} de {qQ.data?.length ?? 0}</td>
              <td className="text-right num text-xs">{r.alQuiebre != null ? `${r.alQuiebre} días` : <span className="opacity-40">—</span>}</td>
            </tr>))}</tbody>
        </table>}
      </Tarjeta>
    </div>
    <details className="mt-4 rounded-box bg-base-100 border border-base-300">
      <summary className="px-4 py-3 font-semibold cursor-pointer select-none text-sm">Ver quiebres por carga <span className="font-normal opacity-60">(gráfica y cuadro tienda × carga)</span></summary>
      <div className="p-2"><QuiebresHistorico modulo={modulo} /></div>
    </details>
  </>;
  else cuerpo = (
    <Tarjeta titulo="Tiendas que más venden" sub={`ventas de la última carga${an ? ` (${fechaCorta(an.desde)} – ${fechaCorta(an.hasta)})` : ''} y lo que recibió cada una · clic en una para filtrar`}
      extra={<select className="select select-sm w-64" value={modeloSel} onChange={ev => setModeloSel(ev.target.value)} aria-label="Equipo">
        <option value="">Todos los equipos</option>{(e?.modelos ?? []).map(m => <option key={m.g.id} value={m.g.id}>{titulo(m.g.nombre)} ({m.c.v})</option>)}</select>}>
      {!ranking.length ? <Vacio>Sin ventas.</Vacio> :
      <table className="table table-sm">
        <thead><tr><th>Tienda</th><th>Vendidas</th><th className="text-right">Por mes</th><th className="text-right">% de la venta</th><th className="text-right">Recibió</th><th className="text-right">En cero</th></tr></thead>
        <tbody>{ranking.map((x, k) => (
          <tr key={x.t.id} className={`cursor-pointer hover:bg-base-200/60 ${tienda === x.t.id ? 'bg-primary/10' : ''}`} onClick={() => setTienda(tienda === x.t.id ? null : x.t.id)}>
            <td><span className="opacity-50 num text-xs w-5 inline-block">{k + 1}</span><span className="font-semibold">{x.t.corto}</span>{!x.t.activa && <span className="text-[10px] opacity-60"> (inactiva)</span>}</td>
            <td><div className="flex items-center gap-2"><div className="w-36 h-1.5 rounded-full bg-base-300 overflow-hidden"><i className="block h-full bg-primary" style={{ width: `${x.v / maxRank * 100}%` }} /></div><span className="num text-xs font-bold">{fmt(x.v)}</span></div></td>
            <td className="text-right num text-xs">{x.porMes >= 10 ? fmt(x.porMes) : x.porMes.toFixed(1)}</td>
            <td className="text-right num text-xs">{totalRank ? Math.round(x.v / totalRank * 100) : 0}%</td>
            <td className="text-right num text-xs">{x.rec || <span className="opacity-40">—</span>}</td>
            <td className={`text-right num text-xs ${x.cero ? 'text-error font-semibold' : 'opacity-50'}`}>{x.cero}</td>
          </tr>))}</tbody>
      </table>}
    </Tarjeta>);

  return (
    <div className="space-y-4">
      {/* período y tienda: una sola vez arriba */}
      {pestana !== 'registro' && <div className="flex items-center gap-2 flex-wrap">
        <div className="join">{([[3, '3 meses'], [6, '6 meses'], [12, '12 meses'], [0, 'Todo']] as const).map(([k, t]) =>
          <button key={k} className={`btn btn-sm join-item ${periodo === k ? 'btn-primary' : ''}`} onClick={() => setPeriodo(k)}>{t}</button>)}</div>
        <select className="select select-sm w-56" value={tienda ?? ''} onChange={ev => setTienda(ev.target.value ? Number(ev.target.value) : null)} aria-label="Tienda">
          <option value="">Todas las tiendas</option>{normales.map(t => <option key={t.id} value={t.id}>{t.corto}</option>)}</select>
        {tienda != null && <button className="btn btn-ghost btn-xs" onClick={() => setTienda(null)}>✕ Quitar tienda</button>}
      </div>}
      <div className="flex gap-2 flex-wrap" role="tablist">
        {PESTANAS.map(([k, t]) => <button key={k} role="tab" aria-selected={pestana === k} className={`pestana ${pestana === k ? 'activa' : ''}`} onClick={() => elegir(k)}>{t}</button>)}
      </div>
      <div>{cuerpo}</div>
    </div>
  );
}
