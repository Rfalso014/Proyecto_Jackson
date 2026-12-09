import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { separarColor, titulo } from '@baldera/core/colores';
import { MODULOS } from '@baldera/core/tipos';
import { api } from '../api.ts';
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
        {!e.configurada && <div className="text-xs opacity-70 pt-1">Para conectar: pon en <span className="font-mono">app\.env</span> la línea <span className="font-mono">LUIS_API_URL=http://127.0.0.1:8002/api/v1</span> si la web de Luis está en esta PC (sin llave). Desde otra PC de la oficina: <span className="font-mono">LUIS_API_URL=http://10.0.0.158:8002/api/v1</span> y la llave de Jackson en <span className="font-mono">LUIS_API_LLAVE=</span> (Luis la crea en Configuración → Carlos y Jackson; solo por la red local). Luego reinicia la web.</div>}
      </div>}
    </Seccion>);
}
