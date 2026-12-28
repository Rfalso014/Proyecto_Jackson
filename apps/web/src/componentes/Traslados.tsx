import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { claveAceptado, claveLuis, movsAceptados, type TrasladoAceptado } from '@baldera/core/luis';
import { fmt, fmtKm, fmtMin, MOTIVO_ELEGIDO, nombreTraslado, todosLosTraslados, type Traslado } from '@baldera/core/calculo';
import { titulo } from '@baldera/core/colores';
import { MODULOS, type Modelo } from '@baldera/core/tipos';
import { api } from '../api.ts';
import { textoModelo, useEstado } from '../estado.ts';
import { Cabecera } from './Resumen.tsx';
import { BotonLuis, EstadoEnvioLuis, RutaTraslados } from './RutaTraslados.tsx';
import { SinDestino, useSinDestino } from './SinDestino.tsx';
import { useHechosLuis } from './TrasladosLuis.tsx';
import { ChipEstado, CodigoReal, Ico } from './ui.tsx';

const LIMITES: [string, number | null][] = [['Sin límite', null], ['Hasta 30 min', 30], ['Hasta 1 hora', 60], ['Hasta 2 horas', 120]];

/** De dónde sale cada traslado, para filtrar «Mover». «sd» = parados sin destino (se decide a mano). */
type Filtro = 'todos' | 'parado' | 'exceso' | 'almacen' | 'inactiva' | 'descontinuado' | 'elegido' | 'sd';
const FILTROS: [Filtro, string][] = [['parado', 'De tiendas donde está parado'], ['exceso', 'De tiendas con exceso'], ['almacen', 'Del almacén'],
  ['inactiva', 'De tiendas inactivas'], ['descontinuado', 'Descontinuados'], ['elegido', 'Elegidos por ti']];
const tipoDe = (m: Traslado): Filtro => m.motivo === MOTIVO_ELEGIDO ? 'elegido' : m.motivo === 'almacén' ? 'almacen' : m.motivo === 'tienda inactiva' ? 'inactiva'
  : m.motivo === 'exceso' || m.motivo === 'descontinuado' ? m.motivo : 'parado';

/** Agrupa los traslados por la tienda que envía, la que más unidades manda primero. */
function porOrigenDe<T extends { m: Traslado }>(lista: T[]): [number, T[]][] {
  const mapa = new Map<number, T[]>();
  for (const x of lista) { const l = mapa.get(x.m.de) ?? []; l.push(x); mapa.set(x.m.de, l); }
  return [...mapa].sort((a, b) => b[1].reduce((s, x) => s + x.m.q, 0) - a[1].reduce((s, x) => s + x.m.q, 0));
}

export function Traslados({ busqueda, onCorreo }: { busqueda: string; onCorreo: (c: { asunto: string; cuerpo: string }, excelUrl: string) => void }) {
  const { modulo, modelos, ctx, lineas, abrirModelo, an, aviso } = useEstado();
  const qc = useQueryClient();
  const qLuis = useQuery({ queryKey: ['luis', 'estado'], queryFn: api.luisEstado, staleTime: 20_000, retry: false, refetchInterval: 30_000 });   // el envío automático lo hace el servidor
  const conLuis = !!qLuis.data?.configurada;
  const [enviando, setEnviando] = useState(false);
  const [solo, setSolo] = useState(true);
  const [maxMin, setMaxMin] = useState<number | null>(null);
  const [vista, setVista] = useState<'modelo' | 'origen'>('modelo');
  const [filtroR, setFiltro] = useState<Filtro>('todos');
  const sinDestino = useSinDestino(busqueda);
  const nSinDestino = sinDestino.filter(x => !x.p.decision).length;
  type Pestana = 'mover' | 'ruta' | 'luis';   // los tres pasos: elegir, revisar la ruta y enviar a Luis
  const [pestana, setPestanaR] = useState<Pestana>(() => { const p = localStorage.getItem('traslados-pestana'); return p === 'ruta' || p === 'luis' ? p : 'mover'; });
  const setPestana = (p: Pestana) => { setPestanaR(p); localStorage.setItem('traslados-pestana', p); };

  // todos los traslados con los filtros; el buscador solo cambia lo que se ve (a Luis se le manda la lista completa)
  const gruposTodos = useMemo(() => todosLosTraslados(ctx, modelos.map(x => x.g), lineas, solo, maxMin ?? Infinity)
    .sort((a, b) => b.moves.reduce((s, m) => s + m.q, 0) - a.moves.reduce((s, m) => s + m.q, 0)), [ctx, modelos, lineas, solo, maxMin]);
  const grupos = useMemo(() => gruposTodos.filter(x => !busqueda || textoModelo(x.g).includes(busqueda.toLowerCase())), [gruposTodos, busqueda]);
  // lo que en la web de Luis ya está hecho: se ve tachado y no cuenta como pendiente (ni va en la Ruta ni se vuelve a enviar)
  const hechos = useHechosLuis(conLuis && !!qLuis.data?.conectado, an.creado);
  const hechoDe = useCallback((m: Traslado) => {
    const d = ctx.tiendas[m.de], a = ctx.tiendas[m.a];
    return d && a ? hechos.get(claveLuis(m.codigo, d.erp, a.erp)) : undefined;
  }, [hechos, ctx.tiendas]);
  const esHecho = useCallback((m: Traslado) => !!hechoDe(m), [hechoDe]);
  const movs = grupos.flatMap(x => x.moves.filter(m => !esHecho(m)).map(m => ({ g: x.g, m })));
  const nHechos = grupos.reduce((n, x) => n + x.moves.filter(esHecho).length, 0);
  const modelosAMover = grupos.filter(x => x.moves.some(m => !esHecho(m))).length;
  const unidades = movs.reduce((a, x) => a + x.m.q, 0);
  const promedio = movs.length ? movs.reduce((a, x) => a + x.m.min, 0) / movs.length : 0;
  // filtro de «Mover»: solo cambia lo que se ve (la Ruta, el Excel y el envío a Luis van con lo aceptado)
  const nPorTipo = useMemo(() => { const n = new Map<Filtro, number>(); for (const { m } of movs) n.set(tipoDe(m), (n.get(tipoDe(m)) ?? 0) + 1); return n; }, [movs]);
  const filtro: Filtro = filtroR === 'todos' || filtroR === 'sd' || filtroR === 'elegido' || nPorTipo.get(filtroR) ? filtroR : 'todos';
  const pasa = useCallback((m: Traslado) => filtro === 'todos' || tipoDe(m) === filtro, [filtro]);
  const gruposVista = filtro === 'todos' ? grupos : grupos.map(x => ({ ...x, moves: x.moves.filter(pasa) })).filter(x => x.moves.length);
  const excel = api.aceptadosExcelUrl(modulo, ctx.cob);

  const porOrigen = useMemo(() => porOrigenDe(movs), [movs]);
  const porOrigenVista = useMemo(() => filtro === 'todos' ? porOrigen : porOrigenDe(movs.filter(x => pasa(x.m))), [filtro, porOrigen, movs, pasa]);

  /* Lo aceptado: solo eso va a Luis, al Excel y al correo. Se guarda en el servidor (todos los módulos). */
  const qAcc = useQuery({ queryKey: ['aceptados'], queryFn: api.aceptados, staleTime: 30_000 });
  const aceptadosTodos = useMemo(() => qAcc.data ?? [], [qAcc.data]);
  const accDe = useMemo(() => new Map(aceptadosTodos.map(x => [claveAceptado(x.modulo, x.codigo, x.de, x.a), x])), [aceptadosTodos]);
  const aceptadoDe = useCallback((m: Traslado) => { const d = ctx.tiendas[m.de], a = ctx.tiendas[m.a]; return d && a ? accDe.get(claveAceptado(modulo, m.codigo, d.id, a.id)) : undefined; }, [accDe, ctx.tiendas, modulo]);
  /* Lo aceptado que ya no sale en las sugerencias de hoy (se importaron hojas nuevas y cambió la existencia o la venta):
     no entra en la Ruta, ni en el Excel o el correo, y al «Enviar a Luis» se quita de lo aceptado. */
  const sugeridasHoy = useMemo(() => new Set(todosLosTraslados(ctx, modelos.map(x => x.g), lineas, false)
    .flatMap(x => x.moves.map(m => claveAceptado(modulo, m.codigo, ctx.tiendas[m.de].id, ctx.tiendas[m.a].id)))), [ctx, modelos, lineas, modulo]);
  const vigente = useCallback((x: TrasladoAceptado) => x.modulo !== modulo || !modelos.length || sugeridasHoy.has(claveAceptado(x.modulo, x.codigo, x.de, x.a)), [modulo, modelos.length, sugeridasHoy]);
  const viejos = useMemo(() => aceptadosTodos.filter(x => !vigente(x)), [aceptadosTodos, vigente]);
  const movsAcc = useMemo(() => movsAceptados(ctx, modelos.map(x => x.g), aceptadosTodos.filter(x => x.modulo === modulo && vigente(x))), [ctx, modelos, aceptadosTodos, modulo, vigente]);
  const unidadesAcc = movsAcc.reduce((s, x) => s + x.m.q, 0);
  // equipos por vencer que se devuelven a Claro: van en la Ruta de Claro y a Luis
  // la Ruta junta los tres módulos (lo aceptado, lo que compras y lo que devuelves a Claro): es lo mismo que va a Luis
  const qRuta = useQuery({ queryKey: ['ruta', ctx.cob], queryFn: () => api.ruta(ctx.cob) });
  const nRuta = qRuta.data?.length ?? 0;
  // la Ruta: solo lo aceptado de este módulo (lo que Luis ya marcó hecho se muestra aparte)
  const guardarAcc = async (x: { codigo: string; de: number; a: number; cantidad: number | null; modelo?: string; motivo?: string; modulo?: TrasladoAceptado['modulo'] }) => {
    try { qc.setQueryData(['aceptados'], await api.aceptar({ modulo, ...x })); qc.invalidateQueries({ queryKey: ['ruta'] }); }
    catch (e) { aviso('No se pudo guardar: ' + (e as Error).message, 'error'); }
  };
  const aceptar = (g: Modelo, m: Traslado, cantidad: number | null) =>
    guardarAcc({ codigo: m.codigo, de: ctx.tiendas[m.de].id, a: ctx.tiendas[m.a].id, cantidad, modelo: `${nombreTraslado(g, m)} ${m.color}`.trim(), motivo: m.motivo || undefined });

  /* «Aceptar todos»: los que se ven ahora (filtro y búsqueda), con la cantidad sugerida. */
  const [aceptandoTodos, setAceptandoTodos] = useState(false);
  const porAceptar = movs.filter(x => pasa(x.m) && !aceptadoDe(x.m));
  const aceptarTodos = async () => {
    const u = porAceptar.reduce((s, x) => s + x.m.q, 0);
    if (!confirm(`¿Aceptar los ${porAceptar.length} traslados que se ven (${u} equipos) con la cantidad sugerida?\n\nEntran en la Ruta. A Luis le llegan cuando pulses «Enviar a Luis».`)) return;
    setAceptandoTodos(true);
    try {
      qc.setQueryData(['aceptados'], await api.aceptarVarios(modulo, porAceptar.map(({ g, m }) => ({ codigo: m.codigo, de: ctx.tiendas[m.de].id, a: ctx.tiendas[m.a].id, cantidad: m.q,
        modelo: `${nombreTraslado(g, m)} ${m.color}`.trim(), motivo: m.motivo || undefined }))));
      qc.invalidateQueries({ queryKey: ['ruta'] });
      aviso(`Aceptaste ${porAceptar.length} traslados (${u} equipos).`, 'success');
    } catch (e) { aviso('No se pudo aceptar: ' + (e as Error).message, 'error'); }
    finally { setAceptandoTodos(false); }
  };

  /* Enviar a Luis: todo lo aceptado (todos los módulos). Lo que Luis ya marcó hecho se quita antes de la lista.
     Cada envío reemplaza el anterior en la web de Luis. */
  const enviarALuis = async () => {
    const porId = new Map(ctx.tiendas.map(t => [t.id, t]));
    const yaHechos = aceptadosTodos.filter(x => { const d = porId.get(x.de), a = porId.get(x.a); return !!d && !!a && hechos.has(claveLuis(x.codigo, d.erp, a.erp)); });
    const quitar = [...yaHechos, ...viejos.filter(x => !yaHechos.includes(x))];
    if (aceptadosTodos.length === quitar.length && !(qRuta.data ?? []).some(i => i.tipo !== 'traslado') && !confirm('No hay traslados aceptados pendientes. ¿Quitar todas tus sugerencias en la web de Luis?')) return;
    setEnviando(true);
    try {
      for (const x of quitar) qc.setQueryData(['aceptados'], await api.aceptar({ modulo: x.modulo, codigo: x.codigo, de: x.de, a: x.a, cantidad: null }));
      const r = await api.luisEnviarAceptados(ctx.cob);
      const hora = new Date().toLocaleTimeString('es-DO', { hour: 'numeric', minute: '2-digit' });
      const extra = (yaHechos.length ? ` · ${yaHechos.length} ya ${yaHechos.length === 1 ? 'hecho se quitó' : 'hechos se quitaron'} de tu lista` : '')
        + (quitar.length > yaHechos.length ? ` · ${quitar.length - yaHechos.length} que ya no salen en las sugerencias se quitaron` : '');
      aviso((r.cambiaron === false ? `Luis ya tenía esta misma lista (${r.recibidas} traslados, ${r.equipos} equipos).` : `Enviado a Luis: ${r.recibidas} traslados, ${r.equipos} equipos · ${hora}`) + extra, 'success');
    } catch (e) { aviso('No se pudo enviar a Luis: ' + (e as Error).message, 'error'); }
    finally { setEnviando(false); qc.invalidateQueries({ queryKey: ['luis'] }); qc.invalidateQueries({ queryKey: ['aceptados'] }); qc.invalidateQueries({ queryKey: ['ruta'] }); }
  };
  const ultimo = qLuis.data?.ultimoEnvio;
  const luisEnvio = conLuis ? { enviar: enviarALuis, enviando, conectado: !!qLuis.data?.conectado, error: qLuis.data?.error ?? null, ultimo: ultimo ?? null, total: nRuta, auto: qLuis.data?.auto, soloEnlace: !!qLuis.data?.soloEnlace, enlaceLeido: qLuis.data?.enlaceLeido ?? null } : undefined;

  const correo = () => {
    const hoy = new Date().toLocaleDateString('es-DO');
    let t = `Hola Luis,\n\nTraslados entre tiendas (${MODULOS[modulo]}) del ${hoy}: ${unidadesAcc} unidades en ${movsAcc.length} movimientos.\n`;
    for (const [de, xs] of porOrigenDe(movsAcc)) {
      t += `\nDESDE ${ctx.tiendas[de].corto.toUpperCase()}\n`;
      for (const { g, m, x } of xs) t += `  • ${g ? `${nombreTraslado(g, m)} ${m.color}` : x.modelo ?? x.codigo}: ${m.q} → ${ctx.tiendas[m.a].corto} (${fmtMin(m.min)})\n`;
    }
    t += `\nEl Excel con el detalle va adjunto.\n\nGracias.`;
    onCorreo({ asunto: `Traslados entre tiendas – ${hoy}`, cuerpo: t }, excel);
  };

  return (
    <main className="flex-1 px-6 pt-6 pb-16 space-y-5">
      {pestana === 'mover'
        ? <Cabecera titulo="Mover entre tiendas" sub="Primero las tiendas en quiebre, con la tienda que llega más rápido. Acepta lo que quieras mover y pon la cantidad." />
        : pestana === 'ruta' ? <Cabecera titulo="Revisar la ruta" sub="En qué orden pasar por las tiendas para llevar lo que compras y lo que aceptaste, con menos camino." />
        : <Cabecera titulo="Enviar a Luis" sub="Luis recibe todo lo de la ruta, de los tres módulos, y desde su web lo marca hecho." />}

      <nav className="etapas" aria-label="Pasos">
        {([['mover', 'Elegir qué mover', movsAcc.length ? `${movsAcc.length} ${movsAcc.length === 1 ? 'aceptado' : 'aceptados'} de ${movs.length}` : `${movs.length} sugeridos`],
          ['ruta', 'Revisar la ruta', nRuta ? `${nRuta} ${nRuta === 1 ? 'cosa que llevar' : 'cosas que llevar'}` : 'todavía vacía'],
          ['luis', 'Enviar a Luis', !conLuis ? 'Excel o correo' : qLuis.data?.soloEnlace ? 'por el Enlace para Luis' : !qLuis.data?.conectado ? 'sin conexión con Luis' : ultimo?.ok ? `enviado ${new Date(ultimo.cuando).toLocaleTimeString('es-DO', { hour: 'numeric', minute: '2-digit' })}` : 'listo para enviar']] as [Pestana, string, string][]).map(([k, t, sub], i) => (
          <button key={k} className={`etapa ${pestana === k ? 'on' : ''}`} aria-current={pestana === k ? 'step' : undefined} onClick={() => setPestana(k)}>
            <span className="num-e">{i + 1}</span><span className="min-w-0"><b>{t}</b><small className="block truncate">{sub}</small></span></button>))}
      </nav>

      {pestana === 'mover' && <section className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        {[['Modelos a mover', modelosAMover], [nHechos ? `Sugeridos · ${nHechos} ${nHechos === 1 ? 'hecho' : 'hechos'}` : 'Sugeridos', movs.length], ['Unidades', fmt(unidades)], ['Tiempo promedio', movs.length ? fmtMin(promedio) : '—'],
          ['Aceptados (van a Luis)', movsAcc.length ? `${movsAcc.length} · ${fmt(unidadesAcc)} u.` : '0']].map(([a, b]) => (
          <div key={a} className="tarjeta p-4"><div className="text-sm font-semibold opacity-60">{a}</div><div className="cifra text-3xl mt-1">{b}</div></div>))}
      </section>}

      {pestana === 'mover' && <div className="flex items-center gap-3 flex-wrap">
        <label className="label cursor-pointer gap-2 text-sm"><input type="checkbox" className="toggle toggle-sm toggle-primary" checked={solo} onChange={e => setSolo(e.target.checked)} />
          Solo lo que no voy a comprar <span className="opacity-60">(o que Claro no tiene)</span></label>
        <select className="select select-sm w-40" value={maxMin ?? ''} onChange={e => setMaxMin(e.target.value ? Number(e.target.value) : null)} aria-label="Tiempo máximo de viaje">
          {LIMITES.map(([t, v]) => <option key={t} value={v ?? ''}>{t}</option>)}
        </select>
        {pestana === 'mover' && filtro !== 'sd' && <div className="join ml-auto">
          <button className={`btn btn-sm join-item ${vista === 'modelo' ? 'btn-primary' : ''}`} onClick={() => setVista('modelo')}>Por modelo</button>
          <button className={`btn btn-sm join-item ${vista === 'origen' ? 'btn-primary' : ''}`} onClick={() => setVista('origen')}>Por tienda que envía</button>
        </div>}
      </div>}

      {pestana === 'mover' && <div className="flex items-center gap-2 flex-wrap" role="group" aria-label="Qué traslados mostrar">
        <span className="text-sm opacity-70 font-semibold mr-1">Mostrar:</span>
        {([['todos', 'Todos', movs.length] as [Filtro, string, number], ...FILTROS.map(([k, t]) => [k, t, nPorTipo.get(k) ?? 0] as [Filtro, string, number]).filter(([k, , n]) => n > 0 || k === 'elegido')]).map(([k, t, n]) =>
          <button key={k} className={`chip ${filtro === k ? 'on' : ''}`} aria-pressed={filtro === k} onClick={() => setFiltro(k)}>
            {t}<small className="num">{n}</small></button>)}
        <span className="w-px h-6 bg-base-300 mx-1" />
        <button className={`btn btn-sm rounded-full ${filtro === 'sd' ? 'btn-warning' : 'btn-warning btn-soft'}`} aria-pressed={filtro === 'sd'} onClick={() => setFiltro('sd')}
          title="Parados que ningún traslado mueve: decide tú si van a otra tienda, al almacén o se quedan">
          Sin destino<span className={`badge badge-sm ${filtro === 'sd' ? 'bg-black/20 border-0 text-inherit' : 'badge-warning'}`}>{nSinDestino}</span></button>
        {filtro !== 'sd' && <button className="btn btn-sm btn-success ml-auto" disabled={!porAceptar.length || aceptandoTodos} onClick={aceptarTodos}
          title="Acepta con la cantidad sugerida todos los traslados que se ven ahora (con el filtro y la búsqueda). Los que ya aceptaste se quedan como están.">
          {aceptandoTodos ? <span className="loading loading-spinner loading-xs" /> : <Ico n="check" className="w-4 h-4" />}Aceptar todos{porAceptar.length ? ` (${porAceptar.length})` : ''}</button>}
      </div>}
      {pestana === 'mover' && filtro !== 'sd' && <div className="text-xs opacity-70 flex items-center gap-1.5 flex-wrap -mt-2">
        Sugerencias de la web de Jackson con tu reporte del ERP. Solo lo que <b>aceptas</b> entra en la Ruta y va a Luis, al Excel y al correo.
      </div>}

      {pestana === 'ruta' ? <>
          <RutaTraslados hecho={esHecho} />
          {nRuta > 0 && <div className="flex justify-end"><button className="btn btn-primary" onClick={() => setPestana('luis')}>Seguir: enviar a Luis<Ico n="arrowRight" className="w-4 h-4" /></button></div>}
        </>
        : pestana === 'luis' ? (
          <section className="grid lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-4 items-start">
            <div className="tarjeta p-5 space-y-4">
              <h2 className="font-bold text-lg">Lo que va</h2>
              <div className="grid grid-cols-3 gap-3">
                {[['En la ruta', fmt(nRuta), 'de los tres módulos'], [`Aceptados de ${MODULOS[modulo]}`, fmt(movsAcc.length), `${fmt(unidadesAcc)} equipos`], ['Ya hechos', fmt(nHechos), 'Luis los marcó']].map(([a, b, c]) => (
                  <div key={a} className="rounded-2xl bg-base-200 p-3"><div className="text-xs font-semibold opacity-60">{a}</div><div className="cifra text-2xl">{b}</div><div className="text-[11px] opacity-60">{c}</div></div>))}
              </div>
              {luisEnvio ? <EstadoEnvioLuis luis={luisEnvio} />
                : <div role="status" className="alert alert-soft text-sm"><Ico n="unlink" className="w-5 h-5" /><span>La web de Luis no está conectada. Puedes mandarle el Excel o el correo; para que le llegue sola, conéctala en Ajustes › Luis.</span></div>}
              {!nRuta && <div className="text-sm opacity-70">Todavía no hay nada que enviar: acepta traslados en el paso 1.</div>}
            </div>
            <div className="tarjeta p-5 space-y-3">
              <h2 className="font-bold text-lg">Enviar</h2>
              {luisEnvio && <BotonLuis luis={luisEnvio} />}
              <div className="flex gap-2 flex-wrap">
                <a className={`btn btn-ghost border border-base-300 ${movsAcc.length ? '' : 'btn-disabled'}`} href={movsAcc.length ? excel : undefined} title="Solo lo que aceptaste de este módulo"><Ico n="download" className="w-4 h-4" />Bajar el Excel</a>
                <button className="btn btn-ghost border border-base-300" disabled={!movsAcc.length} onClick={correo} title="Solo lo que aceptaste de este módulo"><Ico n="mail" className="w-4 h-4" />Preparar el correo</button>
              </div>
              <p className="text-xs opacity-60">El Excel y el correo llevan solo lo aceptado de {MODULOS[modulo]}. «Enviar a Luis» manda todo lo de la ruta y reemplaza lo que le enviaste antes.</p>
            </div>
          </section>)
        : filtro === 'sd' ? <SinDestino lista={sinDestino} />
        : filtro === 'elegido' && !nPorTipo.get('elegido') ? <div className="rounded-box border border-base-300 p-10 text-center opacity-70">Todavía no elegiste ninguno. En «Sin destino», pulsa «→ tienda» o «→ Almacén» en un parado.</div>
        : !gruposVista.length ? <div className="rounded-box border border-base-300 p-10 text-center opacity-70">No hay traslados con estos filtros.</div>
        : vista === 'modelo' ? (
          <div className="space-y-3">{gruposVista.map(({ g, moves }) => (
            <div key={g.id} className="rounded-box bg-base-100 border border-base-300">
              <button className="w-full flex items-center gap-2 px-4 py-3 border-b border-base-300 text-left hover:bg-base-200/50" onClick={() => abrirModelo(g.id)}>
                <span className="font-bold">{titulo(g.nombre)}</span>{g.descontinuado && <span className="badge badge-xs badge-ghost">descontinuado</span>}
                <span className="ml-auto badge badge-sm">{moves.filter(m => !esHecho(m)).reduce((s, m) => s + m.q, 0)} u. · {moves.filter(m => !esHecho(m)).length} mov.</span><span className="text-xs opacity-60">Ver detalle →</span>
              </button>
              <ul className="px-4">{moves.map((m, k) => { const h = hechoDe(m); return h ? (
                <li key={k} className="flex items-center gap-3 py-2 border-b border-base-300/60 last:border-0 text-sm">
                  <span className="swatch opacity-40" style={{ background: m.hex }} title={m.color} />
                  <span className="line-through opacity-50 flex items-center gap-3"><span className="w-36 truncate">{ctx.tiendas[m.de].corto}</span><span>→ {m.q} →</span><span className="w-36 truncate">{ctx.tiendas[m.a].corto}</span></span>
                  <span className="ml-auto badge badge-sm badge-success badge-soft" title={h.cuando ? `Marcado ${new Date(h.cuando).toLocaleString('es-DO')}` : undefined}>✔ hecho{h.quien ? ` · ${h.quien}` : ''}</span>
                </li>) : (
                <ConAceptar key={k} sugerido={m.q} acc={aceptadoDe(m)} onGuardar={q => aceptar(g, m, q)}>{(campo, boton, si) => (
                <li className={`flex items-center gap-3 py-2 border-b border-base-300/60 last:border-0 text-sm ${si ? 'bg-success/5' : ''}`}>
                  <span className="swatch" style={{ background: m.hex }} title={m.color} />
                  <span className="font-medium w-36 truncate">{ctx.tiendas[m.de].corto}</span><span className="text-xs opacity-60 w-24">{m.motivo}</span>
                  <span className="text-primary font-bold whitespace-nowrap flex items-center gap-1">→ {campo} →</span>
                  <span className="font-medium w-36 truncate">{ctx.tiendas[m.a].corto}</span><ChipEstado e={m.destino} /><CodigoReal m={m} />
                  <span className={`ml-auto text-xs num whitespace-nowrap ${m.min > 120 ? 'text-warning font-semibold' : 'opacity-70'}`}>{fmtMin(m.min)} · {fmtKm(m.km)}{m.min > 120 ? ' · lejos' : ''}</span>
                  {boton}
                </li>)}</ConAceptar>); })}</ul>
            </div>))}</div>
        ) : (
          <div className="grid lg:grid-cols-2 gap-3">{porOrigenVista.map(([de, xs]) => (
            <div key={de} className="rounded-box bg-base-100 border border-base-300">
              <div className="px-4 py-3 border-b border-base-300 flex items-center"><span className="font-bold">{ctx.tiendas[de].corto}</span><span className="text-xs opacity-60 ml-2">envía</span>
                <span className="ml-auto badge badge-sm">{xs.reduce((s, x) => s + x.m.q, 0)} u.</span></div>
              <ul className="px-4">{xs.map(({ g, m }, k) => (
                <ConAceptar key={k} sugerido={m.q} acc={aceptadoDe(m)} onGuardar={q => aceptar(g, m, q)}>{(campo, boton, si) => (
                <li className={`flex items-center gap-2 py-2 border-b border-base-300/60 last:border-0 text-sm ${si ? 'bg-success/5' : ''}`}>
                  <span className="swatch" style={{ background: m.hex }} /><button className="truncate hover:text-primary text-left" onClick={() => abrirModelo(g.id)}>{nombreTraslado(g, m)} {m.color}</button>
                  <span className="text-primary font-bold ml-auto whitespace-nowrap flex items-center gap-1">{campo} →</span><span className="w-28 truncate">{ctx.tiendas[m.a].corto}</span><span className="text-xs opacity-60 num w-16 text-right">{fmtMin(m.min)}</span>
                  {boton}
                </li>)}</ConAceptar>))}</ul>
            </div>))}</div>
        )}
    </main>
  );
}

/** Aceptar una sugerencia con la cantidad que quieres mover. La cantidad va en la flecha (campo); el botón va al final de la
 *  fila. Ya aceptada: la cantidad se puede cambiar (se guarda al salir del campo o con Enter) y se puede quitar. */
function ConAceptar({ sugerido, acc, onGuardar, children }: { sugerido: number; acc?: TrasladoAceptado; onGuardar: (q: number | null) => Promise<void>; children: (campo: ReactNode, boton: ReactNode, aceptado: boolean) => ReactNode }) {
  const [q, setQ] = useState(String(acc?.cantidad ?? sugerido));
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => { setQ(String(acc?.cantidad ?? sugerido)); }, [acc?.cantidad, sugerido]);
  const n = Math.round(Number(q));
  const valida = q.trim() !== '' && Number.isFinite(n) && n >= 1 && n <= 999;
  const guardar = async (v: number | null) => { setOcupado(true); try { await onGuardar(v); } finally { setOcupado(false); } };
  const alSalir = () => { if (acc && valida && n !== acc.cantidad) void guardar(n); else if (acc && !valida) setQ(String(acc.cantidad)); };
  const campo = (
    <input type="number" min={1} max={999} inputMode="numeric" aria-label="Cantidad a mover" value={q} disabled={ocupado} onFocus={e => e.target.select()}
      className={`input input-xs w-14 num text-center font-bold text-primary ${acc ? 'input-success' : ''} ${valida ? '' : 'input-error'}`}
      onChange={e => setQ(e.target.value)} onBlur={alSalir} onKeyDown={e => { if (e.key === 'Enter') { if (acc) alSalir(); else if (valida) void guardar(n); } }} />);
  const boton = (
    <span className="flex items-center gap-1.5 shrink-0">{acc ? <>
      <span className="badge badge-sm badge-success whitespace-nowrap" title="Entra en la Ruta y va a Luis con «Enviar a Luis»">✓ Aceptado</span>
      <button className="btn btn-xs btn-ghost" disabled={ocupado} onClick={() => guardar(null)} title="Quitar de lo aceptado">Quitar</button>
    </> : <button className="btn btn-xs btn-success btn-soft" disabled={ocupado || !valida} onClick={() => guardar(n)} title="Aceptar este traslado con esta cantidad">Aceptar</button>}</span>);
  return <>{children(campo, boton, !!acc)}</>;
}
