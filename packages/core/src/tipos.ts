export type Modulo = 'claro' | 'ep' | 'acc';
export const MODULOS: Record<Modulo, string> = { claro: 'Claro', ep: 'Equipos propios', acc: 'Accesorios' };
export type Zona = 'Metro' | 'Norte' | 'Almacén';

export interface Tienda {
  id: number;
  erp: string;            // nombre exacto en el ERP
  alias: string[];        // otros nombres con los que aparece en los reportes
  corto: string;          // nombre para mostrar
  zona: Zona;
  ciudad: string;
  lat: number | null;
  lng: number | null;
  activa: boolean;        // false = cerrada: solo puede donar
  especial: boolean;      // Call Center: no recibe ni dona
  direccion?: string | null;
}

/** [vendidas, existencia] por tienda, en el mismo orden que Analisis.tiendas */
export type VS = [number, number];

export interface Variante {
  codigo: string;
  nombre: string;
  color: string;
  hex: string;
  s: VS[];                // con enlazados: la suma de todos
  /** Accesorios enlazados: cada código con lo suyo, el principal primero. Ausente = no está enlazado. */
  partes?: ParteEnlazada[];
}
export interface ParteEnlazada { codigo: string; nombre: string; color: string; hex: string; s: VS[] }
/** Dos accesorios que son el mismo: `codigo` cuenta como `principal`, que es el que se compra. */
export interface Enlace { codigo: string; principal: string }

export interface Modelo {
  id: string;             // base normalizada (o grupo manual)
  nombre: string;
  variantes: Variante[];
  descontinuado: boolean;
}

export interface Analisis {
  modulo: Modulo;
  cargaId: number | null;
  creado: string | null;
  desde: string | null;
  hasta: string | null;
  dias: number;
  cobertura: number;
  tiendas: Tienda[];
  modelos: Modelo[];
  vendidosSinExistencia: string[];   // códigos
  sustitutos: string[][];            // grupos de modelos (ids) que se compran como uno solo (EP y Accesorios)
  /** accesorios enlazados a mano (solo en Accesorios) */
  enlaces?: Enlace[];
  /** cantidades de traslado cambiadas a mano para esta carga (ids de tienda) */
  traslados?: CantidadTraslado[];
  /** parados de esta carga: desde cuándo no venden (mirando las cargas anteriores) */
  paradosDesde?: ParadoDesde[];
  /** qué se decidió hacer con los parados sin destino en esta carga */
  decisionesParado?: DecisionParado[];
  /** lo aprendido (ver Perfil); null o ausente = no hay nada aprendido o está apagado */
  perfil?: Perfil | null;
}

export interface ParadoDesde { codigo: string; tienda: number; desde: string | null; cargas: number }
/** mover = mandar todo lo parado a "destino" (id de tienda); dejar = no hacer nada y no volver a avisar en esta carga */
export interface DecisionParado { codigo: string; tienda: number; accion: 'mover' | 'dejar'; destino: number | null }

export interface CantidadTraslado { codigo: string; de: number; a: number; cantidad: number }

export interface Ruta { min: number; km: number; real: boolean }
export type FnRuta = (i: number, j: number) => Ruta;   // índices en Analisis.tiendas

export interface Contexto {
  tiendas: Tienda[];
  dias: number;
  cob: number;
  ruta: FnRuta;
  /** modeloId -> miembros de su grupo de sustitutos (incluido él mismo) */
  sust?: Map<string, Modelo[]>;
  /** claveTraslado -> cantidad elegida a mano (reemplaza la sugerida) */
  cantTraslado?: Map<string, number>;
  /** claveParado -> decisión tomada para ese parado */
  decisionesParado?: Map<string, DecisionParado>;
  /** Solo compras (Claro): el sugerido se calcula tienda por tienda, sin suponer que lo que sobra en una tienda se mueve a otra. */
  sinTraslados?: boolean;
  /** lo aprendido de cómo reparte la persona y de las ventas por mes (ya con los interruptores de Ajustes aplicados) */
  perfil?: Perfil;
}

/** Lo aprendido de las distribuciones de la persona y del análisis de ventas. Las claves son ids de tienda.
 *  sesgo: cuánto más (>1) o menos (<1) le da a la tienda que lo que le tocaría por sus ventas.
 *  muestra: de cada 100 artículos que la tienda no vendía ni tenía, en cuántos le mandó 1 (0–1).
 *  temporada: multiplica lo que se espera vender en los próximos días (p. ej. 1.48 en diciembre). */
export interface Perfil {
  sesgo: Record<number, number>;
  muestra: Record<number, number>;
  temporada: number;
  temporadaTxt: string | null;
  /** especialidad de marca: tiendaId -> marca -> índice (1 = como el promedio; 1.8 = vende mucho esa marca) */
  marcas?: Record<number, Record<string, number>>;
  /** marca de cada código de la carga en uso */
  marcaDe?: Record<string, string>;
}

export interface LineaPedido {
  codigo: string;
  cantidad: number;
  origen: string;                       // almacén Claro o suplidor
  reparto: Record<string, number> | null; // tiendaId -> unidades; null = automático
  disponible?: number | null;           // Claro: lo que Claro tenía de lo pedido (null = no se sabe)
  /** Tiendas (ids) donde la persona escribió a mano en «Enviar». Solo esas cuentan para el reparto aprendido. */
  tocadas?: string[] | null;
}

export interface Pedido {
  id: number | null;
  modulo: Modulo;
  estado: 'borrador' | 'enviado' | 'reemplazado' | 'descartado';   // reemplazado: no se envió y se importaron hojas nuevas (se puede recuperar)
  lineas: LineaPedido[];
  /** modelos marcados como revisados en este pedido */
  revisados?: string[];
}
