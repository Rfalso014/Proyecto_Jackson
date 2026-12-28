/* Precios de suplidores: lectura de precios desde el HTML de una página y sugerencia de a qué modelo corresponde
   cada producto. Sin dependencias: se prueba en los tests con páginas de ejemplo. */
import { separarColor } from './colores.ts';

export interface PrecioLeido { nombre: string; precio: number }

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ntilde: 'ñ', aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú' };
export const decodificar = (s: string) => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, c: string) =>
  c[0] === '#' ? String.fromCodePoint(c[1].toLowerCase() === 'x' ? parseInt(c.slice(2), 16) : parseInt(c.slice(1), 10)) : ENT[c.toLowerCase()] ?? m);
const limpiar = (s: string) => decodificar(s.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

/** "RD$ 7,100.00" · "7.100,00" · "DOP 7100" → 7100 */
export function numeroPrecio(txt: string): number | null {
  const m = txt.replace(/\s/g, '').match(/\d[\d.,]*/); if (!m) return null;
  let s = m[0].replace(/[.,]+$/, '');
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, '');
  else if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d+,\d{1,2}$/.test(s)) s = s.replace(',', '.');
  else s = s.replace(/,/g, '');
  const n = Number(s);
  return isFinite(n) && n >= 50 && n <= 1_000_000 ? Math.round(n * 100) / 100 : null;
}

/** 1) Datos estructurados (JSON-LD "Product"): los usan WooCommerce, Shopify y la mayoría de tiendas en línea. */
function desdeJsonLd(html: string): PrecioLeido[] {
  const out: PrecioLeido[] = [];
  for (const m of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    let d: unknown; try { d = JSON.parse(m[1].trim()); } catch { continue; }
    const visitar = (o: unknown): void => {
      if (!o || typeof o !== 'object') return;
      if (Array.isArray(o)) { o.forEach(visitar); return; }
      const r = o as Record<string, unknown>, tipos = ([] as unknown[]).concat(r['@type'] ?? []);
      if (tipos.includes('Product') && typeof r.name === 'string') {
        for (const f of ([] as Record<string, unknown>[]).concat((r.offers as Record<string, unknown>) ?? [])) {
          const spec = f.priceSpecification as Record<string, unknown> | undefined;
          const p = numeroPrecio(String(f.price ?? f.lowPrice ?? spec?.price ?? ''));
          if (p) { out.push({ nombre: limpiar(r.name), precio: p }); break; }
        }
      }
      for (const v of Object.values(r)) if (v && typeof v === 'object') visitar(v);
    };
    visitar(d);
  }
  return out;
}

/** 2) Tarjetas de producto en el HTML (WooCommerce y plantillas parecidas): título + precio dentro de cada tarjeta. */
function desdeTarjetas(html: string): PrecioLeido[] {
  const out: PrecioLeido[] = [];
  const partes = html.split(/<(?:li|div|article)\b[^>]*class=["'][^"']*\b(?:product|producto|product-item|product-card|grid-product|card-product)\b[^"']*["'][^>]*>/i).slice(1);
  for (const p of partes) {
    const b = p.slice(0, 5000);
    const t = b.match(/<(h[1-6]|a|p|span|div)\b[^>]*class=["'][^"']*(?:title|name|nombre|titulo)[^"']*["'][^>]*>([\s\S]*?)<\/\1>/i)
      ?? b.match(/<(h[1-6])\b[^>]*>([\s\S]*?)<\/\1>/i);
    const ins = b.match(/<ins\b[^>]*>([\s\S]*?)<\/ins>/i);
    const pr = ins?.[1] ?? b.match(/<(span|div|p|bdi|strong)\b[^>]*class=["'][^"']*(?:price|precio|amount)[^"']*["'][^>]*>([\s\S]*?)<\/\1>/i)?.[2];
    const nombre = t ? limpiar(t[2]) : '', precio = pr ? numeroPrecio(limpiar(pr)) : null;
    if (esNombre(nombre) && precio) out.push({ nombre, precio });
  }
  return out;
}

const PRECIO_RE = /(?:RD\s?\$|DOP|US\$|\$)\s*\d[\d.,]*/i;
const esNombre = (s: string) => s.length >= 4 && s.length <= 140 && /[a-z]/i.test(s) && !PRECIO_RE.test(s)
  && !/^(precio|total|subtotal|env[ií]o|carrito|itbis|desde|hasta|oferta|agregar|comprar|ver m[aá]s)\b/i.test(s);

/** 3) Último recurso: el texto de la página, línea por línea ("Galaxy A17 128GB ..... RD$ 9,300"). */
function desdeTexto(html: string): PrecioLeido[] {
  const out: PrecioLeido[] = [];
  const txt = decodificar(html.replace(/<(script|style|noscript|head|title)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/?(p|div|li|ul|ol|h\d|tr|td|th|section|article|header|footer|table)\b[^>]*>/gi, '\n').replace(/<[^>]*>/g, ' '));
  const lineas = txt.split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  lineas.forEach((l, k) => {
    const m = l.match(PRECIO_RE); if (!m) return;
    const precio = numeroPrecio(m[0]); if (!precio) return;
    let nombre = l.slice(0, m.index).replace(/[\s\-–—:|.·]+$/, '').trim();
    if (!esNombre(nombre)) nombre = lineas.slice(Math.max(0, k - 3), k).reverse().find(esNombre) ?? '';
    if (nombre) out.push({ nombre, precio });
  });
  return out;
}

/** Productos y precios que se pueden leer de una página. Primero los datos estructurados; si no hay, el HTML. */
export function extraerPrecios(html: string): PrecioLeido[] {
  let lista = desdeJsonLd(html);
  if (!lista.length) lista = desdeTarjetas(html);
  if (!lista.length) lista = desdeTexto(html);
  const vistos = new Set<string>(), out: PrecioLeido[] = [];
  for (const x of lista) { const k = normalizar(x.nombre); if (k && !vistos.has(k)) { vistos.add(k); out.push(x); } }
  return out.slice(0, 2000);
}

/* ---------------- datos JSON (páginas hechas con JavaScript) ----------------
   Muchas páginas llegan vacías y piden la lista a un servicio que responde JSON. Si se pega ese enlace,
   se busca en el JSON la lista de objetos que tengan un nombre y un precio. */
const CLAVE_NOMBRE = /^(nombre|name|descripcion|description|producto|articulo|art[ií]culo|titulo|title|modelo|detalle|item)/i;
const CLAVE_PRECIO = /(precio|price|pvp|valor|monto|importe)/i;
const PRECIO_PREFERIDO = /^(precio|price|preciopublico|precioventa|precio_venta|pvp)$/i;
function precioDe(o: Record<string, unknown>): number | null {
  const claves = Object.keys(o).filter(k => CLAVE_PRECIO.test(k) && !/(costo|cost|anterior|old|antes|descuento|impuesto|tax)/i.test(k));
  claves.sort((a, b) => Number(PRECIO_PREFERIDO.test(b)) - Number(PRECIO_PREFERIDO.test(a)));
  for (const k of claves) { const v = o[k]; const n = typeof v === 'number' ? (v >= 50 && v <= 1_000_000 ? v : null) : typeof v === 'string' ? numeroPrecio(v) : null; if (n) return n; }
  return null;
}
function nombreDe(o: Record<string, unknown>): string {
  const k = Object.keys(o).find(x => CLAVE_NOMBRE.test(x) && typeof o[x] === 'string' && (o[x] as string).trim().length >= 3);
  return k ? limpiar(o[k] as string) : '';
}
export function extraerPreciosJson(datos: unknown): PrecioLeido[] {
  // grupos o categorías ({ id, nombre }) para agregar la marca al nombre: "CELULARES OUKITEL" + "G3 64GB" → "OUKITEL G3 64GB"
  const grupos = new Map<string, string>();
  const juntar = (x: unknown, prof: number): void => {
    if (!x || typeof x !== 'object' || prof > 8) return;
    if (Array.isArray(x)) { for (const o of x) { if (o && typeof o === 'object' && !Array.isArray(o) && 'id' in o && typeof (o as Record<string, unknown>).nombre === 'string' && !precioDe(o as Record<string, unknown>)) grupos.set(String((o as Record<string, unknown>).id), String((o as Record<string, unknown>).nombre)); juntar(o, prof + 1); } return; }
    for (const v of Object.values(x as Record<string, unknown>)) juntar(v, prof + 1);
  };
  juntar(datos, 0);
  const conGrupo = (o: Record<string, unknown>, nombre: string) => {
    const k = Object.keys(o).find(c => /^(id_?grupo|grupo_?id|id_?categoria|categoria_?id)$/i.test(c));
    const g = k != null ? grupos.get(String(o[k])) : undefined;
    if (!g) return nombre;
    const marca = g.replace(/\b(celulares?|telefonos?|tel[eé]fonos?|smartphones?|regulares|resistentes|equipos)\b/gi, ' ').replace(/\s+/g, ' ').trim();
    return marca && !normalizar(nombre).includes(normalizar(marca)) ? `${marca} ${nombre}` : nombre;
  };
  let mejor: PrecioLeido[] = [];
  const visitar = (x: unknown, prof: number): void => {
    if (!x || typeof x !== 'object' || prof > 8) return;
    if (Array.isArray(x)) {
      const leidos = x.filter((o): o is Record<string, unknown> => !!o && typeof o === 'object' && !Array.isArray(o))
        .map(o => { const n = nombreDe(o); return { nombre: n ? conGrupo(o, n) : '', precio: precioDe(o) }; }).filter((p): p is PrecioLeido => !!p.nombre && p.precio != null);
      if (leidos.length > mejor.length) mejor = leidos;
      x.forEach(v => visitar(v, prof + 1));
      return;
    }
    for (const v of Object.values(x as Record<string, unknown>)) visitar(v, prof + 1);
  };
  visitar(datos, 0);
  const vistos = new Set<string>();
  return mejor.filter(p => { const k = normalizar(p.nombre); if (!k || vistos.has(k)) return false; vistos.add(k); return true; }).slice(0, 5000);
}
/** ¿La página es una aplicación que arma la lista con JavaScript (llega casi vacía)? */
export const esPaginaJs = (html: string) => /<div id=["'](root|app|__next)["']\s*>\s*<\/div>/i.test(html) || (/<script[^>]+type=["']module["']/i.test(html) && html.replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, '').replace(/<[^>]*>/g, '').trim().length < 200);

/* ---------------- a qué modelo corresponde ---------------- */
export const normalizar = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const SINONIMOS: [RegExp, string][] = [
  [/\bgalaxy\b/g, 'samsung'], [/\bsamsung samsung\b/g, 'samsung'], [/\b(xia|xiaomi)\b/g, 'xiaomi'], [/\b(redm|rdm|rm)\b/g, 'redmi'],
  [/\bmoto\b/g, 'motorola'], [/\bcoolpd\b/g, 'coolpad'], [/\bnt\b/g, 'note'],
  // la RAM casi nunca viene igual en la página del suplidor: no cuenta para comparar
  // "4GB" sola es RAM (se quita); 64GB/128GB es almacenamiento; 4G/5G es la red y se queda como está
  [/\b\d+\s*(gb\s*)?ram\b/g, ' '], [/\b\d\s*gb\b/g, ' '], [/\b(\d{2,})\s*(gb|g)\b/g, '$1'], [/\b(\d+)\s*tb\b/g, '$1tb'],
];
const VACIAS = new Set(['ep', 'lte', 'de', 'con', 'y', 'gb', 'ram', 'rom', 'celular', 'telefono', 'smartphone', 'dual', 'sim', 'nuevo', 'new', 'version', 'global', 'unlocked', 'desbloqueado',
  'suelto', 'sueltos', 'varios', 'accesorios', 'accesorio', 'original', 'tablets', 'electrodomesticos', 'pulgadas',
  // de dónde viene o cómo se vende: no cambia el equipo
  'tpa', 'eu', 'usa', 'esim', 'oferta', 'internacional', 'importado']);
/** Palabras que dicen QUÉ es el producto: si el equipo del ERP dice "cristal" y el del suplidor no, no es el mismo. */
const TIPO = new Set(['cristal', 'cover', 'forro', 'funda', 'case', 'cable', 'cargador', 'cabecita', 'adaptador', 'audifono', 'audifonos', 'bocina', 'protector', 'mica', 'soporte', 'correa', 'power', 'bank', 'laptop', 'tv', 'televisor', 'monitor', 'router', 'modem', 'glass', 'privacy', 'templado', 'vidrio', 'hidrogel', 'estuche', 'holder', 'cubo']);
const RED = /^[2345]g$/;
/** Palabras que hacen otro modelo: un «Note 14 Pro» no es el «Note 14», ni el «Pro» es el «Pro Plus». */
const VARIANTE = new Set(['pro', 'plus', 'max', 'ultra', 'lite', 'mini', 'neo', 'prime', 'fe']);
function fichas(s: string): Set<string> {
  let n = (separarColor(s).base || s).toLowerCase()
    .replace(/\(\s*\d+\s*\+\s*\d+\s*\)/g, ' ')                                        // (4+12): RAM extendida
    .replace(/\b(\d+)\s*gb\s*\+\s*(\d+)\s*gb\b/g, (_m, a, b) => String(Math.max(+a, +b)))   // 512GB+12GB: se queda el almacenamiento
    .replace(/\b(\d+)\s*\+\s*(\d+)(?:\s*(?:gb|g))?\b/g, (_m, a, b) => String(Math.max(+a, +b)))   // 128+12 / 12+128: se queda el almacenamiento
    .replace(/\b(\d+)\s*gb\s*\/\s*(\d+)(?:\s*gb)?(?:\s*ram)?\b/g, (_m, a, b) => String(Math.max(+a, +b)))   // 128GB/4RAM · 4GB/128GB: el mayor es el almacenamiento (sin comerse el espacio de después)
    .replace(/\b(\d+)(?:\s*\+\s*\d+)?\s*\/\s*(\d+)\s*gb\b/g, (_m, a, b) => String(Math.max(+a, +b)))       // 4/128GB · 4+8/128GB (RAM primero): se queda el almacenamiento
    .replace(/(pro|note|max)\s*\+/g, '$1 plus');                                      // PRO+ es otro modelo que PRO
  n = normalizar(n);
  for (const [re, r] of SINONIMOS) n = n.replace(re, r);
  return new Set(n.split(' ').filter(t => t && !VACIAS.has(t)));
}
/** Qué tanto se parecen dos nombres (0 a 1). A = el del suplidor, B = el de la lista.
 *  Los números (A17, 128) pesan más: si al suplidor le falta uno, baja mucho. 4G/5G solo resta si los dos lo dicen y es distinto. */
function puntaje(A: Set<string>, B: Set<string>): number {
  let inter = 0; for (const t of B) if (A.has(t)) inter++;
  const jac = inter / Math.max(1, A.size + B.size - inter);
  const faltan = [...B].filter(t => /\d/.test(t) && !RED.test(t) && !A.has(t)).length;
  const sobran = [...A].filter(t => /\d/.test(t) && !RED.test(t) && !B.has(t)).length;   // número de modelo que solo dice el suplidor (M10, K02…)
  const variantes = [...A].filter(t => VARIANTE.has(t) && !B.has(t)).length + [...B].filter(t => VARIANTE.has(t) && !A.has(t)).length;
  let p = jac * (faltan ? 0.4 ** faltan : 1.25) * 0.7 ** sobran * 0.6 ** variantes;
  const ra = [...A].filter(t => RED.test(t)), rb = [...B].filter(t => RED.test(t));
  if (ra.length && rb.length && !ra.some(t => rb.includes(t))) p *= 0.3;
  if ([...B].some(t => TIPO.has(t) && !A.has(t))) p *= 0.3;
  return Math.min(1, Math.round(p * 100) / 100);
}
/** Modelos que más se parecen a un nombre leído en una página. */
export function sugerirModelos<T extends { id: string; nombre: string }>(nombre: string, modelos: T[], max = 3): (T & { puntaje: number })[] {
  return crearComparador(modelos)(nombre, max);
}
/** La RAM, si el nombre la dice claro: «128GB/4GB», «128GB/4RAM», «256GB+8RAM», «4GB RAM». Si no, null.
 *  «12+128» o «(6+6)» no cuentan: los suplidores suman ahí la RAM virtual.
 *  Solo cuenta cuando los dos nombres la dicen: así el A16 128GB/4GB del suplidor va al A16 4RAM y no al 6RAM. */
export function ramDe(s: string): number | null {
  const t = s.toLowerCase();
  if (/\(\s*\d+\s*\+\s*\d+\s*\)/.test(t)) return null;
  let m = t.match(/(?:^|[\s/+])(\d+)\s*(?:gb)?\s*(?:de\s*)?ram\b/);
  if (m && +m[1] <= 24) return +m[1];
  m = t.match(/\b(\d+)\s*gb\s*\/\s*(\d+)\s*(?:gb)?\b/);
  if (m) { const a = +m[1], b = +m[2], ram = Math.min(a, b); if (Math.max(a, b) >= 32 && ram <= 24) return ram; }
  m = t.match(/\b(\d+)(?:\s*\+\s*\d+)?\s*\/\s*(\d+)\s*gb\b/);   // 4/128GB · 4+8/128GB: la primera es la RAM (la de «+8» es virtual)
  if (m && +m[1] <= 24 && +m[2] >= 32) return +m[1];
  return null;
}
/** La «huella» de un nombre: las palabras que importan (sin orden, mayúsculas, espacios, «TPA»…) y la RAM.
 *  «SAMSUNG A16 4 / 128GB TPA» y «Samsung A16 4/128GB» tienen la misma: para la app son el mismo producto. */
export function huellaNombre(nombre: string): string {
  return [...fichas(nombre)].sort().join(' ') + '|' + (ramDe(nombre) ?? '');
}
/** Prepara una lista (por ejemplo, la del ERP) para comparar muchos nombres rápido. */
export function crearComparador<T extends { id: string; nombre: string }>(lista: T[]) {
  // el ERP a veces tiene el mismo equipo con dos nombres («256GB/8 RAM» y «256GB/8GB»): para comparar son uno solo
  const vistos = new Set<string>();
  const pre = lista.map(m => { const f = fichas(m.nombre), ram = ramDe(m.nombre); return { m, f, ram, huella: huellaNombre(m.nombre) }; })
    .filter(x => !vistos.has(x.huella) && !!vistos.add(x.huella));
  return (nombre: string, max = 3): (T & { puntaje: number })[] => {
    const A = fichas(nombre), ramA = ramDe(nombre);
    return pre.map(({ m, f, ram }) => ({ ...m, puntaje: ramA && ram && ramA !== ram ? Math.round(puntaje(A, f) * 50) / 100 : puntaje(A, f) }))
      .filter(x => x.puntaje >= 0.2).sort((a, b) => b.puntaje - a.puntaje)
      .filter((x, k, l) => l.findIndex(y => y.id === x.id) === k).slice(0, max);   // un equipo con dos nombres (accesorios enlazados) cuenta una vez
  };
}
/** La coincidencia es segura cuando el mejor se parece mucho y claramente más que el segundo: se une sola. */
export const coincidenciaSegura = (s: { puntaje: number }[]) => !!s[0] && s[0].puntaje >= 0.75
  && (!s[1] || s[0].puntaje - s[1].puntaje >= 0.15 || (s[0].puntaje >= 0.95 && s[0].puntaje - s[1].puntaje >= 0.05));
