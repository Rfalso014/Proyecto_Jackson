/* Acceso a datos: semilla, tiendas, rutas, cargas, análisis y pedidos. Todas las consultas son parametrizadas. */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  agrupar, combinar, indiceCodigos, mapaEnlaces, principalDe, unirEnlazados, unirLineas, conCantidadesTraslado, conDecisionesParado, conPerfil, conSustitutos, crearFnRuta, esOficinaClaro, leerReporte, MODULOS, OFICINAS_CLARO, repartoAuto, titulo, todosLosTraslados,
  type DevolucionClaro, type ItemRuta,
  type Analisis, type CantidadTraslado, type DecisionParado, type ParadoDesde, type Contexto, type Enlace, type LineaPedido, type Modulo, type Pedido, type Tienda, type TrasladoAceptado, type Zona,
} from '@baldera/core';
import { claveSuplidor, suplidoresDe } from '@baldera/core/pedido-ui';
import type { Db } from './db.ts';
import * as H from './habitos.ts';

const aqui = dirname(fileURLToPath(import.meta.url));
const ORDEN_ZONA: Record<string, number> = { 'Almacén': 0, Metro: 1, Norte: 2 };

/* ---------------- semilla ---------------- */
export async function sembrar(db: Db) {
  const [{ n }] = await db.q<{ n: number }>('select count(*)::int as n from tiendas');
  if (n > 0) return;
  const tiendas = JSON.parse(readFileSync(join(aqui, '../semilla/tiendas.json'), 'utf-8')) as (Omit<Tienda, 'id'> & { direccion?: string; link?: string })[];
  const { rutas, fuente } = JSON.parse(readFileSync(join(aqui, '../semilla/rutas.json'), 'utf-8')) as { fuente: string; rutas: { a: string; b: string; seg: number; m: number; geo: unknown }[] };
  await db.tx(async q => {
    for (const t of tiendas) await q(
      'insert into tiendas (erp, alias, corto, zona, ciudad, lat, lng, activa, especial, direccion, link) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
      [t.erp, t.alias, t.corto, t.zona, t.ciudad, t.lat, t.lng, t.activa, t.especial, t.direccion ?? null, t.link ?? null]);
    const ids = new Map((await q<{ id: number; erp: string }>('select id, erp from tiendas')).map(r => [r.erp, r.id]));
    for (const r of rutas) {
      const a = ids.get(r.a), b = ids.get(r.b); if (!a || !b) continue;
      await q('insert into rutas (a, b, seg, m, geo, fuente) values ($1,$2,$3,$4,$5,$6) on conflict do nothing', [a, b, r.seg, r.m, JSON.stringify(r.geo), fuente]);
    }
  });
  console.log(`Semilla: ${tiendas.length} tiendas y ${rutas.length} rutas.`);
}

/** Las oficinas centrales de Claro (simuladas) como tiendas especiales: no venden ni reciben compra; solo reciben devoluciones.
 *  Si ya existen no se tocan (así se puede corregir su ubicación a mano). */
export async function asegurarOficinasClaro(db: Db) {
  for (const o of OFICINAS_CLARO) await db.q(
    `insert into tiendas (erp, alias, corto, zona, ciudad, lat, lng, activa, especial, direccion) values ($1,'{}',$2,$3,$4,$5,$6,true,true,$7)
     on conflict (erp) do nothing`,
    [o.erp, o.corto, o.zona, o.ciudad, o.lat, o.lng, `Simulada: ubicación aproximada en ${o.ciudad}. Cámbiala cuando se sepa la dirección real.`]);
}

/* ---------------- tiendas y rutas ---------------- */
export async function tiendas(db: Db): Promise<Tienda[]> {
  const rows = await db.q<Tienda & { zona: Zona }>('select id, erp, alias, corto, zona, ciudad, lat, lng, activa, especial, direccion from tiendas');
  return rows.sort((a, b) => (ORDEN_ZONA[a.zona] ?? 9) - (ORDEN_ZONA[b.zona] ?? 9) || a.corto.localeCompare(b.corto, 'es'));
}
export async function rutas(db: Db, conGeo = false) {
  return db.q<{ a: number; b: number; seg: number; m: number; geo?: [number, number][] }>(`select a, b, seg, m${conGeo ? ', geo' : ''} from rutas`);
}

/* ---------------- cargas ---------------- */
export interface NuevaCarga {
  modulo: Modulo; desde: string | null; hasta: string | null; dias: number;
  ventas: { nombre: string; datos: Uint8Array }; existencia: { nombre: string; datos: Uint8Array };
  /** lo que se confirmó antes de cargar (quitar "Verificar", Origen = Claro…) */
  revision?: Record<string, boolean> | null;
  /** false = llegó sola (bot o carpeta de entrada): queda en espera hasta «Colocar los nuevos» */
  colocada?: boolean;
  origen?: string | null;
  /** true = son las mismas hojas leídas otra vez (Ajustes): el pedido en curso no se vacía. */
  conservarPedido?: boolean;
}
/** Hojas nuevas en uso: «Comprar» empieza vacío en ese módulo. Lo que había no se borra, queda aparte como «reemplazado»
 *  (no sale en el histórico ni en la Ruta) y «Comprar» ofrece recuperarlo: ver pedidoAnterior. */
export async function vaciarPedidoActual(q: Db['q'], modulo: Modulo) {
  await q(`update pedidos p set estado = 'reemplazado' where modulo = $1 and estado = 'borrador'
    and (exists (select 1 from pedido_lineas l where l.pedido_id = p.id) or exists (select 1 from pedido_revisados r where r.pedido_id = p.id))`, [modulo]);
}
export async function guardarCarga(db: Db, c: NuevaCarga) {
  const T = await tiendas(db);
  const rv0 = leerReporte(c.ventas.datos), re0 = leerReporte(c.existencia.datos);
  // La existencia ya viene filtrada por módulo desde el ERP: se usa todo lo que trae (también los artículos «EP» en Claro).
  // Lo único que se aparta en Claro es lo que ya es de Accesorios.
  const deAcc = c.modulo === 'claro' ? new Set((await db.q<{ codigo: string }>(`select codigo from articulos where modulo = 'acc'`)).map(r => r.codigo)) : new Set<string>();
  const entra = (f: { codigo: string; nombre: string }) => !deAcc.has(f.codigo);
  const rv = { ...rv0, filas: rv0.filas.filter(entra) };
  const re = { ...re0, filas: re0.filas.filter(entra) };
  const deAccesorios = new Set([...rv0.filas, ...re0.filas].filter(f => deAcc.has(f.codigo)).map(f => f.codigo)).size;
  const deOtroModulo = re0.filas.length - re.filas.length - re0.filas.filter(f => deAcc.has(f.codigo)).length;
  const catalogo = new Set((await db.q<{ codigo: string }>('select codigo from articulos where modulo = $1', [c.modulo])).map(r => r.codigo));
  const ignorar = (await db.q<{ nombre: string }>('select nombre from columnas_ignoradas')).map(r => r.nombre);
  const comb = combinar(rv, re, T, catalogo, ignorar);
  if (!comb.articulos.length) throw new Error(c.modulo === 'claro' && deAccesorios
    ? `Todo lo que trae el archivo ya está en Accesorios (${deAccesorios} artículos). ¿Elegiste el módulo correcto?`
    : 'El archivo de existencia no tiene artículos. ¿Elegiste los archivos correctos?');
  const resumen = {
    articulos: comb.articulos.length, deOtroModulo, deAccesorios, revision: c.revision ?? null, desconocidas: comb.desconocidas, ignoradasVentas: comb.ignoradasVentas,
    vendidosSinExistencia: comb.vendidosSinExistencia, totales: comb.totales,
    periodoDetectado: rv.periodo ?? re.periodo, tiendasEnExistencia: re.columnas.length,
  };
  let enUso = true;
  const id = await db.tx(async q => {
    // la primera vez (el módulo no tiene datos) lo que llega se usa ya: no hay nada que reemplazar
    const colocada = c.colocada !== false || !(await q<{ n: number }>('select 1 as n from cargas where modulo = $1 and colocada limit 1', [c.modulo])).length;
    enUso = colocada;
    // en espera solo queda la más nueva de cada módulo: la anterior que no se colocó ya no sirve
    // (y si esta se usa ya, lo que esperaba es más viejo: si se colocara después, taparía a esta)
    await q('delete from cargas where modulo = $1 and not colocada', [c.modulo]);
    const [{ id }] = await q<{ id: number }>(
      `insert into cargas (modulo, desde, hasta, dias, nombre_ventas, nombre_existencia, archivo_ventas, archivo_existencia, resumen, colocada, origen)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
      [c.modulo, c.desde, c.hasta, c.dias, c.ventas.nombre, c.existencia.nombre, c.ventas.datos, c.existencia.datos, JSON.stringify(resumen), colocada, c.origen ?? null]);
    const filas: unknown[][] = [];
    for (const [codigo, porTienda] of Object.entries(comb.datos)) for (const [tid, [v, e]] of Object.entries(porTienda)) if (v || e) filas.push([id, codigo, +tid, v, e]);
    for (let k = 0; k < filas.length; k += 400) {
      const parte = filas.slice(k, k + 400);
      await q(`insert into carga_filas (carga_id, codigo, tienda_id, v, e) values ${parte.map((_, j) => `($${j * 5 + 1},$${j * 5 + 2},$${j * 5 + 3},$${j * 5 + 4},$${j * 5 + 5})`).join(',')}`, parte.flat());
    }
    for (const a of comb.articulos) await q(
      `insert into articulos (modulo, codigo, nombre) values ($1,$2,$3) on conflict (modulo, codigo) do update set nombre = excluded.nombre, visto = now()`,
      [c.modulo, a.codigo, a.nombre]);
    await q('insert into eventos (tipo, modulo, detalle) values ($1,$2,$3)', [colocada ? 'carga' : 'carga_en_espera', c.modulo, JSON.stringify({ id, ...resumen })]);
    if (colocada && !c.conservarPedido) await vaciarPedidoActual(q, c.modulo);
    return id;
  });
  return { id, resumen, colocada: enUso };
}

export async function listarCargas(db: Db, modulo: Modulo) {
  return db.q(`select id, creado, desde::text as desde, hasta::text as hasta, dias, nombre_ventas, nombre_existencia, resumen from cargas where modulo = $1 and colocada order by creado desc limit 50`, [modulo]);
}

/* ---------------- análisis ---------------- */
export async function analisis(db: Db, modulo: Modulo, cob: number, cargaId?: number): Promise<Analisis> {
  const T = await tiendas(db);
  const [carga] = cargaId
    ? await db.q<{ id: number; creado: string; desde: string | null; hasta: string | null; dias: number; resumen: { vendidosSinExistencia?: string[] } }>('select id, creado, desde::text, hasta::text, dias, resumen from cargas where id = $1 and modulo = $2', [cargaId, modulo])
    : await db.q<{ id: number; creado: string; desde: string | null; hasta: string | null; dias: number; resumen: { vendidosSinExistencia?: string[] } }>('select id, creado, desde::text, hasta::text, dias, resumen from cargas where modulo = $1 and colocada order by creado desc limit 1', [modulo]);
  if (!carga) return { modulo, cargaId: null, creado: null, desde: null, hasta: null, dias: 30, cobertura: cob, tiendas: T, modelos: [], vendidosSinExistencia: [], sustitutos: [] };
  const filas = await db.q<{ codigo: string; tienda_id: number; v: string; e: string }>('select codigo, tienda_id, v, e from carga_filas where carga_id = $1', [carga.id]);
  const nombres = new Map((await db.q<{ codigo: string; nombre: string }>('select codigo, nombre from articulos where modulo = $1', [modulo])).map(r => [r.codigo, r.nombre]));
  const manual = Object.fromEntries((await db.q<{ codigo: string; base: string }>('select codigo, base from grupos_manual where modulo = $1', [modulo])).map(r => [r.codigo, r.base]));
  const desc = new Set((await db.q<{ codigo: string }>('select codigo from descontinuados where modulo = $1', [modulo])).map(r => r.codigo));
  const porCodigo = new Map<string, Record<number, [number, number]>>();
  for (const f of filas) { const d = porCodigo.get(f.codigo) ?? {}; d[f.tienda_id] = [Number(f.v), Number(f.e)]; porCodigo.set(f.codigo, d); }
  const enlaces = await listarEnlaces(db, modulo), mapa = mapaEnlaces(enlaces);
  const arts = unirEnlazados([...porCodigo].map(([codigo, datos]) => ({ codigo, nombre: nombres.get(codigo) ?? codigo, datos })), mapa, nombres);
  const filasU = !mapa.size ? filas : arts.flatMap(a => Object.entries(a.datos).map(([t, [v, e]]) => ({ codigo: a.codigo, tienda_id: Number(t), v, e })));
  return {
    modulo, cargaId: carga.id, creado: carga.creado, desde: carga.desde, hasta: carga.hasta, dias: carga.dias, cobertura: cob,
    tiendas: T, modelos: agrupar(arts, T, manual, desc), vendidosSinExistencia: carga.resumen?.vendidosSinExistencia ?? [],
    sustitutos: await gruposSustitutos(db, modulo),
    enlaces,
    traslados: await cantidadesTraslado(db, modulo, carga.id),
    paradosDesde: await paradosDesde(db, modulo, carga, filasU, mapa.size > 0),
    decisionesParado: await db.q<DecisionParado>('select codigo, tienda_id as tienda, accion, destino_id as destino from parado_decisiones where modulo = $1 and carga_id = $2', [modulo, carga.id]),
    perfil: await H.perfil(db, modulo, carga, cob, arts),
  };
}

/** Filas de varias cargas que cumplen la condición. Con accesorios enlazados se mira la suma de los que son el mismo. */
async function filasQue(db: Db, ids: number[], cond: 'v <= 0 and e > 0' | 'v > 0 and e <= 0', conEnlaces: boolean) {
  const en = ids.map((_, k) => '$' + (k + 1)).join(',');
  return db.q<{ carga_id: number; codigo: string; tienda_id: number }>(!conEnlaces ? `select carga_id, codigo, tienda_id from carga_filas where carga_id in (${en}) and ${cond}`
    : `select carga_id, codigo, tienda_id from (select f.carga_id, coalesce(l.principal, f.codigo) as codigo, f.tienda_id, sum(f.v) as v, sum(f.e) as e
        from carga_filas f left join enlaces_accesorios l on l.codigo = f.codigo where f.carga_id in (${en}) group by 1, 2, 3) x where ${cond}`, ids);
}

/** Para cada parado de la carga (no vendió y tiene), cuántas cargas seguidas lleva así y desde qué fecha. */
async function paradosDesde(db: Db, modulo: Modulo, carga: { id: number; creado: string; desde: string | null }, filas: { codigo: string; tienda_id: number; v: string | number; e: string | number }[], conEnlaces: boolean): Promise<ParadoDesde[]> {
  const actuales = filas.filter(f => Number(f.v) <= 0 && Number(f.e) > 0);
  if (!actuales.length) return [];
  const previas = await db.q<{ id: number; desde: string | null }>('select id, desde::text as desde from cargas where modulo = $1 and colocada and creado < $2 order by creado desc limit 24', [modulo, carga.creado]);
  const hay = new Set<string>();
  if (previas.length) {
    const ids = previas.map(p => p.id);
    for (const f of await filasQue(db, ids, 'v <= 0 and e > 0', conEnlaces)) hay.add(`${f.carga_id}|${f.codigo}|${f.tienda_id}`);
  }
  return actuales.map(f => {
    let cargas = 1, desde = carga.desde;
    for (const p of previas) { if (!hay.has(`${p.id}|${f.codigo}|${f.tienda_id}`)) break; cargas++; desde = p.desde ?? desde; }
    return { codigo: f.codigo, tienda: f.tienda_id, desde, cargas };
  });
}

/** accion null = deshacer la decisión */
export async function decidirParado(db: Db, modulo: Modulo, cargaId: number, d: { codigo: string; tienda: number; accion: 'mover' | 'dejar' | null; destino: number | null }) {
  const [carga] = await db.q<{ id: number }>('select id from cargas where id = $1 and modulo = $2', [cargaId, modulo]);
  if (!carga) throw Object.assign(new Error('Carga no encontrada'), { statusCode: 404 });
  if (!d.accion) await db.q('delete from parado_decisiones where modulo = $1 and carga_id = $2 and codigo = $3 and tienda_id = $4', [modulo, cargaId, d.codigo, d.tienda]);
  else await db.q(`insert into parado_decisiones (modulo, carga_id, codigo, tienda_id, accion, destino_id) values ($1,$2,$3,$4,$5,$6)
    on conflict (modulo, carga_id, codigo, tienda_id) do update set accion = excluded.accion, destino_id = excluded.destino_id`, [modulo, cargaId, d.codigo, d.tienda, d.accion, d.accion === 'mover' ? d.destino : null]);
  return db.q<DecisionParado>('select codigo, tienda_id as tienda, accion, destino_id as destino from parado_decisiones where modulo = $1 and carga_id = $2', [modulo, cargaId]);
}

/** Quiebres de cada carga (las últimas 24): tiendas afectadas, equipos en cero y qué código en qué tienda. */
export async function historicoQuiebres(db: Db, modulo: Modulo) {
  const normales = new Set((await tiendas(db)).filter(t => t.activa && !t.especial && t.zona !== 'Almacén').map(t => t.id));
  const cargas = (await db.q<{ id: number; creado: string; desde: string | null; hasta: string | null }>(
    'select id, creado, desde::text as desde, hasta::text as hasta from cargas where modulo = $1 and colocada order by creado desc limit 24', [modulo])).reverse();
  if (!cargas.length) return [];
  const ids = cargas.map(c => c.id);
  const filas = await filasQue(db, ids, 'v > 0 and e <= 0', (await listarEnlaces(db, modulo)).length > 0);
  return cargas.map(c => {
    const pares = filas.filter(f => f.carga_id === c.id && normales.has(f.tienda_id)).map(f => [f.codigo, f.tienda_id] as [string, number]);
    return { id: c.id, creado: c.creado, desde: c.desde, hasta: c.hasta, equipos: pares.length, tiendasAfectadas: new Set(pares.map(p => p[1])).size, pares };
  });
}

export async function contexto(db: Db, an: Analisis): Promise<Contexto> {
  const ctx = conSustitutos({ tiendas: an.tiendas, dias: an.dias, cob: an.cobertura, ruta: crearFnRuta(an.tiendas, await rutas(db)), sinTraslados: an.modulo === 'claro' }, an.modelos, an.sustitutos);
  return conPerfil(conDecisionesParado(conCantidadesTraslado(ctx, an.traslados), an.decisionesParado), an.perfil);
}

/* ---------------- cantidades de traslado cambiadas a mano ---------------- */
export async function cantidadesTraslado(db: Db, modulo: Modulo, cargaId: number): Promise<CantidadTraslado[]> {
  return db.q<CantidadTraslado>('select codigo, de_id as de, a_id as a, cantidad from traslado_cantidades where modulo = $1 and carga_id = $2', [modulo, cargaId]);
}
/** cantidad null = volver a la sugerida */
export async function guardarCantidadTraslado(db: Db, modulo: Modulo, cargaId: number, c: { codigo: string; de: number; a: number; cantidad: number | null }) {
  const [carga] = await db.q<{ id: number }>('select id from cargas where id = $1 and modulo = $2', [cargaId, modulo]);
  if (!carga) throw Object.assign(new Error('Carga no encontrada'), { statusCode: 404 });
  if (c.cantidad == null) await db.q('delete from traslado_cantidades where modulo = $1 and carga_id = $2 and codigo = $3 and de_id = $4 and a_id = $5', [modulo, cargaId, c.codigo, c.de, c.a]);
  else await db.q(`insert into traslado_cantidades (modulo, carga_id, codigo, de_id, a_id, cantidad) values ($1,$2,$3,$4,$5,$6)
    on conflict (modulo, carga_id, codigo, de_id, a_id) do update set cantidad = excluded.cantidad`, [modulo, cargaId, c.codigo, c.de, c.a, c.cantidad]);
  return cantidadesTraslado(db, modulo, cargaId);
}

/* ---------------- traslados aceptados (lo único que va a Luis) ---------------- */
export async function aceptados(db: Db, modulo?: Modulo): Promise<TrasladoAceptado[]> {
  return db.q<TrasladoAceptado>(`select modulo, codigo, de_id as de, a_id as a, cantidad, modelo, motivo, actualizado from traslado_aceptados
    ${modulo ? 'where modulo = $1' : ''} order by actualizado`, modulo ? [modulo] : []);
}
/** cantidad null o 0 = quitarlo de lo aceptado */
/** Las tiendas de un traslado tienen que existir: si no, error 400 (antes salía «Error interno»). */
async function exigirTiendas(q: Db['q'], ids: number[]) {
  const unicos = [...new Set(ids)];
  if (!unicos.length) return;
  const hay = new Set((await q<{ id: number }>('select id from tiendas where id = any($1::int[])', [unicos])).map(r => r.id));
  if (unicos.some(id => !hay.has(id))) throw Object.assign(new Error('Ese traslado tiene una tienda que no existe.'), { statusCode: 400 });
}

export async function guardarAceptado(db: Db, x: { modulo: Modulo; codigo: string; de: number; a: number; cantidad: number | null; modelo?: string | null; motivo?: string | null }) {
  if (x.cantidad) await exigirTiendas(db.q, [x.de, x.a]);
  if (!x.cantidad) await db.q('delete from traslado_aceptados where modulo = $1 and codigo = $2 and de_id = $3 and a_id = $4', [x.modulo, x.codigo, x.de, x.a]);
  else await db.q(`insert into traslado_aceptados (modulo, codigo, de_id, a_id, cantidad, modelo, motivo) values ($1,$2,$3,$4,$5,$6,$7)
    on conflict (modulo, codigo, de_id, a_id) do update set cantidad = excluded.cantidad, modelo = coalesce(excluded.modelo, traslado_aceptados.modelo),
      motivo = coalesce(excluded.motivo, traslado_aceptados.motivo), actualizado = now()`, [x.modulo, x.codigo, x.de, x.a, x.cantidad, x.modelo ?? null, x.motivo ?? null]);
  return aceptados(db);
}

/** «Aceptar todos»: acepta varios de una vez (los que ya estaban aceptados se quedan con su cantidad).
    Todo o nada: si una tienda no existe no se guarda ninguno. */
export async function aceptarVarios(db: Db, modulo: Modulo, xs: { codigo: string; de: number; a: number; cantidad: number; modelo?: string | null; motivo?: string | null }[]) {
  const validos = xs.filter(x => x.cantidad > 0);
  await db.tx(async q => {
    await exigirTiendas(q, validos.flatMap(x => [x.de, x.a]));
    for (const x of validos) await q(`insert into traslado_aceptados (modulo, codigo, de_id, a_id, cantidad, modelo, motivo) values ($1,$2,$3,$4,$5,$6,$7)
      on conflict (modulo, codigo, de_id, a_id) do nothing`, [modulo, x.codigo, x.de, x.a, x.cantidad, x.modelo ?? null, x.motivo ?? null]);
  });
  return aceptados(db);
}

/* ---------------- devoluciones a Claro (un IMEI cada una) ---------------- */
export async function devoluciones(db: Db): Promise<DevolucionClaro[]> {
  return db.q<DevolucionClaro>('select imei, codigo, modelo, de_id as de, a_id as a, quedan, creado from devoluciones_claro order by creado');
}
export async function guardarDevolucion(db: Db, x: DevolucionClaro) {
  await exigirTiendas(db.q, [x.de, x.a]);
  const [a] = await db.q<{ erp: string }>('select erp from tiendas where id = $1', [x.a]);
  if (!esOficinaClaro(a?.erp)) throw Object.assign(new Error('Solo se puede devolver a una oficina de Claro.'), { statusCode: 400 });
  await db.q(`insert into devoluciones_claro (imei, codigo, modelo, de_id, a_id, quedan) values ($1,$2,$3,$4,$5,$6)
    on conflict (imei) do update set codigo = excluded.codigo, modelo = excluded.modelo, de_id = excluded.de_id, a_id = excluded.a_id, quedan = excluded.quedan`,
    [x.imei, x.codigo, x.modelo, x.de, x.a, x.quedan]);
  return devoluciones(db);
}
export async function quitarDevolucion(db: Db, imei: string) {
  await db.q('delete from devoluciones_claro where imei = $1', [imei]);
  return devoluciones(db);
}

/* ---------------- la Ruta: todo lo que se lleva, de los tres módulos ----------------
   Es la misma lista que va a Luis con «Enviar a Luis»:
   - lo aceptado en «Mover» (sin lo que ya no sale en las sugerencias de hoy),
   - lo que compras: del almacén a cada tienda según el reparto del pedido,
   - los equipos por vencer que se devuelven a una oficina de Claro (uno por IMEI). */
export async function itemsRuta(db: Db, cob: number): Promise<ItemRuta[]> {
  const acc = await aceptados(db), out: ItemRuta[] = [];
  for (const m of Object.keys(MODULOS) as Modulo[]) {
    const an = await analisis(db, m, cob), deM = acc.filter(x => x.modulo === m && x.cantidad > 0);
    const porCodigo = indiceCodigos(an.modelos);
    const traslado = (x: TrasladoAceptado): ItemRuta => { const gv = porCodigo.get(x.codigo);
      return { modulo: m, tipo: 'traslado', codigo: x.codigo, nombre: gv ? `${titulo(gv.parte?.nombre ?? gv.g.nombre)} ${gv.parte?.color ?? gv.v.color}`.trim() : x.modelo || x.codigo, color: gv?.v.color ?? '', hex: gv?.v.hex ?? '#999999',
        de: x.de, a: x.a, cantidad: Math.min(999, Math.round(x.cantidad)), modeloLuis: x.modelo ? x.modelo.slice(0, 200) : null, nota: x.motivo ? x.motivo.slice(0, 300) : null }; };
    if (!an.modelos.length) { out.push(...deM.map(traslado)); continue; }   // sin reporte cargado: va tal cual
    const ctx = await contexto(db, an), p = await pedidoActual(db, m);
    const lineas = Object.fromEntries(p.lineas.map(l => [l.codigo, l]));
    const hoy = new Set(todosLosTraslados(ctx, an.modelos, lineas, false).flatMap(x => x.moves.map(mv => `${mv.codigo}|${ctx.tiendas[mv.de].id}|${ctx.tiendas[mv.a].id}`)));
    out.push(...deM.filter(x => hoy.has(`${x.codigo}|${x.de}|${x.a}`)).map(traslado));
    const almacen = ctx.tiendas.find(t => t.zona === 'Almacén');
    if (!almacen) continue;
    for (const l of p.lineas) {
      if (!(l.cantidad > 0)) continue;
      const gv = porCodigo.get(l.codigo);
      if (!gv) continue;
      const { g, v } = gv;
      const reparto: [number, number][] = l.reparto
        ? Object.entries(l.reparto).map(([id, q]) => [Number(id), Number(q)])
        : Object.entries(repartoAuto(ctx, g, v.color, l.cantidad)).map(([i, q]) => [ctx.tiendas[Number(i)]?.id ?? -1, q]);
      for (const [id, q] of reparto) {
        const t = ctx.tiendas.find(x => x.id === id);
        if (!t || t.id === almacen.id || !(q > 0)) continue;
        const nombre = `${titulo(g.nombre)} ${v.color}`.trim().slice(0, 200);
        out.push({ modulo: m, tipo: 'pedido', codigo: l.codigo, nombre, color: v.color, hex: v.hex, de: almacen.id, a: t.id, cantidad: Math.min(999, Math.round(q)), modeloLuis: nombre, nota: 'Compra (pedido)' });
      }
    }
  }
  for (const d of await devoluciones(db)) out.push({ modulo: 'claro', tipo: 'devolucion', codigo: d.codigo, nombre: d.modelo || d.codigo, color: '', hex: '#F59E0B',
    de: d.de, a: d.a, cantidad: 1, modeloLuis: d.modelo, nota: null, imei: d.imei });
  return out;
}

/* ---------------- pedidos ---------------- */
export async function pedidoActual(db: Db, modulo: Modulo): Promise<Pedido> {
  let [p] = await db.q<{ id: number; estado: string }>(`select id, estado from pedidos where modulo = $1 and estado = 'borrador' order by creado desc limit 1`, [modulo]);
  if (!p) [p] = await db.q<{ id: number; estado: string }>(`insert into pedidos (modulo) values ($1) returning id, estado`, [modulo]);
  return leerPedido(db, p.id, modulo);
}
export async function leerPedido(db: Db, id: number, modulo: Modulo): Promise<Pedido> {
  const [p] = await db.q<{ id: number; estado: Pedido['estado'] }>('select id, estado from pedidos where id = $1 and modulo = $2', [id, modulo]);
  if (!p) throw Object.assign(new Error('Pedido no encontrado'), { statusCode: 404 });
  let lineas = await db.q<LineaPedido>('select codigo, cantidad, origen, reparto, disponible, tocadas from pedido_lineas where pedido_id = $1 order by codigo', [id]);
  // en el pedido en curso, lo que estaba con un código enlazado pasa al principal (los ya enviados se quedan como salieron)
  if (p.estado === 'borrador') {
    const unidas = unirLineas(lineas, mapaEnlaces(await listarEnlaces(db, modulo)));
    if (unidas !== lineas) { await db.tx(q => escribirLineas(q, id, unidas)); lineas = unidas; }
  }
  const revisados = (await db.q<{ modelo_id: string }>('select modelo_id from pedido_revisados where pedido_id = $1', [id])).map(r => r.modelo_id);
  return { id: p.id, modulo, estado: p.estado, lineas, revisados };
}
async function escribirLineas(q: Db['q'], pedidoId: number, lineas: LineaPedido[]) {
  await q('delete from pedido_lineas where pedido_id = $1', [pedidoId]);
  for (const l of lineas) if (l.cantidad > 0) await q('insert into pedido_lineas (pedido_id, codigo, cantidad, origen, reparto, disponible, tocadas) values ($1,$2,$3,$4,$5,$6,$7)',
    [pedidoId, l.codigo, Math.round(l.cantidad), l.origen, l.reparto ? JSON.stringify(l.reparto) : null, l.disponible ?? null, l.reparto && l.tocadas?.length ? JSON.stringify(l.tocadas) : null]);
}
/** `id`: el pedido que tenía abierto la pantalla. Si ya no es el actual (se importaron hojas nuevas o se marcó enviado),
 *  no se guarda: una pestaña vieja volvería a llenar «Comprar» con las cantidades de antes. */
export async function guardarLineas(db: Db, modulo: Modulo, lineas: LineaPedido[], id?: number): Promise<Pedido> {
  lineas = unirLineas(lineas, mapaEnlaces(await listarEnlaces(db, modulo)));   // una pestaña abierta de antes todavía manda el código enlazado
  const p = await pedidoActual(db, modulo);
  if (id != null && id !== p.id) throw Object.assign(new Error('este pedido ya se cerró o se importaron hojas nuevas. «Comprar» empieza de nuevo.'), { statusCode: 409 });
  await db.tx(async q => {
    await escribirLineas(q, p.id!, lineas);
    await q('update pedidos set actualizado = now() where id = $1', [p.id]);
  });
  // el reparto aprendido se va llenando a medida que escribes en «Enviar» (no hace falta marcar el pedido como enviado)
  try { await H.aprenderDePedido(db, modulo, p.id!, lineas, await datosParaAprender(db, modulo, lineas.filter(l => l.tocadas?.length).map(l => l.codigo))); }
  catch (e) { console.error('No se pudo aprender del reparto:', (e as Error).message); }
  return leerPedido(db, p.id!, modulo);
}

/** Lo mínimo para aprender de un reparto: las tiendas y lo vendido/existencia de esos códigos en la carga en uso. */
async function datosParaAprender(db: Db, modulo: Modulo, codigos: string[]) {
  const T = await tiendas(db);
  if (!codigos.length) return { tiendas: T, modelos: [] };
  const [carga] = await db.q<{ id: number }>('select id from cargas where modulo = $1 and colocada order by creado desc limit 1', [modulo]);
  if (!carga) return { tiendas: T, modelos: [] };
  const mapa = mapaEnlaces(await listarEnlaces(db, modulo));
  const filas = await db.q<{ codigo: string; tienda_id: number; v: string; e: string }>('select codigo, tienda_id, v, e from carga_filas where carga_id = $1 and codigo = any($2)', [carga.id, [...codigos, ...mapa.keys()]]);
  const nombres = new Map((await db.q<{ codigo: string; nombre: string }>('select codigo, nombre from articulos where modulo = $1 and codigo = any($2)', [modulo, codigos])).map(r => [r.codigo, r.nombre]));
  const idx = new Map(T.map((t, i) => [t.id, i]));
  const s = new Map<string, [number, number][]>();
  for (const f of filas) { const c = principalDe(mapa, f.codigo), a = s.get(c) ?? T.map(() => [0, 0] as [number, number]); const i = idx.get(f.tienda_id); if (i != null) a[i] = [a[i][0] + Number(f.v), a[i][1] + Number(f.e)]; s.set(c, a); }
  return { tiendas: T, modelos: [{ variantes: [...s].map(([codigo, x]) => ({ codigo, nombre: nombres.get(codigo) ?? codigo, s: x })) }] };
}
/** Marca (o desmarca) un modelo como revisado en el pedido en curso. */
export async function marcarRevisado(db: Db, modulo: Modulo, modeloId: string, valor: boolean) {
  const p = await pedidoActual(db, modulo);
  if (valor) await db.q('insert into pedido_revisados (pedido_id, modelo_id) values ($1,$2) on conflict do nothing', [p.id, modeloId]);
  else await db.q('delete from pedido_revisados where pedido_id = $1 and modelo_id = $2', [p.id, modeloId]);
  return (await db.q<{ modelo_id: string }>('select modelo_id from pedido_revisados where pedido_id = $1', [p.id])).map(r => r.modelo_id);
}
/* ---- el pedido que se vació al importar: recuperar o descartar ---- */
export interface PedidoAnterior { id: number; fecha: string; lineas: { codigo: string; cantidad: number }[];
  /** Lo que ya no viene en las hojas en uso: no se puede recuperar porque no saldría en la tabla. */
  faltan: { codigo: string; nombre: string; cantidad: number }[] }
async function codigosEnUso(db: Db, modulo: Modulo) {
  const mapa = mapaEnlaces(await listarEnlaces(db, modulo));
  return new Set((await db.q<{ codigo: string }>(`select distinct codigo from carga_filas where carga_id =
    (select id from cargas where modulo = $1 and colocada order by creado desc limit 1)`, [modulo])).flatMap(r => [r.codigo, principalDe(mapa, r.codigo)]));
}
/** El más reciente sin enviar que se vació al importar hojas nuevas; null si no hay ninguno esperando. */
export async function pedidoAnterior(db: Db, modulo: Modulo): Promise<PedidoAnterior | null> {
  const [p] = await db.q<{ id: number; actualizado: string }>(`select id, actualizado from pedidos p where modulo = $1 and estado = 'reemplazado'
    and exists (select 1 from pedido_lineas l where l.pedido_id = p.id) order by actualizado desc, id desc limit 1`, [modulo]);
  if (!p) return null;
  const ls = await db.q<{ codigo: string; cantidad: number; nombre: string | null }>(`select l.codigo, l.cantidad, a.nombre from pedido_lineas l
    left join articulos a on a.modulo = $2 and a.codigo = l.codigo where l.pedido_id = $1 order by l.codigo`, [p.id, modulo]);
  const hay = await codigosEnUso(db, modulo), mapa = mapaEnlaces(await listarEnlaces(db, modulo));
  for (const l of ls.splice(0)) { const codigo = principalDe(mapa, l.codigo), ya = ls.find(x => x.codigo === codigo); if (ya) ya.cantidad += l.cantidad; else ls.push({ ...l, codigo }); }
  return { id: p.id, fecha: p.actualizado, lineas: ls.filter(l => hay.has(l.codigo)).map(l => ({ codigo: l.codigo, cantidad: l.cantidad })),
    faltan: ls.filter(l => !hay.has(l.codigo)).map(l => ({ codigo: l.codigo, nombre: l.nombre ?? l.codigo, cantidad: l.cantidad })) };
}
/** Vuelve a ser el pedido en curso. Es el mismo pedido (mismo número), no una copia: así el reparto aprendido no se cuenta dos veces.
 *  Lo que ya pusiste después de importar manda sobre lo viejo. Lo que no se recupera queda en el otro pedido, como «descartado». */
export async function recuperarPedido(db: Db, modulo: Modulo, id: number): Promise<Pedido> {
  const actual = await pedidoActual(db, modulo), hay = await codigosEnUso(db, modulo), mapa = mapaEnlaces(await listarEnlaces(db, modulo));
  await db.tx(async q => {
    const [v] = await q<{ id: number }>(`update pedidos set estado = 'borrador', actualizado = now() where id = $1 and modulo = $2 and estado = 'reemplazado' returning id`, [id, modulo]);
    if (!v) throw Object.assign(new Error('Ese pedido ya se recuperó o se descartó.'), { statusCode: 409 });
    const leer = async (n: number) => unirLineas(await q<LineaPedido>('select codigo, cantidad, origen, reparto, disponible, tocadas from pedido_lineas where pedido_id = $1', [n]), mapa);
    const viejas = await leer(id), nuevas = await leer(actual.id!), puestas = new Set(nuevas.map(l => l.codigo));
    const vuelve = (l: LineaPedido) => hay.has(l.codigo) && !puestas.has(l.codigo);
    await escribirLineas(q, id, [...viejas.filter(vuelve), ...nuevas]);
    await escribirLineas(q, actual.id!, viejas.filter(l => !vuelve(l)));
    await q('insert into pedido_revisados (pedido_id, modelo_id) select $1, modelo_id from pedido_revisados where pedido_id = $2 on conflict do nothing', [id, actual.id]);
    await q(`update pedidos set estado = 'descartado' where id = $1`, [actual.id]);
    await q(`delete from reparto_habitos where fuente = 'app' and modulo = $1 and referencia = $2`, [modulo, `pedido ${actual.id}`]);
  });
  const p = await leerPedido(db, id, modulo);
  try { await H.aprenderDePedido(db, modulo, id, p.lineas, await datosParaAprender(db, modulo, p.lineas.filter(l => l.tocadas?.length).map(l => l.codigo))); }
  catch (e) { console.error('No se pudo aprender del reparto:', (e as Error).message); }
  return p;
}
export async function descartarPedido(db: Db, modulo: Modulo, id: number) {
  const [p] = await db.q<{ id: number }>(`update pedidos set estado = 'descartado' where id = $1 and modulo = $2 and estado = 'reemplazado' returning id`, [id, modulo]);
  if (!p) throw Object.assign(new Error('Ese pedido ya se recuperó o se descartó.'), { statusCode: 409 });
}
/** Reparto por tienda (ids) de cada línea: el guardado a mano o, si no hay, el sugerido con la carga indicada. */
async function repartoResuelto(db: Db, modulo: Modulo, lineas: LineaPedido[], cargaId: number | undefined, cob: number) {
  const pendientes = lineas.filter(l => !l.reparto);
  if (!pendientes.length) return new Map(lineas.map(l => [l.codigo, l.reparto as Record<string, number>]));
  const an = await analisis(db, modulo, cob, cargaId), ctx = await contexto(db, an);
  const out = new Map<string, Record<string, number>>();
  for (const l of lineas) {
    if (l.reparto) { out.set(l.codigo, l.reparto); continue; }
    const g = an.modelos.find(m => m.variantes.some(v => v.codigo === l.codigo)), v = g?.variantes.find(x => x.codigo === l.codigo);
    const r: Record<string, number> = {};
    if (g && v) for (const [i, n] of Object.entries(repartoAuto(ctx, g, v.color, l.cantidad))) if (n > 0) r[String(an.tiendas[+i].id)] = n;
    out.set(l.codigo, r);
  }
  return out;
}

export type PreciosEnvio = Record<string, { fuente: string; precio: number }[]>;
export async function marcarEnviado(db: Db, modulo: Modulo, id: number, cob = 15, precios: PreciosEnvio = {}) {
  // se guarda el reparto tal como quedó, para que el historial de envíos no cambie con cargas nuevas
  const p = await leerPedido(db, id, modulo);
  // lo que escribiste a mano en «Enviar»: ya se fue aprendiendo al guardar; aquí se repasa por última vez (solo la primera vez que se marca enviado)
  if (p.estado !== 'enviado') await H.aprenderDePedido(db, modulo, id, p.lineas, await analisis(db, modulo, cob));
  if (p.estado !== 'enviado' && p.lineas.some(l => !l.reparto)) {
    const rep = await repartoResuelto(db, modulo, p.lineas, undefined, cob);
    for (const l of p.lineas) if (!l.reparto) await db.q('update pedido_lineas set reparto = $3 where pedido_id = $1 and codigo = $2', [id, l.codigo, JSON.stringify(rep.get(l.codigo) ?? {})]);
  }
  // el nombre y los precios de cada artículo en ese momento (lista del ERP y suplidores), para el registro
  if (p.estado !== 'enviado') for (const l of p.lineas) {
    const [a] = await db.q<{ nombre: string }>('select nombre from articulos where modulo = $1 and codigo = $2', [modulo, l.codigo]);
    const [e] = await db.q<{ importe: number }>('select importe::float8 as importe from erp_precios where modulo = $1 and codigo = $2', [modulo, l.codigo]);
    const [ct] = await db.q<{ costo: number }>('select costo::float8 as costo from erp_costos where modulo = $1 and codigo = $2', [modulo, l.codigo]);
    const sup = (Array.isArray(precios[l.codigo]) ? precios[l.codigo] : []).slice(0, 12)
      .map(x => ({ fuente: String(x?.fuente ?? '').slice(0, 80), precio: Math.round(Number(x?.precio) || 0) })).filter(x => x.fuente && x.precio > 0)
      .sort((x, y) => x.precio - y.precio);
    await db.q('update pedido_lineas set nombre = $3, precios = $4 where pedido_id = $1 and codigo = $2', [id, l.codigo, a?.nombre ?? null, JSON.stringify({ erp: e?.importe || null, ...(ct ? { costo: ct.costo } : {}), suplidores: sup })]);
  }
  await db.q(`update pedidos set estado = 'enviado', enviado = now() where id = $1 and modulo = $2`, [id, modulo]);
  await db.q('insert into eventos (tipo, modulo, detalle) values ($1,$2,$3)', ['pedido_enviado', modulo, JSON.stringify({ id })]);
}
/* ---------------- datos nuevos en espera ---------------- */
export interface CargaEnEspera { id: number; modulo: Modulo; creado: string; desde: string | null; hasta: string | null; dias: number; origen: string | null;
  articulos: number; vendidas: number; existencia: number; actual: { desde: string | null; hasta: string | null; creado: string } | null }
/** Lo que llegó solo y espera «Colocar los nuevos» (una carga por módulo como mucho). */
export async function cargasEnEspera(db: Db): Promise<CargaEnEspera[]> {
  const rows = await db.q<{ id: number; modulo: Modulo; creado: string; desde: string | null; hasta: string | null; dias: number; origen: string | null; resumen: { articulos?: number; totales?: { ventas?: number; existencia?: number } } }>(
    'select id, modulo, creado, desde::text as desde, hasta::text as hasta, dias, origen, resumen from cargas where not colocada order by creado desc');
  const out: CargaEnEspera[] = [];
  for (const r of rows) {
    const [actual] = await db.q<{ desde: string | null; hasta: string | null; creado: string }>(
      'select desde::text as desde, hasta::text as hasta, creado from cargas where modulo = $1 and colocada order by creado desc limit 1', [r.modulo]);
    out.push({ id: r.id, modulo: r.modulo, creado: r.creado, desde: r.desde, hasta: r.hasta, dias: r.dias, origen: r.origen,
      articulos: r.resumen?.articulos ?? 0, vendidas: r.resumen?.totales?.ventas ?? 0, existencia: r.resumen?.totales?.existencia ?? 0, actual: actual ?? null });
  }
  return out;
}
/** La pone como la carga en uso: pasa a ser la más nueva y la que había queda en el histórico. */
export async function colocarCarga(db: Db, id: number) {
  return db.tx(async q => {
    const [c] = await q<{ modulo: Modulo }>('update cargas set colocada = true, creado = now() where id = $1 and not colocada returning modulo', [id]);
    if (!c) throw Object.assign(new Error('Esa carga ya se colocó o ya no existe.'), { statusCode: 404 });
    await q('insert into eventos (tipo, modulo, detalle) values ($1,$2,$3)', ['carga_colocada', c.modulo, JSON.stringify({ id })]);
    await vaciarPedidoActual(q, c.modulo);
    return c.modulo;
  });
}
export async function descartarCarga(db: Db, id: number) {
  await db.q('delete from cargas where id = $1 and not colocada', [id]);
}

/* ---------------- historial de envíos y ventas ---------------- */
/** Pedidos enviados (y el que está en curso) con lo que va a cada tienda. */
export async function historicoEnvios(db: Db, modulo: Modulo, cob: number) {
  const pedidos = await db.q<{ id: number; estado: 'borrador' | 'enviado'; enviado: string | null; actualizado: string }>(
    `select id, estado, enviado, actualizado from pedidos where modulo = $1 and (estado = 'enviado' or id = (select max(id) from pedidos where modulo = $1 and estado = 'borrador')) order by coalesce(enviado, actualizado)`, [modulo]);
  const cargas = await db.q<{ id: number; creado: string }>('select id, creado from cargas where modulo = $1 and colocada order by creado', [modulo]);
  const out = [];
  for (const p of pedidos) {
    const lineas = await db.q<LineaPedido>('select codigo, cantidad, origen, reparto, disponible from pedido_lineas where pedido_id = $1', [p.id]);
    if (!lineas.length || !cargas.length) continue;
    const fecha = p.enviado ?? p.actualizado;
    // para los enviados viejos sin reparto guardado: el sugerido con la carga que había cuando se envió
    const carga = [...cargas].reverse().find(c => new Date(c.creado) <= new Date(fecha)) ?? cargas[0];
    const rep = await repartoResuelto(db, modulo, lineas, carga.id, cob);
    out.push({ id: p.id, estado: p.estado, fecha, lineas: lineas.map(l => ({ codigo: l.codigo, cantidad: l.cantidad, reparto: rep.get(l.codigo) ?? {} })) });
  }
  return out;
}
/** Ventas de cada carga, por tienda (para ver cómo crece la venta por día). */
export async function historicoVentas(db: Db, modulo: Modulo) {
  const cargas = (await db.q<{ id: number; creado: string; desde: string | null; hasta: string | null; dias: number }>(
    'select id, creado, desde::text as desde, hasta::text as hasta, dias from cargas where modulo = $1 and colocada order by creado desc limit 36', [modulo])).reverse();
  if (!cargas.length) return [];
  const ids = cargas.map(c => c.id);
  const filas = await db.q<{ carga_id: number; tienda_id: number; v: string }>(
    `select carga_id, tienda_id, sum(greatest(v, 0)) as v from carga_filas where carga_id in (${ids.map((_, k) => '$' + (k + 1)).join(',')}) group by carga_id, tienda_id`, ids);
  return cargas.map(c => {
    const porTienda: Record<string, number> = {};
    for (const f of filas) if (f.carga_id === c.id) porTienda[f.tienda_id] = Number(f.v);
    return { ...c, total: Object.values(porTienda).reduce((a, b) => a + b, 0), porTienda };
  });
}

export async function registrar(db: Db, tipo: string, modulo: string, detalle: unknown, usuario?: string) {
  await db.q('insert into eventos (tipo, modulo, detalle, usuario) values ($1,$2,$3,$4)', [tipo, modulo, JSON.stringify(detalle), usuario ?? null]);
}

/* ---------------- registro de lo que se ha hecho ---------------- */
export interface LineaRegistro { codigo: string; nombre: string | null; cantidad: number; origen: string; reparto: Record<string, number> | null; precios: { erp: number | null; suplidores: { fuente: string; precio: number }[] } | null }
/** Lo hecho en la app, de lo más nuevo a lo más viejo. Las compras enviadas traen sus artículos, a qué tiendas fueron y sus precios. */
export async function registro(db: Db, limite = 400) {
  const eventos = await db.q<{ id: number; creado: string; tipo: string; modulo: string | null; usuario: string | null; detalle: Record<string, unknown> | null }>(
    `select id, creado, tipo, nullif(modulo, '') as modulo, usuario, detalle from eventos where tipo not in ('login', 'respaldo', 'bot_config', 'bot_pausar', 'bot_continuar') order by creado desc, id desc limit $1`, [limite]);
  const ids = [...new Set(eventos.filter(e => e.tipo === 'pedido_enviado').map(e => Number(e.detalle?.id)).filter(Number.isInteger))];
  const pedidos: Record<number, { enviado: string | null; lineas: LineaRegistro[] }> = {};
  if (ids.length) {
    const ps = await db.q<{ id: number; enviado: string | null }>(`select id, enviado from pedidos where id = any($1::int[])`, [ids]);
    for (const p of ps) pedidos[p.id] = { enviado: p.enviado, lineas: [] };
    const ls = await db.q<LineaRegistro & { pedido_id: number }>(
      `select l.pedido_id, l.codigo, coalesce(l.nombre, a.nombre) as nombre, l.cantidad, l.origen, l.reparto, l.precios
       from pedido_lineas l join pedidos p on p.id = l.pedido_id left join articulos a on a.modulo = p.modulo and a.codigo = l.codigo
       where l.pedido_id = any($1::int[]) order by l.cantidad desc`, [ids]);
    for (const l of ls) { const { pedido_id, ...resto } = l; pedidos[pedido_id]?.lineas.push(resto); }
  }
  const tiendas = Object.fromEntries((await db.q<{ id: number; corto: string }>('select id, corto from tiendas')).map(t => [t.id, t.corto]));
  return { eventos, pedidos, tiendas };
}

export async function listarPedidos(db: Db, modulo: Modulo) {
  return db.q(`select p.id, p.estado, p.creado, p.actualizado, p.enviado,
      coalesce(sum(l.cantidad), 0)::int as unidades, count(l.codigo)::int as lineas
    from pedidos p left join pedido_lineas l on l.pedido_id = p.id
    where p.modulo = $1 group by p.id order by p.creado desc limit 50`, [modulo]);
}

/* ---------------- sustitutos ---------------- */
export async function gruposSustitutos(db: Db, modulo: Modulo): Promise<string[][]> {
  const rows = await db.q<{ modelo_id: string; grupo: number }>('select modelo_id, grupo from sustitutos where modulo = $1 order by grupo', [modulo]);
  const m = new Map<number, string[]>();
  for (const r of rows) { const l = m.get(r.grupo) ?? []; l.push(r.modelo_id); m.set(r.grupo, l); }
  return [...m.values()].filter(g => g.length > 1);
}
async function guardarGrupos(db: Db, modulo: Modulo, grupos: string[][]) {
  await db.tx(async q => {
    await q('delete from sustitutos where modulo = $1', [modulo]);
    let n = 1;
    for (const g of grupos.filter(x => x.length > 1)) { for (const id of g) await q('insert into sustitutos (modulo, modelo_id, grupo) values ($1,$2,$3)', [modulo, id, n]); n++; }
  });
}
/** Une los grupos de a y b (si alguno ya tenía grupo, se juntan). */
export async function unirSustitutos(db: Db, modulo: Modulo, a: string, b: string) {
  if (a === b) return;
  const gs = await gruposSustitutos(db, modulo);
  const ga = gs.find(g => g.includes(a)) ?? [a], gb = gs.find(g => g.includes(b)) ?? [b];
  const resto = gs.filter(g => g !== ga && g !== gb);
  await guardarGrupos(db, modulo, [...resto, [...new Set([...ga, ...gb])]]);
}
export async function quitarSustituto(db: Db, modulo: Modulo, id: string) {
  const gs = await gruposSustitutos(db, modulo);
  await guardarGrupos(db, modulo, gs.map(g => g.filter(x => x !== id)));
}

/* ---------------- accesorios enlazados (el mismo producto con otro código) ---------------- */
export async function listarEnlaces(db: Db, modulo: Modulo): Promise<Enlace[]> {
  return modulo === 'acc' ? db.q<Enlace>('select codigo, principal from enlaces_accesorios order by principal, codigo') : [];
}
/** Enlaza varios códigos (y los que ya tuvieran enlazados): todos cuentan como `principal`. También sirve para cambiar el principal. */
export async function enlazar(db: Db, codigos: string[], principal: string): Promise<Enlace[]> {
  const pedidos = [...new Set([...codigos, principal])];
  if (pedidos.length < 2) throw Object.assign(new Error('Elige dos accesorios distintos para enlazarlos.'), { statusCode: 400 });
  await db.tx(async q => {
    const hay = new Set((await q<{ codigo: string }>(`select codigo from articulos where modulo = 'acc' and codigo = any($1)`, [pedidos])).map(r => r.codigo));
    const falta = pedidos.find(c => !hay.has(c));
    if (falta) throw Object.assign(new Error(`El código ${falta} no está en Accesorios.`), { statusCode: 400 });
    const mapa = mapaEnlaces(await q<Enlace>('select codigo, principal from enlaces_accesorios'));
    const raices = new Set(pedidos.map(c => principalDe(mapa, c)));
    const todos = new Set([...pedidos, ...raices, ...[...mapa].filter(([, p]) => raices.has(p)).map(([c]) => c)]);
    await q('delete from enlaces_accesorios where codigo = any($1)', [[...todos]]);
    for (const c of todos) if (c !== principal) await q('insert into enlaces_accesorios (codigo, principal) values ($1,$2)', [c, principal]);
  });
  await registrar(db, 'accesorios_enlazados', 'acc', { principal, codigos: pedidos.filter(c => c !== principal) });
  return listarEnlaces(db, 'acc');
}
/** Quita el enlace de un código: vuelve a su propia fila con sus números. */
export async function desenlazar(db: Db, codigo: string): Promise<Enlace[]> {
  const [x] = await db.q<Enlace>('delete from enlaces_accesorios where codigo = $1 returning codigo, principal', [codigo]);
  if (!x) throw Object.assign(new Error('Ese accesorio ya no está enlazado.'), { statusCode: 404 });
  await registrar(db, 'accesorio_desenlazado', 'acc', { ...x });
  return listarEnlaces(db, 'acc');
}

/* ---------------- suplidores agregados a mano ---------------- */
export async function suplidoresPropios(db: Db, modulo: Modulo): Promise<string[]> {
  return (await db.q<{ nombre: string }>('select nombre from suplidores_propios where modulo = $1 order by creado, nombre', [modulo])).map(x => x.nombre);
}
/** Agrega un suplidor y devuelve el nombre que vale: si ya estaba (aunque escrito distinto), el que había. */
export async function agregarSuplidor(db: Db, modulo: Modulo, texto: unknown): Promise<string> {
  if (modulo === 'claro') throw Object.assign(new Error('En Claro solo se le compra a Claro.'), { statusCode: 400 });
  const nombre = typeof texto === 'string' ? texto.replace(/\s+/g, ' ').trim() : '', clave = claveSuplidor(nombre);
  if (!clave || nombre.length > 40) throw Object.assign(new Error('Escribe el nombre del suplidor (hasta 40 letras).'), { statusCode: 400 });
  const ya = [...suplidoresDe(modulo), ...await suplidoresPropios(db, modulo)].find(s => claveSuplidor(s) === clave);
  if (!ya) await db.q('insert into suplidores_propios (modulo, nombre) values ($1,$2) on conflict do nothing', [modulo, nombre]);
  return ya ?? nombre;
}
/** Lo quita de la lista; los pedidos que ya lo tienen no cambian. */
export async function quitarSuplidor(db: Db, modulo: Modulo, nombre: unknown) {
  await db.q('delete from suplidores_propios where modulo = $1 and nombre = $2', [modulo, String(nombre ?? '')]);
}

/* ---------------- ajustes ---------------- */
export async function ajustes(db: Db, modulo: Modulo) {
  const [ultima] = await db.q<{ id: number; resumen: { desconocidas?: string[] } }>('select id, resumen from cargas where modulo = $1 and colocada order by creado desc limit 1', [modulo]);
  const ignoradas = (await db.q<{ nombre: string }>('select nombre from columnas_ignoradas order by nombre')).map(r => r.nombre);
  const T = await tiendas(db);
  const conocidas = new Set(T.flatMap(t => [t.erp, ...t.alias].map(x => x.toUpperCase())));
  return {
    ultimaCarga: ultima?.id ?? null,
    desconocidas: (ultima?.resumen?.desconocidas ?? []).filter(c => !ignoradas.includes(c) && !conocidas.has(c.toUpperCase())),
    ignoradas,
    manual: await db.q<{ codigo: string; base: string }>('select codigo, base from grupos_manual where modulo = $1 order by base', [modulo]),
    descontinuados: (await db.q<{ codigo: string }>('select codigo from descontinuados where modulo = $1', [modulo])).map(r => r.codigo),
  };
}
export async function asignarColumna(db: Db, nombre: string, destino: { tiendaId: number } | 'ignorar' | 'quitar') {
  const n = nombre.trim().toUpperCase();
  if (destino === 'ignorar') await db.q('insert into columnas_ignoradas (nombre) values ($1) on conflict do nothing', [n]);
  else if (destino === 'quitar') { await db.q('delete from columnas_ignoradas where nombre = $1', [n]); await db.q('update tiendas set alias = array_remove(alias, $1)', [n]); }
  else await db.q('update tiendas set alias = array_append(array_remove(alias, $1), $1) where id = $2', [n, destino.tiendaId]);
}

/** Vuelve a leer los archivos guardados de una carga con los ajustes actuales; crea una carga nueva. */
/** Las cargas cuyas ventas bajó el bot sin fechas se guardaron con el período de la regla de entonces; al cambiar la
 *  regla (por ejemplo a los «Meses» del ERP) se corrige el período de cada una según el día en que llegó. */
export async function corregirPeriodoBot(db: Db, periodo: (dia: Date) => { desde: string; hasta: string }) {
  const rows = await db.q<{ id: number; creado: string }>("select id, creado from cargas where origen = 'bot'");
  for (const r of rows) {
    const { desde, hasta } = periodo(new Date(r.creado));
    const dias = Math.round((Date.parse(hasta) - Date.parse(desde)) / 86400_000) + 1;
    await db.q('update cargas set desde = $2, hasta = $3, dias = $4 where id = $1', [r.id, desde, hasta, dias]);
  }
  return rows.length;
}

export async function reprocesar(db: Db, id: number) {
  const [c] = await db.q<{ modulo: Modulo; desde: string | null; hasta: string | null; dias: number; nombre_ventas: string; nombre_existencia: string; archivo_ventas: Uint8Array; archivo_existencia: Uint8Array; resumen: { revision?: Record<string, boolean> | null } }>(
    'select modulo, desde::text as desde, hasta::text as hasta, dias, nombre_ventas, nombre_existencia, archivo_ventas, archivo_existencia, resumen from cargas where id = $1', [id]);
  if (!c) throw Object.assign(new Error('Carga no encontrada'), { statusCode: 404 });
  return guardarCarga(db, { modulo: c.modulo, desde: c.desde, hasta: c.hasta, dias: c.dias, revision: c.resumen?.revision ?? null, conservarPedido: true,
    ventas: { nombre: c.nombre_ventas, datos: new Uint8Array(c.archivo_ventas) }, existencia: { nombre: c.nombre_existencia, datos: new Uint8Array(c.archivo_existencia) } });
}

/* ---------------- borrar datos (Ajustes → «Borrar datos») ---------------- */
/** Qué se puede borrar. Las tiendas, sus rutas y los usuarios no se tocan nunca: son la base de la app. */
export const PARTES_BORRABLES = {
  reportes: 'Reportes cargados (ventas, existencia y lista de precios del ERP) y lo que sale de ellos',
  pedidos: 'Pedidos y su historial de envíos',
  precios: 'Suplidores, sus precios, las listas por foto (y las fotos traídas de WhatsApp), la papelera y lo que la app recuerda de «Por revisar»',
  decisiones: 'Decisiones guardadas: grupos de colores, descontinuados, sustitutos, accesorios enlazados y columnas ignoradas',
  registro: 'Registro de eventos',
  habitos: 'Reparto aprendido: tus distribuciones leídas, lo aprendido de los pedidos y las ventas por mes',
} as const;
export type ParteBorrable = keyof typeof PARTES_BORRABLES;

export async function borrarDatos(db: Db, partes: ParteBorrable[]) {
  const p = new Set(partes);
  await db.tx(async q => {
    if (p.has('pedidos')) await q('delete from pedidos');                                   // con sus líneas y revisados
    if (p.has('reportes')) {
      await q('delete from cargas');                                                          // con filas, traslados y decisiones de parados
      await q('delete from articulos');
      await q('delete from erp_precios'); await q('delete from erp_costos'); await q('delete from erp_listas');
    }
    if (p.has('precios')) { await q('delete from whatsapp_fotos'); await q('delete from precio_fuentes'); await q('delete from precio_memoria'); await q(`delete from papelera where tipo = 'suplidor'`); }   // con items, historial y listas por foto
    if (p.has('decisiones')) for (const t of ['grupos_manual', 'descontinuados', 'sustitutos', 'enlaces_accesorios', 'columnas_ignoradas']) await q(`delete from ${t}`);
    if (p.has('registro')) await q('delete from eventos');
    if (p.has('habitos')) for (const t of ['reparto_habitos', 'ventas_mes', 'ventas_marca', 'marca_articulo']) await q(`delete from ${t}`);
  });
  if (!p.has('registro')) await registrar(db, 'datos_borrados', '', { partes });
}
