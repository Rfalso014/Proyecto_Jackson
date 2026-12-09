/* Cliente de la API de la web de Luis (docs/api-luis.md).
   El navegador habla con este servidor y este servidor habla con Luis: la llave (LUIS_API_LLAVE en app\.env) nunca sale de aquí,
   ni en las respuestas al navegador ni en los registros. Si Luis no responde, el resto del Asistente sigue igual. */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { idTrasladoValido, imeiValido, problemaSugerencias, sugerenciasDeRuta, unirSugerencias, LUIS_MAX_NOTA, type RespuestaSugerencias, type SugerenciaLuis } from '@baldera/core/luis';
import type { Db } from './db.ts';
import { itemsRuta, registrar, tiendas } from './datos.ts';

export interface OpcionesLuis { fetch?: typeof fetch; ms?: number }

// LUIS_API es el nombre que usa la guía de Luis (CONEXION_JACKSON.md); LUIS_API_URL, el de siempre aquí
const conf = () => ({ url: (process.env.LUIS_API_URL || process.env.LUIS_API || '').trim().replace(/\/+$/, ''), llave: (process.env.LUIS_API_LLAVE || '').trim() });
/** Dos formas de entrar (CONEXION_JACKSON.md de Luis):
 *  - En la PC de Luis (http://127.0.0.1:8002/api/v1): sin llave, con «X-Sistema: jackson».
 *  - Desde otra PC de la oficina (http://10.0.0.158:8002/api/v1, solo red local): con la llave de Jackson en cada pedido. */
export const configurada = () => !!conf().url;
export const conLlave = () => !!conf().llave;
/** La dirección para mostrar, sin usuario, clave ni parámetros. */
export function direccion(): string {
  const { url } = conf(); if (!url) return '';
  try { const u = new URL(url); u.username = ''; u.password = ''; u.search = ''; u.hash = ''; return u.toString().replace(/\/$/, ''); }
  catch { return '(dirección no válida)'; }
}

export class ErrorLuis extends Error {
  constructor(public status: number, mensaje: string, public errores?: { campo: string; motivo: string }[]) { super(mensaje); }
}
const malo = (m: string) => new ErrorLuis(400, m);

/* Luis bloquea 15 min después de 10 llaves malas. Si dice que la llave no sirve, no se le vuelve a probar esa misma llave
   en 15 min (los avisos se piden cada 45 s y la bloquearían). Se guarda solo una huella, no la llave. */
const PAUSA_LLAVE_MS = 15 * 60_000;
let llaveMala: { huella: string; hasta: number } | null = null;
const huella = (llave: string) => { let h = 0; for (const c of llave) h = (h * 31 + c.charCodeAt(0)) | 0; return `${llave.length}:${h}`; };
/** Solo para las pruebas. */
export const olvidarLlaveMala = () => { llaveMala = null; };
const MSG_LLAVE_MALA = 'Luis no aceptó la llave de Jackson. Pídele a Luis una nueva (Configuración → Carlos y Jackson → Llave de Jackson), ponla en LUIS_API_LLAVE en app\\.env y reinicia la web.';
const esLocal = (url: string) => { try { return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname); } catch { return false; } };

/** Llama a la API de Luis. Devuelve los datos o lanza ErrorLuis con un mensaje para mostrar (nunca con la llave). */
export async function llamarLuis<T>(metodo: string, ruta: string, cuerpo?: unknown, o: OpcionesLuis = {}): Promise<T> {
  const { url, llave } = conf();
  if (!url) throw new ErrorLuis(503, 'La conexión con Luis no está configurada: falta LUIS_API_URL en app\\.env.');
  if (llave && llaveMala && llaveMala.huella === huella(llave) && Date.now() < llaveMala.hasta)
    throw new ErrorLuis(502, `${MSG_LLAVE_MALA} (Para no bloquearla, esta misma llave no se vuelve a probar hasta las ${new Date(llaveMala.hasta).toLocaleTimeString('es-DO', { hour: 'numeric', minute: '2-digit' })}.)`);
  let r: Response;
  try {
    r = await (o.fetch ?? fetch)(url + ruta, {
      method: metodo, redirect: 'error', signal: AbortSignal.timeout(o.ms ?? 10_000),
      // con llave va solo la llave (desde otra PC); sin llave, «X-Sistema: jackson» (solo sirve dentro de la PC de Luis)
      headers: { ...(llave ? { Authorization: `Bearer ${llave}` } : { 'X-Sistema': 'jackson' }), Accept: 'application/json', ...(cuerpo !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: cuerpo !== undefined ? JSON.stringify(cuerpo) : undefined,
    });
  } catch (e) {
    const pista = esLocal(url) ? '' : ' Revisa que la PC de Luis esté encendida, con su web abierta, y que esta PC esté en la red de la oficina (cable o Wi-Fi; por Tailscale o internet no entra).';
    throw new ErrorLuis(503, ((e as Error)?.name === 'TimeoutError' ? 'Sin conexión con Luis: no respondió en 10 segundos.' : 'Sin conexión con Luis.') + pista);
  }
  let datos: unknown = null;
  try { datos = await r.json(); } catch { /* sin cuerpo o no es JSON */ }
  if (r.ok) return datos as T;
  const d = datos as { detail?: unknown; errores?: unknown } | null;
  const detalle = typeof d?.detail === 'string' ? d.detail.slice(0, 500) : '';
  const errores = Array.isArray(d?.errores) ? (d.errores as { campo?: unknown; motivo?: unknown }[]).slice(0, 20).map(x => ({ campo: String(x?.campo ?? ''), motivo: String(x?.motivo ?? '') })) : undefined;
  switch (r.status) {
    // 401 de Luis no se pasa como 401: el navegador lo tomaría como que se cerró la sesión del Asistente
    case 401:
      if (llave) { llaveMala = { huella: huella(llave), hasta: Date.now() + PAUSA_LLAVE_MS }; throw new ErrorLuis(502, MSG_LLAVE_MALA); }
      throw new ErrorLuis(502, esLocal(url)
        ? 'Luis no reconoció a la web de Jackson (falta X-Sistema o su web ahora pide llave).'
        : 'Luis pide la llave: desde otra PC hace falta. Pídele a Luis la llave de Jackson y ponla en LUIS_API_LLAVE en app\\.env (nunca en el código).');
    // p. ej. «solo puede entrar por la red local» (llegó por Tailscale o internet)
    case 403: throw new ErrorLuis(403, detalle ? `Luis: ${detalle}` : 'Jackson no puede hacer eso en la web de Luis.');
    case 422: throw new ErrorLuis(422, detalle || 'Luis dice que los datos no son válidos.', errores);
    case 429: throw new ErrorLuis(429, 'Demasiados pedidos a Luis: espera un minuto y vuelve a intentar.');
    default: throw new ErrorLuis(r.status >= 500 ? 502 : r.status, detalle || `La web de Luis respondió con error ${r.status}.`);
  }
}

/* ---------- validaciones (lo mismo que valida Luis, para no mandarle basura) ---------- */
const texto = (x: unknown, campo: string, max: number) => {
  if (typeof x !== 'string' || !x.trim()) throw malo(`Falta ${campo}.`);
  if (x.length > max) throw malo(`${campo[0].toUpperCase() + campo.slice(1)} es muy largo.`);
  return x.trim();
};
const nota = (x: unknown) => {
  if (x == null || x === '') return undefined;
  if (typeof x !== 'string' || x.length > LUIS_MAX_NOTA) throw malo(`La nota pasa de ${LUIS_MAX_NOTA} letras.`);
  return x.trim();
};
const idManual = (x: unknown) => { if (typeof x !== 'string' || !/^\d{1,10}$/.test(x)) throw malo('Ese traslado no se puede cambiar desde aquí.'); return x; };
const ESTADOS = ['pendiente', 'hecho', 'cancelado'] as const;

export function registrarLuis(app: FastifyInstance, db: Db, o: OpcionesLuis = {}) {
  const luis = <T>(metodo: string, ruta: string, cuerpo?: unknown) => llamarLuis<T>(metodo, ruta, cuerpo, o);
  /** Envuelve una ruta: los errores de Luis salen con su mensaje (y los campos del 422). */
  const ruta = (fn: (req: FastifyRequest) => Promise<unknown>) => async (req: FastifyRequest, rep: FastifyReply) => {
    try { return await fn(req); }
    catch (e) {
      if (e instanceof ErrorLuis) return rep.code(e.status).send({ error: e.message, ...(e.errores ? { errores: e.errores } : {}) });
      throw e;
    }
  };
  const quien = (req: FastifyRequest) => req.usuario?.usuario;
  const ultimoEnvio = async () => (await db.q<{ cuando: string; filas: number; equipos: number; ok: boolean; recibidas: number | null; cambiaron: boolean | null; mensaje: string }>(
    'select cuando, filas, equipos, ok, recibidas, cambiaron, mensaje from luis_envios order by id desc limit 1'))[0] ?? null;

  app.get('/api/luis/estado', async () => {
    const base = { configurada: configurada(), conLlave: conLlave(), direccion: direccion(), ultimoEnvio: await ultimoEnvio() };
    if (!base.configurada) return { ...base, conectado: false, nombre: null, permisos: [], error: null };
    try {
      const s = await luis<{ nombre?: string; permisos?: string[] }>('GET', '/salud');
      return { ...base, conectado: true, nombre: s?.nombre ?? null, permisos: Array.isArray(s?.permisos) ? s.permisos : [], error: null };
    } catch (e) {
      return { ...base, conectado: false, nombre: null, permisos: [], error: e instanceof ErrorLuis ? e.message : 'Sin conexión con Luis.' };
    }
  });

  app.put('/api/luis/sugerencias', ruta(async req => {
    const lista = (req.body as { sugerencias?: unknown })?.sugerencias;
    if (!Array.isArray(lista)) throw malo('Falta la lista de sugerencias.');
    const mala = lista.findIndex(f => !f || typeof f !== 'object' || typeof f.cantidad !== 'number' || typeof f.codigo !== 'string' || typeof f.desde !== 'string' || typeof f.hacia !== 'string');
    if (mala >= 0) throw malo(`Fila ${mala + 1}: no es válida.`);
    // solo los campos que acepta Luis (rechaza los de más con 422); los repetidos se suman
    const filas = unirSugerencias(lista as SugerenciaLuis[])
      .map(f => ({ codigo: f.codigo, desde: f.desde, hacia: f.hacia, cantidad: f.cantidad, ...(f.modelo ? { modelo: f.modelo } : {}), ...(f.nota ? { nota: f.nota } : {}) }));
    return enviar(filas, req);
  }));

  /* Envía a Luis lo que Jackson aceptó en «Qué mover» (todos los módulos juntos: cada envío reemplaza el anterior en la web de Luis). */
  /* «Enviar a Luis»: lo mismo que se ve en la Ruta, de todos los módulos:
     - lo que aceptaste en «Mover» (sin lo que ya no sale en las sugerencias de hoy),
     - lo que compras: del almacén a cada tienda según el reparto del pedido,
     - los equipos por vencer que se devuelven a una oficina de Claro. */
  app.post('/api/luis/enviar-aceptados', ruta(async req => {
    const n = Number((req.body as { cob?: unknown } | null)?.cob), cob = isFinite(n) && n > 0 && n <= 365 ? n : 15;
    return enviar(await listaParaLuis(cob), req);
  }));

  /** Lo mismo que la Ruta (los tres módulos), en el formato de Luis. */
  async function listaParaLuis(cob: number): Promise<SugerenciaLuis[]> {
    return sugerenciasDeRuta(await tiendas(db), await itemsRuta(db, cob));
  }

  async function enviar(filas: SugerenciaLuis[], req: FastifyRequest) {
    const problema = problemaSugerencias(filas);
    if (problema) throw malo(problema);
    const equipos = filas.reduce((s, f) => s + f.cantidad, 0);
    try {
      const r = await luis<RespuestaSugerencias>('PUT', '/sugerencias', { sugerencias: filas });
      await db.q('insert into luis_envios (filas, equipos, ok, recibidas, cambiaron, usuario) values ($1,$2,true,$3,$4,$5)', [filas.length, equipos, r?.recibidas ?? null, r?.cambiaron ?? null, quien(req) ?? null]);
      await registrar(db, 'luis_sugerencias', '', { filas: filas.length, equipos, cambiaron: r?.cambiaron ?? null }, quien(req));
      return r;
    } catch (e) {
      await db.q('insert into luis_envios (filas, equipos, ok, mensaje, usuario) values ($1,$2,false,$3,$4)', [filas.length, equipos, (e as Error).message.slice(0, 500), quien(req) ?? null]);
      throw e;
    }
  }

  app.get('/api/luis/traslados', ruta(async req => {
    const e = (req.query as { estado?: string }).estado || 'pendiente';
    if (![...ESTADOS, 'todos'].includes(e)) throw malo('Estado no válido.');
    return luis('GET', `/traslados?estado=${e}`);
  }));

  app.post('/api/luis/traslados', ruta(async req => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    if (!imeiValido(b.imei)) throw malo('El IMEI tiene que tener 15 dígitos.');
    const desde = texto(b.desde, 'la tienda de salida', 80), hacia = texto(b.hacia, 'la tienda de llegada', 80);
    if (desde.toUpperCase() === hacia.toUpperCase()) throw malo('Sale y llega a la misma tienda.');
    if (typeof b.id_envio !== 'string' || !/^[0-9a-f-]{36}$/i.test(b.id_envio)) throw malo('Falta el identificador del envío.');
    const n = nota(b.nota);
    const r = await luis('POST', '/traslados', { imei: b.imei, desde, hacia, ...(n ? { nota: n } : {}), id_envio: b.id_envio });
    await registrar(db, 'luis_traslado', '', { accion: 'nuevo', imei: b.imei, desde, hacia }, quien(req));
    return r;
  }));

  app.patch('/api/luis/traslados/:id', ruta(async req => {
    const id = idManual((req.params as { id: string }).id), b = (req.body ?? {}) as Record<string, unknown>;
    const cambio: Record<string, string> = {};
    if (b.desde !== undefined) cambio.desde = texto(b.desde, 'la tienda de salida', 80);
    if (b.hacia !== undefined) cambio.hacia = texto(b.hacia, 'la tienda de llegada', 80);
    if (b.nota !== undefined) cambio.nota = nota(b.nota) ?? '';
    if (!Object.keys(cambio).length) throw malo('No hay nada que cambiar.');
    if (cambio.desde && cambio.hacia && cambio.desde.toUpperCase() === cambio.hacia.toUpperCase()) throw malo('Sale y llega a la misma tienda.');
    const r = await luis('PATCH', `/traslados/${id}`, cambio);
    await registrar(db, 'luis_traslado', '', { accion: 'cambio', id, ...cambio }, quien(req));
    return r;
  }));

  app.put('/api/luis/traslados/:id/estado', ruta(async req => {
    const id = idManual((req.params as { id: string }).id), estado = (req.body as { estado?: string })?.estado;
    if (!ESTADOS.includes(estado as typeof ESTADOS[number])) throw malo('Estado no válido.');
    const r = await luis('PUT', `/traslados/${id}/estado`, { estado });
    await registrar(db, 'luis_traslado', '', { accion: estado, id }, quien(req));
    return r;
  }));

  // marcar CUALQUIER traslado como hecho (por IMEI o sugerido); hecho: false lo deshace (Luis decide si se puede)
  app.put('/api/luis/traslados/hecho', ruta(async req => {
    const b = (req.body ?? {}) as { id?: unknown; hecho?: unknown };
    if (!idTrasladoValido(b.id)) throw malo('Ese traslado no es válido.');
    if (b.hecho !== undefined && typeof b.hecho !== 'boolean') throw malo('«hecho» tiene que ser sí o no.');
    const id = typeof b.id === 'string' && /^\d+$/.test(b.id) ? Number(b.id) : b.id;
    const r = await luis('PUT', '/traslados/hecho', { id, ...(b.hecho === false ? { hecho: false } : {}) });
    await registrar(db, 'luis_traslado', '', { accion: b.hecho === false ? 'deshecho' : 'hecho', id }, quien(req));
    return r;
  }));

  app.get('/api/luis/vencimientos', ruta(async () => luis('GET', '/vencimientos')));
  app.get('/api/luis/mover', ruta(async () => luis('GET', '/mover?geo=false')));
  app.get('/api/luis/avisos', ruta(async req => {
    const n = Number((req.query as { despues_de?: string }).despues_de ?? 0);
    if (!Number.isInteger(n) || n < 0) throw malo('Número de aviso no válido.');
    return luis('GET', `/avisos?despues_de=${n}`);
  }));
}
