import { useEffect, useRef } from 'react';
import { LngLatBounds, Map as MapaML, NavigationControl, Popup, type GeoJSONSource } from 'maplibre-gl';
import { fmt } from '@baldera/core/calculo';
import { estiloMapa } from './MapaRuta.tsx';
import { colorZona, usePorTienda } from './Tiendas.tsx';

/* Mapa de las tiendas (pestaña «Mapa» de Tiendas). Va en su propio archivo para que MapLibre se descargue solo al abrirlo. */
export function MapaTiendas({ tema }: { tema: string }) {
  const datos = usePorTienda();
  const caja = useRef<HTMLDivElement>(null), mapa = useRef<MapaML | null>(null);
  const fc = () => {
    const max = Math.max(1, ...datos.map(x => x.v));
    return { type: 'FeatureCollection' as const, features: datos.map(x => ({ type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: [x.t.lng!, x.t.lat!] },
      properties: { nombre: x.t.corto, r: 7 + 16 * Math.sqrt(x.v / max), col: x.t.zona === 'Almacén' ? '#64748B' : !x.t.activa ? '#9b8f95' : x.q >= 5 ? '#E8023B' : x.q > 0 ? '#F59E0B' : '#16A34A',
        txt: `${x.t.corto}: ${fmt(x.v)} vendidas · ${fmt(x.e)} en stock · ${x.q} modelos en quiebre` } })) };
  };
  const capas = (m: MapaML) => {
    const osc = document.documentElement.dataset.theme !== 'baldera';
    m.addSource('t', { type: 'geojson', data: fc() });
    m.addLayer({ id: 't', type: 'circle', source: 't', paint: { 'circle-color': ['get', 'col'], 'circle-radius': ['get', 'r'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2, 'circle-opacity': .9 } });
    m.addLayer({ id: 'n', type: 'symbol', source: 't', minzoom: 8.5, layout: { 'text-field': ['get', 'nombre'], 'text-font': ['Noto Sans Regular'], 'text-size': 11, 'text-offset': [0, 1.6], 'text-anchor': 'top' },
      paint: { 'text-color': osc ? '#FFFFFF' : '#111113', 'text-halo-color': osc ? '#1C1C20' : '#fff', 'text-halo-width': 1.4 } });
  };
  useEffect(() => {
    if (!caja.current) return;
    const m = new MapaML({ container: caja.current, style: estiloMapa(), center: [-70.3, 19.0], zoom: 7.3, attributionControl: { compact: true } });
    mapa.current = m; m.addControl(new NavigationControl({ showCompass: false }), 'top-right');
    const pop = new Popup({ closeButton: false, closeOnClick: false, offset: 10 });
    m.on('load', () => {
      capas(m);
      const b = datos.reduce((bb, x) => bb.extend([x.t.lng!, x.t.lat!]), new LngLatBounds([datos[0].t.lng!, datos[0].t.lat!], [datos[0].t.lng!, datos[0].t.lat!]));
      m.fitBounds(b, { padding: 60, duration: 0 });
    });
    m.on('mouseenter', 't', e => { m.getCanvas().style.cursor = 'pointer'; const f = e.features![0]; pop.setLngLat((f.geometry as unknown as { coordinates: [number, number] }).coordinates).setText(String(f.properties.txt)).addTo(m); });
    m.on('mouseleave', 't', () => { m.getCanvas().style.cursor = ''; pop.remove(); });
    return () => { m.remove(); mapa.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { const m = mapa.current; if (!m || !m.isStyleLoaded()) return; m.setStyle(estiloMapa()); m.once('style.load', () => capas(m)); }, [tema]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { const s = mapa.current?.getSource('t') as GeoJSONSource | undefined; s?.setData(fc()); }, [datos]);

  return (
    <div className="grid gap-4" style={{ gridTemplateColumns: 'minmax(0,3fr) minmax(0,2fr)' }}>
      <div className="rounded-box border border-base-300 overflow-hidden relative h-[620px]">
        <div ref={caja} style={{ position: 'absolute', inset: 0 }} />
        <div className="absolute left-3 bottom-8 bg-base-100/90 backdrop-blur rounded-field px-3 py-2 text-xs border border-base-300">
          Tamaño = ventas · <span style={{ color: '#E8023B' }}>●</span> 5+ modelos en quiebre · <span style={{ color: '#F59E0B' }}>●</span> 1 a 4 · <span style={{ color: '#16A34A' }}>●</span> ninguno</div>
      </div>
      <div className="rounded-box bg-base-100 border border-base-300 p-4 overflow-auto fino h-[620px]">
        <table className="table table-sm">
          <thead><tr><th>Tienda</th><th className="text-right">V</th><th className="text-right">S</th><th className="text-right">Quiebres</th><th className="text-right">Parados</th></tr></thead>
          <tbody>{datos.slice().sort((a, b) => b.v - a.v).map(x => (
            <tr key={x.t.id}><td><span className="inline-block w-2 h-2 rounded-full mr-2" style={{ background: colorZona(x.t) }} />{x.t.corto}{!x.t.activa && <span className="text-[10px] opacity-60"> (inactiva)</span>}</td>
              <td className="text-right num">{fmt(x.v)}</td><td className="text-right num">{fmt(x.e)}</td>
              <td className="text-right">{x.q ? <span className="badge badge-error badge-sm">{x.q}</span> : '0'}</td><td className="text-right num">{x.par}</td></tr>))}</tbody>
        </table>
      </div>
    </div>
  );
}
