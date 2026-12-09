# Enlace para Luis: la web de Luis lee la Ruta de Jackson

La web de Jackson puede estar instalada en cualquier PC de la oficina. Para que la información le llegue a Luis sin depender de
en qué PC esté, Jackson le pasa un **enlace** y Luis lo pega en su web. La web de Luis lee de ahí la Ruta de Jackson.

## 1. Dónde está el enlace

En la web de Jackson: **Ajustes → Enlace para Luis → Copiar**. Se ve así:

```
http://10.0.0.25:5180/para-luis/9kQ2...clave-al-azar...
```

- La primera parte es la dirección de la PC donde está la web de Jackson; cambia si se instala en otra PC o cambia la red.
- La última parte es una **clave al azar**. Quien tiene el enlace ve la Ruta, así que no se comparte fuera de la oficina.
- **«Crear enlace nuevo»** cambia la clave: el enlace anterior deja de servir y Luis tiene que pegar el nuevo.

## 2. Qué devuelve

`GET <enlace>` responde JSON (sin caché):

```json
{
  "sistema": "jackson",
  "version": 1,
  "pc": "DESKTOP-ABC123",
  "generado": "2026-12-09T20:30:00.000Z",
  "huella": "3f1c…",
  "traslados": 15,
  "equipos": 30,
  "sugerencias": [
    { "codigo": "7013266", "desde": "ALMACEN PRINCIPAL", "hacia": "BCN GURABO", "cantidad": 2, "modelo": "Samsung A07 Negro", "nota": "Compra (pedido)" },
    { "codigo": "7013716", "desde": "BCN JUMBO MOCA", "hacia": "OFICINA CLARO SANTIAGO", "cantidad": 1, "nota": "Devolver a Claro (por vencer) · IMEI 351234567890123" }
  ]
}
```

- `sugerencias` es **la misma lista que Jackson manda con `PUT /sugerencias`**: mismos campos (`codigo`, `desde`, `hacia`,
  `cantidad` de 1 a 999, `modelo` y `nota` opcionales), tiendas con su nombre del ERP. Se puede guardar con el mismo código que
  ya recibe `PUT /sugerencias` (reemplaza la lista anterior de Jackson).
- Junta los tres módulos de Jackson (Claro, Equipos propios y Accesorios): lo que aceptó en «Mover», lo que compra (del almacén
  a cada tienda, nota «Compra (pedido)») y los equipos por vencer que devuelve a Claro (nota con los IMEI).
- `huella` cambia solo cuando cambia la lista: si es igual a la última leída, no hay nada nuevo (no hace falta avisar a nadie).
- Lista vacía = Jackson no tiene nada en la Ruta.

| Respuesta | Qué pasa |
|---|---|
| 200 | La Ruta de Jackson |
| 404 `{"error": "Enlace no válido…"}` | La clave cambió: pedirle a Jackson el enlace nuevo |
| No conecta | La PC de Jackson está apagada, su web no está abierta, o no se está en la misma red |

## 3. Sugerencia para la web de Luis

1. En *Configuración → Carlos y Jackson*, un campo «Enlace de Jackson» donde pegarlo (guardarlo en el servidor de Luis).
2. Leerlo cada 1 o 2 minutos **desde el servidor** de Luis; si `huella` cambió, guardar `sugerencias` como hace `PUT /sugerencias`.
3. Si no responde, dejar lo último que se leyó y volver a intentar más tarde.

Mientras la web de Luis no lea enlaces, la web de Jackson sigue mandando sola la Ruta con `PUT /sugerencias` si tiene la
dirección y la llave de Luis en su `.env` (ver `docs/api-luis.md`).
