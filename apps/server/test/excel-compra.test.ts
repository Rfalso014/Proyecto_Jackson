/* De dónde salen los precios del Excel de compra: la lista del ERP y, en un pedido ya enviado, los de ese día. */
import * as XLSX from 'xlsx';
import { expect, it } from 'vitest';
import type { Modelo } from '@baldera/core';
import { abrir } from '../src/db.ts';
import * as D from '../src/datos.ts';
import * as P from '../src/precios.ts';

it('borrador con los precios de hoy; enviado con los de ese día', async () => {
  const db = await abrir({ dir: 'memory://' }); await D.sembrar(db);
  const wb = XLSX.utils.book_new(), f = (articulo_cod: string, articulo_descrip: string, importe: number, costo: number, fecha_costo: string) => ({ articulo_cod, articulo_descrip, articulo_tipo: 'EQUIPO', importe, costo, fecha_costo });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([f('7935', 'EP M-HORSE M17 NARANJA', 7500, 5042.37, '03/06/2026'), f('7933', 'EP M-HORSE M17 DORADO', 7500, 4915.25, '04/12/2026'), f('8110', 'EP OUKITEL C70 NEGRO', 0, 7881.36, '01/12/2026')]), 'S');
  await P.guardarListaErp(db, 'report_xls.xlsx', new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' })));
  const g = (id: string, ...cods: string[]) => ({ id, nombre: id, descontinuado: false, variantes: cods.map(codigo => ({ codigo, nombre: id, color: 'Negro', hex: '#000', s: [] })) }) as unknown as Modelo;
  const horse = g('M-HORSE M17', '7935', '7933'), c70 = g('OUKITEL C70', '8110');
  const [viejo] = await db.q<{ id: number }>(`insert into pedidos (modulo, estado, enviado) values ('ep', 'enviado', '2026-11-05') returning id`);
  await db.q(`insert into pedido_lineas (pedido_id, codigo, cantidad, origen, precios) values ($1, '7935', 4, 'YO SMART', $2)`, [viejo.id, JSON.stringify({ erp: 7200, costo: 5042.37, suplidores: [{ fuente: 'YO Smart', precio: 5950 }] })]);
  const [nuevo] = await db.q<{ id: number }>(`insert into pedidos (modulo, estado) values ('ep', 'borrador') returning id`);
  await db.q(`insert into pedido_lineas (pedido_id, codigo, cantidad, origen) values ($1, '7933', 3, '')`, [nuevo.id]);

  const px = await P.datosCuadro(db, await D.leerPedido(db, nuevo.id, 'ep'));
  expect(px(horse)).toEqual({ codigo: '7933', venta: 7500, costo: 4915.25, suplidores: [] });
  expect(px(c70)).toMatchObject({ venta: null, costo: 7881.36 });   // con costo y sin precio de venta también sale
  const px2 = await P.datosCuadro(db, await D.leerPedido(db, viejo.id, 'ep'));
  expect(px2(horse)).toMatchObject({ venta: 7200, costo: 5042.37, suplidores: [{ fuente: 'YO Smart', precio: 5950 }] });
  await db.cerrar();
}, 60_000);
