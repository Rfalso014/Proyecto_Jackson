import { describe, expect, it } from 'vitest';
import { origenPorDefecto, origenTexto, proximaQuincena, suplidorConPrecio, suplidoresDe } from '../src/pedido-ui.ts';

const f = (d: Date | null) => d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : null;

describe('proximaQuincena', () => {
  it('a principio de diciembre: cobro el 15, en tiendas el 14, enviar el jueves 10', () => {
    const q = proximaQuincena(new Date(2026, 11, 2));
    expect([f(q.cobro), f(q.llegar), f(q.jueves), q.dias]).toEqual(['2026-12-15', '2026-12-14', '2026-12-10', 12]);
  });
  it('pasado el 14 va a la del 30', () => {
    const q = proximaQuincena(new Date(2026, 11, 16));
    expect([f(q.cobro), f(q.llegar), f(q.jueves)]).toEqual(['2026-12-30', '2026-12-29', '2026-12-24']);
  });
  it('si el jueves ya pasó, no hay jueves (enviar cuanto antes)', () => {
    const q = proximaQuincena(new Date(2026, 11, 12));   // sábado 12; el jueves 10 ya pasó
    expect([f(q.llegar), q.jueves, q.dias]).toEqual(['2026-12-14', null, 2]);
  });
  it('febrero cobra el último día; después del 30 salta al mes siguiente', () => {
    expect(f(proximaQuincena(new Date(2027, 1, 20)).cobro)).toBe('2027-02-28');
    expect(f(proximaQuincena(new Date(2026, 11, 31)).cobro)).toBe('2027-01-15');
  });
});

describe('suplidores del pedido', () => {
  it('Accesorios tiene los suyos y Equipos propios sigue igual', () => {
    expect(suplidoresDe('acc')).toEqual(['BTS', '1HORA', 'UNYKO', 'OSORIO', 'ALTA SEÑAL']);
    expect(suplidoresDe('ep')).toContain('YO SMART');
    expect([origenPorDefecto('acc'), origenPorDefecto('ep'), origenPorDefecto('claro')]).toEqual(['', '', 'virella']);
    // sale el primero de tu lista que tenga precio; si no lo tiene ninguno, vacío
    expect(suplidorConPrecio('ep', ['Brito', 'YO Smart'])).toBe('YO SMART');
    expect(suplidorConPrecio('ep', ['Brito'])).toBe('BRITO');
    expect(suplidorConPrecio('acc', ['1Hora'])).toBe('1HORA');
    expect([suplidorConPrecio('ep', []), suplidorConPrecio('ep', ['test expo']), suplidorConPrecio('acc', ['UNYKO GO'])]).toEqual(['', '', '']);
    expect([origenTexto('ep', ''), origenTexto('ep', 'BRITO')]).toEqual(['Sin suplidor', 'BRITO']);
  });
});
