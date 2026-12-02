import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { MODULOS, type Modulo } from '@baldera/core/tipos';
import { api } from '../api.ts';
import { Comprobacion, PeriodoVentas } from './Archivos.tsx';
import { Ico, Ventana } from './ui.tsx';

/* Primeros pasos (se abre sola la primera vez): los tres reportes que alimentan la app. En cada uno se pulsa «Grabar»:
   se abre el navegador en la PC de la app, se saca el reporte del ERP como siempre y la app reconoce lo que bajó.
   Si no es ese reporte, lo dice ahí y no se guarda. Si sí, queda grabado (el bot lo baja solo después) y se carga ya. */

type Lugar = 'ventas' | 'existencia' | 'precios';
const LUGARES: Record<Lugar, { titulo: string; ico: string; como: string; vez: string }> = {
  ventas: { titulo: 'Ventas (facturación)', ico: 'chart', como: 'Facturación → ventas por artículo y tienda. Elige los «Meses» (por ejemplo 3) y exporta a Excel.', vez: 'Una sola vez: sirve para todos los módulos.' },
  existencia: { titulo: 'Existencia', ico: 'store', como: 'Existencia por tiendas del módulo, sin «Verificar» (en Claro, Origen = Claro). Exporta a Excel.', vez: 'Una por módulo.' },
  precios: { titulo: 'Lista de precios', ico: 'tag', como: 'El reporte de precios (report_xls). Exporta a Excel. Solo hace falta para comparar precios con los suplidores.', vez: 'Opcional · una sola vez: sirve para todos los módulos.' },
};
const corta = (s?: string | null) => s ? new Date(s + 'T00:00').toLocaleDateString('es-DO', { day: 'numeric', month: 'short' }) : '';

export function PrimerosPasos({ modulo: moduloApp, aviso, onCerrar }: { modulo: Modulo; aviso: (t: string, k?: 'info' | 'success' | 'warning' | 'error') => void; onCerrar: () => void }) {
  const qc = useQueryClient();
  const [modulo, setModulo] = useState<Modulo>(moduloApp);
  const qB = useQuery({ queryKey: ['bot'], queryFn: api.botEstado, refetchInterval: 4000 });
  const qP = useQuery({ queryKey: ['botProgreso'], queryFn: api.botProgreso, refetchInterval: q => (q.state.data?.ocupado ? 1000 : 4000) });
  const qC = useQuery({ queryKey: ['cargas', modulo], queryFn: () => api.cargas(modulo), refetchInterval: 5000 });
  const qPr = useQuery({ queryKey: ['precios', modulo], queryFn: () => api.precios(modulo), refetchInterval: 15000 });
  const reportes = useMemo(() => qB.data?.reportes ?? [], [qB.data?.reportes]);
  const [url, setUrl] = useState(() => localStorage.getItem('erpUrl') ?? '');
  useEffect(() => { if (!url && reportes[0]?.url) setUrl(reportes[0].url); }, [reportes, url]);
  const [lugar, setLugar] = useState<Lugar | null>(null);   // el que se está grabando (o el último)
  const P = qP.data, grabando = !!P?.ocupado && P.modo === 'grabando';
  const urlOk = /^https?:\/\/\S+$/.test(url.trim());

  // al terminar de grabar: se refresca lo que depende (lo que bajó se carga solo)
  const [fin, setFin] = useState<string | null>(null);
  useEffect(() => {
    if (P?.modo === 'grabando' && P.fin && P.fin !== fin) {
      setFin(P.fin);
      if (fin !== null || lugar) { qc.invalidateQueries({ queryKey: ['bot'] }); setTimeout(() => qc.invalidateQueries(), 12000); }
    }
  }, [P?.fin, P?.modo, fin, lugar, qc]);

  const grabar = async (l: Lugar) => {
    const previo = deLugar(l);
    localStorage.setItem('erpUrl', url.trim());
    setLugar(l);
    try { await api.bot('grabar', { url: url.trim(), modulo: l === 'existencia' ? modulo : null, esperado: l, ...(previo ? { id: previo.id, nombre: previo.nombre } : {}) }); await qc.invalidateQueries({ queryKey: ['botProgreso'] }); }
    catch (e) { aviso((e as Error).message, 'error'); setLugar(null); }
  };

  const borrar = async (id: number, nombre: string) => {
    if (!confirm(`¿Borrar la grabación «${nombre}»? El bot deja de bajarlo. Los datos que ya se cargaron no se tocan.`)) return;
    try { await api.botBorrar(id); if (lugar) setLugar(null); await qc.invalidateQueries({ queryKey: ['bot'] }); aviso('Grabación borrada', 'success'); }
    catch (e) { aviso((e as Error).message, 'error'); }
  };
  const ultima = qC.data?.[0], lista = qPr.data?.lista;
  // ventas y lista de precios: una sola (vale cualquiera); existencia: la del módulo
  const deLugar = (l: Lugar, m: Modulo = modulo) => l === 'existencia' ? reportes.find(r => r.tipo === 'existencia' && r.modulo === m)
    : reportes.find(r => r.tipo === l && !r.modulo) ?? reportes.find(r => r.tipo === l);
  const estado = (l: Lugar) => {
    const rep = deLugar(l);
    const cargado = l === 'precios' ? (lista ? `Cargada: ${lista.nombre}` : null) : ultima ? `Cargado: ${corta(ultima.desde)} – ${corta(ultima.hasta)}` : null;
    return { rep, cargado };
  };
  // lo indispensable son ventas y existencia; la lista de precios es opcional
  const listos = (['ventas', 'existencia'] as Lugar[]).filter(l => estado(l).rep).length;
  const conPrecios = !!estado('precios').rep;
  const conExistencia = (Object.keys(MODULOS) as Modulo[]).filter(m => deLugar('existencia', m));
  const disponible = qB.data?.disponible !== false;

  return (
    <Ventana ceja="Primeros pasos" titulo="Enséñale al bot a sacar los reportes" sub="Son tres. En cada uno pulsas «Grabar», lo sacas del ERP como siempre y la app reconoce lo que bajó." onCerrar={onCerrar} ancho="max-w-5xl">
      <div className="p-6 space-y-5 editable">
        {!disponible && <div className="alert alert-soft alert-warning text-sm"><Ico n="alert" />{qB.data?.motivo}</div>}
        <label className="block"><span className="text-sm font-semibold">Dirección del ERP</span>
          <span className={`input w-full mt-1 ${url && !urlOk ? 'input-error' : ''}`}><Ico n="globe" className="w-4 h-4 opacity-50" />
            <input className="grow" value={url} onChange={e => setUrl(e.target.value)} placeholder="https://… (la de entrar al ERP)" aria-label="Dirección del ERP" /></span></label>

        <div className="grid gap-3 md:grid-cols-3">
          {(Object.keys(LUGARES) as Lugar[]).map(l => {
            const L = LUGARES[l], { rep, cargado } = estado(l), esta = lugar === l;
            const error = esta && !grabando && P?.modo === 'grabando' && P.resultado === 'error' ? P.mensaje : null;
            return (
              <div key={l} className={`rounded-box border-2 p-4 flex flex-col gap-3 ${esta && grabando ? 'border-error/60' : error ? 'border-error/60 bg-error/5' : rep ? 'border-success/60 bg-success/5' : 'border-base-300'}`}>
                <div className="flex items-center gap-2"><Ico n={L.ico} className="w-5 h-5 opacity-70" /><span className="font-bold text-lg">{L.titulo}</span>{l === 'precios' && <span className="badge badge-ghost badge-sm">Opcional</span>}
                  {rep && !error && <span className="badge badge-success badge-sm gap-1 ml-auto"><Ico n="check" className="w-3 h-3" />Grabado</span>}</div>
                <div className="text-xs opacity-70">{L.como}</div>
                <div className="text-xs font-semibold">{L.vez}</div>
                {l === 'existencia' && <div className="flex-1">
                  <div className="join w-full">{(Object.keys(MODULOS) as Modulo[]).map(m => (
                    <button key={m} className={`btn btn-xs join-item flex-1 ${modulo === m ? 'btn-primary' : 'btn-ghost border border-base-300'}`} aria-pressed={modulo === m} disabled={grabando} onClick={() => setModulo(m)}>
                      {deLugar('existencia', m) && <Ico n="check" className="w-3 h-3" />}{m === 'ep' ? 'Propios' : MODULOS[m]}</button>))}</div>
                  <div className="text-[11px] opacity-60 mt-1">{conExistencia.length} de 3 módulos grabados. Los que no uses, déjalos.</div></div>}
                {l !== 'existencia' && <div className="flex-1" />}
                {esta && grabando ? <Comprobacion p={P!} />
                  : error ? <div className="text-sm text-error" role="alert">{error}</div>
                  : rep ? <div className="text-xs"><div className="text-success">El bot ya sabe sacarlo y lo baja solo.</div>{cargado && <div className="opacity-70">{cargado}</div>}
                      {l === 'ventas' && <PeriodoVentas r={rep} abierto={!rep.periodo || (!!rep.periodo_rel && !rep.periodo_rel.meses)} aviso={aviso} />}</div>
                  : null}
                {esta && grabando
                  ? <div className="flex gap-2"><button className="btn btn-sm btn-primary flex-1" onClick={() => api.bot('terminar', { guardar: true })}><Ico n="check" className="w-4 h-4" />Terminar y guardar</button>
                      <button className="btn btn-sm btn-ghost" onClick={() => api.bot('terminar', { guardar: false })}>Descartar</button></div>
                  : <div className="flex gap-2">
                      <button className={`btn btn-sm flex-1 ${rep && !error || l === 'precios' ? 'btn-ghost border border-base-300' : 'btn-primary'}`} disabled={!urlOk || grabando || !disponible} onClick={() => grabar(l)}
                        title={!urlOk ? 'Escribe primero la dirección del ERP' : ''}><Ico n="record" className="w-4 h-4" />{rep ? 'Volver a grabar' : 'Grabar'}</button>
                      {rep && <button className="btn btn-sm btn-ghost text-error" disabled={grabando} onClick={() => borrar(rep.id, rep.nombre)} aria-label={`Borrar la grabación ${rep.nombre}`}><Ico n="x" className="w-4 h-4" />Borrar</button>}
                    </div>}
              </div>);
          })}
        </div>

        <div className="flex items-center gap-3 text-sm">
          <span className="opacity-70">{listos === 2 ? `¡Listo! El bot ya sabe sacar las ventas y la existencia de ${conExistencia.map(m => MODULOS[m]).join(', ')}${conPrecios ? ', y la lista de precios' : ''}.${conPrecios ? '' : ' La lista de precios la puedes grabar cuando quieras.'}`
            : `${listos} de 2 grabados (ventas y existencia). Se abre el navegador en la PC de la app; al terminar la descarga, cierra la ventana.`}</span>
          <button className={`btn btn-sm ml-auto ${listos === 2 ? 'btn-primary' : 'btn-ghost'}`} onClick={onCerrar}>{listos === 2 ? 'Terminar' : 'Ahora no'}</button>
        </div>
      </div>
    </Ventana>
  );
}
