/* Listas de precios de suplidores leídas de una foto (la que mandan por WhatsApp).
   Igual que el programa «Lista de precios»: cada lista tiene suplidor y vigencia; se compara con la anterior del
   mismo suplidor por la «clave» del modelo (sin mayúsculas, tildes ni espacios). */

export interface FilaFoto { marca: string; modelo: string; precio: number | null }
export interface FilaComparada extends FilaFoto { antes: number | null; nuevo: boolean }

/** El modelo para comparar: «A16 128GB / 4» y «a16 128gb/4» son el mismo. */
export const claveFila = (modelo: string) =>
  (modelo || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9+./"]/g, '');

/** Nombre con el que la fila entra en la comparativa: con la marca delante si el modelo no la trae
    («A16 128GB/4GB» bajo SAMSUNG → «SAMSUNG A16 128GB/4GB»). Una cabecera con varias marcas no se pone. */
export function nombreParaComparar(marca: string, modelo: string): string {
  const m = (marca || '').trim(), t = (modelo || '').trim();
  if (!m || /[·/,&|]|\s-\s/.test(m) || m.split(/\s+/).length > 2) return t;
  const primera = m.split(/\s+/)[0].toLowerCase();
  return t.toLowerCase().includes(primera) ? t : `${m} ${t}`;
}

/** Cada fila con su precio en la lista anterior (null si no estaba) y lo que ya no está. */
export function compararConAnterior(filas: FilaFoto[], anteriores: FilaFoto[] | null): { filas: FilaComparada[]; quitados: FilaFoto[] } {
  if (!anteriores) return { filas: filas.map(f => ({ ...f, antes: null, nuevo: false })), quitados: [] };
  const antes = new Map(anteriores.map(f => [claveFila(f.modelo), f]));
  const ahora = new Set(filas.map(f => claveFila(f.modelo)));
  return {
    filas: filas.map(f => { const a = antes.get(claveFila(f.modelo)); return { ...f, antes: a?.precio ?? null, nuevo: !a }; }),
    quitados: anteriores.filter(f => !ahora.has(claveFila(f.modelo))),
  };
}

/** Precio con ITBIS: si la lista viene sin ITBIS se le suma el 18 % para compararla con tu precio del ERP. */
export const conItbis = (precio: number, incluido: boolean) => incluido ? precio : Math.round(precio * 1.18);
