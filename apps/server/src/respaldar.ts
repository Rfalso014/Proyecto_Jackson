/* Respaldo de la base con la app APAGADA (el panel lo hace antes de actualizar):
     node --import tsx apps\server\src\respaldar.ts [motivo]
   Usa lo mismo que «Respaldar ahora» (PGlite: copia comprimida; PostgreSQL: pg_dump) y lo anota en el Registro. */
import './entorno.ts';
import { conectar } from './db.ts';
import { respaldarAhora } from './respaldos.ts';

const motivo = process.argv[2] || 'manual';
const db = await conectar();
try {
  const r = await respaldarAhora(db);
  await db.q('insert into eventos (tipo, detalle) values ($1,$2)', ['respaldo', JSON.stringify({ ...r, motivo })]);
  console.log(`Respaldo guardado: ${r.archivo} (${(r.bytes / 1024 / 1024).toFixed(1)} MB)`);
} finally { await db.cerrar(); }
