/* Grabación a distancia: se inyecta (además de grabador.js) solo cuando el navegador del bot está oculto y se maneja
 * desde la página /grabar-remoto de otra PC.
 *
 * Las listas desplegables (<select>) y los calendarios propios del navegador (input date/time) se dibujan fuera de la
 * página y NO salen en la imagen en vivo. Por eso, al pulsar en uno de ellos:
 *  - no se abre la ventanita del navegador (se cancela el mousedown, que sí es un evento real: el clic se graba igual),
 *  - se avisa a Python con window.__botRemoto({tipo: 'lista' | 'fecha', ...}) y la otra PC muestra las opciones,
 *  - lo elegido vuelve con window.__botRemotoElegir(id, valor): se pone el valor, se lanzan input/change para la web
 *    y __botRemotoCambio (grabador.js) anota el paso «seleccionar» o «escribir».
 * No se envía nada de lo que se teclea.
 */
(() => {
  if (window.__botRemotoListo) return;
  window.__botRemotoListo = true;
  const TIPOS_FECHA = ['date', 'datetime-local', 'month', 'week', 'time'];
  const elementos = new Map();
  let siguiente = 1;
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const idDe = (el) => { for (const [k, v] of elementos) if (v === el) return k; const k = siguiente++; elementos.set(k, el); return k; };
  const avisar = (d) => { try { if (typeof window.__botRemoto === 'function') Promise.resolve(window.__botRemoto(d)).catch(() => {}); } catch (e) { /* sin enlace */ } };
  const esLista = (el) => el && el.tagName === 'SELECT' && !el.multiple && (Number(el.size) || 0) <= 1 && !el.disabled;
  const esFecha = (el) => el && el.tagName === 'INPUT' && TIPOS_FECHA.includes((el.type || '').toLowerCase()) && !el.disabled && !el.readOnly;
  const etiqueta = (el) => {
    try { if (el.labels && el.labels[0]) return norm(el.labels[0].textContent).slice(0, 80); } catch (e) { /* sin etiqueta */ }
    return norm(el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('placeholder') || el.name || el.id || '').slice(0, 80);
  };

  window.addEventListener('mousedown', (e) => {
    if (!e.isTrusted || e.button !== 0) return;
    const p = e.composedPath(); const el = p.length ? p[0] : e.target;
    if (esLista(el)) {
      e.preventDefault();
      el.focus();
      const opciones = Array.from(el.options).slice(0, 500).map((o, i) => ({ i, texto: norm(o.textContent).slice(0, 120), deshabilitada: !!o.disabled, grupo: o.parentElement && o.parentElement.tagName === 'OPTGROUP' ? norm(o.parentElement.label) : '' }));
      avisar({ tipo: 'lista', id: idDe(el), etiqueta: etiqueta(el), opciones, actual: el.selectedIndex });
    } else if (esFecha(el)) {
      e.preventDefault();
      el.focus();
      avisar({ tipo: 'fecha', id: idDe(el), etiqueta: etiqueta(el), tipoCampo: (el.type || '').toLowerCase(), valor: el.value, min: el.min || '', max: el.max || '' });
    }
  }, true);

  const lanzar = (el) => {
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  /** Pone lo elegido en la otra PC. Devuelve true si se pudo. */
  window.__botRemotoElegir = (id, valor) => {
    const el = elementos.get(id);
    if (!el || !el.isConnected) return false;
    if (esLista(el)) {
      const i = Number(valor);
      if (!(i >= 0 && i < el.options.length) || el.options[i].disabled) return false;
      if (el.selectedIndex !== i) { el.selectedIndex = i; lanzar(el); if (window.__botRemotoCambio) window.__botRemotoCambio(el); }
      return true;
    }
    if (esFecha(el)) {
      el.focus();
      el.value = String(valor);
      if (el.value !== String(valor)) return false;
      lanzar(el);
      if (window.__botRemotoCambio) window.__botRemotoCambio(el);
      return true;
    }
    return false;
  };
  /** El valor actual de un campo de fecha (para saber si al teclear quedó bien). */
  window.__botRemotoValor = (id) => { const el = elementos.get(id); return el && el.isConnected ? el.value : null; };
  /** Enfoca el campo (antes de teclear la fecha). */
  window.__botRemotoEnfocar = (id) => { const el = elementos.get(id); if (!el || !el.isConnected) return false; el.focus(); return document.activeElement === el; };
})();
