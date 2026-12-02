/* Navegador sin ventana para leer páginas de suplidores que arman la lista con JavaScript.
   Usa el Edge o el Chrome que ya tiene la PC (no descarga ningún navegador). Abre la página como una persona,
   espera a que aparezca la lista y devuelve:
     - el HTML ya armado (para leer las tarjetas o el texto de cada equipo), y
     - los datos JSON que la página pidió por detrás (lo más confiable: no depende del diseño).
   Seguridad: no entra a la red interna (salvo PRECIOS_RED_LOCAL=si para pruebas), no descarga archivos,
   no carga imágenes ni videos y se cierra solo a los 2 minutos sin uso. */
import { isIP } from 'node:net';
import type { Browser } from 'playwright-core';

const AGENTE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36 AsistenteCompras/1.0';
let abierto: Promise<Browser> | null = null;
let cierre: ReturnType<typeof setTimeout> | null = null;

async function abrir(): Promise<Browser> {
  const { chromium } = await import('playwright-core');
  const errores: string[] = [];
  if (process.env.NAVEGADOR_RUTA) return chromium.launch({ executablePath: process.env.NAVEGADOR_RUTA, headless: true });
  for (const channel of ['msedge', 'chrome']) {
    try { return await chromium.launch({ channel, headless: true }); } catch (e) { errores.push(`${channel}: ${(e as Error).message.split('\n')[0]}`); }
  }
  throw new Error('No se encontró Edge ni Chrome en esta PC para leer páginas hechas con JavaScript.');
}
async function navegador(): Promise<Browser> {
  if (cierre) clearTimeout(cierre);
  abierto ??= abrir().catch(e => { abierto = null; throw e; });
  const b = await abierto;
  if (!b.isConnected()) { abierto = null; return navegador(); }
  return b;
}
function programarCierre() {
  if (cierre) clearTimeout(cierre);
  cierre = setTimeout(async () => { const b = abierto; abierto = null; if (b) (await b.catch(() => null))?.close().catch(() => {}); }, 2 * 60 * 1000);
}

/** Direcciones de la red interna que la página no puede pedir (por si una página intenta entrar a equipos de la oficina). */
function interna(host: string): boolean {
  if (process.env.PRECIOS_RED_LOCAL === 'si') return false;
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local')) return true;
  if (isIP(h) === 4) { const [a, b] = h.split('.').map(Number); return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127); }
  if (isIP(h) === 6) return h === '::1' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80');
  return false;
}

export async function leerConNavegador(url: string): Promise<{ html: string; jsons: unknown[] }> {
  const b = await navegador();
  const ctx = await b.newContext({ userAgent: AGENTE, locale: 'es-DO', acceptDownloads: false, serviceWorkers: 'block', javaScriptEnabled: true });
  const jsons: unknown[] = [];
  try {
    const page = await ctx.newPage();
    await page.route('**/*', route => {
      const req = route.request();
      let u: URL; try { u = new URL(req.url()); } catch { return route.abort(); }
      if (!['http:', 'https:', 'data:', 'blob:'].includes(u.protocol) || ((u.protocol === 'http:' || u.protocol === 'https:') && interna(u.hostname))) return route.abort();
      if (['image', 'media', 'font'].includes(req.resourceType())) return route.abort();
      return route.continue();
    });
    // los datos que la página pide por detrás (fetch/XHR) y vienen en JSON
    page.on('response', async r => {
      try {
        const tipo = r.request().resourceType(), ct = r.headers()['content-type'] || '';
        if ((tipo === 'fetch' || tipo === 'xhr') && ct.includes('json') && r.ok()) { const t = await r.text(); if (t.length < 15_000_000) jsons.push(JSON.parse(t)); }
      } catch { /* respuesta incompleta o no es JSON: se ignora */ }
    });
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
    // listas que cargan más equipos al bajar: se baja hasta el final (máximo 15 veces)
    for (let k = 0; k < 15; k++) {
      const antes = await page.evaluate(() => document.body?.scrollHeight ?? 0);
      await page.evaluate(() => window.scrollTo(0, document.body?.scrollHeight ?? 0));
      await page.waitForTimeout(600);
      await page.waitForLoadState('networkidle', { timeout: 3_000 }).catch(() => {});
      if ((await page.evaluate(() => document.body?.scrollHeight ?? 0)) <= antes) break;
    }
    return { html: await page.content(), jsons };
  } finally {
    await ctx.close().catch(() => {});
    programarCierre();
  }
}
