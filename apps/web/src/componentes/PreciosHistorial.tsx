import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Modulo } from '@baldera/core/tipos';
import { api, type RegistroPrecio } from '../api.ts';

/* Historial de precios: cada vez que un suplidor (o tu lista del ERP) trae un precio nuevo o distinto queda anotado.
   La barra «Cambios de precio» de la tabla compara con antes (qué bajó, qué subió, qué es nuevo); al abrir un equipo se ve su historia en cada suplidor. */

type EquipoDe = (fuenteId: number | null, nombre: string, codigo?: string | null) => string | null;
type Cambio = 'bajo' | 'subio' | 'nuevo';
interface Fila extends RegistroPrecio { eq: string | null; cambio: Cambio; dif: number; pct: number }

const rd = (n: number) => 'RD$ ' + Math.round(n).toLocaleString('es-DO');
const dia = (s: string) => new Date(s).toLocaleDateString('es-DO', { day: 'numeric', month: 'short', year: 'numeric' });
const ERP = 'Tu lista (ERP)';

export function useRegistroPrecios(modulo: Modulo) {
  return useQuery({ queryKey: ['precios', 'registro', modulo], queryFn: () => api.registroPrecios(modulo), staleTime: 30_000 });
}
function enriquecer(rs: RegistroPrecio[], equipoDe: EquipoDe): Fila[] {
  return rs.map(r => {
    const dif = r.anterior == null ? 0 : r.precio - r.anterior;
    return { ...r, eq: equipoDe(r.fuenteId, r.nombre, r.codigo), cambio: r.anterior == null ? 'nuevo' : dif > 0 ? 'subio' : 'bajo', dif, pct: r.anterior ? dif / r.anterior * 100 : 0 };
  });
}

/* ---------- comparar con antes: cuánto costaba cada equipo en cada suplidor (y en tu lista) en otro momento ---------- */
/** «anterior»: el precio que tenía antes de su último cambio. «fecha»: el que tenía ese día (el último visto hasta entonces). */
export type ModoAntes = { tipo: 'anterior' } | { tipo: 'fecha'; hasta: number };
export interface Antes { precio: number; fecha: string }
/** equipo → («erp» o id del suplidor) → precio de antes. Si un suplidor tiene varios productos para el mismo equipo, el más barato. */
export function preciosAntes(rs: RegistroPrecio[], equipoDe: EquipoDe, modo: ModoAntes) {
  const porProducto = new Map<string, RegistroPrecio[]>();                  // rs viene del más nuevo al más viejo
  for (const r of rs) { const k = r.fuenteId == null ? 'erp|' + (r.codigo ?? r.nombre) : r.fuenteId + '|' + r.nombre; const l = porProducto.get(k); if (l) l.push(r); else porProducto.set(k, [r]); }
  const out = new Map<string, Map<string, Antes>>();
  for (const l of porProducto.values()) {
    const r0 = l[0];
    let a: Antes | null = null;
    if (modo.tipo === 'anterior') { if (r0.anterior != null) a = { precio: r0.anterior, fecha: l[1]?.visto ?? r0.visto }; }
    else { const r = l.find(x => Date.parse(x.visto) <= modo.hasta); if (r) a = { precio: r.precio, fecha: r.visto }; }
    if (!a) continue;
    const eq = equipoDe(r0.fuenteId, r0.nombre, r0.codigo);
    if (!eq) continue;
    const fk = r0.fuenteId == null ? 'erp' : String(r0.fuenteId);
    const m = out.get(eq) ?? new Map<string, Antes>();
    const x = m.get(fk);
    if (!x || a.precio < x.precio) m.set(fk, a);
    out.set(eq, m);
  }
  return out;
}

/** ▼ RD$ 300 · −4 % (verde si bajó: conviene; rojo si subió) */
export function Diferencia({ dif, pct, chico = false }: { dif: number; pct?: number; chico?: boolean }) {
  if (!dif) return <span className="opacity-50">igual</span>;
  const baja = dif < 0;
  return <span className={`num whitespace-nowrap font-semibold ${baja ? 'text-success' : 'text-error'} ${chico ? 'text-[10px]' : ''}`}>
    {baja ? '▼' : '▲'} {rd(Math.abs(dif))}{pct != null ? <span className="font-normal opacity-80"> · {baja ? '−' : '+'}{Math.abs(pct).toFixed(1)}%</span> : null}</span>;
}

/* ---------- historia de un equipo (en la tabla de comparativa, al abrir un equipo) ---------- */
export function HistorialEquipo({ modulo, equipoId, equipoDe, nombre, tuLista }: { modulo: Modulo; equipoId: string; equipoDe: EquipoDe; nombre: string; tuLista?: string }) {
  const q = useRegistroPrecios(modulo);
  const filas = useMemo(() => enriquecer(q.data ?? [], equipoDe).filter(f => f.eq === equipoId), [q.data, equipoDe, equipoId]);
  if (q.isLoading) return null;
  return <HistoriaDe filas={filas} titulo={nombre} tuLista={tuLista} />;
}

function HistoriaDe({ filas, titulo: tit, tuLista = ERP }: { filas: Fila[]; titulo: string; tuLista?: string }) {
  // por suplidor, del más viejo al más nuevo
  const grupos = new Map<string, Fila[]>();
  for (const f of [...filas].sort((a, b) => Date.parse(a.visto) - Date.parse(b.visto))) {
    const k = f.fuenteId == null ? ERP + (f.codigo ? ' ' + f.codigo : '') : f.fuente + '|' + f.nombre;
    grupos.set(k, [...(grupos.get(k) ?? []), f]);
  }
  const series = [...grupos.values()].map(fs => ({ fuente: fs[0].fuenteId == null ? ERP : fs[0].fuente, nombre: fs[0].nombre, fs, ultimo: fs[fs.length - 1] }))
    .sort((a, b) => (a.fuente === ERP ? -1 : b.fuente === ERP ? 1 : a.ultimo.precio - b.ultimo.precio));
  const sup = series.filter(s => s.fuente !== ERP);
  const barato = sup[0];
  if (!series.length) return <div className="text-sm opacity-60 py-2">Sin historial de precios para {tit}.</div>;
  return (
    <div className="py-2 space-y-2">
      <div className="text-xs font-bold">Historia de precios · {tit}
        {barato && sup.length > 1 && <span className="font-normal opacity-80"> — hoy el más barato es <b className="text-success">{barato.fuente}</b> a {rd(barato.ultimo.precio)}</span>}</div>
      <div className="grid gap-2 md:grid-cols-2">{series.map(s => {
        const primero = s.fs[0], cambio = s.ultimo.precio - primero.precio;
        return (
          <div key={s.fuente + s.nombre} className="rounded-lg border border-base-300 bg-base-100 p-3">
            <div className="flex items-center gap-2">
              <b className="text-sm">{s.fuente === ERP ? tuLista : s.fuente}</b>{s.fuente !== ERP && <span className="text-[10px] opacity-60 truncate" title={s.nombre}>“{s.nombre}”</span>}
              <span className="ml-auto num font-bold">{rd(s.ultimo.precio)}</span></div>
            <div className="flex items-center gap-3 mt-1">
              <Linea valores={s.fs.map(f => f.precio)} />
              <div className="text-[11px] opacity-80">{s.fs.length === 1 ? `Desde el ${dia(primero.visto)}, sin cambios` : <>Desde el {dia(primero.visto)}: <Diferencia dif={cambio} pct={cambio / primero.precio * 100} chico /></>}</div>
            </div>
            {s.fs.length > 1 && <ol className="mt-2 text-[11px] space-y-0.5">{[...s.fs].reverse().slice(0, 6).map(f => (
              <li key={f.id} className="flex gap-2"><span className="opacity-60 w-24 shrink-0">{dia(f.visto)}</span><span className="num">{rd(f.precio)}</span>
                {f.anterior != null && <Diferencia dif={f.dif} chico />}</li>))}</ol>}
          </div>);
      })}</div>
    </div>
  );
}

/** Línea chiquita con la evolución del precio. */
function Linea({ valores }: { valores: number[] }) {
  const w = 96, h = 24;
  if (valores.length < 2) return <svg width={w} height={h} aria-hidden="true"><line x1="0" y1={h / 2} x2={w} y2={h / 2} className="stroke-base-content/30" strokeWidth="1.5" /></svg>;
  const min = Math.min(...valores), max = Math.max(...valores), r = max - min || 1;
  const pts = valores.map((v, k) => [k / (valores.length - 1) * (w - 4) + 2, h - 3 - (v - min) / r * (h - 6)]);
  const sube = valores[valores.length - 1] > valores[0];
  return (
    <svg width={w} height={h} aria-hidden="true" className={sube ? 'text-error' : 'text-success'}>
      <polyline points={pts.map(p => p.join(',')).join(' ')} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={pts[pts.length - 1][0]} cy={pts[pts.length - 1][1]} r="2.5" fill="currentColor" />
    </svg>);
}
