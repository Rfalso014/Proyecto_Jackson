import { useContext, useEffect, type ReactNode } from 'react';
import { ESTADO_HEX, ESTADO_TXT, type Estado, type Estatus, type Prioridad } from '@baldera/core/calculo';
import { titulo } from '@baldera/core/colores';
import type { Modelo } from '@baldera/core/tipos';
import { Ctx } from '../estado.ts';

const P: Record<string, ReactNode> = {
  chart: <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />,
  cart: <><circle cx="9" cy="20" r="1.5" /><circle cx="18" cy="20" r="1.5" /><path d="M2 3h3l2.5 12h12L22 7H6" /></>,
  truck: <><path d="M2 6h12v10H2zM14 10h4l3 3v3h-7z" /><circle cx="6" cy="18" r="2" /><circle cx="17" cy="18" r="2" /></>,
  store: <path d="M3 9l1.5-5h15L21 9M4 9v11h16V9M3 9h18M9 20v-6h6v6" />,
  alert: <path d="M12 3l10 18H2zM12 10v5M12 18h.01" />,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></>,
  x: <path d="M6 6l12 12M18 6L6 18" />,
  filter: <path d="M3 5h18l-7 8v6l-4 2v-8z" />,
  upload: <path d="M12 16V4M7 9l5-5 5 5M4 20h16" />,
  download: <path d="M12 4v12M7 11l5 5 5-5M4 20h16" />,
  mail: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 7l9 6 9-6" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>,
  moon: <path d="M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10z" />,
  gear: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></>,
  link: <path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1" />,
  ban: <><circle cx="12" cy="12" r="9" /><path d="M5.6 5.6l12.8 12.8" /></>,
  tag: <><path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z" /><circle cx="8" cy="8" r="1.5" /></>,
  check: <path d="M5 12l5 5L20 7" />,
  pen: <path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4" />,
  key: <><circle cx="8" cy="15" r="4" /><path d="M11 12l9-9M17 6l3 3M15 8l2 2" /></>,
  globe: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></>,
  play: <path d="M7 5v14l12-7z" />,
  pause: <path d="M8 5v14M16 5v14" />,
  refresh: <path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" />,
  folder: <path d="M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" />,
  eye: <><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></>,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" /></>,
  archivo: <path d="M6 2h8l5 5v15H6zM14 2v5h5M9 13h7M9 17h7" />,
  list: <path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" />,
  bot: <><rect x="4" y="8" width="16" height="12" rx="3" /><path d="M12 8V4M9 14h.01M15 14h.01M2 13v3M22 13v3" /></>,
  record: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="4" fill="currentColor" /></>,
  dots: <path d="M5 12h.01M12 12h.01M19 12h.01" />,
  camera: <><path d="M3 8a2 2 0 0 1 2-2h2l2-2h6l2 2h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><circle cx="12" cy="13" r="4" /></>,
  zoom: <><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4M11 8v6M8 11h6" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  whatsapp: <><path d="M3.5 20.5l1.3-4.3A8.5 8.5 0 1 1 8 19.3z" /><path d="M9 8.5c0 3.5 3 6.5 6.5 6.5l1-1.5-2-1-1 .8a5 5 0 0 1-2.8-2.8l.8-1-1-2z" /></>,
  phone: <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z" />,
  unlink: <path d="M10 14a5 5 0 0 0 7 0l1.5-1.5M14 10a5 5 0 0 0-7 0L5.5 11.5M4 4l16 16" />,
  arrowLeft: <path d="M19 12H5M11 6l-6 6 6 6" />,
  chevDown: <path d="M6 9l6 6 6-6" />,
  inbox: <><path d="M4 13l2.5-7h11L20 13v6H4z" /><path d="M4 13h4.5l1 2h5l1-2H20" /></>,
  arrowRight: <path d="M5 12h14M13 6l6 6-6 6" />,
  home: <path d="M3 11l9-7 9 7M5 9.5V20h5v-6h4v6h5V9.5" />,
  panel: <><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M9 4v16" /></>,
  logout: <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 8l-4 4 4 4M6 12h10" />,
  users: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6.5 6.5 0 0 1 3.5 6" /></>,
};
export const Ico = ({ n, className = 'w-5 h-5' }: { n: keyof typeof P | string; className?: string }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>{P[n]}</svg>
);

export const ESTADO_AYUDA: Record<Estado, string> = {
  quiebre: 'Vendió y tiene 0: está en cero.',
  porq: 'Vendió y tiene menos de lo que vendió en el período: va camino a cero.',
  ok: 'Tiene igual o más de lo que vendió en el período.',
  parado: 'Tiene, pero no vendió nada en el período.',
  almacen: 'Stock guardado en el almacén.',
  inactiva: 'Tienda cerrada: no recibe, solo puede dar.',
  vacio: 'No vende ni tiene.',
  especial: 'Call Center: no recibe ni da.',
};
export const ChipEstado = ({ e }: { e: Estado }) => (
  <span className="est" title={ESTADO_AYUDA[e]} style={{ color: ESTADO_HEX[e], background: `color-mix(in oklab, ${ESTADO_HEX[e]} 14%, transparent)` }}>{ESTADO_TXT[e]}</span>
);

/* Explicación de cada número o palabra (al pasar el puntero y en el glosario de Ajustes). */
export function glosario(cob: number, dias: number): Record<string, [string, string]> {
  return {
    V: ['Vendidas (V)', `Unidades vendidas en el período del reporte (${dias} días).`],
    S: ['Stock (S)', 'Lo que hay hoy, sumando todas las tiendas y el almacén.'],
    tiendas: ['Tiendas', 'Una barrita por tienda: la altura es lo que vende y el color, su estado (quiebre, por quebrarse, bien, parado).'],
    sugerido: ['Sugerido', `Lo que se vende en ${cob} días menos lo que ya hay: vendidas × ${cob} ÷ ${dias} − stock. Los descontinuados no tienen sugerido.`],
    comprar: ['Comprar', 'Lo que vas a pedir. Si escribes una cantidad (también 0), el modelo queda marcado como revisado.'],
    disp: ['Disponible en Claro', 'Cuántas unidades te puede vender Claro de lo que pusiste en «Comprar». Vacío = no se sabe o tiene todo; 0 = no tiene. Si tiene menos, dice cuántas faltan y el modelo vuelve a salir en «Mover» para buscarlas entre tiendas.'],
    suplidor: ['Suplidor / Almacén', 'A quién se le compra. Sale puesto el que tiene precio del modelo en «Precios»; si no lo tiene ninguno, queda «Elegir…». En Claro es el almacén de Claro (Virella, Santo Domingo, San Francisco) y puede ser distinto por color.'],
    descont: ['Descontinuado', 'Ya no viene: no se sugiere comprarlo y lo que sobra en las tiendas (más de 30 días de venta) se mueve a donde se vende o al almacén.'],
    revisado: ['Revisado', 'Ya lo miraste en este pedido. Se marca solo al escribir una cantidad y se limpia al empezar un pedido nuevo.'],
    dias: ['Días de inventario', 'Para cuántos días alcanza lo que hay al ritmo de venta: stock ÷ (vendidas ÷ días del período).'],
    rotacion: ['Rotación', 'Vendidas ÷ stock. 1 o más: se vende rápido (Quiebre o Reponer). Entre 0.4 y 1: Saludable. Menos de 0.4: hay de más (Sobrestock).'],
    prioridad: ['Prioridad', `Urge: alcanza para menos de ${Math.round(cob / 2)} días. Pronto: para menos de ${cob}. Baja: el resto, o descontinuado.`],
    estatus: ['Estatus', 'Quiebre: se vende rápido y ya falta en alguna tienda que lo vende. Reponer: se vende rápido, pero todavía no falta en ninguna. Saludable o Sobrestock según la rotación; Sin mov. si no vendió nada; Agotado si no hay stock.'],
    enviar: ['Enviar', 'Cuántas de lo que compras van a cada tienda. Si escribes aquí, el total a comprar se suma solo.'],
    cobertura: ['Cobertura', `Para cuántos días quieres tener inventario. Ahora: ${cob} días. Cambia el sugerido y lo que necesita cada tienda.`],
  };
}
/** Texto con ⓘ: al pasar el puntero muestra qué significa. */
/** Accesorio enlazado: avisa de que la fila suma varios códigos del ERP. */
export function MarcaEnlazado({ g }: { g: Modelo }) {
  const otros = g.variantes.flatMap(v => (v.partes ?? []).filter(p => p.codigo !== v.codigo));
  if (!otros.length) return null;
  return <div className="text-[11px] opacity-70 flex items-center gap-1" title={otros.map(p => `${titulo(p.nombre)} (${p.codigo})`).join('\n')}>
    <Ico n="link" className="w-3 h-3" />enlazado con {otros.length === 1 ? titulo(otros[0].nombre) : `${otros.length} más`}</div>;
}
/** En un traslado: la tienda lo tiene con el código enlazado, no con el principal. */
export function CodigoReal({ m }: { m: { codigo: string; nombre?: string } }) {
  return m.nombre ? <span className="badge badge-ghost badge-sm gap-1" title={`En esa tienda está en el ERP como «${titulo(m.nombre)}»`}><Ico n="link" className="w-3 h-3" />código {m.codigo}</span> : null;
}
export function Ayuda({ k, children, der = false }: { k: string; children?: ReactNode; der?: boolean }) {
  const e = useContext(Ctx);
  const [t, d] = glosario(e?.ctx.cob ?? 15, e?.ctx.dias ?? 30)[k] ?? [k, ''];
  return (
    <span className={`tip inline-flex items-center gap-0.5 ${der ? 'der' : ''}`} tabIndex={0}>
      {children ?? t}<span className="opacity-45 text-[10px] font-normal" aria-hidden>ⓘ</span>
      <span className="burbuja" role="tooltip"><b>{t}</b><br />{d}</span>
    </span>
  );
}

const AYUDA_PRIO: Record<Prioridad, string> = { Urge: 'Urge: el inventario alcanza para menos de la mitad de la cobertura.', Pronto: 'Pronto: el inventario alcanza para menos de la cobertura.', Baja: 'Baja: alcanza para la cobertura o más, o está descontinuado.' };
export const BadgePrio = ({ p, className = '' }: { p: Prioridad; className?: string }) => <span className={`prio prio-${p} ${className}`} title={AYUDA_PRIO[p]}>{p}</span>;
export const BadgeEstatus = ({ e }: { e: Estatus }) => <span className={`est est-${e.split(' ')[0].replace('.', '')}`}>{e}</span>;

export const Tarjeta = ({ titulo, valor, sub, destaca = false, children }: { titulo: string; valor?: ReactNode; sub?: ReactNode; destaca?: boolean; children?: ReactNode }) => (
  <div className={`rounded-box px-3 py-2 ${destaca ? 'text-primary' : ''} bg-base-200/70`}>
    <div className="text-[11px] uppercase tracking-wider opacity-60 font-semibold">{titulo}</div>
    {valor !== undefined && <div className="text-xl font-bold num leading-tight">{valor}</div>}
    {sub && <div className="text-xs opacity-60">{sub}</div>}
    {children}
  </div>
);

export const Cargando = ({ texto = 'Cargando…' }: { texto?: string }) => (
  <div className="grid place-items-center gap-3 py-24"><div className="cargador-anillo" /><div className="text-sm opacity-60">{texto}</div></div>
);

export function Ventana({ titulo, sub, ceja, onCerrar, children, ancho = 'max-w-4xl' }: { titulo: string; sub?: string; ceja?: string; onCerrar: () => void; children: ReactNode; ancho?: string }) {
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onCerrar(); addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, [onCerrar]);
  return (<>
    <div className="velo" onClick={onCerrar} />
    <div className="fixed inset-0 z-[70] grid place-items-center p-6 pointer-events-none">
      <div className={`capa pointer-events-auto bg-base-100 rounded-[1.5rem] shadow-2xl w-full ${ancho} max-h-[88vh] overflow-hidden flex flex-col border border-base-300`} role="dialog" aria-modal="true" aria-label={titulo}>
        <div className="grad h-1.5" />
        <div className="px-6 py-4 border-b border-base-300 flex items-start">
          <div>{ceja && <div className="eyebrow text-primary">{ceja}</div>}<h2 className="text-xl font-extrabold">{titulo}</h2>{sub && <div className="text-xs opacity-60">{sub}</div>}</div>
          <button className="btn btn-circle btn-ghost ml-auto" onClick={onCerrar} aria-label="Cerrar"><Ico n="x" /></button>
        </div>
        <div className="overflow-auto fino">{children}</div>
      </div>
    </div>
  </>);
}
