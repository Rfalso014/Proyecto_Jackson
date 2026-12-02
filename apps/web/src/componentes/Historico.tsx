import { useQuery } from '@tanstack/react-query';
import { fmt } from '@baldera/core/calculo';
import { MODULOS, type Modulo } from '@baldera/core/tipos';
import { api } from '../api.ts';
import { Cabecera } from './Resumen.tsx';
import { Cargando } from './ui.tsx';
import { REVISION } from './Ventanas.tsx';
import { AnalisisHistorico } from './AnalisisHistorico.tsx';
import { Registro } from './Registro.tsx';

const fecha = (s: string | null, hora = false) => s ? new Date(s.length === 10 ? s + 'T00:00' : s).toLocaleString('es-DO', hora ? { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

export function Historico({ modulo, cargaVista, verCarga, cob }: { modulo: Modulo; cargaVista: number | null; verCarga: (id: number | null) => void; cob: number }) {
  const qC = useQuery({ queryKey: ['cargas', modulo], queryFn: () => api.cargas(modulo) });
  const ultima = qC.data?.[0]?.id;
  return (
    <main className="flex-1 px-6 pt-6 pb-28 space-y-4">
      <Cabecera ceja={`${MODULOS[modulo]} · Histórico`} titulo={<>Envíos, ventas y <span className="grad-text">quiebres</span></>}
        sub="Una pregunta por pestaña: cuánto enviaste, cómo va la venta, qué se quiebra y qué tiendas venden más." />

      <AnalisisHistorico modulo={modulo} cob={cob} registro={<Registro cob={cob} cargas={
      <section className="rounded-box bg-base-100 border border-base-300">
        <div className="px-4 py-3 border-b border-base-300 font-bold">Cargas de reportes</div>
        {qC.isLoading ? <Cargando /> : (
          <table className="table table-sm">
            <thead><tr><th>Cargado</th><th>Período de ventas</th><th className="text-right">Días</th><th className="text-right">Artículos</th><th className="text-right">Vendidas</th><th className="text-right">Existencia</th><th>Revisión</th><th>Archivos</th><th></th></tr></thead>
            <tbody>{(qC.data ?? []).map(c => (
              <tr key={c.id} className={cargaVista === c.id || (!cargaVista && c.id === ultima) ? 'bg-primary/10' : ''}>
                <td className="whitespace-nowrap">{fecha(c.creado, true)}</td>
                <td className="whitespace-nowrap">{c.desde ? `${fecha(c.desde)} – ${fecha(c.hasta)}` : '—'}</td>
                <td className="text-right num">{c.dias}</td>
                <td className="text-right num">{c.resumen?.articulos ?? '—'}</td>
                <td className="text-right num">{fmt(c.resumen?.totales?.ventas ?? 0)}</td>
                <td className="text-right num">{fmt(c.resumen?.totales?.existencia ?? 0)}</td>
                <td>{(() => { const r = c.resumen?.revision; if (!r) return <span className="opacity-40 text-xs">—</span>;
                  const falta = Object.entries(r).filter(([, v]) => !v).map(([k]) => REVISION[k]?.t ?? k);
                  return falta.length ? <span className="badge badge-sm badge-warning" title={'Sin confirmar: ' + falta.join(' · ')}>sin confirmar {falta.length}</span> : <span className="badge badge-sm badge-success badge-soft">✓ revisado</span>; })()}</td>
                <td className="text-xs opacity-70 max-w-64 truncate" title={`${c.nombre_ventas} · ${c.nombre_existencia}`}>{c.nombre_ventas} · {c.nombre_existencia}</td>
                <td className="text-right">{c.id === ultima
                  ? <span className="badge badge-sm badge-primary">{cargaVista && cargaVista !== ultima ? <button onClick={() => verCarga(null)}>Volver a la actual</button> : 'Actual'}</span>
                  : <button className="btn btn-ghost btn-xs" onClick={() => verCarga(c.id)}>{cargaVista === c.id ? 'Viendo' : 'Ver esta carga'}</button>}</td>
              </tr>))}</tbody>
          </table>)}
        {qC.data && !qC.data.length && <div className="p-6 opacity-60">Todavía no hay cargas.</div>}
      </section>} />} />
    </main>
  );
}
