/* Ruta de traslados: en qué orden pasar por las tiendas para recoger y dejar los equipos con el menor tiempo de camino.
   La única regla es recoger antes de dejar. En una tienda se puede dejar y recoger en la misma parada.
   Hasta 16 puntos (tienda donde se recoge / tienda donde se deja) prueba todos los órdenes; con más, busca uno muy bueno. */
import type { FnRuta, Tienda, Zona } from './tipos.ts';

/** Algo que hay que llevar de una tienda a otra (índices en ctx.tiendas). */
export interface Encargo { de: number; a: number }
export interface Tramo { min: number; km: number; real: boolean }
export interface Parada extends Tramo {
  tienda: number;
  /** índices de los encargos que se recogen / se dejan aquí */
  recoge: number[];
  deja: number[];
  extra: boolean;                    // parada que se pidió aunque no se mueva nada
}
export interface PlanRuta {
  inicio: number | null;             // tienda de salida (null = empieza en la primera parada)
  paradas: Parada[];                 // cada una con el tramo desde la anterior (o desde la salida)
  vuelta: Tramo | null;              // de la última parada a la salida
  min: number; km: number;           // solo manejando
  exacta: boolean;                   // true = se probaron todos los órdenes
  unoPorUno: { min: number; km: number };   // si se hace un traslado tras otro, en el orden de la lista
}
export interface OpcionesRuta {
  inicio: number | null; volver: boolean;
  /** tiendas por las que hay que pasar aunque no se mueva nada */
  extras?: number[];
  /** hasta cuántos puntos se prueban todos los órdenes (para pruebas) */
  exactaHasta?: number;
}

const EXACTA_HASTA = 16;

interface Punto { tienda: number; tipo: 'r' | 'd' | 'x' }

export function planearRuta(encargos: Encargo[], ruta: FnRuta, op: OpcionesRuta): PlanRuta {
  const volver = op.volver && op.inicio != null;
  const vacio: PlanRuta = { inicio: op.inicio, paradas: [], vuelta: null, min: 0, km: 0, exacta: true, unoPorUno: { min: 0, km: 0 } };
  const extras = [...new Set(op.extras ?? [])].filter(t => t !== op.inicio);
  if (!encargos.length && !extras.length) return vacio;

  // puntos: una «recogida» por tienda que envía y una «entrega» por tienda que recibe
  const puntos: Punto[] = [], idx = new Map<string, number>();
  const punto = (tienda: number, tipo: Punto['tipo']) => {
    const k = tipo + tienda;
    let i = idx.get(k);
    if (i === undefined) { i = puntos.length; idx.set(k, i); puntos.push({ tienda, tipo }); }
    return i;
  };
  const antes: number[][] = [];   // antes[j] = puntos que tienen que ir antes que j
  for (const e of encargos) {
    const r = punto(e.de, 'r'), d = punto(e.a, 'd');
    if (!(antes[d] ||= []).includes(r)) antes[d].push(r);
  }
  for (const t of extras) punto(t, 'x');
  const n = puntos.length;
  const c = (i: number, j: number) => puntos[i].tienda === puntos[j].tienda ? 0 : ruta(puntos[i].tienda, puntos[j].tienda).min;
  const desde = (j: number) => op.inicio == null ? 0 : op.inicio === puntos[j].tienda ? 0 : ruta(op.inicio, puntos[j].tienda).min;
  const hasta = (j: number) => !volver ? 0 : op.inicio === puntos[j].tienda ? 0 : ruta(puntos[j].tienda, op.inicio!).min;

  const limite = op.exactaHasta ?? EXACTA_HASTA;
  const orden = n <= limite ? exacta(n, antes, c, desde, hasta) : aproximada(n, antes, c, desde, hasta);

  // juntar puntos seguidos de la misma tienda en una parada
  const paradas: Parada[] = [];
  const paradaDe: number[] = [];   // en qué parada queda cada punto
  let previa = op.inicio;
  for (const j of orden) {
    const t = puntos[j].tienda;
    let p = paradas[paradas.length - 1];
    if (!p || p.tienda !== t) {
      const tr = previa == null || previa === t ? { min: 0, km: 0, real: true } : ruta(previa, t);
      p = { tienda: t, recoge: [], deja: [], extra: false, min: tr.min, km: tr.km, real: tr.real };
      paradas.push(p);
      previa = t;
    }
    paradaDe[j] = paradas.length - 1;
    if (puntos[j].tipo === 'x') p.extra = true;
  }
  // se recoge donde tocó la recogida y se deja en la primera visita a la tienda después de recoger
  encargos.forEach((e, k) => {
    const r = paradaDe[idx.get('r' + e.de)!];
    paradas[r].recoge.push(k);
    paradas[paradas.findIndex((p, i) => i > r && p.tienda === e.a)].deja.push(k);
  });

  const ultima = paradas[paradas.length - 1].tienda;
  const vuelta = volver ? (ultima === op.inicio ? { min: 0, km: 0, real: true } : ruta(ultima, op.inicio!)) : null;
  const min = paradas.reduce((s, p) => s + p.min, 0) + (vuelta?.min ?? 0);
  const km = paradas.reduce((s, p) => s + p.km, 0) + (vuelta?.km ?? 0);
  return { inicio: op.inicio, paradas, vuelta, min, km, exacta: n <= limite, unoPorUno: unoPorUno(encargos, ruta, op.inicio, volver, extras) };
}

/** Prueba todos los órdenes posibles (programación dinámica sobre los puntos ya visitados). */
function exacta(n: number, antes: number[][], c: (i: number, j: number) => number, desde: (j: number) => number, hasta: (j: number) => number): number[] {
  const F = 1 << n, req = Array.from({ length: n }, (_, j) => (antes[j] ?? []).reduce((m, r) => m | (1 << r), 0));
  const dp = new Float64Array(F * n).fill(Infinity), de = new Int8Array(F * n).fill(-1);
  for (let j = 0; j < n; j++) if (!req[j]) dp[(1 << j) * n + j] = desde(j);
  for (let S = 1; S < F; S++) for (let j = 0; j < n; j++) {
    const v = dp[S * n + j];
    if (v === Infinity) continue;
    for (let k = 0; k < n; k++) {
      if (S & (1 << k) || (req[k] & S) !== req[k]) continue;
      const T = S | (1 << k), w = v + c(j, k);
      if (w < dp[T * n + k]) { dp[T * n + k] = w; de[T * n + k] = j; }
    }
  }
  let mejor = Infinity, fin = 0;
  for (let j = 0; j < n; j++) { const w = dp[(F - 1) * n + j] + hasta(j); if (w < mejor) { mejor = w; fin = j; } }
  const orden: number[] = [];
  for (let S = F - 1, j = fin; j >= 0;) { orden.unshift(j); const p = de[S * n + j]; S ^= 1 << j; j = p; }
  return orden;
}

/** Con muchos puntos: arma varios órdenes empezando por los puntos más cercanos y los mejora
 *  moviendo tramos de 1 a 3 puntos y dando vuelta a pedazos, siempre recogiendo antes de dejar. */
function aproximada(n: number, antes: number[][], c: (i: number, j: number) => number, desde: (j: number) => number, hasta: (j: number) => number): number[] {
  const costo = (o: number[]) => { let w = desde(o[0]); for (let i = 1; i < o.length; i++) w += c(o[i - 1], o[i]); return w + hasta(o[o.length - 1]); };
  const pos = new Int32Array(n);
  const valida = (o: number[]) => { o.forEach((j, i) => { pos[j] = i; }); return o.every(j => (antes[j] ?? []).every(r => pos[r] < pos[j])); };
  const puede = (k: number, hecho: Set<number>) => !hecho.has(k) && (antes[k] ?? []).every(r => hecho.has(r));
  const voraz = (primero: number) => {
    const orden = [primero], hecho = new Set([primero]);
    while (orden.length < n) {
      let sig = -1, d = Infinity;
      for (let k = 0; k < n; k++) if (puede(k, hecho)) { const w = c(orden[orden.length - 1], k); if (w < d) { d = w; sig = k; } }
      orden.push(sig); hecho.add(sig);
    }
    return orden;
  };
  const mejorar = (orden: number[]) => {
    let actual = costo(orden), mejoro = true;
    while (mejoro) {
      mejoro = false;
      // mover un tramo de 1 a 3 puntos a otro lugar
      for (let largo = 1; largo <= 3; largo++) for (let i = 0; i + largo <= n; i++) for (let j = 0; j <= n - largo; j++) {
        if (j === i) continue;
        const o = orden.slice(); const tramo = o.splice(i, largo); o.splice(j, 0, ...tramo);
        const w = costo(o);
        if (w < actual - 1e-9 && valida(o)) { orden = o; actual = w; mejoro = true; }
      }
      // dar vuelta a un pedazo
      for (let i = 0; i < n - 1; i++) for (let j = i + 1; j < n; j++) {
        const o = [...orden.slice(0, i), ...orden.slice(i, j + 1).reverse(), ...orden.slice(j + 1)];
        const w = costo(o);
        if (w < actual - 1e-9 && valida(o)) { orden = o; actual = w; mejoro = true; }
      }
    }
    return { orden, actual };
  };
  const primeros = Array.from({ length: n }, (_, k) => k).filter(k => !(antes[k] ?? []).length).sort((a, b) => desde(a) - desde(b)).slice(0, 6);
  let mejor = { orden: [] as number[], actual: Infinity };
  for (const p of primeros) { const r = mejorar(voraz(p)); if (r.actual < mejor.actual) mejor = r; }
  return mejor.orden;
}

/** Un traslado tras otro (cada par de tiendas una sola vez), para comparar. */
function unoPorUno(encargos: Encargo[], ruta: FnRuta, inicio: number | null, volver: boolean, extras: number[]) {
  const pares: Encargo[] = [];
  for (const e of encargos) if (!pares.some(p => p.de === e.de && p.a === e.a)) pares.push(e);
  let cur = inicio ?? pares[0]?.de ?? extras[0], min = 0, km = 0;
  const ir = (t: number) => { if (t !== cur) { const r = ruta(cur, t); min += r.min; km += r.km; } cur = t; };
  for (const p of pares) { ir(p.de); ir(p.a); }
  for (const t of extras) ir(t);
  if (volver && inicio != null) ir(inicio);
  return { min, km };
}

/** Cuánto tiempo de camino suma agregar un encargo a una ruta ya armada (metiéndolo en el mejor lugar, sin reordenar lo demás). */
export function minutosDeMas(plan: PlanRuta, e: Encargo, ruta: FnRuta, volver: boolean): number {
  const base = plan.paradas.map(p => p.tienda);
  if (!base.length) return ruta(e.de, e.a).min;
  const ida = (s: number[]) => {
    let w = 0, prev = plan.inicio;
    for (const t of s) { if (prev != null && prev !== t) w += ruta(prev, t).min; prev = t; }
    if (volver && plan.inicio != null && prev !== plan.inicio) w += ruta(prev!, plan.inicio).min;
    return w;
  };
  const antes = ida(base);
  let mejor = Infinity;
  for (let i = 0; i <= base.length; i++) for (let j = i; j <= base.length; j++) {
    const s = base.slice(); s.splice(i, 0, e.de); s.splice(j + 1, 0, e.a);
    mejor = Math.min(mejor, ida(s));
  }
  return Math.max(0, mejor - antes);
}

/** A qué ruta va cada traslado: las tiendas de Santo Domingo y las del Norte van por separado (el almacén está en el Norte). */
export type ZonaRuta = 'Norte' | 'Metro' | 'Entre';
export const zonaDeRuta = (z: Zona): 'Norte' | 'Metro' => z === 'Metro' ? 'Metro' : 'Norte';
export function zonaDeEncargo(tiendas: Tienda[], e: Encargo): ZonaRuta {
  const a = zonaDeRuta(tiendas[e.de].zona), b = zonaDeRuta(tiendas[e.a].zona);
  return a === b ? a : 'Entre';
}
export const NOMBRE_ZONA: Record<ZonaRuta, string> = { Norte: 'Ruta Norte', Metro: 'Ruta Santo Domingo', Entre: 'Entre zonas' };
