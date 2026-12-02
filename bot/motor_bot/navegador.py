"""Apertura del navegador (los que ya están instalados en este equipo) con un perfil persistente.

Importante: los objetos de la API síncrona de Playwright solo se pueden usar desde el
hilo que los creó.  Quien llame a `abrir_contexto` debe seguir usando el contexto
(y sus páginas) en ese mismo hilo.

v3.7 (instalador): si el navegador elegido no está instalado en este equipo (p. ej. un PC sin Chrome), se usa otro
(Edge primero) con una línea en el registro, y se recuerda para el resto del proceso.

Asistente de Compras: además de Chrome y Edge, se detectan Brave, Vivaldi, Opera y Chromium (todos son de la familia
de Chrome y Playwright los maneja con su ruta).  Firefox se detecta para avisar, pero el bot no lo puede usar: Playwright
solo controla su propia copia de Firefox, no la que instala Mozilla.
"""

import ctypes
import os
import re
import time

# id → (nombre, canal de Playwright o None, [(variable de entorno, ruta relativa)], ejecutable, compatible)
CATALOGO = {
    "msedge": ("Edge", "msedge", [(v, r"Microsoft\Edge\Application") for v in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA")], "msedge.exe", True),
    "chrome": ("Chrome", "chrome", [(v, r"Google\Chrome\Application") for v in ("ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA")], "chrome.exe", True),
    "brave": ("Brave", None, [(v, r"BraveSoftware\Brave-Browser\Application") for v in ("ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA")], "brave.exe", True),
    "vivaldi": ("Vivaldi", None, [(v, r"Vivaldi\Application") for v in ("LOCALAPPDATA", "ProgramFiles", "ProgramFiles(x86)")], "vivaldi.exe", True),
    "opera": ("Opera", None, [("LOCALAPPDATA", r"Programs\Opera"), ("ProgramFiles", "Opera")], "opera.exe", True),
    "opera_gx": ("Opera GX", None, [("LOCALAPPDATA", r"Programs\Opera GX"), ("ProgramFiles", "Opera GX")], "opera.exe", True),
    "chromium": ("Chromium", None, [(v, r"Chromium\Application") for v in ("LOCALAPPDATA", "ProgramFiles")], "chrome.exe", True),
    "firefox": ("Firefox", None, [(v, "Mozilla Firefox") for v in ("ProgramFiles", "ProgramFiles(x86)")], "firefox.exe", False),
}
# ProgId del navegador predeterminado de Windows → id
PROGIDS = (("MSEdge", "msedge"), ("ChromeHTML", "chrome"), ("BraveHTML", "brave"), ("VivaldiHTM", "vivaldi"),
           ("OperaGX", "opera_gx"), ("Opera", "opera"), ("ChromiumHTM", "chromium"), ("Firefox", "firefox"))
NAVEGADORES = {k: v[0] for k, v in CATALOGO.items() if v[4]}       # los que el bot puede usar
PREFERENCIA = ("msedge", "chrome", "brave", "vivaldi", "chromium", "opera", "opera_gx")

_sustituto = {}        # {"chrome": "msedge"} cuando se vio que Chrome no está instalado
_cache = {"t": 0.0, "lista": None}


class ErrorNavegador(RuntimeError):
    pass


# ── Detección ───────────────────────────────────────────────────────────

def _version_archivo(ruta):
    """Versión del .exe (la que muestra Windows en Propiedades → Detalles), o None."""
    try:
        ver = ctypes.windll.version
        tam = ver.GetFileVersionInfoSizeW(ruta, None)
        if not tam:
            return None
        buf = ctypes.create_string_buffer(tam)
        if not ver.GetFileVersionInfoW(ruta, 0, tam, buf):
            return None
        p, n = ctypes.c_void_p(), ctypes.c_uint()
        if not ver.VerQueryValueW(buf, "\\", ctypes.byref(p), ctypes.byref(n)) or not n.value:
            return None
        datos = ctypes.cast(p, ctypes.POINTER(ctypes.c_uint32 * 13)).contents
        ms, ls = datos[4], datos[5]
        return "%d.%d.%d.%d" % (ms >> 16, ms & 0xFFFF, ls >> 16, ls & 0xFFFF)
    except Exception:  # noqa: BLE001 (no es Windows o el .exe no tiene versión)
        return None


def _en_carpeta(base, exe):
    """`base\\exe`, o el de la versión más nueva dentro de `base` (así se instala Opera: base\\140.0.1\\opera.exe)."""
    ruta = os.path.join(base, exe)
    if os.path.isfile(ruta):
        return ruta
    try:
        versiones = sorted((d for d in os.listdir(base) if re.fullmatch(r"\d+(\.\d+)+", d)),
                           key=lambda d: [int(x) for x in d.split(".")], reverse=True)
    except OSError:
        return None
    for d in versiones:
        ruta = os.path.join(base, d, exe)
        if os.path.isfile(ruta):
            return ruta
    return None


def _app_paths(exe):
    try:
        import winreg
    except ImportError:
        return None
    clave = r"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\%s" % exe
    for raiz in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
        for vista in (winreg.KEY_WOW64_64KEY, winreg.KEY_WOW64_32KEY):
            try:
                with winreg.OpenKey(raiz, clave, 0, winreg.KEY_READ | vista) as k:
                    ruta = os.path.expandvars(str(winreg.QueryValue(k, None) or "").strip('"'))
            except OSError:
                continue
            if ruta and os.path.isfile(ruta):
                return ruta
    return None


def buscar_ejecutable(navegador):
    """Ruta del .exe de `navegador` en este equipo (Archivos de programa, AppData\\Local o «App Paths» del registro), o None."""
    if navegador not in CATALOGO:
        return None
    _, _, lugares, exe, _ = CATALOGO[navegador]
    for var, rel in lugares:
        base = os.environ.get(var)
        if base:
            ruta = _en_carpeta(os.path.join(base, rel), exe)
            if ruta:
                return ruta
    if navegador in ("msedge", "chrome", "brave", "vivaldi", "firefox"):   # (opera.exe y chrome.exe se comparten)
        ruta = _app_paths(exe)
        if ruta and (navegador != "chrome" or "google" in ruta.lower()):
            return ruta
    return None


def predeterminado():
    """id del navegador predeterminado de Windows (el que abre los enlaces), o None."""
    try:
        import winreg
        clave = r"Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice"
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, clave) as k:
            progid = str(winreg.QueryValueEx(k, "ProgId")[0])
    except (ImportError, OSError):
        return None
    for prefijo, nav in PROGIDS:
        if progid.lower().startswith(prefijo.lower()):
            return nav
    return None


def detectar(refrescar=False):
    """Los navegadores instalados en este equipo: [{id, nombre, ruta, version, compatible, motivo, predeterminado}]."""
    if not refrescar and _cache["lista"] is not None and time.time() - _cache["t"] < 60:
        return [dict(x) for x in _cache["lista"]]
    pred = predeterminado()
    lista = []
    for nav, (nombre, _canal, _lugares, _exe, compatible) in CATALOGO.items():
        ruta = buscar_ejecutable(nav)
        if not ruta:
            continue
        motivo = None if compatible else ("El bot no puede usar Firefox: solo maneja navegadores de la familia de Chrome "
                                          "(Edge, Chrome, Brave, Vivaldi, Opera).")
        lista.append({"id": nav, "nombre": nombre, "ruta": ruta, "version": _version_archivo(ruta),
                      "compatible": compatible, "motivo": motivo, "predeterminado": nav == pred})
    _cache.update(t=time.time(), lista=lista)
    return [dict(x) for x in lista]


def recomendado():
    """El primero que esté instalado según PREFERENCIA (Edge viene con Windows)."""
    instalados = {x["id"] for x in detectar() if x["compatible"]}
    return next((n for n in PREFERENCIA if n in instalados), "msedge")


# ── Abrir ───────────────────────────────────────────────────────────────

def _como_lanzar(navegador):
    """Opciones de Playwright para abrir `navegador`: su canal (Chrome, Edge) o la ruta del .exe (los demás)."""
    nombre, canal, _l, _e, compatible = CATALOGO[navegador]
    if not compatible:
        raise ErrorNavegador("%s no se puede usar con el bot. Elige Edge, Chrome, Brave, Vivaldi u Opera." % nombre)
    if canal:
        return {"channel": canal}
    ruta = buscar_ejecutable(navegador)
    if not ruta:
        raise ErrorNavegador("%s is not found at this computer" % nombre)    # se trata como «no instalado»
    return {"executable_path": ruta}


def falta_navegador(error):
    """True si el error dice que ese navegador no está instalado («Chromium distribution 'chrome' is not found at …»)."""
    texto = str(error).lower()
    return "is not found at" in texto or ("distribution" in texto and "not found" in texto) or "executable doesn't exist" in texto


def _con_respaldo(lanzar, navegador, log=None):
    """Llama a `lanzar(opciones)`; si el navegador no está instalado, prueba con otro.  Devuelve (resultado, id)."""
    nav = _sustituto.get(navegador, navegador)
    try:
        return lanzar(_como_lanzar(nav)), nav
    except Exception as e:
        if not falta_navegador(e):
            raise
        primero = e
    for otro in PREFERENCIA:
        if otro == nav:
            continue
        try:
            res = lanzar(_como_lanzar(otro))
        except Exception as e2:  # noqa: BLE001
            if falta_navegador(e2):
                continue
            raise
        _sustituto[navegador] = otro
        try:
            (log or print)("%s no está instalado en este equipo: se usa %s." % (NAVEGADORES.get(nav, nav), NAVEGADORES[otro]))
        except Exception:          # noqa: BLE001 (sin consola: pythonw)
            pass
        return res, otro
    _sustituto.pop(navegador, None)
    raise ErrorNavegador("No se encontró ningún navegador que el bot pueda usar (Edge viene con Windows).") from primero


def canal_efectivo(navegador):
    """El navegador que se usa de verdad para `navegador` (otro si ya se vio que este no está instalado)."""
    return _sustituto.get(navegador, navegador)


def _validar(navegador):
    if navegador not in CATALOGO:
        raise ErrorNavegador("Navegador no válido: %s (usa uno de: %s)" % (navegador, ", ".join(NAVEGADORES)))


def lanzar(playwright, navegador="chrome", log=None, **opciones):
    """`playwright.chromium.launch(…)` con el mismo respaldo entre navegadores."""
    _validar(navegador)
    return _con_respaldo(lambda o: playwright.chromium.launch(**o, **opciones), navegador, log)[0]


def probar(navegador):
    """Abre `navegador` oculto, carga una página en blanco y lo cierra.  Devuelve {ok, version, segundos, error}."""
    from playwright.sync_api import sync_playwright
    _validar(navegador)
    inicio = time.time()
    try:
        with sync_playwright() as p:
            nav = p.chromium.launch(headless=True, **_como_lanzar(navegador))
            try:
                pag = nav.new_page()
                pag.goto("about:blank")
                version = nav.version
            finally:
                nav.close()
        return {"ok": True, "version": version, "segundos": round(time.time() - inicio, 1), "error": None}
    except Exception as e:  # noqa: BLE001
        texto = str(e).splitlines()[0] if str(e) else type(e).__name__
        return {"ok": False, "version": None, "segundos": round(time.time() - inicio, 1), "error": texto[:300]}


def abrir_contexto(playwright, carpeta_perfil, navegador="chrome", oculto=False, lento_ms=0, log=None):
    """Abre un contexto persistente (cookies y sesión se conservan en `carpeta_perfil`)."""
    _validar(navegador)
    os.makedirs(carpeta_perfil, exist_ok=True)
    opciones = dict(
        headless=bool(oculto),
        accept_downloads=True,
        slow_mo=lento_ms or 0,
        args=["--disable-blink-features=AutomationControlled"],
        ignore_default_args=["--enable-automation"],
        locale="es-ES",
    )
    if oculto:
        opciones["viewport"] = {"width": 1366, "height": 850}
    else:
        opciones["no_viewport"] = True
        opciones["args"].append("--start-maximized")
    try:
        return _con_respaldo(
            lambda o: playwright.chromium.launch_persistent_context(carpeta_perfil, **o, **opciones),
            navegador, log)[0]
    except ErrorNavegador:
        raise
    except Exception as e:
        msg = str(e).splitlines()[0] if str(e) else type(e).__name__
        nav = canal_efectivo(navegador)
        raise ErrorNavegador(
            "No se pudo abrir %s: %s. Comprueba que está instalado y que no hay otra ventana del bot "
            "usando el mismo perfil (%s)." % (NAVEGADORES.get(nav, nav), msg, carpeta_perfil)) from e
