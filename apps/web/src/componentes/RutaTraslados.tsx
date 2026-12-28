/* Traslados › Ruta: en qué orden pasar por las tiendas para recoger y dejar los equipos.
   Entra lo que tú pones: lo que compras (sale del almacén según el reparto) y lo que aceptaste en «Mover». Ninguna sugerencia.
   El orden lo calcula planearRuta (core/ruta.ts) con las distancias por carretera entre tiendas. */
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ItemRuta } from '@baldera/core/luis';
import { claveTraslado, fmt, fmtKm, fmtMin, type Traslado } from '@baldera/core/calculo';
import { NOMBRE_ZONA, planearRuta, zonaDeEncargo, type PlanRuta, type ZonaRuta } from '@baldera/core/ruta';
import { type Contexto, type Modulo, type Tienda } from '@baldera/core/tipos';
import { api } from '../api.ts';
import { useEstado } from '../estado.ts';
import type { PuntoRecorrido } from './MapaRuta.tsx';
import { Ico } from './ui.tsx';

// el mapa pesa más que toda la app: se descarga la primera vez que se ve un recorrido
const MapaRecorrido = lazy(() => import('./MapaRuta.tsx').then(m => ({ default: m.MapaRecorrido })));

/** Algo que se lleva en la ruta (de cualquiera de los tres módulos): un traslado entre tiendas, una entrega del pedido
 *  (del almacén a una tienda) o un equipo por vencer que se devuelve a una oficina de Claro (dev: uno por IMEI). */
export type Mov = { m: Traslado; modulo: Modulo; nombre: string; pedido?: boolean; dev?: { imei: string } };
const nombreDeMov = (x: Mov) => x.dev ? `${x.nombre} · IMEI ${x.dev.imei}` : x.nombre;
const ETIQ_MODULO: Record<Modulo, string> = { claro: 'Claro', ep: 'Propios', acc: 'Accesorios' };
export type Ajustes = { salida: string; espera: number; volver: boolean };
const ORDEN_ZONAS: ZonaRuta[] = ['Norte', 'Metro', 'Entre'];
/** Ver la ruta de un solo apartado (módulo) o de todos juntos. */
type Apartado = 'todos' | Modulo;
const APARTADOS: { k: Apartado; t: string }[] = [{ k: 'todos', t: 'Todos' }, { k: 'claro', t: 'Claro' }, { k: 'ep', t: 'Equipos propios' }, { k: 'acc', t: 'Accesorios' }];
const NOMBRE_APARTADO: Record<Apartado, string> = { todos: 'Claro, Equipos propios y Accesorios', claro: 'Claro', ep: 'Equipos propios', acc: 'Accesorios' };

function leerAjustes(): Ajustes {
  const base: Ajustes = { salida: '09:00', espera: 10, volver: true };
  try { const { salida, espera, volver } = { ...base, ...JSON.parse(localStorage.getItem('ruta-ajustes-2') || '{}') }; return { salida, espera, volver }; } catch { return base; }
}

export const claveMov = (T: Tienda[], x: Mov) => x.dev ? `d|${x.dev.imei}` : `${x.modulo}|${x.pedido ? 'p|' : ''}${claveTraslado(x.m.codigo, T[x.m.de].id, T[x.m.a].id)}`;

/** Lo que entra en la ruta, de los tres módulos (lo arma el servidor; es lo mismo que va a Luis). */
export function movsDeRuta(ctx: Contexto, items: ItemRuta[]): Mov[] {
  return items.flatMap(i => {
    const de = ctx.tiendas.findIndex(t => t.id === i.de), a = ctx.tiendas.findIndex(t => t.id === i.a);
    if (de < 0 || a < 0 || !(i.cantidad > 0)) return [];
    const r = ctx.ruta(de, a);
    return [{ modulo: i.modulo, nombre: i.nombre, pedido: i.tipo === 'pedido', ...(i.tipo === 'devolucion' && i.imei ? { dev: { imei: i.imei } } : {}),
      m: { codigo: i.codigo, color: i.color, hex: i.hex, de, a, q: i.cantidad, sugerido: i.cantidad, km: r.km, min: r.min, real: r.real,
        motivo: i.tipo === 'pedido' ? 'Pedido' : i.tipo === 'devolucion' ? 'Devolver a Claro' : i.nota ?? '', destino: 'ok' } } satisfies Mov];
  });
}

const reloj = (m: number) => { const r = Math.round(m); return `${Math.floor(r / 60) % 24}:${String(r % 60).padStart(2, '0')}`; };
const aMinutos = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return (h || 0) * 60 + (m || 0); };

/** Lo que se hace en una parada, ya con horas y lo que va en el carro. */
interface PasoHoja { n: number; tienda: number; llega: number; min: number; km: number; real: boolean; extra: boolean; deja: Mov[]; recoge: Mov[]; carro: number }

/** Botón «Enviar a Luis» de la ruta (solo si la web de Luis está configurada). */
export interface EnvioLuisRuta { enviar: () => void; enviando: boolean; conectado: boolean; error: string | null; total: number; ultimo: { ok: boolean; cuando: string; filas: number; mensaje?: string | null; automatico?: boolean } | null;
  /** el servidor la manda sola cuando cambia */
  auto?: { activo: boolean; error: string | null; esperando: boolean };
  /** desde otra PC sin llave: le llega a Luis por el Enlace para Luis */
  soloEnlace?: boolean; enlaceLeido?: { cuando: string; traslados: number } | null }

/** La Ruta junta los tres módulos (Claro, Equipos propios y Accesorios). hecho: traslados que Luis ya marcó hechos (no van). */
export function RutaTraslados({ hecho, luis }: { hecho?: (m: Traslado) => boolean; luis?: EnvioLuisRuta }) {
  const { modulo, ctx } = useEstado();
  const T = ctx.tiendas;
  const clave = (x: Mov) => claveMov(T, x);
  const almacen = T.findIndex(t => t.zona === 'Almacén');

  const [aj, setAj] = useState<Ajustes>(leerAjustes);
  useEffect(() => { localStorage.setItem('ruta-ajustes-2', JSON.stringify(aj)); }, [aj]);
  const [zonaSel, setZona] = useState<ZonaRuta>('Norte');
  const [inicios, setInicios] = useState<Partial<Record<ZonaRuta, number | null>>>({});
  const [extras, setExtras] = useState<Partial<Record<ZonaRuta, number[]>>>({});
  const [bajando, setBajando] = useState(false);
  const [apartadoSel, setApartado] = useState<Apartado>(() => (localStorage.getItem('ruta-apartado') as Apartado | null) ?? 'todos');
  useEffect(() => { localStorage.setItem('ruta-apartado', apartadoSel); }, [apartadoSel]);

  // todo lo de los tres módulos: lo aceptado, lo que compras y lo que devuelves a Claro (lo mismo que va a Luis)
  const qRuta = useQuery({ queryKey: ['ruta', ctx.cob], queryFn: () => api.ruta(ctx.cob) });
  const todos = useMemo(() => movsDeRuta(ctx, qRuta.data ?? []).filter(x => x.pedido || x.dev || !hecho?.(x.m)), [ctx, qRuta.data, hecho]);

  // por apartado: cuántos hay de cada uno (en todas las zonas); uno sin nada no se puede elegir
  const cuantosApartado = (a: Apartado) => a === 'todos' ? todos.length : todos.filter(x => x.modulo === a).length;
  const apartado: Apartado = cuantosApartado(apartadoSel) > 0 ? apartadoSel : 'todos';
  const vistos = apartado === 'todos' ? todos : todos.filter(x => x.modulo === apartado);

  const porZona = new Map<ZonaRuta, Mov[]>();
  for (const x of vistos) { const z = zonaDeEncargo(T, x.m); porZona.set(z, [...(porZona.get(z) ?? []), x]); }
  const zonas = ORDEN_ZONAS.filter(z => porZona.has(z) || (extras[z]?.length ?? 0) > 0);
  const zona = zonas.includes(zonaSel) ? zonaSel : zonas[0] ?? 'Norte';
  const deZona = porZona.get(zona) ?? [];
  const incluidos = deZona;

  const inicio: number | null = zona in inicios ? inicios[zona] ?? null : zona !== 'Metro' && almacen >= 0 ? almacen : null;
  const volver = aj.volver && inicio != null;
  const extrasZona = extras[zona] ?? [];

  const plan: PlanRuta = useMemo(() => planearRuta(incluidos.map(x => x.m), ctx.ruta, { inicio, volver, extras: extrasZona }),
    [incluidos.map(clave).join(';'), inicio, volver, extrasZona.join(','), ctx.ruta]);   // eslint-disable-line react-hooks/exhaustive-deps
  const [sel, setSel] = useState<number | null>(null);   // parada que se está mirando en el mapa
  useEffect(() => { setSel(null); }, [plan]);

  // hoja de ruta con horas
  const salida = aMinutos(aj.salida), espera = Math.max(0, aj.espera || 0);
  const pasos: PasoHoja[] = [];
  let reloj0 = salida, carro = 0;
  plan.paradas.forEach((p, k) => {
    reloj0 += p.min;
    const deja = p.deja.map(i => incluidos[i]), recoge = p.recoge.map(i => incluidos[i]);
    carro += recoge.reduce((s, x) => s + x.m.q, 0) - deja.reduce((s, x) => s + x.m.q, 0);
    pasos.push({ n: k + 1, tienda: p.tienda, llega: reloj0, min: p.min, km: p.km, real: p.real, extra: p.extra, deja, recoge, carro });
    reloj0 += espera;
  });
  const fin = plan.vuelta ? reloj0 + plan.vuelta.min : reloj0 - (pasos.length ? espera : 0);
  const maxCarro = Math.max(1, ...pasos.map(p => p.carro));
  const unidades = incluidos.reduce((s, x) => s + x.m.q, 0);
  const ahorro = { min: plan.unoPorUno.min - plan.min, km: plan.unoPorUno.km - plan.km };
  const aproximados = plan.paradas.some(p => !p.real) || (plan.vuelta && !plan.vuelta.real);


  const nombreMov = nombreDeMov;
  const deDonde = (x: Mov) => x.pedido ? 'del pedido' : 'de ' + T[x.m.de].corto + (x.dev ? ' · devolución a Claro' : '');
  const paraDonde = (x: Mov) => (x.pedido ? 'del pedido, ' : '') + 'para ' + T[x.m.a].corto + (x.dev ? ' · devolver a Claro (por vencer)' : '');
  const cuenta = (xs: Mov[]) => { const e = xs.filter(x => x.pedido).length, d = xs.filter(x => x.dev).length, t = xs.length - e - d;
    return [t ? `${t} traslado${t === 1 ? '' : 's'}` : '', e ? `${e} entrega${e === 1 ? '' : 's'} del pedido` : '', d ? `${d} a devolver a Claro` : ''].filter(Boolean).join(' · ') || 'nada'; };
  const opcionesSalida = T.map((t, i) => ({ t, i })).filter(({ t }) => t.lat != null && !t.especial)
    .sort((a, b) => (a.t.zona === 'Almacén' ? -1 : 0) - (b.t.zona === 'Almacén' ? -1 : 0) || a.t.corto.localeCompare(b.t.corto));
  const tiendasExtra = opcionesSalida.filter(({ i }) => i !== inicio && !extrasZona.includes(i) && (zona === 'Entre' || (T[i].zona === 'Metro') === (zona === 'Metro')));

  // recorrido para el mapa y Google Maps: salida, paradas y vuelta
  const puntosMapa: PuntoRecorrido[] = [
    ...(inicio != null && pasos[0]?.tienda !== inicio ? [{ tienda: inicio, etiqueta: 'A', paso: null }] : []),
    ...pasos.map(p => ({ tienda: p.tienda, etiqueta: p.n === 1 && p.tienda === inicio ? 'A · 1' : String(p.n), paso: p.n })),
    ...(plan.vuelta && inicio != null && pasos[pasos.length - 1]?.tienda !== inicio ? [{ tienda: inicio, etiqueta: 'A', paso: null }] : []),
  ];
  const recorrido = puntosMapa.map(p => p.tienda);
  const pasoSel = sel == null ? null : pasos.find(p => p.n === sel) ?? null;
  const elegir = (n: number | null, desplazar = false) => {
    setSel(n);
    if (desplazar && n != null) document.getElementById(`parada-${n}`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };
  const enlacesMaps = useMemo(() => enlacesGoogleMaps(recorrido.map(i => T[i])), [recorrido.join(',')]);   // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- salidas: Excel e impresión ---------- */
  const encabezado = ['Parada', 'Tienda', 'Llega', 'Min. desde la anterior', 'Km', 'Qué hacer', 'Cant.', 'Módulo', 'Modelo y color', 'De / para'];
  const filasHoja = (): (string | number)[][] => {
    const f: (string | number)[][] = [];
    if (inicio != null && pasos[0]?.tienda !== inicio) f.push(['Salida', T[inicio].erp, reloj(salida), '', '', 'Sale', '', '', '', '']);
    for (const p of pasos) {
      const cab = [p.n, T[p.tienda].erp, reloj(p.llega), Math.round(p.min), +p.km.toFixed(1)];
      const acciones: (string | number)[][] = [
        ...p.deja.map(x => ['Dejar', x.m.q, ETIQ_MODULO[x.modulo], nombreMov(x), deDonde(x)]),
        ...p.recoge.map(x => ['Recoger', x.m.q, ETIQ_MODULO[x.modulo], nombreMov(x), paraDonde(x)]),
      ];
      if (!acciones.length) acciones.push(['Parada extra', '', '', '', '']);
      acciones.forEach((a, k) => f.push([...(k ? ['', '', '', '', ''] : cab), ...a]));
    }
    if (plan.vuelta && inicio != null && pasos[pasos.length - 1]?.tienda !== inicio) f.push(['Fin', T[inicio].erp, reloj(fin), Math.round(plan.vuelta.min), +plan.vuelta.km.toFixed(1), 'Llega', '', '', '', '']);
    return f;
  };
  const tituloHoja = `${NOMBRE_ZONA[zona]} · ${NOMBRE_APARTADO[apartado]} · ${new Date().toLocaleDateString('es-DO')} · ${pasos.length} paradas · ${fmtMin(plan.min)} manejando (${fmtKm(plan.km)})`;
  const bajarExcel = async () => {
    setBajando(true);
    try {
      const blob = await api.rutaExcel(modulo, tituloHoja, encabezado, filasHoja());
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
      a.download = `Ruta_${NOMBRE_ZONA[zona].replace(/\s+/g, '_')}${apartado === 'todos' ? '' : '_' + NOMBRE_APARTADO[apartado].replace(/\s+/g, '_')}_${new Date().toISOString().slice(0, 10)}.xlsx`; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } finally { setBajando(false); }
  };

  if (!zonas.length) return (
    <div className="space-y-3">
      <div className="rounded-box border border-base-300 p-10 text-center opacity-70">
        Todavía no hay nada que llevar. En la ruta entra, de Claro, Equipos propios y Accesorios: lo que compras (con su reparto a las tiendas), lo que aceptas en «Mover» y los equipos por vencer que mandas a devolver a Claro.</div>
      {luis && luis.total > 0 && <BotonLuis luis={luis} />}
    </div>);

  return (
    <div className="space-y-4">
      <div className="flex gap-3 flex-wrap items-center">
        <span className="text-xs font-semibold opacity-80">Apartado</span>
        <div className="join" role="group" aria-label="Ver la ruta de un apartado">
          {APARTADOS.map(({ k, t }) => {
            const n = cuantosApartado(k);
            return (
              <button key={k} className={`btn btn-sm join-item ${k === apartado ? 'btn-primary' : ''}`} disabled={!n} aria-pressed={k === apartado}
                title={n ? undefined : `No hay nada de ${t} en la ruta`} onClick={() => setApartado(k)}>
                {t}<span className="opacity-70 font-normal">{n}</span></button>);
          })}
        </div>
        {apartado !== 'todos' && <span className="text-xs opacity-60">Solo se ve {NOMBRE_APARTADO[apartado]}. A Luis le llega siempre todo junto.</span>}
      </div>

      {zonas.length > 1 && (
        <div className="flex gap-2 flex-wrap items-center">
          {zonas.map(z => {
            const xs = porZona.get(z) ?? [];
            return (
              <button key={z} className={`rounded-box border px-4 py-2 text-left cursor-pointer transition-colors ${z === zona ? 'border-primary ring-1 ring-primary bg-base-100' : 'border-base-300 bg-base-200/60 hover:border-base-content/30'}`} onClick={() => setZona(z)}>
                <div className="font-bold text-sm">{NOMBRE_ZONA[z]}</div>
                <div className="text-xs opacity-60">{cuenta(xs)} · {fmt(xs.reduce((s, x) => s + x.m.q, 0))} equipos</div>
              </button>);
          })}
          <span className="text-xs opacity-60 max-w-xs">Van en rutas separadas porque entre Santo Domingo y el Norte hay más de 2 h de camino. Lo del almacén a Santo Domingo va en «Entre zonas».</span>
        </div>
      )}

      <div className="flex gap-4 flex-wrap items-end">
        <label className="flex flex-col gap-1 text-xs font-semibold opacity-80">Sale de
          <select className="select select-sm w-52" value={inicio ?? ''} onChange={e => setInicios({ ...inicios, [zona]: e.target.value === '' ? null : Number(e.target.value) })}>
            <option value="">La primera parada</option>
            {opcionesSalida.map(({ t, i }) => <option key={i} value={i}>{t.corto}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold opacity-80" title="Pasar por una tienda aunque no se mueva nada">Parada extra
          <select className="select select-sm w-48" value="" onChange={e => { if (e.target.value !== '') setExtras({ ...extras, [zona]: [...extrasZona, Number(e.target.value)] }); }}>
            <option value="">+ Agregar tienda…</option>
            {tiendasExtra.map(({ t, i }) => <option key={i} value={i}>{t.corto}</option>)}
          </select>
        </label>
        {extrasZona.map(i => (
          <span key={i} className="badge badge-outline gap-1 self-end mb-1.5">Pasar por {T[i].corto}
            <button aria-label={`Quitar ${T[i].corto}`} onClick={() => setExtras({ ...extras, [zona]: extrasZona.filter(j => j !== i) })}><Ico n="x" className="w-3 h-3" /></button></span>))}
        {inicio != null && (
          <div className="flex flex-col gap-1 text-xs font-semibold opacity-80">Al final
            <div className="join">
              <button className={`btn btn-sm join-item ${aj.volver ? 'btn-primary' : ''}`} onClick={() => setAj({ ...aj, volver: true })}>Vuelve a {T[inicio].corto}</button>
              <button className={`btn btn-sm join-item ${!aj.volver ? 'btn-primary' : ''}`} onClick={() => setAj({ ...aj, volver: false })}>Termina en la última tienda</button>
            </div>
          </div>
        )}
      </div>

      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi t="Paradas" v={String(pasos.length)} s={`${cuenta(incluidos)} · ${fmt(unidades)} equipos`} />
        <Kpi t="Manejando" v={fmtMin(plan.min)} s={`${fmtKm(plan.km)} · sin tráfico${aproximados ? ' · algún tramo aproximado' : ''}`} />
        <Kpi t="Con las paradas" v={fmtMin(fin - salida)} s={`de ${reloj(salida)} a ${reloj(fin)}`} />
        {ahorro.min >= 1
          ? <Kpi t="Te ahorras" v={fmtMin(ahorro.min)} s={`${fmtKm(Math.max(0, ahorro.km))} menos que ir de uno en uno`} ok />
          : <Kpi t="Te ahorras" v="—" s="Con estos traslados no hay un orden más corto" />}
      </section>

      {luis && <EstadoEnvioLuis luis={luis} />}

      <div className="grid lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] gap-5">
        {/* ===== hoja de ruta ===== */}
        <div>
          <h3 className="font-bold mb-2">Hoja de ruta <span className="text-xs font-normal opacity-60">en este orden{!plan.exacta && ' · son muchas tiendas: es un orden muy bueno, puede no ser el mejor'}</span></h3>
          {!pasos.length ? <div className="rounded-box border border-base-300 p-8 text-center opacity-70">No hay paradas en esta zona.</div> : (
            <ol>
              {inicio != null && pasos[0]?.tienda !== inicio && <Paso num="A" base nombre={T[inicio].corto} hora={<>sale {reloj(salida)}</>}><div className="text-sm opacity-60">Salida</div></Paso>}
              {pasos.map(p => (
                <li key={p.n} id={`parada-${p.n}`} className="scroll-mt-4">
                  {(p.n > 1 || (inicio != null && p.tienda !== inicio)) && <TramoRuta min={p.min} km={p.km} real={p.real} />}
                  <Paso num={String(p.n)} nombre={T[p.tienda].corto} activa={sel === p.n} onClick={() => elegir(sel === p.n ? null : p.n)}
                    hora={p.n === 1 && p.tienda === inicio ? <>sale {reloj(salida)}</> : <>{reloj(p.llega)} <span className="text-xs font-normal opacity-60">llega</span></>}>
                    {p.deja.map((x, k) => <Accion key={'d' + k} tipo="deja" x={x} otra={deDonde(x)} />)}
                    {p.recoge.filter(x => !x.pedido).map((x, k) => <Accion key={'r' + k} tipo="recoge" x={x} otra={paraDonde(x)} />)}
                    <RecogePedido xs={p.recoge.filter(x => x.pedido)} T={T} />
                    {p.extra && !p.deja.length && !p.recoge.length && <div className="text-sm opacity-60 mt-1">Parada extra: no se mueve nada aquí.</div>}
                    {(p.deja.length > 0 || p.recoge.length > 0) && (
                      <div className="mt-2 pt-2 border-t border-dashed border-base-300 flex items-center gap-2 text-xs opacity-80">
                        En el carro: <b className="num">{p.carro} {p.carro === 1 ? 'equipo' : 'equipos'}</b>
                        <span className="flex-1 max-w-40 h-1.5 rounded bg-base-300 overflow-hidden"><i className="block h-full bg-info" style={{ width: `${p.carro / maxCarro * 100}%` }} /></span>
                      </div>)}
                  </Paso>
                </li>))}
              {plan.vuelta && inicio != null && pasos[pasos.length - 1]?.tienda !== inicio && (
                <li>
                  <TramoRuta min={plan.vuelta.min} km={plan.vuelta.km} real={plan.vuelta.real} />
                  <Paso num="A" base nombre={T[inicio].corto} hora={<>{reloj(fin)} <span className="text-xs font-normal opacity-60">llega</span></>}><div className="text-sm opacity-60">Fin de la ruta · el carro vuelve vacío</div></Paso>
                </li>)}
            </ol>)}
        </div>

        {/* ===== lado derecho: el mapa se queda a la vista mientras bajas por la hoja ===== */}
        <div>
          <div className="lg:sticky lg:top-4 space-y-2">
          {pasos.length > 0 && (
            <div className="flex items-center gap-2 rounded-box border border-base-300 bg-base-100 px-2 py-1.5">
              <button className="btn btn-sm btn-ghost btn-square" aria-label="Parada anterior" disabled={sel == null || sel <= 1} onClick={() => elegir(sel! - 1, true)}>‹</button>
              <div className="flex-1 min-w-0 text-sm text-center leading-tight">
                {pasoSel ? <>
                  <div className="font-bold truncate">Parada {pasoSel.n} de {pasos.length} · {T[pasoSel.tienda].corto}</div>
                  <div className="text-xs opacity-70 truncate">{pasoSel.n === 1 && pasoSel.tienda === inicio ? `sale ${reloj(salida)}` : `llega ${reloj(pasoSel.llega)} · ${fmtMin(pasoSel.min)} desde ${T[(pasoSel.n > 1 ? pasos[pasoSel.n - 2].tienda : inicio) ?? pasoSel.tienda].corto}`}
                    {' · '}{[pasoSel.deja.length ? `deja ${pasoSel.deja.reduce((a, x) => a + x.m.q, 0)}` : '', pasoSel.recoge.length ? `recoge ${pasoSel.recoge.reduce((a, x) => a + x.m.q, 0)}` : ''].filter(Boolean).join(', ') || 'parada extra'}</div>
                </> : <><div className="font-bold">Toda la ruta</div><div className="text-xs opacity-70">{pasos.length} paradas · usa › para seguirla parada por parada</div></>}
              </div>
              <button className="btn btn-sm btn-ghost btn-square" aria-label="Parada siguiente" disabled={sel != null && sel >= pasos.length} onClick={() => elegir(sel == null ? 1 : sel + 1, true)}>›</button>
              {sel != null && <button className="btn btn-xs btn-ghost" onClick={() => elegir(null)}>Ver toda</button>}
            </div>)}
          {recorrido.length > 0 && <Suspense fallback={<div className="h-[26rem] rounded-box border border-base-300 grid place-items-center"><span className="loading loading-spinner" /></div>}>
            <MapaRecorrido puntos={puntosMapa} sel={sel} onSel={n => elegir(n, true)} /></Suspense>}
          {recorrido.length > 0 && (
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs opacity-70 px-1">
              <span className="flex items-center gap-1.5"><span className="w-5 h-5 rounded-full border-2 border-base-content bg-base-100 grid place-items-center text-[10px] font-bold">A</span>salida / llegada</span>
              <span className="flex items-center gap-1.5"><span className="w-5 h-5 rounded-full bg-primary text-primary-content grid place-items-center text-[10px] font-bold">3</span>orden de la parada</span>
              <span className="flex items-center gap-1.5"><span className="w-5 h-1 rounded bg-primary" />›› sentido del camino</span>
              <span className="flex items-center gap-1.5"><span className="w-5 border-t-2 border-dashed border-primary" />aproximado</span>
              <span>Ctrl + rueda para acercar</span>
            </div>)}
          <div className="flex gap-2 flex-wrap items-start">
            {luis && <BotonLuis luis={luis} />}
            <button className="btn btn-sm btn-ghost border border-base-300" disabled={!pasos.length || bajando} onClick={bajarExcel}><Ico n="download" className="w-4 h-4" />Excel</button>
            {pasos.length > 0 && enlacesMaps.map((u, k) => (
              <a key={k} className="btn btn-sm btn-ghost border border-base-300" href={u} target="_blank" rel="noopener noreferrer" title="Abre la ruta en Google Maps (le pasa las ubicaciones de las tiendas)">
                <Ico n="globe" className="w-4 h-4" />Google Maps{enlacesMaps.length > 1 ? ` ${k + 1}/${enlacesMaps.length}` : ''}</a>))}
          </div>
          </div>
        </div>
      </div>
    </div>
  );
}

const horaCorta = (iso: string) => new Date(iso).toLocaleString('es-DO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** Arriba de la Ruta: si se le manda sola a Luis y cuándo fue la última vez. */
export function EstadoEnvioLuis({ luis }: { luis: EnvioLuisRuta }) {
  const a = luis.auto, u = luis.ultimo;
  if (luis.soloEnlace) {
    const l = luis.enlaceLeido;
    return (
      <div className={`flex items-center gap-2 text-xs rounded-box border px-3 py-2 ${l ? 'border-success/40 bg-success/10' : 'border-warning/50 bg-warning/10'}`}>
        <Ico n={l ? 'check' : 'link'} className={`w-4 h-4 ${l ? 'text-success' : 'text-warning'}`} />
        <span><b>Le llega a Luis por el Enlace para Luis</b> (su web lo lee cada 2 minutos). {l
          ? `Luis lo leyó ${horaCorta(l.cuando)} · ${l.traslados} traslados.`
          : 'Luis todavía no lo ha leído: pásale el enlace (Ajustes › Enlace para Luis).'}</span>
      </div>);
  }
  if (!a?.activo) return null;
  const mal = !luis.conectado || !!a.error;
  return (
    <div className={`flex items-center gap-2 text-xs rounded-box border px-3 py-2 ${mal ? 'border-warning/50 bg-warning/10' : 'border-success/40 bg-success/10'}`}>
      {a.esperando ? <span className="loading loading-spinner loading-xs" /> : <Ico n={mal ? 'alert' : 'check'} className={`w-4 h-4 ${mal ? 'text-warning' : 'text-success'}`} />}
      <span><b>Se envía sola a Luis</b> cada vez que cambia (por la API). {a.esperando ? 'Enviando los últimos cambios…'
        : !luis.conectado ? `Sin conexión con Luis: se mandará cuando vuelva${luis.error ? ` (${luis.error})` : ''}.`
        : a.error ? `El último intento falló: ${a.error} Se vuelve a intentar en unos minutos.`
        : u?.ok ? `Luis la tiene al día: ${horaCorta(u.cuando)} · ${u.filas} traslados.` : 'Todavía no se ha enviado.'}</span>
    </div>);
}

/** «Enviar a Luis»: manda todo lo aceptado (todos los módulos). */
export function BotonLuis({ luis }: { luis: EnvioLuisRuta }) {
  return (
    <div className="flex flex-col">
      <button className="btn btn-sm btn-success" disabled={luis.enviando || !luis.conectado} onClick={luis.enviar}
        title={luis.conectado ? 'Manda a la web de Luis lo mismo que ves en la Ruta, de todos los módulos: lo que compras (del almacén a cada tienda), lo que aceptaste en «Mover» y los equipos que devuelves a Claro. Reemplaza lo que le enviaste antes.' : `Sin conexión con la web de Luis${luis.error ? ': ' + luis.error : ''}`}>
        {luis.enviando ? <span className="loading loading-spinner loading-xs" /> : <Ico n="upload" className="w-4 h-4" />}{luis.auto?.activo ? 'Enviar ahora' : 'Enviar a Luis'}</button>
      <span className={`text-[11px] mt-0.5 ${luis.soloEnlace ? 'opacity-60' : !luis.conectado || (luis.ultimo && !luis.ultimo.ok) ? 'text-error' : 'opacity-60'}`} title={luis.ultimo?.mensaje || undefined}>
        {luis.soloEnlace ? 'Va por el Enlace para Luis' : !luis.conectado ? 'Sin conexión con Luis'
          : !luis.ultimo ? (luis.auto?.activo ? 'Se envía sola · aún no enviada' : 'Todo lo aceptado · aún no enviado')
          : luis.ultimo.ok ? `${luis.ultimo.automatico ? 'Enviada sola' : 'Enviado'} ${horaCorta(luis.ultimo.cuando)} · ${luis.ultimo.filas} traslados` : 'El último envío falló'}</span>
    </div>);
}

function Kpi({ t, v, s, ok = false }: { t: string; v: string; s: string; ok?: boolean }) {
  return (
    <div className={`rounded-box p-4 border ${ok ? 'border-success/40 bg-success/5' : 'bg-base-200/60 border-base-300'}`}>
      <div className="text-[11px] uppercase tracking-wider font-semibold opacity-60">{t}</div>
      <div className={`text-3xl font-extrabold num ${ok ? 'text-success' : ''}`}>{v}</div>
      <div className="text-xs opacity-60">{s}</div>
    </div>);
}

function Paso({ num, base = false, nombre, hora, activa = false, onClick, children }: { num: string; base?: boolean; nombre: string; hora: React.ReactNode; activa?: boolean; onClick?: () => void; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[2.25rem_minmax(0,1fr)] gap-3 items-start">
      {(() => { const cls = `w-8 h-8 rounded-full grid place-items-center font-extrabold text-sm mt-2 ${base ? 'border-2 border-base-content/60 bg-base-200' : 'bg-primary text-primary-content'} ${activa ? 'ring-4 ring-primary/40' : ''}`;
        return onClick ? <button className={cls + ' cursor-pointer'} aria-label={`Ver la parada ${num} (${nombre}) en el mapa`} aria-pressed={activa} onClick={onClick}>{num}</button> : <span className={cls}>{num}</span>; })()}
      <div className={`rounded-box border bg-base-100 px-4 py-2.5 transition-colors ${activa ? 'border-primary ring-1 ring-primary' : 'border-base-300'} ${onClick ? 'cursor-pointer hover:border-base-content/30' : ''}`}
        onClick={e => { if (onClick && !(e.target as HTMLElement).closest('button, a, input, summary')) onClick(); }}>
        <div className="flex items-baseline gap-3 flex-wrap"><span className="font-bold">{nombre}</span>{activa && <span className="badge badge-xs badge-primary">en el mapa</span>}
          <span className="ml-auto font-bold num">{hora}</span></div>
        {children}
      </div>
    </div>);
}

/** En el almacén lo del pedido puede ser mucho: va en una sola línea que se abre para ver el detalle. */
function RecogePedido({ xs, T }: { xs: Mov[]; T: Tienda[] }) {
  if (!xs.length) return null;
  const q = xs.reduce((s, x) => s + x.m.q, 0), tiendas = new Set(xs.map(x => x.m.a)).size;
  return (
    <details className="mt-1.5 text-sm group">
      <summary className="flex items-center gap-2 cursor-pointer list-none">
        <span className="badge badge-sm font-bold w-20 justify-center bg-warning/15 text-warning border-0">↑ Recoge</span>
        <b className="num text-base">{q}</b><span>equipos del pedido para {tiendas} tienda{tiendas === 1 ? '' : 's'}</span>
        <span className="text-xs opacity-60 group-open:hidden">ver detalle ▾</span><span className="text-xs opacity-60 hidden group-open:inline">ocultar ▴</span>
      </summary>
      <ul className="mt-1 ml-[5.5rem] space-y-0.5">{xs.map((x, k) => (
        <li key={k} className="flex items-center gap-2 text-xs"><b className="num">{x.m.q}</b><span className="swatch" style={{ background: x.m.hex }} /><EtiquetaModulo x={x} />{x.nombre}<span className="opacity-60">para {T[x.m.a].corto}</span></li>))}</ul>
    </details>);
}

/** De qué módulo es lo que se lleva (la ruta junta los tres). */
function EtiquetaModulo({ x }: { x: Mov }) {
  if (x.dev) return <span className="badge badge-xs badge-warning" title="Equipo por vencer: se devuelve a una oficina de Claro">Devolver a Claro</span>;
  return <span className={`badge badge-xs border-0 ${x.modulo === 'claro' ? 'bg-error/15 text-error' : x.modulo === 'ep' ? 'bg-info/15 text-info' : 'bg-secondary/15 text-secondary'}`}>{ETIQ_MODULO[x.modulo]}</span>;
}

function TramoRuta({ min, km, real }: { min: number; km: number; real: boolean }) {
  return (
    <div className="grid grid-cols-[2.25rem_minmax(0,1fr)] gap-3">
      <span className="justify-self-center w-0.5 h-7 bg-[repeating-linear-gradient(var(--color-base-300)_0_5px,transparent_5px_9px)]" />
      <span className="text-xs opacity-70 self-center"><b className="num">{fmtMin(min)}</b> · {fmtKm(km)}{!real && ' · aprox.'}{min >= 40 && <span className="text-warning font-semibold"> · tramo largo</span>}</span>
    </div>);
}

function Accion({ tipo, x, otra }: { tipo: 'recoge' | 'deja'; x: Mov; otra: string }) {
  return (
    <div className="flex items-center gap-2 mt-1.5 text-sm flex-wrap">
      <span className={`badge badge-sm font-bold w-20 justify-center ${tipo === 'recoge' ? 'bg-warning/15 text-warning border-0' : 'bg-success/15 text-success border-0'}`}>{tipo === 'recoge' ? '↑ Recoge' : '↓ Deja'}</span>
      <b className="num text-base">{x.m.q}</b>{!x.dev && <span className="swatch" style={{ background: x.m.hex }} title={x.m.color} />}
      <EtiquetaModulo x={x} />
      <span>{nombreDeMov(x)}</span><span className="text-xs opacity-60">{otra}</span>
    </div>);
}

/** Enlaces de Google Maps con la ruta en orden. Google admite pocas paradas por enlace: si son muchas, va en tramos. */
function enlacesGoogleMaps(ts: Tienda[]): string[] {
  const p = ts.filter(t => t?.lat != null && t.lng != null).map(t => `${t.lat},${t.lng}`)
    .filter((x, k, a) => k === 0 || x !== a[k - 1]);
  if (p.length < 2) return [];
  const POR = 10, out: string[] = [];   // origen + 8 intermedias + destino
  for (let i = 0; i < p.length - 1; i += POR - 1) {
    const t = p.slice(i, i + POR);
    const u = new URL('https://www.google.com/maps/dir/');
    u.searchParams.set('api', '1'); u.searchParams.set('origin', t[0]); u.searchParams.set('destination', t[t.length - 1]);
    if (t.length > 2) u.searchParams.set('waypoints', t.slice(1, -1).join('|'));
    u.searchParams.set('travelmode', 'driving');
    out.push(u.toString());
  }
  return out;
}
