import { useEffect, useRef } from 'react';
import { LngLatBounds, Map as MapaML, Marker, setWorkerUrl } from 'maplibre-gl';
import urlWorker from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { fmtKm } from '@baldera/core/calculo';
import { useEstado } from '../estado.ts';

// El worker de MapLibre se publica como archivo propio para que funcione igual en desarrollo y en producción.
setWorkerUrl(urlWorker);
/** Mapa claro u oscuro según el tema de la app. */
export const estiloMapa = () => document.documentElement.dataset.theme === 'baldera' ? 'https://tiles.openfreemap.org/styles/positron' : 'https://tiles.openfreemap.org/styles/dark';

/* Mapa con la ruta por carretera entre dos tiendas (índices en ctx.tiendas). Si no hay ruta guardada, línea recta. */
export function MapaRuta({ de, a, km }: { de: number; a: number; km: number }) {
  const { ctx, geo } = useEstado();
  const caja = useRef<HTMLDivElement>(null);
  const A = ctx.tiendas[de], B = ctx.tiendas[a];
  const real = !!geo(de, a);

  useEffect(() => {
    const el = caja.current;
    if (!el || A?.lat == null || A.lng == null || B?.lat == null || B.lng == null) return;
    const linea = geo(de, a) ?? [[A.lng, A.lat], [B.lng, B.lat]] as [number, number][];
    const limites = linea.reduce((b, p) => b.extend(p), new LngLatBounds(linea[0], linea[0]));
    const margen = { top: 64, bottom: 30, left: 36, right: 36 };   // arriba queda la etiqueta de km
    const encuadrar = (m: MapaML) => m.fitBounds(limites, { padding: margen, duration: 0, maxZoom: 15 });
    const osc = document.documentElement.dataset.theme !== 'baldera';
    const m = new MapaML({ container: el, style: estiloMapa(), bounds: limites, fitBoundsOptions: { padding: margen, maxZoom: 15 }, attributionControl: { compact: true } });
    m.on('load', () => {
      m.addSource('ruta', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: linea } } });
      m.addLayer({ id: 'ruta-borde', type: 'line', source: 'ruta', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': osc ? '#1C1C20' : '#ffffff', 'line-width': 8, 'line-opacity': 0.8 } });
      m.addLayer({ id: 'ruta', type: 'line', source: 'ruta', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#FF3A3B', 'line-width': 4.5, ...(real ? {} : { 'line-dasharray': [2, 2] }) } });
      m.addSource('puntos', { type: 'geojson', data: { type: 'FeatureCollection', features: [A, B].map(t => ({ type: 'Feature' as const, properties: { nombre: t.corto }, geometry: { type: 'Point' as const, coordinates: [t.lng!, t.lat!] } })) } });
      m.addLayer({ id: 'nombres', type: 'symbol', source: 'puntos', layout: { 'text-field': ['get', 'nombre'], 'text-font': ['Noto Sans Regular'], 'text-size': 12, 'text-offset': [0, 0.9], 'text-anchor': 'top' },
        paint: { 'text-color': osc ? '#FFFFFF' : '#111113', 'text-halo-color': osc ? '#1C1C20' : '#ffffff', 'text-halo-width': 1.6 } });
      encuadrar(m);
      el.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');   // créditos plegados (ⓘ)
    });
    new Marker({ color: '#94A3B8', scale: 0.8 }).setLngLat([A.lng, A.lat]).addTo(m);
    new Marker({ color: '#FF3A3B', scale: 0.8 }).setLngLat([B.lng, B.lat]).addTo(m);
    // el detalle se abre con animación: cuando cambia el tamaño, el mapa se ajusta y vuelve a encuadrar la ruta
    const obs = new ResizeObserver(() => { m.resize(); encuadrar(m); });
    obs.observe(el);
    return () => { obs.disconnect(); m.remove(); };
  }, [de, a, geo, A, B, real]);

  if (A?.lat == null || B?.lat == null) return <div className="h-56 rounded-field border border-base-300 grid place-items-center text-sm opacity-60">Sin ubicación para mostrar el mapa.</div>;
  return (
    <div className="relative h-60 rounded-field overflow-hidden border border-base-300">
      {/* estilo en línea: MapLibre le pone position: relative a la clase y el mapa quedaría sin altura */}
      <div ref={caja} style={{ position: 'absolute', inset: 0 }} />
      <div className="absolute z-10 left-2 top-2 rounded-field bg-base-100/90 backdrop-blur border border-base-300 px-2.5 py-1 text-sm font-extrabold num shadow">
        {fmtKm(km)}<span className="text-[10px] font-normal opacity-70"> {real ? 'por carretera' : 'aprox. (línea recta)'}</span></div>
    </div>
  );
}

/* Mapa con un recorrido de varias paradas. Cada tramo va por carretera (o punteado si no hay ruta guardada), con flechas que
   dicen hacia dónde se va. Al elegir una parada se resalta el tramo que llega a ella, se acerca el mapa y se ven los nombres
   de las dos tiendas; lo demás queda tenue. Al tocar un marcador se elige esa parada. */
export interface PuntoRecorrido { tienda: number; etiqueta: string; paso: number | null }
export function MapaRecorrido({ puntos, sel, onSel }: { puntos: PuntoRecorrido[]; sel: number | null; onSel: (paso: number | null) => void }) {
  const { ctx, geo } = useEstado();
  const caja = useRef<HTMLDivElement>(null);
  const mapa = useRef<{ m: MapaML; listo: boolean; marcas: { el: HTMLDivElement; nombre: HTMLDivElement; pasos: number[]; tienda: number }[]; tramos: { paso: number | null; coords: [number, number][] }[]; todo: LngLatBounds } | null>(null);
  const alElegir = useRef(onSel); alElegir.current = onSel;
  const selActual = useRef(sel); selActual.current = sel;
  const clave = puntos.map(p => `${p.tienda}:${p.etiqueta}`).join(',');

  // pinta la parada elegida: tramo fuerte, lo demás tenue, nombres de las dos tiendas del tramo
  const aplicar = (s: number | null, mover: boolean) => {
    const x = mapa.current; if (!x) return;
    const { m, marcas, tramos } = x;
    const k = s == null ? -1 : puntos.findIndex(p => p.paso === s);
    const extremos = k < 0 ? [] : [puntos[k - 1]?.tienda, puntos[k].tienda];
    for (const mk of marcas) {
      const activo = extremos.includes(mk.tienda);
      mk.el.style.opacity = s == null || activo ? '1' : '0.45';
      mk.el.style.zIndex = activo ? '3' : '1';
      mk.nombre.style.display = activo || s == null && marcas.length <= 6 ? '' : 'none';
      (mk.el.firstChild as HTMLElement).classList.toggle('ring-4', activo && mk.tienda === puntos[k]?.tienda);
    }
    if (x.listo) {
      m.setFilter('tramo-sel', ['==', ['get', 'paso'], s ?? -999]);
      m.setFilter('flechas-sel', ['==', ['get', 'paso'], s ?? -999]);
      for (const id of ['tramos', 'tramos-rectas', 'flechas']) if (m.getLayer(id)) m.setPaintProperty(id, id === 'flechas' ? 'icon-opacity' : 'line-opacity', s == null ? 0.95 : 0.22);
    }
    if (!mover) return;
    const reducir = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const t = s == null ? null : tramos.find(tr => tr.paso === s);
    const caja = t && t.coords.length > 1 ? t.coords.reduce((b, p) => b.extend(p), new LngLatBounds(t.coords[0], t.coords[0])) : null;
    if (caja) m.fitBounds(caja, { padding: 70, maxZoom: 14, duration: reducir ? 0 : 600 });
    else if (s == null) m.fitBounds(x.todo, { padding: 40, maxZoom: 14, duration: reducir ? 0 : 600 });
    else { const p = ctx.tiendas[puntos[k]?.tienda]; if (p?.lng != null && p.lat != null) m.easeTo({ center: [p.lng, p.lat], zoom: Math.max(m.getZoom(), 13), duration: reducir ? 0 : 600 }); }
  };

  useEffect(() => {
    const el = caja.current;
    const T = puntos.map(p => ctx.tiendas[p.tienda]).filter(t => t?.lat != null && t.lng != null);
    if (!el || !T.length) return;
    const tramos: { paso: number | null; coords: [number, number][]; recta: boolean }[] = [];
    for (let k = 1; k < puntos.length; k++) {
      const A = ctx.tiendas[puntos[k - 1].tienda], B = ctx.tiendas[puntos[k].tienda];
      if (A?.lat == null || A.lng == null || B?.lat == null || B.lng == null || A.id === B.id) continue;
      const g = geo(puntos[k - 1].tienda, puntos[k].tienda);
      tramos.push({ paso: puntos[k].paso, coords: g ?? [[A.lng, A.lat], [B.lng, B.lat]], recta: !g });
    }
    const todos = [...T.map(t => [t.lng!, t.lat!] as [number, number]), ...tramos.flatMap(t => t.coords)];
    const todo = todos.reduce((b, p) => b.extend(p), new LngLatBounds(todos[0], todos[0]));
    const osc = document.documentElement.dataset.theme !== 'baldera';
    const m = new MapaML({ container: el, style: estiloMapa(), bounds: todo, fitBoundsOptions: { padding: 40, maxZoom: 14 }, attributionControl: { compact: true },
      cooperativeGestures: true });   // la rueda sigue moviendo la página; Ctrl + rueda acerca
    const datos = { type: 'FeatureCollection' as const, features: tramos.map(t => ({ type: 'Feature' as const, properties: { paso: t.paso ?? -1, recta: t.recta }, geometry: { type: 'LineString' as const, coordinates: t.coords } })) };

    // marcadores: uno por tienda (si se pasa dos veces lleva los dos números) con su nombre debajo
    const porTienda = new Map<number, PuntoRecorrido[]>();
    for (const p of puntos) porTienda.set(p.tienda, [...(porTienda.get(p.tienda) ?? []), p]);
    const marcas: NonNullable<typeof mapa.current>['marcas'] = [];
    for (const [i, ps] of porTienda) {
      const t = ctx.tiendas[i]; if (t?.lat == null || t.lng == null) continue;
      const base = ps.every(p => p.paso == null);
      const cont = document.createElement('div');
      cont.className = 'flex flex-col items-center cursor-pointer select-none';
      const el = document.createElement('div');
      el.className = `rounded-full font-extrabold text-xs grid place-items-center shadow-md px-1.5 min-w-7 h-7 border-2 ring-primary/40 transition-opacity ${base ? 'bg-base-100 text-base-content border-base-content' : 'bg-primary text-primary-content border-white'}`;
      el.textContent = [...new Set(ps.map(p => p.etiqueta))].join(' · ');
      const nombre = document.createElement('div');
      nombre.className = 'mt-0.5 rounded bg-base-100/95 text-base-content text-[11px] font-semibold px-1.5 shadow whitespace-nowrap';
      nombre.textContent = t.corto;
      cont.append(el, nombre);
      cont.title = t.corto;
      const pasos = ps.map(p => p.paso).filter((x): x is number => x != null);
      cont.addEventListener('click', () => {
        if (!pasos.length) { alElegir.current(null); return; }
        const s = selActual.current;
        alElegir.current(pasos.find(x => s == null || x > s) ?? pasos[0]);
      });
      cont.addEventListener('mouseenter', () => { nombre.style.display = ''; cont.style.zIndex = '4'; });
      cont.addEventListener('mouseleave', () => aplicar(selActual.current, false));
      new Marker({ element: cont, anchor: 'top', offset: [0, -14] }).setLngLat([t.lng, t.lat]).addTo(m);
      marcas.push({ el: cont, nombre, pasos, tienda: i });
    }
    mapa.current = { m, listo: false, marcas, tramos, todo };

    m.on('load', () => {
      // flecha para marcar el sentido del recorrido
      const c = document.createElement('canvas'); c.width = c.height = 32;
      const g = c.getContext('2d')!;
      g.strokeStyle = '#ffffff'; g.lineWidth = 5; g.lineCap = 'round'; g.lineJoin = 'round';
      g.beginPath(); g.moveTo(10, 7); g.lineTo(22, 16); g.lineTo(10, 25); g.stroke();
      m.addImage('flecha', g.getImageData(0, 0, 32, 32), { pixelRatio: 2 });
      m.addSource('tramos', { type: 'geojson', data: datos });
      m.addLayer({ id: 'tramos-borde', type: 'line', source: 'tramos', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': osc ? '#1C1C20' : '#ffffff', 'line-width': 8, 'line-opacity': 0.7 } });
      m.addLayer({ id: 'tramos', type: 'line', source: 'tramos', filter: ['==', ['get', 'recta'], false], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#FF3A3B', 'line-width': 4.5, 'line-opacity': 0.95 } });
      m.addLayer({ id: 'tramos-rectas', type: 'line', source: 'tramos', filter: ['==', ['get', 'recta'], true], paint: { 'line-color': '#FF3A3B', 'line-width': 3.5, 'line-opacity': 0.95, 'line-dasharray': [2, 2] } });
      m.addLayer({ id: 'tramo-sel', type: 'line', source: 'tramos', filter: ['==', ['get', 'paso'], -999], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#FF3A3B', 'line-width': 7 } });
      const flechas = { 'symbol-placement': 'line' as const, 'symbol-spacing': 70, 'icon-image': 'flecha', 'icon-size': 0.9, 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-rotation-alignment': 'map' as const };
      m.addLayer({ id: 'flechas', type: 'symbol', source: 'tramos', layout: flechas, paint: { 'icon-opacity': 0.95 } });
      m.addLayer({ id: 'flechas-sel', type: 'symbol', source: 'tramos', filter: ['==', ['get', 'paso'], -999], layout: { ...flechas, 'icon-size': 1.1 } });
      mapa.current!.listo = true;
      aplicar(selActual.current, false);
      el.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
    });
    aplicar(selActual.current, false);
    const obs = new ResizeObserver(() => m.resize());
    obs.observe(el);
    return () => { obs.disconnect(); m.remove(); mapa.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clave, ctx.tiendas, geo]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { aplicar(sel, true); }, [sel]);

  if (!puntos.some(p => ctx.tiendas[p.tienda]?.lat != null)) return <div className="h-72 rounded-box border border-base-300 grid place-items-center text-sm opacity-60">Sin ubicación para mostrar el mapa.</div>;
  return (
    <div className="relative h-[26rem] rounded-box overflow-hidden border border-base-300">
      <div ref={caja} style={{ position: 'absolute', inset: 0 }} />
    </div>
  );
}
