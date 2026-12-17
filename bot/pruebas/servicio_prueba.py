"""Arranca el servicio del bot para PRUEBAS: igual que servicio.py, pero las contraseñas van a un almacén en memoria
(nunca al Administrador de credenciales de Windows). Usar con BOT_DATOS y CARPETA_ENTRADA de una carpeta de prueba.

    set BOT_TOKEN=… & set BOT_PUERTO=5196 & set BOT_DATOS=…\\prueba\\bot & python bot/pruebas/servicio_prueba.py
"""
import os
import runpy
import sys

BOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BOT)
if not os.environ.get("BOT_DATOS"):
    sys.exit("Falta BOT_DATOS (una carpeta de prueba): así no se tocan los datos reales del bot.")

from motor_bot import secretos  # noqa: E402

secretos.usar_almacen(secretos.AlmacenMemoria())
runpy.run_path(os.path.join(BOT, "servicio.py"), run_name="__main__")
