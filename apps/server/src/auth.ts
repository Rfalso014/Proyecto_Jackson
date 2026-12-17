/* Login opcional.
   - Si no hay usuarios, la app queda abierta; desde la web se puede crear el primer usuario («comprador»).
   - Con usuarios: cookie de sesión HttpOnly + SameSite=Strict (y Secure por HTTPS), 12 horas. En la base se guarda el hash del token.
   - Roles: "comprador" puede todo y administra usuarios; "almacen" solo consulta y descarga (GET).
   - Contraseñas con scrypt y sal; comparación en tiempo constante; límite de intentos fallidos por IP. */
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Db } from './db.ts';

export type Rol = 'comprador' | 'almacen';
export interface UsuarioSesion { id: number; usuario: string; nombre: string; rol: Rol }
declare module 'fastify' { interface FastifyRequest { usuario?: UsuarioSesion } }

const COOKIE = 'ac_sesion', HORAS = 12;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export function hashClave(clave: string): string {
  const sal = randomBytes(16);
  return `scrypt$${sal.toString('hex')}$${scryptSync(clave, sal, 64).toString('hex')}`;
}
export function verificarClave(clave: string, guardado: string): boolean {
  const [alg, sal, h] = guardado.split('$');
  if (alg !== 'scrypt' || !sal || !h) return false;
  const a = scryptSync(clave, Buffer.from(sal, 'hex'), 64), b = Buffer.from(h, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}
export function validarClave(clave: string): string | null {
  if (clave.length < 10) return 'La contraseña debe tener al menos 10 caracteres.';
  if (!/[A-Za-z]/.test(clave) || !/\d/.test(clave)) return 'La contraseña debe tener letras y números.';
  return null;
}

function leerCookie(req: FastifyRequest, nombre: string): string | null {
  const h = req.headers.cookie; if (!h) return null;
  for (const p of h.split(';')) { const [k, ...v] = p.trim().split('='); if (k === nombre) return decodeURIComponent(v.join('=')); }
  return null;
}
/** Loopback (127.0.0.1, ::1 o ::ffff:127.0.0.1). */
export const esLoopback = (ip: string) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
const HOST_LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

/** La petición viaja cifrada: Fastify con TLS, o un proxy de esta misma PC (Tailscale Serve, Caddy…) que dice https. */
export function porHttps(req: FastifyRequest): boolean {
  if (req.protocol === 'https') return true;
  return esLoopback(req.ip) && String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}
/** De verdad es esta PC: conexión desde 127.0.0.1, con «localhost» en la dirección y sin pasar por un proxy.
    (Tailscale Serve también llega desde 127.0.0.1, pero añade X-Forwarded-For y Tailscale-*: por eso no basta la IP.) */
export function esLocalDeVerdad(req: FastifyRequest): boolean {
  if (!esLoopback(req.ip) || !HOST_LOCAL.test(String(req.headers.host || ''))) return false;
  return !Object.keys(req.headers).some(h => h.startsWith('x-forwarded') || h.startsWith('tailscale-') || h === 'forwarded' || h === 'x-real-ip' || h === 'via');
}
/** Se puede escribir una contraseña por aquí: HTTPS o la propia PC. */
export const conexionSegura = (req: FastifyRequest) => porHttps(req) || esLocalDeVerdad(req);

const ROLES: Rol[] = ['comprador', 'almacen'];
const nombreUsuario = (x: unknown) => {
  const u = String(x ?? '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,30}$/.test(u)) throw Object.assign(new Error('El usuario debe tener de 3 a 30 letras, números, punto, guion o guion bajo (sin espacios ni acentos).'), { statusCode: 400 });
  return u;
};
const nombreCompleto = (x: unknown) => {
  const n = String(x ?? '').trim().replace(/\s+/g, ' ');
  if (n.length < 2 || n.length > 60) throw Object.assign(new Error('Escribe el nombre (de 2 a 60 letras).'), { statusCode: 400 });
  return n;
};
const claveNueva = (x: unknown) => {
  const c = String(x ?? ''); const e = validarClave(c);
  if (e) throw Object.assign(new Error(e), { statusCode: 400 });
  return c;
};
const prohibido = (m: string) => Object.assign(new Error(m), { statusCode: 403 });

export interface Auth { requiereLogin: () => Promise<boolean>; sesionDe: (req: FastifyRequest) => Promise<UsuarioSesion | null> }

export function registrarAuth(app: FastifyInstance, db: Db): Auth {
  let hayUsuarios: boolean | null = null, revisado = 0;
  const requiereLogin = async () => {
    if (hayUsuarios === null || Date.now() - revisado > 15000) {
      const [{ n }] = await db.q<{ n: number }>('select count(*)::int as n from usuarios where activo');
      hayUsuarios = n > 0; revisado = Date.now();
    }
    return hayUsuarios;
  };
  const olvidar = () => { hayUsuarios = null; };
  const fallos = new Map<string, { n: number; hasta: number }>();

  const sesionDe = async (req: FastifyRequest): Promise<UsuarioSesion | null> => {
    const token = leerCookie(req, COOKIE); if (!token) return null;
    const [u] = await db.q<UsuarioSesion>(`select u.id, u.usuario, u.nombre, u.rol from sesiones s join usuarios u on u.id = s.usuario_id
      where s.token = $1 and s.expira > now() and u.activo`, [sha(token)]);
    return u ?? null;
  };
  const abrirSesion = async (req: FastifyRequest, rep: FastifyReply, id: number) => {
    const token = randomBytes(32).toString('hex');
    await db.q(`insert into sesiones (token, usuario_id, expira) values ($1, $2, now() + interval '${HORAS} hours')`, [sha(token), id]);
    await db.q('delete from sesiones where expira < now()');
    rep.header('Set-Cookie', `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${HORAS * 3600}${porHttps(req) ? '; Secure' : ''}`);
  };
  const soloComprador = (req: FastifyRequest) => {
    if (!req.usuario) throw Object.assign(new Error('Inicia sesión'), { statusCode: 401 });
    if (req.usuario.rol !== 'comprador') throw prohibido('Solo un usuario «comprador» puede administrar usuarios.');
  };
  const compradoresActivos = async (sinId?: number) =>
    (await db.q<{ n: number }>(`select count(*)::int as n from usuarios where activo and rol = 'comprador' and id <> $1`, [sinId ?? -1]))[0].n;

  app.addHook('onRequest', async (req: FastifyRequest, rep: FastifyReply) => {
    if (!req.url.startsWith('/api/')) return;
    const libre = ['/api/login', '/api/sesion', '/api/estado', '/api/primer-usuario'].some(p => req.url.startsWith(p));
    if (libre || !(await requiereLogin())) return;
    const u = await sesionDe(req);
    if (!u) return rep.code(401).send({ error: 'Inicia sesión' });
    req.usuario = u;
    if (u.rol === 'almacen' && req.method !== 'GET' && !req.url.startsWith('/api/logout') && !req.url.startsWith('/api/mi-clave'))
      return rep.code(403).send({ error: 'Tu usuario es de solo consulta' });
  });

  app.get('/api/sesion', async req => ({ requiereLogin: await requiereLogin(), usuario: await sesionDe(req) }));

  app.post('/api/login', async (req, rep) => {
    const ip = req.ip, f = fallos.get(ip);
    if (f && f.n >= 8 && f.hasta > Date.now()) return rep.code(429).send({ error: 'Demasiados intentos. Espera 15 minutos.' });
    const b = req.body as { usuario?: string; clave?: string };
    const [u] = await db.q<{ id: number; hash: string }>('select id, hash from usuarios where usuario = $1 and activo', [String(b.usuario || '').trim().toLowerCase()]);
    if (!u || !verificarClave(String(b.clave || ''), u.hash)) {
      const g = f && f.hasta > Date.now() ? f : { n: 0, hasta: Date.now() + 15 * 60000 }; g.n++; fallos.set(ip, g);
      return rep.code(401).send({ error: 'Usuario o contraseña incorrectos' });
    }
    fallos.delete(ip);
    await abrirSesion(req, rep, u.id);
    await db.q('insert into eventos (tipo, usuario, detalle) values ($1,$2,$3)', ['login', String(b.usuario), JSON.stringify({ ip })]);
    return { ok: true };
  });

  app.post('/api/logout', async (req, rep) => {
    const token = leerCookie(req, COOKIE);
    if (token) await db.q('delete from sesiones where token = $1', [sha(token)]);
    rep.header('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${porHttps(req) ? '; Secure' : ''}`);
    return { ok: true };
  });

  /* Registro del primer usuario: solo mientras no haya NINGUNO activo (la app está abierta). Queda «comprador» y con la sesión abierta.
     Mientras no hay usuarios la app está abierta a toda la red, así que esto no abre nada que no estuviera abierto. */
  app.post('/api/primer-usuario', async (req, rep) => {
    const b = (req.body ?? {}) as { usuario?: string; nombre?: string; clave?: string };
    const usuario = nombreUsuario(b.usuario), nombre = nombreCompleto(b.nombre), clave = claveNueva(b.clave);
    const [ya] = await db.q('select 1 from usuarios where usuario = $1', [usuario]);
    if (ya) return rep.code(409).send({ error: `Ya existe el usuario «${usuario}» (desactivado): elige otro nombre.` });
    const [u] = await db.q<{ id: number }>(`insert into usuarios (usuario, nombre, rol, hash)
      select $1, $2, 'comprador', $3 where not exists (select 1 from usuarios where activo) returning id`, [usuario, nombre, hashClave(clave)]);
    if (!u) return rep.code(409).send({ error: 'Ya hay usuarios creados: inicia sesión.' });
    olvidar();
    await abrirSesion(req, rep, u.id);
    await db.q('insert into eventos (tipo, usuario, detalle) values ($1,$2,$3)', ['usuario_creado', usuario, JSON.stringify({ primero: true, ip: req.ip })]);
    return { ok: true };
  });

  /* Cambiar la contraseña propia (cualquier rol): pide la actual. Cierra las demás sesiones de ese usuario. */
  app.post('/api/mi-clave', async (req, rep) => {
    if (!req.usuario) return rep.code(401).send({ error: 'Inicia sesión' });
    const b = (req.body ?? {}) as { actual?: string; nueva?: string };
    const [u] = await db.q<{ hash: string }>('select hash from usuarios where id = $1', [req.usuario.id]);
    if (!u || !verificarClave(String(b.actual || ''), u.hash)) return rep.code(400).send({ error: 'La contraseña actual no es correcta.' });
    const nueva = claveNueva(b.nueva);
    await db.q('update usuarios set hash = $1 where id = $2', [hashClave(nueva), req.usuario.id]);
    const token = leerCookie(req, COOKIE);
    await db.q('delete from sesiones where usuario_id = $1 and token <> $2', [req.usuario.id, sha(token || '')]);
    await db.q('insert into eventos (tipo, usuario, detalle) values ($1,$2,$3)', ['clave_cambiada', req.usuario.usuario, '{}']);
    return { ok: true };
  });

  /* Administración de usuarios: solo «comprador». */
  app.get('/api/usuarios', async req => {
    soloComprador(req);
    return db.q('select id, usuario, nombre, rol, activo, creado from usuarios order by activo desc, nombre');
  });
  app.post('/api/usuarios', async (req, rep) => {
    soloComprador(req);
    const b = (req.body ?? {}) as { usuario?: string; nombre?: string; rol?: string; clave?: string };
    const usuario = nombreUsuario(b.usuario), nombre = nombreCompleto(b.nombre), clave = claveNueva(b.clave);
    const rol = ROLES.includes(b.rol as Rol) ? b.rol as Rol : 'almacen';
    const [ya] = await db.q('select 1 from usuarios where usuario = $1', [usuario]);
    if (ya) return rep.code(409).send({ error: `Ya existe el usuario «${usuario}».` });
    const [u] = await db.q<{ id: number }>('insert into usuarios (usuario, nombre, rol, hash) values ($1,$2,$3,$4) returning id', [usuario, nombre, rol, hashClave(clave)]);
    olvidar();
    await db.q('insert into eventos (tipo, usuario, detalle) values ($1,$2,$3)', ['usuario_creado', req.usuario!.usuario, JSON.stringify({ usuario, rol })]);
    return { id: u.id };
  });
  app.put('/api/usuarios/:id', async (req, rep) => {
    soloComprador(req);
    const id = Number((req.params as { id: string }).id);
    const b = (req.body ?? {}) as { nombre?: string; rol?: string; activo?: boolean; clave?: string };
    const [u] = await db.q<{ id: number; usuario: string; rol: Rol; activo: boolean }>('select id, usuario, rol, activo from usuarios where id = $1', [id]);
    if (!u) return rep.code(404).send({ error: 'No existe ese usuario.' });
    const rol = b.rol === undefined ? u.rol : ROLES.includes(b.rol as Rol) ? b.rol as Rol : u.rol;
    const activo = b.activo === undefined ? u.activo : !!b.activo;
    if ((rol !== 'comprador' || !activo) && u.rol === 'comprador' && u.activo && (await compradoresActivos(id)) === 0)
      return rep.code(409).send({ error: 'Tiene que quedar al menos un «comprador» activo.' });
    const cambios: string[] = [];
    if (b.nombre !== undefined) { await db.q('update usuarios set nombre = $1 where id = $2', [nombreCompleto(b.nombre), id]); cambios.push('nombre'); }
    if (rol !== u.rol) { await db.q('update usuarios set rol = $1 where id = $2', [rol, id]); cambios.push('rol'); }
    if (activo !== u.activo) { await db.q('update usuarios set activo = $1 where id = $2', [activo, id]); cambios.push(activo ? 'activado' : 'desactivado'); }
    if (b.clave !== undefined && b.clave !== '') { await db.q('update usuarios set hash = $1 where id = $2', [hashClave(claveNueva(b.clave)), id]); cambios.push('clave'); }
    if (cambios.some(c => c === 'clave' || c === 'rol' || c === 'desactivado')) await db.q('delete from sesiones where usuario_id = $1', [id]);
    olvidar();
    await db.q('insert into eventos (tipo, usuario, detalle) values ($1,$2,$3)', ['usuario_cambiado', req.usuario!.usuario, JSON.stringify({ usuario: u.usuario, cambios })]);
    return { ok: true };
  });

  return { requiereLogin, sesionDe };
}
