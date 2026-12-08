import { Ico } from './ui.tsx';

/* Pantalla de carga: se pone encima de la página mientras pasa algo que tarda (conectar WhatsApp, subir la lista del ERP,
   buscar imágenes…). Dice en qué paso va; si se sabe el porcentaje, muestra la barra. */
export interface PasoCarga { texto: string; estado: 'hecho' | 'ahora' | 'luego'; detalle?: string }

export function PantallaCarga({ titulo, pasos, porcentaje, nota, icono }: { titulo: string; pasos: PasoCarga[]; porcentaje?: number | null; nota?: string; icono?: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-[80] bg-black/60 grid place-items-center p-6" role="status" aria-live="polite">
      <div className="bg-base-100 rounded-box shadow-2xl w-full max-w-md p-6 border border-base-300">
        <div className="flex items-center gap-3 mb-4">
          {icono ?? <span className="loading loading-spinner loading-md text-primary" />}
          <h3 className="font-bold text-lg">{titulo}</h3>
        </div>
        <ol className="space-y-2.5">
          {pasos.map((p, i) => (
            <li key={i} className={`flex items-start gap-3 text-sm ${p.estado === 'luego' ? 'opacity-45' : ''}`}>
              <span className="w-5 h-5 shrink-0 grid place-items-center mt-px">
                {p.estado === 'hecho' ? <span className="w-5 h-5 rounded-full bg-success text-success-content grid place-items-center"><Ico n="check" className="w-3.5 h-3.5" /></span>
                  : p.estado === 'ahora' ? <span className="loading loading-spinner loading-xs text-primary" />
                  : <span className="w-2 h-2 rounded-full bg-base-content/30" />}
              </span>
              <span><span className={p.estado === 'ahora' ? 'font-semibold' : ''}>{p.texto}</span>{p.detalle && <span className="block text-xs opacity-60">{p.detalle}</span>}</span>
            </li>))}
        </ol>
        {porcentaje != null
          ? <div className="mt-5"><progress className="progress progress-primary w-full" value={porcentaje} max={100} /><div className="text-xs opacity-60 text-right num mt-1">{Math.round(porcentaje)}%</div></div>
          : <progress className="progress progress-primary w-full mt-5" />}
        {nota && <p className="text-xs opacity-60 mt-3">{nota}</p>}
      </div>
    </div>
  );
}
