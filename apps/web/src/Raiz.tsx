import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api.ts';
import { App } from './App.tsx';
import { Login } from './componentes/Login.tsx';
import { Cargando } from './componentes/ui.tsx';
import { cambioDeSesion } from './sesion.ts';

/* Decide si mostrar el login (solo cuando ya existen usuarios) o la app. */
export function Raiz() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['sesion'], queryFn: api.sesion, staleTime: 60000 });
  useEffect(() => { const f = () => qc.invalidateQueries({ queryKey: ['sesion'] }); addEventListener('ac-sesion', f); return () => removeEventListener('ac-sesion', f); }, [qc]);
  if (q.isLoading) return <Cargando texto="Conectando…" />;
  if (q.isError) return <div className="p-10"><div className="alert alert-error">No se pudo conectar con el servidor: {(q.error as Error).message}</div></div>;
  if (q.data?.requiereLogin && !q.data.usuario) return <Login onEntrar={() => cambioDeSesion(qc)} />;
  return <App usuario={q.data?.usuario ?? null} />;
}
