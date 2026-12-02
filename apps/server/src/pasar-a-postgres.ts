/* Pasa los datos de la base de prueba (PGlite, app\data\pglite) a PostgreSQL (DATABASE_URL de app\.env).
   Uso (con la app APAGADA):  npm run pasar-a-postgres
   Antes: crea la base con db\crear-base.sql y pon DATABASE_URL en app\.env. Lo que haya en PostgreSQL se reemplaza. */
import './entorno.ts';
import { abrir } from './db.ts';
import { copiarBase } from './copiar-base.ts';

const url = process.env.DATABASE_URL;
if (!url) { console.error('Falta DATABASE_URL en app\\.env. Mira el README («Pasar a PostgreSQL»).'); process.exit(1); }
console.log('Abriendo la base de prueba (PGlite)… si dice que está en uso, apaga la app primero.');
const origen = await abrir({ dir: process.env.PGLITE_DIR });
console.log('Abriendo PostgreSQL y preparando las tablas…');
const destino = await abrir({ url });
try {
  const r = await copiarBase(origen, destino, m => console.log('  ' + m));
  const total = r.tablas.reduce((a, t) => a + t.filas, 0);
  console.log(`Listo: ${total.toLocaleString('es-DO')} filas en ${r.tablas.length} tablas (${r.segundos} s). La base de prueba queda igual, como respaldo.`);
  console.log('Arranca la app: ahora usa PostgreSQL.');
} finally { await origen.cerrar(); await destino.cerrar(); }
