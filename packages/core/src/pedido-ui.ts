/* Constantes del pedido que también usa la web (sin depender de la librería de Excel). */
export const ALMACENES_CLARO: Record<string, string> = { virella: 'CAD Virella (Santiago)', stodgo: 'CAD Santo Domingo', sanfran: 'CAD San Francisco' };
/** A quién se le compra en cada módulo; si varios tienen precio del modelo, sale puesto el primero de la lista. */
const SUPLIDORES_EP = ['YO SMART', 'BRITO', 'BTS', 'Smartworld', 'CUBITT', 'ALTA SEÑAL'];
const SUPLIDORES_ACC = ['BTS', '1HORA', 'UNYKO', 'OSORIO', 'ALTA SEÑAL'];
export const suplidoresDe = (modulo: string) => modulo === 'acc' ? SUPLIDORES_ACC : SUPLIDORES_EP;
/** Los que usa en su hoja y no salen en la lista: se ofrecen al agregar otro en Equipos propios. */
export const SUGERIDOS_EP = ['YDC TECHNOLOGY', 'LIBAtech', 'Slumg+imp', 'otux one', 'YATSAQ', 'GRUPO MARROS'];
export const origenTexto = (modulo: string, origen: string) => modulo === 'claro' ? (ALMACENES_CLARO[origen] || origen) : origen || 'Sin suplidor';
/** Claro siempre tiene almacén; en los demás no se pone suplidor hasta saber quién tiene precio (suplidorConPrecio). */
export const origenPorDefecto = (modulo: string) => modulo === 'claro' ? 'virella' : '';
/** Para reconocer al mismo suplidor aunque venga escrito distinto (BTS y BTSS son el mismo). */
export const claveSuplidor = (nombre: string) => nombre.toLowerCase().replace(/[^a-z0-9ñ]/g, '').replace(/^btss$/, 'bts');
/** El primero de tu lista de suplidores que tiene precio del modelo; '' si ninguno lo tiene. */
export function suplidorConPrecio(modulo: string, conPrecio: string[]): string {
  const claves = new Set(conPrecio.map(claveSuplidor));
  return suplidoresDe(modulo).find(s => claves.has(claveSuplidor(s))) ?? '';
}

/* ---- Quincena: la mercancía tiene que estar en las tiendas antes del día de cobro (15 y 30; en febrero, el último día). ---- */
export interface Quincena { cobro: Date; llegar: Date; jueves: Date | null; dias: number }
const soloFecha = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const ultimoDia = (a: number, m: number) => new Date(a, m + 1, 0).getDate();
/** Próxima quincena desde «hoy»: el día de cobro, el día antes (cuando ya debe estar en tiendas) y el jueves
 *  anterior a ese día, que es el mejor para enviar (null si ese jueves ya pasó: enviar cuanto antes).
 *  dias = días que faltan hasta «llegar». */
export function proximaQuincena(hoy = new Date()): Quincena {
  const h = soloFecha(hoy);
  for (let k = 0; k < 3; k++) {
    const a = h.getFullYear(), m = h.getMonth() + k;
    for (const dia of [15, Math.min(30, ultimoDia(a, m))]) {
      const cobro = new Date(a, m, dia), llegar = new Date(a, m, dia - 1);
      if (llegar < h) continue;
      const j = new Date(llegar); j.setDate(j.getDate() - ((j.getDay() - 4 + 7) % 7));   // jueves en o antes de «llegar»
      return { cobro, llegar, jueves: j < h ? null : j, dias: Math.round((llegar.getTime() - h.getTime()) / 864e5) };
    }
  }
  throw new Error('sin quincena');   // no pasa: siempre hay una en los próximos 2 meses
}
/** ITBIS que se suma al costo de Claro para mostrarlo «con ITBIS». */
export const ITBIS = 0.18;
