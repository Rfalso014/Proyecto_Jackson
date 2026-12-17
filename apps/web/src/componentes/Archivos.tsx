import { useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { MODULOS, type Modulo } from '@baldera/core/tipos';
import { api, type DescargaBot, type EstadoBot, type EstadoEntrada, type NavegadorBot, type ProgresoBot, type PruebaNavegador, type ReporteBot, type TipoBot } from '../api.ts';
import { Ctx, useEstado } from '../estado.ts';
import { Cabecera } from './Resumen.tsx';
import { Cargando, Ico, Ventana } from './ui.tsx';

/* Archivos: el bot del ERP (graba los pasos y descarga los reportes, con el navegador que elijas de los que hay
   en la PC) y la carpeta de entrada (lo que llega se carga solo). Es lo mismo que la página «Archivos» del sistema de Luis. */

type Hacer = (fn: () => Promise<unknown>, ok?: string) => Promise<void>;

const TIPOS: Record<TipoBot, { nombre: string; ico: string; color: string; borde: string; desc: string; consejos: string[] }> = {
  ventas: { nombre: 'Ventas', ico: 'chart', color: 'text-primary bg-primary/10', borde: 'before:bg-primary',
    desc: 'Ventas por artículo y tienda (Facturación). La app saca de aquí cuánto vende cada tienda.',
    consejos: ['Elige los «Meses» en el ERP (por ejemplo 3): él pone Desde y Hasta.', 'Después dile a la app cuántos meses eliges, así cada día sabe qué fechas bajó.', 'Exporta en Excel (XLSX).'] },
  existencia: { nombre: 'Existencia', ico: 'store', color: 'text-secondary bg-secondary/10', borde: 'before:bg-secondary',
    desc: 'Existencia por tiendas. Lo que hay hoy en cada tienda y en el almacén.',
    consejos: ['En «Estado» quita «Verificar» (equipos en tránsito que ya no están en la tienda).', 'En Claro, filtra Origen = Claro.', 'Exporta en Excel (XLSX).'] },
  precios: { nombre: 'Lista de precios', ico: 'tag', color: 'text-accent bg-accent/10', borde: 'before:bg-accent',
    desc: 'El report_xls con articulo_descrip e importe. Se usa en la comparación de precios.',
    consejos: ['Trae los tres módulos en un solo archivo: no hace falta elegir módulo.', 'Exporta en Excel (XLSX).'] },
};
const ICO_PASO: Record<string, string> = { abrir_url: 'globe', iniciar_sesion: 'key', clic: 'check', escribir: 'pen', elegir_opcion: 'list', descargar: 'download' };
const EST: Record<string, { txt: string; badge: string; punto: string }> = {
  ok: { txt: 'Bien', badge: 'badge-success', punto: 'bg-success' }, error: { txt: 'Error', badge: 'badge-error', punto: 'bg-error' },
  cancelada: { txt: 'Cancelada', badge: 'badge-ghost', punto: 'bg-base-content/30' }, en_curso: { txt: 'Descargando', badge: 'badge-info', punto: 'bg-info' },
  esperando: { txt: 'Esperando su pareja', badge: 'badge-warning', punto: 'bg-warning' },
};

/* ---------- fechas ---------- */
const hora = (d: Date) => d.toLocaleTimeString('es-DO', { hour: 'numeric', minute: '2-digit' });
const mismoDia = (a: Date, b: Date) => a.toDateString() === b.toDateString();
function cuando(s?: string | null) {
  if (!s) return '—';
  const d = new Date(s), ahora = new Date(), min = Math.round((ahora.getTime() - d.getTime()) / 60000);
  if (min < 1) return 'ahora mismo';
  if (min < 60) return `hace ${min} min`;
  if (mismoDia(d, ahora)) return `hoy ${hora(d)}`;
  const ayer = new Date(ahora); ayer.setDate(ayer.getDate() - 1);
  if (mismoDia(d, ayer)) return `ayer ${hora(d)}`;
  return d.toLocaleString('es-DO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}
function dia(s: string) {
  const d = new Date(s), hoy = new Date(), ayer = new Date(); ayer.setDate(hoy.getDate() - 1);
  return mismoDia(d, hoy) ? 'Hoy' : mismoDia(d, ayer) ? 'Ayer' : d.toLocaleDateString('es-DO', { weekday: 'long', day: 'numeric', month: 'long' });
}
const fechaCorta = (s?: string | null) => s ? new Date(s + 'T00:00').toLocaleDateString('es-DO', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
const diasEntre = (a?: string | null, b?: string | null) => a && b ? Math.round((Date.parse(b) - Date.parse(a)) / 86400000) + 1 : null;
function duracion(a?: string, b?: string) {
  if (!a || !b) return null;
  const s = Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60 ? `${s % 60} s` : ''}`.trim();
}
const versionCorta = (v?: string | null) => v ? v.split('.')[0] : null;

/* ---------- logos (círculos con los colores de cada navegador, sin usar sus marcas) ---------- */
const COLOR_NAV: Record<string, string> = {
  msedge: 'linear-gradient(135deg,#0c59a4 10%,#1b9de2 55%,#36c16f)', chrome: 'conic-gradient(#ea4335 0 33%,#fbbc04 0 66%,#34a853 0)',
  brave: 'linear-gradient(135deg,#ff6a3d,#e0301e)', vivaldi: 'linear-gradient(135deg,#ef3939,#b81d1d)', opera: 'linear-gradient(135deg,#ff1b2d,#a70014)',
  opera_gx: 'linear-gradient(135deg,#fa1e4e,#2b0a17)', chromium: 'linear-gradient(135deg,#4a8af4,#2a5bd7)', firefox: 'linear-gradient(135deg,#ffbd4f,#ff3750 55%,#9059ff)',
};
function LogoNav({ id, tam = 'w-9 h-9' }: { id: string; tam?: string }) {
  return (
    <span className={`${tam} shrink-0 rounded-full grid place-items-center shadow-sm ring-1 ring-black/10`} style={{ background: COLOR_NAV[id] ?? 'var(--color-base-300)' }} aria-hidden>
      {id === 'chrome' ? <span className="w-[42%] h-[42%] rounded-full bg-[#4285f4] ring-[3px] ring-white" />
        : <span className="text-white font-black text-[0.95em] leading-none drop-shadow">{id === 'msedge' ? 'e' : (id[0] ?? '?').toUpperCase()}</span>}
    </span>
  );
}

/* ============================================================== */
export function Archivos() {
  const { aviso } = useEstado();
  const qc = useQueryClient();
  const qB = useQuery({ queryKey: ['bot'], queryFn: api.botEstado, refetchInterval: 5000 });
  const qE = useQuery({ queryKey: ['entrada'], queryFn: api.entrada, refetchInterval: 5000 });
  const ocupado = !!qB.data?.ocupado;
  const qP = useQuery({ queryKey: ['botProgreso'], queryFn: api.botProgreso, refetchInterval: q => (q.state.data?.ocupado || ocupado ? 1000 : 5000), enabled: !!qB.data?.disponible });
  const [nuevo, setNuevo] = useState(false);
  const ultimoOk = useRef<string | null>(null);

  // cuando la carpeta de entrada carga algo nuevo, se refresca lo que depende de eso
  useEffect(() => {
    const ok = qE.data?.ultimos.find(h => h.estado === 'ok');
    if (ok && ultimoOk.current && ok.fecha !== ultimoOk.current) {
      qc.invalidateQueries({ queryKey: ['nuevos'] }); qc.invalidateQueries({ queryKey: ['cargas'] });
      aviso(ok.mensaje, 'success');
    }
    if (ok) ultimoOk.current = ok.fecha;
  }, [qE.data, qc, aviso]);

  const hacer: Hacer = async (fn, ok) => {
    try { await fn(); if (ok) aviso(ok, 'success'); } catch (e) { aviso((e as Error).message, 'error'); }
    await Promise.all([qc.invalidateQueries({ queryKey: ['bot'] }), qc.invalidateQueries({ queryKey: ['botProgreso'] })]);
  };
  const grabar = (datos: object) => hacer(async () => { await api.bot('grabar', datos); setNuevo(false); }, 'Se abrió el navegador en la PC de la app: haz los pasos para sacar el reporte y descárgalo.');

  if (qB.isLoading || qE.isLoading) return <main className="flex-1 px-6 pt-6"><Cargando /></main>;
  if (!qB.data || !qE.data) return <main className="flex-1 px-6 pt-6"><div className="alert alert-error">{((qB.error || qE.error) as Error)?.message ?? 'No se pudo leer el estado.'}</div></main>;
  const B = qB.data, E = qE.data, P = qP.data;
  const navs = B.navegadores ?? [];
  const navGeneral = navs.find(n => n.id === B.navegador);
  const mostrarCurso = P && (P.ocupado || (P.mensaje && P.fin && Date.now() - Date.parse(P.fin) < 120_000));

  return (
    <main className="flex-1 px-6 pt-6 pb-28 space-y-5">
      <div className="flex items-end gap-4 flex-wrap">
        <Cabecera ceja="Bot ERP" titulo={<>Reportes del <span className="grad-text">ERP</span></>}
          sub="El bot entra al ERP, repite los pasos que le enseñaste y descarga los reportes. Lo que baja, o lo que pongas en la carpeta de entrada, se carga solo." />
        {B.disponible && <div className="ml-auto flex gap-2 editable">
          <button className="btn btn-ghost border border-base-300" onClick={() => dispatchEvent(new Event('abrir-primeros-pasos'))} title="Ventas, existencia y lista de precios: los reportes que alimentan la app">
            <Ico n="list" className="w-4 h-4" />Reportes base</button>
          <button className="btn btn-ghost border border-base-300" disabled={ocupado} onClick={() => setNuevo(true)}><Ico n="record" className="w-4 h-4 text-error" />Agregar reporte</button>
          <OpcionesBot B={B} hacer={hacer} />
          <button className="btn btn-primary" disabled={ocupado || !B.reportes.some(r => r.activo)} onClick={() => hacer(() => api.bot('ejecutar', {}), 'Descargando los reportes activos…')}>
            <Ico n="download" className="w-4 h-4" />Descargar todos</button>
        </div>}
      </div>

      <Indicadores B={B} E={E} P={P} nav={navGeneral} />

      {!B.disponible ? <div className="alert alert-soft alert-warning"><Ico n="alert" /><div><div className="font-semibold">El bot no está disponible</div><div className="text-sm">{B.motivo}</div></div></div> : <>
        {mostrarCurso && <EnCurso p={P!} reportes={B.reportes} hacer={hacer} />}

        <Reportes B={B} ocupado={ocupado} hacer={hacer} grabar={grabar} onNuevo={() => dispatchEvent(new Event('abrir-primeros-pasos'))} />
      </>}

      <Entrada E={E} />
      <Historial descargas={B.descargas} />

      {nuevo && B.disponible && <NuevoReporte navs={navs} general={navGeneral} onCerrar={() => setNuevo(false)} onGrabar={grabar} />}
    </main>
  );
}

/* ---------- indicadores de arriba ---------- */
function Indicadores({ B, E, P, nav }: { B: EstadoBot; E: EstadoEntrada; P?: ProgresoBot; nav?: NavegadorBot }) {
  const activos = B.reportes.filter(r => r.activo).length;
  const sinDescarga = B.reportes.filter(r => !r.descarga).length;
  const ult = B.descargas.find(d => d.estado !== 'en_curso');
  const errores24 = B.descargas.filter(d => d.estado === 'error' && Date.now() - Date.parse(d.inicio) < 86400000).length;
  const estadoBot = !B.disponible ? { t: 'No disponible', c: 'bg-warning', anim: false }
    : P?.ocupado ? { t: P.modo === 'grabando' ? 'Grabando' : P.pausado ? 'En pausa' : 'Descargando', c: P.modo === 'grabando' ? 'bg-error' : 'bg-info', anim: !P.pausado }
    : { t: 'Listo', c: 'bg-success', anim: false };
  return (
    <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
      <Indicador ico="bot" titulo="Bot del ERP" valor={<span className="flex items-center gap-2"><span className="relative flex w-2.5 h-2.5">
        {estadoBot.anim && <span className={`absolute inset-0 rounded-full ${estadoBot.c} animate-ping opacity-70`} />}<span className={`relative w-2.5 h-2.5 rounded-full ${estadoBot.c}`} /></span>{estadoBot.t}</span>}
        sub={nav ? <span className="flex items-center gap-1.5"><LogoNav id={nav.id} tam="w-4 h-4 text-[9px]" />{nav.nombre} {versionCorta(nav.version)}{B.ver_navegador ? ' · visible' : ' · oculto'}</span> : 'sin navegador'} />
      <Indicador ico="list" titulo="Reportes" valor={<>{activos}<span className="text-sm font-semibold opacity-50"> de {B.reportes.length} activos</span></>}
        sub={!B.reportes.length ? 'Todavía no hay ninguno' : sinDescarga ? <span className="text-warning">{sinDescarga} sin paso de descarga</span> : 'Todos bajan un archivo'} />
      <Indicador ico="clock" titulo="Última descarga" valor={ult ? cuando(ult.fin ?? ult.inicio) : '—'}
        sub={ult ? <span className="flex items-center gap-1.5"><span className={`w-2 h-2 rounded-full ${EST[ult.estado]?.punto}`} />{EST[ult.estado]?.txt} · {ult.reporte}{errores24 > 1 ? ` · ${errores24} errores hoy` : ''}</span> : 'Nunca'} />
      <Indicador ico="folder" titulo="Carpeta de entrada" valor={<>{E.pendientes.length}<span className="text-sm font-semibold opacity-50"> esperando pareja</span></>}
        sub={E.errores.length ? <span className="text-error">{E.errores.length} con error</span> : `Revisada ${cuando(E.revision)}`} />
    </div>
  );
}
const Indicador = ({ ico, titulo, valor, sub }: { ico: string; titulo: string; valor: ReactNode; sub: ReactNode }) => (
  <div className="rounded-box bg-base-100 border border-base-300 p-4 flex gap-3 items-start">
    <span className="w-9 h-9 rounded-xl bg-primary/10 text-primary grid place-items-center shrink-0"><Ico n={ico} className="w-5 h-5" /></span>
    <div className="min-w-0"><div className="text-[11px] uppercase tracking-wider opacity-60 font-semibold">{titulo}</div>
      <div className="text-lg font-bold leading-tight num">{valor}</div><div className="text-xs opacity-70 truncate">{sub}</div></div>
  </div>
);

/* ---------- reportes ---------- */
function Reportes({ B, ocupado, hacer, grabar, onNuevo }: { B: EstadoBot; ocupado: boolean; hacer: Hacer; grabar: (d: object) => void; onNuevo: () => void }) {
  return (
    <section className="space-y-3">
      <div className="flex items-baseline gap-2"><h2 className="font-bold text-lg">Reportes grabados</h2><span className="text-xs opacity-60">cada uno con sus pasos en el ERP</span></div>
      {!B.reportes.length ? (
        <button className="w-full rounded-box border-2 border-dashed border-base-300 p-10 text-center hover:border-primary/60 hover:bg-primary/5 transition editable" onClick={onNuevo}>
          <Ico n="record" className="w-8 h-8 mx-auto text-error" />
          <div className="font-semibold mt-2">Enséñale al bot tu primer reporte</div>
          <div className="text-sm opacity-60 max-w-md mx-auto mt-1">Se abre el navegador, haces una vez los pasos para sacar las ventas, la existencia o la lista de precios, y el bot los repite cuando quieras.</div>
        </button>
      ) : <div className="grid gap-3 lg:grid-cols-2">{B.reportes.map(r => <TarjetaReporte key={r.id} r={r} B={B} ocupado={ocupado} hacer={hacer} grabar={grabar} />)}</div>}
    </section>
  );
}

function TarjetaReporte({ r, B, ocupado, hacer, grabar }: { r: ReporteBot; B: EstadoBot; ocupado: boolean; hacer: Hacer; grabar: (d: object) => void }) {
  const [verPasos, setVerPasos] = useState(false);
  const t = r.tipo ? TIPOS[r.tipo] : null;
  const hist = B.descargas.filter(d => d.reporte_id === r.id);
  const ult = hist.find(d => d.estado !== 'en_curso');
  const dias = diasEntre(r.periodo?.desde, r.periodo?.hasta);
  const navs = (B.navegadores ?? []).filter(n => n.compatible);
  const general = navs.find(n => n.id === B.navegador);
  const propio = r.navegador ? navs.find(n => n.id === r.navegador) : null;
  return (
    <article className={`relative rounded-box bg-base-100 border border-base-300 overflow-hidden before:absolute before:inset-y-0 before:left-0 before:w-1 ${t?.borde ?? 'before:bg-base-300'} ${r.activo ? '' : 'opacity-60'}`}>
      <div className="p-4 pl-5 space-y-3">
        <div className="flex items-start gap-3">
          <span className={`w-10 h-10 rounded-xl grid place-items-center shrink-0 ${t?.color ?? 'bg-base-200'}`}><Ico n={t?.ico ?? 'list'} className="w-5 h-5" /></span>
          <div className="min-w-0 flex-1">
            <div className="font-bold leading-tight truncate" title={r.nombre}>{r.nombre}</div>
            <div className="flex gap-1 mt-1 flex-wrap">
              <span className="badge badge-sm badge-ghost gap-1" title={r.reconocido ? 'La app lo reconoció por las columnas del Excel' : ''}>{r.reconocido && <Ico n="check" className="w-3 h-3 text-success" />}{t?.nombre ?? 'Sin reconocer'}</span>
              {r.modulo && <span className="badge badge-sm badge-outline">{MODULOS[r.modulo]}</span>}
              <span className="badge badge-sm badge-ghost gap-1" title={r.url}><Ico n="globe" className="w-3 h-3" />{(() => { try { return new URL(r.url).host; } catch { return r.url; } })()}</span>
            </div>
          </div>
          <label className="flex items-center gap-1.5 text-xs cursor-pointer editable" title={r.activo ? 'Entra en «Descargar todos»' : 'No entra en «Descargar todos»'}>
            <input type="checkbox" className="toggle toggle-sm toggle-success" checked={r.activo} onChange={e => hacer(() => api.botEditar(r.id, { activo: e.target.checked }))} aria-label={`Activo ${r.nombre}`} />
          </label>
        </div>

        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm">
          <dt className="opacity-60">Baja hoy</dt>
          <dd>{r.periodo ? <>{fechaCorta(r.periodo.desde)} – {fechaCorta(r.periodo.hasta)}{dias ? <span className="opacity-60"> · {dias} días</span> : null}</>
            : r.tipo === 'ventas' ? <span className="text-warning">Falta indicar qué fechas saca</span> : <span className="opacity-60">Lo de hoy</span>}
            {r.tipo === 'ventas' && <PeriodoVentas r={r} abierto={!r.periodo || (!!r.periodo_rel && !r.periodo_rel.meses)} />}</dd>
          <dt className="opacity-60">Última vez</dt>
          <dd className="flex items-center gap-2 min-w-0">{ult ? <><span className={`w-2 h-2 rounded-full shrink-0 ${EST[ult.estado]?.punto}`} /><span className="truncate" title={ult.mensaje}>{cuando(ult.fin ?? ult.inicio)} · {EST[ult.estado]?.txt}</span></> : <span className="opacity-60">Nunca se ha descargado</span>}
            {hist.length > 1 && <span className="ml-auto flex gap-0.5 shrink-0" title="Últimas descargas (la más nueva a la derecha)">{hist.slice(0, 10).reverse().map(d => <span key={d.id} className={`w-1.5 h-4 rounded-sm ${EST[d.estado]?.punto}`} />)}</span>}</dd>
          <dt className="opacity-60 self-center">Navegador</dt>
          <dd className="flex items-center gap-2 editable">
            <LogoNav id={(propio ?? general)?.id ?? ''} tam="w-5 h-5 text-[10px]" />
            <select className="select select-xs select-ghost -ml-1 max-w-56" value={r.navegador ?? ''} disabled={ocupado} aria-label={`Navegador de ${r.nombre}`}
              onChange={e => hacer(() => api.botEditar(r.id, { navegador: e.target.value || null }), 'Navegador del reporte cambiado')}>
              <option value="">El general{general ? ` (${general.nombre})` : ''}</option>
              {navs.map(n => <option key={n.id} value={n.id}>{n.nombre} {versionCorta(n.version)}</option>)}
            </select>
            {r.navegador && !propio && <span className="text-xs text-warning">ya no está instalado</span>}
          </dd>
        </dl>

        {!r.descarga && <div className="text-xs text-warning flex gap-1.5 items-center"><Ico n="alert" className="w-4 h-4" />No se grabó ningún paso de descarga: vuelve a grabarlo y pulsa Exportar en el ERP.</div>}

        <div className="flex items-center gap-1.5 flex-wrap editable">
          <button className="btn btn-sm btn-primary" disabled={ocupado} onClick={() => hacer(() => api.bot('ejecutar', { ids: [r.id] }), `Descargando «${r.nombre}»…`)}><Ico n="download" className="w-4 h-4" />Descargar</button>
          <button className={`btn btn-sm btn-ghost ${verPasos ? 'btn-active' : ''}`} onClick={() => setVerPasos(!verPasos)}><Ico n="list" className="w-4 h-4" />{r.pasos.length} pasos</button>
          <button className="btn btn-sm btn-ghost ml-auto" disabled={ocupado} onClick={() => grabar({ id: r.id, nombre: r.nombre, url: r.url, tipo: r.tipo, modulo: r.modulo, navegador: r.navegador })}>
            <Ico n="record" className="w-4 h-4 text-error" />Volver a grabar</button>
          <button className="btn btn-sm btn-ghost text-error" disabled={ocupado} aria-label={`Borrar la grabación ${r.nombre}`}
            onClick={() => { if (confirm(`¿Borrar la grabación «${r.nombre}»? El bot deja de bajarlo. Los datos que ya se cargaron no se tocan.`)) hacer(() => api.botBorrar(r.id), 'Grabación borrada'); }}>
            <Ico n="x" className="w-4 h-4" />Borrar</button>
        </div>
        {verPasos && <Pasos pasos={r.pasos} />}
      </div>
    </article>
  );
}

function Pasos({ pasos, actual }: { pasos: { tipo: string; texto: string; desactivado?: boolean }[]; actual?: number }) {
  return (
    <ol className="relative space-y-1 before:absolute before:left-[11px] before:top-2 before:bottom-2 before:w-px before:bg-base-300">
      {pasos.map((p, k) => {
        const n = k + 1, hecho = actual !== undefined && n < actual, ahora = actual === n;
        return (
          <li key={k} className={`relative flex items-start gap-2.5 text-sm ${p.desactivado ? 'opacity-40 line-through' : ''} ${actual !== undefined && n > actual ? 'opacity-50' : ''}`}>
            <span className={`relative z-[1] w-6 h-6 rounded-full grid place-items-center shrink-0 border ${ahora ? 'bg-primary text-primary-content border-primary' : hecho ? 'bg-success text-success-content border-success' : 'bg-base-100 border-base-300'}`}>
              {ahora ? <span className="loading loading-spinner w-3" /> : <Ico n={hecho ? 'check' : ICO_PASO[p.tipo] ?? 'dots'} className="w-3.5 h-3.5" />}
            </span>
            <span className={`pt-0.5 ${ahora ? 'font-semibold' : ''}`}>{p.texto}</span>
          </li>
        );
      })}
    </ol>
  );
}

/* El período de las ventas: si el ERP elige las fechas con clics, el bot no las puede leer; se indican aquí una vez
   como regla («Meses» del ERP: del día 1 de hace N-1 meses hasta hoy) y se aplican en cada descarga. */
type Aviso = (t: string, k?: 'info' | 'success' | 'warning' | 'error') => void;
/* Se usa también en Primeros pasos, que se abre cuando todavía no hay datos (sin estado): ahí llega «aviso» por parámetro. */
export function PeriodoVentas({ r, abierto = false, aviso: avisoProp }: { r: ReporteBot; abierto?: boolean; aviso?: Aviso }) {
  const aviso: Aviso = useContext(Ctx)?.aviso ?? avisoProp ?? (t => alert(t));
  const qc = useQueryClient();
  const [ver, setVer] = useState(abierto);
  const [meses, setMeses] = useState<number | null>(r.periodo_rel?.meses ?? null);
  const [guardando, setGuardando] = useState(false);
  useEffect(() => setVer(abierto), [abierto]);
  // como el ERP: con N meses, Desde = día 1 del mes de hace N-1 meses y Hasta = hoy
  const fin = new Date(), ini = meses ? new Date(fin.getFullYear(), fin.getMonth() - (meses - 1), 1) : null;
  const f = (d: Date) => d.toLocaleDateString('es-DO', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const guardar = async () => {
    if (!meses) { aviso('Escribe cuántos «Meses» eliges en el ERP.', 'warning'); return; }
    setGuardando(true);
    try {
      const x = await api.botEditar(r.id, { periodo_rel: { meses } });
      aviso(x.recuperado ? 'Período guardado. Las ventas que ya bajaste se están cargando.' : x.corregidas ? `Período guardado. Se corrigieron las fechas de ${x.corregidas === 1 ? 'la carga que ya bajó' : `las ${x.corregidas} cargas que ya bajaron`}.` : 'Período guardado: se usa en cada descarga.', 'success');
      setVer(false); await qc.invalidateQueries();
    } catch (e) { aviso((e as Error).message, 'error'); } finally { setGuardando(false); }
  };
  if (!ver) return r.periodo_rel ? <button className="btn btn-xs btn-ghost ml-1" onClick={() => setVer(true)}>Cambiar fechas</button> : null;
  return (
    <div className="mt-2 rounded-lg border border-warning/50 bg-warning/5 p-3 space-y-2 text-sm editable">
      <div className="font-semibold">¿Cuántos «Meses» eliges en el ERP?</div>
      <div className="text-xs opacity-70">El Excel de ventas no trae las fechas. Pon el mismo número de «Meses» que eliges en facturación; se usa en cada descarga.</div>
      <label className="flex items-center gap-2">
        <span>Meses</span>
        <input type="number" min={1} max={120} placeholder="?" className="input input-sm w-20 num" value={meses ?? ''} onChange={e => setMeses(e.target.value ? Math.max(1, Math.min(120, Math.round(Number(e.target.value)) || 1)) : null)} aria-label="Meses que eliges en el ERP" />
      </label>
      {ini && <div className="text-xs opacity-70">Hoy sería: Desde <b>{f(ini)}</b> Hasta <b>{f(fin)}</b></div>}
      <button className="btn btn-sm btn-primary" disabled={guardando || !meses} onClick={guardar}>{guardando ? <span className="loading loading-spinner loading-xs" /> : <Ico n="check" className="w-4 h-4" />}Guardar fechas</button>
    </div>
  );
}

/* ---------- opciones del bot (navegador, ventana, modo lento): un menú pequeño ---------- */
function OpcionesBot({ B, hacer }: { B: EstadoBot; hacer: Hacer }) {
  const navs = (B.navegadores ?? []).filter(n => n.compatible);
  const [prueba, setPrueba] = useState<PruebaNavegador | 'probando' | null>(null);
  const probar = async () => {
    setPrueba('probando');
    try { setPrueba(await api.probarNavegador(B.navegador!)); } catch (e) { setPrueba({ navegador: B.navegador!, ok: false, version: null, segundos: 0, error: (e as Error).message }); }
  };
  return (
    <details className="dropdown dropdown-end">
      <summary className="btn btn-ghost border border-base-300 list-none" aria-label="Opciones del bot"><Ico n="gear" className="w-4 h-4" />Opciones</summary>
      <div className="dropdown-content z-30 mt-1 w-80 rounded-box bg-base-100 border border-base-300 shadow-2xl p-4 space-y-4 text-sm">
        <label className="block"><span className="text-xs font-semibold opacity-70">Navegador</span>
          <span className="flex gap-2 mt-1 items-center">
            <select className="select select-sm flex-1" value={B.navegador ?? ''} onChange={e => { setPrueba(null); hacer(() => api.bot('config', { navegador: e.target.value })); }} aria-label="Navegador del bot">
              {navs.map(n => <option key={n.id} value={n.id}>{n.nombre} {n.version?.split('.')[0] ?? ''}</option>)}</select>
            <button className="btn btn-sm btn-ghost border border-base-300" disabled={prueba === 'probando' || !B.navegador} onClick={probar}>
              {prueba === 'probando' ? <span className="loading loading-spinner loading-xs" /> : null}Probar</button></span>
          {prueba && prueba !== 'probando' && <span className={`block text-xs mt-1 ${prueba.ok ? 'text-success' : 'text-error'}`}>{prueba.ok ? `Funciona (abrió en ${prueba.segundos} s).` : `No abrió: ${prueba.error}`}</span>}
        </label>
        <label className="flex items-center justify-between gap-3 cursor-pointer"><span>Ver la ventana al descargar<span className="block text-[11px] opacity-60">Si no, trabaja sin abrir ventanas.</span></span>
          <input type="checkbox" className="toggle toggle-sm" checked={!!B.ver_navegador} onChange={e => hacer(() => api.bot('config', { ver_navegador: e.target.checked }))} /></label>
        <label className="flex items-center justify-between gap-3 cursor-pointer"><span>Modo lento<span className="block text-[11px] opacity-60">Si el ERP tarda y el bot falla.</span></span>
          <input type="checkbox" className="toggle toggle-sm" checked={!!B.lento} onChange={e => hacer(() => api.bot('config', { lento: e.target.checked }))} /></label>
        <div className="text-[11px] opacity-60 flex gap-1.5"><Ico n="key" className="w-4 h-4 shrink-0" />Las contraseñas del ERP se guardan en Windows, nunca en la app.</div>
      </div>
    </details>
  );
}

/* ---------- agregar reporte: dirección y módulo; lo que trae se reconoce solo al descargar ---------- */
function NuevoReporte({ navs, general, onCerrar, onGrabar }: { navs: NavegadorBot[]; general?: NavegadorBot; onCerrar: () => void; onGrabar: (d: object) => void }) {
  const { modulo: moduloApp } = useEstado();
  const [modulo, setModulo] = useState<Modulo>(moduloApp);
  const [nombre, setNombre] = useState('');
  const [url, setUrl] = useState('');
  const [nav, setNav] = useState('');
  const urlOk = /^https?:\/\/\S+$/.test(url.trim());
  const Paso = ({ n, t, children }: { n: number; t: string; children: ReactNode }) => (
    <li className="flex gap-3"><span className="w-7 h-7 rounded-full bg-primary text-primary-content grid place-items-center text-sm font-bold shrink-0">{n}</span>
      <div><div className="font-semibold">{t}</div><div className="text-sm opacity-70">{children}</div></div></li>);
  return (
    <Ventana ceja="Bot del ERP" titulo="Agregar reporte" sub="Le enseñas una vez cómo sacarlo y después lo baja solo" onCerrar={onCerrar} ancho="max-w-2xl">
      <div className="p-6 space-y-5">
        <ol className="space-y-3 rounded-box bg-base-200/50 p-4">
          <Paso n={1} t="Pulsas «Grabar»">Se abre una ventana del navegador <b>en la PC de la app</b>, en la dirección de abajo.</Paso>
          <Paso n={2} t="Sacas el reporte como siempre">Entras al ERP, eliges las fechas y los filtros y pulsas <b>Exportar a Excel</b>.</Paso>
          <Paso n={3} t="La app reconoce lo que bajó">Te dice si es <b>Ventas</b>, <b>Existencia</b> o la <b>Lista de precios</b>. No hay que elegirlo.</Paso>
          <Paso n={4} t="Cierras la ventana">O pulsas «Terminar y guardar». Desde ahí el bot lo baja solo.</Paso>
        </ol>

        <label className="block">
          <span className="text-sm font-semibold">Dirección del ERP donde empieza el reporte</span>
          <span className={`input w-full mt-1 ${url && !urlOk ? 'input-error' : ''}`}><Ico n="globe" className="w-4 h-4 opacity-50" />
            <input className="grow" autoFocus value={url} onChange={e => setUrl(e.target.value)} placeholder="https://…" aria-label="Dirección del ERP" /></span>
          <span className="text-xs opacity-60 block mt-1">{url && !urlOk ? 'Tiene que empezar con http:// o https://' : 'Cópiala de la barra de direcciones del ERP (la pantalla del reporte o la de entrar).'}</span>
        </label>

        <div>
          <div className="text-sm font-semibold">¿De qué módulo?</div>
          <div className="text-xs opacity-60 mb-1.5">Para ventas y existencia. Si es la lista de precios, da igual.</div>
          <div className="grid grid-cols-3 gap-2">{(Object.keys(MODULOS) as Modulo[]).map(m => (
            <button key={m} className={`btn ${modulo === m ? 'btn-primary' : 'btn-ghost border border-base-300'}`} aria-pressed={modulo === m} onClick={() => setModulo(m)}>{MODULOS[m]}</button>))}</div>
        </div>

        <details className="text-sm">
          <summary className="cursor-pointer opacity-70">Opciones (nombre y navegador)</summary>
          <div className="space-y-3 mt-3">
            <label className="block"><span className="text-xs font-semibold">Nombre</span>
              <input className="input input-sm w-full mt-1" value={nombre} maxLength={80} onChange={e => setNombre(e.target.value)} placeholder="Se pone solo según lo que bajes (ej.: Ventas · Equipos propios)" /></label>
            <div><div className="text-xs font-semibold mb-1">Navegador</div>
              <div className="flex flex-wrap gap-2">
                <button className={`btn btn-sm ${nav === '' ? 'btn-primary' : 'btn-ghost border border-base-300'}`} onClick={() => setNav('')}>
                  {general && <LogoNav id={general.id} tam="w-4 h-4 text-[9px]" />}El general{general ? ` (${general.nombre})` : ''}</button>
                {navs.filter(n => n.compatible && n.id !== general?.id).map(n => (
                  <button key={n.id} className={`btn btn-sm ${nav === n.id ? 'btn-primary' : 'btn-ghost border border-base-300'}`} onClick={() => setNav(n.id)}><LogoNav id={n.id} tam="w-4 h-4 text-[9px]" />{n.nombre}</button>))}
              </div></div>
          </div>
        </details>

        <div className="flex gap-2 pt-1">
          <button className="btn btn-ghost" onClick={onCerrar}>Cancelar</button>
          <button className="btn btn-primary ml-auto" disabled={!urlOk} onClick={() => onGrabar({ nombre: nombre.trim() || undefined, modulo, url: url.trim(), navegador: nav || null })}>
            <Ico n="record" className="w-4 h-4" />Grabar</button>
        </div>
      </div>
    </Ventana>
  );
}

/* ---------- lo que está haciendo ahora ---------- */
function Reloj({ desde }: { desde?: string }) {
  const [, setT] = useState(0);
  useEffect(() => { const i = setInterval(() => setT(x => x + 1), 1000); return () => clearInterval(i); }, []);
  return <span className="num">{desde ? duracion(desde, new Date().toISOString()) : ''}</span>;
}

export function EnCurso({ p, reportes, hacer }: { p: ProgresoBot; reportes: ReporteBot[]; hacer: Hacer }) {
  const [valores, setValores] = useState<Record<string, string>>({});
  const [recordar, setRecordar] = useState(true);
  const fin = !p.ocupado;
  const grabando = p.modo === 'grabando';
  const rep = reportes.find(r => r.id === p.reporte_id);
  const cola = p.cola ?? [];
  const idx = p.reporte ? cola.indexOf(p.reporte) : -1;
  const bien = p.resultado === 'ok' || (!grabando && !p.resultado);
  return (
    <section className={`rounded-box border-2 bg-base-100 overflow-hidden ${fin ? (bien ? 'border-success/50' : 'border-warning/60') : grabando ? 'border-error/50' : 'border-primary/50'}`}>
      <div className={`px-5 py-3 flex items-center gap-3 flex-wrap ${fin ? '' : grabando ? 'bg-error/5' : 'bg-primary/5'}`}>
        {!fin && grabando && <span className="relative flex w-3 h-3"><span className="absolute inset-0 rounded-full bg-error animate-ping opacity-70" /><span className="relative w-3 h-3 rounded-full bg-error" /></span>}
        {!fin && !grabando && <span className="loading loading-spinner loading-sm text-primary" />}
        {fin && <Ico n={bien ? 'check' : 'alert'} className={`w-5 h-5 ${bien ? 'text-success' : 'text-warning'}`} />}
        <div>
          <div className="font-bold">{grabando ? (fin ? 'Grabación terminada' : `Grabando «${p.reporte}»`) : fin ? 'Descarga terminada' : `Descargando «${p.reporte}»`}</div>
          <div className="text-xs opacity-60 flex gap-2 flex-wrap">{p.navegador && <span>con {p.navegador}</span>}{!fin && p.inicio && <span>· <Reloj desde={p.inicio} /></span>}
            {!grabando && !fin && p.total ? <span>· paso {p.paso} de {p.total}</span> : null}{p.pausado && <span className="text-warning font-semibold">· en pausa</span>}</div>
        </div>
        <div className="ml-auto flex gap-1.5 editable">
          {grabando && !fin && <><button className="btn btn-sm btn-primary" onClick={() => hacer(() => api.bot('terminar', { guardar: true }))}><Ico n="check" className="w-4 h-4" />Terminar y guardar</button>
            <button className="btn btn-sm btn-ghost" onClick={() => hacer(() => api.bot('terminar', { guardar: false }))}>Descartar</button></>}
          {!grabando && !fin && <>{p.pausado ? <button className="btn btn-sm" onClick={() => hacer(() => api.bot('continuar'))}><Ico n="play" className="w-4 h-4" />Continuar</button>
            : <button className="btn btn-sm" onClick={() => hacer(() => api.bot('pausar'))}><Ico n="pause" className="w-4 h-4" />Pausar</button>}
            <button className="btn btn-sm btn-ghost text-error" onClick={() => hacer(() => api.bot('cancelar'))}>Cancelar</button></>}
        </div>
      </div>
      {!grabando && !fin && p.total ? <progress className="progress progress-primary w-full h-1 block rounded-none" value={p.paso ?? 0} max={p.total} /> : null}

      <div className="p-5 space-y-3">
        {p.acceso && <div className="rounded-box bg-warning/10 border border-warning/40 p-4 editable">
          <div className="font-semibold flex items-center gap-2"><Ico n="key" className="w-4 h-4" />«{p.acceso.sitio}» pide iniciar sesión</div>
          {p.acceso.mensaje && <div className="text-xs opacity-70 mt-0.5">{p.acceso.mensaje}</div>}
          <div className="flex gap-2 mt-3 flex-wrap items-center">{p.acceso.campos.map((c, k) => { const clave = c.clave ?? c.nombre ?? String(k); return (
            <input key={clave} className="input input-sm w-56" type={c.tipo === 'clave' ? 'password' : 'text'} placeholder={c.etiqueta ?? clave} autoComplete="off"
              value={valores[clave] ?? c.valor ?? ''} onChange={e => setValores(v => ({ ...v, [clave]: e.target.value }))} />); })}
            <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" className="checkbox checkbox-xs" checked={recordar} onChange={e => setRecordar(e.target.checked)} />Recordar (se guarda en Windows)</label>
            <button className="btn btn-sm btn-primary" onClick={() => hacer(() => api.bot('acceso', { valores, recordar }))}>Entrar</button></div></div>}

        {cola.length > 1 && <div className="flex gap-1.5 flex-wrap items-center text-xs"><span className="opacity-60 mr-1">En cola:</span>{cola.map((c, k) => (
          <span key={c + k} className={`badge badge-sm gap-1 ${k < idx || fin ? 'badge-success badge-soft' : k === idx ? 'badge-primary' : 'badge-ghost'}`}>{(k < idx || fin) && <Ico n="check" className="w-3 h-3" />}{c}</span>))}</div>}

        {!fin && p.texto && <div className="text-sm">{p.texto}</div>}
        {p.mensaje && <div className={`text-sm ${p.resultado === 'ok' ? 'text-success' : p.resultado ? 'text-warning' : ''}`}>{p.mensaje}</div>}

        {grabando && <Comprobacion p={p} />}
        {grabando && (p.pasos?.length ?? 0) > 0 && <details open={!fin}><summary className="text-sm cursor-pointer opacity-70">Pasos grabados ({p.pasos!.length})</summary>
          <div className="max-h-56 overflow-auto fino pr-1 mt-2"><Pasos pasos={p.pasos!} /></div></details>}

        {!grabando && !fin && rep && <div className="max-h-64 overflow-auto fino pr-1"><Pasos pasos={rep.pasos} actual={p.paso ?? 0} /></div>}

        {(p.lineas?.length ?? 0) > 0 && <details><summary className="text-xs opacity-60 cursor-pointer">Detalle técnico</summary>
          <div className="text-[11px] font-mono opacity-70 max-h-40 overflow-auto fino mt-1 bg-base-200/50 rounded p-2">{p.lineas!.slice(-25).map((l, k) => <div key={k}>{l}</div>)}</div></details>}
      </div>
    </section>
  );
}

/* Mientras graba: qué falta y qué se reconoció de lo que bajó */
export function Comprobacion({ p }: { p: ProgresoBot }) {
  const fin = !p.ocupado, d = p.descarga, n = p.pasos?.length ?? 0;
  const estado = (ok: boolean | null, t: ReactNode, sub?: ReactNode) => (
    <li className="flex gap-3 items-start">
      <span className={`w-6 h-6 rounded-full grid place-items-center shrink-0 ${ok === true ? 'bg-success text-success-content' : ok === false ? 'bg-warning text-warning-content' : 'bg-base-300'}`}>
        {ok === true ? <Ico n="check" className="w-3.5 h-3.5" /> : ok === false ? <Ico n="alert" className="w-3.5 h-3.5" /> : <span className="loading loading-dots w-3" />}</span>
      <div><div className="text-sm font-medium">{t}</div>{sub && <div className="text-xs opacity-70">{sub}</div>}</div></li>);
  return (
    <ul className="space-y-2.5 rounded-box bg-base-200/50 p-4" aria-live="polite">
      {p.abierto ? estado(true, 'Se abrió el navegador', 'Hazlo en esa ventana, en la PC de la app. Si no la ves, búscala en la barra de tareas.')
        : estado(fin ? false : null, fin ? 'No se pudo abrir el navegador' : 'Abriendo el navegador…', fin ? p.mensaje : 'Tarda unos segundos.')}
      {estado(n > 1 ? true : null, n > 1 ? `Grabando tus pasos (${n})` : 'Esperando tus pasos…', 'Ve despacio: cada clic y lo que escribas se vuelve un paso. Las fechas se guardan como «hace N días» o «ayer».')}
      {!d ? estado(fin ? false : null, fin ? 'No se descargó ningún Excel' : 'Esperando que descargues el Excel…', 'Pulsa Exportar / Descargar en el ERP.')
        : d.tipo && !d.problema ? estado(true, <>Reconocido: <b>{d.texto}</b></>, d.archivo)
        : estado(false, d.tipo ? <>Bajó: <b>{d.texto}</b>, pero no cuadra</> : 'No se reconoce lo que bajó', d.problema ?? d.archivo)}
      {!fin && estado(null, 'Cuando termine la descarga, cierra la ventana o pulsa «Terminar y guardar»')}
    </ul>
  );
}

/* ---------- historial ---------- */
function Historial({ descargas }: { descargas: DescargaBot[] }) {
  const [filtro, setFiltro] = useState<'todas' | 'ok' | 'error'>('todas');
  const lista = descargas.filter(d => filtro === 'todas' || (filtro === 'ok' ? d.estado === 'ok' : d.estado === 'error' || d.estado === 'cancelada')).slice(0, 15);
  const grupos: [string, DescargaBot[]][] = [];
  for (const d of lista) { const g = dia(d.inicio); const ult = grupos[grupos.length - 1]; if (ult && ult[0] === g) ult[1].push(d); else grupos.push([g, [d]]); }
  const nErr = descargas.filter(d => d.estado === 'error' || d.estado === 'cancelada').length;
  return (
    <section className="rounded-box bg-base-100 border border-base-300">
      <div className="px-4 py-3 border-b border-base-300 flex items-center gap-2 flex-wrap">
        <div><div className="font-bold">Descargas del bot</div><div className="text-xs opacity-60">Las últimas, con lo que bajó cada una</div></div>
        <div className="join ml-auto">{([['todas', 'Todas'], ['ok', 'Bien'], ['error', `Con problema${nErr ? ` (${nErr})` : ''}`]] as const).map(([k, t]) => (
          <button key={k} className={`btn btn-xs join-item ${filtro === k ? 'btn-primary' : 'btn-ghost border border-base-300'}`} onClick={() => setFiltro(k)}>{t}</button>))}</div>
      </div>
      {!lista.length ? <div className="p-8 text-sm opacity-60 text-center">{descargas.length ? 'Nada con ese filtro.' : 'Todavía no se ha descargado nada.'}</div> :
      <div className="p-4 space-y-4 max-h-[560px] overflow-auto fino">{grupos.map(([g, ds]) => (
        <div key={g}>
          <div className="text-[11px] uppercase tracking-wider font-semibold opacity-50 mb-2 first-letter:uppercase">{g}</div>
          <ol className="relative space-y-3 before:absolute before:left-[7px] before:top-1 before:bottom-1 before:w-px before:bg-base-300">{ds.map(d => (
            <li key={d.id} className="relative pl-6">
              <span className={`absolute left-0 top-1 w-[15px] h-[15px] rounded-full ring-4 ring-base-100 ${EST[d.estado]?.punto ?? 'bg-base-300'}`} />
              <div className="flex items-baseline gap-2 flex-wrap">
                <span className="font-semibold text-sm">{d.reporte}</span>
                <span className={`badge badge-xs ${EST[d.estado]?.badge ?? 'badge-ghost'}`}>{EST[d.estado]?.txt ?? d.estado}</span>
                <span className="text-xs opacity-60 ml-auto num">{hora(new Date(d.inicio))}{duracion(d.inicio, d.fin) ? ` · ${duracion(d.inicio, d.fin)}` : ''}{d.navegador ? ` · ${d.navegador}` : ''}</span>
              </div>
              {d.mensaje && <div className={`text-xs mt-0.5 ${d.estado === 'error' ? 'text-error' : 'opacity-75'}`}>{d.mensaje}</div>}
              {d.archivos.length > 0 && <div className="flex gap-1 flex-wrap mt-1">{d.archivos.map(a => <span key={a} className="badge badge-sm badge-ghost gap-1 font-mono text-[10px]"><Ico n="download" className="w-3 h-3" />{a}</span>)}</div>}
            </li>))}</ol>
        </div>))}</div>}
    </section>
  );
}

/* ---------- carpeta de descargas: discreta, y se puede elegir dónde se guardan las hojas que baja ---------- */
function Entrada({ E }: { E: EstadoEntrada }) {
  const { aviso, modulo } = useEstado();
  const qc = useQueryClient();
  const [elegir, setElegir] = useState(false);
  const [eligiendo, setEligiendo] = useState(false);
  const [ver, setVer] = useState(false);
  const usar = async (ruta: string | null) => {
    try { await api.cambiarCarpetaEntrada(ruta); await qc.invalidateQueries({ queryKey: ['entrada'] }); await qc.invalidateQueries({ queryKey: ['bot'] }); aviso(ruta ? `Las hojas se guardarán en ${ruta}` : 'Se vuelve a usar la carpeta de siempre', 'success'); setElegir(false); }
    catch (e) { aviso((e as Error).message, 'error'); }
  };
  // en la PC de la app se abre el selector de carpetas de Windows; desde otra PC, el buscador de la app
  const cambiar = async () => {
    setEligiendo(true);
    try { const r = await api.elegirCarpetaWindows(E.ruta); if (r.ruta) await usar(r.ruta); }
    catch (e) { if (/solo se abre en la PC/.test((e as Error).message)) setElegir(true); else aviso((e as Error).message, 'error'); }
    finally { setEligiendo(false); }
  };
  const input = useRef<HTMLInputElement>(null);
  const subir = async (files: FileList | null) => {
    if (!files?.length) return;
    const fd = new FormData(); [...files].slice(0, 2).forEach(f => fd.append('archivo', f, f.name));
    fd.append('modulo_existencia', modulo);   // la existencia es del módulo en el que estás
    // lo importado a mano ya está en uso: se refresca todo
    try { await api.subirEntrada(fd); await qc.invalidateQueries(); } catch (e) { aviso((e as Error).message, 'error'); }
    finally { if (input.current) input.current.value = ''; }
  };
  return (
    <section className="rounded-box bg-base-100 border border-base-300">
      <div className="px-4 py-2.5 flex items-center gap-3 flex-wrap text-sm editable">
        <Ico n="folder" className="w-5 h-5 opacity-60 shrink-0" />
        <span className="opacity-70">Las hojas que baja se guardan en</span>
        <code className="text-xs bg-base-200 rounded px-2 py-1 truncate max-w-[32rem]" title={E.ruta}>{E.ruta}</code>
        {E.pendientes.length > 0 && <span className="badge badge-warning badge-sm">{E.pendientes.length} esperando pareja</span>}
        {E.errores.length > 0 && <span className="badge badge-error badge-sm">{E.errores.length} con error</span>}
        <div className="ml-auto flex gap-1">
          <button className="btn btn-xs btn-ghost border border-base-300" disabled={eligiendo} onClick={cambiar} title="Abre el selector de carpetas de Windows">
            {eligiendo ? <><span className="loading loading-spinner loading-xs" />Elige la carpeta en la ventana de Windows…</> : <><Ico n="folder" className="w-3.5 h-3.5" />Cambiar carpeta</>}</button>
          <button className="btn btn-xs btn-ghost" onClick={() => input.current?.click()} title="Subir a mano un Excel del ERP"><Ico n="upload" className="w-3.5 h-3.5" />Subir</button>
          <button className="btn btn-xs btn-ghost" onClick={async () => { try { await api.revisarEntrada(); await qc.invalidateQueries({ queryKey: ['entrada'] }); } catch (e) { aviso((e as Error).message, 'error'); } }} title="Revisar ahora la carpeta"><Ico n="refresh" className="w-3.5 h-3.5" /></button>
          {E.ultimos.length > 0 && <button className="btn btn-xs btn-ghost" aria-expanded={ver} onClick={() => setVer(v => !v)}>{ver ? 'Ocultar' : 'Lo último'}</button>}
        </div>
        <input ref={input} type="file" accept=".xlsx,.xls" multiple className="hidden" onChange={e => subir(e.target.files)} />
      </div>
      {ver && <ul className="border-t border-base-300 divide-y divide-base-300/70 px-4">{E.ultimos.slice(0, 8).map((h, k) => (
        <li key={k} className="py-2 flex gap-2.5 items-start text-xs">
          <span className={`w-2 h-2 rounded-full mt-1 shrink-0 ${EST[h.estado]?.punto ?? 'bg-base-300'}`} />
          <span className="font-medium truncate max-w-64" title={h.archivo}>{h.archivo}</span>
          <span className={`flex-1 ${h.estado === 'error' ? 'text-error' : 'opacity-70'}`}>{h.mensaje}</span>
          <span className="opacity-60 whitespace-nowrap">{cuando(h.fecha)}</span></li>))}</ul>}
      {elegir && <ElegirCarpeta actual={E.ruta} onCerrar={() => setElegir(false)} onElegida={usar} />}
    </section>
  );
}

/* Elegir una carpeta de la PC de la app (solo se ven carpetas) */
function ElegirCarpeta({ actual, onCerrar, onElegida }: { actual: string; onCerrar: () => void; onElegida: (ruta: string | null) => void }) {
  const [ruta, setRuta] = useState(actual);
  const [escrita, setEscrita] = useState(actual);
  const q = useQuery({ queryKey: ['carpetas', ruta], queryFn: () => api.carpetas(ruta) });
  useEffect(() => { if (q.data) setEscrita(q.data.ruta); }, [q.data]);
  const unir = (base: string, nombre: string) => base.replace(/[\\/]+$/, '') + '\\' + nombre;
  return (
    <Ventana ceja="Bot ERP" titulo="¿Dónde se guardan las hojas que baja?" sub="Elige una carpeta de esta PC. Ahí llegan los Excel; lo cargado se archiva en «procesados» dentro de ella." onCerrar={onCerrar} ancho="max-w-xl">
      <div className="p-5 space-y-3 editable">
        <div className="flex gap-2">
          <input className="input input-sm flex-1 font-mono text-xs" value={escrita} onChange={e => setEscrita(e.target.value)} onKeyDown={e => e.key === 'Enter' && setRuta(escrita)} aria-label="Carpeta" />
          <button className="btn btn-sm btn-ghost border border-base-300" onClick={() => setRuta(escrita)}>Ir</button>
        </div>
        <div className="flex gap-1 flex-wrap">
          {q.data?.padre && <button className="btn btn-xs btn-ghost border border-base-300" onClick={() => setRuta(q.data!.padre!)}><Ico n="arrowLeft" className="w-3.5 h-3.5" />Subir</button>}
          <button className="btn btn-xs btn-ghost" onClick={() => setRuta(q.data?.inicio ?? '')}>Mi carpeta</button>
          {q.data?.unidades.map(u => <button key={u} className="btn btn-xs btn-ghost" onClick={() => setRuta(u)}>{u}</button>)}
        </div>
        <div className="rounded-box border border-base-300 h-64 overflow-auto fino">
          {q.isLoading ? <div className="p-4"><span className="loading loading-spinner loading-sm" /></div>
            : q.isError ? <div className="p-4 text-sm text-error">{(q.error as Error).message}</div>
            : !q.data!.carpetas.length ? <div className="p-4 text-sm opacity-60">No hay carpetas dentro. Puedes usar esta.</div>
            : <ul>{q.data!.carpetas.map(c => (
              <li key={c}><button className="w-full text-left px-3 py-1.5 text-sm hover:bg-base-200 flex items-center gap-2 cursor-pointer" onDoubleClick={() => setRuta(unir(q.data!.ruta, c))} onClick={() => setEscrita(unir(q.data!.ruta, c))}>
                <Ico n="folder" className="w-4 h-4 opacity-60" />{c}</button></li>))}</ul>}
        </div>
        <div className="text-[11px] opacity-60">Clic para elegir, doble clic para entrar. Si escribes una carpeta que no existe, se crea.</div>
        <div className="flex gap-2 items-center">
          <button className="btn btn-sm btn-ghost" onClick={() => onElegida(null)}>Usar la de siempre</button>
          <button className="btn btn-sm btn-ghost ml-auto" onClick={onCerrar}>Cancelar</button>
          <button className="btn btn-sm btn-primary" disabled={!escrita.trim()} onClick={() => onElegida(escrita.trim())}><Ico n="check" className="w-4 h-4" />Usar esta carpeta</button>
        </div>
      </div>
    </Ventana>
  );
}
