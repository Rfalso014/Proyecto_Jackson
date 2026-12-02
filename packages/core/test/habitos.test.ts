import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  aprenderTiendas, armarPerfil, calcModelo, conPerfil, crearFnRuta, esDistribucionReal, fechaDeNombre, indicesMes, repartoAuto, repartoAutoMotivos, resumirHabitos, temporada,
  type Contexto, type Modelo, type Tienda,
} from '../src/index.ts';

const semilla = JSON.parse(readFileSync(new URL('../../../apps/server/semilla/tiendas.json', import.meta.url), 'utf-8')) as Omit<Tienda, 'id'>[];
const TIENDAS: Tienda[] = semilla.map((t, i) => ({ ...t, id: i + 1 }));
const ctx: Contexto = { tiendas: TIENDAS, dias: 30, cob: 30, ruta: crearFnRuta(TIENDAS, []) };
const normales = TIENDAS.map((t, i) => ({ t, i })).filter(x => x.t.activa && !x.t.especial && x.t.zona !== 'Almacén');
const [A, B, C] = normales;
const almacen = TIENDAS.findIndex(t => t.zona === 'Almacén');
const s = TIENDAS.map((): [number, number] => [0, 0]);
s[A.i] = [10, 0]; s[B.i] = [10, 0];   // dos tiendas que venden igual; C no vende ni tiene
const g: Modelo = { id: 'M', nombre: 'M', descontinuado: false, variantes: [{ codigo: 'm', nombre: 'M NEGRO', color: 'Negro', hex: '#000', s }] };

describe('nombres de archivo', () => {
  it('salta pruebas y plantillas', () => {
    expect(esDistribucionReal('Distribucion de equipos 25-6-26.xlsx')).toBe(true);
    expect(esDistribucionReal('Distribucion de equipos ia - 3-3-26.xlsx')).toBe(false);
    expect(esDistribucionReal('Distribucion de equipos ia.xlsx')).toBe(false);
    expect(esDistribucionReal('Prueba distribucion.xlsx')).toBe(false);
    expect(esDistribucionReal('Modelo(act Carrefour.xlsx')).toBe(false);
    expect(esDistribucionReal('ANALISIS ACCESORIOS.xlsx')).toBe(false);
    expect(esDistribucionReal('Distribucion de Accesorios 29-6-26.xlsx')).toBe(true);
  });
  it('lee la fecha d-m-aa y respeta el año de la carpeta', () => {
    expect(fechaDeNombre('Distribucion de equipos 25-6-26.xlsx')).toBe('2026-06-25');
    expect(fechaDeNombre('Distribucion 16-1-25.xlsx', 2026)).toBe('2026-01-16');
    expect(fechaDeNombre('Distribucion 28-9-216.xlsx', 2026)).toBe('2026-09-28');
    expect(fechaDeNombre('sin fecha.xlsx')).toBeNull();
  });
});

describe('hábitos', () => {
  it('separa lo que le tocaba por ventas de las muestras', () => {
    const h = resumirHabitos([{ codigo: '1', nombre: 'x', t: [{ tienda: 'a', v: 9, e: 0, q: 5 }, { tienda: 'b', v: 1, e: 0, q: 5 }, { tienda: 'c', v: 0, e: 0, q: 1 }, { tienda: 'd', v: 0, e: 0, q: 0 }] }]);
    expect(h.get('a')!.tocaba).toBeCloseTo(9); expect(h.get('a')!.recibe).toBe(5);
    expect(h.get('b')!.tocaba).toBeCloseTo(1); expect(h.get('b')!.recibe).toBe(5);
    expect(h.get('c')).toMatchObject({ recibe: 0, sinVenta: 1, muestras: 1 });
    expect(h.get('d')).toMatchObject({ sinVenta: 1, muestras: 0 });
  });
  it('con pocos datos el sesgo queda cerca de 1 y siempre dentro de los límites', () => {
    const hoy = new Date('2026-12-01');
    const poco = aprenderTiendas([{ fecha: '2026-11-01', tiendaId: 1, recibe: 4, tocaba: 2, sinVenta: 0, muestras: 0 }], hoy);
    expect(poco[1].sesgo).toBeGreaterThan(1); expect(poco[1].sesgo).toBeLessThan(1.25);
    const mucho = aprenderTiendas([{ fecha: '2026-11-01', tiendaId: 1, recibe: 4000, tocaba: 100, sinVenta: 0, muestras: 0 }], hoy);
    expect(mucho[1].sesgo).toBe(1.8);
  });
  it('lo viejo pesa menos', () => {
    const hoy = new Date('2026-12-01');
    const p = aprenderTiendas([
      { fecha: '2025-12-01', tiendaId: 1, recibe: 50, tocaba: 100, sinVenta: 0, muestras: 0 },
      { fecha: '2026-11-30', tiendaId: 1, recibe: 150, tocaba: 100, sinVenta: 0, muestras: 0 }], hoy);
    expect(p[1].sesgo).toBeGreaterThan(1.1);
  });
});

describe('reparto con lo aprendido', () => {
  it('sin perfil reparte igual que antes', () => {
    expect(repartoAuto(ctx, g, 'Negro', 20)).toEqual(repartoAuto(conPerfil(ctx, null), g, 'Negro', 20));
  });
  it('el sesgo cambia la parte de cada tienda y siempre reparte exactamente lo comprado', () => {
    const cx = conPerfil(ctx, { sesgo: { [A.t.id]: 0.6, [B.t.id]: 1.5 }, muestra: {}, temporada: 1, temporadaTxt: null });
    const r = repartoAutoMotivos(cx, g, 'Negro', 30);
    expect(r[B.i].q).toBe(15); expect(r[A.i].q).toBe(6);
    expect(r[B.i].motivo).toMatch(/\+50 % como sueles darle/);
    expect(Object.values(r).reduce((a, x) => a + x.q, 0)).toBe(30);
    expect(r[almacen].q).toBe(9);
  });
  it('si sobra, 1 de muestra a las tiendas donde suele sembrar', () => {
    const cx = conPerfil(ctx, { sesgo: {}, muestra: { [C.t.id]: 0.4 }, temporada: 1, temporadaTxt: null });
    const r = repartoAutoMotivos(cx, g, 'Negro', 25);
    expect(r[C.i]).toMatchObject({ q: 1 }); expect(r[C.i].motivo).toMatch(/muestra/);
    expect(Object.values(r).reduce((a, x) => a + x.q, 0)).toBe(25);
    expect(repartoAutoMotivos(cx, g, 'Negro', 20)[C.i]).toBeUndefined();   // no sobra: no hay muestra
  });
  it('la temporada sube el sugerido de compra', () => {
    const cx = conPerfil(ctx, { sesgo: {}, muestra: {}, temporada: 1.5, temporadaTxt: 'x' });
    expect(calcModelo(ctx, g).sugerido).toBe(20);
    expect(calcModelo(cx, g).sugerido).toBe(30);
  });
});

describe('temporada', () => {
  const ventas = Array.from({ length: 12 }, (_, k) => ({ mes: `2026-${String(k + 1).padStart(2, '0')}`, unidades: k === 11 ? 1500 : 1000, dias: 30 }));
  it('diciembre fuerte frente a noviembre', () => {
    const t = temporada(indicesMes(ventas), '2026-11-01', '2026-11-30', 15, new Date(2026, 11, 2));
    expect(t.factor).toBe(1.5); expect(t.txt).toBe('en diciembre se vende un 50 % más que en noviembre');
  });
  it('sin cambio de mes no ajusta', () => {
    expect(temporada(indicesMes(ventas), '2026-05-01', '2026-05-30', 15, new Date(2026, 5, 2)).factor).toBe(1);
  });
  it('armarPerfil respeta los interruptores', () => {
    const t = { 1: { sesgo: 1.3, muestra: 0.3, recibe: 0, tocaba: 0, sinVenta: 0, muestras: 0 } };
    expect(armarPerfil(t, { factor: 1.4, txt: 'x' }, { sesgo: false, muestras: false, temporada: false })).toBeNull();
    expect(armarPerfil(t, { factor: 1.4, txt: 'x' }, { sesgo: true, muestras: false, temporada: true })).toMatchObject({ sesgo: { 1: 1.3 }, muestra: {}, temporada: 1.4 });
  });
});
