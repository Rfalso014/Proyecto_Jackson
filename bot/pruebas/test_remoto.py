"""Pruebas de motor_bot/remoto.py (sin navegador):  python -m unittest discover -s bot/pruebas"""
import os
import sys
import threading
import time
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from motor_bot import remoto  # noqa: E402
from motor_bot.remoto import ErrorRemoto, SesionRemota, digitos_fecha, validar_accion  # noqa: E402


class Acciones(unittest.TestCase):
    def test_raton_se_limita_a_la_pantalla(self):
        a = validar_accion({"tipo": "abajo", "x": 5000, "y": -3, "boton": "derecho", "n": 9})
        self.assertEqual(a, {"tipo": "abajo", "x": remoto.ANCHO, "y": 0, "boton": "derecho", "n": 3})

    def test_texto_con_acentos_y_enie(self):
        self.assertEqual(validar_accion({"tipo": "escribir", "texto": "Año Señal ÁÉÍÓÚ ü"})["texto"], "Año Señal ÁÉÍÓÚ ü")

    def test_quita_caracteres_de_control(self):
        self.assertEqual(validar_accion({"tipo": "pegar", "texto": "a\x00b\x1bc\td"})["texto"], "abc\td")

    def test_teclas_y_atajos(self):
        for t in ("Enter", "Tab", "Shift+Tab", "Control+a", "Control+Shift+Z", "Alt+ArrowLeft", "F5", "Space", "Escape"):
            self.assertEqual(validar_accion({"tipo": "tecla", "tecla": t})["tecla"], t)
        for t in ("", "Control+", "rm -rf", "Enter Enter", "a+b+c+d+e"):
            with self.assertRaises(ErrorRemoto, msg=t):
                validar_accion({"tipo": "tecla", "tecla": t})

    def test_rechaza_lo_desconocido(self):
        for a in ({"tipo": "evaluar", "codigo": "1"}, {"tipo": "abajo", "x": "a", "y": 1}, {"tipo": "escribir", "texto": ""},
                  {"tipo": "escribir", "texto": "x" * 3000}, {"tipo": "abajo", "x": 1, "y": 1, "boton": "cuarto"}, "clic"):
            with self.assertRaises(ErrorRemoto, msg=str(a)):
                validar_accion(a)

    def test_fechas_en_los_dos_ordenes(self):
        self.assertEqual(digitos_fecha("date", "2026-12-01"), ["12012026", "01122026"])
        self.assertEqual(digitos_fecha("datetime-local", "2026-12-01T14:30"), ["120120261430", "011220261430"])
        self.assertEqual(digitos_fecha("time", "08:05"), ["0805"])
        self.assertEqual(digitos_fecha("month", "2026-12"), [])
        self.assertEqual(digitos_fecha("date", "1/12/2026"), [])


class Sesion(unittest.TestCase):
    def test_cuadro_espera_y_devuelve_solo_el_ultimo(self):
        s = SesionRemota(inactivo_s=999)
        try:
            self.assertEqual(s.cuadro(0, espera=0.1), {"n": 0, "terminada": False})
            threading.Timer(0.2, s._al_cuadro, args=({"data": "AAA", "metadata": {"deviceWidth": 1366, "deviceHeight": 850}, "sessionId": 1},)).start()
            t = time.monotonic()
            c = s.cuadro(0, espera=3)
            self.assertLess(time.monotonic() - t, 2)
            self.assertEqual((c["n"], c["img"]), (1, "AAA"))
            s._al_cuadro({"data": "BBB", "metadata": {}, "sessionId": 2})
            s._al_cuadro({"data": "CCC", "metadata": {}, "sessionId": 3})
            self.assertEqual(s.cuadro(1, espera=0)["img"], "CCC")      # solo se guarda el último
            self.assertEqual(s._acks.qsize(), 3)                         # cada cuadro se confirma (en el hilo de trabajo)
        finally:
            s.terminar()
        self.assertIsNone(s._cuadro)                                     # al terminar no queda ninguna imagen en memoria

    def test_cancela_si_nadie_esta_conectado(self):
        llamado = threading.Event()
        s = SesionRemota(al_inactivo=llamado.set, inactivo_s=1)
        try:
            self.assertTrue(llamado.wait(10))
            self.assertIn("Nadie estuvo conectado", s.aviso)
        finally:
            s.terminar()

    def test_mirar_mantiene_viva_la_sesion(self):
        llamado = threading.Event()
        s = SesionRemota(al_inactivo=llamado.set, inactivo_s=6)
        try:
            for _ in range(5):
                time.sleep(2)
                s.estado()
            self.assertFalse(llamado.is_set())
        finally:
            s.terminar()

    def test_encolar_valida_todo_antes(self):
        s = SesionRemota(inactivo_s=999)
        try:
            with self.assertRaises(ErrorRemoto):
                s.encolar([{"tipo": "mover", "x": 1, "y": 1}, {"tipo": "malo"}])
            self.assertEqual(s._acciones.qsize(), 0)
            self.assertEqual(s.encolar([{"tipo": "mover", "x": 1, "y": 1}, {"tipo": "tecla", "tecla": "Enter"}]), 2)
        finally:
            s.terminar()


if __name__ == "__main__":
    unittest.main()
