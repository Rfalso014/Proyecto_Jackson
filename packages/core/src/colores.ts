/* Separa el color del nombre del artículo para agrupar colores del mismo modelo.
   Lo que distingue de verdad (GB, RAM, 4G/5G) se queda en la base y separa los grupos. */

interface Color { nombre: string; hex: string; tokens: string[] }

const COLORES: Color[] = [
  { nombre: 'Gris titanio', hex: '#6b6f76', tokens: ['TTGR', 'TITANIUM GRAY', 'TITANIO'] },
  { nombre: 'Negro', hex: '#1f1f24', tokens: ['MIDNIGHT BLACK', 'GRAPHITE BLACK', 'MID BLK', 'MD BK', 'NEGRO', 'BLACK', 'BLK', 'BK', 'ONYX'] },
  { nombre: 'Blanco', hex: '#f3f3f3', tokens: ['PURE WHITE', 'PURE WHIT', 'PURE WHI', 'BLANCO', 'WHITE', 'WHT', 'WHI'] },
  { nombre: 'Celeste', hex: '#7cc4f2', tokens: ['SKY BLUE', 'CELESTE'] },
  { nombre: 'Azul', hex: '#2f6fd6', tokens: ['OCEAN BLUE', 'OC BLUE', 'MN BL', 'NAVY', 'AZUL', 'BLUE'] },
  { nombre: 'Verde', hex: '#2f9e6a', tokens: ['VERDE', 'GREEN', 'GRN', 'VERD', 'MINT'] },
  { nombre: 'Gris', hex: '#8a8d93', tokens: ['SPACE GREY', 'SPACE GRAY', 'SPACE GRE', 'DK NG GR', 'GRIS', 'GRAY', 'GREY'] },
  { nombre: 'Morado', hex: '#7a4bc4', tokens: ['MORADO', 'PURPLE', 'VIOLETA', 'LAVANDA', 'LAVENDER', 'LILA', 'LVI'] },
  { nombre: 'Rosado', hex: '#f08cb3', tokens: ['ROSADO', 'ROSA', 'PINK'] },
  { nombre: 'Rojo', hex: '#d92d2d', tokens: ['ROJO', 'RED'] },
  { nombre: 'Dorado', hex: '#c9a447', tokens: ['DORADO', 'GOLD'] },
  { nombre: 'Plateado', hex: '#c9ccd1', tokens: ['PLATEADO', 'SILVER'] },
  { nombre: 'Naranja', hex: '#f08a24', tokens: ['NARANJA', 'ORANGE'] },
  { nombre: 'Amarillo', hex: '#e8c516', tokens: ['AMARILLO', 'YELLOW'] },
  { nombre: 'Arándano', hex: '#6a2c70', tokens: ['ARAND'] },
  { nombre: 'Beige', hex: '#d8c7a8', tokens: ['BEIGE', 'CREMA', 'CREAM'] },
];

const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const TODOS = COLORES.flatMap(c => c.tokens.map(t => ({ t, c }))).sort((a, b) => b.t.length - a.t.length);
const RE = new RegExp(`(^|[\\s/\\-(])(${TODOS.map(x => escRe(x.t)).join('|')})(?=$|[\\s/\\-)])`, 'g');

/* Abreviaturas cortas que solo cuentan como color si van AL FINAL del nombre
   (en otra posición pueden ser marca o modelo, p. ej. "BLU C9"). */
const FINALES: [RegExp, string][] = [
  [/\s(?:STAR\s|SK\s|MI\s|SKY\s)?(BLU|BL)$/, 'Azul'],
  [/\s(?:MIDNGHT\s|MIDNIGHT\s)?(BLK)$/, 'Negro'],
  [/\s(GRY|GRAP|GRAPHITE)$/, 'Gris'],
  [/\s(?:C\s)?(PRPE|PRPL|PUR)$/, 'Morado'],
  [/\s(CAFE|MARRON|BROWN)$/, 'Café'],
  [/\s(WHT|W)$/, 'Blanco'],
];
const HEX_EXTRA: Record<string, string> = { 'Café': '#7a5236' };

export interface Separado { base: string; color: string; hex: string }

export function separarColor(nombre: string): Separado {
  let n = ` ${nombre.toUpperCase().replace(/\s+/g, ' ').trim()} `;
  n = n.replace(/(\d)(BLK|TTGR)\b/g, '$1 $2');           // "256BLK" -> "256 BLK"
  let color: Color | null = null;
  let base = n.replace(RE, (_m, pre: string, tok: string) => {
    if (!color) color = TODOS.find(x => x.t === tok)!.c;
    return pre;
  });
  let nombreColor: string | null = (color as Color | null)?.nombre ?? null;
  let hex: string | null = (color as Color | null)?.hex ?? null;
  base = base.trim();
  for (const [re, c] of FINALES) {
    if (re.test(base)) {
      base = base.replace(re, '');
      if (!nombreColor) { nombreColor = c; hex = COLORES.find(x => x.nombre === c)?.hex ?? HEX_EXTRA[c] ?? '#d0d0d6'; }
      break;
    }
  }
  // restos de la abreviatura del color ("MIDNGHT", "STAR", "SK"…) que quedaron al final
  base = base.replace(/\s(MIDNGHT|MIDNIGHT|STAR|SKY|SK|MI)$/, '');
  return { base: limpiarBase(base), color: nombreColor ?? 'Único', hex: hex ?? '#d0d0d6' };
}

/* Clave para comparar modelos aunque el ERP los abrevie distinto en cada color:
   "XIAOMI RDM A7 LTE64" = "XIAOMI REDM A7 LTE 64"; "SAMSUNG A37 5G 256GB" = "SAMSUNG A37 5G 256". */
const SINONIMOS: Record<string, string> = {
  XIA: 'XIAOMI', XIAM: 'XIAOMI', XIAOMI: 'XIAOMI', RDM: 'REDMI', REDM: 'REDMI', RM: 'REDMI', REDMI: 'REDMI', NT: 'NOTE',
  SM: 'SAMSUNG', SAM: 'SAMSUNG', SAMSUNG: 'SAMSUNG', GALAXY: '', COOLPD: 'COOLPAD', MOTO: 'MOTOROLA',
};
export function claveModelo(base: string): string {
  const t = base.toUpperCase()
    .replace(/\b(LTE|5G|4G)(\d+)/g, '$1 $2')
    .replace(/\b(\d+)\s?GB\b/g, '$1')
    .replace(/[()]/g, ' ')
    .split(/\s+/).filter(Boolean);
  const out: string[] = [];
  t.forEach((w, k) => {
    if (w === 'R' && out[out.length - 1] === 'XIAOMI') { out.push('REDMI'); return; }
    const s = SINONIMOS[w]; if (s === '') return; out.push(s ?? w);
    void k;
  });
  return out.join(' ');
}

export function limpiarBase(s: string): string {
  return s.toUpperCase()
    .replace(/^\s*EP\s+/, '')            // prefijo de Equipos Propios
    .replace(/[\s\-/]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Nombre legible: "XIAOMI REDMI A5" -> "Xiaomi Redmi A5", respetando GB, 5G, LTE… */
export function titulo(s: string): string {
  return s.toLowerCase()
    .replace(/(^|\s|\/)(\S)/g, (_m, a: string, b: string) => a + b.toUpperCase())
    .replace(/\b(\d+)(gb|tb)\b/gi, (_m, n: string, u: string) => n + u.toUpperCase())
    .replace(/\b(\d+)ram\b/gi, '$1RAM')
    .replace(/\b([45])g\b/gi, '$1G')
    .replace(/\b(lte|tcl|zte|hp|usb|ep)\b/gi, m => m.toUpperCase());
}
