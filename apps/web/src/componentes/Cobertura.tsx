import { useEffect, useState } from 'react';

/* Cobertura objetivo en la barra superior: compacta pero bien visible.
   Días de inventario que quieres tener después de comprar (cambia el sugerido). */
export function CoberturaBarra({ cob, setCob }: { cob: number; setCob: (n: number) => void }) {
  const [txt, setTxt] = useState(String(cob));
  useEffect(() => { setTxt(String(cob)); }, [cob]);
  const poner = (n: number) => setCob(Math.max(1, Math.min(180, Math.round(n) || 15)));
  return (
    <div className="flex items-center gap-2 rounded-field border border-primary/60 bg-primary/10 pl-3 pr-1 py-1"
      title="Cobertura objetivo: días de inventario que quieres tener después de comprar. Cambia el sugerido de compra.">
      <span className="text-xs font-bold uppercase tracking-wider text-primary">Cobertura</span>
      <div className="join">
        <button className="btn btn-sm join-item" onClick={() => poner(cob - 1)} aria-label="Un día menos">−</button>
        <input type="number" min={1} max={180} className="input input-sm join-item w-16 px-1 text-center text-base font-extrabold num sin-flechas" aria-label="Días de cobertura"
          value={txt} onChange={e => setTxt(e.target.value)} onBlur={() => poner(Number(txt))} onKeyDown={e => e.key === 'Enter' && poner(Number(txt))} />
        <button className="btn btn-sm join-item" onClick={() => poner(cob + 1)} aria-label="Un día más">+</button>
      </div>
      <span className="text-xs font-semibold pr-1">días</span>
    </div>
  );
}
