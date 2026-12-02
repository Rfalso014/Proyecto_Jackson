/* Arma el paquete del programa, lo cifra, compila el instalador y (si no se pide lo contrario) lo sube a la rama `update`.
 *
 *     npm run publicar               → paquete + instalador + commit y push a origin/update
 *     npm run publicar -- --sin-subir → solo paquete e instalador (para probar)
 *
 * - Solo entra lo de GESTIONADOS (nunca data\, respaldos\, .env ni node_modules). Si aparece algo que no debe viajar, se detiene.
 * - La clave vive en el Administrador de credenciales de Windows y en Documentos\Asistente_clave_instalacion.txt (fuera del proyecto).
 *   Quien instala necesita ese archivo o su texto. No se sube a ningún lado.
 * - Para subir: hay que estar en la rama `update` y con todo el código ya guardado en git (el paquete debe ser ese código).
 * Basado en herramientas\publicar.py del proyecto de Luis. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, extname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const INSTALADOR = join(RAIZ, 'instalador');
const SALIDA = join(INSTALADOR, 'salida');
const PANEL = join(SALIDA, 'AsistentePanel.exe');
const PAQUETE = join(SALIDA, 'asistente.pkg');
const INSTALAR = join(SALIDA, 'InstalarAsistente.exe');
const ARCHIVO_CLAVE = join(homedir(), 'Documents', 'Asistente_clave_instalacion.txt');
const CSC = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
const TAR = 'C:\\Windows\\System32\\tar.exe';
const RAMA = 'update';

const GESTIONADOS = [
  'package.json', 'package-lock.json', '.env.example', 'README.md',
  'apps/server/package.json', 'apps/server/src', 'apps/server/semilla',
  'apps/web/package.json', 'apps/web/dist',
  'packages/core/package.json', 'packages/core/src',
  'bot/motor_bot', 'bot/servicio.py', 'bot/requirements.txt',
  'ocr', 'db', 'scripts',
  'AsistentePanel.exe',
];
const PROHIBIDAS = new Set(['.xlsx', '.xls', '.xlsm', '.csv', '.db', '.sqlite', '.sqlite3', '.dump', '.pdf', '.log', '.jsonl', '.env', '.pem', '.key', '.pfx', '.p12', '.bak', '.zip', '.gz', '.pkg']);
const PARTES_PROHIBIDAS = new Set(['data', 'respaldos', 'logs', 'node_modules', '.venv', 'test', '.git', '.claude', 'boceto', 'fixtures']);
const TEXTOS_PROHIBIDOS = ['@baldera.net', 'github_pat_', 'ghp_', 'Asistente_clave_instalacion'].map(t => Buffer.from(t));
const REFS = ['System.IO.Compression.dll', 'System.IO.Compression.FileSystem.dll', 'System.Management.dll', 'System.Windows.Forms.dll', 'System.Drawing.dll', 'System.Web.Extensions.dll', 'System.Core.dll', 'Microsoft.CSharp.dll'].map(r => '/r:' + r);

const sinSubir = process.argv.includes('--sin-subir');
const correr = (exe, args, o = {}) => execFileSync(exe, args, { stdio: 'inherit', ...o });
const git = (...a) => execFileSync('git', a, { cwd: RAIZ, encoding: 'utf-8' }).trim();
const paso = t => console.log('\n» ' + t);

function compilar(salida, main, fuentes, extra = []) {
  correr(CSC, ['/nologo', '/codepage:65001', '/optimize', '/target:winexe', `/out:${salida}`, '/win32icon:asistente.ico', '/win32manifest:app.manifest', ...extra, ...REFS, `/main:${main}`, ...fuentes], { cwd: INSTALADOR });
}

/** [ruta relativa con «/», archivo] de todo lo que va en el paquete, comprobando que no se cuele nada. */
function archivos() {
  const clave = existsSync(ARCHIVO_CLAVE) ? [Buffer.from(readFileSync(ARCHIVO_CLAVE, 'ascii').trim())] : [];
  const out = [];
  const visitar = (rel, f) => {
    if (statSync(f).isDirectory()) { for (const n of readdirSync(f).sort()) if (n !== '__pycache__') visitar(rel + '/' + n, join(f, n)); return; }
    if (f.endsWith('.pyc')) return;
    if (PROHIBIDAS.has(extname(f).toLowerCase()) || rel.split('/').some(p => PARTES_PROHIBIDAS.has(p))) throw new Error(`Detenido: ${rel} no debe ir en el paquete.`);
    if (!f.endsWith('.exe')) { const d = readFileSync(f); for (const t of [...TEXTOS_PROHIBIDOS, ...clave]) if (d.includes(t)) throw new Error(`Detenido: ${rel} contiene un dato que no debe viajar.`); }
    out.push([rel, f]);
  };
  for (const g of GESTIONADOS) {
    const f = g === 'AsistentePanel.exe' ? PANEL : join(RAIZ, ...g.split('/'));
    if (!existsSync(f)) throw new Error(`Falta ${g}.`);
    visitar(g, f);
  }
  return out;
}

function empaquetar(zip) {
  const lista = archivos();
  const h = createHash('sha256');
  for (const [rel, f] of lista) { h.update(rel); if (rel !== 'AsistentePanel.exe') h.update(readFileSync(f)); }   // el compilador no da el mismo .exe dos veces
  const d = new Date(), p = n => String(n).padStart(2, '0');
  const version = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}-${h.digest('hex').slice(0, 7)}`;
  const tmp = mkdtempSync(join(tmpdir(), 'asistente_paquete_'));
  try {
    for (const [rel, f] of lista) { const destino = join(tmp, ...rel.split('/')); mkdirSync(dirname(destino), { recursive: true }); copyFileSync(f, destino); }
    writeFileSync(join(tmp, 'version.json'), JSON.stringify({ version, gestionados: GESTIONADOS }));
    correr(TAR, ['-a', '-c', '-f', zip, '-C', tmp, ...readdirSync(tmp)]);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
  return { version, n: lista.length };
}

paso('Compilando el panel…');
mkdirSync(SALIDA, { recursive: true });
compilar(PANEL, 'Asistente.ProgramaPanel', ['Comun.cs', 'Panel.cs']);

paso('Compilando la web…');
correr(process.platform === 'win32' ? 'cmd' : 'npm', process.platform === 'win32' ? ['/c', 'npm', 'run', 'build'] : ['run', 'build'], { cwd: RAIZ, stdio: ['ignore', 'ignore', 'inherit'] });

if (!existsSync(ARCHIVO_CLAVE)) paso('Creando la clave del paquete (Documentos\\Asistente_clave_instalacion.txt)…');
correr(PANEL, ['--generar-clave', ARCHIVO_CLAVE, '--log', join(SALIDA, 'publicar.txt')]);

paso('Armando el paquete…');
const tmp = mkdtempSync(join(tmpdir(), 'asistente_zip_'));
let version;
try {
  const zip = join(tmp, 'paquete.zip');
  const r = empaquetar(zip); version = r.version;
  console.log(`Paquete ${version}: ${r.n} archivos, ${(statSync(zip).size / 1e6).toFixed(1)} MB sin cifrar.`);
  correr(PANEL, ['--cifrar', zip, '--a', PAQUETE]);
} finally { rmSync(tmp, { recursive: true, force: true }); }
const cifrado = readFileSync(PAQUETE);
if (cifrado.subarray(0, 4).toString() !== 'ASC1' || cifrado.subarray(0, 64).includes(Buffer.from('PK\x03\x04')) || cifrado.includes(Buffer.from('version.json'))) throw new Error('Detenido: el paquete no parece cifrado.');

paso('Compilando el instalador…');
compilar(INSTALAR, 'Asistente.ProgramaInstalador', ['Comun.cs', 'Panel.cs', 'Instalador.cs'], [`/resource:${PAQUETE},Paquete.pkg`]);
console.log(`Cifrado: ${(cifrado.length / 1e6).toFixed(1)} MB. Instalador: ${relative(RAIZ, INSTALAR).split(sep).join('/')}`);

if (sinSubir) { console.log('\nNo se subió nada (--sin-subir).'); process.exit(0); }

paso('Subiendo a GitHub (rama update)…');
if (git('branch', '--show-current') !== RAMA) throw new Error(`Para publicar hay que estar en la rama ${RAMA}.`);
const pendientes = git('status', '--porcelain').split('\n').filter(l => l && !l.endsWith('paquete/asistente.pkg'));
if (pendientes.length) throw new Error('Hay cambios sin guardar en git: haz commit primero, así el paquete es exactamente ese código.\n' + pendientes.join('\n'));
mkdirSync(join(RAIZ, 'paquete'), { recursive: true });
cpSync(PAQUETE, join(RAIZ, 'paquete', 'asistente.pkg'));
git('add', 'paquete/asistente.pkg');
execFileSync('git', ['commit', '-q', '-m', `Paquete ${version}\n\nLo instala el botón «Actualizar» del panel.\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`], { cwd: RAIZ, stdio: 'inherit' });
correr('git', ['push', 'origin', RAMA], { cwd: RAIZ });
console.log(`\nLISTO. Rama ${RAMA}, versión ${version}. Las PC instaladas lo reciben con «Actualizar».`);
