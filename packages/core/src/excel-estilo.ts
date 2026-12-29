/* Excel con colores, fórmulas y anchos. La librería que usa la app (SheetJS) escribe los datos pero no el formato: aquí se le
   cambian al archivo ya hecho las hojas y los estilos por los nuestros (un .xlsx es un zip con XML dentro). */
import * as XLSX from 'xlsx';

export interface Estilo {
  fondo?: string; letra?: string; fuente?: string; tam?: number; negrita?: boolean; formato?: string; borde?: boolean;
  h?: 'center' | 'left' | 'right'; v?: 'center' | 'top'; ajustar?: boolean; girar?: boolean;
}
/** v = lo que se ve; f = fórmula (v es su resultado ya calculado, para los programas que no recalculan). */
export interface Celda { v?: string | number | null; f?: string; e?: Estilo }
export interface HojaExcel {
  nombre: string; anchos: number[]; filas: { alto?: number; celdas: (Celda | null | undefined)[] }[];
  /** se quedan a la vista al bajar o ir a la derecha */
  fijar?: { filas: number; columnas: number };
  /** listas para elegir en una celda */
  listas?: { rango: string; opciones: string[] }[];
}
const xml = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!)).replace(/\p{Cc}/gu, c => c === '\n' || c === '\t' ? c : '');
export const col = (i: number) => XLSX.utils.encode_col(i);

/** Junta los estilos usados y da a cada uno su número. */
function crearEstilos() {
  const lista = <T>(ini: T[]) => { const l = ini.map(x => JSON.stringify(x)); return { l, n: (x: T) => { const k = JSON.stringify(x), i = l.indexOf(k); return i >= 0 ? i : l.push(k) - 1; } }; };
  const fuentes = lista<string>(['<font><sz val="11"/><color rgb="FF000000"/><name val="Calibri"/></font>']);
  const fondos = lista<string>(['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>']);
  const formatos = lista<string>([]);
  const xfs = lista<string>(['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>']);
  const lee = (l: string[]) => l.map(x => JSON.parse(x) as string);
  return {
    de(e?: Estilo) {
      if (!e) return 0;
      const f = fuentes.n(`<font>${e.negrita ? '<b/>' : ''}<sz val="${e.tam ?? 11}"/><color rgb="FF${e.letra ?? '000000'}"/><name val="${xml(e.fuente ?? 'Calibri')}"/></font>`);
      const g = e.fondo ? fondos.n(`<fill><patternFill patternType="solid"><fgColor rgb="FF${e.fondo}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
      const n = e.formato ? 164 + formatos.n(e.formato) : 0;
      const al = [e.h && `horizontal="${e.h}"`, e.v && `vertical="${e.v}"`, e.ajustar && 'wrapText="1"', e.girar && 'textRotation="90"'].filter(Boolean).join(' ');
      return xfs.n(`<xf numFmtId="${n}" fontId="${f}" fillId="${g}" borderId="${e.borde ? 1 : 0}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"${al ? ` applyAlignment="1"><alignment ${al}/></xf>` : '/>'}`);
    },
    xml() {
      const F = lee(fuentes.l), G = lee(fondos.l), N = lee(formatos.l), X = lee(xfs.l), lado = (l: string) => `<${l} style="thin"><color rgb="FF000000"/></${l}>`;
      return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
        + (N.length ? `<numFmts count="${N.length}">${N.map((x, i) => `<numFmt numFmtId="${164 + i}" formatCode="${xml(x)}"/>`).join('')}</numFmts>` : '')
        + `<fonts count="${F.length}">${F.join('')}</fonts><fills count="${G.length}">${G.join('')}</fills>`
        + `<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border>${['left', 'right', 'top', 'bottom'].map(lado).join('')}<diagonal/></border></borders>`
        + `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${X.length}">${X.join('')}</cellXfs>`
        + `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
    },
  };
}
function xmlHoja(h: HojaExcel, estilo: (e?: Estilo) => number, primera: boolean): string {
  const filas = h.filas.map((f, r) => {
    const cs = f.celdas.map((c, i) => {
      if (!c) return '';
      const ref = col(i) + (r + 1), s = ` s="${estilo(c.e)}"`, fx = c.f ? `<f>${xml(c.f)}</f>` : '';
      if (typeof c.v === 'number') return `<c r="${ref}"${s}>${fx}<v>${c.v}</v></c>`;
      if (c.f) return `<c r="${ref}"${s} t="str">${fx}<v>${xml(String(c.v ?? ''))}</v></c>`;
      return c.v == null || c.v === '' ? `<c r="${ref}"${s}/>` : `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${xml(c.v)}</t></is></c>`;
    }).join('');
    return cs || f.alto ? `<row r="${r + 1}"${f.alto ? ` ht="${f.alto}" customHeight="1"` : ''}>${cs}</row>` : '';
  }).join('');
  const { filas: y = 0, columnas: x = 0 } = h.fijar ?? {}, panel = x && y ? 'bottomRight' : y ? 'bottomLeft' : 'topRight';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>`
    + `<sheetViews><sheetView${primera ? ' tabSelected="1"' : ''} workbookViewId="0">${x || y ? `<pane${x ? ` xSplit="${x}"` : ''}${y ? ` ySplit="${y}"` : ''} topLeftCell="${col(x)}${y + 1}" activePane="${panel}" state="frozen"/>` : ''}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>`
    + `<cols>${h.anchos.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${filas}</sheetData>`
    + (h.listas?.length ? `<dataValidations count="${h.listas.length}">${h.listas.map(l => `<dataValidation type="list" allowBlank="1" sqref="${l.rango}"><formula1>"${xml(l.opciones.join(','))}"</formula1></dataValidation>`).join('')}</dataValidations>` : '')
    + `<pageMargins left="0.3" right="0.3" top="0.4" bottom="0.4" header="0.2" footer="0.2"/><pageSetup orientation="landscape" fitToHeight="0"/></worksheet>`;
}
export function escribirExcel(hojas: HojaExcel[]): Uint8Array {
  const wb = XLSX.utils.book_new();
  for (const h of hojas) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['']]), h.nombre);
  const zip = XLSX.CFB.read(new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer), { type: 'array' });
  const poner = (ruta: string, texto: string) => { const f = XLSX.CFB.find(zip, ruta); if (!f) throw new Error('Falta ' + ruta); f.content = new TextEncoder().encode(texto) as unknown as typeof f.content; f.size = f.content.length; };
  const E = crearEstilos();
  hojas.forEach((h, i) => poner(`/xl/worksheets/sheet${i + 1}.xml`, xmlHoja(h, E.de, i === 0)));
  poner('/xl/styles.xml', E.xml());
  return new Uint8Array(XLSX.CFB.write(zip, { fileType: 'zip', type: 'array', compression: true } as Parameters<typeof XLSX.CFB.write>[1]) as ArrayLike<number>);
}
/** Una tabla sencilla: cabecera roja y columnas al ancho de lo que llevan. */
export function hojaTabla(nombre: string, cab: string[], filas: (string | number)[][]): HojaExcel {
  const e: Estilo = { fondo: 'FF0000', letra: 'FFFFFF', negrita: true, borde: true, v: 'center' };
  return { nombre, anchos: cab.map((c, i) => Math.min(48, Math.max(c.length, ...filas.map(f => String(f[i] ?? '').length)) + 3)), fijar: { filas: 1, columnas: 0 },
    filas: [{ alto: 20, celdas: cab.map(v => ({ v, e })) }, ...filas.map(f => ({ celdas: f.map(v => ({ v, e: { borde: true } })) }))] };
}
