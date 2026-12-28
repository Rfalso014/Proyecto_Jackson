import type { Analisis, CantidadTraslado, DecisionParado, Enlace, LineaPedido, Modulo, Pedido } from '@baldera/core/tipos';
import type { RutaGuardada } from '@baldera/core/calculo';
import type { AvisoLuis, DevolucionClaro, ItemRuta, MoverLuis, RespuestaSugerencias, SugerenciaLuis, TrasladoAceptado, TrasladoLuis, VencimientoLuis, VencimientosLuis } from '@baldera/core/luis';

/** Enlace para Luis: una dirección por cada red de esta PC (la de la oficina primero). */
export interface EnlaceLuis {
  enlaces: { url: string; red: string; principal: boolean }[]; creado: string; pc: string;
  ultimaLectura: { cuando: string; ip: string; traslados: number } | null;
}
/** Estado de la conexión con la web de Luis. La llave nunca llega al navegador. */
export interface EstadoLuis {
  configurada: boolean; conLlave?: boolean; direccion: string; origen?: 'ajustes' | 'env' | null; conectado: boolean; nombre: string | null; permisos: string[]; error: string | null;
  ultimoEnvio: { cuando: string; filas: number; equipos: number; ok: boolean; recibidas: number | null; cambiaron: boolean | null; mensaje: string; automatico?: boolean } | null;
  /** envío automático de la Ruta a Luis (lo hace el servidor) */
  auto?: { activo: boolean; error: string | null; esperando: boolean };
  /** desde otra PC sin llave: lo de Jackson le llega a Luis solo por el Enlace para Luis (su web lo lee) */
  soloEnlace?: boolean;
  enlaceLeido?: { cuando: string; ip: string; traslados: number } | null;
}

async function pedir<T>(url: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(url, { ...init, headers: { 'x-asistente': '1', ...(init.body && !(init.body instanceof FormData) ? { 'content-type': 'application/json' } : {}), ...init.headers } });
  const ct = r.headers.get('content-type') || '';
  const datos = ct.includes('json') ? await r.json() : await r.text();
  if (r.status === 401 && !url.startsWith('/api/login')) window.dispatchEvent(new Event('ac-sesion'));
  if (!r.ok) throw new Error((datos && (datos as { error?: string }).error) || `Error ${r.status}`);
  return datos as T;
}

export type RutaConGeo = RutaGuardada & { geo: [number, number][] | null };
export interface ResumenCarga { articulos: number; deOtroModulo?: number; deAccesorios?: number; revision?: Record<string, boolean> | null; desconocidas: string[]; ignoradasVentas: number; vendidosSinExistencia: string[]; totales: { ventas: number; existencia: number } }

export interface Ajustes { ultimaCarga: number | null; desconocidas: string[]; ignoradas: string[]; manual: { codigo: string; base: string }[]; descontinuados: string[] }
export interface CargaListada { id: number; creado: string; desde: string | null; hasta: string | null; dias: number; nombre_ventas: string; nombre_existencia: string; resumen: ResumenCarga }
export interface PedidoListado { id: number; estado: Pedido['estado']; creado: string; actualizado: string; enviado: string | null; unidades: number; lineas: number }

/** Pedido sin enviar que se vació al importar hojas nuevas. */
export interface PedidoAnterior { id: number; fecha: string; lineas: { codigo: string; cantidad: number }[]; faltan: { codigo: string; nombre: string; cantidad: number }[] }
export interface EnvioHist { id: number; estado: 'borrador' | 'enviado'; fecha: string; lineas: { codigo: string; cantidad: number; reparto: Record<string, number> }[] }
export interface VentasCarga { id: number; creado: string; desde: string | null; hasta: string | null; dias: number; total: number; porTienda: Record<string, number> }
export interface QuiebresCarga { id: number; creado: string; desde: string | null; hasta: string | null; equipos: number; tiendasAfectadas: number; pares: [string, number][] }
export type GrupoPrecio = 'claro' | 'otros';
export interface NumeroWa { id: number; numero: string; nombre: string; fuenteId: number | null; suplidor: string | null }
export interface EstadoWa { estado: 'apagado' | 'iniciando' | 'qr' | 'conectado'; qr: string | null; numero: string | null; nombre: string | null; error: string | null; desde: string | null;
  paso?: 'abriendo' | 'vinculado' | 'cargando' | null; carga?: number | null; conSesion?: boolean; qrHasta?: string | null;
  buscando: boolean; ultimaBusqueda: { cuando: string; nuevas: number; errores: string[] } | null; haySesion: boolean; numeros: NumeroWa[];
  repetidas?: { n: number; cuando: string; numero: string; fecha: string; igualA: 'pendiente' | 'leida'; fechaOriginal: string }[] }
export interface FotoWa { id: number; numero: string; quien: string; fuenteId: number | null; suplidor: string | null; fecha: string; texto: string; estado: 'nueva' | 'leida' | 'descartada'; listaId: number | null; yaLeida: string | null; pdf: boolean }
export interface FuentePrecio { id: number; nombre: string; url: string; grupo: GrupoPrecio; activo: boolean; estado: 'ok' | 'vacia' | 'js' | 'pdf' | 'foto' | 'login' | 'error' | null; detalle: string | null; leida: string | null; tipo: 'enlace' | 'foto'; vigencia?: string | null; listaId?: number | null }
export interface ItemPrecio { id: number; fuente: number; nombre: string; precio: number; anterior: number | null; visto: string; modulo: string | null; modeloId: string | null; vinculo: 'pendiente' | 'confirmado' | 'ignorado'; codigo: string | null }
export interface ArticuloErp { codigo: string; descripcion: string; base: string; importe: number; marca: string; tipo: string; red: string; costo: number | null; /** su nombre en la lista, si está enlazado a otro accesorio */ enlazado?: string }
export interface FilaLeida { marca: string; modelo: string; precio: number | null; dudoso: boolean; motivo: string; columna: number; caja: [number, number, number, number]; codigo?: string; nota?: string; agotado?: boolean; pagina?: number }
export interface LecturaFoto { token: string; proveedor: string; vigencia: string; filas: FilaLeida[]; ancho: number; alto: number; segundos: number; paginas?: { ancho: number; alto: number }[] }
export interface ResumenListaFoto { id: number; vigencia: string | null; creado: string; filas: number; precios: number }
export interface ListaFoto { id: number; fuenteId: number; suplidor: string; vigencia: string | null; itbis: boolean; creado: string; conFoto: boolean; esPdf: boolean; enUso: boolean;
  anterior: { id: number; vigencia: string | null } | null; filas: { marca: string; modelo: string; nombre: string; precio: number | null; antes: number | null; nuevo: boolean; revisada: boolean; duda: string | null; codigo: string | null; nota: string | null; agotado: boolean; pagina: number | null }[];
  quitados: { marca: string; modelo: string; precio: number | null; codigo?: string | null }[]; listas: ResumenListaFoto[] }
export interface ResultadoBusqueda { via: 'foto' | 'enlace'; fuente: string; fuenteId: number; listaId: number | null; fecha: string | null; modelo: string; precio: number | null; enUso: boolean; codigo: string | null; agotado: boolean }
export interface MemoriaPrecio { huella: string; modeloId: string | null; vinculo: 'confirmado' | 'ignorado'; ejemplo: string; creado: string }
export interface RegistroPrecio { id: number; fuenteId: number | null; fuente: string; nombre: string; codigo: string | null; precio: number; anterior: number | null; visto: string }
export interface LineaRegistro { codigo: string; nombre: string | null; cantidad: number; origen: string; reparto: Record<string, number> | null; precios: { erp: number | null; suplidores: { fuente: string; precio: number }[] } | null }
export interface EventoRegistro { id: number; creado: string; tipo: string; modulo: Modulo | null; usuario: string | null; detalle: Record<string, any> | null }
export interface Registro { eventos: EventoRegistro[]; pedidos: Record<string, { enviado: string | null; lineas: LineaRegistro[] }>; tiendas: Record<string, string> }
/** «contra»: los suplidores se comparan con tu precio (importe) o, en Accesorios, con tu costo (sin ITBIS en la lista: se le suma). */
export interface Precios { grupo: GrupoPrecio; modulo: Modulo; contra: 'costo' | 'precio'; fuentes: FuentePrecio[]; items: ItemPrecio[]; lista: { nombre: string; creado: string } | null; erp: ArticuloErp[]; memoria: MemoriaPrecio[] }

export type TipoBot = 'ventas' | 'existencia' | 'precios';
export interface ReporteBot { id: number; nombre: string; tipo: TipoBot | null; modulo: Modulo | null; url: string; activo: boolean; creado: string | null; modificado: string | null; navegador: string | null; periodo_rel?: { meses?: number; dias?: number; hasta?: 'ayer' | 'hoy' } | null; reconocido?: boolean;
  pasos: { tipo: string; texto: string; desactivado: boolean }[]; descarga: boolean; periodo: { desde: string | null; hasta: string | null } | null }
export interface DescargaBot { id: string; reporte_id: number; reporte: string; tipo: string | null; modulo: string | null; inicio: string; fin?: string; estado: 'en_curso' | 'ok' | 'error' | 'cancelada'; archivos: string[]; mensaje: string; navegador?: string }
export interface NavegadorBot { id: string; nombre: string; ruta: string; version: string | null; compatible: boolean; motivo: string | null; predeterminado: boolean }
export interface PruebaNavegador { navegador: string; ok: boolean; version: string | null; segundos: number; error: string | null }
export interface EstadoBot { disponible: boolean; motivo?: string; navegador?: string; navegadores?: NavegadorBot[]; recomendado?: string; lento?: boolean; ver_navegador?: boolean; carpeta_entrada?: string; reportes: ReporteBot[]; ocupado?: boolean; descargas: DescargaBot[] }
export interface ProgresoBot { modo?: 'grabando' | 'descargando'; abierto?: boolean; cargado?: boolean; descarga?: { archivo: string; tipo: TipoBot | null; texto: string; problema: string | null } | null; reporte?: string; reporte_id?: number; navegador?: string; inicio?: string; paso?: number; total?: number; texto?: string; cola?: string[]; lineas?: string[];
  pasos?: { tipo: string; texto: string }[]; resultado?: string; mensaje?: string; fin?: string; ocupado: boolean; pausado: boolean;
  acceso?: { sitio: string; mensaje?: string; campos: { nombre?: string; etiqueta?: string; tipo?: string; valor?: string; clave?: string }[] } }
export interface HechoEntrada { archivo: string; fecha: string; estado: 'ok' | 'error' | 'esperando'; mensaje: string; tipo?: string | null; modulo?: string | null; origen?: string }
export interface CargaEnEspera { id: number; modulo: Modulo; creado: string; desde: string | null; hasta: string | null; dias: number; origen: string | null;
  articulos: number; vendidas: number; existencia: number; actual: { desde: string | null; hasta: string | null; creado: string } | null }
export interface HojaReporte { hoja: string; tipo: 'ventas' | 'existencia' | 'precios' | null; desde: string | null; hasta: string | null; filas: number }
export interface Nuevos { cargas: CargaEnEspera[]; lista: { id: number; nombre: string; creado: string; resumen: { ep: number; claro: number; acc: number } } | null }
export interface UltimasHojas { cargas: { id: number; modulo: Modulo; creado: string; desde: string | null; hasta: string | null; dias: number; nombre_ventas: string; nombre_existencia: string; origen: string | null }[]; lista: { nombre: string; creado: string; resumen?: { ep?: number; claro?: number; acc?: number; costoClaro?: number; costoAcc?: number } | null } | null }
export interface CostosClaro { lista: { nombre: string; creado: string } | null; costos: Record<string, { costo: number; fecha: string | null }> }
export interface HojaReconocida { hoja: string; tipo: 'ventas' | 'existencia' | 'precios' | null; desde: string | null; hasta: string | null; filas: number }
export interface EstadoEntrada { ruta: string; carpetaProcesados: string; carpetaErrores: string; revision: string | null; esperando: string[];
  pendientes: { archivo: string; tipo: string; modulo: string; desde?: string | null; hasta?: string | null; recibido?: string; origen?: string }[]; ultimos: HechoEntrada[]; errores: string[] }

export interface UsuarioApp { id: number; usuario: string; nombre: string; rol: 'comprador' | 'almacen'; activo: boolean; pendiente: boolean; creado: string }
export interface Sesion { requiereLogin: boolean; usuario: { id: number; usuario: string; nombre: string; rol: 'comprador' | 'almacen' } | null }
export interface Respaldos { base: 'postgres' | 'pglite'; respaldos: { archivo: string; fecha: string; bytes: number }[] }

export interface ConfigReparto { sesgo: boolean; muestras: boolean; temporada: boolean }
export interface TiendaAprendida { sesgo: number; muestra: number; recibe: number; tocaba: number; sinVenta: number; muestras: number }
export interface Habitos { config: ConfigReparto; fuentes: { fuente: 'excel' | 'app'; n: number; desde: string; hasta: string }[]; tiendas: Record<string, TiendaAprendida>;
  ventas: { mes: string; unidades: number; dias: number }[]; indices: Record<string, number>; temporada: { factor: number; txt: string | null }; carga: { desde: string | null; hasta: string | null } | null;
  /** tiendaId -> marca -> índice (1 = como el promedio) */
  marcas: Record<string, Record<string, number>> }
export type ResultadoVentas = Record<Modulo, { meses: number; unidades: number }> & { tiendasDesconocidas: string[] }
export interface ResultadoDistribuciones { archivos: number; distribuciones: number; articulos: Record<string, number>; saltados: string[]; sinHoja: string[]; errores: string[]; desconocidas: string[]; desde: string | null; hasta: string | null; segundos: number }

export const api = {
  habitos: (m: Modulo, cob: number) => pedir<Habitos>(`/api/habitos?modulo=${m}&cob=${cob}`),
  configReparto: (m: Modulo, c: Partial<ConfigReparto>) => pedir<ConfigReparto>('/api/habitos/config', { method: 'PUT', body: JSON.stringify({ modulo: m, ...c }) }),
  leerDistribuciones: (ruta: string) => pedir<ResultadoDistribuciones>('/api/habitos/distribuciones', { method: 'POST', body: JSON.stringify({ ruta }) }),
  subirVentasDetalle: (fd: FormData) => pedir<ResultadoVentas>('/api/habitos/ventas', { method: 'POST', body: fd }),
  olvidarReparto: (m: Modulo, que: 'excel' | 'app' | 'ventas') => pedir('/api/habitos/olvidar', { method: 'POST', body: JSON.stringify({ modulo: m, que }) }),
  sesion: () => pedir<Sesion>('/api/sesion'),
  login: (usuario: string, clave: string) => pedir('/api/login', { method: 'POST', body: JSON.stringify({ usuario, clave }) }),
  logout: () => pedir('/api/logout', { method: 'POST', body: '{}' }),
  primerUsuario: (x: { usuario: string; nombre: string; clave: string }) => pedir('/api/primer-usuario', { method: 'POST', body: JSON.stringify(x) }),
  crearCuenta: (x: { usuario: string; nombre: string; clave: string }) => pedir<{ ok: true; mensaje: string }>('/api/crear-cuenta', { method: 'POST', body: JSON.stringify(x) }),
  rechazarUsuario: (id: number) => pedir('/api/usuarios/' + id, { method: 'DELETE' }),
  miClave: (actual: string, nueva: string) => pedir('/api/mi-clave', { method: 'POST', body: JSON.stringify({ actual, nueva }) }),
  usuarios: () => pedir<UsuarioApp[]>('/api/usuarios'),
  crearUsuario: (x: { usuario: string; nombre: string; rol: UsuarioApp['rol']; clave: string }) => pedir<{ id: number }>('/api/usuarios', { method: 'POST', body: JSON.stringify(x) }),
  cambiarUsuario: (id: number, x: Partial<{ nombre: string; rol: UsuarioApp['rol']; activo: boolean; clave: string }>) => pedir('/api/usuarios/' + id, { method: 'PUT', body: JSON.stringify(x) }),
  respaldos: () => pedir<Respaldos>('/api/respaldos'),
  respaldar: () => pedir<{ archivo: string; bytes: number }>('/api/respaldos', { method: 'POST', body: '{}' }),
  analisis: (m: Modulo, cob: number, carga?: number | null) => pedir<Analisis>(`/api/analisis?modulo=${m}&cob=${cob}${carga ? `&carga=${carga}` : ''}`),
  cargas: (m: Modulo) => pedir<CargaListada[]>(`/api/cargas?modulo=${m}`),
  rutaExcel: async (modulo: Modulo, titulo: string, encabezado: string[], filas: (string | number)[][]) => {
    const r = await fetch('/api/traslados/ruta/excel', { method: 'POST', headers: { 'x-asistente': '1', 'content-type': 'application/json' }, body: JSON.stringify({ modulo, titulo, encabezado, filas }) });
    if (!r.ok) throw new Error(`Error ${r.status}`);
    return r.blob();
  },
  trasladosExcelUrl: (m: Modulo, cob: number, solo: boolean, maxMin: number | null) => `/api/traslados/excel?modulo=${m}&cob=${cob}&solo=${solo ? 1 : 0}${maxMin ? `&maxMin=${maxMin}` : ''}`,
  /** Excel solo con lo aceptado (lo que va a Luis) */
  aceptadosExcelUrl: (m: Modulo, cob: number) => `/api/traslados/excel?modulo=${m}&cob=${cob}&aceptados=1`,
  aceptados: () => pedir<TrasladoAceptado[]>('/api/traslados/aceptados'),
  /** La Ruta: todo lo que se lleva de los tres módulos (lo mismo que va a Luis) */
  ruta: (cob: number) => pedir<ItemRuta[]>(`/api/ruta?cob=${cob}`),
  /** Devolver a Claro: equipos por vencer (uno por IMEI) que van a una oficina central de Claro */
  devoluciones: () => pedir<DevolucionClaro[]>('/api/devoluciones'),
  devolver: (x: { imei: string; codigo: string; modelo: string; de: number; a: number; quedan: number | null }) =>
    pedir<DevolucionClaro[]>('/api/devoluciones', { method: 'PUT', body: JSON.stringify(x) }),
  quitarDevolucion: (imei: string) => pedir<DevolucionClaro[]>(`/api/devoluciones/${encodeURIComponent(imei)}`, { method: 'DELETE' }),
  /** cantidad null o 0 = quitarlo */
  aceptar: (x: { modulo: Modulo; codigo: string; de: number; a: number; cantidad: number | null; modelo?: string; motivo?: string }) =>
    pedir<TrasladoAceptado[]>('/api/traslados/aceptado', { method: 'PUT', body: JSON.stringify(x) }),
  /** «Aceptar todos» */
  aceptarVarios: (modulo: Modulo, items: { codigo: string; de: number; a: number; cantidad: number; modelo?: string; motivo?: string }[]) =>
    pedir<TrasladoAceptado[]>('/api/traslados/aceptados', { method: 'PUT', body: JSON.stringify({ modulo, items }) }),
  rutas: () => pedir<RutaConGeo[]>('/api/rutas'),
  partesBorrables: () => pedir<Record<string, string>>('/api/datos/partes'),
  borrarDatos: (b: { partes: string[]; bot: boolean; confirmar: string }) => pedir<{ respaldo: string; partes: string[]; bot: { reportes: number } | null }>('/api/datos/borrar', { method: 'POST', body: JSON.stringify(b) }),
  renovarPrecios: (m: Modulo, fotos: boolean) => pedir<{ id: number; estado: string; detalle: string; productos: number }[]>('/api/precios/renovar', { method: 'POST', body: JSON.stringify({ modulo: m, fotos }) }),
  papelera: (m: Modulo) => pedir<{ id: number; nombre: string; detalle: string | null; borrado: string; vence: string }[]>(`/api/precios/papelera?modulo=${m}`),
  restaurar: (id: number) => pedir<{ nombre: string }>(`/api/precios/papelera/${id}/restaurar`, { method: 'POST', body: '{}' }),
  revisarPrecios: (m: Modulo) => pedir<{ id: number; estado: string; detalle: string; productos: number; cambios: { nuevos: number; subieron: number; bajaron: number } }[]>('/api/precios/revisar', { method: 'POST', body: JSON.stringify({ modulo: m }) }),
  pedido: (m: Modulo) => pedir<Pedido>(`/api/pedidos/actual?modulo=${m}`),
  pedidoAnterior: (m: Modulo) => pedir<{ pedido: PedidoAnterior | null }>(`/api/pedidos/anterior?modulo=${m}`),
  recuperarPedido: (m: Modulo, id: number) => pedir<Pedido>(`/api/pedidos/${id}/recuperar?modulo=${m}`, { method: 'POST', body: '{}' }),
  descartarPedido: (m: Modulo, id: number) => pedir<{ ok: boolean }>(`/api/pedidos/${id}/descartar?modulo=${m}`, { method: 'POST', body: '{}' }),
  guardarPedido: (m: Modulo, lineas: LineaPedido[], id: number) => pedir<Pedido>('/api/pedidos/actual', { method: 'PUT', body: JSON.stringify({ modulo: m, lineas, id }) }),
  correo: (m: Modulo, id: number, cob: number) => pedir<{ asunto: string; cuerpo: string }>(`/api/pedidos/${id}/correo?modulo=${m}&cob=${cob}`, { method: 'POST', body: '{}' }),
  enviado: (m: Modulo, id: number, cob = 15, precios: Record<string, { fuente: string; precio: number }[]> = {}) => pedir<Pedido>(`/api/pedidos/${id}/enviado?modulo=${m}&cob=${cob}`, { method: 'POST', body: JSON.stringify({ precios }) }),
  registro: (limite = 400) => pedir<Registro>(`/api/registro?limite=${limite}`),
  envios: (m: Modulo, cob: number) => pedir<EnvioHist[]>(`/api/historico/envios?modulo=${m}&cob=${cob}`),
  ventasHist: (m: Modulo) => pedir<VentasCarga[]>(`/api/historico/ventas?modulo=${m}`),
  excelUrl: (m: Modulo, id: number, cob: number) => `/api/pedidos/${id}/excel?modulo=${m}&cob=${cob}`,
  tiendaActiva: (id: number, activa: boolean) => pedir(`/api/tiendas/${id}`, { method: 'PUT', body: JSON.stringify({ activa }) }),
  ajustes: (m: Modulo) => pedir<Ajustes>(`/api/ajustes?modulo=${m}`),
  columna: (nombre: string, destino: { tiendaId: number } | 'ignorar' | 'quitar') => pedir('/api/columnas', { method: 'PUT', body: JSON.stringify(typeof destino === 'string' ? { nombre, accion: destino } : { nombre, tiendaId: destino.tiendaId }) }),
  reprocesar: (id: number) => pedir<{ id: number; resumen: ResumenCarga }>(`/api/cargas/${id}/reprocesar`, { method: 'POST', body: '{}' }),
  sustitutos: (m: Modulo, cambio: { a: string; b: string } | { quitar: string }) => pedir<string[][]>('/api/sustitutos', { method: 'PUT', body: JSON.stringify({ modulo: m, ...cambio }) }),
  /** accesorios que son el mismo con otro código */
  enlazar: (codigos: string[], principal: string) => pedir<Enlace[]>('/api/enlaces', { method: 'PUT', body: JSON.stringify({ codigos, principal }) }),
  desenlazar: (codigo: string) => pedir<Enlace[]>('/api/enlaces', { method: 'PUT', body: JSON.stringify({ quitar: codigo }) }),
  grupo: (m: Modulo, codigo: string, base: string | null) => pedir('/api/grupos', { method: 'PUT', body: JSON.stringify({ modulo: m, codigo, base }) }),
  cantidadTraslado: (m: Modulo, cargaId: number, c: { codigo: string; de: number; a: number; cantidad: number | null }) => pedir<CantidadTraslado[]>('/api/traslados/cantidad', { method: 'PUT', body: JSON.stringify({ modulo: m, cargaId, ...c }) }),
  revisado: (m: Modulo, modeloId: string, valor: boolean) => pedir<string[]>('/api/pedidos/actual/revisado', { method: 'PUT', body: JSON.stringify({ modulo: m, modeloId, valor }) }),
  decisionParado: (m: Modulo, cargaId: number, d: { codigo: string; tienda: number; accion: 'mover' | 'dejar' | null; destino: number | null }) => pedir<DecisionParado[]>('/api/parados/decision', { method: 'PUT', body: JSON.stringify({ modulo: m, cargaId, ...d }) }),
  quiebres: (m: Modulo) => pedir<QuiebresCarga[]>(`/api/historico/quiebres?modulo=${m}`),
  precios: (m: Modulo) => pedir<Precios>(`/api/precios?modulo=${m}`),
  registroPrecios: (m: Modulo) => pedir<RegistroPrecio[]>(`/api/precios/registro?modulo=${m}`),
  botEstado: () => pedir<EstadoBot>('/api/bot/estado'),
  botProgreso: () => pedir<ProgresoBot>('/api/bot/progreso'),
  probarNavegador: (navegador: string) => pedir<PruebaNavegador>('/api/bot/probar', { method: 'POST', body: JSON.stringify({ navegador }) }),
  bot: (accion: 'grabar' | 'terminar' | 'ejecutar' | 'pausar' | 'continuar' | 'cancelar' | 'acceso' | 'config', cuerpo: object = {}) => pedir<unknown>(`/api/bot/${accion}`, { method: 'POST', body: JSON.stringify(cuerpo) }),
  botEditar: (id: number, cuerpo: object) => pedir<ReporteBot & { recuperado?: string | null; corregidas?: number }>(`/api/bot/reportes/${id}`, { method: 'PUT', body: JSON.stringify(cuerpo) }),
  botBorrar: (id: number) => pedir(`/api/bot/reportes/${id}`, { method: 'DELETE' }),
  entrada: () => pedir<EstadoEntrada>('/api/entrada'),
  revisarEntrada: () => pedir<EstadoEntrada>('/api/entrada/revisar', { method: 'POST', body: '{}' }),
  carpetas: (ruta?: string) => pedir<{ ruta: string; padre: string | null; carpetas: string[]; unidades: string[]; inicio: string }>(`/api/sistema/carpetas${ruta ? '?ruta=' + encodeURIComponent(ruta) : ''}`),
  elegirCarpetaWindows: (inicial: string, titulo?: string) => pedir<{ ruta: string | null }>('/api/sistema/elegir-carpeta', { method: 'POST', body: JSON.stringify({ inicial, titulo }) }),
  cambiarCarpetaEntrada: (ruta: string | null) => pedir<EstadoEntrada>('/api/entrada/carpeta', { method: 'POST', body: JSON.stringify({ ruta }) }),
  ultimasHojas: () => pedir<UltimasHojas>('/api/ultimas-hojas'),
  /** costo (sin ITBIS) de cada equipo de Claro, de la última lista de precios del ERP */
  costosClaro: () => pedir<CostosClaro>('/api/precios/costos-claro'),
  /** qué trae cada hoja de un Excel (no carga nada) */
  reconocerHojas: (fd: FormData) => pedir<{ campo: string; archivo: string; hojas: HojaReconocida[] }[]>('/api/reportes/identificar', { method: 'POST', body: fd }),
  /** Importar a mano: si en 2 minutos no termina, se corta y se dice (antes se quedaba esperando para siempre). */
  subirEntrada: (fd: FormData) => pedir<EstadoEntrada>('/api/entrada/subir', { method: 'POST', body: fd, signal: AbortSignal.timeout(120_000) })
    .catch(e => { throw (e as Error).name === 'TimeoutError' ? new Error('La importación no terminó en 2 minutos. Vuelve a elegir los archivos e importa de nuevo.') : e; }),
  nuevos: () => pedir<Nuevos>('/api/nuevos'),
  colocarNuevos: (b: { cargas?: number[]; lista?: number | null } = {}) => pedir<{ modulos: Modulo[]; precios: { ep: number; claro: number; acc: number } | null }>('/api/nuevos/colocar', { method: 'POST', body: JSON.stringify(b) }),
  descartarNuevo: (b: { carga?: number; lista?: number }) => pedir('/api/nuevos/descartar', { method: 'POST', body: JSON.stringify(b) }),
  /** Igual que subirListaErp, pero dice cuánto se ha subido (para la pantalla de carga). */
  subirListaErpConAvance: (fd: FormData, avance: (porc: number) => void, subido: () => void) => new Promise<{ filas: number; sinPrecio: number; ep: number; claro: number; acc: number }>((ok, mal) => {
    const x = new XMLHttpRequest();
    x.open('POST', '/api/precios/erp');
    x.setRequestHeader('x-asistente', '1');
    x.upload.onprogress = e => { if (e.lengthComputable) avance(e.loaded / e.total * 100); };
    x.upload.onload = () => subido();
    x.onload = () => {
      let d: { error?: string } | null = null;
      try { d = JSON.parse(x.responseText); } catch { /* no es JSON */ }
      if (x.status === 401) window.dispatchEvent(new Event('ac-sesion'));
      if (x.status >= 200 && x.status < 300) ok(d as never); else mal(new Error(d?.error || `Error ${x.status}`));
    };
    x.onerror = () => mal(new Error('No se pudo conectar con la app. Revisa que el servidor esté encendido.'));
    x.send(fd);
  }),
  subirListaErp: (fd: FormData) => pedir<{ filas: number; sinPrecio: number; ep: number; claro: number; acc: number; costoClaro?: number; costoAcc?: number }>('/api/precios/erp', { method: 'POST', body: fd }),
  leerFoto: (fd: FormData) => pedir<LecturaFoto>('/api/precios/foto/leer', { method: 'POST', body: fd }),
  guardarListaFoto: (b: { token?: string; fuenteId?: number | null; nombre?: string; vigencia?: string | null; itbis: boolean; filas: { marca: string; modelo: string; precio: number | null; revisada: boolean; duda: string | null; codigo?: string | null; nota?: string | null; agotado?: boolean; pagina?: number | null }[] }) =>
    pedir<{ id: number }>('/api/precios/listas', { method: 'POST', body: JSON.stringify(b) }),
  listaFoto: (id: number) => pedir<ListaFoto>(`/api/precios/listas/${id}`),
  whatsapp: () => pedir<EstadoWa>('/api/whatsapp'),
  whatsappConectar: () => pedir<EstadoWa>('/api/whatsapp/conectar', { method: 'POST', body: '{}' }),
  whatsappDesconectar: () => pedir<EstadoWa>('/api/whatsapp/desconectar', { method: 'POST', body: '{}' }),
  whatsappAgregarNumero: (b: { numero: string; nombre: string; fuenteId: number | null; suplidorNuevo?: string }) => pedir<{ id: number }>('/api/whatsapp/numeros', { method: 'POST', body: JSON.stringify(b) }),
  whatsappQuitarNumero: (id: number) => pedir(`/api/whatsapp/numeros/${id}`, { method: 'DELETE' }),
  whatsappBuscar: (dias: number) => pedir<{ nuevas: number; repetidas: number; revisados: number; numeros: number; dias: number; errores: string[] }>('/api/whatsapp/buscar', { method: 'POST', body: JSON.stringify({ dias }) }),
  whatsappFotos: () => pedir<FotoWa[]>('/api/whatsapp/fotos'),
  whatsappDescartar: (id: number) => pedir(`/api/whatsapp/fotos/${id}/descartar`, { method: 'POST', body: '{}' }),
  whatsappLeida: (id: number, listaId: number) => pedir(`/api/whatsapp/fotos/${id}/leida`, { method: 'POST', body: JSON.stringify({ listaId }) }),
  borrarListaFoto: (id: number) => pedir(`/api/precios/listas/${id}`, { method: 'DELETE' }),
  buscarPrecios: (q: string, m: Modulo) => pedir<ResultadoBusqueda[]>(`/api/precios/buscar?q=${encodeURIComponent(q)}&modulo=${m}`),
  crearFuente: (f: { nombre: string; url: string; grupo: GrupoPrecio }) => pedir<FuentePrecio>('/api/precios/fuentes', { method: 'POST', body: JSON.stringify(f) }),
  cambiarFuente: (id: number, f: Partial<Pick<FuentePrecio, 'nombre' | 'url' | 'grupo' | 'activo'>>) => pedir(`/api/precios/fuentes/${id}`, { method: 'PUT', body: JSON.stringify(f) }),
  borrarFuente: (id: number) => pedir(`/api/precios/fuentes/${id}`, { method: 'DELETE' }),
  leerFuente: (id: number) => pedir<{ id: number; estado: string; detalle: string; productos: number }>(`/api/precios/fuentes/${id}/actualizar`, { method: 'POST', body: '{}' }),
  olvidarPrecio: (m: Modulo, huella: string) => pedir('/api/precios/memoria/olvidar', { method: 'POST', body: JSON.stringify({ modulo: m, huella }) }),
  aceptarPrecios: (m: Modulo, items: { id: number; modeloId: string }[]) => pedir<{ ok: boolean; n: number }>('/api/precios/items', { method: 'PUT', body: JSON.stringify({ modulo: m, items }) }),
  vincularPrecio: (id: number, m: Modulo, b: { modeloId?: string | null; vinculo: 'pendiente' | 'confirmado' | 'ignorado' }) => pedir(`/api/precios/items/${id}`, { method: 'PUT', body: JSON.stringify({ modulo: m, ...b }) }),
  descontinuar: (m: Modulo, codigo: string, valor: boolean) => pedir('/api/descontinuados', { method: 'PUT', body: JSON.stringify({ modulo: m, codigo, valor }) }),

  /* ---- web de Luis (pasa por nuestro servidor) ---- */
  luisEstado: () => pedir<EstadoLuis>('/api/luis/estado'),
  /** Enlace para Luis: la dirección de esta PC que Luis pega en su web para leer la Ruta */
  luisEnlace: () => pedir<EnlaceLuis>('/api/luis/enlace'),
  /** Conexión con Luis desde Ajustes: solo la dirección de su API */
  luisConexion: (x: { url: string }) => pedir<{ ok: boolean }>('/api/luis/conexion', { method: 'PUT', body: JSON.stringify(x) }),
  luisConexionQuitar: () => pedir<{ ok: boolean }>('/api/luis/conexion', { method: 'DELETE', body: JSON.stringify({}) }),
  luisEnlaceNuevo: () => pedir<EnlaceLuis>('/api/luis/enlace/nuevo', { method: 'POST', body: JSON.stringify({}) }),
  luisEnviarSugerencias: (sugerencias: SugerenciaLuis[]) => pedir<RespuestaSugerencias>('/api/luis/sugerencias', { method: 'PUT', body: JSON.stringify({ sugerencias }) }),
  /** Envía a Luis todo lo aceptado (todos los módulos). Reemplaza lo que se le envió antes. */
  luisEnviarAceptados: (cob: number) => pedir<RespuestaSugerencias>('/api/luis/enviar-aceptados', { method: 'POST', body: JSON.stringify({ cob }) }),
  luisMover: () => pedir<MoverLuis>('/api/luis/mover'),
  luisTraslados: (estado: 'pendiente' | 'hecho' | 'cancelado' | 'todos') => pedir<TrasladoLuis[] | { traslados: TrasladoLuis[] }>(`/api/luis/traslados?estado=${estado}`),
  luisNuevoTraslado: (b: { imei: string; desde: string; hacia: string; nota?: string; id_envio: string }) => pedir<TrasladoLuis & { repetido?: boolean }>('/api/luis/traslados', { method: 'POST', body: JSON.stringify(b) }),
  luisCambiarTraslado: (id: number | string, b: { desde?: string; hacia?: string; nota?: string }) => pedir<TrasladoLuis>(`/api/luis/traslados/${id}`, { method: 'PATCH', body: JSON.stringify(b) }),
  luisEstadoTraslado: (id: number | string, estado: 'pendiente' | 'hecho' | 'cancelado') => pedir<TrasladoLuis>(`/api/luis/traslados/${id}/estado`, { method: 'PUT', body: JSON.stringify({ estado }) }),
  luisHecho: (id: number | string, hecho = true) => pedir<TrasladoLuis>('/api/luis/traslados/hecho', { method: 'PUT', body: JSON.stringify({ id, ...(hecho ? {} : { hecho: false }) }) }),
  luisVencimientos: () => pedir<VencimientoLuis[] | VencimientosLuis>('/api/luis/vencimientos'),
  luisAvisos: (despuesDe: number) => pedir<{ avisos: AvisoLuis[]; ultimo: number }>(`/api/luis/avisos?despues_de=${despuesDe}`),
};
