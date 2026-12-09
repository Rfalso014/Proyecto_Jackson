# API de la web de Luis para Carlos (inventario) y Jackson (compras)

Versión 1. La web de Luis es el centro: guarda los equipos por vencer, las marcas, los traslados y los avisos. La web de Carlos y la de Jackson se conectan a esta API desde su **servidor** (backend), nunca desde el navegador: la llave no debe llegar al navegador.

## 1. Conexión

| | |
|---|---|
| Dirección | `http://<IP de la PC de Luis>:8002/api/v1` (Luis la copia de *Configuración → Carlos y Jackson*) |
| Llave | `Authorization: Bearer <llave>` en cada pedido. Luis crea una para cada uno; se muestra una sola vez |
| Formato | JSON (`Content-Type: application/json`), UTF-8. Fechas en ISO 8601 con la zona de RD (`-04:00`) |
| Por ahora | Solo red local (cable o Wi-Fi de la oficina). Por Tailscale o internet responde 403 |
| En la PC de Luis | `http://127.0.0.1:8002/api/v1` sin llave, con `X-Sistema: jackson` (solo sirve dentro de esa PC) |
| Desde otra PC | `http://10.0.0.158:8002/api/v1` con `Authorization: Bearer <llave de Jackson>` y sin `X-Sistema` (guía de Luis: `CONEXION_JACKSON.md`) |

Prueba rápida:

```powershell
curl.exe -H "Authorization: Bearer LA_LLAVE" http://IP_DE_LUIS:8002/api/v1/salud
```

Responde quién eres y qué puedes hacer: `{"ok": true, "sistema": "carlos", "nombre": "Carlos (inventario)", "permisos": [...], "hora": "...", "version": 1}`.

## 2. Quién puede qué

| Acción | Carlos | Jackson |
|---|:-:|:-:|
| Ver equipos por vencer | ✔ | ✔ |
| Marcar «etiqueta roja» / «próximo a vencer» | ✔ | ✘ (403) |
| Agregar / quitar equipos de la lista | ✔ | ✘ (403) |
| Descargar la lista (Excel) | ✔ | ✘ (403) |
| Ver traslados y la ruta (Mover) | ✔ | ✔ |
| Poner, cambiar y cancelar **sus** traslados | ✘ (403) | ✔ |
| Marcar **cualquier** traslado como hecho (por IMEI o sugerido) | ✔ | ✔ |
| Enviar sus **sugerencias de traslado** (modelo y cantidad) | ✘ (403) | ✔ |

Un traslado solo lo cambia o cancela quien lo puso; **marcarlo como hecho** lo puede cualquiera (Luis, Carlos o Jackson), y se avisa a los otros dos. Si no estás de acuerdo con uno de Luis, pon otro para ese IMEI: saldrá como **choque** y se avisa a los dos.

**Lo de Jackson pesa más:**
- En un choque de IMEI, la ruta lleva el traslado de Jackson (el de Luis queda con `"en_ruta": false`).
- Si Jackson envía sugerencias de un modelo, para ese modelo valen las suyas y no las de Redistribución de Luis.

## 3. Rutas

### Equipos por vencer

| Método y ruta | Qué hace |
|---|---|
| `GET /vencimientos` | La lista: el último reporte de consignación más los agregados a mano |
| `GET /vencimientos/excel` | La misma lista en Excel (.xlsx) |
| `PUT /vencimientos/{imei}/marca` | Pone o quita la marca. Cuerpo: `{"marca": "etiqueta_roja" \| "por_vencer" \| null, "nota": "…"}` |
| `PUT /vencimientos/{imei}` | Agrega (o cambia) un equipo que no viene en el reporte. Cuerpo: `{"tienda": "BCN GURABO", "modelo": "…", "nota": "…", "marca": null}` |
| `DELETE /vencimientos/{imei}` | Quita un equipo agregado |

`GET /vencimientos` responde un objeto, no una lista: `{"carga": …, "alerta": …, "maximo": …, "equipos": [ … ], "marcas": …}`. Los equipos van en **`equipos`**.

Cada elemento de `equipos`:

```json
{
  "imei": "861800000000001", "codigo": "1234567", "modelo": "SAMSUNG A05", "tienda": "BCM AILA", "en_tienda": true,
  "dias": 50, "quedan": -5, "estado": "vencido",
  "origen": "consignacion", "agregado": null,
  "marca": {"marca": "etiqueta_roja", "texto": "Etiqueta roja", "nota": "", "por": "carlos", "quien": "Carlos (inventario)", "fecha": "2026-12-04T13:01:00-04:00"},
  "traslados": [{"id": 7, "desde": "BCM AILA", "hacia": "BCM CARREFOUR", "creado_por": "jackson"}]
}
```

- `estado`: `ok`, `por-vencer` (desde 35 días), `vencido` (45 o más) o `agregado`.
- `en_tienda`: `true` si está en una tienda BCM/BCN (no en el almacén ni en otra entidad).
- Repetir la misma marca no repite el aviso.

### Traslados

| Método y ruta | Qué hace |
|---|---|
| `GET /traslados?estado=pendiente` | `pendiente` (por defecto), `hecho`, `cancelado` o `todos` |
| `POST /traslados` | Pone un traslado. Cuerpo: `{"imei": "…", "desde": "BCN GURABO", "hacia": "BCN JUMBO MOCA", "nota": "…", "id_envio": "tu-id-unico"}` |
| `PATCH /traslados/{id}` | Cambia `desde`, `hacia` o `nota` de uno tuyo y pendiente |
| `PUT /traslados/{id}/estado` | `{"estado": "hecho" \| "cancelado" \| "pendiente"}` (solo los tuyos) |
| `PUT /traslados/hecho` | Marca **cualquier** traslado como hecho: `{"id": 12}` (por IMEI) o `{"id": "r:…"}` / `{"id": "j:…"}` (sugerido). Para deshacer: `{"id": …, "hecho": false}` (solo quien lo marcó, quien lo puso o Luis) |
| `GET /tiendas` | Las tiendas activas y el almacén, con zona y ubicación (para tus listas y mapas) |

Hay tres clases de traslado en la lista (campo `origen`):

- **`jackson`**: las sugerencias que envía Jackson (ver abajo). Por modelo y cantidad, como las de Redistribución; `id` empieza con `j:`.

- **`redistribucion`**: salen solos de las sugerencias de Redistribución de Luis (equipos parados en una tienda que se venden en otra), como en el Asistente de Compras de Jackson: lo sugerido es lo que se mueve, menos lo que Luis rechace. Van **por modelo y cantidad**: `"imei": null`, `"cantidad": 2`, `"codigo"`, `"aprobada"` (Luis la aprobó o sigue sugerida) y `"imeis"` con los que el reporte de consignación tiene en esa tienda (si faltan, vale cualquiera del modelo). Su `id` es texto (`"r:7013266:BCN JUMBO MOCA:BCM CARREFOUR"`) y no se pueden cambiar por la API: se quitan cuando Luis rechaza la sugerencia o cuando el próximo reporte ya no la trae.
- **`manual`**: por IMEI, los ponen Luis o Jackson. `"cantidad": 1`, `"imeis": [imei]`, `id` numérico.

```json
{"id": "r:7013266:BCN JUMBO MOCA:BCM CARREFOUR", "origen": "redistribucion", "codigo": "7013266", "modelo": "ROUTER BAC WI-FI TCL MW45",
 "desde": "BCN JUMBO MOCA", "hacia": "BCM CARREFOUR", "cantidad": 2, "imeis": ["861800000000001"], "imei": null,
 "aprobada": false, "urgente": true, "estado": "pendiente", "creado_por": "luis", "quien": "Redistribución", "choque": false}
```

- Un sugerido marcado como hecho sale de los pendientes y de la ruta, y aparece en `GET /traslados?estado=hecho` con `hecho_por` y `quien_hecho`. Vuelve a salir solo si cambia la sugerencia: un reporte nuevo en Redistribución, o Jackson cambia esa fila (otra cantidad). Si Jackson manda la misma fila igual, sigue hecha.
- `id_envio` (opcional, recomendado): si reenvías el mismo pedido porque no te llegó la respuesta, no se duplica (`"repetido": true`).
- Cada traslado manual trae `"choque": true` si ese IMEI tiene más de un traslado pendiente. Si pones uno manual con un IMEI que estaba en una sugerencia, ese IMEI sale de la sugerencia (no se cuenta dos veces).
- Las tiendas se escriben como en el ERP (`BCN GURABO`, `ALMACEN PRINCIPAL`); no importan mayúsculas.

### Sugerencias de Jackson

El Asistente de Compras de Jackson manda lo que sugiere mover («Qué mover»), por modelo y cantidad. Cada envío trae la lista **completa** y reemplaza la anterior; una lista vacía las quita todas.

| Método y ruta | Qué hace |
|---|---|
| `PUT /sugerencias` | Envía la lista. Cuerpo: `{"sugerencias": [{"codigo": "7013266", "desde": "BCN JUMBO MOCA", "hacia": "BCM CARREFOUR", "cantidad": 2, "modelo": "…", "nota": "quiebre"}]}`. Responde `{"recibidas": 1, "equipos": 2, "cambiaron": true}` |
| `GET /sugerencias` | Lo que la web de Luis tiene guardado de Jackson |

- `codigo`: el código del artículo en el ERP (por modelo y color). `modelo` es opcional: si el código está en el catálogo de Luis, se usa su nombre.
- `cantidad` de 1 a 999; `desde` y `hacia` como en el ERP y distintas. Hasta 3000 filas y 512 KB por envío; sin repetir el mismo código, salida y llegada.
- Si algo está mal, no se guarda nada (422 con el número de la fila).
- Mandar la misma lista otra vez no avisa a nadie (`"cambiaron": false`). Si cambió, Luis y Carlos reciben el aviso `sugerencias_jackson`.
- Salen en `GET /traslados` y en `GET /mover` con `"origen": "jackson"`, antes que las de Redistribución.

### Mover (la ruta)

`GET /mover` (con `?geo=false` no manda los caminos, que pesan):

```json
{
  "pendientes": 9, "equipos": 12,
  "rutas": [{
    "zona": "Norte", "nombre": "Ruta Norte", "inicio": {"tienda": "ALMACEN PRINCIPAL", "corto": "Almacén", "lat": 19.47, "lng": -70.68},
    "paradas": [{
      "paso": 1, "tienda": "BCN LA SIRENA", "corto": "La Sirena", "lat": 19.45, "lng": -70.70,
      "min": 6.0, "km": 4.5, "real": true,
      "buscar": [{"traslado_id": 3, "origen": "manual", "imei": "…", "imeis": ["…"], "modelo": "…", "cantidad": 1, "hacia": "BCN SIRENA MOCA"},
                 {"traslado_id": "r:…", "origen": "redistribucion", "imei": null, "imeis": [], "modelo": "EP OUKITEL C61", "cantidad": 2, "hacia": "BCN SIRENA SADHALA"}],
      "dejar":  [],
      "en_carro": 1,
      "geo": [[-70.67, 19.47], [-70.70, 19.45]]
    }],
    "vuelta": {"min": 20.0, "km": 18.0, "real": true, "geo": [...]},
    "traslados": 5, "equipos": 7, "min": 59.0, "km": 56.0, "exacta": true
  }],
  "sin_ubicacion": [], "nota": "Tiempos sin tráfico…"
}
```

- Mismo método que el Asistente de Compras de Jackson: nunca se deja algo antes de buscarlo; menor tiempo manejando; Norte y Santo Domingo por separado («Entre zonas» para lo que cruza); el Norte y Entre zonas salen del almacén.
- `min`/`km`/`geo` son del tramo que **llega** a esa parada. `real: false` = no hay ruta guardada: línea recta × 1.3 a 50 km/h (dibújala punteada).
- `en_carro`: equipos en el carro al salir de esa parada (suma las cantidades).
- Entran los traslados manuales pendientes (uno por IMEI: si hay choque, el de Jackson), las sugerencias de Jackson y las de Redistribución.
- `geo` es `[lng, lat]`, listo para MapLibre/GeoJSON.

### Avisos

`GET /avisos?despues_de=0` → `{"avisos": [...], "ultimo": 42}`. Guarda `ultimo` y pásalo la próxima vez en `despues_de`: solo llega lo nuevo. Pregunta cada 30–60 segundos.

Te llega lo que hacen los demás, nunca lo tuyo:
- Carlos: marcas y agregados de Luis; traslados nuevos, cambiados, cerrados y hechos (de Luis y Jackson); sugerencias nuevas de Jackson.
- Jackson: traslados de Luis; lo que Luis o Carlos marquen como hecho (`traslado_hecho`), también de sus sugerencias; choques.

Cada aviso: `{"id", "fecha", "sistema", "quien", "tipo", "imei", "traslado_id", "texto"}`. Tipos: `marca`, `marca_quitada`, `agregado`, `agregado_quitado`, `traslado_creado`, `traslado_editado`, `traslado_estado`, `traslado_hecho`, `traslado_deshecho`, `choque`, `sugerencias_jackson`.

## 4. Errores

Siempre `{"detail": "mensaje para mostrar"}`.

| Código | Cuándo |
|---|---|
| 401 | Falta la llave o no es válida |
| 403 | Tu sistema no puede hacer eso (o el traslado no es tuyo) |
| 404 | No existe (IMEI fuera de la lista, traslado, ruta) |
| 409 | Ya existe (agregar un IMEI que viene en el reporte) |
| 413 | Pedido de más de 64 KB (512 KB en `PUT /sugerencias`) |
| 415 | No es JSON |
| 422 | Datos no válidos. Trae `errores: [{"campo", "motivo"}]` cuando es un campo |
| 429 | Más de 240 pedidos por minuto, o 10 llaves malas seguidas (bloqueo de 15 min) |

## 5. Seguridad (resumen)

- Puerto aparte: por ahí solo se ve esta API; la web de Luis no sale de su computadora.
- Una llave por sistema; en la base de Luis solo queda su huella (sha256). Si se pierde, Luis crea otra y la vieja deja de servir.
- Permisos decididos en el servidor; validación de IMEI (15 dígitos), tiendas y tamaños; campos de más rechazados.
- Límite de pedidos, bloqueo por llaves malas, sin documentación pública, `no-store` y `nosniff` en cada respuesta.
- Todo queda registrado con quién y desde qué IP (Luis lo ve en *Configuración → Carlos y Jackson → Registro*).
- Guarda la llave en el Administrador de credenciales de Windows o en el `.env` de tu servidor, **nunca** en el código ni en GitHub.
