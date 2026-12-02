import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { MODULOS } from '@baldera/core/tipos';
import { api, type Nuevos } from '../api.ts';
import { Ico } from './ui.tsx';

/* «Actualizar»: lo que bajó el bot (o llegó a la carpeta de entrada) espera aquí. Al colocarlo pasa a ser lo que
   usa la app, y lo que había queda en el Histórico. Mientras no se coloque, la app sigue con los datos de antes. */

const fecha = (s?: string | null) => s ? new Date(s + 'T00:00').toLocaleDateString('es-DO', { day: 'numeric', month: 'short' }) : '—';
const anio = (s?: string | null) => s ? new Date(s + 'T00:00').getFullYear() : '';
const n = (x: number) => x.toLocaleString('es-DO');
const ORIGEN: Record<string, string> = { bot: 'bajado por el bot', web: 'subido a la carpeta', carpeta: 'llegó a la carpeta' };

export const hayNuevos = (d?: Nuevos) => !!d && (d.cargas.length > 0 || !!d.lista);
export const useNuevos = () => useQuery({ queryKey: ['nuevos'], queryFn: api.nuevos, refetchInterval: 8000 });

export function AvisoNuevos({ aviso, soloLectura, onColocado }: { aviso: (t: string, k?: 'info' | 'success' | 'warning' | 'error') => void; soloLectura: boolean; onColocado: () => void }) {
  const qc = useQueryClient();
  const q = useNuevos();
  const [colocando, setColocando] = useState(false);
  const d = q.data;
  if (!hayNuevos(d)) return null;

  const colocar = async () => {
    setColocando(true);
    try {
      const r = await api.colocarNuevos();
      const partes = [...r.modulos.map(m => MODULOS[m]), ...(r.precios ? ['la lista de precios'] : [])];
      aviso(`Actualizado: ${partes.join(', ')}. Lo de antes quedó en el Histórico.`, 'success');
      onColocado();
      await qc.invalidateQueries();
    } catch (e) { aviso((e as Error).message, 'error'); await qc.invalidateQueries({ queryKey: ['nuevos'] }); }
    finally { setColocando(false); }
  };
  const descartar = async (b: { carga?: number; lista?: number }, que: string) => {
    if (!confirm(`¿Descartar ${que}? No se carga y se sigue con los datos de ahora (el Excel queda archivado).`)) return;
    try { await api.descartarNuevo(b); await qc.invalidateQueries({ queryKey: ['nuevos'] }); } catch (e) { aviso((e as Error).message, 'error'); }
  };

  return (
    <div className="mx-6 mt-4 rounded-box p-[1.5px] grad shadow-lg" role="status">
      <div className="rounded-[calc(var(--radius-box)-1.5px)] bg-base-100 px-4 py-3 flex items-center gap-4 flex-wrap">
        <span className="relative w-10 h-10 rounded-xl grad text-white grid place-items-center shrink-0">
          <Ico n="download" className="w-5 h-5" />
          <span className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-success ring-2 ring-base-100 animate-pulse" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="font-bold">Llegaron datos nuevos del ERP</div>
          <div className="flex gap-2 flex-wrap mt-1">
            {d!.cargas.map(c => (
              <span key={c.id} className="inline-flex items-center gap-2 rounded-lg bg-base-200/70 pl-2.5 pr-1 py-1 text-xs">
                <b>{MODULOS[c.modulo]}</b>
                <span>{fecha(c.desde)} – {fecha(c.hasta)} {anio(c.hasta)} · {c.dias} días</span>
                <span className="opacity-70">{n(c.articulos)} artículos · {n(c.vendidas)} vendidas</span>
                {c.actual && <span className="opacity-50" title="Lo que se está usando ahora: pasará al Histórico">ahora: {fecha(c.actual.desde)} – {fecha(c.actual.hasta)}</span>}
                {c.origen && <span className="badge badge-ghost badge-xs">{ORIGEN[c.origen] ?? c.origen}</span>}
                {!soloLectura && <button className="btn btn-ghost btn-xs btn-square" title="Descartar" aria-label={`Descartar ${MODULOS[c.modulo]}`} onClick={() => descartar({ carga: c.id }, `lo nuevo de ${MODULOS[c.modulo]}`)}><Ico n="x" className="w-3 h-3" /></button>}
              </span>))}
            {d!.lista && <span className="inline-flex items-center gap-2 rounded-lg bg-base-200/70 pl-2.5 pr-1 py-1 text-xs">
              <b>Lista de precios</b><span className="opacity-70">{n(d!.lista.resumen.ep)} EP · {n(d!.lista.resumen.claro)} Claro · {n(d!.lista.resumen.acc)} accesorios</span>
              {!soloLectura && <button className="btn btn-ghost btn-xs btn-square" title="Descartar" aria-label="Descartar la lista de precios" onClick={() => descartar({ lista: d!.lista!.id }, 'la lista de precios nueva')}><Ico n="x" className="w-3 h-3" /></button>}
            </span>}
          </div>
          <div className="text-[11px] opacity-60 mt-1">Al pulsar «Actualizar» se quitan los datos de ahora (quedan en el Histórico) y se usan los nuevos. Mientras tanto, la app sigue con los de ahora.</div>
        </div>
        {!soloLectura && <button className="btn btn-primary" disabled={colocando} onClick={colocar}>
          {colocando ? <span className="loading loading-spinner loading-sm" /> : <Ico n="check" className="w-4 h-4" />}Actualizar</button>}
      </div>
    </div>
  );
}
