/* Cálculos de compra, estado por tienda, traslados y reparto.
   Portado de bocetos/assets/comun.js y rowCalc del v34, con las reglas nuevas acordadas. */
import { titulo } from './colores.ts';
import type { CantidadTraslado, Contexto, DecisionParado, Modelo, Perfil, Ruta, Tienda } from './tipos.ts';

/** Factor de temporada aprendido (1 si no hay nada aprendido o está apagado). */
export const factorTemporada = (ctx: Contexto) => ctx.perfil?.temporada ?? 1;
/** Lo que se espera vender en los días de cobertura, según lo vendido en el período del reporte. */
export const demanda = (ctx: Contexto, v: number) => v * ctx.cob / ctx.dias * factorTemporada(ctx);
export function conPerfil(ctx: Contexto, perfil: Perfil | null | undefined): Contexto {
  return { ...ctx, perfil: perfil ?? undefined };
}

/** Tiendas a las que se les compra: ni almacenes, ni Call Center, ni tiendas inactivas. */
const seLeCompra = (t: Tienda) => !t.especial && t.zona !== 'Almacén' && t.activa;
/** Lo que falta en cada tienda (sin traslados), sumado. v y e por tienda, en el orden de ctx.tiendas. */
function faltaPorTienda(ctx: Contexto, porT: { v: number; e: number }[]): number {
  return ctx.tiendas.reduce((a, t, i) => seLeCompra(t) && porT[i] && porT[i].v > 0 ? a + Math.max(0, Math.round(demanda(ctx, porT[i].v) - porT[i].e)) : a, 0);
}

export type Estado = 'quiebre' | 'porq' | 'ok' | 'parado' | 'almacen' | 'vacio' | 'especial' | 'inactiva';
export const ESTADO_TXT: Record<Estado, string> = {
  quiebre: 'Quiebre', porq: 'Por quebrarse', ok: 'Bien', parado: 'Parado', almacen: 'Almacén', vacio: '—', especial: 'Call Center', inactiva: 'Tienda inactiva',
};
export const ESTADO_HEX: Record<Estado, string> = {
  quiebre: '#E8023B', porq: '#F59E0B', ok: '#16A34A', parado: '#7C6FD6', almacen: '#64748B', inactiva: '#9b8f95', vacio: '#8b8592', especial: '#8b8592',
};

/** Días que una tienda puede quedarse antes de considerarse "exceso" (donante). Igual que DONOR_DAYS del v34. */
export const DIAS_DONANTE = 30;

export function estadoTienda(t: Tienda, v: number, e: number): Estado {
  if (t.especial) return 'especial';
  if (t.zona === 'Almacén') return e > 0 ? 'almacen' : 'vacio';
  if (!t.activa) return e > 0 ? 'inactiva' : 'vacio';
  if (v > 0 && e <= 0) return 'quiebre';
  if (v > 0 && e < v) return 'porq';
  if (e > 0 && v <= 0) return 'parado';
  if (v > 0) return 'ok';
  return 'vacio';
}

/** Quiebre: se vende rápido y ya falta en alguna tienda que lo vende. Reponer: se vende rápido, pero todavía no falta en ninguna. */
export type Estatus = 'Quiebre' | 'Reponer' | 'Saludable' | 'Sobrestock' | 'Sin mov.' | 'Agotado';
export type Prioridad = 'Urge' | 'Pronto' | 'Baja';

export interface PorTienda { i: number; t: Tienda; v: number; e: number; estado: Estado; colores: { color: string; hex: string; v: number; e: number }[] }
export interface Calculo {
  porTienda: PorTienda[];
  v: number; e: number; rot: number;
  estatus: Estatus; prioridad: Prioridad; sugerido: number; cobertura: number;
  quiebres: number; porQuebrar: number; parados: number; inactivasConStock: number;
  /** si el modelo tiene sustitutos: lo que sugeriría solo, y el grupo */
  grupo?: { miembros: Modelo[]; sugInd: number; necesidad: number; v: number; e: number };
}

export function calcModelo(ctx: Contexto, g: Modelo, soloColor: string | null = null): Calculo {
  const vs = g.variantes.filter(x => !soloColor || x.color === soloColor);
  const porTienda: PorTienda[] = ctx.tiendas.map((t, i) => {
    const colores = vs.map(x => ({ color: x.color, hex: x.hex, v: Math.max(0, x.s[i]?.[0] ?? 0), e: x.s[i]?.[1] ?? 0 }));
    const v = colores.reduce((a, c) => a + c.v, 0), e = colores.reduce((a, c) => a + c.e, 0);
    return { i, t, v, e, colores, estado: estadoTienda(t, v, e) };
  });
  const v = porTienda.reduce((a, x) => a + x.v, 0), e = porTienda.reduce((a, x) => a + x.e, 0);
  const rot = e > 0 ? v / e : (v > 0 ? Infinity : 0);
  const quiebres = porTienda.filter(x => x.estado === 'quiebre').length;
  const estatus: Estatus = e <= 0 ? 'Agotado' : v === 0 ? 'Sin mov.' : rot >= 1 ? (quiebres ? 'Quiebre' : 'Reponer') : rot >= 0.4 ? 'Saludable' : 'Sobrestock';
  const ritmo = v / ctx.dias, cobertura = ritmo > 0 ? e / ritmo : (e > 0 ? 9999 : 0);
  const prioridad: Prioridad = g.descontinuado ? 'Baja' : ritmo > 0 && cobertura < ctx.cob ? (cobertura < ctx.cob * 0.5 ? 'Urge' : 'Pronto') : 'Baja';
  const sugerido = g.descontinuado || v <= 0 ? 0 : ctx.sinTraslados ? faltaPorTienda(ctx, porTienda) : Math.max(0, Math.round(demanda(ctx, v) - e));
  const cuenta = (k: Estado) => porTienda.filter(x => x.estado === k).length;
  const base: Calculo = { porTienda, v, e, rot, estatus, prioridad, sugerido, cobertura,
    quiebres, porQuebrar: cuenta('porq'), parados: cuenta('parado'), inactivasConStock: cuenta('inactiva') };
  const miembros = !soloColor ? ctx.sust?.get(g.id) : undefined;
  return miembros && miembros.length > 1 ? conGrupo(ctx, g, base, miembros) : base;
}

/* Sustitutos (v32 del HTML): el grupo se compra como uno solo.
   Necesidad del grupo = vendidas del grupo × cobertura ÷ días − stock del grupo; se reparte entre los miembros
   según lo que sugeriría cada uno (resto mayor). Los descontinuados reciben 0. Estatus y prioridad salen del grupo. */
function conGrupo(ctx: Contexto, g: Modelo, base: Calculo, miembros: Modelo[]): Calculo {
  const solo: Contexto = { ...ctx, sust: undefined };
  const cs = miembros.map(m => ({ m, c: m.id === g.id ? { ...base } : calcModelo(solo, m) }));
  const gv = cs.reduce((a, x) => a + x.c.v, 0), ge = cs.reduce((a, x) => a + x.c.e, 0);
  const activos = cs.filter(x => !x.m.descontinuado);
  const necesidad = !(gv > 0 && activos.length) ? 0
    : ctx.sinTraslados ? faltaPorTienda(ctx, ctx.tiendas.map((_, i) => ({ v: cs.reduce((a, x) => a + (x.c.porTienda[i]?.v ?? 0), 0), e: cs.reduce((a, x) => a + (x.c.porTienda[i]?.e ?? 0), 0) })))
    : Math.max(0, Math.round(demanda(ctx, gv) - ge));
  let pesos = activos.map(x => x.c.sugerido); if (!pesos.some(Boolean)) pesos = activos.map(x => x.c.v);
  const rep = repartirEntero(necesidad, pesos, activos.map(x => x.m.id));
  const rot = ge > 0 ? gv / ge : (gv > 0 ? Infinity : 0);
  const estatus: Estatus = ge <= 0 ? 'Agotado' : gv === 0 ? 'Sin mov.' : rot >= 1 ? (base.quiebres ? 'Quiebre' : 'Reponer') : rot >= 0.4 ? 'Saludable' : 'Sobrestock';
  const ritmo = gv / ctx.dias, cob = ritmo > 0 ? ge / ritmo : (ge > 0 ? 9999 : 0);
  const prioridad: Prioridad = g.descontinuado ? 'Baja' : ritmo > 0 && cob < ctx.cob ? (cob < ctx.cob * 0.5 ? 'Urge' : 'Pronto') : 'Baja';
  return { ...base, estatus, prioridad, sugerido: rep[g.id] || 0, grupo: { miembros, sugInd: base.sugerido, necesidad, v: gv, e: ge } };
}

/** Prepara el contexto con los grupos de sustitutos (ids de modelo). */
export function conSustitutos(ctx: Contexto, modelos: Modelo[], grupos: string[][]): Contexto {
  const porId = new Map(modelos.map(m => [m.id, m]));
  const sust = new Map<string, Modelo[]>();
  for (const gr of grupos) {
    const ms = gr.map(id => porId.get(id)).filter((m): m is Modelo => !!m);
    if (ms.length > 1) for (const m of ms) sust.set(m.id, ms);
  }
  return { ...ctx, sust };
}

/** Reparte el sugerido del modelo entre sus colores para que la suma cuadre exactamente (método del resto mayor). */
export function sugColores(ctx: Contexto, g: Modelo): Record<string, number> {
  const tot = calcModelo(ctx, g).sugerido;
  const w = g.variantes.map(x => { const c = calcModelo(ctx, g, x.color); return ctx.sinTraslados ? c.sugerido : c.v > 0 ? Math.max(0, demanda(ctx, c.v) - c.e) : 0; });
  let pesos = w;
  if (!w.reduce((a, b) => a + b, 0)) pesos = g.variantes.map(x => calcModelo(ctx, g, x.color).v);
  return repartirEntero(tot, pesos, g.variantes.map(x => x.color));
}

/** Divide n en partes enteras proporcionales a los pesos. */
export function repartirEntero(n: number, pesos: number[], claves: string[]): Record<string, number> {
  const W = pesos.reduce((a, b) => a + b, 0) || pesos.length || 1;
  const usa = pesos.reduce((a, b) => a + b, 0) ? pesos : pesos.map(() => 1);
  const a = usa.map((p, k) => { const q = n * p / W; return { k, b: Math.floor(q), r: q - Math.floor(q) }; });
  let falta = n - a.reduce((x, y) => x + y.b, 0);
  a.slice().sort((x, y) => y.r - x.r).forEach(x => { if (falta > 0) { x.b++; falta--; } });
  return Object.fromEntries(a.map(x => [claves[x.k], x.b]));
}

/** Lo que una tienda puede dar (parado, tienda inactiva, almacén, o exceso sobre DIAS_DONANTE). */
export function sobraTienda(ctx: Contexto, i: number, v0: number, e: number): { sobra: number; motivo: string } {
  const t = ctx.tiendas[i], v = Math.max(0, v0), est = estadoTienda(t, v, e);
  if (est === 'parado') return { sobra: e, motivo: 'parado' };
  if (est === 'inactiva') return { sobra: e, motivo: 'tienda inactiva' };
  if (est === 'almacen') return { sobra: e, motivo: 'almacén' };
  if (est === 'ok') { const keep = Math.ceil(v * DIAS_DONANTE / ctx.dias); if (e > keep) return { sobra: e - keep, motivo: 'exceso' }; }
  return { sobra: 0, motivo: '' };
}


/** q = cantidad a mover (la elegida a mano si la hay); sugerido = la que propone el cálculo */
export interface Traslado { codigo: string; color: string; hex: string; de: number; a: number; q: number; sugerido: number; km: number; min: number; real: boolean; motivo: string; destino: Estado;
  /** código con el que sale en la web (el principal, si `codigo` es de un accesorio enlazado) */
  variante?: string;
  /** nombre en el ERP de lo que se mueve, si es un enlazado que no es el principal */
  nombre?: string }
/** Nombre de lo que se mueve: el del modelo o, si la tienda lo tiene con el código enlazado, el de ese código. */
export const nombreTraslado = (g: { nombre: string }, m: { nombre?: string }) => titulo(m.nombre ?? g.nombre);

/** Clave de un traslado para guardar su cantidad: código + id de tienda que envía + id de tienda que recibe. */
export const claveTraslado = (codigo: string, deId: number, aId: number) => `${codigo}|${deId}|${aId}`;
export function conCantidadesTraslado(ctx: Contexto, lista: CantidadTraslado[] | undefined): Contexto {
  return { ...ctx, cantTraslado: new Map((lista ?? []).map(c => [claveTraslado(c.codigo, c.de, c.a), c.cantidad])) };
}

/** Motivo de los parados que el usuario decidió mover a mano. */
export const MOTIVO_ELEGIDO = 'parado (elegido)';
/** Clave de un parado (código + id de tienda) para recordar qué se decidió hacer con él. */
export const claveParado = (codigo: string, tiendaId: number) => `${codigo}|${tiendaId}`;
export function conDecisionesParado(ctx: Contexto, lista: DecisionParado[] | undefined): Contexto {
  return { ...ctx, decisionesParado: new Map((lista ?? []).map(d => [claveParado(d.codigo, d.tienda), d])) };
}

/** Traslados con la regla acordada: primero la tienda en quiebre, luego la que está por quebrarse;
 *  para cada una, el donante que llega más rápido por carretera.
 *  Descontinuados (no se van a reponer): ninguna tienda guarda más de DIAS_DONANTE días de venta; lo que sobra va
 *  a las tiendas que lo venden (aunque no estén en quiebre) y, si viene de una tienda que no lo vende, al almacén.
 *  Al final se agregan los parados que se decidió mover a mano. */
export function trasladosModelo(ctx: Contexto, g: Modelo): Traslado[] {
  const moves: Traslado[] = [];
  const al = ctx.tiendas.findIndex(t => t.zona === 'Almacén' && t.lat != null);
  for (const x of g.variantes) {
    // enlazados: cada traslado dice el código que esa tienda tiene de verdad; primero sale el que no es el principal
    const partes = [...(x.partes ?? [])].sort((a, b) => Number(a.codigo === x.codigo) - Number(b.codigo === x.codigo)).map(p => ({ ...p, quedan: p.s.map(([, e]) => Math.max(0, e)) }));
    const empuja = (de: number, a: number, q: number, motivo: string, destino: Estado) => {
      const rt = ctx.ruta(de, a);
      const pon = (p: { codigo: string; nombre: string; color: string; hex: string }, n: number) => {
        const aMano = ctx.cantTraslado?.get(claveTraslado(p.codigo, ctx.tiendas[de].id, ctx.tiendas[a].id));
        moves.push({ codigo: p.codigo, color: p.color, hex: p.hex, de, a, q: aMano ?? n, sugerido: n, km: rt.km, min: rt.min, real: rt.real, motivo, destino, variante: x.codigo,
          ...(p.codigo !== x.codigo ? { nombre: p.nombre } : {}) });
      };
      let falta = q;
      for (const p of partes) { const n = Math.min(falta, p.quedan[de]); if (n > 0) { pon(p, n); p.quedan[de] -= n; falta -= n; } }
      if (falta > 0) pon(x, falta);
    };
    const rec: { i: number; v: number; need: number; urg: number; est: Estado }[] = [];
    const don: { i: number; sobra: number; motivo: string; vende: boolean }[] = [];
    x.s.forEach(([v0, e], i) => {
      const t = ctx.tiendas[i]; if (!t) return;
      const v = Math.max(0, v0), est = estadoTienda(t, v, e);
      if (g.descontinuado) {
        if (t.especial) return;
        const guarda = t.activa && t.zona !== 'Almacén' ? Math.ceil(v * DIAS_DONANTE / ctx.dias) : 0;
        if (e > guarda && t.lat != null) don.push({ i, sobra: e - guarda, motivo: 'descontinuado', vende: v > 0 });
        else if (guarda > e && v > 0) rec.push({ i, v, need: guarda - Math.max(0, e), urg: est === 'quiebre' ? 2 : est === 'porq' ? 1 : 0, est });
        return;
      }
      if (est === 'quiebre' || est === 'porq') {
        const need = Math.max(est === 'quiebre' ? 1 : 0, Math.ceil(v * ctx.cob / ctx.dias) - e);
        if (need > 0) rec.push({ i, v, need, urg: est === 'quiebre' ? 2 : 1, est });
      }
      const s = sobraTienda(ctx, i, v0, e); if (s.sobra > 0) don.push({ i, ...s, vende: v > 0 });
    });
    rec.sort((a, b) => b.urg - a.urg || b.v - a.v);
    for (const r of rec) {
      while (r.need > 0) {
        const cand = don.filter(d => d.sobra > 0 && d.i !== r.i && ctx.tiendas[d.i].lat != null);
        if (!cand.length) break;
        cand.sort((a, b) => ctx.ruta(a.i, r.i).min - ctx.ruta(b.i, r.i).min);
        const d = cand[0], q = Math.min(d.sobra, r.need);
        empuja(d.i, r.i, q, d.motivo, r.est);
        d.sobra -= q; r.need -= q;
      }
    }
    if (g.descontinuado && al >= 0)
      for (const d of don) if (d.sobra > 0 && !d.vende && d.i !== al && ctx.tiendas[d.i].zona !== 'Almacén') { empuja(d.i, al, d.sobra, 'descontinuado', 'almacen'); d.sobra = 0; }
    // parados que se decidió mover a mano: todo lo que no esté moviendo ya otro traslado
    if (ctx.decisionesParado?.size) x.s.forEach(([v0, e], i) => {
      const t = ctx.tiendas[i]; if (!t || v0 > 0 || e <= 0) return;
      const dec = ctx.decisionesParado!.get(claveParado(x.codigo, t.id));
      if (dec?.accion !== 'mover' || dec.destino == null) return;
      const a = ctx.tiendas.findIndex(z => z.id === dec.destino); if (a < 0 || a === i) return;
      const resto = e - moves.filter(m => m.variante === x.codigo && m.de === i).reduce((s2, m) => s2 + m.sugerido, 0);
      if (resto > 0) empuja(i, a, resto, MOTIVO_ELEGIDO, estadoTienda(ctx.tiendas[a], Math.max(0, x.s[a]?.[0] ?? 0), x.s[a]?.[1] ?? 0));
    });
  }
  return moves;
}

/** Parado que ningún traslado está moviendo (o que ya tiene una decisión tomada). */
export interface ParadoSinDestino { codigo: string; color: string; hex: string; i: number; e: number; resto: number; mejor: number | null; decision: DecisionParado | null }
/** Parados (no vendió nada y tiene) en tiendas normales o cerradas, a los que ningún traslado les da salida. */
export function paradosSinDestino(ctx: Contexto, g: Modelo, moves: Traslado[] = trasladosModelo(ctx, g)): ParadoSinDestino[] {
  const out: ParadoSinDestino[] = [];
  for (const x of g.variantes) x.s.forEach(([v0, e], i) => {
    const t = ctx.tiendas[i]; if (!t || t.especial || t.zona === 'Almacén' || v0 > 0 || e <= 0) return;
    const decision = ctx.decisionesParado?.get(claveParado(x.codigo, t.id)) ?? null;
    const resto = e - moves.filter(m => (m.variante ?? m.codigo) === x.codigo && m.de === i && m.motivo !== MOTIVO_ELEGIDO).reduce((a, m) => a + m.sugerido, 0);
    if (resto <= 0 && !decision) return;
    const mejor = x.s.map(([v], j) => ({ j, v })).filter(o => o.j !== i && o.v > 0 && ctx.tiendas[o.j]?.activa && !ctx.tiendas[o.j].especial && ctx.tiendas[o.j].zona !== 'Almacén' && ctx.tiendas[o.j].lat != null)
      .sort((a, b) => b.v - a.v)[0]?.j ?? null;
    out.push({ codigo: x.codigo, color: x.color, hex: x.hex, i, e, resto: Math.max(0, resto), mejor, decision });
  });
  return out;
}

/** ¿Conviene mover entre tiendas este modelo? (regla "solo lo que no puedo comprar" del v34)
 *  Sí si no está en el pedido, si está descontinuado, o si Claro no tenía todo lo pedido.
 *  Solo cuenta lo que de verdad pusiste en «Comprar»: el sugerido de compra no es una compra
 *  (antes lo contaba y sus traslados salían solo en «Comprar», como si ya se hubiera comprado). */
export function necesitaTraslado(_ctx: Contexto, g: Modelo, lineas: Record<string, { cantidad: number; disponible?: number | null }>): boolean {
  if (g.descontinuado) return true;
  const ls = g.variantes.map(v => lineas[v.codigo]).filter(Boolean);
  const comprar = ls.reduce((a, l) => a + l.cantidad, 0);
  if (comprar <= 0) return true;
  return ls.some(l => l.disponible != null && l.disponible < l.cantidad);   // color por color
}

/** Todos los traslados sugeridos, opcionalmente solo de lo que no se va a comprar y hasta cierto tiempo de viaje.
 *  Los parados que el usuario decidió mover a mano salen siempre: los filtros no esconden una decisión suya. */
export function todosLosTraslados(ctx: Contexto, modelos: Modelo[], lineas: Record<string, { cantidad: number; disponible?: number | null }>, soloSinCompra: boolean, maxMin = Infinity) {
  return modelos
    .map(g => {
      const pasa = !soloSinCompra || necesitaTraslado(ctx, g, lineas);
      return { g, moves: trasladosModelo(ctx, g).filter(m => m.q > 0 && (m.motivo === MOTIVO_ELEGIDO || (pasa && m.min <= maxMin))) };
    })
    .filter(x => x.moves.length);
}

/** Límites del sesgo aprendido por tienda (para que un hábito raro no se dispare). */
export const SESGO_MIN = 0.6, SESGO_MAX = 1.8;
/** Desde qué frecuencia se manda muestra a una tienda que no vende el artículo (de cada 100 veces). */
export const UMBRAL_MUESTRA = 0.15;
/** Desde qué índice de marca se considera que una tienda «vende mucho» esa marca. */
export const MARCA_FUERTE = 1.3;

export interface EnvioSugerido { q: number; motivo: string }
const pct = (x: number) => `${x > 1 ? '+' : '−'}${Math.round(Math.abs(x - 1) * 100)} %`;

/** A qué tiendas mandar lo comprado y por qué: quiebre, luego por quebrarse, luego las que más venden.
 *  Con lo aprendido: la necesidad de cada tienda se ajusta por cómo la persona le suele dar (más a las pequeñas,
 *  menos a las grandes) y por la temporada; si sobra, 1 de muestra a las tiendas donde suele sembrar. Lo demás, al almacén. */
export function repartoAutoMotivos(ctx: Contexto, g: Modelo, color: string, qty: number): Record<number, EnvioSugerido> {
  const x = g.variantes.find(v => v.color === color); const out: Record<number, EnvioSugerido> = {};
  if (!x || qty <= 0) return out;
  const P = ctx.perfil, temp = factorTemporada(ctx);
  let resto = qty;
  const cand = x.s.map(([v0, e], i) => ({ i, v: Math.max(0, v0), e, est: estadoTienda(ctx.tiendas[i], Math.max(0, v0), e) }))
    .filter(o => (o.est === 'quiebre' || o.est === 'porq' || o.est === 'ok') && o.v > 0)
    .map(o => {
      const s = Math.min(SESGO_MAX, Math.max(SESGO_MIN, P?.sesgo[ctx.tiendas[o.i].id] ?? 1));
      return { ...o, s, need: Math.max(o.est === 'quiebre' ? 1 : 0, Math.ceil(o.v * ctx.cob / ctx.dias * temp * s) - o.e), urg: o.est === 'quiebre' ? 2 : o.est === 'porq' ? 1 : 0 };
    })
    .filter(o => o.need > 0).sort((a, b) => b.urg - a.urg || b.v - a.v);
  for (const o of cand) {
    if (resto <= 0) break;
    const q = Math.min(o.need, resto); resto -= q;
    const por = o.est === 'quiebre' ? 'en quiebre' : o.est === 'porq' ? 'por quebrarse' : 'repone';
    const ajustes = [Math.abs(o.s - 1) >= 0.05 ? `${pct(o.s)} como sueles darle` : '', Math.abs(temp - 1) >= 0.05 ? `${pct(temp)} temporada` : ''].filter(Boolean);
    out[o.i] = { q, motivo: [por, ...ajustes].join(' · ') };
  }
  if (resto > 0 && P) {
    const marca = P.marcaDe?.[x.codigo], idxMarca = (i: number) => (marca && P.marcas?.[ctx.tiendas[i]?.id]?.[marca]) || 1;
    // el modelo parado en esa tienda (otro color que tiene y no vende): no se siembra más ahí
    const parado = (i: number) => g.variantes.some(y => y !== x && (y.s[i]?.[1] ?? 0) > 0 && (y.s[i]?.[0] ?? 0) <= 0);
    const muestras = x.s.map(([v0, e], i) => ({ i, v0, e, t: ctx.tiendas[i], m: P.muestra[ctx.tiendas[i]?.id] ?? 0, k: idxMarca(i) }))
      .filter(o => o.t && o.t.activa && !o.t.especial && o.t.zona !== 'Almacén' && o.v0 <= 0 && o.e <= 0 && !out[o.i] && !parado(o.i)
        && (o.m >= UMBRAL_MUESTRA || (o.k >= MARCA_FUERTE && o.m >= UMBRAL_MUESTRA / 3)))
      .sort((a, b) => b.m * b.k - a.m * a.k);
    for (const o of muestras) {
      if (resto <= 0) break;
      const porMarca = o.k >= MARCA_FUERTE ? `; vende mucho ${titulo(marca!)} (×${o.k.toFixed(1)})` : '';
      out[o.i] = { q: 1, motivo: `muestra: no lo tiene; le sueles mandar 1 (${Math.round(o.m * 100)} de cada 100 veces)${porMarca}` }; resto--;
    }
  }
  if (resto > 0) { const al = ctx.tiendas.findIndex(t => t.zona === 'Almacén'); if (al >= 0) out[al] = { q: (out[al]?.q || 0) + resto, motivo: 'lo que sobra' }; }
  return out;
}
/** Solo las cantidades de repartoAutoMotivos, por índice de tienda. */
export function repartoAuto(ctx: Contexto, g: Modelo, color: string, qty: number): Record<number, number> {
  return Object.fromEntries(Object.entries(repartoAutoMotivos(ctx, g, color, qty)).map(([i, r]) => [i, r.q]));
}

/** Distancia en línea recta (respaldo si no hay ruta calculada). */
export function kmLinea(a: Tienda, b: Tienda): number {
  if (a.lat == null || b.lat == null || a.lng == null || b.lng == null) return 9999;
  const r = (x: number) => x * Math.PI / 180, R = 6371;
  const d = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(d));
}

export interface RutaGuardada { a: number; b: number; seg: number; m: number }
/** Construye la función de ruta (por índice de tienda) a partir de las rutas guardadas por id de tienda. */
export function crearFnRuta(tiendas: Tienda[], rutas: RutaGuardada[]) {
  const mapa = new Map<string, RutaGuardada>();
  for (const r of rutas) mapa.set(r.a + '-' + r.b, r);
  return (i: number, j: number): Ruta => {
    const A = tiendas[i], B = tiendas[j];
    if (!A || !B) return { min: 9999, km: 9999, real: false };
    if (A.id === B.id) return { min: 0, km: 0, real: true };
    const r = mapa.get(A.id + '-' + B.id) || mapa.get(B.id + '-' + A.id);
    if (r) return { min: r.seg / 60, km: r.m / 1000, real: true };
    const k = kmLinea(A, B) * 1.3; return { min: k / 50 * 60, km: k, real: false };
  };
}

export const fmt = (n: number) => Math.round(n).toLocaleString('es-DO');
export const fmtMin = (m: number) => { if (m < 1) return '< 1 min'; const r = Math.round(m); return r < 60 ? r + ' min' : Math.floor(r / 60) + ' h ' + String(r % 60).padStart(2, '0') + ' min'; };
export const fmtKm = (k: number) => k < 1 ? '< 1 km' : (k < 10 ? k.toFixed(1) : String(Math.round(k))) + ' km';
