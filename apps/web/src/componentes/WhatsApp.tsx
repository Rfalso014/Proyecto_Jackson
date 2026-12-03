import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type EstadoWa, type FotoWa, type FuentePrecio } from '../api.ts';
import { useEstado } from '../estado.ts';
import { Ico } from './ui.tsx';

/* WhatsApp Web en «Comparativa de precios»: se vincula una vez con el QR y «Buscar imágenes» trae las fotos nuevas
   de los números de los suplidores. Cada foto se lee y se revisa con la pantalla de siempre («Leer y revisar»).
   La conexión vive en el servidor: es una sola para toda la app. La app solo lee los chats, nunca envía. */

const DIAS = [3, 7, 15, 30];
const verde = 'bg-[#25d366] border-[#25d366] text-[#06301a] hover:bg-[#1fb658] hover:border-[#1fb658]';
const telefono = (n: string) => n.length === 11 && n.startsWith('1') ? `${n.slice(1, 4)}-${n.slice(4, 7)}-${n.slice(7)}` : '+' + n;
const cuando = (s: string) => {
  const d = new Date(s), hoy = new Date(), ayer = new Date(Date.now() - 86400000);
  const hora = d.toLocaleTimeString('es-DO', { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === hoy.toDateString() ? `hoy ${hora}` : d.toDateString() === ayer.toDateString() ? `ayer ${hora}` : d.toLocaleDateString('es-DO', { weekday: 'short', day: 'numeric', month: 'short' });
};

export function useWhatsApp(abierto = false) {
  return useQuery({
    queryKey: ['whatsapp'], queryFn: api.whatsapp,
    refetchInterval: q => { const e = q.state.data?.estado; return abierto || e === 'iniciando' || e === 'qr' ? 2000 : 30000; },
  });
}

/** Botón de la cabecera: solo cuando WhatsApp no está conectado. */
export function BotonWhatsApp({ onAbrir }: { onAbrir: () => void }) {
  const { data } = useWhatsApp();
  if (!data || data.estado === 'conectado') return null;
  const arrancando = data.estado === 'iniciando' && data.haySesion;
  return (
    <button className="btn btn-ghost border border-[#25d366] text-[#1fa855] dark:text-[#25d366] editable" onClick={onAbrir}>
      {arrancando ? <span className="loading loading-spinner loading-xs" /> : <Ico n="whatsapp" className="w-4 h-4" />}
      {arrancando ? 'Conectando WhatsApp…' : 'Conectar con WhatsApp Web'}
    </button>
  );
}

/* ---------- ventana del QR ---------- */
export function VentanaQr({ onCerrar }: { onCerrar: () => void }) {
  const qc = useQueryClient();
  const { aviso } = useEstado();
  const { data } = useWhatsApp(true);
  const [pedido, setPedido] = useState(false);
  const listo = useRef(false);
  useEffect(() => {
    if (!data || pedido || data.estado !== 'apagado') return;
    setPedido(true);
    api.whatsappConectar().then(d => qc.setQueryData(['whatsapp'], (v: EstadoWa | undefined) => ({ ...v, ...d } as EstadoWa))).catch(e => aviso((e as Error).message, 'error'));
  }, [data, pedido, qc, aviso]);
  useEffect(() => { if (data?.estado === 'conectado' && !listo.current) { listo.current = true; aviso(`WhatsApp conectado${data.numero ? ' como ' + data.numero : ''}.`, 'success'); onCerrar(); } }, [data?.estado, data?.numero, aviso, onCerrar]);
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onCerrar(); addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, [onCerrar]);

  const reintentar = () => { setPedido(false); qc.invalidateQueries({ queryKey: ['whatsapp'] }); };
  return (
    <div className="fixed inset-0 z-[70] bg-black/60 grid place-items-center p-6" onClick={onCerrar}>
      <div className="bg-base-100 rounded-box shadow-2xl w-full max-w-xl p-6 border border-base-300" onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-3 mb-4">
          <span className={`w-10 h-10 rounded-xl grid place-items-center ${verde}`}><Ico n="whatsapp" className="w-5 h-5" /></span>
          <h3 className="font-bold text-lg flex-1">Conectar con WhatsApp Web</h3>
          <button className="btn btn-sm btn-ghost btn-square" onClick={onCerrar} aria-label="Cerrar"><Ico n="x" className="w-4 h-4" /></button>
        </div>
        <div className="flex gap-6 items-start flex-wrap sm:flex-nowrap">
          <div className="w-56 h-56 shrink-0 rounded-box bg-white grid place-items-center border border-base-300">
            {data?.qr ? <img src={data.qr} alt="Código QR para vincular WhatsApp" className="w-52 h-52" />
              : data?.error && data.estado === 'apagado' ? <Ico n="alert" className="w-10 h-10 text-error" />
              : <span className="loading loading-spinner loading-lg text-[#25d366]" />}
          </div>
          <div className="text-sm space-y-2">
            <div>En el teléfono que <b>recibe las listas de los suplidores</b>:</div>
            <ol className="list-decimal pl-5 space-y-1">
              <li>Abre <b>WhatsApp</b>.</li>
              <li>Toca <b>⋮</b> (o Configuración) → <b>Dispositivos vinculados</b>.</li>
              <li>Toca <b>Vincular un dispositivo</b> y apunta al código.</li>
            </ol>
            <p className="opacity-70">La app solo <b>lee</b> los chats de los números que agregues. Nunca envía mensajes.</p>
            {data?.error && data.estado === 'apagado'
              ? <div className="alert alert-soft alert-error text-sm py-2"><span>{data.error}</span><button className="btn btn-xs" onClick={reintentar}>Reintentar</button></div>
              : <p className="opacity-70 flex items-center gap-2"><span className="w-2 h-2 rounded-full bg-warning animate-pulse" />
                {data?.estado === 'qr' ? 'Esperando que escanees… (el código cambia solo)' : data?.haySesion ? 'Entrando con la sesión guardada…' : 'Abriendo WhatsApp Web… (unos segundos)'}</p>}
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
    if (!confirm(`¿Quitar el número ${n}? Ya no se buscarán sus fotos.`)) return;
    try { await api.whatsappQuitarNumero(id); await qc.invalidateQueries({ queryKey: ['whatsapp'] }); } catch (e) { aviso((e as Error).message, 'error'); }
  };
  return (
    <div className="fixed inset-0 z-[70] bg-black/60 grid place-items-center p-6" onClick={onCerrar}>
      <div className="bg-base-100 rounded-box shadow-2xl w-full max-w-2xl p-6 border border-base-300 max-h-full overflow-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-3 mb-1">
          <Ico n="phone" className="w-5 h-5" /><h3 className="font-bold text-lg flex-1">Números de WhatsApp</h3>
          <button className="btn btn-sm btn-ghost btn-square" onClick={onCerrar} aria-label="Cerrar"><Ico n="x" className="w-4 h-4" /></button>
        </div>
        <p className="text-sm opacity-70 mb-3">Solo se buscan fotos de estos números. Cada uno se une a su suplidor por foto, así la lista ya sabe de quién es.</p>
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
              <option value="nuevo">+ Nuevo suplidor por foto…</option>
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

/* ---------- barra (conectado) y fotos encontradas ---------- */
export function PanelWhatsApp({ fuentes, onLeer, onLista }: { fuentes: FuentePrecio[]; onLeer: (f: FotoWa) => Promise<void>; onLista: (id: number) => void }) {
  const qc = useQueryClient();
  const { aviso } = useEstado();
  const { data } = useWhatsApp();
  const fotos = useQuery({ queryKey: ['whatsapp-fotos'], queryFn: api.whatsappFotos, enabled: !!data && (data.estado === 'conectado' || data.numeros.length > 0) });
  const [dias, setDias] = useState(() => Number(localStorage.getItem('wa-dias')) || 7);
  const [verNumeros, setVerNumeros] = useState(false);
  const [buscando, setBuscando] = useState(false);
  const [abriendo, setAbriendo] = useState<number | null>(null);
  const [avisos, setAvisos] = useState<string[]>([]);
  if (!data) return null;
  const nuevas = (fotos.data ?? []).filter(f => f.estado === 'nueva');
  const leidas = (fotos.data ?? []).filter(f => f.estado === 'leida');
  const conectado = data.estado === 'conectado';
  if (!conectado && !nuevas.length) return null;

  const buscar = async () => {
    setBuscando(true); setAvisos([]);
    try {
      const r = await api.whatsappBuscar(dias);
      await qc.invalidateQueries({ queryKey: ['whatsapp-fotos'] }); await qc.invalidateQueries({ queryKey: ['whatsapp'] });
      aviso(r.nuevas ? `${r.nuevas} foto${r.nuevas === 1 ? '' : 's'} nueva${r.nuevas === 1 ? '' : 's'} de WhatsApp.` : `No hay fotos nuevas de los últimos ${r.dias} días.`, r.nuevas ? 'success' : 'info');
      setAvisos(r.errores);
    } catch (e) { aviso((e as Error).message, 'error'); } finally { setBuscando(false); }
  };
  const desconectar = async () => {
    if (!confirm('¿Desconectar WhatsApp? Se desvincula este dispositivo del teléfono. Para volver a buscar fotos hay que escanear el código otra vez.')) return;
    try { qc.setQueryData(['whatsapp'], await api.whatsappDesconectar()); await qc.invalidateQueries({ queryKey: ['whatsapp'] }); aviso('WhatsApp desconectado.', 'info'); }
    catch (e) { aviso((e as Error).message, 'error'); }
  };
  const descartar = async (f: FotoWa) => {
    try { await api.whatsappDescartar(f.id); await qc.invalidateQueries({ queryKey: ['whatsapp-fotos'] }); } catch (e) { aviso((e as Error).message, 'error'); }
  };
  const leer = async (f: FotoWa) => { setAbriendo(f.id); try { await onLeer(f); } catch (e) { aviso((e as Error).message, 'error'); } finally { setAbriendo(null); } };

  return (
    <div className="space-y-3">
      {conectado ? (
        <div className="rounded-box bg-base-100 border border-base-300 px-4 py-3 flex items-center gap-3 flex-wrap">
          <span className="w-2.5 h-2.5 rounded-full bg-[#25d366]" />
          <div className="flex-1 min-w-56">
            <div className="text-sm"><b>WhatsApp conectado</b>{data.numero ? ` · ${telefono(data.numero)}` : ''}</div>
            <div className="text-xs opacity-60">Busca en {data.numeros.length} número{data.numeros.length === 1 ? '' : 's'}
              {data.ultimaBusqueda ? ` · última búsqueda ${cuando(data.ultimaBusqueda.cuando)}` : ''}</div>
          </div>
          <button className={`btn btn-sm editable ${verde}`} disabled={buscando || data.buscando} onClick={buscar}>
            {buscando || data.buscando ? <span className="loading loading-spinner loading-xs" /> : <Ico n="search" className="w-4 h-4" />}{buscando || data.buscando ? 'Buscando…' : 'Buscar imágenes'}</button>
          <label className="text-xs opacity-70 flex items-center gap-1.5">de los últimos
            <select className="select select-xs w-24" value={dias} onChange={e => { setDias(Number(e.target.value)); localStorage.setItem('wa-dias', e.target.value); }}>
              {DIAS.map(d => <option key={d} value={d}>{d} días</option>)}</select></label>
          <button className="btn btn-sm btn-ghost border border-base-300" onClick={() => setVerNumeros(true)}><Ico n="phone" className="w-4 h-4" />Números ({data.numeros.length})</button>
          <button className="btn btn-sm btn-ghost border border-base-300 editable" onClick={desconectar}><Ico n="unlink" className="w-4 h-4" />Desconectar</button>
        </div>
      ) : <div className="alert alert-soft alert-warning text-sm py-2"><Ico n="whatsapp" className="w-4 h-4" /><span>WhatsApp no está conectado. Las fotos que ya se trajeron se pueden leer igual.</span></div>}

      {conectado && !data.numeros.length && <div className="alert alert-soft alert-info text-sm py-2"><Ico n="phone" className="w-4 h-4" />
        <span>Agrega los números de tus suplidores para que «Buscar imágenes» sepa dónde buscar.</span>
        <button className="btn btn-xs editable" onClick={() => setVerNumeros(true)}>Agregar número</button></div>}
      {avisos.length > 0 && <div className="alert alert-soft alert-warning text-sm py-2 items-start"><Ico n="alert" className="w-4 h-4 mt-0.5" />
        <div><b>Algunos chats no se pudieron revisar:</b><ul className="list-disc pl-5">{avisos.map((a, i) => <li key={i}>{a}</li>)}</ul></div>
        <button className="btn btn-xs btn-ghost" onClick={() => setAvisos([])}><Ico n="x" className="w-3.5 h-3.5" /></button></div>}

      {(nuevas.length > 0 || leidas.length > 0) && (
        <div className="rounded-box bg-base-100 border border-base-300 p-4">
          <div className="flex items-center gap-2 mb-3 flex-wrap">
            <Ico n="whatsapp" className="w-4 h-4 text-[#25d366]" />
            <b>{nuevas.length ? `${nuevas.length} foto${nuevas.length === 1 ? '' : 's'} nueva${nuevas.length === 1 ? '' : 's'} de WhatsApp` : 'Fotos de WhatsApp'}</b>
            <span className="text-xs opacity-60 ml-auto">Se leen de una en una, como «Leer foto de una lista»</span>
          </div>
          <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))' }}>
            {[...nuevas, ...leidas].map(f => (
              <div key={f.id} className="rounded-box bg-base-200 border border-base-300 overflow-hidden flex flex-col">
                {f.estado === 'nueva'
                  ? <img src={`/api/whatsapp/fotos/${f.id}/archivo`} alt={`Foto de ${f.suplidor ?? f.numero}`} loading="lazy" className="h-36 w-full object-cover object-top bg-base-300" />
                  : <div className="h-20 grid place-items-center bg-success/10 text-success"><Ico n="check" className="w-7 h-7" /></div>}
                <div className="p-2.5 text-sm flex-1">
                  <div className="font-semibold truncate">{f.suplidor ?? telefono(f.numero)} {f.quien && <span className="badge badge-ghost badge-sm font-normal">{f.quien}</span>}</div>
                  <div className="text-xs opacity-60 truncate" title={f.texto}>{cuando(f.fecha)} · {f.estado === 'leida' ? 'guardada como lista' : f.texto ? `«${f.texto}»` : 'sin texto'}</div>
                </div>
                <div className="px-2.5 pb-2.5 flex gap-1.5">
                  {f.estado === 'nueva' ? <>
                    <button className="btn btn-xs btn-primary editable" disabled={abriendo != null} onClick={() => leer(f)}>
                      {abriendo === f.id ? <span className="loading loading-spinner loading-xs" /> : <Ico n="camera" className="w-3.5 h-3.5" />}Leer y revisar</button>
                    <button className="btn btn-xs btn-ghost border border-base-300 editable" onClick={() => descartar(f)}>No es lista</button>
                  </> : f.listaId && <button className="btn btn-xs btn-ghost border border-base-300" onClick={() => onLista(f.listaId!)}><Ico n="list" className="w-3.5 h-3.5" />Ver lista</button>}
                </div>
              </div>))}
          </div>
        </div>
      )}
      {verNumeros && <Numeros datos={data} fuentes={fuentes} onCerrar={() => setVerNumeros(false)} />}
    </div>
  );
}
