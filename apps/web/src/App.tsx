import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { calcModelo, conCantidadesTraslado, conDecisionesParado, conPerfil, conSustitutos, crearFnRuta, todosLosTraslados } from '@baldera/core/calculo';
import { preciosDeModelo, preciosDePedido } from '@baldera/core/comparativa';
import { mapaEnlaces, unirLineas } from '@baldera/core/enlaces';
import { suplidorConPrecio } from '@baldera/core/pedido-ui';
import { MODULOS, type LineaPedido, type Modulo, type Pedido } from '@baldera/core/tipos';
import { cambioDeSesion } from './sesion.ts';
import { api, type Sesion } from './api.ts';
import { Ctx, type Estado, type Lineas } from './estado.ts';
import { Compra } from './componentes/Compra.tsx';
import { OverlayModelo } from './componentes/Overlay.tsx';
import { VentanaCorreo, VentanaPedido } from './componentes/Ventanas.tsx';
import { Cargando, Ico } from './componentes/ui.tsx';
import { Resumen } from './componentes/Resumen.tsx';
import { CoberturaBarra } from './componentes/Cobertura.tsx';
import { Precios } from './componentes/Precios.tsx';
import { AvisoNuevos, hayNuevos, useNuevos } from './componentes/Nuevos.tsx';
import { AvisosLuis } from './componentes/TrasladosLuis.tsx';
import { CambiarMiClave } from './componentes/Usuarios.tsx';
import { listaLimpia, moduloLimpio, mostrarDeNuevo, useLimpieza } from './limpieza.ts';
import { pesos, useCostosClaro } from './costos.ts';

/* Lo que no se usa al abrir la web se descarga cuando se abre (la web abre más rápido). */
const Traslados = lazy(() => import('./componentes/Traslados.tsx').then(m => ({ default: m.Traslados })));
const Tiendas = lazy(() => import('./componentes/Tiendas.tsx').then(m => ({ default: m.Tiendas })));
const Alertas = lazy(() => import('./componentes/Alertas.tsx').then(m => ({ default: m.Alertas })));
const Historico = lazy(() => import('./componentes/Historico.tsx').then(m => ({ default: m.Historico })));
const Ajustes = lazy(() => import('./componentes/Ajustes.tsx').then(m => ({ default: m.Ajustes })));
const Archivos = lazy(() => import('./componentes/Archivos.tsx').then(m => ({ default: m.Archivos })));
const PrimerosPasos = lazy(() => import('./componentes/PrimerosPasos.tsx').then(m => ({ default: m.PrimerosPasos })));
const BarraImportar = lazy(() => import('./componentes/VentanaReportes.tsx').then(m => ({ default: m.BarraImportar })));
const VentanaReportes = lazy(() => import('./componentes/VentanaReportes.tsx').then(m => ({ default: m.VentanaReportes })));

type Vista = 'resumen' | 'compra' | 'traslados' | 'tiendas' | 'alertas' | 'precios' | 'historico' | 'archivos' | 'ajustes';
const VISTAS: [string, string, Vista][] = [['home', 'Inicio', 'resumen'], ['cart', 'Comprar', 'compra'], ['truck', 'Mover', 'traslados'], ['store', 'Tiendas', 'tiendas'], ['alert', 'Alertas', 'alertas'], ['tag', 'Precios', 'precios'], ['clock', 'Histórico', 'historico'], ['download', 'Reportes del ERP', 'archivos'], ['gear', 'Ajustes', 'ajustes']];
/* El menú en dos grupos: lo del día a día y lo que se consulta. Los reportes, ajustes y tu usuario van abajo. */
const GRUPOS: { titulo: string; vistas: Vista[] }[] = [{ titulo: 'El día a día', vistas: ['resumen', 'compra', 'traslados', 'tiendas'] }, { titulo: 'Para consultar', vistas: ['alertas', 'precios', 'historico'] }];
const PARA: Record<Vista, string> = {
  resumen: 'Cómo está el módulo', compra: 'Qué comprar y cuánto', traslados: 'Qué mover entre tiendas', tiendas: 'Cada tienda en el mapa', alertas: 'Lo que hay que mirar ya',
  precios: 'Tus precios contra los suplidores', historico: 'Envíos, ventas y quiebres por mes', archivos: 'El bot que baja los reportes del ERP', ajustes: 'Tiendas, columnas y colores',
};

export function App({ usuario }: { usuario: Sesion['usuario'] }) {
  const soloLectura = usuario?.rol === 'almacen';
  useEffect(() => { document.body.classList.toggle('solo-lectura', soloLectura); }, [soloLectura]);
  const qc = useQueryClient();
  const [modulo, setModulo] = useState<Modulo>(() => (localStorage.getItem('ac_modulo') as Modulo) || 'ep');
  const [cob, setCob] = useState(() => Number(localStorage.getItem('ac_cob')) || 15);
  const [tema, setTema] = useState(() => document.documentElement.dataset.theme || 'baldera-noche');
  const [busqueda, setBusqueda] = useState('');
  const [vista, setVista] = useState<Vista>(() => (localStorage.getItem('ac_vista') as Vista) || 'compra');
  // otras pantallas piden cambiar de sección con el evento «ac-ir» (por ejemplo, «Mover» en Alertas)
  useEffect(() => { const f = (e: Event) => setVista((e as CustomEvent<Vista>).detail); window.addEventListener('ac-ir', f); return () => window.removeEventListener('ac-ir', f); }, []);
  const [cargaVista, setCargaVista] = useState<number | null>(null);
  const [excelCorreo, setExcelCorreo] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [ventana, setVentana] = useState<null | 'pedido' | 'correo'>(null);
  // primeros pasos: se abre sola la primera vez (sin datos) y desde «Reportes» o «Bot ERP»
  const [primeros, setPrimeros] = useState(false);
  const [reportes, setReportes] = useState(false);   // «Reportes» de arriba: bajar con el bot o importar a mano
  useEffect(() => { const f = () => setPrimeros(true); addEventListener('abrir-primeros-pasos', f); return () => removeEventListener('abrir-primeros-pasos', f); }, []);
  const [correo, setCorreo] = useState<{ asunto: string; cuerpo: string } | null>(null);
  const [miClave, setMiClave] = useState(false);
  const [corto, setCorto] = useState(() => localStorage.getItem('ac_menu') === 'corto');   // menú lateral solo con íconos
  useEffect(() => { localStorage.setItem('ac_menu', corto ? 'corto' : 'largo'); }, [corto]);
  const [menuYo, setMenuYo] = useState(false);
  const yoRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menuYo) return;
    const fuera = (e: MouseEvent) => { if (!yoRef.current?.contains(e.target as Node)) setMenuYo(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuYo(false); };
    addEventListener('mousedown', fuera); addEventListener('keydown', esc);
    return () => { removeEventListener('mousedown', fuera); removeEventListener('keydown', esc); };
  }, [menuYo]);
  const [avisos, setAvisos] = useState<{ id: number; t: string; k: string }[]>([]);
  const aviso = useCallback((t: string, k: string = 'info') => { const id = Date.now() + Math.random(); setAvisos(a => [...a, { id, t, k }]); setTimeout(() => setAvisos(a => a.filter(x => x.id !== id)), 3500); }, []);

  useEffect(() => { localStorage.setItem('ac_modulo', modulo); }, [modulo]);
  useEffect(() => { localStorage.setItem('ac_cob', String(cob)); }, [cob]);
  useEffect(() => { localStorage.setItem('ac_vista', vista); }, [vista]);
  useEffect(() => { setCargaVista(null); }, [modulo]);
  useEffect(() => { document.documentElement.dataset.theme = tema; localStorage.setItem('ac_tema', tema === 'baldera' ? 'dia' : 'noche'); }, [tema]);

  const qAn = useQuery({ queryKey: ['analisis', modulo, cob, cargaVista], queryFn: () => api.analisis(modulo, cob, cargaVista), placeholderData: p => p && p.modulo === modulo ? p : undefined });
  const qRutas = useQuery({ queryKey: ['rutas'], queryFn: api.rutas, staleTime: Infinity });
  const qPed = useQuery({ queryKey: ['pedido', modulo], queryFn: () => api.pedido(modulo) });
  const qNuevos = useNuevos();

  /* ---- pedido: estado local + guardado automático en el servidor ---- */
  const [lineas, setLineasState] = useState<Lineas>({});
  /* ---- modelos revisados en este pedido ---- */
  const [revisados, setRevisados] = useState<Set<string>>(new Set());
  const revisadosRef = useRef(revisados); revisadosRef.current = revisados;
  const marcarRevisado = useCallback((id: string, valor = true) => {
    if (soloLectura || revisadosRef.current.has(id) === valor) return;
    const n = new Set(revisadosRef.current); if (valor) n.add(id); else n.delete(id);
    revisadosRef.current = n; setRevisados(n);
    qc.setQueryData<Pedido>(['pedido', modulo], p => p ? { ...p, revisados: [...n] } : p);
    api.revisado(modulo, id, valor).catch(e => aviso('No se pudo guardar “revisado”: ' + (e as Error).message, 'error'));
  }, [modulo, aviso, soloLectura, qc]);
  const cargadoDe = useRef<number | null>(null);
  const lineasRef = useRef<Lineas>({});
  const guardarT = useRef<ReturnType<typeof setTimeout> | null>(null);
  const porGuardar = useRef<{ modulo: Modulo; id: number; lineas: LineaPedido[] } | null>(null);
  /** Guarda ya lo que espera (sin aguardar los 450 ms). */
  const guardarYa = useCallback(async () => {
    if (guardarT.current) { clearTimeout(guardarT.current); guardarT.current = null; }
    const x = porGuardar.current; porGuardar.current = null;
    if (!x) return;
    try { await api.guardarPedido(x.modulo, x.lineas, x.id); }
    catch (e) {
      aviso('No se pudo guardar el pedido: ' + (e as Error).message, 'error');
      void qc.invalidateQueries({ queryKey: ['pedido', x.modulo] }); void qc.invalidateQueries({ queryKey: ['pedidoAnterior', x.modulo] });   // si se importaron hojas nuevas, el pedido ya es otro (vacío)
      throw e;
    }
  }, [aviso, qc]);
  // al cambiar de módulo: se guarda lo que faltaba y no se enseñan las cantidades del módulo anterior mientras carga el nuevo
  useEffect(() => {
    cargadoDe.current = null; lineasRef.current = {}; setLineasState({}); setRevisados(new Set());
    return () => { guardarYa().catch(() => null); };
  }, [modulo, guardarYa]);
  useEffect(() => {
    if (qPed.data && cargadoDe.current !== qPed.data.id) {
      if (porGuardar.current?.modulo === modulo) { if (guardarT.current) clearTimeout(guardarT.current); guardarT.current = null; porGuardar.current = null; }   // era del pedido anterior
      cargadoDe.current = qPed.data.id;
      lineasRef.current = Object.fromEntries(qPed.data.lineas.map(l => [l.codigo, l]));
      setLineasState(lineasRef.current);
      setRevisados(new Set(qPed.data.revisados ?? []));
    }
  }, [qPed.data, modulo]);
  /** Pone el suplidor a las líneas que no lo tienen: el de tu lista que tenga precio del modelo. Lo que elegiste tú no se toca. */
  const conSuplidor = useRef<(L: Lineas) => Lineas>(L => L);
  const setLineas = useCallback((f: (l: Lineas) => Lineas) => {
    const id = cargadoDe.current;
    if (id == null) return;   // el pedido todavía está cargando: guardar ahora borraría lo que tiene
    const next = conSuplidor.current(f(lineasRef.current)), lista = Object.values(next) as LineaPedido[];
    lineasRef.current = next; setLineasState(next);
    // lo guardado en memoria va al día: si no, al volver a este módulo salían las cantidades viejas
    qc.setQueryData<Pedido>(['pedido', modulo], p => p && p.id === id ? { ...p, lineas: lista } : p);
    porGuardar.current = { modulo, id, lineas: lista };
    if (guardarT.current) clearTimeout(guardarT.current);
    guardarT.current = setTimeout(() => { guardarYa().catch(() => null); }, 450);
  }, [modulo, qc, guardarYa]);

  const an = qAn.data;
  const qPrecios = useQuery({ queryKey: ['precios', modulo], queryFn: () => api.precios(modulo), staleTime: 60_000, enabled: modulo !== 'claro' && !soloLectura });
  const modelosAn = an?.modulo === modulo ? an.modelos : undefined;
  conSuplidor.current = L => {
    if (modulo === 'claro' || !modelosAn || !qPrecios.data) return L;
    const out = { ...L }; let cambio = false;
    for (const l of Object.values(L)) {
      if (l.origen) continue;
      const g = modelosAn.find(m => m.variantes.some(v => v.codigo === l.codigo));
      const origen = g ? suplidorConPrecio(modulo, preciosDeModelo(qPrecios.data, g).map(p => p.fuente.nombre)) : '';
      if (origen) { out[l.codigo] = { ...l, origen }; cambio = true; }
    }
    return cambio ? out : L;
  };
  // al abrir, o cuando llega una lista de precios nueva
  useEffect(() => { if (!soloLectura && conSuplidor.current(lineasRef.current) !== lineasRef.current) setLineas(L => L); }, [qPrecios.data, modelosAn, qPed.data, setLineas, soloLectura]);
  // accesorios recién enlazados: lo que el pedido tenía con el otro código pasa al principal
  const enlaces = an?.modulo === modulo ? an.enlaces : undefined;
  useEffect(() => {
    if (soloLectura || !enlaces?.length || !qPed.data) return;
    const mapa = mapaEnlaces(enlaces);
    if (Object.keys(lineasRef.current).some(c => mapa.has(c))) setLineas(L => Object.fromEntries(unirLineas(Object.values(L), mapa).map(l => [l.codigo, l])));
  }, [enlaces, qPed.data, setLineas, soloLectura]);
  // «Limpiar» (en Importar a mano): las pantallas quedan en blanco hasta importar hojas nuevas; el Histórico no se limpia
  const lim = useLimpieza();
  const qUlt = useQuery({ queryKey: ['ultimasHojas'], queryFn: api.ultimasHojas });
  const limpio = !cargaVista && moduloLimpio(lim, modulo, an?.cargaId);
  const preciosLimpios = limpio || listaLimpia(lim, qUlt.data?.lista?.creado);
  const enBlanco = vista === 'precios' ? preciosLimpios : limpio && !['ajustes', 'historico', 'archivos'].includes(vista);
  // la primera vez (el módulo no tiene datos): se abren solos los primeros pasos, una vez por sesión
  useEffect(() => {
    if (an && !an.cargaId && !soloLectura && !sessionStorage.getItem('primerosVistos')) { sessionStorage.setItem('primerosVistos', '1'); setPrimeros(true); }
  }, [an, soloLectura]);
  // el cálculo de todos los modelos solo se repite si cambian los datos, no cada vez que se escribe una cantidad
  const calculado = useMemo(() => {
    if (!an || !qRutas.data) return null;
    const ctx = conPerfil(conDecisionesParado(conCantidadesTraslado(conSustitutos({ tiendas: an.tiendas, dias: an.dias, cob: an.cobertura, ruta: crearFnRuta(an.tiendas, qRutas.data), sinTraslados: an.modulo === 'claro' }, an.modelos, an.sustitutos), an.traslados), an.decisionesParado), an.perfil);
    const geoMap = new Map(qRutas.data.map(r => [r.a + '-' + r.b, r.geo]));
    const geo = (a: number, b: number) => { const A = an.tiendas[a], B = an.tiendas[b]; if (!A || !B) return null; return geoMap.get(A.id + '-' + B.id) ?? (geoMap.get(B.id + '-' + A.id)?.slice().reverse() ?? null); };
    const modelos = an.modelos.map(g => ({ g, c: calcModelo(ctx, g) })).sort((a, b) => b.c.v - a.c.v);
    return { an, ctx, modelos, geo };
  }, [an, qRutas.data]);
  const pedidoId = qPed.data?.id ?? null;
  const estado: Estado | null = useMemo(() => calculado && { modulo, ...calculado, lineas, setLineas, guardarYa, pedidoId, aviso, abrirModelo: setSel, setCob, revisados, marcarRevisado },
    [calculado, modulo, lineas, setLineas, guardarYa, pedidoId, aviso, revisados, marcarRevisado]);

  const excelUrl = estado?.pedidoId ? api.excelUrl(modulo, estado.pedidoId, cob) : null;
  const totalPed = Object.values(lineas).reduce((a, l) => a + l.cantidad, 0);
  const costos = useCostosClaro(modulo);   // Claro: total del pedido en pesos (costo de la lista del ERP)
  const pedirCorreo = async () => {
    if (soloLectura) return;
    if (!estado?.pedidoId || !totalPed) return aviso('El pedido está vacío', 'warning');
    try { await guardarYa(); setCorreo(await api.correo(modulo, estado.pedidoId, cob)); setExcelCorreo(null); setVentana('correo'); }
    catch (e) { aviso((e as Error).message, 'error'); }
  };
  const cerrarPedido = async () => {
    if (!estado?.pedidoId) return;
    // el precio que tenía cada artículo en los suplidores ese día queda guardado con la compra (para el registro)
    let precios: Record<string, { fuente: string; precio: number }[]> = {};
    try {
      const d = await qc.fetchQuery({ queryKey: ['precios', modulo], queryFn: () => api.precios(modulo), staleTime: 60_000 });
      precios = preciosDePedido(d, an?.modelos ?? [], Object.keys(lineas));
    } catch { /* sin precios de suplidores: se cierra igual */ }
    try { await guardarYa(); } catch { return; }   // lo último que escribiste también va en la compra
    await api.enviado(modulo, estado.pedidoId, cob, precios); cargadoDe.current = null;
    await qc.invalidateQueries({ queryKey: ['pedido', modulo] }); setVentana(null); aviso('Pedido cerrado. Empiezas uno nuevo.', 'success');
  };
  const g = sel && an ? an.modelos.find(m => m.id === sel) : null;
  /* números del menú: lo que espera en cada sección */
  const lineasMenu = useDeferredValue(lineas);   // los números del menú esperan: primero se ve lo que escribes
  const cuentas = useMemo(() => {
    if (!calculado || !calculado.an.cargaId || limpio) return {} as Partial<Record<Vista, number>>;
    const { modelos: ms, ctx: cx } = calculado;
    const urge = ms.filter(x => x.c.prioridad === 'Urge').length;
    const movs = todosLosTraslados(cx, ms.map(x => x.g), lineasMenu, true).reduce((a, x) => a + x.moves.length, 0);
    const tiendasCero = cx.tiendas.filter((t, i) => t.activa && !t.especial && t.zona !== 'Almacén' && ms.some(x => x.c.porTienda[i]?.estado === 'quiebre')).length;
    return { compra: urge, traslados: movs, tiendas: tiendasCero } as Partial<Record<Vista, number>>;
  }, [calculado, lineasMenu, limpio]);
  const salir = async () => { setMenuYo(false); await api.logout().catch(() => null); await cambioDeSesion(qc); };
  const irVista = useCallback((v: Vista) => { setVista(v); setSel(null); }, []);
  const fechaDatos = an?.creado ? new Date(an.creado).toLocaleDateString('es-DO', { day: 'numeric', month: 'short' }) : null;
  const nuevos = hayNuevos(qNuevos.data);
  const conBusqueda = vista === 'traslados';

  return (
    <div className="flex">
      <aside className={`lateral ${corto ? 'corto' : ''}`} aria-label="Menú">
        <div className="caja">
          <div className="marca">
            <img src="/logo-color.png" alt="Baldera" className="logo-largo solo-claro" />
            <img src="/logo-blanco.png" alt="Baldera" className="logo-largo solo-oscuro" />
            <img src="/icono-color.png" alt="Baldera" className="logo-corto" />
            <button className="btn btn-ghost btn-sm btn-square" onClick={() => setCorto(c => !c)} aria-label={corto ? 'Abrir el menú' : 'Cerrar el menú'} title={corto ? 'Abrir el menú' : 'Dejar solo los íconos'}>
              <Ico n="panel" className="w-5 h-5" /></button>
          </div>
          <nav aria-label="Secciones" className="flex-1 overflow-y-auto fino -mx-1 px-1">
            {GRUPOS.map(gr => (
              <div key={gr.titulo}>
                <div className="grupo">{gr.titulo}</div>
                {gr.vistas.map(v => { const [i, t] = VISTAS.find(x => x[2] === v)!; const n = cuentas[v]; return (
                  <a key={v} href={`#${v}`} onClick={e => { e.preventDefault(); irVista(v); }} title={corto ? `${t}: ${PARA[v]}` : PARA[v]}
                    className={`ir ${vista === v ? 'activa' : ''}`} aria-current={vista === v ? 'page' : undefined}>
                    <Ico n={i} /><span className="txt">{t}</span>{n ? <span className="cuenta" aria-label={`${n} pendientes`}>{n}</span> : null}</a>); })}
              </div>))}
          </nav>
          <div className="flex flex-col gap-1.5 pt-2">
            {!soloLectura && <button className={`datos ${nuevos ? 'nuevo' : ''} ${vista === 'archivos' ? 'ring-2 ring-primary' : ''}`} onClick={() => irVista('archivos')} title="Reportes del ERP: el bot que los baja y los archivos">
              <span className="punto" style={an?.cargaId || nuevos ? undefined : { background: 'var(--color-warning)', boxShadow: 'none' }} />
              <span className="txt">{nuevos ? <><b>Hay reportes nuevos</b>Toca para verlos</> : limpio ? <><b>Pantallas limpias</b>Importa las hojas nuevas</> : an?.cargaId ? <><b>Datos al día</b>Reportes del {fechaDatos}</> : <><b>Sin reportes</b>Toca para cargarlos</>}</span></button>}
            {!soloLectura && <a href="#ajustes" onClick={e => { e.preventDefault(); irVista('ajustes'); }} className={`ir ${vista === 'ajustes' ? 'activa' : ''}`} title={PARA.ajustes}
              aria-current={vista === 'ajustes' ? 'page' : undefined}><Ico n="gear" /><span className="txt">Ajustes</span></a>}
            {usuario && <div className="yo" ref={yoRef}>
              <button className="flex items-center gap-2 min-w-0 text-left rounded-xl" onClick={() => setMenuYo(m => !m)} aria-expanded={menuYo} aria-haspopup="menu" title="Tu usuario">
                <span className="avatar">{usuario.nombre.slice(0, 1).toUpperCase()}</span>
                <span className="txt min-w-0"><b className="block text-sm truncate">{usuario.nombre.split(' ')[0]}</b><span className="block text-xs opacity-60">{usuario.rol === 'almacen' ? 'Almacén' : 'Comprador'}</span></span>
              </button>
              <button className="salir" onClick={salir} title="Salir para entrar con otro usuario"><Ico n="logout" className="w-4 h-4" /><span className="txt">Salir</span></button>
              {menuYo && <ul role="menu" className="menu-yo menu bg-base-100 border border-base-300 rounded-box p-2 shadow-xl z-40">
                <li className="menu-title">{usuario.nombre} · {usuario.rol === 'almacen' ? 'almacén (solo consulta)' : 'comprador'}</li>
                <li><button role="menuitem" onClick={salir}><Ico n="users" className="w-4 h-4" />Cambiar de usuario</button></li>
                <li><button role="menuitem" onClick={() => { setMenuYo(false); setMiClave(true); }}><Ico n="key" className="w-4 h-4" />Cambiar mi contraseña</button></li>
                {!soloLectura && <li><a role="menuitem" href="/grabar-remoto" target="_blank" rel="noopener" onClick={() => setMenuYo(false)}><Ico n="record" className="w-4 h-4" />Grabar reporte del ERP (desde cualquier PC)</a></li>}
              </ul>}
            </div>}
          </div>
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col min-h-screen">
        <header className="sticky top-0 z-20 bg-base-100/95 px-6 h-16 flex items-center gap-3 border-b border-base-300/70">
          <div className="min-w-0"><div className="font-bold text-[15px] leading-tight truncate">{VISTAS.find(x => x[2] === vista)?.[1]}</div><div className="text-xs opacity-60 truncate">{PARA[vista]}</div></div>
          <div role="tablist" aria-label="Módulo" className="seg ml-auto">
            {(Object.keys(MODULOS) as Modulo[]).map(m => <button key={m} role="tab" aria-selected={modulo === m} onClick={() => { setModulo(m); setSel(null); }} className={modulo === m ? 'on' : ''}>{MODULOS[m]}</button>)}
          </div>
          {conBusqueda && <label className="input input-sm w-56"><Ico n="search" className="w-4 h-4 opacity-50" /><input type="search" placeholder="Buscar modelo o código…" value={busqueda} onChange={e => setBusqueda(e.target.value)} /></label>}
          {conBusqueda && <CoberturaBarra cob={cob} setCob={setCob} />}
          {!soloLectura && <button className="btn btn-sm btn-ghost border border-base-300" onClick={() => setReportes(true)} title="Bajar los reportes con el bot o importarlos a mano"><Ico n="list" className="w-4 h-4" />Reportes</button>}
          <button className="btn btn-sm btn-circle btn-ghost" onClick={() => setTema(t => t === 'baldera' ? 'baldera-noche' : 'baldera')} aria-label="Cambiar modo claro u oscuro" title={tema === 'baldera' ? 'Modo oscuro' : 'Modo claro'}>
            <Ico n={tema === 'baldera' ? 'moon' : 'sun'} className="w-4 h-4" /></button>
        </header>

        {miClave && <CambiarMiClave aviso={aviso} onCerrar={() => setMiClave(false)} />}
        <AvisoNuevos aviso={aviso} soloLectura={soloLectura} onColocado={() => setCargaVista(null)} />
        <AvisosLuis aviso={aviso} />
        {vista !== 'ajustes' && <Suspense fallback={null}><BarraImportar modulo={modulo} /></Suspense>}

        {qAn.isError ? <div className="p-10"><div className="alert alert-error">No se pudo cargar el análisis: {(qAn.error as Error).message}</div></div>
          : !estado ? <Cargando texto="Cargando análisis…" />
          : !an?.cargaId && vista !== 'ajustes' && vista !== 'historico' && vista !== 'precios' && vista !== 'archivos' ? (
            <div className="px-6 pt-6 pb-28 space-y-4 max-w-5xl">
              <div><div className="eyebrow text-primary">{MODULOS[modulo]} · primera vez</div>
                <h1 className="text-3xl font-extrabold tracking-tight">Todavía no hay datos de <span className="grad-text">{MODULOS[modulo]}</span></h1>
                <p className="opacity-70 text-sm mt-1">La app se alimenta de tres reportes del ERP: ventas, existencia y la lista de precios. Enséñale al bot a sacarlos una vez y después los baja solo.</p></div>
              {!soloLectura && <button className="btn btn-primary" onClick={() => setPrimeros(true)}><Ico n="record" className="w-4 h-4" />Grabar los reportes</button>}
            </div>)
          : enBlanco ? (
            <div className="px-6 pt-6 pb-16 max-w-3xl">
              <div className="tarjeta p-6">
                <h1 className="text-2xl font-extrabold tracking-tight">Pantalla limpia</h1>
                <p className="opacity-70 text-sm mt-1">Quitaste de la vista las hojas de antes{vista === 'precios' ? ' (también la lista de precios)' : ` de ${MODULOS[modulo]}`}. Importa las hojas nuevas con «Importar Excel» arriba y aparecen aquí.
                  Lo de antes sigue guardado: lo ves en el Histórico.</p>
                <div className="flex gap-2 mt-4 flex-wrap">
                  <button className="btn btn-sm btn-ghost border border-base-300" onClick={() => irVista('historico')}><Ico n="clock" className="w-4 h-4" />Ver el Histórico</button>
                  <button className="btn btn-sm btn-ghost border border-base-300" onClick={mostrarDeNuevo} title="Vuelve a mostrar los datos de antes en todas las pantallas">Volver a mostrar los datos de antes</button>
                </div>
              </div>
            </div>)
          : <Ctx.Provider value={estado}>
              {cargaVista && <div role="alert" className="alert alert-soft alert-info mx-6 mt-4 text-sm"><Ico n="clock" />Estás viendo la carga del {new Date(an?.creado ?? Date.now()).toLocaleDateString('es-DO', { day: 'numeric', month: 'long' })}, no la última.<button className="btn btn-xs ml-auto" onClick={() => setCargaVista(null)}>Volver a la actual</button></div>}
              <Suspense fallback={<Cargando />}>
              {vista === 'resumen' ? <Resumen irA={v => setVista(v as Vista)} />
                : vista === 'traslados' ? <Traslados busqueda={busqueda} onCorreo={(c, url) => { setCorreo(c); setExcelCorreo(url); setVentana('correo'); }} />
                : vista === 'tiendas' ? <Tiendas tema={tema} />
                : vista === 'alertas' ? <Alertas />
                : vista === 'precios' ? <Precios />
                : vista === 'archivos' ? <Archivos />
                : vista === 'ajustes' ? <Ajustes />
                : vista === 'historico' ? <Historico modulo={modulo} cargaVista={cargaVista} verCarga={id => { setCargaVista(id); if (id) setVista('resumen'); }} cob={cob} />
                : <Compra busqueda={busqueda} setBusqueda={setBusqueda} irA={irVista as (v: string) => void} />}
              </Suspense>
            </Ctx.Provider>}

        {estado && an?.cargaId && !enBlanco && vista === 'compra' && (
          <div className="pedido-bar">
            <div className="w-10 h-10 rounded-xl grad grid place-items-center text-white shrink-0"><Ico n="cart" /></div>
            <div>
              <div className="font-bold">{totalPed ? `Pedido: ${totalPed} unidades · ${Object.keys(lineas).length} línea(s)` : 'Pedido vacío'}
                {totalPed > 0 && costos.hay && <span className="text-primary"> · {pesos(costos.totalDe(lineas).total)}</span>}</div>
              <div className="text-xs opacity-60">{totalPed ? 'Se guarda solo. Revisa el reparto antes de enviar.' : 'Escribe cantidades en la columna “Comprar”.'}</div>
            </div>
            <div className="ml-auto flex gap-2">
              <button className="btn btn-ghost border border-base-300" onClick={() => setVentana('pedido')}>Ver pedido y reparto</button>
              {excelUrl && totalPed > 0 ? <a className="btn btn-ghost border border-base-300" href={excelUrl}><Ico n="download" className="w-4 h-4" />Exportar Excel</a>
                : <button className="btn btn-ghost border border-base-300" disabled>Exportar Excel</button>}
              {!soloLectura && <button className="btn btn-primary" onClick={pedirCorreo}><Ico n="mail" className="w-4 h-4" />Generar correo</button>}
            </div>
          </div>)}
      </div>

      {estado && g && <Ctx.Provider value={estado}><OverlayModelo key={g.id} g={g} onCerrar={() => setSel(null)} /></Ctx.Provider>}
      <Suspense fallback={null}>{reportes && <VentanaReportes aviso={aviso} modulo={modulo} onCerrar={() => setReportes(false)} onGrabar={() => { setReportes(false); setPrimeros(true); }} onIrBot={() => { setReportes(false); setVista('archivos'); setSel(null); }} />}</Suspense>
      <Suspense fallback={null}>{primeros && <PrimerosPasos modulo={modulo} aviso={aviso} onCerrar={() => setPrimeros(false)} />}</Suspense>
      {estado && ventana === 'pedido' && <Ctx.Provider value={estado}><VentanaPedido onCerrar={() => setVentana(null)} onCorreo={pedirCorreo} excelUrl={excelUrl} /></Ctx.Provider>}
      {ventana === 'correo' && correo && (excelCorreo || excelUrl) && <VentanaCorreo correo={correo} excelUrl={(excelCorreo || excelUrl)!} onCerrar={() => setVentana(null)} onEnviado={excelCorreo ? undefined : cerrarPedido} aviso={aviso} />}

      <div className="toast toast-top toast-end z-[90] mt-14">
        {avisos.map(a => <div key={a.id} className={`alert alert-${a.k} shadow-lg text-sm`}>{a.t}</div>)}
      </div>
    </div>
  );
}
