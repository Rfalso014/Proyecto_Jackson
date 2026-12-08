import { Component, StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import './estilos.css';
import { Raiz } from './Raiz.tsx';

/** Si algo de la pantalla falla, se muestra un aviso con «Recargar» en vez de quedar la página en blanco/negro. */
class SinPantallaNegra extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) { console.error(error); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="min-h-screen grid place-items-center p-6 bg-base-200">
        <div className="bg-base-100 rounded-box border border-base-300 shadow p-6 max-w-md space-y-3">
          <h2 className="font-bold text-lg">Algo de la pantalla falló</h2>
          <p className="text-sm opacity-70">Tus datos están bien. Recarga la página para seguir.</p>
          <p className="text-xs opacity-50 font-mono break-all">{this.state.error.message}</p>
          <button className="btn btn-primary btn-sm" onClick={() => location.reload()}>Recargar</button>
        </div>
      </div>
    );
  }
}

const qc = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1 } } });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SinPantallaNegra><QueryClientProvider client={qc}><Raiz /></QueryClientProvider></SinPantallaNegra>
  </StrictMode>,
);
