/* Cliente de la API de la web de Luis (docs/api-luis.md).
   El navegador habla con este servidor y este servidor habla con Luis: la llave (LUIS_API_LLAVE en app\.env) nunca sale de aquí,
   ni en las respuestas al navegador ni en los registros. Si Luis no responde, el resto del Asistente sigue igual. */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { hostname, networkInterfaces } from 'node:os';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { claveLuis, hechosDeLuis, idTrasladoValido, imeiValido, problemaSugerencias, sugerenciasDeRuta, unirSugerencias, LUIS_MAX_NOTA, type RespuestaSugerencias, type SugerenciaLuis, type TrasladoLuis } from '@baldera/core/luis';
import type { Modulo } from '@baldera/core/tipos';
import type { Db } from './db.ts';
import { aceptados, guardarAceptado, itemsRuta, registrar, tiendas } from './datos.ts';

export interface OpcionesLuis {
  fetch?: typeof fetch; ms?: number;
  /** Envío automático de la Ruta a Luis. false = apagado (pruebas). Por defecto espera 20 s sin cambios y revisa cada 5 min. */
  auto?: false | { esperaMs?: number; revisionMs?: number };
}

/* De dónde sale la conexión: lo que se puso en Ajustes (tabla conexion_luis, guardado en el servidor) o, si no hay, el .env.
   LUIS_API es el nombre que usa la guía de Luis (CONEXION_JACKSON.md); LUIS_API_URL, el de siempre aquí. */
let deAjustes: { url: string; llave: string } | null = null;
const limpiarUrl = (u: string) => u.trim().replace(/\/+$/, '');
// En Ajustes solo va la dirección; la llave (si alguna vez hace falta) solo puede venir del .env, nunca de la web.
const conf = () => ({ url: limpiarUrl(deAjustes ? deAjustes.url : process.env.LUIS_API_URL || process.env.LUIS_API || ''), llave: (process.env.LUIS_API_LLAVE || '').trim() });
/** Solo para las pruebas. */
export const olvidarConexionDeAjustes = () => { deAjustes = null; };
export const origenConexion = (): 'ajustes' | 'env' | null => deAjustes ? 'ajustes' : conf().url ? 'env' : null;
/** Dos formas de entrar (CONEXION_JACKSON.md de Luis):
 *  - En la PC de Luis (http://127.0.0.1:8002/api/v1): sin llave, con «X-Sistema: jackson».
 *  - Desde otra PC de la oficina (http://10.0.0.138:8002/api/v1, solo red local): con la llave de Jackson en cada pedido. */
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

/** Si la dirección de Luis es esta misma PC (una de sus IP, p. ej. 10.0.0.138, o su nombre), se entra por 127.0.0.1:
 *  así Luis ve a Jackson «dentro de su PC» y no le pide llave (por la IP de la red la trataría como otra computadora). */
export function destinoLuis(url: string): string {
  try {
    const u = new URL(url), h = u.hostname.toLowerCase();
    if (esLocal(url)) return url;
    const propias = new Set<string>([hostname().toLowerCase()]);
    for (const lista of Object.values(networkInterfaces())) for (const d of lista ?? []) propias.add(d.address.toLowerCase());
    if (!propias.has(h)) return url;
    u.hostname = '127.0.0.1';
    return u.toString().replace(/\/+$/, '');
  } catch { return url; }
}

/* Desde otra PC sin llave, la API de Luis responde 401. Lo de Jackson igual le llega por el «Enlace para Luis» (su web lo lee),
   así que eso no es un error del envío: se deja de intentar por la API un rato (10 min) y se dice que va por el enlace. */
let soloEnlaceHasta = 0;
export const soloPorEnlace = () => Date.now() < soloEnlaceHasta;
export const olvidarSoloEnlace = () => { soloEnlaceHasta = 0; };

/** Llama a la API de Luis. Devuelve los datos o lanza ErrorLuis con un mensaje para mostrar (nunca con la llave). */
export async function llamarLuis<T>(metodo: string, ruta: string, cuerpo?: unknown, o: OpcionesLuis = {}): Promise<T> {
  const { url, llave } = conf();
  if (!url) throw new ErrorLuis(503, 'La conexión con Luis no está configurada: falta LUIS_API_URL en app\\.env.');
  const destino = destinoLuis(url);
  if (llave && llaveMala && llaveMala.huella === huella(llave) && Date.now() < llaveMala.hasta)
    throw new ErrorLuis(502, `${MSG_LLAVE_MALA} (Para no bloquearla, esta misma llave no se vuelve a probar hasta las ${new Date(llaveMala.hasta).toLocaleTimeString('es-DO', { hour: 'numeric', minute: '2-digit' })}.)`);
  let r: Response;
  try {
    r = await (o.fetch ?? fetch)(destino + ruta, {
      method: metodo, redirect: 'error', signal: AbortSignal.timeout(o.ms ?? 10_000),
      // con llave va solo la llave (desde otra PC); sin llave, «X-Sistema: jackson» (solo sirve dentro de la PC de Luis)
      headers: { ...(llave ? { Authorization: `Bearer ${llave}` } : { 'X-Sistema': 'jackson' }), Accept: 'application/json', ...(cuerpo !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: cuerpo !== undefined ? JSON.stringify(cuerpo) : undefined,
    });
  } catch (e) {
    const pista = esLocal(destino) ? '' : ' Revisa que la PC de Luis esté encendida, con su web abierta, y que esta PC esté en la red de la oficina (cable o Wi-Fi; por Tailscale o internet no entra).';
    throw new ErrorLuis(503, ((e as Error)?.name === 'TimeoutError' ? 'Sin conexión con Luis: no respondió en 10 segundos.' : 'Sin conexión con Luis.') + pista);
  }
  let datos: unknown = null;
  try { datos = await r.json(); } catch { /* sin cuerpo o no es JSON */ }
  if (r.ok) { if (!llave) soloEnlaceHasta = 0; return datos as T; }
  const d = datos as { detail?: unknown; errores?: unknown } | null;
  const detalle = typeof d?.detail === 'string' ? d.detail.slice(0, 500) : '';
  const errores = Array.isArray(d?.errores) ? (d.errores as { campo?: unknown; motivo?: unknown }[]).slice(0, 20).map(x => ({ campo: String(x?.campo ?? ''), motivo: String(x?.motivo ?? '') })) : undefined;
  switch (r.status) {
    // 401 de Luis no se pasa como 401: el navegador lo tomaría como que se cerró la sesión del Asistente
    case 401:
      if (llave) { llaveMala = { huella: huella(llave), hasta: Date.now() + PAUSA_LLAVE_MS }; throw new ErrorLuis(502, MSG_LLAVE_MALA); }
      if (esLocal(destino)) throw new ErrorLuis(502, 'Luis no reconoció a la web de Jackson (falta X-Sistema o su web ahora pide llave).');
      soloEnlaceHasta = Date.now() + 10 * 60_000;
      throw new ErrorLuis(502, 'Desde esta PC la API de Luis no deja entrar sin llave, así que aquí no se ven sus traslados ni avisos. Lo de Jackson igual le llega a Luis por el «Enlace para Luis» (Ajustes), que su web lee sola.');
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
  const ultimoEnvio = async () => (await db.q<{ cuando: string; filas: number; equipos: number; ok: boolean; recibidas: number | null; cambiaron: boolean | null; mensaje: string; automatico: boolean }>(
    'select cuando, filas, equipos, ok, recibidas, cambiaron, mensaje, automatico from luis_envios order by id desc limit 1'))[0] ?? null;
  const estadoAuto = () => ({ activo: autoActivo(), error: auto.error, esperando: !!auto.timer || auto.corriendo });

  /* ---------- Conexión puesta desde Ajustes (recibir y enviar desde cualquier PC) ----------
     Solo se pega la dirección de la API de Luis (sin llave); se guarda en el servidor y tiene prioridad sobre el .env.
     Lo de Jackson le llega a Luis también por el «Enlace para Luis», que su web lee sola. */
  const cargada = (async () => {
    try { const r = (await db.q<{ url: string; llave: string }>('select url, llave from conexion_luis where id = 1'))[0]; if (r) deAjustes = r; }
    catch { /* base vieja sin la tabla: se usa el .env */ }
  })();

  app.put('/api/luis/conexion', ruta(async req => {
    await cargada;
    // solo la dirección (decisión del usuario, 9 dic 2026: «quita la llave, simplemente URL»)
    const b = (req.body ?? {}) as { url?: unknown };
    const url = typeof b.url === 'string' ? limpiarUrl(b.url) : '';
    let u: URL;
    try { u = new URL(url); } catch { throw malo('La dirección no es válida. Debe ser como http://10.0.0.138:8002/api/v1'); }
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.search || u.hash || url.length > 300)
      throw malo('La dirección no es válida. Debe ser como http://10.0.0.138:8002/api/v1 (sin usuario, clave ni «?»).');
    await db.q(`insert into conexion_luis (id, url, llave) values (1, $1, '') on conflict (id) do update set url = excluded.url, llave = '', actualizado = now()`, [url]);
    deAjustes = { url, llave: '' };
    olvidarLlaveMala(); olvidarSoloEnlace();
    auto.huellaFallo = null; auto.error = null;
    await registrar(db, 'luis_conexion', '', { direccion: direccion() }, quien(req));
    programar(3_000);   // con la conexión nueva, manda la Ruta si cambió
    return { ok: true };
  }));

  app.delete('/api/luis/conexion', ruta(async req => {
    await cargada;
    await db.q('delete from conexion_luis where id = 1');
    deAjustes = null;
    olvidarLlaveMala(); olvidarSoloEnlace();
    await registrar(db, 'luis_conexion_quitada', '', {}, quien(req));
    return { ok: true };
  }));

  app.get('/api/luis/estado', async () => {
    await cargada;
    const base = { configurada: configurada(), conLlave: conLlave(), direccion: direccion(), origen: origenConexion(), ultimoEnvio: await ultimoEnvio(), auto: estadoAuto() };
    if (!base.configurada) return { ...base, conectado: false, nombre: null, permisos: [], error: null };
    try {
      const s = await luis<{ nombre?: string; permisos?: string[] }>('GET', '/salud');
      return { ...base, conectado: true, soloEnlace: false, enlaceLeido: ultimaLectura, nombre: s?.nombre ?? null, permisos: Array.isArray(s?.permisos) ? s.permisos : [], error: null };
    } catch (e) {
      return { ...base, conectado: false, soloEnlace: soloPorEnlace(), enlaceLeido: ultimaLectura, nombre: null, permisos: [], error: e instanceof ErrorLuis ? e.message : 'Sin conexión con Luis.' };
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
    return enviar(filas, quien(req) ?? null);
  }));

  /* Envía a Luis lo que Jackson aceptó en «Qué mover» (todos los módulos juntos: cada envío reemplaza el anterior en la web de Luis). */
  /* «Enviar a Luis»: lo mismo que se ve en la Ruta, de todos los módulos:
     - lo que aceptaste en «Mover» (sin lo que ya no sale en las sugerencias de hoy),
     - lo que compras: del almacén a cada tienda según el reparto del pedido,
     - los equipos por vencer que se devuelven a una oficina de Claro. */
  app.post('/api/luis/enviar-aceptados', ruta(async req => {
    const n = Number((req.body as { cob?: unknown } | null)?.cob), cob = isFinite(n) && n > 0 && n <= 365 ? n : 15;
    await guardarCob(cob);
    return enviar(await listaParaLuis(cob), quien(req) ?? null);
  }));

  /** Lo mismo que la Ruta (los tres módulos), en el formato de Luis. */
  async function listaParaLuis(cob: number): Promise<SugerenciaLuis[]> {
    return sugerenciasDeRuta(await tiendas(db), await itemsRuta(db, cob));
  }

  const huellaDe = (filas: SugerenciaLuis[]) => createHash('sha256').update(JSON.stringify(filas)).digest('hex');

  async function enviar(filas: SugerenciaLuis[], usuario: string | null, automatico = false) {
    const problema = problemaSugerencias(filas);
    if (problema) throw malo(problema);
    const equipos = filas.reduce((s, f) => s + f.cantidad, 0), huella = huellaDe(filas);
    try {
      const r = await luis<RespuestaSugerencias>('PUT', '/sugerencias', { sugerencias: filas });
      await db.q('insert into luis_envios (filas, equipos, ok, recibidas, cambiaron, usuario, huella, automatico) values ($1,$2,true,$3,$4,$5,$6,$7)',
        [filas.length, equipos, r?.recibidas ?? null, r?.cambiaron ?? null, usuario, huella, automatico]);
      await registrar(db, automatico ? 'luis_sugerencias_auto' : 'luis_sugerencias', '', { filas: filas.length, equipos, cambiaron: r?.cambiaron ?? null }, usuario ?? undefined);
      auto.huellaOk = huella; auto.huellaFallo = null; auto.error = null;
      return r;
    } catch (e) {
      if (!(automatico && soloPorEnlace()))   // sin llave desde otra PC: va por el enlace, no es un envío fallido
        await db.q('insert into luis_envios (filas, equipos, ok, mensaje, usuario, huella, automatico) values ($1,$2,false,$3,$4,$5,$6)',
          [filas.length, equipos, (e as Error).message.slice(0, 500), usuario, huella, automatico]);
      throw e;
    }
  }

  /* ---------- Envío automático (pedido del usuario, 9 dic 2026) ----------
     A medida que Jackson hace cosas (acepta o quita en «Mover», compra, cambia el reparto, devuelve a Claro…) la Ruta se le
     manda sola a Luis por la API, igual que con el botón:
     - después de cada cambio en esta web se esperan unos segundos sin cambios, para juntar varios en un solo envío;
     - cada 5 min se revisa también por si cambió algo sin pasar por la web (un reporte nuevo que llegó solo, el día);
     - solo se manda si la lista es distinta de la última que Luis recibió (huella), así no le llegan avisos repetidos;
     - antes se quita de lo aceptado lo que Luis, Carlos o Jackson ya marcaron hecho (como hace el botón), para no revivirlo;
     - una lista vacía solo se manda si antes se le había mandado algo desde aquí (una instalación nueva no borra lo de Luis);
     - si Luis no responde, se vuelve a intentar en la próxima revisión; el resto de la web sigue igual.
     Se apaga con LUIS_AUTO=no en el .env (queda el botón «Enviar a Luis»). */
  const ESPERA_MS = (o.auto && o.auto.esperaMs) || 20_000, REVISION_MS = (o.auto && o.auto.revisionMs) || 5 * 60_000;
  const auto = { timer: null as ReturnType<typeof setTimeout> | null, corriendo: false, otraVez: false, cob: null as number | null,
    huellaOk: null as string | null, huellaFallo: null as string | null, falloCuando: 0, error: null as string | null, listo: false };
  function autoActivo() { return o.auto !== false && configurada() && (process.env.LUIS_AUTO || '').trim().toLowerCase() !== 'no'; }

  function programar(ms = ESPERA_MS) {
    if (!autoActivo()) return;
    if (auto.timer) clearTimeout(auto.timer);
    auto.timer = setTimeout(() => { auto.timer = null; void enviarAuto(); }, ms);
    auto.timer.unref?.();
  }

  async function guardarCob(c: number) {
    if (!(Number.isInteger(c) && c > 0 && c <= 365) || c === auto.cob) return;
    auto.cob = c;
    await db.q('insert into luis_auto (id, cob) values (1, $1) on conflict (id) do update set cob = excluded.cob', [c]);
    programar();
  }

  /** Quita de lo aceptado lo que ya está hecho en la web de Luis (marcado después de cargar el reporte de ese módulo). */
  async function quitarHechos() {
    const acc = await aceptados(db);
    if (!acc.length) return;
    const r = await luis<unknown>('GET', '/traslados?estado=todos');
    const lista = (Array.isArray(r) ? r : Array.isArray((r as { traslados?: unknown } | null)?.traslados) ? (r as { traslados: unknown[] }).traslados : []) as TrasladoLuis[];
    const erp = new Map((await tiendas(db)).map(t => [t.id, t.erp]));
    const hechos = new Map<Modulo, Map<string, unknown>>();
    for (const x of acc) {
      if (!hechos.has(x.modulo)) {
        const c = (await db.q<{ creado: string }>('select creado from cargas where modulo = $1 and colocada order by creado desc limit 1', [x.modulo]))[0]?.creado ?? null;
        hechos.set(x.modulo, hechosDeLuis(lista, c ? new Date(c).toISOString() : null));
      }
      const d = erp.get(x.de), a = erp.get(x.a);
      if (d && a && hechos.get(x.modulo)!.has(claveLuis(x.codigo, d, a)))
        await guardarAceptado(db, { modulo: x.modulo, codigo: x.codigo, de: x.de, a: x.a, cantidad: null });
    }
  }

  async function enviarAuto() {
    await cargada;
    if (!autoActivo()) return;
    if (auto.corriendo) { auto.otraVez = true; return; }
    if (soloPorEnlace()) { auto.error = null; return; }   // Luis la lee por el enlace
    auto.corriendo = true;
    try {
      if (!auto.listo) {   // al arrancar: la última cobertura y lo último que Luis recibió
        auto.cob ??= (await db.q<{ cob: number }>('select cob from luis_auto where id = 1'))[0]?.cob ?? 15;
        auto.huellaOk ??= (await db.q<{ huella: string | null }>('select huella from luis_envios where ok order by id desc limit 1'))[0]?.huella ?? null;
        auto.listo = true;
      }
      await quitarHechos();
      const filas = await listaParaLuis(auto.cob ?? 15), h = huellaDe(filas);
      if (h === auto.huellaOk) { auto.error = null; return; }
      if (h === auto.huellaFallo && Date.now() - auto.falloCuando < REVISION_MS - 1000) return;   // ya falló con esto: espera la revisión
      if (!filas.length && !(await db.q<{ filas: number }>('select filas from luis_envios where ok order by id desc limit 1'))[0]?.filas) { auto.huellaOk = h; return; }
      try { await enviar(filas, 'automático', true); }
      catch (e) { auto.huellaFallo = h; auto.falloCuando = Date.now(); auto.error = soloPorEnlace() ? null : e instanceof ErrorLuis ? e.message : 'No se pudo enviar a Luis.'; }
    } catch (e) {
      auto.error = soloPorEnlace() ? null : e instanceof ErrorLuis ? e.message : 'No se pudo preparar el envío a Luis.';
    } finally {
      auto.corriendo = false;
      if (auto.otraVez) { auto.otraVez = false; programar(2_000); }
    }
  }

  /* ---------- Enlace para Luis (pedido del usuario, 9 dic 2026) ----------
     La web de Jackson puede estar instalada en cualquier PC. En Ajustes se muestra un enlace (la dirección de esta PC en la red
     + una clave al azar) que Luis copia y pega en su web: su web lee de aquí la Ruta, la misma lista que «Enviar a Luis»
     (formato en docs/enlace-para-luis.md). Solo lectura. Crear un enlace nuevo deja sin servir el anterior. */
  async function claveEnlace(nueva = false): Promise<{ clave: string; creado: string }> {
    const ya = nueva ? undefined : (await db.q<{ clave: string; creado: string }>('select clave, creado from enlace_luis where id = 1'))[0];
    if (ya) return ya;
    const clave = randomBytes(24).toString('base64url');
    return (await db.q<{ clave: string; creado: string }>(
      `insert into enlace_luis (id, clave) values (1, $1) on conflict (id) do update set clave = excluded.clave, creado = now() returning clave, creado`, [clave]))[0];
  }
  const iguales = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

  /** Las direcciones de esta PC en la red (la de la oficina primero; Tailscale y las virtuales al final). */
  function direccionesRed(): { ip: string; red: string; principal: boolean }[] {
    const out: { ip: string; red: string; principal: boolean }[] = [];
    for (const [nombre, lista] of Object.entries(networkInterfaces())) for (const d of lista ?? []) {
      if (d.family !== 'IPv4' || d.internal) continue;
      const rara = /vethernet|virtual|vmware|vbox|wsl|hyper-v|tailscale|zerotier|docker|loopback/i.test(nombre) || d.address.startsWith('100.') || d.address.startsWith('169.254.');
      out.push({ ip: d.address, red: nombre, principal: !rara });
    }
    return out.sort((a, b) => Number(b.principal) - Number(a.principal));
  }

  const enlaces = (puerto: number, clave: string) => direccionesRed().map(d => ({ url: `http://${d.ip}:${puerto}/para-luis/${clave}`, red: d.red, principal: d.principal }));
  let ultimaLectura: { cuando: string; ip: string; traslados: number } | null = null;

  app.get('/api/luis/enlace', async req => {
    const { clave, creado } = await claveEnlace();
    return { enlaces: enlaces(req.socket.localPort ?? 5180, clave), creado, pc: hostname(), ultimaLectura };
  });
  app.post('/api/luis/enlace/nuevo', async req => {
    const { clave, creado } = await claveEnlace(true);
    ultimaLectura = null;
    await registrar(db, 'luis_enlace_nuevo', '', {}, quien(req));
    return { enlaces: enlaces(req.socket.localPort ?? 5180, clave), creado, pc: hostname(), ultimaLectura };
  });

  // lo que lee la web de Luis (fuera de /api: no pide sesión de esta web; lo protege la clave del enlace)
  app.get('/para-luis/:clave', async (req, rep) => {
    rep.header('Cache-Control', 'no-store').header('X-Content-Type-Options', 'nosniff');
    const dada = String((req.params as { clave?: string }).clave ?? '');
    if (!iguales(dada, (await claveEnlace()).clave))
      return rep.code(404).send({ error: 'Enlace no válido: pídele a Jackson el enlace nuevo (Ajustes › Conexión con Luis › Enlace para Luis).' });
    const cob = auto.cob ?? (await db.q<{ cob: number }>('select cob from luis_auto where id = 1'))[0]?.cob ?? 15;
    const sugerencias = await listaParaLuis(cob);
    ultimaLectura = { cuando: new Date().toISOString(), ip: req.ip, traslados: sugerencias.length };   // no va a eventos: Luis puede leer cada minuto
    return { sistema: 'jackson', version: 1, pc: hostname(), generado: new Date().toISOString(), huella: huellaDe(sugerencias),
      traslados: sugerencias.length, equipos: sugerencias.reduce((s, f) => s + f.cantidad, 0), sugerencias };
  });

  if (o.auto !== false) {
    // cualquier cambio hecho en esta web (no las consultas ni lo que va directo a Luis) puede cambiar la Ruta
    app.addHook('onResponse', async (req, rep) => {
      const url = req.url;
      if (req.method === 'GET') { if (url.startsWith('/api/ruta?')) await guardarCob(Number((req.query as { cob?: string }).cob)); return; }
      if (rep.statusCode >= 400 || !url.startsWith('/api/') || url.startsWith('/api/luis/')) return;
      programar();
    });
    const revision = setInterval(() => programar(0), REVISION_MS);
    revision.unref?.();
    app.addHook('onClose', async () => { clearInterval(revision); if (auto.timer) clearTimeout(auto.timer); });
    programar(Math.min(ESPERA_MS, 15_000));   // al arrancar, por si algo cambió mientras estaba apagada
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
