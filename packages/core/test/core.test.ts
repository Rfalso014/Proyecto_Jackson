import { readFileSync, existsSync } from 'node:fs';
import * as XLSX from 'xlsx';
import { describe, expect, it } from 'vitest';
import {
  agrupar, calcModelo, combinar, conCantidadesTraslado, conDecisionesParado, conSustitutos, coincidenciaSegura, crearComparador, esPaginaJs, extraerPrecios, leerListaErp, extraerPreciosJson, numeroPrecio, paradosSinDestino, necesitaTraslado, sugerirModelos, todosLosTraslados, crearFnRuta, perteneceAModulo, leerReporte, repartoAuto, separarColor, sugColores, trasladosModelo,
  planearRuta, minutosDeMas, fmtMin,
  type Contexto, type Modelo, type Tienda,
} from '../src/index.ts';

const semilla = JSON.parse(readFileSync(new URL('../../../apps/server/semilla/tiendas.json', import.meta.url), 'utf-8')) as Omit<Tienda, 'id'>[];
const TIENDAS: Tienda[] = semilla.map((t, i) => ({ ...t, id: i + 1 }));
const RUTAS = (JSON.parse(readFileSync(new URL('../../../apps/server/semilla/rutas.json', import.meta.url), 'utf-8')).rutas as { a: string; b: string; seg: number; m: number }[])
  .map(r => ({ a: TIENDAS.find(t => t.erp === r.a)!.id, b: TIENDAS.find(t => t.erp === r.b)!.id, seg: r.seg, m: r.m }));
const ctx: Contexto = { tiendas: TIENDAS, dias: 115, cob: 30, ruta: crearFnRuta(TIENDAS, RUTAS) };
const idx = (erp: string) => TIENDAS.findIndex(t => t.erp === erp);

describe('colores', () => {
  it('agrupa colores y conserva GB/RAM', () => {
    expect(separarColor('XIAOMI REDMI A5 MID BLK')).toMatchObject({ base: 'XIAOMI REDMI A5', color: 'Negro' });
    expect(separarColor('XIAOMI REDMI A5 OC BLUE')).toMatchObject({ base: 'XIAOMI REDMI A5', color: 'Azul' });
    expect(separarColor('EP REDMI NOTE 17 PRO 5G 128GB/4RAM AZUL')).toMatchObject({ base: 'REDMI NOTE 17 PRO 5G 128GB/4RAM', color: 'Azul' });
    expect(separarColor('SAMSUNG A17 5G 256GB GRAY').base).not.toBe(separarColor('SAMSUNG A17 5G 128GB BLACK').base);
    expect(separarColor('XIAOMI RDM NT 15 5G 256BLK')).toMatchObject({ base: 'XIAOMI RDM NT 15 5G 256', color: 'Negro' });
    expect(separarColor('ROUTER BAC WI-FI TCL MW45').color).toBe('Único');
  });
});

describe('traslados por tiempo real', () => {
  it('Jarabacoa en quiebre recibe de otra Jarabacoa, no de Santiago', () => {
    const s = TIENDAS.map((): [number, number] => [0, 0]);
    s[idx('BCN JARABACOA')] = [6, 0];          // quiebre
    s[idx('BCN JARABACOA PJ')] = [0, 3];       // parado, a 100 m
    s[idx('BCN LA SIRENA')] = [0, 5];          // parado, en Santiago
    const g: Modelo = { id: 'X', nombre: 'X', descontinuado: false, variantes: [{ codigo: '1', nombre: 'X NEGRO', color: 'Negro', hex: '#000', s }] };
    const mv = trasladosModelo(ctx, g);
    expect(mv[0].de).toBe(idx('BCN JARABACOA PJ'));
    expect(mv[0].a).toBe(idx('BCN JARABACOA'));
    expect(mv[0].real).toBe(true);
    expect(mv[0].min).toBeLessThan(10);
  });
  it('tiendas inactivas solo donan', () => {
    const s = TIENDAS.map((): [number, number] => [0, 0]);
    s[idx('BCN NACIONAL')] = [5, 0];                  // inactiva: no recibe aunque "venda"
    s[idx('BCM JUMBO MELLA')] = [4, 0];
    s[idx('BCM MULTICENTRO CHURCHILL')] = [0, 2];     // inactiva con stock: dona
    const g: Modelo = { id: 'Y', nombre: 'Y', descontinuado: false, variantes: [{ codigo: '2', nombre: 'Y', color: 'Único', hex: '#ccc', s }] };
    const mv = trasladosModelo(ctx, g);
    expect(mv.every(m => m.a !== idx('BCN NACIONAL'))).toBe(true);
    expect(mv.some(m => m.de === idx('BCM MULTICENTRO CHURCHILL') && m.a === idx('BCM JUMBO MELLA'))).toBe(true);
  });
  it('la cantidad cambiada a mano reemplaza la sugerida; en 0 sale de la lista de traslados', () => {
    const s = TIENDAS.map((): [number, number] => [0, 0]);
    s[idx('BCN JARABACOA')] = [6, 0];
    s[idx('BCN JARABACOA PJ')] = [0, 3];
    const g: Modelo = { id: 'W', nombre: 'W', descontinuado: false, variantes: [{ codigo: '9', nombre: 'W', color: 'Único', hex: '#ccc', s }] };
    const de = TIENDAS[idx('BCN JARABACOA PJ')].id, a = TIENDAS[idx('BCN JARABACOA')].id;
    const [m] = trasladosModelo(conCantidadesTraslado(ctx, [{ codigo: '9', de, a, cantidad: 3 }]), g);
    expect(m).toMatchObject({ q: 3, sugerido: 2 });
    const cero = conCantidadesTraslado(ctx, [{ codigo: '9', de, a, cantidad: 0 }]);
    expect(trasladosModelo(cero, g)[0].q).toBe(0);
    expect(todosLosTraslados(cero, [g], {}, false)).toHaveLength(0);
  });
});

describe('sugerido y reparto', () => {
  const s1 = TIENDAS.map((t): [number, number] => t.activa && !t.especial && t.zona !== 'Almacén' ? [10, 2] : [0, 0]);
  const s2 = TIENDAS.map((t): [number, number] => t.activa && !t.especial && t.zona !== 'Almacén' ? [3, 1] : [0, 0]);
  const g: Modelo = { id: 'Z', nombre: 'Z', descontinuado: false, variantes: [
    { codigo: 'a', nombre: 'Z NEGRO', color: 'Negro', hex: '#000', s: s1 }, { codigo: 'b', nombre: 'Z AZUL', color: 'Azul', hex: '#00f', s: s2 }] };
  it('el sugerido por color suma el del modelo', () => {
    const sc = sugColores(ctx, g);
    expect(sc.Negro + sc.Azul).toBe(calcModelo(ctx, g).sugerido);
  });
  it('el reparto automático reparte exactamente lo comprado', () => {
    const r = repartoAuto(ctx, g, 'Negro', 25);
    expect(Object.values(r).reduce((a, b) => a + b, 0)).toBe(25);
  });
  it('descontinuado no sugiere compra', () => {
    expect(calcModelo(ctx, { ...g, descontinuado: true }).sugerido).toBe(0);
  });
  it('se vende rápido: «Quiebre» si falta en alguna tienda que lo vende, si no «Reponer»', () => {
    expect(calcModelo(ctx, g).estatus).toBe('Reponer');   // todas tienen algo
    let primera = true;
    const s3 = s1.map(([v, e]): [number, number] => { if (v && primera) { primera = false; return [v, 0]; } return [v, e]; });
    expect(calcModelo(ctx, { ...g, variantes: [{ ...g.variantes[0], s: s3 }] }).estatus).toBe('Quiebre');
  });
});

describe('sustitutos y agrupación manual', () => {
  const mk = (id: string, v: number, e: number, desc = false): Modelo => ({ id, nombre: id, descontinuado: desc,
    variantes: [{ codigo: id, nombre: id, color: 'Único', hex: '#ccc', s: TIENDAS.map((t): [number, number] => t.activa && !t.especial && t.zona !== 'Almacén' ? [v, e] : [0, 0]) }] });
  it('el grupo reparte su necesidad y el descontinuado recibe 0', () => {
    const a = mk('A', 10, 1), b = mk('B', 5, 1), c = mk('C', 3, 0, true);
    const cx = conSustitutos(ctx, [a, b, c], [['A', 'B', 'C']]);
    const sa = calcModelo(cx, a), sb = calcModelo(cx, b), sc = calcModelo(cx, c);
    expect(sa.grupo?.miembros.length).toBe(3);
    expect(sa.sugerido + sb.sugerido + sc.sugerido).toBe(sa.grupo!.necesidad);
    expect(sc.sugerido).toBe(0);
  });
  it('unir a mano mete un código en el grupo de otro modelo', () => {
    const arts = [
      { codigo: '1', nombre: 'TCL 30 5G NEGRO', datos: {} },
      { codigo: '2', nombre: 'TCL 30 5G (T7760) AZUL', datos: {} },
    ];
    expect(agrupar(arts, TIENDAS).length).toBe(2);
    const g = agrupar(arts, TIENDAS, { '2': 'TCL 30 5G' });
    expect(g.length).toBe(1);
    expect(g[0].variantes.map(v => v.color).sort()).toEqual(['Azul', 'Negro']);
    expect(agrupar(arts, TIENDAS, { '2': 'TCL 30 5G', '1': 'TCL 30 5G #1' }).length).toBe(2);
  });
});

const hay = existsSync(new URL('./fixtures/ventas.xlsx', import.meta.url));
describe.skipIf(!hay)('reportes reales del ERP', () => {
  const ven = leerReporte(readFileSync(new URL('./fixtures/ventas.xlsx', import.meta.url)));
  const ex = leerReporte(readFileSync(new URL('./fixtures/existencia-ep.xlsx', import.meta.url)));
  it('separa Equipos propios (EP) de Claro por el nombre', () => {
    const ep = ex.filas.filter(f => perteneceAModulo(f.nombre, 'ep')), claro = ex.filas.filter(f => perteneceAModulo(f.nombre, 'claro'));
    expect(ep.length + claro.length).toBe(ex.filas.length);
    expect(ep.length).toBeGreaterThan(0);
    expect(ep.every(f => /^EP\s/i.test(f.nombre))).toBe(true);
    expect(claro.some(f => /ALCATEL 1041/.test(f.nombre))).toBe(true);
  });
  it('lee la existencia de Equipos propios', () => {
    expect(ex.filas.length).toBe(112);
    expect(ex.filas.reduce((a, f) => a + f.total, 0)).toBe(1715);
    expect(ex.filas.every(f => !/^\d{5,}\s/.test(f.nombre))).toBe(true);
  });
  it('combina con ventas, ignora recargas y reconoce las tiendas', () => {
    const c = combinar(ven, ex, TIENDAS, new Set());
    expect(c.articulos.length).toBe(112);
    expect(c.totales.existencia).toBe(1715);
    expect(c.ignoradasVentas).toBeGreaterThan(200);
    expect(c.desconocidas).toEqual([]);   // ALMACEN SAN LUIS es otro nombre de la tienda San Luis
    const modelos = agrupar(c.articulos.map(a => ({ ...a, datos: c.datos[a.codigo] })), TIENDAS);
    expect(modelos.length).toBeLessThan(112);
    expect(modelos.some(m => m.variantes.length > 1)).toBe(true);
  });
});

describe('existencia sin módulo en el nombre (ExportXls tal como sale del ERP)', () => {
  const libro = (filas: unknown[][]) => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(filas), 'Sheet'); return new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer); };
  const cab = [['Marca', 'Proveedor', null, null, 'Estado'], [], ['Cantidad', null, null, null, null, null, null, null, 'Entidad'], ['Mod.', null, null, 'Modelo', null, null, null, null, 'BCM AILA', 'Total']];
  it('se leen todos sus artículos, empiecen o no con «EP» (la existencia ya viene filtrada del ERP)', () => {
    const r = leerReporte(libro([...cab, ['8119', null, null, 'EP SAMSUNG A37 5G 256GB/8RAM', null, null, null, null, 1, 1], ['7008360', null, null, '7008360 TELEFONO FIJO LOGIC FIXO 100', null, null, null, null, 2, 2], ['Total', null, null, null, null, null, null, null, 3, 3]]));
    expect(r.filas.map(f => f.codigo)).toEqual(['8119', '7008360']);
  });
});

describe('descontinuados y parados', () => {
  it('descontinuado: lo que pasa de 30 días va a quien lo vende y lo que no se vende, al almacén', () => {
    const s = TIENDAS.map((): [number, number] => [0, 0]);
    s[idx('BCN JARABACOA')] = [8, 0];            // lo vende y no tiene
    s[idx('BCN JARABACOA PJ')] = [0, 6];         // parado
    s[idx('BCN LA SIRENA')] = [0, 4];            // parado lejos
    const g: Modelo = { id: 'D', nombre: 'D', descontinuado: true, variantes: [{ codigo: '7', nombre: 'D', color: 'Único', hex: '#ccc', s }] };
    const mv = trasladosModelo(ctx, g);
    const aJarabacoa = mv.filter(m => m.a === idx('BCN JARABACOA')).reduce((a, m) => a + m.q, 0);
    expect(aJarabacoa).toBe(Math.ceil(8 * 30 / ctx.dias));
    expect(mv.find(m => m.a === idx('BCN JARABACOA'))!.de).toBe(idx('BCN JARABACOA PJ'));
    const al = TIENDAS.findIndex(t => t.zona === 'Almacén');
    expect(mv.filter(m => m.a === al).reduce((a, m) => a + m.q, 0)).toBe(6 + 4 - aJarabacoa);
    expect(mv.every(m => m.motivo === 'descontinuado')).toBe(true);
  });
  it('el sugerido de compra no cuenta como compra: sus traslados siguen en «Mover» hasta que lo pones en el pedido', () => {
    const s = TIENDAS.map((): [number, number] => [20, 0]);
    s[idx('BCN GURABO')] = [2, 30];              // le sobra: de aquí sale el traslado
    const g: Modelo = { id: 'S', nombre: 'S', descontinuado: false, variantes: [{ codigo: '9', nombre: 'S', color: 'Único', hex: '#ccc', s }] };
    expect(calcModelo(ctx, g).sugerido).toBeGreaterThan(0);
    expect(necesitaTraslado(ctx, g, {})).toBe(true);
    expect(necesitaTraslado(ctx, g, { '9': { cantidad: 10 } })).toBe(false);
    // Claro: con todo disponible no hace falta mover; si tiene menos (o nada), vuelve a salir
    expect(necesitaTraslado(ctx, g, { '9': { cantidad: 10, disponible: 10 } })).toBe(false);
    expect(necesitaTraslado(ctx, g, { '9': { cantidad: 10, disponible: 6 } })).toBe(true);
    expect(necesitaTraslado(ctx, g, { '9': { cantidad: 10, disponible: 0 } })).toBe(true);
    // lo que sobra de un color no tapa lo que falta de otro
    const g2: Modelo = { ...g, variantes: [g.variantes[0], { ...g.variantes[0], codigo: '10', color: 'Azul' }] };
    expect(necesitaTraslado(ctx, g2, { '9': { cantidad: 10, disponible: 4 }, '10': { cantidad: 5, disponible: 500 } })).toBe(true);
    expect(todosLosTraslados(ctx, [g], {}, true).length).toBe(todosLosTraslados(ctx, [g], {}, false).length);
  });

  it('parado sin destino: aparece en la lista y, si se decide moverlo, se vuelve traslado', () => {
    const s = TIENDAS.map((): [number, number] => [0, 0]);
    s[idx('BCN LA SIRENA')] = [0, 3];            // parado, nadie lo necesita
    s[idx('BCN GURABO')] = [5, 9];               // lo vende y tiene de sobra
    const g: Modelo = { id: 'P', nombre: 'P', descontinuado: false, variantes: [{ codigo: '8', nombre: 'P', color: 'Único', hex: '#ccc', s }] };
    const [p] = paradosSinDestino(ctx, g);
    expect(p).toMatchObject({ i: idx('BCN LA SIRENA'), resto: 3, mejor: idx('BCN GURABO'), decision: null });
    const c2 = conDecisionesParado(ctx, [{ codigo: '8', tienda: TIENDAS[idx('BCN LA SIRENA')].id, accion: 'mover', destino: TIENDAS[idx('BCN GURABO')].id }]);
    const mv = trasladosModelo(c2, g);
    expect(mv).toHaveLength(1);
    expect(mv[0]).toMatchObject({ de: idx('BCN LA SIRENA'), a: idx('BCN GURABO'), q: 3, motivo: 'parado (elegido)' });
    // lo decidido a mano sale aunque el modelo se vaya a comprar o el viaje pase del límite
    const compra = { '8': { cantidad: 10 } };
    expect(todosLosTraslados(c2, [g], compra, true)[0].moves).toHaveLength(1);
    expect(todosLosTraslados(c2, [g], {}, false, 0)[0].moves).toHaveLength(1);
    const c3 = conDecisionesParado(ctx, [{ codigo: '8', tienda: TIENDAS[idx('BCN LA SIRENA')].id, accion: 'dejar', destino: null }]);
    expect(trasladosModelo(c3, g)).toHaveLength(0);
    expect(paradosSinDestino(c3, g)[0].decision?.accion).toBe('dejar');
  });
});

describe('precios de suplidores', () => {
  it('lee números con comas o puntos', () => {
    expect(numeroPrecio('RD$ 7,100.00')).toBe(7100);
    expect(numeroPrecio('RD$7.100,50')).toBe(7100.5);
    expect(numeroPrecio('DOP 9300')).toBe(9300);
    expect(numeroPrecio('$ 6.800')).toBe(6800);
    expect(numeroPrecio('4')).toBeNull();
  });
  it('lee JSON-LD, tarjetas de WooCommerce y texto suelto', () => {
    const ld = `<script type="application/ld+json">{"@context":"https://schema.org","@type":"ItemList","itemListElement":[{"@type":"ListItem","item":{"@type":"Product","name":"Samsung Galaxy A17 5G 128GB","offers":{"@type":"Offer","price":"9300.00","priceCurrency":"DOP"}}}]}</script>`;
    expect(extraerPrecios(ld)).toEqual([{ nombre: 'Samsung Galaxy A17 5G 128GB', precio: 9300 }]);
    const woo = `<ul><li class="product type-product"><h2 class="woocommerce-loop-product__title">Motorola Moto G06 4G 128GB</h2><span class="price"><del><span class="woocommerce-Price-amount amount"><bdi>RD$7,500.00</bdi></span></del> <ins><span class="woocommerce-Price-amount amount"><bdi>RD$6,800.00</bdi></span></ins></span></li>
      <li class="product"><h2 class="woocommerce-loop-product__title">TCL K70 128GB</h2><span class="price"><span class="woocommerce-Price-amount amount"><bdi>RD$5,650.00</bdi></span></span></li></ul>`;
    expect(extraerPrecios(woo)).toEqual([{ nombre: 'Motorola Moto G06 4G 128GB', precio: 6800 }, { nombre: 'TCL K70 128GB', precio: 5650 }]);
    const txt = `<table><tr><td>Redmi A7 Pro 4/128</td><td>RD$ 7,450</td></tr><tr><td>Total</td><td>RD$ 99,000</td></tr></table>`;
    expect(extraerPrecios(txt)).toEqual([{ nombre: 'Redmi A7 Pro 4/128', precio: 7450 }]);
    // página ya armada por JavaScript: el título no se mezcla y la raya final se quita
    expect(extraerPrecios('<html><head><title>Catálogo</title></head><body><div id="app"><ul><li>Moto G06 128GB — RD$ 6,800</li><li>Coolpad 30i — RD$ 6,150</li></ul></div></body></html>'))
      .toEqual([{ nombre: 'Moto G06 128GB', precio: 6800 }, { nombre: 'Coolpad 30i', precio: 6150 }]);
  });
  it('lee enlaces de datos (JSON) y reconoce páginas hechas con JavaScript', () => {
    const json = { ok: true, data: { categorias: ['Celulares'], productos: [
      { id: 1, descripcion: 'SAMSUNG A17 5G 128GB', precioPublico: '9,300.00', costo: 8000 },
      { id: 2, descripcion: 'TCL K70 128GB', precioPublico: 5650 },
      { id: 3, descripcion: 'Sin precio', precioPublico: null },
    ] } };
    expect(extraerPreciosJson(json)).toEqual([{ nombre: 'SAMSUNG A17 5G 128GB', precio: 9300 }, { nombre: 'TCL K70 128GB', precio: 5650 }]);
    expect(extraerPreciosJson([{ nombre: 'Moto G06', precio: 6800 }])).toEqual([{ nombre: 'Moto G06', precio: 6800 }]);
    expect(esPaginaJs('<html><head><script type="module" src="/a.js"></script></head><body><div id="root"></div></body></html>')).toBe(true);
    expect(esPaginaJs('<html><body><h1>Precios</h1><p>' + 'x'.repeat(300) + '</p></body></html>')).toBe(false);
  });
  it('sugiere el modelo correcto y respeta GB y 4G/5G', () => {
    const ms = [{ id: 'a', nombre: 'SAMSUNG A17 5G 128GB' }, { id: 'b', nombre: 'SAMSUNG A17 5G 256GB' }, { id: 'c', nombre: 'XIA RM A7 PRO LTE 128' }, { id: 'd', nombre: 'MOTOROLA G06 4G 128GB' }];
    expect(sugerirModelos('Samsung Galaxy A17 5G 128GB Black', ms)[0].id).toBe('a');
    expect(sugerirModelos('Xiaomi Redmi A7 Pro 4GB/128GB Azul', ms)[0].id).toBe('c');
    expect(sugerirModelos('Moto G06 128GB Verde', ms)[0].id).toBe('d');
    const r = sugerirModelos('Samsung Galaxy A17 5G 128GB', [{ id: 'x', nombre: 'SAMSUNG A17 128GB/4RAM' }]);
    expect(r[0].puntaje).toBeGreaterThan(0.5);
    expect(r[0].puntaje).toBeLessThanOrEqual(1);
    // la red cuenta: un 5G no se une solo a un 4G
    expect(coincidenciaSegura(crearComparador([{ id: 'x', nombre: 'SAMSUNG A17 128GB/4RAM 4G' }])('Samsung Galaxy A17 5G 128GB'))).toBe(false);
    expect(coincidenciaSegura(crearComparador([{ id: 'x', nombre: 'SAMSUNG A17 128GB/4RAM 4G' }])('Samsung Galaxy A17 4G 128GB'))).toBe(true);
  });
});

describe('lista de precios del ERP', () => {
  it('toma nombre (articulo_descrip) y precio (importe), separa por módulo y agrupa colores', () => {
    const hoja = XLSX.utils.json_to_sheet([
      { articulo_descrip: 'EP SAMSUNG A17 128GB/4RAM NEGRO', importe: 10995, articulo_cod: '1', articulo_tipo: 'EQUIPO', articuloMarca__artm_descrip: 'SAMSUNG', atributoGr4__atr_descrip: 'CELULAR', atributoGr5__atr_descrip: '4G' },
      { articulo_descrip: 'EP SAMSUNG A17 128GB/4RAM AZUL', importe: 10995, articulo_cod: '2', articulo_tipo: 'EQUIPO' },
      { articulo_descrip: 'CARGADOR TIPO C 25W', importe: 650, articulo_cod: '3', articulo_tipo: 'ACCESORIOS NO SERIADOS' },
      { articulo_descrip: 'EP SIN PRECIO', importe: 0, articulo_cod: '4', articulo_tipo: 'EQUIPO' },
      { articulo_descrip: 'SIM PREPAGO', importe: 100, articulo_cod: '5', articulo_tipo: 'SIM' },
    ]);
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, hoja, 'Sheet1');
    const r = leerListaErp(new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' })));
    expect(r.sinPrecio).toBe(1);
    expect(r.articulos.map(a => [a.modulo, a.codigo])).toEqual([['ep', '1'], ['ep', '2'], ['acc', '3']]);
    expect(r.costos).toEqual([]);   // este archivo no trae la columna «costo»
    expect(r.articulos[0]).toMatchObject({ base: r.articulos[1].base, importe: 10995, marca: 'SAMSUNG', tipo: 'CELULAR', red: '4G' });
    const comp = crearComparador([{ id: 'a', nombre: r.articulos[0].base }, { id: 'b', nombre: 'SAMSUNG A17 256GB/8RAM' }]);
    expect(coincidenciaSegura(comp('Samsung Galaxy A17 128GB'))).toBe(true);
    expect(comp('Samsung Galaxy A17 128GB')[0].id).toBe('a');
    expect(coincidenciaSegura(comp('iPhone 16'))).toBe(false);
  });
});

describe('Claro: costo de la lista del ERP y sugerido sin traslados', () => {
  it('toma el costo y su fecha de los equipos de Claro aunque el importe venga en 0 o 100', () => {
    const hoja = XLSX.utils.json_to_sheet([
      { articulo_descrip: 'ALCATEL 1041 LTE GRIS', importe: 0, costo: 1226.694, fecha_costo: '17/12/2026', articulo_cod: '7013378', articulo_tipo: 'EQUIPO' },
      { articulo_descrip: 'XIAOMI REDM A7 LTE 64 NEGRO', importe: 100, costo: 7265.25, fecha_costo: '16/12/2026', articulo_cod: '7014338', articulo_tipo: 'EQUIPO' },
      { articulo_descrip: 'MOTOROLA VIEJO', importe: 0, costo: 0, articulo_cod: '7000001', articulo_tipo: 'EQUIPO' },
      { articulo_descrip: 'EP SAMSUNG A17 NEGRO', importe: 10995, costo: 8000, articulo_cod: '1', articulo_tipo: 'EQUIPO' },
    ]);
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, hoja, 'Sheet1');
    const r = leerListaErp(new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' })));
    expect(r.costos).toEqual([{ modulo: 'claro', codigo: '7013378', costo: 1226.69, fecha: '17/12/2026' }, { modulo: 'claro', codigo: '7014338', costo: 7265.25, fecha: '16/12/2026' }, { modulo: 'ep', codigo: '1', costo: 8000, fecha: '' }]);
    expect(r.articulos.filter(a => a.modulo === 'claro').map(a => a.codigo)).toEqual(['7014338']);   // la comparación de Precios sigue con el importe
  });

  it('el sugerido cuenta lo que le falta a cada tienda: lo que sobra en otra no se mueve', () => {
    const s = TIENDAS.map((): [number, number] => [0, 0]);
    s[idx('BCN GURABO')] = [23, 0];       // vende y no tiene: le faltan 23 × 30 ÷ 115 = 6
    s[idx('BCN LA SIRENA')] = [0, 50];    // le sobra, pero no se cuenta
    const g: Modelo = { id: 'C', nombre: 'C', descontinuado: false, variantes: [{ codigo: '7', nombre: 'C', color: 'Único', hex: '#ccc', s }] };
    expect(calcModelo(ctx, g).sugerido).toBe(0);                              // contando traslados: el stock alcanza
    expect(calcModelo({ ...ctx, sinTraslados: true }, g).sugerido).toBe(6);   // solo compras
    expect(sugColores({ ...ctx, sinTraslados: true }, g)).toEqual({ Único: 6 });
  });
});

describe('catálogos de accesorios: unir por código', async () => {
  const { claveCodigo, codigosDeArticulo, crearBuscadorCodigos, familiaCodigo } = await import('../src/codigos.ts');
  const { compararConAnterior } = await import('../src/lista-foto.ts');
  it('el mismo código aunque cambien los ceros, los guiones o la letra del color', () => {
    expect(claveCodigo('UNKADA0009')).toBe(claveCodigo('UNKADA00009'));
    expect(claveCodigo('CAB250N')).toBe(claveCodigo('cab-250'));
    expect(claveCodigo('UNKCAB00016')).not.toBe(claveCodigo('UNKCAB00160'));
    for (const x of ['7014338', 'CABLE', '', null, '128GB']) expect(claveCodigo(x)).toBeNull();
    expect(familiaCodigo('UNKCAB00152')).toBe('UNK'); expect(familiaCodigo('PJ033')).toBe('PJ');
  });
  it('busca el código del artículo o el que dice su descripción', () => {
    expect(codigosDeArticulo('5512', 'CARGADOR 1HORA TIPO C 20W - GAR152')).toEqual(['GAR152']);
    const b = crearBuscadorCodigos([
      { codigo: '5512', descripcion: 'CARGADOR 1HORA TIPO C 20W - GAR152', base: 'CARGADOR 1HORA' },
      { codigo: 'UNKADA00009', descripcion: 'ADAPTADOR UNYKO (REEMPLAZA UNKCAB00152)', base: 'ADAPTADOR' },
      { codigo: 'UNKCAB00152', descripcion: 'CABLE UNYKO 3M', base: 'CABLE 3M' }]);
    expect(b('GAR152')).toBe('CARGADOR 1HORA'); expect(b('UNKADA0009')).toBe('ADAPTADOR');
    expect(b('UNKCAB00152')).toBe('CABLE 3M');   // el código propio manda sobre el que sale en otra descripción
    expect(b('GAR15')).toBeNull(); expect(b('')).toBeNull();
  });
  it('compara con la lista anterior por código aunque el nombre venga escrito distinto', () => {
    const r = compararConAnterior([{ marca: '', modelo: 'CABLE TYPE-C 1M', codigo: 'UNKCAB00169', precio: 100 }, { marca: '', modelo: 'CABLE TYPE-C 1M', codigo: 'UNKCAB00170', precio: 110 }],
      [{ marca: '', modelo: 'CABLE TYPE C 1 M', codigo: 'UNKCAB00169', precio: 90 }, { marca: '', modelo: 'OTRO', codigo: 'UNKCAB00171', precio: 50 }]);
    expect(r.filas.map(f => [f.antes, f.nuevo])).toEqual([[90, false], [null, true]]);
    expect(r.quitados.map(q => q.codigo)).toEqual(['UNKCAB00171']);
  });
  it('la lista del ERP trae el costo de los accesorios, aunque no tengan precio de venta', () => {
    const hoja = XLSX.utils.json_to_sheet([
      { articulo_descrip: 'CARGADOR 1HORA - GAR152', importe: 495, costo: 101.6949, articulo_cod: '5512', articulo_tipo: 'ACCESORIOS NO SERIADOS' },
      { articulo_descrip: 'FUENTE USB GO', importe: 0, costo: 101.69, articulo_cod: 'UNKFUE00126', articulo_tipo: 'ACCESORIOS NO SERIADOS' },
      { articulo_descrip: 'SIN NADA', importe: 0, costo: 0, articulo_cod: '9', articulo_tipo: 'ACCESORIOS NO SERIADOS' },
      { articulo_descrip: 'EP SAMSUNG A17 NEGRO', importe: 10995, costo: 8000, articulo_cod: '1', articulo_tipo: 'EQUIPO' }]);
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, hoja, 'Sheet1');
    const r = leerListaErp(new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' })));
    expect(r.costos.map(c => [c.modulo, c.codigo, c.costo])).toEqual([['acc', '5512', 101.69], ['acc', 'UNKFUE00126', 101.69], ['ep', '1', 8000]]);   // el de EP es para el Excel de compra
    expect(r.articulos.map(a => [a.modulo, a.codigo, a.importe])).toEqual([['acc', '5512', 495], ['acc', 'UNKFUE00126', 0], ['ep', '1', 10995]]);
  });
});

describe('listas de precios por foto', async () => {
  const { claveFila, nombreParaComparar, compararConAnterior, conItbis } = await import('../src/lista-foto.ts');
  it('la clave no depende de mayúsculas, espacios ni tildes', () => {
    expect(claveFila('A16 128GB / 4GB')).toBe(claveFila('a16 128gb/4gb'));
    expect(claveFila('Móvil Ñ 5G')).toBe('movilnn5g'.replace('nn', 'n'));
  });
  it('pone la marca delante solo si el modelo no la trae y es una sola marca', () => {
    expect(nombreParaComparar('SAMSUNG', 'A16 128GB/4GB')).toBe('SAMSUNG A16 128GB/4GB');
    expect(nombreParaComparar('XIAOMI', 'Xiaomi Redmi 14C')).toBe('Xiaomi Redmi 14C');
    expect(nombreParaComparar('TECNO · INFINIX · ITEL', 'Hot 40i')).toBe('Hot 40i');
  });
  it('compara con la lista anterior: sube, baja, nuevo y ya no está', () => {
    const r = compararConAnterior(
      [{ marca: 'S', modelo: 'A16 128GB/4GB', precio: 9350 }, { marca: 'S', modelo: 'A26', precio: 12400 }],
      [{ marca: 'S', modelo: 'a16 128gb / 4gb', precio: 9100 }, { marca: 'S', modelo: 'A15', precio: 8400 }]);
    expect(r.filas[0]).toMatchObject({ antes: 9100, nuevo: false });
    expect(r.filas[1]).toMatchObject({ antes: null, nuevo: true });
    expect(r.quitados.map(q => q.modelo)).toEqual(['A15']);
    expect(conItbis(1000, false)).toBe(1180);
  });
});

describe('la RAM desempata cuando los dos nombres la dicen', async () => {
  const { crearComparador, coincidenciaSegura, ramDe } = await import('../src/precios.ts');
  it('lee la RAM de varias formas', () => {
    expect(ramDe('SAMSUNG A16 128GB/6RAM')).toBe(6);
    expect(ramDe('A16 128GB / 4GB')).toBe(4);
    expect(ramDe('MOTOROLA G24 256GB+4RAM')).toBe(4);
    expect(ramDe('INFINIX HOT 40I 256+8GB')).toBe(null);   // el «+» puede ser RAM virtual
    expect(ramDe('Samsung A17 128GB')).toBe(null);
  });
  it('A16 128GB/4GB va al de 4 de RAM', () => {
    const comp = crearComparador([{ id: '6', nombre: 'SAMSUNG A16 128GB/6RAM' }, { id: '4', nombre: 'SAMSUNG A16 128GB/4RAM' }]);
    const r = comp('SAMSUNG A16 128GB / 4GB');
    expect(r[0].id).toBe('4');
    expect(coincidenciaSegura(r)).toBe(true);
    expect(comp('SAMSUNG A16 128GB')[0].puntaje).toBe(comp('SAMSUNG A16 128GB')[1].puntaje);   // sin RAM: no se adivina
  });
});

describe('comparar nombres: arreglos', async () => {
  const { crearComparador, coincidenciaSegura } = await import('../src/precios.ts');
  const comp = crearComparador(['REDMI NOTE 14 256GB/8 RAM 4G', 'REDMI NOTE 14 256GB/8GB 4G', 'REDMI NOTE 14 PRO 256GB/8 RAM 4G', 'REDMI NOTE 14 PRO+ 5G 256GB/8 RAM 5G', 'MOTOROLA G04S 128GB/4GB SATINADO 4G'].map(n => ({ id: n, nombre: n })));
  it('lo que va después de la memoria no se pega al número («128GB/4GB SATINADO»)', () => {
    expect(coincidenciaSegura(comp('MOTOROLA Moto G04s 128GB / 4GB'))).toBe(true);
  });
  it('Pro y Pro+ son otro modelo', () => {
    const r = comp('Redmi Note 14 Pro 256GB / 8GB');
    expect(r[0].id).toBe('REDMI NOTE 14 PRO 256GB/8 RAM 4G');
    expect(coincidenciaSegura(r)).toBe(true);
  });
  it('el mismo equipo con dos nombres en el ERP cuenta como uno', () => {
    const r = comp('XIAOMI Redmi Note 14 256GB / 8GB');
    expect(r[0].id).toBe('REDMI NOTE 14 256GB/8 RAM 4G');
    expect(coincidenciaSegura(r)).toBe(true);
  });
});

describe('la memoria de «Por revisar» reconoce el mismo producto escrito distinto', async () => {
  const { huellaNombre } = await import('../src/precios.ts');
  it('misma huella aunque cambien espacios, mayúsculas, orden o «TPA»', () => {
    expect(huellaNombre('ITEL A100C 8 / 64GB')).toBe(huellaNombre('Itel A100C 8/64GB'));
    expect(huellaNombre('SAMSUNG A16 4 / 128GB TPA')).toBe(huellaNombre('Samsung A16 4/128GB'));
  });
  it('otra memoria u otra RAM es otro producto', () => {
    expect(huellaNombre('Samsung A16 4/128GB')).not.toBe(huellaNombre('Samsung A16 6/128GB'));
    expect(huellaNombre('Samsung A16 4/128GB')).not.toBe(huellaNombre('Samsung A16 4/256GB'));
  });
});

describe('ruta de traslados', () => {
  const E = (de: string, a: string) => ({ de: idx(de), a: idx(a) });
  const encargos = [E('BCN LA SIRENA', 'BCN JARABACOA'), E('BCN GURABO', 'BCN SIRENA MOCA'), E('BCN SIRENA SADHALA', 'BCN NACIONAL'),
    E('BCN JUMBO MOCA', 'BCN SAN LUIS'), E('BCN NACIONAL', 'BCN JUMBO MOCA')];
  it('recoge antes de dejar y gana a ir de uno en uno', () => {
    const p = planearRuta(encargos, ctx.ruta, { inicio: idx('ALMACEN PRINCIPAL'), volver: true });
    expect(p.exacta).toBe(true);
    encargos.forEach((_, k) => {
      const r = p.paradas.findIndex(x => x.recoge.includes(k)), d = p.paradas.findIndex(x => x.deja.includes(k));
      expect(r).toBeGreaterThanOrEqual(0); expect(d).toBeGreaterThan(r);
    });
    expect(p.paradas.map(x => TIENDAS[x.tienda].corto)).toEqual(['Gurabo', 'Sirena Sadhala', 'Nacional', 'La Sirena', 'Jarabacoa', 'Jumbo Moca', 'Sirena Moca', 'San Luis']);
    expect(Math.round(p.min)).toBe(139);
    expect(p.unoPorUno.min).toBeGreaterThan(p.min + 100);
  });
  it('ida y vuelta entre dos tiendas: vuelve a pasar por la primera', () => {
    const p = planearRuta([E('BCN GURABO', 'BCN SAN LUIS'), E('BCN SAN LUIS', 'BCN GURABO')], ctx.ruta, { inicio: null, volver: false });
    const n = p.paradas.map(x => TIENDAS[x.tienda].corto);
    expect(n).toHaveLength(3); expect(n[0]).toBe(n[2]);
    expect(p.paradas[1].deja).toHaveLength(1); expect(p.paradas[1].recoge).toHaveLength(1);   // en la del medio deja y recoge
  });
  it('con muchas tiendas usa el cálculo aproximado y sigue respetando el orden', () => {
    const norte = TIENDAS.map((t, i) => ({ t, i })).filter(x => x.t.zona !== 'Metro' && !x.t.especial && x.t.lat != null).map(x => x.i);
    const muchos = norte.map((de, k) => ({ de, a: norte[(k + 3) % norte.length] }));
    const p = planearRuta(muchos, ctx.ruta, { inicio: idx('ALMACEN PRINCIPAL'), volver: true });
    expect(p.exacta).toBe(false);
    muchos.forEach((_, k) => expect(p.paradas.findIndex(x => x.deja.includes(k))).toBeGreaterThan(p.paradas.findIndex(x => x.recoge.includes(k))));
  });
  it('pasa por la parada extra aunque no se mueva nada', () => {
    const p = planearRuta([E('BCN GURABO', 'BCN SAN LUIS')], ctx.ruta, { inicio: idx('ALMACEN PRINCIPAL'), volver: true, extras: [idx('BCN JUMBO MOCA')] });
    const extra = p.paradas.find(x => x.tienda === idx('BCN JUMBO MOCA'));
    expect(extra?.extra).toBe(true); expect(extra?.recoge).toEqual([]); expect(extra?.deja).toEqual([]);
  });
  it('lo que queda de camino casi no suma minutos', () => {
    const p = planearRuta(encargos, ctx.ruta, { inicio: idx('ALMACEN PRINCIPAL'), volver: true });
    expect(minutosDeMas(p, E('BCN SIRENA MOCA', 'BCN JUMBO MOCA'), ctx.ruta, true)).toBeLessThan(6);
    expect(minutosDeMas(p, E('BCN GURABO', 'BCM AILA'), ctx.ruta, true)).toBeGreaterThan(60);
  });
});

describe('fmtMin', () => {
  it('redondea antes de separar horas y minutos (nunca «1 h 60 min»)', () => {
    expect(fmtMin(119.6)).toBe('2 h 00 min');
    expect(fmtMin(59.7)).toBe('1 h 00 min');
    expect(fmtMin(83)).toBe('1 h 23 min');
    expect(fmtMin(0.4)).toBe('< 1 min');
  });
});

describe('ruta de Luis', () => {
  it('reconoce lo de Jackson por su id', async () => {
    const { claveDeIdJackson, claveLuis } = await import('../src/luis.ts');
    expect(claveDeIdJackson('j:EP002:Tienda A:tienda b')).toBe(claveLuis('EP002', 'TIENDA A', 'TIENDA B'));
    expect(claveDeIdJackson(15)).toBeNull();
    expect(claveDeIdJackson('r:EP002:A:B')).toBeNull();
  });
});

describe('devolver a Claro', () => {
  it('va a la oficina de Claro más cercana', async () => {
    const { oficinaMasCercana, OFICINAS_CLARO } = await import('../src/luis.ts');
    const { crearFnRuta } = await import('../src/calculo.ts');
    const base = { alias: [], activa: true, especial: false };
    const tiendas = [
      { ...base, id: 1, erp: 'BCN GURABO', corto: 'Gurabo', zona: 'Norte' as const, ciudad: 'Santiago', lat: 19.4745, lng: -70.6766 },
      { ...base, id: 2, erp: 'BCM JUMBO MELLA', corto: 'Jumbo Mella', zona: 'Metro' as const, ciudad: 'Santo Domingo', lat: 18.5167, lng: -69.8544 },
      ...OFICINAS_CLARO.map((o, k) => ({ ...base, ...o, id: 10 + k, especial: true })),
    ];
    const ctx = { tiendas, dias: 30, cob: 15, ruta: crearFnRuta(tiendas, []) } as unknown as Parameters<typeof oficinaMasCercana>[0];
    expect(tiendas[oficinaMasCercana(ctx, 0)].erp).toBe('OFICINA CLARO SANTIAGO');
    expect(tiendas[oficinaMasCercana(ctx, 1)].erp).toBe('OFICINA CLARO SANTO DOMINGO');
  });
});

describe('ruta por zonas', () => {
  it('lo que va de Santo Domingo a Santiago (y al revés) va en «Entre zonas»; lo de una misma zona, en su ruta', async () => {
    const { zonaDeEncargo } = await import('../src/ruta.ts');
    const base = { alias: [], activa: true, especial: false, lat: null, lng: null };
    const T = [
      { ...base, id: 1, erp: 'BCN GURABO', corto: 'Gurabo', zona: 'Norte' as const, ciudad: 'Santiago' },
      { ...base, id: 2, erp: 'BCN SAN LUIS', corto: 'San Luis', zona: 'Norte' as const, ciudad: 'Santiago' },
      { ...base, id: 3, erp: 'BCM JUMBO MELLA', corto: 'Jumbo Mella', zona: 'Metro' as const, ciudad: 'Santo Domingo' },
      { ...base, id: 4, erp: 'BCM SAMBIL', corto: 'Sambil', zona: 'Metro' as const, ciudad: 'Santo Domingo' },
      { ...base, id: 5, erp: 'ALMACEN PRINCIPAL', corto: 'Almacén', zona: 'Almacén' as const, ciudad: 'Santiago' },
    ] as unknown as Tienda[];
    expect(zonaDeEncargo(T, { de: 2, a: 0 })).toBe('Entre');   // Santo Domingo → Santiago
    expect(zonaDeEncargo(T, { de: 0, a: 2 })).toBe('Entre');   // Santiago → Santo Domingo
    expect(zonaDeEncargo(T, { de: 4, a: 3 })).toBe('Entre');   // almacén → Santo Domingo
    expect(zonaDeEncargo(T, { de: 0, a: 1 })).toBe('Norte');
    expect(zonaDeEncargo(T, { de: 4, a: 1 })).toBe('Norte');   // almacén → Santiago
    expect(zonaDeEncargo(T, { de: 2, a: 3 })).toBe('Metro');
  });
});
