"""ERP FALSO para probar el bot sin tocar el ERP real (solo escucha en 127.0.0.1).

Tiene lo que suele complicar una grabación:
- inicio de sesión (usuario «prueba», contraseña de prueba ERP_FALSO_CLAVE; no es de nadie),
- una lista desplegable <select> (módulo), un calendario del navegador (<input type="date">) y un campo de texto libre,
- un botón que abre el detalle en una VENTANA NUEVA,
- la descarga de un Excel de ventas que la app reconoce (columnas «Artículo Cod.» y «Modelo»).

El Excel depende del módulo y la fecha elegidos y se guarda en memoria: pedir lo mismo devuelve EXACTAMENTE los mismos
bytes (así se comprueba que la descarga del bot baja el mismo archivo que la grabación).

    python bot/pruebas/erp_falso.py [puerto]        (por defecto 8097)
"""

import hashlib
import html
import io
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

USUARIO = "prueba"
ERP_FALSO_CLAVE = "ErpFalso2026"          # contraseña de PRUEBA del ERP falso (no es de nadie)
MODULOS = {"EP": "Equipos propios", "CL": "Claro", "AC": "Accesorios"}
_excel = {}

PIE = "</main></body></html>"


def cabeza(titulo):
    return ("<!DOCTYPE html><html lang='es'><head><meta charset='utf-8'><title>%s · ERP falso</title>"
            "<style>body{font:15px system-ui;margin:0;background:#f1f5f9}main{max-width:720px;margin:40px auto;background:#fff;"
            "padding:24px;border-radius:12px}label{display:block;margin:12px 0 4px;font-weight:600}input,select{font:inherit;"
            "padding:6px;width:280px}button,a.boton{font:inherit;margin-top:16px;padding:8px 16px;background:#0f766e;color:#fff;"
            "border:0;border-radius:6px;cursor:pointer;text-decoration:none;display:inline-block}</style></head><body><main>"
            "<h1>%s</h1>" % (html.escape(titulo), html.escape(titulo)))


def excel(mod, desde):
    clave = (mod, desde)
    if clave not in _excel:
        import openpyxl
        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = "Ventas"
        ws.append(["Reporte de ventas %s desde %s" % (MODULOS.get(mod, mod), desde)])
        ws.append(["Artículo Cod.", "Modelo", "Tienda 1", "Tienda 2"])
        prefijo = "EP " if mod == "EP" else ""
        for i, (modelo, a, b) in enumerate([("GALAXY A16 128GB NEGRO", 3, 1), ("REDMI 14C 256GB AZUL", 2, 4), ("MOTO G24 128GB GRIS", 0, 2)]):
            ws.append(["%s%03d" % (mod, i + 1), prefijo + modelo, a, b])
        buf = io.BytesIO()
        wb.save(buf)
        _excel[clave] = buf.getvalue()
    return _excel[clave]


class Erp(BaseHTTPRequestHandler):
    def log_message(self, formato, *args):  # solo la ruta, nunca lo que se escribe
        sys.stdout.write("ERP falso: %s %s\n" % (self.command, urlparse(self.path).path))
        sys.stdout.flush()

    def _enviar(self, codigo, cuerpo, tipo="text/html; charset=utf-8", extra=None):
        datos = cuerpo.encode("utf-8") if isinstance(cuerpo, str) else cuerpo
        self.send_response(codigo)
        self.send_header("Content-Type", tipo)
        self.send_header("Content-Length", str(len(datos)))
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(datos)

    def _ir(self, a, extra=None):
        self.send_response(303)
        self.send_header("Location", a)
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _sesion(self):
        return "erp_sesion=ok" in (self.headers.get("Cookie") or "")

    def do_GET(self):  # noqa: N802
        u = urlparse(self.path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        if u.path in ("/", "/login"):
            if self._sesion():
                return self._ir("/reportes")
            error = "<p style='color:#b91c1c'>Usuario o contraseña incorrectos.</p>" if q.get("error") else ""
            return self._enviar(200, cabeza("Entrar al ERP") + error +
                                "<form method='post' action='/login'><label for='usuario'>Usuario</label>"
                                "<input id='usuario' name='usuario' autocomplete='username'>"
                                "<label for='clave'>Contraseña</label><input id='clave' name='clave' type='password' autocomplete='current-password'>"
                                "<br><button type='submit'>Entrar</button></form>" + PIE)
        if not self._sesion():
            return self._ir("/login")
        if u.path == "/reportes":
            opciones = "".join("<option value='%s'>%s</option>" % (k, v) for k, v in MODULOS.items())
            return self._enviar(200, cabeza("Reporte de ventas") +
                                "<label for='modulo'>Módulo</label><select id='modulo'><option value=''>Elige…</option>%s</select>"
                                "<label for='desde'>Desde</label><input id='desde' type='date'>"
                                "<label for='nota'>Nota (no cambia el reporte)</label><input id='nota'>"
                                "<br><button type='button' id='ver'>Ver detalle</button><p id='falta' style='color:#b91c1c'></p>"
                                "<script>document.getElementById('ver').onclick=function(){var m=document.getElementById('modulo').value,"
                                "d=document.getElementById('desde').value;if(!m||!d){document.getElementById('falta').textContent='Elige el módulo y la fecha.';return;}"
                                "window.open('/detalle?modulo='+encodeURIComponent(m)+'&desde='+encodeURIComponent(d),'_blank');};</script>" % opciones + PIE)
        if u.path == "/detalle":
            mod, desde = q.get("modulo", ""), q.get("desde", "")
            if mod not in MODULOS or not desde:
                return self._enviar(400, cabeza("Faltan datos") + PIE)
            return self._enviar(200, cabeza("Detalle de ventas %s desde %s" % (MODULOS[mod], desde)) +
                                "<p>Hay 3 artículos.</p><a class='boton' id='exportar' href='/excel?modulo=%s&amp;desde=%s'>Exportar a Excel</a>"
                                % (html.escape(mod), html.escape(desde)) + PIE)
        if u.path == "/excel":
            mod, desde = q.get("modulo", ""), q.get("desde", "")
            if mod not in MODULOS or not desde:
                return self._enviar(400, "faltan datos", "text/plain")
            datos = excel(mod, desde)
            sys.stdout.write("ERP falso: Excel %s %s sha256=%s\n" % (mod, desde, hashlib.sha256(datos).hexdigest()[:16]))
            return self._enviar(200, datos, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                                {"Content-Disposition": "attachment; filename=\"ventas_%s_%s.xlsx\"" % (mod, desde)})
        return self._enviar(404, cabeza("No existe") + PIE)

    def do_POST(self):  # noqa: N802
        if urlparse(self.path).path != "/login":
            return self._enviar(404, "no", "text/plain")
        n = int(self.headers.get("Content-Length") or 0)
        datos = {k: v[0] for k, v in parse_qs(self.rfile.read(min(n, 10000)).decode("utf-8")).items()}
        if datos.get("usuario") == USUARIO and datos.get("clave") == ERP_FALSO_CLAVE:
            return self._ir("/reportes", {"Set-Cookie": "erp_sesion=ok; Path=/; HttpOnly"})
        return self._ir("/login?error=1")


if __name__ == "__main__":
    puerto = int(sys.argv[1]) if len(sys.argv) > 1 else 8097
    print("ERP falso en http://127.0.0.1:%d (usuario «%s»)" % (puerto, USUARIO), flush=True)
    ThreadingHTTPServer(("127.0.0.1", puerto), Erp).serve_forever()
