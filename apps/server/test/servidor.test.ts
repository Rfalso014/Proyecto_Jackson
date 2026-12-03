/* Pruebas del servidor con una base PGlite en memoria: no tocan app/data ni la red. */
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { abrir, type Db } from '../src/db.ts';
import { copiarBase } from '../src/copiar-base.ts';
import * as D from '../src/datos.ts';
import * as P from '../src/precios.ts';
import * as WA from '../src/whatsapp.ts';

const aqui = dirname(fileURLToPath(import.meta.url));
let db: Db;
beforeAll(async () => { db = await abrir({ dir: 'memory://' }); await D.sembrar(db); }, 60_000);
afterAll(async () => { await db?.cerrar(); });

const n = async (sql: string, p: unknown[] = []) => (await db.q<{ n: number }>(`select count(*)::int as n from ${sql}`, p))[0].n;

/** Un suplidor por foto con una lista, sus filas, un precio y su historial; y otro por enlace (inactivo: así no se lee la red). */
async function suplidores() {
  const [foto] = await db.q<{ id: number }>(`insert into precio_fuentes (nombre, url, grupo, tipo) values ('Foto SRL', '', 'otros', 'foto') returning id`);
  const [lista] = await db.q<{ id: number }>(`insert into precio_listas (fuente_id, vigencia) values ($1, '2026-12-01') returning id`, [foto.id]);
  await db.q(`insert into precio_lista_filas (lista_id, orden, marca, modelo, precio, clave) values ($1, 1, 'SAMSUNG', 'A15', 9500, 'a15'), ($1, 2, 'TECNO', 'SPARK 20', 7200, 'spark20')`, [lista.id]);
  const [it] = await db.q<{ id: number }>(`insert into precio_items (fuente_id, nombre, precio, vinculo, modulo, modelo_id) values ($1, 'SAMSUNG A15', 9500, 'confirmado', 'ep', 'SAMSUNG A15') returning id`, [foto.id]);
  await db.q(`insert into precio_historial (item_id, precio) values ($1, 9900), ($1, 9500)`, [it.id]);
  const [web] = await db.q<{ id: number }>(`insert into precio_fuentes (nombre, url, grupo, activo) values ('Web SRL', 'https://ejemplo.test/precios', 'otros', false) returning id`);
  await db.q(`insert into precio_items (fuente_id, nombre, precio) values ($1, 'TECNO SPARK 20', 7100)`, [web.id]);
  return { foto: foto.id, lista: lista.id, item: it.id, web: web.id };
}

describe('migraciones', () => {
  it('se aplican todas, en orden', async () => {
    const archivos = readdirSync(join(aqui, '../src/migraciones')).filter(f => f.endsWith('.sql')).sort();
    const hechas = (await db.q<{ nombre: string }>('select nombre from _migraciones order by nombre')).map(r => r.nombre);
    expect(hechas).toEqual(archivos);
    expect(await n('tiendas')).toBeGreaterThan(10);   // la semilla
  });
});

describe('papelera de suplidores', () => {
  it('quitar guarda todo y restaurar lo devuelve con los mismos ids', async () => {
    const s = await suplidores();
    const antes = { filas: await n('precio_lista_filas where lista_id = $1', [s.lista]), hist: await n('precio_historial where item_id = $1', [s.item]) };
    const f = await P.borrarFuente(db, s.foto);
    expect(f.nombre).toBe('Foto SRL');
    expect(await n('precio_fuentes where id = $1', [s.foto])).toBe(0);
    expect(await n('precio_listas where id = $1', [s.lista])).toBe(0);
    const [pap] = await P.papelera(db, 'otros');
    expect(pap).toMatchObject({ nombre: 'Foto SRL', detalle: '1 lista(s) por foto' });

    await P.restaurar(db, pap.id);
    expect(await n('precio_fuentes where id = $1', [s.foto])).toBe(1);
    expect(await n('precio_lista_filas where lista_id = $1', [s.lista])).toBe(antes.filas);
    expect(await n('precio_historial where item_id = $1', [s.item])).toBe(antes.hist);
    const [it] = await db.q<{ vinculo: string; modelo_id: string }>('select vinculo, modelo_id from precio_items where id = $1', [s.item]);
    expect(it).toEqual({ vinculo: 'confirmado', modelo_id: 'SAMSUNG A15' });
    expect(await P.papelera(db, 'otros')).toHaveLength(0);
    await expect(P.restaurar(db, pap.id)).rejects.toThrow(/papelera/);
  });

  it('lo que lleva más de 30 días se borra para siempre', async () => {
    const [{ id }] = await db.q<{ id: number }>(`select id from precio_fuentes where nombre = 'Web SRL' limit 1`);
    await P.borrarFuente(db, id);
    expect(await P.vaciarPapelera(db)).toBe(0);
    await db.q(`update papelera set borrado = now() - interval '31 days'`);
    expect(await P.vaciarPapelera(db)).toBe(1);
    expect(await P.papelera(db, 'otros')).toHaveLength(0);
  });
});

describe('Nueva comparativa y Revisar de nuevo', () => {
  it('«Revisar de nuevo» no borra los precios guardados', async () => {
    await db.q('delete from precio_fuentes');
    await suplidores();
    const antes = await n('precio_items');
    await P.actualizarGrupo(db, 'otros');   // el enlace está inactivo: no se lee nada, y nada se borra
    expect(await n('precio_items')).toBe(antes);
  });

  it('«Nueva comparativa» deja los suplidores y quita sus precios; las fotos solo si se pide', async () => {
    await db.q('delete from precio_fuentes');
    const s = await suplidores();
    await P.renovar(db, 'otros', false);
    expect(await n('precio_fuentes')).toBe(2);
    expect(await n('precio_items where fuente_id = $1', [s.web])).toBe(0);
    expect(await n('precio_listas where fuente_id = $1', [s.foto])).toBe(1);
    expect(await n('precio_items where fuente_id = $1', [s.foto])).toBe(1);

    await P.renovar(db, 'otros', true);
    expect(await n('precio_fuentes')).toBe(2);
    expect(await n('precio_listas')).toBe(0);
    expect(await n('precio_items')).toBe(0);
    const [f] = await db.q<{ detalle: string }>('select detalle from precio_fuentes where id = $1', [s.foto]);
    expect(f.detalle).toMatch(/sube la foto/);
  });
});

describe('cerrar un pedido', () => {
  it('aprende del reparto hecho a mano, una sola vez', async () => {
    const T = (await D.tiendas(db)).filter(t => t.activa && !t.especial && t.zona !== 'Almacén').slice(0, 4);
    const [c] = await db.q<{ id: number }>(`insert into cargas (modulo, desde, hasta, dias, colocada) values ('ep', '2026-11-01', '2026-11-30', 30, true) returning id`);
    await db.q(`insert into articulos (modulo, codigo, nombre) values ('ep', 'EP001', 'EP SAMSUNG A15 128GB NEGRO')`);
    // ventas 10, 6, 3, 0 y existencia 0 en las cuatro tiendas
    for (const [k, v] of [10, 6, 3, 0].entries()) await db.q('insert into carga_filas (carga_id, codigo, tienda_id, v, e) values ($1, $2, $3, $4, 0)', [c.id, 'EP001', T[k].id, v]);
    const reparto = { [T[0].id]: 4, [T[1].id]: 4, [T[2].id]: 2, [T[3].id]: 1 };
    const p = await D.guardarLineas(db, 'ep', [{ codigo: 'EP001', cantidad: 11, origen: 'BRITO', reparto }]);

    await D.marcarEnviado(db, 'ep', p.id!, 15);
    const hab = await db.q<{ tienda_id: number; recibe: string; muestras: number }>(`select tienda_id, recibe, muestras from reparto_habitos where fuente = 'app' and modulo = 'ep' order by tienda_id`);
    expect(hab.length).toBeGreaterThan(0);
    expect(Number(hab.find(h => h.tienda_id === T[0].id)?.recibe)).toBe(4);
    expect(hab.find(h => h.tienda_id === T[3].id)?.muestras).toBe(1);   // no vendía ni tenía: le mandaste 1
    expect((await D.leerPedido(db, p.id!, 'ep')).estado).toBe('enviado');

    const filas = hab.length;
    await D.marcarEnviado(db, 'ep', p.id!, 15);   // marcarlo otra vez no vuelve a aprender
    expect(await n(`reparto_habitos where fuente = 'app'`)).toBe(filas);
  });
});

describe('pasar a PostgreSQL (copiarBase)', () => {
  it('copia todas las tablas con sus ids y los contadores siguen bien', async () => {
    const destino = await abrir({ dir: 'memory://' });
    try {
      const r = await copiarBase(db, destino);
      for (const t of ['tiendas', 'rutas', 'cargas', 'carga_filas', 'pedidos', 'pedido_lineas', 'reparto_habitos', 'precio_fuentes', 'eventos']) {
        const [a] = await db.q<{ n: number }>(`select count(*)::int as n from ${t}`), [b] = await destino.q<{ n: number }>(`select count(*)::int as n from ${t}`);
        expect([t, b.n]).toEqual([t, a.n]);
      }
      expect(r.tablas.find(t => t.tabla === 'tiendas')!.filas).toBeGreaterThan(10);
      // un id nuevo no choca con los copiados
      const [{ max }] = await destino.q<{ max: number }>('select max(id)::int as max from tiendas');
      const [nueva] = await destino.q<{ id: number }>(`insert into tiendas (erp, alias, corto, zona, ciudad, activa, especial) values ('BCN PRUEBA', '{}', 'Prueba', 'Metro', 'Santo Domingo', true, false) returning id`);
      expect(nueva.id).toBeGreaterThan(max);
    } finally { await destino.cerrar(); }
  });
});

describe('WhatsApp: números y fotos', () => {
  it('normaliza los números de RD', () => {
    expect(WA.normalizarNumero('809-555-0101')).toBe('18095550101');
    expect(WA.normalizarNumero('+1 (829) 555 0101')).toBe('18295550101');
    expect(() => WA.normalizarNumero('555-0101')).toThrow(/código de área/);
  });

  it('agrega números unidos a su suplidor por foto y no deja repetirlos', async () => {
    const s = await suplidores();
    const a = await WA.agregarNumero(db, { numero: '809 555 0188', nombre: 'Vendedor', fuenteId: s.foto });
    expect(a.numero).toBe('18095550188');
    await expect(WA.agregarNumero(db, { numero: '18095550188' })).rejects.toThrow(/ya está agregado/);
    await expect(WA.agregarNumero(db, { numero: '8295550000', fuenteId: s.web })).rejects.toThrow(/por enlace/);
    const b = await WA.agregarNumero(db, { numero: '849-555-0133', suplidorNuevo: 'Mayorista Nuevo' });
    const [f] = await db.q<{ tipo: string; nombre: string }>('select tipo, nombre from precio_fuentes where id = $1', [b.fuenteId]);
    expect(f).toEqual({ tipo: 'foto', nombre: 'Mayorista Nuevo' });
    const lista = await WA.numeros(db);
    expect(lista.find(x => x.id === a.id)).toMatchObject({ suplidor: 'Foto SRL', nombre: 'Vendedor' });
    await WA.quitarNumero(db, b.id);
    expect((await WA.numeros(db)).some(x => x.id === b.id)).toBe(false);
  });

  it('una foto nueva se lee una vez: al guardarla o descartarla se borra su copia', async () => {
    const [{ id: fuente }] = await db.q<{ id: number }>(`select fuente_id as id from whatsapp_numeros where numero = '18095550188'`);
    const [{ id: lista }] = await db.q<{ id: number }>('select id from precio_listas where fuente_id = $1 limit 1', [fuente]);
    const foto = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]);
    const [x] = await db.q<{ id: number }>(`insert into whatsapp_fotos (mensaje_id, numero, fecha, texto, foto, foto_tipo, huella) values ('m1', '18095550188', now(), 'lista', $1, 'image/jpeg', 'h1') returning id`, [foto]);
    const [y] = await db.q<{ id: number }>(`insert into whatsapp_fotos (mensaje_id, numero, fecha, foto, foto_tipo, huella) values ('m2', '18095550188', now(), $1, 'image/jpeg', 'h2') returning id`, [foto]);
    const antes = await WA.fotos(db);
    expect(antes.find(f => f.id === x.id)).toMatchObject({ estado: 'nueva', suplidor: 'Foto SRL', fuenteId: fuente, quien: 'Vendedor' });
    expect([...(await WA.foto(db, x.id)).datos]).toEqual([...foto]);
    await WA.marcarLeida(db, x.id, lista);
    await WA.descartar(db, y.id);
    await expect(WA.descartar(db, y.id)).rejects.toThrow(/ya no está pendiente/);
    await expect(WA.foto(db, x.id)).rejects.toThrow(/ya no está/);
    const despues = await WA.fotos(db);
    expect(despues.find(f => f.id === x.id)).toMatchObject({ estado: 'leida', listaId: lista });
    expect(despues.some(f => f.id === y.id)).toBe(false);
    expect(await n(`whatsapp_fotos where foto is not null`)).toBe(0);
  });

  it('buscar sin WhatsApp conectado avisa', async () => {
    await expect(WA.buscar(db, 7)).rejects.toThrow(/no está conectado/);
  });
});

