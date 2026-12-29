/* Comparativa de precios: a qué equipo de tu lista del ERP corresponde cada producto de los suplidores.
   La usan la página Precios, el detalle de cada modelo, el cierre del pedido y el Excel de compra: todos dan lo mismo. */
import { titulo } from './colores.ts';
import { claveCodigo, codigosDeArticulo, crearBuscadorCodigos, familiaCodigo } from './codigos.ts';
import { coincidenciaSegura, crearComparador, huellaNombre } from './precios.ts';
import type { Modelo, Modulo } from './tipos.ts';

export type GrupoPrecio = 'claro' | 'otros';
export interface FuentePrecio { id: number; nombre: string; url: string; grupo: GrupoPrecio; activo: boolean; estado: 'ok' | 'vacia' | 'js' | 'pdf' | 'foto' | 'login' | 'error' | null; detalle: string | null; leida: string | null; tipo: 'enlace' | 'foto'; vigencia?: string | null; listaId?: number | null }
export interface ItemPrecio { id: number; fuente: number; nombre: string; precio: number; anterior: number | null; visto: string; modulo: string | null; modeloId: string | null; vinculo: 'pendiente' | 'confirmado' | 'ignorado'; codigo: string | null }
export interface ArticuloLista { codigo: string; descripcion: string; base: string; importe: number; marca: string; tipo: string; red: string; costo: number | null; /** cuándo se puso ese costo en el ERP */ fechaCosto?: string | null; /** su nombre en la lista, si está enlazado a otro accesorio */ enlazado?: string }
export interface MemoriaPrecio { huella: string; modeloId: string | null; vinculo: 'confirmado' | 'ignorado'; ejemplo: string; creado: string }
/** «contra»: los suplidores se comparan con tu precio (importe) o, en Accesorios, con tu costo (sin ITBIS en la lista: se le suma). */
export interface DatosPrecios { grupo: GrupoPrecio; modulo: Modulo; contra: 'costo' | 'precio'; fuentes: FuentePrecio[]; items: ItemPrecio[]; lista: { nombre: string; creado: string } | null; erp: ArticuloLista[]; memoria: MemoriaPrecio[] }

const TIPOS: Record<string, string> = { CELULAR: 'Celular', TABLET: 'Tablet', 'ROUTER BAC': 'Router', MODEM: 'Router', ROUTER: 'Router', LAPTOP: 'Laptop', TV: 'TV', IOT: 'IoT', COVER: 'Cover', CRISTAL: 'Cristal', CABLE: 'Cable', CARGADOR: 'Cargador', 'AUDIFONOS-HANDS FREE': 'Audífonos', CABECITA: 'Cargador' };
const tipoDe = (t: string) => TIPOS[t?.toUpperCase()] ?? (t ? titulo(t) : 'Otros');
const marcaDe = (m: string) => !m ? '' : /^HONOR/i.test(m) ? 'Honor' : /^XIAOMI/i.test(m) ? 'Xiaomi' : titulo(m);

/* ---------- equipos del ERP (agrupados por color) y a qué equipo corresponde cada producto de los suplidores ---------- */
/** «precio»: contra lo que se compara. Es el de tu lista o, en Accesorios, tu costo con ITBIS; 0 = la lista no lo trae. */
export interface Equipo { id: string; nombre: string; articulos: ArticuloLista[]; precio: number; precioMax: number; marca: string; tipo: string; red: string }
export interface Coincidencia { item: ItemPrecio; fuente: FuentePrecio; como: 'confirmada' | 'código' | 'recordada' | 'automática'; puntaje?: number }
/** Lo que ya se confirmó en «Por revisar»: mismo producto (misma huella) o uno casi igual (90 %) → el mismo equipo, o «No es». */
export function crearMemoria(memoria: MemoriaPrecio[] = [], ids?: Set<string>) {
  const exacta = new Map(memoria.map(m => [m.huella, m]));
  // casi igual (otro suplidor pone la marca delante, «APPLE IPHONE 15…»): vale para «Es este» y para «No es»
  const confirmadas = memoria.filter(m => m.vinculo === 'ignorado' || (m.modeloId && (!ids || ids.has(m.modeloId))));
  const parecida = crearComparador(confirmadas.map((m, k) => ({ id: String(k), nombre: m.ejemplo })));
  return (nombre: string): MemoriaPrecio | null => {
    const m = exacta.get(huellaNombre(nombre));
    if (m) return m.vinculo === 'ignorado' || !ids || (m.modeloId && ids.has(m.modeloId)) ? m : null;
    const s = parecida(nombre);
    return s[0] && s[0].puntaje >= 0.9 && coincidenciaSegura(s) ? confirmadas[+s[0].id] : null;
  };
}
/** Sin la lista del ERP: los productos de los suplidores se agrupan entre sí (mismo equipo en varios suplidores)
    para compararlos unos contra otros. */
function agruparSuplidores(d: DatosPrecios) {
  const ignorado = crearMemoria(d.memoria);
  const vivos = d.items.filter(i => i.vinculo !== 'ignorado' && d.fuentes.some(f => f.id === i.fuente) && ignorado(i.nombre)?.vinculo !== 'ignorado');
  // 1) mismo nombre (sin importar orden, mayúsculas, espacios…)
  const grupos = new Map<string, ItemPrecio[]>();
  // (los que traen código se juntan por él: dos con distinto código no son el mismo aunque se llamen parecido)
  for (const it of vivos) { const c = claveCodigo(it.codigo), h = c ? '#' + c : huellaNombre(it.nombre); grupos.set(h, [...(grupos.get(h) ?? []), it]); }
  const hs = [...grupos.keys()];
  // 2) casi igual (90 %): se juntan
  const padre = hs.map((_, k) => k);
  const raiz = (k: number): number => padre[k] === k ? k : (padre[k] = raiz(padre[k]));
  const comp = crearComparador(hs.map((h, k) => ({ id: String(k), nombre: grupos.get(h)![0].nombre })).filter(x => !hs[+x.id].startsWith('#')));
  hs.forEach((h, k) => { if (h.startsWith('#')) return; for (const x of comp(grupos.get(h)![0].nombre, 4)) { const j = +x.id; if (j !== k && x.puntaje >= 0.9) padre[raiz(j)] = raiz(k); } });
  const porRaiz = new Map<number, ItemPrecio[]>();
  hs.forEach((h, k) => { const r = raiz(k); porRaiz.set(r, [...(porRaiz.get(r) ?? []), ...grupos.get(h)!]); });
  const equipos: Equipo[] = [], porEquipo = new Map<string, Coincidencia[]>(), deItem = new Map<string, string | null>();
  for (const its of porRaiz.values()) {
    const rep = [...its].sort((a, b) => a.nombre.length - b.nombre.length)[0];
    const id = 'sup:' + (claveCodigo(rep.codigo) ?? huellaNombre(rep.nombre)), ps = its.map(i => i.precio);
    equipos.push({ id, nombre: titulo(rep.nombre), articulos: [], precio: Math.min(...ps), precioMax: Math.max(...ps),
      marca: marcaDe(rep.nombre.split(/\s+/)[0] ?? ''), tipo: '', red: (rep.nombre.match(/\b([45]G)\b/i)?.[1] ?? '').toUpperCase() });
    porEquipo.set(id, its.map(item => ({ item, fuente: d.fuentes.find(f => f.id === item.fuente)!, como: 'automática' as const })));
    for (const i of its) deItem.set(i.fuente + '|' + i.nombre, id);
  }
  const comparar = crearComparador(equipos.map(e => ({ id: e.id, nombre: e.nombre })));
  const equipoDe = (fuenteId: number | null, nombre: string): string | null => {
    if (fuenteId == null) return null;
    const k = fuenteId + '|' + nombre;
    if (!deItem.has(k)) { const s = comparar(nombre); deItem.set(k, s[0] && s[0].puntaje >= 0.9 ? s[0].id : null); }
    return deItem.get(k)!;
  };
  return { equipos, porEquipo, revisar: [] as { item: ItemPrecio; sug: { id: string; nombre: string; puntaje: number }[] }[], fuera: 0, equipoDe, sinLista: true };
}

const CON_ITBIS = 1.18;
/** Los nombres con que se busca cada equipo: el suyo (con la red del ERP) y, si tiene accesorios enlazados, también los de ellos. */
export const nombresParaComparar = (equipos: Equipo[]) => equipos.flatMap(e => [{ id: e.id, nombre: e.id + (/^[2345]G$/.test(e.red) ? ' ' + e.red : '') },
  ...[...new Set(e.articulos.map(a => a.enlazado).filter((x): x is string => !!x && x !== e.id))].map(nombre => ({ id: e.id, nombre }))]);
/** Unir por código (los catálogos de accesorios lo traen) y, si el código no está en tu lista, qué equipos no pueden ser:
    los que tienen otro código de la misma familia («UNKCAB00168» no es el «UNKCAB00148» por mucho que se parezca el nombre). */
export function unirPorCodigo(erp: ArticuloLista[]) {
  const buscar = crearBuscadorCodigos(erp), familias = new Map<string, Set<string>>();
  for (const a of erp) for (const c of codigosDeArticulo(a.codigo, a.descripcion)) {
    const f = familiaCodigo(c); if (!f) continue;
    const s = familias.get(a.base) ?? new Set<string>(); s.add(f); familias.set(a.base, s);
  }
  return { buscar, posibles: <T extends { id: string }>(sug: T[], codigo: string | null | undefined): T[] => { const f = familiaCodigo(codigo); return f ? sug.filter(s => !familias.get(s.id)?.has(f)) : sug; } };
}

/* Unir los productos de los suplidores con los equipos es lo más costoso de la página: se hace una sola vez por cada
   respuesta del servidor y se reutiliza (Precios, el detalle de cada modelo y el cierre del pedido usan lo mismo). */
type Resuelto = ReturnType<typeof agruparSuplidores>;
const resueltos = new WeakMap<DatosPrecios, Resuelto>();
const vacio = (): Resuelto => calcularPrecios(undefined);
export function resolverPrecios(d: DatosPrecios | undefined): Resuelto {
  if (!d) return vacio();
  let r = resueltos.get(d);
  if (!r) { r = calcularPrecios(d); resueltos.set(d, r); }
  return r;
}
function calcularPrecios(d: DatosPrecios | undefined): Resuelto {
  if (d && !d.erp.length) return agruparSuplidores(d);
  const porBase = new Map<string, ArticuloLista[]>();
  for (const a of d?.erp ?? []) { const l = porBase.get(a.base) ?? []; l.push(a); porBase.set(a.base, l); }
  const mio = (a: ArticuloLista) => d?.contra === 'costo' ? Math.round((a.costo ?? 0) * CON_ITBIS) : a.importe;
  const preciosDe = (as: ArticuloLista[]) => { const con = (xs: ArticuloLista[]) => xs.map(mio).filter(p => p > 0), propios = con(as.filter(a => !a.enlazado)), ps = propios.length ? propios : con(as);   // enlazados: manda el precio del principal
    return ps.length ? { precio: Math.min(...ps), precioMax: Math.max(...ps) } : { precio: 0, precioMax: 0 }; };
  const equipos: Equipo[] = [...porBase].map(([base, as]) => ({
    id: base, nombre: titulo(base), articulos: as, ...preciosDe(as),
    marca: marcaDe(as.find(a => a.marca)?.marca ?? ''), tipo: tipoDe(as.find(a => a.tipo)?.tipo ?? ''), red: as.find(a => a.red)?.red ?? '',
  }));
  const porId = new Map(equipos.map(e => [e.id, e]));
  const ids = new Set(equipos.map(e => e.id));
  const recordado = crearMemoria(d?.memoria, ids);
  const codigos = unirPorCodigo(d?.erp ?? []);
  // la red del ERP (4G/5G) también cuenta: un A17 5G del suplidor no es el A17 4G de la lista
  const comparar = crearComparador(nombresParaComparar(equipos));
  const porEquipo = new Map<string, Coincidencia[]>(), revisar: { item: ItemPrecio; sug: { id: string; nombre: string; puntaje: number }[] }[] = [];
  const deItem = new Map<string, string | null>();   // «suplidor|nombre» → equipo (para el historial de precios)
  let fuera = 0;   // productos del suplidor que no se parecen a nada de la lista (no los vendes)
  for (const item of d?.items ?? []) {
    const clave = item.fuente + '|' + item.nombre; deItem.set(clave, null);
    const fuente = d!.fuentes.find(f => f.id === item.fuente); if (!fuente || item.vinculo === 'ignorado') continue;
    let id: string | null = null, como: Coincidencia['como'] = 'confirmada', p: number | undefined;
    const porCodigo = item.codigo && item.vinculo === 'pendiente' ? codigos.buscar(item.codigo) : null;
    const mem = item.vinculo === 'pendiente' && !porCodigo ? recordado(item.nombre) : null;
    if (mem?.vinculo === 'ignorado') continue;                       // ya se dijo «No es»
    if (item.vinculo === 'confirmado' && item.modeloId && ids.has(item.modeloId)) id = item.modeloId;
    else if (porCodigo) { id = porCodigo; como = 'código'; }
    else if (mem?.modeloId) { id = mem.modeloId; como = 'recordada'; }   // ya se confirmó algo igual: no se vuelve a preguntar
    else { const s = codigos.posibles(comparar(item.nombre), item.codigo).filter(x => { const mio = porId.get(x.id)?.precio; return d?.contra !== 'costo' || !mio || item.precio < mio * 10; });   // un teléfono no es el accesorio que se llama igual
      if (coincidenciaSegura(s)) { id = s[0].id; como = 'automática'; p = s[0].puntaje; }
      // un producto de catálogo (con código) que no está en Equipos propios es un accesorio: no se pregunta por él ahí
      else if (s[0] && s[0].puntaje >= 0.3 && !(item.codigo && d!.modulo === 'ep')) revisar.push({ item, sug: s }); else fuera++; }
    if (id) { const l = porEquipo.get(id) ?? []; l.push({ item, fuente, como, puntaje: p }); porEquipo.set(id, l); deItem.set(clave, id); }
  }
  // a qué equipo corresponde un precio del historial (aunque ese producto ya no esté en la lista del suplidor)
  const baseDe = new Map((d?.erp ?? []).map(a => [a.codigo, a.base]));
  const equipoDe = (fuenteId: number | null, nombre: string, codigo?: string | null): string | null => {
    if (fuenteId == null) return codigo ? baseDe.get(codigo) ?? null : null;
    const clave = fuenteId + '|' + nombre;
    if (deItem.has(clave)) return deItem.get(clave)!;
    const mem = recordado(nombre);
    const id = mem?.vinculo === 'ignorado' ? null : mem?.modeloId ?? (() => { const s = comparar(nombre); return coincidenciaSegura(s) ? s[0].id : null; })();
    deItem.set(clave, id);
    return id;
  };
  return { equipos, porEquipo, revisar, fuera, equipoDe, sinLista: false };
}
/** El más barato de cada suplidor para un equipo. */
export const mejoresPorFuente = (cs: Coincidencia[] = []) => {
  const m = new Map<number, Coincidencia>();
  for (const c of cs) { const x = m.get(c.fuente.id); if (!x || c.item.precio < x.item.precio) m.set(c.fuente.id, c); }
  return [...m.values()].sort((a, b) => a.item.precio - b.item.precio);
};
/** Al enviar una compra: el precio de cada artículo en cada suplidor (del más barato al más caro), para el registro. */
export function preciosDePedido(datos: DatosPrecios | undefined, modelos: Modelo[], codigos: string[]) {
  const out: Record<string, { fuente: string; precio: number }[]> = {};
  if (!datos) return out;
  const { porEquipo } = resolverPrecios(datos);
  const baseDe = new Map(datos.erp.map(a => [a.codigo, a.base]));
  for (const c of codigos) {
    const g = modelos.find(m => m.variantes.some(v => v.codigo === c));
    const bases = new Set((g ? g.variantes.map(v => v.codigo) : [c]).map(x => baseDe.get(x)).filter(Boolean) as string[]);
    out[c] = mejoresPorFuente([...bases].flatMap(b => porEquipo.get(b) ?? [])).map(x => ({ fuente: x.fuente.nombre, precio: x.item.precio }));
  }
  return out;
}
/** Precios de suplidores de un modelo de Compra (se une por código de artículo con la lista del ERP). */
export function preciosDeModelo(datos: DatosPrecios | undefined, g: Modelo) { return comparacionDeModelo(datos, g).precios; }
/** Lo mismo que su fila en la comparativa: tu precio (o costo, en Accesorios; 0 = la lista no lo trae) y el de cada suplidor, del más barato al más caro. */
export function comparacionDeModelo(datos: DatosPrecios | undefined, g: Modelo) {
  if (!datos) return { mio: 0, precios: [] };
  const { porEquipo, equipos } = resolverPrecios(datos);
  const codigos = new Set(g.variantes.map(v => v.codigo));
  const bases = new Set(datos.erp.filter(a => codigos.has(a.codigo)).map(a => a.base));
  const mios = equipos.filter(e => bases.has(e.id) && e.precio > 0).map(e => e.precio);
  return { mio: mios.length ? Math.min(...mios) : 0,
    precios: mejoresPorFuente([...bases].flatMap(b => porEquipo.get(b) ?? [])).map(c => ({ fuente: c.fuente, item: c.item })) };
}
