/* Cliente de la API de la web de Luis (docs/api-luis.md).
   El navegador habla con este servidor y este servidor habla con Luis: la llave (LUIS_API_LLAVE en app\.env) nunca sale de aquí,
   ni en las respuestas al navegador ni en los registros. Si Luis no responde, el resto del Asistente sigue igual. */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { idTrasladoValido, imeiValido, problemaSugerencias, sugerenciasDeAceptados, unirSugerencias, LUIS_MAX_NOTA, type RespuestaSugerencias, type SugerenciaLuis } from '@baldera/core/luis';
import type { Db } from './db.ts';
import { repartoAuto, todosLosTraslados } from '@baldera/core/calculo';
import { titulo } from '@baldera/core/colores';
import { MODULOS, type Modulo } from '@baldera/core/tipos';
import { aceptados, analisis, contexto, pedidoActual, registrar, tiendas } from './datos.ts';

export interface OpcionesLuis { fetch?: typeof fetch; ms?: number }

const conf = () => ({ url: (process.env.LUIS_API_URL || '').trim().replace(/\/+$/, ''), llave: (process.env.LUIS_API_LLAVE || '').trim() });
/** En local (las dos webs en la misma PC) no hay llave: basta la dirección. La llave volverá cuando la API salga a internet. */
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

/** Llama a la API de Luis. Devuelve los datos o lanza ErrorLuis con un mensaje para mostrar (nunca con la llave). */
export async function llamarLuis<T>(metodo: string, ruta: string, cuerpo?: unknown, o: OpcionesLuis = {}): Promise<T> {
  const { url, llave } = conf();
  if (!url) throw new ErrorLuis(503, 'La conexión con Luis no está configurada: falta LUIS_API_URL en app\\.env.');
  let r: Response;
  try {
    r = await (o.fetch ?? fetch)(url + ruta, {
      method: metodo, redirect: 'error', signal: AbortSignal.timeout(o.ms ?? 10_000),
      headers: { 'X-Sistema': 'jackson', ...(llave ? { Authorization: `Bearer ${llave}` } : {}), Accept: 'application/json', ...(cuerpo !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: cuerpo !== undefined ? JSON.stringify(cuerpo) : undefined,
    });
  } catch (e) {
    throw new ErrorLuis(503, (e as Error)?.name === 'TimeoutError' ? 'Sin conexión con Luis: no respondió en 10 segundos.' : 'Sin conexión con Luis.');
  }
  let datos: unknown = null;
  try { datos = await r.json(); } catch { /* sin cuerpo o no es JSON */ }
  if (r.ok) return datos as T;
  const d = datos as { detail?: unknown; errores?: unknown } | null;
  const detalle = typeof d?.detail === 'string' ? d.detail.slice(0, 500) : '';
  const errores = Array.isArray(d?.errores) ? (d.errores as { campo?: unknown; motivo?: unknown }[]).slice(0, 20).map(x => ({ campo: String(x?.campo ?? ''), motivo: String(x?.motivo ?? '') })) : undefined;
  switch (r.status) {
    // 401 de Luis no se pasa como 401: el navegador lo tomaría como que se cerró la sesión del Asistente
    case 401: throw new ErrorLuis(502, llave
      ? 'Luis no aceptó la llave. Si la web de Luis está en esta PC, deja LUIS_API_LLAVE vacía en app\\.env; si no, pídele una nueva.'
      : 'Luis no reconoció al Asistente (falta X-Sistema o su web pide llave).');
    case 403: throw new ErrorLuis(403, detalle || 'Jackson no puede hacer eso en la web de Luis.');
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
     - lo que compras: del almacén a cada tienda según el reparto del pedido. */
  app.post('/api/luis/enviar-aceptados', ruta(async req => {
    const n = Number((req.body as { cob?: unknown } | null)?.cob), cob = isFinite(n) && n > 0 && n <= 365 ? n : 15;
    return enviar(await listaParaLuis(cob), req);
  }));

  async function listaParaLuis(cob: number): Promise<SugerenciaLuis[]> {
    const T = await tiendas(db), acc = await aceptados(db), filas: SugerenciaLuis[] = [];
    for (const m of Object.keys(MODULOS) as Modulo[]) {
      const an = await analisis(db, m, cob), deM = acc.filter(x => x.modulo === m);
      if (!an.modelos.length) { filas.push(...sugerenciasDeAceptados(T, deM)); continue; }   // sin reporte cargado: va tal cual
      const ctx = await contexto(db, an), p = await pedidoActual(db, m);
      const lineas = Object.fromEntries(p.lineas.map(l => [l.codigo, l]));
      const hoy = new Set(todosLosTraslados(ctx, an.modelos, lineas, false).flatMap(x => x.moves.map(mv => `${mv.codigo}|${ctx.tiendas[mv.de].id}|${ctx.tiendas[mv.a].id}`)));
      filas.push(...sugerenciasDeAceptados(T, deM.filter(x => hoy.has(`${x.codigo}|${x.de}|${x.a}`))));
      const almacen = ctx.tiendas.find(t => t.zona === 'Almacén');
      if (!almacen) continue;
      for (const l of p.lineas) {
        if (!(l.cantidad > 0)) continue;
        const g = an.modelos.find(x => x.variantes.some(v => v.codigo === l.codigo)), v = g?.variantes.find(x => x.codigo === l.codigo);
        if (!g || !v) continue;
        const reparto: [number, number][] = l.reparto
          ? Object.entries(l.reparto).map(([id, q]) => [Number(id), Number(q)])
          : Object.entries(repartoAuto(ctx, g, v.color, l.cantidad)).map(([i, q]) => [ctx.tiendas[Number(i)]?.id ?? -1, q]);
        for (const [id, q] of reparto) {
          const t = ctx.tiendas.find(x => x.id === id);
          if (!t || t.id === almacen.id || !(q > 0)) continue;
          filas.push({ codigo: l.codigo, desde: almacen.erp, hacia: t.erp, cantidad: Math.min(999, Math.round(q)), modelo: `${titulo(g.nombre)} ${v.color}`.trim().slice(0, 200), nota: 'Compra (pedido)' });
        }
      }
    }
    return unirSugerencias(filas);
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
