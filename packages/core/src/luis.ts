/* Conexión con la web de Luis: lo que se le envía y lo que se recibe (ver docs/api-luis.md).
   Aquí solo hay formatos y validaciones; quien llama a la API es el servidor (apps/server/src/luis.ts). */
import { indiceCodigos } from './enlaces.ts';
import { nombreTraslado, type Traslado } from './calculo.ts';
import type { Contexto, Modelo, Modulo, Tienda } from './tipos.ts';

/** Una fila de PUT /sugerencias. desde y hacia van con el nombre exacto del ERP. */
export interface SugerenciaLuis { codigo: string; desde: string; hacia: string; cantidad: number; modelo?: string; nota?: string }

export const LUIS_MAX_FILAS = 3000;
export const LUIS_MAX_NOTA = 300;
export const LUIS_MAX_CANTIDAD = 999;
export const imeiValido = (x: unknown): x is string => typeof x === 'string' && /^\d{15}$/.test(x);

const llave = (s: SugerenciaLuis) => `${s.codigo}|${s.desde.toUpperCase()}|${s.hacia.toUpperCase()}`;

/** Junta las filas repetidas (mismo código, salida y llegada) sumando la cantidad, y quita las de cantidad 0. */
export function unirSugerencias(filas: SugerenciaLuis[]): SugerenciaLuis[] {
  const m = new Map<string, SugerenciaLuis>();
  for (const f of filas) {
    if (!(f.cantidad > 0)) continue;
    const k = llave(f), ya = m.get(k);
    if (ya) ya.cantidad += f.cantidad;
    else m.set(k, { ...f });
  }
  return [...m.values()];
}

/** Convierte los traslados del Asistente al formato de Luis: cantidad elegida (q), nombre del ERP, repetidos sumados, sin los de 0. */
export function sugerenciasParaLuis(tiendas: Tienda[], movs: { g: Modelo; m: Traslado }[]): SugerenciaLuis[] {
  return unirSugerencias(movs.filter(x => x.m.q > 0 && tiendas[x.m.de] && tiendas[x.m.a]).map(({ g, m }) => ({
    codigo: m.codigo,
    desde: tiendas[m.de].erp,
    hacia: tiendas[m.a].erp,
    cantidad: m.q,
    modelo: `${nombreTraslado(g, m)} ${m.color}`.trim().slice(0, 200),
    ...(m.motivo ? { nota: m.motivo.slice(0, LUIS_MAX_NOTA) } : {}),
  })));
}

/** Revisa una lista antes de enviarla. Devuelve el primer problema (con el número de fila, desde 1) o null. */
export function problemaSugerencias(filas: unknown): string | null {
  if (!Array.isArray(filas)) return 'La lista de sugerencias no es válida.';
  if (filas.length > LUIS_MAX_FILAS) return `Son ${filas.length} filas: Luis acepta hasta ${LUIS_MAX_FILAS}.`;
  const vistas = new Set<string>();
  for (let i = 0; i < filas.length; i++) {
    const f = filas[i] as Partial<SugerenciaLuis>, n = `Fila ${i + 1}`;
    if (!f || typeof f !== 'object') return `${n}: no es válida.`;
    if (typeof f.codigo !== 'string' || !f.codigo.trim() || f.codigo.length > 40) return `${n}: falta el código.`;
    if (typeof f.desde !== 'string' || !f.desde.trim() || f.desde.length > 80) return `${n}: falta la tienda de salida.`;
    if (typeof f.hacia !== 'string' || !f.hacia.trim() || f.hacia.length > 80) return `${n}: falta la tienda de llegada.`;
    if (f.desde.trim().toUpperCase() === f.hacia.trim().toUpperCase()) return `${n}: sale y llega a la misma tienda.`;
    if (!Number.isInteger(f.cantidad) || f.cantidad! < 1 || f.cantidad! > LUIS_MAX_CANTIDAD) return `${n}: la cantidad tiene que ser de 1 a ${LUIS_MAX_CANTIDAD}.`;
    if (f.modelo != null && (typeof f.modelo !== 'string' || f.modelo.length > 200)) return `${n}: el nombre del modelo es muy largo.`;
    if (f.nota != null && (typeof f.nota !== 'string' || f.nota.length > LUIS_MAX_NOTA)) return `${n}: la nota pasa de ${LUIS_MAX_NOTA} letras.`;
    const k = llave(f as SugerenciaLuis);
    if (vistas.has(k)) return `${n}: repite el mismo código, salida y llegada.`;
    vistas.add(k);
  }
  return null;
}

/* ---------- lo que devuelve la API de Luis (solo los campos que usa el Asistente) ---------- */

export type OrigenLuis = 'manual' | 'jackson' | 'redistribucion';
export type EstadoTrasladoLuis = 'pendiente' | 'hecho' | 'cancelado';
export interface TrasladoLuis {
  id: number | string; origen: OrigenLuis; codigo?: string | null; modelo?: string | null;
  desde: string; hacia: string; cantidad: number; imei: string | null; imeis?: string[];
  nota?: string | null; estado: EstadoTrasladoLuis; creado_por: string; quien?: string | null;
  choque?: boolean; en_ruta?: boolean; aprobada?: boolean; urgente?: boolean; creado?: string | null;
  /** quién lo marcó como hecho (`luis`, `carlos`, `jackson`) y cuándo cambió por última vez */
  hecho_por?: string | null; quien_hecho?: string | null; actualizado?: string | null;
}
export interface VencimientoLuis {
  imei: string; codigo?: string | null; modelo: string; tienda: string; en_tienda: boolean;
  dias: number | null; quedan?: number | null; estado: 'ok' | 'por-vencer' | 'vencido' | 'agregado';
  marca: { marca: string; texto: string; nota?: string; por?: string; quien: string; fecha: string } | null;
  traslados: { id: number | string; desde: string; hacia: string; creado_por: string }[];
}
/** Respuesta de GET /vencimientos: el reporte de consignación cargado, los días de alerta y vencido, y los equipos. */
export interface VencimientosLuis {
  carga?: { archivo?: string | null; fecha_carga?: string | null } | null; alerta?: number | null; maximo?: number | null;
  equipos: VencimientoLuis[];
}
/** Lo que está vencido o por vencer en tienda de un código (para marcarlo en Compra). */
export interface VencerCodigo {
  vencidos: number; porVencer: number; maxDias: number | null;
  tiendas: { tienda: string; vencidos: number; porVencer: number }[];
}
/** Agrupa por código los equipos en tienda que están vencidos o por vencer. Los que están bien o fuera de tienda no cuentan. */
export function vencerPorCodigo(equipos: VencimientoLuis[]): Map<string, VencerCodigo> {
  const out = new Map<string, VencerCodigo>();
  for (const v of equipos) {
    if (!v.en_tienda || !v.codigo || (v.estado !== 'vencido' && v.estado !== 'por-vencer')) continue;
    const k = String(v.codigo).trim();
    const r = out.get(k) ?? { vencidos: 0, porVencer: 0, maxDias: null, tiendas: [] };
    const venc = v.estado === 'vencido' ? 1 : 0;
    r.vencidos += venc; r.porVencer += 1 - venc;
    if (v.dias != null) r.maxDias = Math.max(r.maxDias ?? 0, v.dias);
    const t = r.tiendas.find(x => x.tienda === v.tienda);
    if (t) { t.vencidos += venc; t.porVencer += 1 - venc; } else r.tiendas.push({ tienda: v.tienda, vencidos: venc, porVencer: 1 - venc });
    out.set(k, r);
  }
  for (const r of out.values()) r.tiendas.sort((a, b) => b.vencidos + b.porVencer - a.vencidos - a.porVencer);
  return out;
}

export interface AvisoLuis { id: number; fecha: string; sistema: string; quien: string; tipo: string; imei: string | null; traslado_id: number | string | null; texto: string }
export interface RespuestaSugerencias { recibidas: number; equipos: number; cambiaron: boolean }

/* ---------- lo que ya se hizo ---------- */

/** Clave para comparar un traslado del Asistente con uno de Luis: código + tienda que da + tienda que recibe (nombres del ERP). */
export const claveLuis = (codigo: string, desde: string, hacia: string) => `${codigo}|${desde.trim().toUpperCase()}|${hacia.trim().toUpperCase()}`;
export interface HechoLuis {
  quien: string; cuando: string | null; origen: OrigenLuis;
  /** lo que se hizo, tal como lo tiene Luis (cantidad sumada si hay varias filas) */
  fila: SugerenciaLuis;
}

/** Los traslados por modelo (sugerencias de Jackson o Redistribución) que Luis, Carlos o Jackson marcaron como hechos.
 *  Solo cuentan los marcados después de cargar el reporte que se está mirando: los de antes ya salen en ese reporte. */
export function hechosDeLuis(lista: TrasladoLuis[], cargaCreada: string | null): Map<string, HechoLuis> {
  const corte = cargaCreada ? Date.parse(cargaCreada) : NaN, out = new Map<string, HechoLuis>();
  for (const t of lista) {
    if (t.estado !== 'hecho' || t.origen === 'manual' || !t.codigo || !t.desde || !t.hacia) continue;
    const cuando = t.actualizado ?? null;
    if (cuando && !isNaN(corte) && Date.parse(cuando) < corte) continue;
    const k = claveLuis(t.codigo, t.desde, t.hacia), ya = out.get(k);
    if (ya) ya.fila.cantidad += t.cantidad || 0;
    else out.set(k, { quien: t.quien_hecho || t.hecho_por || '', cuando, origen: t.origen,
      fila: { codigo: t.codigo, desde: t.desde, hacia: t.hacia, cantidad: t.cantidad || 0, ...(t.modelo ? { modelo: t.modelo.slice(0, 200) } : {}) } });
  }
  return out;
}

/** Identificador válido para PUT /traslados/hecho: número (por IMEI) o texto «r:…» / «j:…» (sugerido). */
export const idTrasladoValido = (x: unknown): boolean =>
  (typeof x === 'number' && Number.isInteger(x) && x > 0) || (typeof x === 'string' && (/^\d{1,10}$/.test(x) || (/^[rj]:/.test(x) && x.length <= 300 && ![...x].some(c => c.charCodeAt(0) < 32))));

/* ---------------- traslados que Jackson aceptó ----------------
   «Qué mover» solo sugiere. Lo que Jackson acepta (con la cantidad que elige) se guarda, y eso es lo único que va a Luis.
   Se guarda sin carga: sigue aceptado hasta que lo quita (una carga nueva no lo borra). */
export interface TrasladoAceptado {
  modulo: Modulo; codigo: string; de: number; a: number;   // de y a: id de tienda
  cantidad: number; modelo: string | null; motivo: string | null; actualizado?: string;
}
export const claveAceptado = (modulo: string, codigo: string, deId: number, aId: number) => `${modulo}|${codigo}|${deId}|${aId}`;

/** Lo aceptado (de todos los módulos) en el formato de PUT /sugerencias de Luis. */
export function sugerenciasDeAceptados(tiendas: Tienda[], acc: TrasladoAceptado[]): SugerenciaLuis[] {
  const porId = new Map(tiendas.map(t => [t.id, t]));
  return unirSugerencias(acc.flatMap(x => {
    const d = porId.get(x.de), a = porId.get(x.a);
    if (!d || !a || !(x.cantidad > 0)) return [];
    return [{ codigo: x.codigo, desde: d.erp, hacia: a.erp, cantidad: Math.min(LUIS_MAX_CANTIDAD, Math.round(x.cantidad)),
      ...(x.modelo ? { modelo: x.modelo.slice(0, 200) } : {}), ...(x.motivo ? { nota: x.motivo.slice(0, LUIS_MAX_NOTA) } : {}) }];
  }));
}

/** Los aceptados de un módulo como traslados de esta app (para la lista, el correo y el Excel). Los de modelos que ya no
 *  están en la carga salen con g = null. */
export function movsAceptados(ctx: Contexto, modelos: Modelo[], acc: TrasladoAceptado[]): { g: Modelo | null; m: Traslado; x: TrasladoAceptado }[] {
  const porCodigo = indiceCodigos(modelos);
  return acc.flatMap(x => {
    const de = ctx.tiendas.findIndex(t => t.id === x.de), a = ctx.tiendas.findIndex(t => t.id === x.a);
    if (de < 0 || a < 0) return [];
    const gv = porCodigo.get(x.codigo), r = ctx.ruta(de, a);
    return [{ g: gv?.g ?? null, x, m: { codigo: x.codigo, color: gv?.parte?.color ?? gv?.v.color ?? '', hex: gv?.v.hex ?? '#999999', de, a, q: x.cantidad, sugerido: x.cantidad,
      km: r.km, min: r.min, real: r.real, motivo: x.motivo ?? '', destino: 'ok', ...(gv ? { variante: gv.v.codigo } : {}), ...(gv?.parte ? { nombre: gv.parte.nombre } : {}) } }];
  });
}

/* ---------------- devolver a Claro ----------------
   Un equipo de consignación por vencer se devuelve a una oficina central de Claro (Santiago o Santo Domingo).
   Las oficinas son tiendas «especiales» (no venden, no reciben compra ni sugerencias): por ahora SIMULADAS,
   con una ubicación aproximada. Cada devolución es un IMEI; sale en la Ruta y va a Luis con los IMEI en la nota. */
export const OFICINAS_CLARO = [
  { erp: 'OFICINA CLARO SANTIAGO', corto: 'Oficina Claro Santiago', zona: 'Norte' as const, ciudad: 'Santiago', lat: 19.4517, lng: -70.6970 },
  { erp: 'OFICINA CLARO SANTO DOMINGO', corto: 'Oficina Claro Santo Domingo', zona: 'Metro' as const, ciudad: 'Santo Domingo', lat: 18.4870, lng: -69.9400 },
];
export const esOficinaClaro = (erp?: string | null) => !!erp && OFICINAS_CLARO.some(o => o.erp === erp.trim().toUpperCase());
export const NOTA_DEVOLUCION = 'Devolver a Claro (por vencer)';

export interface DevolucionClaro { imei: string; codigo: string; modelo: string | null; de: number; a: number; quedan: number | null; creado?: string }

/** La oficina de Claro más cercana a una tienda (por la ruta; si no hay ruta guardada, en línea recta). */
export function oficinaMasCercana(ctx: Contexto, deIdx: number): number {
  const ofs = ctx.tiendas.map((t, i) => esOficinaClaro(t.erp) ? i : -1).filter(i => i >= 0);
  if (!ofs.length || deIdx < 0) return -1;
  return ofs.reduce((mejor, i) => ctx.ruta(deIdx, i).km < ctx.ruta(deIdx, mejor).km ? i : mejor);
}

/** Las devoluciones como filas para Luis: una por modelo, tienda y oficina, con los IMEI en la nota. */
export function sugerenciasDeDevoluciones(tiendas: Tienda[], ds: DevolucionClaro[]): SugerenciaLuis[] {
  const porId = new Map(tiendas.map(t => [t.id, t]));
  const grupos = new Map<string, { d: Tienda; a: Tienda; x: DevolucionClaro; imeis: string[] }>();
  for (const x of ds) {
    const d = porId.get(x.de), a = porId.get(x.a);
    if (!d || !a) continue;
    const k = `${x.codigo}|${d.id}|${a.id}`, g = grupos.get(k);
    if (g) g.imeis.push(x.imei); else grupos.set(k, { d, a, x, imeis: [x.imei] });
  }
  return [...grupos.values()].map(({ d, a, x, imeis }) => ({
    codigo: x.codigo, desde: d.erp, hacia: a.erp, cantidad: Math.min(LUIS_MAX_CANTIDAD, imeis.length),
    ...(x.modelo ? { modelo: x.modelo.slice(0, 200) } : {}),
    nota: `${NOTA_DEVOLUCION} · IMEI ${imeis.join(', ')}`.slice(0, LUIS_MAX_NOTA),
  }));
}

/* ---------------- la Ruta de Jackson: los tres módulos juntos ----------------
   Una sola lista (la arma el servidor) para la Ruta y para «Enviar a Luis»: así lo que ves es lo que le llega. */
export interface ItemRuta {
  modulo: Modulo; tipo: 'traslado' | 'pedido' | 'devolucion';
  codigo: string; nombre: string; color: string; hex: string;
  de: number; a: number;                 // id de tienda
  cantidad: number;
  modeloLuis: string | null; nota: string | null;   // como va a Luis
  imei?: string;                          // solo en devoluciones
}

/** La lista de la Ruta en el formato de Luis: traslados y compra tal cual; las devoluciones juntas por modelo con los IMEI en la nota. */
export function sugerenciasDeRuta(tiendas: Tienda[], items: ItemRuta[]): SugerenciaLuis[] {
  const porId = new Map(tiendas.map(t => [t.id, t]));
  const filas: SugerenciaLuis[] = items.filter(i => i.tipo !== 'devolucion').flatMap(i => {
    const d = porId.get(i.de), a = porId.get(i.a);
    if (!d || !a || !(i.cantidad > 0)) return [];
    return [{ codigo: i.codigo, desde: d.erp, hacia: a.erp, cantidad: Math.min(LUIS_MAX_CANTIDAD, Math.round(i.cantidad)),
      ...(i.modeloLuis ? { modelo: i.modeloLuis.slice(0, 200) } : {}), ...(i.nota ? { nota: i.nota.slice(0, LUIS_MAX_NOTA) } : {}) }];
  });
  const devs: DevolucionClaro[] = items.filter(i => i.tipo === 'devolucion' && i.imei).map(i => ({ imei: i.imei!, codigo: i.codigo, modelo: i.modeloLuis, de: i.de, a: i.a, quedan: null }));
  return unirSugerencias([...filas, ...sugerenciasDeDevoluciones(tiendas, devs)]);
}

/* ---------------- la ruta de Luis (GET /mover) ----------------
   La ruta la calcula la web de Luis: es la única, la que ven Luis, Jackson y Carlos. Aquí solo se lee. */
export interface ItemRutaLuis { traslado_id: string | number; imei: string | null; imeis?: string[]; modelo: string; cantidad: number; origen: string; quien?: string; hacia?: string; desde?: string }
export interface LugarLuis { tienda: string; corto?: string; lat?: number | null; lng?: number | null; direccion?: string | null }
export interface ParadaLuis extends LugarLuis { paso: number; min: number; km: number; real?: boolean; buscar: ItemRutaLuis[]; dejar: ItemRutaLuis[]; en_carro: number }
export interface RutaZonaLuis {
  zona: string; nombre: string; inicio?: LugarLuis | null; paradas: ParadaLuis[]; traslados: number; equipos: number;
  vuelta?: { min: number; km: number; real?: boolean } | null; min: number; km: number; exacta?: boolean;
  uno_por_uno?: { min: number; km: number } | null; calculada?: string | null; calculando?: boolean;
}
export interface FaltanteLuis { codigo: string; modelo: string; desde: string; piden: number; hay: number; por: { quien: string; cantidad: number }[] }
export interface MoverLuis {
  rutas: RutaZonaLuis[]; pendientes?: number; faltantes?: FaltanteLuis[]; equipos?: number; nota?: string | null;
  calculada?: string | null; calculando?: boolean;
  reportes?: { luis?: Record<string, string | null> | null; jackson?: Record<string, string | null> | null; coinciden?: boolean | null; aviso?: string | null } | null;
}
/** traslado_id de una sugerencia de Jackson en la ruta: «j:CODIGO:DESDE:HACIA». */
export function claveDeIdJackson(id: string | number): string | null {
  if (typeof id !== 'string' || !id.startsWith('j:')) return null;
  const [, codigo, desde, hacia] = id.split(':');
  return codigo && desde && hacia ? claveLuis(codigo, desde, hacia) : null;
}
