/* Envío automático de la Ruta a Luis: con la API de Luis simulada (sin red) y una base PGlite en memoria (no toca app/data). */
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { abrir, type Db } from '../src/db.ts';
import * as D from '../src/datos.ts';
import { registrarLuis } from '../src/luis.ts';

const URL_LUIS = 'http://127.0.0.1:8002/api/v1';
type Llamada = { metodo: string; url: string; cuerpo: unknown };
let db: Db, app: FastifyInstance, llamadas: Llamada[], hechos: unknown[], caido: boolean;
const json = (status: number, cuerpo: unknown) => new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json' } });
const falsoFetch = (async (url: string, init: RequestInit) => {
  const l = { metodo: String(init.method), url: String(url).replace(URL_LUIS, ''), cuerpo: init.body ? JSON.parse(String(init.body)) : null };
  llamadas.push(l);
  if (caido) throw new TypeError('fetch failed');
  if (l.url.startsWith('/traslados')) return json(200, { traslados: hechos });
  if (l.metodo === 'PUT' && l.url === '/sugerencias') { const s = (l.cuerpo as { sugerencias: { cantidad: number }[] }).sugerencias;
    return json(200, { recibidas: s.length, equipos: s.reduce((a, x) => a + x.cantidad, 0), cambiaron: true }); }
  return json(200, { ok: true });
}) as unknown as typeof fetch;

const envios = () => llamadas.filter(l => l.metodo === 'PUT' && l.url === '/sugerencias');
const enviado = () => (envios().at(-1)?.cuerpo as { sugerencias: { codigo: string; desde: string; hacia: string; cantidad: number }[] }).sugerencias;
const esperar = (ms = 250) => new Promise(r => setTimeout(r, ms));
/** Un cambio cualquiera en la web (como aceptar en «Mover»): basta con un pedido que no sea GET. */
const cambio = () => app.inject({ method: 'POST', url: '/api/cambio' });
let T: { id: number; erp: string }[];

beforeAll(async () => {
  process.env.LUIS_API_URL = URL_LUIS;
  delete process.env.LUIS_API_LLAVE;
  db = await abrir({ dir: 'memory://' });
  await D.sembrar(db);
  T = (await D.tiendas(db)).filter(t => t.activa && !t.especial);
  app = Fastify();
  app.post('/api/cambio', async () => ({ ok: true }));
  registrarLuis(app, db, { fetch: falsoFetch, ms: 200, auto: { esperaMs: 60, revisionMs: 60_000 } });
  await app.ready();
  await esperar(150);   // el primer repaso al arrancar (sin nada que mandar)
}, 60_000);
afterAll(async () => { await app?.close(); await db?.cerrar(); delete process.env.LUIS_API_URL; });
beforeEach(() => { llamadas = []; hechos = []; caido = false; });

describe('envío automático de la Ruta a Luis', () => {
  it('al arrancar sin nada aceptado no le borra nada a Luis', () => {
    expect(envios()).toHaveLength(0);
  });

  it('después de un cambio se manda sola, juntando varios cambios en un envío', async () => {
    await D.guardarAceptado(db, { modulo: 'ep', codigo: 'EP900', de: T[0].id, a: T[1].id, cantidad: 2, modelo: 'Blu C9 Gris' });
    await cambio();
    await D.guardarAceptado(db, { modulo: 'acc', codigo: 'GAR152', de: T[1].id, a: T[2].id, cantidad: 4 });
    await cambio();
    await esperar();
    expect(envios()).toHaveLength(1);
    expect(enviado().map(s => [s.codigo, s.desde, s.hacia, s.cantidad]).sort()).toEqual([['EP900', T[0].erp, T[1].erp, 2], ['GAR152', T[1].erp, T[2].erp, 4]]);
    const e = await app.inject({ method: 'GET', url: '/api/luis/estado' });
    expect(e.json()).toMatchObject({ auto: { activo: true, error: null }, ultimoEnvio: { ok: true, filas: 2, automatico: true } });
  });

  it('si la lista no cambió, no se vuelve a mandar (Luis no recibe avisos repetidos)', async () => {
    await cambio();
    await esperar();
    expect(envios()).toHaveLength(0);
  });

  it('lo que Luis ya marcó hecho se quita de lo aceptado y no se revive', async () => {
    hechos = [{ id: 'j:1', estado: 'hecho', origen: 'jackson', codigo: 'EP900', desde: T[0].erp, hacia: T[1].erp, cantidad: 2, hecho_por: 'luis', quien_hecho: 'Luis', actualizado: new Date().toISOString() }];
    await cambio();
    await esperar();
    expect(enviado().map(s => s.codigo)).toEqual(['GAR152']);
    expect((await D.aceptados(db)).map(x => x.codigo)).toEqual(['GAR152']);
  });

  it('si Luis no responde, no rompe nada y lo dice; cuando cambia otra cosa se vuelve a intentar', async () => {
    caido = true;
    await D.guardarAceptado(db, { modulo: 'ep', codigo: 'EP901', de: T[2].id, a: T[0].id, cantidad: 1 });
    await cambio();
    await esperar();
    const e = await app.inject({ method: 'GET', url: '/api/luis/estado' });
    expect(e.statusCode).toBe(200);
    expect(e.json().auto.error).toMatch(/Sin conexión con Luis/);
    caido = false;
    await D.guardarAceptado(db, { modulo: 'ep', codigo: 'EP901', de: T[2].id, a: T[0].id, cantidad: 3 });
    await cambio();
    await esperar();
    expect(enviado().find(s => s.codigo === 'EP901')?.cantidad).toBe(3);
  });

  it('si Jackson quita todo, a Luis le llega la lista vacía (antes ya le había mandado algo)', async () => {
    for (const x of await D.aceptados(db)) await D.guardarAceptado(db, { ...x, cantidad: null });
    await cambio();
    await esperar();
    expect(enviado()).toEqual([]);
  });

  it('las consultas (GET) y lo que va directo a Luis no disparan envíos', async () => {
    await D.guardarAceptado(db, { modulo: 'ep', codigo: 'EP902', de: T[0].id, a: T[2].id, cantidad: 1 });
    await app.inject({ method: 'GET', url: '/api/luis/estado' });
    await esperar();
    expect(envios()).toHaveLength(0);
  });
});
