"""Grabación a distancia: el navegador del bot corre oculto en esta PC y otra PC lo ve y lo maneja por la app.

- Imagen en vivo con CDP (Page.startScreencast, JPEG). Solo se guarda el ÚLTIMO cuadro, en memoria (nunca en disco),
  y cada cuadro se confirma (Page.screencastFrameAck) para que llegue el siguiente.
- Las acciones (ratón, rueda, teclado, pegar, elegir en una lista, cambiar de pestaña) llegan por HTTP desde otro hilo:
  aquí solo se ENCOLAN. Se hacen en el hilo de trabajo de Playwright (GrabadorWeb._bucle llama a `atender`), con
  page.mouse y page.keyboard: son eventos reales y grabador.js anota los pasos igual que con una persona.
- Lo que se teclea no se guarda ni se registra en ningún sitio.
- Si nadie mira ni actúa durante INACTIVO_S segundos, se llama a `al_inactivo` (cancela y cierra el navegador).
"""

import base64
import os
import queue
import re
import threading
import time

RUTA_JS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "remoto.js")
INACTIVO_S = 300
ANCHO, ALTO = 1366, 850

BOTONES = {"izquierdo": "left", "derecho": "right", "medio": "middle"}
# Teclas que se pueden mandar solas o con modificadores (nombres de Playwright)
TECLAS = {"Enter", "Tab", "Backspace", "Delete", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End",
          "PageUp", "PageDown", "Insert", "Space", "ContextMenu"} | {"F%d" % i for i in range(1, 13)}
MODIFICADORES = ("Control", "Alt", "Shift", "Meta")
RX_TECLA = re.compile(r"^(?:(?:Control|Alt|Shift|Meta)\+){0,3}(?:[A-Za-z0-9]|[\[\]\\;',./`=\-]|%s)$" % "|".join(sorted(TECLAS)))
MAX_TEXTO = 2000


class ErrorRemoto(ValueError):
    pass


def _num(v, minimo, maximo):
    try:
        n = float(v)
    except (TypeError, ValueError):
        raise ErrorRemoto("Coordenada no válida.")
    if n != n:
        raise ErrorRemoto("Coordenada no válida.")
    return max(minimo, min(maximo, n))


def validar_accion(a):
    """Comprueba y limpia una acción que llega de la otra PC. Lanza ErrorRemoto si no vale."""
    if not isinstance(a, dict):
        raise ErrorRemoto("Acción no válida.")
    t = a.get("tipo")
    if t in ("mover", "abajo", "arriba"):
        r = {"tipo": t, "x": _num(a.get("x"), 0, ANCHO), "y": _num(a.get("y"), 0, ALTO)}
        if t != "mover":
            if a.get("boton", "izquierdo") not in BOTONES:
                raise ErrorRemoto("Botón no válido.")
            r["boton"] = a.get("boton", "izquierdo")
            r["n"] = int(_num(a.get("n", 1), 1, 3))
        return r
    if t == "rueda":
        return {"tipo": t, "x": _num(a.get("x"), 0, ANCHO), "y": _num(a.get("y"), 0, ALTO),
                "dx": _num(a.get("dx", 0), -5000, 5000), "dy": _num(a.get("dy", 0), -5000, 5000)}
    if t in ("escribir", "pegar"):
        texto = str(a.get("texto") or "")
        if not texto or len(texto) > MAX_TEXTO:
            raise ErrorRemoto("Texto vacío o demasiado largo.")
        texto = "".join(c for c in texto if c in "\n\t" or ord(c) >= 32)
        return {"tipo": t, "texto": texto}
    if t == "tecla":
        tecla = str(a.get("tecla") or "")
        if not RX_TECLA.match(tecla):
            raise ErrorRemoto("Tecla no permitida.")
        return {"tipo": t, "tecla": tecla}
    if t == "pestana":
        return {"tipo": t, "indice": int(_num(a.get("indice"), 0, 50))}
    if t == "elegir":
        valor = str(a.get("valor") if a.get("valor") is not None else "")
        if len(valor) > 40:
            raise ErrorRemoto("Valor no válido.")
        return {"tipo": t, "id": int(_num(a.get("id"), 1, 10 ** 9)), "valor": valor}
    if t in ("cerrar_eleccion", "atras", "recargar"):
        return {"tipo": t}
    raise ErrorRemoto("Acción desconocida.")


def digitos_fecha(tipo, valor):
    """Lo que se puede teclear en un campo de fecha del navegador, en los órdenes posibles. El navegador oculto muestra
    las fechas como mm/dd/aaaa (no usa el formato español): se prueba ese orden primero y luego dd/mm/aaaa."""
    m = re.fullmatch(r"(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?", valor or "")
    if tipo == "date" and m and not m[4]:
        return [m[2] + m[3] + m[1], m[3] + m[2] + m[1]]
    if tipo == "datetime-local" and m and m[4]:
        return [m[2] + m[3] + m[1] + m[4] + m[5], m[3] + m[2] + m[1] + m[4] + m[5]]
    h = re.fullmatch(r"(\d{2}):(\d{2})", valor or "")
    if tipo == "time" and h:
        return [h[1] + h[2]]
    return []


class SesionRemota:
    def __init__(self, al_inactivo=None, inactivo_s=INACTIVO_S):
        self._acciones = queue.Queue()
        self._acks = queue.Queue()
        self._cond = threading.Condition()
        self._cuadro = None              # (n, jpeg_base64, ancho, alto)
        self._n = 0
        self.activa = 0                  # índice (en grabador.paginas) de la pestaña que se ve
        self._cdp = None
        self._cdp_pagina = None
        self._nuevas = queue.Queue()     # páginas que abrió el ERP (se cambia a ellas en el hilo de trabajo)
        self._eleccion = None            # {tipo: lista|fecha, ..., "_frame": frame} lo que espera respuesta
        self._pestanas = []
        self.contacto = time.monotonic()
        self.terminada = False
        self.inactivo_s = inactivo_s
        self.al_inactivo = al_inactivo or (lambda: None)
        self.aviso = ""
        self._vigia = threading.Thread(target=self._vigilar, name="bot-remoto-vigia", daemon=True)
        self._vigia.start()

    # ------------------------------------------------------------ otros hilos (HTTP)
    def tocar(self):
        self.contacto = time.monotonic()

    def encolar(self, acciones):
        self.tocar()
        limpias = [validar_accion(a) for a in acciones[:200]]
        for a in limpias:
            self._acciones.put(a)
        return len(limpias)

    def cuadro(self, desde=0, espera=15.0):
        """El último cuadro si es más nuevo que `desde` (espera hasta `espera` segundos a que llegue uno)."""
        self.tocar()
        fin = time.monotonic() + espera
        with self._cond:
            while not self.terminada and (self._cuadro is None or self._cuadro[0] <= desde):
                quedan = fin - time.monotonic()
                if quedan <= 0:
                    break
                self._cond.wait(min(quedan, 1.0))
            c = self._cuadro
        if c is None or c[0] <= desde:
            return {"n": desde, "terminada": self.terminada}
        return {"n": c[0], "img": c[1], "ancho": c[2], "alto": c[3], "terminada": self.terminada}

    def estado(self):
        self.tocar()
        e = self._eleccion
        return {"pestanas": list(self._pestanas), "activa": self.activa, "terminada": self.terminada, "aviso": self.aviso,
                "eleccion": {k: v for k, v in e.items() if not k.startswith("_")} if e else None,
                "ancho": ANCHO, "alto": ALTO}

    def terminar(self):
        with self._cond:
            self.terminada = True
            self._cuadro = None          # la imagen no se queda en memoria
            self._cond.notify_all()

    def _vigilar(self):
        while not self.terminada:
            time.sleep(5)
            if not self.terminada and time.monotonic() - self.contacto > self.inactivo_s:
                self.aviso = "Nadie estuvo conectado %d minutos: se canceló la grabación." % (self.inactivo_s // 60)
                try:
                    self.al_inactivo()
                finally:
                    return

    # ------------------------------------------------------------ hilo de trabajo (Playwright)
    def preparar(self, grabador, ctx):
        """Antes de abrir la página: enlace para las listas y fechas, y el script remoto.js."""
        ctx.expose_binding("__botRemoto", lambda origen, d: self._acks.put(("eleccion", origen.get("frame"), origen.get("page"), d)))
        ctx.add_init_script(path=RUTA_JS)

    def pagina_nueva(self, pg):
        """Lo llama GrabadorWeb al aparecer una pestaña o ventana (manejador de evento: solo se encola)."""
        self._nuevas.put(pg)

    def atender(self, grabador):
        """Una vuelta del bucle de grabación: confirma cuadros, cambia de pestaña si hace falta y hace las acciones."""
        if self.terminada:
            return
        self._acks_y_elecciones(grabador)
        vivas = grabador._paginas_vivas()
        if not vivas:
            return
        cambiar = None
        while True:
            try:
                pg = self._nuevas.get_nowait()
            except queue.Empty:
                break
            if not pg.is_closed():
                cambiar = pg                         # el ERP abrió otra pestaña: se muestra (como haría el navegador)
        visibles = [p for p in vivas if not self._interna(p)] or vivas
        if cambiar is not None and self._interna(cambiar):
            cambiar = None                           # p. ej. la lista de descargas que Edge abre como pestaña
        actual = self._pagina(grabador)
        if cambiar is not None and cambiar is not actual:
            self._mostrar(grabador, cambiar)
        elif actual is None or actual.is_closed() or (self._interna(actual) and actual not in visibles):
            self._mostrar(grabador, visibles[-1])
        elif self._cdp is None:
            self._mostrar(grabador, actual)
        self._pestanas = [{"indice": grabador.paginas.index(p), "titulo": self._titulo(p), "url": self._url(p)} for p in visibles]
        hechas = 0
        while hechas < 60:
            try:
                a = self._acciones.get_nowait()
            except queue.Empty:
                break
            hechas += 1
            try:
                self._hacer(grabador, a)
            except Exception as e:  # noqa: BLE001 (una acción que falla no corta la grabación)
                self.aviso = "No se pudo hacer una acción (%s)." % type(e).__name__
        self._acks_y_elecciones(grabador)

    def cerrar(self):
        try:
            if self._cdp is not None:
                self._cdp.send("Page.stopScreencast")
                self._cdp.detach()
        except Exception:  # noqa: BLE001
            pass
        self._cdp = None
        self.terminar()

    # ------------------------------------------------------------ detalles
    @staticmethod
    def _interna(p):
        """Páginas propias del navegador (edge://downloads, chrome://…): no son del ERP y no se muestran."""
        u = SesionRemota._url(p).lower()
        return bool(re.match(r"(edge|chrome|brave|vivaldi|opera|devtools|chrome-extension)://", u))

    @staticmethod
    def _titulo(p):
        try:
            return (p.title() or "")[:80]
        except Exception:  # noqa: BLE001
            return ""

    @staticmethod
    def _url(p):
        try:
            return (p.url or "")[:200]
        except Exception:  # noqa: BLE001
            return ""

    def _pagina(self, grabador):
        try:
            return grabador.paginas[self.activa]
        except IndexError:
            return None

    def _al_cuadro(self, params):
        # Manejador de evento de CDP: solo se guarda el cuadro y se encola la confirmación.
        meta = params.get("metadata") or {}
        with self._cond:
            self._n += 1
            self._cuadro = (self._n, params.get("data") or "", int(meta.get("deviceWidth") or ANCHO), int(meta.get("deviceHeight") or ALTO))
            self._cond.notify_all()
        self._acks.put(("ack", params.get("sessionId")))

    def _mostrar(self, grabador, pg):
        if self._cdp is not None:
            try:
                self._cdp.send("Page.stopScreencast")
                self._cdp.detach()
            except Exception:  # noqa: BLE001
                pass
            self._cdp = None
        self._eleccion = None
        try:
            self.activa = grabador.paginas.index(pg)
        except ValueError:
            return
        try:
            pg.bring_to_front()
        except Exception:  # noqa: BLE001
            pass
        cdp = grabador.contexto.new_cdp_session(pg)
        cdp.on("Page.screencastFrame", self._al_cuadro)
        cdp.send("Page.startScreencast", {"format": "jpeg", "quality": 65, "maxWidth": ANCHO, "maxHeight": ALTO, "everyNthFrame": 1})
        self._cdp, self._cdp_pagina = cdp, pg

    def _acks_y_elecciones(self, grabador):
        while True:
            try:
                item = self._acks.get_nowait()
            except queue.Empty:
                return
            if item[0] == "ack":
                if self._cdp is not None and item[1] is not None:
                    try:
                        self._cdp.send("Page.screencastFrameAck", {"sessionId": item[1]})
                    except Exception:  # noqa: BLE001
                        pass
            elif item[0] == "eleccion":
                _, frame, pg, d = item
                if not isinstance(d, dict) or d.get("tipo") not in ("lista", "fecha"):
                    continue
                if pg is not None and pg is not self._pagina(grabador):
                    continue
                e = {"tipo": d["tipo"], "id": int(d.get("id") or 0), "etiqueta": str(d.get("etiqueta") or "")[:80], "_frame": frame}
                if d["tipo"] == "lista":
                    e["opciones"] = [{"i": int(o.get("i", 0)), "texto": str(o.get("texto") or "")[:120], "deshabilitada": bool(o.get("deshabilitada")),
                                      "grupo": str(o.get("grupo") or "")[:60]} for o in (d.get("opciones") or [])[:500] if isinstance(o, dict)]
                    e["actual"] = int(d.get("actual") if d.get("actual") is not None else -1)
                else:
                    e.update(tipoCampo=str(d.get("tipoCampo") or "date")[:20], valor=str(d.get("valor") or "")[:30],
                             min=str(d.get("min") or "")[:30], max=str(d.get("max") or "")[:30])
                self._eleccion = e

    def _hacer(self, grabador, a):
        pg = self._pagina(grabador)
        if pg is None or pg.is_closed():
            return
        t = a["tipo"]
        if t == "mover":
            pg.mouse.move(a["x"], a["y"])
        elif t == "abajo":
            if a["boton"] == "izquierdo":
                self._eleccion = None                # un clic en otro sitio cierra la lista o el calendario pendiente
            pg.mouse.move(a["x"], a["y"])
            pg.mouse.down(button=BOTONES[a["boton"]], click_count=a["n"])
        elif t == "arriba":
            pg.mouse.move(a["x"], a["y"])
            pg.mouse.up(button=BOTONES[a["boton"]], click_count=a["n"])
        elif t == "rueda":
            pg.mouse.move(a["x"], a["y"])
            pg.mouse.wheel(a["dx"], a["dy"])
        elif t == "escribir":
            pg.keyboard.type(a["texto"])
        elif t == "pegar":
            pg.keyboard.insert_text(a["texto"])
        elif t == "tecla":
            pg.keyboard.press(a["tecla"])
        elif t == "pestana":
            if 0 <= a["indice"] < len(grabador.paginas) and not grabador.paginas[a["indice"]].is_closed() \
                    and not self._interna(grabador.paginas[a["indice"]]):
                self._mostrar(grabador, grabador.paginas[a["indice"]])
        elif t == "atras":
            pg.go_back(wait_until="domcontentloaded", timeout=30000)
        elif t == "recargar":
            pg.reload(wait_until="domcontentloaded", timeout=30000)
        elif t == "cerrar_eleccion":
            self._eleccion = None
        elif t == "elegir":
            self._elegir(pg, a)

    def _elegir(self, pg, a):
        e = self._eleccion
        if not e or e["id"] != a["id"]:
            return
        frame = e.get("_frame") or pg.main_frame
        self._eleccion = None
        if e["tipo"] == "fecha":
            for teclas in digitos_fecha(e.get("tipoCampo"), a["valor"]):
                if not frame.evaluate("id => window.__botRemotoEnfocar(id)", e["id"]):
                    break
                pg.keyboard.type(teclas)                     # como una persona: grabador.js lo anota al salir del campo
                if frame.evaluate("id => window.__botRemotoValor(id)", e["id"]) == a["valor"]:
                    return
        if not frame.evaluate("([id, v]) => window.__botRemotoElegir(id, v)", [e["id"], a["valor"]]):
            self.aviso = "No se pudo poner lo elegido: el campo ya no está en la página."


def jpeg_valido(b64):
    """Para las pruebas: ¿es un JPEG de verdad?"""
    try:
        return base64.b64decode(b64)[:3] == b"\xff\xd8\xff"
    except Exception:  # noqa: BLE001
        return False
