/* Grabar los reportes del bot del ERP desde cualquier PC (/grabar-remoto).
   El navegador del bot sigue corriendo oculto en esta PC; esta parte solo hace de puente:
   - la imagen en vivo va por SSE (/api/bot/remoto/imagen) y las acciones por POST (/api/bot/remoto/acciones);
   - el puerto del bot sigue solo en 127.0.0.1 y su clave nunca sale de aquí (bot.ts la añade);
   - solo usuarios con sesión y rol «comprador», también en los GET; sin usuarios creados, la función está apagada;
   - solo por HTTPS o desde la propia PC (se escribe la contraseña del ERP); no se fía de la IP: Tailscale Serve
     también llega desde 127.0.0.1 (ver esLocalDeVerdad);
   - una sola grabación a la vez, y solo la ve y la maneja quien la empezó;
   - no se registra lo que se teclea ni las imágenes (el cuerpo de las peticiones no va a los registros). */
import { readFileSync } from 'node:fs';
import { hostname, networkInterfaces } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { conexionSegura, type Auth, type UsuarioSesion } from './auth.ts';

type Llamar = (metodo: string, ruta: string, cuerpo?: unknown, ms?: number) => Promise<[number, unknown]>;
export interface OpcionesRemoto { llamar: Llamar; puertoApp: number; puertoBot: number; registrar?: (tipo: string, usuario: string, detalle: object) => Promise<unknown> }

const aqui = dirname(fileURLToPath(import.meta.url));
const PAGINA = readFileSync(join(aqui, 'grabar-remoto.html'), 'utf-8');
const TIPOS = ['ventas', 'existencia', 'precios'], MODULOS = ['claro', 'ep', 'acc'];

const error = (statusCode: number, m: string) => Object.assign(new Error(m), { statusCode });

/** Nombres y direcciones de esta PC (para no dejar que el navegador del bot abra la propia app). */
function direccionesPropias(): Set<string> {
  const s = new Set(['localhost', '0.0.0.0', '::', '::1', hostname().toLowerCase()]);
  for (const lista of Object.values(networkInterfaces())) for (const i of lista ?? []) s.add(i.address.toLowerCase());
  return s;
}

/** La dirección del ERP: http o https, sin usuario ni contraseña, y nunca esta app ni el bot. Devuelve el error o null. */
export function problemaUrl(texto: string, o: { puertoApp: number; puertoBot: number; hostPeticion?: string }): string | null {
  let u: URL;
  try { u = new URL(texto.trim()); } catch { return 'Escribe la dirección completa del ERP (https://…).'; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'Solo se pueden abrir direcciones http o https.';
  if (u.username || u.password) return 'La dirección no puede llevar usuario ni contraseña: escríbelos en la página del ERP.';
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const puerto = Number(u.port || (u.protocol === 'https:' ? 443 : 80));
  const pedido = (o.hostPeticion || '').toLowerCase().replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  if (pedido && host === pedido) return 'Esa es la dirección de esta misma app: escribe la del ERP.';
  const propio = direccionesPropias().has(host) || host.startsWith('127.') || host.endsWith('.localhost');
  if (propio && (puerto === o.puertoApp || puerto === o.puertoBot || (puerto >= 5180 && puerto <= 5199)))
    return 'Esa dirección es esta misma app o el bot: escribe la del ERP.';
  return null;
}

export function registrarRemoto(app: FastifyInstance, auth: Auth, o: OpcionesRemoto) {
  /** Quién empezó la grabación a distancia en curso (o la última, para que vea cómo terminó). */
  let duena: { id: number; nombre: string } | null = null;

  /** Comprueba todo lo de seguridad. Devuelve el usuario. */
  const permitir = async (req: FastifyRequest): Promise<UsuarioSesion> => {
    if (!(await auth.requiereLogin())) throw error(403, 'Grabar desde otra PC necesita el inicio de sesión: crea los usuarios en Ajustes → Inicio de sesión.');
    const u = req.usuario ?? await auth.sesionDe(req);
    if (!u) throw error(401, 'Inicia sesión');
    if (u.rol !== 'comprador') throw error(403, 'Solo un usuario «comprador» puede grabar reportes del ERP.');
    if (!conexionSegura(req)) throw error(403, 'Por seguridad, grabar desde otra PC solo funciona por HTTPS (por ejemplo, la dirección de Tailscale) o en la propia PC del servidor: se escribe la contraseña del ERP.');
    const origin = req.headers.origin;
    if (origin && origin !== 'null') {
      let ok = false;
      try { ok = new URL(origin).host === String(req.headers.host || ''); } catch { /* origen raro */ }
      if (!ok) throw error(403, 'Petición no permitida');
    }
    return u;
  };
  /** Además, la grabación en curso tiene que ser suya. Si la de otra persona ya terminó, se olvida (ya no hay nada que ver). */
  const propia = async (req: FastifyRequest) => {
    const u = await permitir(req);
    if (duena && duena.id !== u.id) {
      const [c, d] = await o.llamar('GET', '/progreso');
      if (c === 200 && !(d as { ocupado?: boolean }).ocupado) duena = null;
      else throw error(403, `La grabación la está haciendo ${duena.nombre}: solo esa persona la ve y la maneja.`);
    }
    return u;
  };
  const bot = async (rep: FastifyReply, metodo: string, ruta: string, cuerpo?: unknown, ms?: number) => {
    const [c, d] = await o.llamar(metodo, ruta, cuerpo, ms);
    return rep.code(c).send(d);
  };

  /* La página: HTML y JavaScript sencillos, sin depender de apps/web/dist. */
  app.get('/grabar-remoto', async (req, rep) => {
    const nonce = randomBytes(16).toString('base64');
    rep.header('Cache-Control', 'no-store').header('X-Frame-Options', 'DENY').header('Referrer-Policy', 'no-referrer')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src 'self' data:; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'`)
      .type('text/html; charset=utf-8');
    let motivo = '';
    try { await permitir(req); } catch (e) { motivo = (e as Error).message; rep.code((e as { statusCode?: number }).statusCode ?? 403); }
    const html = motivo
      ? PAGINA.replace(/<!--inicio-app-->[\s\S]*<!--fin-app-->/, `<main class="caja"><h1>Grabar reporte del ERP</h1><p class="error" role="alert">${motivo.replace(/[<>&"]/g, c => `&#${c.charCodeAt(0)};`)}</p><p><a href="/">Ir a la app</a></p></main>`)
      : PAGINA;
    return html.replaceAll('__NONCE__', nonce);
  });

  app.get('/api/bot/remoto/reportes', async (req, rep) => {
    await permitir(req);
    const [c, d] = await o.llamar('GET', '/estado');
    if (c !== 200) return rep.code(c).send(d);
    const e = d as { reportes: { id: number; nombre: string; tipo: string | null; modulo: string | null; url: string }[]; ocupado: boolean; tipos: object; modulos: object };
    return { reportes: e.reportes.map(r => ({ id: r.id, nombre: r.nombre, tipo: r.tipo, modulo: r.modulo, url: r.url })), ocupado: e.ocupado, tipos: e.tipos, modulos: e.modulos };
  });

  app.post('/api/bot/remoto/empezar', async (req, rep) => {
    const u = await permitir(req);
    const b = (req.body ?? {}) as { url?: string; nombre?: string; tipo?: string; modulo?: string; id?: number };
    const url = String(b.url ?? '').trim();
    const malo = problemaUrl(url, { puertoApp: o.puertoApp, puertoBot: o.puertoBot, hostPeticion: String(req.headers.host || '') });
    if (malo) return rep.code(400).send({ error: malo });
    const [ce, est] = await o.llamar('GET', '/progreso');
    if (ce === 200 && (est as { ocupado?: boolean }).ocupado)
      return rep.code(409).send({ error: duena && duena.id !== u.id ? `${duena.nombre} está grabando ahora: espera a que termine.` : 'El bot está ocupado (grabando o descargando). Si la grabación es tuya, vuelve a ella.' });
    const cuerpo = {
      url, remoto: true, nombre: String(b.nombre ?? '').trim().slice(0, 80) || undefined,
      tipo: TIPOS.includes(String(b.tipo)) ? b.tipo : undefined, modulo: MODULOS.includes(String(b.modulo)) ? b.modulo : undefined,
      id: Number.isInteger(b.id) && b.id! > 0 ? b.id : undefined,
    };
    const [c, d] = await o.llamar('POST', '/grabar', cuerpo);
    if (c === 200) {
      duena = { id: u.id, nombre: u.nombre };
      await o.registrar?.('bot_grabar_remoto', u.usuario, { nombre: cuerpo.nombre ?? null, id: cuerpo.id ?? null });
    }
    return rep.code(c).send(d);
  });

  app.get('/api/bot/remoto/estado', async (req, rep) => {
    const u = await propia(req);
    if (!duena) return { mia: false };
    const [c, d] = await o.llamar('GET', '/remoto/estado');
    if (c !== 200) return rep.code(c).send(d);
    // «mía» solo si lo que hace el bot ahora (o lo último que hizo) es esta grabación a distancia, no un «Grabar» normal o una descarga
    return { ...(d as object), mia: duena.id === u.id && (d as { es_remoto?: boolean }).es_remoto === true };
  });

  /* Imagen en vivo (SSE): el servidor pide al bot el último cuadro (espera larga) y lo reenvía. Nada se guarda. */
  app.get('/api/bot/remoto/imagen', async (req, rep) => {
    const u = await propia(req);
    if (!duena) throw error(404, 'No hay ninguna grabación a distancia en curso.');
    rep.hijack();
    const raw = rep.raw;
    raw.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    let vivo = true, n = 0;
    req.raw.on('close', () => { vivo = false; });
    const enviar = async (texto: string) => { if (!raw.write(texto)) await new Promise(r => raw.once('drain', r)); };
    await enviar('retry: 2000\n\n');
    while (vivo && duena?.id === u.id) {
      const [c, d] = await o.llamar('GET', `/remoto/cuadro?desde=${n}`, undefined, 20_000);
      if (!vivo) break;
      const x = d as { n?: number; img?: string; ancho?: number; alto?: number; terminada?: boolean; error?: string };
      if (c !== 200) { await enviar(`event: fin\ndata: ${JSON.stringify({ error: x?.error ?? 'El bot no responde.' })}\n\n`); break; }
      if (x.img) { n = x.n ?? n; await enviar(`event: cuadro\ndata: ${JSON.stringify({ n, ancho: x.ancho, alto: x.alto, img: x.img })}\n\n`); }
      else await enviar(': sigue\n\n');
      if (x.terminada) { await enviar('event: fin\ndata: {}\n\n'); break; }
    }
    raw.end();
  });

  app.post('/api/bot/remoto/acciones', async (req, rep) => {
    await propia(req);
    if (!duena) throw error(404, 'No hay ninguna grabación a distancia en curso.');
    const acciones = (req.body as { acciones?: unknown })?.acciones;
    if (!Array.isArray(acciones) || acciones.length > 200) throw error(400, 'Acciones no válidas.');
    return bot(rep, 'POST', '/remoto/acciones', { acciones });
  });

  const terminar = (guardar: boolean) => async (req: FastifyRequest, rep: FastifyReply) => {
    const u = await propia(req);
    if (!duena) throw error(404, 'No hay ninguna grabación a distancia en curso.');
    await o.registrar?.(guardar ? 'bot_terminar_remoto' : 'bot_cancelar_remoto', u.usuario, {});
    return bot(rep, 'POST', '/terminar', { guardar });
  };
  app.post('/api/bot/remoto/terminar', terminar(true));
  app.post('/api/bot/remoto/cancelar', terminar(false));
}
