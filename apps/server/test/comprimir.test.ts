import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import Fastify, { type FastifyInstance } from 'fastify';
import estatico from '@fastify/static';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registrarCompresion } from '../src/comprimir.ts';

const JS = 'export const hola = "ñandú";\n'.repeat(400), PC = '10.0.0.50', gz = { 'accept-encoding': 'gzip, br' };
let dir: string, app: FastifyInstance;
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'comprimir-')); mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'assets/index-abc.js'), JS); writeFileSync(join(dir, 'index.html'), '<!doctype html><p>inicio</p>');
  app = Fastify(); registrarCompresion(app);
  await app.register(estatico, { root: dir });
  app.get('/api/grande', async () => ({ filas: Array.from({ length: 500 }, (_, i) => ({ i, nombre: 'Móvil' })) }));
  app.get('/api/chico', async () => ({ ok: true }));
  app.get('/api/foto', async (_q, r) => r.type('image/png').send(Buffer.alloc(9000, 1)));
  app.setNotFoundHandler((_q, r) => r.sendFile('index.html'));
});
afterAll(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); });

describe('respuestas comprimidas', () => {
  it('los archivos de la web van comprimidos, completos y para guardar (también la segunda vez)', async () => {
    for (let k = 0; k < 2; k++) {
      const r = await app.inject({ url: '/assets/index-abc.js', headers: gz });
      expect(r.headers['content-encoding']).toBe('gzip');
      expect(r.headers['cache-control']).toContain('immutable');
      expect(Number(r.headers['content-length'])).toBe(r.rawPayload.length);
      expect(gunzipSync(r.rawPayload).toString('utf8')).toBe(JS);
    }
  });
  it('sin gzip en el navegador llega tal cual', async () => {
    const r = await app.inject({ url: '/assets/index-abc.js' });
    expect(r.headers['content-encoding']).toBeUndefined(); expect(r.body).toBe(JS);
  });
  it('un archivo que ya no existe no se queda guardado', async () => {
    const r = await app.inject({ url: '/assets/vieja.js', headers: gz });
    expect(r.body).toContain('inicio'); expect(String(r.headers['cache-control'])).not.toContain('immutable');
  });
  it('los datos se comprimen para otra PC, no en la propia; lo pequeño y las fotos nunca', async () => {
    const otra = await app.inject({ url: '/api/grande', headers: gz, remoteAddress: PC });
    expect(otra.headers['content-encoding']).toBe('gzip');
    expect(JSON.parse(gunzipSync(otra.rawPayload).toString('utf8')).filas).toHaveLength(500);
    expect((await app.inject({ url: '/api/grande', headers: gz })).headers['content-encoding']).toBeUndefined();
    for (const url of ['/api/chico', '/api/foto']) expect((await app.inject({ url, headers: gz, remoteAddress: PC })).headers['content-encoding']).toBeUndefined();
  });
});
