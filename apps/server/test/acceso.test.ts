/* Una dirección escrita con códigos («/%61pi/…» en vez de «/api/…») no puede saltarse el inicio de sesión. */
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { abrir, type Db } from '../src/db.ts';
import { registrarAuth } from '../src/auth.ts';

let db: Db, app: FastifyInstance;
beforeAll(async () => {
  db = await abrir({ dir: 'memory://' });
  app = Fastify(); registrarAuth(app, db);
  app.get('/api/precios', async () => ({ ok: true }));
  app.put('/api/pedidos/actual', async () => ({ ok: true }));
  await app.ready();
}, 60_000);
afterAll(async () => { await app?.close(); await db?.cerrar(); });

it('una dirección codificada también pide iniciar sesión', async () => {
  const pedir = (method: 'GET' | 'PUT', url: string, cookie = '') => app.inject({ method, url, headers: { host: 'localhost:5180', 'x-asistente': '1', cookie }, payload: method === 'PUT' ? {} : undefined });
  expect((await pedir('GET', '/api/precios')).statusCode).toBe(200);   // sin usuarios la app está abierta
  const r = await app.inject({ method: 'POST', url: '/api/primer-usuario', headers: { host: 'localhost:5180' }, payload: { usuario: 'prueba', nombre: 'Prueba', clave: 'Prueba2026abc' } });
  const cookie = String(r.headers['set-cookie']).split(';')[0];
  for (const url of ['/api/precios', '/api/precios?x=1', '/%61pi/precios', '/api/%70recios', '/%61%70%69/usuarios']) expect((await pedir('GET', url)).statusCode, url).toBe(401);
  expect((await pedir('PUT', '/%61pi/pedidos/actual')).statusCode).toBe(401);
  expect([(await pedir('GET', '/api/precios', cookie)).statusCode, (await pedir('GET', '/api/sesion')).statusCode]).toEqual([200, 200]);
});
