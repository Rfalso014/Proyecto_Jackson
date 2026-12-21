import { useEffect, useId, useRef, useState, type DragEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { MODULOS, type Modulo } from '@baldera/core/tipos';
import { api, type HechoEntrada, type HojaReconocida, type ReporteBot, type TipoBot } from '../api.ts';
import { EnCurso } from './Archivos.tsx';
import { hayNuevos, useNuevos } from './Nuevos.tsx';
import { Ico, Ventana } from './ui.tsx';
import { limpiarPantallas, listaLimpia, moduloLimpio, mostrarDeNuevo, useLimpieza } from '../limpieza.ts';

/* «Reportes» (botón de arriba): dos secciones.
   · Descargar con el bot: cada reporte por separado o todos juntos.
   · Importar a mano: se sueltan los Excel del ERP y la app reconoce cada uno (ventas, existencia o lista de precios). */

type Aviso = (t: string, k?: 'info' | 'success' | 'warning' | 'error') => void;
type Seccion = 'bot' | 'mano';
const TIPO: Record<TipoBot, { nombre: string; ico: string; color: string }> = {
  ventas: { nombre: 'Ventas', ico: 'chart', color: 'text-primary bg-primary/10' },
  existencia: { nombre: 'Existencia', ico: 'store', color: 'text-secondary bg-secondary/10' },
  precios: { nombre: 'Lista de precios', ico: 'tag', color: 'text-accent bg-accent/10' },
};
const ORDEN: Record<string, number> = { ventas: 0, existencia: 1, precios: 2 };
const corta = (s?: string | null) => s ? new Date(s.length === 10 ? s + 'T00:00' : s).toLocaleDateString('es-DO', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
function hace(s?: string) {
  if (!s) return '';
  const m = Math.round((Date.now() - Date.parse(s)) / 60000);
  return m < 1 ? 'ahora' : m < 60 ? `hace ${m} min` : m < 1440 ? `hace ${Math.round(m / 60)} h` : `hace ${Math.round(m / 1440)} d`;
}

export function VentanaReportes({ aviso, modulo, onCerrar, onGrabar, onIrBot }: { aviso: Aviso; modulo: Modulo; onCerrar: () => void; onGrabar: () => void; onIrBot: () => void }) {
  const [sec, setSec] = useState<Seccion>(() => (localStorage.getItem('reportesSeccion') as Seccion) || 'bot');
  const elegir = (s: Seccion) => { setSec(s); localStorage.setItem('reportesSeccion', s); };
  const SECCIONES: [Seccion, string, string][] = [['bot', 'bot', 'Descargar con el bot'], ['mano', 'upload', 'Importar a mano']];
  return (
    <Ventana ceja="Reportes del ERP" titulo="Bajar o importar los reportes" sub="Ventas, existencia y lista de precios. Lo que importas a mano se usa al momento; lo de antes pasa al Histórico." onCerrar={onCerrar} ancho="max-w-3xl">
      <div className="px-6 pt-4">
        <div role="tablist" aria-label="Cómo traer los reportes" className="tabs tabs-box w-full">
          {SECCIONES.map(([s, ico, t]) => (
            <button key={s} role="tab" aria-selected={sec === s} aria-controls={`sec-${s}`} onClick={() => elegir(s)}
              className={`tab flex-1 gap-2 cursor-pointer ${sec === s ? 'tab-active font-semibold' : ''}`}><Ico n={ico} className="w-4 h-4" />{t}</button>))}
        </div>
      </div>
      <div id={`sec-${sec}`} role="tabpanel" className="p-6 pt-4">
        {sec === 'bot' ? <ConBot aviso={aviso} onGrabar={onGrabar} onIrBot={onIrBot} /> : <AMano aviso={aviso} modulo={modulo} />}
      </div>
    </Ventana>
  );
}

/* ---------- descargar con el bot ---------- */
function ConBot({ aviso, onGrabar, onIrBot }: { aviso: Aviso; onGrabar: () => void; onIrBot: () => void }) {
  const qc = useQueryClient();
  const qB = useQuery({ queryKey: ['bot'], queryFn: api.botEstado, refetchInterval: 4000 });
  const ocupado = !!qB.data?.ocupado;
  const qP = useQuery({ queryKey: ['botProgreso'], queryFn: api.botProgreso, refetchInterval: q => (q.state.data?.ocupado || ocupado ? 1000 : 5000), enabled: !!qB.data?.disponible });
  const hacer = async (fn: () => Promise<unknown>, ok?: string) => {
    try { await fn(); if (ok) aviso(ok, 'success'); } catch (e) { aviso((e as Error).message, 'error'); }
    await Promise.all([qc.invalidateQueries({ queryKey: ['bot'] }), qc.invalidateQueries({ queryKey: ['botProgreso'] })]);
  };

  if (qB.isLoading) return <div className="py-10 grid place-items-center"><span className="loading loading-spinner" /></div>;
  const B = qB.data, P = qP.data;
  if (!B) return <div className="alert alert-error text-sm">{(qB.error as Error)?.message ?? 'No se pudo leer el bot.'}</div>;
  if (!B.disponible) return <div className="alert alert-soft alert-warning text-sm"><Ico n="alert" /><div><div className="font-semibold">El bot no está disponible</div>{B.motivo}</div></div>;

  const reportes = [...B.reportes].sort((a, b) => (ORDEN[a.tipo ?? ''] ?? 9) - (ORDEN[b.tipo ?? ''] ?? 9) || a.nombre.localeCompare(b.nombre));
  const activos = reportes.filter(r => r.activo);
  const enCurso = P && (P.ocupado || (P.mensaje && P.fin && Date.now() - Date.parse(P.fin) < 120_000));

  if (!reportes.length) return (
    <div className="text-center py-8 space-y-3">
      <span className="w-12 h-12 rounded-2xl grid place-items-center mx-auto bg-base-200"><Ico n="bot" className="w-6 h-6 opacity-70" /></span>
      <div className="font-semibold">El bot todavía no sabe sacar ningún reporte</div>
      <div className="text-sm opacity-70 max-w-md mx-auto">Enséñale una vez: pulsas «Grabar», sacas el reporte del ERP como siempre y desde ahí lo baja solo.</div>
      <button className="btn btn-primary btn-sm" onClick={onGrabar}><Ico n="record" className="w-4 h-4" />Grabar los reportes</button>
    </div>);

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3 flex-wrap">
        <div className="text-sm opacity-70">{reportes.length} {reportes.length === 1 ? 'reporte grabado' : 'reportes grabados'}. Bájalos uno por uno o todos juntos.</div>
        <button className="btn btn-primary btn-sm ml-auto" disabled={ocupado || !activos.length} onClick={() => hacer(() => api.bot('ejecutar', {}), `Descargando ${activos.length === 1 ? 'el reporte' : `los ${activos.length} reportes`}…`)}>
          <Ico n="download" className="w-4 h-4" />Descargar todos{activos.length ? ` (${activos.length})` : ''}</button>
      </div>

      {enCurso && <EnCurso p={P!} reportes={B.reportes} hacer={hacer} />}

      <ul className="rounded-box border border-base-300 divide-y divide-base-300">
        {reportes.map(r => <Fila key={r.id} r={r} ultima={B.descargas.find(d => d.reporte_id === r.id && d.estado !== 'en_curso')} ocupado={ocupado} enCurso={!!P?.ocupado && P.reporte_id === r.id}
          descargar={() => hacer(() => api.bot('ejecutar', { ids: [r.id] }), `Descargando «${r.nombre}»…`)} />)}
      </ul>

      <div className="flex gap-2 flex-wrap text-sm">
        <button className="btn btn-ghost btn-sm" disabled={ocupado} onClick={onGrabar}><Ico n="record" className="w-4 h-4 text-error" />Grabar o volver a grabar</button>
        <button className="btn btn-ghost btn-sm ml-auto" onClick={onIrBot}>Más opciones en Bot ERP<Ico n="arrowRight" className="w-4 h-4" /></button>
      </div>
    </div>
  );
}

function Fila({ r, ultima, ocupado, enCurso, descargar }: { r: ReporteBot; ultima?: { estado: string; fin?: string; inicio: string; mensaje: string }; ocupado: boolean; enCurso: boolean; descargar: () => void }) {
  const t = r.tipo ? TIPO[r.tipo] : null;
  const periodo = r.periodo?.desde && r.periodo?.hasta ? `${corta(r.periodo.desde)} – ${corta(r.periodo.hasta)}` : r.tipo === 'ventas' ? null : 'lo de hoy';
  const ok = ultima?.estado === 'ok';
  return (
    <li className={`flex items-center gap-3 px-4 py-3 ${r.activo ? '' : 'opacity-60'}`}>
      <span className={`w-9 h-9 rounded-xl grid place-items-center shrink-0 ${t?.color ?? 'bg-base-200'}`}><Ico n={t?.ico ?? 'list'} className="w-4 h-4" /></span>
      <div className="min-w-0 flex-1">
        <div className="font-semibold truncate" title={r.nombre}>{r.nombre}
          {r.modulo && !r.nombre.includes(MODULOS[r.modulo]) && <span className="badge badge-outline badge-sm ml-2 align-middle">{MODULOS[r.modulo]}</span>}
          {!r.modulo && r.tipo !== 'existencia' && <span className="badge badge-ghost badge-sm ml-2 align-middle">Todos los módulos</span>}</div>
        <div className="text-xs opacity-70 flex gap-x-3 flex-wrap">
          {periodo ? <span>Baja: {periodo}</span> : <span className="text-warning">Falta indicar los «Meses» (en Bot ERP)</span>}
          {ultima ? <span className={ok ? '' : 'text-warning'} title={ultima.mensaje}>Última vez: {hace(ultima.fin ?? ultima.inicio)} · {ok ? 'bien' : ultima.estado === 'cancelada' ? 'cancelada' : 'con error'}</span> : <span>Nunca se ha bajado</span>}
          {!r.activo && <span>No entra en «Descargar todos»</span>}
        </div>
      </div>
      <button className="btn btn-sm shrink-0" disabled={ocupado || !r.descarga} onClick={descargar} title={!r.descarga ? 'No tiene el paso de descarga: vuelve a grabarlo' : `Bajar solo «${r.nombre}»`}
        aria-label={`Descargar ${r.nombre}`}>
        {enCurso ? <span className="loading loading-spinner loading-xs" /> : <Ico n="download" className="w-4 h-4" />}Descargar</button>
    </li>);
}

/* ---------- importar a mano ---------- */
const TIPO_HOJA: Record<string, { t: string; ico: string; cls: string }> = {
  ventas: { t: 'Ventas', ico: 'chart', cls: 'text-primary bg-primary/10' },
  existencia: { t: 'Existencia', ico: 'store', cls: 'text-secondary bg-secondary/10' },
  precios: { t: 'Lista de precios', ico: 'tag', cls: 'text-accent bg-accent/10' },
};
/** «hoy 10:26», «ayer 8:50», «9 dic 8:50» */
function cuando(iso?: string | null) {
  if (!iso) return '';
  const d = new Date(iso), hoy = new Date(), ayer = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() - 1);
  const hora = d.toLocaleTimeString('es-DO', { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === hoy.toDateString()) return `hoy ${hora}`;
  if (d.toDateString() === ayer.toDateString()) return `ayer ${hora}`;
  return `${d.toLocaleDateString('es-DO', { day: 'numeric', month: 'short' })} ${hora}`;
}
/** para la barra: «hoy 10:26» o solo el día («9 dic») */
function cuandoCorto(iso?: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString() ? `hoy ${d.toLocaleTimeString('es-DO', { hour: 'numeric', minute: '2-digit' })}` : d.toLocaleDateString('es-DO', { day: 'numeric', month: 'short' });
}
const diaCorto = (s?: string | null) => s ? new Date(s + 'T00:00').toLocaleDateString('es-DO', { day: 'numeric', month: 'short' }) : '';
/* «Limpiar»: solo se quita de la lista de esta pantalla (en esta PC). Los datos siguen cargados en la base. */
const CLAVE_LIMPIOS = 'importados-limpios';
const claveHecho = (h: HechoEntrada) => h.fecha + '|' + h.archivo;
const leerLimpios = (): string[] => { try { return JSON.parse(localStorage.getItem(CLAVE_LIMPIOS) || '[]'); } catch { return []; } };

/** el historial: lo que anotó el servidor. Lo que quedó «esperando» y ya se juntó en una carga se muestra con el resultado de la carga. */
function historialDe(ultimos: HechoEntrada[]): HechoEntrada[] {
  const cargas = ultimos.filter(h => h.tipo === 'carga');
  return ultimos.filter(h => h.tipo !== 'carga').map(h => {
    const usada = cargas.filter(c => c.archivo.split(' + ').includes(h.archivo));
    if (h.estado !== 'esperando' || !usada.length) return h;
    if (h.tipo === 'existencia') return { ...h, estado: 'ok' as const, mensaje: usada[0].mensaje };
    const per = usada[0].mensaje.match(/\(([^)]*días)\)/)?.[1];
    return { ...h, estado: 'ok' as const, mensaje: `Ventas cargadas en ${usada.map(c => MODULOS[c.modulo as Modulo] ?? c.modulo).join(', ')}${per ? ` (${per})` : ''}.` };
  });
}

type Reconocido = 'leyendo' | 'error' | HojaReconocida[];

/* Lo elegido y aún no importado se guarda en el navegador de esta PC (IndexedDB), para que no se pierda si se recarga la página.
   No va a la base: al importar o quitar el archivo, se borra de aquí. */
const CLAVE_RECIEN = 'importados-recien';
function abrirCajon(): Promise<IDBDatabase> {
  return new Promise((ok, mal) => {
    const r = indexedDB.open('asistente-importar', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('elegidos');
    r.onsuccess = () => ok(r.result); r.onerror = () => mal(r.error);
  });
}
async function guardarElegidos(archivos: File[]) {
  try {
    const db = await abrirCajon();
    await new Promise<void>((ok, mal) => { const t = db.transaction('elegidos', 'readwrite'); t.objectStore('elegidos').put(archivos, 'lista'); t.oncomplete = () => ok(); t.onerror = () => mal(t.error); });
    db.close();
  } catch { /* sin IndexedDB (modo privado): solo no se recuerdan */ }
}
async function leerElegidos(): Promise<File[]> {
  try {
    const db = await abrirCajon();
    const v = await new Promise<unknown>((ok, mal) => { const r = db.transaction('elegidos').objectStore('elegidos').get('lista'); r.onsuccess = () => ok(r.result); r.onerror = () => mal(r.error); });
    db.close();
    return Array.isArray(v) ? v.filter((f): f is File => f instanceof File) : [];
  } catch { return []; }
}
/** el módulo que dice el nombre del archivo (la misma regla del servidor: el nombre manda sobre lo elegido) */
function moduloDelNombre(nombre: string): Modulo | null {
  const n = nombre.toLowerCase();
  return /(^|[\s_-])ep([\s_.-]|$)|equipos?[\s_]propios/.test(n) ? 'ep' : /claro/.test(n) ? 'claro' : /acc(esorios)?([\s_.-]|$)/.test(n) ? 'acc' : null;
}

/** compacto: va en la barra de la pantalla principal (sin «Última hoja importada», que ya está en la barra).
    soltados: Excel que se soltaron sobre la barra cerrada. */
function AMano({ aviso, modulo, compacto = false, soltados, onSoltadosUsados }: { aviso: Aviso; modulo: Modulo; compacto?: boolean; soltados?: File[]; onSoltadosUsados?: () => void }) {
  const qc = useQueryClient();
  const uid = useId();
  const qB = useQuery({ queryKey: ['bot'], queryFn: api.botEstado, refetchInterval: 10000 });
  const qE = useQuery({ queryKey: ['entrada'], queryFn: api.entrada, refetchInterval: 5000 });
  const qU = useQuery({ queryKey: ['ultimasHojas'], queryFn: api.ultimasHojas });
  // las fechas de las ventas no se preguntan: se usa la regla guardada en el bot (si no hay, el servidor usa la de la última carga)
  const m = qB.data?.reportes.find(r => r.tipo === 'ventas')?.periodo_rel?.meses ?? null;
  const [archivos, setArchivos] = useState<File[]>([]);
  const [reconocidos, setReconocidos] = useState<Record<string, Reconocido>>({});
  const [sobre, setSobre] = useState(false);
  const [enviando, setEnviando] = useState(false);
  // lo que trajo esta importación, según la respuesta del servidor (no se compara con el reloj de esta PC: puede ir adelantado)
  const [recien, setRecien] = useState<Set<string>>(() => { try { return new Set(JSON.parse(localStorage.getItem(CLAVE_RECIEN) || '[]')); } catch { return new Set(); } });
  const marcarRecien = (n: Set<string>) => { setRecien(n); localStorage.setItem(CLAVE_RECIEN, JSON.stringify([...n])); };
  const [limpios, setLimpios] = useState<Set<string>>(() => new Set(leerLimpios()));
  const [actualizando, setActualizando] = useState(false);
  const [modExist, setModExist] = useState<Modulo>(modulo);
  const input = useRef<HTMLInputElement>(null);
  // al abrir: vuelven los Excel que se habían elegido y no se importaron (por si se recargó la página)
  const cargado = useRef(false);
  useEffect(() => {
    let vivo = true;
    void leerElegidos().then(l => {
      if (!vivo) return;
      cargado.current = true;
      // si ya eligió algo mientras se leía, manda lo suyo (y se guarda)
      setArchivos(a => { if (a.length) return [...a]; l.forEach(f => void reconocer(f)); return l; });
    });
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { if (cargado.current) void guardarElegidos(archivos); }, [archivos]);
  useEffect(() => { if (soltados?.length) { agregar(soltados); onSoltadosUsados?.(); } // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [soltados]);

  const hoy = new Date(), ini = m ? new Date(hoy.getFullYear(), hoy.getMonth() - (m - 1), 1) : null;
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const idArchivo = (f: File) => f.name + '|' + f.size + '|' + f.lastModified;

  /* al elegir un Excel se mira enseguida qué hojas trae (sin cargar nada) */
  const reconocer = async (f: File) => {
    const id = idArchivo(f);
    setReconocidos(r => ({ ...r, [id]: 'leyendo' }));
    try {
      const fd = new FormData(); fd.append('archivo', f, f.name);
      const [r] = await api.reconocerHojas(fd);
      setReconocidos(x => ({ ...x, [id]: r?.hojas ?? [] }));
    } catch { setReconocidos(x => ({ ...x, [id]: 'error' })); }
  };
  const agregar = (lista: FileList | File[] | null) => {
    if (!lista) return;
    const nuevos = [...lista].filter(f => /\.xlsx?$/i.test(f.name));
    if (nuevos.length < [...lista].length) aviso('Solo se aceptan archivos de Excel (.xlsx o .xls).', 'warning');
    const sumar = nuevos.filter(n => !archivos.some(x => idArchivo(x) === idArchivo(n)));
    setArchivos(a => [...a, ...sumar].slice(0, 6));
    sumar.slice(0, 6).forEach(f => void reconocer(f));
  };
  const soltar = (e: DragEvent) => { e.preventDefault(); setSobre(false); agregar(e.dataTransfer.files); };

  const importar = async () => {
    if (!archivos.length) return;
    setEnviando(true);
    const fd = new FormData();
    if (ini) { fd.append('desde', iso(ini)); fd.append('hasta', iso(hoy)); }   // el período solo lo usan las ventas
    fd.append('modulo_existencia', modExist);   // la existencia es del módulo elegido (si su nombre no dice otro)
    archivos.forEach(f => fd.append('archivo', f, f.name));
    try {
      const antes = new Set((await api.entrada()).ultimos.map(claveHecho));
      const r = await api.subirEntrada(fd);
      qc.setQueryData(['entrada'], r);
      marcarRecien(new Set(r.ultimos.filter(h => !antes.has(claveHecho(h))).map(claveHecho))); setArchivos([]); setReconocidos({});
      void qc.invalidateQueries();   // lo importado ya está en uso: se refresca todo (sin esperar: el resultado ya se ve)
    } catch (e) { aviso((e as Error).message, 'error'); }
    finally { setEnviando(false); if (input.current) input.current.value = ''; }
  };

  // el historial: lo que anotó el servidor. Lo que quedó «esperando» y ya se juntó en una carga se muestra con el resultado de la carga.
  const historial = historialDe(qE.data?.ultimos ?? []);
  const visibles = historial.filter(h => !limpios.has(claveHecho(h)));
  const limpiar = () => {
    const n = new Set([...limpios, ...historial.map(claveHecho)]);
    localStorage.setItem(CLAVE_LIMPIOS, JSON.stringify([...n].slice(-300)));
    setLimpios(n); marcarRecien(new Set());
    limpiarPantallas(qU.data);   // y las pantallas quedan en blanco hasta importar las nuevas (el Histórico no)
    aviso('Listo: las pantallas quedan limpias hasta que importes las hojas nuevas. El Histórico y la base no se tocan.', 'success');
  };
  const verTodo = () => { localStorage.removeItem(CLAVE_LIMPIOS); setLimpios(new Set()); mostrarDeNuevo(); };
  const actualizar = async () => {
    setActualizando(true);
    try { await Promise.all([qE.refetch(), qU.refetch()]); } finally { setActualizando(false); }
  };

  const u = qU.data;
  const porModulo = (k: Modulo) => u?.cargas.find(c => c.modulo === k);
  const lim = useLimpieza();
  const hayLimpio = Object.keys(lim.cargas).length > 0 || !!lim.lista;

  return (
    <div className="space-y-5">
      {/* ---- lo que está en uso ahora ---- */}
      {!compacto && <section aria-labelledby={uid + 'u'}>
        <div className="flex items-center gap-2 mb-2">
          <h3 id={uid + 'u'} className="font-bold">Última hoja importada</h3><span className="text-xs opacity-60">lo que la app está usando ahora</span>
          <button className="btn btn-ghost btn-xs border border-base-300 ml-auto" onClick={actualizar} disabled={actualizando} title="Vuelve a leer lo último que se importó">
            {actualizando ? <span className="loading loading-spinner loading-xs" /> : <Ico n="refresh" className="w-3.5 h-3.5" />}Actualizar</button>
        </div>
        <div className="grid sm:grid-cols-2 gap-2">
          {(Object.keys(MODULOS) as Modulo[]).map(k => { const c = porModulo(k); return (
            <div key={k} className="rounded-2xl bg-base-200/70 p-3 min-w-0">
              <div className="flex items-center gap-2"><b className="text-sm">{MODULOS[k]}</b>
                <span className={`ml-auto text-xs font-semibold ${c ? '' : 'opacity-50'}`}>{c ? cuando(c.creado) : 'sin datos'}</span></div>
              {c ? <div className="text-[11px] opacity-70 mt-1 space-y-0.5">
                <div className="truncate" title={c.nombre_ventas}>Ventas: {c.nombre_ventas}{c.desde ? ` · ${diaCorto(c.desde)} – ${diaCorto(c.hasta)}` : ''}</div>
                <div className="truncate" title={c.nombre_existencia}>Existencia: {c.nombre_existencia}</div></div>
                : <div className="text-[11px] opacity-60 mt-1">Todavía no se ha importado.</div>}
            </div>); })}
          <div className="rounded-2xl bg-base-200/70 p-3 min-w-0">
            <div className="flex items-center gap-2"><b className="text-sm">Lista de precios</b>
              <span className={`ml-auto text-xs font-semibold ${u?.lista ? '' : 'opacity-50'}`}>{u?.lista ? cuando(u.lista.creado) : 'sin datos'}</span></div>
            <div className="text-[11px] opacity-70 mt-1 truncate" title={u?.lista?.nombre}>{u?.lista ? u.lista.nombre : 'Todavía no se ha importado.'}</div>
          </div>
        </div>
      </section>}

      {/* ---- soltar los Excel ---- */}
      <div role="button" tabIndex={0} aria-label="Elegir los Excel del ERP" onClick={() => input.current?.click()} onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
        onDragOver={e => { e.preventDefault(); setSobre(true); }} onDragLeave={() => setSobre(false)} onDrop={soltar}
        className={`rounded-box border-2 border-dashed ${compacto ? 'p-3' : 'p-5'} text-center cursor-pointer transition-colors duration-200 ${sobre ? 'border-primary bg-primary/5' : 'border-base-300 hover:border-primary/60'}`}>
        {!compacto && <Ico n="upload" className="w-7 h-7 mx-auto opacity-60" />}
        <div className={`font-semibold ${compacto ? '' : 'mt-2'}`}>Suelta aquí los Excel del ERP o haz clic para elegirlos</div>
        <div className="text-xs opacity-70 mt-1">Ventas, existencia o lista de precios. Al elegirlos ves al momento qué trae cada uno.</div>
        <input ref={input} type="file" accept=".xlsx,.xls" multiple className="hidden" onChange={e => agregar(e.target.files)} />
      </div>

      {archivos.length > 0 && <ul className="space-y-1.5" aria-label="Archivos elegidos">{archivos.map(f => { const r = reconocidos[idArchivo(f)]; return (
        <li key={idArchivo(f)} className="flex items-center gap-2 text-sm rounded-xl bg-base-200/60 px-3 py-2 flex-wrap">
          <Ico n="list" className="w-4 h-4 opacity-60 shrink-0" /><span className="truncate min-w-0 max-w-56" title={f.name}>{f.name}</span>
          <span className="flex gap-1.5 flex-wrap">
            {r === 'leyendo' || !r ? <span className="text-xs opacity-60 inline-flex items-center gap-1"><span className="loading loading-spinner loading-xs" />mirando qué es…</span>
              : r === 'error' ? <span className="text-xs text-error">No se pudo leer</span>
              : !r.length || r.every(h => !h.tipo) ? <span className="text-xs text-error font-semibold">No es un reporte del ERP</span>
              : r.map(h => { const t = h.tipo ? TIPO_HOJA[h.tipo] : null; return t
                ? <span key={h.hoja} className={`text-xs font-semibold rounded-full px-2 py-0.5 inline-flex items-center gap-1 ${t.cls}`}>
                    <Ico n={t.ico} className="w-3.5 h-3.5" />{t.t}{h.tipo === 'existencia' ? ` · ${MODULOS[moduloDelNombre(f.name) ?? modExist]}` : ''}{h.desde ? ` · ${diaCorto(h.desde)} – ${diaCorto(h.hasta)}` : ''}{h.filas ? ` · ${h.filas} art.` : ''}{r.length > 1 ? ` (hoja ${h.hoja})` : ''}</span>
                : <span key={h.hoja} className="text-xs opacity-60">hoja {h.hoja}: no es un reporte</span>; })}
          </span>
          <span className="text-xs opacity-50 ml-auto">{Math.max(1, Math.round(f.size / 1024))} KB</span>
          <button className="btn btn-ghost btn-xs btn-circle" onClick={() => setArchivos(a => a.filter(x => x !== f))} aria-label={`Quitar ${f.name}`}><Ico n="x" className="w-3.5 h-3.5" /></button>
        </li>); })}</ul>}

      <div className="flex items-center gap-3 flex-wrap text-sm">
        <span className="font-medium">La existencia es de</span>
        <div className="seg" role="radiogroup" aria-label="Módulo de la existencia">{(Object.keys(MODULOS) as Modulo[]).map(k =>
          <button key={k} role="radio" aria-checked={modExist === k} className={modExist === k ? 'on' : ''} onClick={() => setModExist(k)}>{MODULOS[k]}</button>)}</div>
        <button className="btn btn-primary btn-sm ml-auto shrink-0" disabled={!archivos.length || enviando} onClick={importar}>
          {enviando ? <span className="loading loading-spinner loading-xs" /> : <Ico n="upload" className="w-4 h-4" />}Importar{archivos.length > 1 ? ` (${archivos.length})` : ''}</button>
      </div>
      <p className="text-xs opacity-60 -mt-3">Si el nombre del Excel dice otro módulo (_claro, _ep, _acc), manda el nombre.{qE.data ? <> También puedes dejarlos en la carpeta <code className="bg-base-200 rounded px-1">{qE.data.ruta}</code>.</> : null}</p>

      {/* ---- lo que se importó ---- */}
      <section aria-labelledby={uid + 'i'} aria-live="polite" className="rounded-box border border-base-300">
        <div className="flex items-center gap-2 px-3 py-2 border-b border-base-300">
          <h3 id={uid + 'i'} className="font-bold text-sm">Hojas importadas</h3><span className="text-xs opacity-60">{visibles.length ? `${visibles.length}` : ''}</span>
          <div className="ml-auto flex gap-1.5">
            {(limpios.size > 0 && historial.length > visibles.length || hayLimpio) && <button className="btn btn-ghost btn-xs" onClick={verTodo}>Ver las anteriores</button>}
            <button className="btn btn-ghost btn-xs border border-base-300" onClick={limpiar} disabled={!visibles.length && hayLimpio}
              title="Deja en blanco esta lista y las pantallas (Inicio, Comprar, Mover, Tiendas, Alertas, Precios) hasta que importes las hojas nuevas. El Histórico sigue igual y no se borra nada de la base."><Ico n="x" className="w-3.5 h-3.5" />Limpiar</button>
          </div>
        </div>
        {visibles.length ? <ul className="divide-y divide-base-300/70 max-h-72 overflow-y-auto fino">{visibles.map(h => { const t = h.tipo ? TIPO_HOJA[h.tipo] : null, nuevo = recien.has(claveHecho(h)); return (
          <li key={claveHecho(h)} className={`flex items-start gap-2.5 px-3 py-2 text-xs ${nuevo ? 'bg-success/8' : ''}`}>
            <span className={`w-7 h-7 rounded-lg grid place-items-center shrink-0 ${t ? t.cls : 'bg-base-200'}`}><Ico n={t?.ico ?? 'list'} className="w-3.5 h-3.5" /></span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5 flex-wrap"><b className="text-[13px]">{t?.t ?? 'Archivo'}{h.modulo ? ` · ${MODULOS[h.modulo as Modulo] ?? h.modulo}` : h.tipo === 'ventas' ? ' · todos los módulos' : ''}</b>
                {nuevo && <span className="rounded-full bg-success text-success-content px-1.5 text-[10px] font-bold">recién</span>}
                <span className={`inline-flex items-center gap-1 font-semibold ${h.estado === 'ok' ? 'text-success' : h.estado === 'error' ? 'text-error' : 'text-warning'}`}>
                  <span className="w-1.5 h-1.5 rounded-full bg-current" />{h.estado === 'ok' ? 'cargada' : h.estado === 'error' ? 'no se cargó' : 'espera su pareja'}</span>
                <span className="opacity-60 ml-auto whitespace-nowrap">{cuando(h.fecha)}</span></span>
              <span className="block opacity-60 truncate" title={h.archivo}>{h.archivo}</span>
              <span className={`block mt-0.5 ${h.estado === 'error' ? 'text-error' : 'opacity-80'}`}>{h.mensaje}</span>
            </span>
          </li>); })}</ul>
          : <div className="px-3 py-5 text-xs opacity-60 text-center">{historial.length ? 'Lista limpia. Lo que importes ahora aparece aquí.' : 'Todavía no se ha importado nada.'}</div>}
        {visibles.some(h => h.estado === 'esperando') && <div className="px-3 py-2 border-t border-base-300 text-xs opacity-70">«Espera su pareja»: las ventas y la existencia se cargan juntas. Importa la que falta.</div>}
      </section>
      {!compacto && <Actualizar aviso={aviso} />}
    </div>
  );
}

/* ---------- la barra de la pantalla principal ----------
   Sin entrar a «Reportes»: lo último cargado de cada módulo con su fecha, lo último que se importó, «Actualizar»
   y, al abrirla (o al soltar Excel encima), la importación a mano completa con «Hojas importadas» y «Limpiar». */
export function BarraImportar({ aviso, modulo, puedeImportar }: { aviso: Aviso; modulo: Modulo; puedeImportar: boolean }) {
  const qE = useQuery({ queryKey: ['entrada'], queryFn: api.entrada, refetchInterval: 5000 });
  const qU = useQuery({ queryKey: ['ultimasHojas'], queryFn: api.ultimasHojas });
  // «Importar» abre una ventana encima (overlay); lo elegido y no importado se recuerda aunque se cierre o se recargue
  const [abierta, abrir] = useState(false);
  const [soltados, setSoltados] = useState<File[] | undefined>();
  const [sobre, setSobre] = useState(false);
  const [actualizando, setActualizando] = useState(false);
  const actualizar = async () => { setActualizando(true); try { await Promise.all([qE.refetch(), qU.refetch()]); } finally { setActualizando(false); } };
  const u = qU.data;
  const lim = useLimpieza();
  const ultima = historialDe(qE.data?.ultimos ?? [])[0];
  const soltar = (e: DragEvent) => { e.preventDefault(); setSobre(false); if (!puedeImportar) return; setSoltados([...e.dataTransfer.files]); abrir(true); };

  return (
    <section aria-label="Hojas del ERP" className={`mx-6 mt-2 rounded-xl transition-colors duration-200 ${sobre ? 'ring-2 ring-primary bg-primary/5' : ''}`}
      onDragOver={e => { if (puedeImportar) { e.preventDefault(); setSobre(true); } }} onDragLeave={() => setSobre(false)} onDrop={soltar}>
      {/* discreta: una línea de texto suave, sin tarjeta ni colores fuertes */}
      <div className="flex items-center gap-x-3 text-xs opacity-60 hover:opacity-100 focus-within:opacity-100 transition-opacity duration-200 min-h-7">
        <span className="whitespace-nowrap" title={ultima ? `Lo último que se importó: ${ultima.archivo} · ${cuando(ultima.fecha)}\n${ultima.mensaje}` : undefined}>Hojas del ERP:</span>
        {(Object.keys(MODULOS) as Modulo[]).map(k => { const c = u?.cargas.find(x => x.modulo === k); return (
          <span key={k} title={c ? `${cuando(c.creado)}\nVentas: ${c.nombre_ventas}\nExistencia: ${c.nombre_existencia}` : 'Todavía no se ha importado'}
            className={`whitespace-nowrap truncate ${k === modulo ? 'font-semibold' : ''}`}>
            {MODULOS[k]} {!c ? 'sin datos' : moduloLimpio(lim, k, c.id) ? 'limpio' : cuandoCorto(c.creado)}</span>); })}
        <span title={u?.lista ? `${cuando(u.lista.creado)}\n${u.lista.nombre}` : 'Todavía no se ha importado'} className="whitespace-nowrap truncate">
          Precios {!u?.lista ? 'sin datos' : listaLimpia(lim, u.lista.creado) ? 'limpio' : cuandoCorto(u.lista.creado)}</span>
        <div className="flex items-center gap-1 ml-auto shrink-0">
          <button className="btn btn-ghost btn-xs btn-square" onClick={actualizar} disabled={actualizando} title="Actualizar: vuelve a leer lo último que se importó" aria-label="Actualizar">
            {actualizando ? <span className="loading loading-spinner loading-xs" /> : <Ico n="refresh" className="w-3.5 h-3.5" />}</button>
          {puedeImportar && <button className="btn btn-ghost btn-xs" onClick={() => abrir(true)} aria-haspopup="dialog">
            <Ico n="upload" className="w-3.5 h-3.5" />Importar</button>}
        </div>
      </div>
      {abierta && puedeImportar && <Ventana ceja="Reportes del ERP" titulo="Importar las hojas" sub="Ventas, existencia y lista de precios. Lo que importas se usa al momento; lo de antes pasa al Histórico." onCerrar={() => abrir(false)} ancho="max-w-3xl">
        <div className="p-6 pt-4 overflow-y-auto fino"><AMano aviso={aviso} modulo={modulo} soltados={soltados} onSoltadosUsados={() => setSoltados(undefined)} /></div></Ventana>}
    </section>
  );
}

/** Lo que bajó el bot y espera: se puede usar desde aquí mismo, sin salir de la ventana. */
function Actualizar({ aviso }: { aviso: Aviso }) {
  const qc = useQueryClient();
  const q = useNuevos();
  const [enCurso, setEnCurso] = useState(false);
  if (!hayNuevos(q.data)) return null;
  const d = q.data!;
  const que = [...d.cargas.map(c => MODULOS[c.modulo]), ...(d.lista ? ['la lista de precios'] : [])].join(', ');
  const actualizar = async () => {
    setEnCurso(true);
    try {
      const r = await api.colocarNuevos();
      aviso(`Actualizado: ${[...r.modulos.map(m => MODULOS[m]), ...(r.precios ? ['la lista de precios'] : [])].join(', ')}. Lo de antes quedó en el Histórico.`, 'success');
      await qc.invalidateQueries();
    } catch (e) { aviso((e as Error).message, 'error'); await qc.invalidateQueries({ queryKey: ['nuevos'] }); }
    finally { setEnCurso(false); }
  };
  return (
    <div className="rounded-box border border-primary/40 bg-primary/5 p-3 flex items-center gap-3 flex-wrap">
      <div className="text-sm min-w-0 flex-1"><span className="font-semibold">Hay datos nuevos esperando:</span> {que}.</div>
      <button className="btn btn-primary btn-sm" disabled={enCurso} onClick={actualizar}>
        {enCurso ? <span className="loading loading-spinner loading-xs" /> : <Ico n="check" className="w-4 h-4" />}Actualizar</button>
    </div>);
}
