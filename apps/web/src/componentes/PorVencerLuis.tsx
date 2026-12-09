/* Equipos por vencer en tienda (de la web de Luis): resumen, por tienda y la lista con filtros. Solo para ver; «Mover» pone un traslado por IMEI. */
import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { oficinaMasCercana, vencerPorCodigo, type VencimientoLuis, type VencimientosLuis } from '@baldera/core/luis';
import { api } from '../api.ts';
import { useEstado } from '../estado.ts';
import { Ico } from './ui.tsx';

/** Los equipos por vencer de la web de Luis, para usarlos en cualquier pantalla (Alertas, Compra, Traslados).
 *  Solo se piden si la conexión está bien; si no, todo queda vacío y el resto sigue igual. */
export function useVencimientosLuis() {
  const qE = useQuery({ queryKey: ['luis', 'estado'], queryFn: api.luisEstado, staleTime: 60_000, retry: false });
  const conectado = !!qE.data?.conectado;
  const q = useQuery({ queryKey: ['luis', 'vencimientos'], queryFn: api.luisVencimientos, enabled: conectado, retry: false, staleTime: 5 * 60_000 });
  const equipos = useMemo(() => Array.isArray(q.data) ? q.data : q.data?.equipos ?? [], [q.data]);
  const porCodigo = useMemo(() => vencerPorCodigo(equipos), [equipos]);
  const enTienda = equipos.filter(v => v.en_tienda);
  return {
    conectado, q, porCodigo,
    fechaReporte: (Array.isArray(q.data) ? null : q.data?.carga?.fecha_carga) ?? null,
    vencidos: enTienda.filter(v => v.estado === 'vencido').length,
    porVencer: enTienda.filter(v => v.estado === 'por-vencer').length,
  };
}

export const CLAVE_MOVER = 'luis-mover';
/** Para abrir Alertas directo en «Por vencer en tienda». */
export const CLAVE_ALERTAS = 'alertas-pestana';
export const fechaCorta = (s?: string | null) => s ? new Date(s).toLocaleDateString('es-DO', { day: 'numeric', month: 'short' }) : '';

/** Resumen por modelo de TODOS los teléfonos vencidos o por vencer en las tiendas (reporte de Luis),
 *  estén o no en la lista de este módulo. Con filtro Vencidos / Por vencer. */
export function VencidosEnTiendas({ enLista, verTodo }: { enLista: (codigo: string) => (() => void) | null; verTodo: () => void }) {
  const venc = useVencimientosLuis();
  const [filtro, setFiltro] = useState<'ambos' | 'vencido' | 'por-vencer'>('ambos');
  const modelos = useMemo(() => {
    const m = new Map<string, { codigo: string; modelo: string; vencidos: number; porVencer: number; tiendas: Set<string>; falta: number | null }>();
    const equipos = Array.isArray(venc.q.data) ? venc.q.data : venc.q.data?.equipos ?? [];
    for (const v of equipos) {
      if (!v.en_tienda || (v.estado !== 'vencido' && v.estado !== 'por-vencer')) continue;
      const k = String(v.codigo ?? v.modelo).trim();
      const r = m.get(k) ?? { codigo: k, modelo: v.modelo, vencidos: 0, porVencer: 0, tiendas: new Set<string>(), falta: null };
      if (v.estado === 'vencido') r.vencidos++; else { r.porVencer++; if (v.quedan != null) r.falta = Math.min(r.falta ?? v.quedan, v.quedan); }
      r.tiendas.add(v.tienda); m.set(k, r);
    }
    return [...m.values()].sort((a, b) => b.vencidos - a.vencidos || b.porVencer - a.porVencer);
  }, [venc.q.data]);
  if (!venc.conectado || !modelos.length) return null;
  const lista = modelos.filter(x => filtro === 'ambos' || (filtro === 'vencido' ? x.vencidos : x.porVencer));
  const chips: [typeof filtro, string, number, string][] = [
    ['ambos', 'Todos', venc.vencidos + venc.porVencer, ''], ['vencido', 'Vencidos', venc.vencidos, 'text-error'], ['por-vencer', 'Por vencer', venc.porVencer, 'text-warning']];
  return (
    <section className="rounded-box bg-base-100 border border-error/40 p-5">
      <div className="flex items-center gap-2 flex-wrap mb-3">
        <Ico n="clock" className="w-5 h-5 text-error" />
        <div className="font-bold">Teléfonos vencidos y por vencer en las tiendas</div>
        <span className="text-xs opacity-60">reporte de consignación de Luis{venc.fechaReporte ? ` del ${fechaCorta(venc.fechaReporte)}` : ''} · {modelos.length} modelos</span>
        <button className="btn btn-link btn-xs ml-auto" onClick={verTodo}>Ver equipo por equipo →</button>
      </div>
      <div className="flex gap-2 mb-3" role="group" aria-label="Filtrar por estado">
        {chips.map(([k, t, n, c]) => (
          <button key={k} onClick={() => setFiltro(k)} aria-pressed={filtro === k}
            className={`btn btn-sm rounded-full ${filtro === k ? 'btn-primary' : 'btn-ghost border-base-300'}`}>
            {t} <b className={`num ${filtro === k ? '' : c}`}>{n}</b></button>))}
      </div>
      <div className="overflow-x-auto max-h-80">
        <table className="table table-sm table-pin-rows">
          <thead><tr><th>Modelo</th><th className="text-right">Vencidos</th><th className="text-right">Por vencer</th><th>El más próximo</th><th className="text-right">Tiendas</th><th></th></tr></thead>
          <tbody>{lista.map(x => { const abrir = enLista(x.codigo); return (
            <tr key={x.codigo}>
              <td><div className="font-medium">{x.modelo}</div><div className="text-[11px] opacity-50 font-mono">{x.codigo}</div></td>
              <td className="text-right num">{x.vencidos ? <span className="badge badge-sm badge-error">{x.vencidos}</span> : <span className="opacity-30">—</span>}</td>
              <td className="text-right num">{x.porVencer ? <span className="badge badge-sm badge-warning">{x.porVencer}</span> : <span className="opacity-30">—</span>}</td>
              <td className="text-xs whitespace-nowrap">{x.falta != null ? <span className="text-warning font-semibold">{x.falta <= 0 ? 'vence hoy' : x.falta === 1 ? 'falta 1 día' : `faltan ${x.falta} días`}</span> : <span className="opacity-30">—</span>}</td>
              <td className="text-right num">{x.tiendas.size}</td>
              <td className="text-right whitespace-nowrap">{abrir ? <button className="btn btn-ghost btn-xs" onClick={abrir}>Ver en tu lista →</button> : <span className="text-[11px] opacity-50" title="Este código no está en la lista de este módulo">no está en tu lista</span>}</td>
            </tr>); })}</tbody>
        </table>
      </div>
    </section>);
}

type Estado = VencimientoLuis['estado'];
type Filtro = 'todos' | 'vencido' | 'por-vencer' | 'ok' | 'marca' | 'traslado';

const ETIQUETA: Record<string, string> = { vencido: 'Vencido', 'por-vencer': 'Por vencer', ok: 'Bien', agregado: 'Agregado' };
const COLOR: Record<string, string> = { vencido: 'bg-error', 'por-vencer': 'bg-warning', ok: 'bg-base-content/25', agregado: 'bg-info' };
const insignia = (e: Estado) => e === 'vencido' ? 'badge-error' : e === 'por-vencer' ? 'badge-warning' : e === 'agregado' ? 'badge-info' : 'badge-ghost';
const dia = (s?: string | null) => s ? new Date(s).toLocaleDateString('es-DO', { day: 'numeric', month: 'short' }) : '';
const fecha = (s?: string | null) => s ? new Date(s).toLocaleString('es-DO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';

/** Cuánto le falta a un equipo para vencer (o hace cuánto venció). */
export function textoQuedan(v: VencimientoLuis, maximo?: number | null): { txt: string; cls: string } | null {
  const q = v.quedan ?? (v.dias != null && maximo != null ? maximo - v.dias : null);
  if (q == null) return null;
  if (q > 0) return { txt: q === 1 ? 'falta 1 día' : `faltan ${q} días`, cls: v.estado === 'por-vencer' ? 'text-warning font-semibold' : 'opacity-70' };
  if (q === 0) return { txt: 'vence hoy', cls: 'text-error font-semibold' };
  return { txt: `venció hace ${-q} ${q === -1 ? 'día' : 'días'}`, cls: 'text-error' };
}

/** devolver: muestra «Mover a Claro» en los equipos por vencer (van a la oficina de Claro más cercana y entran en la Ruta). */
export function PorVencerLuis({ datos, corto, onMover, devolver = false }: { datos: VencimientoLuis[] | VencimientosLuis | undefined; corto: (erp: string) => string; onMover?: (v: VencimientoLuis) => void; devolver?: boolean }) {
  const todos = useMemo(() => (Array.isArray(datos) ? datos : datos?.equipos ?? []).filter(v => v.en_tienda), [datos]);
  const info = Array.isArray(datos) ? undefined : datos;
  const { ctx, aviso } = useEstado();
  const qc = useQueryClient();
  const qD = useQuery({ queryKey: ['devoluciones'], queryFn: api.devoluciones, enabled: devolver });
  const devPorImei = useMemo(() => new Map((qD.data ?? []).map(d => [d.imei, d])), [qD.data]);
  const [moviendo, setMoviendo] = useState<string | null>(null);
  const idxTienda = (erp: string) => { const e = erp.trim().toUpperCase(); return ctx.tiendas.findIndex(t => t.erp.toUpperCase() === e || t.alias.some(a => a.toUpperCase() === e)); };
  const oficinaPara = (v: VencimientoLuis) => { const de = idxTienda(v.tienda); return de < 0 ? -1 : oficinaMasCercana(ctx, de); };
  const moverAClaro = async (v: VencimientoLuis) => {
    const de = idxTienda(v.tienda), a = oficinaPara(v);
    if (de < 0 || a < 0 || !v.codigo) { aviso('No se pudo: la tienda o el código de este equipo no está en la web.', 'error'); return; }
    setMoviendo(v.imei);
    try {
      qc.setQueryData(['devoluciones'], await api.devolver({ imei: v.imei, codigo: String(v.codigo), modelo: v.modelo, de: ctx.tiendas[de].id, a: ctx.tiendas[a].id, quedan: v.quedan ?? null }));
      qc.invalidateQueries({ queryKey: ['ruta'] });
      aviso(`${v.modelo} (IMEI ${v.imei}) va en la Ruta: de ${ctx.tiendas[de].corto} a ${ctx.tiendas[a].corto}.`, 'success');
    } catch (e) { aviso('No se pudo mover: ' + (e as Error).message, 'error'); }
    finally { setMoviendo(null); }
  };
  const quitarDev = async (imei: string) => {
    setMoviendo(imei);
    try { qc.setQueryData(['devoluciones'], await api.quitarDevolucion(imei)); qc.invalidateQueries({ queryKey: ['ruta'] }); }
    catch (e) { aviso('No se pudo quitar: ' + (e as Error).message, 'error'); }
    finally { setMoviendo(null); }
  };
  const [filtro, setFiltro] = useState<Filtro>('todos');
  const [tienda, setTienda] = useState('');
  const [buscar, setBuscar] = useState('');

  const cuenta = (f: (v: VencimientoLuis) => boolean) => todos.filter(f).length;
  const tarjetas: [Filtro, string, number, string][] = [
    ['vencido', 'Vencidos', cuenta(v => v.estado === 'vencido'), 'text-error'],
    ['por-vencer', 'Por vencer', cuenta(v => v.estado === 'por-vencer'), 'text-warning'],
    ['ok', 'Bien', cuenta(v => v.estado === 'ok' || v.estado === 'agregado'), ''],
    ['marca', 'Con marca de Luis o Carlos', cuenta(v => !!v.marca), ''],
    ['traslado', 'Ya con traslado', cuenta(v => !!v.traslados?.length), ''],
  ];

  // por tienda: cuántos vencidos / por vencer / bien tiene cada una
  const porTienda = useMemo(() => {
    const m = new Map<string, Record<string, number>>();
    for (const v of todos) { const r = m.get(v.tienda) ?? {}; r[v.estado] = (r[v.estado] ?? 0) + 1; m.set(v.tienda, r); }
    return [...m].map(([t, r]) => ({ t, r, total: Object.values(r).reduce((a, b) => a + b, 0), malos: (r.vencido ?? 0) + (r['por-vencer'] ?? 0) }))
      .sort((a, b) => b.malos - a.malos || b.total - a.total);
  }, [todos]);
  const maxTienda = Math.max(1, ...porTienda.map(x => x.total));

  const q = buscar.trim().toLowerCase();
  const lista = todos.filter(v =>
    (filtro === 'todos' || (filtro === 'marca' ? !!v.marca : filtro === 'traslado' ? !!v.traslados?.length : filtro === 'ok' ? v.estado === 'ok' || v.estado === 'agregado' : v.estado === filtro))
    && (!tienda || v.tienda === tienda)
    && (!q || v.imei.includes(q) || v.modelo.toLowerCase().includes(q) || (v.codigo ?? '').toLowerCase().includes(q)))
    .sort((a, b) => (b.dias ?? -1) - (a.dias ?? -1));

  const cargada = info?.carga?.fecha_carga ?? null;
  const diasReporte = cargada ? Math.floor((Date.now() - Date.parse(cargada)) / 86_400_000) : null;

  if (!todos.length) return <div className="rounded-box border border-base-300 p-10 text-center opacity-70">No hay equipos por vencer en las tiendas.</div>;

  return (
    <div className="space-y-4">
      {/* de cuándo es el reporte y cómo se cuenta */}
      <div className={`rounded-box border px-4 py-2.5 text-sm flex items-center gap-3 flex-wrap ${diasReporte != null && diasReporte > 7 ? 'border-warning/50 bg-warning/10' : 'border-base-300 bg-base-100'}`}>
        <Ico n={diasReporte != null && diasReporte > 7 ? 'alert' : 'clock'} className="w-4 h-4 shrink-0" />
        <span>Reporte de consignación {cargada ? <>del <b>{dia(cargada)}</b>{diasReporte != null ? ` (hace ${diasReporte} ${diasReporte === 1 ? 'día' : 'días'})` : ''}</> : 'sin fecha'}
          {diasReporte != null && diasReporte > 7 && <> · <b>puede estar viejo</b>: pídele a Luis que cargue el actual.</>}</span>
        {info?.alerta != null && info?.maximo != null && <span className="opacity-60 ml-auto">Por vencer desde {info.alerta} días · vencido desde {info.maximo}</span>}
      </div>

      {/* resumen: cada tarjeta filtra la lista */}
      <section className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        {tarjetas.map(([k, t, n, color]) => (
          <button key={k} onClick={() => setFiltro(filtro === k ? 'todos' : k)} aria-pressed={filtro === k}
            className={`rounded-box p-4 text-left border transition-colors cursor-pointer ${filtro === k ? 'border-primary bg-primary/10' : 'border-base-300 bg-base-200/60 hover:bg-base-200'}`}>
            <div className="text-[11px] uppercase tracking-wider font-semibold opacity-60">{t}</div>
            <div className={`text-3xl font-extrabold num ${color}`}>{n}</div>
          </button>))}
      </section>

      <div className="grid lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)] gap-4 items-start">
        {/* por tienda */}
        <div className="rounded-box border border-base-300 bg-base-100 p-4">
          <div className="flex items-center mb-2"><h3 className="font-bold">Por tienda</h3>
            <span className="ml-auto flex gap-3 text-[11px] opacity-70">{(['vencido', 'por-vencer', 'ok'] as const).map(e => <span key={e} className="flex items-center gap-1"><span className={`w-2.5 h-2.5 rounded-sm ${COLOR[e]}`} />{ETIQUETA[e]}</span>)}</span></div>
          <ul className="space-y-1">{porTienda.map(({ t, r, total }) => (
            <li key={t}>
              <button className={`w-full flex items-center gap-2 text-sm rounded px-1.5 py-1 cursor-pointer ${tienda === t ? 'bg-primary/15' : 'hover:bg-base-200'}`} onClick={() => setTienda(tienda === t ? '' : t)}
                title={`${corto(t)}: ${r.vencido ?? 0} vencidos, ${r['por-vencer'] ?? 0} por vencer, ${(r.ok ?? 0) + (r.agregado ?? 0)} bien`}>
                <span className="w-28 truncate text-left">{corto(t)}</span>
                <span className="flex-1 flex h-3 rounded-sm overflow-hidden bg-base-200" style={{ maxWidth: `${(total / maxTienda) * 100}%` }}>
                  {(['vencido', 'por-vencer', 'ok', 'agregado'] as const).map(e => r[e] ? <span key={e} className={COLOR[e]} style={{ width: `${(r[e] / total) * 100}%` }} /> : null)}
                </span>
                <span className="num text-xs w-8 text-right opacity-70">{total}</span>
              </button></li>))}</ul>
        </div>

        {/* lista */}
        <div className="rounded-box border border-base-300 bg-base-100 overflow-hidden">
          <div className="px-4 py-2 flex items-center gap-2 flex-wrap border-b border-base-300">
            <label className="input input-sm w-64"><Ico n="search" className="w-4 h-4 opacity-60" />
              <input type="search" placeholder="IMEI o modelo…" value={buscar} onChange={e => setBuscar(e.target.value)} aria-label="Buscar IMEI o modelo" /></label>
            {tienda && <span className="badge badge-outline gap-1">{corto(tienda)}<button aria-label="Quitar tienda" className="cursor-pointer" onClick={() => setTienda('')}><Ico n="x" className="w-3 h-3" /></button></span>}
            {filtro !== 'todos' && <span className="badge badge-outline gap-1">{tarjetas.find(x => x[0] === filtro)?.[1]}<button aria-label="Quitar filtro" className="cursor-pointer" onClick={() => setFiltro('todos')}><Ico n="x" className="w-3 h-3" /></button></span>}
            <span className="text-xs opacity-60 ml-auto">{lista.length === todos.length ? `${todos.length} equipos` : `${lista.length} de ${todos.length}`} · solo para ver; «Mover» pone un traslado</span>
          </div>
          {!lista.length ? <div className="p-8 text-center opacity-70 text-sm">Nada con estos filtros.</div>
            : <div className="overflow-x-auto max-h-[70vh]">
              <table className="table table-sm table-pin-rows">
                <thead><tr><th>IMEI</th><th>Modelo</th><th>Tienda</th><th className="text-right">Días</th><th>Vence</th><th>Estado</th><th>Marca</th><th>Traslado</th>{devolver && <th>Devolver a Claro</th>}{onMover && <th></th>}</tr></thead>
                <tbody>{lista.map(v => (
                  <tr key={v.imei}>
                    <td className="font-mono text-xs">{v.imei}</td><td>{v.modelo}</td><td className="whitespace-nowrap">{corto(v.tienda)}</td>
                    <td className="text-right num font-semibold">{v.dias ?? '—'}</td>
                    <td className="whitespace-nowrap text-xs">{(() => { const q = textoQuedan(v, info?.maximo); return q ? <span className={q.cls}>{q.txt}</span> : <span className="opacity-40">—</span>; })()}</td>
                    <td><span className={`badge badge-sm whitespace-nowrap ${insignia(v.estado)}`}>{ETIQUETA[v.estado] ?? v.estado}</span></td>
                    <td className="text-xs">{v.marca ? <><b>{v.marca.texto}</b><div className="opacity-60">{v.marca.quien} · {fecha(v.marca.fecha)}</div></> : <span className="opacity-40">—</span>}</td>
                    <td className="text-xs">{v.traslados?.length ? v.traslados.map(x => <div key={String(x.id)} className="whitespace-nowrap">{corto(x.desde)} → {corto(x.hacia)} <span className="opacity-60">({x.creado_por})</span></div>) : <span className="opacity-40">—</span>}</td>
                    {devolver && <td className="whitespace-nowrap">{(() => {
                      const d = devPorImei.get(v.imei);
                      if (d) { const a = ctx.tiendas.find(t => t.id === d.a);
                        return <span className="flex items-center gap-1.5"><span className="badge badge-sm badge-success gap-1"><Ico n="truck" className="w-3 h-3" />En la ruta → {a?.corto ?? 'Claro'}</span>
                          <button className="btn btn-ghost btn-xs" disabled={moviendo === v.imei} onClick={() => quitarDev(v.imei)} title="Quitarlo de la Ruta">Quitar</button></span>; }
                      if (v.estado !== 'por-vencer') return <span className="opacity-30 text-xs">—</span>;
                      const a = oficinaPara(v);
                      return <button className="btn btn-xs btn-warning" disabled={moviendo === v.imei || a < 0 || !v.codigo} onClick={() => moverAClaro(v)}
                        title={a < 0 ? 'Esta tienda no está en la web' : `Lo pone en la Ruta para llevarlo a ${ctx.tiendas[a].corto} (la oficina de Claro más cercana). A Luis le llega con «Enviar a Luis».`}>
                        {moviendo === v.imei ? <span className="loading loading-spinner loading-xs" /> : <Ico n="truck" className="w-3.5 h-3.5" />}Mover a Claro</button>;
                    })()}</td>}
                    {onMover && <td className="text-right"><button className="btn btn-ghost btn-xs" onClick={() => onMover(v)}><Ico n="truck" className="w-3.5 h-3.5" />Mover</button></td>}
                  </tr>))}</tbody>
              </table>
            </div>}
        </div>
      </div>
    </div>
  );
}
