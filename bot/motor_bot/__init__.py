"""Motor del bot propio del sistema: graba y reproduce pasos en el navegador (Playwright).

Es el mismo motor del sistema de distribución de Luis (que viene del «Bot de pruba», webbot v3.6).
Solo se cambió dónde trabaja: `RAIZ` es la carpeta `app/data/bot` del Asistente de Compras
(o la que diga la variable BOT_DATOS).
Las contraseñas siguen yendo SIEMPRE al Administrador de credenciales de Windows (`secretos.py`).
"""

import os


VERSION = "3.6-asistente"

RAIZ = os.environ.get("BOT_DATOS") or os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "data", "bot")


def carpeta(nombre):
    """Devuelve (y crea si hace falta) una carpeta de trabajo dentro de data/bot."""
    ruta = os.path.join(RAIZ, nombre)
    os.makedirs(ruta, exist_ok=True)
    return ruta
