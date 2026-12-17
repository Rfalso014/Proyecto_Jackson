/* Carpeta de entrada: de qué módulo es una existencia que llega sin decirlo en el nombre (p. ej. «ExportXls(5).xlsx»).
   Usa una carpeta temporal y una base PGlite en memoria (no toca app/data). */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as XLSX from 'xlsx';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { abrir, type Db } from '../src/db.ts';

const dir = mkdtempSync(join(tmpdir(), 'entrada-prueba-'));
process.env.DATOS_DIR = dir;
process.env.CARPETA_ENTRADA = join(dir, 'entrada');
let db: Db, E: typeof import('../src/entrada.ts');

/** Una existencia como la del ERP: columna «Mod.», el nombre, las tiendas y «Total». */
const existencia = (filas: ([string, string] | [string, string, number])[]) => {
  const ws = XLSX.utils.aoa_to_sheet([['Mod.', 'Modelo', 'BCN GURABO', 'Total'], ...filas.map(([c, n, q = 2]) => [c, n, q, q]), ['Total', null, 0, 0]]);
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Sheet');
  return new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);
};
const ultimo = () => E.estado().ultimos[0];

beforeAll(async () => {
  db = await abrir({ dir: 'memory://' });
  E = await import('../src/entrada.ts');
  await db.q(`insert into articulos (modulo, codigo, nombre) values ('claro', '7013266', 'ROUTER BAC WI-FI TCL MW45'), ('claro', '7013716', 'SAM GALAXY A07 128/4 BLACK'),
    ('acc', 'GAR152', 'ADAPTADOR USB-C 20W'), ('acc', 'CAB237', 'CABLE USB TIPO C'), ('ep', 'EP100', 'EP BLU C9 64GB GRIS'), ('ep', 'EP101', 'EP HONOR PLAY 10 NEGRO')`);
}, 60_000);
afterAll(async () => { await db?.cerrar(); rmSync(dir, { recursive: true, force: true }); });

describe('existencia sin el módulo en el nombre (todavía sin cargas para comparar)', () => {
  it('si sus artículos ya se cargaron en Claro, es de Claro', async () => {
    await E.recibir(db, [{ nombre: 'ExportXls(5).xlsx', datos: existencia([['7013266', 'ROUTER BAC WI-FI TCL MW45'], ['7013716', 'SAM GALAXY A07 128/4 BLACK'], ['7099999', 'EQUIPO NUEVO X']]) }], {});
    expect(ultimo()).toMatchObject({ estado: 'esperando', modulo: 'claro' });
    expect(ultimo().mensaje).toMatch(/Se reconoció como Claro: 2 de sus 3 artículos ya estaban en Claro/);
  });

  it('si son de Accesorios, es de Accesorios', async () => {
    await E.recibir(db, [{ nombre: 'ExportXls(6).xlsx', datos: existencia([['GAR152', 'ADAPTADOR USB-C 20W'], ['CAB237', 'CABLE USB TIPO C']]) }], {});
    expect(ultimo()).toMatchObject({ estado: 'esperando', modulo: 'acc' });
  });

  it('si sus artículos ya se cargaron en Equipos propios, es de Equipos propios', async () => {
    await E.recibir(db, [{ nombre: 'ExportXls(7).xlsx', datos: existencia([['EP100', 'EP BLU C9 64GB GRIS'], ['EP101', 'EP HONOR PLAY 10 NEGRO']]) }], {});
    expect(ultimo()).toMatchObject({ estado: 'esperando', modulo: 'ep' });
  });

  it('que sus artículos empiecen con «EP» ya no decide nada (la existencia viene filtrada del ERP)', async () => {
    await E.recibir(db, [{ nombre: 'ExportXls(7b).xlsx', datos: existencia([['EP900', 'EP NUEVO A'], ['EP901', 'EP NUEVO B']]) }], {});
    expect(ultimo().estado).toBe('error');
    expect(ultimo().mensaje).not.toMatch(/«EP»/);
  });

  it('vacía (solo los títulos): lo dice claro, no habla de «EP»', async () => {
    await E.recibir(db, [{ nombre: 'ExportXls(8).xlsx', datos: existencia([]) }], {});
    expect(ultimo().estado).toBe('error');
    expect(ultimo().mensaje).toMatch(/está vacía/);
  });

  it('si no se conoce ninguno de sus artículos, pide el nombre (no adivina)', async () => {
    await E.recibir(db, [{ nombre: 'ExportXls(9).xlsx', datos: existencia([['ZZ1', 'ALGO NUEVO'], ['ZZ2', 'OTRA COSA']]) }], {});
    expect(ultimo().estado).toBe('error');
    expect(ultimo().mensaje).toMatch(/ninguno de sus artículos se conoce todavía/);
  });
});

/* Así vienen del ERP: la de Claro y la de Equipos propios traen los mismos «EP» con las mismas cantidades;
   la de Equipos propios trae además muchos equipos que no son «EP», la de Claro solo unos pocos. */
const EP = Array.from({ length: 40 }, (_, i): [string, string, number] => [`${6000 + i}`, `EP MODELO ${i}`, 10 + (i % 7)]);
const CLARO_POCOS: [string, string, number][] = [['7013266', 'ROUTER BAC WI-FI TCL MW45', 1], ['7013716', 'SAM GALAXY A07 128/4 BLACK', 2]];
const OTROS_EP = Array.from({ length: 30 }, (_, i): [string, string, number] => [`${7014000 + i}`, `SAMSUNG A${i} 128GB`, 20 + i]);

describe('Claro y Equipos propios, comparando con la última existencia de cada uno', () => {
  beforeAll(async () => {
    const guardar = (modulo: string, datos: Uint8Array) => db.q(`insert into cargas (modulo, dias, archivo_existencia) values ($1, 60, $2)`, [modulo, datos]);
    await guardar('claro', existencia([...EP, ...CLARO_POCOS]));
    await guardar('ep', existencia([...EP, ...CLARO_POCOS.map(([c, n]) => [c, n, 33] as [string, string, number]), ...OTROS_EP]));
    await guardar('acc', existencia([['GAR152', 'ADAPTADOR USB-C 20W', 50], ['CAB237', 'CABLE USB TIPO C', 80]]));
  });

  it('la de Claro (trae «EP») se reconoce como Claro, aunque cambien unas cantidades', async () => {
    const hoy = [...EP.map(([c, n, q], i) => [c, n, i % 5 ? q : q - 1] as [string, string, number]), ...CLARO_POCOS];
    await E.recibir(db, [{ nombre: 'ExportXls(10).xlsx', datos: existencia(hoy) }], {});
    expect(ultimo()).toMatchObject({ estado: 'esperando', modulo: 'claro' });
    expect(ultimo().mensaje).toMatch(/Se reconoció como Claro: se parece \d+ % a la última de Claro/);
  });

  it('la de Equipos propios se reconoce como Equipos propios', async () => {
    await E.recibir(db, [{ nombre: 'ExportXls(11).xlsx', datos: existencia([...EP, ...CLARO_POCOS.map(([c, n]) => [c, n, 30] as [string, string, number]), ...OTROS_EP.slice(2)]) }], {});
    expect(ultimo()).toMatchObject({ estado: 'esperando', modulo: 'ep' });
  });

  it('la de Accesorios se reconoce como Accesorios', async () => {
    await E.recibir(db, [{ nombre: 'ExportXls(12).xlsx', datos: existencia([['GAR152', 'ADAPTADOR USB-C 20W', 48], ['CAB237', 'CABLE USB TIPO C', 81]]) }], {});
    expect(ultimo()).toMatchObject({ estado: 'esperando', modulo: 'acc' });
  });

  it('si no se parece claramente a ninguna, no adivina', async () => {
    await E.recibir(db, [{ nombre: 'ExportXls(13).xlsx', datos: existencia([...EP.slice(0, 5), ['9999', 'OTRA COSA', 500]]) }], {});
    expect(ultimo().estado).toBe('error');
    expect(ultimo().mensaje).toMatch(/No se sabe de qué módulo es/);
  });
});

describe('importar a mano desde la app: se usa al momento, sin pulsar «Actualizar»', () => {
  const ventas = (filas: [string, string, number][]) => {
    const ws = XLSX.utils.aoa_to_sheet([['Artículo Cod.', 'Artículo', 'BCN GURABO', 'Total'], ...filas.map(([c, n, q]) => [c, n, q, q]), ['Total', null, 0, 0]]);
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Sheet');
    return new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);
  };
  it('ventas y existencia importadas a mano quedan en uso, y lo que esperaba (más viejo) se quita', async () => {
    // algo que bajó el bot antes y espera «Actualizar»
    await db.q(`insert into cargas (modulo, dias, colocada, origen) values ('acc', 30, false, 'bot')`);
    await E.recibir(db, [
      { nombre: 'ventas.xlsx', datos: ventas([['GAR152', 'ADAPTADOR USB-C 20W', 4]]) },
      { nombre: 'existencia_acc.xlsx', datos: existencia([['GAR152', 'ADAPTADOR USB-C 20W', 7], ['CAB237', 'CABLE USB TIPO C', 9]]) },
    ], { desde: '2026-10-01', hasta: '2026-12-17' });
    const hecho = E.estado().ultimos.find(h => h.tipo === 'carga' && h.modulo === 'acc');
    expect(hecho?.mensaje).toMatch(/Accesorios actualizado/);
    const [c] = await db.q<{ colocada: boolean; origen: string; dias: number }>(`select colocada, origen, dias from cargas where modulo = 'acc' order by id desc limit 1`);
    expect(c).toMatchObject({ colocada: true, origen: 'web', dias: 78 });
    expect(await db.q(`select 1 from cargas where modulo = 'acc' and not colocada`)).toHaveLength(0);
  });
});

describe('importar a mano: la existencia es del módulo en el que estás (aunque la base esté vacía)', () => {
  it('con artículos que nunca se han visto, va al módulo elegido; no da error', async () => {
    await E.recibir(db, [{ nombre: 'Existencia 17-12-26.xlsx', datos: existencia([['QQ1', 'NUNCA VISTO 1'], ['QQ2', 'NUNCA VISTO 2']]) }], { moduloExistencia: 'claro' });
    // (si había ventas esperando se junta con ellas al momento: se mira lo que se anotó de este archivo)
    expect(E.estado().ultimos.find(h => h.archivo === 'Existencia 17-12-26.xlsx')).toMatchObject({ estado: 'esperando', modulo: 'claro' });
  });
  it('si el nombre dice el módulo, manda el nombre', async () => {
    await E.recibir(db, [{ nombre: 'existencia_acc 17-12.xlsx', datos: existencia([['QQ3', 'NUNCA VISTO 3']]) }], { moduloExistencia: 'claro' });
    expect(E.estado().ultimos.find(h => h.archivo === 'existencia_acc 17-12.xlsx')).toMatchObject({ estado: 'esperando', modulo: 'acc' });
  });
});

describe('importar a mano sin fechas: lee el archivo y listo', () => {
  it('las ventas sin fechas se cargan con el período de la última carga (no dan error)', async () => {
    const ventas = (() => {
      const ws = XLSX.utils.aoa_to_sheet([['Artículo Cod.', 'Artículo', 'BCN GURABO', 'Total'], ['GAR152', 'ADAPTADOR USB-C 20W', 2, 2], ['Total', null, 0, 0]]);
      const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Sheet');
      return new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);
    })();
    await E.recibir(db, [{ nombre: 'Ventas sin fechas.xlsx', datos: ventas }, { nombre: 'Existencia sin fechas.xlsx', datos: existencia([['GAR152', 'ADAPTADOR USB-C 20W', 5]]) }], { moduloExistencia: 'acc' });
    const carga = E.estado().ultimos.find(h => h.tipo === 'carga' && h.archivo.includes('Existencia sin fechas.xlsx'));
    expect(carga?.estado).toBe('ok');
    expect(carga?.mensaje).toMatch(/Accesorios actualizado \(\d{4}-\d{2}-\d{2} a \d{4}-\d{2}-\d{2}, \d+ días\)/);
  });
});
