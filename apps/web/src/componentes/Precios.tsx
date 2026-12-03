import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { titulo } from '@baldera/core/colores';
import { coincidenciaSegura, crearComparador, huellaNombre } from '@baldera/core/precios';
import { MODULOS, type Modelo } from '@baldera/core/tipos';
import { api, type ArticuloErp, type FotoWa, type FuentePrecio, type ItemPrecio, type MemoriaPrecio, type Precios as DatosPrecios } from '../api.ts';
import { useEstado } from '../estado.ts';
import { Cabecera } from './Resumen.tsx';
import { Cargando, Ico } from './ui.tsx';
import { BuscarModelo, esFoto, LeerFoto, ListaGuardada, ZonaFoto, type Unir } from './PreciosFoto.tsx';
import { CambiosPrecio, Diferencia, HistorialEquipo } from './PreciosHistorial.tsx';
import { BotonWhatsApp, PanelWhatsApp, VentanaQr } from './WhatsApp.tsx';

/* Comparativa de precios: el nombre (articulo_descrip) y el precio (importe) salen de la lista de precios del ERP;
   cada equipo leído en un suplidor se une por nombre al equipo del ERP que más se parece y se comparan los precios. */
export const rd = (n: number) => 'RD$ ' + n.toLocaleString('es-DO', { maximumFractionDigits: 0 });
const hace = (s: string | null) => {
  if (!s) return 'nunca';
  const m = (Date.now() - new Date(s).getTime()) / 60000;
  return m < 2 ? 'ahora' : m < 60 ? `hace ${Math.round(m)} min` : m < 48 * 60 ? `hace ${Math.round(m / 60)} h` : new Date(s).toLocaleDateString('es-DO', { day: 'numeric', month: 'short' });
};
const ESTADO: Record<string, [string, string]> = {
  ok: ['Leída', 'badge-success'], vacia: ['Sin precios', 'badge-warning'], js: ['Hecha con JavaScript', 'badge-warning'], pdf: ['PDF: aún no se lee', 'badge-info'], foto: ['Foto: necesita OCR', 'badge-warning'], login: ['Pide usuario', 'badge-error'], error: ['Error', 'badge-error'],
};
const TIPOS: Record<string, string> = { CELULAR: 'Celular', TABLET: 'Tablet', 'ROUTER BAC': 'Router', MODEM: 'Router', ROUTER: 'Router', LAPTOP: 'Laptop', TV: 'TV', IOT: 'IoT', COVER: 'Cover', CRISTAL: 'Cristal', CABLE: 'Cable', CARGADOR: 'Cargador', 'AUDIFONOS-HANDS FREE': 'Audífonos', CABECITA: 'Cargador' };
const tipoDe = (t: string) => TIPOS[t?.toUpperCase()] ?? (t ? titulo(t) : 'Otros');
const marcaDe = (m: string) => !m ? '' : /^HONOR/i.test(m) ? 'Honor' : /^XIAOMI/i.test(m) ? 'Xiaomi' : titulo(m);
const pct = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v)}%`;

/* ---------- equipos del ERP (agrupados por color) y a qué equipo corresponde cada producto de los suplidores ---------- */
export interface Equipo { id: string; nombre: string; articulos: ArticuloErp[]; precio: number; precioMax: number; marca: string; tipo: string; red: string }
export interface Coincidencia { item: ItemPrecio; fuente: FuentePrecio; como: 'confirmada' | 'recordada' | 'automática'; puntaje?: number }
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
  for (const it of vivos) { const h = huellaNombre(it.nombre); grupos.set(h, [...(grupos.get(h) ?? []), it]); }
  const hs = [...grupos.keys()];
  // 2) casi igual (90 %): se juntan
  const padre = hs.map((_, k) => k);
  const raiz = (k: number): number => padre[k] === k ? k : (padre[k] = raiz(padre[k]));
  const comp = crearComparador(hs.map((h, k) => ({ id: String(k), nombre: grupos.get(h)![0].nombre })));
  hs.forEach((h, k) => { for (const x of comp(grupos.get(h)![0].nombre, 4)) { const j = +x.id; if (j !== k && x.puntaje >= 0.9) padre[raiz(j)] = raiz(k); } });
  const porRaiz = new Map<number, ItemPrecio[]>();
  hs.forEach((h, k) => { const r = raiz(k); porRaiz.set(r, [...(porRaiz.get(r) ?? []), ...grupos.get(h)!]); });
  const equipos: Equipo[] = [], porEquipo = new Map<string, Coincidencia[]>(), deItem = new Map<string, string | null>();
  for (const its of porRaiz.values()) {
    const rep = [...its].sort((a, b) => a.nombre.length - b.nombre.length)[0];
    const id = 'sup:' + huellaNombre(rep.nombre), ps = its.map(i => i.precio);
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
  const porBase = new Map<string, ArticuloErp[]>();
  for (const a of d?.erp ?? []) { const l = porBase.get(a.base) ?? []; l.push(a); porBase.set(a.base, l); }
  const equipos: Equipo[] = [...porBase].map(([base, as]) => ({
    id: base, nombre: titulo(base), articulos: as, precio: Math.min(...as.map(a => a.importe)), precioMax: Math.max(...as.map(a => a.importe)),
    marca: marcaDe(as.find(a => a.marca)?.marca ?? ''), tipo: tipoDe(as.find(a => a.tipo)?.tipo ?? ''), red: as.find(a => a.red)?.red ?? '',
  }));
  const ids = new Set(equipos.map(e => e.id));
  const recordado = crearMemoria(d?.memoria, ids);
  // la red del ERP (4G/5G) también cuenta: un A17 5G del suplidor no es el A17 4G de la lista
  const comparar = crearComparador(equipos.map(e => ({ id: e.id, nombre: e.id + (/^[2345]G$/.test(e.red) ? ' ' + e.red : '') })));
  const porEquipo = new Map<string, Coincidencia[]>(), revisar: { item: ItemPrecio; sug: { id: string; nombre: string; puntaje: number }[] }[] = [];
  const deItem = new Map<string, string | null>();   // «suplidor|nombre» → equipo (para el historial de precios)
  let fuera = 0;   // productos del suplidor que no se parecen a nada de la lista (no los vendes)
  for (const item of d?.items ?? []) {
    const clave = item.fuente + '|' + item.nombre; deItem.set(clave, null);
    const fuente = d!.fuentes.find(f => f.id === item.fuente); if (!fuente || item.vinculo === 'ignorado') continue;
    let id: string | null = null, como: Coincidencia['como'] = 'confirmada', p: number | undefined;
    const mem = item.vinculo === 'pendiente' ? recordado(item.nombre) : null;
    if (mem?.vinculo === 'ignorado') continue;                       // ya se dijo «No es»
    if (item.vinculo === 'confirmado' && item.modeloId && ids.has(item.modeloId)) id = item.modeloId;
    else if (mem?.modeloId) { id = mem.modeloId; como = 'recordada'; }   // ya se confirmó algo igual: no se vuelve a preguntar
    else { const s = comparar(item.nombre); if (coincidenciaSegura(s)) { id = s[0].id; como = 'automática'; p = s[0].puntaje; } else if (s[0] && s[0].puntaje >= 0.3) revisar.push({ item, sug: s }); else fuera++; }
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
const mejoresPorFuente = (cs: Coincidencia[] = []) => {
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
export function preciosDeModelo(datos: DatosPrecios | undefined, g: Modelo) {
  if (!datos) return [];
  const { porEquipo } = resolverPrecios(datos);
  const codigos = new Set(g.variantes.map(v => v.codigo));
  const bases = new Set(datos.erp.filter(a => codigos.has(a.codigo)).map(a => a.base));
  return mejoresPorFuente([...bases].flatMap(b => porEquipo.get(b) ?? [])).map(c => ({ fuente: c.fuente, item: c.item }));
}

export function Precios() {
  const { modulo, aviso } = useEstado();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['precios', modulo], queryFn: () => api.precios(modulo) });
  const archivo = useRef<HTMLInputElement>(null);
  const [subiendo, setSubiendo] = useState(false);
  type Vista = 'todos' | 'barato' | 'caro';
  const [f, setF] = useState({ q: '', marca: '', tipos: [] as string[], redes: [] as string[], soloSup: true, vista: 'todos' as Vista, orden: 'ahorro' as 'ahorro' | 'contra' | 'nombre' | 'precio' });
  const [sel, setSel] = useState<number[]>([]);   // suplidores elegidos (vacío = todos)
  const [abierto, setAbierto] = useState<string | null>(null);
  const [masFiltros, setMasFiltros] = useState(false);   // tipo, red, orden…: escondidos hasta que se pidan
  const d = q.data;
  const { equipos, porEquipo, revisar, fuera, equipoDe, sinLista } = useMemo(() => resolverPrecios(d), [d]);
  const nombreDe = useMemo(() => { const m = new Map(equipos.map(e => [e.id, e.nombre])); return (id: string) => m.get(id) ?? titulo(id); }, [equipos]);
  const fuentes = d?.fuentes ?? [];
  const claro = modulo === 'claro';
  // fotos de listas: leer y revisar, ver una lista guardada o buscar un modelo
  type Sub = { tipo: 'leer'; archivo: File; fuenteId?: number | null; wa?: number } | { tipo: 'lista'; id: number } | { tipo: 'buscar' } | null;
  const [sub, setSub] = useState<Sub>(null);
  const fotoInput = useRef<HTMLInputElement>(null);
  const fotoPara = useRef<number | null>(null);
  const elegirFoto = (fuenteId?: number | null) => { fotoPara.current = fuenteId ?? null; fotoInput.current?.click(); };
  const [qrAbierto, setQrAbierto] = useState(false);
  /** Una foto traída de WhatsApp entra a la misma revisión que una foto elegida a mano, con el suplidor de su número. */
  const leerDeWhatsApp = async (w: FotoWa) => {
    const r = await fetch(`/api/whatsapp/fotos/${w.id}/archivo`);
    if (!r.ok) { await qc.invalidateQueries({ queryKey: ['whatsapp-fotos'] }); throw new Error('Esa foto ya no está (se leyó o se descartó).'); }
    const b = await r.blob();
    setSub({ tipo: 'leer', archivo: new File([b], `whatsapp-${w.id}.${(b.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg')}`, { type: b.type, lastModified: Date.parse(w.fecha) }), fuenteId: w.fuenteId, wa: w.id });
  };
  const unir: Unir = useMemo(() => {
    const comp = crearComparador(equipos.map(e => ({ id: e.id, nombre: e.id + (/^[2345]G$/.test(e.red) ? ' ' + e.red : '') })));
    const porId = new Map(equipos.map(e => [e.id, e]));
    const recordado = crearMemoria(d?.memoria, new Set(porId.keys()));
    return (nombre: string) => {
      const m = recordado(nombre);
      if (m) return m.modeloId ? { equipo: porId.get(m.modeloId)!, puntaje: 1, segura: true, recordado: true } : null;
      const r = comp(nombre); return r[0] ? { equipo: porId.get(r[0].id)!, puntaje: r[0].puntaje, segura: coincidenciaSegura(r) } : null;
    };
  }, [equipos, d?.memoria]);
  // Ctrl+V con una foto en la página de Precios: se abre para leerla
  useEffect(() => {
    if (claro || sub) return;
    const pegar = (e: ClipboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.('input, textarea')) return;
      const x = [...(e.clipboardData?.files ?? [])].find(esFoto);
      if (x) { e.preventDefault(); setSub({ tipo: 'leer', archivo: x }); }
    };
    addEventListener('paste', pegar); return () => removeEventListener('paste', pegar);
  }, [claro, sub]);
  const inputFoto = <input ref={fotoInput} type="file" accept="image/*" className="hidden" onChange={e => { const x = e.target.files?.[0]; if (x) setSub({ tipo: 'leer', archivo: x, fuenteId: fotoPara.current }); e.target.value = ''; }} />;

  const subir = async (file: File) => {
    setSubiendo(true);
    try { const fd = new FormData(); fd.append('lista', file); const r = await api.subirListaErp(fd); aviso(`Lista del ERP cargada: ${r.ep} de Equipos propios · ${r.claro} de Claro · ${r.acc} accesorios`, 'success'); await qc.invalidateQueries({ queryKey: ['precios'] }); }
    catch (e) { aviso((e as Error).message, 'error'); } finally { setSubiendo(false); if (archivo.current) archivo.current.value = ''; }
  };

  // suplidores que tienen algún equipo unido a la lista, y los que se están mirando (los elegidos o todos)
  const conDatos = fuentes.filter(x => equipos.some(e => porEquipo.get(e.id)?.some(c => c.fuente.id === x.id)));
  const columnas = sel.length ? conDatos.filter(x => sel.includes(x.id)) : conDatos;
  const unidos = (id: number) => equipos.filter(e => porEquipo.get(e.id)?.some(c => c.fuente.id === id)).length;

  /* filtros de equipo (búsqueda, marca, tipo, red) — sobre esto se calcula el resumen y la tabla */
  const base = useMemo(() => equipos.filter(e => (!f.q || (e.nombre + ' ' + e.articulos.map(a => a.codigo + ' ' + a.descripcion).join(' ')).toLowerCase().includes(f.q.toLowerCase()))
    && (!f.marca || e.marca === f.marca) && (!f.tipos.length || f.tipos.includes(e.tipo)) && (!f.redes.length || f.redes.includes(e.red || 'Sin dato')))
    .map(e => {
      const m = new Map(mejoresPorFuente(porEquipo.get(e.id)).map(c => [c.fuente.id, c]));
      const precios = columnas.map(c => m.get(c.id)).filter((x): x is Coincidencia => !!x).sort((a, b) => a.item.precio - b.item.precio);
      const ref = sinLista ? (precios.length > 1 ? precios.reduce((a, x) => a + x.item.precio, 0) / precios.length : null) : e.precio;
      return { e, m, barato: precios[0] ?? null, caro: precios.length > 1 ? precios[precios.length - 1] : null, n: precios.length, ref };
    }), [equipos, porEquipo, f.q, f.marca, f.tipos, f.redes, columnas, sinLista]);

  /* resumen por suplidor contra el precio de la lista */
  const resumen = columnas.map(c => {
    const xs = base.filter(r => r.m.has(c.id) && r.ref).map(r => ({ r, p: r.m.get(c.id)!.item.precio, ref: r.ref! }));
    const dif = xs.map(x => (x.p - x.ref) / x.ref * 100);
    return { c, n: xs.length, baratos: xs.filter(x => x.p < x.ref).length, caros: xs.filter(x => x.p > x.ref).length,
      prom: dif.length ? dif.reduce((a, b) => a + b, 0) / dif.length : null, gana: base.filter(r => r.n > 1 && r.barato?.fuente.id === c.id).length,
      pierde: base.filter(r => r.n > 1 && r.caro?.fuente.id === c.id).length };
  }).filter(x => x.n > 0);
  // cara a cara en los mismos equipos: el que más veces es el más barato y el que más veces es el más caro
  const mejorSup = resumen.length > 1 && resumen.some(x => x.gana) ? resumen.reduce((a, b) => (b.gana > a.gana || (b.gana === a.gana && (b.prom ?? 0) < (a.prom ?? 0)) ? b : a)).c.id : null;
  const peorSup = resumen.length > 1 && resumen.some(x => x.pierde) ? resumen.reduce((a, b) => (b.pierde > a.pierde || (b.pierde === a.pierde && (b.prom ?? 0) > (a.prom ?? 0)) ? b : a)).c.id : null;

  const filas = base.filter(r => (!f.soloSup || r.n > 0)
    && (sinLista || f.vista === 'todos' || (f.vista === 'barato' ? !!r.barato && r.barato.item.precio < r.e.precio : r.n > 0 && r.barato!.item.precio > r.e.precio)))
    .sort((a, b) => {
      // sin lista: primero los que tienen más diferencia entre el suplidor más barato y el más caro
      if (sinLista && f.orden !== 'nombre') return (b.n > 1 ? (b.caro!.item.precio - b.barato!.item.precio) / b.barato!.item.precio : -1) - (a.n > 1 ? (a.caro!.item.precio - a.barato!.item.precio) / a.barato!.item.precio : -1);
      const da = a.barato ? (a.barato.item.precio - a.e.precio) / a.e.precio : 9, db = b.barato ? (b.barato.item.precio - b.e.precio) / b.e.precio : 9;
      return f.orden === 'nombre' ? a.e.nombre.localeCompare(b.e.nombre) : f.orden === 'precio' ? b.e.precio - a.e.precio : f.orden === 'contra' ? (db === 9 ? -9 : db) - (da === 9 ? -9 : da) : da - db;
    });
  const marcas = [...new Set(equipos.map(e => e.marca).filter(Boolean))].sort();
  const tipos = [...new Map(equipos.map(e => [e.tipo, equipos.filter(x => x.tipo === e.tipo).length])).entries()].sort((a, b) => b[1] - a[1]).slice(0, 7).map(x => x[0]);
  const redes = ['5G', '4G', '3G', '2G', 'WiFi'].filter(r => equipos.some(e => e.red === r));
  const alterna = <T,>(l: T[], v: T) => l.includes(v) ? l.filter(x => x !== v) : [...l, v];
  const activos: [string, () => void][] = [
    ...(f.q ? [[`Buscar: ${f.q}`, () => setF(p => ({ ...p, q: '' }))] as [string, () => void]] : []),
    ...(f.marca ? [[`Marca: ${f.marca}`, () => setF(p => ({ ...p, marca: '' }))] as [string, () => void]] : []),
    ...sel.map(id => [`Suplidor: ${fuentes.find(x => x.id === id)?.nombre}`, () => setSel(s => s.filter(x => x !== id))] as [string, () => void]),
    ...f.tipos.map(t => [`Tipo: ${t}`, () => setF(p => ({ ...p, tipos: p.tipos.filter(x => x !== t) }))] as [string, () => void]),
    ...f.redes.map(t => [`Red: ${t}`, () => setF(p => ({ ...p, redes: p.redes.filter(x => x !== t) }))] as [string, () => void]),
    ...(f.vista !== 'todos' ? [[f.vista === 'barato' ? 'Un suplidor está más barato' : 'Todos los suplidores están más caros', () => setF(p => ({ ...p, vista: 'todos' }))] as [string, () => void]] : []),
  ];
  const chip = (on: boolean) => `btn btn-xs rounded-full ${on ? 'btn-primary' : 'btn-ghost border border-base-300'}`;
  const vsLista = (p: number, mio: number) => { const v = (p - mio) / mio * 100; return <span className={`text-[10px] ${v < 0 ? 'text-success' : v > 0 ? 'text-error' : 'opacity-60'}`}>{pct(v)}</span>; };

  if (q.isLoading) return <main className="flex-1 px-6 pt-6"><Cargando /></main>;
  if (sub) return (
    <main className="flex-1 px-6 pt-6 pb-28">
      {sub.tipo === 'leer' ? <LeerFoto key={sub.archivo.name + sub.archivo.size + sub.archivo.lastModified} archivo={sub.archivo} fuentes={fuentes} fuenteInicial={sub.fuenteId} unir={unir} onCerrar={() => setSub(null)} onGuardada={id => {
        if (sub.wa) api.whatsappLeida(sub.wa, id).then(() => qc.invalidateQueries({ queryKey: ['whatsapp-fotos'] })).catch(e => aviso((e as Error).message, 'error'));
        setSub(null); scrollTo({ top: 0 }); }} />
        : sub.tipo === 'lista' ? <ListaGuardada key={sub.id} id={sub.id} unir={unir} onVolver={() => setSub(null)} onNueva={fid => elegirFoto(fid)} />
        : <BuscarModelo equipos={equipos} unir={unir} onVolver={() => setSub(null)} onAbrir={id => setSub({ tipo: 'lista', id })} />}
      {inputFoto}
    </main>);
  const viejas = fuentes.filter(x => x.tipo === 'foto' && x.vigencia && Date.now() - Date.parse(x.vigencia + 'T00:00') > 7 * 86400000);

  return (
    <main className="flex-1 px-6 pt-6 pb-28 space-y-4">
      <div className="flex items-end gap-4 flex-wrap">
        <Cabecera ceja={`${MODULOS[modulo]} · Precios`} titulo={<>Comparativa de <span className="grad-text">precios</span></>}
          sub={claro ? 'Tu lista de precios del ERP contra lo que cobra Claro por el mismo equipo.' : 'Tu lista de precios del ERP contra lo que cobra cada suplidor: por su página web o por la foto de su lista.'} />
        <div className="ml-auto flex gap-2 self-center flex-wrap">
          <button className="btn btn-ghost border border-base-300" onClick={() => setSub({ tipo: 'buscar' })}><Ico n="search" className="w-4 h-4" />Buscar modelo</button>
          {!claro && <button className="btn btn-primary editable" onClick={() => elegirFoto()}><Ico n="camera" className="w-4 h-4" />Leer foto de una lista</button>}
          {!claro && <BotonWhatsApp onAbrir={() => setQrAbierto(true)} />}
          {inputFoto}
        </div>
        <div className="rounded-box bg-base-100 border border-base-300 px-4 py-2.5 flex items-center gap-3">
          <div><div className="text-[11px] opacity-60">Tu lista de precios (ERP)</div>
            <div className="text-sm font-semibold">{d?.lista ? `${d.lista.nombre} · ${hace(d.lista.creado)} · ${equipos.reduce((a, e) => a + e.articulos.length, 0)} artículos` : 'todavía no se ha cargado'}</div></div>
          <input ref={archivo} type="file" accept=".xlsx,.xls" className="hidden" onChange={e => e.target.files?.[0] && subir(e.target.files[0])} />
          <button className="btn btn-sm btn-ghost border border-base-300 editable" disabled={subiendo} onClick={() => archivo.current?.click()}>{subiendo ? <span className="loading loading-spinner loading-xs" /> : <Ico n="upload" className="w-4 h-4" />}{d?.lista ? 'Actualizar' : 'Cargar lista'}</button>
        </div>
      </div>

      {!claro && <PanelWhatsApp fuentes={fuentes} onLeer={leerDeWhatsApp} onLista={id => setSub({ tipo: 'lista', id })} />}
      {qrAbierto && <VentanaQr onCerrar={() => setQrAbierto(false)} />}

      {/* ---- suplidores: agregar, leer y elegir cuáles comparar ---- */}
      {!claro && !fuentes.some(x => x.tipo === 'foto') && <ZonaFoto onArchivo={x => setSub({ tipo: 'leer', archivo: x })} />}
      <Suplidores fuentes={fuentes} sel={sel} setSel={setSel} unidos={unidos} onFoto={elegirFoto} onLista={id => setSub({ tipo: 'lista', id })} />
      {viejas.map(x => <div key={x.id} className="alert alert-soft alert-warning text-sm py-2"><Ico n="clock" className="w-4 h-4" />
        <span><b>{x.nombre}</b>: su lista es del {new Date(x.vigencia + 'T00:00').toLocaleDateString('es-DO', { day: 'numeric', month: 'short' })} (hace {Math.round((Date.now() - Date.parse(x.vigencia + 'T00:00')) / 86400000)} días). Pídele la nueva o sigue comparando con esa.</span>
        <button className="btn btn-xs ml-auto editable" onClick={() => elegirFoto(x.id)}><Ico n="camera" className="w-3.5 h-3.5" />Lista nueva</button></div>)}

      {sinLista && equipos.length > 0 && <div className="alert alert-soft alert-info text-sm"><Ico n="alert" className="w-4 h-4" />
        <span>Tu lista de precios del ERP no está cargada: <b>se comparan los suplidores entre sí</b>. Cárgala para ver también tu precio.</span>
        <button className="btn btn-xs ml-auto editable" onClick={() => archivo.current?.click()}><Ico n="upload" className="w-3.5 h-3.5" />Cargar lista del ERP</button></div>}

      {!d?.lista && !equipos.length ? (
        <div className="rounded-box bg-base-100 border border-base-300 p-10 text-center">
          <div className="text-xl font-extrabold">Sube tu lista de precios del ERP</div>
          <p className="opacity-70 mt-1 text-sm">Es el archivo <b>report_xls.xlsx</b>. De ahí se toman el nombre de cada equipo (<code>articulo_descrip</code>) y su precio (<code>importe</code>) para compararlos con los suplidores.</p>
          <button className="btn btn-primary mt-4 editable" onClick={() => archivo.current?.click()}><Ico n="upload" className="w-4 h-4" />Cargar lista del ERP</button>
        </div>
      ) : <>
        {/* ---- resumen por suplidor ---- */}
        {resumen.length > 0 && <section>
          <div className="flex items-baseline gap-2 mb-2"><div className="font-bold">{sinLista ? 'Cada suplidor contra los demás' : 'Cada suplidor contra tu lista'}</div><span className="text-xs opacity-60">{sinLista ? 'diferencia promedio contra el precio promedio de los suplidores en los mismos equipos' : 'diferencia promedio contra tu precio'} · “Mejor precio” = el que más veces es el más barato entre los suplidores · clic para ver solo ese</span></div>
          <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${Math.min(4, resumen.length)}, minmax(0,1fr))` }}>
            {resumen.map(x => (
              <button key={x.c.id} onClick={() => setSel(s => s.length === 1 && s[0] === x.c.id ? [] : [x.c.id])}
                className={`rounded-box bg-base-100 border p-4 text-left hover:border-primary ${sel.length === 1 && sel[0] === x.c.id ? 'border-2 border-primary' : 'border-base-300'}`}>
                <div className="flex items-center gap-2"><span className="opacity-60 shrink-0"><Ico n={x.c.tipo === 'foto' ? 'camera' : 'link'} className="w-4 h-4" /></span><b className="truncate">{x.c.nombre}</b>
                  {x.c.id === mejorSup && <span className="badge badge-success badge-sm">Mejor precio</span>}{x.c.id === peorSup && <span className="badge badge-error badge-soft badge-sm">Más caro</span>}</div>
                <div className={`text-3xl font-extrabold num mt-1 ${x.prom == null ? '' : x.prom < 0 ? 'text-success' : 'text-error'}`}>{x.prom == null ? '—' : pct(x.prom)}</div>
                <div className="text-xs opacity-70">{x.prom == null ? '' : `${x.prom < 0 ? 'más barato' : 'más caro'} que ${sinLista ? 'los demás' : 'tu lista'}, en promedio`}</div>
                <div className="flex gap-3 mt-2 text-xs"><span><b className="num">{x.n}</b> comparados</span><span className="text-success"><b className="num">{x.baratos}</b> más baratos</span><span className="text-error"><b className="num">{x.caros}</b> más caros</span></div>
                {resumen.length > 1 && <div className="text-[11px] opacity-80 mt-1">El más barato de todos en <b className="text-success">{x.gana}</b> · el más caro en <b className="text-error">{x.pierde}</b> equipo(s)</div>}
              </button>))}
          </div>
        </section>}

        {/* ---- qué bajó, qué subió y cuánto ---- */}
        <CambiosPrecio modulo={modulo} equipoDe={equipoDe} nombreDe={nombreDe} />

        {/* ---- tabla ---- */}
        <section className="rounded-box bg-base-100 border border-base-300">
          <div className="p-4 border-b border-base-300 space-y-3">
            <div className="flex items-center gap-2 flex-wrap">
              <label className="input input-sm w-64"><Ico n="search" className="w-4 h-4 opacity-50" /><input type="search" placeholder="Buscar equipo o código…" value={f.q} onChange={e => setF(p => ({ ...p, q: e.target.value }))} /></label>
              <select className="select select-sm w-44" value={f.marca} onChange={e => setF(p => ({ ...p, marca: e.target.value }))} aria-label="Marca"><option value="">Todas las marcas</option>{marcas.map(m => <option key={m}>{m}</option>)}</select>
              {!sinLista && <div className="join">{([['todos', 'Todos'], ['barato', 'Un suplidor más barato'], ['caro', 'Todos más caros']] as const).map(([k, t]) =>
                <button key={k} className={`btn btn-sm join-item ${f.vista === k ? 'btn-primary' : ''}`} onClick={() => setF(p => ({ ...p, vista: k }))}>{t}</button>)}</div>}
              <button className={`btn btn-sm ml-auto ${masFiltros || f.tipos.length || f.redes.length || f.orden !== 'ahorro' || !f.soloSup ? 'btn-active' : 'btn-ghost border border-base-300'}`}
                aria-expanded={masFiltros} onClick={() => setMasFiltros(m => !m)}><Ico n="filter" className="w-4 h-4" />Más filtros{f.tipos.length + f.redes.length > 0 ? ` (${f.tipos.length + f.redes.length})` : ''}</button>
            </div>
            {masFiltros && <div className="flex items-center gap-4 flex-wrap text-sm rounded-box bg-base-200/50 p-3">
              <select className="select select-sm w-56" value={f.orden} onChange={e => setF(p => ({ ...p, orden: e.target.value as typeof f.orden }))} aria-label="Orden">
                <option value="ahorro">Ordenar: mayor ahorro</option><option value="contra">Ordenar: suplidor más caro que yo</option><option value="precio">Ordenar: mi precio más alto</option><option value="nombre">Ordenar: nombre</option></select>
              {tipos.length > 1 && <div className="flex items-center gap-1.5 flex-wrap"><span className="text-xs opacity-60 mr-1">Tipo</span>{tipos.map(t => <button key={t} className={chip(f.tipos.includes(t))} onClick={() => setF(p => ({ ...p, tipos: alterna(p.tipos, t) }))}>{t}</button>)}</div>}
              {redes.length > 0 && <div className="flex items-center gap-1.5"><span className="text-xs opacity-60 mr-1">Red</span>{redes.map(t => <button key={t} className={chip(f.redes.includes(t))} onClick={() => setF(p => ({ ...p, redes: alterna(p.redes, t) }))}>{t}</button>)}</div>}
              <label className="flex items-center gap-1.5 cursor-pointer"><input type="checkbox" className="toggle toggle-xs toggle-primary" checked={f.soloSup} onChange={e => setF(p => ({ ...p, soloSup: e.target.checked }))} />Solo con precio de suplidor</label>
            </div>}
            {activos.length > 0 && <div className="flex flex-wrap gap-1.5">{activos.map(([t, quitar]) => <span key={t} className="badge badge-primary badge-soft gap-1 py-3">{t}<button onClick={quitar} aria-label={`Quitar ${t}`} className="opacity-70 hover:opacity-100">✕</button></span>)}
              <button className="btn btn-ghost btn-xs" onClick={() => { setF(p => ({ ...p, q: '', marca: '', tipos: [], redes: [], vista: 'todos' })); setSel([]); }}>Limpiar todo</button></div>}
          </div>
          <div className="px-4 py-2 text-xs opacity-60 flex gap-4"><span>{filas.length} de {equipos.length} equipos</span>
            <span><span className="text-success font-bold">✓</span> el suplidor más barato · <span className="text-error font-bold">▲</span> el más caro · % = {sinLista ? 'contra el promedio de los suplidores' : 'contra tu precio'}</span></div>
          {!filas.length ? <div className="p-10 text-center opacity-60 text-sm">{!conDatos.length ? 'Todavía no hay precios de suplidores unidos a tu lista. Agrega un suplidor arriba.' : 'Ningún equipo con estos filtros.'}</div> :
          <div className="overflow-x-auto"><table className="table table-sm">
            <thead><tr><th>{sinLista ? 'Equipo' : 'Equipo (tu lista)'}</th>{!sinLista && <th className="text-right">Mi precio</th>}
              {columnas.map(c => <th key={c.id} className="text-right"><span className="inline-flex items-center gap-1"><span className="opacity-60"><Ico n={c.tipo === 'foto' ? 'camera' : 'link'} className="w-3.5 h-3.5" /></span>{c.nombre}</span></th>)}
              <th className="text-right">Más barato</th><th className="text-right">Más caro</th><th className="text-right">{sinLista ? 'Diferencia entre suplidores' : 'Ahorro vs. mi precio'}</th></tr></thead>
            <tbody>{filas.slice(0, 150).map(({ e, m, barato, caro, ref }) => {
              const dif = barato ? barato.item.precio - e.precio : null, ab = abierto === e.id;
              return [
                <tr key={e.id} className={`cursor-pointer hover:bg-base-200/60 ${ab ? 'bg-primary/10' : ''}`} onClick={() => setAbierto(ab ? null : e.id)}>
                  <td className="min-w-52"><div className="font-semibold">{e.nombre}</div><div className="text-[10px] opacity-60">{[e.marca, e.tipo, e.red].filter(Boolean).join(' · ')}{e.articulos.length > 1 ? ` · ${e.articulos.length} colores` : ''}</div></td>
                  {!sinLista && <td className="text-right num font-semibold">{rd(e.precio)}{e.precioMax !== e.precio && <div className="text-[10px] opacity-60">hasta {rd(e.precioMax)}</div>}</td>}
                  {columnas.map(c => { const x = m.get(c.id); const esB = !!x && barato?.item.id === x.item.id && !!caro, esC = !!x && caro?.item.id === x.item.id; return (
                    <td key={c.id} className={`text-right num ${esB ? 'text-success font-bold' : esC ? 'text-error' : ''}`}>
                      {x ? <>{esB ? '✓ ' : esC ? '▲ ' : ''}{rd(x.item.precio)}<div>{ref ? vsLista(x.item.precio, ref) : null}</div>
                        {x.item.anterior != null && x.item.anterior !== x.item.precio && <div title={`Antes: ${rd(x.item.anterior)}`}><Diferencia dif={x.item.precio - x.item.anterior} chico /></div>}</> : <span className="opacity-30">—</span>}</td>); })}
                  <td className="text-right">{barato ? <><div className="font-bold num text-success">{rd(barato.item.precio)}</div><div className="text-[10px] opacity-70">{barato.fuente.nombre}</div></> : <span className="opacity-40">—</span>}</td>
                  <td className="text-right">{caro ? <><div className="font-bold num text-error">{rd(caro.item.precio)}</div><div className="text-[10px] opacity-70">{caro.fuente.nombre}</div></> : <span className="opacity-40">—</span>}</td>
                  {sinLista ? <td className="text-right num font-semibold">{barato && caro && caro.item.precio > barato.item.precio ? <>{rd(caro.item.precio - barato.item.precio)}<div className="text-[10px] font-normal opacity-70">te ahorras con {barato.fuente.nombre}</div></> : <span className="opacity-40">{barato ? 'solo 1 suplidor' : '—'}</span>}</td> :
                  <td className={`text-right num font-semibold ${dif == null ? '' : dif < 0 ? 'text-success' : dif > 0 ? 'text-error' : ''}`}>{dif == null ? '—' : dif < 0 ? <>{rd(-dif)}<div className="text-[10px]">más barato</div></> : dif > 0 ? <>{rd(dif)}<div className="text-[10px]">todos más caros</div></> : 'igual'}</td>}
                </tr>,
                ab && <tr key={e.id + '-det'} className="bg-base-200/40"><td colSpan={(sinLista ? 4 : 5) + columnas.length}><Detalle e={e} cs={porEquipo.get(e.id) ?? []} equipos={equipos} equipoDe={equipoDe} sinLista={sinLista} /></td></tr>,
              ];
            })}</tbody>
          </table></div>}
          {filas.length > 150 && <div className="p-3 text-center text-xs opacity-60">Mostrando 150 de {filas.length}. Usa los filtros para acotar.</div>}
        </section>

        {revisar.length > 0 && <PorRevisar lista={revisar} equipos={equipos} fuentes={fuentes} />}
        {(d?.memoria.length ?? 0) > 0 && <Recordados memoria={d!.memoria} equipos={equipos} />}
        {fuera > 0 && <p className="text-[11px] opacity-60">{fuera} producto(s) de los suplidores no se parecen a ningún equipo de tu lista (no los vendes o son de otro módulo).</p>}
      </>}
    </main>
  );
}

/* Detalle de un equipo: sus artículos en el ERP y lo que se leyó en cada suplidor */
function Detalle({ e, cs, equipos, equipoDe, sinLista }: { e: Equipo; cs: Coincidencia[]; equipos: Equipo[]; equipoDe: Parameters<typeof HistorialEquipo>[0]['equipoDe']; sinLista: boolean }) {
  const { modulo } = useEstado();
  return (<>
    <div className="grid md:grid-cols-2 gap-4 py-2">
      <div><div className="text-xs font-bold mb-1">En la lista del ERP</div>
        {sinLista ? <div className="text-sm opacity-60">Tu lista del ERP no está cargada: aquí se comparan solo los suplidores.</div> :
        <table className="table table-xs"><thead><tr><th>Código</th><th>Nombre (articulo_descrip)</th><th className="text-right">Precio (importe)</th></tr></thead>
          <tbody>{e.articulos.map(a => <tr key={a.codigo}><td className="num">{a.codigo}</td><td>{a.descripcion}</td><td className="text-right num">{rd(a.importe)}</td></tr>)}</tbody></table>}</div>
      <div><div className="text-xs font-bold mb-1">Leído en los suplidores</div>
        {!cs.length ? <div className="text-sm opacity-60">Ningún suplidor lo tiene.</div> :
        <table className="table table-xs"><tbody>{cs.slice().sort((a, b) => a.item.precio - b.item.precio).map(c => (
          <tr key={c.item.id}><td className="font-semibold">{c.fuente.nombre}</td><td className="opacity-80">“{c.item.nombre}”</td><td className="text-right num font-semibold">{rd(c.item.precio)}</td>
            <td className="text-[10px] opacity-70 whitespace-nowrap">{c.como === 'automática' ? `por nombre · ${Math.round((c.puntaje ?? 0) * 100)}%` : c.como === 'recordada' ? 'recordado (ya lo confirmaste)' : 'confirmado'}</td>
            <td className="text-right">{!sinLista && <CambiarEquipo item={c.item} equipos={equipos} actual={e.id} />}</td></tr>))}</tbody></table>}
        {!sinLista && <div className="text-[10px] opacity-60 mt-1">Si un producto no es este equipo, cámbialo o ignóralo.</div>}</div>
    </div>
    <HistorialEquipo modulo={modulo} equipoId={e.id} equipoDe={equipoDe} nombre={e.nombre} />
  </>);
}

/* Cambiar a qué equipo del ERP corresponde un producto leído (o ignorarlo) */
function CambiarEquipo({ item, equipos, actual, sug = [] }: { item: ItemPrecio; equipos: Equipo[]; actual?: string; sug?: { id: string; nombre: string; puntaje: number }[] }) {
  const { modulo, aviso } = useEstado();
  const qc = useQueryClient();
  const [val, setVal] = useState(actual ?? sug[0]?.id ?? '');
  const guardar = async (vinculo: 'confirmado' | 'ignorado', modeloId?: string) => {
    try { await api.vincularPrecio(item.id, modulo, { vinculo, modeloId: vinculo === 'confirmado' ? modeloId : null }); await qc.invalidateQueries({ queryKey: ['precios'] }); }
    catch (e) { aviso((e as Error).message, 'error'); }
  };
  return (
    <div className="flex items-center gap-1 justify-end editable" onClick={e => e.stopPropagation()}>
      <select className="select select-xs w-56" value={val} onChange={e => setVal(e.target.value)} aria-label={`Equipo para ${item.nombre}`}>
        <option value="">— elegir equipo —</option>
        {sug.length > 0 && <optgroup label="Parecidos">{sug.map(m => <option key={'s' + m.id} value={m.id}>{titulo(m.nombre)} ({Math.round(m.puntaje * 100)}%)</option>)}</optgroup>}
        <optgroup label="Todos">{equipos.map(m => <option key={m.id} value={m.id}>{m.nombre}</option>)}</optgroup>
      </select>
      <button className="btn btn-xs btn-success" disabled={!val || val === actual} onClick={() => guardar('confirmado', val)}>{actual ? 'Cambiar' : 'Es este'}</button>
      <button className="btn btn-xs btn-ghost" onClick={() => guardar('ignorado')}>Ignorar</button>
    </div>
  );
}

/* Productos leídos sin un equipo seguro en la lista del ERP */
function PorRevisar({ lista, equipos, fuentes }: { lista: { item: ItemPrecio; sug: { id: string; nombre: string; puntaje: number }[] }[]; equipos: Equipo[]; fuentes: FuentePrecio[] }) {
  const { modulo, aviso } = useEstado();
  const qc = useQueryClient();
  const [abierto, setAbierto] = useState(true);
  // el equipo elegido para cada producto (de entrada, la sugerencia que más se parece) y cuáles entran en «Aceptar todos»
  const [elegido, setElegido] = useState<Record<number, string>>({});
  // marcado a mano (sí/no); si no se tocó: marcado, salvo que el precio difiera más de 40 % (seguro no es el mismo)
  const [marca, setMarca] = useState<Record<number, boolean>>({});
  const [ocupado, setOcupado] = useState<string | null>(null);
  const porId = useMemo(() => new Map(equipos.map(e => [e.id, e])), [equipos]);
  const eq = (item: ItemPrecio, sug: { id: string }[]) => elegido[item.id] ?? sug[0]?.id ?? '';
  const sospechoso = (item: ItemPrecio, id: string) => { const e = porId.get(id); return !!e && Math.abs(item.precio - e.precio) / e.precio > 0.4; };
  const incluido = (item: ItemPrecio, sug: { id: string }[]) => { const id = eq(item, sug); return !!id && (marca[item.id] ?? !sospechoso(item, id)); };
  const marcados = lista.filter(({ item, sug }) => incluido(item, sug));
  const hacer = async (clave: string, fn: () => Promise<unknown>, ok?: string) => {
    setOcupado(clave);
    try { await fn(); if (ok) aviso(ok, 'success'); await qc.invalidateQueries({ queryKey: ['precios'] }); } catch (e) { aviso((e as Error).message, 'error'); } finally { setOcupado(null); }
  };
  const aceptarTodos = () => hacer('todos', () => api.aceptarPrecios(modulo, marcados.map(({ item, sug }) => ({ id: item.id, modeloId: eq(item, sug) }))),
    `Se unieron ${marcados.length} producto(s) a tu lista: ya entran en la comparativa.`);
  const colorPct = (p: number) => p >= 0.6 ? 'badge-success' : p >= 0.45 ? 'badge-warning' : 'badge-ghost';
  return (
    <section className="rounded-box bg-base-100 border border-warning/50">
      <div className="px-4 py-3 flex items-center gap-2 flex-wrap">
        <button className="flex items-center gap-2 text-left" onClick={() => setAbierto(a => !a)}>
          <span className="text-sm">{abierto ? '▾' : '▸'}</span><span className="font-bold">Por revisar</span><span className="badge badge-warning badge-sm">{lista.length}</span></button>
        <span className="text-xs opacity-60">se parecen a un equipo de tu lista, pero no lo suficiente para unirlos solos. Revisa la sugerencia: desmarca lo que no sea y acepta el resto (lo que tiene un precio muy distinto al tuyo sale sin marcar). Lo que confirmes se recuerda: la próxima vez se une solo.</span>
        <button className="btn btn-sm btn-primary ml-auto editable" disabled={!marcados.length || !!ocupado}
          onClick={() => { if (confirm(`¿Unir los ${marcados.length} producto(s) marcados con el equipo sugerido (o el que elegiste)?`)) aceptarTodos(); }}>
          {ocupado === 'todos' ? <span className="loading loading-spinner loading-xs" /> : <Ico n="check" className="w-4 h-4" />}Aceptar todos ({marcados.length})</button>
      </div>
      {abierto && <div className="max-h-[560px] overflow-auto fino border-t border-base-300"><table className="table table-sm">
        <thead className="sticky top-0 bg-base-100 z-[1]"><tr>
          <th className="w-8"><input type="checkbox" className="checkbox checkbox-xs editable" aria-label="Marcar todos" checked={marcados.length === lista.length && lista.length > 0}
            onChange={e => setMarca(Object.fromEntries(lista.map(x => [x.item.id, e.target.checked])))} /></th>
          <th>Leído en el suplidor</th><th className="text-right">Su precio</th><th>Sugerencia: ¿es este equipo de tu lista?</th><th className="text-right">Tu precio</th><th className="text-right">Dif.</th><th /></tr></thead>
        <tbody>{lista.map(({ item, sug }) => {
          const id = eq(item, sug), e = porId.get(id), s = sug.find(x => x.id === id), on = incluido(item, sug);
          const dif = e ? (item.precio - e.precio) / e.precio * 100 : null;
          return (
            <tr key={item.id} className={on ? '' : 'opacity-55'}>
              <td><input type="checkbox" className="checkbox checkbox-xs editable" checked={on} disabled={!id} aria-label={`Incluir ${item.nombre}`}
                onChange={ev => setMarca(m => ({ ...m, [item.id]: ev.target.checked }))} /></td>
              <td><div className="font-medium">{item.nombre}</div><div className="text-[11px] opacity-60">{fuentes.find(x => x.id === item.fuente)?.nombre}</div></td>
              <td className="text-right num">{rd(item.precio)}</td>
              <td className="editable"><div className="flex items-center gap-1.5">
                {s && <span className={`badge badge-xs ${colorPct(s.puntaje)}`} title="Qué tanto se parecen los nombres">{Math.round(s.puntaje * 100)}%</span>}
                <select className="select select-xs w-64" value={id} onChange={ev => setElegido(x => ({ ...x, [item.id]: ev.target.value }))} aria-label={`Equipo para ${item.nombre}`}>
                  <option value="">— elegir equipo —</option>
                  {sug.length > 0 && <optgroup label="Parecidos">{sug.map(m => <option key={'s' + m.id} value={m.id}>{titulo(m.nombre)} ({Math.round(m.puntaje * 100)}%)</option>)}</optgroup>}
                  <optgroup label="Todos">{equipos.map(m => <option key={m.id} value={m.id}>{m.nombre}</option>)}</optgroup>
                </select></div></td>
              <td className="text-right num text-xs">{e ? rd(e.precio) : '—'}</td>
              <td className={`text-right num text-xs ${dif == null ? 'opacity-40' : dif < 0 ? 'text-success' : 'text-error'}`}
                title={dif != null && Math.abs(dif) > 40 ? 'Diferencia muy grande: puede que no sea el mismo equipo' : ''}>{dif == null ? '—' : `${dif > 0 ? '+' : ''}${Math.round(dif)}%`}{dif != null && Math.abs(dif) > 40 ? ' ⚠' : ''}</td>
              <td className="text-right whitespace-nowrap editable">
                <button className="btn btn-xs btn-success" disabled={!id || !!ocupado} onClick={() => hacer('u' + item.id, () => api.vincularPrecio(item.id, modulo, { vinculo: 'confirmado', modeloId: id }))}>Es este</button>
                <button className="btn btn-xs btn-ghost" disabled={!!ocupado} onClick={() => hacer('i' + item.id, () => api.vincularPrecio(item.id, modulo, { vinculo: 'ignorado', modeloId: null }))}>No es</button></td>
            </tr>);
        })}</tbody>
      </table></div>}
    </section>
  );
}

/* Lo que la app recuerda de «Por revisar»: se puede olvidar para que vuelva a preguntar */
function Recordados({ memoria, equipos }: { memoria: MemoriaPrecio[]; equipos: Equipo[] }) {
  const { modulo, aviso } = useEstado();
  const qc = useQueryClient();
  const [abierto, setAbierto] = useState(false);
  const [q, setQ] = useState('');
  const nombre = (id: string | null) => id ? equipos.find(e => e.id === id)?.nombre ?? titulo(id) : null;
  const lista = memoria.filter(m => !q || (m.ejemplo + ' ' + (m.modeloId ?? '')).toLowerCase().includes(q.toLowerCase()));
  const olvidar = async (m: MemoriaPrecio) => {
    try { await api.olvidarPrecio(modulo, m.huella); await qc.invalidateQueries({ queryKey: ['precios'] }); aviso(`Olvidado: «${m.ejemplo}» vuelve a «Por revisar».`, 'success'); }
    catch (e) { aviso((e as Error).message, 'error'); }
  };
  return (
    <section className="rounded-box bg-base-100 border border-base-300">
      <button className="w-full px-4 py-3 flex items-center gap-2 text-left" onClick={() => setAbierto(a => !a)}>
        <span className="text-sm">{abierto ? '▾' : '▸'}</span><span className="font-bold">Lo que la app recuerda</span><span className="badge badge-ghost badge-sm">{memoria.length}</span>
        <span className="text-xs opacity-60">lo que confirmaste en «Por revisar»: si vuelve a llegar algo igual (de cualquier suplidor o en otra foto), se une solo</span></button>
      {abierto && <div className="border-t border-base-300">
        <div className="px-4 py-2"><label className="input input-sm w-72"><Ico n="search" className="w-4 h-4 opacity-50" /><input type="search" placeholder="Buscar…" value={q} onChange={e => setQ(e.target.value)} /></label></div>
        <div className="max-h-96 overflow-auto fino"><table className="table table-sm">
          <thead><tr><th>Como venía escrito</th><th>Se une a</th><th>Desde</th><th /></tr></thead>
          <tbody>{lista.map(m => (
            <tr key={m.huella}><td className="font-medium">{m.ejemplo}</td>
              <td>{m.vinculo === 'ignorado' ? <span className="badge badge-ghost badge-sm">No es ningún equipo de tu lista</span> : nombre(m.modeloId)}</td>
              <td className="text-xs opacity-60 whitespace-nowrap">{new Date(m.creado).toLocaleDateString('es-DO', { day: 'numeric', month: 'short' })}</td>
              <td className="text-right editable"><button className="btn btn-xs btn-ghost" onClick={() => olvidar(m)} title="Que vuelva a preguntar">Olvidar</button></td></tr>))}</tbody>
        </table></div>
      </div>}
    </section>
  );
}

/* Barra de suplidores (arriba): agregar uno, leerlos, pausarlos o quitarlos, y elegir cuáles comparar. Claro va aparte. */
function Suplidores({ fuentes, sel, setSel, unidos, onFoto, onLista }: { fuentes: FuentePrecio[]; sel: number[]; setSel: (f: (s: number[]) => number[]) => void; unidos: (id: number) => number; onFoto: (fuenteId?: number | null) => void; onLista: (id: number) => void }) {
  const { modulo, aviso } = useEstado();
  const qc = useQueryClient();
  const [nuevo, setNuevo] = useState({ nombre: '', url: '' });
  const [agregando, setAgregando] = useState<false | 'elegir' | 'enlace'>(false);
  const [menu, setMenu] = useState<number | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [nueva, setNueva] = useState(false);
  const qPap = useQuery({ queryKey: ['papelera', modulo], queryFn: () => api.papelera(modulo) });
  const [verPap, setVerPap] = useState(false);
  const hayFotos = fuentes.some(x => x.tipo === 'foto');
  const [conFotos, setConFotos] = useState(true);
  const claro = modulo === 'claro', grupo = claro ? 'claro' : 'otros';
  const hacer = async (clave: string, fn: () => Promise<unknown>) => {
    setOcupado(clave);
    try { await fn(); } catch (e) { aviso((e as Error).message, 'error'); } finally { setOcupado(null); await Promise.all([qc.invalidateQueries({ queryKey: ['precios'] }), qc.invalidateQueries({ queryKey: ['papelera'] })]); }
  };
  const leer = (x: FuentePrecio) => hacer('f' + x.id, async () => { const r = await api.leerFuente(x.id); aviso(`${x.nombre}: ${r.detalle}`, r.estado === 'ok' ? 'success' : 'warning'); });
  const agregar = () => hacer('nuevo', async () => {
    const x = await api.crearFuente({ nombre: nuevo.nombre, url: nuevo.url, grupo }); setNuevo({ nombre: '', url: '' }); setAgregando(false);
    const r = await api.leerFuente(x.id); aviso(`${x.nombre}: ${r.detalle}`, r.estado === 'ok' ? 'success' : 'warning');
  });
  const revisar = () => hacer('revisar', async () => {
    const r = await api.revisarPrecios(modulo); const bien = r.filter(x => x.estado === 'ok').length;
    if (!r.length) { aviso('Datos al día. Tus suplidores son por foto: para precios nuevos, sube la foto de su lista nueva («⋯» → «Lista nueva»).', 'info'); return; }
    const c = r.reduce((a, x) => ({ n: a.n + x.cambios.nuevos, s: a.s + x.cambios.subieron, b: a.b + x.cambios.bajaron }), { n: 0, s: 0, b: 0 });
    const txt = [c.b && `${c.b} bajaron`, c.s && `${c.s} subieron`, c.n && `${c.n} nuevos`].filter(Boolean).join(', ') || 'sin cambios de precio';
    aviso(`Revisadas ${bien} de ${r.length} páginas: ${txt}.${bien < r.length ? ' Las que fallaron conservan sus precios de antes.' : ''}`, bien === r.length ? 'success' : 'warning');
  });
  const elegido = (id: number) => !sel.length || sel.includes(id);
  return (
    <section className="rounded-box bg-base-100 border border-base-300 p-4">
      <div className="flex items-center gap-2 flex-wrap">
        <div className="font-bold mr-1">{claro ? 'Claro' : 'Suplidores'}</div>
        <span className="text-xs opacity-60 mr-2">{claro ? 'en Claro solo se compra a Claro' : 'clic para comparar solo los que elijas'}</span>
        {fuentes.map(x => (
          <div key={x.id} className={`relative flex items-center rounded-full border ${elegido(x.id) && sel.length ? 'border-primary bg-primary/10' : 'border-base-300'} ${x.activo ? '' : 'opacity-55'}`}>
            <button className="flex items-center gap-2 pl-3 pr-2 py-1.5 text-sm" onClick={() => setSel(s => s.includes(x.id) ? s.filter(i => i !== x.id) : [...s, x.id])} title={x.detalle ?? ''}>
              <span className={`w-2 h-2 rounded-full ${x.estado === 'ok' ? 'bg-success' : x.estado ? 'bg-warning' : 'bg-base-300'}`} />
              <span className="opacity-60" title={x.tipo === 'foto' ? 'Lista leída de una foto' : 'Página web que la app lee sola'}><Ico n={x.tipo === 'foto' ? 'camera' : 'link'} className="w-3.5 h-3.5" /></span>
              <b>{x.nombre}</b><span className="text-[11px] opacity-60">{unidos(x.id)} comparados · {x.tipo === 'foto' ? (x.vigencia ? `vigencia ${new Date(x.vigencia + 'T00:00').toLocaleDateString('es-DO', { day: 'numeric', month: 'short' })}` : 'lista sin fecha') : hace(x.leida)}</span>
            </button>
            <button className="btn btn-ghost btn-xs btn-circle mr-1" onClick={() => setMenu(menu === x.id ? null : x.id)} aria-label={`Opciones de ${x.nombre}`}>⋯</button>
            {menu === x.id && <div className="absolute left-0 top-full mt-1 z-30 w-72 bg-base-100 border border-base-300 rounded-box shadow-2xl p-3 text-sm editable" onMouseLeave={() => setMenu(null)}>
              {x.tipo === 'foto' ? <div className="text-[11px] opacity-75">{x.detalle ?? 'Todavía no tiene lista.'}</div> : <>
              <a className="text-[11px] opacity-70 truncate block hover:text-primary" href={x.url} target="_blank" rel="noopener noreferrer">{x.url}</a>
              {x.estado && <div className="mt-1"><span className={`badge badge-xs ${ESTADO[x.estado]?.[1] ?? 'badge-ghost'}`}>{ESTADO[x.estado]?.[0] ?? x.estado}</span> <span className="text-[11px] opacity-75">{x.detalle}</span></div>}</>}
              {x.tipo === 'foto' ? <div className="flex gap-1 mt-2 flex-wrap">
                {x.listaId && <button className="btn btn-xs btn-ghost border border-base-300" onClick={() => { setMenu(null); onLista(x.listaId!); }}>Ver la lista y qué cambió</button>}
                <button className="btn btn-xs btn-ghost border border-base-300" onClick={() => { setMenu(null); onFoto(x.id); }}><Ico n="camera" className="w-3.5 h-3.5" />Lista nueva</button>
                <button className="btn btn-xs btn-ghost text-error ml-auto" onClick={() => { if (confirm(`¿Quitar “${x.nombre}”? Va a la papelera con sus listas y fotos: la puedes restaurar durante 30 días.`)) hacer('b' + x.id, () => api.borrarFuente(x.id)); }}>Quitar</button>
              </div> : <div className="flex gap-1 mt-2">
                <button className="btn btn-xs btn-ghost border border-base-300" disabled={!!ocupado} onClick={() => leer(x)}>{ocupado === 'f' + x.id ? <span className="loading loading-spinner loading-xs" /> : '↻'} Leer ahora</button>
                <button className="btn btn-xs btn-ghost" onClick={() => hacer('a' + x.id, () => api.cambiarFuente(x.id, { activo: !x.activo }))}>{x.activo ? 'Pausar' : 'Activar'}</button>
                <button className="btn btn-xs btn-ghost text-error ml-auto" onClick={() => { if (confirm(`¿Quitar “${x.nombre}”? Va a la papelera con sus precios: lo puedes restaurar durante 30 días.`)) hacer('b' + x.id, () => api.borrarFuente(x.id)); }}>Quitar</button>
              </div>}
            </div>}
          </div>))}
        <div className="relative">
          <button className="btn btn-sm btn-primary editable" onClick={() => setAgregando(a => a ? false : claro ? 'enlace' : 'elegir')}>+ Agregar {claro ? 'enlace de Claro' : 'suplidor'}</button>
          {agregando === 'elegir' && <ul className="absolute left-0 top-full mt-1 z-30 menu bg-base-100 rounded-box border border-base-300 shadow-xl w-72 p-2 editable" onMouseLeave={() => setAgregando(false)}>
            <li><button onClick={() => { setAgregando(false); onFoto(null); }}><Ico n="camera" className="w-5 h-5" /><span><b>Con una foto de su lista</b><br /><span className="text-xs opacity-60">La que manda por WhatsApp o correo</span></span></button></li>
            <li><button onClick={() => setAgregando('enlace')}><Ico n="link" className="w-5 h-5" /><span><b>Con el enlace de su página</b><br /><span className="text-xs opacity-60">La app la lee sola cada día</span></span></button></li>
          </ul>}
        </div>
        {!!qPap.data?.length && <div className="relative ml-auto">
          <button className="btn btn-sm btn-ghost border border-base-300 editable" onClick={() => setVerPap(v => !v)} aria-expanded={verPap}><Ico n="x" className="w-4 h-4 opacity-60" />Papelera ({qPap.data.length})</button>
          {verPap && <div className="absolute right-0 top-full mt-1 z-30 w-80 bg-base-100 border border-base-300 rounded-box shadow-2xl p-3 text-sm editable" onMouseLeave={() => setVerPap(false)}>
            <div className="text-xs opacity-65 mb-2">Suplidores quitados. Se borran para siempre a los 30 días.</div>
            <ul className="space-y-2">{qPap.data.map(p => (
              <li key={p.id} className="flex items-center gap-2">
                <div className="flex-1 min-w-0"><div className="font-semibold truncate">{p.nombre}</div>
                  <div className="text-[11px] opacity-60">{p.detalle} · quitado el {new Date(p.borrado).toLocaleDateString('es-DO', { day: 'numeric', month: 'short' })} · se borra el {new Date(p.vence).toLocaleDateString('es-DO', { day: 'numeric', month: 'short' })}</div></div>
                <button className="btn btn-xs btn-primary" disabled={!!ocupado} onClick={() => hacer('r' + p.id, async () => { const r = await api.restaurar(p.id); aviso(`${r.nombre} restaurado, con sus listas y precios`, 'success'); })}>
                  {ocupado === 'r' + p.id ? <span className="loading loading-spinner loading-xs" /> : null}Restaurar</button>
              </li>))}</ul>
          </div>}
        </div>}
        {fuentes.length > 0 && <button className={`btn btn-sm btn-ghost border border-base-300 editable ${qPap.data?.length ? '' : 'ml-auto'}`} disabled={!!ocupado} onClick={() => setNueva(n => !n)} aria-expanded={nueva}
          title="Quita los precios y listas viejas para empezar una comparativa nueva. Tus suplidores y sus enlaces se quedan.">
          {ocupado === 'nueva' ? <span className="loading loading-spinner loading-xs" /> : <Ico n="x" className="w-4 h-4" />}Nueva comparativa</button>}
        {fuentes.length > 0 && <button className="btn btn-sm btn-ghost border border-base-300 editable" disabled={!!ocupado} onClick={revisar}
          title="Vuelve a leer las páginas de los suplidores y trae los precios nuevos. No se borra nada de lo guardado. Las listas por foto se actualizan subiendo la foto nueva.">
          {ocupado === 'revisar' ? <span className="loading loading-spinner loading-xs" /> : <Ico n="refresh" className="w-4 h-4" />}{ocupado === 'revisar' ? 'Revisando…' : 'Revisar de nuevo'}</button>}
      </div>
      {nueva && <div className="mt-3 rounded-box border border-warning/50 bg-warning/5 p-3 flex items-center gap-3 flex-wrap editable" role="dialog" aria-label="Nueva comparativa">
        <div className="text-sm flex-1 min-w-72"><b>Se quitan los precios viejos</b>{hayFotos && conFotos ? ' y las listas por foto' : ''} para empezar una comparativa nueva.
          Tus suplidores y sus enlaces <b>se quedan</b>; las páginas se vuelven a leer ahora{hayFotos && conFotos ? ' y luego subes la foto de cada lista nueva' : ''}.
          Lo que confirmaste en «Por revisar» no se pierde: la app lo recuerda.
          {hayFotos && <label className="flex items-center gap-2 mt-2 cursor-pointer"><input type="checkbox" className="checkbox checkbox-sm" checked={conFotos} onChange={e => setConFotos(e.target.checked)} />
            Quitar también las listas por foto</label>}</div>
        <button className="btn btn-sm btn-ghost" onClick={() => setNueva(false)}>Cancelar</button>
        <button className="btn btn-sm btn-warning" disabled={!!ocupado} onClick={() => { setNueva(false); const fotos = hayFotos && conFotos; hacer('nueva', async () => {
          const r = await api.renovarPrecios(modulo, fotos); const bien = r.filter(x => x.estado === 'ok').length;
          aviso(`Listo para una comparativa nueva: se quitaron los precios viejos${fotos ? ' y las listas por foto' : ''}.${r.length ? ` Se leyeron ${bien} de ${r.length} páginas.` : ''}${fotos ? ' Ahora sube la foto de la lista nueva.' : ''}`, bien === r.length ? 'success' : 'warning');
          if (fotos) onFoto(null);
        }); }}>
          {ocupado === 'nueva' ? <span className="loading loading-spinner loading-xs" /> : null}Quitar los viejos y empezar</button>
      </div>}
      {(agregando === 'enlace' || (claro && !fuentes.length)) && <div className="mt-3 flex items-center gap-2 flex-wrap editable">
        <input className="input input-sm w-64" placeholder={claro ? 'Nombre (ej.: Claro distribuidores)' : 'Nombre del suplidor (ej.: BTS)'} value={nuevo.nombre} onChange={e => setNuevo(x => ({ ...x, nombre: e.target.value }))} />
        <input className="input input-sm flex-1 min-w-72" placeholder="https://… página donde el suplidor muestra sus equipos y precios" value={nuevo.url} onChange={e => setNuevo(x => ({ ...x, url: e.target.value }))} />
        <button className="btn btn-sm btn-primary" disabled={!nuevo.url || !nuevo.nombre || !!ocupado} onClick={agregar}>{ocupado === 'nuevo' ? <span className="loading loading-spinner loading-xs" /> : null}Agregar y leer</button>
        <div className="w-full text-[11px] opacity-60">La app copia el nombre y el precio de cada equipo de esa página (si está hecha con JavaScript, la abre con el Edge o Chrome de esta PC) y los une por nombre a tu lista. Después se lee sola una vez al día.</div>
      </div>}
    </section>
  );
}
