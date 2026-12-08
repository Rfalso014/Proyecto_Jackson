/* Reparto aprendido: guarda lo que dicen las distribuciones de la persona (sus Excel y los repartos que cambia a mano
   en la app) y las ventas por mes, y arma el perfil que usa el cálculo. */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import {
  aprenderTiendas, armarPerfil, esDistribucionReal, fechaDeNombre, indicesMarca, indicesMes, marcaDeNombre, leerDistribucion, leerVentasDetalle, porModulo, resumirHabitos, temporada,
  tipoDistribucion, type ArticuloDistribuido, type Habito, type Modulo, type Perfil, type PerfilTienda, type RegistroHabito, type Tienda, type VentaMes,
} from '@baldera/core';
import type { Db } from './db.ts';

export interface ConfigReparto { sesgo: boolean; muestras: boolean; temporada: boolean }
const MODS: Modulo[] = ['claro', 'ep', 'acc'];
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
/** Tiendas marcadas «ignorar» en Ajustes (cerradas o que no cuentan): se saltan sin avisar. */
const ignoradas = async (db: Db) => new Set((await db.q<{ nombre: string }>('select nombre from columnas_ignoradas')).map(r => norm(r.nombre)));

export async function config(db: Db, modulo: Modulo): Promise<ConfigReparto> {
  const [c] = await db.q<ConfigReparto>('select sesgo, muestras, temporada from reparto_config where modulo = $1', [modulo]);
  return c ?? { sesgo: true, muestras: true, temporada: true };
}
export async function guardarConfig(db: Db, modulo: Modulo, c: Partial<ConfigReparto>) {
  const a = { ...await config(db, modulo), ...Object.fromEntries(Object.entries(c).filter(([k, v]) => ['sesgo', 'muestras', 'temporada'].includes(k) && typeof v === 'boolean')) };
  await db.q(`insert into reparto_config (modulo, sesgo, muestras, temporada) values ($1,$2,$3,$4)
    on conflict (modulo) do update set sesgo = excluded.sesgo, muestras = excluded.muestras, temporada = excluded.temporada`, [modulo, a.sesgo, a.muestras, a.temporada]);
  return a;
}

async function guardarHabitos(q: Db['q'], fuente: 'excel' | 'app', referencia: string, fecha: string, modulo: Modulo, hab: Map<number, Habito>) {
  await q('delete from reparto_habitos where fuente = $1 and referencia = $2 and modulo = $3', [fuente, referencia, modulo]);
  for (const [tid, h] of hab) await q(`insert into reparto_habitos (fuente, referencia, fecha, modulo, tienda_id, recibe, tocaba, sin_venta, muestras) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [fuente, referencia, fecha, modulo, tid, h.recibe, h.tocaba, h.sinVenta, h.muestras]);
}

/* ---------------- distribuciones de Excel ---------------- */
export interface ResultadoImportar { archivos: number; distribuciones: number; articulos: Record<string, number>; saltados: string[]; sinHoja: string[]; errores: string[]; desconocidas: string[]; desde: string | null; hasta: string | null; segundos: number }

/** Lee todos los .xlsx de una carpeta (y sus subcarpetas) o de un .zip. Los ya leídos se reemplazan (mismo nombre de archivo). */
export async function importarDistribuciones(db: Db, ruta: string, log: (m: string) => void = () => {}): Promise<ResultadoImportar> {
  const t0 = Date.now();
  ruta = ruta.trim().replace(/^"|"$/g, '');
  if (!ruta || !existsSync(ruta)) throw Object.assign(new Error('No encuentro esa carpeta o archivo .zip.'), { statusCode: 400 });
  let dir = ruta, temporal: string | null = null;
  if (statSync(ruta).isFile()) {
    if (!/\.zip$/i.test(ruta)) throw Object.assign(new Error('Elige una carpeta con los Excel de distribución, o un archivo .zip.'), { statusCode: 400 });
    temporal = mkdtempSync(join(tmpdir(), 'distribuciones-'));
    const r = spawnSync('tar', ['-xf', ruta, '-C', temporal], { windowsHide: true, encoding: 'utf-8' });
    if (r.status !== 0) { rmSync(temporal, { recursive: true, force: true }); throw new Error('No se pudo abrir el .zip: ' + (r.stderr || r.error?.message || '').slice(0, 300)); }
    dir = temporal;
  }
  try {
    const T = await db.q<Pick<Tienda, 'id' | 'erp' | 'alias'>>('select id, erp, alias from tiendas');
    const idDe = new Map<string, number>(); for (const t of T) for (const n of [t.erp, ...(t.alias ?? [])]) idDe.set(norm(n), t.id);
    const ign = await ignoradas(db);
    const archivos: { ruta: string; anio: number | null }[] = [];
    const recorrer = (d: string, anio: number | null, nivel: number) => {
      for (const f of readdirSync(d, { withFileTypes: true })) {
        const p = join(d, f.name);
        if (f.isDirectory() && nivel < 3) recorrer(p, /^(20\d\d)$/.test(f.name.trim()) ? +f.name.trim() : anio, nivel + 1);
        else if (f.isFile() && /\.xlsx$/i.test(f.name) && !f.name.startsWith('~$')) archivos.push({ ruta: p, anio });
      }
    };
    const anioRaiz = basename(ruta).match(/(?:^|\D)(20\d\d)(?:\D|$)/)?.[1];
    recorrer(dir, anioRaiz ? +anioRaiz : null, 0);
    const res: ResultadoImportar = { archivos: archivos.length, distribuciones: 0, articulos: {}, saltados: [], sinHoja: [], errores: [], desconocidas: [], desde: null, hasta: null, segundos: 0 };
    const desconocidas = new Set<string>();
    for (const [k, a] of archivos.entries()) {
      const nombre = basename(a.ruta);
      if (!esDistribucionReal(nombre)) { res.saltados.push(nombre); continue; }
      let d;
      try { d = leerDistribucion(readFileSync(a.ruta)); } catch (e) { res.errores.push(`${nombre}: ${(e as Error).message}`); continue; }
      if (!d) { res.sinHoja.push(nombre); continue; }
      const fecha = fechaDeNombre(nombre, a.anio) ?? statSync(a.ruta).mtime.toISOString().slice(0, 10);
      const arts: ArticuloDistribuido<number>[] = d.articulos.map(x => ({ ...x, t: x.t.flatMap(e => {
        const id = idDe.get(norm(e.tienda)); if (id == null) { if (!ign.has(norm(e.tienda))) desconocidas.add(e.tienda); return []; }
        return [{ ...e, tienda: id }];
      }) }));
      await db.tx(async q => {
        for (const [m, lista] of Object.entries(porModulo(arts, tipoDistribucion(nombre))) as [Modulo, ArticuloDistribuido<number>[]][]) {
          await guardarHabitos(q, 'excel', nombre, fecha, m, resumirHabitos(lista));
          res.articulos[m] = (res.articulos[m] ?? 0) + lista.length;
        }
      });
      res.distribuciones++;
      if (!res.desde || fecha < res.desde) res.desde = fecha; if (!res.hasta || fecha > res.hasta) res.hasta = fecha;
      if ((k + 1) % 20 === 0) log(`Distribuciones: ${k + 1} de ${archivos.length} archivos leídos`);
    }
    res.desconocidas = [...desconocidas].sort();
    res.segundos = Math.round((Date.now() - t0) / 1000);
    return res;
  } finally { if (temporal) rmSync(temporal, { recursive: true, force: true }); }
}

/* ---------------- análisis de ventas → temporada ---------------- */
export async function importarVentas(db: Db, datos: Uint8Array) {
  const v = leerVentasDetalle(datos);
  if (!v) throw Object.assign(new Error('Ese Excel no tiene la hoja «Datos» con Fecha, Categoría y Artículo (el detalle de «Equipos más vendidos»).'), { statusCode: 400 });
  // las tiendas vienen con su nombre corto («Sirena Sadhala», «AILA»): se buscan por nombre corto o por el del ERP sin «BCM/BCN»
  const T = await db.q<Pick<Tienda, 'id' | 'erp' | 'corto' | 'alias'>>('select id, erp, corto, alias from tiendas');
  const idDe = new Map<string, number>();
  for (const t of T) for (const n of [t.corto, t.erp, t.erp.replace(/^BC[MN]\s+/i, ''), ...(t.alias ?? [])]) idDe.set(norm(n), t.id);
  const ign = await ignoradas(db);
  const desconocidas = new Set<string>();
  await db.tx(async q => {
    for (const m of MODS) {
      if (!v.meses[m].length) continue;
      await q('delete from ventas_mes where modulo = $1', [m]);
      for (const x of v.meses[m]) await q('insert into ventas_mes (modulo, mes, unidades, dias) values ($1,$2,$3,$4)', [m, x.mes, x.unidades, x.dias]);
      await q('delete from ventas_marca where modulo = $1', [m]);
      const suma = new Map<string, number>();
      for (const x of v.marcas[m]) {
        const id = idDe.get(norm(x.tienda)); if (id == null) { if (!ign.has(norm(x.tienda))) desconocidas.add(x.tienda); continue; }
        const k = `${id}|${x.marca}`; suma.set(k, (suma.get(k) ?? 0) + x.unidades);
      }
      for (const [k, u] of suma) { const [id, marca] = [Number(k.slice(0, k.indexOf('|'))), k.slice(k.indexOf('|') + 1)];
        await q('insert into ventas_marca (modulo, tienda_id, marca, unidades) values ($1,$2,$3,$4)', [m, id, marca, u]); }
      await q('delete from marca_articulo where modulo = $1', [m]);
      for (const [codigo, marca] of Object.entries(v.articulos[m])) await q('insert into marca_articulo (modulo, codigo, marca) values ($1,$2,$3)', [m, codigo, marca]);
    }
  });
  return { ...Object.fromEntries(MODS.map(m => [m, { meses: v.meses[m].length, unidades: v.meses[m].reduce((a, x) => a + x.unidades, 0) }])), tiendasDesconocidas: [...desconocidas].sort() };
}

/* ---------------- lo que se aprende del pedido en curso ---------------- */
/** Lo que la persona escribió a mano en «Enviar». Se llama cada vez que se guarda el pedido: lo de ese pedido se reemplaza.
 *  - Solo cuentan las tiendas que tocó (`tocadas`): las que siguen con el reparto sugerido o en 0 sin tocar no las aceptó.
 *  - Un color donde todo lo tocado quedó en 0 no cuenta como distribución.
 *  Lo vendido y la existencia de cada tienda salen de la carga en uso. */
export async function aprenderDePedido(db: Db, modulo: Modulo, pedidoId: number, lineas: { codigo: string; reparto: Record<string, number> | null; tocadas?: string[] | null }[],
  an: { tiendas: Tienda[]; modelos: { variantes: { codigo: string; nombre: string; s: [number, number][] }[] }[] }) {
  const arts: ArticuloDistribuido<number>[] = [];
  for (const l of lineas) {
    const tocadas = new Set(l.reparto ? l.tocadas ?? [] : []); if (!tocadas.size) continue;
    const x = an.modelos.flatMap(g => g.variantes).find(v => v.codigo === l.codigo); if (!x) continue;
    const t = an.tiendas.flatMap((ti, i) => ti.activa && !ti.especial && ti.zona !== 'Almacén' && tocadas.has(String(ti.id))
      ? [{ tienda: ti.id, v: Math.max(0, x.s[i]?.[0] ?? 0), e: x.s[i]?.[1] ?? 0, q: Math.max(0, Number(l.reparto![String(ti.id)]) || 0) }] : []);
    if (t.some(e => e.q > 0)) arts.push({ codigo: l.codigo, nombre: x.nombre, t });
  }
  // guardarHabitos borra lo anterior de este pedido: si ya no queda nada tuyo, se olvida
  await db.tx(q => guardarHabitos(q, 'app', `pedido ${pedidoId}`, new Date().toISOString().slice(0, 10), modulo, resumirHabitos(arts)));
  return arts.length;
}

/* ---------------- perfil ---------------- */
async function tiendasAprendidas(db: Db, modulo: Modulo): Promise<{ tiendas: Record<number, PerfilTienda>; fuentes: { fuente: string; n: number; desde: string; hasta: string }[] }> {
  const regs = await db.q<RegistroHabito>(`select fecha::text as fecha, tienda_id as "tiendaId", recibe, tocaba, sin_venta as "sinVenta", muestras from reparto_habitos where modulo = $1`, [modulo]);
  const fuentes = await db.q<{ fuente: string; n: number; desde: string; hasta: string }>(
    `select fuente, count(distinct referencia)::int as n, min(fecha)::text as desde, max(fecha)::text as hasta from reparto_habitos where modulo = $1 group by fuente order by fuente`, [modulo]);
  return { tiendas: aprenderTiendas(regs.map(r => ({ ...r, recibe: Number(r.recibe), tocaba: Number(r.tocaba) }))), fuentes };
}
async function ventasMes(db: Db, modulo: Modulo) {
  return db.q<VentaMes>('select mes, unidades, dias from ventas_mes where modulo = $1 order by mes', [modulo]);
}
async function marcasTiendas(db: Db, modulo: Modulo) {
  return indicesMarca(await db.q<{ tiendaId: number; marca: string; unidades: number }>('select tienda_id as "tiendaId", marca, unidades from ventas_marca where modulo = $1', [modulo]));
}
/** Marca de cada artículo de la carga: la del análisis de ventas; si no salió ahí, por su nombre. */
async function marcasArticulos(db: Db, modulo: Modulo, arts: { codigo: string; nombre: string }[]) {
  const conocidas = new Map((await db.q<{ codigo: string; marca: string }>('select codigo, marca from marca_articulo where modulo = $1', [modulo])).map(r => [r.codigo, r.marca]));
  const lista = [...new Set(conocidas.values())];
  const out: Record<string, string> = {};
  for (const a of arts) { const m = conocidas.get(a.codigo) ?? marcaDeNombre(a.nombre, lista); if (m) out[a.codigo] = m; }
  return out;
}

/** Perfil que usa el cálculo para la carga indicada (con los interruptores aplicados). */
export async function perfil(db: Db, modulo: Modulo, carga: { desde: string | null; hasta: string | null }, cob: number, arts: { codigo: string; nombre: string }[] = []): Promise<Perfil | null> {
  const [{ tiendas }, vm, c, indices] = await Promise.all([tiendasAprendidas(db, modulo), ventasMes(db, modulo), config(db, modulo), marcasTiendas(db, modulo)]);
  return armarPerfil(tiendas, temporada(indicesMes(vm), carga.desde, carga.hasta, cob), c, { indices, deArticulo: Object.keys(indices).length ? await marcasArticulos(db, modulo, arts) : {} });
}

/** Todo lo aprendido, para Ajustes (aunque esté apagado). */
export async function resumen(db: Db, modulo: Modulo, cob: number) {
  const [{ tiendas, fuentes }, vm, c, marcas] = await Promise.all([tiendasAprendidas(db, modulo), ventasMes(db, modulo), config(db, modulo), marcasTiendas(db, modulo)]);
  const [carga] = await db.q<{ desde: string | null; hasta: string | null }>('select desde::text as desde, hasta::text as hasta from cargas where modulo = $1 and colocada order by creado desc limit 1', [modulo]);
  const ind = indicesMes(vm);
  return { config: c, fuentes, tiendas, ventas: vm, indices: ind, temporada: carga ? temporada(ind, carga.desde, carga.hasta, cob) : { factor: 1, txt: null }, carga: carga ?? null, marcas };
}

export type QueOlvidar = 'excel' | 'app' | 'ventas';
export async function olvidar(db: Db, modulo: Modulo, que: QueOlvidar) {
  if (que === 'ventas') for (const t of ['ventas_mes', 'ventas_marca', 'marca_articulo']) await db.q(`delete from ${t} where modulo = $1`, [modulo]);
  else await db.q('delete from reparto_habitos where modulo = $1 and fuente = $2', [modulo, que]);
}
