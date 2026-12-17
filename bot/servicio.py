"""Bot del ERP del Asistente de Compras: graba los pasos en el ERP y los repite para descargar los reportes.

Es lo mismo que hace el sistema de distribución de Luis (su `servicios/bot.py`), con el mismo motor
(`motor_bot`, Playwright con el Chrome o el Edge de esta PC). La app (Node) arranca este servicio y le habla
por http://127.0.0.1:<BOT_PUERTO> con una clave (BOT_TOKEN), así ninguna otra página puede usarlo.

- «Agregar reporte»: abre una ventana del navegador y graba lo que el usuario hace en ella.
- «Descargar»: repite los pasos de los reportes elegidos (solo cuando se pulsa).
- Pausar / Continuar / Cancelar mientras descarga.
- Cada archivo se deja en la carpeta de entrada (app/data/entrada) con un .json al lado que dice qué es
  (ventas, existencia o lista de precios), de qué módulo y de qué fechas. La app lo carga solo.

Las contraseñas NUNCA se guardan aquí: van al Administrador de credenciales de Windows (motor_bot/secretos.py).
"""

import copy
import datetime as dt
import json
import os
import re
import shutil
import sys
import threading
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("BOTWEB_SIN_AVISOS", "1")  # los avisos se ven en la web, no como notificaciones de Windows

from motor_bot import RAIZ  # noqa: E402
from motor_bot import navegador as mod_nav  # noqa: E402
from motor_bot import plantillas  # noqa: E402

RAIZ_P = Path(RAIZ)
ENTRADA_DEFECTO = Path(os.environ.get("CARPETA_ENTRADA") or RAIZ_P.parent / "entrada")


def carpeta_entrada() -> Path:
    """Donde se dejan los Excel que baja el bot (la app los toma de ahí). Se puede cambiar desde la app."""
    c = _leer(CONFIG, {}).get("carpeta_entrada") if CONFIG.exists() else None
    return Path(c) if c else ENTRADA_DEFECTO
CONFIG = RAIZ_P / "reportes.json"
HISTORIAL = RAIZ_P / "descargas.json"
TOKEN = os.environ.get("BOT_TOKEN", "")
PUERTO = int(os.environ.get("BOT_PUERTO", "5186"))
LIMITE_MINUTOS = 15

TIPOS = {"ventas": "Ventas", "existencia": "Existencia", "precios": "Lista de precios"}
MODULOS = {"ep": "Equipos propios", "claro": "Claro", "acc": "Accesorios"}
DEFECTO = {"navegador": None, "ver_navegador": False, "lento": False, "reportes": [], "siguiente_id": 1}

_ocupado = threading.Lock()   # una sola cosa a la vez: grabar o descargar
_archivo = threading.Lock()   # escribir reportes.json / descargas.json
_estado: dict = {}
_cancelar = threading.Event()
_pausa = threading.Event()
_peticion = None
_grabador = None
_remoto = None                # SesionRemota mientras se graba desde otra PC (/grabar-remoto)
_probando = threading.Lock()


def ahora() -> str:
    return dt.datetime.now().isoformat(timespec="seconds")


# ── Configuración y reportes ────────────────────────────────────────────

def _leer(ruta: Path, defecto):
    try:
        return json.loads(ruta.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return copy.deepcopy(defecto)


def _escribir(ruta: Path, datos) -> None:
    ruta.parent.mkdir(parents=True, exist_ok=True)
    tmp = ruta.with_suffix(".tmp")
    tmp.write_text(json.dumps(datos, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, ruta)


def config() -> dict:
    with _archivo:
        cfg = {**DEFECTO, **_leer(CONFIG, DEFECTO)}
    cfg["reportes"] = [r for r in cfg.get("reportes") or [] if isinstance(r.get("flujo"), dict)]
    if cfg.get("navegador") not in mod_nav.NAVEGADORES:
        cfg["navegador"] = mod_nav.recomendado()
    return cfg


def nav_de(cfg: dict, r: dict | None) -> str:
    """El navegador de un reporte: el suyo si se eligió uno, si no el general."""
    propio = (r or {}).get("navegador")
    return propio if propio in mod_nav.NAVEGADORES else cfg["navegador"]


def guardar(cfg: dict) -> None:
    with _archivo:
        _escribir(CONFIG, cfg)


def _reporte(cfg: dict, rid: int) -> dict:
    for r in cfg["reportes"]:
        if r["id"] == rid:
            return r
    raise LookupError(f"No existe el reporte {rid}.")


def _perfil(rid: int, nav: str) -> str:
    """Perfil del navegador de cada reporte (uno por navegador): guarda la sesión del ERP entre descargas."""
    p = RAIZ_P / "perfiles" / nav / f"reporte_{rid}"
    p.mkdir(parents=True, exist_ok=True)
    return str(p)


def nombre_archivo(tipo: str | None, modulo: str | None) -> str:
    """Nombre con el que se guarda lo que baja («ventas_ep 2026-11-30.xlsx»): la app lo reconoce también por el nombre."""
    return "_".join(x for x in (tipo or "reporte", modulo or "") if x)


def _aplicar_nombre(flujo: dict, base: str) -> dict:
    descargas = [p for p in flujo.get("pasos", []) if p.get("tipo") == "descargar"]
    for p in descargas:
        p["nombre"] = f"{base} - {{nombre}} {{hoy:%Y-%m-%d}}{{ext}}" if len(descargas) > 1 else f"{base} {{hoy:%Y-%m-%d}}{{ext}}"
    return flujo


def _paso_legible(p: dict) -> dict:
    """Un paso grabado, en palabras. Nunca se muestran contraseñas."""
    tipo = p.get("tipo", "")
    objetivo = p.get("objetivo") or ""
    if re.fullmatch(r"[\w$.:#\-\[\]]+", objetivo) and re.search(r"[_$]|\d{2,}|^input", objetivo) and not objetivo.isdigit():
        objetivo = "un campo de la página"
    if tipo == "abrir_url":
        texto = f"Abrir {urlparse(p.get('url', '')).netloc or 'la página'}"
    elif tipo == "iniciar_sesion":
        campos = [c.get("etiqueta", "") for c in p.get("campos", [])]
        texto = f"Iniciar sesión en {p.get('sitio', 'el sitio')} ({', '.join(campos)}; la contraseña está guardada en Windows)"
    elif tipo == "clic":
        texto = f"Clic en «{objetivo}»"
    elif tipo == "escribir":
        valor = "••••" if "{secreto:" in str(p.get("valor", "")) else p.get("valor", "")
        if isinstance(valor, str) and "{" in valor and "{secreto:" not in valor:
            try:
                valor = f"{valor} (hoy: {plantillas.renderizar(valor)})"
            except Exception:  # noqa: BLE001
                pass
        texto = f"Escribir «{valor}» en «{objetivo}»"
    elif tipo == "elegir_opcion":
        valor = "la más reciente" if p.get("estrategia") == "mas_reciente" else f"«{p.get('valor') or p.get('etiqueta', '')}»"
        texto = f"Elegir {valor} en {objetivo or 'la lista'}"
    elif tipo == "descargar":
        texto = f"Descargar con «{objetivo or 'el botón'}»"
    else:
        texto = f"{tipo.replace('_', ' ').capitalize()} {objetivo}".strip()
    return {"tipo": tipo, "texto": texto.replace("«un campo de la página»", "un campo de la página"), "desactivado": bool(p.get("desactivado"))}


def periodo_de(r: dict, hoy: dt.date | None = None) -> tuple[str | None, str | None]:
    """El período que baja un reporte: el de las fechas que se escribieron al grabar o, si el ERP las eligió con
    clics (y no se pudieron leer), el que se indicó a mano. En el ERP (facturación) se eligen los «Meses»: con N meses
    el ERP pone Desde = día 1 del mes de hace N-1 meses y Hasta = hoy (6 meses el 1/12 → 1/07 a 1/12).
    Se acepta también la forma vieja «desde hace N días hasta ayer/hoy»."""
    desde, hasta = fechas_del_flujo(r["flujo"], hoy)
    rel = r.get("periodo_rel")
    if (not desde or not hasta) and rel:
        desde, hasta = periodo_relativo(rel, hoy or dt.date.today())
    return desde, hasta


def periodo_relativo(rel: dict, hoy: dt.date) -> tuple[str, str]:
    if rel.get("meses"):
        n = int(rel["meses"])
        m = hoy.year * 12 + (hoy.month - 1) - (n - 1)
        return dt.date(m // 12, m % 12 + 1, 1).isoformat(), hoy.isoformat()
    fin = hoy - dt.timedelta(days=1) if rel.get("hasta") != "hoy" else hoy
    return (fin - dt.timedelta(days=int(rel.get("dias", 118)) - 1)).isoformat(), fin.isoformat()


def _publico(r: dict) -> dict:
    pasos = r["flujo"].get("pasos", [])
    desde, hasta = periodo_de(r)
    return {
        "id": r["id"], "nombre": r["nombre"], "tipo": r.get("tipo"), "modulo": r.get("modulo"), "url": r.get("url", ""),
        "activo": r.get("activo", True), "creado": r.get("creado"), "modificado": r.get("modificado"),
        "navegador": r.get("navegador") if r.get("navegador") in mod_nav.NAVEGADORES else None,
        "reconocido": bool(r.get("reconocido")),
        "pasos": [_paso_legible(p) for p in pasos], "descarga": any(p.get("tipo") == "descargar" for p in pasos),
        "periodo": {"desde": desde, "hasta": hasta} if desde or hasta else None, "periodo_rel": r.get("periodo_rel"),
    }


def estado() -> dict:
    cfg = config()
    with _archivo:
        hist = _leer(HISTORIAL, [])
    return {
        "navegador": cfg["navegador"], "ver_navegador": cfg["ver_navegador"], "lento": bool(cfg.get("lento")),
        "navegadores": mod_nav.detectar(), "recomendado": mod_nav.recomendado(), "carpeta_entrada": str(carpeta_entrada()),
        "reportes": [_publico(r) for r in cfg["reportes"]], "ocupado": _ocupado.locked(), "descargas": hist[:30],
        "tipos": TIPOS, "modulos": MODULOS,
    }


def configurar(valores: dict) -> dict:
    cfg = config()
    if "navegador" in valores:
        cfg["navegador"] = _nav_valido(valores["navegador"])
    if "ver_navegador" in valores:
        cfg["ver_navegador"] = bool(valores["ver_navegador"])
    if "lento" in valores:
        cfg["lento"] = bool(valores["lento"])
    if "carpeta_entrada" in valores:
        c = str(valores["carpeta_entrada"] or "").strip()
        if c:
            Path(c).mkdir(parents=True, exist_ok=True)
        cfg["carpeta_entrada"] = c or None
    guardar(cfg)
    return estado()


def _nav_valido(nav) -> str:  # noqa: ANN001
    """Solo navegadores que el bot puede usar y que están instalados en este equipo."""
    instalados = {x["id"] for x in mod_nav.detectar() if x["compatible"]}
    if nav not in instalados:
        raise ValueError(f"Ese navegador no está instalado en esta PC o el bot no lo puede usar ({nav}).")
    return nav


def navegadores(refrescar: bool = False) -> list:
    return mod_nav.detectar(refrescar)


def probar_navegador(nav: str) -> dict:
    nav = _nav_valido(nav)
    if not _probando.acquire(blocking=False):
        raise RuntimeError("Ya se está probando un navegador.")
    try:
        return {"navegador": nav, **mod_nav.probar(nav)}
    finally:
        _probando.release()


def editar_reporte(rid: int, valores: dict) -> dict:
    cfg = config()
    r = _reporte(cfg, rid)
    if "nombre" in valores:
        nombre = str(valores["nombre"] or "").strip()
        if not nombre:
            raise ValueError("El reporte necesita un nombre.")
        r["nombre"] = r["flujo"]["nombre"] = nombre[:80]
    if valores.get("tipo") in TIPOS:
        r["tipo"] = valores["tipo"]
    if "modulo" in valores:
        r["modulo"] = valores["modulo"] if valores["modulo"] in MODULOS else None
    if "activo" in valores:
        r["activo"] = bool(valores["activo"])
    if "navegador" in valores:
        r["navegador"] = _nav_valido(valores["navegador"]) if valores["navegador"] else None
    if "periodo_rel" in valores:
        v = valores["periodo_rel"]
        if v and v.get("meses") is not None:
            meses = int(v.get("meses") or 0)
            if not 1 <= meses <= 120:
                raise ValueError("Pon cuántos meses eliges en el ERP (1 o más).")
            r["periodo_rel"] = {"meses": meses}
        elif v:
            dias = int(v.get("dias") or 0)
            if not 1 <= dias <= 730:
                raise ValueError("Los días del período van de 1 a 730.")
            r["periodo_rel"] = {"dias": dias, "hasta": "hoy" if v.get("hasta") == "hoy" else "ayer"}
        else:
            r.pop("periodo_rel", None)
    _aplicar_nombre(r["flujo"], nombre_archivo(r.get("tipo"), r.get("modulo")))
    r["modificado"] = ahora()
    guardar(cfg)
    return _publico(r)


def limpiar_todo() -> dict:
    """«Borrar datos»: quita todos los reportes grabados (quedan en la papelera), su historial y los perfiles del navegador.
    El navegador elegido y las opciones se quedan."""
    if _ocupado.locked():
        raise RuntimeError("El bot está grabando o descargando: espera a que termine.")
    cfg = config()
    papelera = RAIZ_P / "papelera"
    papelera.mkdir(parents=True, exist_ok=True)
    if cfg["reportes"]:
        (papelera / f"todos_{dt.datetime.now():%Y%m%d_%H%M%S}.json").write_text(json.dumps(cfg["reportes"], ensure_ascii=False, indent=2), encoding="utf-8")
    n = len(cfg["reportes"])
    cfg["reportes"] = []
    guardar(cfg)
    with _archivo:
        _escribir(HISTORIAL, [])
    for d in ("perfiles", "descargas", "rechazados"):
        shutil.rmtree(RAIZ_P / d, ignore_errors=True)
    _estado.clear()
    return {"reportes": n}


def borrar_reporte(rid: int) -> None:
    """Lo quita de la lista. Sus pasos se guardan en data/bot/papelera por si hay que recuperarlos."""
    if _ocupado.locked() and _estado.get("reporte_id") == rid:
        raise RuntimeError("Ese reporte se está usando ahora mismo.")
    cfg = config()
    r = _reporte(cfg, rid)
    papelera = RAIZ_P / "papelera"
    papelera.mkdir(parents=True, exist_ok=True)
    (papelera / f"reporte_{rid}_{dt.datetime.now():%Y%m%d_%H%M%S}.json").write_text(json.dumps(r, ensure_ascii=False, indent=2), encoding="utf-8")
    cfg["reportes"] = [x for x in cfg["reportes"] if x["id"] != rid]
    guardar(cfg)
    for carpeta in (RAIZ_P / "perfiles").glob(f"*/reporte_{rid}"):
        shutil.rmtree(carpeta, ignore_errors=True)


# ── Fechas que pide el reporte (para saber de qué período es lo que baja) ──

_FMT = [(re.compile(r"\b(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})\b"), "dmy"), (re.compile(r"\b(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})\b"), "ymd")]


def _fecha(texto: str) -> dt.date | None:
    for rx, orden in _FMT:
        m = rx.search(texto or "")
        if m:
            a, b, c = (int(x) for x in m.groups())
            try:
                return dt.date(c, b, a) if orden == "dmy" else dt.date(a, b, c)
            except ValueError:
                return None
    return None


def fechas_del_flujo(flujo: dict, hoy: dt.date | None = None) -> tuple[str | None, str | None]:
    """Las fechas que el reporte escribe hoy (las que se mueven solas, como {ayer} o {dias:-90}): (desde, hasta)."""
    fechas = []
    for p in flujo.get("pasos", []):
        if p.get("tipo") != "escribir" or p.get("desactivado"):
            continue
        valor = str(p.get("valor") or "")
        if "{secreto:" in valor:
            continue
        try:
            texto = plantillas.renderizar(valor, hoy=hoy) if "{" in valor else valor
        except Exception:  # noqa: BLE001
            continue
        f = _fecha(texto)
        if f:
            fechas.append(f)
    if not fechas:
        return None, None
    return min(fechas).isoformat(), max(fechas).isoformat()


# ── Datos de acceso (usuarios; las contraseñas van a Windows) ───────────

def _accesos():  # noqa: ANN202
    from motor_bot.accesos import AccesosMemoria

    class AccesosArchivo(AccesosMemoria):
        ruta = RAIZ_P / "accesos.json"

        def __init__(self) -> None:
            super().__init__()
            try:
                for d in json.loads(self.ruta.read_text(encoding="utf-8")):
                    self.datos[(d["host"], d["clave"])] = d
            except (OSError, ValueError, KeyError):
                pass

        def _escribir(self) -> None:
            _escribir(self.ruta, list(self.datos.values()))

        def guardar_acceso(self, *a, **k) -> None:  # noqa: ANN002, ANN003
            super().guardar_acceso(*a, **k)
            self._escribir()

        def borrar_acceso(self, *a, **k) -> None:  # noqa: ANN002, ANN003
            super().borrar_acceso(*a, **k)
            self._escribir()

    return AccesosArchivo()


# ── Lo que está pasando ahora (la web lo consulta cada segundo) ─────────

def progreso() -> dict:
    e = {k: (list(v) if isinstance(v, deque) else v) for k, v in _estado.items()}
    e["ocupado"] = _ocupado.locked()
    e["pausado"] = _pausa.is_set()
    if _peticion is not None and not _peticion.evento.is_set():
        s = _peticion.solicitud
        e["acceso"] = {"sitio": s.get("host"), "mensaje": s.get("mensaje"),
                       "campos": [{**c, "valor": "" if c.get("tipo") == "clave" else c.get("valor", "")} for c in s.get("campos", [])]}
    return e


def _linea(texto: str) -> None:
    if "→" in texto:  # las líneas «→ valor» pueden llevar lo escrito en el ERP
        return
    _estado.setdefault("lineas", deque(maxlen=60)).append(str(texto).strip()[:300])


# ── Grabar («Agregar reporte») ──────────────────────────────────────────

# ── Reconocer lo que bajó (por sus columnas, como la carpeta de entrada) ──

def identificar(ruta: Path) -> dict:
    """Qué es un Excel del ERP: {'tipo': ventas|existencia|precios|None, 'leido': bool, 'ep': n, 'otros': n}.
    ep/otros: cuántos artículos empiezan con «EP» (Equipos propios) y cuántos no (sirve para ver el módulo)."""
    if ruta.suffix.lower() != ".xlsx":
        return {"tipo": None, "leido": False}
    try:
        import openpyxl
        wb = openpyxl.load_workbook(ruta, read_only=True, data_only=True)
    except Exception:  # noqa: BLE001 (no es un Excel de verdad o está dañado)
        return {"tipo": None, "leido": False}
    try:
        for ws in wb.worksheets:
            filas = []
            for i, fila in enumerate(ws.iter_rows(values_only=True)):
                if i >= 600:
                    break
                filas.append(["" if c is None else str(c).strip() for c in fila])
            if not filas:
                continue
            primera = [c.lower() for c in filas[0]]
            if "articulo_descrip" in primera and "importe" in primera:
                return {"tipo": "precios", "leido": True}
            for k, cab in enumerate(filas[:10]):
                tipo = ("existencia" if any(re.fullmatch(r"mod\.?", c, re.I) for c in cab)
                        else "ventas" if any(re.fullmatch(r"art[íi]culo\s*cod\.?", c, re.I) for c in cab) else None)
                if not tipo:
                    continue
                col = next((j for j, c in enumerate(cab) if re.fullmatch(r"modelo|art[íi]culo", c, re.I)), None)
                ep = otros = 0
                if col is not None:
                    for fila in filas[k + 1:]:
                        nombre = re.sub(r"^\d+\s+", "", fila[col] if col < len(fila) else "")
                        if not nombre or nombre.lower() == "total":
                            continue
                        if re.match(r"\s*EP[\s-]", nombre, re.I):
                            ep += 1
                        else:
                            otros += 1
                return {"tipo": tipo, "leido": True, "ep": ep, "otros": otros}
        return {"tipo": None, "leido": True}
    finally:
        wb.close()


def no_corresponde(tipo: str | None, modulo: str | None, ident: dict) -> str | None:
    """Por qué lo que bajó no es lo que este reporte tiene que traer (o None si cuadra o no se puede saber)."""
    if not ident.get("leido"):
        return None
    t = ident.get("tipo")
    if t is None:
        return ("Lo que bajó no es ningún reporte que la app conozca (ni ventas, ni existencia, ni la lista de precios). "
                "Revisa que en el ERP se exportó el reporte correcto.")
    if tipo and t != tipo:
        return f"Lo que bajó no corresponde a este reporte: tenía que ser «{TIPOS[tipo]}» y el archivo es «{TIPOS[t]}»."
    if t == "existencia" and modulo in ("ep", "claro") and ident.get("ep", 0) + ident.get("otros", 0) > 0:
        if modulo == "ep" and ident.get("ep", 0) == 0:
            return "La existencia que bajó no trae Equipos propios (ningún artículo empieza con «EP»): parece de Claro."
        if modulo == "claro" and ident.get("otros", 0) == 0:
            return "La existencia que bajó solo trae Equipos propios («EP»): no es la de Claro."
    return None


def texto_ident(ident: dict, modulo: str | None) -> str:
    t = ident.get("tipo")
    if not t:
        return "No se reconoce" if ident.get("leido") else "No se pudo abrir (¿es un Excel .xlsx?)"
    return TIPOS[t] + (f" · {MODULOS[modulo]}" if modulo and t != "precios" else "")


def grabar(datos: dict) -> dict:
    global _remoto
    url = str(datos.get("url") or "").strip()
    if not re.match(r"https?://", url):
        raise ValueError("Escribe la dirección de la página donde empieza el reporte (https://…).")
    tipo = datos.get("tipo") if datos.get("tipo") in TIPOS else None
    modulo = datos.get("modulo") if datos.get("modulo") in MODULOS else None
    nav_pedido = _nav_valido(datos["navegador"]) if datos.get("navegador") else None
    esperado = datos.get("esperado") if datos.get("esperado") in TIPOS else None   # «Grabar Ventas»: tiene que bajar ventas
    remoto = datos.get("remoto") is True         # desde otra PC: navegador oculto y manejado por /grabar-remoto
    if remoto and _url_prohibida(url):
        raise ValueError("Esa dirección no se puede grabar: apunta a esta misma app o al bot.")
    if not _ocupado.acquire(blocking=False):
        raise RuntimeError("El bot ya está ocupado (grabando o descargando).")
    try:
        cfg = config()
        if datos.get("id"):
            previo = _reporte(cfg, int(datos["id"]))
            rid, nombre = previo["id"], datos.get("nombre") or previo["nombre"]
            tipo, modulo = tipo or previo.get("tipo"), modulo or previo.get("modulo")
            nav_pedido = nav_pedido or previo.get("navegador")
            nombre_auto = False
        else:
            nombre = str(datos.get("nombre") or "").strip()
            rid = int(cfg["siguiente_id"])
            nombre = nombre or f"Reporte {rid}"   # se le pone el nombre de lo que baje
            nombre_auto = not str(datos.get("nombre") or "").strip()
            cfg["siguiente_id"] = rid + 1
            guardar(cfg)
    except Exception:
        _ocupado.release()
        raise

    _cancelar.clear()
    _estado.clear()
    nav = nav_pedido if nav_pedido in mod_nav.NAVEGADORES else cfg["navegador"]
    _estado.update(modo="grabando", reporte_id=rid, reporte=nombre, pasos=[], inicio=ahora(), lineas=deque(maxlen=60),
                   navegador=mod_nav.NAVEGADORES.get(nav, nav), remoto=remoto)
    if remoto:
        _linea("Abriendo el navegador del bot… Haz en la imagen lo mismo que haces para sacar el reporte y descárgalo. Al terminar, pulsa «Terminar y guardar».")
    else:
        _linea("Abriendo el navegador… Haz en esa ventana lo mismo que haces para sacar el reporte y descárgalo. Al terminar, cierra la ventana o pulsa «Terminar».")

    if remoto:
        from motor_bot.remoto import SesionRemota
        _remoto = SesionRemota(al_inactivo=lambda: cancelar(por="inactividad"))
    carpeta = RAIZ_P / "descargas" / "grabacion" / f"reporte_{rid}"
    shutil.rmtree(carpeta, ignore_errors=True)
    carpeta.mkdir(parents=True, exist_ok=True)

    def reconocer() -> dict | None:
        """Lo último que bajó en esta grabación, reconocido."""
        archivos = sorted((a for a in carpeta.iterdir() if a.is_file()), key=lambda a: a.stat().st_mtime)
        if not archivos:
            return None
        ident = identificar(archivos[-1])
        mod = modulo if ident.get("tipo") != "precios" else None
        return {"archivo": archivos[-1].name, "tipo": ident.get("tipo"), "texto": texto_ident(ident, mod),
                "problema": no_corresponde(None, modulo, ident), "ident": ident}

    def trabajo() -> None:
        global _grabador, _remoto
        nonlocal nombre, tipo
        try:
            from motor_bot.flujo import Flujo
            from motor_bot.grabador_web import GrabadorWeb
            flujo = Flujo(nombre=nombre, url=url)
        except Exception as e:  # noqa: BLE001 (que nunca se quede «grabando» sin hacer nada)
            _estado.update(resultado="error", mensaje=f"No se pudo empezar a grabar: {e}"[:400], fin=ahora())
            if _remoto is not None:
                _remoto.terminar()
            _ocupado.release()
            return

        def al_evento(t: str, **d) -> None:  # noqa: ANN003
            if t in ("paso", "paso_actualizado"):
                _estado["pasos"] = [_paso_legible(p.a_dict()) for p in flujo.pasos]
            elif t == "estado" and d.get("texto"):
                _linea(d["texto"])
                if d["texto"].startswith("Grabando"):
                    _estado["abierto"] = True
                if "Descarga detectada" in d["texto"]:
                    try:
                        visto = reconocer()
                        if visto:
                            _estado["descarga"] = {k: v for k, v in visto.items() if k != "ident"}
                    except Exception:  # noqa: BLE001
                        pass

        try:
            _grabador = GrabadorWeb(flujo, _perfil(rid, nav), navegador=nav, oculto=False, al_evento=al_evento,
                                    fechas_automaticas=True, carpeta_descargas_grabacion=str(carpeta),
                                    accesos=_accesos(), remoto=_remoto)
            _grabador.grabar(url)
            _estado["pasos"] = [_paso_legible(p.a_dict()) for p in flujo.pasos]
            if _cancelar.is_set():
                por_inactividad = _estado.get("cancelado_por") == "inactividad"
                _estado.update(resultado="cancelada", mensaje="Nadie estuvo conectado 5 minutos: se canceló la grabación y se cerró "
                                                              "el navegador. No se guardó nada." if por_inactividad
                               else "Grabación cancelada: no se guardó nada.")
                return
            if len(flujo.pasos) <= 1:
                _estado.update(resultado="vacia", mensaje="No se grabó ningún paso (solo se abrió la página). No se guardó.")
                return
            # qué bajó: eso es lo que trae el reporte (ya no se pregunta)
            visto = reconocer()
            aviso = ""
            tipo_final, nombre_final = tipo, nombre
            if visto and visto["tipo"]:
                if tipo and tipo != visto["tipo"]:
                    aviso = f" Antes traía «{TIPOS[tipo]}» y ahora bajó «{TIPOS[visto['tipo']]}»: se guarda como «{TIPOS[visto['tipo']]}»."
                tipo_final = visto["tipo"]
                if nombre_auto:
                    nombre_final = TIPOS[tipo_final] + (f" · {MODULOS[modulo]}" if modulo and tipo_final != "precios" else "")
                if visto["problema"]:
                    aviso += " Ojo: " + visto["problema"]
            elif visto:
                aviso = " Ojo: " + (visto["problema"] or "no se reconoce lo que bajó.")
            _estado["descarga"] = {k: v for k, v in (visto or {}).items() if k != "ident"} or None
            if esperado:
                problema = (None if visto and visto["tipo"] == esperado and not visto["problema"] else
                            "No bajó ningún Excel: en el ERP pulsa Exportar a Excel antes de cerrar la ventana." if not visto else
                            visto["problema"] or (f"Lo que bajaste no corresponde: tenía que ser «{TIPOS[esperado]}» y es «{visto['texto']}»." if visto["tipo"]
                                                  else "Lo que bajaste no es ningún reporte que la app conozca."))
                if problema:
                    _estado.update(resultado="error", mensaje=problema + " No se guardó: vuelve a grabarlo.")
                    return
            cfg = config()
            existente = next((r for r in cfg["reportes"] if r["id"] == rid), None)
            nombre = nombre_final
            tipo = tipo_final
            nuevo = {
                "id": rid, "nombre": nombre, "url": url, "tipo": tipo, "modulo": modulo if tipo != "precios" else None,
                "reconocido": bool(visto and visto["tipo"]),
                "activo": (existente or {}).get("activo", True), "navegador": nav_pedido,
                "flujo": _aplicar_nombre(flujo.a_dict(), nombre_archivo(tipo, modulo)),
                "creado": (existente or {}).get("creado") or ahora(), "modificado": ahora(),
            }
            cfg["reportes"] = [r for r in cfg["reportes"] if r["id"] != rid] + [nuevo]
            guardar(cfg)
            # lo que bajó al grabar se carga ya (no hay que esperar a la próxima descarga)
            cargado = False
            if visto and visto["tipo"] and not visto["problema"]:
                try:
                    copia = RAIZ_P / "descargas" / "para_cargar" / visto["archivo"]
                    copia.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(carpeta / visto["archivo"], copia)
                    ext = copia.suffix
                    final = copia.with_name(f"{nombre_archivo(tipo, nuevo['modulo'])} {dt.date.today():%Y-%m-%d}{ext}")
                    copia.rename(final)
                    _a_entrada(final, nuevo)
                    cargado = True
                except Exception as e:  # noqa: BLE001
                    _linea(f"No se pudo pasar lo grabado a la carpeta de entrada: {e}")
            _estado["cargado"] = cargado
            descarga = any(p.tipo == "descargar" for p in flujo.pasos)
            _estado.update(reporte=nombre, resultado="ok" if descarga and visto and visto["tipo"] and not visto["problema"] else "aviso",
                           mensaje=f"Reporte «{nombre}» guardado con {len(flujo.pasos)} pasos."
                           + ("" if descarga else " Ojo: no se grabó ninguna descarga: vuelve a grabarlo y pulsa Exportar en el ERP.") + aviso
                           + (" Lo que bajaste ya se está cargando." if cargado else ""))
        except Exception as e:  # noqa: BLE001
            _estado.update(resultado="error", mensaje=f"No se pudo grabar: {e}"[:400])
        finally:
            _grabador = None
            if _remoto is not None:
                _remoto.terminar()
                _remoto = None
            _estado["fin"] = ahora()
            _ocupado.release()

    threading.Thread(target=trabajo, name="bot-grabar", daemon=True).start()
    return {"reporte_id": rid}


def terminar_grabacion(guardar_pasos: bool = True) -> bool:
    g = _grabador
    if g is None:
        return False
    if not guardar_pasos:
        _cancelar.set()
    g.detener()
    return True


def _url_prohibida(url: str) -> bool:
    """La grabación a distancia no puede abrir el propio bot (ni la app, que la valida antes)."""
    u = urlparse(url)
    host = (u.hostname or "").lower()
    try:
        puerto = u.port or (443 if u.scheme == "https" else 80)
    except ValueError:
        return True
    local = host in ("localhost", "0.0.0.0", "::1", "::") or host.startswith("127.") or host.endswith(".localhost")
    return u.scheme not in ("http", "https") or not host or (local and puerto == PUERTO)


# ── Grabar desde otra PC (la app hace de puente: /api/bot/remoto/…) ─────

def _sesion_remota():
    r = _remoto
    if r is None or r.terminada:
        raise LookupError("No hay ninguna grabación a distancia en curso.")
    return r


def remoto_estado() -> dict:
    r = _remoto
    e = progreso()
    e.pop("acceso", None)
    e["es_remoto"] = bool(_estado.get("remoto"))      # lo que hace (o hizo) el bot es una grabación a distancia
    e["remoto"] = r.estado() if r is not None and not r.terminada else None
    return e


# ── Descargar ───────────────────────────────────────────────────────────

def pausar() -> bool:
    if _estado.get("modo") != "descargando" or not _ocupado.locked():
        return False
    _pausa.set()
    _linea("En pausa: se detiene antes del siguiente paso.")
    return True


def continuar() -> bool:
    if not _pausa.is_set():
        return False
    _pausa.clear()
    _linea("Continúa.")
    return True


def cancelar(por: str = "usuario") -> bool:
    if not _ocupado.locked():
        return False
    _estado.setdefault("cancelado_por", por)
    _cancelar.set()
    _pausa.clear()
    if _peticion is not None:
        _peticion.cancelar()
    if _grabador is not None:
        _grabador.detener()
    return True


def responder_acceso(valores: dict, recordar: bool) -> bool:
    p = _peticion
    if p is None or p.evento.is_set():
        return False
    p.responder({"valores": {str(k): str(v) for k, v in valores.items()}, "recordar": bool(recordar)})
    return True


def _ejecutar_uno(cfg: dict, r: dict) -> tuple[str, list[str], str | None, str]:
    global _peticion
    from motor_bot.accesos import PeticionAcceso
    from motor_bot.ejecutor import Ejecutor
    from motor_bot.flujo import Flujo

    flujo = Flujo.desde_dict(copy.deepcopy(r["flujo"]))
    temporal = RAIZ_P / "descargas" / "en_curso"
    shutil.rmtree(temporal, ignore_errors=True)
    temporal.mkdir(parents=True, exist_ok=True)
    total = len(flujo.pasos)
    nav = nav_de(cfg, r)
    _estado.update(reporte_id=r["id"], reporte=r["nombre"], paso=0, total=total, navegador=mod_nav.NAVEGADORES.get(nav, nav),
                   texto=f"Abriendo {mod_nav.NAVEGADORES.get(nav, nav)}…")

    def progreso_cb(indice: int, est: str, texto: str = "") -> None:
        if est == "inicio":
            _estado.update(paso=indice + 1, texto=_paso_legible(flujo.pasos[indice].a_dict())["texto"] if 0 <= indice < total else texto)
            while _pausa.is_set() and not _cancelar.is_set():
                _cancelar.wait(0.3)
        elif est == "espera" and texto:
            _estado["texto"] = texto

    def pedir_acceso(solicitud: dict, esperar):  # noqa: ANN001, ANN202
        global _peticion
        _peticion = PeticionAcceso(solicitud)
        _linea(f"La página «{solicitud.get('host')}» pide iniciar sesión: escribe los datos en la app.")
        try:
            esperar(_peticion.evento)
            return _peticion.respuesta
        except BaseException:
            _peticion.cancelar()
            raise
        finally:
            _peticion = None

    limite = threading.Timer(LIMITE_MINUTOS * 60, cancelar, kwargs={"por": "tiempo"})
    limite.start()
    try:
        ej = Ejecutor(flujo, _perfil(r["id"], nav), str(RAIZ_P / "registros"), carpeta_descargas=str(temporal),
                      oculto=not cfg["ver_navegador"], lento=bool(cfg.get("lento")), navegador=nav, progreso=progreso_cb, log=_linea,
                      detener=_cancelar, accesos=_accesos(), pedir_acceso=pedir_acceso, reporte_id=r["id"])
        res = ej.ejecutar()
    finally:
        limite.cancel()
        _peticion = None
    archivos = [a for a in (res.archivos or []) if Path(a).exists()]
    if _cancelar.is_set() or res.detenido:
        if _estado.get("cancelado_por") == "tiempo":
            return "error", archivos, res.ruta_log, f"El bot tardó más de {LIMITE_MINUTOS} minutos y se detuvo."
        return "cancelada", archivos, res.ruta_log, f"Cancelada en el paso {_estado.get('paso') or 0} de {total}."
    if res.ok:
        return "ok", archivos, res.ruta_log, f"Descargado: {len(archivos)} archivo(s)."
    paso = f" (paso {res.paso_fallido} de {total})" if isinstance(res.paso_fallido, int) else ""
    return "error", archivos, res.ruta_log, f"Falló{paso}: {res.error}"[:500]


def _a_entrada(ruta: Path, r: dict) -> Path:
    """Deja el archivo en la carpeta de entrada con un .json al lado: qué es, de qué módulo y de qué fechas."""
    ENTRADA = carpeta_entrada()
    ENTRADA.mkdir(parents=True, exist_ok=True)
    destino = ENTRADA / ruta.name
    n = 2
    while destino.exists():
        destino = ENTRADA / f"{ruta.stem} ({n}){ruta.suffix}"
        n += 1
    desde, hasta = periodo_de(r)
    meta = {"tipo": r.get("tipo"), "modulo": r.get("modulo"), "reporte": r["nombre"], "reporte_id": r["id"],
            "desde": desde, "hasta": hasta, "descargado": ahora(), "origen": "bot"}
    # primero el .json y después el Excel: la app solo toma el Excel cuando ya está quieto
    destino.with_name(destino.name + ".json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    shutil.move(str(ruta), destino)
    return destino


def _historial(fila: dict) -> None:
    with _archivo:
        hist = _leer(HISTORIAL, [])
        hist = [h for h in hist if h.get("id") != fila["id"]]
        hist.insert(0, fila)
        _escribir(HISTORIAL, hist[:100])


def ejecutar(ids: list[int] | None = None) -> bool:
    if not _ocupado.acquire(blocking=False):
        return False
    _cancelar.clear()
    _pausa.clear()
    _estado.clear()
    _estado.update(modo="descargando", inicio=ahora(), lineas=deque(maxlen=60))

    def trabajo() -> None:
        try:
            cfg = config()
            reportes = [r for r in cfg["reportes"] if (r["id"] in ids if ids else r.get("activo", True))]
            _estado.update(cola=[r["nombre"] for r in reportes])
            for r in reportes:
                nav = nav_de(cfg, r)
                fila = {"id": f"{dt.datetime.now():%Y%m%d%H%M%S%f}", "reporte_id": r["id"], "reporte": r["nombre"], "tipo": r.get("tipo"),
                        "modulo": r.get("modulo"), "inicio": ahora(), "estado": "en_curso", "archivos": [], "mensaje": "",
                        "navegador": mod_nav.NAVEGADORES.get(nav, nav)}
                if _cancelar.is_set():
                    fila.update(estado="cancelada", mensaje="No se ejecutó: la descarga se canceló antes.", fin=ahora())
                    _historial(fila)
                    continue
                _historial(fila)
                try:
                    est, archivos, registro, mensaje = _ejecutar_uno(cfg, r)
                except Exception as e:  # noqa: BLE001
                    est, archivos, registro, mensaje = "error", [], None, f"Fallo inesperado: {e}"[:500]
                finales = []
                for a in archivos:
                    ruta = Path(a)
                    if ruta.suffix.lower() not in (".xlsx", ".xls"):
                        mensaje += f" «{ruta.name}» no es un Excel: en el ERP elige XLSX antes de exportar."
                        est = "error"
                        continue
                    ident = identificar(ruta)
                    problema = no_corresponde(r.get("tipo"), r.get("modulo"), ident)
                    if problema:
                        # no se carga: se aparta para que se pueda mirar
                        apartado = RAIZ_P / "rechazados" / f"{dt.datetime.now():%Y%m%d_%H%M%S} {ruta.name}"
                        apartado.parent.mkdir(parents=True, exist_ok=True)
                        shutil.move(str(ruta), apartado)
                        mensaje += f" {problema} No se cargó."
                        est = "error"
                        continue
                    finales.append(_a_entrada(ruta, r).name)
                if finales:
                    mensaje += " Quedó en la carpeta de entrada: la app lo carga sola."
                usado = mod_nav.canal_efectivo(nav)
                fila.update(estado=est, archivos=finales, mensaje=mensaje.strip(), fin=ahora(), registro=registro,
                            navegador=mod_nav.NAVEGADORES.get(usado, usado))
                _historial(fila)
        except Exception as e:  # noqa: BLE001
            _linea(f"Fallo inesperado: {e}")
        finally:
            _estado.update(fin=ahora())
            _pausa.clear()
            _ocupado.release()

    threading.Thread(target=trabajo, name="bot-descargas", daemon=True).start()
    return True


# ── HTTP (solo para la app, en 127.0.0.1 y con clave) ──────────────────

class Manejador(BaseHTTPRequestHandler):
    def log_message(self, *a) -> None:  # noqa: ANN002
        pass

    def _responder(self, codigo: int, datos) -> None:  # noqa: ANN001
        cuerpo = json.dumps(datos, ensure_ascii=False).encode("utf-8")
        self.send_response(codigo)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(cuerpo)))
        self.end_headers()
        self.wfile.write(cuerpo)

    def _datos(self) -> dict:
        n = int(self.headers.get("Content-Length") or 0)
        if not n:
            return {}
        try:
            return json.loads(self.rfile.read(min(n, 1_000_000)).decode("utf-8") or "{}")
        except ValueError:
            return {}

    def _atender(self, metodo: str) -> None:
        if not TOKEN or self.headers.get("X-Bot-Token") != TOKEN:
            return self._responder(403, {"error": "No autorizado"})
        ruta = urlparse(self.path).path.rstrip("/")
        d = self._datos() if metodo in ("POST", "PUT") else {}
        try:
            if metodo == "GET" and ruta == "/estado":
                return self._responder(200, estado())
            if metodo == "GET" and ruta == "/progreso":
                return self._responder(200, progreso())
            if metodo == "GET" and ruta == "/navegadores":
                return self._responder(200, navegadores("refrescar" in (urlparse(self.path).query or "")))
            if metodo == "POST" and ruta == "/probar":
                return self._responder(200, probar_navegador(str(d.get("navegador") or "")))
            if metodo == "POST" and ruta == "/grabar":
                return self._responder(200, grabar(d))
            if metodo == "POST" and ruta == "/terminar":
                return self._responder(200, {"ok": terminar_grabacion(d.get("guardar", True) is not False)})
            if metodo == "GET" and ruta == "/remoto/estado":
                return self._responder(200, remoto_estado())
            if metodo == "GET" and ruta == "/remoto/cuadro":
                q = dict(x.split("=", 1) for x in (urlparse(self.path).query or "").split("&") if "=" in x)
                desde = int(q.get("desde") or 0) if str(q.get("desde") or "0").isdigit() else 0
                return self._responder(200, _sesion_remota().cuadro(desde, espera=12.0))
            if metodo == "POST" and ruta == "/remoto/acciones":
                acciones = d.get("acciones")
                if not isinstance(acciones, list):
                    raise ValueError("Faltan las acciones.")
                return self._responder(200, {"ok": True, "n": _sesion_remota().encolar(acciones)})
            if metodo == "POST" and ruta == "/ejecutar":
                ids = [int(x) for x in d.get("ids") or []] or None
                return self._responder(200, {"ok": ejecutar(ids)})
            if metodo == "POST" and ruta == "/pausar":
                return self._responder(200, {"ok": pausar()})
            if metodo == "POST" and ruta == "/continuar":
                return self._responder(200, {"ok": continuar()})
            if metodo == "POST" and ruta == "/cancelar":
                return self._responder(200, {"ok": cancelar()})
            if metodo == "POST" and ruta == "/acceso":
                return self._responder(200, {"ok": responder_acceso(d.get("valores") or {}, bool(d.get("recordar")))})
            if metodo == "POST" and ruta == "/limpiar":
                return self._responder(200, limpiar_todo())
            if metodo == "POST" and ruta == "/config":
                return self._responder(200, configurar(d))
            m = re.fullmatch(r"/reportes/(\d+)", ruta)
            if m and metodo == "PUT":
                return self._responder(200, editar_reporte(int(m[1]), d))
            if m and metodo == "DELETE":
                borrar_reporte(int(m[1]))
                return self._responder(200, {"ok": True})
            return self._responder(404, {"error": "No existe"})
        except LookupError as e:
            return self._responder(404, {"error": str(e)})
        except (ValueError, RuntimeError) as e:
            return self._responder(409 if isinstance(e, RuntimeError) else 400, {"error": str(e)})
        except Exception as e:  # noqa: BLE001
            return self._responder(500, {"error": f"Error del bot: {e}"[:400]})

    def do_GET(self) -> None:  # noqa: N802
        self._atender("GET")

    def do_POST(self) -> None:  # noqa: N802
        self._atender("POST")

    def do_PUT(self) -> None:  # noqa: N802
        self._atender("PUT")

    def do_DELETE(self) -> None:  # noqa: N802
        self._atender("DELETE")


if __name__ == "__main__":
    if not TOKEN:
        sys.exit("Falta BOT_TOKEN (la app lo pasa al arrancar el bot).")
    RAIZ_P.mkdir(parents=True, exist_ok=True)
    carpeta_entrada().mkdir(parents=True, exist_ok=True)
    srv = ThreadingHTTPServer(("127.0.0.1", PUERTO), Manejador)
    print(f"Bot del ERP escuchando en 127.0.0.1:{PUERTO} · datos en {RAIZ_P} · entrada en {carpeta_entrada()}", flush=True)
    srv.serve_forever()
