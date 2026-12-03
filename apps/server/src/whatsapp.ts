/* WhatsApp Web en «Comparativa de precios» (la misma técnica del proyecto wa-fotos).
   - Corre dentro de esta app, en la PC servidor, con el Chrome o Edge que ya tiene (sin ventana). Una sola conexión
     para toda la app; la sesión vinculada queda en data/whatsapp y al reiniciar se reconecta sola, sin QR.
   - Solo LEE: busca en los chats de los números agregados las fotos de los últimos días y las guarda para que se lean
     con el lector de fotos y se revisen como siempre. Nunca envía mensajes.
   - WhatsApp no permite oficialmente automatizar WhatsApp Web: podría desvincular o bloquear el número. */
import { createHash } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import QRCode from 'qrcode';
import type { Client, Message } from 'whatsapp-web.js';
import type { Db } from './db.ts';
import { DATOS } from './entrada.ts';

const SESION = join(DATOS, 'whatsapp');
const MAX_FOTO = 15 * 1024 * 1024;
const err = (msg: string, code = 400) => Object.assign(new Error(msg), { statusCode: code });

export type EstadoWa = 'apagado' | 'iniciando' | 'qr' | 'conectado';
const st: { estado: EstadoWa; qr: string | null; numero: string | null; nombre: string | null; error: string | null; desde: string | null } =
  { estado: 'apagado', qr: null, numero: null, nombre: null, error: null, desde: null };
let cliente: Client | null = null;
let buscando = false;
let ultimaBusqueda: { cuando: string; nuevas: number; errores: string[] } | null = null;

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

export const haySesion = () => existsSync(join(SESION, 'session'));
export function estado(conQr: boolean) {
  return { ...st, qr: conQr ? st.qr : null, buscando, ultimaBusqueda, haySesion: haySesion() };
}

function apagado(error: string | null) {
  Object.assign(st, { estado: 'apagado', qr: null, numero: null, nombre: null, desde: null, error });
  const c = cliente; cliente = null;
  if (c) c.destroy().catch(() => {});
}

/** Abre WhatsApp Web. Si ya hay sesión vinculada entra solo; si no, deja el QR en el estado. */
export async function conectar(log: (t: string) => void = () => {}) {
  if (cliente) return estado(true);
  const ruta = navegador();
  const m = await import('whatsapp-web.js');
  const W = (m.default ?? m) as typeof import('whatsapp-web.js');
  Object.assign(st, { estado: 'iniciando', qr: null, error: null });
  const c = new W.Client({
    authStrategy: new W.LocalAuth({ dataPath: SESION }),
    qrMaxRetries: 8,
    puppeteer: { headless: true, executablePath: ruta, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] },
  });
  cliente = c;
  c.on('qr', async (qr: string) => { if (cliente !== c) return; st.qr = await QRCode.toDataURL(qr, { margin: 1, width: 280 }); st.estado = 'qr'; });
  c.on('authenticated', () => { if (cliente === c) { st.qr = null; st.estado = 'iniciando'; } });
  c.on('auth_failure', (msg: string) => { if (cliente === c) { log('WhatsApp: falló la vinculación: ' + msg); apagado('No se pudo vincular: ' + msg + '. Vuelve a conectar.'); } });
  c.on('ready', () => {
    if (cliente !== c) return;
    Object.assign(st, { estado: 'conectado', qr: null, error: null, desde: new Date().toISOString(), numero: c.info?.wid?.user ?? null, nombre: c.info?.pushname ?? null });
    log('WhatsApp conectado como ' + st.numero);
  });
  c.on('disconnected', (motivo: string) => {
    if (cliente !== c) return;
    log('WhatsApp desconectado: ' + motivo);
    apagado(/max qrcode retries/i.test(String(motivo)) ? 'Se acabó el tiempo para escanear el código. Vuelve a pulsar «Conectar».'
      : /logout/i.test(String(motivo)) ? 'Se cerró la sesión desde el teléfono. Vuelve a conectar para vincularlo.' : 'Se desconectó: ' + motivo);
  });
  c.initialize().catch((e: Error) => { if (cliente === c) { log('WhatsApp no arrancó: ' + e.message); apagado('WhatsApp Web no arrancó: ' + e.message.split('\n')[0]); } });
  return estado(true);
}

/** Al arrancar el servidor: si quedó vinculado, se reconecta solo. */
export function arrancarSiHaySesion(log: (t: string) => void) {
  if (!haySesion()) return;
  conectar(log).catch(e => { log('WhatsApp: ' + (e as Error).message); st.error = (e as Error).message; });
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
export interface FotoWa { id: number; numero: string; quien: string; fuenteId: number | null; suplidor: string | null; fecha: string; texto: string; estado: 'nueva' | 'leida' | 'descartada'; listaId: number | null }

/** Las nuevas y las leídas de la última semana (para ver qué se hizo). */
export const fotos = (db: Db) => db.q<FotoWa>(`select w.id, w.numero, coalesce(n.nombre, '') as quien, n.fuente_id as "fuenteId", f.nombre as suplidor,
    w.fecha, w.texto, w.estado, w.lista_id as "listaId"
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

const esFoto = (m: Message) => m.hasMedia && !m.fromMe && (m.type === 'image'
  || (m.type === 'document' && /^image\//.test(String((m as unknown as { _data?: { mimetype?: string } })._data?.mimetype ?? ''))));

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
  let nuevas = 0, revisados = 0;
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
        const msgs = await chat.fetchMessages({ limit: Math.min(60 + d * 25, 400) });
        revisados++;
        for (const m of msgs) {
          const id = m.id?._serialized;
          if (!id || vistos.has(id) || m.timestamp * 1000 < desde || !esFoto(m)) continue;
          const media = await m.downloadMedia().catch(() => undefined);
          if (!media?.data) { errores.push(`${quien}: una foto no se pudo bajar (se intenta en la próxima búsqueda).`); continue; }
          const datos = Buffer.from(media.data, 'base64');
          vistos.add(id);
          if (datos.length > MAX_FOTO) continue;
          const huella = createHash('md5').update(datos).digest('hex');
          const repetida = (await db.q('select 1 from whatsapp_fotos where huella = $1 limit 1', [huella])).length > 0;
          await db.q(`insert into whatsapp_fotos (mensaje_id, numero, fecha, texto, foto, foto_tipo, huella, estado) values ($1,$2,$3,$4,$5,$6,$7,$8)
            on conflict (mensaje_id) do nothing`,
            [id, n.numero, new Date(m.timestamp * 1000).toISOString(), String(m.body ?? '').slice(0, 500), repetida ? null : datos, media.mimetype, huella, repetida ? 'descartada' : 'nueva']);
          if (!repetida) nuevas++;
        }
      } catch (e) { errores.push(`${quien}: ${(e as Error).message.split('\n')[0]}`); }
    }
  } finally { buscando = false; }
  ultimaBusqueda = { cuando: new Date().toISOString(), nuevas, errores };
  log(`WhatsApp: búsqueda de ${d} días en ${lista.length} números → ${nuevas} fotos nuevas${errores.length ? `, ${errores.length} avisos` : ''}`);
  return { nuevas, revisados, numeros: lista.length, dias: d, errores };
}
