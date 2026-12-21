import { useSyncExternalStore } from 'react';
import type { Modulo } from '@baldera/core/tipos';
import type { UltimasHojas } from './api.ts';

/* «Limpiar»: deja las pantallas en blanco hasta que se importen las hojas nuevas. Solo es visual y solo en esta PC:
   se anota qué carga (y qué lista de precios) estaba en uso al limpiar; mientras siga siendo la misma, no se muestra.
   No se borra nada de la base y el Histórico sigue igual. Al importar hojas nuevas de un módulo, ese módulo vuelve solo. */
export interface Limpieza { cargas: Partial<Record<Modulo, number>>; lista: string | null }
const CLAVE = 'pantalla-limpia', EVENTO = 'pantalla-limpia';
const VACIA: Limpieza = { cargas: {}, lista: null };
let cache: { txt: string | null; v: Limpieza } = { txt: null, v: VACIA };

function leer(): Limpieza {
  const txt = localStorage.getItem(CLAVE);
  if (txt !== cache.txt) { try { cache = { txt, v: txt ? JSON.parse(txt) as Limpieza : VACIA }; } catch { cache = { txt, v: VACIA }; } }
  return cache.v;
}
function avisar() { window.dispatchEvent(new Event(EVENTO)); }
function suscribir(f: () => void) {
  window.addEventListener(EVENTO, f); window.addEventListener('storage', f);
  return () => { window.removeEventListener(EVENTO, f); window.removeEventListener('storage', f); };
}
export const useLimpieza = () => useSyncExternalStore(suscribir, leer);

/** anota lo que está en uso ahora (todos los módulos y la lista de precios) para no mostrarlo */
export function limpiarPantallas(u: UltimasHojas | undefined) {
  if (!u) return;
  const cargas: Partial<Record<Modulo, number>> = {};
  for (const c of u.cargas) cargas[c.modulo] = c.id;
  localStorage.setItem(CLAVE, JSON.stringify({ cargas, lista: u.lista?.creado ?? null } satisfies Limpieza)); avisar();
}
export function mostrarDeNuevo() { localStorage.removeItem(CLAVE); avisar(); }
export const moduloLimpio = (l: Limpieza, modulo: Modulo, cargaId: number | null | undefined) => cargaId != null && l.cargas[modulo] === cargaId;
export const listaLimpia = (l: Limpieza, creado: string | null | undefined) => !!creado && l.lista === creado;
