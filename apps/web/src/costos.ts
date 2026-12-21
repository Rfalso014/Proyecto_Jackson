/* Precio de los equipos de Claro en «Comprar»: el costo (sin ITBIS) de la lista de precios del ERP.
   «Con ITBIS» o «sin ITBIS» se elige en Comprar y se recuerda en esta PC. */
import { useCallback, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ITBIS } from '@baldera/core/pedido-ui';
import type { LineaPedido, Modulo } from '@baldera/core/tipos';
import { api } from './api.ts';

const CLAVE = 'precio-con-itbis';
const avisar = new Set<() => void>();
const leer = () => localStorage.getItem(CLAVE) !== 'no';
export function ponerItbis(si: boolean) { localStorage.setItem(CLAVE, si ? 'si' : 'no'); avisar.forEach(f => f()); }
const suscribir = (f: () => void) => { avisar.add(f); return () => { avisar.delete(f); }; };

export const pesos = (n: number) => 'RD$ ' + Math.round(n).toLocaleString('es-DO');

export function useCostosClaro(modulo: Modulo) {
  const usa = modulo === 'claro';
  const q = useQuery({ queryKey: ['costosClaro'], queryFn: api.costosClaro, enabled: usa, staleTime: 60_000 });
  const itbis = useSyncExternalStore(suscribir, leer);
  const costos = q.data?.costos;
  /** Precio de un código (con o sin ITBIS, según lo elegido), o null si la lista no lo trae. */
  const precio = useCallback((codigo: string) => {
    const c = costos?.[String(codigo).trim()];
    return c ? c.costo * (itbis ? 1 + ITBIS : 1) : null;
  }, [costos, itbis]);
  /** Total de lo que está en el pedido (solo compras) y cuántas líneas no tienen precio. */
  const totalDe = useCallback((lineas: Record<string, Pick<LineaPedido, 'codigo' | 'cantidad'>>) => {
    let total = 0, equipos = 0, sinPrecio = 0;
    for (const l of Object.values(lineas)) {
      if (!(l.cantidad > 0)) continue;
      equipos += l.cantidad;
      const p = precio(l.codigo);
      if (p == null) sinPrecio++; else total += p * l.cantidad;
    }
    return { total, equipos, sinPrecio };
  }, [precio]);
  return { usa, hay: usa && !!costos && Object.keys(costos).length > 0, cargando: usa && q.isLoading, lista: q.data?.lista ?? null, costos, itbis, precio, totalDe };
}
