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
