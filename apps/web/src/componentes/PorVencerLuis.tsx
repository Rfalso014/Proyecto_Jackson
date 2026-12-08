/* Equipos por vencer en tienda (de la web de Luis): resumen, por tienda y la lista con filtros. Solo para ver; «Mover» pone un traslado por IMEI. */
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { vencerPorCodigo, type VencimientoLuis, type VencimientosLuis } from '@baldera/core/luis';
import { api } from '../api.ts';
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

type Estado = VencimientoLuis['estado'];
type Filtro = 'todos' | 'vencido' | 'por-vencer' | 'ok' | 'marca' | 'traslado';

const ETIQUETA: Record<string, string> = { vencido: 'Vencido', 'por-vencer': 'Por vencer', ok: 'Bien', agregado: 'Agregado' };
const COLOR: Record<string, string> = { vencido: 'bg-error', 'por-vencer': 'bg-warning', ok: 'bg-base-content/25', agregado: 'bg-info' };
const insignia = (e: Estado) => e === 'vencido' ? 'badge-error' : e === 'por-vencer' ? 'badge-warning' : e === 'agregado' ? 'badge-info' : 'badge-ghost';
const dia = (s?: string | null) => s ? new Date(s).toLocaleDateString('es-DO', { day: 'numeric', month: 'short' }) : '';
const fecha = (s?: string | null) => s ? new Date(s).toLocaleString('es-DO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';

export function PorVencerLuis({ datos, corto, onMover }: { datos: VencimientoLuis[] | VencimientosLuis | undefined; corto: (erp: string) => string; onMover?: (v: VencimientoLuis) => void }) {
  const todos = useMemo(() => (Array.isArray(datos) ? datos : datos?.equipos ?? []).filter(v => v.en_tienda), [datos]);
  const info = Array.isArray(datos) ? undefined : datos;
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
                <thead><tr><th>IMEI</th><th>Modelo</th><th>Tienda</th><th className="text-right">Días</th><th>Estado</th><th>Marca</th><th>Traslado</th>{onMover && <th></th>}</tr></thead>
                <tbody>{lista.map(v => (
                  <tr key={v.imei}>
                    <td className="font-mono text-xs">{v.imei}</td><td>{v.modelo}</td><td className="whitespace-nowrap">{corto(v.tienda)}</td>
                    <td className="text-right num font-semibold">{v.dias ?? '—'}</td>
                    <td><span className={`badge badge-sm whitespace-nowrap ${insignia(v.estado)}`}>{ETIQUETA[v.estado] ?? v.estado}</span></td>
                    <td className="text-xs">{v.marca ? <><b>{v.marca.texto}</b><div className="opacity-60">{v.marca.quien} · {fecha(v.marca.fecha)}</div></> : <span className="opacity-40">—</span>}</td>
                    <td className="text-xs">{v.traslados?.length ? v.traslados.map(x => <div key={String(x.id)} className="whitespace-nowrap">{corto(x.desde)} → {corto(x.hacia)} <span className="opacity-60">({x.creado_por})</span></div>) : <span className="opacity-40">—</span>}</td>
                    {onMover && <td className="text-right"><button className="btn btn-ghost btn-xs" onClick={() => onMover(v)}><Ico n="truck" className="w-3.5 h-3.5" />Mover</button></td>}
                  </tr>))}</tbody>
              </table>
            </div>}
        </div>
      </div>
    </div>
  );
}
