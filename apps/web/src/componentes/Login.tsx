import { useState } from 'react';
import { api } from '../api.ts';

const REGLA = 'Al menos 10 caracteres, con letras y números.';

/** Pantalla de entrada (solo cuando ya hay usuarios). «Crear cuenta» pide una cuenta nueva: queda pendiente hasta que un comprador la aprueba. */
export function Login({ onEntrar }: { onEntrar: () => Promise<void> | void }) {
  const [modo, setModo] = useState<'entrar' | 'crear'>('entrar');
  const [hecho, setHecho] = useState('');
  return (
    <div className="min-h-screen grid place-items-center p-6">
      <div className="w-full max-w-sm bg-base-100 border border-base-300 rounded-[1.5rem] shadow-2xl overflow-hidden">
        <div className="grad h-1.5" />
        <div className="p-8 space-y-4">
          <img src="/logo-color.png" className="h-9 solo-claro" alt="Baldera Comunicaciones" /><img src="/logo-blanco.png" className="h-9 solo-oscuro" alt="Baldera Comunicaciones" />
          {modo === 'entrar'
            ? <Entrar onEntrar={onEntrar} aviso={hecho} onCrear={() => { setHecho(''); setModo('crear'); }} />
            : <CrearCuenta onListo={m => { setHecho(m); setModo('entrar'); }} onVolver={() => setModo('entrar')} />}
        </div>
      </div>
    </div>
  );
}

const Campo = ({ t, ayuda, children }: { t: string; ayuda?: string; children: React.ReactNode }) => (
  <label className="block"><span className="text-sm font-medium block mb-1">{t}</span>{children}{ayuda && <span className="text-xs opacity-60 block mt-1">{ayuda}</span>}</label>);

function Entrar({ onEntrar, aviso, onCrear }: { onEntrar: () => Promise<void> | void; aviso: string; onCrear: () => void }) {
  const [usuario, setUsuario] = useState(''), [clave, setClave] = useState('');
  const [error, setError] = useState(''), [enviando, setEnviando] = useState(false);
  const entrar = async (e: React.FormEvent) => {
    e.preventDefault(); setEnviando(true); setError('');
    try { await api.login(usuario, clave); await onEntrar(); } catch (err) { setError((err as Error).message); setEnviando(false); }
  };
  return (
    <form onSubmit={entrar} className="space-y-4">
      <div><div className="eyebrow text-primary">Asistente de Compras</div><h1 className="text-2xl font-extrabold">Inicia sesión</h1></div>
      {aviso && <div role="status" className="alert alert-soft alert-success text-sm">{aviso}</div>}
      <Campo t="Usuario"><input className="input w-full" autoComplete="username" autoFocus value={usuario} onChange={e => setUsuario(e.target.value)} required /></Campo>
      <Campo t="Contraseña"><input className="input w-full" type="password" autoComplete="current-password" value={clave} onChange={e => setClave(e.target.value)} required /></Campo>
      {error && <div role="alert" className="alert alert-soft alert-error text-sm">{error}</div>}
      <button className="btn btn-primary w-full" disabled={enviando}>{enviando ? <span className="loading loading-spinner loading-sm" /> : 'Entrar'}</button>
      <div className="text-sm text-center opacity-80">¿No tienes cuenta? <button type="button" className="link link-primary" onClick={onCrear}>Crear cuenta</button></div>
    </form>
  );
}

function CrearCuenta({ onListo, onVolver }: { onListo: (mensaje: string) => void; onVolver: () => void }) {
  const [f, setF] = useState({ usuario: '', nombre: '', clave: '', repetir: '' });
  const [error, setError] = useState(''), [enviando, setEnviando] = useState(false);
  const crear = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    if (f.clave !== f.repetir) return setError('Las contraseñas no coinciden.');
    setEnviando(true);
    try { const r = await api.crearCuenta({ usuario: f.usuario, nombre: f.nombre, clave: f.clave }); onListo(r.mensaje); }
    catch (err) { setError((err as Error).message); } finally { setEnviando(false); }
  };
  return (
    <form onSubmit={crear} className="space-y-3">
      <div><div className="eyebrow text-primary">Asistente de Compras</div><h1 className="text-2xl font-extrabold">Crear cuenta</h1>
        <p className="text-sm opacity-70 mt-1">Un comprador tiene que aprobarla antes de que puedas entrar.</p></div>
      <Campo t="Nombre"><input className="input w-full" autoComplete="name" autoFocus value={f.nombre} onChange={e => setF({ ...f, nombre: e.target.value })} required /></Campo>
      <Campo t="Usuario" ayuda="Para entrar: sin espacios ni acentos (ej. maria.perez)."><input className="input w-full" autoComplete="username" value={f.usuario} onChange={e => setF({ ...f, usuario: e.target.value })} required /></Campo>
      <Campo t="Contraseña" ayuda={REGLA}><input className="input w-full" type="password" autoComplete="new-password" value={f.clave} onChange={e => setF({ ...f, clave: e.target.value })} required minLength={10} /></Campo>
      <Campo t="Repítela"><input className="input w-full" type="password" autoComplete="new-password" value={f.repetir} onChange={e => setF({ ...f, repetir: e.target.value })} required /></Campo>
      {error && <div role="alert" className="alert alert-soft alert-error text-sm">{error}</div>}
      <button className="btn btn-primary w-full" disabled={enviando}>{enviando ? <span className="loading loading-spinner loading-sm" /> : 'Pedir la cuenta'}</button>
      <button type="button" className="btn btn-ghost w-full" onClick={onVolver}>Ya tengo cuenta: entrar</button>
    </form>
  );
}
