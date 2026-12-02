import { Fragment, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { titulo } from '@baldera/core/colores';
import type { Modulo } from '@baldera/core/tipos';
import { api, type RegistroPrecio } from '../api.ts';
import { Ico } from './ui.tsx';

/* Historial de precios: cada vez que un suplidor (o tu lista del ERP) trae un precio nuevo o distinto queda anotado.
   «Cambios de precio» dice qué bajó, qué subió y cuánto; al abrir uno se ve la historia de ese equipo en cada suplidor. */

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

/** ▼ RD$ 300 · −4 % (verde si bajó: conviene; rojo si subió) */
export function Diferencia({ dif, pct, chico = false }: { dif: number; pct?: number; chico?: boolean }) {
  if (!dif) return <span className="opacity-50">igual</span>;
  const baja = dif < 0;
  return <span className={`num whitespace-nowrap font-semibold ${baja ? 'text-success' : 'text-error'} ${chico ? 'text-[10px]' : ''}`}>
    {baja ? '▼' : '▲'} {rd(Math.abs(dif))}{pct != null ? <span className="font-normal opacity-80"> · {baja ? '−' : '+'}{Math.abs(pct).toFixed(1)}%</span> : null}</span>;
}

/* ---------- la sección de la página de Precios ---------- */
export function CambiosPrecio({ modulo, equipoDe, nombreDe }: { modulo: Modulo; equipoDe: EquipoDe; nombreDe: (id: string) => string }) {
  const q = useRegistroPrecios(modulo);
  const [dias, setDias] = useState(30);
  const [tipo, setTipo] = useState<'cambios' | Cambio>('cambios');
  const [fuente, setFuente] = useState('');
  const [texto, setTexto] = useState('');
  const [soloMios, setSoloMios] = useState(true);
  const [abierto, setAbierto] = useState<number | null>(null);
  const [todos, setTodos] = useState(false);

  const filas = useMemo(() => enriquecer(q.data ?? [], equipoDe), [q.data, equipoDe]);
  const desde = Date.now() - dias * 86400000;
  // la primera vez que se ve un precio de tu lista del ERP no es «nuevo» de verdad: no se muestra
  const enVentana = filas.filter(f => Date.parse(f.visto) >= desde && !(f.fuenteId == null && f.cambio === 'nuevo') && (!soloMios || f.eq));
  const cuenta = { bajo: 0, subio: 0, nuevo: 0 };
  for (const f of enVentana) cuenta[f.cambio]++;
  const fuentes = [...new Set(filas.map(f => f.fuenteId == null ? ERP : f.fuente))].sort();
  const t = texto.trim().toLowerCase();
  const vista = enVentana.filter(f => (tipo === 'cambios' ? f.cambio !== 'nuevo' : f.cambio === tipo)
    && (!fuente || (f.fuenteId == null ? ERP : f.fuente) === fuente)
    && (!t || f.nombre.toLowerCase().includes(t) || (f.eq && nombreDe(f.eq).toLowerCase().includes(t))));
  const mostrar = todos ? vista : vista.slice(0, 8);
  const chip = (on: boolean) => `btn btn-xs ${on ? 'btn-primary' : 'btn-ghost border border-base-300'}`;

  return (
    <section className="rounded-box bg-base-100 border border-base-300" aria-labelledby="cambios-precio">
      <div className="p-4 border-b border-base-300 space-y-3">
        <div className="flex items-center gap-3 flex-wrap">
          <div><div id="cambios-precio" className="font-bold">Cambios de precio</div>
            <div className="text-xs opacity-60">Lo que bajó, subió o llegó nuevo en tus suplidores y en tu lista. Abre uno para ver su historia.</div></div>
          <div className="join ml-auto">{[7, 30, 90, 365].map(d => <button key={d} className={`btn btn-xs join-item ${dias === d ? 'btn-primary' : ''}`} onClick={() => setDias(d)}>{d === 365 ? '1 año' : `${d} días`}</button>)}</div>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button className={chip(tipo === 'cambios')} onClick={() => setTipo('cambios')}>Todos los cambios <b className="num">{cuenta.bajo + cuenta.subio}</b></button>
          <button className={chip(tipo === 'bajo')} onClick={() => setTipo('bajo')}><span className={tipo === 'bajo' ? '' : 'text-success'}>▼</span> Bajaron <b className="num">{cuenta.bajo}</b></button>
          <button className={chip(tipo === 'subio')} onClick={() => setTipo('subio')}><span className={tipo === 'subio' ? '' : 'text-error'}>▲</span> Subieron <b className="num">{cuenta.subio}</b></button>
          <button className={chip(tipo === 'nuevo')} onClick={() => setTipo('nuevo')}>Nuevos <b className="num">{cuenta.nuevo}</b></button>
          <select className="select select-xs w-44 ml-auto" value={fuente} onChange={e => setFuente(e.target.value)} aria-label="Suplidor"><option value="">Todos los suplidores</option>{fuentes.map(x => <option key={x}>{x}</option>)}</select>
          <label className="input input-xs w-48"><Ico n="search" className="w-3.5 h-3.5 opacity-50" /><input type="search" placeholder="Buscar equipo…" value={texto} onChange={e => setTexto(e.target.value)} /></label>
          <label className="flex items-center gap-1.5 text-xs cursor-pointer"><input type="checkbox" className="toggle toggle-xs toggle-primary" checked={soloMios} onChange={e => setSoloMios(e.target.checked)} />Solo equipos de mi lista</label>
        </div>
      </div>
      {q.isLoading ? <div className="p-6 grid place-items-center"><span className="loading loading-spinner" /></div>
        : !vista.length ? <div className="p-8 text-center text-sm opacity-60">{filas.length ? `Ningún cambio de precio en ${dias === 365 ? 'el último año' : `los últimos ${dias} días`} con estos filtros.` : 'Todavía no hay historial. Se va llenando cada vez que llega una lista nueva o se leen los enlaces.'}</div>
        : <div className="overflow-x-auto"><table className="table table-sm">
          <thead><tr><th>Fecha</th><th>Equipo</th><th>Suplidor</th><th className="text-right">Antes</th><th className="text-right">Ahora</th><th className="text-right">Cambio</th></tr></thead>
          <tbody>{mostrar.map(f => (
            <Fragment key={f.id}>
              <tr className={`cursor-pointer hover:bg-base-200/60 ${abierto === f.id ? 'bg-primary/10' : ''}`} onClick={() => setAbierto(abierto === f.id ? null : f.id)} aria-expanded={abierto === f.id}>
                <td className="whitespace-nowrap text-xs">{dia(f.visto)}</td>
                <td><div className="font-semibold">{f.eq ? nombreDe(f.eq) : titulo(f.nombre)}</div>{f.eq && <div className="text-[10px] opacity-60">“{f.nombre}”</div>}</td>
                <td className="text-sm">{f.fuenteId == null ? <span className="badge badge-ghost badge-sm">{ERP}</span> : f.fuente}</td>
                <td className="text-right num opacity-70">{f.anterior == null ? '—' : rd(f.anterior)}</td>
                <td className="text-right num font-semibold">{rd(f.precio)}</td>
                <td className="text-right">{f.cambio === 'nuevo' ? <span className="badge badge-info badge-soft badge-sm">nuevo</span> : <Diferencia dif={f.dif} pct={f.pct} />}</td>
              </tr>
              {abierto === f.id && <tr className="bg-base-200/40"><td colSpan={6}>
                <HistoriaDe filas={filas.filter(x => f.eq ? x.eq === f.eq : x.fuenteId === f.fuenteId && x.nombre === f.nombre)} titulo={f.eq ? nombreDe(f.eq) : titulo(f.nombre)} /></td></tr>}
            </Fragment>))}</tbody>
        </table></div>}
      {vista.length > 8 && <div className="p-3 text-center"><button className="btn btn-ghost btn-xs" onClick={() => setTodos(v => !v)}>{todos ? 'Ver menos' : `Ver los ${vista.length}`}</button></div>}
    </section>
  );
}

/* ---------- historia de un equipo (en la tabla de comparativa, al abrir un equipo) ---------- */
export function HistorialEquipo({ modulo, equipoId, equipoDe, nombre }: { modulo: Modulo; equipoId: string; equipoDe: EquipoDe; nombre: string }) {
  const q = useRegistroPrecios(modulo);
  const filas = useMemo(() => enriquecer(q.data ?? [], equipoDe).filter(f => f.eq === equipoId), [q.data, equipoDe, equipoId]);
  if (q.isLoading) return null;
  return <HistoriaDe filas={filas} titulo={nombre} />;
}

function HistoriaDe({ filas, titulo: tit }: { filas: Fila[]; titulo: string }) {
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
              <b className="text-sm">{s.fuente}</b>{s.fuente !== ERP && <span className="text-[10px] opacity-60 truncate" title={s.nombre}>“{s.nombre}”</span>}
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
