/* Lo que se le envía a la web de Luis: formato, suma de repetidos y validaciones. */
import { describe, expect, it } from 'vitest';
import { claveLuis, hechosDeLuis, idTrasladoValido, imeiValido, vencerPorCodigo, problemaSugerencias, sugerenciasParaLuis, unirSugerencias, type TrasladoLuis, type VencimientoLuis } from '../src/luis.ts';
import type { Traslado } from '../src/calculo.ts';
import type { Modelo, Tienda } from '../src/tipos.ts';

const tienda = (id: number, erp: string, corto: string) => ({ id, erp, corto, alias: [], zona: 'Norte', ciudad: '', lat: 19, lng: -70, activa: true }) as unknown as Tienda;
const T = [tienda(1, 'BCN GURABO', 'Gurabo'), tienda(2, 'BCN JUMBO MOCA', 'Jumbo Moca'), tienda(3, 'ALMACEN PRINCIPAL', 'Almacén')];
const g = { id: 'SAMSUNG A15', nombre: 'SAMSUNG A15', variantes: [] } as unknown as Modelo;
const mov = (de: number, a: number, q: number, sugerido = q, codigo = '7013266', motivo = 'parado'): { g: Modelo; m: Traslado } =>
  ({ g, m: { codigo, color: 'Negro', hex: '#000', de, a, q, sugerido, km: 10, min: 15, real: true, motivo, destino: 'quiebre' } });

describe('sugerencias para Luis', () => {
  it('usa el nombre del ERP y la cantidad elegida a mano (q), no la sugerida', () => {
    const [s] = sugerenciasParaLuis(T, [mov(0, 1, 3, 5)]);
    expect(s).toEqual({ codigo: '7013266', desde: 'BCN GURABO', hacia: 'BCN JUMBO MOCA', cantidad: 3, modelo: 'Samsung A15 Negro', nota: 'parado' });
  });

  it('suma los repetidos (mismo código, salida y llegada) y omite los de cantidad 0', () => {
    const r = sugerenciasParaLuis(T, [mov(0, 1, 2), mov(0, 1, 1), mov(1, 0, 0), mov(0, 2, 4, 4, '7013266', 'descontinuado')]);
    expect(r).toHaveLength(2);
    expect(r.find(x => x.hacia === 'BCN JUMBO MOCA')?.cantidad).toBe(3);
    expect(r.find(x => x.hacia === 'ALMACEN PRINCIPAL')?.cantidad).toBe(4);
    expect(r.some(x => x.desde === 'BCN JUMBO MOCA')).toBe(false);
  });

  it('unir no cambia las filas originales y no distingue mayúsculas en las tiendas', () => {
    const a = { codigo: '1', desde: 'BCN GURABO', hacia: 'bcn jumbo moca', cantidad: 1 };
    const r = unirSugerencias([a, { ...a, hacia: 'BCN JUMBO MOCA', cantidad: 2 }]);
    expect(r).toEqual([{ ...a, cantidad: 3 }]);
    expect(a.cantidad).toBe(1);
  });

  it('valida como Luis: cantidad de 1 a 999, tiendas distintas, sin repetidos, nota corta', () => {
    const ok = { codigo: '1', desde: 'BCN GURABO', hacia: 'BCN JUMBO MOCA', cantidad: 2 };
    expect(problemaSugerencias([ok])).toBeNull();
    expect(problemaSugerencias([])).toBeNull();
    expect(problemaSugerencias([{ ...ok, cantidad: 0 }])).toMatch(/Fila 1/);
    expect(problemaSugerencias([{ ...ok, cantidad: 1000 }])).toMatch(/1 a 999/);
    expect(problemaSugerencias([{ ...ok, cantidad: 1.5 }])).toMatch(/cantidad/);
    expect(problemaSugerencias([{ ...ok, hacia: 'bcn gurabo' }])).toMatch(/misma tienda/);
    expect(problemaSugerencias([ok, ok])).toMatch(/Fila 2.*repite/);
    expect(problemaSugerencias([{ ...ok, nota: 'x'.repeat(301) }])).toMatch(/300/);
    expect(problemaSugerencias(Array.from({ length: 3001 }, (_, i) => ({ ...ok, codigo: String(i) })))).toMatch(/3000/);
  });

  it('IMEI de 15 dígitos', () => {
    expect(imeiValido('861800000000001')).toBe(true);
    expect(imeiValido('86180000000000')).toBe(false);
    expect(imeiValido('86180000000000a')).toBe(false);
    expect(imeiValido(861800000000001)).toBe(false);
  });

  it('hechos: solo sugeridos marcados después de la carga, sumados y sin importar mayúsculas', () => {
    const t = (o: Partial<TrasladoLuis>): TrasladoLuis => ({ id: 'j:1', origen: 'jackson', codigo: '7013266', desde: 'BCN GURABO', hacia: 'BCN JUMBO MOCA',
      cantidad: 1, imei: null, estado: 'hecho', creado_por: 'jackson', hecho_por: 'carlos', quien_hecho: 'Carlos', actualizado: '2026-12-04T15:00:00Z', ...o });
    const h = hechosDeLuis([
      t({}), t({ id: 'r:1', origen: 'redistribucion', hacia: 'bcn jumbo moca', cantidad: 2 }),
      t({ id: 5, origen: 'manual', imei: '861800000000001' }),            // por IMEI: no es de Qué mover
      t({ codigo: '999', estado: 'pendiente' }),                            // todavía pendiente
      t({ codigo: '888', actualizado: '2026-12-01T10:00:00Z' }),           // marcado antes de la carga: ya sale en el reporte
    ], '2026-12-03T12:00:00Z');
    expect([...h.keys()]).toEqual([claveLuis('7013266', 'BCN GURABO', 'BCN JUMBO MOCA')]);
    expect(h.get(claveLuis('7013266', 'bcn gurabo', 'Bcn Jumbo Moca'))).toMatchObject({ quien: 'Carlos', fila: { cantidad: 3 } });
    expect(hechosDeLuis([t({ codigo: '888', actualizado: '2026-12-01T10:00:00Z' })], null).size).toBe(1);   // sin fecha de carga cuentan todos
  });

  it('id para marcar hecho: número o «r:…» / «j:…», nada más', () => {
    for (const ok of [12, '12', 'r:7013266:BCN JUMBO MOCA:BCM CARREFOUR', 'j:7013266:A:B']) expect(idTrasladoValido(ok)).toBe(true);
    for (const malo of [0, -3, 1.5, '', 'x:1', 'r:' + 'a'.repeat(300), 'r:a\nb', null, {}, '12345678901']) expect(idTrasladoValido(malo)).toBe(false);
  });

  it('por vencer: solo en tienda y vencido o por vencer, agrupado por código y tienda', () => {
    const v = (o: Partial<VencimientoLuis>): VencimientoLuis => ({ imei: '1', codigo: '7009807', modelo: 'TCL 30', tienda: 'BCM AILA', en_tienda: true, dias: 50, estado: 'vencido', marca: null, traslados: [], ...o });
    const m = vencerPorCodigo([
      v({}), v({ estado: 'por-vencer', dias: 40 }), v({ tienda: 'BCN GURABO', dias: 120 }),
      v({ en_tienda: false }), v({ estado: 'ok', dias: 10 }), v({ codigo: null }), v({ codigo: '7010153', estado: 'por-vencer', dias: null }),
    ]);
    expect(m.get('7009807')).toEqual({ vencidos: 2, porVencer: 1, maxDias: 120, tiendas: [{ tienda: 'BCM AILA', vencidos: 1, porVencer: 1 }, { tienda: 'BCN GURABO', vencidos: 1, porVencer: 0 }] });
    expect(m.get('7010153')).toMatchObject({ vencidos: 0, porVencer: 1, maxDias: null });
    expect(m.size).toBe(2);
  });
});
