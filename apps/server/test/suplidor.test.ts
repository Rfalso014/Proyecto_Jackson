/* El suplidor que se ponía solo se quita de los pedidos sin enviar, y un pedido sin suplidor se guarda y sale bien. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { abrir } from '../src/db.ts';
import * as D from '../src/datos.ts';

it('030: solo cambia lo que salía puesto por defecto y no lo enviado', async () => {
  const db = await abrir({ dir: 'memory://' }); await D.sembrar(db);
  const casos: [string, string, string, string][] = [
    ['ep', 'borrador', 'YO SMART', ''], ['ep', 'borrador', 'BRITO', 'BRITO'], ['ep', 'enviado', 'YO SMART', 'YO SMART'], ['ep', 'reemplazado', 'YO SMART', ''],
    ['acc', 'borrador', 'BTS', ''], ['acc', 'reemplazado', 'UNYKO', 'UNYKO'], ['claro', 'borrador', 'virella', 'virella']];
  const ids: number[] = [];
  for (const [m, e, o] of casos) {
    const [p] = await db.q<{ id: number }>('insert into pedidos (modulo, estado) values ($1, $2) returning id', [m, e]); ids.push(p.id);
    await db.q(`insert into pedido_lineas (pedido_id, codigo, cantidad, origen) values ($1, 'X', 1, $2)`, [p.id, o]);
  }
  await db.q(readFileSync(new URL('../src/migraciones/030_suplidor_vacio.sql', import.meta.url), 'utf8'));
  for (const [i, id] of ids.entries()) expect((await db.q('select origen from pedido_lineas where pedido_id = $1', [id]))[0], casos[i].join(' ')).toEqual({ origen: casos[i][3] });
  await db.cerrar();
}, 60_000);

it('agregar otro suplidor: queda por módulo, sin repetir, y se puede quitar', async () => {
  const db = await abrir({ dir: 'memory://' }); await D.sembrar(db);
  expect(await D.agregarSuplidor(db, 'ep', '  YDC   TECHNOLOGY ')).toBe('YDC TECHNOLOGY');
  expect(await D.agregarSuplidor(db, 'ep', 'ydc technology')).toBe('YDC TECHNOLOGY');   // el mismo, escrito distinto
  expect(await D.agregarSuplidor(db, 'ep', 'btss')).toBe('BTS');                          // ya está entre los de siempre
  expect(await D.suplidoresPropios(db, 'ep')).toEqual(['YDC TECHNOLOGY']);
  expect(await D.suplidoresPropios(db, 'acc')).toEqual([]);
  for (const malo of ['', ' + ', 'x'.repeat(41), null]) await expect(D.agregarSuplidor(db, 'ep', malo)).rejects.toThrow('Escribe el nombre');
  await expect(D.agregarSuplidor(db, 'claro', 'OTRO')).rejects.toThrow('Claro');
  await D.quitarSuplidor(db, 'ep', 'YDC TECHNOLOGY');
  expect(await D.suplidoresPropios(db, 'ep')).toEqual([]);
  await db.cerrar();
}, 60_000);
