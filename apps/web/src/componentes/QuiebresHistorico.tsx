import { indiceCodigos } from '@baldera/core/enlaces';
import { useContext, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { titulo } from '@baldera/core/colores';
import type { Modulo } from '@baldera/core/tipos';
import { api } from '../api.ts';
import { Ctx } from '../estado.ts';
import { Cargando } from './ui.tsx';

const corta = (s: string | null) => s ? new Date(s.length === 10 ? s + 'T00:00' : s).toLocaleDateString('es-DO', { day: 'numeric', month: 'short' }) : '—';

/* Histórico de quiebres: con cada carga guardada, cuántas tiendas tenían algo en cero y cuántos equipos.
   Sale de las cargas que ya se guardan; mientras más seguido se cargue, más fino. */
export function QuiebresHistorico({ modulo }: { modulo: Modulo }) {
  const e = useContext(Ctx);
  const q = useQuery({ queryKey: ['quiebres', modulo], queryFn: () => api.quiebres(modulo) });
  const datos = useMemo(() => q.data ?? [], [q.data]);
  const tiendas = useMemo(() => e?.an.tiendas ?? [], [e?.an.tiendas]);
  const porCodigo = useMemo(() => new Map([...indiceCodigos((e?.modelos ?? []).map(m => m.g))].map(([c, x]) => [c, x.g] as const)), [e?.modelos]);

  const modelos = useMemo(() => {
    const m = new Map<string, { nombre: string; id: string; cargas: number; tiendas: number }>();
    for (const c of datos) {
      const porModelo = new Map<string, Set<number>>();
      for (const [cod, t] of c.pares) { const g = porCodigo.get(cod); const k = g?.id ?? cod; const s = porModelo.get(k) ?? new Set(); s.add(t); porModelo.set(k, s); if (!m.has(k)) m.set(k, { id: k, nombre: g ? titulo(g.nombre) : cod, cargas: 0, tiendas: 0 }); }
      for (const [k, s] of porModelo) { const x = m.get(k)!; x.cargas++; x.tiendas += s.size; }
    }
    return [...m.values()].sort((a, b) => b.cargas - a.cargas || b.tiendas - a.tiendas).slice(0, 10);
  }, [datos, porCodigo]);
  const filasTienda = useMemo(() => tiendas.filter(t => datos.some(c => c.pares.some(p => p[1] === t.id)))
    .map(t => ({ t, n: datos.map(c => c.pares.filter(p => p[1] === t.id).length) })).sort((a, b) => b.n.reduce((x, y) => x + y, 0) - a.n.reduce((x, y) => x + y, 0)), [datos, tiendas]);
  const maxCelda = Math.max(1, ...filasTienda.flatMap(f => f.n));

  if (q.isLoading) return <Cargando />;
  if (!datos.length) return null;
  const W = 760, H = 210, max = Math.max(5, ...datos.map(c => Math.max(c.equipos, c.tiendasAfectadas))) * 1.15;
  const x = (k: number) => datos.length === 1 ? W / 2 : 46 + k * (W - 70) / (datos.length - 1), y = (v: number) => H - 28 - v / max * (H - 50);
  const linea = (f: (c: typeof datos[number]) => number, col: string) => <>
    {datos.length > 1 && <polyline fill="none" stroke={col} strokeWidth={2.5} points={datos.map((c, k) => `${x(k)},${y(f(c))}`).join(' ')} />}
    {datos.map((c, k) => <g key={k}><circle cx={x(k)} cy={y(f(c))} r={4} fill={col} /><text x={x(k)} y={y(f(c)) - 9} textAnchor="middle" fontSize={11} fill="currentColor" opacity={0.85}>{f(c)}</text></g>)}
  </>;
  const ultima = datos[datos.length - 1], antes = datos.length > 1 ? datos[datos.length - 2] : null;

  return (
    <section className="rounded-box bg-base-100 border border-base-300">
      <div className="px-4 py-3 border-b border-base-300 flex items-center gap-3 flex-wrap">
        <div><div className="font-bold">Quiebres por carga</div><div className="text-xs opacity-60">Tiendas con algún modelo en cero y equipos en cero (código × tienda) en cada carga.</div></div>
        <span className="ml-auto text-xs inline-flex items-center gap-1.5"><i className="swatch" style={{ background: '#E8023B' }} />Equipos en cero</span>
        <span className="text-xs inline-flex items-center gap-1.5"><i className="swatch" style={{ background: '#F59E0B' }} />Tiendas afectadas</span>
      </div>
      <div className="p-4 grid gap-5" style={{ gridTemplateColumns: 'minmax(0,3fr) minmax(0,2fr)' }}>
        <div>
          <div className="flex gap-3 mb-2">
            <div className="rounded-box bg-base-200/70 px-3 py-2"><div className="text-[11px] opacity-60">Última carga</div><div className="text-xl font-extrabold num"><span className="text-error">{ultima.equipos}</span> en cero · <span className="text-warning">{ultima.tiendasAfectadas}</span> tiendas</div></div>
            {antes && <div className="rounded-box bg-base-200/70 px-3 py-2"><div className="text-[11px] opacity-60">Contra la anterior</div>
              <div className={`text-xl font-extrabold num ${ultima.equipos > antes.equipos ? 'text-error' : 'text-success'}`}>{ultima.equipos > antes.equipos ? '▲' : ultima.equipos < antes.equipos ? '▼' : '='} {Math.abs(ultima.equipos - antes.equipos)}</div></div>}
          </div>
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Quiebres por carga">
            {[0, 0.25, 0.5, 0.75, 1].map(f => <line key={f} x1={36} x2={W - 14} y1={y(max * f)} y2={y(max * f)} stroke="currentColor" opacity={0.08} />)}
            {linea(c => c.equipos, '#E8023B')}{linea(c => c.tiendasAfectadas, '#F59E0B')}
            {datos.map((c, k) => <text key={c.id} x={x(k)} y={H - 8} textAnchor="middle" fontSize={11} fill="currentColor" opacity={0.6}>{corta(c.hasta ?? c.creado)}</text>)}
          </svg>
          {datos.length === 1 && <div className="text-xs opacity-60 text-center">Hay una sola carga. Con cada carga nueva se verá cómo van los quiebres.</div>}
        </div>
        <div>
          <div className="font-bold text-sm mb-1">Modelos que más se quiebran</div>
          <table className="table table-xs"><thead><tr><th>Modelo</th><th className="text-right">Cargas en quiebre</th><th className="text-right">Tiendas (prom.)</th></tr></thead>
            <tbody>{modelos.map(m => <tr key={m.id} className={e ? 'cursor-pointer hover:bg-base-200/60' : ''} onClick={() => e && porCodigo.size && e.abrirModelo(m.id)}>
              <td>{m.nombre}</td><td className="text-right num">{m.cargas} de {datos.length}</td><td className="text-right num">{(m.tiendas / m.cargas).toFixed(1)}</td></tr>)}</tbody></table>
        </div>
      </div>
      {filasTienda.length > 0 && <div className="px-4 pb-4">
        <div className="font-bold text-sm mb-2">Tienda × carga <span className="font-normal text-xs opacity-60">(más oscuro = más equipos en cero)</span></div>
        <div className="grid gap-[3px] overflow-x-auto" style={{ gridTemplateColumns: `140px repeat(${datos.length}, minmax(28px, 1fr))` }}>
          <div />{datos.map(c => <div key={c.id} className="text-[10px] opacity-60 text-center truncate">{corta(c.hasta ?? c.creado)}</div>)}
          {filasTienda.map(f => <div key={f.t.id} className="contents">
            <div className="text-xs truncate pr-1">{f.t.corto}</div>
            {f.n.map((n, k) => <div key={k} className="h-6 rounded text-[10px] grid place-items-center num" title={`${f.t.corto} · ${corta(datos[k].hasta ?? datos[k].creado)}: ${n} en cero`}
              style={{ background: n ? `rgb(232 2 59 / ${0.15 + 0.85 * n / maxCelda})` : 'color-mix(in oklab, currentColor 6%, transparent)', color: n / maxCelda > 0.5 ? '#fff' : undefined }}>{n || ''}</div>)}
          </div>)}
        </div>
      </div>}
    </section>
  );
}
