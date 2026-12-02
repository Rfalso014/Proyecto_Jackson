import { useMemo, useState } from 'react';
import { fmt, fmtKm, fmtMin, todosLosTraslados } from '@baldera/core/calculo';
import { titulo } from '@baldera/core/colores';
import { MODULOS } from '@baldera/core/tipos';
import { api } from '../api.ts';
import { useEstado } from '../estado.ts';
import { Cabecera } from './Resumen.tsx';
import { ChipEstado, Ico } from './ui.tsx';

const LIMITES: [string, number | null][] = [['Sin límite', null], ['Hasta 30 min', 30], ['Hasta 1 hora', 60], ['Hasta 2 horas', 120]];

export function Traslados({ busqueda, onCorreo }: { busqueda: string; onCorreo: (c: { asunto: string; cuerpo: string }, excelUrl: string) => void }) {
  const { modulo, modelos, ctx, lineas, abrirModelo } = useEstado();
  const [solo, setSolo] = useState(true);
  const [maxMin, setMaxMin] = useState<number | null>(null);
  const [vista, setVista] = useState<'modelo' | 'origen'>('modelo');

  const grupos = useMemo(() => todosLosTraslados(ctx, modelos.map(x => x.g), lineas, solo, maxMin ?? Infinity)
    .filter(x => !busqueda || x.g.nombre.toLowerCase().includes(busqueda.toLowerCase()))
    .sort((a, b) => b.moves.reduce((s, m) => s + m.q, 0) - a.moves.reduce((s, m) => s + m.q, 0)), [ctx, modelos, lineas, solo, maxMin, busqueda]);
  const movs = grupos.flatMap(x => x.moves.map(m => ({ g: x.g, m })));
  const unidades = movs.reduce((a, x) => a + x.m.q, 0);
  const promedio = movs.length ? movs.reduce((a, x) => a + x.m.min, 0) / movs.length : 0;
  const excel = api.trasladosExcelUrl(modulo, ctx.cob, solo, maxMin);

  const porOrigen = useMemo(() => {
    const mapa = new Map<number, typeof movs>();
    for (const x of movs) { const l = mapa.get(x.m.de) ?? []; l.push(x); mapa.set(x.m.de, l); }
    return [...mapa].sort((a, b) => b[1].reduce((s, x) => s + x.m.q, 0) - a[1].reduce((s, x) => s + x.m.q, 0));
  }, [movs]);

  const correo = () => {
    const hoy = new Date().toLocaleDateString('es-DO');
    let t = `Hola Luis,\n\nTraslados entre tiendas (${MODULOS[modulo]}) del ${hoy}: ${unidades} unidades en ${movs.length} movimientos.\n`;
    for (const [de, xs] of porOrigen) {
      t += `\nDESDE ${ctx.tiendas[de].corto.toUpperCase()}\n`;
      for (const { g, m } of xs) t += `  • ${titulo(g.nombre)} ${m.color}: ${m.q} → ${ctx.tiendas[m.a].corto} (${fmtMin(m.min)})\n`;
    }
    t += `\nEl Excel con el detalle va adjunto.\n\nGracias.`;
    onCorreo({ asunto: `Traslados entre tiendas – ${hoy}`, cuerpo: t }, excel);
  };

  return (
    <main className="flex-1 px-6 pt-6 pb-28 space-y-5">
      <div className="flex items-end gap-4 flex-wrap">
        <Cabecera ceja={`${MODULOS[modulo]} · Traslados`} titulo={<>Mover entre <span className="grad-text">tiendas</span></>}
          sub="Primero las tiendas en quiebre; para cada una, el donante que llega más rápido por carretera." />
        <div className="ml-auto flex gap-2">
          <a className={`btn btn-ghost border border-base-300 ${movs.length ? '' : 'btn-disabled'}`} href={movs.length ? excel : undefined}><Ico n="download" className="w-4 h-4" />Excel para Luis</a>
          <button className="btn btn-primary" disabled={!movs.length} onClick={correo}><Ico n="mail" className="w-4 h-4" />Correo de traslados</button>
        </div>
      </div>

      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[['Modelos a mover', grupos.length], ['Traslados', movs.length], ['Unidades', fmt(unidades)], ['Tiempo promedio', movs.length ? fmtMin(promedio) : '—']].map(([a, b]) => (
          <div key={a} className="rounded-box p-4 bg-base-200/60 border border-base-300"><div className="text-[11px] uppercase tracking-wider font-semibold opacity-60">{a}</div><div className="text-3xl font-extrabold num">{b}</div></div>))}
      </section>

      <div className="flex items-center gap-3 flex-wrap">
        <label className="label cursor-pointer gap-2 text-sm"><input type="checkbox" className="toggle toggle-sm toggle-primary" checked={solo} onChange={e => setSolo(e.target.checked)} />
          Solo lo que no voy a comprar <span className="opacity-60">(o que Claro no tiene)</span></label>
        <select className="select select-sm w-40" value={maxMin ?? ''} onChange={e => setMaxMin(e.target.value ? Number(e.target.value) : null)} aria-label="Tiempo máximo de viaje">
          {LIMITES.map(([t, v]) => <option key={t} value={v ?? ''}>{t}</option>)}
        </select>
        <div className="join ml-auto">
          <button className={`btn btn-sm join-item ${vista === 'modelo' ? 'btn-primary' : ''}`} onClick={() => setVista('modelo')}>Por modelo</button>
          <button className={`btn btn-sm join-item ${vista === 'origen' ? 'btn-primary' : ''}`} onClick={() => setVista('origen')}>Por tienda que envía</button>
        </div>
      </div>

      {!movs.length ? <div className="rounded-box border border-base-300 p-10 text-center opacity-70">No hay traslados con estos filtros.</div>
        : vista === 'modelo' ? (
          <div className="space-y-3">{grupos.map(({ g, moves }) => (
            <div key={g.id} className="rounded-box bg-base-100 border border-base-300">
              <button className="w-full flex items-center gap-2 px-4 py-3 border-b border-base-300 text-left hover:bg-base-200/50" onClick={() => abrirModelo(g.id)}>
                <span className="font-bold">{titulo(g.nombre)}</span>{g.descontinuado && <span className="badge badge-xs badge-ghost">descontinuado</span>}
                <span className="ml-auto badge badge-sm">{moves.reduce((s, m) => s + m.q, 0)} u. · {moves.length} mov.</span><span className="text-xs opacity-60">Ver detalle →</span>
              </button>
              <ul className="px-4">{moves.map((m, k) => (
                <li key={k} className="flex items-center gap-3 py-2 border-b border-base-300/60 last:border-0 text-sm">
                  <span className="swatch" style={{ background: m.hex }} title={m.color} />
                  <span className="font-medium w-36 truncate">{ctx.tiendas[m.de].corto}</span><span className="text-xs opacity-60 w-24">{m.motivo}</span>
                  <span className="text-primary font-bold">→ {m.q} →</span>
                  <span className="font-medium w-36 truncate">{ctx.tiendas[m.a].corto}</span><ChipEstado e={m.destino} />
                  <span className={`ml-auto text-xs num ${m.min > 120 ? 'text-warning font-semibold' : 'opacity-70'}`}>{fmtMin(m.min)} · {fmtKm(m.km)}{m.min > 120 ? ' · lejos' : ''}</span>
                </li>))}</ul>
            </div>))}</div>
        ) : (
          <div className="grid lg:grid-cols-2 gap-3">{porOrigen.map(([de, xs]) => (
            <div key={de} className="rounded-box bg-base-100 border border-base-300">
              <div className="px-4 py-3 border-b border-base-300 flex items-center"><span className="font-bold">{ctx.tiendas[de].corto}</span><span className="text-xs opacity-60 ml-2">envía</span>
                <span className="ml-auto badge badge-sm">{xs.reduce((s, x) => s + x.m.q, 0)} u.</span></div>
              <ul className="px-4">{xs.map(({ g, m }, k) => (
                <li key={k} className="flex items-center gap-2 py-2 border-b border-base-300/60 last:border-0 text-sm">
                  <span className="swatch" style={{ background: m.hex }} /><button className="truncate hover:text-primary text-left" onClick={() => abrirModelo(g.id)}>{titulo(g.nombre)} {m.color}</button>
                  <span className="text-primary font-bold ml-auto">{m.q} →</span><span className="w-28 truncate">{ctx.tiendas[m.a].corto}</span><span className="text-xs opacity-60 num w-16 text-right">{fmtMin(m.min)}</span>
                </li>))}</ul>
            </div>))}</div>
        )}
    </main>
  );
}
