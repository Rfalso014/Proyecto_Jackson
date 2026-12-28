import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { fmtMin, paradosSinDestino, trasladosModelo, type ParadoSinDestino } from '@baldera/core/calculo';
import { titulo } from '@baldera/core/colores';
import type { Analisis, Modelo } from '@baldera/core/tipos';
import { api } from '../api.ts';
import { textoModelo, useEstado } from '../estado.ts';

const fecha = (s: string | null) => s ? new Date(s + 'T00:00').toLocaleDateString('es-DO', { day: 'numeric', month: 'short' }) : '';

export type FilaSinDestino = { g: Modelo; p: ParadoSinDestino };

/** Parados (no vendieron nada donde están) a los que ningún traslado da salida, con lo que ya se decidió de ellos. */
export function useSinDestino(busqueda: string) {
  const { modelos, ctx } = useEstado();
  return useMemo(() => {
    const b = busqueda.toLowerCase(), out: FilaSinDestino[] = [];
    for (const { g } of modelos) {
      if (b && !textoModelo(g).includes(b)) continue;
      for (const p of paradosSinDestino(ctx, g, trasladosModelo(ctx, g))) out.push({ g, p });
    }
    return out;
  }, [modelos, ctx, busqueda]);
}

/** Lista de parados sin destino: para cada uno, mandarlo a la tienda que más lo vende, al almacén, o dejarlo.
 *  Lo que se decide mover se vuelve un traslado «parado (elegido)» en Mover; a la Ruta y a Luis va solo si además se acepta. */
export function SinDestino({ lista }: { lista: FilaSinDestino[] }) {
  const { modulo, ctx, an, aviso, abrirModelo } = useEstado();
  const qc = useQueryClient();
  const [verDecididos, setVerDecididos] = useState(false);
  const desde = useMemo(() => new Map((an.paradosDesde ?? []).map(d => [`${d.codigo}|${d.tienda}`, d])), [an.paradosDesde]);
  const al = ctx.tiendas.findIndex(t => t.zona === 'Almacén' && t.lat != null);
  // lo decidido aquí mismo se queda en su fila (en verde) para que se vea qué pasó; lo de antes va a «Ya decididos»
  const [recien, setRecien] = useState<Set<string>>(() => new Set());
  const clave = (p: ParadoSinDestino) => `${p.codigo}-${p.i}`;
  const pend = lista.filter(x => !x.p.decision || recien.has(clave(x.p))).sort((a, b) => b.p.resto - a.p.resto);
  const dec = lista.filter(x => x.p.decision && !recien.has(clave(x.p)));

  const decidir = async (p: ParadoSinDestino, accion: 'mover' | 'dejar' | null, destinoIdx: number | null = null) => {
    if (!an.cargaId) return;
    if (accion) setRecien(r => new Set(r).add(clave(p)));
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
  const Fila = ({ g, p }: FilaSinDestino) => {
    const t = ctx.tiendas[p.i], m = p.mejor != null ? ctx.tiendas[p.mejor] : null, vm = p.mejor != null ? Math.max(0, g.variantes.find(v => v.codigo === p.codigo)?.s[p.mejor]?.[0] ?? 0) : 0;
    const destino = p.decision?.accion === 'mover' ? ctx.tiendas.find(z => z.id === p.decision!.destino)?.corto ?? '—' : null;
    return (
      <tr className={p.decision ? 'bg-success/5' : undefined}>
        <td><button className="font-semibold hover:text-primary text-left" onClick={() => abrirModelo(g.id)}>{titulo(g.nombre)}</button>
          <div className="text-[11px] opacity-70 flex items-center gap-1.5"><span className="swatch" style={{ width: '.55rem', height: '.55rem', background: p.hex }} />{p.color}</div></td>
        <td>{t.corto}{!t.activa && <span className="badge badge-xs ml-1">inactiva</span>}<div className="text-[10px] opacity-60">{t.zona}</div></td>
        <td className="text-right num font-semibold">{p.decision ? p.e : p.resto}</td>
        <td className="text-sm">{textoDesde(p)}</td>
        <td>{p.decision
          ? <div className="flex items-center gap-2 text-sm">{destino ? <span className="text-success font-semibold">✓ Se mueve a {destino} · ya está en «Todos»</span>
              : <span className="opacity-70">Se deja ahí (hasta la próxima carga)</span>}
              <button className="btn btn-ghost btn-xs editable" onClick={() => decidir(p, null)}>Deshacer</button></div>
          : <div className="flex flex-wrap gap-1">
              {m && <button className="btn btn-xs btn-primary btn-outline editable" onClick={() => decidir(p, 'mover', p.mejor)} title={`${m.corto} es la tienda que más vende este color (${vm})`}>→ {m.corto} <span className="opacity-70">(vende {vm}{ctx.ruta(p.i, p.mejor!).min < 9000 ? ` · ${fmtMin(ctx.ruta(p.i, p.mejor!).min)}` : ''})</span></button>}
              {al >= 0 && <button className="btn btn-xs btn-ghost border border-base-300 editable" onClick={() => decidir(p, 'mover', al)}>→ Almacén</button>}
              <button className="btn btn-xs btn-ghost editable" onClick={() => decidir(p, 'dejar')}>Dejar</button>
            </div>}</td>
      </tr>);
  };
  return (
    <div className="space-y-3">
      <div role="alert" className="alert alert-soft alert-warning text-sm">
        <span><b>Parados que ningún traslado mueve:</b> en esa tienda no vendieron nada y ninguna otra los necesita ahora. Decide tú: mándalos a la tienda que más vende ese color, al almacén, o déjalos. Lo que mandes aparece en «Todos» y en «Elegidos por ti»; para que vaya a Luis, al Excel y al correo, acéptalo ahí con «Aceptar».</span>
      </div>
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
        <p className="text-[11px] opacity-60 px-4 py-3 border-t border-base-300">«Dejar» lo saca de esta lista hasta la próxima carga. «Parado desde» sale de comparar las cargas guardadas: mientras más seguido cargues, más exacto.</p>
      </section>
    </div>
  );
}
