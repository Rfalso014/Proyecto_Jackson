/* Unir por código: los catálogos de accesorios traen el código de cada producto («UNKCAB00152», «GAR152»). En el ERP
   ese código es el del artículo o va dentro de su descripción («CARGADOR 1HORA … - GAR152», «CABLE … CAB250N»). */

/** El código sin lo que cambia de una lista a otra: guiones, ceros delante del número y la letra del color al final.
    «UNKADA0009» y «UNKADA00009» son el mismo; «CAB250N» es el CAB250 negro. null = no parece un código (letras y números). */
export function claveCodigo(codigo: string | null | undefined): string | null {
  const m = String(codigo ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').match(/^([A-Z]{2,10})(\d{3,8})[A-Z]?$/);
  return m ? m[1] + Number(m[2]) : null;
}

/** Los códigos de un artículo del ERP: el suyo y los que diga su descripción. */
export function codigosDeArticulo(codigo: string, descripcion: string): string[] {
  const dentro = String(descripcion).toUpperCase().match(/(?<![A-Z0-9])[A-Z]{2,10}-?\d{3,8}[A-Z]?(?![A-Z0-9])/g) ?? [];
  return [...new Set([claveCodigo(codigo), ...dentro.map(claveCodigo)].filter((x): x is string => !!x))];
}

/** Buscador «código del suplidor → equipo de la lista» (el código propio del artículo manda sobre el de la descripción). */
export function crearBuscadorCodigos(articulos: { codigo: string; descripcion: string; base: string }[]): (codigo: string | null | undefined) => string | null {
  const propio = new Map<string, string>(), dicho = new Map<string, string>();
  for (const a of articulos) {
    const c = claveCodigo(a.codigo);
    if (c && !propio.has(c)) propio.set(c, a.base);
    for (const x of codigosDeArticulo(a.codigo, a.descripcion)) if (!dicho.has(x)) dicho.set(x, a.base);
  }
  return codigo => { const c = claveCodigo(codigo); return c ? propio.get(c) ?? dicho.get(c) ?? null : null; };
}

/** La familia de un código («UNKCAB00152» → «UNK», «GAR152» → «GAR»): dos artículos de la misma con distinto código son distintos. */
export const familiaCodigo = (codigo: string | null | undefined): string | null => claveCodigo(codigo)?.slice(0, 3).replace(/\d+$/, '') ?? null;
