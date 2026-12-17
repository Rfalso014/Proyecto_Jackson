/* Arranca el bot del ERP (app/bot/servicio.py, el mismo motor del sistema de Luis) y le pasa las peticiones
   de la web. El bot escucha solo en 127.0.0.1 y pide una clave que se guarda en app/data/bot/.clave. */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATOS, ENTRADA } from './entrada.ts';

const aqui = dirname(fileURLToPath(import.meta.url));
const CARPETA_BOT = join(aqui, '../../../bot');
const PYTHON = process.platform === 'win32' ? join(CARPETA_BOT, '.venv', 'Scripts', 'python.exe') : join(CARPETA_BOT, '.venv', 'bin', 'python');
export const PUERTO = Number(process.env.BOT_PUERTO || 5186);
const DATOS_BOT = process.env.BOT_DATOS || join(DATOS, 'bot');

let hijo: ChildProcess | null = null;
let apagando = false;
let motivo = '';

function clave(): string {
  mkdirSync(DATOS_BOT, { recursive: true });
  const ruta = join(DATOS_BOT, '.clave');
  if (existsSync(ruta)) { const c = readFileSync(ruta, 'utf-8').trim(); if (c.length >= 32) return c; }
  const c = randomBytes(24).toString('hex');
  writeFileSync(ruta, c, { mode: 0o600 });
  return c;
}
const CLAVE = clave();

export const disponible = () => !motivo;
export const motivoNoDisponible = () => motivo;

/** Llama al bot. Devuelve [código, datos]. */
export async function llamar(metodo: string, ruta: string, cuerpo?: unknown, ms = 15_000): Promise<[number, unknown]> {
  try {
    const r = await fetch(`http://127.0.0.1:${PUERTO}${ruta}`, {
      method: metodo, signal: AbortSignal.timeout(ms),
      headers: { 'X-Bot-Token': CLAVE, ...(cuerpo !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: cuerpo !== undefined ? JSON.stringify(cuerpo) : undefined,
    });
    return [r.status, await r.json()];
  } catch {
    return [503, { error: motivo || 'El bot no responde. Se está arrancando: intenta en unos segundos.' }];
  }
}

async function yaCorre() { const [c] = await llamar('GET', '/estado'); return c === 200; }

export async function iniciarBot(log: (m: string) => void) {
  if (process.env.BOT === 'no') { motivo = 'El bot está apagado en esta instalación (BOT=no).'; return; }
  if (!existsSync(PYTHON)) { motivo = 'El bot no está instalado: falta app\\bot\\.venv (ver README, «Bot del ERP»).'; log(motivo); return; }
  if (await yaCorre()) { log(`Bot del ERP: ya estaba corriendo en 127.0.0.1:${PUERTO}`); return; }
  const arrancar = () => {
    if (apagando) return;
    hijo = spawn(PYTHON, [join(CARPETA_BOT, 'servicio.py')], {
      cwd: CARPETA_BOT, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, BOT_TOKEN: CLAVE, BOT_PUERTO: String(PUERTO), BOT_DATOS: DATOS_BOT, CARPETA_ENTRADA: ENTRADA, PYTHONIOENCODING: 'utf-8' },
    });
    hijo.stdout?.on('data', b => log('Bot: ' + String(b).trim()));
    hijo.stderr?.on('data', b => { const t = String(b).trim(); if (t) log('Bot (error): ' + t.slice(0, 500)); });
    hijo.on('exit', async code => {
      hijo = null;
      if (apagando) return;
      if (await yaCorre()) return;            // otro proceso del bot ya ocupa el puerto (por ejemplo, tras un reinicio)
      log(`Bot del ERP se cerró (código ${code}); se vuelve a arrancar en 5 s.`);
      setTimeout(arrancar, 5000);
    });
  };
  arrancar();
  const cerrar = () => { apagando = true; hijo?.kill(); };
  process.once('exit', cerrar);
  process.once('SIGINT', () => { cerrar(); process.exit(0); });
  process.once('SIGTERM', () => { cerrar(); process.exit(0); });
}
