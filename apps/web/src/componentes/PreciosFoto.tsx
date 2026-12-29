import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { titulo } from '@baldera/core/colores';
import { api, type FuentePrecio, type LecturaFoto, type ListaFoto } from '../api.ts';
import { useEstado } from '../estado.ts';
import type { Equipo } from '@baldera/core/comparativa';
import { Cabecera } from './Resumen.tsx';
import { Cargando, Ico } from './ui.tsx';

/* Listas de precios por foto o PDF: lo que manda el suplidor (WhatsApp) se lee en la PC de la app con el OCR de
   Windows, se revisa con la foto (o la página del PDF) al lado y se guarda. La más nueva de cada suplidor entra en la comparativa. */

export type Unir = (nombre: string, codigo?: string | null) => { equipo: Equipo; puntaje: number; segura: boolean; recordado?: boolean; porCodigo?: boolean } | null;
const n = (x: number | null | undefined) => x == null ? '—' : Math.round(x).toLocaleString('es-DO');
const fechaLarga = (s?: string | null) => s ? new Date(s + 'T00:00').toLocaleDateString('es-DO', { day: 'numeric', month: 'short', year: 'numeric' }) : 'sin fecha';
const pct = (a: number, b: number) => (a - b) / b * 100;
const norm = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
/** «MB COMUNICATION» → «MB Comunication»: las siglas cortas se quedan en mayúsculas. */
const bonito = (s: string) => s.trim().split(/\s+/).map(w => w.length <= 3 && /^[A-Z]+$/.test(w) ? w : titulo(w.toLowerCase())).join(' ');
const esPdf = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
export const esFoto = (f: File) => /^image\//.test(f.type) || /\.(jpe?g|png|webp|gif|bmp)$/i.test(f.name) || esPdf(f);
export const ACEPTA = 'image/*,application/pdf,.pdf';

/* ---------- tarjeta para pegar, arrastrar o elegir la foto ---------- */
export function ZonaFoto({ onArchivo }: { onArchivo: (f: File) => void }) {
  const [sobre, setSobre] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className={`rounded-box border-2 border-dashed p-4 flex items-center gap-4 flex-wrap transition editable ${sobre ? 'border-primary bg-primary/10' : 'border-primary/35 bg-base-100'}`}
      onDragOver={e => { e.preventDefault(); setSobre(true); }} onDragLeave={() => setSobre(false)}
      onDrop={e => { e.preventDefault(); setSobre(false); const f = [...e.dataTransfer.files].find(esFoto); if (f) onArchivo(f); }}>
      <span className="w-12 h-12 rounded-xl grad text-white grid place-items-center shrink-0"><Ico n="camera" className="w-6 h-6" /></span>
      <div className="flex-1 min-w-64"><div className="font-bold">¿Te llegó una lista de precios en foto o PDF?</div>
        <div className="text-sm opacity-70">Pégala aquí con <kbd className="kbd kbd-sm">Ctrl</kbd> + <kbd className="kbd kbd-sm">V</kbd>, arrástrala o elígela. La app la lee en unos segundos y la revisas antes de guardarla.</div></div>
      <input ref={input} type="file" accept={ACEPTA} className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) onArchivo(f); e.target.value = ''; }} />
      <button className="btn btn-ghost border border-base-300" onClick={() => input.current?.click()}><Ico n="upload" className="w-4 h-4" />Elegir foto o PDF…</button>
    </div>
  );
}

/* ---------- la foto con la fila marcada ---------- */
function Foto({ src, ancho, alto, marcar, dudas = [], onAmpliar }: { src: string; ancho?: number; alto?: number; marcar?: [number, number, number, number] | null; dudas?: [number, number, number, number][]; onAmpliar?: () => void }) {
  const caja = (c: [number, number, number, number], cls: string, k?: number) => ancho && alto ? <div key={k} className={`absolute pointer-events-none rounded-sm ${cls}`}
    style={{ left: `${c[0] / ancho * 100 - 0.6}%`, top: `${c[1] / alto * 100}%`, width: `${(c[2] - c[0]) / ancho * 100 + 1.2}%`, height: `${(c[3] - c[1]) / alto * 100}%` }} /> : null;
  return (
    <div className="relative rounded-box overflow-hidden border border-base-300 bg-base-200 cursor-zoom-in shadow-xl" onClick={onAmpliar}>
      <img src={src} alt="Foto de la lista de precios" className="w-full block" style={ancho && alto ? { aspectRatio: `${ancho} / ${alto}` } : undefined} />
      {dudas.map((c, k) => caja(c, 'bg-warning/20 ring-1 ring-warning/60', k))}
      {marcar && caja(marcar, 'bg-yellow-300/40 ring-2 ring-yellow-400')}
    </div>
  );
}
function Ampliada({ src, onCerrar }: { src: string; onCerrar: () => void }) {
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onCerrar(); addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, [onCerrar]);
  return <div className="fixed inset-0 z-[80] bg-black/85 grid place-items-center p-6 cursor-zoom-out" onClick={onCerrar}><img src={src} alt="Foto de la lista ampliada" className="max-h-full max-w-full rounded-lg shadow-2xl" /></div>;
}

/* ============================== leer y revisar ============================== */
interface Fila { k: number; marca: string; modelo: string; precio: string; revisada: boolean; quitada: boolean; duda: string; caja: [number, number, number, number] | null; codigo: string; nota: string; agotado: boolean; pagina: number | null }

export function LeerFoto({ archivo, fuentes, fuenteInicial, unir, miPrecio, onCerrar, onGuardada }:
  { archivo: File; fuentes: FuentePrecio[]; fuenteInicial?: number | null; unir: Unir; miPrecio: string; onCerrar: () => void; onGuardada: (id: number) => void }) {
  const { aviso } = useEstado();
  const qc = useQueryClient();
  const deArchivo = useMemo(() => URL.createObjectURL(archivo), [archivo]);
  useEffect(() => () => URL.revokeObjectURL(deArchivo), [deArchivo]);
  const pdf = esPdf(archivo);
  const [pagina, setPagina] = useState(1);
  const [lectura, setLectura] = useState<LecturaFoto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filas, setFilas] = useState<Fila[]>([]);
  const [suplidor, setSuplidor] = useState<{ id: number | null; nombre: string }>({ id: fuenteInicial ?? null, nombre: '' });
  const [vigencia, setVigencia] = useState('');
  const [itbis, setItbis] = useState(true);
  const [luz, setLuz] = useState<number | null>(null);
  const [ampliar, setAmpliar] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [seg, setSeg] = useState(0);
  const [otroSup, setOtroSup] = useState<string | null>(null);   // el catálogo dice ser de otro que el suplidor del número
  const deFoto = fuentes.filter(f => f.tipo === 'foto');

  useEffect(() => {
    let vivo = true;
    const reloj = setInterval(() => setSeg(s => s + 1), 1000);
    const fd = new FormData(); fd.append('foto', archivo, archivo.name || 'foto.png');
    api.leerFoto(fd).then(r => {
      if (!vivo) return;
      setLectura(r);
      setFilas(r.filas.map((f, k) => ({ k, marca: f.marca, modelo: f.modelo, precio: f.precio == null ? '' : String(f.precio), revisada: false, quitada: false, duda: f.dudoso ? f.motivo : '', caja: f.caja,
        codigo: f.codigo ?? '', nota: f.nota ?? '', agotado: !!f.agotado, pagina: f.pagina ?? null })));
      setPagina(r.filas[0]?.pagina ?? 1);
      setVigencia(r.vigencia || '');
      if (r.paginas && r.proveedor) {
        // un catálogo dice de quién es: UNYKO y UNYKO GO son listas aparte aunque lleguen del mismo número (una reemplazaría a la otra)
        const ya = deFoto.find(f => norm(f.nombre) === norm(r.proveedor));
        const delNumero = fuenteInicial ? fuentes.find(f => f.id === fuenteInicial) : undefined;
        setSuplidor(ya ? { id: ya.id, nombre: '' } : { id: null, nombre: r.proveedor });
        if (delNumero && delNumero.id !== ya?.id) setOtroSup(delNumero.nombre);
      } else if (!fuenteInicial) {
        const p = norm(r.proveedor);
        const ya = p ? deFoto.find(f => norm(f.nombre) && (p.includes(norm(f.nombre)) || norm(f.nombre).includes(p))) : undefined;
        setSuplidor(ya ? { id: ya.id, nombre: '' } : { id: null, nombre: r.proveedor ? bonito(r.proveedor) : '' });
      }
    }).catch(e => vivo && setError((e as Error).message)).finally(() => clearInterval(reloj));
    return () => { vivo = false; clearInterval(reloj); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [archivo]);

  const cambiar = (k: number, c: Partial<Fila>) => setFilas(fs => fs.map(f => f.k === k ? { ...f, ...c } : f));
  const vivas = filas.filter(f => !f.quitada);
  const conPrecio = vivas.filter(f => f.precio.trim());
  const porRevisar = vivas.filter(f => f.duda && !f.revisada);
  const sinModelo = vivas.filter(f => f.precio.trim() && !f.modelo.trim());
  const precioNum = (f: Fila) => { const d = f.precio.replace(/[^\d]/g, ''); return d ? Number(d) : null; };
  const conItbis = (p: number) => itbis ? p : Math.round(p * 1.18);
  const enErp = conPrecio.filter(f => unir(nombreDe(f), f.codigo)?.segura).length;
  const nombreSup = suplidor.id ? fuentes.find(f => f.id === suplidor.id)?.nombre : suplidor.nombre;

  const guardar = async () => {
    setGuardando(true);
    try {
      const r = await api.guardarListaFoto({ token: lectura?.token, fuenteId: suplidor.id, nombre: suplidor.nombre, vigencia: vigencia || null, itbis,
        filas: vivas.filter(f => f.modelo.trim()).map(f => ({ marca: f.marca, modelo: f.modelo.trim(), precio: precioNum(f), revisada: f.revisada, duda: f.duda || null, codigo: f.codigo.trim() || null, nota: f.nota || null, agotado: f.agotado && precioNum(f) == null, pagina: f.pagina })) });
      aviso(`Lista de ${nombreSup} guardada: ya entra en la comparativa.`, 'success');
      await qc.invalidateQueries({ queryKey: ['precios'] });
      onGuardada(r.id);
    } catch (e) { aviso((e as Error).message, 'error'); } finally { setGuardando(false); }
  };

  if (error) return (
    <div className="space-y-4">
      <Encabezado onCerrar={onCerrar} titulo={`No se pudo leer ${pdf ? 'el PDF' : 'la foto'}`} />
      <div className="alert alert-error"><Ico n="alert" /><div><div className="font-semibold">{error}</div><div className="text-sm">{pdf ? 'Ábrelo para ver si trae productos con su precio. Si está dañado o tiene contraseña, pídeselo otra vez al suplidor.' : <>Prueba con una foto más nítida, de frente y sin recortes, o con la captura de pantalla de WhatsApp.</>}</div></div></div>
      {pdf ? <a className="btn btn-ghost border border-base-300" href={deArchivo} target="_blank" rel="noopener noreferrer"><Ico n="archivo" className="w-4 h-4" />Abrir el PDF</a> : <div className="max-w-md"><Foto src={deArchivo} /></div>}
    </div>);

  if (!lectura) return (
    <div className="space-y-4">
      <Encabezado onCerrar={onCerrar} titulo={pdf ? 'Leyendo el PDF…' : 'Leyendo la foto…'} />
      <ul className="steps w-full text-xs"><li className="step step-primary">{pdf ? 'Subir el PDF' : 'Subir o pegar la foto'}</li><li className="step step-primary">La app la lee</li><li className="step">Revisas</li><li className="step">Guardas y se compara</li></ul>
      <div className="grid md:grid-cols-[360px_minmax(0,1fr)] gap-6 items-start">
        {pdf ? <div className="rounded-box border border-base-300 bg-base-200 p-8 text-center"><Ico n="archivo" className="w-12 h-12 mx-auto opacity-50" />
          <div className="font-semibold mt-3 break-words">{archivo.name}</div><div className="text-xs opacity-60">PDF · {(archivo.size / 1048576).toFixed(1)} MB</div></div>
        : <div className="relative"><Foto src={deArchivo} /><div className="absolute inset-x-0 top-0 h-1/3 bg-gradient-to-b from-primary/25 to-transparent animate-pulse pointer-events-none" /></div>}
        <div className="rounded-box bg-base-100 border border-base-300 p-6 space-y-3">
          <div className="flex items-center gap-3"><span className="loading loading-spinner text-primary" /><div className="font-bold">Leyendo con el OCR de Windows… <span className="num opacity-60">{seg} s</span></div></div>
          {pdf ? <p className="text-sm opacity-70">Windows dibuja cada página y se lee dos veces: si las dos lecturas no coinciden, la fila sale en amarillo. Un catálogo de 30 páginas tarda alrededor de medio minuto. El PDF no sale de esta PC.</p>
          : <p className="text-sm opacity-70">La foto se lee cuatro veces (ampliada, en blanco y negro, en inglés y en español) y de cada precio se queda el que más lecturas dan con su «$». Suele tardar unos 10 segundos. La foto no sale de esta PC.</p>}
          <progress className="progress progress-primary w-full" value={pdf ? undefined : Math.min(seg, 15)} max={15} />
        </div>
      </div>
    </div>);

  let num = 0, marcaAnt: string | null = null;
  const pags = lectura.paginas, conCodigo = filas.some(f => f.codigo);
  const src = pags ? `/api/precios/foto/${lectura.token}/pagina/${pagina}` : deArchivo;
  const medida = pags ? pags[pagina - 1] : lectura;
  const alumbrar = (f: Fila) => { setLuz(f.k); if (f.pagina) setPagina(f.pagina); };
  const enPagina = (f?: Fila) => f && (!pags || f.pagina === pagina) ? f.caja : null;
  return (
    <div className="space-y-4">
      <Encabezado onCerrar={() => { if (confirm('¿Salir sin guardar esta lista?')) onCerrar(); }} titulo={<>Revisa la lista{nombreSup ? <> de <span className="grad-text">{nombreSup}</span></> : ''}</>}
        sub={`Se leyó en ${lectura.segundos} s. Pasa el ratón por una fila y se marca en ${pags ? 'su página' : 'la foto'}. Lo amarillo hay que mirarlo.`} />
      <ul className="steps w-full text-xs"><li className="step step-primary">{pdf ? 'Subir el PDF' : 'Subir o pegar la foto'}</li><li className="step step-primary">La app la lee</li><li className="step step-primary">Revisas</li><li className="step">Guardas y se compara</li></ul>

      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <Dato t="Filas leídas" v={vivas.length} s={pags ? `en ${pags.length} página(s)` : `${new Set(vivas.map(f => f.marca).filter(Boolean)).size} marca(s)`} />
        <Dato t="Con precio" v={conPrecio.length} s={vivas.length - conPrecio.length ? `${vivas.length - conPrecio.length} sin precio («${vivas.some(f => f.agotado) ? 'agotado' : 'consultar'}»)` : 'todas'} />
        <Dato t="Por revisar" v={porRevisar.length} s={porRevisar.length ? 'en amarillo: mira el motivo' : 'todo revisado'} warn={porRevisar.length > 0} />
        <Dato t="Están en tu ERP" v={enErp} s={`se comparan con tu ${miPrecio}`} />
      </div>

      <div className="grid gap-5 xl:grid-cols-[400px_minmax(0,1fr)] items-start">
        <div className="xl:sticky xl:top-20 space-y-2">
          {pags && <div className="flex items-center gap-2 text-sm">
            <button className="btn btn-xs btn-square btn-ghost border border-base-300" disabled={pagina <= 1} onClick={() => setPagina(p => p - 1)} aria-label="Página anterior"><Ico n="arrowLeft" className="w-3.5 h-3.5" /></button>
            <span className="num" aria-live="polite">Página <b>{pagina}</b> de {pags.length}</span>
            <button className="btn btn-xs btn-square btn-ghost border border-base-300" disabled={pagina >= pags.length} onClick={() => setPagina(p => p + 1)} aria-label="Página siguiente"><Ico n="arrowLeft" className="w-3.5 h-3.5 rotate-180" /></button>
            <a className="link text-xs ml-auto opacity-70" href={deArchivo} target="_blank" rel="noopener noreferrer">Abrir el PDF</a></div>}
          <Foto src={src} ancho={medida.ancho} alto={medida.alto} marcar={enPagina(filas.find(f => f.k === luz))}
            dudas={porRevisar.map(enPagina).filter((c): c is [number, number, number, number] => !!c)} onAmpliar={() => setAmpliar(true)} />
          <div className="text-xs opacity-60 flex items-center gap-1.5"><Ico n="zoom" className="w-4 h-4" />Clic en la {pags ? 'página' : 'foto'} para ampliarla · en amarillo lo que hay que revisar</div>
        </div>

        <div className="space-y-3 min-w-0">
          <div className="rounded-box bg-base-100 border border-base-300 p-4 grid sm:grid-cols-3 gap-3 editable">
            <label className="text-xs font-semibold block">Suplidor {lectura.proveedor && <span className="badge badge-success badge-xs ml-1">leído {pags ? 'del PDF' : 'de la foto'}</span>}
              <select className="select select-sm w-full mt-1" value={suplidor.id ?? ''} onChange={e => setSuplidor({ id: e.target.value ? Number(e.target.value) : null, nombre: e.target.value ? '' : pags ? lectura.proveedor : bonito(lectura.proveedor || '') })}>
                {deFoto.map(f => <option key={f.id} value={f.id}>{f.nombre}</option>)}<option value="">+ Suplidor nuevo…</option></select>
              {!suplidor.id && <input className="input input-sm w-full mt-1" placeholder="Nombre del suplidor" value={suplidor.nombre} onChange={e => setSuplidor({ id: null, nombre: e.target.value })} />}
              {otroSup && <span className="block font-normal opacity-70 mt-1">El número es de {otroSup}, pero el catálogo es de {lectura.proveedor}: va aparte para que uno no reemplace al otro.</span>}</label>
            <label className="text-xs font-semibold block">Vigencia {lectura.vigencia && <span className="badge badge-success badge-xs ml-1">leída {pags ? 'del PDF' : 'de la foto'}</span>}
              <input type="date" className="input input-sm w-full mt-1" value={vigencia} onChange={e => setVigencia(e.target.value)} /></label>
            <label className="text-xs font-semibold block">Precios
              <select className="select select-sm w-full mt-1" value={itbis ? 'si' : 'no'} onChange={e => setItbis(e.target.value === 'si')}>
                <option value="si">Con ITBIS{pags ? '' : ' (como suele decir la foto)'}</option><option value="no">Sin ITBIS (se suma el 18 % al comparar)</option></select></label>
          </div>

          <div className="rounded-box bg-base-100 border border-base-300 overflow-x-auto">
            <table className="table table-sm">
              <thead><tr><th>#</th><th className={conCodigo ? "min-w-44" : "min-w-56"}>{conCodigo ? 'Código y producto' : 'Modelo'} (como se guardará)</th><th className="text-right">Precio</th><th>En tu ERP</th><th className="text-right">Tu {miPrecio}</th><th className="text-right">Dif.</th><th></th></tr></thead>
              <tbody>{filas.map(f => {
                const grupo = pags ? `${f.pagina ? `Página ${f.pagina}` : 'Añadidas'}${f.marca ? ' · ' + f.marca : ''}` : f.marca || 'SIN MARCA';
                const cab = grupo !== marcaAnt ? (marcaAnt = grupo, <tr key={'m' + f.k}><td colSpan={7} className="bg-base-200/60 text-[11px] font-bold tracking-widest opacity-70 py-1">{grupo}</td></tr>) : null;
                if (f.quitada) return [cab, <tr key={f.k} className="opacity-40"><td /><td colSpan={5} className="line-through text-xs">{f.modelo || '(sin modelo)'} · {f.precio ? '$' + f.precio : ''}</td>
                  <td className="text-right"><button className="btn btn-ghost btn-xs" onClick={() => cambiar(f.k, { quitada: false })}>Deshacer</button></td></tr>];
                num++;
                const p = precioNum(f), u = f.modelo.trim() ? unir(nombreDe(f), f.codigo) : null, mio = u?.segura ? u.equipo.precio || null : null;
                const dif = p != null && mio ? pct(conItbis(p), mio) : null, duda = f.duda && !f.revisada, falta = !!f.precio.trim() && !f.modelo.trim();
                return [cab,
                  <tr key={f.k} className={`${duda ? 'bg-warning/10' : ''} ${luz === f.k ? 'bg-yellow-400/10' : ''}`} onMouseEnter={() => alumbrar(f)} onMouseLeave={() => setLuz(null)}>
                    <td className="text-xs opacity-50 num">{num}</td>
                    <td className="editable">{conCodigo && <input className="input input-xs w-36 font-mono mb-1 block" value={f.codigo} aria-label="Código" placeholder="—" onChange={e => cambiar(f.k, { codigo: e.target.value.toUpperCase() })} onFocus={() => alumbrar(f)} />}
                      <input className={`input input-xs w-full ${falta ? 'input-error' : duda ? 'input-warning' : ''}`} value={f.modelo} placeholder="Escribe el modelo" onChange={e => cambiar(f.k, { modelo: e.target.value })} onFocus={() => alumbrar(f)} />
                      {f.nota && <div className="text-[11px] opacity-60 mt-0.5">{f.nota}</div>}
                      {duda && <div className="text-[11px] text-warning mt-0.5">⚠ {f.duda}</div>}</td>
                    <td className="text-right editable"><input className="input input-xs w-24 text-right num" value={f.precio} placeholder={f.agotado ? 'agotado' : 'consultar'} onChange={e => cambiar(f.k, { precio: e.target.value })} onFocus={() => alumbrar(f)} /></td>
                    <td className="text-xs max-w-56">{u?.segura ? <span className="flex flex-wrap gap-1"><span className="text-success">●</span><span className="min-w-0 flex-1">{u.equipo.nombre}</span>{u.recordado && <span className="badge badge-ghost badge-xs" title="Ya lo confirmaste antes">recordado</span>}{u.porCodigo && <span className="badge badge-ghost badge-xs" title="Tiene el mismo código en tu lista">código</span>}</span>
                      : u && u.puntaje >= 0.3 ? <span className="opacity-60" title="Se parece, pero no lo suficiente para unirlo solo">¿{u.equipo.nombre}?</span> : <span className="opacity-45">No está en tu ERP</span>}</td>
                    <td className="text-right num text-xs">{n(mio)}</td>
                    <td className={`text-right num text-xs ${dif == null || !Math.round(dif) ? 'opacity-60' : dif < 0 ? 'text-success' : 'text-error'}`}>{dif == null ? '—' : `${dif > 0 ? '+' : ''}${Math.round(dif)}%`}</td>
                    <td className="text-right whitespace-nowrap editable">
                      <button className={`btn btn-xs ${f.revisada ? 'btn-success' : 'btn-ghost border border-base-300'}`} title="Marcar como revisada" aria-label="Revisada" onClick={() => cambiar(f.k, { revisada: !f.revisada })}>✓</button>
                      <button className="btn btn-xs btn-ghost" title="Quitar la fila" aria-label="Quitar" onClick={() => cambiar(f.k, { quitada: true })}>✕</button></td>
                  </tr>];
              })}</tbody>
            </table>
            <div className="p-3 border-t border-base-300 editable"><button className="btn btn-sm btn-ghost border border-dashed border-base-300"
              onClick={() => setFilas(fs => [...fs, { k: Math.max(-1, ...fs.map(x => x.k)) + 1, marca: fs[fs.length - 1]?.marca ?? '', modelo: '', precio: '', revisada: true, quitada: false, duda: '', caja: null, codigo: '', nota: '', agotado: false, pagina: null }])}><Ico n="plus" className="w-4 h-4" />Añadir fila</button></div>
          </div>

          <div className="rounded-box bg-base-100 border border-base-300 p-4 flex items-center gap-3 flex-wrap sticky bottom-20 shadow-2xl editable">
            {sinModelo.length ? <div className="text-sm text-error flex-1">✕ Hay {sinModelo.length} fila(s) con precio y sin modelo. Escribe el modelo o quítalas para guardar.</div>
              : !suplidor.id && !suplidor.nombre.trim() ? <div className="text-sm text-error flex-1">Escribe el nombre del suplidor.</div>
              : porRevisar.length ? <div className="text-sm text-warning flex-1">⚠ Quedan {porRevisar.length} por revisar. Puedes guardar igual: quedan marcadas como «sin revisar».</div>
              : <div className="text-sm text-success flex-1">✓ Todo revisado.</div>}
            {porRevisar.length > 0 && <button className="btn btn-ghost border border-warning/60" title="Marca como revisadas todas las filas en amarillo, tal como están"
              onClick={() => setFilas(fs => fs.map(f => f.duda && !f.quitada ? { ...f, revisada: true } : f))}><Ico n="check" className="w-4 h-4" />Aceptar todas ({porRevisar.length})</button>}
            {suplidor.id && fuentes.find(f => f.id === suplidor.id)?.listaId && <div className="text-xs opacity-70 w-full order-last">Al guardar, reemplaza la lista que tenía {nombreSup}: la vieja se borra y sus precios quedan para ver qué cambió.</div>}
            <button className="btn btn-ghost" onClick={() => { if (confirm('¿Descartar esta lista? No se guarda nada.')) onCerrar(); }}>Descartar</button>
            <button className="btn btn-primary" disabled={guardando || sinModelo.length > 0 || (!suplidor.id && !suplidor.nombre.trim()) || !vivas.some(f => f.modelo.trim())} onClick={guardar}>
              {guardando ? <span className="loading loading-spinner loading-sm" /> : <Ico n="check" className="w-4 h-4" />}Guardar y comparar</button>
          </div>
        </div>
      </div>
      {ampliar && <Ampliada src={src} onCerrar={() => setAmpliar(false)} />}
    </div>
  );
}
const nombreDe = (f: { marca: string; modelo: string }) => {
  const m = (f.marca || '').trim();
  if (!m || /[·/,&|]|\s-\s/.test(m) || m.split(/\s+/).length > 2) return f.modelo;
  return f.modelo.toLowerCase().includes(m.split(/\s+/)[0].toLowerCase()) ? f.modelo : `${m} ${f.modelo}`;
};

const Dato = ({ t, v, s, warn = false, cls = '' }: { t: string; v: React.ReactNode; s?: string; warn?: boolean; cls?: string }) => (
  <div className="rounded-box bg-base-100 border border-base-300 p-3"><div className="text-[11px] uppercase tracking-wider opacity-60 font-semibold">{t}</div>
    <div className={`text-2xl font-extrabold num ${warn ? 'text-warning' : cls}`}>{v}</div>{s && <div className="text-xs opacity-60">{s}</div>}</div>
);
function Encabezado({ titulo: t, sub, onCerrar, ceja = 'Precios · Leer foto', extra }: { titulo: React.ReactNode; sub?: string; onCerrar: () => void; ceja?: string; extra?: React.ReactNode }) {
  return (
    <div className="flex items-end gap-4 flex-wrap">
      <Cabecera ceja={ceja} titulo={t} sub={sub} />
      <div className="ml-auto flex gap-2 flex-wrap">{extra}<button className="btn btn-ghost" onClick={onCerrar}><Ico n="arrowLeft" className="w-4 h-4" />Volver a Precios</button></div>
    </div>
  );
}

/* ============================== lista guardada: qué cambió ============================== */
export function ListaGuardada({ id, unir, miPrecio, onVolver, onNueva }: { id: number; unir: Unir; miPrecio: string; onVolver: () => void; onNueva: (fuenteId: number) => void }) {
  const { aviso } = useEstado();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['listaFoto', id], queryFn: () => api.listaFoto(id) });
  const [verFoto, setVerFoto] = useState(false);
  if (q.isLoading) return <Cargando />;
  if (!q.data) return <div className="alert alert-error">{(q.error as Error)?.message ?? 'No se encontró la lista.'}</div>;
  const l: ListaFoto = q.data;
  const conIt = (p: number) => l.itbis ? p : Math.round(p * 1.18);
  const filas = l.filas.map(f => { const u = unir(f.nombre, f.codigo); return { ...f, mio: u?.segura ? u.equipo.precio || null : null, equipo: u?.segura ? u.equipo.nombre : null }; });
  const sube = filas.filter(f => f.precio != null && f.antes != null && f.precio > f.antes), baja = filas.filter(f => f.precio != null && f.antes != null && f.precio < f.antes);
  const nuevos = l.anterior ? filas.filter(f => f.nuevo) : [], iguales = filas.filter(f => f.precio != null && f.antes === f.precio), resto = filas.filter(f => !sube.includes(f) && !baja.includes(f) && !nuevos.includes(f) && !iguales.includes(f));
  const comparables = filas.filter(f => f.mio && f.precio != null);
  const masBaratos = comparables.filter(f => conIt(f.precio!) < f.mio!);
  const mejor = comparables.slice().sort((a, b) => (conIt(a.precio!) - a.mio!) - (conIt(b.precio!) - b.mio!))[0];
  const fuera = filas.filter(f => !f.mio && f.precio != null);
  const borrar = async () => {
    if (!confirm(`¿Borrar la lista de ${l.suplidor} y su ${l.esPdf ? 'PDF' : 'foto'}? Sus precios dejan de entrar en la comparativa.`)) return;
    try { await api.borrarListaFoto(l.id); await qc.invalidateQueries({ queryKey: ['precios'] }); aviso('Lista borrada', 'success'); onVolver(); }
    catch (e) { aviso((e as Error).message, 'error'); }
  };
  const fila = (f: typeof filas[number], tipo: 'sube' | 'baja' | 'nuevo' | 'igual' | 'otro') => {
    const p = f.precio, vs = p != null && f.mio ? pct(conIt(p), f.mio) : null;
    return (
      <tr key={tipo + (f.codigo ?? '') + f.modelo} className="hover:bg-base-200/50">
        <td>{tipo === 'sube' ? <span className="text-error font-bold">▲</span> : tipo === 'baja' ? <span className="text-success font-bold">▼</span> : tipo === 'nuevo' ? <span className="badge badge-info badge-xs">nuevo</span> : <span className="opacity-30">=</span>}</td>
        <td><div className="font-medium">{f.modelo}</div><div className="text-[10px] opacity-50">{[f.codigo && !f.modelo.includes(f.codigo) ? f.codigo : '', f.marca, f.nota].filter(Boolean).join(' · ')}{f.duda && !f.revisada ? <span className="text-warning"> · sin revisar: {f.duda}</span> : ''}</div></td>
        {l.anterior && <td className="text-right num opacity-60">{n(f.antes)}</td>}
        <td className="text-right num font-semibold">{p == null ? <span className="badge badge-ghost badge-sm">{f.agotado ? 'agotado' : 'consultar'}</span> : n(p)}</td>
        {l.anterior && <td className={`text-right num text-xs ${tipo === 'sube' ? 'text-error' : tipo === 'baja' ? 'text-success' : 'opacity-40'}`}>{p != null && f.antes != null && p !== f.antes ? `${p > f.antes ? '+' : ''}${n(p - f.antes)} (${pct(p, f.antes).toFixed(1)}%)` : '—'}</td>}
        <td className="text-xs max-w-52 truncate" title={f.equipo ?? ''}>{f.equipo ?? <span className="opacity-40">no está en tu ERP</span>}</td>
        <td className="text-right num text-xs">{n(f.mio)}</td>
        <td className={`text-right num text-xs ${vs == null || !Math.round(vs) ? 'opacity-60' : vs < 0 ? 'text-success' : 'text-error'}`}>{vs == null ? '—' : `${vs > 0 ? '+' : ''}${Math.round(vs)}%`}</td>
      </tr>);
  };
  return (
    <div className="space-y-4">
      <Encabezado ceja="Precios · Lista guardada" onCerrar={onVolver} titulo={<><span className="inline-flex align-middle mr-2"><Ico n={l.esPdf ? 'archivo' : 'camera'} className="w-7 h-7" /></span>{l.suplidor} · <span className="grad-text">{fechaLarga(l.vigencia)}</span></>}
        sub={l.anterior ? `Comparada con su lista anterior (${fechaLarga(l.anterior.vigencia)}) y con tu ${miPrecio} del ERP.` : `Es la primera lista guardada de este suplidor. Se compara con tu ${miPrecio} del ERP.`}
        extra={<>
          <a className="btn btn-ghost border border-base-300" href={`/api/precios/listas/${l.id}/excel`}><Ico n="download" className="w-4 h-4" />Excel</a>
          {l.conFoto && l.esPdf && <a className="btn btn-ghost border border-base-300" href={`/api/precios/listas/${l.id}/foto`} target="_blank" rel="noopener noreferrer"><Ico n="archivo" className="w-4 h-4" />Ver el PDF</a>}
          {l.conFoto && !l.esPdf && <button className="btn btn-ghost border border-base-300" onClick={() => setVerFoto(true)}><Ico n="camera" className="w-4 h-4" />Ver la foto</button>}
          <button className="btn btn-primary editable" onClick={() => onNueva(l.fuenteId)}><Ico n="camera" className="w-4 h-4" />Lista nueva</button>
          <button className="btn btn-ghost text-error editable" onClick={borrar}>Borrar</button></>} />
      <div className="text-xs opacity-60 -mt-2">Cada suplidor tiene una sola lista: cuando guardas una nueva, reemplaza a esta (los precios de esta quedan solo para ver qué cambió).</div>

      {l.anterior ? <div className="grid gap-3 grid-cols-2 lg:grid-cols-5">
        <Dato t="Subieron" v={<>▲ {sube.length}</>} cls="text-error" /><Dato t="Bajaron" v={<>▼ {baja.length}</>} cls="text-success" />
        <Dato t="Nuevos" v={<>+ {nuevos.length}</>} cls="text-info" /><Dato t="Ya no están" v={<>− {l.quitados.length}</>} /><Dato t="Igual" v={<>= {iguales.length}</>} cls="opacity-70" />
      </div> : <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <Dato t="Filas" v={filas.length} /><Dato t="Con precio" v={filas.filter(f => f.precio != null).length} /><Dato t="Están en tu ERP" v={comparables.length} /><Dato t={`Más baratos que tu ${miPrecio}`} v={masBaratos.length} cls="text-success" />
      </div>}

      {comparables.length > 0 && <div className="rounded-box bg-base-100 border border-base-300 p-4 flex gap-4 items-center flex-wrap">
        <span className="w-10 h-10 rounded-xl bg-success/15 text-success grid place-items-center"><Ico n="tag" /></span>
        <div className="flex-1 text-sm"><b>Para comprar:</b> {masBaratos.length} de {comparables.length} equipos que tienes en el ERP están más baratos que tu {miPrecio}.
          {mejor && conIt(mejor.precio!) < mejor.mio! && <> Donde más ahorras: <b>{mejor.equipo}</b> (RD$ {n(mejor.mio! - conIt(mejor.precio!))} menos, {Math.round(pct(conIt(mejor.precio!), mejor.mio!))}%).</>}
          {fuera.length > 0 && <div className="text-xs opacity-60 mt-1">{fuera.length} modelo(s) no están en tu ERP: {fuera.slice(0, 4).map(f => f.modelo).join(', ')}{fuera.length > 4 ? '…' : ''}. Puede que sean modelos para traer.</div>}
          {!l.itbis && <div className="text-xs opacity-60 mt-1">Los precios de esta lista son sin ITBIS: para comparar se les suma el 18 %.</div>}</div>
        <button className="btn btn-sm btn-primary" onClick={onVolver}>Ver en la comparativa</button>
      </div>}

      <div className="rounded-box bg-base-100 border border-base-300 overflow-x-auto">
        <table className="table table-sm">
          <thead><tr><th></th><th>Modelo</th>{l.anterior && <th className="text-right">Antes ({fechaLarga(l.anterior.vigencia)})</th>}<th className="text-right">{l.anterior ? 'Ahora' : 'Precio'}</th>{l.anterior && <th className="text-right">Cambio</th>}
            <th>Tu equipo</th><th className="text-right">Tu {miPrecio}</th><th className="text-right">vs. tu {miPrecio}</th></tr></thead>
          <tbody>
            {sube.map(f => fila(f, 'sube'))}{baja.map(f => fila(f, 'baja'))}{nuevos.map(f => fila(f, 'nuevo'))}
            {l.quitados.map(qx => <tr key={'q' + (qx.codigo ?? '') + qx.modelo} className="opacity-60"><td><span className="badge badge-ghost badge-xs">ya no está</span></td><td className="line-through">{qx.modelo}</td>
              <td className="text-right num">{n(qx.precio)}</td><td className="text-right">—</td><td /><td /><td /><td /></tr>)}
            {iguales.length > 0 && l.anterior && <tr><td colSpan={8} className="text-[11px] opacity-60 bg-base-200/50">Sin cambio ({iguales.length})</td></tr>}
            {iguales.map(f => fila(f, 'igual'))}{resto.map(f => fila(f, 'otro'))}
          </tbody>
        </table>
      </div>

      {verFoto && <Ampliada src={`/api/precios/listas/${l.id}/foto`} onCerrar={() => setVerFoto(false)} />}
    </div>
  );
}

/* ============================== buscar un modelo ============================== */
export function BuscarModelo({ equipos, unir, miPrecio, onVolver, onAbrir }: { equipos: Equipo[]; unir: Unir; miPrecio: string; onVolver: () => void; onAbrir: (id: number) => void }) {
  const { modulo } = useEstado();
  const [texto, setTexto] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => { const t = setTimeout(() => setQ(texto.trim()), 300); return () => clearTimeout(t); }, [texto]);
  const r = useQuery({ queryKey: ['buscarPrecios', q, modulo], queryFn: () => api.buscarPrecios(q, modulo), enabled: q.length >= 2 });
  const res = r.data ?? [];
  const max = Math.max(1, ...res.map(x => x.precio ?? 0));
  const enUso = res.filter(x => x.enUso && x.precio != null);
  const min = enUso.length ? Math.min(...enUso.map(x => x.precio!)) : null;
  const trozos = q.toLowerCase().split(/\s+/).map(norm).filter(Boolean);
  const erp = q.length >= 2 ? (() => { const u = unir(q); const porTexto = equipos.filter(e => trozos.every(t => norm(e.nombre + e.articulos.map(a => a.codigo).join('')).includes(t))).slice(0, 4);
    return u?.segura && !porTexto.some(e => e.id === u.equipo.id) ? [u.equipo, ...porTexto].slice(0, 4) : porTexto; })() : [];
  return (
    <div className="space-y-4">
      <Encabezado ceja="Precios · Buscar" onCerrar={onVolver} titulo={<>¿Cuánto cuesta un <span className="grad-text">modelo</span>?</>} sub="Busca en todas las listas (fotos, PDF y enlaces), de la más nueva a la más vieja." />
      <label className="input input-lg w-full max-w-2xl"><Ico n="search" className="w-5 h-5 opacity-60" /><input autoFocus className="grow" placeholder="a16 128, iphone 17, redmi note 14…" value={texto} onChange={e => setTexto(e.target.value)} />
        {r.isFetching ? <span className="loading loading-spinner loading-sm" /> : q.length >= 2 && <span className="badge badge-ghost">{res.length} resultado(s)</span>}</label>
      {q.length < 2 ? <div className="text-sm opacity-60">Escribe al menos dos letras.</div> :
      <div className="grid lg:grid-cols-[minmax(0,1fr)_340px] gap-5 items-start">
        <div className="rounded-box bg-base-100 border border-base-300 overflow-x-auto">
          {!res.length ? <div className="p-8 text-center text-sm opacity-60">No está en ninguna lista.</div> :
          <table className="table">
            <thead><tr><th>Suplidor</th><th>Lista</th><th>Como lo escribe</th><th className="text-right">Precio</th><th /></tr></thead>
            <tbody>{res.map((x, k) => (
              <tr key={k} className={`hover:bg-base-200/50 ${x.enUso ? '' : 'opacity-55'} ${x.listaId ? 'cursor-pointer' : ''}`} onClick={() => x.listaId && onAbrir(x.listaId)}>
                <td className="whitespace-nowrap"><span className="inline-flex align-middle mr-1.5 opacity-70"><Ico n={x.via === 'foto' ? 'camera' : 'link'} className="w-4 h-4" /></span><b>{x.fuente}</b></td>
                <td className="text-sm whitespace-nowrap">{x.via === 'foto' ? fechaLarga(x.fecha) : `leída ${x.fecha ? new Date(x.fecha).toLocaleDateString('es-DO', { day: 'numeric', month: 'short' }) : ''}`}{' '}
                  {x.enUso ? <span className="badge badge-xs badge-primary">en uso</span> : <span className="badge badge-xs badge-ghost">anterior</span>}</td>
                <td className="text-sm opacity-80">{x.modelo}{x.codigo && !x.modelo.includes(x.codigo) && <span className="block text-[11px] opacity-60 font-mono">{x.codigo}</span>}</td>
                <td className={`text-right num font-semibold ${x.enUso && x.precio === min ? 'text-success' : ''}`}>{x.enUso && x.precio === min ? '✓ ' : ''}{x.precio == null ? x.agotado ? 'agotado' : 'consultar' : 'RD$ ' + n(x.precio)}</td>
                <td className="w-36"><div className="h-2 rounded bg-base-300"><div className={`h-2 rounded ${x.enUso ? 'bg-primary' : 'bg-base-content/30'}`} style={{ width: `${(x.precio ?? 0) / max * 100}%` }} /></div></td>
              </tr>))}</tbody>
          </table>}
        </div>
        <div className="rounded-box bg-base-100 border border-base-300 p-4 space-y-3">
          <div className="text-[11px] uppercase tracking-wider opacity-60 font-semibold">En tu ERP</div>
          {!erp.length ? <div className="text-sm opacity-60">Ningún equipo de tu lista se parece.</div> : erp.map(e => {
            // el más barato de hoy de ESTE equipo (lo que se une a él), no de toda la búsqueda
            const suyos = enUso.filter(x => { const u = unir(x.modelo, x.codigo); return u?.segura && u.equipo.id === e.id; });
            const m = suyos.length ? suyos.reduce((a, b) => b.precio! < a.precio! ? b : a) : null;
            return (
              <div key={e.id}><div className="font-bold">{e.nombre}</div><div className="text-2xl font-extrabold num">{e.precio ? `RD$ ${n(e.precio)}` : <span className="text-base opacity-60">sin {miPrecio} en tu lista</span>}</div>
                <div className="text-xs">{!m ? <span className="opacity-60">Ningún suplidor lo tiene en su lista de hoy.</span>
                  : !e.precio ? <span>El más barato hoy: {m.fuente}, RD$ {n(m.precio)}</span>
                  : m.precio! < e.precio ? <span className="text-success">El más barato hoy: {m.fuente}, RD$ {n(m.precio)} ({Math.round(pct(m.precio!, e.precio))}%)</span>
                  : <span className="opacity-60">Ningún suplidor está más barato (el mejor: {m.fuente}, RD$ {n(m.precio)}).</span>}</div></div>);
          })}
        </div>
      </div>}
    </div>
  );
}
