/* Traslados › Traslados de Luis: lo que tiene la web de Luis (sus traslados, los de Redistribución, tus sugerencias y los
   traslados por IMEI), los equipos por vencer que están en tienda (solo para ver) y los avisos.
   Todo pasa por nuestro servidor (/api/luis/…): la llave de la API nunca llega al navegador. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { claveLuis, hechosDeLuis, imeiValido, type AvisoLuis, type HechoLuis, type OrigenLuis, type TrasladoLuis } from '@baldera/core/luis';
import { api, type EstadoLuis } from '../api.ts';
import { useEstado } from '../estado.ts';
import { CLAVE_MOVER, PorVencerLuis } from './PorVencerLuis.tsx';
import { Ico } from './ui.tsx';

/** La API puede mandar la lista sola o dentro de un objeto. */
const comoLista = <T,>(x: unknown, k: string): T[] =>
  Array.isArray(x) ? x as T[] : Array.isArray((x as Record<string, unknown> | null)?.[k]) ? (x as Record<string, T[]>)[k] : [];

/** Identificador único por envío (crypto.randomUUID no existe si la app se abre por http://IP desde otra PC). */
function nuevoIdEnvio(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
const fecha = (s?: string | null) => s ? new Date(s).toLocaleString('es-DO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';

/* ---------- avisos: se revisan cada 45 s y se guardan en este navegador ---------- */
const CLAVE_AVISOS = 'luis-avisos', CLAVE_ULTIMO = 'luis-avisos-ultimo';
export function leerAvisosLuis(): AvisoLuis[] { try { return JSON.parse(localStorage.getItem(CLAVE_AVISOS) || '[]'); } catch { return []; } }

/** Pregunta a Luis si hay avisos nuevos (sus traslados y los choques). Va montado en App; no dibuja nada. */
export function AvisosLuis({ aviso }: { aviso: (t: string, k?: string) => void }) {
  const qc = useQueryClient();
  const qE = useQuery({ queryKey: ['luis', 'estado'], queryFn: api.luisEstado, staleTime: 60_000, retry: false });
  const activa = !!qE.data?.conectado;   // con la llave mala no se insiste (Luis bloquea tras 10 llaves malas)
  useEffect(() => {
    if (!activa) return;
    let vivo = true;
    const revisar = async () => {
      const guardado = localStorage.getItem(CLAVE_ULTIMO), desde = Number(guardado) || 0;
      try {
        const r = await api.luisAvisos(desde);
        if (!vivo) return;
        const nuevos = (r.avisos ?? []).filter(a => a.id > desde);
        if (nuevos.length) {
          const vistos = new Set(leerAvisosLuis().map(a => a.id));
          const lista = [...nuevos.filter(a => !vistos.has(a.id)).reverse(), ...leerAvisosLuis()].slice(0, 100);
          localStorage.setItem(CLAVE_AVISOS, JSON.stringify(lista));
          // la primera vez solo se guardan (no se llena la pantalla con avisos viejos)
          if (guardado != null) for (const a of nuevos.slice(-3)) aviso(`Luis: ${a.texto}`, a.tipo === 'choque' ? 'warning' : 'info');
          qc.invalidateQueries({ queryKey: ['luis', 'traslados'] });
          window.dispatchEvent(new Event('luis-avisos'));
        }
        localStorage.setItem(CLAVE_ULTIMO, String(Math.max(desde, Number(r.ultimo) || 0)));
      } catch { /* sin conexión: se intenta otra vez en la próxima vuelta */ }
    };
    revisar();
    const t = setInterval(revisar, 45_000);
    return () => { vivo = false; clearInterval(t); };
  }, [activa, aviso, qc]);
  return null;
}

/* ---------- pantalla ---------- */
type Formulario = { modo: 'nuevo'; idEnvio: string; imei: string; desde: string; hacia: string; nota: string }
  | { modo: 'cambiar'; id: number | string; imei: string; desde: string; hacia: string; nota: string };
const ORIGEN: Record<OrigenLuis, string> = { manual: 'Por IMEI', jackson: 'Tu sugerencia', redistribucion: 'Redistribución' };

/* Lo que ya se hizo (3b): los traslados por modelo que Luis, Carlos o Jackson marcaron como hechos.
   Se guardan también aquí (por carga del reporte), porque al no volver a enviarlos Luis puede dejar de listarlos.
   Si Luis lo vuelve a tener pendiente (lo deshicieron), deja de contar como hecho. */
const CLAVE_HECHOS = 'luis-hechos';
type HechosGuardados = { carga: string | null; items: [string, HechoLuis][] };
function leerHechos(carga: string | null): Map<string, HechoLuis> {
  try { const g = JSON.parse(localStorage.getItem(CLAVE_HECHOS) || 'null') as HechosGuardados | null; return g && g.carga === carga && Array.isArray(g.items) ? new Map(g.items) : new Map(); }
  catch { return new Map(); }
}
/** Al deshacer desde aquí, deja de contar como hecho aunque Luis ya no lo liste. */
function olvidarHecho(t: TrasladoLuis) {
  if (!t.codigo) return;
  try {
    const g = JSON.parse(localStorage.getItem(CLAVE_HECHOS) || 'null') as HechosGuardados | null;
    if (!g?.items) return;
    const k = claveLuis(t.codigo, t.desde, t.hacia);
    localStorage.setItem(CLAVE_HECHOS, JSON.stringify({ ...g, items: g.items.filter(([x]) => x !== k) }));
  } catch { /* nada */ }
}
export function useHechosLuis(conLuis: boolean, carga: string | null): Map<string, HechoLuis> {
  const q = useQuery({ queryKey: ['luis', 'traslados', 'todos'], queryFn: () => api.luisTraslados('todos'), enabled: conLuis, retry: false, refetchInterval: 60_000, staleTime: 30_000 });
  return useMemo(() => {
    const guardados = leerHechos(carga);
    if (!q.data) return guardados;
    const lista = comoLista<TrasladoLuis>(q.data, 'traslados'), deLuis = hechosDeLuis(lista, carga);
    for (const t of lista) if (t.estado === 'pendiente' && t.codigo && t.origen !== 'manual') guardados.delete(claveLuis(t.codigo, t.desde, t.hacia));
    for (const [k, h] of deLuis) guardados.set(k, h);
    try { localStorage.setItem(CLAVE_HECHOS, JSON.stringify({ carga, items: [...guardados] } satisfies HechosGuardados)); } catch { /* sin espacio: no pasa nada */ }
    return guardados;
  }, [q.data, carga]);
}

export function TrasladosLuis({ estado }: { estado: EstadoLuis }) {
  const { ctx, aviso } = useEstado();
  const qc = useQueryClient();
  const [vista, setVista] = useState<'traslados' | 'vencer' | 'avisos'>('traslados');
  const [filtro, setFiltro] = useState<'pendiente' | 'hecho' | 'cancelado' | 'todos'>('pendiente');
  const [origen, setOrigen] = useState<'todos' | OrigenLuis>('todos');
  const [form, setForm] = useState<Formulario | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const refForm = useRef<HTMLDivElement>(null);
  const abierto = form ? `${form.modo}:${form.imei}` : '';
  useEffect(() => { if (abierto) refForm.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [abierto]);   // «Mover» desde abajo de la lista
  const qT = useQuery({ queryKey: ['luis', 'traslados', filtro], queryFn: () => api.luisTraslados(filtro), enabled: vista === 'traslados', retry: false, refetchInterval: 60_000 });
  const qV = useQuery({ queryKey: ['luis', 'vencimientos'], queryFn: api.luisVencimientos, enabled: vista === 'vencer', retry: false });

  // tiendas para elegir: activas y el almacén, con el nombre del ERP (así las entiende Luis)
  const tiendas = useMemo(() => ctx.tiendas.filter(t => (t.activa || t.zona === 'Almacén') && !t.especial).sort((a, b) => a.corto.localeCompare(b.corto)), [ctx.tiendas]);
  // si viene de «Mover» en Alertas: abre el formulario con el IMEI y la tienda
  useEffect(() => {
    const m = sessionStorage.getItem(CLAVE_MOVER);
    if (!m) return;
    sessionStorage.removeItem(CLAVE_MOVER);
    try {
      const { imei, tienda } = JSON.parse(m) as { imei: string; tienda: string };
      setVista('vencer');
      setForm({ modo: 'nuevo', idEnvio: nuevoIdEnvio(), imei, desde: ctx.tiendas.find(t => t.erp.toUpperCase() === tienda.toUpperCase())?.erp ?? tienda, hacia: '', nota: '' });
    } catch { /* nada */ }
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const corto = (erp: string) => ctx.tiendas.find(t => t.erp.toUpperCase() === erp?.toUpperCase())?.corto ?? erp;

  const traslados = comoLista<TrasladoLuis>(qT.data, 'traslados').filter(t => origen === 'todos' || t.origen === origen);
  const [avisos, setAvisos] = useState(leerAvisosLuis);
  useEffect(() => { const f = () => setAvisos(leerAvisosLuis()); window.addEventListener('luis-avisos', f); return () => window.removeEventListener('luis-avisos', f); }, []);

  const hacer = async (f: () => Promise<unknown>, ok: string) => {
    setOcupado(true);
    try { await f(); aviso(ok, 'success'); await qc.invalidateQueries({ queryKey: ['luis'] }); return true; }
    catch (e) { aviso((e as Error).message, 'error'); return false; }
    finally { setOcupado(false); }
  };
  const guardar = async () => {
    if (!form) return;
    if (!imeiValido(form.imei)) return aviso('El IMEI tiene que tener 15 dígitos.', 'warning');
    if (!form.desde || !form.hacia) return aviso('Elige de dónde sale y a dónde va.', 'warning');
    if (form.desde === form.hacia) return aviso('Sale y llega a la misma tienda.', 'warning');
    const nota = form.nota.trim() || undefined;
    if (form.modo === 'nuevo') {
      let repetido = false;
      const ok = await hacer(async () => { const r = await api.luisNuevoTraslado({ imei: form.imei, desde: form.desde, hacia: form.hacia, nota, id_envio: form.idEnvio }); repetido = !!r?.repetido; },
        'Traslado puesto en la web de Luis');
      if (ok) { if (repetido) aviso('Ya estaba puesto: no se duplicó.', 'info'); setForm(null); }
    } else if (await hacer(() => api.luisCambiarTraslado(form.id, { desde: form.desde, hacia: form.hacia, nota: nota ?? '' }), 'Traslado cambiado')) setForm(null);
  };

  const sinConexion = (e: unknown, reintentar: () => void) => (
    <div role="alert" className="alert alert-warning"><Ico n="unlink" className="w-5 h-5" />
      <span><b>Sin conexión con Luis.</b> {(e as Error)?.message}</span><button className="btn btn-sm" onClick={reintentar}>Reintentar</button></div>);

  const selTienda = (v: string, on: (x: string) => void, etiqueta: string) => (
    <label className="flex flex-col"><span className="label-text text-xs mb-1">{etiqueta}</span>
      <select className="select select-sm w-56" value={v} onChange={e => on(e.target.value)}>
        <option value="">Elige…</option>{tiendas.map(t => <option key={t.id} value={t.erp}>{t.corto}</option>)}
        {v && !tiendas.some(t => t.erp.toUpperCase() === v.toUpperCase()) && <option value={v}>{v}</option>}
      </select></label>);

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3 flex-wrap">
        <div className="join">
          {([['traslados', 'Traslados'], ['vencer', 'Por vencer en tienda'], ['avisos', `Avisos${avisos.length ? ` (${avisos.length})` : ''}`]] as const).map(([k, t]) =>
            <button key={k} className={`btn btn-sm join-item ${vista === k ? 'btn-primary' : ''}`} onClick={() => setVista(k)}>{t}</button>)}
        </div>
        {vista === 'traslados' && <>
          <select className="select select-sm w-36" value={filtro} onChange={e => setFiltro(e.target.value as typeof filtro)} aria-label="Estado">
            <option value="pendiente">Pendientes</option><option value="hecho">Hechos</option><option value="cancelado">Cancelados</option><option value="todos">Todos</option></select>
          <select className="select select-sm w-40" value={origen} onChange={e => setOrigen(e.target.value as typeof origen)} aria-label="De quién">
            <option value="todos">De todos</option><option value="manual">Por IMEI</option><option value="jackson">Tus sugerencias</option><option value="redistribucion">Redistribución</option></select>
        </>}
        <span className="text-xs opacity-60">{estado.conectado ? `Conectado${estado.nombre ? ` como ${estado.nombre}` : ''}` : estado.error ?? 'Sin conexión con Luis'}</span>
        <div className="ml-auto flex gap-2">
          <button className="btn btn-sm btn-ghost border border-base-300" onClick={() => qc.invalidateQueries({ queryKey: ['luis'] })} aria-label="Actualizar"><Ico n="refresh" className="w-4 h-4" /></button>
          <button className="btn btn-sm btn-primary" onClick={() => setForm({ modo: 'nuevo', idEnvio: nuevoIdEnvio(), imei: '', desde: '', hacia: '', nota: '' })}><Ico n="plus" className="w-4 h-4" />Traslado por IMEI</button>
        </div>
      </div>

      {form && <div ref={refForm} className="rounded-box border border-primary/50 bg-base-100 p-4 scroll-mt-4">
        <div className="font-bold mb-3">{form.modo === 'nuevo' ? 'Nuevo traslado por IMEI' : 'Cambiar traslado'}</div>
        <div className="flex gap-3 flex-wrap items-end">
          <label className="flex flex-col"><span className="label-text text-xs mb-1">IMEI (15 dígitos)</span>
            <input className="input input-sm w-48 font-mono" inputMode="numeric" maxLength={15} value={form.imei} disabled={form.modo === 'cambiar'}
              onChange={e => setForm({ ...form, imei: e.target.value.replace(/\D/g, '') })} /></label>
          {selTienda(form.desde, x => setForm({ ...form, desde: x }), 'Sale de')}
          {selTienda(form.hacia, x => setForm({ ...form, hacia: x }), 'Va a')}
          <label className="flex flex-col flex-1 min-w-48"><span className="label-text text-xs mb-1">Nota (opcional)</span>
            <input className="input input-sm w-full" maxLength={300} value={form.nota} onChange={e => setForm({ ...form, nota: e.target.value })} /></label>
          <button className="btn btn-sm btn-primary" disabled={ocupado} onClick={guardar}>{ocupado ? <span className="loading loading-spinner loading-xs" /> : <Ico n="check" className="w-4 h-4" />}Guardar</button>
          <button className="btn btn-sm btn-ghost" onClick={() => setForm(null)}>Cancelar</button>
        </div>
      </div>}

      {vista === 'traslados' && (qT.isError ? sinConexion(qT.error, () => qT.refetch())
        : qT.isLoading ? <div className="p-6 text-center"><span className="loading loading-spinner" /></div>
        : !traslados.length ? <div className="rounded-box border border-base-300 p-10 text-center opacity-70">No hay traslados con este filtro.</div>
        : <div className="rounded-box border border-base-300 bg-base-100 overflow-x-auto">
          <table className="table table-sm">
            <thead><tr><th>De quién</th><th>Qué</th><th>Sale de → Va a</th><th>Estado</th><th></th></tr></thead>
            <tbody>{traslados.map(t => {
              const mio = t.origen === 'manual' && t.creado_por === 'jackson';
              return (
                <tr key={String(t.id)} className={t.choque ? 'bg-error/10' : ''}>
                  <td><span className={`badge badge-sm ${t.origen === 'jackson' ? 'badge-primary' : t.origen === 'manual' ? 'badge-ghost' : 'badge-outline'}`}>{ORIGEN[t.origen] ?? t.origen}</span>
                    <div className="text-xs opacity-60 mt-0.5">{t.quien ?? t.creado_por}{t.origen === 'redistribucion' ? (t.aprobada ? ' · aprobada' : ' · sugerida') : ''}</div></td>
                  <td><div className="font-medium">{t.modelo ?? t.codigo ?? '—'}</div>
                    <div className="text-xs opacity-70">{t.imei ? <span className="font-mono">{t.imei}</span> : <span title={t.imeis?.length ? t.imeis.join(', ') : 'cualquiera del modelo'}>{t.cantidad} {t.cantidad === 1 ? 'equipo' : 'equipos'}{t.imeis?.length ? ` · ${t.imeis.length} IMEI conocidos` : ''}</span>}
                      {t.nota ? ` · ${t.nota}` : ''}</div></td>
                  <td className="whitespace-nowrap">{corto(t.desde)} <span className="text-primary font-bold">→</span> {corto(t.hacia)}</td>
                  <td><span className={`badge badge-sm ${t.estado === 'hecho' ? 'badge-success' : t.estado === 'cancelado' ? 'badge-ghost' : 'badge-warning'}`}>{t.estado === 'hecho' ? '✔ hecho' : t.estado}</span>
                    {t.choque && <span className="badge badge-sm badge-error ml-1" title="Hay más de un traslado pendiente para este IMEI">choque</span>}
                    {t.estado === 'hecho' && (t.quien_hecho || t.hecho_por) && <div className="text-xs opacity-60 mt-0.5">{t.quien_hecho || t.hecho_por}{t.actualizado ? ` · ${fecha(t.actualizado)}` : ''}</div>}
                    {t.en_ruta === false && <div className="text-xs text-error mt-0.5">no va en la ruta</div>}</td>
                  <td className="text-right whitespace-nowrap">
                    {/* Hecho lo puede marcar cualquiera; cambiar y cancelar, solo quien lo puso */}
                    {t.estado === 'pendiente' && <button className="btn btn-ghost btn-xs" disabled={ocupado} onClick={() => hacer(() => api.luisHecho(t.id), 'Marcado como hecho')}><Ico n="check" className="w-3.5 h-3.5" />Hecho</button>}
                    {t.estado === 'hecho' && (t.hecho_por === 'jackson' || t.creado_por === 'jackson') &&
                      <button className="btn btn-ghost btn-xs" disabled={ocupado} onClick={() => hacer(async () => { await api.luisHecho(t.id, false); olvidarHecho(t); }, 'Ya no está hecho')}>Deshacer</button>}
                    {mio && t.estado === 'pendiente' && <>
                      <button className="btn btn-ghost btn-xs" disabled={ocupado} onClick={() => setForm({ modo: 'cambiar', id: t.id, imei: t.imei ?? '', desde: t.desde, hacia: t.hacia, nota: t.nota ?? '' })}><Ico n="pen" className="w-3.5 h-3.5" />Cambiar</button>
                      <button className="btn btn-ghost btn-xs text-error" disabled={ocupado} onClick={() => confirm('¿Cancelar este traslado?') && hacer(() => api.luisEstadoTraslado(t.id, 'cancelado'), 'Traslado cancelado')}><Ico n="x" className="w-3.5 h-3.5" />Cancelar</button>
                    </>}
                    {mio && t.estado === 'cancelado' && <button className="btn btn-ghost btn-xs" disabled={ocupado} onClick={() => hacer(() => api.luisEstadoTraslado(t.id, 'pendiente'), 'Vuelve a pendiente')}>Volver a pendiente</button>}
                    {!mio && t.estado === 'pendiente' && <div className="text-[11px] opacity-50">{t.origen === 'jackson' ? 'Se cambia con «Enviar a Luis»' : 'Solo Luis puede cambiarlo'}</div>}
                  </td>
                </tr>);
            })}</tbody>
          </table>
        </div>)}

      {vista === 'vencer' && (qV.isError ? sinConexion(qV.error, () => qV.refetch())
        : qV.isLoading ? <div className="p-6 text-center"><span className="loading loading-spinner" /></div>
        : <PorVencerLuis datos={qV.data} corto={corto} onMover={v => setForm({ modo: 'nuevo', idEnvio: nuevoIdEnvio(), imei: v.imei, desde: tiendas.find(t => t.erp.toUpperCase() === v.tienda.toUpperCase())?.erp ?? v.tienda, hacia: '', nota: '' })} />)}

      {vista === 'avisos' && (!avisos.length ? <div className="rounded-box border border-base-300 p-10 text-center opacity-70">Sin avisos de Luis todavía. Se revisan cada 45 segundos.</div>
        : <ul className="rounded-box border border-base-300 bg-base-100 divide-y divide-base-300">{avisos.map(a => (
          <li key={a.id} className={`px-4 py-2 text-sm flex gap-3 ${a.tipo === 'choque' ? 'bg-error/10' : ''}`}>
            <span className="text-xs opacity-60 w-32 shrink-0">{fecha(a.fecha)}</span>
            <span className="flex-1">{a.texto}{a.imei && <span className="font-mono text-xs opacity-60"> · {a.imei}</span>}</span>
            <span className="text-xs opacity-60">{a.quien}</span></li>))}</ul>)}
    </div>
  );
}
