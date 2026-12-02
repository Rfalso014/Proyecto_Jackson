/* Calcula las rutas que falten entre tiendas con coordenadas (por ejemplo, al agregar una tienda nueva).
   Usa OSRM sobre OpenStreetMap. Solo se envían coordenadas de las tiendas. Se ejecuta a mano: npm run rutas
   Variable OSRM_URL para usar un servidor OSRM propio (por defecto el servidor público de prueba). */
import './entorno.ts';
import { conectar } from './db.ts';
import { sembrar, tiendas } from './datos.ts';

const OSRM = process.env.OSRM_URL || 'https://router.project-osrm.org';
const espera = (ms: number) => new Promise(r => setTimeout(r, ms));

const propio = !!process.env.OSRM_URL;   // con servidor propio no hace falta esperar entre consultas
const db = await conectar();
await sembrar(db);
if (process.argv.includes('--todas')) { await db.q('delete from rutas'); console.log('Recalculando todas las rutas.'); }
const T = (await tiendas(db)).filter(t => t.lat != null && t.lng != null);
const hay = new Set((await db.q<{ a: number; b: number }>('select a, b from rutas')).map(r => `${r.a}-${r.b}`));
const faltan: [number, number][] = [];
for (const a of T) for (const b of T) if (a.id !== b.id && !hay.has(`${a.id}-${b.id}`)) faltan.push([a.id, b.id]);
console.log(`Faltan ${faltan.length} rutas.`);
const porId = new Map(T.map(t => [t.id, t]));
for (const [a, b] of faltan) {
  const A = porId.get(a)!, B = porId.get(b)!;
  // misma ubicación (almacén / call center)
  if (A.lat === B.lat && A.lng === B.lng) { await db.q('insert into rutas (a,b,seg,m,geo,fuente) values ($1,$2,0,0,$3,$4) on conflict do nothing', [a, b, JSON.stringify([[A.lng, A.lat]]), 'misma ubicación']); continue; }
  const url = `${OSRM}/route/v1/driving/${A.lng},${A.lat};${B.lng},${B.lat}?overview=simplified&geometries=geojson`;
  for (let intento = 0; intento < 4; intento++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'asistente-compras/1.0' } });
      const j = await r.json() as { code: string; routes: { duration: number; distance: number; geometry: { coordinates: [number, number][] } }[] };
      if (j.code !== 'Ok') throw new Error(j.code);
      const ru = j.routes[0];
      await db.q('insert into rutas (a,b,seg,m,geo,fuente) values ($1,$2,$3,$4,$5,$6) on conflict do nothing',
        [a, b, Math.round(ru.duration), Math.round(ru.distance), JSON.stringify(ru.geometry.coordinates.map(([x, y]) => [+x.toFixed(5), +y.toFixed(5)])), 'OSRM ' + new Date().toISOString().slice(0, 10)]);
      console.log(`${A.corto} → ${B.corto}: ${Math.round(ru.duration / 60)} min, ${(ru.distance / 1000).toFixed(1)} km`);
      break;
    } catch (e) { console.warn('reintento', A.corto, B.corto, (e as Error).message); await espera(2000 * (intento + 1)); }
  }
  if (!propio) await espera(1100);
}
await db.cerrar();
