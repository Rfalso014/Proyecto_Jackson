/* Crea en PostgreSQL el usuario «asistente» y la base «asistente_compras» (no toca ninguna otra base) y deja
   DATABASE_URL en app\.env. Lo usa el instalador; también se puede correr a mano:
     node --import tsx apps\server\src\crear-base.ts [--puerto 5432]
   La contraseña del administrador («postgres») llega por la variable ASISTENTE_PG_ADMIN (nunca por la línea de
   órdenes) y no se guarda. La del usuario «asistente» se genera al azar y queda solo en app\.env. */
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const ENV = join(dirname(fileURLToPath(import.meta.url)), '../../../.env');
const USUARIO = 'asistente', BASE = 'asistente_compras';
const arg = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
const puerto = Number(arg('--puerto') || 5432), host = arg('--host') || '127.0.0.1';
const claveAdmin = process.env.ASISTENTE_PG_ADMIN;
if (!claveAdmin) { console.error('Falta la contraseña del administrador (ASISTENTE_PG_ADMIN).'); process.exit(1); }

const ident = (s: string) => '"' + s.replace(/"/g, '""') + '"';
const literal = (s: string) => "'" + s.replace(/'/g, "''") + "'";

const admin = new pg.Client({ host, port: puerto, user: 'postgres', password: claveAdmin, database: 'postgres' });
try { await admin.connect(); }
catch (e) { console.error(`No se pudo entrar a PostgreSQL (${host}:${puerto}) como «postgres»: ${(e as Error).message}. No se cambió nada.`); process.exit(2); }
const clave = randomBytes(24).toString('base64url');
try {
  const [{ server_version: v }] = (await admin.query('show server_version')).rows;
  console.log(`Conectado a PostgreSQL ${v}.`);
  const dueno = (await admin.query('select pg_get_userbyid(datdba) as d from pg_database where datname = $1', [BASE])).rows[0]?.d as string | undefined;
  if (dueno && dueno !== USUARIO) { console.error(`Ya hay una base «${BASE}» de otro usuario (${dueno}). No se tocó nada.`); process.exit(1); }
  const rol = (await admin.query('select 1 from pg_roles where rolname = $1', [USUARIO])).rows.length > 0;
  await admin.query(`${rol ? 'alter' : 'create'} role ${ident(USUARIO)} with login password ${literal(clave)}`);
  if (!dueno) await admin.query(`create database ${ident(BASE)} owner ${ident(USUARIO)} encoding 'UTF8' template template0`);
  console.log(`Usuario «${USUARIO}» y base «${BASE}» listos.`);
} finally { await admin.end(); }

const url = `postgres://${USUARIO}:${encodeURIComponent(clave)}@${host}:${puerto}/${BASE}`;
const prueba = new pg.Client({ connectionString: url });
await prueba.connect(); await prueba.query('select 1'); await prueba.end();
console.log('Comprobado: la app puede entrar con su usuario.');

// .env: se reemplaza solo DATABASE_URL; lo demás que tenga se queda
const lineas = existsSync(ENV) ? readFileSync(ENV, 'utf-8').split(/\r?\n/).filter(l => !/^\s*DATABASE_URL\s*=/.test(l)) : [];
while (lineas.length && !lineas[lineas.length - 1].trim()) lineas.pop();
writeFileSync(ENV, [`DATABASE_URL=${url}`, ...lineas].join('\r\n') + '\r\n', 'utf-8');
console.log('Conexión guardada en .env.');
