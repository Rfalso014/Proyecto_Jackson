/* «Comprar» se vacía al importar ventas y existencia. Si había un pedido sin enviar, aquí se recupera o se descarta. */
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { titulo } from '@baldera/core/colores';
import { api } from '../api.ts';
import { useEstado } from '../estado.ts';
import { Ico } from './ui.tsx';

const cuantos = (n: number, uno: string, varios: string) => `${n.toLocaleString('es-DO')} ${n === 1 ? uno : varios}`;

export function AvisoPedidoAnterior() {
  const { modulo, modelos, lineas, guardarYa, aviso } = useEstado();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['pedidoAnterior', modulo], queryFn: () => api.pedidoAnterior(modulo) });
  const [ocupado, setOcupado] = useState(false);
  const [preguntaDe, setPreguntaDe] = useState<number | null>(null);   // «Descartar» pide confirmar (de qué pedido)
  const p = q.data?.pedido;
  if (!p) return null;

  const todas = [...p.lineas, ...p.faltan], unidades = todas.reduce((a, l) => a + l.cantidad, 0);
  const deModelo = new Map(modelos.flatMap(({ g }) => g.variantes.map(v => [v.codigo, g.id] as const)));
  const nModelos = new Set(todas.map(l => deModelo.get(l.codigo) ?? l.codigo)).size;
  const repetidos = p.lineas.filter(l => lineas[l.codigo]).length;
  const hacer = async (f: () => Promise<unknown>, ok: string) => {
    setOcupado(true);
    try { await guardarYa(); await f(); aviso(ok, 'success'); }
    catch (e) { aviso((e as Error).message, 'error'); }
    finally {
      await Promise.all([qc.invalidateQueries({ queryKey: ['pedido', modulo] }), qc.invalidateQueries({ queryKey: ['pedidoAnterior', modulo] }), qc.invalidateQueries({ queryKey: ['ruta'] })]);
      setOcupado(false); setPreguntaDe(null);
    }
  };

  return (
    <section aria-label="Pedido anterior sin enviar" className="alert alert-soft alert-warning mt-4 text-sm">
      <Ico n="clock" />
      <div>
        <div>Tenías un pedido sin enviar del {new Date(p.fecha).toLocaleDateString('es-DO', { day: 'numeric', month: 'short' })}: <b>{cuantos(unidades, 'unidad', 'unidades')}, {cuantos(nModelos, 'modelo', 'modelos')}</b>. Se quitó de «Comprar» al importar hojas nuevas o al actualizar la app.</div>
        {p.faltan.length > 0 && <div className="mt-1">Ya no vienen en las hojas nuevas y no se pueden recuperar: {p.faltan.map(l => `${titulo(l.nombre)} (${l.cantidad})`).join(', ')}.</div>}
        {repetidos > 0 && <div className="mt-1">Lo que ya pusiste ahora no cambia.</div>}
      </div>
      <div className="flex gap-2 editable">
        {preguntaDe === p.id ? <>
          <span className="self-center font-semibold">¿Descartarlo?</span>
          <button className="btn btn-sm btn-error" disabled={ocupado} onClick={() => hacer(() => api.descartarPedido(modulo, p.id), 'Pedido anterior descartado')}>Sí, descartar</button>
          <button className="btn btn-sm" disabled={ocupado} onClick={() => setPreguntaDe(null)}>No</button>
        </> : <>
          <button className="btn btn-sm btn-primary" disabled={ocupado || !p.lineas.length} onClick={() => hacer(() => api.recuperarPedido(modulo, p.id), 'Pedido recuperado')}>Recuperar</button>
          <button className="btn btn-sm" disabled={ocupado} onClick={() => setPreguntaDe(p.id)}>Descartar</button>
        </>}
      </div>
    </section>);
}
