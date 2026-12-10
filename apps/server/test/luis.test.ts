/* Cliente de la API de Luis con la API simulada: sin red y con una base PGlite en memoria (no toca app/data). */
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { abrir, type Db } from '../src/db.ts';
import { destinoLuis, olvidarConexionDeAjustes, olvidarLlaveMala, olvidarSoloEnlace, registrarLuis } from '../src/luis.ts';
import { networkInterfaces } from 'node:os';

const LLAVE = 'llave-de-prueba-que-nunca-debe-salir-1234567890';
const URL_LUIS = 'http://luis.test:8002/api/v1';

type Llamada = { url: string; init: RequestInit };
let db: Db, app: FastifyInstance, llamadas: Llamada[], responder: (l: Llamada) => Response | Promise<Response>;
const json = (status: number, cuerpo: unknown) => new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json' } });
const falsoFetch = (async (url: string, init: RequestInit) => { const l = { url: String(url), init }; llamadas.push(l); return responder(l); }) as unknown as typeof fetch;

beforeAll(async () => {
  db = await abrir({ dir: 'memory://' });
  app = Fastify();
  registrarLuis(app, db, { fetch: falsoFetch, ms: 200, auto: false });
  await app.ready();
}, 60_000);
afterAll(async () => { await app?.close(); await db?.cerrar(); });
beforeEach(() => { olvidarLlaveMala(); olvidarSoloEnlace(); process.env.LUIS_API_URL = URL_LUIS; process.env.LUIS_API_LLAVE = LLAVE; llamadas = []; responder = () => json(200, {}); });
afterEach(() => { delete process.env.LUIS_API_URL; delete process.env.LUIS_API_LLAVE; });

const pedir = (method: 'GET' | 'PUT' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) => app.inject({ method, url, payload: payload as object });
const fila = { codigo: '7013266', desde: 'BCN GURABO', hacia: 'BCN JUMBO MOCA', cantidad: 2, modelo: 'Samsung A15 Negro', nota: 'parado' };

describe('conexión con Luis', () => {
  it('manda la llave solo a Luis y nunca la devuelve al navegador', async () => {
    responder = () => json(200, { ok: true, sistema: 'jackson', nombre: 'Jackson (compras)', permisos: ['sugerencias.enviar', 'traslados.ver'] });
    const r = await pedir('GET', '/api/luis/estado');
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ configurada: true, conectado: true, nombre: 'Jackson (compras)', direccion: URL_LUIS });
    expect(r.body).not.toContain(LLAVE);
    expect(llamadas[0].url).toBe(`${URL_LUIS}/salud`);
    expect(llamadas[0].init.headers).toMatchObject({ Authorization: `Bearer ${LLAVE}` });
    // con llave ya no va X-Sistema (CONEXION_JACKSON.md de Luis)
    expect((llamadas[0].init.headers as Record<string, string>)['X-Sistema']).toBeUndefined();
  });

  it('desde otra PC (red local): sin llave lo dice; con llave mala no la vuelve a probar en 15 min', async () => {
    process.env.LUIS_API_URL = 'http://10.0.0.158:8002/api/v1';
    delete process.env.LUIS_API_LLAVE;
    responder = () => json(401, { detail: 'hace falta la llave' });
    let r = await pedir('GET', '/api/luis/traslados');
    expect(r.statusCode).toBe(502);
    expect(r.json().error).toMatch(/no deja entrar sin llave/);

    process.env.LUIS_API_LLAVE = LLAVE;
    responder = () => json(401, { detail: 'di quién eres' });
    r = await pedir('GET', '/api/luis/traslados');
    expect(r.json().error).toMatch(/no aceptó la llave de Jackson/);
    const antes = llamadas.length;
    r = await pedir('GET', '/api/luis/avisos');
    expect(llamadas.length).toBe(antes);           // no se le pregunta a Luis: no se gasta otro intento
    expect(r.json().error).toMatch(/no se vuelve a probar/);
    expect(r.body).not.toContain(LLAVE);

    process.env.LUIS_API_LLAVE = LLAVE + '-nueva';   // otra llave sí se prueba
    responder = () => json(200, []);
    await pedir('GET', '/api/luis/traslados');
    expect(llamadas.length).toBe(antes + 1);

    responder = () => json(403, { detail: 'solo puede entrar por la red local' });
    r = await pedir('GET', '/api/luis/traslados');
    expect(r.statusCode).toBe(403);
    expect(r.json().error).toBe('Luis: solo puede entrar por la red local');

    responder = () => { throw new TypeError('fetch failed'); };
    r = await pedir('GET', '/api/luis/traslados');
    expect(r.json().error).toMatch(/red de la oficina/);
  });

  it('acepta también LUIS_API (el nombre de la guía de Luis)', async () => {
    delete process.env.LUIS_API_URL;
    process.env.LUIS_API = URL_LUIS;
    try {
      responder = () => json(200, []);
      await pedir('GET', '/api/luis/traslados');
      expect(llamadas[0].url.startsWith(`${URL_LUIS}/traslados`)).toBe(true);
    } finally { delete process.env.LUIS_API; }
  });

  it('en la PC de Luis entra sin llave: solo la dirección y «X-Sistema: jackson»', async () => {
    process.env.LUIS_API_URL = 'http://127.0.0.1:8002/api/v1';
    delete process.env.LUIS_API_LLAVE;
    responder = () => json(200, { ok: true, sistema: 'jackson', nombre: 'Jackson (compras)', permisos: ['traslados.ver'] });
    const e = await pedir('GET', '/api/luis/estado');
    expect(e.json()).toMatchObject({ configurada: true, conLlave: false, conectado: true });
    const h = llamadas[0].init.headers as Record<string, string>;
    expect(h['X-Sistema']).toBe('jackson');
    expect(h.Authorization).toBeUndefined();
    responder = () => json(401, { detail: 'Falta X-Sistema' });
    const r = await pedir('GET', '/api/luis/traslados');
    expect(r.statusCode).toBe(502);
    expect(r.json().error).toMatch(/no reconoció a la web de Jackson/);
  });

  it('la llave tampoco sale en los errores', async () => {
    for (const status of [401, 403, 422, 429, 500]) {
      responder = () => json(status, { detail: 'algo' });
      const r = await pedir('GET', '/api/luis/traslados');
      expect(r.body).not.toContain(LLAVE);
    }
    responder = () => { throw new Error(`fallo de red con ${LLAVE}`); };
    const r = await pedir('GET', '/api/luis/traslados');
    expect(r.body).not.toContain(LLAVE);
  });

  it('sin configurar no llama a nada y lo dice', async () => {
    delete process.env.LUIS_API_URL;
    const e = await pedir('GET', '/api/luis/estado');
    expect(e.json()).toMatchObject({ configurada: false, conectado: false });
    const r = await pedir('GET', '/api/luis/traslados');
    expect(r.statusCode).toBe(503);
    expect(r.json().error).toMatch(/no está configurada/);
    expect(llamadas).toHaveLength(0);
  });

  it('si Luis no responde: «Sin conexión con Luis», sin romper', async () => {
    responder = () => { throw new TypeError('fetch failed'); };
    const r = await pedir('GET', '/api/luis/vencimientos');
    expect(r.statusCode).toBe(503);
    expect(r.json().error).toMatch(/Sin conexión con Luis/);
    const e = await pedir('GET', '/api/luis/estado');
    expect(e.statusCode).toBe(200);
    expect(e.json()).toMatchObject({ configurada: true, conectado: false });
  });

  it('mensajes de 401, 403, 422 y 429', async () => {
    responder = () => json(401, { detail: 'Llave no válida' });
    let r = await pedir('GET', '/api/luis/traslados');
    expect(r.statusCode).toBe(502);   // no 401: el navegador lo tomaría como sesión cerrada
    expect(r.json().error).toMatch(/no aceptó la llave/);
    olvidarLlaveMala();

    responder = () => json(403, { detail: 'Jackson no puede marcar' });
    r = await pedir('PUT', '/api/luis/traslados/7/estado', { estado: 'hecho' });
    expect(r.statusCode).toBe(403);
    expect(r.json().error).toBe('Luis: Jackson no puede marcar');

    responder = () => json(422, { detail: 'Fila 3: tienda no existe', errores: [{ campo: 'sugerencias.2.hacia', motivo: 'tienda no existe' }] });
    r = await pedir('PUT', '/api/luis/sugerencias', { sugerencias: [fila] });
    expect(r.statusCode).toBe(422);
    expect(r.json()).toMatchObject({ error: 'Fila 3: tienda no existe', errores: [{ campo: 'sugerencias.2.hacia', motivo: 'tienda no existe' }] });

    responder = () => json(429, { detail: 'Más de 240 pedidos' });
    r = await pedir('GET', '/api/luis/avisos?despues_de=4');
    expect(r.statusCode).toBe(429);
    expect(r.json().error).toMatch(/espera un minuto/);
  });
});

describe('enviar sugerencias', () => {
  it('suma repetidos, quita los de 0 y campos de más, y guarda el envío', async () => {
    responder = () => json(200, { recibidas: 1, equipos: 3, cambiaron: true });
    const r = await pedir('PUT', '/api/luis/sugerencias', { sugerencias: [fila, { ...fila, cantidad: 1, extra: 'x' }, { ...fila, hacia: 'BCM AILA', cantidad: 0 }] });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ recibidas: 1, equipos: 3, cambiaron: true });
    const enviado = JSON.parse(String(llamadas[0].init.body));
    expect(llamadas[0].init.method).toBe('PUT');
    expect(enviado).toEqual({ sugerencias: [{ ...fila, cantidad: 3 }] });
    const [u] = await db.q<{ filas: number; equipos: number; ok: boolean; cambiaron: boolean }>('select filas, equipos, ok, cambiaron from luis_envios order by id desc limit 1');
    expect(u).toEqual({ filas: 1, equipos: 3, ok: true, cambiaron: true });
  });

  it('una lista vacía se envía (quita todas) y una mala no llega a Luis', async () => {
    responder = () => json(200, { recibidas: 0, equipos: 0, cambiaron: true });
    expect((await pedir('PUT', '/api/luis/sugerencias', { sugerencias: [] })).statusCode).toBe(200);
    expect(JSON.parse(String(llamadas[0].init.body))).toEqual({ sugerencias: [] });
    llamadas = [];
    const r = await pedir('PUT', '/api/luis/sugerencias', { sugerencias: [{ ...fila, cantidad: 1000 }] });
    expect(r.statusCode).toBe(400);
    expect((await pedir('PUT', '/api/luis/sugerencias', { sugerencias: [{ ...fila, hacia: fila.desde }] })).statusCode).toBe(400);
    expect((await pedir('PUT', '/api/luis/sugerencias', { nada: 1 })).statusCode).toBe(400);
    expect(llamadas).toHaveLength(0);
  });

  it('si el envío falla, queda anotado con el error', async () => {
    responder = () => { throw new TypeError('fetch failed'); };
    await pedir('PUT', '/api/luis/sugerencias', { sugerencias: [fila] });
    const [u] = await db.q<{ ok: boolean; mensaje: string }>('select ok, mensaje from luis_envios order by id desc limit 1');
    expect(u.ok).toBe(false);
    expect(u.mensaje).toMatch(/Sin conexión/);
    const e = await pedir('GET', '/api/luis/estado');
    expect(e.json().ultimoEnvio).toMatchObject({ ok: false });
  });
});

describe('traslados por IMEI', () => {
  it('valida el IMEI, las tiendas y el id de envío antes de llamar a Luis', async () => {
    const id_envio = '3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b';
    const malos = [
      { imei: '123', desde: 'BCN GURABO', hacia: 'BCM AILA', id_envio },
      { imei: '861800000000001', desde: 'BCN GURABO', hacia: 'bcn gurabo', id_envio },
      { imei: '861800000000001', desde: 'BCN GURABO', hacia: 'BCM AILA' },
      { imei: '861800000000001', desde: 'BCN GURABO', hacia: 'BCM AILA', id_envio, nota: 'x'.repeat(301) },
    ];
    for (const b of malos) expect((await pedir('POST', '/api/luis/traslados', b)).statusCode).toBe(400);
    expect(llamadas).toHaveLength(0);

    responder = () => json(200, { id: 9, repetido: false });
    const r = await pedir('POST', '/api/luis/traslados', { imei: '861800000000001', desde: 'BCN GURABO', hacia: 'BCM AILA', id_envio, otro: 'no va' });
    expect(r.statusCode).toBe(200);
    expect(JSON.parse(String(llamadas[0].init.body))).toEqual({ imei: '861800000000001', desde: 'BCN GURABO', hacia: 'BCM AILA', id_envio });
  });

  it('solo cambia traslados manuales (id numérico) y estados válidos', async () => {
    expect((await pedir('PATCH', '/api/luis/traslados/r:7013266:A:B', { nota: 'x' })).statusCode).toBe(400);
    expect((await pedir('PUT', '/api/luis/traslados/7/estado', { estado: 'perdido' })).statusCode).toBe(400);
    expect((await pedir('PATCH', '/api/luis/traslados/7', {})).statusCode).toBe(400);
    expect(llamadas).toHaveLength(0);
    responder = () => json(200, { id: 7 });
    expect((await pedir('PATCH', '/api/luis/traslados/7', { hacia: 'BCM AILA', nota: 'cambio' })).statusCode).toBe(200);
    expect(llamadas[0].url).toBe(`${URL_LUIS}/traslados/7`);
    expect(JSON.parse(String(llamadas[0].init.body))).toEqual({ hacia: 'BCM AILA', nota: 'cambio' });
  });

  it('pide la ruta sin caminos y los avisos desde el último', async () => {
    await pedir('GET', '/api/luis/mover');
    await pedir('GET', '/api/luis/avisos?despues_de=42');
    expect(llamadas.map(l => l.url)).toEqual([`${URL_LUIS}/mover?geo=false`, `${URL_LUIS}/avisos?despues_de=42`]);
    expect((await pedir('GET', '/api/luis/avisos?despues_de=-1')).statusCode).toBe(400);
  });

  it('marca hecho cualquier traslado y lo deshace, sin pasar campos de más', async () => {
    for (const malo of [{}, { id: 'x:1' }, { id: 0 }, { id: 'r:1', hecho: 'no' }]) expect((await pedir('PUT', '/api/luis/traslados/hecho', malo)).statusCode).toBe(400);
    expect(llamadas).toHaveLength(0);
    responder = () => json(200, { ok: true });
    await pedir('PUT', '/api/luis/traslados/hecho', { id: 'r:7013266:BCN JUMBO MOCA:BCM CARREFOUR', extra: 1 });
    await pedir('PUT', '/api/luis/traslados/hecho', { id: '12', hecho: false });
    await pedir('PUT', '/api/luis/traslados/hecho', { id: 12, hecho: true });
    expect(llamadas.map(l => [l.url, l.init.method, JSON.parse(String(l.init.body))])).toEqual([
      [`${URL_LUIS}/traslados/hecho`, 'PUT', { id: 'r:7013266:BCN JUMBO MOCA:BCM CARREFOUR' }],
      [`${URL_LUIS}/traslados/hecho`, 'PUT', { id: 12, hecho: false }],
      [`${URL_LUIS}/traslados/hecho`, 'PUT', { id: 12 }],
    ]);
  });
});


describe('«Enviar a Luis» manda lo mismo que la Ruta', () => {
  it('lo aceptado que sigue sugerido y lo que compras (del almacén a cada tienda); no lo aceptado que ya no sale', async () => {
    const D = await import('../src/datos.ts');
    const { todosLosTraslados } = await import('@baldera/core/calculo');
    await D.sembrar(db);
    const T = (await D.tiendas(db)).filter(t => t.activa && !t.especial);
    const almacen = T.find(t => t.zona === 'Almacén')!, ts = T.filter(t => t.zona !== 'Almacén').slice(0, 4);
    const [c] = await db.q<{ id: number }>(`insert into cargas (modulo, desde, hasta, dias, colocada) values ('ep', '2026-12-01', '2026-12-06', 6, true) returning id`);
    await db.q(`insert into articulos (modulo, codigo, nombre) values ('ep', 'EP900', 'EP PRUEBA X1 NEGRO'), ('ep', 'EP901', 'EP PRUEBA Y2 AZUL') on conflict do nothing`);
    // EP900: una tienda con mucho y sin ventas, otra que vende y no tiene → sale un traslado sugerido
    for (const [t, v, e] of [[ts[0], 0, 12], [ts[1], 9, 0], [ts[2], 6, 0], [ts[3], 4, 1]] as const) await db.q('insert into carga_filas (carga_id, codigo, tienda_id, v, e) values ($1, $2, $3, $4, $5)', [c.id, 'EP900', t.id, v, e]);
    for (const [t, v, e] of [[ts[0], 5, 2], [ts[1], 3, 1]] as const) await db.q('insert into carga_filas (carga_id, codigo, tienda_id, v, e) values ($1, $2, $3, $4, $5)', [c.id, 'EP901', t.id, v, e]);
    const an = await D.analisis(db, 'ep', 15), ctx = await D.contexto(db, an);
    const mv = todosLosTraslados(ctx, an.modelos, {}, false).flatMap(x => x.moves).find(m => m.codigo === 'EP900')!;
    expect(mv).toBeTruthy();
    const de = ctx.tiendas[mv.de], a = ctx.tiendas[mv.a];
    await D.guardarAceptado(db, { modulo: 'ep', codigo: 'EP900', de: de.id, a: a.id, cantidad: 2 });
    await D.guardarAceptado(db, { modulo: 'ep', codigo: 'EP900', de: ts[3].id, a: ts[0].id, cantidad: 5 });   // ya no sale en las sugerencias
    await D.guardarLineas(db, 'ep', [{ codigo: 'EP901', cantidad: 4, origen: 'BRITO', reparto: { [ts[0].id]: 3, [ts[1].id]: 1 }, tocadas: null }]);
    responder = () => json(200, { recibidas: 3, equipos: 6 });
    const r = await pedir('POST', '/api/luis/enviar-aceptados', { cob: 15 });
    expect(r.statusCode).toBe(200);
    const enviado = JSON.parse(String(llamadas.at(-1)!.init.body)) as { sugerencias: { codigo: string; desde: string; hacia: string; cantidad: number; nota?: string }[] };
    expect(enviado.sugerencias.map(s => [s.codigo, s.desde, s.hacia, s.cantidad]).sort()).toEqual([
      ['EP900', de.erp, a.erp, 2],
      ['EP901', almacen.erp, ts[0].erp, 3],
      ['EP901', almacen.erp, ts[1].erp, 1],
    ].sort());
    expect(enviado.sugerencias.filter(s => s.codigo === 'EP901').every(s => s.nota === 'Compra (pedido)')).toBe(true);
  });

  it('devolver a Claro: solo a una oficina de Claro, un IMEI cada uno, y va a Luis con los IMEI en la nota', async () => {
    const D = await import('../src/datos.ts');
    await D.sembrar(db);
    await D.asegurarOficinasClaro(db);
    await D.asegurarOficinasClaro(db);   // dos veces no las repite
    const T = await D.tiendas(db);
    const ofs = T.filter(t => t.erp.startsWith('OFICINA CLARO'));
    expect(ofs.map(t => [t.erp, t.especial]).sort()).toEqual([['OFICINA CLARO SANTIAGO', true], ['OFICINA CLARO SANTO DOMINGO', true]]);
    const tienda = T.find(t => t.activa && !t.especial && t.zona === 'Norte')!, otra = T.find(t => t.activa && !t.especial && t.id !== tienda.id)!;
    const stgo = ofs.find(t => t.erp === 'OFICINA CLARO SANTIAGO')!;
    await expect(D.guardarDevolucion(db, { imei: '111111111111111', codigo: '7013378', modelo: 'ALCATEL 1041', de: tienda.id, a: otra.id, quedan: 3 })).rejects.toMatchObject({ statusCode: 400 });
    await expect(D.guardarDevolucion(db, { imei: '111111111111111', codigo: '7013378', modelo: 'ALCATEL 1041', de: tienda.id, a: 999999, quedan: 3 })).rejects.toMatchObject({ statusCode: 400 });
    await D.guardarDevolucion(db, { imei: '111111111111111', codigo: '7013378', modelo: 'ALCATEL 1041', de: tienda.id, a: stgo.id, quedan: 3 });
    await D.guardarDevolucion(db, { imei: '222222222222222', codigo: '7013378', modelo: 'ALCATEL 1041', de: tienda.id, a: stgo.id, quedan: 5 });
    expect((await D.guardarDevolucion(db, { imei: '222222222222222', codigo: '7013378', modelo: 'ALCATEL 1041', de: tienda.id, a: stgo.id, quedan: 4 })).length).toBe(2);   // el mismo IMEI no se repite
    responder = () => json(200, { recibidas: 4, equipos: 8 });
    await pedir('POST', '/api/luis/enviar-aceptados', { cob: 15 });
    const enviado = JSON.parse(String(llamadas.at(-1)!.init.body)) as { sugerencias: { codigo: string; desde: string; hacia: string; cantidad: number; nota?: string }[] };
    const dev = enviado.sugerencias.filter(s => s.hacia === stgo.erp);
    expect(dev).toHaveLength(1);
    expect(dev[0]).toMatchObject({ codigo: '7013378', desde: tienda.erp, cantidad: 2 });
    expect(dev[0].nota).toBe('Devolver a Claro (por vencer) · IMEI 111111111111111, 222222222222222');
    // la Ruta junta los tres módulos: lo del pedido de EP (prueba anterior) y las devoluciones de Claro, uno por IMEI
    const items = await D.itemsRuta(db, 15);
    expect(items.filter(i => i.tipo === 'devolucion').map(i => [i.modulo, i.imei, i.a, i.cantidad]).sort()).toEqual([['claro', '111111111111111', stgo.id, 1], ['claro', '222222222222222', stgo.id, 1]]);
    expect(items.some(i => i.modulo === 'ep' && i.tipo === 'pedido')).toBe(true);
    expect((await D.quitarDevolucion(db, '111111111111111')).map(d => d.imei)).toEqual(['222222222222222']);
    await D.quitarDevolucion(db, '222222222222222');
  });
});

describe('enlace para Luis (su web lee la Ruta de aquí)', () => {
  it('da un enlace con la dirección de esta PC y una clave; con la clave se lee la Ruta en el formato de PUT /sugerencias', async () => {
    const e = (await pedir('GET', '/api/luis/enlace')).json() as { enlaces: { url: string }[]; creado: string };
    expect(e.enlaces.length).toBeGreaterThan(0);
    const url = e.enlaces[0].url, camino = new URL(url).pathname;
    expect(url).toMatch(/^http:\/\/\d+\.\d+\.\d+\.\d+:\d+\/para-luis\/[\w-]{20,}$/);
    const r = await app.inject({ method: 'GET', url: camino });
    expect(r.statusCode).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.json()).toMatchObject({ sistema: 'jackson', version: 1 });
    expect(Array.isArray(r.json().sugerencias)).toBe(true);
    expect(llamadas).toHaveLength(0);   // leer el enlace no le pregunta nada a Luis
  });

  it('con otra clave: 404; «Crear enlace nuevo» deja sin servir el anterior', async () => {
    expect((await app.inject({ method: 'GET', url: '/para-luis/no-es-la-clave' })).statusCode).toBe(404);
    const viejo = new URL(((await pedir('GET', '/api/luis/enlace')).json() as { enlaces: { url: string }[] }).enlaces[0].url).pathname;
    const nuevo = new URL(((await pedir('POST', '/api/luis/enlace/nuevo', {})).json() as { enlaces: { url: string }[] }).enlaces[0].url).pathname;
    expect(nuevo).not.toBe(viejo);
    expect((await app.inject({ method: 'GET', url: viejo })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: nuevo })).statusCode).toBe(200);
    const e = (await pedir('GET', '/api/luis/enlace')).json() as { ultimaLectura: { traslados: number } | null };
    expect(e.ultimaLectura).not.toBeNull();
  });
});

describe('conexión puesta desde Ajustes: solo la dirección, sin llave', () => {
  afterEach(async () => { await pedir('DELETE', '/api/luis/conexion', {}); olvidarConexionDeAjustes(); });

  it('se guarda la dirección y se usa en vez del .env; no acepta llave desde la web', async () => {
    delete process.env.LUIS_API_URL; delete process.env.LUIS_API_LLAVE;
    let r = await pedir('PUT', '/api/luis/conexion', { url: 'http://127.0.0.1:8002/api/v1/', llave: 'no-se-usa-123' });
    expect(r.statusCode).toBe(200);
    responder = () => json(200, { ok: true, sistema: 'jackson', nombre: 'Jackson (compras)', permisos: ['traslados.ver'] });
    r = await pedir('GET', '/api/luis/estado');
    expect(r.json()).toMatchObject({ configurada: true, conLlave: false, conectado: true, origen: 'ajustes', direccion: 'http://127.0.0.1:8002/api/v1' });
    const h = llamadas.at(-1)!.init.headers as Record<string, string>;
    expect(h.Authorization).toBeUndefined();
    expect(h['X-Sistema']).toBe('jackson');
    // recibir: los traslados de Luis llegan con esa dirección
    responder = () => json(200, { traslados: [] });
    expect((await pedir('GET', '/api/luis/traslados')).statusCode).toBe(200);
    expect(llamadas.at(-1)!.url).toBe('http://127.0.0.1:8002/api/v1/traslados?estado=pendiente');
    expect((await db.q<{ llave: string }>('select llave from conexion_luis'))[0].llave).toBe('');
  });

  it('desde otra PC sin llave, si Luis no deja entrar lo explica (y remite al Enlace para Luis)', async () => {
    delete process.env.LUIS_API_LLAVE;
    await pedir('PUT', '/api/luis/conexion', { url: 'http://10.0.0.158:8002/api/v1' });
    responder = () => json(401, {});
    const r = await pedir('GET', '/api/luis/traslados');
    expect(r.statusCode).toBe(502);
    expect(r.json().error).toMatch(/Enlace para Luis/);
  });

  it('después de ese 401 el estado dice «por el Enlace para Luis» y no se cuenta como envío fallido', async () => {
    delete process.env.LUIS_API_LLAVE; olvidarSoloEnlace();
    await pedir('PUT', '/api/luis/conexion', { url: 'http://10.0.0.158:8002/api/v1' });
    responder = () => json(401, {});
    const e = (await pedir('GET', '/api/luis/estado')).json();
    expect(e).toMatchObject({ conectado: false, soloEnlace: true });
    olvidarSoloEnlace();
  });

  it('si la dirección es esta misma PC (su IP de la red), entra por 127.0.0.1 para que Luis no pida llave', () => {
    const propia = Object.values(networkInterfaces()).flat().find(d => d && d.family === 'IPv4' && !d.internal)?.address;
    if (propia) expect(destinoLuis(`http://${propia}:8002/api/v1`)).toBe('http://127.0.0.1:8002/api/v1');
    expect(destinoLuis('http://10.255.254.253:8002/api/v1')).toBe('http://10.255.254.253:8002/api/v1');
    expect(destinoLuis('http://127.0.0.1:8002/api/v1')).toBe('http://127.0.0.1:8002/api/v1');
  });

  it('quitar la conexión vuelve al .env', async () => {
    await pedir('PUT', '/api/luis/conexion', { url: 'http://10.0.0.159:8002/api/v1' });
    expect((await pedir('GET', '/api/luis/estado')).json()).toMatchObject({ origen: 'ajustes', direccion: 'http://10.0.0.159:8002/api/v1' });
    await pedir('DELETE', '/api/luis/conexion', {});
    expect((await pedir('GET', '/api/luis/estado')).json()).toMatchObject({ origen: 'env', direccion: URL_LUIS });
  });

  it('rechaza direcciones malas (400) sin guardar nada', async () => {
    for (const url of ['', 'no es url', 'ftp://10.0.0.158/api', 'http://usuario:clave@10.0.0.158:8002/api/v1', 'http://10.0.0.158:8002/api/v1?x=1']) {
      const r = await pedir('PUT', '/api/luis/conexion', { url });
      expect(r.statusCode).toBe(400);
    }
    expect((await pedir('GET', '/api/luis/estado')).json().origen).toBe('env');
  });
});
