import { useState } from 'react';
import { api } from '../api.ts';

export function Login({ onEntrar }: { onEntrar: () => void }) {
  const [usuario, setUsuario] = useState(''), [clave, setClave] = useState('');
  const [error, setError] = useState(''), [enviando, setEnviando] = useState(false);
  const entrar = async (e: React.FormEvent) => {
    e.preventDefault(); setEnviando(true); setError('');
    try { await api.login(usuario, clave); onEntrar(); } catch (err) { setError((err as Error).message); } finally { setEnviando(false); }
  };
  return (
    <div className="min-h-screen grid place-items-center p-6">
      <form onSubmit={entrar} className="w-full max-w-sm bg-base-100 border border-base-300 rounded-[1.5rem] shadow-2xl overflow-hidden">
        <div className="grad h-1.5" />
        <div className="p-8 space-y-4">
          <img src="/logo-color.png" className="h-9 solo-claro" alt="Baldera Comunicaciones" /><img src="/logo-blanco.png" className="h-9 solo-oscuro" alt="Baldera Comunicaciones" />
          <div><div className="eyebrow text-primary">Asistente de Compras</div><h1 className="text-2xl font-extrabold">Inicia sesión</h1></div>
          <label className="block"><span className="text-sm font-medium block mb-1">Usuario</span>
            <input className="input w-full" autoComplete="username" autoFocus value={usuario} onChange={e => setUsuario(e.target.value)} required /></label>
          <label className="block"><span className="text-sm font-medium block mb-1">Contraseña</span>
            <input className="input w-full" type="password" autoComplete="current-password" value={clave} onChange={e => setClave(e.target.value)} required /></label>
          {error && <div role="alert" className="alert alert-soft alert-error text-sm">{error}</div>}
          <button className="btn btn-primary w-full" disabled={enviando}>{enviando ? <span className="loading loading-spinner loading-sm" /> : 'Entrar'}</button>
        </div>
      </form>
    </div>
  );
}
