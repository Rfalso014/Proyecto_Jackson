/* Login opcional.
   - Si no hay usuarios activos, la app queda abierta (como en la etapa 1).
   - Con usuarios: cookie de sesión HttpOnly + SameSite=Strict, 12 horas. En la base se guarda el hash del token.
   - Roles: "comprador" puede todo; "almacen" solo consulta y descarga (GET).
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

export function registrarAuth(app: FastifyInstance, db: Db) {
  let hayUsuarios: boolean | null = null, revisado = 0;
  const requiereLogin = async () => {
    if (hayUsuarios === null || Date.now() - revisado > 15000) {
      const [{ n }] = await db.q<{ n: number }>('select count(*)::int as n from usuarios where activo');
      hayUsuarios = n > 0; revisado = Date.now();
    }
    return hayUsuarios;
  };
  const fallos = new Map<string, { n: number; hasta: number }>();

  const sesionDe = async (req: FastifyRequest): Promise<UsuarioSesion | null> => {
    const token = leerCookie(req, COOKIE); if (!token) return null;
    const [u] = await db.q<UsuarioSesion>(`select u.id, u.usuario, u.nombre, u.rol from sesiones s join usuarios u on u.id = s.usuario_id
      where s.token = $1 and s.expira > now() and u.activo`, [sha(token)]);
    return u ?? null;
  };

  app.addHook('onRequest', async (req: FastifyRequest, rep: FastifyReply) => {
    if (!req.url.startsWith('/api/')) return;
    const libre = ['/api/login', '/api/sesion', '/api/estado'].some(p => req.url.startsWith(p));
    if (libre || !(await requiereLogin())) return;
    const u = await sesionDe(req);
    if (!u) return rep.code(401).send({ error: 'Inicia sesión' });
    req.usuario = u;
    if (u.rol === 'almacen' && req.method !== 'GET' && !req.url.startsWith('/api/logout'))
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
    const token = randomBytes(32).toString('hex');
    await db.q(`insert into sesiones (token, usuario_id, expira) values ($1, $2, now() + interval '${HORAS} hours')`, [sha(token), u.id]);
    await db.q('delete from sesiones where expira < now()');
    await db.q('insert into eventos (tipo, usuario, detalle) values ($1,$2,$3)', ['login', String(b.usuario), JSON.stringify({ ip })]);
    rep.header('Set-Cookie', `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${HORAS * 3600}`);
    return { ok: true };
  });

  app.post('/api/logout', async (req, rep) => {
    const token = leerCookie(req, COOKIE);
    if (token) await db.q('delete from sesiones where token = $1', [sha(token)]);
    rep.header('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
    return { ok: true };
  });
}
