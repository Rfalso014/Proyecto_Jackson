/* WhatsApp Web en «Comparativa de precios» (la misma técnica del proyecto wa-fotos).
   - Corre dentro de esta app, en la PC servidor, con el Chrome o Edge que ya tiene (sin ventana). Una sola conexión
     para toda la app; la sesión vinculada queda en data/whatsapp y al reiniciar se reconecta sola, sin QR.
   - Solo LEE. Trae TODAS las fotos de los números agregados (sin palabra clave ni texto obligatorio):
       · mientras está conectada, cada foto que llega de esos números se guarda al momento;
       · «Buscar imágenes» revisa además los chats de los últimos días (lo que llegó con la app apagada).
     Después se leen con el lector de fotos y se revisan como siempre. Nunca envía mensajes.
   - WhatsApp no permite oficialmente automatizar WhatsApp Web: podría desvincular o bloquear el número. */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import QRCode from 'qrcode';
import type { Client, Message } from 'whatsapp-web.js';
import type { Db } from './db.ts';
import { DATOS } from './entrada.ts';
import { tipoDe } from './fotos.ts';

const SESION = join(DATOS, 'whatsapp');
const MAX_FOTO = 20 * 1024 * 1024;   // lo mismo que se puede subir a mano (los catálogos en PDF pesan 10 MB o más)
const err = (msg: string, code = 400) => Object.assign(new Error(msg), { statusCode: code });

export type EstadoWa = 'apagado' | 'iniciando' | 'qr' | 'conectado';
/** paso/carga: para la pantalla de carga mientras conecta (abriendo WhatsApp Web → vinculado → cargando chats con %). */
type Paso = 'abriendo' | 'vinculado' | 'cargando' | null;
const st: { estado: EstadoWa; qr: string | null; numero: string | null; nombre: string | null; error: string | null; desde: string | null; paso: Paso; carga: number | null; conSesion: boolean; qrHasta: string | null } =
  { estado: 'apagado', qr: null, numero: null, nombre: null, error: null, desde: null, paso: null, carga: null, conSesion: false, qrHasta: null };
/** Tiempo para escanear el código (cuenta desde que sale el primero; el código se renueva solo mientras tanto). */
const TIEMPO_QR = 10 * 60_000;
let limiteQr: ReturnType<typeof setTimeout> | null = null;
const sinLimiteQr = () => { if (limiteQr) clearTimeout(limiteQr); limiteQr = null; st.qrHasta = null; };
let cliente: Client | null = null;
let base: Db | null = null;
let buscando = false;
let ultimaBusqueda: { cuando: string; nuevas: number; errores: string[] } | null = null;
/** Imágenes repetidas que llegaron (las últimas 30, en memoria): la página avisa de cada una nueva. */
export interface Repetida { n: number; cuando: string; numero: string; fecha: string; igualA: 'pendiente' | 'leida'; fechaOriginal: string }
const repetidas: Repetida[] = [];
let nRepetidas = 0;

/** Chrome o Edge de esta PC (WHATSAPP_NAVEGADOR o NAVEGADOR_RUTA para elegir otro). */
function navegador(): string {
  const env = process.env;
  const c = [env.WHATSAPP_NAVEGADOR, env.NAVEGADOR_RUTA,
    env.ProgramFiles && join(env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'),
    env['ProgramFiles(x86)'] && join(env['ProgramFiles(x86)']!, 'Google/Chrome/Application/chrome.exe'),
    env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe'),
    env['ProgramFiles(x86)'] && join(env['ProgramFiles(x86)']!, 'Microsoft/Edge/Application/msedge.exe'),
    env.ProgramFiles && join(env.ProgramFiles, 'Microsoft/Edge/Application/msedge.exe'),
    '/usr/bin/google-chrome', '/usr/bin/chromium'].filter((x): x is string => !!x);
  const r = c.find(x => existsSync(x));
  if (!r) throw err('No se encontró Chrome ni Edge en esta PC: WhatsApp Web los necesita.', 409);
  return r;
}

/** Hay sesión solo si alguna vez llegó a conectarse (se anota al conectar). La carpeta de WhatsApp sola no basta:
    se crea apenas arranca, aunque nunca se haya escaneado el código. */
const MARCA = join(SESION, 'vinculado.txt');
export const haySesion = () => existsSync(MARCA);
const marcar = (numero: string | null) => { try { mkdirSync(SESION, { recursive: true }); writeFileSync(MARCA, numero ?? ''); } catch { /* no es grave: solo no entra sola al reiniciar */ } };
const desmarcar = () => { try { rmSync(MARCA, { force: true }); } catch { /* ya no estaba */ } };
export function estado(conQr: boolean) {
  return { ...st, qr: conQr ? st.qr : null, buscando, ultimaBusqueda, haySesion: haySesion(), repetidas };
}

function apagado(error: string | null) {
  sinLimiteQr();
  Object.assign(st, { estado: 'apagado', qr: null, numero: null, nombre: null, desde: null, error, paso: null, carga: null });
  const c = cliente; cliente = null;
  if (c) c.destroy().catch(() => {});
}

/** whatsapp-web.js deja promesas sin atender en sus propios manejadores (p. ej. al cerrar la sesión desde el teléfono
    navega, y si el navegador ya se cerró falla con «detached Frame»). Sin esto, Node apaga todo el servidor.
    Solo se aguantan los errores que vienen de whatsapp-web.js o de puppeteer; cualquier otro sigue tumbando el proceso como antes. */
let guardaInstalada = false;
function instalarGuarda(log: (t: string) => void) {
  if (guardaInstalada) return;
  guardaInstalada = true;
  process.on('unhandledRejection', (motivo) => {
    const pila = motivo instanceof Error ? String(motivo.stack ?? '') : '';
    if (/whatsapp-web\.js|puppeteer-core/.test(pila)) {
      log('WhatsApp: error interno ignorado (el servidor sigue): ' + (motivo as Error).message.split('\n')[0]);
      return;
    }
    throw motivo;
  });
}

/** Abre WhatsApp Web. Si ya hay sesión vinculada entra solo; si no, deja el QR en el estado. */
export async function conectar(db: Db, log: (t: string) => void = () => {}) {
  base = db;
  if (cliente) return estado(true);
  instalarGuarda(log);
  const ruta = navegador();
  const m = await import('whatsapp-web.js');
  const W = (m.default ?? m) as typeof import('whatsapp-web.js');
  Object.assign(st, { estado: 'iniciando', qr: null, error: null, paso: 'abriendo', carga: null, conSesion: haySesion() });   // antes de que WhatsApp cree la carpeta
  const c = new W.Client({
    authStrategy: new W.LocalAuth({ dataPath: SESION }),
    qrMaxRetries: 0,                                                     // sin límite de renovaciones: el límite es TIEMPO_QR
    puppeteer: { headless: true, executablePath: ruta, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] },
  });
  cliente = c;
  c.on('qr', async (qr: string) => {
    if (cliente !== c) return;
    if (!limiteQr) {
      st.qrHasta = new Date(Date.now() + TIEMPO_QR).toISOString();
      limiteQr = setTimeout(() => { if (cliente === c && st.estado === 'qr') { log('WhatsApp: nadie escaneó el código en 10 minutos'); apagado('Se acabó el tiempo para escanear el código (10 minutos). Pulsa «Reintentar» y escanéalo.'); } }, TIEMPO_QR);
    }
    st.qr = await QRCode.toDataURL(qr, { margin: 1, width: 280 }); st.estado = 'qr';
  });
  c.on('authenticated', () => { if (cliente !== c) return; sinLimiteQr(); Object.assign(st, { qr: null, estado: 'iniciando', paso: 'vinculado' }); });
  c.on('loading_screen', (porc: number | string) => { if (cliente === c) Object.assign(st, { estado: 'iniciando', paso: 'cargando', carga: Math.max(0, Math.min(100, Number(porc) || 0)) }); });
  c.on('auth_failure', (msg: string) => { if (cliente === c) { desmarcar(); log('WhatsApp: falló la vinculación: ' + msg); apagado('No se pudo vincular: ' + msg + '. Vuelve a conectar.'); } });
  c.on('ready', () => {
    if (cliente !== c) return;
    Object.assign(st, { estado: 'conectado', qr: null, error: null, paso: null, carga: null, desde: new Date().toISOString(), numero: c.info?.wid?.user ?? null, nombre: c.info?.pushname ?? null });
    marcar(st.numero);
    log('WhatsApp conectado como ' + st.numero);
  });
  // cada foto que llega de un número agregado se guarda al momento (no hace falta que traiga texto)
  c.on('message', (m: Message) => { if (cliente === c && base) recibir(c, base, m, log).catch(e => log('WhatsApp: no se guardó una foto: ' + (e as Error).message)); });
  c.on('disconnected', (motivo: string) => {
    if (cliente !== c) return;
    log('WhatsApp desconectado: ' + motivo);
    if (/logout/i.test(String(motivo))) desmarcar();                    // se desvinculó desde el teléfono
    apagado(/max qrcode retries/i.test(String(motivo)) ? 'Se acabó el tiempo para escanear el código. Vuelve a pulsar «Conectar».'
      : /logout/i.test(String(motivo)) ? 'Se cerró la sesión desde el teléfono. Vuelve a conectar para vincularlo.' : 'Se desconectó: ' + motivo);
  });
  c.initialize().catch((e: Error) => { if (cliente === c) { log('WhatsApp no arrancó: ' + e.message); apagado('WhatsApp Web no arrancó: ' + e.message.split('\n')[0]); } });
  return estado(true);
}

/** Al arrancar el servidor: si quedó vinculado, se reconecta solo. */
export function arrancarSiHaySesion(db: Db, log: (t: string) => void) {
  if (!haySesion()) return;
  conectar(db, log).catch(e => { log('WhatsApp: ' + (e as Error).message); st.error = (e as Error).message; });
}

/** Desvincula este dispositivo del WhatsApp y borra la sesión guardada. */
export async function desconectar() {
  const c = cliente;
  if (c && st.estado === 'conectado') { try { await c.logout(); } catch { /* ya estaba fuera */ } }
  apagado(null);
  await new Promise(r => setTimeout(r, 1500));
  try { rmSync(SESION, { recursive: true, force: true }); } catch { /* el navegador puede tardar en soltar archivos */ }
  return estado(true);
}

export async function cerrar() { const c = cliente; cliente = null; if (c) await c.destroy().catch(() => {}); }

/* ---------------- números ---------------- */
/** Solo dígitos con el código del país: 809-555-0101 → 18095550101. */
export function normalizarNumero(t: string) {
  let d = String(t ?? '').replace(/\D/g, '');
  if (d.length === 10) d = '1' + d;                       // RD, EE. UU. y Canadá: falta el 1
  if (d.length < 11 || d.length > 15) throw err('Escribe el número completo, con el código de área (809, 829 u 849).');
  return d;
}

export interface NumeroWa { id: number; numero: string; nombre: string; fuenteId: number | null; suplidor: string | null }
export const numeros = (db: Db) => db.q<NumeroWa>(`select n.id, n.numero, n.nombre, n.fuente_id as "fuenteId", f.nombre as suplidor
  from whatsapp_numeros n left join precio_fuentes f on f.id = n.fuente_id order by f.nombre nulls last, n.nombre, n.numero`);

export async function agregarNumero(db: Db, b: { numero?: string; nombre?: string; fuenteId?: number | null; suplidorNuevo?: string }) {
  const numero = normalizarNumero(String(b.numero ?? ''));
  const nombre = String(b.nombre ?? '').trim().slice(0, 60);
  if ((await db.q('select 1 from whatsapp_numeros where numero = $1', [numero])).length) throw err('Ese número ya está agregado.');
  if (cliente && st.estado === 'conectado') {
    const wid = await cliente.getNumberId(numero).catch(() => undefined);
    if (wid === null) throw err('Ese número no tiene WhatsApp. Revisa que esté bien escrito.');
  }
  return db.tx(async q => {
    let fuenteId: number | null = b.fuenteId ? Number(b.fuenteId) : null;
    if (fuenteId) {
      const [f] = await q<{ tipo: string }>('select tipo from precio_fuentes where id = $1', [fuenteId]);
      if (!f) throw err('Suplidor no encontrado.', 404);
      if (f.tipo !== 'foto') throw err('Ese suplidor se lee por enlace. Elige uno por foto o crea uno nuevo.');
    } else if (String(b.suplidorNuevo ?? '').trim()) {
      const s = String(b.suplidorNuevo).trim().slice(0, 80);
      const [ya] = await q<{ id: number }>(`select id from precio_fuentes where tipo = 'foto' and lower(nombre) = lower($1)`, [s]);
      fuenteId = ya?.id ?? (await q<{ id: number }>(`insert into precio_fuentes (nombre, url, grupo, tipo) values ($1, '', 'otros', 'foto') returning id`, [s]))[0].id;
    }
    const [n] = await q<{ id: number }>('insert into whatsapp_numeros (numero, nombre, fuente_id) values ($1,$2,$3) returning id', [numero, nombre, fuenteId]);
    return { id: n.id, numero, fuenteId };
  });
}

export async function quitarNumero(db: Db, id: number) {
  const [n] = await db.q<{ numero: string }>('delete from whatsapp_numeros where id = $1 returning numero', [id]);
  if (!n) throw err('Número no encontrado.', 404);
  return n;
}

/* ---------------- fotos ---------------- */
export interface FotoWa { id: number; numero: string; quien: string; fuenteId: number | null; suplidor: string | null; fecha: string; texto: string; estado: 'nueva' | 'leida' | 'descartada'; listaId: number | null; yaLeida: string | null; pdf: boolean }

/** Las nuevas y las leídas de la última semana (para ver qué se hizo). */
export const fotos = (db: Db) => db.q<FotoWa>(`select w.id, w.numero, coalesce(n.nombre, '') as quien, n.fuente_id as "fuenteId", f.nombre as suplidor,
    w.fecha, w.texto, w.estado, w.lista_id as "listaId", coalesce(w.foto_tipo = 'application/pdf', false) as pdf,
    case when w.estado = 'nueva' then (select max(x.fecha) from whatsapp_fotos x where x.huella = w.huella and x.estado = 'leida' and x.id <> w.id) end as "yaLeida"
  from whatsapp_fotos w left join whatsapp_numeros n on n.numero = w.numero left join precio_fuentes f on f.id = n.fuente_id
  where w.estado = 'nueva' or (w.estado = 'leida' and w.creado > now() - interval '7 days')
  order by (w.estado = 'nueva') desc, w.fecha desc limit 100`);

export async function foto(db: Db, id: number) {
  const [f] = await db.q<{ foto: Uint8Array | null; foto_tipo: string | null }>('select foto, foto_tipo from whatsapp_fotos where id = $1', [id]);
  if (!f?.foto) throw err('Esa foto ya no está (se leyó o se descartó).', 404);
  return { datos: Buffer.from(f.foto), tipo: f.foto_tipo || 'image/jpeg' };
}

export async function descartar(db: Db, id: number) {
  const r = await db.q(`update whatsapp_fotos set estado = 'descartada', foto = null where id = $1 and estado = 'nueva' returning id`, [id]);
  if (!r.length) throw err('Esa foto ya no está pendiente.', 404);
}

export async function marcarLeida(db: Db, id: number, listaId: number) {
  const [l] = await db.q('select 1 from precio_listas where id = $1', [listaId]);
  if (!l) throw err('Lista no encontrada.', 404);
  await db.q(`update whatsapp_fotos set estado = 'leida', foto = null, lista_id = $2 where id = $1`, [id, listaId]);
}

/** Una foto, o un documento que sea foto o PDF (los catálogos de accesorios llegan en PDF). */
export const esFoto = (m: Message) => m.hasMedia && !m.fromMe && (m.type === 'image'
  || (m.type === 'document' && /^(image\/|application\/pdf)/.test(String((m as unknown as { _data?: { mimetype?: string } })._data?.mimetype ?? ''))));

/** Guarda una foto (si no se trajo antes). Si la misma imagen ya está pendiente de leer, no se pone dos veces;
    si ya se leyó antes, sale igual (avisando que es la misma). */
export async function guardarFoto(db: Db, m: Message, numero: string): Promise<'nueva' | 'repetida' | 'ya' | 'fallo' | 'grande'> {
  const id = m.id?._serialized;
  if (!id) return 'ya';
  if ((await db.q('select 1 from whatsapp_fotos where mensaje_id = $1', [id])).length) return 'ya';
  const media = await m.downloadMedia().catch(() => undefined);
  if (!media?.data) return 'fallo';
  const datos = Buffer.from(media.data, 'base64');
  if (datos.length > MAX_FOTO) return 'grande';
  const esPdf = tipoDe(datos) === 'pdf';
  if (/pdf/i.test(media.mimetype) && !esPdf) return 'ya';                 // dice que es PDF y no lo es
  const tipo = esPdf ? 'application/pdf' : media.mimetype;
  const huella = createHash('md5').update(datos).digest('hex');
  const [igual] = await db.q<{ estado: 'nueva' | 'leida'; fecha: string }>(`select estado, fecha from whatsapp_fotos where huella = $1 and estado in ('nueva', 'leida')
    order by (estado = 'nueva') desc, fecha desc limit 1`, [huella]);
  const repetida = igual?.estado === 'nueva';                             // ya está esperando para leer: no se pone dos veces
  const fecha = new Date(m.timestamp * 1000).toISOString();
  const r = await db.q(`insert into whatsapp_fotos (mensaje_id, numero, fecha, texto, foto, foto_tipo, huella, estado) values ($1,$2,$3,$4,$5,$6,$7,$8)
    on conflict (mensaje_id) do nothing returning id`,
    [id, numero, fecha, String(m.body || media.filename || '').slice(0, 500), repetida ? null : datos, tipo, huella, repetida ? 'descartada' : 'nueva']);
  if (!r.length) return 'ya';
  if (igual) {                                                            // misma imagen que una pendiente o ya leída: se avisa
    repetidas.push({ n: ++nRepetidas, cuando: new Date().toISOString(), numero, fecha, igualA: repetida ? 'pendiente' : 'leida', fechaOriginal: new Date(igual.fecha).toISOString() });
    if (repetidas.length > 30) repetidas.shift();
  }
  return repetida ? 'repetida' : 'nueva';
}

/** Una foto que acaba de llegar: si es de un número agregado (chat privado), se guarda. */
async function recibir(c: Client, db: Db, m: Message, log: (t: string) => void) {
  if (!esFoto(m) || String(m.from).endsWith('@g.us')) return;
  let numero = String(m.from).replace(/@.*/, '').replace(/\D/g, '');
  if (String(m.from).endsWith('@lid')) {                                  // contactos con id interno: se busca su teléfono
    const contacto = await m.getContact().catch(() => null);
    const pn = contacto?.number || (await c.getContactLidAndPhone([String(m.from)]).catch(() => []))[0]?.pn;
    numero = String(pn ?? '').replace(/@.*/, '').replace(/\D/g, '');
  }
  if (!numero) return;
  const [n] = await db.q<{ numero: string }>('select numero from whatsapp_numeros where numero = $1 or right(numero, 10) = right($1, 10) limit 1', [numero]);
  if (!n) return;
  const r = await guardarFoto(db, m, n.numero);
  if (r === 'nueva' || r === 'repetida') log(`WhatsApp: llegó una foto o PDF ${r === 'nueva' ? 'nueva' : 'repetida (ya estaba pendiente)'} de ${n.numero}`);
}

/** Trae las fotos nuevas de los últimos `dias` días de cada número agregado. */
export async function buscar(db: Db, dias: number, log: (t: string) => void = () => {}) {
  if (!cliente || st.estado !== 'conectado') throw err('WhatsApp no está conectado.', 409);
  if (buscando) throw err('Ya se está buscando. Espera a que termine.', 409);
  const lista = await numeros(db);
  if (!lista.length) throw err('Agrega primero los números de tus suplidores («Números» → «Agregar número»).');
  const d = Math.min(Math.max(Math.round(dias) || 7, 1), 60);
  const desde = Date.now() - d * 86400000;
  const c = cliente;
  buscando = true;
  let nuevas = 0, revisados = 0, repetidasAhora = 0;
  const errores: string[] = [];
  try {
    const vistos = new Set((await db.q<{ mensaje_id: string }>('select mensaje_id from whatsapp_fotos where fecha > $1', [new Date(desde - 86400000).toISOString()])).map(x => x.mensaje_id));
    for (const n of lista) {
      const quien = n.suplidor ? `${n.suplidor}${n.nombre ? ` (${n.nombre})` : ''}` : n.nombre || n.numero;
      try {
        const wid = await c.getNumberId(n.numero);
        if (!wid) { errores.push(`${quien}: el número no tiene WhatsApp.`); continue; }
        const chat = await c.getChatById(wid._serialized).catch(() => null);
        if (!chat) continue;                                              // nunca te ha escrito
        await chat.syncHistory().catch(() => false);                      // que WhatsApp cargue el historial del chat (recién vinculado no lo tiene todo)
        const msgs = await chat.fetchMessages({ limit: Math.min(60 + d * 25, 400) });
        revisados++;
        for (const m of msgs) {
          const id = m.id?._serialized;
          if (!id || vistos.has(id) || m.timestamp * 1000 < desde || !esFoto(m)) continue;
          const r = await guardarFoto(db, m, n.numero);
          if (r === 'fallo') { errores.push(`${quien}: una foto o PDF no se pudo bajar (se intenta en la próxima búsqueda).`); continue; }
          if (r === 'grande') { errores.push(`${quien}: un archivo pasa de ${MAX_FOTO / 1024 / 1024} MB y no se trajo. Bájalo y súbelo en partes.`); continue; }
          vistos.add(id);
          if (r === 'nueva') nuevas++;
          if (r === 'repetida') repetidasAhora++;
        }
      } catch (e) { errores.push(`${quien}: ${(e as Error).message.split('\n')[0]}`); }
    }
  } finally { buscando = false; }
  ultimaBusqueda = { cuando: new Date().toISOString(), nuevas, errores };
  log(`WhatsApp: búsqueda de ${d} días en ${lista.length} números → ${nuevas} fotos nuevas${repetidasAhora ? `, ${repetidasAhora} repetidas` : ''}${errores.length ? `, ${errores.length} avisos` : ''}`);
  return { nuevas, repetidas: repetidasAhora, revisados, numeros: lista.length, dias: d, errores };
}
