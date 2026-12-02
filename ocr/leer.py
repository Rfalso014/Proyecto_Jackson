"""Leer una lista de precios de una foto: marca, modelo y precio de cada fila.

Asistente de Compras: copia del programa «Lista de precios» (precios/leer.py). Cambios: cada fila trae su
caja en la foto (para marcarla en la pantalla), se devuelve el tamaño de la foto y se puede llamar como
`python -I leer.py <foto>`, que escribe el resultado en JSON (lo usa el servidor de la app).

La foto se lee con el OCR que trae Windows (`ocr.ps1`, nada que instalar).
Una sola lectura se equivoca —el «$» sale como S, 5 o 9 y a veces se come una
palabra—, así que se lee **varias veces** con la imagen preparada de distinta
forma y se junta: cada precio es el que más lecturas dan, y de cada modelo se
toman las palabras que haya leído alguna.

Lo que no se puede dar por seguro se marca como **dudoso** con el porqué: el
precio solo lo vio una lectura, un dígito ilegible, una memoria que no existe…
La pantalla los enseña en amarillo para que una persona los mire con la foto al
lado antes de guardar.
"""

from __future__ import annotations

import io
import json
import re
import subprocess
import tempfile
import unicodedata
from collections import Counter
from pathlib import Path
from typing import Any

from PIL import Image, ImageOps

OCR = Path(__file__).with_name("ocr.ps1")

# (idioma, escala, umbral). La primera manda cuando dos lecturas no coinciden:
# el OCR en inglés distingue mucho mejor el «$» de una S o un 5.
LECTURAS = [("en-US", 3, None), ("en-US", 4, None), ("en-US", 4, 170), ("es-ES", 2, None)]

MEMORIAS = (1024, 512, 256, 128, 64, 32, 16, 8, 4)
# tamaños normales de memoria y RAM (12GB y 6GB de RAM son comunes): lo demás sale como «memoria rara»
NORMALES = set(MEMORIAS) | {1, 2, 3, 6, 12, 24}
# $5,200 · 5,200 · $8,200.00 · RD$16,500.00 · $950.00 (con o sin centavos; «RD» delante se quita antes)
_PRECIO = re.compile(r"^[\$S5-9]?\s?(?:[\dOoIl]{1,3}(?:[,.][\dOoIl]{3})+(?:[.,][\dOoIl]{2})?|[\dOoIl]{3}[.,][\dOoIl]{2})$")
_PEGADO = re.compile(r"^\$[\dOoIl]{4,8}$")
_SIGNO = re.compile(r"^(?:RD\$?|R\$|S\$|\$)$", re.I)   # el «$» o «RD$» que el OCR lee como palabra aparte
_MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"]


# --------------------------------------------------------------------- el OCR

def _ocr(imagen: Image.Image, idioma: str) -> list[dict[str, Any]]:
    with tempfile.TemporaryDirectory(prefix="precios_") as carpeta:
        ruta = Path(carpeta) / "foto.png"
        imagen.save(ruta)
        hecho = subprocess.run(
            ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(OCR),
             "-Imagen", str(ruta), "-Idioma", idioma],
            capture_output=True, timeout=120, check=False,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    salida = hecho.stdout.decode("utf-8", errors="ignore").strip()
    if hecho.returncode != 0 or not salida:
        error = hecho.stderr.decode("utf-8", errors="ignore").strip()[:300]
        raise ValueError(f"No se pudo leer la foto{': ' + error if error else ''}")
    lineas = json.loads(salida)
    return lineas if isinstance(lineas, list) else [lineas]


def _lecturas(contenido: bytes) -> tuple[list[list[dict[str, Any]]], tuple[int, int]]:
    """Cada lectura es una lista de líneas; cada palabra con su caja en píxeles
    de la foto original (se deshace la escala). También el tamaño de la foto."""
    original = ImageOps.exif_transpose(Image.open(io.BytesIO(contenido))).convert("L")
    # Una foto ya grande no se agranda tanto: el OCR de Windows no pasa de ~10.000 px
    lado = max(original.size)
    todas = []
    for idioma, escala, umbral in LECTURAS:
        escala = max(1, min(escala, 9000 // lado))
        imagen = original.resize((original.width * escala, original.height * escala), Image.LANCZOS)
        if umbral:
            imagen = imagen.point(lambda p, u=umbral: 255 if p > u else 0)
        lineas = []
        for linea in _ocr(imagen, idioma):
            palabras = [{"t": p["t"], "x": p["x"] / escala, "y": p["y"] / escala,
                         "w": p["w"] / escala, "h": p["h"] / escala}
                        for p in linea.get("palabras") or []]
            # «$ 1,200.00» o «RD$ 16,500.00»: el signo sale como palabra aparte; se junta con su número
            unidas: list[dict[str, Any]] = []
            for p in palabras:
                if unidas and _SIGNO.match(unidas[-1]["t"]) and not p["t"].startswith("$") \
                        and precio_de("$" + p["t"])[0] is not None:
                    a = unidas.pop()
                    p = {"t": "$" + p["t"], "x": a["x"], "y": min(a["y"], p["y"]),
                         "w": p["x"] + p["w"] - a["x"], "h": max(a["h"], p["h"])}
                unidas.append(p)
            if unidas:
                lineas.append(unidas)
        todas.append(lineas)
    return todas, original.size


# ------------------------------------------------------------ los precios

def precio_de(texto: str) -> tuple[int | None, bool]:
    """(valor, seguro). Seguro es que se leyó con su «$» delante: sin él, el
    primer dígito puede ser el «$» mal leído (S, 5, 9)."""
    t = texto.replace(" ", "")
    if t[:2].upper() == "RD":
        t = t[2:]
    if _PEGADO.match(t):   # «$240000»: el OCR se comió la coma y el punto (la columna decide si eran centavos)
        return int(t[1:].translate(str.maketrans("OoIl", "0011"))), True
    if not _PRECIO.match(t):
        return None, False
    seguro = t.startswith("$")
    cuerpo = t.lstrip("$")
    if not seguro and cuerpo[0] in "S":
        cuerpo = cuerpo[1:]
    cuerpo = (cuerpo.replace("O", "0").replace("o", "0").replace("I", "1")
              .replace("l", "1"))
    # los centavos («8,200.00», «950.00») no cuentan
    centavos = re.match(r"^(.*?)[.,](\d{2})$", cuerpo)
    if centavos:
        cuerpo = centavos.group(1)
    try:
        return int(re.sub(r"[.,]", "", cuerpo)), seguro
    except ValueError:
        return None, False


def _votar(lecturas: list[tuple[int, bool, int]], con_signo: bool = True) -> tuple[int | None, str]:
    """De las lecturas de un precio (valor, seguro, orden de la lectura), el bueno
    y, si no está claro, por qué. `con_signo`: en esa columna los precios llevan «$»
    (si la lista no lo pone, que falte no es motivo de duda)."""
    if not lecturas:
        return None, ""
    if not con_signo:
        votos = Counter(v for v, _, _ in lecturas).most_common()
        if len(votos) > 1 and votos[0][1] == votos[1][1]:
            return min((o, v) for v, _, o in lecturas if v in (votos[0][0], votos[1][0]))[1], "las lecturas no coinciden en el precio"
        return votos[0][0], ""
    seguros = Counter(v for v, s, _ in lecturas if s)
    if seguros:
        (valor, veces), *resto = seguros.most_common()
        if resto and resto[0][1] == veces:
            # Empate: manda la lectura de más confianza (la primera de LECTURAS)
            valor = min((o, v) for v, s, o in lecturas if s and v in (valor, resto[0][0]))[1]
            return valor, "las lecturas no coinciden en el precio"
        return valor, ""
    # Sin ningún «$» leído: el primer dígito puede ser el «$»
    valor = Counter(v for v, _, _ in lecturas).most_common(1)[0][0]
    texto = str(valor)
    if len(texto) >= 4 and texto[0] in "59":
        return valor, f"puede ser ${int(texto[1:]):,} (el «$» leído como {texto[0]})"
    return valor, ""   # sin «$» pero sin señal de que el «$» se leyó como número: se da por bueno


# ------------------------------------------------------------ los modelos

def _limpiar_palabra(p: str) -> tuple[str, str]:
    """La palabra arreglada y, si se tuvo que adivinar algo, el porqué."""
    duda = ""
    # Memorias: «6463», «128G3», «12868», «2563» son 64GB, 128GB, 128GB, 256GB
    resto_basura = {"GB", "G8", "G3", "6B", "63", "68", "3", "8", "GE", "B"}
    for memoria in MEMORIAS:
        texto = str(memoria)
        if memoria >= 16 and p.upper().startswith(texto) and p[len(texto):].upper() in resto_basura:
            p = f"{memoria}GB"
            break
    if re.fullmatch(r"\d+GB", p, re.I) and int(p[:-2]) not in NORMALES:
        duda = f"memoria rara: {p}"
    if p == "SG":
        p = "5G"
    # «ASO», «AIOOc», «ASOCs» son A50, A100c, A50Cs (la confusión va justo tras la letra)
    if re.fullmatch(r"[A-Z][SIlO][SIlO0-9]{1,2}[A-Za-z]{0,2}", p):
        p = p[0] + p[1:4].translate(str.maketrans("SIlO", "5110")) + p[4:]
    # Pulgadas sin el punto: «675"» es 6.75"
    m = re.fullmatch(r'(\d)(\d{2})"', p)
    if m and int(m.group(1)) < 9 and m.group(2) != "00":   # 100" (un TV) es 100, no 1.00
        p = f'{m.group(1)}.{m.group(2)}"'
        duda = "pulgadas: revisar el decimal"
    if re.fullmatch(r"[a-z]{2}", p) and p not in ("de", "en", "la", "el", "mm", "cm"):
        duda = f"palabra rara: {p}"
    if "?" in p:
        p = p.replace("?", "7")
        duda = "dígito ilegible (puesto 7)"
    p = p.replace("*", "+")
    if p in ("t", "I", "l", "|"):
        p = "/"
    return p, duda


def _g_por_6(salida: list[str]) -> list[str]:
    """Letra chica: el OCR lee la «G» como «6». «MOTO 615» es G15 y «256GB 56» es 5G."""
    con_memoria = any(re.fullmatch(r"\d+GB", w, re.I) for w in salida)
    out = []
    for k, w in enumerate(salida):
        antes = out[-1].upper() if out else ""
        if antes in ("MOTO", "MOTOROLA") and re.fullmatch(r"6\d{2}[sS]?", w):
            w = "G" + w[1:]
        elif con_memoria and w in ("56", "46") and k > 0:
            w = w[0] + "G"
        out.append(w)
    return out


def _texto_de(palabras: list[str]) -> tuple[str, list[str]]:
    dudas, salida = [], []
    for palabra in palabras:
        for p in re.split(r"(/)", palabra):
            if not p:
                continue
            limpia, duda = _limpiar_palabra(p)
            salida.append(limpia)
            if duda:
                dudas.append(duda)
    salida = _g_por_6(salida)
    texto = " ".join(salida)
    texto = re.sub(r"\s*/\s*", " / ", texto)
    texto = re.sub(r"(\d)\s*GB\b", r"\1GB", texto)       # «256 GB» → «256GB» (en el original salía con caracteres rotos)
    texto = re.sub(r"\b5 G\b", "5G", texto)
    texto = re.sub(r"^[•·*–-]+\s*", "", texto)   # viñeta delante («•Iphone 15 Pro»)
    if texto[:1].islower() and not texto[1:2].isupper():
        texto = texto[0].upper() + texto[1:]
    return texto.strip(), dudas


def _marca_de(palabras: list[str]) -> str:
    texto = " ".join(palabras)
    texto = re.sub(r"\s+[1Il|]\s+", " / ", texto)      # «DIALN 1 CRICKET 1 ALCATEL»
    texto = re.sub(r"^['`´]", "I", texto)              # «'TEL» es ITEL
    texto = re.sub(r"\bPRECIOS?\b", " ", texto, flags=re.I)   # la cabecera de la columna de precios
    texto = re.split(r"\s+-\s+", texto)[0]             # «CUBOT - Celulares RESISTENTES», «JBL AUDIO - DESDE $950»
    texto = re.sub(r"\bDESDE\b.*$|\$\S*", " ", texto, flags=re.I)
    return re.sub(r"\s+", " ", texto).strip(" -·").upper()


# ------------------------------------------------------------ la tabla

def _columnas(precios: list[dict[str, Any]], cerca: float = 40) -> list[tuple[float, float]]:
    """Dónde empieza y termina cada columna de precios (los precios van alineados). Los que están
    a menos de `cerca` son la misma columna: «RD$ 8,200.00» unas veces se lee con el «RD$» y otras sin él."""
    xs = sorted(p["x"] for p in precios)
    grupos: list[list[float]] = []
    for x in xs:
        if grupos and x - grupos[-1][-1] < cerca:
            grupos[-1].append(x)
        else:
            grupos.append([x])
    return [(min(g), max(g)) for g in grupos if len(g) >= 2] or [(min(xs), max(xs))]


def _agrupar(valores: list[float], cerca: float) -> list[list[float]]:
    grupos: list[list[float]] = []
    for v in sorted(valores):
        if grupos and v - grupos[-1][-1] <= cerca:
            grupos[-1].append(v)
        else:
            grupos.append([v])
    return grupos


def leer(contenido: bytes) -> dict[str, Any]:
    """Lee la foto y devuelve {proveedor, vigencia, filas, texto}."""
    lecturas, (ancho, alto_foto) = _lecturas(contenido)
    principal = lecturas[0]

    # Todas las palabras de todas las lecturas, con de qué lectura son
    palabras = [dict(p, lectura=i) for i, lineas in enumerate(lecturas)
                for linea in lineas for p in linea]
    # El «RD$» o «$» que el OCR dejó en otra línea pero en el mismo renglón, a la izquierda del número:
    # se le pega (el precio queda «seguro» y en la misma x que los demás de la columna)
    lejos = min(200, max(60, ancho * 0.12))
    signos = [p for p in palabras if _SIGNO.match(p["t"])]
    for p in palabras:
        if p["t"].startswith("$") or precio_de("$" + p["t"])[0] is None:
            continue
        cy = p["y"] + p["h"] / 2
        cerca_s = [s for s in signos if s["lectura"] == p["lectura"] and abs(s["y"] + s["h"] / 2 - cy) <= p["h"] * 0.6
                   and 0 <= p["x"] - (s["x"] + s["w"]) <= lejos]
        if cerca_s:
            s = max(cerca_s, key=lambda s: s["x"])
            p.update(t="$" + p["t"], w=p["x"] + p["w"] - s["x"], x=s["x"])
    palabras = [p for p in palabras if not _SIGNO.match(p["t"])]   # un «$» suelto no es parte del modelo
    precios = [p for p in palabras if precio_de(p["t"])[0] is not None]
    if not precios:
        raise ValueError("No encontré precios en la foto (números como $5,200 o RD$ 5,200.00)")
    alto = sorted(p["h"] for p in precios)[len(precios) // 2]
    cols = _columnas(precios, min(200, max(60, ancho * 0.1)))

    def dentro(p: dict[str, Any], i: int) -> bool:
        izquierda = cols[i - 1][1] + 40 if i else -1
        return izquierda <= p["x"] < cols[i][0] - 5

    filas: list[dict[str, Any]] = []
    for i, (cx, cfin) in enumerate(cols):
        de_la_columna = [p for p in palabras if dentro(p, i)]
        sus_precios = [p for p in precios if cx - 40 <= p["x"] <= cfin + 40]
        if not de_la_columna and not sus_precios:
            continue
        inicio = None  # se calcula con las filas que tienen precio
        # ¿esta columna pone el «$»? (hay listas que no lo ponen nunca: ahí que falte no es duda)
        con_signo = sum(precio_de(p["t"])[1] for p in sus_precios) >= 0.2 * max(1, len(sus_precios))
        # ¿los precios de esta columna llevan centavos («5,500.00»)? Entonces «$550000» es 5,500 (se perdieron
        # la coma y el punto); si no, «$5500» es 5,500
        con_centavos = sum(bool(re.search(r"[.,]\d{2}$", p["t"])) for p in sus_precios) >= 0.5 * max(1, len(sus_precios))

        def valor_de(p: dict[str, Any]) -> tuple[int | None, bool]:
            v, s = precio_de(p["t"])
            if v is not None and _PEGADO.match(p["t"].replace(" ", "").removeprefix("RD")):
                if con_centavos and p["t"].endswith("00") and v >= 10000:
                    v //= 100
                elif con_centavos or v < 100:
                    return None, False
            return v, s
        # Los renglones: los precios y las palabras que empiezan línea
        centros = [p["y"] + p["h"] / 2 for p in sus_precios + de_la_columna]
        for grupo in _agrupar(centros, alto * 0.45):
            y = sum(grupo) / len(grupo)
            en_renglon = lambda p: abs(p["y"] + p["h"] / 2 - y) <= alto * 0.6
            texto = [p for p in de_la_columna if en_renglon(p)]
            su_precio = [p for p in sus_precios if en_renglon(p)]
            if not texto and not su_precio:
                continue
            # De cada sitio del renglón, la palabra de la lectura de más confianza
            sitios: list[list[dict[str, Any]]] = []
            # Una palabra va al sitio que ocupa casi igual (no basta con tocarlo: «G6414RAM/256GB» de una
            # lectura no es el mismo sitio que «G64» de otra)
            for p in sorted(texto, key=lambda p: p["x"]):
                for sitio in sitios:
                    a = sitio[0]
                    if min(a["x"] + a["w"], p["x"] + p["w"]) - max(a["x"], p["x"]) > \
                            0.5 * max(a["w"], p["w"]):
                        sitio.append(p)
                        break
                else:
                    sitios.append([p])
            # Si un sitio largo cubre dos o más sitios que otras lecturas vieron separados (y con tantos votos
            # o más), son dos palabras pegadas: se quedan las separadas
            def cubre(s: list[dict[str, Any]], o: list[dict[str, Any]]) -> bool:
                a, b = s[0], o[0]
                return a["x"] - 3 <= b["x"] and b["x"] + b["w"] <= a["x"] + a["w"] + 3
            pegados = []
            for s in sitios:
                dentro_s = [o for o in sitios if o is not s and cubre(s, o) and len(o) >= len(s)]
                if len(dentro_s) >= 2:
                    pegados.append(s)
            sitios = [s for s in sitios if not any(s is x for x in pegados)]
            elegidas = []
            for sitio in sitios:
                # Un sitio que solo vio una lectura de cuatro suele ser ruido del fondo
                if len({p["lectura"] for p in sitio}) == 1 and len(lecturas) > 2 \
                        and not re.search(r"[A-Za-z0-9]{2}", sitio[0]["t"]):
                    continue
                votos = Counter(p["t"] for p in sitio)
                mejor = min(sitio, key=lambda p: (-votos[p["t"]], p["lectura"]))
                elegidas.append(mejor)
            elegidas.sort(key=lambda p: p["x"])
            valor, duda_precio = _votar(
                [(*valor_de(p), p["lectura"]) for p in su_precio if valor_de(p)[0] is not None], con_signo)
            todas = texto + su_precio
            filas.append({"col": i, "y": y, "x": elegidas[0]["x"] if elegidas else None,
                          "x0": min(p["x"] for p in todas), "x1": max(p["x"] + p["w"] for p in todas),
                          "palabras": [p["t"] for p in elegidas],
                          "precio": valor, "dudaPrecio": duda_precio,
                          "lecturasPrecio": len(su_precio)})
        suyas = [f for f in filas if f["col"] == i]
        con_precio = sorted(f["x"] for f in suyas if f["precio"] is not None and f["x"] is not None)
        inicio = con_precio[len(con_precio) // 2] if con_precio else cx
        ultima = max((f["y"] for f in suyas if f["precio"] is not None), default=0)
        for f in suyas:
            f["centrado"] = f["x"] is not None and f["x"] > inicio + 12
            # Debajo de la última fila con precio: el pie, salvo una fila sin precio
            # que empieza donde las demás y trae números (un modelo «-»)
            f["pie"] = f["y"] > ultima + alto * 1.5 and (
                f["centrado"] or not re.search(r"\d", " ".join(f["palabras"])))
        # Un bloque de 3 o más filas sin precio debajo de la última con precio es información
        # («EQUIPOS EN CAMINO», «próximamente»…), no la lista
        despues = [f for f in suyas if f["y"] > ultima + alto * 0.5 and f["precio"] is None]
        if len(despues) >= 3:
            for f in despues:
                f["pie"] = True

    # La cabecera de una marca: sin precio y centrada, o un título corto (sin modelos: «TABLETS»,
    # «CUBOT - Celulares RESISTENTES») justo encima de filas con precio
    salida: list[dict[str, Any]] = []
    for i in range(len(cols)):
        marca = ""
        orden = [f for f in sorted((f for f in filas if f["col"] == i), key=lambda f: f["y"]) if not f["pie"]]
        for k, f in enumerate(orden):
            # en mayúsculas (lo de antes de « - »), sin modelos, y con precios en las filas que siguen
            # (pueden venir antes algunas «TS» o agotadas)
            antes_guion = re.split(r"\s+-\s+", " ".join(f["palabras"]))[0]
            titulo = (f["precio"] is None and 0 < len(f["palabras"]) <= 6
                      and re.search(r"[A-Za-z]{2}", antes_guion) and antes_guion == antes_guion.upper() and not re.search(r"\d", antes_guion)
                      and not any(re.search(r"[A-Za-z]\d|\d[A-Za-z]", p) for p in f["palabras"])
                      and any(x["precio"] is not None for x in orden[k + 1:k + 9]))
            if f["precio"] is None and (f["centrado"] or titulo):
                marca = _marca_de(f["palabras"])
                continue
            modelo, dudas = _texto_de(f["palabras"])
            if f["dudaPrecio"]:
                dudas.insert(0, f["dudaPrecio"])
            elif f["precio"] is not None and f["lecturasPrecio"] < 2:
                dudas.insert(0, "el precio solo lo leyó una lectura")
            if not modelo:
                dudas.insert(0, "no se leyó el modelo")
            if f["precio"] is None and modelo and not re.search(r"\d", modelo) \
                    and modelo.upper() == modelo:
                continue  # texto suelto en mayúsculas sin precio: no es una fila
            salida.append({"marca": marca, "modelo": modelo, "precio": f["precio"],
                           "dudoso": bool(dudas), "motivo": "; ".join(dudas),
                           "columna": i + 1,
                           "caja": [round(f["x0"]), round(f["y"] - alto * 0.65),
                                    round(f["x1"]), round(f["y"] + alto * 0.65)]})

    # Sin marca y sin modelo: es el pie o el título
    # (se queda lo que parece un equipo aunque no tenga marca ni precio: «XIAOMI Redmi 15C 4+4/128GB  TS»)
    salida = [f for f in salida if f["marca"] or f["precio"] is not None
              or (len(f["modelo"].split()) >= 2 and re.search(r"[A-Za-z]\d|\d[A-Za-z]|\d+\s*/\s*\d+", f["modelo"]))]
    texto = "\n".join(" ".join(p["t"] for p in linea) for linea in principal)
    return {"proveedor": _proveedor(principal, filas, {f["marca"] for f in salida if f["marca"]}), "vigencia": _vigencia(texto),
            "filas": salida, "texto": texto, "ancho": ancho, "alto": alto_foto}


def _vigencia(texto: str) -> str:
    """La fecha de la lista, si la trae («Vigencia: 28 de Noviembre 2026»)."""
    for m in re.finditer(r"(\d{1,2})\s+de\s+([A-Za-zñ]+)\s+(?:de\s+)?(\d{4})", texto):
        mes = unicodedata.normalize("NFKD", m.group(2)).lower()[:3]
        if mes in _MESES:
            return f"{m.group(3)}-{_MESES.index(mes) + 1:02d}-{int(m.group(1)):02d}"
    m = re.search(r"(\d{1,2})[/-](\d{1,2})[/-](\d{4})", texto)
    if m:
        return f"{m.group(3)}-{int(m.group(2)):02d}-{int(m.group(1)):02d}"
    # sin año («LISTADO DISPONIBLE 30 NOV»): el de hoy, o el pasado si la fecha quedaría muy adelante
    import datetime as dt
    for m in re.finditer(r"\b(\d{1,2})\s+(?:de\s+)?([A-Za-zñ]{3,})\b", texto):
        mes = unicodedata.normalize("NFKD", m.group(2)).lower()[:3]
        if mes in _MESES and 1 <= int(m.group(1)) <= 31:
            hoy = dt.date.today()
            try:
                fecha = dt.date(hoy.year, _MESES.index(mes) + 1, int(m.group(1)))
            except ValueError:
                continue
            if fecha > hoy + dt.timedelta(days=60):
                fecha = fecha.replace(year=hoy.year - 1)
            return fecha.isoformat()
    return ""


def _proveedor(principal: list[list[dict[str, Any]]], filas: list[dict[str, Any]], marcas: set[str]) -> str:
    """Lo que va arriba del todo y no es el título de precios, la fecha ni la cabecera de una marca."""
    primera = min((f["y"] for f in filas if f["precio"] is not None), default=0)
    for linea in sorted(principal, key=lambda l: l[0]["y"]):
        texto = " ".join(p["t"] for p in linea).strip()
        if linea[0]["y"] + linea[0]["h"] / 2 >= primera - linea[0]["h"] * 0.5:   # (primera es el centro de la fila)
            break
        if re.search(r"precio|vigen|lista|listado|disponible|mayor|modelos|oferta|\d{4}", texto, re.I) \
                or any(precio_de(p["t"])[0] is not None for p in linea):
            continue
        if _marca_de(linea and [p["t"] for p in linea]) in marcas or len(texto) <= 2:
            continue
        return texto
    return ""


if __name__ == "__main__":
    import sys
    sys.stdout.reconfigure(encoding="utf-8")
    try:
        with open(sys.argv[1], "rb") as archivo:
            resultado = leer(archivo.read())
        print(json.dumps(resultado, ensure_ascii=False))
    except Exception as e:  # noqa: BLE001 (el servidor muestra el mensaje)
        print(json.dumps({"error": str(e)[:400]}, ensure_ascii=False))
        sys.exit(1)
