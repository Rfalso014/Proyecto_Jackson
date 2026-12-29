import './entorno.ts';
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { dirname, join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import multipart from '@fastify/multipart';
import estatico from '@fastify/static';
import { correoPedido, hojasDeLibro, imeiValido, libroPedido, libroRuta, libroTraslados, movsAceptados, MODULOS, todosLosTraslados, type LineaPedido, type Modelo, type Modulo, type Traslado } from '@baldera/core';
import { conectar } from './db.ts';
import * as D from './datos.ts';
import * as P from './precios.ts';
import * as E from './entrada.ts';
import * as B from './bot.ts';
import * as FT from './fotos.ts';
import * as H from './habitos.ts';
import * as WA from './whatsapp.ts';
import { registrarAuth } from './auth.ts';
import { registrarCompresion } from './comprimir.ts';
import { registrarLuis } from './luis.ts';
import { registrarRemoto } from './remoto.ts';
import { DIR_RESPALDOS, iniciarRespaldos, listarRespaldos, respaldarAhora } from './respaldos.ts';

const aqui = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 5180);
// sin HOST: «::» escucha por IPv6 e IPv4 a la vez (así «localhost», que Chrome y Edge abren por ::1, también funciona)
const HOST = process.env.HOST || '::';
const MAX_MB = 20;
/** Cuántos Excel se pueden importar de una vez (ventas, existencias de los tres módulos, lista de precios…). */
const MAX_ARCHIVOS = 12;

const db = await conectar();
await D.sembrar(db);
await D.asegurarOficinasClaro(db);

const app = Fastify({ logger: { level: process.env.LOG || 'info' }, bodyLimit: 2 * 1024 * 1024, trustProxy: false });
registrarCompresion(app);
await app.register(multipart, { limits: { fileSize: MAX_MB * 1024 * 1024, files: 2, fields: 10 } });

const modulo = (m: unknown): Modulo => {
  if (m === 'claro' || m === 'ep' || m === 'acc') return m;
  throw Object.assign(new Error('Módulo inválido'), { statusCode: 400 });
};
const cobDe = (x: unknown) => { const n = Number(x); return isFinite(n) && n > 0 && n <= 365 ? n : 15; };
const malo = (m: string) => Object.assign(new Error(m), { statusCode: 400 });
/** Código de artículo: texto (o número) no vacío de hasta 40 letras. Si no, error 400 (antes se guardaba «undefined»). */
const codigoDe = (x: unknown) => {
  const c = typeof x === 'string' || typeof x === 'number' ? String(x).trim() : '';
  if (!c || c.length > 40) throw malo('Falta el código del artículo (o es muy largo).');
  return c;
};

/* Protección simple contra peticiones de otros sitios (no hay login):
   toda petición que cambia datos debe traer este encabezado, que un sitio ajeno no puede enviar sin permiso. */
app.addHook('onRequest', async (req, rep) => {
  if ((req.routeOptions.url ?? req.url).startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers['x-asistente'] !== '1')
    return rep.code(403).send({ error: 'Petición no permitida' });
});

// un cuerpo «null» se toma como vacío: así cada ruta responde con su mensaje (400) y no con «Error interno»
app.addHook('preValidation', async req => { if (req.body === null) req.body = {}; });

const auth = registrarAuth(app, db);

app.setErrorHandler((err: Error & { statusCode?: number; code?: string }, _req, rep) => {
  // los avisos de la subida de archivos vienen en inglés: se dicen en español
  if (err.code === 'FST_FILES_LIMIT') err.message = `Son demasiados archivos de una vez: el máximo es ${MAX_ARCHIVOS}. Impórtalos en dos partes.`;
  if (err.code === 'FST_REQ_FILE_TOO_LARGE') err.message = `Un archivo pasa de ${MAX_MB} MB.`;
  const code = err.statusCode && err.statusCode < 500 ? err.statusCode : 500;
  if (code === 500) app.log.error(err);
  rep.code(code).send({ error: code === 500 ? 'Error interno: ' + err.message : err.message });
});

app.get('/api/estado', async () => ({ ok: true, base: db.tipo, modulos: MODULOS }));
app.get('/api/tiendas', async () => D.tiendas(db));
app.get('/api/respaldos', async () => ({ base: db.tipo, respaldos: listarRespaldos().slice(0, 15) }));
app.post('/api/respaldos', async () => respaldarAhora(db));

/* ---- «Borrar datos» (Ajustes): antes de borrar se guarda un respaldo aparte, que no se borra solo ---- */
app.get('/api/datos/partes', async () => D.PARTES_BORRABLES);
app.post('/api/datos/borrar', async req => {
  const b = (req.body ?? {}) as { partes?: string[]; bot?: boolean; confirmar?: string };
  if (String(b.confirmar ?? '').trim().toUpperCase() !== 'BORRAR') throw Object.assign(new Error('Para confirmar, escribe BORRAR.'), { statusCode: 400 });
  const partes = (b.partes ?? []).filter((x): x is D.ParteBorrable => x in D.PARTES_BORRABLES);
  if (!partes.length && !b.bot) throw Object.assign(new Error('Elige qué borrar.'), { statusCode: 400 });
  const r = await respaldarAhora(db);
  const dir = join(DIR_RESPALDOS, 'antes-de-borrar'); mkdirSync(dir, { recursive: true });
  const respaldo = join(dir, r.archivo); copyFileSync(join(DIR_RESPALDOS, r.archivo), respaldo);
  await D.borrarDatos(db, partes);
  if (partes.includes('reportes')) E.vaciar();
  let bot: unknown = null;
  if (b.bot && B.disponible()) {
    const [c, d] = await B.llamar('POST', '/limpiar', {});
    if (c !== 200) throw Object.assign(new Error(`Los datos se borraron, pero el bot no: ${(d as { error?: string })?.error ?? 'no responde'}`), { statusCode: 409 });
    bot = d;
  }
  app.log.info(`Datos borrados (${partes.join(', ')}${b.bot ? ', bot' : ''}). Respaldo: ${respaldo}`);
  return { respaldo, partes, bot };
});
app.get('/api/rutas', async () => D.rutas(db, true));
registrarLuis(app, db);   // conexión con la web de Luis (la llave queda en el servidor)
app.put('/api/tiendas/:id', async req => {
  const id = idDe(req), b = req.body as { activa?: boolean };
  if (typeof b.activa !== 'boolean') throw Object.assign(new Error('Falta "activa"'), { statusCode: 400 });
  await db.q('update tiendas set activa = $1 where id = $2', [b.activa, id]);
  await D.registrar(db, 'tienda', '', { id, activa: b.activa }, req.usuario?.usuario);
  return { ok: true };
});

app.get('/api/analisis', async req => {
  const q = req.query as Record<string, string>;
  return D.analisis(db, modulo(q.modulo), cobDe(q.cob), q.carga ? Number(q.carga) : undefined);
});
app.get('/api/cargas', async req => D.listarCargas(db, modulo((req.query as Record<string, string>).modulo)));

/* ---- los reportes que alimentan la app: se sube el Excel, se mira hoja por hoja qué es y se carga ---- */
const NOMBRE_TIPO: Record<string, string> = { ventas: 'Ventas', existencia: 'Existencia', precios: 'Lista de precios' };
async function partesExcel(req: { parts: (o?: object) => AsyncIterableIterator<any> }) {
  const campos: Record<string, string> = {}, archivos: { campo: string; nombre: string; datos: Uint8Array }[] = [];
  for await (const parte of req.parts({ limits: { files: MAX_ARCHIVOS, fileSize: MAX_MB * 1024 * 1024 } })) {
    if (parte.type !== 'file') { campos[parte.fieldname] = String(parte.value ?? ''); continue; }
    const ext = extname(parte.filename).toLowerCase();
    if (!['.xlsx', '.xls'].includes(ext)) throw Object.assign(new Error(`«${parte.filename}» no es un Excel (.xlsx o .xls).`), { statusCode: 400 });
    const buf = await parte.toBuffer();
    if (parte.file.truncated) throw Object.assign(new Error(`«${parte.filename}» pasa de ${MAX_MB} MB.`), { statusCode: 400 });
    archivos.push({ campo: parte.fieldname, nombre: parte.filename, datos: new Uint8Array(buf) });
  }
  return { campos, archivos };
}
/** Qué trae cada hoja de cada archivo (no carga nada). */
app.post('/api/reportes/identificar', async req => {
  const { archivos } = await partesExcel(req);
  return archivos.map(a => ({ campo: a.campo, archivo: a.nombre, hojas: hojasDeLibro(a.datos).map(({ datos: _d, ...h }) => h) }));
});
/** Carga lo que se subió en cada lugar (ventas, existencia, precios). Si una hoja no es lo que dice el lugar, error. */
app.post('/api/reportes/alimentar', async req => {
  const { campos, archivos } = await partesExcel(req);
  const m = modulo(campos.modulo);
  const elegir = (tipo: 'ventas' | 'existencia' | 'precios') => {
    const a = archivos.find(x => x.campo === tipo); if (!a) return null;
    const hojas = hojasDeLibro(a.datos);
    const h = hojas.find(x => x.tipo === tipo && (!campos['hoja_' + tipo] || x.hoja === campos['hoja_' + tipo])) ?? hojas.find(x => x.tipo === tipo);
    if (!h) {
      const es = hojas.find(x => x.tipo)?.tipo;
      throw Object.assign(new Error(es ? `«${a.nombre}» no corresponde a ${NOMBRE_TIPO[tipo]}: es ${NOMBRE_TIPO[es]}.` : `«${a.nombre}» no corresponde a ${NOMBRE_TIPO[tipo]}: no es ningún reporte que la app conozca.`), { statusCode: 400 });
    }
    return { nombre: a.nombre + (hojas.length > 1 ? ` (hoja ${h.hoja})` : ''), datos: h.datos };
  };
  const ventas = elegir('ventas'), existencia = elegir('existencia'), precios = elegir('precios');
  if (!!ventas !== !!existencia) throw Object.assign(new Error('Ventas y existencia van juntas: sube las dos.'), { statusCode: 400 });
  if (!ventas && !precios) throw Object.assign(new Error('No subiste ningún reporte.'), { statusCode: 400 });
  const out: { carga?: unknown; precios?: unknown } = {};
  if (ventas && existencia) {
    const desde = /^\d{4}-\d{2}-\d{2}$/.test(campos.desde || '') ? campos.desde : null, hasta = /^\d{4}-\d{2}-\d{2}$/.test(campos.hasta || '') ? campos.hasta : null;
    if (!desde || !hasta || hasta < desde) throw Object.assign(new Error('Indica el período de las ventas (desde y hasta).'), { statusCode: 400 });
    const dias = Math.round((Date.parse(hasta) - Date.parse(desde)) / 86400000) + 1;
    try { out.carga = await D.guardarCarga(db, { modulo: m, desde, hasta, dias, ventas, existencia, revision: null, origen: 'web' }); }
    catch (e) { const x = e as Error & { statusCode?: number }; if (!x.statusCode) x.statusCode = 400; throw x; }
  }
  if (precios) {
    try { out.precios = await P.guardarListaErp(db, precios.nombre, precios.datos); }
    catch (e) { const x = e as Error & { statusCode?: number }; if (!x.statusCode) x.statusCode = 400; throw x; }
  }
  await D.registrar(db, 'reportes_subidos', m, { archivos: archivos.map(a => a.nombre) }, req.usuario?.usuario);
  return out;
});

app.post('/api/cargas', async req => {
  const campos: Record<string, string> = {}; const archivos: Record<string, { nombre: string; datos: Uint8Array }> = {};
  for await (const parte of req.parts()) {
    if (parte.type === 'file') {
      const ext = extname(parte.filename).toLowerCase();
      if (!['.xlsx', '.xls'].includes(ext)) throw Object.assign(new Error(`"${parte.filename}" no es un Excel (.xlsx o .xls).`), { statusCode: 400 });
      const buf = await parte.toBuffer();
      if (parte.file.truncated) throw Object.assign(new Error(`"${parte.filename}" pasa de ${MAX_MB} MB.`), { statusCode: 400 });
      archivos[parte.fieldname] = { nombre: parte.filename, datos: new Uint8Array(buf) };
    } else campos[parte.fieldname] = String(parte.value);
  }
  if (!archivos.ventas || !archivos.existencia) throw Object.assign(new Error('Faltan los dos archivos: ventas y existencia.'), { statusCode: 400 });
  const desde = /^\d{4}-\d{2}-\d{2}$/.test(campos.desde || '') ? campos.desde : null;
  const hasta = /^\d{4}-\d{2}-\d{2}$/.test(campos.hasta || '') ? campos.hasta : null;
  let dias = Number(campos.dias);
  if (desde && hasta) dias = Math.round((Date.parse(hasta) - Date.parse(desde)) / 86400000) + 1;
  if (!(dias > 0 && dias <= 3700)) throw Object.assign(new Error('Indica el período (desde / hasta) del reporte de ventas.'), { statusCode: 400 });
  try {
    let revision: Record<string, boolean> | null = null;
    try { const r = JSON.parse(campos.revision || 'null'); if (r && typeof r === 'object') revision = Object.fromEntries(Object.entries(r).slice(0, 10).map(([k, v]) => [String(k).slice(0, 30), v === true])); } catch { revision = null; }
    return await D.guardarCarga(db, { modulo: modulo(campos.modulo), desde, hasta, dias, ventas: archivos.ventas, existencia: archivos.existencia, revision });
  } catch (e) { const err = e as Error & { statusCode?: number }; if (!err.statusCode) err.statusCode = 400; throw err; }
});

app.put('/api/descontinuados', async req => {
  const b = req.body as { modulo: string; codigo: string; valor: boolean };
  const m = modulo(b.modulo), codigo = codigoDe(b.codigo);
  if (b.valor) await db.q('insert into descontinuados (modulo, codigo) values ($1,$2) on conflict do nothing', [m, codigo]);
  else await db.q('delete from descontinuados where modulo = $1 and codigo = $2', [m, codigo]);
  return { ok: true };
});
app.get('/api/suplidores', async req => D.suplidoresPropios(db, modulo((req.query as Record<string, string>).modulo)));
app.put('/api/suplidores', async req => {
  const b = req.body as { modulo: string; agregar?: string; quitar?: string }, m = modulo(b.modulo);
  if (b.quitar != null) { await D.quitarSuplidor(db, m, b.quitar); return { nombre: null, lista: await D.suplidoresPropios(db, m) }; }
  return { nombre: await D.agregarSuplidor(db, m, b.agregar), lista: await D.suplidoresPropios(db, m) };
});
app.get('/api/ajustes', async req => D.ajustes(db, modulo((req.query as Record<string, string>).modulo)));

/* ---- reparto aprendido ---- */
app.get('/api/habitos', async req => { const q = req.query as Record<string, string>; return H.resumen(db, modulo(q.modulo), cobDe(q.cob)); });
app.put('/api/habitos/config', async req => {
  const b = (req.body ?? {}) as { modulo?: string; sesgo?: boolean; muestras?: boolean; temporada?: boolean };
  const c = await H.guardarConfig(db, modulo(b.modulo), b);
  await D.registrar(db, 'reparto_config', modulo(b.modulo), c, req.usuario?.usuario);
  return c;
});
let leyendoDistribuciones = false;
app.post('/api/habitos/distribuciones', async req => {
  if (leyendoDistribuciones) throw Object.assign(new Error('Ya se están leyendo distribuciones; espera a que termine.'), { statusCode: 409 });
  leyendoDistribuciones = true;
  try {
    const r = await H.importarDistribuciones(db, String((req.body as { ruta?: string })?.ruta ?? ''), m => app.log.info(m));
    await D.registrar(db, 'distribuciones_leidas', '', { distribuciones: r.distribuciones, desde: r.desde, hasta: r.hasta, desconocidas: r.desconocidas }, req.usuario?.usuario);
    return r;
  } finally { leyendoDistribuciones = false; }
});
app.post('/api/habitos/ventas', async req => {
  const f = await req.file();
  if (!f || !/\.xlsx$/i.test(f.filename)) throw Object.assign(new Error('Elige el Excel del detalle de ventas (.xlsx).'), { statusCode: 400 });
  const buf = await f.toBuffer();
  if (f.file.truncated) throw Object.assign(new Error(`El archivo pasa de ${MAX_MB} MB.`), { statusCode: 400 });
  const r = await H.importarVentas(db, new Uint8Array(buf));
  await D.registrar(db, 'ventas_mes_leidas', '', { archivo: f.filename, ...r }, req.usuario?.usuario);
  return r;
});
app.post('/api/habitos/olvidar', async req => {
  const b = (req.body ?? {}) as { modulo?: string; que?: string };
  if (!['excel', 'app', 'ventas'].includes(String(b.que))) throw Object.assign(new Error('¿Qué hay que olvidar?'), { statusCode: 400 });
  await H.olvidar(db, modulo(b.modulo), b.que as H.QueOlvidar);
  await D.registrar(db, 'reparto_olvidado', modulo(b.modulo), { que: b.que }, req.usuario?.usuario);
  return { ok: true };
});
app.put('/api/columnas', async req => {
  const b = req.body as { nombre: string; tiendaId?: number; accion?: 'ignorar' | 'quitar' };
  if (!b.nombre) throw Object.assign(new Error('Falta el nombre de la columna'), { statusCode: 400 });
  await D.asignarColumna(db, String(b.nombre), b.accion === 'ignorar' || b.accion === 'quitar' ? b.accion : { tiendaId: Number(b.tiendaId) });
  await D.registrar(db, 'columna', '', b, req.usuario?.usuario);
  return { ok: true };
});
app.post('/api/cargas/:id/reprocesar', async req => D.reprocesar(db, idDe(req)));
app.put('/api/sustitutos', async req => {
  const b = req.body as { modulo: string; a?: string; b?: string; quitar?: string };
  const m = modulo(b.modulo);
  if (m === 'claro') throw Object.assign(new Error('Claro no usa sustitutos'), { statusCode: 400 });
  if (b.quitar) await D.quitarSustituto(db, m, String(b.quitar));
  else if (b.a && b.b) await D.unirSustitutos(db, m, String(b.a), String(b.b));
  return D.gruposSustitutos(db, m);
});
/* Accesorios que son el mismo con otro código: { codigos, principal } enlaza (o cambia el principal); { quitar } separa uno */
app.put('/api/enlaces', async req => {
  const b = (req.body ?? {}) as { codigos?: unknown; principal?: unknown; quitar?: unknown };
  if (b.quitar != null) return D.desenlazar(db, codigoDe(b.quitar));
  if (!Array.isArray(b.codigos) || b.codigos.length > 50) throw malo('Elige los accesorios que quieres enlazar.');
  return D.enlazar(db, b.codigos.map(codigoDe), codigoDe(b.principal));
});
app.put('/api/grupos', async req => {
  const b = req.body as { modulo: string; codigo: string; base: string | null };
  const m = modulo(b.modulo), codigo = codigoDe(b.codigo);
  if (b.base) await db.q('insert into grupos_manual (modulo, codigo, base) values ($1,$2,$3) on conflict (modulo, codigo) do update set base = excluded.base', [m, codigo, String(b.base).toUpperCase()]);
  else await db.q('delete from grupos_manual where modulo = $1 and codigo = $2', [m, codigo]);
  return { ok: true };
});

app.get('/api/pedidos/actual', async req => D.pedidoActual(db, modulo((req.query as Record<string, string>).modulo)));
app.put('/api/pedidos/actual', async req => {
  const b = req.body as { modulo: string; lineas: LineaPedido[]; id?: number };
  if (!Array.isArray(b.lineas) || b.lineas.length > 2000) throw Object.assign(new Error('Líneas inválidas'), { statusCode: 400 });
  // una pestaña abierta desde antes de actualizar la app no dice de qué pedido habla: podría traer las cantidades viejas
  if (!Number.isInteger(b.id)) throw Object.assign(new Error('la app se actualizó. Recarga la página (Ctrl + F5) y vuelve a escribirlo.'), { statusCode: 409 });
  const lineas = b.lineas.map(l => ({
    codigo: codigoDe(l?.codigo), cantidad: Math.max(0, Math.round(Number(l.cantidad) || 0)), origen: String(l.origen || ''),
    reparto: l.reparto && typeof l.reparto === 'object' ? Object.fromEntries(Object.entries(l.reparto).map(([k, v]) => [String(Number(k)), Math.max(0, Math.round(Number(v) || 0))])) : null,
    disponible: l.disponible == null || l.disponible === ('' as unknown) ? null : Math.max(0, Math.round(Number(l.disponible) || 0)),
    tocadas: Array.isArray(l.tocadas) ? [...new Set(l.tocadas.map(x => String(Number(x))).filter(x => x !== 'NaN'))].slice(0, 500) : null,
  }));
  return D.guardarLineas(db, modulo(b.modulo), lineas, b.id);
});

/* El pedido sin enviar que se vació al importar hojas nuevas */
app.get('/api/pedidos/anterior', async req => ({ pedido: await D.pedidoAnterior(db, modulo((req.query as Record<string, string>).modulo)) }));
app.post('/api/pedidos/:id/recuperar', async req => D.recuperarPedido(db, modulo((req.query as Record<string, string>).modulo), idDe(req)));
app.post('/api/pedidos/:id/descartar', async req => { await D.descartarPedido(db, modulo((req.query as Record<string, string>).modulo), idDe(req)); return { ok: true }; });

async function paraPedido(q: Record<string, string>, id: number) {
  const m = modulo(q.modulo), an = await D.analisis(db, m, cobDe(q.cob));
  return { m, an, ctx: await D.contexto(db, an), p: await D.leerPedido(db, id, m) };
}
app.get('/api/pedidos/:id/excel', async (req, rep) => {
  const { m, an, ctx, p } = await paraPedido(req.query as Record<string, string>, idDe(req));
  const buf = libroPedido(an, ctx, p, await P.datosCuadro(db, p));
  await D.registrar(db, 'excel', m, { pedido: p.id }, req.usuario?.usuario);
  const nombre = `Compra_${m}_${new Date().toISOString().slice(0, 10)}.xlsx`;
  return rep.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    .header('Content-Disposition', `attachment; filename="${nombre}"`).send(Buffer.from(buf));
});
app.post('/api/pedidos/:id/correo', async req => {
  const { m, an, ctx, p } = await paraPedido(req.query as Record<string, string>, idDe(req));
  const c = correoPedido(an, ctx, p);
  await D.registrar(db, 'correo', m, { pedido: p.id }, req.usuario?.usuario);
  return c;
});
app.get('/api/pedidos', async req => D.listarPedidos(db, modulo((req.query as Record<string, string>).modulo)));
app.get('/api/traslados/excel', async (req, rep) => {
  const q = req.query as Record<string, string>; const m = modulo(q.modulo);
  const an = await D.analisis(db, m, cobDe(q.cob)), ctx = await D.contexto(db, an), p = await D.pedidoActual(db, m);
  const lineas = Object.fromEntries(p.lineas.map(l => [l.codigo, l]));
  const max = Number(q.maxMin) > 0 ? Number(q.maxMin) : Infinity;
  // aceptados=1: solo lo que aceptaste en «Qué mover» (lo que va a Luis), con tus cantidades
  let tras = todosLosTraslados(ctx, an.modelos, lineas, q.solo !== '0', max);
  if (q.aceptados === '1') {
    // lo aceptado que ya no sale en las sugerencias de hoy no va (igual que en la Ruta)
    const hoy = new Set(todosLosTraslados(ctx, an.modelos, lineas, false).flatMap(x => x.moves.map(mv => `${mv.codigo}|${mv.de}|${mv.a}`)));
    const porModelo = new Map<string, { g: Modelo; moves: Traslado[] }>();
    for (const { g, m: mv } of movsAceptados(ctx, an.modelos, await D.aceptados(db, m))) if (g && hoy.has(`${mv.codigo}|${mv.de}|${mv.a}`)) (porModelo.get(g.id) ?? porModelo.set(g.id, { g, moves: [] }).get(g.id)!).moves.push(mv);
    tras = [...porModelo.values()];
  }
  const buf = libroTraslados(an, tras);
  // qué equipos se mueven, de dónde y a dónde (para el registro)
  const movimientos = tras.flatMap(x => x.moves.map(mv => ({ codigo: mv.codigo, nombre: mv.nombre ?? x.g.nombre, color: mv.color, de: ctx.tiendas[mv.de]?.corto ?? '', a: ctx.tiendas[mv.a]?.corto ?? '', q: mv.q, min: Math.round(mv.min) }))).slice(0, 600);
  await D.registrar(db, 'excel_traslados', m, { unidades: movimientos.reduce((s, x) => s + x.q, 0), movimientos }, req.usuario?.usuario);
  return rep.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    .header('Content-Disposition', `attachment; filename="Traslados_${m}_${new Date().toISOString().slice(0, 10)}.xlsx"`).send(Buffer.from(buf));
});
app.post('/api/traslados/ruta/excel', async (req, rep) => {
  const b = req.body as { modulo?: string; titulo?: string; encabezado?: unknown; filas?: unknown };
  const m = modulo(String(b.modulo ?? ''));
  const celda = (x: unknown) => typeof x === 'number' && isFinite(x) ? x : String(x ?? '').slice(0, 300);
  if (!Array.isArray(b.encabezado) || !Array.isArray(b.filas) || b.filas.length > 3000) throw Object.assign(new Error('Datos inválidos'), { statusCode: 400 });
  const encabezado = b.encabezado.slice(0, 20).map(x => String(x ?? '').slice(0, 60));
  const filas = (b.filas as unknown[]).map(f => (Array.isArray(f) ? f : []).slice(0, 20).map(celda));
  const buf = libroRuta(String(b.titulo ?? 'Ruta de traslados').slice(0, 200), encabezado, filas);
  return rep.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    .header('Content-Disposition', `attachment; filename="Ruta_traslados_${m}_${new Date().toISOString().slice(0, 10)}.xlsx"`).send(Buffer.from(buf));
});
app.get('/api/traslados/aceptados', async req => {
  const q = req.query as Record<string, string>;
  return D.aceptados(db, q.modulo ? modulo(q.modulo) : undefined);
});
app.put('/api/traslados/aceptado', async req => {
  const b = req.body as { modulo: string; codigo: string; de: number; a: number; cantidad: number | null; modelo?: string; motivo?: string };
  const m = modulo(b.modulo), de = Number(b.de), a = Number(b.a);
  if (!Number.isInteger(de) || !Number.isInteger(a) || de === a || !b.codigo || String(b.codigo).length > 40) throw Object.assign(new Error('Datos inválidos'), { statusCode: 400 });
  const cantidad = b.cantidad == null ? null : Math.min(999, Math.max(0, Math.round(Number(b.cantidad) || 0)));
  const r = await D.guardarAceptado(db, { modulo: m, codigo: String(b.codigo), de, a, cantidad, modelo: b.modelo ? String(b.modelo).slice(0, 200) : null, motivo: b.motivo ? String(b.motivo).slice(0, 300) : null });
  await D.registrar(db, 'traslado_aceptado', m, { codigo: String(b.codigo), de, a, cantidad }, req.usuario?.usuario);
  return r;
});
app.put('/api/traslados/aceptados', async req => {
  const b = req.body as { modulo: string; items: { codigo: string; de: number; a: number; cantidad: number; modelo?: string; motivo?: string }[] };
  const m = modulo(b.modulo);
  if (!Array.isArray(b.items) || b.items.length > 3000) throw Object.assign(new Error('Datos inválidos'), { statusCode: 400 });
  const items = b.items.map(x => ({ codigo: String(x.codigo ?? ''), de: Number(x.de), a: Number(x.a), cantidad: Math.min(999, Math.max(0, Math.round(Number(x.cantidad) || 0))),
    modelo: x.modelo ? String(x.modelo).slice(0, 200) : null, motivo: x.motivo ? String(x.motivo).slice(0, 300) : null }))
    .filter(x => x.codigo && x.codigo.length <= 40 && Number.isInteger(x.de) && Number.isInteger(x.a) && x.de !== x.a && x.cantidad > 0);
  const r = await D.aceptarVarios(db, m, items);
  await D.registrar(db, 'traslados_aceptados', m, { n: items.length, unidades: items.reduce((s, x) => s + x.cantidad, 0) }, req.usuario?.usuario);
  return r;
});
/* La Ruta: todo lo que se lleva de los tres módulos (lo mismo que va a Luis). */
app.get('/api/ruta', async req => {
  const n = Number((req.query as Record<string, string>).cob), cob = isFinite(n) && n > 0 && n <= 365 ? n : 15;
  return D.itemsRuta(db, cob);
});
/* Devolver a Claro: equipos por vencer (un IMEI cada uno) que van a una oficina central de Claro. */
app.get('/api/devoluciones', async () => D.devoluciones(db));
app.put('/api/devoluciones', async req => {
  const b = req.body as { imei?: unknown; codigo?: unknown; modelo?: unknown; de?: unknown; a?: unknown; quedan?: unknown };
  const imei = String(b.imei ?? ''), de = Number(b.de), a = Number(b.a), quedan = b.quedan == null ? null : Math.round(Number(b.quedan));
  if (!imeiValido(imei)) throw malo('El IMEI tiene que tener 15 dígitos.');
  if (!Number.isInteger(de) || !Number.isInteger(a) || de === a) throw malo('Datos inválidos');
  const codigo = codigoDe(b.codigo);
  const r = await D.guardarDevolucion(db, { imei, codigo, modelo: b.modelo ? String(b.modelo).slice(0, 200) : null, de, a, quedan: Number.isFinite(quedan) ? quedan : null });
  await D.registrar(db, 'devolucion_claro', 'claro', { imei, codigo, de, a }, req.usuario?.usuario);
  return r;
});
app.delete('/api/devoluciones/:imei', async req => {
  const imei = String((req.params as { imei: string }).imei);
  if (!imeiValido(imei)) throw malo('El IMEI tiene que tener 15 dígitos.');
  const r = await D.quitarDevolucion(db, imei);
  await D.registrar(db, 'devolucion_claro_quitada', 'claro', { imei }, req.usuario?.usuario);
  return r;
});
app.put('/api/traslados/cantidad', async req => {
  const b = req.body as { modulo: string; cargaId: number; codigo: string; de: number; a: number; cantidad: number | null };
  const m = modulo(b.modulo), cargaId = Number(b.cargaId), de = Number(b.de), a = Number(b.a);
  if (!Number.isInteger(cargaId) || !Number.isInteger(de) || !Number.isInteger(a) || !b.codigo) throw Object.assign(new Error('Datos inválidos'), { statusCode: 400 });
  const cantidad = b.cantidad == null ? null : Math.min(100000, Math.max(0, Math.round(Number(b.cantidad) || 0)));
  return D.guardarCantidadTraslado(db, m, cargaId, { codigo: String(b.codigo), de, a, cantidad });
});
app.put('/api/pedidos/actual/revisado', async req => {
  const b = req.body as { modulo: string; modeloId: string; valor: boolean };
  if (!b.modeloId) throw Object.assign(new Error('Falta el modelo'), { statusCode: 400 });
  return D.marcarRevisado(db, modulo(b.modulo), String(b.modeloId).slice(0, 200), b.valor !== false);
});
app.put('/api/parados/decision', async req => {
  const b = req.body as { modulo: string; cargaId: number; codigo: string; tienda: number; accion: 'mover' | 'dejar' | null; destino: number | null };
  const accion = b.accion === 'mover' || b.accion === 'dejar' ? b.accion : null;
  const cargaId = Number(b.cargaId), tienda = Number(b.tienda), destino = b.destino == null ? null : Number(b.destino);
  if (!Number.isInteger(cargaId) || !Number.isInteger(tienda) || !b.codigo || (accion === 'mover' && !Number.isInteger(destino))) throw Object.assign(new Error('Datos inválidos'), { statusCode: 400 });
  return D.decidirParado(db, modulo(b.modulo), cargaId, { codigo: String(b.codigo), tienda, accion, destino });
});
app.get('/api/registro', async req => D.registro(db, Math.min(2000, Math.max(50, Number((req.query as Record<string, string>).limite) || 400))));
app.get('/api/precios/registro', async req => P.registroPrecios(db, modulo((req.query as Record<string, string>).modulo)));
app.get('/api/historico/envios', async req => { const q = req.query as Record<string, string>; return D.historicoEnvios(db, modulo(q.modulo), cobDe(q.cob)); });
app.get('/api/historico/ventas', async req => D.historicoVentas(db, modulo((req.query as Record<string, string>).modulo)));
app.get('/api/historico/quiebres', async req => D.historicoQuiebres(db, modulo((req.query as Record<string, string>).modulo)));

/* ---- precios de suplidores ---- */
const idDe = (req: { params: unknown }) => { const n = Number((req.params as { id: string }).id); if (!Number.isInteger(n)) throw Object.assign(new Error('Id inválido'), { statusCode: 400 }); return n; };

/* ---- bot del ERP y carpeta vigilada (como en el sistema de Luis) ---- */
// Grabar reportes desde cualquier PC (/grabar-remoto): solo comprador, por HTTPS o en esta PC, una grabación a la vez.
registrarRemoto(app, auth, { llamar: B.llamar, puertoApp: PORT, puertoBot: B.PUERTO, registrar: (tipo, usuario, detalle) => D.registrar(db, tipo, '', detalle, usuario) });
const ACCIONES_BOT = new Set(['grabar', 'terminar', 'ejecutar', 'pausar', 'continuar', 'cancelar', 'acceso', 'config', 'probar']);
app.get('/api/bot/estado', async (_req, rep) => {
  if (!B.disponible()) return { disponible: false, motivo: B.motivoNoDisponible(), reportes: [], descargas: [] };
  const [c, d] = await B.llamar('GET', '/estado');
  return c === 200 ? { disponible: true, ...(d as object) } : rep.code(c).send(d);
});
app.get('/api/bot/progreso', async (_req, rep) => { const [c, d] = await B.llamar('GET', '/progreso'); return rep.code(c).send(d); });
app.post('/api/bot/:accion', async (req, rep) => {
  const accion = (req.params as { accion: string }).accion;
  if (!ACCIONES_BOT.has(accion)) return rep.code(404).send({ error: 'No existe' });
  const [c, d] = await B.llamar('POST', '/' + accion, req.body ?? {}, accion === 'probar' ? 60_000 : undefined);
  if (c === 200 && accion !== 'acceso') await D.registrar(db, 'bot_' + accion, '', accion === 'grabar' ? { nombre: (req.body as { nombre?: string })?.nombre } : {}, req.usuario?.usuario);
  return rep.code(c).send(d);
});
app.put('/api/bot/reportes/:id', async (req, rep) => {
  const [c, d] = await B.llamar('PUT', `/reportes/${idDe(req)}`, req.body ?? {});
  // al indicar el período de las ventas, las que bajaron sin él se recuperan y se cargan
  const r = d as { tipo?: string; periodo?: { desde: string | null; hasta: string | null } | null };
  const rel = (req.body as { periodo_rel?: E.PeriodoRel | null })?.periodo_rel;
  if (c === 200 && rel && r.tipo === 'ventas' && r.periodo?.desde && r.periodo?.hasta) {
    const corregidas = await D.corregirPeriodoBot(db, dia => E.periodoRelativo(rel, dia));
    const archivo = E.recuperarVentas(rel);
    if (archivo) await E.procesar(db);
    return rep.send({ ...r, recuperado: archivo, corregidas });
  }
  return rep.code(c).send(d);
});
app.delete('/api/bot/reportes/:id', async (req, rep) => { const [c, d] = await B.llamar('DELETE', `/reportes/${idDe(req)}`); return rep.code(c).send(d); });
app.get('/api/bot/navegadores', async (req, rep) => {
  const [c, d] = await B.llamar('GET', '/navegadores' + ((req.query as Record<string, string>).refrescar ? '?refrescar=1' : ''));
  return rep.code(c).send(d);
});
app.get('/api/entrada', async () => E.estado());
app.get('/api/sistema/carpetas', async req => E.carpetasDe((req.query as Record<string, string>).ruta));
/* «Cambiar carpeta» con el selector de carpetas de Windows (el del Explorador). Sale en la pantalla de la PC de la app,
   así que solo se usa cuando la app se abre en esa misma PC; desde otra PC se usa el buscador de la app. */
let eligiendo = false;
app.post('/api/sistema/elegir-carpeta', async (req, rep) => {
  const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '');
  if (!local || process.platform !== 'win32') return rep.code(409).send({ remoto: true, error: 'El selector de Windows solo se abre en la PC de la app.' });
  if (eligiendo) return rep.code(409).send({ error: 'Ya hay una ventana para elegir carpeta abierta en la PC.' });
  eligiendo = true;
  try {
    const inicial = String((req.body as { inicial?: string })?.inicial ?? '');
    const ruta = await new Promise<string | null>((ok, mal) => {
      const p = spawn('powershell', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', join(aqui, 'herramientas', 'elegir-carpeta.ps1'),
        '-Titulo', String((req.body as { titulo?: string })?.titulo ?? '').slice(0, 120) || 'Elige la carpeta donde se guardan las hojas que baja el bot', '-Inicial', inicial], { windowsHide: true });
      let out = '', err = '';
      const reloj = setTimeout(() => { p.kill(); ok(null); }, 15 * 60_000);
      p.stdout.on('data', b => { out += String(b); }); p.stderr.on('data', b => { err += String(b); });
      p.on('error', e => { clearTimeout(reloj); mal(e); });
      p.on('close', c => { clearTimeout(reloj); if (c === 0) ok(out.trim().split(/\r?\n/).pop()?.trim() || null); else mal(new Error('No se pudo abrir el selector de carpetas: ' + err.trim().slice(0, 300))); });
    });
    return { ruta };
  } finally { eligiendo = false; }
});
app.post('/api/entrada/carpeta', async req => {
  const ruta = (req.body as { ruta?: string | null })?.ruta ?? null;
  const r = E.cambiarCarpeta(ruta);
  await B.llamar('POST', '/config', { carpeta_entrada: ruta ? E.ENTRADA : '' });   // el bot deja ahí lo que baja
  await D.registrar(db, 'carpeta_entrada', '', { ruta: E.ENTRADA }, req.usuario?.usuario);
  return r;
});

/* ---- datos nuevos en espera: «Colocar los nuevos» ---- */
app.get('/api/nuevos', async () => ({ cargas: await D.cargasEnEspera(db), lista: await P.listaEnEspera(db) }));
/** Lo último que se cargó y está en uso: por módulo (ventas + existencia) y la lista de precios del ERP. Solo lectura. */
app.get('/api/ultimas-hojas', async () => ({
  cargas: await db.q(`select distinct on (modulo) id, modulo, creado, desde::text as desde, hasta::text as hasta, dias, nombre_ventas, nombre_existencia, origen
    from cargas where colocada order by modulo, creado desc`),
  lista: (await db.q('select nombre, creado, resumen from erp_listas where colocada order by creado desc limit 1'))[0] ?? null,
}));
app.post('/api/nuevos/colocar', async req => {
  const b = (req.body ?? {}) as { cargas?: number[]; lista?: number | null };
  const cargas = b.cargas ?? (await D.cargasEnEspera(db)).map(c => c.id);
  const lista = b.lista === undefined ? (await P.listaEnEspera(db))?.id ?? null : b.lista;
  const modulos: string[] = [];
  for (const id of cargas) modulos.push(await D.colocarCarga(db, Number(id)));
  let precios = null;
  if (lista) precios = await P.colocarLista(db, Number(lista));
  await D.registrar(db, 'nuevos_colocados', '', { cargas, lista, modulos }, req.usuario?.usuario);
  return { modulos, precios };
});
app.post('/api/nuevos/descartar', async req => {
  const b = (req.body ?? {}) as { carga?: number; lista?: number };
  if (b.carga) await D.descartarCarga(db, Number(b.carga));
  if (b.lista) await P.descartarLista(db, Number(b.lista));
  return { ok: true };
});
app.post('/api/entrada/subir', async req => {
  const archivos: { nombre: string; datos: Uint8Array }[] = [];
  const campos: Record<string, string> = {};
  for await (const parte of req.parts({ limits: { files: MAX_ARCHIVOS, fileSize: MAX_MB * 1024 * 1024 } })) {
    if (parte.type === 'field') { campos[parte.fieldname] = String(parte.value ?? ''); continue; }
    const ext = extname(parte.filename).toLowerCase();
    if (!['.xlsx', '.xls'].includes(ext)) throw Object.assign(new Error(`"${parte.filename}" no es un Excel (.xlsx o .xls).`), { statusCode: 400 });
    const buf = await parte.toBuffer();
    if (parte.file.truncated) throw Object.assign(new Error(`"${parte.filename}" pasa de ${MAX_MB} MB.`), { statusCode: 400 });
    archivos.push({ nombre: parte.filename, datos: new Uint8Array(buf) });
  }
  if (!archivos.length) throw Object.assign(new Error('Elige los archivos de Excel.'), { statusCode: 400 });
  req.log.info({ archivos: archivos.map(a => `${a.nombre} (${Math.round(a.datos.length / 1024)} KB)`) }, 'importar a mano: archivos recibidos');
  const fecha = (x?: string) => (x && /^\d{4}-\d{2}-\d{2}$/.test(x) ? x : null);
  const r = await E.recibir(db, archivos, { modulo: campos.modulo ? modulo(campos.modulo) : null,
    moduloExistencia: campos.modulo_existencia ? modulo(campos.modulo_existencia) : null, desde: fecha(campos.desde), hasta: fecha(campos.hasta) });
  await D.registrar(db, 'entrada_subir', '', { archivos: archivos.map(a => a.nombre) }, req.usuario?.usuario);
  return r;
});
app.post('/api/entrada/revisar', async () => { await E.procesar(db); return E.estado(); });

app.get('/api/precios', async req => P.listar(db, modulo((req.query as Record<string, string>).modulo)));
app.get('/api/precios/costos-claro', async () => P.costosClaro(db));
app.post('/api/precios/erp', async req => {
  const parte = await req.file();
  if (!parte) throw Object.assign(new Error('Elige el archivo de precios del ERP.'), { statusCode: 400 });
  const ext = extname(parte.filename).toLowerCase();
  if (!['.xlsx', '.xls'].includes(ext)) throw Object.assign(new Error(`"${parte.filename}" no es un Excel (.xlsx o .xls).`), { statusCode: 400 });
  const buf = await parte.toBuffer();
  if (parte.file.truncated) throw Object.assign(new Error(`El archivo pasa de ${MAX_MB} MB.`), { statusCode: 400 });
  try {
    const r = await P.guardarListaErp(db, parte.filename, new Uint8Array(buf));
    await D.registrar(db, 'lista_erp', '', { archivo: parte.filename, ...r }, req.usuario?.usuario);
    return r;
  } catch (e) { const x = e as Error & { statusCode?: number }; if (!x.statusCode) x.statusCode = 400; throw x; }
});
/* ---- listas de precios por foto o PDF ---- */
app.post('/api/precios/foto/leer', async req => {
  const parte = await req.file();
  if (!parte) throw Object.assign(new Error('Elige la foto o el PDF de la lista.'), { statusCode: 400 });
  const buf = await parte.toBuffer();
  if (parte.file.truncated) throw Object.assign(new Error(`El archivo pasa de ${MAX_MB} MB.`), { statusCode: 400 });
  return FT.leerFoto(new Uint8Array(buf));
});
app.get('/api/precios/foto/:token/pagina/:n', async (req, rep) => {
  const p = req.params as { token: string; n: string };
  return rep.header('Content-Type', 'image/jpeg').header('Cache-Control', 'private, max-age=3600').send(FT.pagina(p.token, Number(p.n)));
});
app.post('/api/precios/listas', async req => {
  const r = await FT.guardarLista(db, (req.body ?? {}) as Parameters<typeof FT.guardarLista>[1]);
  const [f] = await db.q<{ nombre: string }>('select nombre from precio_fuentes where id = $1', [r.fuenteId]);
  await D.registrar(db, 'lista_foto', '', { id: r.id, suplidor: f?.nombre, cambios: r.cambios }, req.usuario?.usuario);
  return r;
});
app.get('/api/precios/fuentes/:id/listas', async req => FT.listasDe(db, idDe(req)));
app.get('/api/precios/listas/:id', async req => FT.lista(db, idDe(req)));
app.get('/api/precios/listas/:id/foto', async (req, rep) => { const f = await FT.foto(db, idDe(req)); return rep.header('Content-Type', f.tipo).header('Cache-Control', 'private, max-age=86400').send(f.datos); });
app.get('/api/precios/listas/:id/excel', async (req, rep) => {
  const x = await FT.excel(db, idDe(req));
  return rep.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    .header('Content-Disposition', `attachment; filename="${encodeURIComponent(x.nombre)}"; filename*=UTF-8''${encodeURIComponent(x.nombre)}`).send(Buffer.from(x.datos));
});
app.delete('/api/precios/listas/:id', async req => { await FT.borrarLista(db, idDe(req)); await D.registrar(db, 'lista_foto_borrada', '', { id: idDe(req) }, req.usuario?.usuario); return { ok: true }; });
app.get('/api/precios/buscar', async req => { const q = req.query as Record<string, string>; return FT.buscar(db, String(q.q ?? '').slice(0, 100), modulo(q.modulo)); });

/* ---- WhatsApp Web: trae las fotos de listas de precios de los números de los suplidores ---- */
const verQr = (req: { usuario?: { rol: string } }) => !req.usuario || req.usuario.rol === 'comprador';   // el QR vincula un teléfono: solo quien puede cambiar datos
app.get('/api/whatsapp', async req => ({ ...WA.estado(verQr(req)), numeros: await WA.numeros(db) }));
app.post('/api/whatsapp/conectar', async req => {
  const r = await WA.conectar(db, m => app.log.info(m));
  await D.registrar(db, 'whatsapp_conectar', '', {}, req.usuario?.usuario);
  return { ...r, numeros: await WA.numeros(db) };
});
app.post('/api/whatsapp/desconectar', async req => {
  const r = await WA.desconectar();
  await D.registrar(db, 'whatsapp_desconectar', '', {}, req.usuario?.usuario);
  return { ...r, numeros: await WA.numeros(db) };
});
app.post('/api/whatsapp/numeros', async req => {
  const r = await WA.agregarNumero(db, (req.body ?? {}) as Parameters<typeof WA.agregarNumero>[1]);
  await D.registrar(db, 'whatsapp_numero', '', { numero: r.numero, suplidor: r.fuenteId }, req.usuario?.usuario);
  return r;
});
app.delete('/api/whatsapp/numeros/:id', async req => {
  const n = await WA.quitarNumero(db, idDe(req));
  await D.registrar(db, 'whatsapp_numero_quitado', '', { numero: n.numero }, req.usuario?.usuario);
  return { ok: true };
});
app.post('/api/whatsapp/buscar', async req => {
  const r = await WA.buscar(db, Number((req.body as { dias?: number } | null)?.dias ?? 7), m => app.log.info(m));
  await D.registrar(db, 'whatsapp_buscar', '', { dias: r.dias, nuevas: r.nuevas, avisos: r.errores.length }, req.usuario?.usuario);
  return r;
});
app.get('/api/whatsapp/fotos', async () => WA.fotos(db));
app.get('/api/whatsapp/fotos/:id/archivo', async (req, rep) => { const f = await WA.foto(db, idDe(req)); return rep.header('Content-Type', f.tipo).header('Cache-Control', 'private, max-age=3600').send(f.datos); });
app.post('/api/whatsapp/fotos/:id/descartar', async req => { await WA.descartar(db, idDe(req)); return { ok: true }; });
app.post('/api/whatsapp/fotos/:id/leida', async req => { await WA.marcarLeida(db, idDe(req), Number((req.body as { listaId?: number } | null)?.listaId)); return { ok: true }; });
app.addHook('onClose', async () => { await WA.cerrar(); });   // cierra el Chrome de WhatsApp con el servidor

app.post('/api/precios/fuentes', async req => {
  const f = await P.crearFuente(db, req.body as { nombre: string; url: string; grupo: P.Grupo });
  await D.registrar(db, 'precio_fuente', f.grupo, { id: f.id, nombre: f.nombre }, req.usuario?.usuario);
  return f;
});
app.put('/api/precios/fuentes/:id', async req => { await P.cambiarFuente(db, idDe(req), req.body as Record<string, never>); return { ok: true }; });
app.delete('/api/precios/fuentes/:id', async req => {
  const f = await P.borrarFuente(db, idDe(req));
  await D.registrar(db, 'precio_fuente_quitada', '', { id: idDe(req), nombre: f.nombre, tipo: f.tipo }, req.usuario?.usuario);
  return { ok: true };
});
app.get('/api/precios/papelera', async req => P.papelera(db, P.grupoDe(modulo((req.query as Record<string, string>).modulo))));
app.post('/api/precios/papelera/:id/restaurar', async req => {
  const r = await P.restaurar(db, idDe(req));
  await D.registrar(db, 'precio_fuente_restaurada', '', { nombre: r.nombre }, req.usuario?.usuario);
  return r;
});
app.post('/api/precios/fuentes/:id/actualizar', async req => P.actualizarFuente(db, idDe(req)));
app.post('/api/precios/actualizar', async req => P.actualizarGrupo(db, P.grupoDe(modulo((req.body as { modulo: string }).modulo))));
/** «Nueva comparativa»: quita los precios viejos (y, si se pide, las listas por foto) y vuelve a leer los enlaces. Los suplidores se quedan. */
app.post('/api/precios/renovar', async req => {
  const b = req.body as { modulo: string; fotos?: boolean };
  const m = modulo(b.modulo);
  const r = await P.renovar(db, P.grupoDe(m), b.fotos === true);
  await D.registrar(db, 'precios_renovados', m, { fotos: b.fotos === true, leidos: r.length }, req.usuario?.usuario);
  return r;
});
/** «Revisar de nuevo»: vuelve a leer las páginas de los suplidores y trae lo nuevo, sin borrar nada de lo guardado. */
app.post('/api/precios/revisar', async req => {
  const m = modulo((req.body as { modulo: string }).modulo);
  const r = await P.actualizarGrupo(db, P.grupoDe(m));
  const cambios = r.reduce((a, x) => ({ nuevos: a.nuevos + x.cambios.nuevos, subieron: a.subieron + x.cambios.subieron, bajaron: a.bajaron + x.cambios.bajaron }), { nuevos: 0, subieron: 0, bajaron: 0 });
  await D.registrar(db, 'precios_revisados', m, { leidos: r.length, bien: r.filter(x => x.estado === 'ok').length, cambios }, req.usuario?.usuario);
  return r;
});
/** «Aceptar todos» en Por revisar: confirma varios productos de una vez, cada uno con el equipo que se eligió. */
app.put('/api/precios/items', async req => {
  const b = req.body as { modulo: string; items?: { id: number; modeloId: string }[] };
  const m = modulo(b.modulo), items = (b.items ?? []).slice(0, 2000);
  if (items.some(x => !Number.isInteger(x?.id) || !x.modeloId)) throw Object.assign(new Error('Falta el equipo de algún producto.'), { statusCode: 400 });
  for (const x of items) await P.vincular(db, x.id, m, { vinculo: 'confirmado', modeloId: String(x.modeloId) });
  await D.registrar(db, 'precios_aceptar_todos', m, { n: items.length }, req.usuario?.usuario);
  return { ok: true, n: items.length };
});
app.post('/api/precios/memoria/olvidar', async req => {
  const b = req.body as { modulo: string; huella: string };
  if (!b?.huella) throw Object.assign(new Error('Falta qué olvidar.'), { statusCode: 400 });
  await P.olvidar(db, modulo(b.modulo), String(b.huella));
  return { ok: true };
});
app.put('/api/precios/items/:id', async req => {
  const b = req.body as { modulo: string; modeloId?: string | null; vinculo: 'pendiente' | 'confirmado' | 'ignorado' };
  if (!['pendiente', 'confirmado', 'ignorado'].includes(b.vinculo)) throw Object.assign(new Error('Vínculo inválido'), { statusCode: 400 });
  await P.vincular(db, idDe(req), modulo(b.modulo), b);
  return { ok: true };
});

app.post('/api/pedidos/:id/enviado', async req => {
  const m = modulo((req.query as Record<string, string>).modulo);
  const precios = (req.body as { precios?: D.PreciosEnvio } | undefined)?.precios;
  await D.marcarEnviado(db, m, idDe(req), cobDe((req.query as Record<string, string>).cob), precios && typeof precios === 'object' ? precios : {});
  return D.pedidoActual(db, m);
});

/* En producción la misma URL sirve la web ya compilada */
const web = join(aqui, '../../web/dist');
if (existsSync(web)) {
  await app.register(estatico, { root: web });
  app.setNotFoundHandler((req, rep) => req.url.startsWith('/api/') ? rep.code(404).send({ error: 'No existe' }) : rep.sendFile('index.html'));
}

try { await app.listen({ port: PORT, host: HOST }); }
catch (e) {
  // una PC con IPv6 apagado: se escucha solo por IPv4, como antes
  if (process.env.HOST || !/EAFNOSUPPORT|EADDRNOTAVAIL/.test(String((e as NodeJS.ErrnoException).code))) throw e;
  await app.listen({ port: PORT, host: '0.0.0.0' });
}
if (process.env.RESPALDOS !== 'no') iniciarRespaldos(db, m => app.log.info(m));
P.sembrarMemoria(db).catch(e => app.log.error(e));
// papelera: lo que lleva más de 30 días se borra (al arrancar y una vez al día)
const vaciar = () => P.vaciarPapelera(db).then(n => { if (n) app.log.info(`Papelera: ${n} cosa(s) de hace más de 30 días borradas`); }).catch(e => app.log.error(e));
vaciar(); setInterval(vaciar, 24 * 60 * 60 * 1000);
FT.dejarSoloLaNueva(db).catch(e => app.log.error(e));
if (process.env.ENTRADA !== 'no') E.iniciarVigilancia(db, m => app.log.info(m));
B.iniciarBot(m => app.log.info(m)).catch(e => app.log.error(e));
if (process.env.WHATSAPP !== 'no') WA.arrancarSiHaySesion(db, m => app.log.info(m));   // si quedó vinculado, se reconecta solo
// precios de suplidores: cada 3 horas se leen los enlaces que no se leen hace más de 20 horas (una vez al día)
if (process.env.PRECIOS_AUTO !== 'no') {
  const leer = () => P.actualizarVencidas(db, m => app.log.info(m)).catch(e => app.log.error(e));
  setTimeout(leer, 2 * 60 * 1000); setInterval(leer, 3 * 60 * 60 * 1000);
}
console.log(`Asistente de Compras en http://localhost:${PORT}  (base de datos: ${db.tipo})`);
