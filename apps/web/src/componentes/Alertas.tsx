import { useEffect, useMemo, useState } from 'react';
import { fmtMin, trasladosModelo, type Traslado } from '@baldera/core/calculo';
import { titulo } from '@baldera/core/colores';
import { MODULOS, type Modelo } from '@baldera/core/tipos';
import { useEstado } from '../estado.ts';
import { Cabecera } from './Resumen.tsx';
import { Matriz } from './Tiendas.tsx';
import { CLAVE_ALERTAS, PorVencerLuis, useVencimientosLuis } from './PorVencerLuis.tsx';
import { ChipEstado, CodigoReal } from './ui.tsx';

type Pestana = 'quiebres' | 'vencer' | 'descont';

export function Alertas() {
  const { modulo, modelos, ctx } = useEstado();
  const [pestanaR, setPestana] = useState<Pestana>(() => sessionStorage.getItem(CLAVE_ALERTAS) === 'vencer' ? 'vencer' : 'quiebres');
  useEffect(() => { sessionStorage.removeItem(CLAVE_ALERTAS); }, []);
  const venc = useVencimientosLuis();   // equipos por vencer en tienda (web de Luis), si hay conexión
  const usaDesc = modulo !== 'claro';
  const conVencer = venc.conectado && modulo === 'claro';   // vencimientos: solo Claro (consignación, regla de los 45 días)
  const pestana: Pestana = (pestanaR === 'vencer' && !conVencer) || (pestanaR === 'descont' && !usaDesc) ? 'quiebres' : pestanaR;
  const datos = useMemo(() => {
    const descont: { g: Modelo; moves: Traslado[] }[] = [];
    for (const { g } of modelos) {
      if (!g.descontinuado) continue;
      const ms = trasladosModelo(ctx, g).filter(m => m.motivo === 'descontinuado'); if (ms.length) descont.push({ g, moves: ms });
    }
    return { descont };
  }, [modelos, ctx]);
  const q = modelos.reduce((a, m) => a + m.c.quiebres, 0), p = modelos.reduce((a, m) => a + m.c.porQuebrar, 0);
  const P: [Pestana, string, number][] = [['quiebres', 'Quiebres y por quebrarse', q + p], ...(conVencer ? [['vencer', 'Por vencer en tienda', venc.vencidos + venc.porVencer] as [Pestana, string, number]] : []), ...(usaDesc ? [['descont', 'Descontinuados con exceso', datos.descont.length] as [Pestana, string, number]] : [])];

  return (
    <main className="flex-1 px-6 pt-6 pb-16 space-y-5">
      <Cabecera ceja={`${MODULOS[modulo]} · Alertas`} titulo={<>Lo que hay que <span className="grad-text">atender</span></>}
        sub={pestana === 'quiebres' ? <><b className="text-error">{q}</b> veces un modelo está en cero en una tienda que lo vende · <b className="text-warning">{p}</b> tiendas con menos stock que lo que vendieron. Las columnas con más alertas van primero.</>
          : pestana === 'vencer' ? <>Equipos en consignación que están en las tiendas, según el reporte de Luis: <b className="text-error">{venc.vencidos}</b> vencidos y <b className="text-warning">{venc.porVencer}</b> por vencer. Muévelos a donde se vendan o pídele a Luis que los recoja.</>
          : 'Descontinuados: ninguna tienda debería guardar más de 30 días de venta. Lo que sobra va a las tiendas que lo venden, o al almacén si viene de una tienda que no lo vende.'} />
      <div role="tablist" className="tabs tabs-box w-fit">
        {P.map(([k, t, n]) => <button key={k} role="tab" aria-selected={pestana === k} className={`tab gap-2 ${pestana === k ? 'tab-active' : ''}`} onClick={() => setPestana(k)}>
          {t}<span className={`badge badge-sm ${n ? (k === 'quiebres' ? 'badge-error' : 'badge-warning') : 'badge-ghost'}`}>{n}</span></button>)}
      </div>
      {pestana === 'quiebres' ? <Matriz soloAlertas />
        : pestana === 'vencer' ? (venc.q.isError ? <div role="alert" className="alert alert-warning">Sin conexión con Luis. {(venc.q.error as Error)?.message}</div>
          : venc.q.isLoading ? <div className="p-6 text-center"><span className="loading loading-spinner" /></div>
          : <PorVencerLuis datos={venc.q.data} corto={erp => ctx.tiendas.find(t => t.erp.toUpperCase() === erp?.toUpperCase())?.corto ?? erp} devolver />)
        : <Descontinuados lista={datos.descont} />}
    </main>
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
            <span className="font-medium w-40 truncate">{ctx.tiendas[m.a].corto}</span><ChipEstado e={m.destino} /><CodigoReal m={m} />
            <span className="ml-auto text-xs num opacity-70">{fmtMin(m.min)}</span>
          </li>))}</ul>
      </section>))}</div>
  );
}
