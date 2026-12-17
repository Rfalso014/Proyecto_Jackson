import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { calcModelo, conCantidadesTraslado, conDecisionesParado, conPerfil, conSustitutos, crearFnRuta } from '@baldera/core/calculo';
import { MODULOS, type LineaPedido, type Modulo } from '@baldera/core/tipos';
import { cambioDeSesion } from './sesion.ts';
import { api, type Sesion } from './api.ts';
import { Ctx, type Estado, type Lineas } from './estado.ts';
import { Compra } from './componentes/Compra.tsx';
import { OverlayModelo } from './componentes/Overlay.tsx';
import { VentanaCorreo, VentanaPedido } from './componentes/Ventanas.tsx';
import { Cargando, Ico } from './componentes/ui.tsx';
import { Resumen } from './componentes/Resumen.tsx';
import { Traslados } from './componentes/Traslados.tsx';
import { CoberturaBarra } from './componentes/Cobertura.tsx';
import { Precios, preciosDePedido } from './componentes/Precios.tsx';
import { AvisoNuevos, hayNuevos, useNuevos } from './componentes/Nuevos.tsx';
import { AvisosLuis } from './componentes/TrasladosLuis.tsx';
import { CambiarMiClave } from './componentes/Usuarios.tsx';

/* Lo que no se usa al abrir la web se descarga cuando se abre (la web abre más rápido). */
const Tiendas = lazy(() => import('./componentes/Tiendas.tsx').then(m => ({ default: m.Tiendas })));
const Alertas = lazy(() => import('./componentes/Alertas.tsx').then(m => ({ default: m.Alertas })));
const Historico = lazy(() => import('./componentes/Historico.tsx').then(m => ({ default: m.Historico })));
const Ajustes = lazy(() => import('./componentes/Ajustes.tsx').then(m => ({ default: m.Ajustes })));
const Archivos = lazy(() => import('./componentes/Archivos.tsx').then(m => ({ default: m.Archivos })));
const PrimerosPasos = lazy(() => import('./componentes/PrimerosPasos.tsx').then(m => ({ default: m.PrimerosPasos })));
const VentanaReportes = lazy(() => import('./componentes/VentanaReportes.tsx').then(m => ({ default: m.VentanaReportes })));

type Vista = 'resumen' | 'compra' | 'traslados' | 'tiendas' | 'alertas' | 'precios' | 'historico' | 'archivos' | 'ajustes';
const VISTAS: [string, string, Vista][] = [['chart', 'Resumen', 'resumen'], ['cart', 'Compra', 'compra'], ['truck', 'Traslados', 'traslados'], ['store', 'Tiendas', 'tiendas'], ['alert', 'Alertas', 'alertas'], ['tag', 'Precios', 'precios'], ['clock', 'Histórico', 'historico'], ['download', 'Bot ERP', 'archivos'], ['gear', 'Ajustes', 'ajustes']];
/* El menú en tres grupos, con el nombre debajo de cada ícono: lo del día, para mirar y los datos */
const GRUPOS: { vistas: Vista[]; abajo?: boolean }[] = [{ vistas: ['resumen', 'compra', 'traslados'] }, { vistas: ['tiendas', 'alertas', 'precios', 'historico'] }, { vistas: ['archivos', 'ajustes'], abajo: true }];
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
    api.revisado(modulo, id, valor).catch(e => aviso('No se pudo guardar “revisado”: ' + (e as Error).message, 'error'));
  }, [modulo, aviso, soloLectura]);
  const cargadoDe = useRef<number | null>(null);
  useEffect(() => {
    if (qPed.data && cargadoDe.current !== qPed.data.id) {
      cargadoDe.current = qPed.data.id;
      setLineasState(Object.fromEntries(qPed.data.lineas.map(l => [l.codigo, l])));
      setRevisados(new Set(qPed.data.revisados ?? []));
    }
  }, [qPed.data]);
  const guardarT = useRef<ReturnType<typeof setTimeout> | null>(null);
  const setLineas = useCallback((f: (l: Lineas) => Lineas) => {
    setLineasState(prev => {
      const next = f(prev);
      if (guardarT.current) clearTimeout(guardarT.current);
      guardarT.current = setTimeout(() => {
        api.guardarPedido(modulo, Object.values(next) as LineaPedido[]).catch(e => aviso('No se pudo guardar el pedido: ' + (e as Error).message, 'error'));
      }, 450);
      return next;
    });
  }, [modulo, aviso]);

  const an = qAn.data;
  // la primera vez (el módulo no tiene datos): se abren solos los primeros pasos, una vez por sesión
  useEffect(() => {
    if (an && !an.cargaId && !soloLectura && !sessionStorage.getItem('primerosVistos')) { sessionStorage.setItem('primerosVistos', '1'); setPrimeros(true); }
  }, [an, soloLectura]);
  const estado: Estado | null = useMemo(() => {
    if (!an || !qRutas.data) return null;
    const ctx = conPerfil(conDecisionesParado(conCantidadesTraslado(conSustitutos({ tiendas: an.tiendas, dias: an.dias, cob: an.cobertura, ruta: crearFnRuta(an.tiendas, qRutas.data) }, an.modelos, an.sustitutos), an.traslados), an.decisionesParado), an.perfil);
    const geoMap = new Map(qRutas.data.map(r => [r.a + '-' + r.b, r.geo]));
    const geo = (a: number, b: number) => { const A = an.tiendas[a], B = an.tiendas[b]; if (!A || !B) return null; return geoMap.get(A.id + '-' + B.id) ?? (geoMap.get(B.id + '-' + A.id)?.slice().reverse() ?? null); };
    const modelos = an.modelos.map(g => ({ g, c: calcModelo(ctx, g) })).sort((a, b) => b.c.v - a.c.v);
    return { modulo, an, ctx, modelos, geo, lineas, setLineas, pedidoId: qPed.data?.id ?? null, aviso, abrirModelo: setSel, setCob, revisados, marcarRevisado };
  }, [an, qRutas.data, modulo, lineas, setLineas, qPed.data, aviso, revisados, marcarRevisado]);

  const excelUrl = estado?.pedidoId ? api.excelUrl(modulo, estado.pedidoId, cob) : null;
  const totalPed = Object.values(lineas).reduce((a, l) => a + l.cantidad, 0);
  const pedirCorreo = async () => {
    if (soloLectura) return;
    if (!estado?.pedidoId || !totalPed) return aviso('El pedido está vacío', 'warning');
    try { if (guardarT.current) { clearTimeout(guardarT.current); await api.guardarPedido(modulo, Object.values(lineas)); } setCorreo(await api.correo(modulo, estado.pedidoId, cob)); setExcelCorreo(null); setVentana('correo'); }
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
    await api.enviado(modulo, estado.pedidoId, cob, precios); cargadoDe.current = null;
    await qc.invalidateQueries({ queryKey: ['pedido', modulo] }); setVentana(null); aviso('Pedido cerrado. Empiezas uno nuevo.', 'success');
  };
  const g = sel && an ? an.modelos.find(m => m.id === sel) : null;

  return (
    <div className="flex">
      <aside className="riel w-[84px] shrink-0 h-screen sticky top-0 grad text-white flex flex-col items-center py-3 z-30 overflow-y-auto">
        <img src="/icono-blanco.png" alt="Baldera" className="w-9 mb-3" />
        <nav aria-label="Secciones" className="flex flex-col items-center flex-1 w-full">
          {GRUPOS.map((g, k) => (
            <div key={k} className={`flex flex-col items-center gap-1 w-full ${g.abajo ? 'mt-auto' : ''}`}>
              {k > 0 && !g.abajo && <div className="w-9 h-px bg-white/30 my-1.5" aria-hidden />}
              {g.vistas.filter(v => !(soloLectura && v === 'ajustes')).map(v => { const [i, t] = VISTAS.find(x => x[2] === v)!; return (
                <a key={v} href={`#${v}`} onClick={e => { e.preventDefault(); setVista(v); setSel(null); }} title={PARA[v]}
                  className={`w-[72px] py-1.5 flex flex-col items-center gap-0.5 rounded-xl cursor-pointer transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-white ${vista === v ? 'bg-white text-primary shadow-lg' : 'text-white/90 hover:bg-white/15'}`}
                  aria-current={vista === v ? 'page' : undefined}>
                  <span className="relative"><Ico n={i} />{v === 'archivos' && hayNuevos(qNuevos.data) && <span className="absolute -top-1 -right-1.5 w-2.5 h-2.5 rounded-full bg-success ring-2 ring-white" aria-label="Hay datos nuevos" />}</span>
                  <span className="text-[11px] font-semibold leading-tight">{t}</span></a>); })}
            </div>))}
        </nav>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col min-h-screen">
        <header className="sticky top-0 z-20 bg-base-100/90 backdrop-blur border-b border-base-300 px-6 h-16 flex items-center gap-4">
          <div role="tablist" className="tabs tabs-box">
            {(Object.keys(MODULOS) as Modulo[]).map(m => <button key={m} role="tab" aria-selected={modulo === m} onClick={() => { setModulo(m); setSel(null); }} className={`tab ${modulo === m ? 'tab-active font-semibold' : ''}`}>{MODULOS[m]}</button>)}
          </div>
          <label className="input input-sm ml-auto w-64"><Ico n="search" className="w-4 h-4 opacity-50" /><input type="search" placeholder="Buscar modelo o código…" value={busqueda} onChange={e => setBusqueda(e.target.value)} /></label>
          <CoberturaBarra cob={cob} setCob={setCob} />
          {!soloLectura && <button className="btn btn-sm btn-ghost border border-base-300" onClick={() => setReportes(true)} title="Bajar los reportes con el bot o importarlos a mano"><Ico n="list" className="w-4 h-4" />Reportes</button>}
          <button className="btn btn-sm btn-circle btn-ghost" onClick={() => setTema(t => t === 'baldera' ? 'baldera-noche' : 'baldera')} aria-label="Cambiar modo claro u oscuro">
            <Ico n={tema === 'baldera' ? 'moon' : 'sun'} className="w-4 h-4" /></button>
          {usuario && <div className="dropdown dropdown-end">
            <button tabIndex={0} className="btn btn-sm btn-ghost gap-2"><span className="w-7 h-7 rounded-full grad text-white grid place-items-center text-xs font-bold">{usuario.nombre.slice(0, 1).toUpperCase()}</span>{usuario.nombre.split(' ')[0]}</button>
            <ul tabIndex={0} className="dropdown-content menu bg-base-100 border border-base-300 rounded-box z-30 w-56 p-2 shadow-xl">
              <li className="menu-title">{usuario.nombre} · {usuario.rol === 'almacen' ? 'almacén (solo consulta)' : 'comprador'}</li>
              <li><button onClick={() => setMiClave(true)}>Cambiar mi contraseña</button></li>
              {!soloLectura && <li><a href="/grabar-remoto" target="_blank" rel="noopener">Grabar reporte del ERP (desde cualquier PC)</a></li>}
              <li><button onClick={async () => { await api.logout().catch(() => null); await cambioDeSesion(qc); }}>Salir</button></li>
            </ul></div>}
        </header>

        {miClave && <CambiarMiClave aviso={aviso} onCerrar={() => setMiClave(false)} />}
        <AvisoNuevos aviso={aviso} soloLectura={soloLectura} onColocado={() => setCargaVista(null)} />
        <AvisosLuis aviso={aviso} />

        {qAn.isError ? <div className="p-10"><div className="alert alert-error">No se pudo cargar el análisis: {(qAn.error as Error).message}</div></div>
          : !estado ? <Cargando texto="Cargando análisis…" />
          : !an?.cargaId && vista !== 'ajustes' && vista !== 'historico' && vista !== 'precios' && vista !== 'archivos' ? (
            <div className="px-6 pt-6 pb-28 space-y-4 max-w-5xl">
              <div><div className="eyebrow text-primary">{MODULOS[modulo]} · primera vez</div>
                <h1 className="text-3xl font-extrabold tracking-tight">Todavía no hay datos de <span className="grad-text">{MODULOS[modulo]}</span></h1>
                <p className="opacity-70 text-sm mt-1">La app se alimenta de tres reportes del ERP: ventas, existencia y la lista de precios. Enséñale al bot a sacarlos una vez y después los baja solo.</p></div>
              {!soloLectura && <button className="btn btn-primary" onClick={() => setPrimeros(true)}><Ico n="record" className="w-4 h-4" />Grabar los reportes</button>}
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
                : <Compra busqueda={busqueda} irA={v => setVista(v as Vista)} />}
              </Suspense>
            </Ctx.Provider>}

        {estado && an?.cargaId && (
          <div className="fixed bottom-0 left-[84px] right-0 z-20 border-t border-base-300 bg-base-100/95 backdrop-blur px-6 py-3 flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl grad grid place-items-center text-white"><Ico n="cart" /></div>
            <div>
              <div className="font-bold">{totalPed ? `Pedido: ${totalPed} unidades · ${Object.keys(lineas).length} línea(s)` : 'Pedido vacío'}</div>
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
