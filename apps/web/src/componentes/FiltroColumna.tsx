import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

/* Orden y filtro por columna, como en el HTML de Jackson (v34): un ▾ en cada encabezado con
   ordenar, condición (>, ≥, <, ≤, =, ≠) para números y lista de valores con buscador. */
export type Op = '>' | '>=' | '<' | '<=' | '=' | '!=';
export interface FiltroCol { vals: string[] | null; op: Op | null; num: number | null }
export interface Valor { d: string; n: number }

export const filtroActivo = (f?: FiltroCol) => !!f && (!!f.vals || !!f.op);
export function pasaFiltro(f: FiltroCol | undefined, v: Valor) {
  if (!f) return true;
  if (f.vals && !f.vals.includes(v.d)) return false;
  if (f.op && f.num != null) {
    const x = v.n, y = f.num;
    if (f.op === '>' ? !(x > y) : f.op === '>=' ? !(x >= y) : f.op === '<' ? !(x < y) : f.op === '<=' ? !(x <= y) : f.op === '=' ? x !== y : x === y) return false;
  }
  return true;
}
const OPS: [Op | '', string][] = [['', '—'], ['>', '>'], ['>=', '≥'], ['<', '<'], ['<=', '≤'], ['=', '='], ['!=', '≠']];
export const describirFiltro = (f: FiltroCol) => [f.op && f.num != null ? `${OPS.find(o => o[0] === f.op)![1]} ${f.num}` : '', f.vals ? (f.vals.length <= 2 ? f.vals.join(', ') : `${f.vals.length} valores`) : ''].filter(Boolean).join(' · ');

export function PopFiltro({ titulo, numerico, valores, filtro, onFiltro, onOrden, onCerrar, ancla }: {
  titulo: string; numerico: boolean; valores: Valor[]; filtro: FiltroCol | undefined;
  onFiltro: (f: FiltroCol | undefined) => void; onOrden: (dir: 1 | -1) => void; onCerrar: () => void; ancla: DOMRect;
}) {
  const caja = useRef<HTMLDivElement>(null);
  const [buscar, setBuscar] = useState('');
  const [pos, setPos] = useState({ left: ancla.left, top: ancla.bottom + 6, maxH: innerHeight - ancla.bottom - 14 });
  const unicos = useMemo(() => {
    const m = new Map<string, number>(); for (const v of valores) if (!m.has(v.d)) m.set(v.d, v.n);
    const l = [...m.keys()]; return numerico ? l.sort((a, b) => m.get(a)! - m.get(b)!) : l.sort((a, b) => a.localeCompare(b, 'es'));
  }, [valores, numerico]);
  const sel = new Set(filtro?.vals ?? unicos);
  const visibles = unicos.filter(v => !buscar || v.toLowerCase().includes(buscar.toLowerCase()));
  const guardar = (vals: string[] | null, op = filtro?.op ?? null, num = filtro?.num ?? null) => {
    const f: FiltroCol = { vals: vals && vals.length === unicos.length ? null : vals, op: op && num != null && !isNaN(num) ? op : null, num };
    onFiltro(filtroActivo(f) ? f : undefined);
  };
  const alternar = (v: string) => { const n = new Set(sel); if (n.has(v)) n.delete(v); else n.add(v); guardar(unicos.filter(x => n.has(x))); };

  useLayoutEffect(() => {   // que no se salga de la pantalla: abajo del ▾ si cabe; si no, donde haya más espacio (con barra de desplazamiento)
    const r = caja.current?.getBoundingClientRect(); if (!r) return;
    const abajo = innerHeight - ancla.bottom - 14, arriba = ancla.top - 14, left = Math.max(8, Math.min(ancla.left, innerWidth - r.width - 8));
    if (r.height <= abajo || abajo >= arriba) setPos({ left, top: ancla.bottom + 6, maxH: abajo });
    else setPos({ left, top: Math.max(8, ancla.top - Math.min(r.height, arriba) - 6), maxH: arriba });
  }, [ancla]);
  useEffect(() => {
    const fuera = (e: MouseEvent) => { if (caja.current && !caja.current.contains(e.target as Node) && !(e.target as HTMLElement).closest('[data-colbtn]')) onCerrar(); };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onCerrar();
    // si se desplaza la página se cierra (quedaría flotando fuera de lugar); desplazarse DENTRO de la ventanita no la cierra
    const mover = (e: Event) => { if (!caja.current?.contains(e.target as Node)) onCerrar(); };
    addEventListener('mousedown', fuera); addEventListener('keydown', esc); addEventListener('scroll', mover, true);
    return () => { removeEventListener('mousedown', fuera); removeEventListener('keydown', esc); removeEventListener('scroll', mover, true); };
  }, [onCerrar]);

  return (
    <div ref={caja} className="fixed z-50 w-64 fino bg-base-100 border border-base-300 rounded-box shadow-2xl p-3 text-sm font-normal normal-case tracking-normal text-left"
      style={{ left: pos.left, top: pos.top, maxHeight: Math.max(220, pos.maxH), overflowY: 'auto' }} role="dialog" aria-label={`Ordenar y filtrar ${titulo}`} onClick={e => e.stopPropagation()}>
      <div className="text-[10px] uppercase tracking-wider font-bold opacity-50 mb-1">Ordenar</div>
      <button className="btn btn-sm btn-ghost border border-base-300 w-full justify-start mb-1" onClick={() => { onOrden(1); onCerrar(); }}>{numerico ? '↑ De menor a mayor' : '↑ Alfabético A → Z'}</button>
      <button className="btn btn-sm btn-ghost border border-base-300 w-full justify-start" onClick={() => { onOrden(-1); onCerrar(); }}>{numerico ? '↓ De mayor a menor' : '↓ Alfabético Z → A'}</button>
      {numerico && <>
        <div className="text-[10px] uppercase tracking-wider font-bold opacity-50 mt-3 mb-1">Condición</div>
        <div className="flex gap-1.5">
          <select className="select select-sm w-20" value={filtro?.op ?? ''} aria-label="Condición" onChange={e => guardar(filtro?.vals ?? null, (e.target.value || null) as Op | null, filtro?.num ?? null)}>
            {OPS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
          <input type="number" className="input input-sm flex-1 num" placeholder="valor" value={filtro?.num ?? ''} aria-label="Valor"
            onChange={e => guardar(filtro?.vals ?? null, filtro?.op ?? '>=', e.target.value === '' ? null : Number(e.target.value))} />
        </div>
      </>}
      <div className="text-[10px] uppercase tracking-wider font-bold opacity-50 mt-3 mb-1">Filtrar valores</div>
      <input className="input input-sm w-full" placeholder="Buscar valor…" value={buscar} onChange={e => setBuscar(e.target.value)} />
      <div className="max-h-44 overflow-auto fino mt-1.5 space-y-0.5">
        <label className="flex items-center gap-2 px-1 py-0.5 rounded hover:bg-base-200 cursor-pointer"><input type="checkbox" className="checkbox checkbox-xs" checked={sel.size === unicos.length}
          onChange={e => guardar(e.target.checked ? null : [])} /><b>(Todos)</b></label>
        {visibles.map(v => <label key={v} className="flex items-center gap-2 px-1 py-0.5 rounded hover:bg-base-200 cursor-pointer">
          <input type="checkbox" className="checkbox checkbox-xs" checked={sel.has(v)} onChange={() => alternar(v)} /><span className="truncate">{v}</span></label>)}
        {!visibles.length && <div className="text-xs opacity-50 px-1 py-1">Ningún valor coincide.</div>}
      </div>
      <div className="flex justify-between mt-3">
        <button className="btn btn-ghost btn-sm" onClick={() => onFiltro(undefined)}>Limpiar</button>
        <button className="btn btn-primary btn-sm" onClick={onCerrar}>Listo</button>
      </div>
    </div>
  );
}
