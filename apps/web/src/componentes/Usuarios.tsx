import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type UsuarioApp } from '../api.ts';
import { cambioDeSesion } from '../sesion.ts';
import { Ico, Ventana } from './ui.tsx';

type Aviso = (t: string, k?: 'success' | 'error') => void;
const REGLA = 'Al menos 10 caracteres, con letras y números.';
const ROL_TXT: Record<UsuarioApp['rol'], string> = { comprador: 'Comprador (todo)', almacen: 'Almacén (solo consulta)' };

const Campo = ({ t, children, ayuda }: { t: string; children: React.ReactNode; ayuda?: string }) => (
  <label className="block"><span className="text-sm font-medium block mb-1">{t}</span>{children}{ayuda && <span className="text-xs opacity-60 block mt-1">{ayuda}</span>}</label>);

/** Ajustes → Usuarios. Sin usuarios: formulario para crear el primero (activa el inicio de sesión). Con usuarios: lista y alta (solo comprador). */
export function Usuarios({ aviso }: { aviso: Aviso }) {
  const qc = useQueryClient();
  const qS = useQuery({ queryKey: ['sesion'], queryFn: api.sesion, staleTime: 60000 });
  const yo = qS.data?.usuario ?? null;
  const qU = useQuery({ queryKey: ['usuarios'], queryFn: api.usuarios, enabled: yo?.rol === 'comprador' });
  if (!qS.data) return null;
  if (!qS.data.requiereLogin) return <PrimerUsuario aviso={aviso} onListo={() => cambioDeSesion(qc)} />;
  if (yo?.rol !== 'comprador') return null;
  const recargar = () => qc.invalidateQueries({ queryKey: ['usuarios'] });
  const pendientes = (qU.data ?? []).filter(u => u.pendiente), resto = (qU.data ?? []).filter(u => !u.pendiente);
  return (<>
    {pendientes.length > 0 && <Pendientes lista={pendientes} aviso={aviso} onCambio={recargar} />}
    <section className="rounded-box bg-base-100 border border-base-300" aria-labelledby="usuarios-titulo">
      <div className="px-4 py-3 border-b border-base-300"><div id="usuarios-titulo" className="font-bold">Usuarios</div>
        <div className="text-xs opacity-60">Quién puede entrar. «Comprador» puede todo; «Almacén» solo consulta y descarga.</div></div>
      <div className="p-4 space-y-4">
        {qU.isLoading ? <span className="loading loading-spinner loading-sm" /> : qU.isError ? <div className="alert alert-error text-sm">{(qU.error as Error).message}</div> : (
          <div className="overflow-x-auto"><table className="table table-sm">
            <thead><tr><th>Usuario</th><th>Nombre</th><th>Rol</th><th>Estado</th><th /></tr></thead>
            <tbody>{resto.map(u => <FilaUsuario key={u.id} u={u} esYo={u.id === yo.id} aviso={aviso} onCambio={recargar} />)}</tbody>
          </table></div>)}
        <NuevoUsuario aviso={aviso} onCreado={recargar} />
      </div>
    </section></>);
}

/** Cuentas pedidas con «Crear cuenta» en la pantalla de entrada: el comprador las aprueba (eligiendo el rol) o las rechaza. */
function Pendientes({ lista, aviso, onCambio }: { lista: UsuarioApp[]; aviso: Aviso; onCambio: () => void }) {
  const [ocupado, setOcupado] = useState<number | null>(null);
  const hacer = async (u: UsuarioApp, f: () => Promise<unknown>, ok: string) => {
    setOcupado(u.id);
    try { await f(); aviso(ok, 'success'); onCambio(); } catch (e) { aviso((e as Error).message, 'error'); } finally { setOcupado(null); }
  };
  return (
    <section className="rounded-box bg-base-100 border-2 border-warning/50" aria-labelledby="pendientes-titulo">
      <div className="px-4 py-3 border-b border-base-300"><div id="pendientes-titulo" className="font-bold">Cuentas por aprobar <span className="badge badge-warning badge-sm ml-1">{lista.length}</span></div>
        <div className="text-xs opacity-70">Las pidieron desde la pantalla de entrada. No pueden entrar hasta que las apruebes. Si no conoces a la persona, recházala.</div></div>
      <ul className="divide-y divide-base-300">
        {lista.map(u => (
          <li key={u.id} className="px-4 py-3 flex flex-wrap items-center gap-3">
            <div className="min-w-48"><div className="font-medium">{u.nombre}</div>
              <div className="text-xs opacity-60"><span className="font-mono">{u.usuario}</span> · pedida el {new Date(u.creado).toLocaleString('es-DO', { dateStyle: 'medium', timeStyle: 'short' })}</div></div>
            <div className="ml-auto flex flex-wrap gap-2">
              <button className="btn btn-sm btn-primary" disabled={ocupado === u.id} onClick={() => hacer(u, () => api.cambiarUsuario(u.id, { activo: true, rol: 'almacen' }), `${u.usuario} aprobado como ${ROL_TXT.almacen}`)}>Aprobar: Almacén</button>
              <button className="btn btn-sm" disabled={ocupado === u.id} onClick={() => hacer(u, () => api.cambiarUsuario(u.id, { activo: true, rol: 'comprador' }), `${u.usuario} aprobado como ${ROL_TXT.comprador}`)}>Aprobar: Comprador</button>
              <button className="btn btn-sm btn-ghost text-error" disabled={ocupado === u.id} onClick={() => hacer(u, () => api.rechazarUsuario(u.id), `Cuenta de ${u.usuario} rechazada`)}>Rechazar</button>
            </div>
          </li>))}
      </ul>
    </section>);
}

function FilaUsuario({ u, esYo, aviso, onCambio }: { u: UsuarioApp; esYo: boolean; aviso: Aviso; onCambio: () => void }) {
  const [ocupado, setOcupado] = useState(false), [clave, setClave] = useState<string | null>(null);
  const cambiar = async (x: Parameters<typeof api.cambiarUsuario>[1], ok: string) => {
    setOcupado(true);
    try { await api.cambiarUsuario(u.id, x); aviso(ok, 'success'); onCambio(); setClave(null); } catch (e) { aviso((e as Error).message, 'error'); } finally { setOcupado(false); }
  };
  return (<>
    <tr className={u.activo ? '' : 'opacity-50'}>
      <td className="font-mono">{u.usuario}{esYo && <span className="badge badge-ghost badge-sm ml-2">tú</span>}</td>
      <td>{u.nombre}</td>
      <td><select className="select select-sm" aria-label={`Rol de ${u.usuario}`} value={u.rol} disabled={ocupado}
        onChange={e => cambiar({ rol: e.target.value as UsuarioApp['rol'] }, `${u.usuario}: ahora es ${ROL_TXT[e.target.value as UsuarioApp['rol']]}`)}>
        {Object.entries(ROL_TXT).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></td>
      <td>{u.activo ? <span className="badge badge-success badge-soft badge-sm">Activo</span> : <span className="badge badge-ghost badge-sm">Desactivado</span>}</td>
      <td className="text-right whitespace-nowrap">
        <button className="btn btn-ghost btn-sm" disabled={ocupado} onClick={() => setClave(clave === null ? '' : null)}><Ico n="key" className="w-4 h-4" />Contraseña</button>
        <button className="btn btn-ghost btn-sm" disabled={ocupado} onClick={() => cambiar({ activo: !u.activo }, `${u.usuario} ${u.activo ? 'desactivado' : 'activado'}`)}>{u.activo ? 'Desactivar' : 'Activar'}</button>
      </td>
    </tr>
    {clave !== null && <tr><td colSpan={5}>
      <form className="flex flex-wrap items-end gap-2" onSubmit={e => { e.preventDefault(); void cambiar({ clave }, `Contraseña de ${u.usuario} cambiada. Sus sesiones abiertas se cerraron.`); }}>
        <Campo t={`Nueva contraseña de ${u.usuario}`} ayuda={REGLA}><input className="input input-sm w-72" type="password" autoComplete="new-password" value={clave} onChange={e => setClave(e.target.value)} required minLength={10} /></Campo>
        <button className="btn btn-primary btn-sm" disabled={ocupado}>Guardar</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setClave(null)}>Cancelar</button>
      </form></td></tr>}
  </>);
}

function NuevoUsuario({ aviso, onCreado }: { aviso: Aviso; onCreado: () => void }) {
  const vacio = { usuario: '', nombre: '', rol: 'almacen' as UsuarioApp['rol'], clave: '' };
  const [f, setF] = useState(vacio), [abierto, setAbierto] = useState(false), [ocupado, setOcupado] = useState(false);
  if (!abierto) return <button className="btn btn-sm" onClick={() => setAbierto(true)}><Ico n="plus" className="w-4 h-4" />Nuevo usuario</button>;
  const crear = async (e: React.FormEvent) => {
    e.preventDefault(); setOcupado(true);
    try { await api.crearUsuario(f); aviso(`Usuario «${f.usuario}» creado`, 'success'); setF(vacio); setAbierto(false); onCreado(); }
    catch (err) { aviso((err as Error).message, 'error'); } finally { setOcupado(false); }
  };
  return (
    <form onSubmit={crear} className="rounded-box border border-base-300 p-4 grid gap-3 sm:grid-cols-2">
      <Campo t="Usuario" ayuda="Para entrar: sin espacios ni acentos (ej. maria.perez)."><input className="input input-sm w-full" autoComplete="off" value={f.usuario} onChange={e => setF({ ...f, usuario: e.target.value })} required /></Campo>
      <Campo t="Nombre"><input className="input input-sm w-full" value={f.nombre} onChange={e => setF({ ...f, nombre: e.target.value })} required /></Campo>
      <Campo t="Rol"><select className="select select-sm w-full" value={f.rol} onChange={e => setF({ ...f, rol: e.target.value as UsuarioApp['rol'] })}>
        {Object.entries(ROL_TXT).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Campo>
      <Campo t="Contraseña" ayuda={REGLA}><input className="input input-sm w-full" type="password" autoComplete="new-password" value={f.clave} onChange={e => setF({ ...f, clave: e.target.value })} required minLength={10} /></Campo>
      <div className="sm:col-span-2 flex gap-2"><button className="btn btn-primary btn-sm" disabled={ocupado}>Crear usuario</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAbierto(false)}>Cancelar</button></div>
    </form>);
}

/** Mientras no hay usuarios la app está abierta a toda la red: aquí se crea el primero y se activa el inicio de sesión. */
function PrimerUsuario({ aviso, onListo }: { aviso: Aviso; onListo: () => void }) {
  const [f, setF] = useState({ usuario: '', nombre: '', clave: '', repetir: '' }), [ocupado, setOcupado] = useState(false);
  const crear = async (e: React.FormEvent) => {
    e.preventDefault();
    if (f.clave !== f.repetir) return aviso('Las contraseñas no coinciden.', 'error');
    setOcupado(true);
    try { await api.primerUsuario({ usuario: f.usuario, nombre: f.nombre, clave: f.clave }); aviso('Listo: desde ahora la app pide usuario y contraseña.', 'success'); onListo(); }
    catch (err) { aviso((err as Error).message, 'error'); } finally { setOcupado(false); }
  };
  return (
    <section className="rounded-box bg-base-100 border-2 border-warning/50" aria-labelledby="primer-titulo">
      <div className="px-4 py-3 border-b border-base-300"><div id="primer-titulo" className="font-bold">Inicio de sesión</div>
        <div className="text-xs opacity-70">Ahora mismo cualquiera en la red puede entrar y cambiar datos. Crea tu usuario: será «comprador» y desde ese momento la app pedirá usuario y contraseña. Después agregas a los demás aquí mismo.</div></div>
      <form onSubmit={crear} className="p-4 grid gap-3 sm:grid-cols-2 max-w-2xl">
        <Campo t="Usuario" ayuda="Para entrar: sin espacios ni acentos (ej. jackson)."><input className="input input-sm w-full" autoComplete="username" value={f.usuario} onChange={e => setF({ ...f, usuario: e.target.value })} required /></Campo>
        <Campo t="Nombre"><input className="input input-sm w-full" autoComplete="name" value={f.nombre} onChange={e => setF({ ...f, nombre: e.target.value })} required /></Campo>
        <Campo t="Contraseña" ayuda={REGLA}><input className="input input-sm w-full" type="password" autoComplete="new-password" value={f.clave} onChange={e => setF({ ...f, clave: e.target.value })} required minLength={10} /></Campo>
        <Campo t="Repítela"><input className="input input-sm w-full" type="password" autoComplete="new-password" value={f.repetir} onChange={e => setF({ ...f, repetir: e.target.value })} required /></Campo>
        <div className="sm:col-span-2"><button className="btn btn-primary btn-sm" disabled={ocupado}><Ico n="key" className="w-4 h-4" />Crear mi usuario y activar el inicio de sesión</button></div>
      </form>
    </section>);
}

/** Ventana «Cambiar mi contraseña» (menú del usuario, cualquier rol). */
export function CambiarMiClave({ onCerrar, aviso }: { onCerrar: () => void; aviso: Aviso }) {
  const [f, setF] = useState({ actual: '', nueva: '', repetir: '' }), [error, setError] = useState(''), [ocupado, setOcupado] = useState(false);
  const guardar = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    if (f.nueva !== f.repetir) return setError('Las contraseñas nuevas no coinciden.');
    setOcupado(true);
    try { await api.miClave(f.actual, f.nueva); aviso('Contraseña cambiada. Se cerraron tus otras sesiones.', 'success'); onCerrar(); }
    catch (err) { setError((err as Error).message); } finally { setOcupado(false); }
  };
  return (
    <Ventana titulo="Cambiar mi contraseña" onCerrar={onCerrar} ancho="max-w-md">
      <form onSubmit={guardar} className="p-6 space-y-3">
        <Campo t="Contraseña actual"><input className="input w-full" type="password" autoComplete="current-password" autoFocus value={f.actual} onChange={e => setF({ ...f, actual: e.target.value })} required /></Campo>
        <Campo t="Nueva contraseña" ayuda={REGLA}><input className="input w-full" type="password" autoComplete="new-password" value={f.nueva} onChange={e => setF({ ...f, nueva: e.target.value })} required minLength={10} /></Campo>
        <Campo t="Repite la nueva"><input className="input w-full" type="password" autoComplete="new-password" value={f.repetir} onChange={e => setF({ ...f, repetir: e.target.value })} required /></Campo>
        {error && <div role="alert" className="alert alert-soft alert-error text-sm">{error}</div>}
        <button className="btn btn-primary w-full" disabled={ocupado}>{ocupado ? <span className="loading loading-spinner loading-sm" /> : 'Guardar'}</button>
      </form>
    </Ventana>);
}
