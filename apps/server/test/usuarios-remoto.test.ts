/* Login, registro del primer usuario, usuarios y la grabación a distancia (/grabar-remoto) con un bot falso.
   Base PGlite en memoria: no toca app/data, ni el bot real, ni la red. */
import Fastify, { type FastifyInstance, type InjectOptions } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { abrir, type Db } from '../src/db.ts';
import * as D from '../src/datos.ts';
import { registrarAuth } from '../src/auth.ts';
import { problemaUrl, registrarRemoto } from '../src/remoto.ts';

let db: Db, app: FastifyInstance;
const llamadas: [string, string, unknown][] = [];
const bot = { ocupado: false, cuadros: 0 };
async function llamar(metodo: string, ruta: string, cuerpo?: unknown): Promise<[number, unknown]> {
  llamadas.push([metodo, ruta, cuerpo]);
  if (ruta === '/estado') return [200, { reportes: [{ id: 7, nombre: 'Ventas EP', tipo: 'ventas', modulo: 'ep', url: 'https://erp.test/a', flujo: { secreto: 'no sale' } }], ocupado: bot.ocupado, tipos: {}, modulos: {} }];
  if (ruta === '/progreso') return [200, { ocupado: bot.ocupado }];
  if (ruta === '/grabar') { bot.ocupado = true; return [200, { reporte_id: 8 }]; }
  if (ruta === '/remoto/estado') return [200, { ocupado: bot.ocupado, modo: 'grabando', es_remoto: true, pasos: [], remoto: { pestanas: [] } }];
  if (ruta.startsWith('/remoto/cuadro')) { bot.cuadros++; return [200, bot.cuadros === 1 ? { n: 1, img: '/9j/AA==', ancho: 1366, alto: 850 } : { n: 1, terminada: true }]; }
  if (ruta === '/remoto/acciones' || ruta === '/terminar') return [200, { ok: true }];
  return [404, { error: 'No existe' }];
}

beforeAll(async () => {
  db = await abrir({ dir: 'memory://' }); await D.sembrar(db);
  app = Fastify();
  app.setErrorHandler((e: Error & { statusCode?: number }, _req, rep) => rep.code(e.statusCode ?? 500).send({ error: e.message }));   // como index.ts
  const auth = registrarAuth(app, db);
  registrarRemoto(app, auth, { llamar, puertoApp: 5180, puertoBot: 5186 });
  await app.ready();
}, 60_000);
afterAll(async () => { await app?.close(); await db?.cerrar(); });

const H = { 'x-asistente': '1', host: 'localhost:5180' };
const pedir = (o: InjectOptions & { cookie?: string }) =>
  app.inject({ ...o, headers: { ...H, ...(o.cookie ? { cookie: o.cookie } : {}), ...(o.headers ?? {}) } });
const cookieDe = (r: { headers: Record<string, unknown> }) => String(r.headers['set-cookie'] ?? '').split(';')[0];
async function entrar(usuario: string, clave: string) {
  const r = await pedir({ method: 'POST', url: '/api/login', payload: { usuario, clave } });
  expect(r.statusCode).toBe(200);
  return cookieDe(r);
}
const RUTAS: [string, string][] = [['GET', '/grabar-remoto'], ['GET', '/api/bot/remoto/reportes'], ['GET', '/api/bot/remoto/estado'], ['GET', '/api/bot/remoto/imagen'],
  ['POST', '/api/bot/remoto/empezar'], ['POST', '/api/bot/remoto/acciones'], ['POST', '/api/bot/remoto/terminar'], ['POST', '/api/bot/remoto/cancelar']];
let comprador = '', almacen = '', otra = '';

describe('sin usuarios', () => {
  it('la app está abierta pero grabar desde otra PC está apagado', async () => {
    expect((await pedir({ method: 'GET', url: '/api/sesion' })).json()).toEqual({ requiereLogin: false, usuario: null });
    for (const [method, url] of RUTAS) {
      const r = await pedir({ method: method as 'GET', url, payload: method === 'POST' ? {} : undefined });
      expect(r.statusCode, url).toBe(403);
    }
    expect(llamadas.some(([, r]) => r === '/grabar')).toBe(false);
  });

  it('el primer usuario se crea desde la web, queda comprador y con la sesión abierta', async () => {
    expect((await pedir({ method: 'POST', url: '/api/primer-usuario', payload: { usuario: 'Con espacio', nombre: 'X', clave: 'abc' } })).statusCode).toBe(400);
    expect((await pedir({ method: 'POST', url: '/api/primer-usuario', payload: { usuario: 'jackson', nombre: 'Jackson', clave: 'corta1' } })).json().error).toMatch(/10 caracteres/);
    const r = await pedir({ method: 'POST', url: '/api/primer-usuario', payload: { usuario: 'Jackson', nombre: 'Jackson Pérez', clave: 'Compras2026segura' } });
    expect(r.statusCode).toBe(200);
    comprador = cookieDe(r);
    expect(String(r.headers['set-cookie'])).toMatch(/HttpOnly; SameSite=Strict/);
    expect(String(r.headers['set-cookie'])).not.toMatch(/Secure/);           // por http no se pone Secure (si no, no llegaría)
    const s = (await pedir({ method: 'GET', url: '/api/sesion', cookie: comprador })).json();
    expect(s).toMatchObject({ requiereLogin: true, usuario: { usuario: 'jackson', rol: 'comprador' } });
    const h = await db.q<{ hash: string }>(`select hash from usuarios where usuario = 'jackson'`);
    expect(h[0].hash).toMatch(/^scrypt\$/);
  });

  it('después ya no se puede «registrar» a nadie más por ahí', async () => {
    const r = await pedir({ method: 'POST', url: '/api/primer-usuario', payload: { usuario: 'intruso', nombre: 'Intruso', clave: 'Intruso2026abc' } });
    expect(r.statusCode).toBe(409);
    expect(await db.q(`select 1 from usuarios where usuario = 'intruso'`)).toHaveLength(0);
  });
});

describe('usuarios', () => {
  it('el comprador crea usuarios; almacén no puede ni verlos', async () => {
    for (const [usuario, rol, clave] of [['bodega', 'almacen', 'Bodega2026abc'], ['maria', 'comprador', 'Maria2026abcd']]) {
      expect((await pedir({ method: 'POST', url: '/api/usuarios', cookie: comprador, payload: { usuario, nombre: usuario, rol, clave } })).statusCode).toBe(200);
    }
    expect((await pedir({ method: 'POST', url: '/api/usuarios', cookie: comprador, payload: { usuario: 'bodega', nombre: 'Otra bodega', rol: 'almacen', clave: 'Bodega2026abc' } })).statusCode).toBe(409);
    almacen = await entrar('bodega', 'Bodega2026abc');
    otra = await entrar('maria', 'Maria2026abcd');
    expect((await pedir({ method: 'GET', url: '/api/usuarios', cookie: almacen })).statusCode).toBe(403);
    expect((await pedir({ method: 'POST', url: '/api/usuarios', cookie: almacen, payload: {} })).statusCode).toBe(403);
    expect((await pedir({ method: 'GET', url: '/api/usuarios', cookie: '' })).statusCode).toBe(401);
    const lista = (await pedir({ method: 'GET', url: '/api/usuarios', cookie: comprador })).json() as { usuario: string; hash?: string }[];
    expect(lista.map(u => u.usuario).sort()).toEqual(['bodega', 'jackson', 'maria']);
    expect(lista.every(u => u.hash === undefined)).toBe(true);
  });

  it('siempre queda un comprador activo', async () => {
    const [m] = await db.q<{ id: number }>(`select id from usuarios where usuario = 'maria'`);
    const [j] = await db.q<{ id: number }>(`select id from usuarios where usuario = 'jackson'`);
    expect((await pedir({ method: 'PUT', url: `/api/usuarios/${m.id}`, cookie: comprador, payload: { activo: false } })).statusCode).toBe(200);
    expect((await pedir({ method: 'PUT', url: `/api/usuarios/${j.id}`, cookie: comprador, payload: { rol: 'almacen' } })).statusCode).toBe(409);
    expect((await pedir({ method: 'PUT', url: `/api/usuarios/${m.id}`, cookie: comprador, payload: { activo: true } })).statusCode).toBe(200);
    otra = await entrar('maria', 'Maria2026abcd');               // al desactivarla se cerraron sus sesiones
  });

  it('cambiar la contraseña propia pide la actual (también almacén)', async () => {
    expect((await pedir({ method: 'POST', url: '/api/mi-clave', cookie: almacen, payload: { actual: 'mala', nueva: 'Nueva2026abcd' } })).statusCode).toBe(400);
    expect((await pedir({ method: 'POST', url: '/api/mi-clave', cookie: almacen, payload: { actual: 'Bodega2026abc', nueva: 'Nueva2026abcd' } })).statusCode).toBe(200);
    expect((await pedir({ method: 'POST', url: '/api/login', payload: { usuario: 'bodega', clave: 'Bodega2026abc' } })).statusCode).toBe(401);
    almacen = await entrar('bodega', 'Nueva2026abcd');
  });

  it('por HTTPS la cookie lleva Secure', async () => {
    const r = await pedir({ method: 'POST', url: '/api/login', payload: { usuario: 'maria', clave: 'Maria2026abcd' }, headers: { 'x-forwarded-proto': 'https' } });
    expect(String(r.headers['set-cookie'])).toMatch(/; Secure$/);
  });
});

describe('grabar desde otra PC: permisos', () => {
  it('sin sesión 401 y «almacén» 403 en todas las rutas, también en los GET', async () => {
    for (const [method, url] of RUTAS) {
      const p = method === 'POST' ? { url: 'https://erp.test/', acciones: [] } : undefined;
      expect((await pedir({ method: method as 'GET', url, payload: p })).statusCode, url).toBe(401);
      expect((await pedir({ method: method as 'GET', url, payload: p, cookie: almacen })).statusCode, url).toBe(403);
    }
  });

  it('solo por HTTPS o en la propia PC: no se fía de la IP', async () => {
    const ok = { method: 'GET' as const, url: '/api/bot/remoto/reportes', cookie: comprador };
    expect((await pedir(ok)).statusCode).toBe(200);
    // desde la red por http
    expect((await pedir({ ...ok, remoteAddress: '10.0.0.50', headers: { host: '10.0.0.138:5180' } })).json().error).toMatch(/HTTPS/);
    // Tailscale Serve llega desde 127.0.0.1: sin https, no; con https, sí
    const ts = { host: 'pc.tailnet.ts.net', 'x-forwarded-for': '100.64.0.9', 'tailscale-user-login': 'x@y' };
    expect((await pedir({ ...ok, headers: ts })).statusCode).toBe(403);
    expect((await pedir({ ...ok, headers: { ...ts, 'x-forwarded-proto': 'https' } })).statusCode).toBe(200);
    // alguien de la red no puede decir que es https
    expect((await pedir({ ...ok, remoteAddress: '10.0.0.50', headers: { host: '10.0.0.138:5180', 'x-forwarded-proto': 'https' } })).statusCode).toBe(403);
    // «localhost» pero pasando por un proxy
    expect((await pedir({ ...ok, headers: { 'x-forwarded-for': '10.0.0.50' } })).statusCode).toBe(403);
    // otro sitio
    expect((await pedir({ ...ok, headers: { origin: 'http://malo.test' } })).statusCode).toBe(403);
  });

  it('la lista de reportes no lleva los pasos ni nada más', async () => {
    const r = (await pedir({ method: 'GET', url: '/api/bot/remoto/reportes', cookie: comprador })).json();
    expect(r.reportes).toEqual([{ id: 7, nombre: 'Ventas EP', tipo: 'ventas', modulo: 'ep', url: 'https://erp.test/a' }]);
  });

  it('la página exige lo mismo y lleva CSP', async () => {
    const r = await pedir({ method: 'GET', url: '/grabar-remoto', cookie: comprador });
    expect(r.statusCode).toBe(200);
    expect(r.body).toContain('id="pantalla"');
    expect(String(r.headers['content-security-policy'])).toMatch(/script-src 'nonce-/);
    const a = await pedir({ method: 'GET', url: '/grabar-remoto', cookie: almacen });
    expect(a.statusCode).toBe(403);
    expect(a.body).not.toContain('id="pantalla"');
  });
});

describe('grabar desde otra PC: una sola grabación, de quien la empezó', () => {
  it('no deja abrir esta app ni el bot, ni direcciones raras', async () => {
    const o = { puertoApp: 5180, puertoBot: 5186, hostPeticion: 'localhost:5180' };
    expect(problemaUrl('https://erp.baldera.test/login', o)).toBeNull();
    expect(problemaUrl('http://127.0.0.1:8097/login', o)).toBeNull();          // un ERP en esta PC, en otro puerto
    expect(problemaUrl('http://localhost:5180/', o)).toMatch(/esta misma app/);
    expect(problemaUrl('http://127.0.0.1:5186/estado', o)).toMatch(/esta misma app o el bot/);
    expect(problemaUrl('http://[::1]:5181/', o)).toMatch(/esta misma app/);
    expect(problemaUrl('https://pc.tailnet.ts.net/', { ...o, hostPeticion: 'pc.tailnet.ts.net' })).toMatch(/esta misma app/);
    expect(problemaUrl('file:///c:/windows', o)).toMatch(/http o https/);
    expect(problemaUrl('javascript:alert(1)', o)).toMatch(/http o https/);
    expect(problemaUrl('https://u:p@erp.test/', o)).toMatch(/usuario ni contraseña/);
    expect(problemaUrl('no es url', o)).toMatch(/dirección completa/);
  });

  it('empieza, la ve solo quien la empezó y la imagen llega por SSE', async () => {
    const r = await pedir({ method: 'POST', url: '/api/bot/remoto/empezar', cookie: comprador, payload: { url: 'https://erp.test/a', id: 7, tipo: 'ventas', modulo: 'ep' } });
    expect(r.statusCode).toBe(200);
    expect(llamadas.find(([, ruta]) => ruta === '/grabar')?.[2]).toMatchObject({ url: 'https://erp.test/a', remoto: true, id: 7 });
    expect((await pedir({ method: 'GET', url: '/api/bot/remoto/estado', cookie: comprador })).json().mia).toBe(true);
    for (const [method, url] of RUTAS.slice(2)) {
      const res = await pedir({ method: method as 'GET', url, cookie: otra, payload: method === 'POST' ? { url: 'https://erp.test/', acciones: [] } : undefined });
      expect(res.statusCode, url).toBe(url.endsWith('empezar') ? 409 : 403);
    }
    const img = await pedir({ method: 'GET', url: '/api/bot/remoto/imagen', cookie: comprador });
    expect(img.headers['content-type']).toMatch(/text\/event-stream/);
    expect(img.body).toContain('event: cuadro');
    expect(img.body).toContain('"img":"/9j/AA=="');
    expect(img.body).toContain('event: fin');
  });

  it('las acciones pasan al bot tal cual; demasiadas, no', async () => {
    const a = [{ tipo: 'abajo', x: 10, y: 20, boton: 'izquierdo', n: 1 }];
    expect((await pedir({ method: 'POST', url: '/api/bot/remoto/acciones', cookie: comprador, payload: { acciones: a } })).statusCode).toBe(200);
    expect(llamadas.at(-1)).toEqual(['POST', '/remoto/acciones', { acciones: a }]);
    expect((await pedir({ method: 'POST', url: '/api/bot/remoto/acciones', cookie: comprador, payload: { acciones: Array(201).fill(a[0]) } })).statusCode).toBe(400);
  });

  it('terminar y cancelar; al acabar, otra persona ya puede empezar', async () => {
    expect((await pedir({ method: 'POST', url: '/api/bot/remoto/cancelar', cookie: comprador, payload: {} })).statusCode).toBe(200);
    expect(llamadas.at(-1)).toEqual(['POST', '/terminar', { guardar: false }]);
    expect((await pedir({ method: 'POST', url: '/api/bot/remoto/terminar', cookie: comprador, payload: {} })).statusCode).toBe(200);
    expect(llamadas.at(-1)).toEqual(['POST', '/terminar', { guardar: true }]);
    bot.ocupado = false;
    expect((await pedir({ method: 'GET', url: '/api/bot/remoto/estado', cookie: otra })).json()).toEqual({ mia: false });
  });
});
