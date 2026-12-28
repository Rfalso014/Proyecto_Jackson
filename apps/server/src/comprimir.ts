/* Respuestas más ligeras para las otras PC de la red, con el gzip que ya trae Node (sin librerías):
   - Los archivos de la web (/assets/…) llevan un código en el nombre que cambia en cada versión: se comprimen una sola vez
     (quedan en memoria) y el navegador los guarda, así que no se vuelven a pedir hasta que haya una versión nueva.
   - Los datos (/api/…) se comprimen al vuelo, menos en la propia PC, donde no hay red que ahorrar. */
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import type { Readable } from 'node:stream';
import type { FastifyInstance } from 'fastify';

const comprimido = promisify(gzip);
const MINIMO = 2048;
const TEXTO = /javascript|json|css|svg|text\//;
const esLocal = (ip: string) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';

export function registrarCompresion(app: FastifyInstance) {
  const listos = new Map<string, Buffer>();
  app.addHook('onSend', async (req, rep, cuerpo) => {
    const ruta = req.url.split('?')[0], tipo = String(rep.getHeader('content-type') ?? ''), esArchivo = ruta.startsWith('/assets/');
    if (rep.statusCode !== 200 || req.method !== 'GET' || !cuerpo) return cuerpo;
    // un archivo que ya no existe devuelve la página de inicio: eso no se guarda
    if (esArchivo && !tipo.includes('text/html')) rep.header('cache-control', 'public, max-age=31536000, immutable');
    if (!TEXTO.test(tipo) || rep.getHeader('content-encoding') || !/\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))) return cuerpo;
    let datos: Buffer;
    if (esArchivo && typeof (cuerpo as Readable).pipe === 'function' && !tipo.includes('text/html')) {
      const ya = listos.get(ruta);
      if (ya) { (cuerpo as Readable).destroy(); datos = ya; }
      else {
        const partes: Buffer[] = [];
        for await (const p of cuerpo as Readable) partes.push(Buffer.from(p));
        datos = await comprimido(Buffer.concat(partes));
        listos.set(ruta, datos);
      }
    } else if (typeof cuerpo === 'string' && cuerpo.length >= MINIMO && !esLocal(req.ip)) datos = await comprimido(cuerpo, { level: 5 });
    else return cuerpo;
    rep.header('content-encoding', 'gzip').header('vary', 'accept-encoding').header('content-length', datos.length);
    return datos;
  });
}
