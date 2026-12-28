import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { titulo } from '@baldera/core/colores';
import { claveCodigo, codigosDeArticulo, crearBuscadorCodigos, familiaCodigo } from '@baldera/core/codigos';
import { coincidenciaSegura, crearComparador, huellaNombre } from '@baldera/core/precios';
import { MODULOS, type Modelo } from '@baldera/core/tipos';
import { api, type ArticuloErp, type FotoWa, type FuentePrecio, type ItemPrecio, type MemoriaPrecio, type Precios as DatosPrecios } from '../api.ts';
import { useEstado } from '../estado.ts';
import { Cabecera } from './Resumen.tsx';
import { Cargando, Ico } from './ui.tsx';
import { ACEPTA, BuscarModelo, esFoto, LeerFoto, ListaGuardada, ZonaFoto, type Unir } from './PreciosFoto.tsx';
import { Diferencia, HistorialEquipo, preciosAntes, useRegistroPrecios, type Antes, type ModoAntes } from './PreciosHistorial.tsx';
import { EstadoWhatsApp, FotosWhatsApp, TarjetaWhatsApp, useAvisosRepetidas, useBuscarWa, useFotosWa, useWhatsApp, VentanaQr } from './WhatsApp.tsx';
import { PantallaCarga } from './Carga.tsx';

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
const diaCorto = (s: string) => new Date(s).toLocaleDateString('es-DO', { day: 'numeric', month: 'short' });
type Pestana = 'comparativa' | 'pendientes' | 'suplidores';

/** Cierra un menú al hacer clic fuera o con Escape. */
function useCerrarFuera(abierto: boolean, cerrar: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!abierto) return;
    const fuera = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) cerrar(); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') cerrar(); };
    addEventListener('mousedown', fuera); addEventListener('keydown', esc);
    return () => { removeEventListener('mousedown', fuera); removeEventListener('keydown', esc); };
  }, [abierto, cerrar]);
  return ref;
}

/* ---------- equipos del ERP (agrupados por color) y a qué equipo corresponde cada producto de los suplidores ---------- */
/** «precio»: contra lo que se compara. Es el de tu lista o, en Accesorios, tu costo con ITBIS; 0 = la lista no lo trae. */
export interface Equipo { id: string; nombre: string; articulos: ArticuloErp[]; precio: number; precioMax: number; marca: string; tipo: string; red: string }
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

const ITBIS = 1.18;
/** Los nombres con que se busca cada equipo: el suyo (con la red del ERP) y, si tiene accesorios enlazados, también los de ellos. */
const nombresParaComparar = (equipos: Equipo[]) => equipos.flatMap(e => [{ id: e.id, nombre: e.id + (/^[2345]G$/.test(e.red) ? ' ' + e.red : '') },
  ...[...new Set(e.articulos.map(a => a.enlazado).filter((x): x is string => !!x && x !== e.id))].map(nombre => ({ id: e.id, nombre }))]);
/** Unir por código (los catálogos de accesorios lo traen) y, si el código no está en tu lista, qué equipos no pueden ser:
    los que tienen otro código de la misma familia («UNKCAB00168» no es el «UNKCAB00148» por mucho que se parezca el nombre). */
function unirPorCodigo(erp: ArticuloErp[]) {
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
  const porBase = new Map<string, ArticuloErp[]>();
  for (const a of d?.erp ?? []) { const l = porBase.get(a.base) ?? []; l.push(a); porBase.set(a.base, l); }
  const mio = (a: ArticuloErp) => d?.contra === 'costo' ? Math.round((a.costo ?? 0) * ITBIS) : a.importe;
  const preciosDe = (as: ArticuloErp[]) => { const con = (xs: ArticuloErp[]) => xs.map(mio).filter(p => p > 0), propios = con(as.filter(a => !a.enlazado)), ps = propios.length ? propios : con(as);   // enlazados: manda el precio del principal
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

export function Precios() {
  const { modulo, aviso } = useEstado();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['precios', modulo], queryFn: () => api.precios(modulo) });
  const archivo = useRef<HTMLInputElement>(null);
  type Vista = 'todos' | 'barato' | 'caro';
  const [f, setF] = useState({ q: '', marca: '', tipos: [] as string[], redes: [] as string[], soloSup: true, vista: 'todos' as Vista, orden: 'ahorro' as 'ahorro' | 'contra' | 'nombre' | 'precio' | 'cambio', cambio: 'todos' as 'todos' | 'bajo' | 'subio' | 'nuevo' });
  const [sel, setSel] = useState<number[]>([]);   // suplidores elegidos (vacío = todos)
  const [abierto, setAbierto] = useState<string | null>(null);
  const d = q.data;
  const { equipos, porEquipo, revisar, fuera, equipoDe, sinLista } = useMemo(() => resolverPrecios(d), [d]);
  const fuentes = d?.fuentes ?? [];
  const claro = modulo === 'claro';
  const contraCosto = d?.contra === 'costo', miPrecio = contraCosto ? 'costo' : 'precio';   // en Accesorios se compara con lo que te cuesta
  const faltaCosto = modulo === 'acc' && !contraCosto && !!d?.erp.length;                    // la lista cargada es de antes de guardar el costo
  // fotos de listas: leer y revisar, ver una lista guardada o buscar un modelo
  type Sub = { tipo: 'leer'; archivo: File; fuenteId?: number | null; wa?: number } | { tipo: 'lista'; id: number } | { tipo: 'buscar' } | null;
  const [sub, setSub] = useState<Sub>(null);
  const fotoInput = useRef<HTMLInputElement>(null);
  const fotoPara = useRef<number | null>(null);
  const elegirFoto = (fuenteId?: number | null) => { fotoPara.current = fuenteId ?? null; fotoInput.current?.click(); };
  const [qrAbierto, setQrAbierto] = useState(false);
  const [tab, setTab] = useState<Pestana>(() => (['comparativa', 'pendientes', 'suplidores'].includes(localStorage.getItem('precios-tab') ?? '') ? localStorage.getItem('precios-tab') as Pestana : 'comparativa'));
  const irA = (t: Pestana) => { setTab(t); localStorage.setItem('precios-tab', t); };
  const [abrirEnlace, setAbrirEnlace] = useState(0);                   // «Agregar precios» → «Suplidor con página web»
  const wa = useBuscarWa();
  const estadoWa = useWhatsApp();
  const fotosWa = useFotosWa();
  useAvisosRepetidas();
  /** Una foto traída de WhatsApp entra a la misma revisión que una foto elegida a mano, con el suplidor de su número. */
  const leerDeWhatsApp = async (w: FotoWa) => {
    const r = await fetch(`/api/whatsapp/fotos/${w.id}/archivo`);
    if (!r.ok) { await qc.invalidateQueries({ queryKey: ['whatsapp-fotos'] }); throw new Error('Ese archivo ya no está (se leyó o se descartó).'); }
    const b = await r.blob();
    setSub({ tipo: 'leer', archivo: new File([b], `whatsapp-${w.id}.${w.pdf ? 'pdf' : (b.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg')}`, { type: b.type, lastModified: Date.parse(w.fecha) }), fuenteId: w.fuenteId, wa: w.id });
  };  /* «Leer todas»: las fotos nuevas de WhatsApp una tras otra. Al guardar una se abre la siguiente;
     «Saltar esta» pasa a la otra sin guardar y «Terminar» deja el resto para después. */
  const [cola, setCola] = useState<{ resto: FotoWa[]; total: number } | null>(null);
  const abrirDeCola = async (lista: FotoWa[], total: number) => {
    for (let k = 0; k < lista.length; k++) {
      try { await leerDeWhatsApp(lista[k]); setCola({ resto: lista.slice(k + 1), total }); return; }
      catch { /* ya se leyó o se descartó en otra PC: la siguiente */ }
    }
    setCola(null); setSub(null); scrollTo({ top: 0 });
    aviso(total > 1 ? `Listo: se revisaron las ${total} listas de WhatsApp.` : 'Listo.', 'success');
  };
  const leerTodas = (fotos: FotoWa[]) => abrirDeCola(fotos, fotos.length);
  const siguienteDeCola = () => { if (cola) abrirDeCola(cola.resto, cola.total); };
  const terminarCola = () => { setCola(null); setSub(null); scrollTo({ top: 0 }); };

  const unir: Unir = useMemo(() => {
    const comp = crearComparador(nombresParaComparar(equipos));
    const porId = new Map(equipos.map(e => [e.id, e]));
    const recordado = crearMemoria(d?.memoria, new Set(porId.keys()));
    const codigos = unirPorCodigo(d?.erp ?? []);
    return (nombre: string, codigo?: string | null) => {
      const c = codigos.buscar(codigo), deCodigo = c ? porId.get(c) : undefined;
      if (deCodigo) return { equipo: deCodigo, puntaje: 1, segura: true, porCodigo: true };
      const m = recordado(nombre);
      if (m) return m.modeloId ? { equipo: porId.get(m.modeloId)!, puntaje: 1, segura: true, recordado: true } : null;
      const r = codigos.posibles(comp(nombre), codigo); return r[0] ? { equipo: porId.get(r[0].id)!, puntaje: r[0].puntaje, segura: coincidenciaSegura(r) } : null;
    };
  }, [equipos, d?.memoria, d?.erp]);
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
  const inputFoto = <input ref={fotoInput} type="file" accept={ACEPTA} className="hidden" onChange={e => { const x = e.target.files?.[0]; if (x) setSub({ tipo: 'leer', archivo: x, fuenteId: fotoPara.current }); e.target.value = ''; }} />;

  // la lista del ERP: subir el archivo (con %), leerlo en el servidor y volver a unir los suplidores, con pantalla de carga
  const [cargaErp, setCargaErp] = useState<{ nombre: string; fase: 'subiendo' | 'leyendo' | 'uniendo'; porc: number } | null>(null);
  const subiendo = !!cargaErp;
  const subir = async (file: File) => {
    setCargaErp({ nombre: file.name, fase: 'subiendo', porc: 0 });
    try {
      const fd = new FormData(); fd.append('lista', file);
      const r = await api.subirListaErpConAvance(fd, porc => setCargaErp(c => c && { ...c, porc }), () => setCargaErp(c => c && { ...c, fase: 'leyendo', porc: 100 }));
      setCargaErp(c => c && { ...c, fase: 'uniendo' });
      await qc.invalidateQueries({ queryKey: ['precios'] });
      aviso(`Lista del ERP cargada: ${r.ep} de Equipos propios · ${r.claro} de Claro · ${r.acc} accesorios`, 'success');
    }
    catch (e) { aviso((e as Error).message, 'error'); } finally { setCargaErp(null); if (archivo.current) archivo.current.value = ''; }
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
      const ref = sinLista ? (precios.length > 1 ? precios.reduce((a, x) => a + x.item.precio, 0) / precios.length : null) : e.precio || null;
      const barato = precios[0] ?? null, ultimo = precios[precios.length - 1];
      // «el más caro» solo si de verdad cuesta más que el más barato (si todos cuestan igual, no hay más caro)
      const caro = precios.length > 1 && ultimo.item.precio > barato!.item.precio ? ultimo : null;
      return { e, m, barato, caro, n: precios.length, ref };
    }), [equipos, porEquipo, f.q, f.marca, f.tipos, f.redes, columnas, sinLista]);

  /* comparar con antes: el precio anterior de cada uno, o cómo estaban hace N días / en una fecha */
  const registro = useRegistroPrecios(modulo);
  const [antesModo, setAntesModo] = useState('');
  const [antesFecha, setAntesFecha] = useState(() => new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10));
  const [ahora] = useState(() => Date.now());
  const antesHasta = antesModo === 'fecha' ? Date.parse(antesFecha + 'T23:59:59') : Number(antesModo) ? ahora - Number(antesModo) * 86400000 : 0;
  const antes = useMemo(() => {
    if (!antesModo || !registro.data) return null;
    const modo: ModoAntes = antesModo === 'anterior' ? { tipo: 'anterior' } : { tipo: 'fecha', hasta: antesHasta };
    return preciosAntes(registro.data, equipoDe, modo);
  }, [antesModo, antesHasta, registro.data, equipoDe]);
  /** % de cambio de cada precio visible de la fila (tu precio y cada suplidor) contra el de antes. */
  const cambiosDe = (r: (typeof base)[number]) => {
    const a = antes?.get(r.e.id);
    if (!a) return [];
    const out: number[] = [];
    const x = !sinLista && !contraCosto && r.e.precio ? a.get('erp') : undefined;
    if (x) out.push((r.e.precio - x.precio) / x.precio * 100);
    for (const c of columnas) { const y = a.get(String(c.id)), cur = r.m.get(c.id); if (y && cur) out.push((cur.item.precio - y.precio) / y.precio * 100); }
    return out.filter(v => Math.abs(v) >= 0.05);
  };
  const mayorCambio = (r: (typeof base)[number]) => Math.max(0, ...cambiosDe(r).map(Math.abs));
  /** Comparando con una fecha: algún suplidor tiene precio ahora pero no lo tenía entonces (llegó después). */
  const esNuevo = (r: (typeof base)[number]) => !!antes && antesModo !== 'anterior' && columnas.some(c => r.m.has(c.id) && !antes.get(r.e.id)?.has(String(c.id)));

  /* resumen por suplidor contra el precio de la lista */
  const resumen = columnas.map(c => {
    const xs = base.filter(r => r.m.has(c.id) && r.ref).map(r => ({ r, p: r.m.get(c.id)!.item.precio, ref: r.ref! }));
    const dif = xs.map(x => (x.p - x.ref) / x.ref * 100);
    return { c, n: xs.length, baratos: xs.filter(x => x.p < x.ref).length, caros: xs.filter(x => x.p > x.ref).length,
      prom: dif.length ? dif.reduce((a, b) => a + b, 0) / dif.length : null, gana: base.filter(r => r.caro && r.m.get(c.id)?.item.precio === r.barato!.item.precio).length,
      pierde: base.filter(r => r.caro && r.m.get(c.id)?.item.precio === r.caro.item.precio).length };
  }).filter(x => x.n > 0);
  // cara a cara en los mismos equipos: el que más veces es el más barato y el que más veces es el más caro
  const mejorSup = resumen.length > 1 && resumen.some(x => x.gana) ? resumen.reduce((a, b) => (b.gana > a.gana || (b.gana === a.gana && (b.prom ?? 0) < (a.prom ?? 0)) ? b : a)).c.id : null;
  const peorSup = resumen.length > 1 && resumen.some(x => x.pierde) ? resumen.reduce((a, b) => (b.pierde > a.pierde || (b.pierde === a.pierde && (b.prom ?? 0) > (a.prom ?? 0)) ? b : a)).c.id : null;

  const visibles = base.filter(r => (!f.soloSup || r.n > 0)
    && (sinLista || f.vista === 'todos' || (f.vista === 'barato' ? !!r.barato && r.barato.item.precio < r.e.precio : r.n > 0 && r.e.precio > 0 && r.barato!.item.precio > r.e.precio)));
  const nBajaron = antes ? visibles.filter(r => cambiosDe(r).some(v => v < 0)).length : 0;
  const nSubieron = antes ? visibles.filter(r => cambiosDe(r).some(v => v > 0)).length : 0;
  const nNuevos = antes ? visibles.filter(esNuevo).length : 0;
  const filas = visibles.filter(r => !antes || f.cambio === 'todos' || (f.cambio === 'nuevo' ? esNuevo(r) : cambiosDe(r).some(v => f.cambio === 'bajo' ? v < 0 : v > 0)))
    .sort((a, b) => {
      if (f.orden === 'cambio' && antes) return mayorCambio(b) - mayorCambio(a);
      // sin lista: primero los que tienen más diferencia entre el suplidor más barato y el más caro
      if (sinLista && f.orden !== 'nombre') { const brecha = (r: typeof a) => r.caro ? (r.caro.item.precio - r.barato!.item.precio) / r.barato!.item.precio : r.n > 1 ? 0 : -1; return brecha(b) - brecha(a); }
      const da = a.barato && a.e.precio ? (a.barato.item.precio - a.e.precio) / a.e.precio : 9, db = b.barato && b.e.precio ? (b.barato.item.precio - b.e.precio) / b.e.precio : 9;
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
    ...(antes && f.cambio !== 'todos' ? [[f.cambio === 'bajo' ? 'Solo los que bajaron' : f.cambio === 'subio' ? 'Solo los que subieron' : 'Solo los nuevos', () => setF(p => ({ ...p, cambio: 'todos' }))] as [string, () => void]] : []),
  ];
  /** Debajo de un precio, cuando se compara con antes: «RD$ 9,300 · 20 nov ▼ RD$ 400». */
  const celdaAntes = (actual: number, x: Antes | undefined) => !antes ? null
    : !x ? <div className="text-[10px] opacity-50">{antesModo === 'anterior' ? 'sin cambios' : 'no estaba'}</div>
    : Math.abs(actual - x.precio) < 0.5 ? <div className="text-[10px] opacity-50" title={`Igual que el ${diaCorto(x.fecha)}`}>igual</div>
    : <div className="text-[10px] leading-tight mt-0.5" title={`${rd(x.precio)} el ${diaCorto(x.fecha)}`}><span className="opacity-60 whitespace-nowrap">{rd(x.precio)} · {diaCorto(x.fecha)}</span><br /><Diferencia dif={actual - x.precio} chico /></div>;
  const chip = (on: boolean) => `chip ${on ? 'on' : ''}`;
  const vsLista = (p: number, mio: number) => { const v = (p - mio) / mio * 100; return <span className={`text-[10px] ${v < 0 ? 'text-success' : v > 0 ? 'text-error' : 'opacity-60'}`}>{pct(v)}</span>; };

  if (q.isLoading) return <main className="flex-1 px-6 pt-6"><Cargando /></main>;
  if (sub) return (
    <main className="flex-1 px-6 pt-6 pb-28">
      {sub.tipo === 'leer' && sub.wa && cola && <div className="mb-4 rounded-box border border-[#25d366]/50 bg-[#25d366]/10 px-4 py-2.5 flex items-center gap-3 flex-wrap" role="status">
        <Ico n="whatsapp" className="w-4 h-4 text-[#1fa855] dark:text-[#25d366]" />
        <span className="text-sm"><b>Lista {cola.total - cola.resto.length} de {cola.total}</b> de WhatsApp{cola.resto.length ? ` · al guardar se abre la siguiente` : ' · es la última'}</span>
        <progress className="progress progress-success w-32" value={cola.total - cola.resto.length} max={cola.total} aria-label="Listas revisadas" />
        <div className="ml-auto flex gap-2">
          {cola.resto.length > 0 && <button className="btn btn-sm btn-ghost border border-base-300" onClick={siguienteDeCola}>Saltar esta</button>}
          <button className="btn btn-sm btn-ghost" onClick={terminarCola}>Terminar</button>
        </div></div>}
      {sub.tipo === 'leer' ? <LeerFoto key={sub.archivo.name + sub.archivo.size + sub.archivo.lastModified} archivo={sub.archivo} fuentes={fuentes} fuenteInicial={sub.fuenteId} unir={unir} miPrecio={miPrecio} onCerrar={() => { setCola(null); setSub(null); }} onGuardada={id => {
        if (sub.wa) api.whatsappLeida(sub.wa, id).then(() => qc.invalidateQueries({ queryKey: ['whatsapp-fotos'] })).catch(e => aviso((e as Error).message, 'error'));
        if (sub.wa && cola?.resto.length) { siguienteDeCola(); return; }
        setCola(null); setSub(null); scrollTo({ top: 0 }); }} />
        : sub.tipo === 'lista' ? <ListaGuardada key={sub.id} id={sub.id} unir={unir} miPrecio={miPrecio} onVolver={() => setSub(null)} onNueva={fid => elegirFoto(fid)} />
        : <BuscarModelo equipos={equipos} unir={unir} miPrecio={miPrecio} onVolver={() => setSub(null)} onAbrir={id => setSub({ tipo: 'lista', id })} />}
      {inputFoto}
    </main>);
  const viejas = fuentes.filter(x => x.tipo === 'foto' && x.vigencia && Date.now() - Date.parse(x.vigencia + 'T00:00') > 7 * 86400000);
  const nFotosWa = claro ? 0 : (fotosWa.data ?? []).filter(x => x.estado === 'nueva').length;
  const porHacer = nFotosWa + revisar.length + viejas.length;
  const nArticulos = equipos.reduce((a, e) => a + e.articulos.length, 0);
  const waConectado = estadoWa.data?.estado === 'conectado';
  const cargarErp = () => archivo.current?.click();
  const opciones: OpcionAgregar[] = claro ? [
    { ico: 'link', titulo: 'Enlace de Claro', texto: 'La página donde Claro muestra sus precios', onClick: () => { irA('suplidores'); setAbrirEnlace(n => n + 1); } },
    { ico: 'upload', titulo: d?.lista ? 'Actualizar tu lista del ERP' : 'Cargar tu lista del ERP', texto: 'El archivo report_xls.xlsx', onClick: cargarErp },
  ] : [
    { ico: 'camera', titulo: 'Leer foto o PDF de una lista', texto: 'Elige el archivo, o pega la foto aquí con Ctrl+V', onClick: () => elegirFoto() },
    { ico: 'whatsapp', titulo: 'Buscar listas en WhatsApp', color: 'text-[#1fa855] dark:text-[#25d366]',
      texto: waConectado ? `Fotos y PDF nuevos de tus suplidores (últimos ${wa.dias} días)` : 'Primero conecta WhatsApp Web (se abre el código)',
      onClick: () => { if (waConectado) { irA('pendientes'); wa.buscar(); } else setQrAbierto(true); } },
    { ico: 'link', titulo: 'Suplidor con página web', texto: 'La app copia sus precios sola cada día', onClick: () => { irA('suplidores'); setAbrirEnlace(n => n + 1); } },
    { ico: 'upload', titulo: d?.lista ? 'Actualizar tu lista del ERP' : 'Cargar tu lista del ERP', texto: 'El archivo report_xls.xlsx: de ahí sale tu ' + (modulo === 'acc' ? 'costo' : 'precio'), onClick: cargarErp },
  ];
  const pestanas: [Pestana, string, string][] = [['comparativa', 'Comparativa', 'chart'], ['pendientes', 'Por hacer', 'inbox'], ['suplidores', claro ? 'Enlaces y lista del ERP' : 'Suplidores y listas', 'store']];
  const hoy = new Date().toISOString().slice(0, 10);

  return (
    <main className="flex-1 px-6 pt-6 pb-16 space-y-4">
      {/* ---- cabecera: título, cómo está todo en una línea y 2 botones ---- */}
      <div className="flex items-end gap-4 flex-wrap">
        <div className="min-w-0">
          <Cabecera titulo="Comparativa de precios" />
          <div className="flex gap-x-4 gap-y-1 flex-wrap text-sm opacity-75 mt-1.5">
            <span className="inline-flex items-center gap-1.5"><span className={`w-2 h-2 rounded-full ${d?.lista ? 'bg-success' : 'bg-warning'}`} />
              {d?.lista ? `Tu lista del ERP: ${hace(d.lista.creado)} · ${nArticulos} artículos` : 'Tu lista del ERP no está cargada'}</span>
            <span className="inline-flex items-center gap-1.5"><span className={`w-2 h-2 rounded-full ${fuentes.length ? 'bg-success' : 'bg-base-content/30'}`} />
              {fuentes.length} {claro ? `enlace${fuentes.length === 1 ? '' : 's'} de Claro` : `suplidor${fuentes.length === 1 ? '' : 'es'}`}</span>
            {!claro && <EstadoWhatsApp />}
          </div>
        </div>
        <div className="ml-auto flex gap-2 self-center">
          <button className="btn btn-ghost border border-base-300" onClick={() => setSub({ tipo: 'buscar' })}><Ico n="search" className="w-4 h-4" />Buscar modelo</button>
          <MenuAgregar opciones={opciones} />
        </div>
        {inputFoto}
        <input ref={archivo} type="file" accept=".xlsx,.xls" className="hidden" onChange={e => e.target.files?.[0] && subir(e.target.files[0])} />
      </div>

      {/* ---- pestañas ---- */}
      <div role="tablist" aria-label="Partes de Precios" className="flex gap-1 border-b border-base-300 overflow-x-auto">
        {pestanas.map(([k, t, ico]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => irA(k)}
            className={`px-4 py-2.5 -mb-px border-b-[3px] text-sm font-semibold flex items-center gap-2 whitespace-nowrap cursor-pointer transition-colors duration-200 ${tab === k ? 'border-primary' : 'border-transparent opacity-60 hover:opacity-100'}`}>
            <Ico n={ico} className="w-4 h-4" />{t}
            {k === 'pendientes' && porHacer > 0 && <span className="badge badge-warning badge-sm num" aria-label={`${porHacer} pendientes`}>{porHacer}</span>}
          </button>))}
      </div>

      {/* ================= Comparativa ================= */}
      {tab === 'comparativa' && <div role="tabpanel" className="space-y-4">
        {sinLista && equipos.length > 0 && <div className="alert alert-soft alert-info text-sm"><Ico n="alert" className="w-4 h-4" />
          <span>Tu lista de precios del ERP no está cargada: <b>se comparan los suplidores entre sí</b>. Cárgala para ver también tu precio.</span>
          <button className="btn btn-xs ml-auto editable" onClick={cargarErp}><Ico n="upload" className="w-3.5 h-3.5" />Cargar lista del ERP</button></div>}
        {faltaCosto && <div className="alert alert-soft alert-info text-sm"><Ico n="alert" className="w-4 h-4" />
          <span>La lista del ERP que está cargada no guardó tus costos: por ahora se compara con <b>tu precio de venta</b>. Cárgala otra vez (el mismo report_xls) y los suplidores se comparan con <b>lo que te cuesta</b>.</span>
          <button className="btn btn-xs ml-auto editable" onClick={cargarErp}><Ico n="upload" className="w-3.5 h-3.5" />Cargar lista del ERP</button></div>}
        {porHacer > 0 && <button className="alert alert-soft alert-warning text-sm py-2 w-full text-left cursor-pointer" onClick={() => irA('pendientes')}>
          <Ico n="inbox" className="w-4 h-4" /><span>Tienes <b>{porHacer}</b> cosa{porHacer === 1 ? '' : 's'} por hacer: {[nFotosWa && `${nFotosWa} lista${nFotosWa === 1 ? '' : 's'} de WhatsApp`, revisar.length && `${revisar.length} producto${revisar.length === 1 ? '' : 's'} por revisar`, viejas.length && `${viejas.length} lista${viejas.length === 1 ? '' : 's'} vieja${viejas.length === 1 ? '' : 's'}`].filter(Boolean).join(', ')}.</span>
          <span className="ml-auto font-semibold whitespace-nowrap">Ver →</span></button>}

        {!d?.lista && !equipos.length ? (
          <div className="rounded-box bg-base-100 border border-base-300 p-10 text-center">
            <div className="text-xl font-extrabold">Sube tu lista de precios del ERP</div>
            <p className="opacity-70 mt-1 text-sm">Es el archivo <b>report_xls.xlsx</b>. De ahí se toman el nombre de cada equipo (<code>articulo_descrip</code>) y su precio (<code>importe</code>) para compararlos con los suplidores.</p>
            <button className="btn btn-primary mt-4 editable" onClick={cargarErp}><Ico n="upload" className="w-4 h-4" />Cargar lista del ERP</button>
          </div>
        ) : <>
          {/* ---- resumen por suplidor (clic = ver solo ese) ---- */}
          {resumen.length > 0 && <section>
            <div className="flex items-baseline gap-2 mb-2 flex-wrap"><div className="font-bold">{sinLista ? 'Cada suplidor contra los demás' : `Cada suplidor contra tu ${contraCosto ? 'costo' : 'lista'}`}</div>
              <span className="text-xs opacity-60">diferencia promedio {sinLista ? 'contra el precio promedio de los suplidores' : contraCosto ? 'contra tu costo con ITBIS' : 'contra tu precio'} · clic en uno para ver solo ese</span></div>
            <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(230px, 1fr))` }}>
              {resumen.map(x => (
                <button key={x.c.id} onClick={() => setSel(s => s.length === 1 && s[0] === x.c.id ? [] : [x.c.id])} aria-pressed={sel.length === 1 && sel[0] === x.c.id}
                  className={`tarjeta p-4 text-left cursor-pointer transition-shadow duration-200 hover:shadow-[var(--sombra),0_0_0_1.5px_var(--color-base-300)] ${sel.length === 1 && sel[0] === x.c.id ? '!shadow-[var(--sombra),0_0_0_2px_var(--color-primary)]' : ''}`}>
                  <div className="flex items-center gap-2"><span className="opacity-60 shrink-0"><Ico n={x.c.tipo === 'foto' ? 'camera' : 'link'} className="w-4 h-4" /></span><b className="truncate">{x.c.nombre}</b>
                    {x.c.id === mejorSup && <span className="badge badge-success badge-sm">Mejor precio</span>}{x.c.id === peorSup && <span className="badge badge-error badge-soft badge-sm">Más caro</span>}</div>
                  <div className={`cifra text-3xl mt-1 ${x.prom == null || !Math.round(x.prom) ? '' : x.prom < 0 ? 'text-success' : 'text-error'}`}>{x.prom == null ? '—' : pct(x.prom)}</div>
                  <div className="text-xs opacity-70">{x.prom == null ? '' : `${!Math.round(x.prom) ? 'casi igual' : x.prom < 0 ? 'más barato' : 'más caro'} que ${sinLista ? 'los demás' : contraCosto ? 'tu costo' : 'tu lista'}, en promedio`}</div>
                  <div className="text-xs opacity-80 mt-2"><b className="num">{x.n}</b> equipos{resumen.length > 1 ? <> · el más barato en <b className="text-success num">{x.gana}</b></> : <> · <span className="text-success">{x.baratos} más baratos</span> · <span className="text-error">{x.caros} más caros</span></>}</div>
                  {resumen.length > 1 && x.n > 0 && <div className="h-1.5 rounded-full bg-base-200 mt-2 overflow-hidden" aria-hidden><i className="block h-full rounded-full bg-success crece-x" style={{ width: `${x.gana / x.n * 100}%` }} /></div>}
                </button>))}
            </div>
          </section>}

          {/* ---- tabla ---- */}
          <section className="tarjeta">
            <div className="p-4 border-b border-base-300 space-y-3">
              <div className="flex items-center gap-3 flex-wrap">
                <label className="input input-sm w-64"><Ico n="search" className="w-4 h-4 opacity-50" /><input type="search" placeholder="Buscar equipo o código…" value={f.q} onChange={e => setF(p => ({ ...p, q: e.target.value }))} /></label>
                {redes.length > 0 && <div className="seg" role="group" aria-label="Red">
                  {[['', 'Todas las redes'], ...redes.map(r => [r, r])].map(([k, t]) => <button key={t} className={(k ? f.redes.length === 1 && f.redes[0] === k : !f.redes.length) ? 'on' : ''}
                    aria-pressed={k ? f.redes.includes(k) : !f.redes.length} onClick={() => setF(p => ({ ...p, redes: k ? [k] : [] }))}>{t}</button>)}</div>}
                {!sinLista && <div className="seg" role="group" aria-label="Qué equipos ver">{([['todos', 'Todos'], ['barato', 'Hay uno más barato'], ['caro', 'Todos más caros']] as const).map(([k, t]) =>
                  <button key={k} className={f.vista === k ? 'on' : ''} aria-pressed={f.vista === k} onClick={() => setF(p => ({ ...p, vista: k }))}>{t}</button>)}</div>}
                <label className="flex items-center gap-2 cursor-pointer text-sm font-semibold"><input type="checkbox" className="toggle toggle-sm toggle-primary" checked={f.soloSup} onChange={e => setF(p => ({ ...p, soloSup: e.target.checked }))} />Solo con precio de suplidor</label>
                <select className="select select-sm w-60 ml-auto" value={f.orden} onChange={e => setF(p => ({ ...p, orden: e.target.value as typeof f.orden }))} aria-label="Orden">
                  <option value="ahorro">Ordenar: mayor ahorro</option><option value="contra">Ordenar: suplidor más caro que yo</option><option value="precio">Ordenar: mi {miPrecio} más alto</option><option value="nombre">Ordenar: nombre</option>
                  {antesModo && <option value="cambio">Ordenar: mayor cambio de precio</option>}</select>
              </div>
              {marcas.length > 1 && <div className="desliza" role="group" aria-label="Marca">
                {['', ...marcas].map(m => <button key={m || 'todas'} className={chip(f.marca === m)} aria-pressed={f.marca === m} onClick={() => setF(p => ({ ...p, marca: m }))}>{m || 'Todas las marcas'}</button>)}</div>}
              {tipos.length > 1 && <div className="flex items-center gap-1.5 flex-wrap"><span className="text-xs font-semibold opacity-60 mr-1">Tipo</span>{tipos.map(t => <button key={t} className={chip(f.tipos.includes(t))} aria-pressed={f.tipos.includes(t)} onClick={() => setF(p => ({ ...p, tipos: alterna(p.tipos, t) }))}>{t}</button>)}</div>}
              {/* cambios de precio: comparar con antes */}
              <div className={`flex items-center gap-2 flex-wrap rounded-2xl px-3 py-2 ${antesModo ? 'bg-primary/10' : 'bg-base-200/60'}`}>
                <Ico n="clock" className="w-4 h-4 opacity-70" /><span className="text-sm font-semibold mr-1">Cambios de precio</span>
                <div className="seg" role="group" aria-label="Comparar con los precios de antes">{([['', 'No comparar'], ['anterior', 'Precio anterior'], ['7', 'Hace 7 días'], ['30', '30 días'], ['90', '90 días'], ['365', '1 año'], ['fecha', 'Una fecha…']] as const).map(([k, t]) =>
                  <button key={k} className={antesModo === k ? 'on' : ''} aria-pressed={antesModo === k}
                    onClick={() => { setAntesModo(k); setF(p => ({ ...p, cambio: 'todos', orden: k ? 'cambio' : p.orden === 'cambio' ? 'ahorro' : p.orden })); }}>{t}</button>)}</div>
                {antesModo === 'fecha' && <input type="date" className="input input-sm w-40" value={antesFecha} max={hoy} onChange={e => e.target.value && setAntesFecha(e.target.value)} aria-label="Fecha para comparar" />}
                {antesModo && registro.isLoading && <span className="loading loading-spinner loading-xs" aria-label="Cargando precios de antes" />}
                {!antesModo && <span className="text-xs opacity-60">Elige con qué comparar y verás qué bajó, qué subió y qué es nuevo.</span>}
              </div>
              {antes && <div className="flex items-center gap-2 flex-wrap">
                {([['todos', 'Todos', null], ['bajo', '▼ Bajaron', nBajaron], ['subio', '▲ Subieron', nSubieron], ...(antesModo === 'anterior' ? [] : [['nuevo', 'Nuevos', nNuevos] as const])] as const).map(([k, t, n]) =>
                  <button key={k} className={chip(f.cambio === k)} aria-pressed={f.cambio === k} onClick={() => setF(p => ({ ...p, cambio: k }))}>{t}{n != null && <small className="num">{n}</small>}</button>)}
                <span className="text-xs opacity-70">{antesModo === 'anterior' ? 'Contra el precio que tenía cada uno antes de su último cambio' : `Contra cómo estaban el ${diaCorto(new Date(antesHasta).toISOString())}`} · abre un equipo para ver su historia</span>
              </div>}
              {activos.length > 0 && <div className="flex flex-wrap items-center gap-1.5"><span className="text-xs opacity-60 mr-1">Filtros puestos:</span>
                {activos.map(([t, quitar]) => <span key={t} className="badge badge-primary badge-soft gap-1 py-3">{t}<button onClick={quitar} aria-label={`Quitar ${t}`} className="opacity-70 hover:opacity-100 cursor-pointer"><Ico n="x" className="w-3 h-3" /></button></span>)}
                <button className="btn btn-ghost btn-xs" onClick={() => { setF(p => ({ ...p, q: '', marca: '', tipos: [], redes: [], vista: 'todos', cambio: 'todos' })); setSel([]); }}>Quitar todos</button></div>}
            </div>
            <div className="px-4 py-2 text-xs opacity-60 flex gap-4 flex-wrap"><span>{filas.length} de {equipos.length} equipos</span>
              <span><span className="text-success font-bold">✓</span> el suplidor más barato · <span className="text-error font-bold">▲</span> el más caro · % = {sinLista ? 'contra el promedio de los suplidores' : contraCosto ? 'contra tu costo con ITBIS' : 'contra tu precio'}{antes ? ' · debajo: el precio de antes y cuánto cambió' : ''}</span></div>
            {!filas.length ? <div className="p-10 text-center opacity-60 text-sm">{!conDatos.length ? 'Todavía no hay precios de suplidores unidos a tu lista. Agrégalos con «Agregar precios».' : 'Ningún equipo con estos filtros.'}</div> :
            <div className="overflow-x-auto"><table className="table table-sm">
              <thead><tr><th>{sinLista ? 'Equipo' : 'Equipo (tu lista)'}</th>{!sinLista && <th className="text-right" title={contraCosto ? 'Tu costo en la lista del ERP más el 18 % de ITBIS' : undefined}>Mi {miPrecio}{contraCosto && <div className="text-[10px] font-normal opacity-60">con ITBIS</div>}</th>}
                {columnas.map(c => <th key={c.id} className="text-right"><span className="inline-flex items-center gap-1"><span className="opacity-60"><Ico n={c.tipo === 'foto' ? 'camera' : 'link'} className="w-3.5 h-3.5" /></span>{c.nombre}</span></th>)}
                <th className="text-right">{sinLista ? 'Diferencia entre suplidores' : `Ahorro vs. mi ${miPrecio}`}</th></tr></thead>
              <tbody>{filas.slice(0, 150).map(({ e, m, barato, caro, ref, n }) => {
                const dif = barato && e.precio ? barato.item.precio - e.precio : null, ab = abierto === e.id;
                return [
                  <tr key={e.id} className={`cursor-pointer hover:bg-base-200/60 ${ab ? 'bg-primary/10' : ''}`} onClick={() => setAbierto(ab ? null : e.id)}>
                    <td className="min-w-52"><div className="font-semibold">{e.nombre}</div><div className="text-[10px] opacity-60">{[e.marca, e.tipo, e.red].filter(Boolean).join(' · ')}{e.articulos.length > 1 ? ` · ${e.articulos.length} colores` : ''}</div></td>
                    {!sinLista && <td className="text-right num font-semibold">{e.precio ? rd(e.precio) : <span className="opacity-40 font-normal" title={`Tu lista del ERP no trae el ${miPrecio} de este artículo`}>sin {miPrecio}</span>}{e.precioMax !== e.precio && <div className="text-[10px] opacity-60 font-normal">hasta {rd(e.precioMax)}</div>}{!contraCosto && e.precio > 0 && celdaAntes(e.precio, antes?.get(e.id)?.get('erp'))}</td>}
                    {columnas.map(c => { const x = m.get(c.id); const esB = !!x && !!caro && x.item.precio === barato!.item.precio, esC = !!x && !!caro && x.item.precio === caro.item.precio; return (
                      <td key={c.id} className={`text-right num ${esB ? 'celda-min' : esC ? 'celda-max' : ''}`}>
                        {x ? <>{esB ? '✓ ' : esC ? '▲ ' : ''}{rd(x.item.precio)}<div>{ref ? vsLista(x.item.precio, ref) : null}</div>
                          {antes ? celdaAntes(x.item.precio, antes.get(e.id)?.get(String(c.id)))
                            : x.item.anterior != null && x.item.anterior !== x.item.precio && <div title={`Antes: ${rd(x.item.anterior)}`}><Diferencia dif={x.item.precio - x.item.anterior} chico /></div>}</> : <span className="opacity-30">—</span>}</td>); })}
                    {sinLista ? <td className="text-right num font-semibold">{barato && caro && caro.item.precio > barato.item.precio ? <>{rd(caro.item.precio - barato.item.precio)}<div className="text-[10px] font-normal opacity-70">te ahorras con {barato.fuente.nombre}</div></> : <span className="opacity-40">{n > 1 ? 'mismo precio' : barato ? 'solo 1 suplidor' : '—'}</span>}</td> :
                    <td className={`text-right num font-semibold ${dif == null ? '' : dif < 0 ? 'text-success' : dif > 0 ? 'text-error' : ''}`}>{dif == null ? '—' : dif < 0 ? <>{rd(-dif)}<div className="text-[10px] font-normal">con {barato!.fuente.nombre}</div></> : dif > 0 ? <>{rd(dif)}<div className="text-[10px] font-normal">todos más caros</div></> : 'igual'}</td>}
                  </tr>,
                  ab && <tr key={e.id + '-det'} className="bg-base-200/40"><td colSpan={(sinLista ? 2 : 3) + columnas.length}><Detalle e={e} cs={porEquipo.get(e.id) ?? []} equipos={equipos} equipoDe={equipoDe} sinLista={sinLista} contraCosto={contraCosto} /></td></tr>,
                ];
              })}</tbody>
            </table></div>}
            {filas.length > 150 && <div className="p-3 text-center text-xs opacity-60">Mostrando 150 de {filas.length}. Usa los filtros para acotar.</div>}
          </section>
        </>}
      </div>}

      {/* ================= Por hacer ================= */}
      {tab === 'pendientes' && <div role="tabpanel" className="space-y-4">
        {!claro && <Tarea num={nFotosWa} tono="wa" titulo="Listas de WhatsApp" texto="Las fotos y los PDF que te mandan tus suplidores por WhatsApp. Léelas para meter sus precios en la comparativa.">
          <FotosWhatsApp wa={wa} onLeer={leerDeWhatsApp} onLeerTodas={leerTodas} onLista={id => setSub({ tipo: 'lista', id })} onConectar={() => setQrAbierto(true)} /></Tarea>}
        {revisar.length > 0 && <PorRevisar lista={revisar} equipos={equipos} fuentes={fuentes} miPrecio={miPrecio} />}
        {viejas.length > 0 && <Tarea num={viejas.length} tono="info" titulo={`Lista${viejas.length === 1 ? '' : 's'} vieja${viejas.length === 1 ? '' : 's'}`} texto="Estas listas tienen más de una semana. Pídele la nueva al suplidor o sigue comparando con esa.">
          <ul className="space-y-2">{viejas.map(x => <li key={x.id} className="flex items-center gap-3 flex-wrap text-sm">
            <Ico n="clock" className="w-4 h-4 opacity-60" /><span><b>{x.nombre}</b>: su lista es del {new Date(x.vigencia + 'T00:00').toLocaleDateString('es-DO', { day: 'numeric', month: 'short' })} (hace {Math.round((Date.now() - Date.parse(x.vigencia + 'T00:00')) / 86400000)} días)</span>
            <button className="btn btn-xs btn-ghost border border-base-300 ml-auto editable" onClick={() => elegirFoto(x.id)}><Ico n="camera" className="w-3.5 h-3.5" />Subir lista nueva</button></li>)}</ul></Tarea>}
        {!porHacer && <div className="rounded-box border border-dashed border-base-300 p-8 text-center">
          <span className="w-10 h-10 rounded-full bg-success/15 text-success grid place-items-center mx-auto mb-2"><Ico n="check" className="w-5 h-5" /></span>
          <div className="font-bold">Todo al día</div>
          <p className="text-sm opacity-60">No hay listas ni productos esperando por ti. Lo nuevo aparece aquí, con un número en la pestaña.</p></div>}
      </div>}

      {/* ================= Suplidores y listas ================= */}
      {tab === 'suplidores' && <div role="tabpanel" className="space-y-4">
        <div className="grid md:grid-cols-2 gap-4">
          <div className="rounded-box bg-base-100 border border-base-300 p-4 flex flex-col gap-2">
            <div className="flex items-center gap-2"><Ico n="list" className="w-4 h-4 opacity-70" /><b>Tu lista de precios (ERP)</b></div>
            <p className="text-sm opacity-70">{d?.lista ? <>{d.lista.nombre} · cargada {hace(d.lista.creado)} · {nArticulos} artículos de {MODULOS[modulo]}</> : 'Todavía no se ha cargado. Es el archivo report_xls.xlsx: de ahí sale tu precio (y tu costo, en Accesorios) de cada artículo.'}</p>
            <div className="mt-auto"><button className="btn btn-sm btn-ghost border border-base-300 editable" disabled={subiendo} onClick={cargarErp}><Ico n="upload" className="w-4 h-4" />{d?.lista ? 'Actualizar lista' : 'Cargar lista'}</button></div>
          </div>
          {!claro && <TarjetaWhatsApp fuentes={fuentes} onConectar={() => setQrAbierto(true)} />}
        </div>
        {!claro && !fuentes.some(x => x.tipo === 'foto') && <ZonaFoto onArchivo={x => setSub({ tipo: 'leer', archivo: x })} />}
        <ListaSuplidores fuentes={fuentes} unidos={unidos} onFoto={elegirFoto} onLista={id => setSub({ tipo: 'lista', id })} abrirEnlace={abrirEnlace} />
        {(d?.memoria.length ?? 0) > 0 && <Recordados memoria={d!.memoria} equipos={equipos} />}
        {fuera > 0 && <p className="text-[11px] opacity-60">{fuera} producto(s) de los suplidores no se parecen a ningún equipo de tu lista (no los vendes o son de otro módulo).</p>}
      </div>}

      {qrAbierto && <VentanaQr onCerrar={() => setQrAbierto(false)} />}
      {cargaErp && <PantallaCarga titulo="Cargando tu lista del ERP" porcentaje={cargaErp.fase === 'subiendo' ? cargaErp.porc : null}
        pasos={[
          { texto: `Subiendo ${cargaErp.nombre}`, estado: cargaErp.fase === 'subiendo' ? 'ahora' : 'hecho' },
          { texto: 'Leyendo artículos y precios', estado: cargaErp.fase === 'leyendo' ? 'ahora' : cargaErp.fase === 'uniendo' ? 'hecho' : 'luego' },
          { texto: 'Uniendo con los precios de los suplidores', estado: cargaErp.fase === 'uniendo' ? 'ahora' : 'luego' },
        ]} nota="No cierres la página: tarda unos segundos." />}
    </main>
  );
}

/* Un pendiente de «Por hacer»: número (o ✓ si no hay nada), título, para qué es y su contenido. */
const TONOS = { wa: 'bg-[#25d366]/15 text-[#1fa855] dark:text-[#25d366]', aviso: 'bg-warning/15 text-warning', info: 'bg-info/15 text-info' };
function Tarea({ num, tono, titulo, texto, children }: { num: number; tono: keyof typeof TONOS; titulo: string; texto: string; children: React.ReactNode }) {
  return (
    <section className="rounded-box bg-base-100 border border-base-300 p-4 flex gap-4">
      <span className={`w-9 h-9 rounded-xl grid place-items-center font-extrabold num shrink-0 ${TONOS[tono]}`}>{num || <Ico n="check" className="w-4 h-4" />}</span>
      <div className="flex-1 min-w-0"><h3 className="font-bold">{titulo}</h3><p className="text-sm opacity-70 mb-3">{texto}</p>{children}</div>
    </section>
  );
}

/* El botón rojo «Agregar precios»: las formas de traer precios en un solo menú. */
interface OpcionAgregar { ico: string; titulo: string; texto: string; color?: string; onClick: () => void }
function MenuAgregar({ opciones }: { opciones: OpcionAgregar[] }) {
  const [abierto, setAbierto] = useState(false);
  const cerrar = useCallback(() => setAbierto(false), []);
  const ref = useCerrarFuera(abierto, cerrar);
  return (
    <div className="relative" ref={ref}>
      <button className="btn btn-primary editable" aria-haspopup="menu" aria-expanded={abierto} onClick={() => setAbierto(a => !a)}>
        <Ico n="plus" className="w-4 h-4" />Agregar precios<Ico n="chevDown" className={`w-4 h-4 transition-transform duration-200 ${abierto ? 'rotate-180' : ''}`} /></button>
      {abierto && <ul role="menu" className="absolute right-0 top-full mt-2 z-40 w-80 menu bg-base-100 rounded-box border border-base-300 shadow-2xl p-2 editable">
        {opciones.map(o => <li key={o.titulo} role="none"><button role="menuitem" className="items-start py-2.5" onClick={() => { setAbierto(false); o.onClick(); }}>
          <span className="w-8 h-8 rounded-lg bg-base-200 grid place-items-center shrink-0"><Ico n={o.ico} className={`w-4 h-4 ${o.color ?? ''}`} /></span>
          <span><b>{o.titulo}</b><span className="block text-xs opacity-60 font-normal">{o.texto}</span></span></button></li>)}
      </ul>}
    </div>
  );
}

/* Detalle de un equipo: sus artículos en el ERP y lo que se leyó en cada suplidor */
function Detalle({ e, cs, equipos, equipoDe, sinLista, contraCosto }: { e: Equipo; cs: Coincidencia[]; equipos: Equipo[]; equipoDe: Parameters<typeof HistorialEquipo>[0]['equipoDe']; sinLista: boolean; contraCosto: boolean }) {
  const { modulo } = useEstado();
  return (<>
    <div className="grid md:grid-cols-2 gap-4 py-2">
      <div><div className="text-xs font-bold mb-1">En la lista del ERP</div>
        {sinLista ? <div className="text-sm opacity-60">Tu lista del ERP no está cargada: aquí se comparan solo los suplidores.</div> :
        <table className="table table-xs"><thead><tr><th>Código</th><th>Nombre (articulo_descrip)</th>{contraCosto && <th className="text-right">Costo + ITBIS</th>}<th className="text-right">{contraCosto ? 'Precio de venta' : 'Precio (importe)'}</th></tr></thead>
          <tbody>{e.articulos.map(a => <tr key={a.codigo}><td className="num">{a.codigo}</td><td>{a.descripcion}{a.enlazado && <span className="badge badge-ghost badge-xs ml-1.5">enlazado</span>}</td>{contraCosto && <td className="text-right num font-semibold">{a.costo ? rd(a.costo * ITBIS) : '—'}</td>}<td className="text-right num">{a.importe ? rd(a.importe) : '—'}</td></tr>)}</tbody></table>}</div>
      <div><div className="text-xs font-bold mb-1">Leído en los suplidores</div>
        {!cs.length ? <div className="text-sm opacity-60">Ningún suplidor lo tiene.</div> :
        <table className="table table-xs"><tbody>{cs.slice().sort((a, b) => a.item.precio - b.item.precio).map(c => (
          <tr key={c.item.id}><td className="font-semibold">{c.fuente.nombre}</td><td className="opacity-80">“{c.item.nombre}”</td><td className="text-right num font-semibold">{rd(c.item.precio)}</td>
            <td className="text-[10px] opacity-70 whitespace-nowrap">{c.como === 'automática' ? `por nombre · ${Math.round((c.puntaje ?? 0) * 100)}%` : c.como === 'código' ? `por código · ${c.item.codigo}` : c.como === 'recordada' ? 'recordado (ya lo confirmaste)' : 'confirmado'}</td>
            <td className="text-right">{!sinLista && <CambiarEquipo item={c.item} equipos={equipos} actual={e.id} />}</td></tr>))}</tbody></table>}
        {!sinLista && <div className="text-[10px] opacity-60 mt-1">Si un producto no es este equipo, cámbialo o ignóralo.</div>}</div>
    </div>
    <HistorialEquipo modulo={modulo} equipoId={e.id} equipoDe={equipoDe} nombre={e.nombre} tuLista={contraCosto ? 'Tu precio de venta (ERP)' : undefined} />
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
function PorRevisar({ lista, equipos, fuentes, miPrecio }: { miPrecio: string; lista: { item: ItemPrecio; sug: { id: string; nombre: string; puntaje: number }[] }[]; equipos: Equipo[]; fuentes: FuentePrecio[] }) {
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
  const sospechoso = (item: ItemPrecio, id: string) => { const e = porId.get(id); return !!e && !!e.precio && Math.abs(item.precio - e.precio) / e.precio > 0.4; };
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
          <th>Leído en el suplidor</th><th className="text-right">Su precio</th><th>Sugerencia: ¿es este equipo de tu lista?</th><th className="text-right">Tu {miPrecio}</th><th className="text-right">Dif.</th><th /></tr></thead>
        <tbody>{lista.map(({ item, sug }) => {
          const id = eq(item, sug), e = porId.get(id), s = sug.find(x => x.id === id), on = incluido(item, sug);
          const dif = e?.precio ? (item.precio - e.precio) / e.precio * 100 : null;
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
              <td className="text-right num text-xs">{e?.precio ? rd(e.precio) : '—'}</td>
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

/* Suplidores (pestaña «Suplidores y listas»): una fila por suplidor con lo de cada día a la vista y lo demás en «⋯».
   Arriba: agregar y revisar páginas; abajo: papelera y empezar una comparativa nueva. Claro va aparte. */
function ListaSuplidores({ fuentes, unidos, onFoto, onLista, abrirEnlace }: { fuentes: FuentePrecio[]; unidos: (id: number) => number; onFoto: (fuenteId?: number | null) => void; onLista: (id: number) => void; abrirEnlace: number }) {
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
  const hayWeb = fuentes.some(x => x.tipo !== 'foto');
  const [conFotos, setConFotos] = useState(true);
  const claro = modulo === 'claro', grupo = claro ? 'claro' : 'otros';
  const refMenu = useCerrarFuera(menu != null, useCallback(() => setMenu(null), []));
  const refAgregar = useCerrarFuera(agregando === 'elegir', useCallback(() => setAgregando(false), []));
  const refPap = useCerrarFuera(verPap, useCallback(() => setVerPap(false), []));
  const formEnlace = useRef<HTMLInputElement>(null);
  useEffect(() => { if (abrirEnlace) { setAgregando('enlace'); setTimeout(() => formEnlace.current?.focus(), 50); } }, [abrirEnlace]);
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
    if (!r.length) { aviso('Datos al día. Tus suplidores son por foto: para precios nuevos, sube la foto de su lista nueva.', 'info'); return; }
    const c = r.reduce((a, x) => ({ n: a.n + x.cambios.nuevos, s: a.s + x.cambios.subieron, b: a.b + x.cambios.bajaron }), { n: 0, s: 0, b: 0 });
    const txt = [c.b && `${c.b} bajaron`, c.s && `${c.s} subieron`, c.n && `${c.n} nuevos`].filter(Boolean).join(', ') || 'sin cambios de precio';
    aviso(`Revisadas ${bien} de ${r.length} páginas: ${txt}.${bien < r.length ? ' Las que fallaron conservan sus precios de antes.' : ''}`, bien === r.length ? 'success' : 'warning');
  });
  const quitar = (x: FuentePrecio) => { setMenu(null); if (confirm(`¿Quitar “${x.nombre}”? Va a la papelera con sus ${x.tipo === 'foto' ? 'listas y fotos' : 'precios'}: lo puedes restaurar durante 30 días.`)) hacer('b' + x.id, () => api.borrarFuente(x.id)); };
  const fechaCorta = (s: string) => new Date(s + 'T00:00').toLocaleDateString('es-DO', { day: 'numeric', month: 'short' });

  return (
    <section className="rounded-box bg-base-100 border border-base-300">
      <div className="p-4 flex items-center gap-2 flex-wrap border-b border-base-300">
        <Ico n="store" className="w-4 h-4 opacity-70" /><b>{claro ? 'Enlaces de Claro' : 'Suplidores'}</b><span className="badge badge-ghost badge-sm num">{fuentes.length}</span>
        <span className="text-xs opacity-60">{claro ? 'en Claro solo se compra a Claro' : 'por foto o PDF de su lista, o por su página web'}</span>
        <div className="ml-auto flex gap-2">
          {hayWeb && <button className="btn btn-sm btn-ghost border border-base-300 editable" disabled={!!ocupado} onClick={revisar}
            title="Vuelve a leer las páginas de los suplidores y trae los precios nuevos. No se borra nada. Las listas por foto se actualizan subiendo la foto nueva.">
            {ocupado === 'revisar' ? <span className="loading loading-spinner loading-xs" /> : <Ico n="refresh" className="w-4 h-4" />}{ocupado === 'revisar' ? 'Revisando…' : 'Revisar páginas'}</button>}
          <div className="relative" ref={refAgregar}>
            <button className="btn btn-sm btn-primary editable" aria-expanded={!!agregando} onClick={() => setAgregando(a => a ? false : claro ? 'enlace' : 'elegir')}><Ico n="plus" className="w-4 h-4" />Agregar {claro ? 'enlace' : 'suplidor'}</button>
            {agregando === 'elegir' && <ul className="absolute right-0 top-full mt-1 z-30 menu bg-base-100 rounded-box border border-base-300 shadow-xl w-72 p-2 editable" role="menu">
              <li role="none"><button role="menuitem" onClick={() => { setAgregando(false); onFoto(null); }}><Ico n="camera" className="w-5 h-5" /><span><b>Con una foto o PDF de su lista</b><br /><span className="text-xs opacity-60">La que manda por WhatsApp o correo</span></span></button></li>
              <li role="none"><button role="menuitem" onClick={() => setAgregando('enlace')}><Ico n="link" className="w-5 h-5" /><span><b>Con el enlace de su página</b><br /><span className="text-xs opacity-60">La app la lee sola cada día</span></span></button></li>
            </ul>}
          </div>
        </div>
      </div>
      {(agregando === 'enlace' || (claro && !fuentes.length)) && <div className="p-4 border-b border-base-300 bg-base-200/40 flex items-center gap-2 flex-wrap editable">
        <input ref={formEnlace} className="input input-sm w-64" placeholder={claro ? 'Nombre (ej.: Claro distribuidores)' : 'Nombre del suplidor (ej.: BTS)'} aria-label="Nombre" value={nuevo.nombre} onChange={e => setNuevo(x => ({ ...x, nombre: e.target.value }))} />
        <input className="input input-sm flex-1 min-w-72" placeholder="https://… página donde muestra sus equipos y precios" aria-label="Enlace de la página" value={nuevo.url} onChange={e => setNuevo(x => ({ ...x, url: e.target.value }))} />
        <button className="btn btn-sm btn-primary" disabled={!nuevo.url || !nuevo.nombre || !!ocupado} onClick={agregar}>{ocupado === 'nuevo' ? <span className="loading loading-spinner loading-xs" /> : null}Agregar y leer</button>
        {!claro && <button className="btn btn-sm btn-ghost" onClick={() => setAgregando(false)}>Cancelar</button>}
        <div className="w-full text-[11px] opacity-60">La app copia el nombre y el precio de cada equipo de esa página (si está hecha con JavaScript, la abre con el Edge o Chrome de esta PC) y los une por nombre a tu lista. Después se lee sola una vez al día.</div>
      </div>}
      {!fuentes.length ? <div className="p-8 text-center text-sm opacity-60">Todavía no hay {claro ? 'enlaces' : 'suplidores'}. Agrega el primero con «Agregar {claro ? 'enlace' : 'suplidor'}».</div> :
      <table className="table table-sm">
        <thead><tr><th>{claro ? 'Enlace' : 'Suplidor'}</th><th className="hidden xl:table-cell">Cómo se lee</th><th>Su lista</th><th className="text-right">Equipos</th><th /></tr></thead>
        <tbody>{fuentes.map(x => (
          <tr key={x.id} className={x.activo ? '' : 'opacity-55'}>
            <td><div className="flex items-center gap-2">
              <span className={`w-2 h-2 rounded-full shrink-0 ${x.estado === 'ok' ? 'bg-success' : x.estado ? 'bg-warning' : 'bg-base-content/30'}`} title={x.estado ? ESTADO[x.estado]?.[0] ?? x.estado : 'Sin leer'} />
              <span className="xl:hidden opacity-60" title={x.tipo === 'foto' ? 'Foto o PDF de su lista' : 'Página web'}><Ico n={x.tipo === 'foto' ? 'camera' : 'link'} className="w-3.5 h-3.5" /></span>
              <b>{x.nombre}</b>{!x.activo && <span className="badge badge-ghost badge-sm">en pausa</span>}</div>
              {x.detalle && x.estado !== 'ok' && <div className="text-[11px] opacity-60 truncate max-w-96" title={x.detalle}>{x.detalle}</div>}</td>
            <td className="text-sm whitespace-nowrap hidden xl:table-cell"><span className="inline-flex items-center gap-1.5"><Ico n={x.tipo === 'foto' ? 'camera' : 'link'} className="w-3.5 h-3.5 opacity-60" />{x.tipo === 'foto' ? 'Foto o PDF de su lista' : 'Página web'}</span></td>
            <td className="text-sm whitespace-nowrap">{x.tipo === 'foto' ? (x.vigencia ? `del ${fechaCorta(x.vigencia)}` : x.listaId ? 'sin fecha' : <span className="opacity-60">todavía sin lista</span>) : `leída ${hace(x.leida)}`}</td>
            <td className="text-right num">{unidos(x.id)}</td>
            <td className="text-right whitespace-nowrap editable">
              <div className="inline-flex items-center gap-1">
                {x.tipo === 'foto' ? <>
                  {x.listaId && <button className="btn btn-xs btn-ghost border border-base-300" onClick={() => onLista(x.listaId!)}><Ico n="list" className="w-3.5 h-3.5" />Ver lista</button>}
                  <button className="btn btn-xs btn-ghost border border-base-300" onClick={() => onFoto(x.id)}><Ico n="camera" className="w-3.5 h-3.5" />Lista nueva</button>
                </> : <button className="btn btn-xs btn-ghost border border-base-300" disabled={!!ocupado} onClick={() => leer(x)}>{ocupado === 'f' + x.id ? <span className="loading loading-spinner loading-xs" /> : <Ico n="refresh" className="w-3.5 h-3.5" />}Leer ahora</button>}
                <div className="relative" ref={menu === x.id ? refMenu : undefined}>
                  <button className="btn btn-xs btn-ghost btn-square" onClick={() => setMenu(menu === x.id ? null : x.id)} aria-label={`Más opciones de ${x.nombre}`} aria-expanded={menu === x.id}><Ico n="dots" className="w-4 h-4" /></button>
                  {menu === x.id && <ul className="absolute right-0 top-full mt-1 z-30 menu bg-base-100 rounded-box border border-base-300 shadow-2xl w-60 p-2 text-left" role="menu">
                    {x.tipo !== 'foto' && <li role="none"><a role="menuitem" href={x.url} target="_blank" rel="noopener noreferrer"><Ico n="globe" className="w-4 h-4" />Abrir su página</a></li>}
                    {x.tipo !== 'foto' && <li role="none"><button role="menuitem" onClick={() => { setMenu(null); hacer('a' + x.id, () => api.cambiarFuente(x.id, { activo: !x.activo })); }}><Ico n={x.activo ? 'pause' : 'play'} className="w-4 h-4" />{x.activo ? 'Pausar (no se lee sola)' : 'Activar'}</button></li>}
                    <li role="none"><button role="menuitem" className="text-error" onClick={() => quitar(x)}><Ico n="x" className="w-4 h-4" />Quitar (va a la papelera)</button></li>
                  </ul>}
                </div>
              </div>
            </td>
          </tr>))}</tbody>
      </table>}
      <div className="p-3 border-t border-base-300 flex items-center gap-2 flex-wrap">
        {!!qPap.data?.length && <div className="relative" ref={refPap}>
          <button className="btn btn-sm btn-ghost editable" onClick={() => setVerPap(v => !v)} aria-expanded={verPap}><Ico n="x" className="w-4 h-4 opacity-60" />Papelera ({qPap.data.length})</button>
          {verPap && <div className="absolute left-0 bottom-full mb-1 z-30 w-80 bg-base-100 border border-base-300 rounded-box shadow-2xl p-3 text-sm editable">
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
        {fuentes.length > 0 && <button className="btn btn-sm btn-ghost ml-auto editable" disabled={!!ocupado} onClick={() => setNueva(n => !n)} aria-expanded={nueva}
          title="Quita los precios y listas viejas para empezar una comparativa nueva. Tus suplidores y sus enlaces se quedan.">
          {ocupado === 'nueva' ? <span className="loading loading-spinner loading-xs" /> : <Ico n="refresh" className="w-4 h-4" />}Empezar una comparativa nueva…</button>}
      </div>
      {nueva && <div className="mx-3 mb-3 rounded-box border border-warning/50 bg-warning/5 p-3 flex items-center gap-3 flex-wrap editable" role="dialog" aria-label="Nueva comparativa">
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
    </section>
  );
}
