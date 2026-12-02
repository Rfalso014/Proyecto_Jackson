/* Administración de usuarios desde la consola (lo ejecuta la persona encargada, no la app):
     npm run usuarios -- listar
     npm run usuarios -- crear <usuario> <comprador|almacen> "Nombre Apellido"
     npm run usuarios -- clave <usuario>        (cambiar contraseña)
     npm run usuarios -- desactivar <usuario>
     npm run usuarios -- activar <usuario>
   La contraseña se pide por teclado y no se muestra. Mientras no haya usuarios activos, la app no pide login. */
import './entorno.ts';
import { createInterface } from 'node:readline';
import { conectar } from './db.ts';
import { hashClave, validarClave } from './auth.ts';

/* Un solo lector para todas las preguntas; lo que se escribe se muestra como asteriscos. */
let rl: ReturnType<typeof createInterface> | null = null;
let preguntaActual = '';
const lineas: string[] = []; const esperando: ((s: string | null) => void)[] = [];
function lector() {
  if (rl) return rl;
  rl = createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
  const rlx = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream };
  rlx._writeToOutput = (s: string) => { rlx.output.write(s.includes(preguntaActual) ? s : (s === '\r\n' || s === '\n' ? s : '*')); };
  rl.on('line', l => { const w = esperando.shift(); if (w) w(l); else lineas.push(l); });
  rl.on('close', () => { while (esperando.length) esperando.shift()!(null); });
  return rl;
}
function pedirOculto(pregunta: string): Promise<string> {
  const r = lector(); preguntaActual = pregunta; process.stdout.write(pregunta);
  return new Promise((res, rej) => {
    const l = lineas.shift();
    if (l !== undefined) return res(l);
    esperando.push(s => s === null ? rej(new Error('No se recibió la contraseña.')) : res(s));
    void r;
  });
}
async function pedirClave(): Promise<string> {
  for (;;) {
    const a = await pedirOculto('Contraseña: '); const err = validarClave(a);
    if (err) { console.log('\n' + err); continue; }
    if (a !== await pedirOculto('\nRepítela: ')) { console.log('\nNo coinciden.'); continue; }
    process.stdout.write('\n'); rl?.close();
    return a;
  }
}

const [cmd, usuario, rol, ...resto] = process.argv.slice(2);
const db = await conectar();
const u = (usuario || '').trim().toLowerCase();
try {
  if (cmd === 'listar' || !cmd) {
    const rows = await db.q<{ usuario: string; nombre: string; rol: string; activo: boolean }>('select usuario, nombre, rol, activo from usuarios order by usuario');
    if (!rows.length) console.log('No hay usuarios: la app no pide login.');
    for (const r of rows) console.log(`${r.activo ? '✓' : '✗'} ${r.usuario.padEnd(16)} ${r.rol.padEnd(10)} ${r.nombre}`);
  } else if (cmd === 'crear') {
    if (!/^[a-z0-9._-]{3,30}$/.test(u)) throw new Error('Usuario inválido (3 a 30 letras minúsculas, números, punto o guion).');
    if (rol !== 'comprador' && rol !== 'almacen') throw new Error('El rol debe ser "comprador" o "almacen".');
    const nombre = resto.join(' ').trim() || u;
    const hash = hashClave(await pedirClave());
    await db.q('insert into usuarios (usuario, nombre, rol, hash) values ($1,$2,$3,$4)', [u, nombre, rol, hash]);
    console.log(`Usuario "${u}" creado (${rol}). Desde ahora la app pide login.`);
  } else if (cmd === 'clave') {
    const hash = hashClave(await pedirClave());
    const r = await db.q('update usuarios set hash = $1 where usuario = $2 returning id', [hash, u]);
    if (!r.length) throw new Error('No existe ese usuario.');
    await db.q('delete from sesiones where usuario_id = (select id from usuarios where usuario = $1)', [u]);
    console.log('Contraseña cambiada. Se cerraron sus sesiones abiertas.');
  } else if (cmd === 'desactivar' || cmd === 'activar') {
    const r = await db.q('update usuarios set activo = $1 where usuario = $2 returning id', [cmd === 'activar', u]);
    if (!r.length) throw new Error('No existe ese usuario.');
    if (cmd === 'desactivar') await db.q('delete from sesiones where usuario_id = (select id from usuarios where usuario = $1)', [u]);
    console.log(`Usuario "${u}" ${cmd === 'activar' ? 'activado' : 'desactivado'}.`);
  } else console.log('Comandos: listar | crear <usuario> <comprador|almacen> "Nombre" | clave <usuario> | desactivar <usuario> | activar <usuario>');
} catch (e) { console.error('Error:', (e as Error).message); process.exitCode = 1; }
await db.cerrar();
