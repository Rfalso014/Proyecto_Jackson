import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type EstadoWa, type FotoWa, type FuentePrecio } from '../api.ts';
import { useEstado } from '../estado.ts';
import { PantallaCarga, type PasoCarga } from './Carga.tsx';
import { Ico } from './ui.tsx';

/* WhatsApp Web en «Comparativa de precios»: se vincula una vez con el QR y «Buscar imágenes» trae las fotos y los PDF nuevos
   de los números de los suplidores (las que llegan con la app conectada se guardan solas). Cada foto se lee y se revisa
   con la pantalla de siempre («Leer y revisar»). La conexión vive en el servidor: es una sola para toda la app.
   La app solo lee los chats, nunca envía. */

const DIAS = [3, 7, 15, 30];
const verde = 'bg-[#25d366] border-[#25d366] text-[#06301a] hover:bg-[#1fb658] hover:border-[#1fb658]';
export const telefono = (n: string) => n.length === 11 && n.startsWith('1') ? `${n.slice(1, 4)}-${n.slice(4, 7)}-${n.slice(7)}` : '+' + n;
const cuando = (s: string) => {
  const d = new Date(s), hoy = new Date(), ayer = new Date(Date.now() - 86400000);
  const hora = d.toLocaleTimeString('es-DO', { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === hoy.toDateString() ? `hoy ${hora}` : d.toDateString() === ayer.toDateString() ? `ayer ${hora}` : d.toLocaleDateString('es-DO', { weekday: 'short', day: 'numeric', month: 'short' });
};

export function useWhatsApp(abierto = false) {
  return useQuery({
    queryKey: ['whatsapp'], queryFn: api.whatsapp,
    refetchInterval: q => { const e = q.state.data?.estado; return abierto || e === 'iniciando' || e === 'qr' ? 2000 : e === 'conectado' ? 10000 : 30000; },
  });
}
/** Las fotos traídas (nuevas y leídas hace poco). Conectado, las que llegan se guardan solas: se refresca cada 20 s. */
export function useFotosWa() {
  const { data } = useWhatsApp();
  return useQuery({ queryKey: ['whatsapp-fotos'], queryFn: api.whatsappFotos, enabled: !!data && (data.estado === 'conectado' || (data.numeros?.length ?? 0) > 0), refetchInterval: data?.estado === 'conectado' ? 20000 : false });
}

/** En qué va la conexión, para la pantalla de carga. */
function pasosConexion(d: EstadoWa | undefined, sesion: boolean): { pasos: PasoCarga[]; porcentaje: number | null } {
  const paso = d?.estado === 'qr' ? 'qr' : d?.paso ?? 'abriendo';
  const orden = ['abriendo', 'qr', 'vinculado', 'cargando'];
  const i = orden.indexOf(paso);
  const est = (k: number): PasoCarga['estado'] => k < i ? 'hecho' : k === i ? 'ahora' : 'luego';
  const conSesion = sesion && paso !== 'qr';
  return {
    pasos: [
      { texto: 'Abriendo WhatsApp Web en esta PC', estado: est(0), detalle: paso === 'abriendo' ? 'Unos segundos' : undefined },
      ...(conSesion ? [] : [{ texto: 'Escanear el código con el teléfono', estado: est(1) }]),
      { texto: conSesion ? 'Entrando con la sesión guardada' : 'Teléfono vinculado', estado: est(2) },
      { texto: 'Cargando tus chats', estado: est(3), detalle: paso === 'cargando' ? 'La primera vez puede tardar un poco' : undefined },
    ],
    porcentaje: paso === 'cargando' ? d?.carga ?? 0 : null,
  };
}

/** Aviso en la página por cada imagen repetida que llega (al buscar o sola mientras está conectado). */
export function useAvisosRepetidas() {
  const { aviso } = useEstado();
  const { data } = useWhatsApp();
  const visto = useRef<number | null>(null);
  useEffect(() => {
    const rep = data?.repetidas;
    if (!rep) return;
    const ultimo = rep.length ? rep[rep.length - 1].n : 0;
    if (visto.current == null) { visto.current = ultimo; return; }    // las de antes de abrir la página no se avisan
    if (ultimo < visto.current) visto.current = 0;                       // se reinició el servidor
    const nuevas = rep.filter(r => r.n > visto.current!);
    visto.current = Math.max(visto.current, ultimo);
    if (!nuevas.length) return;
    if (nuevas.length === 1) {
      const r = nuevas[0];
      aviso(r.igualA === 'pendiente'
        ? `Lista repetida de ${telefono(r.numero)}: es la misma que ya está esperando para leer (llegó ${cuando(r.fechaOriginal)}). No se agregó otra vez.`
        : `Lista repetida de ${telefono(r.numero)}: es la misma que ya leíste ${cuando(r.fechaOriginal)}. Está en «Por hacer» por si quieres leerla otra vez.`, 'warning');
    } else {
      const pend = nuevas.filter(r => r.igualA === 'pendiente').length, leidas = nuevas.length - pend;
      aviso(`${nuevas.length} listas repetidas de WhatsApp: ${[pend && `${pend} ya estaba${pend === 1 ? '' : 'n'} esperando para leer (no se agregaron otra vez)`, leidas && `${leidas} ya se había${leidas === 1 ? '' : 'n'} leído (están en «Por hacer»)`].filter(Boolean).join(' y ')}.`, 'warning');
    }
  }, [data?.repetidas, aviso]);
}

/** «Buscar imágenes»: lo usan el menú «Agregar precios» y la pestaña «Por hacer». */
export function useBuscarWa() {
  const qc = useQueryClient();
  const { aviso } = useEstado();
  const [dias, setDiasEstado] = useState(() => Number(localStorage.getItem('wa-dias')) || 7);
  const [buscando, setBuscando] = useState(false);
  const [avisos, setAvisos] = useState<string[]>([]);
  const setDias = (d: number) => { setDiasEstado(d); localStorage.setItem('wa-dias', String(d)); };
  const buscar = async () => {
    setBuscando(true); setAvisos([]);
    try {
      const r = await api.whatsappBuscar(dias);
      await qc.invalidateQueries({ queryKey: ['whatsapp-fotos'] }); await qc.invalidateQueries({ queryKey: ['whatsapp'] });
      if (r.nuevas || !r.repetidas) aviso(r.nuevas ? `${r.nuevas} lista${r.nuevas === 1 ? '' : 's'} nueva${r.nuevas === 1 ? '' : 's'} de WhatsApp (fotos y PDF).` : `No hay fotos ni PDF nuevos de los últimos ${r.dias} días.`, r.nuevas ? 'success' : 'info');
      setAvisos(r.errores);
    } catch (e) { aviso((e as Error).message, 'error'); } finally { setBuscando(false); }
  };
  return { dias, setDias, buscando, avisos, setAvisos, buscar };
}
export type BuscarWa = ReturnType<typeof useBuscarWa>;

/* ---------- ventana del QR y pantalla de carga mientras conecta ---------- */
export function VentanaQr({ onCerrar }: { onCerrar: () => void }) {
  const qc = useQueryClient();
  const { aviso } = useEstado();
  const { data } = useWhatsApp(true);
  const [pedido, setPedido] = useState(false);
  const listo = useRef(false);
  useEffect(() => {
    if (!data || pedido || data.estado !== 'apagado' || data.error) return;
    setPedido(true);
    api.whatsappConectar().then(d => qc.setQueryData(['whatsapp'], (v: EstadoWa | undefined) => ({ ...v, ...d } as EstadoWa))).catch(e => aviso((e as Error).message, 'error'));
  }, [data, pedido, qc, aviso]);
  useEffect(() => { if (data?.estado === 'conectado' && !listo.current) { listo.current = true; aviso(`WhatsApp conectado${data.numero ? ' como ' + telefono(data.numero) : ''}.`, 'success'); onCerrar(); } }, [data?.estado, data?.numero, aviso, onCerrar]);
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onCerrar(); addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, [onCerrar]);

  const reintentar = () => { setPedido(false); qc.setQueryData(['whatsapp'], (v: EstadoWa | undefined) => v && ({ ...v, error: null })); };
  // ¿entra con la sesión guardada o hay que escanear? Lo dice el servidor (lo anota antes de que WhatsApp cree la carpeta)
  const { pasos, porcentaje } = pasosConexion(data, data?.estado === 'apagado' ? !!data.haySesion : !!data?.conSesion);
  const fallo = data?.estado === 'apagado' && data.error;
  return (
    <div className="fixed inset-0 z-[70] bg-black/60 grid place-items-center p-6" onClick={onCerrar}>
      <div className="bg-base-100 rounded-box shadow-2xl w-full max-w-xl p-6 border border-base-300" onClick={e => e.stopPropagation()} role="dialog" aria-label="Conectar con WhatsApp Web">
        <div className="flex items-center gap-3 mb-4">
          <span className={`w-10 h-10 rounded-xl grid place-items-center ${verde}`}><Ico n="whatsapp" className="w-5 h-5" /></span>
          <h3 className="font-bold text-lg flex-1">Conectar con WhatsApp Web</h3>
          <button className="btn btn-sm btn-ghost btn-square" onClick={onCerrar} aria-label="Cerrar"><Ico n="x" className="w-4 h-4" /></button>
        </div>
        <div className="flex gap-6 items-start flex-wrap sm:flex-nowrap">
          <div className="w-56 h-56 shrink-0 rounded-box bg-white grid place-items-center border border-base-300">
            {data?.qr ? <img src={data.qr} alt="Código QR para vincular WhatsApp" className="w-52 h-52" />
              : fallo ? <Ico n="alert" className="w-10 h-10 text-error" />
              : porcentaje != null ? <div className="radial-progress text-[#1fa855] num font-bold" style={{ '--value': porcentaje, '--size': '7rem' } as React.CSSProperties} role="progressbar" aria-valuenow={porcentaje} aria-label="Cargando chats">{Math.round(porcentaje)}%</div>
              : <span className="loading loading-spinner loading-lg text-[#25d366]" />}
          </div>
          <div className="text-sm space-y-3 flex-1">
            {data?.estado === 'qr' ? <>
              <div>En el teléfono que <b>recibe las listas de los suplidores</b>:</div>
              <ol className="list-decimal pl-5 space-y-1">
                <li>Abre <b>WhatsApp</b>.</li>
                <li>Toca <b>⋮</b> (o Configuración) → <b>Dispositivos vinculados</b>.</li>
                <li>Toca <b>Vincular un dispositivo</b> y apunta al código.</li>
              </ol>
              <p className="opacity-70 flex items-center gap-2"><span className="w-2 h-2 rounded-full bg-warning animate-pulse" />Esperando que escanees… (el código cambia solo){data.qrHasta ? ` · quedan ${Math.max(1, Math.ceil((Date.parse(data.qrHasta) - Date.now()) / 60000))} min` : ''}</p>
            </> : fallo ? <div className="alert alert-soft alert-error text-sm py-2 items-start"><span>{data!.error}</span><button className="btn btn-xs" onClick={reintentar}>Reintentar</button></div>
              : <ol className="space-y-2.5" aria-live="polite">{pasos.map((p, i) => (
                <li key={i} className={`flex items-start gap-3 ${p.estado === 'luego' ? 'opacity-45' : ''}`}>
                  <span className="w-5 h-5 shrink-0 grid place-items-center mt-px">
                    {p.estado === 'hecho' ? <span className="w-5 h-5 rounded-full bg-success text-success-content grid place-items-center"><Ico n="check" className="w-3.5 h-3.5" /></span>
                      : p.estado === 'ahora' ? <span className="loading loading-spinner loading-xs text-[#1fa855]" /> : <span className="w-2 h-2 rounded-full bg-base-content/30" />}</span>
                  <span><span className={p.estado === 'ahora' ? 'font-semibold' : ''}>{p.texto}</span>{p.detalle && <span className="block text-xs opacity-60">{p.detalle}</span>}</span>
                </li>))}</ol>}
            <p className="opacity-70">La app solo <b>lee</b> los chats de los números que agregues. Nunca envía mensajes.</p>
          </div>
        </div>
        <p className="text-xs opacity-60 mt-4">WhatsApp no permite oficialmente automatizar WhatsApp Web: podría desvincular o bloquear el número. La sesión queda guardada en la PC de la app; si se reinicia, entra sola.</p>
      </div>
    </div>
  );
}

/* ---------- números ---------- */
function Numeros({ datos, fuentes, onCerrar }: { datos: EstadoWa; fuentes: FuentePrecio[]; onCerrar: () => void }) {
  const qc = useQueryClient();
  const { aviso } = useEstado();
  const porFoto = fuentes.filter(f => f.tipo === 'foto').sort((a, b) => a.nombre.localeCompare(b.nombre));
  const [numero, setNumero] = useState('');
  const [nombre, setNombre] = useState('');
  const [sup, setSup] = useState<string>(porFoto[0] ? String(porFoto[0].id) : '');
  const [nuevo, setNuevo] = useState('');
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onCerrar(); addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, [onCerrar]);

  const agregar = async () => {
    setOcupado(true);
    try {
      await api.whatsappAgregarNumero({ numero, nombre, fuenteId: sup && sup !== 'nuevo' ? Number(sup) : null, suplidorNuevo: sup === 'nuevo' ? nuevo : undefined });
      aviso('Número agregado.', 'success');
      setNumero(''); setNombre(''); setNuevo('');
      await qc.invalidateQueries({ queryKey: ['whatsapp'] });
      if (sup === 'nuevo') { await qc.invalidateQueries({ queryKey: ['precios'] }); setSup(''); }
    } catch (e) { aviso((e as Error).message, 'error'); } finally { setOcupado(false); }
  };
  const quitar = async (id: number, n: string) => {
    if (!confirm(`¿Quitar el número ${n}? Ya no se buscarán sus fotos ni sus PDF.`)) return;
    try { await api.whatsappQuitarNumero(id); await qc.invalidateQueries({ queryKey: ['whatsapp'] }); } catch (e) { aviso((e as Error).message, 'error'); }
  };
  return (
    <div className="fixed inset-0 z-[70] bg-black/60 grid place-items-center p-6" onClick={onCerrar}>
      <div className="bg-base-100 rounded-box shadow-2xl w-full max-w-2xl p-6 border border-base-300 max-h-full overflow-auto" onClick={e => e.stopPropagation()} role="dialog" aria-label="Números de WhatsApp">
        <div className="flex items-center gap-3 mb-1">
          <Ico n="phone" className="w-5 h-5" /><h3 className="font-bold text-lg flex-1">Números de WhatsApp</h3>
          <button className="btn btn-sm btn-ghost btn-square" onClick={onCerrar} aria-label="Cerrar"><Ico n="x" className="w-4 h-4" /></button>
        </div>
        <p className="text-sm opacity-70 mb-3">Solo se buscan fotos y PDF de estos números. Cada uno se une a su suplidor, así la lista ya sabe de quién es.</p>
        {datos.numeros.length ? (
          <table className="table table-sm">
            <thead><tr><th>Número</th><th>Quién es</th><th>Suplidor</th><th /></tr></thead>
            <tbody>{datos.numeros.map(n => (
              <tr key={n.id}><td className="font-mono">{telefono(n.numero)}</td><td>{n.nombre || <span className="opacity-40">—</span>}</td>
                <td>{n.suplidor ?? <span className="opacity-60">se elige al revisar</span>}</td>
                <td className="text-right"><button className="btn btn-xs btn-ghost border border-base-300 editable" onClick={() => quitar(n.id, telefono(n.numero))}>Quitar</button></td></tr>))}
            </tbody>
          </table>
        ) : <div className="text-sm opacity-60 py-3">Todavía no hay números. Agrega el de cada suplidor que te manda su lista por WhatsApp.</div>}
        <div className="mt-4 rounded-box bg-base-200 p-3 flex gap-2 flex-wrap items-end editable">
          <label className="form-control"><span className="text-xs opacity-60 mb-1">Número</span>
            <input className="input input-sm w-40" placeholder="809-555-0101" inputMode="tel" value={numero} onChange={e => setNumero(e.target.value)} onKeyDown={e => e.key === 'Enter' && numero && agregar()} /></label>
          <label className="form-control"><span className="text-xs opacity-60 mb-1">Quién es (opcional)</span>
            <input className="input input-sm w-40" placeholder="Vendedor, oficina…" value={nombre} onChange={e => setNombre(e.target.value)} /></label>
          <label className="form-control"><span className="text-xs opacity-60 mb-1">Suplidor</span>
            <select className="select select-sm w-52" value={sup} onChange={e => setSup(e.target.value)}>
              {porFoto.map(f => <option key={f.id} value={f.id}>{f.nombre}</option>)}
              <option value="">Sin suplidor (lo eliges al revisar)</option>
              <option value="nuevo">+ Nuevo suplidor…</option>
            </select></label>
          {sup === 'nuevo' && <label className="form-control"><span className="text-xs opacity-60 mb-1">Nombre del suplidor</span>
            <input className="input input-sm w-44" autoFocus value={nuevo} onChange={e => setNuevo(e.target.value)} /></label>}
          <button className="btn btn-sm btn-primary" disabled={ocupado || !numero.trim() || (sup === 'nuevo' && !nuevo.trim())} onClick={agregar}>
            {ocupado ? <span className="loading loading-spinner loading-xs" /> : <Ico n="plus" className="w-4 h-4" />}Agregar número</button>
        </div>
        <p className="text-xs opacity-60 mt-2">Escríbelo con el código de área (809, 829 u 849). Si WhatsApp está conectado, la app revisa que el número tenga WhatsApp. Un suplidor puede tener varios números.</p>
      </div>
    </div>
  );
}

/** «WhatsApp conectado», «Conectando WhatsApp… 40 %» o «WhatsApp sin conectar»: para la línea de estado. */
export function EstadoWhatsApp() {
  const { data } = useWhatsApp();
  if (!data) return null;
  const color = data.estado === 'conectado' ? 'bg-[#25d366]' : data.estado === 'apagado' ? 'bg-base-content/30' : 'bg-warning animate-pulse';
  const txt = data.estado === 'conectado' ? 'WhatsApp conectado' : data.estado === 'qr' ? 'WhatsApp esperando el código' : data.estado === 'iniciando'
    ? `Conectando WhatsApp…${data.paso === 'cargando' && data.carga != null ? ` ${Math.round(data.carga)}%` : ''}` : 'WhatsApp sin conectar';
  return <span className="inline-flex items-center gap-1.5"><span className={`w-2 h-2 rounded-full ${color}`} />{txt}</span>;
}

/* ---------- tarjeta de WhatsApp (pestaña «Suplidores y listas») ---------- */
export function TarjetaWhatsApp({ fuentes, onConectar }: { fuentes: FuentePrecio[]; onConectar: () => void }) {
  const qc = useQueryClient();
  const { aviso } = useEstado();
  const { data } = useWhatsApp();
  const [verNumeros, setVerNumeros] = useState(false);
  const [saliendo, setSaliendo] = useState(false);
  if (!data) return <div className="rounded-box bg-base-100 border border-base-300 p-4"><span className="loading loading-spinner loading-sm" /></div>;
  const desconectar = async () => {
    if (!confirm('¿Desconectar WhatsApp? Se desvincula este dispositivo del teléfono. Para volver a buscar fotos hay que escanear el código otra vez.')) return;
    setSaliendo(true);
    try { const d = await api.whatsappDesconectar(); qc.setQueryData(['whatsapp'], (v: EstadoWa | undefined) => ({ ...v, ...d } as EstadoWa)); await qc.invalidateQueries({ queryKey: ['whatsapp'] }); aviso('WhatsApp desconectado.', 'info'); }
    catch (e) { aviso((e as Error).message, 'error'); } finally { setSaliendo(false); }
  };
  const conectando = data.estado === 'iniciando' || data.estado === 'qr';
  return (
    <div className="rounded-box bg-base-100 border border-base-300 p-4 flex flex-col gap-2">
      <div className="flex items-center gap-2 flex-wrap"><Ico n="whatsapp" className="w-4 h-4 text-[#1fa855] dark:text-[#25d366]" /><b>WhatsApp</b>
        <span className="text-sm opacity-70"><EstadoWhatsApp />{data.estado === 'conectado' && data.numero ? ` · ${telefono(data.numero)}` : ''}</span></div>
      {conectando && data.paso === 'cargando' && data.carga != null && <progress className="progress progress-success w-full" value={data.carga} max={100} aria-label="Cargando chats" />}
      <p className="text-sm opacity-70">{data.estado === 'conectado' ? `Trae las fotos y los PDF de ${data.numeros.length} número${data.numeros.length === 1 ? '' : 's'}. Las que llegan se guardan solas.`
        : 'Vincula el WhatsApp que recibe las listas: la app busca las fotos y los PDF de los números de tus suplidores.'}
        {data.error && data.estado === 'apagado' ? <span className="block text-error">{data.error}</span> : null}</p>
      <div className="flex gap-2 flex-wrap mt-auto">
        {data.estado !== 'conectado' && <button className={`btn btn-sm editable ${verde}`} onClick={onConectar}>
          {conectando ? <span className="loading loading-spinner loading-xs" /> : <Ico n="whatsapp" className="w-4 h-4" />}{conectando ? 'Ver la conexión' : 'Conectar con WhatsApp Web'}</button>}
        <button className="btn btn-sm btn-ghost border border-base-300" onClick={() => setVerNumeros(true)}><Ico n="phone" className="w-4 h-4" />Números ({data.numeros.length})</button>
        {data.estado === 'conectado' && <button className="btn btn-sm btn-ghost editable" onClick={desconectar}><Ico n="unlink" className="w-4 h-4" />Desconectar</button>}
      </div>
      {verNumeros && <Numeros datos={data} fuentes={fuentes} onCerrar={() => setVerNumeros(false)} />}
      {saliendo && <PantallaCarga titulo="Desconectando WhatsApp" pasos={[{ texto: 'Cerrando la sesión en el teléfono', estado: 'ahora' }, { texto: 'Borrando la sesión guardada en esta PC', estado: 'luego' }]} />}
    </div>
  );
}

/* ---------- fotos de WhatsApp (pestaña «Por hacer») ---------- */
export function FotosWhatsApp({ wa, onLeer, onLeerTodas, onLista, onConectar }: { wa: BuscarWa; onLeer: (f: FotoWa) => Promise<void>; onLeerTodas: (fotos: FotoWa[]) => Promise<void>; onLista: (id: number) => void; onConectar: () => void }) {
  const qc = useQueryClient();
  const { aviso } = useEstado();
  const { data } = useWhatsApp();
  const fotos = useFotosWa();
  const [abriendo, setAbriendo] = useState<number | null>(null);
  if (!data) return null;
  const nuevas = (fotos.data ?? []).filter(f => f.estado === 'nueva');
  const leidas = (fotos.data ?? []).filter(f => f.estado === 'leida');
  const conectado = data.estado === 'conectado';
  const descartar = async (f: FotoWa) => {
    try { await api.whatsappDescartar(f.id); await qc.invalidateQueries({ queryKey: ['whatsapp-fotos'] }); } catch (e) { aviso((e as Error).message, 'error'); }
  };
  const leer = async (f: FotoWa) => { setAbriendo(f.id); try { await onLeer(f); } catch (e) { aviso((e as Error).message, 'error'); } finally { setAbriendo(null); } };
  const leerTodas = async () => { setAbriendo(-1); try { await onLeerTodas([...nuevas].sort((a, b) => a.fecha.localeCompare(b.fecha))); } finally { setAbriendo(null); } };

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 flex-wrap">
        {nuevas.length > 1 && <button className="btn btn-sm btn-primary editable" disabled={abriendo != null} onClick={leerTodas}
          title="Abre la primera para revisarla; al guardarla se abre la siguiente, hasta terminar.">
          {abriendo === -1 ? <span className="loading loading-spinner loading-xs" /> : <Ico n="camera" className="w-4 h-4" />}Leer todas ({nuevas.length})</button>}
        {conectado ? <>
          <button className={`btn btn-sm editable ${verde}`} disabled={wa.buscando || data.buscando} onClick={wa.buscar}>
            {wa.buscando || data.buscando ? <span className="loading loading-spinner loading-xs" /> : <Ico n="search" className="w-4 h-4" />}{wa.buscando || data.buscando ? 'Buscando…' : 'Buscar fotos y PDF'}</button>
          <label className="text-xs opacity-70 flex items-center gap-1.5">de los últimos
            <select className="select select-xs w-24" value={wa.dias} onChange={e => wa.setDias(Number(e.target.value))}>
              {DIAS.map(d => <option key={d} value={d}>{d} días</option>)}</select></label>
          <span className="text-xs opacity-60">{data.ultimaBusqueda ? `última búsqueda ${cuando(data.ultimaBusqueda.cuando)} · ` : ''}las que llegan se guardan solas</span>
        </> : <span className="text-sm opacity-70 flex items-center gap-2"><EstadoWhatsApp />
          <button className={`btn btn-xs editable ${verde}`} onClick={onConectar}>{data.estado === 'apagado' ? 'Conectar' : 'Ver la conexión'}</button></span>}
      </div>
      {conectado && !data.numeros.length && <div className="alert alert-soft alert-info text-sm py-2"><Ico n="phone" className="w-4 h-4" />
        <span>Agrega los números de tus suplidores (pestaña «Suplidores y listas» → WhatsApp → Números) para saber dónde buscar.</span></div>}
      {wa.avisos.length > 0 && <div className="alert alert-soft alert-warning text-sm py-2 items-start"><Ico n="alert" className="w-4 h-4 mt-0.5" />
        <div><b>Algunos chats no se pudieron revisar:</b><ul className="list-disc pl-5">{wa.avisos.map((a, i) => <li key={i}>{a}</li>)}</ul></div>
        <button className="btn btn-xs btn-ghost" onClick={() => wa.setAvisos([])} aria-label="Cerrar avisos"><Ico n="x" className="w-3.5 h-3.5" /></button></div>}
      {(nuevas.length > 0 || leidas.length > 0) ? (
        <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))' }}>
          {[...nuevas, ...leidas].map(f => (
            <div key={f.id} className={`rounded-box bg-base-200 border border-base-300 overflow-hidden flex flex-col ${f.estado === 'leida' ? 'opacity-70' : ''}`}>
              {f.estado === 'nueva'
                ? f.pdf ? <a href={`/api/whatsapp/fotos/${f.id}/archivo`} target="_blank" rel="noopener noreferrer" className="h-32 grid place-content-center justify-items-center gap-1 bg-base-300 text-sm font-semibold hover:opacity-80" title="Abrir el PDF en otra pestaña">
                  <Ico n="archivo" className="w-10 h-10 opacity-60" />PDF</a>
                : <img src={`/api/whatsapp/fotos/${f.id}/archivo`} alt={`Foto de ${f.suplidor ?? f.numero}`} loading="lazy" className="h-32 w-full object-cover object-top bg-base-300" />
                : <div className="h-14 grid place-items-center bg-success/10 text-success"><Ico n="check" className="w-6 h-6" /></div>}
              <div className="p-2.5 text-sm flex-1">
                <div className="font-semibold truncate">{f.suplidor ?? telefono(f.numero)} {f.quien && <span className="badge badge-ghost badge-sm font-normal">{f.quien}</span>}</div>
                <div className="text-xs opacity-60 truncate" title={f.texto}>{cuando(f.fecha)} · {f.estado === 'leida' ? 'ya leída: guardada como lista' : f.texto ? `«${f.texto}»` : 'sin texto'}</div>
                {f.yaLeida && <div className="text-xs text-warning mt-0.5">Es {f.pdf ? 'el mismo PDF' : 'la misma imagen'} que leíste {cuando(f.yaLeida)}</div>}
              </div>
              <div className="px-2.5 pb-2.5 flex gap-1.5">
                {f.estado === 'nueva' ? <>
                  <button className="btn btn-xs btn-primary editable" disabled={abriendo != null} onClick={() => leer(f)}>
                    {abriendo === f.id ? <span className="loading loading-spinner loading-xs" /> : <Ico n={f.pdf ? 'archivo' : 'camera'} className="w-3.5 h-3.5" />}Leer y revisar</button>
                  <button className="btn btn-xs btn-ghost border border-base-300 editable" onClick={() => descartar(f)}>No es lista</button>
                </> : f.listaId && <button className="btn btn-xs btn-ghost border border-base-300" onClick={() => onLista(f.listaId!)}><Ico n="list" className="w-3.5 h-3.5" />Ver lista</button>}
              </div>
            </div>))}
        </div>
      ) : conectado && <div className="text-sm opacity-60">No hay fotos ni PDF nuevos. Los que te manden tus suplidores aparecen aquí solos.</div>}
      {wa.buscando && <PantallaCarga titulo="Buscando fotos y PDF en WhatsApp" icono={<span className="loading loading-spinner loading-md text-[#1fa855]" />}
        pasos={[{ texto: `Cargando los chats de ${data.numeros.length} número${data.numeros.length === 1 ? '' : 's'}`, estado: 'ahora', detalle: `Fotos y PDF de los últimos ${wa.dias} días. WhatsApp a veces tarda en traer los mensajes viejos.` },
          { texto: 'Guardando lo nuevo', estado: 'luego' }]} />}
    </div>
  );
}
