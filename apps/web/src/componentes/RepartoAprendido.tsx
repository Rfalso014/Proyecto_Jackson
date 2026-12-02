/* Ajustes → «Reparto aprendido»: de dónde aprende la app a repartir como la persona, qué aprendió y los interruptores. */
import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { MODULOS } from '@baldera/core/tipos';
import { api, type ConfigReparto, type ResultadoDistribuciones } from '../api.ts';
import { useEstado } from '../estado.ts';
import { Ico } from './ui.tsx';

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const fecha = (s: string | null | undefined) => s ? new Date(s + 'T12:00:00').toLocaleDateString('es-DO', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
const pct = (x: number) => `${x >= 1 ? '+' : '−'}${Math.round(Math.abs(x - 1) * 100)} %`;

export function RepartoAprendido({ Seccion }: { Seccion: (p: { titulo: string; sub?: string; children: React.ReactNode; accion?: React.ReactNode }) => React.ReactElement }) {
  const { modulo, an, aviso } = useEstado();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['habitos', modulo, an.cobertura], queryFn: () => api.habitos(modulo, an.cobertura) });
  const [ruta, setRuta] = useState('');
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [leido, setLeido] = useState<ResultadoDistribuciones | null>(null);
  const [desconocidas, setDesconocidas] = useState<string[]>([]);
  const archivo = useRef<HTMLInputElement>(null);
  const refrescar = () => Promise.all([qc.invalidateQueries({ queryKey: ['habitos'] }), qc.invalidateQueries({ queryKey: ['analisis'] })]);
  const hacer = async (que: string, f: () => Promise<unknown>, ok?: string) => {
    setOcupado(que);
    try { await f(); await refrescar(); if (ok) aviso(ok, 'success'); } catch (e) { aviso((e as Error).message, 'error'); } finally { setOcupado(null); }
  };
  const leer = (r: string) => hacer('leer', async () => {
    const x = await api.leerDistribuciones(r); setLeido(x);
    aviso(`${x.distribuciones} distribuciones leídas (${fecha(x.desde)} – ${fecha(x.hasta)}) en ${x.segundos} s`, 'success');
  });
  const elegir = () => hacer('elegir', async () => {
    try { const r = await api.elegirCarpetaWindows(ruta, 'Elige la carpeta con tus Excel de distribución'); if (r.ruta) { setRuta(r.ruta); await leer(r.ruta); } }
    catch (e) { if (/solo se abre en la PC/.test((e as Error).message)) aviso('El selector de Windows solo se abre en la PC de la app. Escribe la ruta de la carpeta o del .zip.', 'warning'); else throw e; }
  });
  const subirVentas = (f: File | undefined) => { if (!f) return; const fd = new FormData(); fd.append('archivo', f);
    hacer('ventas', async () => {
      const r = await api.subirVentasDetalle(fd); setDesconocidas(r.tiendasDesconocidas ?? []);
      aviso('Ventas guardadas: la temporada y las marcas de cada tienda ya se tienen en cuenta', 'success');
    }); };
  const olvidar = (que: 'excel' | 'app' | 'ventas', txt: string) => { if (confirm(`¿Olvidar ${txt} de ${MODULOS[modulo]}? Se puede volver a leer después.`)) hacer('olvidar', () => api.olvidarReparto(modulo, que), 'Olvidado'); };
  const cambiar = (c: Partial<ConfigReparto>) => hacer('config', () => api.configReparto(modulo, c));

  const H = q.data;
  const excel = H?.fuentes.find(f => f.fuente === 'excel'), app = H?.fuentes.find(f => f.fuente === 'app');
  const tiendas = an.tiendas.filter(t => t.activa && !t.especial && t.zona !== 'Almacén')
    .map(t => ({ t, x: H?.tiendas[t.id] })).sort((a, b) => (b.x?.sesgo ?? 1) - (a.x?.sesgo ?? 1));
  const meses = Object.entries(H?.indices ?? {}).map(([m, v]) => [+m, v] as const).sort((a, b) => a[0] - b[0]);
  const nada = !excel && !app && !H?.ventas.length;
  /** marcas que la tienda vende bastante más que el promedio (las 3 más fuertes) */
  const fuertes = (id: number) => Object.entries(H?.marcas?.[id] ?? {}).filter(([, k]) => k >= 1.3).sort((a, b) => b[1] - a[1]).slice(0, 3);
  const hayMarcas = Object.keys(H?.marcas ?? {}).length > 0;

  const Interruptor = ({ k, titulo, sub }: { k: keyof ConfigReparto; titulo: string; sub: string }) => (
    <label className="flex items-start gap-2 rounded-lg border border-base-300 p-2.5 cursor-pointer hover:bg-base-200/50">
      <input type="checkbox" className="toggle toggle-sm toggle-success mt-0.5" checked={H?.config[k] ?? true} disabled={!!ocupado} onChange={e => cambiar({ [k]: e.target.checked })} />
      <span className="text-sm"><span className="font-semibold">{titulo}</span><span className="block text-xs opacity-65">{sub}</span></span></label>);

  return (
    <Seccion titulo="Reparto aprendido" sub={`La app reparte lo comprado como tú: lee tus distribuciones de Excel, aprende de los repartos que cambias a mano y usa tus ventas por mes. Esto es de ${MODULOS[modulo]}.`}>
      {!H ? <div className="text-sm opacity-60">Cargando…</div> : <div className="space-y-5">
        {/* ---- de dónde aprende ---- */}
        <div className="grid lg:grid-cols-3 gap-3">
          <div className="rounded-lg border border-base-300 p-3 space-y-2">
            <div className="font-semibold text-sm">Tus distribuciones de Excel</div>
            <div className="text-xs opacity-70">{excel ? <>{excel.n} distribuciones, del {fecha(excel.desde)} al {fecha(excel.hasta)}.</> : 'Todavía no se ha leído ninguna.'} Se lee la hoja «modelo»; se saltan las de prueba («ia», «Prueba», «Modelo(act…»). Si vuelves a leer un archivo, se reemplaza.</div>
            <div className="flex gap-2 flex-wrap">
              <button className="btn btn-sm" disabled={!!ocupado} onClick={elegir}>{ocupado === 'elegir' || ocupado === 'leer' ? <span className="loading loading-spinner loading-xs" /> : <Ico n="upload" className="w-4 h-4" />}Elegir carpeta…</button>
              {excel && <button className="btn btn-ghost btn-sm" disabled={!!ocupado} onClick={() => olvidar('excel', 'tus distribuciones de Excel')}>Olvidar</button>}
            </div>
            <form className="join w-full" onSubmit={e => { e.preventDefault(); if (ruta.trim()) leer(ruta); }}>
              <input className="input input-sm join-item flex-1 font-mono text-xs" placeholder="o escribe la ruta de la carpeta o del .zip" value={ruta} onChange={e => setRuta(e.target.value)} aria-label="Ruta de la carpeta o del .zip con las distribuciones" />
              <button className="btn btn-sm join-item" disabled={!!ocupado || !ruta.trim()}>Leer</button>
            </form>
            {ocupado === 'leer' && <div className="text-xs opacity-70">Leyendo… con unos 130 archivos tarda cerca de medio minuto.</div>}
            {leido && <div className="text-xs space-y-0.5 bg-base-200/60 rounded p-2">
              <div><b>{leido.distribuciones}</b> leídas de {leido.archivos} archivos · artículos: {Object.entries(leido.articulos).map(([m, n]) => `${MODULOS[m as keyof typeof MODULOS]} ${n}`).join(', ') || '—'}</div>
              {leido.saltados.length > 0 && <div className="opacity-70" title={leido.saltados.join('\n')}>Saltados por ser prueba o plantilla: {leido.saltados.length}</div>}
              {leido.sinHoja.length > 0 && <div className="text-warning" title={leido.sinHoja.join('\n')}>Sin hoja «modelo»: {leido.sinHoja.length}</div>}
              {leido.errores.length > 0 && <div className="text-error" title={leido.errores.join('\n')}>No se pudieron abrir: {leido.errores.length}</div>}
              {leido.desconocidas.length > 0 && <div className="text-warning">Tiendas que no reconozco (no cuentan): {leido.desconocidas.join(', ')}</div>}
            </div>}
          </div>
          <div className="rounded-lg border border-base-300 p-3 space-y-2">
            <div className="font-semibold text-sm">Repartos que cambias en la app</div>
            <div className="text-xs opacity-70">Cuando escribes a mano en «Enviar» y marcas el pedido como enviado, la app guarda cómo lo repartiste. Lo de los últimos meses pesa más que lo viejo.</div>
            <div className="text-sm">{app ? <><b>{app.n}</b> pedido{app.n === 1 ? '' : 's'} (último: {fecha(app.hasta)})</> : <span className="opacity-60">Ninguno todavía.</span>}</div>
            {app && <button className="btn btn-ghost btn-sm" disabled={!!ocupado} onClick={() => olvidar('app', 'lo aprendido de los pedidos')}>Olvidar</button>}
          </div>
          <div className="rounded-lg border border-base-300 p-3 space-y-2">
            <div className="font-semibold text-sm">Ventas por mes (temporada)</div>
            <div className="text-xs opacity-70">Sube el detalle de «Equipos más vendidos» (hoja «Datos»). Sirve para comprar más en los meses fuertes, como diciembre.</div>
            <input ref={archivo} type="file" accept=".xlsx" className="hidden" onChange={e => { subirVentas(e.target.files?.[0]); e.target.value = ''; }} />
            <div className="flex gap-2 flex-wrap">
              <button className="btn btn-sm" disabled={!!ocupado} onClick={() => archivo.current?.click()}>{ocupado === 'ventas' ? <span className="loading loading-spinner loading-xs" /> : <Ico n="upload" className="w-4 h-4" />}Subir análisis de ventas…</button>
              {H.ventas.length > 0 && <button className="btn btn-ghost btn-sm" disabled={!!ocupado} onClick={() => olvidar('ventas', 'las ventas por mes')}>Olvidar</button>}
            </div>
            {H.ventas.length > 0 && <div className="text-xs opacity-70">{H.ventas.length} meses, {H.ventas[0].mes} a {H.ventas[H.ventas.length - 1].mes}.</div>}
            {desconocidas.length > 0 && <div className="text-xs text-warning">Tiendas del análisis que no reconozco (no cuentan): {desconocidas.join(', ')}. Agrégalas como alias en «Tiendas» y vuelve a subirlo.</div>}
          </div>
        </div>

        {nada ? <div className="text-sm opacity-60">Cuando leas tus distribuciones o subas el análisis de ventas, aquí verás lo aprendido. Mientras tanto la app reparte como antes: quiebre → por quebrarse → las que más venden.</div> : <>
          {/* ---- interruptores ---- */}
          <div className="grid md:grid-cols-3 gap-2">
            <Interruptor k="sesgo" titulo="Dar más o menos según la tienda" sub="Como sueles hacer: algo más a las que vendieron poco y algo menos a las grandes." />
            <Interruptor k="muestras" titulo="Muestras de 1" sub="Si sobra lo comprado, 1 a las tiendas donde sueles sembrar un artículo que no tienen." />
            <Interruptor k="temporada" titulo="Temporada" sub="Ajusta el sugerido de compra y el reparto según tus ventas de cada mes." />
          </div>

          {/* ---- temporada ---- */}
          {meses.length > 0 && <div>
            <div className="text-sm font-semibold mb-1">Venta de cada mes frente a un mes normal</div>
            <div className="flex flex-wrap gap-1.5">{meses.map(([m, v]) => (
              <span key={m} className={`badge badge-sm num ${v >= 1.15 ? 'badge-success' : v <= 0.85 ? 'badge-warning' : 'badge-ghost'}`}>{MESES[m - 1]} {pct(v)}</span>))}</div>
            <div className="text-xs mt-1.5">{H.temporada.txt
              ? <>Ahora: <b>{H.temporada.txt}</b> → lo que se espera vender ×{H.temporada.factor.toFixed(2)}{H.config.temporada ? '' : ' (apagado)'}.</>
              : <span className="opacity-70">Para la carga en uso no hace falta ajustar por temporada.</span>}</div>
          </div>}

          {/* ---- por tienda ---- */}
          {(excel || app || hayMarcas) && <div>
            <div className="text-sm font-semibold mb-1">Cómo repartes, por tienda</div>
            <table className="table table-sm">
              <thead><tr><th>Tienda</th><th className="text-right">Le das</th><th className="text-right">Muestras</th><th className="text-right" title="Unidades que le tocaban por sus ventas en tus distribuciones (con más peso lo reciente)">Base</th>{hayMarcas && <th title="Marcas que esta tienda vende bastante más que las demás (del análisis de ventas). Si sobra lo comprado, las muestras de esas marcas van primero a ella.">Vende más</th>}<th /></tr></thead>
              <tbody>{tiendas.map(({ t, x }) => (
                <tr key={t.id}>
                  <td className="font-medium">{t.corto}</td>
                  <td className={`text-right num ${!x ? 'opacity-40' : x.sesgo >= 1.05 ? 'text-success font-semibold' : x.sesgo <= 0.95 ? 'text-warning font-semibold' : ''}`}>{x ? (Math.abs(x.sesgo - 1) < 0.05 ? 'igual' : pct(x.sesgo)) : '—'}</td>
                  <td className="text-right num">{x ? `${Math.round(x.muestra * 100)} de 100` : '—'}</td>
                  <td className="text-right num opacity-70">{x ? Math.round(x.tocaba) : '—'}</td>
                  {hayMarcas && <td className="text-xs">{fuertes(t.id).map(([m, k]) => <span key={m} className="badge badge-xs badge-info badge-soft mr-1 num">{m} ×{k.toFixed(1)}</span>)}</td>}
                  <td className="text-xs opacity-60">{x && x.muestra >= 0.15 ? 'recibe muestras si sobra' : ''}</td>
                </tr>))}</tbody>
            </table>
            <div className="text-xs opacity-60 mt-1">«Le das» compara lo que recibe una tienda con lo que le tocaría por su parte de las ventas del artículo. Se limita entre −40 % y +80 %, y con pocos datos se queda cerca de «igual».{hayMarcas && ' «Vende más»: marcas que esa tienda vende al menos un 30 % más que el promedio de las tiendas.'}</div>
          </div>}
        </>}
      </div>}
    </Seccion>
  );
}
