import { describe, expect, it } from 'vitest';
import { agrupar } from '../src/agrupar.ts';
import { calcModelo, claveTraslado, trasladosModelo } from '../src/calculo.ts';
import { indiceCodigos, mapaEnlaces, unirEnlazados, unirLineas } from '../src/enlaces.ts';
import { sugerenciasParaLuis } from '../src/luis.ts';
import { coincidenciaSegura, crearComparador } from '../src/precios.ts';
import type { Contexto, LineaPedido, Tienda } from '../src/tipos.ts';

const T = ['A', 'B', 'C'].map((n, i) => ({ id: i + 1, erp: 'BCN ' + n, alias: [], corto: n, zona: 'Metro', ciudad: 'SD', lat: 18 + i / 10, lng: -69, activa: true, especial: false })) as Tienda[];
const ctx: Contexto = { tiendas: T, dias: 30, cob: 15, ruta: (a, b) => ({ min: Math.abs(a - b) * 10, km: 5, real: true }) };
const arts = [
  { codigo: 'P1', nombre: 'FUENTE 45W ADAPTER UNYKO', datos: { 1: [20, 0], 2: [0, 3] } as Record<number, [number, number]> },
  { codigo: 'S1', nombre: 'FUENTE C 45W UNYKO', datos: { 1: [4, 1], 2: [0, 5] } as Record<number, [number, number]> },
  { codigo: 'X', nombre: 'CABLE', datos: { 3: [1, 1] } as Record<number, [number, number]> }];
const mapa = mapaEnlaces([{ codigo: 'S1', principal: 'P1' }]);

describe('accesorios enlazados', () => {
  it('son un solo modelo con el código principal y todo sumado; sin enlaces no cambia nada', () => {
    expect(unirEnlazados(arts, new Map())).toBe(arts);
    const ms = agrupar(unirEnlazados(arts, mapa), T);
    expect(ms).toHaveLength(2);
    const g = ms[0], c = calcModelo(ctx, g);
    expect(g.variantes.map(v => v.codigo)).toEqual(['P1']);
    expect([g.nombre, c.v, c.e]).toEqual(['FUENTE 45W ADAPTER UNYKO', 24, 9]);
    expect(c.porTienda[0].estado).not.toBe('quiebre');   // le queda 1 del otro código
    expect(g.variantes[0].partes!.map(p => p.codigo)).toEqual(['P1', 'S1']);
    expect(indiceCodigos(ms).get('S1')).toMatchObject({ v: { codigo: 'P1' }, parte: { codigo: 'S1' } });
  });
  it('si el reporte solo trae el enlazado, sale con el principal', () => {
    const [x] = unirEnlazados([arts[1]], mapa, new Map([['P1', 'FUENTE 45W ADAPTER UNYKO']]));
    expect(x).toMatchObject({ codigo: 'P1', nombre: 'FUENTE 45W ADAPTER UNYKO', datos: { 1: [4, 1] } });
  });
  it('el traslado dice el código que la tienda tiene de verdad, sin pasarse de lo que hay', () => {
    const [g] = agrupar(unirEnlazados(arts, mapa), T), ms = trasladosModelo(ctx, g);
    expect(ms.map(m => [m.codigo, m.q, m.variante])).toEqual([['S1', 5, 'P1'], ['P1', 3, 'P1']]);
    expect(sugerenciasParaLuis(T, ms.map(m => ({ g, m }))).map(s => [s.codigo, s.modelo])).toEqual([['S1', 'Fuente C 45w Unyko Único'], ['P1', 'Fuente 45w Adapter Unyko Único']]);
    const aMano = trasladosModelo({ ...ctx, cantTraslado: new Map([[claveTraslado('S1', 2, 1), 2]]) }, g);
    expect(aMano.map(m => [m.codigo, m.q, m.sugerido])).toEqual([['S1', 2, 5], ['P1', 3, 3]]);
  });
  it('las líneas del pedido pasan al principal y se suman', () => {
    const l = (codigo: string, cantidad: number, origen: string, reparto: LineaPedido['reparto'] = null): LineaPedido => ({ codigo, cantidad, origen, reparto });
    expect(unirLineas([l('S1', 2, 'BTS'), l('P1', 3, 'UNYKO'), l('X', 1, 'BTS')], mapa)).toEqual([
      { ...l('P1', 5, 'UNYKO'), tocadas: null }, l('X', 1, 'BTS')]);
    expect(unirLineas([l('S1', 2, 'BTS', { 1: 2 }), l('P1', 3, 'BTS', { 1: 1, 2: 2 })], mapa)[0].reparto).toEqual({ 1: 3, 2: 2 });
    const solo = [l('X', 1, 'BTS')]; expect(unirLineas(solo, mapa)).toBe(solo);
  });
  it('un equipo con dos nombres se compara por el que más se parece y cuenta una vez', () => {
    const s = crearComparador([{ id: 'E', nombre: 'FUENTE 45W TYPO-C ADAPTER UNYKO' }, { id: 'E', nombre: 'FUENTE TYPO C 45W UNYKO' }])('Fuente Typo C 45W Unyko');
    expect(s.map(x => x.id)).toEqual(['E']); expect(coincidenciaSegura(s)).toBe(true);
  });
});
