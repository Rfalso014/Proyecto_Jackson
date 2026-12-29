/* El Excel de la compra, con la forma del «Cuadro comparativo» de Jackson: un renglón por modelo con precio de venta, de compra,
   margen, ventas, existencia, lo que se pide y el precio del suplidor elegido, en amarillo (los que no se eligieron no salen).
   Debajo, el resumen de a quién se le compra cada cosa. */
import { calcModelo } from './calculo.ts';
import { titulo } from './colores.ts';
import { comparacionDeModelo, type DatosPrecios } from './comparativa.ts';
import { col, type Celda, type Estilo, type HojaExcel } from './excel-estilo.ts';
import { indiceCodigos } from './enlaces.ts';
import { ALMACENES_CLARO, claveSuplidor, suplidoresDe } from './pedido-ui.ts';
import type { Analisis, Contexto, Modelo, Pedido } from './tipos.ts';

/** Lo que se sabe de un modelo: venta con ITBIS y compra sin ITBIS (null = la lista no lo trae). */
export interface PreciosCuadro { codigo: string; venta: number | null; costo: number | null; suplidores: { fuente: string; precio: number }[] }

const ROJO = 'FF0000', BLANCO = 'FFFFFF', NEGRO = '000000', AMARILLO = 'FFFF00', CREMA = 'FFF2CC', AZUL = '2E75B6', GRIS = '808080';
/** Los suplidores de siempre en Equipos propios, en su orden, con su color y su nota (lo que hay que sumarle a su precio). Solo salen aquellos a los que se les compra. */
const COLUMNAS_EP: [string, string, string, string?][] = [['YDC TECHNOLOGY', ROJO, BLANCO, '10%'], ['YO SMART', AZUL, BLANCO, 'completo'], ['LIBAtech', AZUL, BLANCO, '9%'], ['Slumg+imp', 'FFC000', NEGRO, 'mas impuesto'],
  ['BRITO', '92D050', NEGRO, 'completo'], ['otux one', 'FFD966', NEGRO, 'completo'], ['BTS', ROJO, NEGRO, 'completo'], ['YATSAQ', '9999FF', NEGRO], ['GRUPO MARROS', '00B0F0', NEGRO], ['Smartworld', '0070C0', BLANCO, 'completo']];
const COLORES_ACC: [string, string][] = [[ROJO, NEGRO], ['FFC000', NEGRO], ['9999FF', NEGRO], ['00B0F0', NEGRO], ['92D050', NEGRO]];

/** «07/12/2026» o «2026-12-07» → «2026-12-07», para saber cuál es más nueva. */
const ordenFecha = (f: string | null | undefined) => { const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(f ?? ''); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : f ?? ''; };
/** De los colores de un modelo manda el que se compró más reciente: su código, su costo y su precio de venta.
 *  «costos»: van aparte porque la lista de precios no trae los artículos que el ERP tiene con costo y sin precio de venta. */
export function preciosParaCuadro(datos: DatosPrecios, g: Modelo, costos: Map<string, { costo: number; fecha: string | null }>): PreciosCuadro {
  const minimo = datos.modulo === 'claro' ? 100 : 0;   // en Claro el «importe» viene en 0 o 100: no es un precio
  const venta = new Map(datos.erp.filter(a => a.importe > minimo).map(a => [a.codigo, a.importe]));
  const colores = g.variantes.map(v => {   // en los accesorios enlazados manda el principal; si no trae el dato, el de otro código
    const cods = [v.codigo, ...(v.partes ?? []).map(x => x.codigo)], c = cods.map(x => costos.get(x)).find(Boolean);
    return { codigo: v.codigo, venta: cods.map(x => venta.get(x)).find(Boolean) ?? null, costo: c?.costo ?? null, fecha: ordenFecha(c?.fecha) };
  }).sort((a, b) => Number(b.costo != null) - Number(a.costo != null) || b.fecha.localeCompare(a.fecha) || a.codigo.localeCompare(b.codigo, 'es', { numeric: true }));
  return { codigo: colores[0].codigo, costo: colores[0].costo, venta: colores.find(x => x.venta != null)?.venta ?? null,
    suplidores: comparacionDeModelo(datos, g).precios.map(p => ({ fuente: p.fuente.nombre, precio: p.item.precio })) };
}

const corta = (f: string | null) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(f ?? ''); return m ? `${+m[3]}/${+m[2]}/${m[1].slice(2)}` : ''; };
/** Ancho de columna para que quepa el texto más largo. */
const largo = (t: string[], min: number, max: number) => Math.min(max, Math.max(min, ...t.map(x => x.length * 1.12 + 2)));
const r2 = (n: number) => Math.round(n * 100) / 100;
const PESOS = '_("$"* #,##0.00_);_("$"* \\(#,##0.00\\);_("$"* "-"??_);_(@_)';

export function hojaCuadro(an: Analisis, ctx: Contexto, p: Pedido, precios: (g: Modelo) => PreciosCuadro): HojaExcel {
  const claro = p.modulo === 'claro', indice = indiceCodigos(an.modelos);
  interface Renglon { g: Modelo; n: number; de: Map<string, number>; colores: [string, number, string][] }
  const porModelo = new Map<string, Renglon>();
  const faltan: string[] = [];   // pedidos viejos: artículos que ya no vienen en los reportes
  for (const l of p.lineas) {
    if (l.cantidad <= 0) continue;
    const y = indice.get(l.codigo); if (!y) { faltan.push(`${l.codigo} (${l.cantidad})`); continue; }
    const m: Renglon = porModelo.get(y.g.id) ?? { g: y.g, n: 0, de: new Map(), colores: [] }; porModelo.set(y.g.id, m);
    m.n += l.cantidad; m.de.set(l.origen, (m.de.get(l.origen) ?? 0) + l.cantidad); m.colores.push([(y.parte ?? y.v).color, l.cantidad, l.origen]);
  }
  const filas = an.modelos.filter(g => porModelo.has(g.id)).map(g => ({ ...porModelo.get(g.id)!, px: precios(g), c: calcModelo(ctx, g) }));

  /* ---- columnas de suplidores: solo a los que se les compra en este pedido ---- */
  const sup: { nombre: string; clave: string; fondo: string; letra: string; nota?: string }[] = [];
  if (!claro) {
    const comprados = new Set(filas.flatMap(f => [...f.de.keys()].map(claveSuplidor)));
    const mete = (nombre: string, fondo = GRIS, letra = BLANCO, nota?: string) => { const clave = claveSuplidor(nombre); if (clave && comprados.has(clave) && !sup.some(s => s.clave === clave)) sup.push({ nombre, clave, fondo, letra, nota }); };
    if (p.modulo === 'ep') for (const c of COLUMNAS_EP) mete(...c); else suplidoresDe(p.modulo).forEach((s, i) => mete(s, COLORES_ACC[i]?.[0], COLORES_ACC[i]?.[1]));
    for (const f of filas) for (const o of f.de.keys()) mete(o);
  }
  const S0 = 12, com = S0 + (claro ? 1 : sup.length);   // M = primer suplidor (en Claro, el almacén); al final, el comentario
  const fuente = 'Bahnschrift Light';
  const cab = (fondo = ROJO, letra = BLANCO, tam = 10): Estilo => ({ fondo, letra, fuente, tam, negrita: true, borde: true, h: 'center', v: 'center', ajustar: true });
  const dinero: Estilo = { formato: PESOS, borde: true }, num: Estilo = { borde: true }, txt: Estilo = { borde: true, tam: 12 };
  const margen: Estilo = { formato: PESOS, borde: true, fuente: 'Arial Unicode MS', tam: 9 }, girado: Estilo = { fuente: 'Arial Unicode MS', tam: 10, borde: true, v: 'center', h: 'center', girar: true };
  const nota: Estilo = { h: 'center' };

  const F: HojaExcel['filas'] = [
    { alto: 23.25, celdas: [null, null, { v: an.desde && an.hasta ? `${corta(an.desde)} al ${corta(an.hasta)}` : '', e: { tam: 18, negrita: true } }, ...Array<null>(S0 - 3).fill(null), ...sup.map(s => s.nota ? { v: s.nota, e: nota } : null)] },
    { alto: 96.75, celdas: [{ v: 'ID', e: cab(ROJO, BLANCO, 12) }, { v: '', e: cab() }, { v: 'Equipo', e: cab(ROJO, BLANCO, 12) }, ...['Precio venta', 'Precio venta itbis', 'Precio Compra', 'Precio Compras con itbis'].map(v => ({ v, e: cab() })),
      { v: 'Margen Ultimo Precio compra vs Ultimo Precio de venta', e: cab(CREMA, NEGRO) },
      { v: 'Ventas Tot', e: girado }, { v: 'Exist', e: { ...girado, fondo: AMARILLO } }, { v: 'CANT a PEDIR', e: cab() }, { v: 'TOTAL', e: cab() },
      ...(claro ? [{ v: 'Almacén Claro', e: cab() }] : sup.map(s => ({ v: s.nombre, e: cab(s.fondo, s.letra) }))), { v: 'Comentario', e: cab(ROJO, BLANCO, 12) }] }];

  const filaDe = new Map<string, number>(); let suma = 0;
  for (const f of filas) {
    const r = F.length + 1, { venta, costo } = f.px, v = (x: number | null) => x ?? ''; filaDe.set(f.g.id, r);
    const precioDe = new Map<string, number>(); for (const s of f.px.suplidores) { const k = claveSuplidor(s.fuente); if (!precioDe.has(k)) precioDe.set(k, s.precio); }   // vienen del más barato al más caro
    const conItbis = costo == null ? null : Math.round(costo * 11.8) / 10;   // el ERP guarda el costo con los centavos cortados: sin redondear saldría 5,799.99 en vez de 5,800
    // a quién se le compra: casi siempre uno; si un color va con otro suplidor, cada uno con su cantidad
    const elegidos = [...f.de].map(([o, n]) => ({ n, i: sup.findIndex(s => s.clave === claveSuplidor(o)) })).filter(x => x.i >= 0);
    let total: Celda = { v: '', e: dinero };
    if (claro) total = { f: `IF(G${r}="","",G${r}*K${r})`, v: conItbis == null ? '' : r2(conItbis * f.n), e: dinero };
    else if (elegidos.length) {
      const cel = elegidos.map(x => ({ ...x, ref: col(S0 + x.i) + r, precio: precioDe.get(sup[x.i].clave) ?? null })), hay = cel.some(x => x.precio != null);
      total = { v: hay ? r2(cel.reduce((a, x) => a + (x.precio ?? 0) * x.n, 0)) : '', e: dinero,
        f: cel.length === 1 && f.de.size === 1 ? `IF(${cel[0].ref}="","",${cel[0].ref}*K${r})` : `IF(COUNT(${cel.map(x => x.ref).join(',')})=0,"",${cel.map(x => `N(${x.ref})*${x.n}`).join('+')})` };
    }
    if (typeof total.v === 'number') suma += total.v;
    F.push({ alto: 15.75, celdas: [{ v: '', e: num }, { v: f.px.codigo, e: txt }, { v: titulo(f.g.nombre), e: txt },
      { f: `IF(E${r}="","",E${r}/1.18)`, v: venta == null ? '' : r2(venta / 1.18), e: dinero }, { v: v(venta), e: dinero },
      { v: v(costo), e: dinero }, { f: `IF(F${r}="","",ROUND(F${r}*1.18,1))`, v: v(conItbis), e: dinero },
      { f: `IF(OR(E${r}="",G${r}=""),"",E${r}-G${r})`, v: venta == null || conItbis == null ? '' : r2(venta - conItbis), e: margen },
      { v: f.c.v, e: num }, { v: f.c.e, e: num }, { v: f.n, e: { ...num, negrita: true } }, total,
      ...(claro ? [{ v: [...f.de].map(([o, n]) => (ALMACENES_CLARO[o] ?? o) + (f.de.size > 1 ? ` ${n}` : '')).join(' · '), e: num }]
        : sup.map((s, i) => elegidos.some(x => x.i === i) ? { v: precioDe.get(s.clave) ?? '', e: { ...dinero, fondo: AMARILLO } } : { v: '', e: dinero })), { v: '', e: num }] });
  }
  const ult = F.length, fuerte: Estilo = { ...num, negrita: true };
  F.push({ alto: 18, celdas: Array.from({ length: com + 1 }, (_, i): Celda => i === 2 ? { v: 'TOTAL', e: fuerte } : !filas.length ? { v: '', e: num }
    : i === 10 ? { f: `SUM(K3:K${ult})`, v: filas.reduce((a, f) => a + f.n, 0), e: fuerte } : i === 11 ? { f: `SUM(L3:L${ult})`, v: r2(suma), e: { ...dinero, negrita: true, fondo: AMARILLO } } : { v: '', e: num }) });

  /* ---- resumen: a quién se le compra cada cosa (la cantidad sale de la tabla de arriba) ---- */
  F.push({ celdas: [] }, { alto: 20, celdas: [null, { v: '', e: cab() }, { v: 'Equipo', e: cab() }, { v: 'Cantidad', e: cab() }, { v: claro ? 'Almacén' : 'Suplidor', e: cab() }, { v: 'Pedido', e: cab() }, { v: 'Colores', e: { ...cab(), h: 'left' } }] });
  const pos = (o: string) => claro ? Object.keys(ALMACENES_CLARO).indexOf(o) : o ? sup.findIndex(s => s.clave === claveSuplidor(o)) : 999;
  const r0 = F.length + 1;
  for (const { f, o, n } of filas.flatMap(f => [...f.de].map(([o, n]) => ({ f, o, n }))).sort((a, b) => pos(a.o) - pos(b.o))) {
    const s = sup.find(x => x.clave === claveSuplidor(o)), arriba = `K${filaDe.get(f.g.id)}`, unico = f.g.variantes.length < 2;
    F.push({ alto: 16.5, celdas: [null, { v: f.px.codigo, e: txt }, { v: titulo(f.g.nombre), e: txt }, f.de.size === 1 ? { f: arriba, v: n, e: num } : { v: n, e: num },
      { v: claro ? ALMACENES_CLARO[o] ?? o : s?.nombre ?? 'Sin suplidor', e: s ? cab(s.fondo, s.letra) : { ...num, h: 'center', ajustar: true } }, { v: '', e: num },
      { v: unico ? '' : f.colores.filter(x => x[2] === o).map(x => `${x[0]} ${x[1]}`).join(' · ') }] });
  }
  const rN = F.length;
  if (faltan.length) F.push({ celdas: [] }, { celdas: [null, null, { v: `No están arriba ni en el total, porque ya no vienen en los reportes del ERP: ${faltan.join(', ')}`, e: { negrita: true, letra: 'C00000' } }] });
  return { nombre: 'Compra', filas: F, fijar: { filas: 2, columnas: 3 }, listas: filas.length ? [{ rango: `F${r0}:F${rN}`, opciones: ['pedido', 'no pedido'] }] : [],
    anchos: [5, largo(filas.map(f => f.px.codigo), 10, 18), largo(filas.map(f => titulo(f.g.nombre)), 34, 60), 12, claro ? 24 : 18, 12, 12, 12, 6, 6, 9, 15, ...(claro ? [26] : sup.map(() => 13.5)), 34] };
}
