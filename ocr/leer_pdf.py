"""Leer un catálogo de precios en PDF: código, nombre y precio de cada producto.

Se llama como `python -I leer_pdf.py <pdf> <salida>` y escribe el resultado en JSON (lo usa el servidor).
Nada que instalar: Windows dibuja cada página (`pdf.ps1`, Windows.Data.Pdf) y se lee con el mismo OCR de las
fotos (`ocr.ps1`), así que un PDF escaneado se lee igual que uno con texto. Deja cada página en
`<salida>-1.jpg`, `<salida>-2.jpg`… para enseñarla al revisar.

Los catálogos no son tablas sino fichas: un código («CODIGO: UNKCAB00152», «AUT250») y debajo sus precios.
De cada ficha se toma el precio de comprar:
  - «PRECIO: RD$200» (no «PRECIO VENTA CAC», que va en la nota), o
  - el de cada unidad por subcaja («*RD$670 c/u»); el de la caja va en la nota.
Un precio que no es de ninguna ficha (no se leyó su código) sale como una fila en amarillo para completarla:
ningún producto desaparece sin avisar. Cada página se lee dos veces, la segunda ampliada. Si las dos no coinciden, o unidades × c/u no da el total de la subcaja, la
fila sale **dudosa** (en amarillo) con el porqué. Si el PDF no trae fichas con código, cada página se lee
como una foto de una lista (`leer.py`).
"""

from __future__ import annotations

import json
import re
import subprocess
import sys
import tempfile
import unicodedata
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).parent))   # con -I, Python no mira la carpeta del programa
from PIL import Image  # noqa: E402

import leer as fotos  # noqa: E402

PDF = Path(__file__).with_name("pdf.ps1")
ANCHO = 1800          # ancho al que se dibuja cada página para leerla
ANCHO_VER = 1100      # y el de la imagen que se enseña al revisar
LECTURAS = [("en-US", 1.0), ("es-ES", 1.5)]   # la primera manda en los números; la segunda, en los acentos
A_LA_VEZ = 3

_DIGITOS = str.maketrans("OoQIl|SBZ", "000111582")
_NUMERO = r"[\dOoIl][\dOoIlSBZ]{0,2}(?:[,.]\s?[\dOoIlSBZ]{2,3}|[\dOoIlSBZ]{1,3})*"
_PRECIO = re.compile(r"(\*?)\s*R\s?[D0O]\s*[\$S5]\s*(" + _NUMERO + r")\s*([ce(]\s*[/lI1]\s*[uU]\b|[/lI]\s*un\w*)?")
_CODIGO = re.compile(r"C[OÓ0]D[I1l][GC6][O0]\s*[:.;•]*\s*([A-Za-z0-9-]{5,16})", re.I)
_SUELTO = re.compile(r"^[A-Z]{2,4}-?[\dOIl]{3,5}[A-Z]?$")
_SUBCAJA = re.compile(r"[Ss5]ub\s?caja\s*[xX×]\s*([\dOoIl]{1,3})(?![\dOoIl,.])")
_CAJA = re.compile(r"(?<![Bb])(?<![Bb]\s)\b[CcG]aja\s*[xX×]\s*([\dOoIl]{1,4})(?![\dOoIl,.])")


def dibujar(pdf: str, base: Path) -> int:
    hecho = subprocess.run(
        ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(PDF),
         "-Pdf", pdf, "-Salida", str(base), "-Ancho", str(ANCHO)],
        capture_output=True, timeout=300, check=False, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    salida = hecho.stdout.decode("utf-8", errors="ignore").strip()
    try:
        r = json.loads(salida.splitlines()[-1])
    except (IndexError, ValueError):
        raise ValueError("Windows no pudo dibujar las páginas de este PDF.") from None
    if r.get("error"):
        raise ValueError(r["error"])
    return int(r["paginas"])


# ------------------------------------------------------------ una lectura de una página

def _lineas(imagen: Image.Image, idioma: str, escala: float) -> list[dict[str, Any]]:
    """Las líneas de la página, de arriba abajo, con su texto, su caja y las palabras que la forman."""
    if escala != 1:
        imagen = imagen.resize((round(imagen.width * escala), round(imagen.height * escala)), Image.LANCZOS)
    try:
        crudas = fotos._ocr(imagen, idioma)
    except ValueError:      # página sin nada que leer
        return []
    salida = []
    for linea in crudas:
        ps = [{"t": p["t"], "x": p["x"] / escala, "y": p["y"] / escala, "w": p["w"] / escala, "h": p["h"] / escala}
              for p in (linea or {}).get("palabras") or []]
        if ps:
            salida.append(_linea(ps))
    return sorted(salida, key=lambda l: (l["y0"], l["x0"]))


def _linea(ps: list[dict[str, Any]]) -> dict[str, Any]:
    return {"t": " ".join(p["t"] for p in ps), "palabras": ps, "x0": min(p["x"] for p in ps), "y0": min(p["y"] for p in ps),
            "x1": max(p["x"] + p["w"] for p in ps), "y1": max(p["y"] + p["h"] for p in ps), "h": max(p["h"] for p in ps)}


def _tramo(linea: dict[str, Any], desde: int, hasta: int) -> dict[str, Any]:
    """La parte de la línea que ocupan esas letras («RD$2,500 RD$440» son dos precios)."""
    pos, ps = 0, []
    for p in linea["palabras"]:
        if pos < hasta and pos + len(p["t"]) > desde:
            ps.append(p)
        pos += len(p["t"]) + 1
    return _linea(ps or linea["palabras"])


def arreglar_codigo(texto: str) -> str:
    """«UNKCABOO152» → «UNKCAB00152»: detrás de las letras van números, y el OCR confunde O/0, I/1, S/5…"""
    t = re.sub(r"[^A-Z0-9]", "", texto.replace("l", "1").upper())
    m = re.search(r"([0-9OI][0-9OISBZ]{2,})([A-Z]?)$", t)
    if not m or not m.start():
        return t
    return t[:m.start()].translate(str.maketrans("015", "OIS")) + m.group(1).translate(_DIGITOS) + m.group(2)


def numero(texto: str) -> int | None:
    t = re.sub(r"\s", "", texto).translate(_DIGITOS)
    m = re.match(r"^(.*\d)[.,](\d{2})$", t)      # los centavos no cuentan
    d = re.sub(r"\D", "", m.group(1) if m else t)
    return int(d) if d and 0 < int(d) < 10_000_000 else None


def fichas(lineas: list[dict[str, Any]], alto: float, ancho: float) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Las fichas de una página, con lo que dice esta lectura, y los precios que no son de ninguna."""
    anclas = []
    for l in lineas:
        m = _CODIGO.search(l["t"])
        if m:
            anclas.append({"codigo": arreglar_codigo(m.group(1)), "rotulo": True, "l": _tramo(l, m.start(), m.end())})
    if not anclas:
        for l in lineas:
            p = l["palabras"][0]
            if _SUELTO.match(p["t"].rstrip(":.,")) and p["h"] > alto * 0.006:
                anclas.append({"codigo": arreglar_codigo(p["t"]), "rotulo": False, "l": _linea([p])})
    # con rótulo, el nombre va encima del código: las líneas del mismo tamaño que empiezan donde él
    for a in anclas:
        c, nombre, tope = a["l"], [], a["l"]["y0"]
        if a["rotulo"]:
            for l in sorted((l for l in lineas if l["y1"] <= c["y0"] + c["h"] * 0.5), key=lambda l: -l["y0"]):
                if tope - l["y1"] > alto * 0.075 or _PRECIO.search(l["t"]) or re.search(r"PRECIO|C[OÓ]DIGO|AGOTADO", l["t"], re.I):
                    if l["x0"] >= c["x0"] - ancho * 0.12:
                        break
                    continue
                if abs(l["x0"] - c["x0"]) <= ancho * 0.09 and l["h"] >= c["h"] * 0.6 and re.search(r"\w{2}", l["t"]):
                    nombre.insert(0, l)
                    tope = l["y0"]
        a.update(nombre=" ".join(l["t"] for l in nombre), y0=tope - alto * (0.004 if a["rotulo"] else 0.03),
                 x0=min([c["x0"]] + [l["x0"] for l in nombre]))
    anclas.sort(key=lambda a: (a["y0"], a["x0"]))
    # fichas una al lado de la otra: cada una llega hasta donde empieza la siguiente de su fila
    for a in anclas:
        fila = [b for b in anclas if abs(b["l"]["y0"] - a["l"]["y0"]) < alto * 0.03]
        der = [b["x0"] for b in fila if b["x0"] > a["x0"] + ancho * 0.1]
        izq = [b for b in fila if b["x0"] < a["x0"] - ancho * 0.1]
        a["fin_x"] = min(der) - ancho * 0.02 if der else ancho
        a["ini_x"] = a["x0"] - ancho * 0.02 if izq else 0
        a["fin_y"] = min((b["y0"] for b in anclas if b["y0"] > a["y0"] + alto * 0.03 and not any(b is f for f in fila)), default=alto)
    salida = []
    con_dueno: set[tuple[float, float]] = set()     # los precios de comprar que ya son de una ficha
    for a in anclas:
        def suya(t: dict[str, Any], a: dict[str, Any] = a) -> bool:
            cx, cy = (t["x0"] + t["x1"]) / 2, (t["y0"] + t["y1"]) / 2
            return a["y0"] <= cy < a["fin_y"] and a["ini_x"] <= cx <= a["fin_x"]
        precio = venta = cu = unidad = None
        otros, usados = [], [a["l"]]
        sub = caja = None
        agotado = False
        for l in lineas:
            for m in _PRECIO.finditer(l["t"]):
                t = _tramo(l, m.start(), m.end())
                v = numero(m.group(2))
                if v is None or not suya(t):
                    continue
                usados.append(t)
                antes = l["t"][:m.start()].upper()
                if "VENTA" in antes or "CAC" in antes:
                    venta = venta or v
                elif "PRECIO" in antes:
                    if precio is None:
                        precio = v
                        con_dueno.add((t["x0"], t["y0"]))
                elif re.search("un", m.group(3) or "", re.I):
                    if unidad is None:
                        unidad = v
                        con_dueno.add((t["x0"], t["y0"]))
                elif m.group(1) or m.group(3):
                    if cu is None:
                        cu = v
                        con_dueno.add((t["x0"], t["y0"]))
                else:
                    otros.append(v)
            if not suya(l):
                continue
            if (m := _SUBCAJA.search(l["t"])):
                sub = sub or numero(m.group(1))
            if (m := _CAJA.search(l["t"])):
                caja = caja or numero(m.group(1))
            if re.search(r"AG[O0]TAD[O0]", l["t"], re.I):
                agotado = True
        if not (precio or cu or unidad or otros or agotado or a["rotulo"]):
            continue        # algo que parecía un código (en la foto de una caja) y no tiene precio
        arriba, abajo = a["y0"], min(a["fin_y"], max(t["y1"] for t in usados) + alto * 0.008)
        xs = [t["x0"] for t in usados], [t["x1"] for t in usados]
        salida.append({"codigo": a["codigo"], "rotulo": a["rotulo"], "nombre": a["nombre"], "y": a["l"]["y0"], "x": a["x0"],
                       "precio": precio, "venta": venta, "cu": cu, "unidad": unidad, "otros": otros, "sub": sub, "caja": caja, "agotado": agotado,
                       "marco": [min(xs[0]) - ancho * 0.01, arriba, max(xs[1]) + ancho * 0.01, abajo]})
    return salida, _sueltos(lineas, con_dueno)


def _sueltos(lineas: list[dict[str, Any]], con_dueno: set[tuple[float, float]]) -> list[dict[str, Any]]:
    """Los precios de comprar («PRECIO:», «c/u») que no son de ninguna ficha: ahí hay un producto sin código leído."""
    salida = []
    for l in lineas:
        for m in _PRECIO.finditer(l["t"]):
            t, v, antes = _tramo(l, m.start(), m.end()), numero(m.group(2)), l["t"][:m.start()].upper()
            if v is None or (t["x0"], t["y0"]) in con_dueno or "VENTA" in antes or "CAC" in antes:
                continue
            if "PRECIO" in antes or m.group(1) or m.group(3):
                salida.append({"precio": v, "marco": [l["x0"], t["y0"], t["x1"], t["y1"]]})
    return salida


def _completar(filas: list[dict[str, Any]], sueltos: list[list[dict[str, Any]]], alto: float) -> list[dict[str, Any]]:
    """Añade las filas de los precios sueltos, salvo que otra lectura sí haya leído esa ficha con ese precio."""
    nuevos: list[dict[str, Any]] = []
    for s in (s for ss in sueltos for s in ss):
        cy = (s["marco"][1] + s["marco"][3]) / 2
        if any(f["marco"][1] <= cy <= f["marco"][3] and f["marco"][0] <= (s["marco"][0] + s["marco"][2]) / 2 <= f["marco"][2]
               and f["precio"] == s["precio"] for f in filas) \
                or any(abs((n["marco"][1] + n["marco"][3]) / 2 - cy) < alto * 0.012 and abs(n["marco"][0] - s["marco"][0]) < 250 for n in nuevos):
            continue
        nuevos.append({"marca": "", "modelo": "", "codigo": "", "precio": s["precio"], "agotado": False, "nota": "", "dudoso": True,
                       "motivo": "no se leyó el código de este producto: escríbelo mirando la página, o quita la fila", "columna": 1, "marco": s["marco"]})
    return sorted(filas + nuevos, key=lambda f: f["marco"][1]) if nuevos else filas


def categoria(lineas: list[dict[str, Any]], alto: float) -> str:
    """El título de la página («AUDÍFONOS BLUETOOTH»): lo que va arriba del todo, sin el logo."""
    arriba = [l for l in lineas if l["y0"] < alto * 0.075 and re.search(r"[A-Za-zÁ-ú]{4}", l["t"])
              and not re.search(r"H?ORA\W*$", l["t"], re.I)]
    return re.sub(r"\s+", " ", max(arriba, key=lambda l: l["h"] * len(l["t"]))["t"]).strip(" -·.") if arriba else ""


# ------------------------------------------------------------ juntar las lecturas

def _elegir(valores: list[Any]) -> tuple[Any, bool]:
    """El valor que más lecturas dan (la primera manda en un empate) y si no coinciden."""
    hay = [v for v in valores if v not in (None, "", [])]
    if not hay:
        return None, False
    votos = Counter(hay)
    return max(hay, key=lambda v: (votos[v], -hay.index(v))), len(votos) > 1


def _dinero(v: int) -> str:
    return f"RD${v:,}"


def juntar(por_lectura: list[list[dict[str, Any]]], titulo: str, alto: float) -> list[dict[str, Any]]:
    """Una fila por ficha: la misma ficha de cada lectura es la que tiene el código en el mismo sitio."""
    grupos: list[list[dict[str, Any]]] = []
    for fs in por_lectura:
        for f in fs:
            g = next((g for g in grupos if abs(g[0]["y"] - f["y"]) < alto * 0.012 and abs(g[0]["x"] - f["x"]) < 250), None)
            if g:
                g.append(f)
            else:
                grupos.append([f])
    filas = []
    for g in sorted(grupos, key=lambda g: (round(g[0]["y"] / (alto * 0.03)), g[0]["x"])):
        dudas = []
        codigo, distinto = _elegir([f["codigo"] for f in g])
        if distinto:
            dudas.append("las lecturas no coinciden en el código: " + " o ".join(dict.fromkeys(f["codigo"] for f in g)))
        agotado = any(f["agotado"] for f in g)
        precio, d1 = _elegir([f["precio"] for f in g])
        venta, _ = _elegir([f["venta"] for f in g])
        cu, d2 = _elegir([f["cu"] for f in g])
        sub, d3 = _elegir([f["sub"] for f in g])
        caja, _ = _elegir([f["caja"] for f in g])
        otros, _ = _elegir([tuple(sorted(f["otros"])) for f in g if f["otros"]])
        otros = list(otros or [])
        notas = []
        if d1 or d2 or d3:
            dudas.append("las lecturas no coinciden en el precio")
        por_unidad, _ = _elegir([f["unidad"] for f in g])     # «RD$3,000/unidad»: es el precio y ya
        if precio is None and (sub or cu):
            # precio por subcaja: el total es el mayor y el de la caja (por unidad), el menor
            total = max(otros) if otros else None
            de_caja = min(otros) if len(set(otros)) > 1 else None
            if cu is None and total and sub:
                cu = round(total / sub)
                if sub > 1:
                    dudas.append(f"no se leyó el precio de cada uno: sale de {_dinero(total)} ÷ {sub}")
            elif cu and total and sub and cu * sub != total:
                dudas.append(f"no cuadra: {sub} × {_dinero(cu)} son {_dinero(cu * sub)} y dice {_dinero(total)}")
            elif cu and not (total and sub):
                dudas.append("no se leyó la subcaja completa")
            precio = cu
            if sub and total:
                notas.append(f"Subcaja de {sub}: {_dinero(total)}")
            if de_caja:
                notas.append(f"Caja{f' de {caja}' if caja else ''}: {_dinero(de_caja)} c/u")
                if cu and de_caja > cu:
                    dudas.append("el precio por caja sale más caro que por subcaja")
        elif precio is None and por_unidad:
            precio = por_unidad
        elif precio is None and otros:
            precio = otros[0]
            if len(set(otros)) > 1:
                dudas.append("hay varios precios: " + ", ".join(map(_dinero, otros)))
        if venta:
            notas.append(f"Precio de venta CAC: {_dinero(venta)}")
            if precio and precio >= venta:
                dudas.append("el precio sale mayor que el de venta")
        if agotado:
            precio = None
            notas.insert(0, "Agotado")
        elif precio is None:
            dudas.insert(0, "no se leyó el precio")
        if g[0]["rotulo"]:
            nombre = _nombre([f["nombre"] for f in g])
            if not nombre:
                dudas.append("no se leyó el nombre")
        else:
            nombre = f"{titulo} {codigo}".strip()
        filas.append({"marca": "", "modelo": nombre or codigo, "codigo": codigo, "precio": precio, "agotado": agotado, "nota": " · ".join(notas),
                      "dudoso": bool(dudas), "motivo": "; ".join(dudas), "columna": 1, "marco": g[0]["marco"]})
    return filas


def _nombre(nombres: list[str]) -> str:
    nombre = max((n for n in nombres if n), key=lambda n: (nombres.count(n), -nombres.index(n)), default="")
    nombre = re.sub(r"\s+", " ", nombre).strip(" -·.•")
    nombre = re.sub(r"\bTYPE\s?-\s?C\b", "TYPE-C", nombre)
    return " ".join(_palabra(p) for p in nombre.split(" "))


def _palabra(p: str) -> str:
    """«EIOO» es E100 y «loow» es 100W: en una palabra corta, tres letras seguidas que parecen números lo son."""
    m = re.fullmatch(r"([A-Za-z]?)([\dIlOo]{3,4})([WwMmAaVv]?)", p)
    return m.group(1) + m.group(2).translate(_DIGITOS).replace("o", "0") + m.group(3).upper() if m else p


def _titulo(titulos: list[str]) -> str:
    """El título de la página en minúsculas («Audífonos bluetooth»). Los acentos los pone la lectura en español,
    que solo se usa si por lo demás dice lo mismo que la primera."""
    hay = [re.sub(r"\s+", " ", t).strip() for t in titulos if t]
    if not hay:
        return ""
    base = lambda t: re.sub(r"[^a-z0-9]", "", re.sub(r"(?<=[a-z])6(?=[a-z])", "a", unicodedata.normalize("NFKD", t).lower()))   # noqa: E731 («r6pida»)
    t = next((x for x in hay[1:] if base(x) == base(hay[0])), hay[0])
    ps = [w.upper() if re.search(r"\d", w) and not re.search(r"\d(mm|mah)$", w, re.I) else "GaN" if re.fullmatch(r"Ga\w?[NnVvg]", w) else w.lower() for w in t.split(" ")]
    t = re.sub(r"\btipo c\b", "tipo C", " ".join(ps))
    return t[:1].upper() + t[1:]


def _suplidor(filas: list[dict[str, Any]], texto: str) -> str:
    """De quién es el catálogo. UNYKO y UNYKO GO mandan listas aparte: son dos suplidores."""
    if filas and sum(f["codigo"].startswith("UNK") for f in filas) > len(filas) / 2:
        go = sum(bool(re.search(r"\bGO\b", f["modelo"], re.I)) for f in filas)
        return "UNYKO GO" if go > len(filas) / 2 else "UNYKO"
    if len(re.findall(r"\b[1I]\s?HORA\b", texto, re.I)) >= 2:
        return "1Hora"
    return ""


# ------------------------------------------------------------ el PDF entero

def leer_pdf(pdf: str, salida: str) -> dict[str, Any]:
    with tempfile.TemporaryDirectory(prefix="precios_pdf_") as carpeta:
        base = Path(carpeta) / "p"
        n = dibujar(pdf, base)
        rutas = [Path(f"{base}-{k + 1}.png") for k in range(n)]

        def pagina(k: int) -> dict[str, Any]:
            with Image.open(rutas[k]) as abierta:
                # el fondo del PDF puede venir transparente: se pone blanco
                color = abierta.convert("RGBA")
                hoja = Image.new("RGBA", color.size, "white")
                hoja.alpha_composite(color)
                hoja = hoja.convert("RGB")
            ver = hoja.resize((ANCHO_VER, round(hoja.height * ANCHO_VER / hoja.width)), Image.LANCZOS)
            ver.save(f"{salida}-{k + 1}.jpg", quality=82)
            gris = hoja.convert("L")
            lecturas = [_lineas(gris, *l) for l in LECTURAS]
            ancho, alto = gris.size
            leidas = [fichas(ls, alto, ancho) for ls in lecturas]
            filas = juntar([fs for fs, _ in leidas], _titulo([categoria(ls, alto) for ls in lecturas]), alto)
            filas = _completar(filas, [s for _, s in leidas], alto)
            esc = ANCHO_VER / ancho
            for f in filas:
                f["pagina"] = k + 1
                f["caja"] = [round(v * esc) for v in f.pop("marco")]
            return {"ancho": ver.width, "alto": ver.height, "filas": filas, "texto": "\n".join(l["t"] for ls in lecturas for l in ls), "primera": lecturas[0]}

        with ThreadPoolExecutor(A_LA_VEZ) as grupo:
            paginas = list(grupo.map(pagina, range(n)))
        filas = [f for p in paginas for f in p["filas"]]
        texto = "\n".join(p["texto"] for p in paginas)
        suplidor, vigencia = _suplidor(filas, texto), fotos._vigencia("\n".join(l["t"] for l in paginas[0]["primera"])) if paginas else ""
        if not any(f["codigo"] for f in filas):       # no son fichas con código: cada página es una lista como las de las fotos
            filas, suplidor, vigencia = _como_fotos(rutas, paginas)
    if not filas:
        raise ValueError("No encontré productos con precio en este PDF.")
    veces = Counter(f["codigo"] for f in filas if f.get("codigo"))
    for f in filas:
        if veces.get(f.get("codigo") or "", 0) > 1:
            f["dudoso"] = True
            f["motivo"] = "; ".join(x for x in (f["motivo"], f"el código {f['codigo']} sale {veces[f['codigo']]} veces") if x)
    return {"proveedor": suplidor, "vigencia": vigencia, "filas": filas,
            "paginas": [{"ancho": p["ancho"], "alto": p["alto"]} for p in paginas], "ancho": paginas[0]["ancho"], "alto": paginas[0]["alto"]}


def _como_fotos(rutas: list[Path], paginas: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], str, str]:
    filas: list[dict[str, Any]] = []
    suplidor = vigencia = ""
    for k, ruta in enumerate(rutas):
        try:
            r = fotos.leer(ruta.read_bytes())
        except ValueError:      # una portada, o una página sin precios
            continue
        suplidor, vigencia = suplidor or r["proveedor"], vigencia or r["vigencia"]
        esc = paginas[k]["ancho"] / r["ancho"]
        filas += [{**f, "codigo": "", "nota": "", "agotado": False, "pagina": k + 1, "caja": [round(v * esc) for v in f["caja"]]} for f in r["filas"]]
    return filas, suplidor, vigencia


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    try:
        print(json.dumps(leer_pdf(sys.argv[1], sys.argv[2]), ensure_ascii=False))
    except Exception as e:  # noqa: BLE001 (el servidor muestra el mensaje)
        print(json.dumps({"error": str(e)[:400]}, ensure_ascii=False))
        sys.exit(1)
