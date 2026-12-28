/* Accesorios enlazados: de principio a fin en una base en memoria. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { abrir, type Db } from '../src/db.ts';
import * as D from '../src/datos.ts';
import * as P from '../src/precios.ts';

let db: Db, t1: number, t2: number, alm: number;
beforeAll(async () => {
  db = await abrir({ dir: 'memory://' }); await D.sembrar(db);
  const T = await D.tiendas(db), normales = T.filter(t => t.activa && !t.especial && t.zona !== 'Almacén' && t.lat != null);
  [t1, t2] = normales.map(t => t.id); alm = T.find(t => t.zona === 'Almacén')!.id;
  for (const [c, n] of [['P1', 'FUENTE 45W ADAPTER UNYKO'], ['S1', 'FUENTE C 45W UNYKO'], ['S2', 'FUENTE UNYKO VIEJA'], ['X', 'CABLE USB']]) {
    await db.q(`insert into articulos (modulo, codigo, nombre) values ('acc', $1, $2)`, [c, n]);
    await db.q(`insert into erp_precios (modulo, codigo, descripcion, base, importe) values ('acc', $1, $2, $2, $3)`, [c, n, c === 'P1' ? 900 : 800]);
  }
  // dos reportes: en los dos, a la tienda 1 se le acabó el principal pero le queda del otro código
  for (const creado of ['2026-12-01', '2026-12-20']) {
    const [c] = await db.q<{ id: number }>(`insert into cargas (modulo, dias, desde, hasta, creado) values ('acc', 30, '2026-11-01', '2026-11-30', $1) returning id`, [creado]);
    for (const [cod, t, v, e] of [['P1', t1, 20, 0], ['S1', t1, 4, 9], ['S1', t2, 0, 5], ['P1', t2, 0, 3], ['X', t1, 1, 1]]) await db.q('insert into carga_filas (carga_id, codigo, tienda_id, v, e) values ($1,$2,$3,$4,$5)', [c.id, cod, t, v, e]);
  }
}, 60_000);
afterAll(async () => { await db?.cerrar(); });
const acc = () => D.analisis(db, 'acc', 15);

describe('accesorios enlazados', () => {
  it('se enlazan: una sola fila, los quiebres y los parados miran la suma', async () => {
    expect((await acc()).modelos).toHaveLength(3);
    expect((await D.historicoQuiebres(db, 'acc'))[0].pares).toEqual([['P1', t1]]);
    await D.guardarLineas(db, 'acc', [{ codigo: 'S1', cantidad: 2, origen: 'BTS', reparto: null }, { codigo: 'P1', cantidad: 3, origen: 'UNYKO', reparto: null }]);

    expect(await D.enlazar(db, ['P1', 'S1'], 'P1')).toEqual([{ codigo: 'S1', principal: 'P1' }]);
    const an = await acc(), g = an.modelos.find(m => m.variantes[0].codigo === 'P1')!;
    expect(an.modelos).toHaveLength(2);
    expect(g.variantes[0].s[an.tiendas.findIndex(t => t.id === t1)]).toEqual([24, 9]);
    expect(an.paradosDesde!.filter(p => p.tienda === t2)).toEqual([expect.objectContaining({ codigo: 'P1', cargas: 2 })]);
    expect((await D.historicoQuiebres(db, 'acc')).map(c => c.pares)).toEqual([[], []]);
  });
  it('el pedido pasa al principal, también si una pestaña vieja manda el otro código', async () => {
    const p = await D.pedidoActual(db, 'acc');
    expect(p.lineas).toEqual([expect.objectContaining({ codigo: 'P1', cantidad: 5, origen: 'UNYKO' })]);
    const q = await D.guardarLineas(db, 'acc', [{ codigo: 'S1', cantidad: 4, origen: 'BTS', reparto: { [t1]: 4 }, tocadas: [String(t1)] }], p.id!);
    expect(q.lineas).toEqual([expect.objectContaining({ codigo: 'P1', cantidad: 4, reparto: { [t1]: 4 } })]);
    expect(await db.q(`select codigo from pedido_lineas where pedido_id = $1`, [p.id])).toEqual([{ codigo: 'P1' }]);
  });
  it('la Ruta lleva el código que tiene la tienda', async () => {
    await D.guardarAceptado(db, { modulo: 'acc', codigo: 'S1', de: t2, a: t1, cantidad: 1, modelo: 'Fuente C 45w Unyko' });
    const it = (await D.itemsRuta(db, 60)).find(x => x.tipo === 'traslado');
    expect(it).toMatchObject({ codigo: 'S1', nombre: expect.stringContaining('Fuente C 45w Unyko') });
    expect(alm).toBeGreaterThan(0);
  });
  it('en precios son un solo equipo y lo unido al otro nombre también cuenta', async () => {
    const [f] = await db.q<{ id: number }>(`insert into precio_fuentes (nombre, url, grupo, tipo) values ('Unyko', '', 'otros', 'foto') returning id`);
    await db.q(`insert into precio_items (fuente_id, nombre, precio, vinculo, modulo, modelo_id) values ($1, 'FUENTE C', 500, 'confirmado', 'acc', 'FUENTE C 45W UNYKO')`, [f.id]);
    const d = await P.listar(db, 'acc');
    expect(d.erp.filter(a => a.base === 'FUENTE 45W ADAPTER UNYKO').map(a => [a.codigo, a.enlazado])).toEqual([['P1', undefined], ['S1', 'FUENTE C 45W UNYKO']]);
    expect(d.items[0].modeloId).toBe('FUENTE 45W ADAPTER UNYKO');
  });
  it('se suman más, se cambia el principal y nunca quedan cadenas', async () => {
    await D.enlazar(db, ['S1', 'S2'], 'P1');
    expect(await D.enlazar(db, ['P1'], 'S2')).toEqual([{ codigo: 'P1', principal: 'S2' }, { codigo: 'S1', principal: 'S2' }]);
    const g = (await acc()).modelos.find(m => m.nombre === 'FUENTE UNYKO VIEJA')!;   // S2 no viene en el reporte y aun así sale
    expect(g.variantes[0].partes!.map(p => p.codigo).sort()).toEqual(['P1', 'S1', 'S2']);
    await expect(D.enlazar(db, ['P1'], 'P1')).rejects.toMatchObject({ statusCode: 400 });
    await expect(D.enlazar(db, ['P1', 'NO-EXISTE'], 'P1')).rejects.toMatchObject({ statusCode: 400 });
  });
  it('un reporte nuevo no los suelta; al quitarlos cada uno vuelve con lo suyo', async () => {
    const [c] = await db.q<{ id: number }>(`insert into cargas (modulo, dias) values ('acc', 30) returning id`);
    for (const cod of ['P1', 'S1']) await db.q('insert into carga_filas (carga_id, codigo, tienda_id, v, e) values ($1,$2,$3,2,3)', [c.id, cod, t1]);
    expect((await acc()).modelos).toHaveLength(1);
    await D.desenlazar(db, 'P1'); await D.desenlazar(db, 'S1');
    expect((await acc()).modelos.map(m => m.nombre).sort()).toEqual(['FUENTE 45W ADAPTER UNYKO', 'FUENTE C 45W UNYKO']);
    expect((await P.listar(db, 'acc')).items[0].modeloId).toBe('FUENTE C 45W UNYKO');
    await expect(D.desenlazar(db, 'S1')).rejects.toMatchObject({ statusCode: 404 });
  });
  it('solo existe en Accesorios', async () => {
    expect(await D.listarEnlaces(db, 'ep')).toEqual([]); expect(await D.listarEnlaces(db, 'claro')).toEqual([]);
  });
});
