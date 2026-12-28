import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { titulo } from '@baldera/core/colores';
import { MODULOS, type Modulo } from '@baldera/core/tipos';
import { api, type EventoRegistro, type LineaRegistro, type Registro as DatosRegistro } from '../api.ts';
import { Diferencia } from './PreciosHistorial.tsx';
import { Ico } from './ui.tsx';

/* Registro de lo que se ha hecho en la app: compras (qué artículos, a qué tiendas y a qué precio), traslados (qué se
   movió y a dónde), reportes y precios. Se puede ver por módulo o todo junto, buscar y abrir cada cosa con «Ver más». */

type Cat = 'compras' | 'traslados' | 'reportes' | 'precios' | 'otros';
const CATS: [Cat | 'todo', string][] = [['todo', 'Todo'], ['compras', 'Compras'], ['traslados', 'Traslados'], ['reportes', 'Reportes'], ['precios', 'Precios'], ['otros', 'Otros']];
const ICO: Record<Cat, string> = { compras: 'cart', traslados: 'truck', reportes: 'download', precios: 'tag', otros: 'gear' };
const COLOR: Record<Cat, string> = { compras: 'bg-primary/10 text-primary', traslados: 'bg-secondary/10 text-secondary', reportes: 'bg-info/10 text-info', precios: 'bg-accent/10 text-accent', otros: 'bg-base-200' };
function catDe(tipo: string): Cat {
  if (['pedido_enviado', 'correo', 'excel'].includes(tipo)) return 'compras';
  if (tipo === 'excel_traslados') return 'traslados';
  if (['carga', 'carga_en_espera', 'carga_colocada', 'nuevos_colocados', 'reportes_subidos', 'entrada_subir', 'carpeta_entrada'].includes(tipo) || tipo.startsWith('bot_')) return 'reportes';
  if (['lista_foto', 'lista_foto_borrada', 'lista_erp', 'precio_fuente', 'precios_renovados', 'precios_revisados', 'precio_fuente_quitada', 'precio_fuente_restaurada', 'precios_aceptar_todos'].includes(tipo)) return 'precios';
  return 'otros';
}
const rd = (n: number) => 'RD$ ' + Math.round(n).toLocaleString('es-DO');
const num = (n: number) => n.toLocaleString('es-DO');
/** «1 compra» / «3 compras» */
const pl = (n: number, uno: string, varios = uno + 's') => `${num(n)} ${n === 1 ? uno : varios}`;
const hora = (s: string) => new Date(s).toLocaleTimeString('es-DO', { hour: '2-digit', minute: '2-digit' });
const diaLargo = (s: string) => new Date(s).toLocaleDateString('es-DO', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const diaCorto = (s: string) => new Date(s).toLocaleDateString('es-DO', { day: 'numeric', month: 'short', year: 'numeric' });
const precioDe = (l: LineaRegistro) => l.precios?.suplidores?.[0] ?? null;
const unidadesDe = (ls: LineaRegistro[]) => ls.reduce((a, l) => a + l.cantidad, 0);
const reparto = (l: LineaRegistro, T: Record<string, string>) => Object.entries(l.reparto ?? {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([id, n]) => ({ tienda: T[id] ?? `Tienda ${id}`, n }));
const cambiosTxt = (c?: { nuevos: number; subieron: number; bajaron: number }) => !c ? '' : [c.bajaron && `▼ ${c.bajaron} ${c.bajaron === 1 ? 'bajó' : 'bajaron'}`, c.subieron && `▲ ${c.subieron} ${c.subieron === 1 ? 'subió' : 'subieron'}`, c.nuevos && `${c.nuevos} ${c.nuevos === 1 ? 'nuevo' : 'nuevos'}`].filter(Boolean).join(' · ') || 'sin cambios de precio';
const BOT: Record<string, string> = { ejecutar: 'Mandaste al bot a descargar los reportes', grabar: 'Grabaste un reporte en el bot', terminar: 'Terminaste una grabación del bot', cancelar: 'Cancelaste una descarga del bot', probar: 'Probaste el navegador del bot', limpiar: 'Limpiaste los datos del bot' };

interface Linea { ev: EventoRegistro; cat: Cat; titulo: string; resumen: string; texto: string; detalle?: ReactNode }

export function Registro({ cob, cargas }: { cob: number; cargas: ReactNode }) {
  const q = useQuery({ queryKey: ['registro'], queryFn: () => api.registro(800), refetchInterval: 30_000 });
  const [sub, setSub] = useState<'actividad' | 'comprados' | 'cargas'>('actividad');
  const [mod, setMod] = useState<Modulo | 'todos'>('todos');
  const [cat, setCat] = useState<Cat | 'todo'>('todo');
  const [texto, setTexto] = useState('');
  const [modo, setModo] = useState<'cuadros' | 'lista'>(() => localStorage.getItem('registroModo') === 'lista' ? 'lista' : 'cuadros');
  const verModo = (m: 'cuadros' | 'lista') => { setModo(m); localStorage.setItem('registroModo', m); };
  const [periodo, setPeriodo] = useState(7);   // días (0 = todo)
  const D = q.data;

  const lineas = useMemo(() => D ? D.eventos.map(ev => describir(ev, D, cob)) : [], [D, cob]);
  const t = texto.trim().toLowerCase();
  const desde = periodo ? Date.now() - periodo * 86400000 : 0;
  const delPeriodo = lineas.filter(l => Date.parse(l.ev.creado) >= desde && (mod === 'todos' || !l.ev.modulo || l.ev.modulo === mod) && (!t || l.texto.includes(t)));
  const visibles = delPeriodo.filter(l => cat === 'todo' || l.cat === cat);
  const cuenta = (c: Cat) => delPeriodo.filter(l => l.cat === c).length;
  const abrirLista = (c: Cat) => { setCat(c); verModo('lista'); };

  const chip = (on: boolean) => `btn btn-xs ${on ? 'btn-primary' : 'btn-ghost border border-base-300'}`;
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 flex-wrap">
        <div role="tablist" className="tabs tabs-box" aria-label="Qué ver del registro">
          {([['actividad', 'Lo que hiciste'], ['comprados', 'Artículos comprados'], ['cargas', 'Cargas de reportes']] as const).map(([k, tx]) =>
            <button key={k} role="tab" aria-selected={sub === k} className={`tab ${sub === k ? 'tab-active font-semibold' : ''}`} onClick={() => setSub(k)}>{tx}</button>)}
        </div>
        {sub !== 'cargas' && <>
          <div className="join ml-auto" role="group" aria-label="Módulo">
            {(['todos', 'claro', 'ep', 'acc'] as const).map(m => <button key={m} className={`btn btn-sm join-item ${mod === m ? 'btn-primary' : ''}`} aria-pressed={mod === m} onClick={() => setMod(m)}>{m === 'todos' ? 'Todos' : MODULOS[m]}</button>)}
          </div>
          <label className="input input-sm w-60"><Ico n="search" className="w-4 h-4 opacity-50" /><input type="search" placeholder="Artículo, tienda o suplidor…" value={texto} onChange={e => setTexto(e.target.value)} /></label>
        </>}
      </div>

      {sub === 'cargas' ? cargas
        : q.isLoading ? <div className="p-10 grid place-items-center"><span className="loading loading-spinner" /></div>
        : !D ? <div className="alert alert-error text-sm">{(q.error as Error)?.message ?? 'No se pudo leer el registro.'}</div>
        : sub === 'comprados' ? <Comprados D={D} mod={mod} texto={t} />
        : <>
          <div className="flex items-center gap-2 flex-wrap">
            <div className="join" role="group" aria-label="Período">{([[1, 'Hoy'], [7, '7 días'], [30, '30 días'], [90, '90 días'], [0, 'Todo']] as const).map(([d, tx]) =>
              <button key={d} className={`btn btn-sm join-item ${periodo === d ? 'btn-primary' : ''}`} aria-pressed={periodo === d} onClick={() => setPeriodo(d)}>{tx}</button>)}</div>
            <div className="join ml-auto" role="group" aria-label="Cómo verlo">
              <button className={`btn btn-sm join-item ${modo === 'cuadros' ? 'btn-active' : ''}`} aria-pressed={modo === 'cuadros'} onClick={() => verModo('cuadros')}><Ico n="chart" className="w-4 h-4" />Resumen</button>
              <button className={`btn btn-sm join-item ${modo === 'lista' ? 'btn-active' : ''}`} aria-pressed={modo === 'lista'} onClick={() => verModo('lista')}><Ico n="list" className="w-4 h-4" />Lista detallada</button>
            </div>
          </div>
          {modo === 'cuadros' ? <Cuadros lineas={delPeriodo} D={D} periodo={periodo} abrir={abrirLista} />
            : <>
              <div className="flex gap-1.5 flex-wrap">{CATS.map(([c, tx]) => <button key={c} className={chip(cat === c)} onClick={() => setCat(c)}>{c !== 'todo' && <Ico n={ICO[c]} className="w-3.5 h-3.5" />}{tx}{c !== 'todo' && <span className="opacity-70 num">{cuenta(c)}</span>}</button>)}</div>
              {!visibles.length ? <div className="rounded-box bg-base-100 border border-base-300 p-10 text-center text-sm opacity-60">{lineas.length ? 'Nada con estos filtros.' : 'Todavía no hay nada en el registro.'}</div>
                : <Linea_ lineas={visibles} />}
            </>}
        </>}
    </div>
  );
}

/* ---------- resumen en cuadros: lo que hiciste, en pocas cifras ---------- */
function Cuadros({ lineas, D, periodo, abrir }: { lineas: Linea[]; D: DatosRegistro; periodo: number; abrir: (c: Cat) => void }) {
  const de = (c: Cat) => lineas.filter(l => l.cat === c);
  // compras
  const compras = de('compras').filter(l => l.ev.tipo === 'pedido_enviado').map(l => D.pedidos[l.ev.detalle?.id]).filter(Boolean);
  const ls = compras.flatMap(p => p.lineas);
  const unidades = unidadesDe(ls), dinero = ls.reduce((a, l) => a + l.cantidad * (precioDe(l)?.precio ?? l.precios?.erp ?? 0), 0);
  const top = (m: Map<string, number>, n = 3) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n) as [string, number][];
  const porArt = new Map<string, number>(), porTienda = new Map<string, number>();
  for (const l of ls) {
    const k = l.nombre ? titulo(l.nombre) : l.codigo; porArt.set(k, (porArt.get(k) ?? 0) + l.cantidad);
    for (const x of reparto(l, D.tiendas)) porTienda.set(x.tienda, (porTienda.get(x.tienda) ?? 0) + x.n);
  }
  // traslados
  const movs: Mov[] = de('traslados').flatMap(l => l.ev.detalle?.movimientos ?? []);
  const porRuta = new Map<string, number>(), movArt = new Map<string, number>();
  for (const m of movs) { porRuta.set(`${m.de} → ${m.a}`, (porRuta.get(`${m.de} → ${m.a}`) ?? 0) + m.q); movArt.set(titulo(m.nombre), (movArt.get(titulo(m.nombre)) ?? 0) + m.q); }
  // precios
  const listas = de('precios').filter(l => l.ev.tipo === 'lista_foto' || l.ev.tipo === 'lista_erp');
  const cam = listas.reduce((a, l) => { const c = l.ev.detalle?.cambios; return c && l.ev.tipo === 'lista_foto' ? { b: a.b + (c.bajaron ?? 0), s: a.s + (c.subieron ?? 0), n: a.n + (c.nuevos ?? 0) } : a; }, { b: 0, s: 0, n: 0 });
  const suplidores = [...new Set(listas.map(l => l.ev.detalle?.suplidor).filter(Boolean))] as string[];
  // reportes
  const reportes = de('reportes'), actualizados = reportes.filter(l => ['carga', 'carga_colocada', 'nuevos_colocados'].includes(l.ev.tipo));
  const ultima = actualizados[0]?.ev.creado;
  const cuando = periodo === 1 ? 'hoy' : periodo ? `en los últimos ${periodo} días` : 'en total';

  const Cuadro = ({ cat, titulo: tit, cifra, sub, children, vacio }: { cat: Cat; titulo: string; cifra: ReactNode; sub: ReactNode; children?: ReactNode; vacio: boolean }) => (
    <section className="rounded-box bg-base-100 border border-base-300 p-4 flex flex-col gap-2">
      <div className="flex items-center gap-2"><span className={`w-8 h-8 rounded-lg grid place-items-center ${COLOR[cat]}`}><Ico n={ICO[cat]} className="w-4 h-4" /></span>
        <span className="font-bold">{tit}</span>
        {!vacio && <button className="btn btn-ghost btn-xs ml-auto" onClick={() => abrir(cat)}>Ver detalle<Ico n="arrowRight" className="w-3.5 h-3.5" /></button>}</div>
      {vacio ? <div className="text-sm opacity-50 py-2">Nada {cuando}.</div> : <>
        <div className="text-3xl font-extrabold num leading-none">{cifra}</div>
        <div className="text-xs opacity-70">{sub}</div>
        {children && <div className="text-xs space-y-0.5 pt-1 border-t border-base-300/70">{children}</div>}
      </>}
    </section>);
  const Top = ({ t, xs, u = '' }: { t: string; xs: [string, number][]; u?: string }) => xs.length ? <div><div className="opacity-60 mt-1">{t}</div>
    {xs.map(([k, n]) => <div key={k} className="flex gap-2"><span className="truncate flex-1" title={k}>{k}</span><b className="num">{num(n)}{u}</b></div>)}</div> : null;

  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
      <Cuadro cat="compras" titulo="Compras" vacio={!compras.length} cifra={num(unidades)}
        sub={<>unidades en {pl(compras.length, 'compra')} · {pl(ls.length, 'artículo')}{dinero ? <> · aprox. <b>{rd(dinero)}</b></> : null}</>}>
        <Top t="Lo que más compraste" xs={top(porArt)} /><Top t="Adónde fue más" xs={top(porTienda)} />
      </Cuadro>
      <Cuadro cat="traslados" titulo="Traslados" vacio={!movs.length} cifra={num(movs.reduce((a, m) => a + m.q, 0))}
        sub={<>unidades movidas en {pl(movs.length, 'movimiento')} · {(n => `${pl(n, 'tienda')} ${n === 1 ? 'envió' : 'enviaron'}`)(new Set(movs.map(m => m.de)).size)}</>}>
        <Top t="Rutas con más unidades" xs={top(porRuta)} /><Top t="Lo que más moviste" xs={top(movArt)} />
      </Cuadro>
      <Cuadro cat="precios" titulo="Precios" vacio={!de('precios').length} cifra={num(listas.length)}
        sub={<>{listas.length === 1 ? 'lista' : 'listas'} de precios{suplidores.length ? <> · {suplidores.slice(0, 3).join(', ')}{suplidores.length > 3 ? '…' : ''}</> : null}</>}>
        {(cam.b + cam.s + cam.n) > 0 && <div className="flex gap-3 flex-wrap"><span className="text-success">▼ <b className="num">{cam.b}</b> {cam.b === 1 ? 'bajó' : 'bajaron'}</span><span className="text-error">▲ <b className="num">{cam.s}</b> {cam.s === 1 ? 'subió' : 'subieron'}</span><span><b className="num">{cam.n}</b> {cam.n === 1 ? 'nuevo' : 'nuevos'}</span></div>}
      </Cuadro>
      <Cuadro cat="reportes" titulo="Reportes" vacio={!reportes.length} cifra={num(actualizados.length)}
        sub={<>{actualizados.length === 1 ? 'vez' : 'veces'} se cargaron o actualizaron los datos{ultima ? <> · la última {diaCorto(ultima)} {hora(ultima)}</> : null}</>}>
        {reportes.length > actualizados.length && <div className="opacity-70">Además, {pl(reportes.length - actualizados.length, 'acción', 'acciones')} del bot y de la carpeta</div>}
      </Cuadro>
    </div>
  );
}

/* ---------- línea de tiempo, agrupada por día ---------- */
function Linea_({ lineas }: { lineas: Linea[] }) {
  const [abierto, setAbierto] = useState<number | null>(null);
  const [cuantos, setCuantos] = useState(60);
  const dias = new Map<string, Linea[]>();
  for (const l of lineas.slice(0, cuantos)) { const k = new Date(l.ev.creado).toDateString(); dias.set(k, [...(dias.get(k) ?? []), l]); }
  return (
    <div className="space-y-4">
      {[...dias.values()].map(ls => (
        <section key={ls[0].ev.creado} className="rounded-box bg-base-100 border border-base-300">
          <div className="px-4 py-2 border-b border-base-300 text-xs font-semibold opacity-70 first-letter:uppercase">{diaLargo(ls[0].ev.creado)}</div>
          <ul className="divide-y divide-base-300/70">{ls.map(l => {
            const ab = abierto === l.ev.id;
            return (
              <li key={l.ev.id}>
                <div className="flex items-start gap-3 px-4 py-3">
                  <span className={`w-9 h-9 rounded-xl grid place-items-center shrink-0 ${COLOR[l.cat]}`}><Ico n={ICO[l.cat]} className="w-4 h-4" /></span>
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold flex items-center gap-2 flex-wrap">{l.titulo}
                      {l.ev.modulo && <span className="badge badge-outline badge-sm whitespace-nowrap">{MODULOS[l.ev.modulo]}</span>}</div>
                    {l.resumen && <div className="text-sm opacity-75">{l.resumen}</div>}
                    <div className="text-[11px] opacity-50">{hora(l.ev.creado)}{l.ev.usuario ? ` · ${l.ev.usuario}` : ''}</div>
                  </div>
                  {l.detalle && <button className={`btn btn-sm shrink-0 ${ab ? 'btn-active' : 'btn-ghost border border-base-300'}`} aria-expanded={ab} onClick={() => setAbierto(ab ? null : l.ev.id)}>
                    {ab ? 'Ver menos' : 'Ver más'}</button>}
                </div>
                {ab && l.detalle && <div className="px-4 pb-4 pl-16">{l.detalle}</div>}
              </li>);
          })}</ul>
        </section>))}
      {lineas.length > cuantos && <div className="text-center"><button className="btn btn-ghost btn-sm" onClick={() => setCuantos(c => c + 60)}>Ver más antiguos ({lineas.length - cuantos})</button></div>}
    </div>
  );
}

/* ---------- qué dice cada cosa ---------- */
function describir(ev: EventoRegistro, D: DatosRegistro, cob: number): Linea {
  const d = ev.detalle ?? {}, cat = catDe(ev.tipo);
  const base = (titulo: string, resumen = '', detalle?: ReactNode, extra = ''): Linea =>
    ({ ev, cat, titulo, resumen, detalle, texto: `${titulo} ${resumen} ${extra} ${ev.modulo ? MODULOS[ev.modulo] : ''}`.toLowerCase() });
  switch (ev.tipo) {
    case 'pedido_enviado': {
      const p = D.pedidos[d.id];
      if (!p || !p.lineas.length) return base('Compra enviada', `Pedido #${d.id}`);
      const u = unidadesDe(p.lineas), tiendas = new Set(p.lineas.flatMap(l => reparto(l, D.tiendas).map(x => x.tienda)));
      const conPrecio = p.lineas.filter(l => precioDe(l) || l.precios?.erp);
      const total = conPrecio.reduce((a, l) => a + l.cantidad * (precioDe(l)?.precio ?? l.precios?.erp ?? 0), 0);
      const extra = p.lineas.map(l => `${l.nombre ?? ''} ${l.codigo} ${l.origen} ${reparto(l, D.tiendas).map(x => x.tienda).join(' ')} ${l.precios?.suplidores.map(s => s.fuente).join(' ') ?? ''}`).join(' ');
      return base('Compra enviada', `${pl(p.lineas.length, 'artículo')} · ${pl(u, 'unidad', 'unidades')} · a ${pl(tiendas.size, 'tienda')}${total ? ` · aprox. ${rd(total)}` : ''}`,
        <DetalleCompra lineas={p.lineas} T={D.tiendas} excel={ev.modulo ? api.excelUrl(ev.modulo, d.id, cob) : null} />, extra);
    }
    case 'correo': return base('Preparaste el correo del pedido', `Pedido #${d.pedido}`);
    case 'excel': return base('Descargaste el Excel del pedido', `Pedido #${d.pedido}`);
    case 'excel_traslados': {
      const ms: Mov[] = d.movimientos ?? [];
      if (!ms.length) return base('Descargaste el Excel de traslados', 'De antes: no se guardó qué se movía.');
      return base('Traslados', `${pl(ms.length, 'movimiento')} · ${pl(d.unidades ?? ms.reduce((a, m) => a + m.q, 0), 'unidad', 'unidades')} · desde ${pl(new Set(ms.map(m => m.de)).size, 'tienda')}`,
        <DetalleTraslados ms={ms} />, ms.map(m => `${m.nombre} ${m.color} ${m.de} ${m.a}`).join(' '));
    }
    case 'carga': case 'carga_en_espera': {
      const tt = d.totales ?? {};
      const r = `${num(tt.ventas ?? 0)} vendidas · ${num(tt.existencia ?? 0)} en existencia · ${d.articulos ?? 0} artículos`;
      return base(ev.tipo === 'carga' ? 'Se cargaron los reportes' : 'Llegaron reportes nuevos (esperando «Actualizar»)', r);
    }
    case 'carga_colocada': case 'nuevos_colocados': return base('Actualizaste los datos', 'Lo de antes pasó al Histórico.');
    case 'reportes_subidos': case 'entrada_subir': return base('Importaste reportes a mano', (d.archivos ?? []).join(', '));
    case 'carpeta_entrada': return base('Cambiaste la carpeta de los reportes', d.ruta ?? '');
    case 'lista_foto': return base(`Lista de precios de ${d.suplidor ?? 'un suplidor'}`, cambiosTxt(d.cambios), undefined, d.suplidor ?? '');
    case 'lista_foto_borrada': return base('Borraste una lista de precios');
    case 'lista_erp': return base('Cargaste tu lista de precios del ERP', [d.archivo, d.cambios && cambiosTxt(d.cambios)].filter(Boolean).join(' · '));
    case 'precio_fuente': return base(`Agregaste el suplidor ${d.nombre ?? ''}`.trim());
    case 'precio_fuente_quitada': return base(`Quitaste el suplidor ${d.nombre ?? ''}`.trim(), 'Quedó en la papelera 30 días (Precios → Papelera).');
    case 'precio_fuente_restaurada': return base(`Restauraste el suplidor ${d.nombre ?? ''}`.trim(), 'Volvió con sus listas y precios.');
    case 'precios_revisados': return base('Revisaste de nuevo las páginas de los suplidores', `${d.bien ?? 0} de ${d.leidos ?? 0} leídas · ${cambiosTxt(d.cambios)}`);
    case 'precios_renovados': return base('Empezaste una comparativa de precios nueva', d.fotos ? 'Se quitaron los precios viejos y las listas por foto.' : 'Se quitaron los precios viejos de las páginas.');
    case 'precios_aceptar_todos': return base(`Aceptaste ${d.n ?? ''} producto(s) en «Por revisar»`);
    case 'accesorios_enlazados': return base('Enlazaste accesorios que son el mismo', `${(d.codigos ?? []).join(', ')} cuenta como ${d.principal ?? ''}`);
    case 'accesorio_desenlazado': return base('Quitaste un enlace entre accesorios', `${d.codigo ?? ''} ya no cuenta como ${d.principal ?? ''}`);
    case 'tienda': return base(d.activa === false ? 'Marcaste una tienda como cerrada' : 'Cambiaste una tienda', D.tiendas[d.id] ?? '');
    case 'columna': return base('Uniste una columna del ERP a una tienda', d.columna ?? '');
    case 'datos_borrados': return base('Borraste datos', (d.partes ?? []).join(', '));
    case 'distribuciones_leidas': return base('La app leyó tus distribuciones de Excel', `${pl(d.distribuciones ?? 0, 'distribución', 'distribuciones')}${d.desde ? ` · ${diaCorto(d.desde)} – ${diaCorto(d.hasta)}` : ''}${d.desconocidas?.length ? ` · no reconoció: ${d.desconocidas.join(', ')}` : ''}`);
    case 'ventas_mes_leidas': return base('Subiste el análisis de ventas (temporada)', d.archivo ?? '');
    case 'traslados_aceptados': return base(`Aceptaste todos (${d.n} traslados)`, `${d.unidades} equipos`);
    case 'traslado_aceptado': return base(d.cantidad ? `Aceptaste un traslado (${d.cantidad})` : 'Quitaste un traslado aceptado', `${D.tiendas[d.de] ?? ''} → ${D.tiendas[d.a] ?? ''}`);
    case 'reparto_config': return base('Cambiaste el reparto aprendido', [d.sesgo === false && 'sin dar más o menos por tienda', d.muestras === false && 'sin muestras', d.temporada === false && 'sin temporada'].filter(Boolean).join(' · ') || 'todo encendido');
    case 'reparto_olvidado': return base('La app olvidó parte del reparto aprendido', { excel: 'tus distribuciones de Excel', app: 'lo aprendido de los pedidos', ventas: 'las ventas por mes' }[d.que as string] ?? '');
    default:
      if (ev.tipo.startsWith('bot_')) return base(BOT[ev.tipo.slice(4)] ?? 'Bot del ERP', d.nombre ? `«${d.nombre}»` : '');
      return base(titulo(ev.tipo.replace(/_/g, ' ')));
  }
}

/* ---------- detalle de una compra ---------- */
function DetalleCompra({ lineas, T, excel }: { lineas: LineaRegistro[]; T: Record<string, string>; excel: string | null }) {
  const porTienda = new Map<string, number>();
  for (const l of lineas) for (const x of reparto(l, T)) porTienda.set(x.tienda, (porTienda.get(x.tienda) ?? 0) + x.n);
  const sinPrecios = lineas.every(l => !l.precios);
  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-box border border-base-300"><table className="table table-sm">
        <thead><tr><th>Artículo</th><th className="text-right">Cant.</th><th>Se pidió a</th><th className="text-right">Precio del suplidor</th><th className="text-right">Tu lista (ERP)</th><th>A dónde fue</th></tr></thead>
        <tbody>{lineas.map(l => {
          const p = precioDe(l), r = reparto(l, T);
          return (
            <tr key={l.codigo}>
              <td className="min-w-56"><div className="font-semibold">{l.nombre ? titulo(l.nombre) : l.codigo}</div><div className="text-[10px] opacity-60 num">{l.codigo}</div></td>
              <td className="text-right num font-semibold">{l.cantidad}</td>
              <td className="text-sm">{l.origen || '—'}</td>
              <td className="text-right">{p ? <><div className="num font-semibold">{rd(p.precio)}</div><div className="text-[10px] opacity-60">{p.fuente}{(l.precios?.suplidores.length ?? 0) > 1 ? ` (el más barato de ${l.precios!.suplidores.length})` : ''}</div></> : <span className="opacity-40">—</span>}</td>
              <td className="text-right num">{l.precios?.erp ? rd(l.precios.erp) : <span className="opacity-40">—</span>}</td>
              <td className="text-xs">{r.length ? r.map(x => `${x.tienda} ${x.n}`).join(' · ') : <span className="opacity-40">—</span>}</td>
            </tr>);
        })}</tbody>
      </table></div>
      {porTienda.size > 0 && <div><div className="text-xs font-semibold mb-1">Total por tienda</div>
        <div className="flex flex-wrap gap-1.5">{[...porTienda].sort((a, b) => b[1] - a[1]).map(([tienda, n]) => <span key={tienda} className="badge badge-ghost gap-1">{tienda}<b className="num">{n}</b></span>)}</div></div>}
      <div className="flex items-center gap-3 text-xs">
        {sinPrecios && <span className="opacity-60">Esta compra es de antes: no se guardaron los precios de ese día.</span>}
        {excel && <a className="btn btn-ghost btn-xs ml-auto" href={excel}><Ico n="download" className="w-3.5 h-3.5" />Excel del pedido</a>}
      </div>
    </div>
  );
}

/* ---------- detalle de traslados ---------- */
interface Mov { codigo: string; nombre: string; color: string; de: string; a: string; q: number; min: number }
function DetalleTraslados({ ms }: { ms: Mov[] }) {
  const porOrigen = new Map<string, Mov[]>();
  for (const m of ms) porOrigen.set(m.de, [...(porOrigen.get(m.de) ?? []), m]);
  return (
    <div className="grid gap-2 md:grid-cols-2">{[...porOrigen].sort((a, b) => b[1].length - a[1].length).map(([de, xs]) => (
      <div key={de} className="rounded-box border border-base-300 p-3">
        <div className="text-xs font-bold mb-1">Desde {de} <span className="font-normal opacity-60">· {xs.reduce((a, m) => a + m.q, 0)} unidades</span></div>
        <ul className="text-xs space-y-0.5">{xs.map((m, k) => (
          <li key={k} className="flex gap-2"><span className="flex-1 truncate" title={`${m.nombre} ${m.color}`}>{titulo(m.nombre)} <span className="opacity-60">{m.color}</span></span>
            <b className="num">{m.q}</b><span className="opacity-70">→ {m.a}</span></li>))}</ul>
      </div>))}</div>
  );
}

/* ---------- artículos comprados ---------- */
interface Compra { fecha: string; modulo: Modulo | null; id: number; l: LineaRegistro }
function Comprados({ D, mod, texto }: { D: DatosRegistro; mod: Modulo | 'todos'; texto: string }) {
  const [abierto, setAbierto] = useState<string | null>(null);
  const arts = useMemo(() => {
    const m = new Map<string, Compra[]>();
    for (const ev of D.eventos) {
      if (ev.tipo !== 'pedido_enviado' || (mod !== 'todos' && ev.modulo !== mod)) continue;
      const p = D.pedidos[ev.detalle?.id]; if (!p) continue;
      for (const l of p.lineas) { const k = `${ev.modulo}|${l.codigo}`; m.set(k, [...(m.get(k) ?? []), { fecha: p.enviado ?? ev.creado, modulo: ev.modulo, id: ev.detalle!.id, l }]); }
    }
    return [...m].map(([k, cs]) => {
      cs.sort((a, b) => Date.parse(b.fecha) - Date.parse(a.fecha));
      const tiendas = new Map<string, number>();
      for (const c of cs) for (const x of reparto(c.l, D.tiendas)) tiendas.set(x.tienda, (tiendas.get(x.tienda) ?? 0) + x.n);
      const precios = cs.map(c => precioDe(c.l)?.precio ?? null).filter((x): x is number => x != null);
      return { k, cs, nombre: cs[0].l.nombre ? titulo(cs[0].l.nombre) : cs[0].l.codigo, codigo: cs[0].l.codigo, modulo: cs[0].modulo, unidades: cs.reduce((a, c) => a + c.l.cantidad, 0),
        tiendas: [...tiendas].sort((a, b) => b[1] - a[1]), ultimo: precios[0] ?? null, previo: precios[1] ?? null };
    }).filter(a => !texto || `${a.nombre} ${a.codigo} ${a.tiendas.map(x => x[0]).join(' ')} ${a.cs.map(c => `${c.l.origen} ${precioDe(c.l)?.fuente ?? ''}`).join(' ')}`.toLowerCase().includes(texto))
      .sort((a, b) => Date.parse(b.cs[0].fecha) - Date.parse(a.cs[0].fecha));
  }, [D, mod, texto]);

  if (!arts.length) return <div className="rounded-box bg-base-100 border border-base-300 p-10 text-center text-sm opacity-60">{texto ? 'Ningún artículo comprado con esa búsqueda.' : 'Todavía no hay compras enviadas. Al cerrar un pedido («Ya lo envié») aparece aquí.'}</div>;
  return (
    <section className="rounded-box bg-base-100 border border-base-300 overflow-x-auto">
      <table className="table table-sm">
        <thead><tr><th>Artículo</th><th>Módulo</th><th className="text-right">Veces</th><th className="text-right">Unidades</th><th>Última compra</th><th className="text-right">Precio la última vez</th><th className="text-right">Contra la compra anterior</th><th>Tiendas</th></tr></thead>
        <tbody>{arts.map(a => {
          const ab = abierto === a.k;
          return (
            <Fragment key={a.k}>
              <tr className={`cursor-pointer hover:bg-base-200/60 ${ab ? 'bg-primary/10' : ''}`} onClick={() => setAbierto(ab ? null : a.k)} aria-expanded={ab}>
                <td className="min-w-60"><div className="font-semibold">{a.nombre}</div><div className="text-[10px] opacity-60 num">{a.codigo}</div></td>
                <td>{a.modulo ? <span className="badge badge-outline badge-sm whitespace-nowrap">{MODULOS[a.modulo]}</span> : '—'}</td>
                <td className="text-right num">{a.cs.length}</td>
                <td className="text-right num font-semibold">{num(a.unidades)}</td>
                <td className="whitespace-nowrap text-sm">{diaCorto(a.cs[0].fecha)}</td>
                <td className="text-right num">{a.ultimo != null ? rd(a.ultimo) : <span className="opacity-40">—</span>}</td>
                <td className="text-right">{a.ultimo != null && a.previo != null ? <Diferencia dif={a.ultimo - a.previo} pct={(a.ultimo - a.previo) / a.previo * 100} /> : <span className="opacity-40">—</span>}</td>
                <td className="text-xs max-w-64 truncate" title={a.tiendas.map(([t, n]) => `${t} ${n}`).join(' · ')}>{a.tiendas.slice(0, 3).map(([t, n]) => `${t} ${n}`).join(' · ')}{a.tiendas.length > 3 ? ` +${a.tiendas.length - 3}` : ''}</td>
              </tr>
              {ab && <tr className="bg-base-200/40"><td colSpan={8}>
                <table className="table table-xs"><thead><tr><th>Fecha</th><th className="text-right">Cant.</th><th>Se pidió a</th><th className="text-right">Precio del suplidor</th><th className="text-right">Tu lista (ERP)</th><th>A dónde fue</th></tr></thead>
                  <tbody>{a.cs.map(c => { const p = precioDe(c.l); return (
                    <tr key={c.id}><td className="whitespace-nowrap">{diaCorto(c.fecha)} <span className="opacity-50">· pedido #{c.id}</span></td><td className="text-right num">{c.l.cantidad}</td><td>{c.l.origen || '—'}</td>
                      <td className="text-right">{p ? <>{rd(p.precio)} <span className="opacity-60">{p.fuente}</span></> : '—'}</td><td className="text-right num">{c.l.precios?.erp ? rd(c.l.precios.erp) : '—'}</td>
                      <td>{reparto(c.l, D.tiendas).map(x => `${x.tienda} ${x.n}`).join(' · ') || '—'}</td></tr>); })}</tbody></table>
              </td></tr>}
            </Fragment>);
        })}</tbody>
      </table>
    </section>
  );
}
