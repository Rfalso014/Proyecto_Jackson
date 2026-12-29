/* El Excel de la compra: que los números, las fórmulas y a quién se le compra salgan bien, y que el archivo se pueda abrir. */
import * as XLSX from 'xlsx';
import { describe, expect, it } from 'vitest';
import { libroPedido, preciosParaCuadro, type Analisis, type Contexto, type DatosPrecios, type Modelo, type Pedido, type PreciosCuadro } from '../src/index.ts';

const tienda = (id: number) => ({ id, erp: 'TIENDA ' + id, corto: 'T' + id, zona: 'Metro', ciudad: 'SD', lat: 18, lng: -70, activa: true, especial: false }) as unknown as Analisis['tiendas'][number];
const modelo = (id: string, vs: [string, string, number, number][]): Modelo => ({ id, nombre: id, descontinuado: false, variantes: vs.map(([codigo, color, v, e]) => ({ codigo, nombre: id + ' ' + color, color, hex: '#000', s: [[v, e], [0, 0]] })) }) as unknown as Modelo;
const horse = modelo('M-HORSE M17 PRO MAX 128GB/4 RAM', [['7935', 'Naranja', 40, 20], ['7933', 'Dorado', 22, 7]]), tcl = modelo('TCL 605 128GB/4RAM', [['8093', 'Negro', 10, 2]]), solo = modelo('LOGIC M2B', [['7998', 'Negro', 3, 1]]);
const an = { modulo: 'ep', desde: '2026-10-01', hasta: '2026-12-28', dias: 89, tiendas: [tienda(1), tienda(2)], modelos: [horse, tcl, solo], sustitutos: [] } as unknown as Analisis;
const ctx = { tiendas: an.tiendas, dias: 89, cob: 15, ruta: () => ({ min: 30, km: 20, real: true }) } as Contexto;
const ln = (codigo: string, cantidad: number, origen: string) => ({ codigo, cantidad, origen, reparto: { 1: cantidad } });
const pedido = (lineas: Pedido['lineas'], modulo = 'ep') => ({ id: 1, modulo, estado: 'borrador', lineas }) as Pedido;
const px: Record<string, PreciosCuadro> = {
  [horse.id]: { codigo: '7933', venta: 7500, costo: 4915.25, suplidores: [{ fuente: 'YO Smart', precio: 5950 }, { fuente: 'Mb Comunication', precio: 6100 }] },
  [tcl.id]: { codigo: '8093', venta: 8500, costo: 5211.86, suplidores: [{ fuente: 'YO Smart', precio: 5895 }] },
  [solo.id]: { codigo: '7998', venta: null, costo: null, suplidores: [] },
};
const abrir = (p: Pedido, a = an) => { const wb = XLSX.read(libroPedido(a, ctx, p, g => px[g.id]), { type: 'array', cellStyles: true }); return { wb, h: wb.Sheets.Compra }; };
const val = (h: XLSX.WorkSheet, c: string) => h[c]?.v ?? null;

describe('Excel de la compra', () => {
  it('un renglón por modelo, con las cuentas de la hoja de Jackson', () => {
    const { wb, h } = abrir(pedido([ln('7935', 12, 'YO SMART'), ln('7933', 3, 'YO SMART'), ln('8093', 10, 'BTS'), ln('7998', 20, '')]));
    expect(wb.SheetNames).toEqual(['Compra', 'Por color', 'Reparto a tiendas']);   // sin traslados de lo que se compra, no hay hoja
    expect(val(h, 'C1')).toBe('1/10/26 al 28/12/26');
    expect(['B3', 'C3', 'D3', 'E3', 'F3', 'G3', 'H3', 'I3', 'J3', 'K3', 'L3'].map(c => val(h, c))).toEqual(['7933', 'M-horse M17 Pro Max 128GB/4 Ram', 6355.93, 7500, 4915.25, 5800, 1700, 62, 27, 15, 89250]);
    expect([h.D3.f, h.G3.f, h.H3.f]).toEqual(['IF(E3="","",E3/1.18)', 'IF(F3="","",ROUND(F3*1.18,1))', 'IF(OR(E3="",G3=""),"",E3-G3)']);
    // solo los suplidores elegidos en el pedido: ni columnas vacías ni precios de otros
    expect(['M2', 'N2', 'O2'].map(c => val(h, c))).toEqual(['YO SMART', 'BTS', 'Comentario']);
    expect([val(h, 'M3'), h.L3.f]).toEqual([5950, 'IF(M3="","",M3*K3)']);
    expect(val(h, 'M4') || '').toBe('');   // YO SMART tiene precio del TCL, pero se le compra a BTS
    // elegido sin precio: vacío (no se inventa), pero al escribirlo se calcula; sin suplidor: nada
    expect([val(h, 'N4') || '', val(h, 'L4') || '', h.L4.f]).toEqual(['', '', 'IF(N4="","",N4*K4)']);
    expect([val(h, 'L5') || '', h.L5?.f, val(h, 'E5') || '', val(h, 'H5') || '']).toEqual(['', undefined, '', '']);
    expect([val(h, 'C6'), h.K6.f, val(h, 'K6'), h.L6.f, val(h, 'L6')]).toEqual(['TOTAL', 'SUM(K3:K5)', 45, 'SUM(L3:L5)', 89250]);
    // en amarillo solo a quién se le compra
    const amarillo = (c: string) => h[c]?.s?.fgColor?.rgb === 'FFFF00';
    expect(['M3', 'N3', 'N4', 'M4'].map(amarillo)).toEqual([true, false, true, false]);
    // resumen, en el orden de las columnas y con la cantidad de arriba
    expect([9, 10, 11].map(r => [val(h, 'B' + r), h['D' + r].f, val(h, 'D' + r), val(h, 'E' + r), val(h, 'G' + r) ?? ''])).toEqual([['7933', 'K3', 15, 'YO SMART', 'Naranja 12 · Dorado 3'], ['8093', 'K4', 10, 'BTS', ''], ['7998', 'K5', 20, 'Sin suplidor', '']]);
  });
  it('colores con distinto suplidor: cada uno con su cantidad', () => {
    const { h } = abrir(pedido([ln('7935', 12, 'YO SMART'), ln('7933', 3, 'Mb Comunication')]));
    expect([h.L3.f, val(h, 'L3')]).toEqual(['IF(COUNT(M3,N3)=0,"",N(M3)*12+N(N3)*3)', 12 * 5950 + 3 * 6100]);
    expect([7, 8].map(r => [val(h, 'D' + r), val(h, 'E' + r), val(h, 'G' + r)])).toEqual([[12, 'YO SMART', 'Naranja 12'], [3, 'Mb Comunication', 'Dorado 3']]);
  });
  it('los traslados son solo de los modelos del pedido', () => {
    const parado = (id: string, cod: string): Modelo => ({ ...modelo(id, [[cod, 'Negro', 0, 0]]), variantes: [{ codigo: cod, nombre: id, color: 'Negro', hex: '#000', s: [[0, 6], [30, 0]] }] }) as unknown as Modelo;
    const a = parado('UNO', 'A1'), b = parado('DOS', 'B1'), an2 = { ...an, modelos: [a, b] } as Analisis;
    const wb = XLSX.read(libroPedido(an2, ctx, pedido([ln('A1', 5, '')]), () => px[solo.id]), { type: 'array' });
    const filas = XLSX.utils.sheet_to_json<string[]>(wb.Sheets.Traslados, { header: 1 }).slice(1);
    expect(filas.length).toBeGreaterThan(0);
    expect(new Set(filas.map(f => f[0]))).toEqual(new Set(['Uno']));
  });
  it('Claro: sin suplidores, con su almacén y el total a costo con ITBIS; y un pedido vacío también abre', () => {
    const { h } = abrir(pedido([ln('8093', 2, 'stodgo')], 'claro'), { ...an, modulo: 'claro' });
    expect([val(h, 'M2'), val(h, 'M3'), val(h, 'N2'), h.L3.f, val(h, 'L3')]).toEqual(['Almacén Claro', 'CAD Santo Domingo', 'Comentario', 'IF(G3="","",G3*K3)', 12300]);
    expect(val(abrir(pedido([])).h, 'C3')).toBe('TOTAL');
    // un artículo que ya no viene en los reportes no desaparece callado
    expect(val(abrir(pedido([ln('8093', 1, ''), ln('XX', 5, '')])).h, 'C9')).toContain('XX (5)');
  });
  it('de los colores manda el costo más reciente (como en su hoja) y, si empatan, el código menor', () => {
    const datos = { modulo: 'ep', contra: 'precio', fuentes: [], items: [], memoria: [], lista: null, grupo: 'otros', erp: ['7935', '7933'].map(codigo => ({ codigo, descripcion: '', base: horse.id, importe: 7500, marca: '', tipo: '', red: '', costo: null })) } as DatosPrecios;
    const f = (a: string, b: string) => preciosParaCuadro(datos, horse, new Map([['7935', { costo: 5042.37, fecha: a }], ['7933', { costo: 4915.25, fecha: b }]]));
    expect(f('03/06/2026', '04/12/2026')).toMatchObject({ codigo: '7933', costo: 4915.25, venta: 7500 });
    expect(f('05/12/2026', '2026-12-04')).toMatchObject({ codigo: '7935', costo: 5042.37 });
    expect(f('04/12/2026', '04/12/2026').codigo).toBe('7933');
  });
});
