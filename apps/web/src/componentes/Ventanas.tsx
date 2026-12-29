import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fmt, fmtMin, nombreTraslado, trasladosModelo } from '@baldera/core/calculo';
import { titulo } from '@baldera/core/colores';
import { claveSuplidor, origenTexto, proximaQuincena } from '@baldera/core/pedido-ui';
import { MODULOS, type Modulo } from '@baldera/core/tipos';
import { repartoDe, useEstado } from '../estado.ts';
import { api } from '../api.ts';
import { preciosDeModelo } from '@baldera/core/comparativa';
import { rd } from './Precios.tsx';
import { Ico, Ventana } from './ui.tsx';

/** Lo que hay que revisar en el ERP antes de cargar (audio 3). No bloquea: queda anotado en el Histórico. */
export const REVISION: Record<string, { t: string; sub: string; modulos: Modulo[] }> = {
  verificar: { t: 'En Existencia quité el estado “Verificar”', sub: 'Son equipos en tránsito (venta o devolución) que ya no están físicamente. Si se quedan, la app cree que hay stock que no hay.', modulos: ['claro', 'ep', 'acc'] },
  origen: { t: 'Filtré Origen = Claro en ventas y en existencia', sub: 'Si no, entran equipos que no son de Claro.', modulos: ['claro'] },
  periodo: { t: 'El período es de unos 20 días', sub: 'En Claro compras una o dos veces por semana; con períodos largos la sugerencia sube de más.', modulos: ['claro'] },
  soloAcc: { t: 'El reporte es solo de accesorios', sub: 'Todo lo que subas aquí se queda en Accesorios (y ya no entra en Claro).', modulos: ['acc'] },
};

/* ---------- Pedido y reparto ---------- */
export function VentanaPedido({ onCerrar, onCorreo, excelUrl }: { onCerrar: () => void; onCorreo: () => void; excelUrl: string | null }) {
  const { modulo, modelos, ctx, lineas, abrirModelo, an } = useEstado();
  const filas = Object.values(lineas).map(l => {
    const m = modelos.find(x => x.g.variantes.some(v => v.codigo === l.codigo)); if (!m) return null;
    const v = m.g.variantes.find(x => x.codigo === l.codigo)!;
    return { l, g: m.g, v, rep: repartoDe(ctx, m.g, l.codigo, lineas) };
  }).filter(Boolean) as { l: (typeof lineas)[string]; g: (typeof modelos)[number]['g']; v: (typeof modelos)[number]['g']['variantes'][number]; rep: Record<number, number> }[];
  const total = filas.reduce((a, f) => a + f.l.cantidad, 0);
  // dinero: costo = precio del suplidor elegido (o el más barato si ese no lo tiene); venta = tu precio en la lista del ERP
  const qp = useQuery({ queryKey: ['precios', modulo], queryFn: () => api.precios(modulo), staleTime: 60_000 });
  const dinero = filas.map(f => {
    const ps = preciosDeModelo(qp.data, f.g);
    const delOrigen = ps.find(p => claveSuplidor(p.fuente.nombre) === claveSuplidor(f.l.origen)), p = delOrigen ?? ps[0];
    const venta = qp.data?.erp.find(a => a.codigo === f.l.codigo)?.importe || null;
    return { costo: p ? p.item.precio : null, de: p ? p.fuente.nombre : null, otro: !!p && !delOrigen && modulo !== 'claro', venta };
  });
  const conCosto = filas.filter((_, k) => dinero[k].costo != null);
  const costo = filas.reduce((a, f, k) => a + f.l.cantidad * (dinero[k].costo ?? 0), 0);
  const conAmbos = filas.map((f, k) => ({ f, d: dinero[k] })).filter(x => x.d.costo != null && x.d.venta != null);
  const ventaAmbos = conAmbos.reduce((a, x) => a + x.f.l.cantidad * x.d.venta!, 0), costoAmbos = conAmbos.reduce((a, x) => a + x.f.l.cantidad * x.d.costo!, 0);
  const margen = ventaAmbos - costoAmbos, pctMargen = ventaAmbos > 0 ? margen / ventaAmbos : 0;
  const hayDinero = conCosto.length > 0;
  // tres pestañas: por modelo (la compra), por tienda (lo que lleva cada una) y traslados (lo que se mueve entre tiendas)
  type Vista = 'modelo' | 'tienda' | 'traslados';
  const [vista, setVista] = useState<Vista>(() => { const v = localStorage.getItem('pedido-vista'); return v === 'tienda' || v === 'traslados' ? v : 'modelo'; });
  const cambiarVista = (v: Vista) => { setVista(v); localStorage.setItem('pedido-vista', v); };
  const envios = (rep: Record<number, number>) => Object.entries(rep).map(([i, q]) => [+i, q] as const).filter(([, q]) => q > 0)
    .sort((a, b) => b[1] - a[1] || ctx.tiendas[a[0]].corto.localeCompare(ctx.tiendas[b[0]].corto));
  const repartidas = (rep: Record<number, number>) => Object.values(rep).reduce((a, q) => a + Math.max(0, q), 0);
  const porTienda = new Map<number, { q: number; items: { k: string; nombre: string; color: string; hex: string; q: number }[] }>();
  for (const f of filas) for (const [i, q] of envios(f.rep)) {
    const x = porTienda.get(i) ?? { q: 0, items: [] };
    x.q += q; x.items.push({ k: f.l.codigo, nombre: titulo(f.g.nombre), color: f.v.color, hex: f.v.hex, q });
    porTienda.set(i, x);
  }
  // traslados entre tiendas (no se compran: se mueven) de los modelos del pedido y de los que les cambiaste un traslado
  const tocados = new Set((an.traslados ?? []).map(x => x.codigo));
  const movs = modelos.filter(m => m.g.variantes.some(v => lineas[v.codigo] || tocados.has(v.codigo) || v.partes?.some(p => tocados.has(p.codigo))))
    .flatMap(m => trasladosModelo(ctx, m.g).filter(x => x.q > 0).map(x => ({ ...x, nombre: nombreTraslado(m.g, x), gid: m.g.id })));
  const totalMovs = movs.reduce((a, x) => a + x.q, 0);
  const tiendasOrden = [...porTienda.entries()].sort((a, b) => a[0] - b[0]);
  // traslados ordenados por la tienda de donde salen (así se arma lo que sale de cada una)
  const movsOrden = [...movs].sort((a, b) => ctx.tiendas[a.de].corto.localeCompare(ctx.tiendas[b.de].corto) || ctx.tiendas[a.a].corto.localeCompare(ctx.tiendas[b.a].corto));
  const PESTANAS: [Vista, string, number | null][] = [['modelo', 'Por modelo', null], ['tienda', 'Por tienda', null], ['traslados', 'Traslados', movs.length]];
  const ayuda = vista === 'tienda' ? `Lo que hay que llevar a cada tienda cuando llegue el pedido · ${porTienda.size} tienda${porTienda.size === 1 ? '' : 's'}`
    : vista === 'traslados' ? `${totalMovs} unidades que no se compran: se mueven de una tienda a otra`
    : 'Cada número es cuántas unidades van a esa tienda';
  const sinRepartir = filas.map(f => ({ f, n: f.l.cantidad - repartidas(f.rep) })).filter(x => x.n > 0);
  return (
    <Ventana titulo="Pedido y reparto a tiendas" ceja={MODULOS[modulo]} sub={`${fmt(total)} unidades · ${filas.length} línea(s)`} onCerrar={onCerrar}>
      <div className="p-6">
        {(filas.length > 0 || movs.length > 0) && <div className="flex items-center gap-3 flex-wrap mb-3">
          <div role="tablist" aria-label="Ver el pedido" className="join">
            {PESTANAS.map(([k, t, n]) =>
              <button key={k} role="tab" aria-selected={vista === k} className={`btn btn-sm join-item ${vista === k ? 'btn-primary' : ''}`} onClick={() => cambiarVista(k)}>
                {t}{n != null && <span className={`badge badge-sm ${vista === k ? 'bg-white/25 border-0 text-white' : 'badge-ghost'}`}>{n}</span>}</button>)}
          </div>
          <span className="text-xs opacity-70">{ayuda}</span>
        </div>}
        {vista === 'traslados' ? (movs.length ? (
          <table className="table table-sm">
            <thead><tr><th>Sale de</th><th></th><th>Llega a</th><th>Modelo</th><th>Color</th><th className="text-right">Cant.</th><th>Camino</th><th></th></tr></thead>
            <tbody>{movsOrden.map(m => (
              <tr key={`${m.codigo}-${m.de}-${m.a}`}>
                <td><b>{ctx.tiendas[m.de].corto}</b><div className="text-[10px] opacity-60">{m.motivo === 'exceso' ? 'le sobra' : m.motivo}</div></td>
                <td className="opacity-50" aria-hidden="true">→</td>
                <td><b>{ctx.tiendas[m.a].corto}</b></td>
                <td className="font-medium">{m.nombre}</td>
                <td><span className="inline-flex items-center gap-1.5"><span className="swatch" style={{ background: m.hex }} />{m.color}</span></td>
                <td className="text-right num font-bold">{m.q}{m.q !== m.sugerido && <div className="text-[10px] font-normal opacity-60">sugerido {m.sugerido}</div>}</td>
                <td className="text-xs num opacity-80">{fmtMin(m.min)}</td>
                <td><button className="btn btn-ghost btn-xs" onClick={() => { onCerrar(); abrirModelo(m.gid); }}>Editar</button></td>
              </tr>))}</tbody>
          </table>) : <div className="opacity-60 py-6 text-center">No hay traslados para los modelos de este pedido. Se ponen en cada modelo, en «Sugerencias de traslado».</div>)
        : filas.length > 0 && vista === 'tienda' ? (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{tiendasOrden.map(([i, x]) => (
              <div key={i} className="rounded-box border border-base-300 bg-base-100 p-3">
                <div className="flex items-baseline gap-2"><b className="text-base">{ctx.tiendas[i].corto}</b><span className="text-[11px] opacity-60 truncate">{ctx.tiendas[i].ciudad}</span>
                  <span className="ml-auto text-2xl font-extrabold num text-primary leading-none">{x.q}</span><span className="text-xs opacity-60">uds</span></div>
                <ul className="mt-2 space-y-1">{x.items.map(it => (
                  <li key={it.k} className="flex items-center gap-2 text-sm"><b className="num w-7 text-right shrink-0">{it.q}</b><span className="opacity-40">×</span>
                    <span className="truncate">{it.nombre}</span><span className="inline-flex items-center gap-1 text-[11px] opacity-70 shrink-0"><span className="swatch" style={{ background: it.hex }} />{it.color}</span></li>))}</ul>
              </div>))}</div>
            {sinRepartir.length > 0 && <div role="note" className="alert alert-soft alert-warning text-sm py-2">
              Sin tienda: {sinRepartir.map(x => `${x.n} de ${titulo(x.f.g.nombre)} (${x.f.v.color})`).join(', ')}. Se quedan en el almacén; para mandarlas a una tienda, ábrelo con «Editar» en «Por modelo».</div>}
          </div>
        ) : filas.length ? (
          <table className="table table-sm">
            <thead><tr><th>Modelo</th><th>Color</th><th className="text-right">Cant.</th><th>{modulo === 'claro' ? 'Almacén Claro' : 'Suplidor'}</th>{hayDinero && <th className="text-right" title="Precio por unidad del suplidor × cantidad">Costo</th>}<th>Cuando llegue, enviar a</th><th></th></tr></thead>
            <tbody>{filas.map((f, k) => (
              <tr key={f.l.codigo}>
                <td><div className="font-medium">{titulo(f.g.nombre)}</div><div className="text-[10px] opacity-60 num">{f.l.codigo}</div></td>
                <td><span className="inline-flex items-center gap-1.5"><span className="swatch" style={{ background: f.v.hex }} />{f.v.color}</span></td>
                <td className="text-right num font-bold">{f.l.cantidad}</td>
                <td className="text-xs">{origenTexto(modulo, f.l.origen)}</td>
                {hayDinero && <td className="text-right num text-xs">{dinero[k].costo == null ? <span className="opacity-40">—</span> : <>
                  <div className="font-semibold">{rd(f.l.cantidad * dinero[k].costo!)}</div>
                  <div className={dinero[k].otro ? 'text-warning' : 'opacity-60'} title={dinero[k].otro ? `${f.l.origen || 'Sin suplidor elegido'}${f.l.origen ? ' no tiene precio de este modelo' : ''}; se usa el de ${dinero[k].de}` : undefined}>
                    {rd(dinero[k].costo!)} c/u{dinero[k].otro ? ` · ${dinero[k].de}` : ''}</div></>}</td>}
                <td>{(() => { const n = repartidas(f.rep), falta = f.l.cantidad - n; return <>
                  <div className="flex flex-wrap gap-1.5">{envios(f.rep).map(([i, q]) => (
                    <span key={i} className="inline-flex items-center gap-1.5 rounded-full border border-base-300 bg-base-100 py-0.5 pl-0.5 pr-2.5 text-sm" title={`${q} unidad${q === 1 ? '' : 'es'} a ${ctx.tiendas[i].corto}`}>
                      <b className="num grid place-items-center min-w-6 h-6 px-1.5 rounded-full bg-primary text-primary-content text-xs">{q}</b>{ctx.tiendas[i].corto}</span>))}</div>
                  <div className={`text-[11px] mt-1 ${falta === 0 ? 'opacity-60' : 'text-warning font-semibold'}`}>
                    {falta === 0 ? `✓ Las ${n} repartidas` : falta > 0 ? `Faltan ${falta} por repartir: se quedan en el almacén` : `Se reparten ${n}, ${-falta} más de las que compras`}
                    {' · '}{f.l.reparto ? 'tu reparto' : 'reparto sugerido'}</div></>; })()}</td>
                <td><button className="btn btn-ghost btn-xs" onClick={() => { onCerrar(); abrirModelo(f.g.id); }}>Editar</button></td>
              </tr>))}</tbody>
          </table>) : <div className="opacity-60">Todavía no hay nada en el pedido. Escribe cantidades en la columna “Comprar”.</div>}
        {vista !== 'traslados' && filas.length > 0 && (hayDinero ? (
          <div className="mt-4 flex flex-wrap items-end gap-x-8 gap-y-2 rounded-box bg-base-200/60 px-4 py-3">
            <div><div className="text-xs opacity-60">Total del pedido</div><div className="text-xl font-bold num">{rd(costo)}</div>
              {conCosto.length < filas.length && <div className="text-[11px] text-warning">{filas.length - conCosto.length} línea(s) sin precio de suplidor no cuentan</div>}</div>
            {conAmbos.length > 0 ? <>
              <div><div className="text-xs opacity-60">Si se vende todo a tu precio</div><div className="text-lg font-semibold num">{rd(ventaAmbos)}</div></div>
              <div><div className="text-xs opacity-60">Margen</div><div className={`text-lg font-bold num ${margen < 0 ? 'text-error' : pctMargen < 0.1 ? 'text-warning' : 'text-success'}`}>{rd(margen)} · {Math.round(pctMargen * 100)} %</div>
                {conAmbos.length < conCosto.length && <div className="text-[11px] opacity-60">solo de {conAmbos.length} de {conCosto.length} líneas con los dos precios</div>}</div>
            </> : <div className="text-xs opacity-70 max-w-xs">Para ver el margen, carga tu lista de precios del ERP en «Precios».</div>}
            <div className="text-[11px] opacity-55 basis-full">Costo: el precio del suplidor de cada línea en «Precios» (si ese suplidor no lo tiene, el más barato, en amarillo). Venta: el «importe» de tu lista del ERP. Si ese importe incluye ITBIS, el margen real es menor.</div>
          </div>) : (
          <div className="mt-4 text-xs opacity-65">Para ver el total en RD$ y el margen: en «Precios» carga tu lista del ERP y los precios de tus suplidores.</div>))}
        <div className="flex gap-2 mt-5 justify-end">
          {excelUrl && filas.length > 0 && <a className="btn btn-ghost border border-base-300" href={excelUrl}><Ico n="download" className="w-4 h-4" />Exportar Excel</a>}
          <button className="btn btn-primary" disabled={!filas.length} onClick={onCorreo}><Ico n="mail" className="w-4 h-4" />Generar correo</button>
        </div>
      </div>
    </Ventana>
  );
}

/* ---------- Correo para Luis ---------- */
const diaLargo = (d: Date) => d.toLocaleDateString('es-DO', { weekday: 'long', day: 'numeric', month: 'short' });
/** Recordatorio: lo que se envía tiene que estar en las tiendas antes del día de cobro de la quincena. */
function AvisoQuincena() {
  const q = proximaQuincena();
  const urgente = q.jueves == null || q.dias <= 3;
  return (
    <div role="note" className={`alert ${urgente ? 'alert-warning' : 'alert-info'} alert-soft text-sm py-2.5`}>
      <span>Quincena: se cobra el <b>{diaLargo(q.cobro)}</b>; la mercancía debe estar en las tiendas el <b>{diaLargo(q.llegar)}</b>{' '}
        ({q.dias === 0 ? 'hoy' : q.dias === 1 ? 'mañana' : `en ${q.dias} días`}). {q.jueves
          ? <>Lo mejor es que salga a más tardar el <b>{diaLargo(q.jueves)}</b>.</>
          : <>El jueves de antes ya pasó: envíalo cuanto antes.</>}</span>
    </div>);
}

export function VentanaCorreo({ correo, excelUrl, onCerrar, onEnviado, aviso }: { correo: { asunto: string; cuerpo: string }; excelUrl: string; onCerrar: () => void; onEnviado?: () => void; aviso: (t: string, k?: 'success' | 'error') => void }) {
  const [para, setPara] = useState(() => localStorage.getItem('ac_para') || '');
  const [asunto, setAsunto] = useState(correo.asunto), [cuerpo, setCuerpo] = useState(correo.cuerpo);
  const [ultimo, setUltimo] = useState(() => localStorage.getItem('ac_correo_app') || 'gmail');
  const e = encodeURIComponent;
  /* Se abre el correo ya escrito; el destinatario se puede elegir ahí mismo (el campo "Para" es opcional). */
  const DESTINOS: { k: string; nombre: string; detalle: string; url: () => string; nuevaPestana: boolean }[] = [
    { k: 'gmail', nombre: 'Gmail', detalle: 'se abre en el navegador', nuevaPestana: true,
      url: () => `https://mail.google.com/mail/?view=cm&fs=1&to=${e(para)}&su=${e(asunto)}&body=${e(cuerpo)}` },
    { k: 'outlook-web', nombre: 'Outlook web', detalle: 'cuenta de trabajo (Microsoft 365)', nuevaPestana: true,
      url: () => `https://outlook.office.com/mail/deeplink/compose?to=${e(para)}&subject=${e(asunto)}&body=${e(cuerpo)}` },
    { k: 'outlook', nombre: 'Outlook de la PC', detalle: 'el programa instalado', nuevaPestana: false,
      url: () => `mailto:${e(para)}?subject=${e(asunto)}&body=${e(cuerpo)}` },
  ];
  const abrir = (d: (typeof DESTINOS)[number]) => {
    localStorage.setItem('ac_para', para); localStorage.setItem('ac_correo_app', d.k); setUltimo(d.k);
    if (d.nuevaPestana) window.open(d.url(), '_blank', 'noopener'); else location.href = d.url();
    aviso(`Abriendo ${d.nombre}. Adjunta el Excel y elige a quién enviarlo.`, 'success');
  };
  const largo = cuerpo.length > 1800;
  return (
    <Ventana titulo="Correo" sub="Revisa el texto y ábrelo en Gmail u Outlook. Ahí eliges a quién enviarlo y adjuntas el Excel." onCerrar={onCerrar}>
      <div className="p-6 space-y-4">
        <div className="grid grid-cols-[80px_1fr] items-center gap-2 text-sm">
          <span className="opacity-60">Para</span><input className="input input-sm w-full" value={para} onChange={ev => setPara(ev.target.value)} placeholder="Opcional: lo puedes elegir después en Gmail u Outlook" />
          <span className="opacity-60">Asunto</span><input className="input input-sm w-full" value={asunto} onChange={ev => setAsunto(ev.target.value)} />
        </div>
        <textarea className="textarea w-full h-64 font-mono text-xs" value={cuerpo} onChange={ev => setCuerpo(ev.target.value)} aria-label="Texto del correo" />
        <AvisoQuincena />

        <div className="rounded-box border border-base-300 p-4 space-y-3">
          <div className="flex items-center gap-2 text-sm"><span className="badge badge-primary badge-sm">1</span>
            <a className="btn btn-sm btn-ghost border border-base-300" href={excelUrl}><Ico n="download" className="w-4 h-4" />Descargar el Excel</a>
            <span className="opacity-70">para adjuntarlo.</span></div>
          <div className="text-sm flex items-center gap-2"><span className="badge badge-primary badge-sm">2</span><span>Abre el correo en:</span></div>
          <div className="grid sm:grid-cols-3 gap-2">
            {DESTINOS.map(d => (
              <button key={d.k} onClick={() => abrir(d)} className={`btn h-auto py-3 flex-col gap-0.5 ${ultimo === d.k ? 'btn-primary' : 'btn-ghost border border-base-300'}`}>
                <span className="flex items-center gap-1.5 font-bold"><Ico n="mail" className="w-4 h-4" />{d.nombre}</span>
                <span className={`text-[11px] font-normal ${ultimo === d.k ? 'opacity-90' : 'opacity-60'}`}>{d.detalle}</span>
              </button>))}
          </div>
          <div className="text-sm flex items-center gap-2"><span className="badge badge-primary badge-sm">3</span><span>Elige el destinatario, adjunta el Excel y envíalo.</span></div>
          {largo && <div className="text-xs text-warning">El texto es largo: si en el correo sale cortado, usa “Copiar texto” y pégalo.</div>}
        </div>

        <div className="flex gap-2 justify-end flex-wrap">
          <button className="btn btn-ghost border border-base-300" onClick={() => navigator.clipboard.writeText(cuerpo).then(() => aviso('Texto copiado', 'success'))}>Copiar texto</button>
          {onEnviado && <button className="btn btn-primary" onClick={onEnviado}>Ya lo envié: cerrar pedido</button>}
        </div>
      </div>
    </Ventana>
  );
}
