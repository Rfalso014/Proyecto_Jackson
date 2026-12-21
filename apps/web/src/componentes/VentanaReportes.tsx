import { useRef, useState, type DragEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { MODULOS, type Modulo } from '@baldera/core/tipos';
import { api, type HechoEntrada, type ReporteBot, type TipoBot } from '../api.ts';
import { EnCurso } from './Archivos.tsx';
import { hayNuevos, useNuevos } from './Nuevos.tsx';
import { Ico, Ventana } from './ui.tsx';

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
function AMano({ aviso, modulo }: { aviso: Aviso; modulo: Modulo }) {
  const qc = useQueryClient();
  const qB = useQuery({ queryKey: ['bot'], queryFn: api.botEstado, refetchInterval: 10000 });
  const qE = useQuery({ queryKey: ['entrada'], queryFn: api.entrada, refetchInterval: 5000 });
  // las fechas de las ventas no se preguntan: se usa la regla guardada en el bot (si no hay, el servidor usa la de la última carga)
  const m = qB.data?.reportes.find(r => r.tipo === 'ventas')?.periodo_rel?.meses ?? null;
  const [archivos, setArchivos] = useState<File[]>([]);
  const [sobre, setSobre] = useState(false);
  const [enviando, setEnviando] = useState(false);
  // lo que trajo esta importación, según la respuesta del servidor (no se compara con el reloj de esta PC: puede ir adelantado)
  const [hechos, setHechos] = useState<HechoEntrada[] | null>(null);
  const [modExist, setModExist] = useState<Modulo>(modulo);
  const input = useRef<HTMLInputElement>(null);

  const hoy = new Date(), ini = m ? new Date(hoy.getFullYear(), hoy.getMonth() - (m - 1), 1) : null;
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  const agregar = (lista: FileList | File[] | null) => {
    if (!lista) return;
    const nuevos = [...lista].filter(f => /\.xlsx?$/i.test(f.name));
    if (nuevos.length < [...lista].length) aviso('Solo se aceptan archivos de Excel (.xlsx o .xls).', 'warning');
    setArchivos(a => [...a, ...nuevos.filter(n => !a.some(x => x.name === n.name && x.size === n.size))].slice(0, 6));
    setHechos(null);
  };
  const soltar = (e: DragEvent) => { e.preventDefault(); setSobre(false); agregar(e.dataTransfer.files); };

  const importar = async () => {
    if (!archivos.length) return;
    setEnviando(true);
    const clave = (h: HechoEntrada) => h.fecha + '|' + h.archivo;
    const fd = new FormData();
    if (ini) { fd.append('desde', iso(ini)); fd.append('hasta', iso(hoy)); }   // el período solo lo usan las ventas
    fd.append('modulo_existencia', modExist);   // la existencia es del módulo elegido (si su nombre no dice otro)
    archivos.forEach(f => fd.append('archivo', f, f.name));
    try {
      const antes = new Set((await api.entrada()).ultimos.map(clave));
      const r = await api.subirEntrada(fd);
      qc.setQueryData(['entrada'], r);
      setHechos(r.ultimos.filter(h => !antes.has(clave(h)))); setArchivos([]);
      void qc.invalidateQueries();   // lo importado ya está en uso: se refresca todo (sin esperar: el resultado ya se ve)
    } catch (e) { aviso((e as Error).message, 'error'); }
    finally { setEnviando(false); if (input.current) input.current.value = ''; }
  };

  const todos: HechoEntrada[] = hechos ?? [];
  // lo que quedó «esperando» y ya se juntó en una carga no se muestra: confunde
  // archivo por archivo: lo que quedó esperando y ya se cargó se muestra con el resultado de la carga
  const cargas = todos.filter(h => h.tipo === 'carga');
  const resultado = todos.filter(h => h.tipo !== 'carga').map(h => {
    const usada = cargas.filter(c => c.archivo.split(' + ').includes(h.archivo));
    if (h.estado !== 'esperando' || !usada.length) return h;
    if (h.tipo === 'existencia') return { ...h, estado: 'ok' as const, mensaje: usada[0].mensaje };
    const per = usada[0].mensaje.match(/\(([^)]*días)\)/)?.[1];
    return { ...h, estado: 'ok' as const, mensaje: `Ventas cargadas en ${usada.map(c => MODULOS[c.modulo as Modulo] ?? c.modulo).join(', ')}${per ? ` (${per})` : ''}.` };
  });

  return (
    <div className="space-y-4">
      <div role="button" tabIndex={0} aria-label="Elegir los Excel del ERP" onClick={() => input.current?.click()} onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
        onDragOver={e => { e.preventDefault(); setSobre(true); }} onDragLeave={() => setSobre(false)} onDrop={soltar}
        className={`rounded-box border-2 border-dashed p-6 text-center cursor-pointer transition-colors duration-200 ${sobre ? 'border-primary bg-primary/5' : 'border-base-300 hover:border-primary/60'}`}>
        <Ico n="upload" className="w-7 h-7 mx-auto opacity-60" />
        <div className="font-semibold mt-2">Suelta aquí los Excel del ERP o haz clic para elegirlos</div>
        <div className="text-xs opacity-70 mt-1">Ventas, existencia o lista de precios. Uno o varios: la app reconoce cada uno y te dice si alguno no corresponde.</div>
        <input ref={input} type="file" accept=".xlsx,.xls" multiple className="hidden" onChange={e => agregar(e.target.files)} />
      </div>

      {archivos.length > 0 && <ul className="space-y-1.5">{archivos.map((f, k) => (
        <li key={f.name + k} className="flex items-center gap-2 text-sm rounded-lg bg-base-200/60 px-3 py-2">
          <Ico n="list" className="w-4 h-4 opacity-60" /><span className="truncate flex-1" title={f.name}>{f.name}</span>
          <span className="text-xs opacity-60">{Math.max(1, Math.round(f.size / 1024))} KB</span>
          <button className="btn btn-ghost btn-xs btn-circle" onClick={() => setArchivos(a => a.filter((_, i) => i !== k))} aria-label={`Quitar ${f.name}`}><Ico n="x" className="w-3.5 h-3.5" /></button>
        </li>))}</ul>}

      <div className="rounded-box border border-base-300 p-3 flex items-center gap-3 flex-wrap text-sm">
        <span className="font-medium">La existencia es de</span>
        <div className="join" role="radiogroup" aria-label="Módulo de la existencia">{(Object.keys(MODULOS) as Modulo[]).map(k =>
          <button key={k} role="radio" aria-checked={modExist === k} className={`btn btn-sm join-item ${modExist === k ? 'btn-primary' : ''}`} onClick={() => setModExist(k)}>{MODULOS[k]}</button>)}</div>
        <span className="text-xs opacity-70">Si el nombre del Excel dice otro módulo (_claro, _ep, _acc), manda el nombre.</span>
      </div>

      <div className="flex items-center gap-3">
        <span className="text-xs opacity-60 truncate" title={qE.data?.ruta}>{qE.data ? <>También puedes dejarlos en la carpeta <code className="bg-base-200 rounded px-1">{qE.data.ruta}</code></> : null}</span>
        <button className="btn btn-primary btn-sm ml-auto shrink-0" disabled={!archivos.length || enviando} onClick={importar}>
          {enviando ? <span className="loading loading-spinner loading-xs" /> : <Ico n="upload" className="w-4 h-4" />}Importar{archivos.length > 1 ? ` (${archivos.length})` : ''}</button>
      </div>

      {hechos && <div className="rounded-box bg-base-200/50 p-3 space-y-1.5" aria-live="polite">
        <div className="text-sm font-semibold">Lo que se importó</div>
        {resultado.length ? resultado.map((h, k) => (
          <div key={k} className="flex gap-2 items-start text-xs">
            <span className={`w-2 h-2 rounded-full mt-1 shrink-0 ${h.estado === 'ok' ? 'bg-success' : h.estado === 'error' ? 'bg-error' : 'bg-warning'}`} />
            <span className="font-medium truncate max-w-52" title={h.archivo}>{h.archivo}</span>
            <span className={h.estado === 'error' ? 'text-error' : 'opacity-80'}>{h.mensaje}</span></div>))
          : <div className="text-xs opacity-70">El servidor no anotó nada de estos archivos. Mira «Reportes del ERP» › Carpeta de entrada.</div>}
        {resultado.some(h => h.estado === 'esperando') && <div className="text-xs opacity-70">«Esperando su pareja»: las ventas y la existencia se cargan juntas. Importa la que falta.</div>}
      </div>}
      <Actualizar aviso={aviso} />
    </div>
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
