/* Pruebas del servidor con una base PGlite en memoria: no tocan app/data ni la red. */
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { abrir, type Db } from '../src/db.ts';
import * as XLSX from 'xlsx';
import { copiarBase } from '../src/copiar-base.ts';
import { sugerenciasDeAceptados } from '@baldera/core/luis';
import * as D from '../src/datos.ts';
import * as FT from '../src/fotos.ts';
import * as P from '../src/precios.ts';
import * as WA from '../src/whatsapp.ts';
import type { Message } from 'whatsapp-web.js';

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
    expect(pap).toMatchObject({ nombre: 'Foto SRL', detalle: '1 lista(s) por foto o PDF' });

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
    const p = await D.guardarLineas(db, 'ep', [{ codigo: 'EP001', cantidad: 11, origen: 'BRITO', reparto, tocadas: Object.keys(reparto) }]);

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

describe('reparto aprendido en vivo', () => {
  it('aprende al guardar, solo de las tiendas que tocaste; lo que queda en 0 no cuenta', async () => {
    await db.q(`delete from reparto_habitos where fuente = 'app'`);
    await db.q(`delete from pedidos where modulo = 'ep' and estado = 'borrador'`);
    const T = (await D.tiendas(db)).filter(t => t.activa && !t.especial && t.zona !== 'Almacén').slice(0, 4);
    const [c] = await db.q<{ id: number }>(`insert into cargas (modulo, desde, hasta, dias, colocada) values ('ep', '2026-12-01', '2026-12-06', 6, true) returning id`);
    await db.q(`insert into articulos (modulo, codigo, nombre) values ('ep', 'EP002', 'EP TECNO SPARK 20 AZUL') on conflict do nothing`);
    for (const [k, v] of [8, 4, 2, 1].entries()) await db.q('insert into carga_filas (carga_id, codigo, tienda_id, v, e) values ($1, $2, $3, $4, 1)', [c.id, 'EP002', T[k].id, v]);
    const tiendasApp = async () => (await db.q<{ tienda_id: number }>(`select tienda_id from reparto_habitos where fuente = 'app' and modulo = 'ep' order by tienda_id`)).map(r => r.tienda_id);
    // las cuatro con reparto (lo sugerido), pero solo escribiste en dos
    const reparto = { [T[0].id]: 5, [T[1].id]: 3, [T[2].id]: 1, [T[3].id]: 1 };
    await D.guardarLineas(db, 'ep', [{ codigo: 'EP002', cantidad: 10, origen: 'BRITO', reparto, tocadas: [String(T[0].id), String(T[1].id)] }]);
    expect(await tiendasApp()).toEqual([T[0].id, T[1].id].sort((a, b) => a - b));   // sin marcar enviado
    // sin tocar ninguna tienda (reparto sugerido aceptado tal cual): no hay nada aprendido de este pedido
    await D.guardarLineas(db, 'ep', [{ codigo: 'EP002', cantidad: 10, origen: 'BRITO', reparto, tocadas: null }]);
    expect(await tiendasApp()).toEqual([]);
    // lo que tocaste quedó en 0: no cuenta como distribución
    await D.guardarLineas(db, 'ep', [{ codigo: 'EP002', cantidad: 2, origen: 'BRITO', reparto: { [T[2].id]: 1, [T[3].id]: 1 }, tocadas: [String(T[0].id), String(T[1].id)] }]);
    expect(await tiendasApp()).toEqual([]);
  });
});

describe('traslados aceptados', () => {
  it('guarda, cambia la cantidad y quita; a Luis va solo lo aceptado', async () => {
    await db.q('delete from traslado_aceptados');
    const T = (await D.tiendas(db)).filter(t => t.activa && !t.especial).slice(0, 3);
    await D.guardarAceptado(db, { modulo: 'ep', codigo: 'EP002', de: T[0].id, a: T[1].id, cantidad: 3, modelo: 'Tecno Spark 20 Azul', motivo: 'exceso' });
    await D.guardarAceptado(db, { modulo: 'ep', codigo: 'EP002', de: T[0].id, a: T[2].id, cantidad: 2 });
    let acc = await D.guardarAceptado(db, { modulo: 'ep', codigo: 'EP002', de: T[0].id, a: T[1].id, cantidad: 5 });   // cambia la cantidad
    expect(acc.map(x => [x.a, x.cantidad, x.modelo])).toEqual([[T[2].id, 2, null], [T[1].id, 5, 'Tecno Spark 20 Azul']]);
    const s = sugerenciasDeAceptados(await D.tiendas(db), acc);
    expect(s.map(x => [x.desde, x.hacia, x.cantidad]).sort()).toEqual([[T[0].erp, T[1].erp, 5], [T[0].erp, T[2].erp, 2]].sort());
    acc = await D.guardarAceptado(db, { modulo: 'ep', codigo: 'EP002', de: T[0].id, a: T[2].id, cantidad: null });   // quitar
    expect(acc).toHaveLength(1);
    expect(await D.aceptados(db, 'ac')).toEqual([]);
    await db.q('delete from traslado_aceptados');
  });
  it('«Aceptar todos» no cambia la cantidad de lo que ya estaba aceptado', async () => {
    await db.q('delete from traslado_aceptados');
    const T = (await D.tiendas(db)).filter(t => t.activa && !t.especial).slice(0, 3);
    await D.guardarAceptado(db, { modulo: 'ep', codigo: 'EP002', de: T[0].id, a: T[1].id, cantidad: 7 });
    const acc = await D.aceptarVarios(db, 'ep', [{ codigo: 'EP002', de: T[0].id, a: T[1].id, cantidad: 2 }, { codigo: 'EP002', de: T[0].id, a: T[2].id, cantidad: 4 }, { codigo: 'EP003', de: T[1].id, a: T[2].id, cantidad: 0 }]);
    expect(acc.map(x => [x.a, x.cantidad]).sort()).toEqual([[T[1].id, 7], [T[2].id, 4]].sort());
    await db.q('delete from traslado_aceptados');
  });

  it('una tienda que no existe da 400, y «Aceptar todos» no guarda ninguno (todo o nada)', async () => {
    await db.q('delete from traslado_aceptados');
    const T = (await D.tiendas(db)).filter(t => t.activa && !t.especial).slice(0, 3);
    await expect(D.guardarAceptado(db, { modulo: 'ep', codigo: 'EP002', de: T[0].id, a: 999999, cantidad: 1 })).rejects.toMatchObject({ statusCode: 400 });
    await expect(D.aceptarVarios(db, 'ep', [
      { codigo: 'EP002', de: T[0].id, a: T[1].id, cantidad: 1 },
      { codigo: 'EP003', de: T[0].id, a: 999999, cantidad: 1 },
      { codigo: 'EP004', de: T[1].id, a: T[2].id, cantidad: 1 },
    ])).rejects.toMatchObject({ statusCode: 400 });
    expect(await n('traslado_aceptados')).toBe(0);
    // quitar (cantidad null) no revisa tiendas: siempre se puede
    await expect(D.guardarAceptado(db, { modulo: 'ep', codigo: 'EP002', de: T[0].id, a: 999999, cantidad: null })).resolves.toEqual([]);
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
  }, 60_000);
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

  it('la misma imagen ya leída vuelve a salir, avisando que es la misma', async () => {
    const [z] = await db.q<{ id: number }>(`insert into whatsapp_fotos (mensaje_id, numero, fecha, foto, foto_tipo, huella) values ('m3', '18095550188', now(), $1, 'image/jpeg', 'h1') returning id`, [new Uint8Array([1])]);
    const f = (await WA.fotos(db)).find(x => x.id === z.id);
    expect(f).toMatchObject({ estado: 'nueva' });
    expect(f?.yaLeida).toBeTruthy();
    await WA.descartar(db, z.id);
  });

  it('una imagen repetida no se pone dos veces si está pendiente, y siempre queda el aviso', async () => {
    const datos = Buffer.from([0xff, 0xd8, 0xff, 9, 9, 9]).toString('base64');
    const msj = (id: string) => ({ id: { _serialized: id }, timestamp: Math.floor(Date.now() / 1000), body: '', downloadMedia: async () => ({ data: datos, mimetype: 'image/jpeg' }) }) as unknown as Message;
    const antes = WA.estado(false).repetidas.length;
    expect(await WA.guardarFoto(db, msj('r1'), '18095550188')).toBe('nueva');
    expect(await WA.guardarFoto(db, msj('r1'), '18095550188')).toBe('ya');           // el mismo mensaje no cuenta
    expect(await WA.guardarFoto(db, msj('r2'), '18095550188')).toBe('repetida');     // misma imagen, otro mensaje
    expect(WA.estado(false).repetidas.at(-1)).toMatchObject({ igualA: 'pendiente', numero: '18095550188' });
    const [{ id }] = await db.q<{ id: number }>(`select id from whatsapp_fotos where mensaje_id = 'r1'`);
    const [{ id: lista }] = await db.q<{ id: number }>('select id from precio_listas limit 1');
    await WA.marcarLeida(db, id, lista);
    expect(await WA.guardarFoto(db, msj('r3'), '18095550188')).toBe('nueva');        // ya leída: vuelve a salir
    expect(WA.estado(false).repetidas.at(-1)).toMatchObject({ igualA: 'leida' });
    expect(WA.estado(false).repetidas.length).toBe(antes + 2);
    const [{ id: r3 }] = await db.q<{ id: number }>(`select id from whatsapp_fotos where mensaje_id = 'r3'`);
    await WA.descartar(db, r3);
  });

  it('buscar sin WhatsApp conectado avisa', async () => {
    await expect(WA.buscar(db, 7)).rejects.toThrow(/no está conectado/);
  });
});

describe('«Comprar» empieza vacío con cada importación', () => {
  const xls = (filas: unknown[][]) => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(filas), 'H'); return new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' })); };
  const linea = (codigo: string, cantidad: number) => ({ codigo, cantidad, origen: 'virella', reparto: null, disponible: 3, tocadas: null });
  const cargar = async (modulo: 'claro' | 'ep', extra: Partial<D.NuevaCarga> = {}) => {
    const t = (await D.tiendas(db)).find(x => x.activa && !x.especial && x.zona !== 'Almacén')!;
    const hoja = (n: number) => ({ nombre: 'h.xlsx', datos: xls([['Codigo', 'Articulo', t.erp, 'Total'], ['7099001', 'EQUIPO DE PRUEBA NEGRO', n, n]]) });
    return D.guardarCarga(db, { modulo, desde: '2026-12-01', hasta: '2026-12-15', dias: 15, ventas: hoja(5), existencia: hoja(2), ...extra });
  };
  const lineas = async (m: 'claro' | 'ep') => (await D.pedidoActual(db, m)).lineas.length;

  it('se vacía solo el módulo importado, y lo que había queda guardado como «reemplazado»', async () => {
    await db.q('delete from pedidos');
    const viejo = await D.guardarLineas(db, 'claro', [linea('7099001', 100)]);
    await D.marcarRevisado(db, 'claro', 'EQUIPO', true);
    await D.guardarLineas(db, 'ep', [linea('EP001', 4)]);
    await cargar('claro');
    const nuevo = await D.pedidoActual(db, 'claro');
    expect(nuevo.id).not.toBe(viejo.id);
    expect(nuevo.lineas).toEqual([]); expect(nuevo.revisados).toEqual([]);
    expect(await lineas('ep')).toBe(1);
    const guardado = await D.leerPedido(db, viejo.id!, 'claro');
    expect(guardado.estado).toBe('reemplazado'); expect(guardado.lineas[0]).toMatchObject({ cantidad: 100, disponible: 3 });
    expect((await D.historicoEnvios(db, 'claro', 15)).map(x => x.id)).not.toContain(viejo.id);
  });

  it('una pestaña vieja no puede volver a llenarlo', async () => {
    const viejo = await D.guardarLineas(db, 'claro', [linea('7099001', 8)]);
    await cargar('claro');
    await expect(D.guardarLineas(db, 'claro', [linea('7099001', 8)], viejo.id!)).rejects.toMatchObject({ statusCode: 409 });
    expect(await lineas('claro')).toBe(0);
    const actual = await D.pedidoActual(db, 'claro');
    await D.guardarLineas(db, 'claro', [linea('7099001', 2)], actual.id!);
    expect(await lineas('claro')).toBe(1);
  });

  it('lo que baja el bot no vacía nada hasta que se pone en uso; volver a leer las mismas hojas tampoco', async () => {
    const r = await cargar('claro', { colocada: false });
    expect(r.colocada).toBe(false); expect(await lineas('claro')).toBe(1);
    await D.colocarCarga(db, r.id);
    expect(await lineas('claro')).toBe(0);
    await D.guardarLineas(db, 'claro', [linea('7099001', 6)]);
    await D.reprocesar(db, r.id);
    expect(await lineas('claro')).toBe(1);
  });

  it('un pedido enviado no se toca al importar', async () => {
    const p = await D.pedidoActual(db, 'claro');
    await D.marcarEnviado(db, 'claro', p.id!, 15);
    await cargar('claro');
    expect((await D.leerPedido(db, p.id!, 'claro')).estado).toBe('enviado');
  });

  it('«Recuperar» reabre el mismo pedido, respeta lo que ya pusiste y avisa de lo que no viene en las hojas', async () => {
    await db.q('delete from pedidos'); await db.q(`delete from reparto_habitos where fuente = 'app'`);
    expect(await D.pedidoAnterior(db, 'claro')).toBeNull();
    const t = (await D.tiendas(db)).find(x => x.activa && !x.especial && x.zona !== 'Almacén')!;
    const viejo = await D.guardarLineas(db, 'claro', [{ ...linea('7099001', 9), reparto: { [t.id]: 9 }, tocadas: [String(t.id)] }, linea('7099777', 4)]);
    await D.marcarRevisado(db, 'claro', 'EQUIPO', true);
    await cargar('claro');
    const ant = (await D.pedidoAnterior(db, 'claro'))!;
    expect(ant).toMatchObject({ id: viejo.id, lineas: [{ codigo: '7099001', cantidad: 9 }], faltan: [{ codigo: '7099777', cantidad: 4 }] });
    expect(await D.pedidoAnterior(db, 'ep')).toBeNull();

    const p = await D.recuperarPedido(db, 'claro', ant.id);
    expect(p.id).toBe(viejo.id); expect(p.estado).toBe('borrador'); expect(p.revisados).toEqual(['EQUIPO']);
    expect(p.lineas).toHaveLength(1);
    expect(p.lineas[0]).toMatchObject({ codigo: '7099001', cantidad: 9, disponible: 3, reparto: { [t.id]: 9 } });
    expect((await D.pedidoActual(db, 'claro')).id).toBe(viejo.id);
    expect(await n(`pedidos where modulo = 'claro' and estado = 'borrador'`)).toBe(1);
    expect(await n(`reparto_habitos where fuente = 'app'`)).toBe(1);   // el reparto aprendido no se cuenta dos veces
    expect(await n(`pedido_lineas where codigo = '7099777'`)).toBe(1);   // lo que no vuelve tampoco se borra
    expect(await D.pedidoAnterior(db, 'claro')).toBeNull();
    await expect(D.recuperarPedido(db, 'claro', ant.id)).rejects.toMatchObject({ statusCode: 409 });   // dos clics
  });

  it('lo que pusiste después de importar manda sobre lo recuperado', async () => {
    await cargar('claro');
    const ant = (await D.pedidoAnterior(db, 'claro'))!;
    await D.guardarLineas(db, 'claro', [linea('7099001', 2)]);
    const p = await D.recuperarPedido(db, 'claro', ant.id);
    expect(p.lineas.map(l => [l.codigo, l.cantidad])).toEqual([['7099001', 2]]);
  });

  it('«Descartar» quita el aviso y no toca el pedido en curso', async () => {
    await cargar('claro');
    const ant = (await D.pedidoAnterior(db, 'claro'))!;
    await expect(D.descartarPedido(db, 'ep', ant.id)).rejects.toMatchObject({ statusCode: 409 });   // de otro módulo
    await D.guardarLineas(db, 'claro', [linea('7099001', 5)]);
    await D.descartarPedido(db, 'claro', ant.id);
    expect(await D.pedidoAnterior(db, 'claro')).toBeNull();
    expect((await D.pedidoActual(db, 'claro')).lineas[0].cantidad).toBe(5);
  });
});

/** Un PDF mínimo con texto: cada página es una lista de [x, y, tamaño, texto]. */
function pdfDePrueba(paginas: [number, number, number, string][][]): Uint8Array {
  const o: string[] = [], hijos = paginas.map((_, k) => `${4 + k * 2} 0 R`).join(' ');
  o.push('<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${hijos}] /Count ${paginas.length} >>`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
  paginas.forEach((ls, k) => {
    const s = ls.map(([x, y, t, txt]) => `BT /F1 ${t} Tf ${x} ${y} Td (${txt}) Tj ET`).join('\n');
    o.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + k * 2} 0 R >>`, `<< /Length ${s.length} >>\nstream\n${s}\nendstream`);
  });
  let t = '%PDF-1.4\n'; const pos: number[] = [];
  o.forEach((x, k) => { pos.push(t.length); t += `${k + 1} 0 obj\n${x}\nendobj\n`; });
  const xref = t.length;
  t += `xref\n0 ${o.length + 1}\n0000000000 65535 f \n${pos.map(p => String(p).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${o.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new Uint8Array(Buffer.from(t, 'latin1'));
}

describe('listas en PDF (catálogos de accesorios)', () => {
  it('se reconoce por su contenido, no por el nombre', () => {
    expect(FT.tipoDe(pdfDePrueba([[]]))).toBe('pdf');
    expect(FT.tipoDe(new Uint8Array(Buffer.from('hola, esto no es un PDF')))).toBeNull();
    expect(() => FT.pagina('../../.env', 1)).toThrow(/ya no está/);
  });

  // usa el Windows y el Python de esta PC (en otra sin ellos, se salta)
  it.skipIf(process.platform !== 'win32' || !FT.lectorDisponible())('lee código, nombre y precio de cada ficha, y marca lo que no cuadra', async () => {
    const r = await FT.leerFoto(pdfDePrueba([
      [[200, 700, 40, 'CATALOGO GENERAL']],
      [[300, 700, 18, 'CABLE TYPO C-C TRENZADO'], [300, 660, 18, 'CODIGO: UNKCAB00159'], [300, 620, 14, 'PRECIO: RD $120'], [300, 602, 14, 'PRECIO VENTA CAC: RD $595'],
        [300, 400, 18, 'FUENTE 48W ZINC METAL'], [300, 360, 18, 'CODIGO: UNKFUE00125'], [300, 320, 14, 'AGOTADO']],
    ]));
    expect(r).toMatchObject({ proveedor: 'UNYKO', vigencia: '' });
    expect(r.paginas).toHaveLength(2);
    expect(r.filas.map(f => [f.codigo, f.modelo, f.precio, f.agotado, f.pagina])).toEqual([
      ['UNKCAB00159', 'CABLE TYPO C-C TRENZADO', 120, false, 2], ['UNKFUE00125', 'FUENTE 48W ZINC METAL', null, true, 2]]);
    expect(FT.pagina(r.token, 2).subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));

    const m = await FT.leerFoto(pdfDePrueba([[[330, 755, 24, 'CARGADORES AUTO'],
      [60, 640, 28, 'GAR156'], [60, 520, 16, 'Subcaja x 20 undades'], [60, 480, 26, 'RD$3,400'], [60, 450, 20, '*RD$170 c/u'], [360, 520, 16, 'Caja x 200'], [360, 480, 26, 'RD$160'],
      [60, 300, 28, 'GAR244'], [60, 200, 16, 'Subcaja x 10 undades'], [60, 160, 26, 'RD$3,000'], [60, 130, 20, '*RD$135 c/u']]]));
    expect(m.filas.map(f => [f.codigo, f.modelo, f.precio, f.dudoso])).toEqual([['GAR156', 'Cargadores auto GAR156', 170, false], ['GAR244', 'Cargadores auto GAR244', 135, true]]);
    expect(m.filas[0].nota).toBe('Subcaja de 20: RD$3,400 · Caja de 200: RD$160 c/u');
    expect(m.filas[1].motivo).toMatch(/no cuadra: 10 × RD\$135/);
    // una ficha con el código ilegible no se pierde: sale en amarillo para escribirla
    const h = await FT.leerFoto(pdfDePrueba([[[300, 700, 18, 'CABLE A'], [300, 660, 18, 'CODIGO: UNKCAB00159'], [300, 620, 14, 'PRECIO: RD $120'], [300, 320, 14, 'PRECIO: RD $200']]]));
    expect(h.filas.map(f => [f.codigo, f.precio, f.dudoso])).toEqual([['UNKCAB00159', 120, false], ['', 200, true]]);
    expect(h.filas[1].motivo).toMatch(/no se leyó el código/);
    await expect(FT.leerFoto(new Uint8Array(Buffer.from('%PDF-1.4 roto')))).rejects.toThrow(/No se pudo abrir el PDF/);

    // al guardarla queda el PDF con la lista y se borran las páginas de la revisión
    const g = await FT.guardarLista(db, { token: r.token, nombre: 'PDF PRUEBA', filas: r.filas });
    expect((await FT.foto(db, g.id)).tipo).toBe('application/pdf');
    expect(await FT.lista(db, g.id)).toMatchObject({ esPdf: true, conFoto: true });
    expect(() => FT.pagina(r.token, 2)).toThrow(/ya no está/);
    await P.borrarFuente(db, g.fuenteId);
  }, 120_000);

  it('dos productos con el mismo nombre no se pisan, y el mismo código conserva su historial aunque cambie el nombre', async () => {
    const fila = (codigo: string, modelo: string, precio: number | null, x = {}) => ({ codigo, modelo, precio, nota: 'nota', pagina: 4, ...x });
    const a = await FT.guardarLista(db, { nombre: 'UNYKO', filas: [fila('UNKCAB00159', 'CABLE C-C', 120), fila('UNKCAB00174', 'CABLE C-C', 130), fila('UNKFUE00125', 'FUENTE 48W', null, { agotado: true })] });
    const items = () => db.q<{ id: number; nombre: string; codigo: string; precio: number }>('select id, nombre, codigo, precio::float8 as precio from precio_items where fuente_id = $1 order by codigo', [a.fuenteId]);
    const antes = await items();
    expect(antes.map(x => [x.codigo, x.nombre, x.precio])).toEqual([['UNKCAB00159', 'CABLE C-C', 120], ['UNKCAB00174', 'CABLE C-C (UNKCAB00174)', 130]]);
    const l = await FT.lista(db, a.id);
    expect(l.filas[2]).toMatchObject({ codigo: 'UNKFUE00125', agotado: true, precio: null, nota: 'nota', pagina: 4 });

    const b = await FT.guardarLista(db, { fuenteId: a.fuenteId, filas: [fila('UNKCAB00159', 'CABLE TIPO C-C 1M', 110), fila('UNKCAB00174', 'CABLE C-C', 130)] });
    const luego = await items();
    expect(luego.map(x => [x.id, x.codigo, x.precio])).toEqual([[antes[0].id, 'UNKCAB00159', 110], [antes[1].id, 'UNKCAB00174', 130]]);
    expect(b.cambios).toEqual({ nuevos: 0, subieron: 0, bajaron: 1 });
    expect((await FT.lista(db, b.id)).filas.map(f => [f.antes, f.nuevo])).toEqual([[120, false], [130, false]]);
    expect((await FT.lista(db, b.id)).quitados.map(q => q.codigo)).toEqual(['UNKFUE00125']);
    // se busca por nombre o por código
    expect((await FT.buscar(db, 'cab00159', 'acc')).map(x => x.codigo)).toContain('UNKCAB00159');
    expect((await FT.buscar(db, 'tipo c-c 1m', 'acc')).map(x => x.codigo)).toContain('UNKCAB00159');
    await P.borrarFuente(db, a.fuenteId);
  });

  it('en Accesorios se compara con el costo; Claro y Equipos propios siguen igual', async () => {
    const lista = (conCosto: boolean) => {
      const f = (cod: string, d: string, t: string, importe: number, costo: number) => ({ articulo_cod: cod, articulo_descrip: d, articulo_tipo: t, importe, ...(conCosto ? { costo } : {}) });
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([f('5512', 'CARGADOR 1HORA - GAR152', 'ACCESORIOS', 495, 101.6949), f('UNKFUE00126', 'FUENTE USB GO', 'ACCESORIOS', 0, 101.69),
        f('7014338', 'XIAOMI A7', 'EQUIPO', 100, 7265.25), f('1', 'EP SAMSUNG A17 NEGRO', 'EQUIPO', 10995, 8000)]), 'S');
      return new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }));
    };
    await P.guardarListaErp(db, 'vieja.xlsx', lista(false));
    expect(await P.listar(db, 'acc')).toMatchObject({ contra: 'precio', erp: [{ codigo: '5512', costo: null }] });
    expect(await P.guardarListaErp(db, 'report_xls.xlsx', lista(true))).toMatchObject({ acc: 2, costoAcc: 2, costoClaro: 1, costoEp: 1 });
    const acc = await P.listar(db, 'acc');
    expect(acc.contra).toBe('costo');
    expect(acc.erp.map(a => [a.codigo, a.importe, a.costo])).toEqual(expect.arrayContaining([['5512', 495, 101.69], ['UNKFUE00126', 0, 101.69]]));
    expect((await P.listar(db, 'ep')).contra).toBe('precio');
    expect(Object.keys((await P.costosClaro(db)).costos)).toEqual(['7014338']);   // los accesorios no se mezclan
    expect(await n(`precio_registro where fuente_id is null and precio = 0`)).toBe(0);
  });

  it('WhatsApp trae los PDF igual que las fotos, y no otros documentos', async () => {
    const doc = (mimetype: string, x = {}) => ({ hasMedia: true, fromMe: false, type: 'document', _data: { mimetype }, ...x }) as unknown as Message;
    expect(WA.esFoto(doc('application/pdf'))).toBe(true);
    expect(WA.esFoto(doc('image/jpeg'))).toBe(true);
    expect(WA.esFoto(doc('application/vnd.ms-excel'))).toBe(false);
    expect(WA.esFoto(doc('application/pdf', { fromMe: true }))).toBe(false);
    const msj = (id: string, datos: Uint8Array) => ({ id: { _serialized: id }, timestamp: Math.floor(Date.now() / 1000), body: '', downloadMedia: async () => ({ data: Buffer.from(datos).toString('base64'), mimetype: 'application/pdf', filename: 'CATALOGO.pdf' }) }) as unknown as Message;
    expect(await WA.guardarFoto(db, msj('pdf1', pdfDePrueba([[]])), '18095550188')).toBe('nueva');
    expect(await WA.guardarFoto(db, msj('pdf2', pdfDePrueba([[]])), '18095550188')).toBe('repetida');
    expect(await WA.guardarFoto(db, msj('pdf3', new Uint8Array([1, 2, 3])), '18095550188')).toBe('ya');   // dice que es PDF y no lo es
    expect(await WA.guardarFoto(db, msj('pdf4', new Uint8Array(21 * 1024 * 1024)), '18095550188')).toBe('grande');
    const f = (await WA.fotos(db)).find(x => x.texto === 'CATALOGO.pdf')!;
    expect(f).toMatchObject({ pdf: true, estado: 'nueva' });
    expect((await WA.foto(db, f.id)).tipo).toBe('application/pdf');
    await WA.descartar(db, f.id);
  });
});
