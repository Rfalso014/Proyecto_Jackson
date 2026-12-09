import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { separarColor, titulo } from '@baldera/core/colores';
import { MODULOS } from '@baldera/core/tipos';
import { api, type EstadoLuis } from '../api.ts';
import { useEstado } from '../estado.ts';
import { Cabecera } from './Resumen.tsx';
import { RepartoAprendido } from './RepartoAprendido.tsx';
import { Cargando, ESTADO_AYUDA, Ico, glosario } from './ui.tsx';
import { ESTADO_TXT } from '@baldera/core/calculo';

const Seccion = ({ titulo: t, sub, children, accion }: { titulo: string; sub?: string; children: React.ReactNode; accion?: React.ReactNode }) => (
  <section className="rounded-box bg-base-100 border border-base-300">
    <div className="px-4 py-3 border-b border-base-300 flex items-center gap-2"><div><div className="font-bold">{t}</div>{sub && <div className="text-xs opacity-60">{sub}</div>}</div><div className="ml-auto">{accion}</div></div>
    <div className="p-4">{children}</div>
  </section>);

export function Ajustes() {
  const { modulo, an, modelos, aviso, abrirModelo } = useEstado();
  const qc = useQueryClient();
  const qA = useQuery({ queryKey: ['ajustes', modulo], queryFn: () => api.ajustes(modulo) });
  const [buscar, setBuscar] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const refrescar = () => Promise.all([qc.invalidateQueries({ queryKey: ['ajustes'] }), qc.invalidateQueries({ queryKey: ['analisis'] })]);
  const hacer = async (f: () => Promise<unknown>, ok?: string) => {
    setOcupado(true);
    try { await f(); await refrescar(); if (ok) aviso(ok, 'success'); } catch (e) { aviso((e as Error).message, 'error'); } finally { setOcupado(false); }
  };

  const tiendasERP = an.tiendas.filter(t => !t.especial || t.alias.length);
  const lista = useMemo(() => modelos.filter(m => !buscar || (m.g.nombre + ' ' + m.g.variantes.map(v => v.codigo + ' ' + v.nombre).join(' ')).toLowerCase().includes(buscar.toLowerCase())).slice(0, 40), [modelos, buscar]);
  const porCodigo = useMemo(() => new Map(modelos.flatMap(m => m.g.variantes.map(v => [v.codigo, { g: m.g, v }] as const))), [modelos]);
  const sust = an.sustitutos.map(gr => gr.map(id => modelos.find(m => m.g.id === id)?.g).filter(Boolean)) as { id: string; nombre: string }[][];

  if (qA.isLoading || !qA.data) return <Cargando />;
  const A = qA.data;

  return (
    <main className="flex-1 px-6 pt-6 pb-28 space-y-5">
      <Cabecera ceja={`${MODULOS[modulo]} · Ajustes`} titulo={<>Ajustes</>} sub="Correcciones que la app recuerda: tiendas, columnas del ERP, reparto aprendido, agrupación de colores, descontinuados y sustitutos." />

      {/* ---- columnas del ERP ---- */}
      <Seccion titulo="Columnas del ERP que no se reconocen" sub="Aparecen en los reportes pero no coinciden con ninguna tienda. Dile a la app qué son."
        accion={A.ultimaCarga && <button className="btn btn-sm" disabled={ocupado} onClick={() => hacer(() => api.reprocesar(A.ultimaCarga!), 'Última carga procesada de nuevo con los ajustes')}>
          <Ico n="upload" className="w-4 h-4" />Volver a procesar la última carga</button>}>
        {A.desconocidas.length === 0 ? <div className="text-sm opacity-60">Todas las columnas de la última carga están reconocidas.</div> : (
          <table className="table table-sm"><tbody>{A.desconocidas.map(c => (
            <tr key={c}><td className="font-mono text-sm">{c}</td>
              <td><select className="select select-sm w-64" defaultValue="" disabled={ocupado} onChange={e => e.target.value && hacer(() => api.columna(c, { tiendaId: Number(e.target.value) }), `${c} ahora cuenta como ${an.tiendas.find(t => t.id === Number(e.target.value))?.corto}`)}>
                <option value="" disabled>Es la tienda…</option>{tiendasERP.map(t => <option key={t.id} value={t.id}>{t.corto} ({t.erp})</option>)}</select></td>
              <td><button className="btn btn-ghost btn-sm" disabled={ocupado} onClick={() => hacer(() => api.columna(c, 'ignorar'), `${c}: no es tienda, se ignora`)}>No es una tienda</button></td></tr>))}</tbody></table>)}
        {(A.ignoradas.length > 0 || an.tiendas.some(t => t.alias.length)) && <div className="mt-3 text-xs space-y-1">
          {A.ignoradas.length > 0 && <div><span className="opacity-60">Se ignoran: </span>{A.ignoradas.map(c => <span key={c} className="badge badge-ghost badge-sm mr-1">{c}<button className="ml-1 opacity-60" onClick={() => hacer(() => api.columna(c, 'quitar'))} aria-label={`Dejar de ignorar ${c}`}>×</button></span>)}</div>}
          <div><span className="opacity-60">Otros nombres de tiendas: </span>{an.tiendas.filter(t => t.alias.length).map(t => t.alias.map(a => <span key={a} className="badge badge-ghost badge-sm mr-1">{a} = {t.corto}<button className="ml-1 opacity-60" onClick={() => hacer(() => api.columna(a, 'quitar'))} aria-label={`Quitar ${a}`}>×</button></span>))}</div>
        </div>}
      </Seccion>

      <ConexionLuis />
      <EnlaceParaLuis />

      {/* ---- tiendas ---- */}
      <Seccion titulo="Tiendas" sub="Inactiva = cerrada: solo dona mercancía, nunca recibe.">
        <table className="table table-sm">
          <thead><tr><th>Tienda</th><th>Nombre en el ERP</th><th>Zona</th><th>Ciudad</th><th>Ubicación</th><th>Activa</th></tr></thead>
          <tbody>{an.tiendas.filter(t => t.zona !== 'Almacén' || true).map(t => (
            <tr key={t.id}><td className="font-medium">{t.corto}</td><td className="font-mono text-xs">{t.erp}</td><td>{t.zona}</td><td>{t.ciudad}</td>
              <td className="text-xs">{t.lat != null ? <span className="text-success">✓ en el mapa</span> : <span className="text-warning">sin ubicación</span>}</td>
              <td>{t.zona === 'Almacén' || t.especial ? <span className="text-xs opacity-50">—</span>
                : <input type="checkbox" className="toggle toggle-sm toggle-success" checked={t.activa} disabled={ocupado} aria-label={`${t.corto} activa`}
                    onChange={() => hacer(() => api.tiendaActiva(t.id, !t.activa), `${t.corto}: ${t.activa ? 'inactiva' : 'activa'}`)} />}</td></tr>))}</tbody>
        </table>
      </Seccion>

      <RepartoAprendido Seccion={Seccion} />

      {/* ---- agrupación de colores ---- */}
      <Seccion titulo="Agrupación de colores" sub="La app junta solos los colores del mismo modelo. Si se equivoca, separa un color o une un modelo a otro.">
        <label className="input input-sm w-80 mb-3"><Ico n="search" className="w-4 h-4 opacity-50" /><input type="search" placeholder="Buscar modelo o código…" value={buscar} onChange={e => setBuscar(e.target.value)} /></label>
        <table className="table table-sm">
          <thead><tr><th>Modelo</th><th>Colores (código)</th><th>Unir a otro modelo</th></tr></thead>
          <tbody>{lista.map(({ g }) => (
            <tr key={g.id}>
              <td><button className="font-medium hover:text-primary text-left" onClick={() => abrirModelo(g.id)}>{titulo(g.nombre)}</button></td>
              <td><div className="flex flex-wrap gap-1.5">{g.variantes.map(v => (
                <span key={v.codigo} className="badge badge-ghost gap-1.5" title={v.nombre}><span className="swatch" style={{ background: v.hex }} />{v.color} <span className="opacity-50 num">{v.codigo}</span>
                  {g.variantes.length > 1 && <button className="text-xs underline opacity-70 hover:opacity-100" disabled={ocupado}
                    onClick={() => hacer(() => api.grupo(modulo, v.codigo, `${separarColor(v.nombre).base} #${v.codigo}`), `${v.color} separado`)}>separar</button>}</span>))}</div></td>
              <td><select className="select select-xs w-56" defaultValue="" disabled={ocupado}
                onChange={e => { const destino = modelos.find(m => m.g.id === e.target.value)?.g; if (destino) hacer(() => Promise.all(g.variantes.map(v => api.grupo(modulo, v.codigo, destino.nombre))), `Unido a ${titulo(destino.nombre)}`); }}>
                <option value="" disabled>Unir a…</option>{modelos.filter(m => m.g.id !== g.id).map(m => <option key={m.g.id} value={m.g.id}>{titulo(m.g.nombre)}</option>)}</select></td>
            </tr>))}</tbody>
        </table>
        {A.manual.length > 0 && <div className="mt-4">
          <div className="text-sm font-semibold mb-1">Correcciones hechas a mano</div>
          <div className="flex flex-wrap gap-1.5">{A.manual.map(m => { const x = porCodigo.get(m.codigo); return (
            <span key={m.codigo} className="badge badge-outline gap-1">{x ? `${titulo(x.v.nombre)}` : m.codigo} → {titulo(m.base.replace(/ #\S+$/, ''))}{/ #\S+$/.test(m.base) ? ' (aparte)' : ''}
              <button className="opacity-60 hover:opacity-100" onClick={() => hacer(() => api.grupo(modulo, m.codigo, null), 'Corrección deshecha')} aria-label="Deshacer">×</button></span>); })}</div>
        </div>}
      </Seccion>

      <Respaldos aviso={aviso} />

      {/* ---- descontinuados y sustitutos ---- */}
      <div className="grid lg:grid-cols-2 gap-5">
        <Seccion titulo="Descontinuados" sub="No reciben sugerencia de compra. Se marcan desde el detalle del modelo.">
          {A.descontinuados.length === 0 ? <div className="text-sm opacity-60">Ninguno.</div> : (
            <ul className="space-y-1">{[...new Set(A.descontinuados.map(c => porCodigo.get(c)?.g).filter(Boolean))].map(g => (
              <li key={g!.id} className="flex items-center text-sm"><button className="hover:text-primary" onClick={() => abrirModelo(g!.id)}>{titulo(g!.nombre)}</button>
                <button className="btn btn-ghost btn-xs ml-auto" disabled={ocupado} onClick={() => hacer(() => Promise.all(g!.variantes.map(v => api.descontinuar(modulo, v.codigo, false))), 'Ya no está descontinuado')}>Reactivar</button></li>))}</ul>)}
        </Seccion>
        <Seccion titulo="Sustitutos" sub={modulo === 'claro' ? 'Claro no usa sustitutos.' : 'Grupos de modelos parecidos. Se arman desde el detalle del modelo.'}>
          {modulo === 'claro' || sust.length === 0 ? <div className="text-sm opacity-60">Ninguno.</div> : (
            <ul className="space-y-2">{sust.map((gr, k) => (
              <li key={k} className="flex flex-wrap gap-1.5 items-center text-sm"><span className="badge badge-secondary">Grupo {k + 1}</span>
                {gr.map(m => <span key={m.id} className="badge badge-outline gap-1"><button onClick={() => abrirModelo(m.id)}>{titulo(m.nombre)}</button>
                  <button className="opacity-60" disabled={ocupado} onClick={() => hacer(() => api.sustitutos(modulo, { quitar: m.id }))} aria-label={`Quitar ${titulo(m.nombre)}`}>×</button></span>)}</li>))}</ul>)}
        </Seccion>
      </div>

      {/* ---- glosario ---- */}
      <Seccion titulo="Glosario" sub="Qué significa cada número y cada estado. También lo ves al pasar el puntero por el ⓘ de cada columna.">
        <dl className="grid md:grid-cols-2 gap-x-8 gap-y-3 text-sm">
          {Object.values(glosario(an.cobertura, an.dias)).map(([t, d]) => <div key={t}><dt className="font-semibold">{t}</dt><dd className="opacity-75">{d}</dd></div>)}
          {(['quiebre', 'porq', 'ok', 'parado', 'inactiva', 'almacen'] as const).map(k => <div key={k}><dt className="font-semibold">{ESTADO_TXT[k]}</dt><dd className="opacity-75">{ESTADO_AYUDA[k]}</dd></div>)}
        </dl>
      </Seccion>

      <BorrarDatos aviso={aviso} />
    </main>
  );
}

/* «Borrar datos»: para empezar de cero o quitar una parte. Antes de borrar se guarda un respaldo aparte.
   Las tiendas, sus rutas y los usuarios no se borran nunca. */
function BorrarDatos({ aviso }: { aviso: (t: string, k?: 'success' | 'error') => void }) {
  const qc = useQueryClient();
  const partes = useQuery({ queryKey: ['partesBorrables'], queryFn: api.partesBorrables });
  const [elegidas, setElegidas] = useState<Set<string>>(new Set());
  const [bot, setBot] = useState(false);
  const [texto, setTexto] = useState('');
  const [borrando, setBorrando] = useState(false);
  const todas = Object.keys(partes.data ?? {});
  const todo = todas.length > 0 && todas.every(p => elegidas.has(p)) && bot;
  const alterna = (p: string) => setElegidas(s => { const n = new Set(s); if (n.has(p)) n.delete(p); else n.add(p); return n; });
  const listo = (elegidas.size > 0 || bot) && texto.trim().toUpperCase() === 'BORRAR';
  const borrar = async () => {
    setBorrando(true);
    try {
      const r = await api.borrarDatos({ partes: [...elegidas], bot, confirmar: texto });
      aviso(`Datos borrados. Se guardó un respaldo antes: ${r.respaldo}`, 'success');
      setElegidas(new Set()); setBot(false); setTexto('');
      await qc.invalidateQueries();
    } catch (e) { aviso((e as Error).message, 'error'); } finally { setBorrando(false); }
  };
  return (
    <section className="rounded-box border-2 border-error/40 bg-base-100" aria-labelledby="borrar-titulo">
      <div className="px-4 py-3 border-b border-error/30">
        <div id="borrar-titulo" className="font-bold text-error flex items-center gap-2"><Ico n="alert" className="w-5 h-5" />Borrar datos</div>
        <div className="text-xs opacity-70">Para empezar de cero o quitar una parte. Antes de borrar, la app guarda un respaldo aparte (en la carpeta «respaldos\antes-de-borrar»). Las tiendas, sus rutas y los usuarios no se borran.</div>
      </div>
      <div className="p-4 space-y-3">
        <button className={`btn btn-sm ${todo ? 'btn-error' : 'btn-ghost border border-error/50 text-error'}`} onClick={() => { if (todo) { setElegidas(new Set()); setBot(false); } else { setElegidas(new Set(todas)); setBot(true); } }}>
          {todo ? 'Quitar la selección' : 'Elegir todo (empezar de cero)'}</button>
        <div className="grid md:grid-cols-2 gap-2">
          {Object.entries(partes.data ?? {}).map(([k, t]) => (
            <label key={k} className="flex items-start gap-2 rounded-lg border border-base-300 p-2.5 cursor-pointer hover:bg-base-200/50">
              <input type="checkbox" className="checkbox checkbox-sm checkbox-error mt-0.5" checked={elegidas.has(k)} onChange={() => alterna(k)} /><span className="text-sm">{t}</span></label>))}
          <label className="flex items-start gap-2 rounded-lg border border-base-300 p-2.5 cursor-pointer hover:bg-base-200/50">
            <input type="checkbox" className="checkbox checkbox-sm checkbox-error mt-0.5" checked={bot} onChange={e => setBot(e.target.checked)} /><span className="text-sm">Reportes grabados en el bot y su historial de descargas</span></label>
        </div>
        <div className="flex items-end gap-3 flex-wrap">
          <label className="text-sm">Para confirmar, escribe <b>BORRAR</b>
            <input className="input input-sm block mt-1 w-48" value={texto} onChange={e => setTexto(e.target.value)} placeholder="BORRAR" aria-label="Escribe BORRAR para confirmar" /></label>
          <button className="btn btn-error" disabled={!listo || borrando} onClick={borrar}>
            {borrando ? <span className="loading loading-spinner loading-sm" /> : <Ico n="x" className="w-4 h-4" />}Borrar lo elegido</button>
        </div>
      </div>
    </section>
  );
}

function Respaldos({ aviso }: { aviso: (t: string, k?: 'success' | 'error') => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['respaldos'], queryFn: api.respaldos });
  const [haciendo, setHaciendo] = useState(false);
  const ahora = async () => {
    setHaciendo(true);
    try { const r = await api.respaldar(); aviso(`Respaldo guardado: ${r.archivo}`, 'success'); await qc.invalidateQueries({ queryKey: ['respaldos'] }); }
    catch (e) { aviso((e as Error).message, 'error'); } finally { setHaciendo(false); }
  };
  return (
    <Seccion titulo="Respaldos de la base de datos" sub={`Se hace uno automático cada día a las 10 p. m. y se guardan los últimos 30, en la carpeta app\\respaldos.${q.data?.base === 'pglite' ? ' Ahora mismo es la base de prueba.' : ''}`}
      accion={<button className="btn btn-sm" disabled={haciendo} onClick={ahora}>{haciendo ? <span className="loading loading-spinner loading-xs" /> : <Ico n="download" className="w-4 h-4" />}Respaldar ahora</button>}>
      {!q.data?.respaldos.length ? <div className="text-sm opacity-60">Todavía no hay respaldos.</div> : (
        <table className="table table-sm"><tbody>{q.data.respaldos.map(r => (
          <tr key={r.archivo}><td className="font-mono text-xs">{r.archivo}</td><td className="text-sm">{new Date(r.fecha).toLocaleString('es-DO')}</td><td className="text-right num text-sm">{(r.bytes / 1024 / 1024).toFixed(1)} MB</td></tr>))}</tbody></table>)}
    </Seccion>);
}

/* Enlace para Luis: la web de Jackson puede estar en cualquier PC. Luis copia este enlace y lo pega en su web; su web lee de aquí
   la Ruta (lo mismo que «Enviar a Luis»). Depende de la PC: si la web se instala en otra, el enlace cambia. */
function EnlaceParaLuis() {
  const { aviso } = useEstado();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['luis', 'enlace'], queryFn: api.luisEnlace, refetchInterval: 60_000 });
  const [otras, setOtras] = useState(false), [creando, setCreando] = useState(false);
  const e = q.data, principal = e?.enlaces.find(x => x.principal) ?? e?.enlaces[0];
  const copiar = async (url: string) => {
    try { await navigator.clipboard.writeText(url); }
    catch {   // por http desde otra PC el navegador no deja usar el portapapeles moderno
      const t = document.createElement('textarea'); t.value = url; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove();
    }
    aviso('Enlace copiado: pégalo en la web de Luis', 'success');
  };
  const nuevo = async () => {
    if (!confirm('¿Crear un enlace nuevo? El que tiene Luis deja de servir y tendrá que pegar el nuevo.')) return;
    setCreando(true);
    try { qc.setQueryData(['luis', 'enlace'], await api.luisEnlaceNuevo()); aviso('Enlace nuevo creado: pásaselo a Luis', 'success'); }
    catch (err) { aviso((err as Error).message, 'error'); }
    finally { setCreando(false); }
  };
  return (
    <Seccion titulo="Enlace para Luis" sub="Luis lo copia y lo pega en su web: su web lee de aquí la Ruta de Jackson (lo mismo que «Enviar a Luis»), en la PC donde esté esta web."
      accion={<button className="btn btn-sm btn-ghost border border-base-300" disabled={creando || !e} onClick={nuevo}><Ico n="refresh" className="w-4 h-4" />Crear enlace nuevo</button>}>
      {!e ? <span className="loading loading-spinner loading-sm" /> : !principal ? <div className="text-sm text-warning">Esta PC no tiene ninguna red: conéctala a la red de la oficina.</div> : <div className="text-sm space-y-2">
        <div className="flex gap-2 items-center">
          <input className="input input-sm input-bordered font-mono text-xs flex-1 min-w-0" readOnly value={principal.url} onFocus={ev => ev.currentTarget.select()} aria-label="Enlace para Luis" />
          <button className="btn btn-sm btn-primary" onClick={() => copiar(principal.url)}><Ico n="copy" className="w-4 h-4" />Copiar</button>
        </div>
        <div className="text-xs opacity-70">De esta PC ({e.pc}), red «{principal.red}». Creado el {new Date(e.creado).toLocaleString('es-DO')}.
          {' '}{e.ultimaLectura ? <span className="text-success">Luis lo leyó {new Date(e.ultimaLectura.cuando).toLocaleString('es-DO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })} ({e.ultimaLectura.traslados} traslados).</span> : 'Luis todavía no lo ha leído desde que se encendió la web.'}</div>
        {e.enlaces.length > 1 && <div className="text-xs">
          <button className="link link-hover opacity-70" onClick={() => setOtras(x => !x)}>{otras ? 'Ocultar' : 'Ver'} las otras redes de esta PC ({e.enlaces.length - 1})</button>
          {otras && <ul className="mt-1 space-y-1">{e.enlaces.filter(x => x !== principal).map(x => (
            <li key={x.url} className="flex gap-2 items-center"><span className="opacity-60 w-40 truncate" title={x.red}>{x.red}</span>
              <span className="font-mono truncate flex-1 min-w-0">{x.url}</span><button className="btn btn-xs btn-ghost" onClick={() => copiar(x.url)}>Copiar</button></li>))}</ul>}
        </div>}
        <div className="text-xs opacity-60">Si la web se instala en otra PC o cambia la red, el enlace cambia: vuelve a pasárselo a Luis. La web de Luis tiene que poder leer enlaces (formato en <span className="font-mono">docs/enlace-para-luis.md</span>). No lo compartas fuera de la oficina: con el enlace se ve la Ruta.</div>
      </div>}
    </Seccion>);
}

/* Recibir y enviar desde cualquier PC: se pega la dirección de la API de Luis y la llave de Jackson (la crea Luis en
   Configuración → Carlos y Jackson). Se guardan en el servidor de esta web; la llave no se vuelve a mostrar. */
function FormConexionLuis({ e }: { e: EstadoLuis }) {
  const { aviso } = useEstado();
  const qc = useQueryClient();
  const [abierto, setAbierto] = useState(!e.configurada);
  const [url, setUrl] = useState(e.direccion || 'http://10.0.0.158:8002/api/v1');
  const [llave, setLlave] = useState(''), [guardando, setGuardando] = useState(false);
  const guardar = async (extra: { quitarLlave?: boolean } = {}) => {
    setGuardando(true);
    try {
      await api.luisConexion({ url, ...(llave ? { llave } : {}), ...extra });
      setLlave('');
      const r = await qc.fetchQuery({ queryKey: ['luis', 'estado'], queryFn: api.luisEstado, staleTime: 0 });
      qc.invalidateQueries({ queryKey: ['luis'] });
      aviso(r.conectado ? `Conectado con Luis${r.nombre ? ` · ${r.nombre}` : ''}` : `Guardado, pero sin conexión: ${r.error || 'Luis no responde'}`, r.conectado ? 'success' : 'warning');
      if (r.conectado) setAbierto(false);
    } catch (err) { aviso((err as Error).message, 'error'); }
    finally { setGuardando(false); }
  };
  const quitar = async () => {
    if (!confirm('¿Quitar la conexión puesta aquí? Se vuelve a usar la del archivo .env (si tiene).')) return;
    try { await api.luisConexionQuitar(); await qc.invalidateQueries({ queryKey: ['luis'] }); aviso('Conexión quitada', 'success'); }
    catch (err) { aviso((err as Error).message, 'error'); }
  };
  if (!abierto) return (
    <div className="flex gap-2 items-center pt-1">
      <button className="btn btn-sm btn-ghost border border-base-300" onClick={() => { setUrl(e.direccion || url); setAbierto(true); }}><Ico n="key" className="w-4 h-4" />Cambiar dirección o llave</button>
      <span className="text-xs opacity-60">{e.origen === 'ajustes' ? 'Puesta aquí, en Ajustes.' : e.origen === 'env' ? 'Viene del archivo .env.' : ''}</span>
    </div>);
  return (
    <div className="rounded-box border border-base-300 p-3 space-y-2 mt-1">
      <div className="text-xs opacity-70">Para <b>recibir y enviar</b> desde la PC donde esté esta web. Luis ve su dirección y crea la llave de Jackson en su web: <i>Configuración → Carlos y Jackson</i>. En la misma PC de Luis no hace falta llave.</div>
      <label className="flex flex-col gap-1 max-w-xl"><span className="text-xs opacity-70">Dirección de la API de Luis</span>
        <input className="input input-sm input-bordered font-mono text-xs" value={url} onChange={ev => setUrl(ev.target.value)} placeholder="http://10.0.0.158:8002/api/v1" spellCheck={false} /></label>
      <label className="flex flex-col gap-1 max-w-xl"><span className="text-xs opacity-70">Llave de Jackson {e.conLlave ? '(ya hay una: déjalo vacío para no cambiarla)' : ''}</span>
        <input className="input input-sm input-bordered font-mono text-xs" type="password" autoComplete="off" value={llave} onChange={ev => setLlave(ev.target.value)} placeholder={e.conLlave ? '•••••••• guardada' : 'Pega aquí la llave que te dio Luis'} spellCheck={false} /></label>
      <div className="flex gap-2 flex-wrap items-center">
        <button className="btn btn-sm btn-primary" disabled={guardando || !url.trim()} onClick={() => guardar()}>{guardando ? <span className="loading loading-spinner loading-xs" /> : <Ico n="check" className="w-4 h-4" />}Guardar y probar</button>
        {e.conLlave && <button className="btn btn-sm btn-ghost" disabled={guardando} onClick={() => guardar({ quitarLlave: true })}>Quitar la llave</button>}
        {e.origen === 'ajustes' && <button className="btn btn-sm btn-ghost text-error" disabled={guardando} onClick={quitar}>Quitar conexión</button>}
        {e.configurada && <button className="btn btn-sm btn-ghost" onClick={() => setAbierto(false)}>Cancelar</button>}
      </div>
      <div className="text-[11px] opacity-60">La llave se guarda en el servidor de esta web y no se vuelve a mostrar. Si Luis la rechaza, no se insiste por 15 minutos (Luis la bloquearía).</div>
    </div>);
}

/* Conexión con la web de Luis: solo muestra el estado. La dirección y la llave se ponen en app\.env; la llave nunca se muestra. */
function ConexionLuis() {
  const { aviso } = useEstado();
  const q = useQuery({ queryKey: ['luis', 'estado'], queryFn: api.luisEstado, staleTime: 60_000, retry: false });
  const [probando, setProbando] = useState(false);
  const probar = async () => {
    setProbando(true);
    try { const r = await q.refetch(); aviso(r.data?.conectado ? 'Conectado con Luis' : r.data?.error || 'Sin conexión con Luis', r.data?.conectado ? 'success' : 'warning'); }
    finally { setProbando(false); }
  };
  const e = q.data;
  return (
    <Seccion titulo="Conexión con Luis" sub="Enviar tus sugerencias de traslado, ver y poner traslados por IMEI, equipos por vencer y avisos."
      accion={<button className="btn btn-sm" disabled={probando || !e?.configurada} onClick={probar}>{probando ? <span className="loading loading-spinner loading-xs" /> : <Ico n="refresh" className="w-4 h-4" />}Probar conexión</button>}>
      {!e ? <span className="loading loading-spinner loading-sm" /> : <div className="text-sm space-y-2">
        <div className="flex gap-2 items-center"><span className="opacity-60 w-28">Estado</span>
          {!e.configurada ? <span className="badge badge-ghost">sin configurar</span> : e.conectado ? <span className="badge badge-success">conectado{e.nombre ? ` · ${e.nombre}` : ''}</span> : <span className="badge badge-warning">sin conexión</span>}
          {e.error && <span className="text-error text-xs">{e.error}</span>}</div>
        <div className="flex gap-2"><span className="opacity-60 w-28">Dirección</span><span className="font-mono text-xs">{e.direccion || '—'}</span></div>
        <div className="flex gap-2"><span className="opacity-60 w-28">Llave</span><span>{e.conLlave ? 'configurada'
          : /\/\/(127\.0\.0\.1|localhost|\[::1\])[:/]/.test(e.direccion) || !e.direccion ? 'no hace falta (la web de Luis está en esta PC)'
          : <span className="text-warning">falta: desde otra PC hace falta la llave de Jackson (LUIS_API_LLAVE en <span className="font-mono">app\.env</span>)</span>}</span></div>
        {e.conectado && <div className="flex gap-2"><span className="opacity-60 w-28">Permisos</span><span className="text-xs">{e.permisos.join(' · ') || '—'}</span></div>}
        {e.configurada && <div className="flex gap-2"><span className="opacity-60 w-28">Envío automático</span><span>{e.auto?.activo
          ? <>sí: la Ruta se le manda sola a Luis cada vez que cambia{e.auto.error ? <span className="text-error text-xs"> · último intento falló: {e.auto.error}</span> : null}</>
          : 'apagado (LUIS_AUTO=no): se envía con el botón'}</span></div>}
        <div className="flex gap-2"><span className="opacity-60 w-28">Último envío</span><span>{e.ultimoEnvio
          ? `${new Date(e.ultimoEnvio.cuando).toLocaleString('es-DO')} · ${e.ultimoEnvio.automatico ? '(sola) ' : ''}${e.ultimoEnvio.ok ? `${e.ultimoEnvio.filas} traslados, ${e.ultimoEnvio.equipos} equipos${e.ultimoEnvio.cambiaron === false ? ' (Luis ya la tenía)' : ''}` : `falló: ${e.ultimoEnvio.mensaje}`}`
          : 'todavía no'}</span></div>
        <FormConexionLuis e={e} />
      </div>}
    </Seccion>);
}
