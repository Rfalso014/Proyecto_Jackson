# Traslados y Ruta · cómo funciona y cómo se hace el mapa

Guía de la parte de **Traslados** del Asistente de Compras: qué hace cada pestaña, de dónde salen las distancias, cómo se arma el mapa, cómo adaptarlo a otros estilos y qué servicio de rutas conviene usar.

Bocetos de la nueva cara de Ruta (con el servidor de bocetos corriendo):
- `http://localhost:5178/traslados-ruta-v3.html` — versión con menos texto (A lista + mapa, B paso a paso, C mapa completo).
- `http://localhost:5178/traslados-ruta-v2.html` — la misma con más detalle.

---

## 1. Las dos pestañas

| Pestaña | Pregunta que responde | Dónde está |
|---|---|---|
| **Qué mover** | ¿Qué equipos hay que pasar de una tienda a otra? | `apps/web/src/componentes/Traslados.tsx` + `packages/core/src/calculo.ts` |
| **Ruta** | ¿En qué orden paso por las tiendas para hacerlo manejando lo menos posible? | `apps/web/src/componentes/RutaTraslados.tsx` + `packages/core/src/ruta.ts` |

Arriba, en las dos, están **«Excel para Luis»** y **«Correo de traslados»** (el correo agrupa por tienda que envía y lleva el Excel adjunto). Si la conexión con Luis está configurada, también **«Enviar a Luis»** (manda los traslados de la Ruta a su web) y la pestaña **«Traslados de Luis»**; lo que en la web de Luis ya está hecho sale tachado con ✔ y no entra en la Ruta. Detalles en el README y en `docs/api-luis.md`.

---

## 2. Qué mover

### 2.1 Cómo está cada tienda (por modelo y color)

`estadoTienda(tienda, ventas, existencia)`:

| Estado | Cuándo | Qué hace |
|---|---|---|
| **Quiebre** | vende y tiene 0 | recibe primero |
| **Por quebrarse** | vende y tiene menos de lo que vende | recibe después |
| **Bien** | vende y tiene suficiente | da solo lo que pase de **30 días** de venta (`DIAS_DONANTE`) |
| **Parado** | tiene pero no vende | da todo |
| **Tienda inactiva** | tienda cerrada con equipos | da todo |
| **Almacén** | el almacén con equipos | da todo |
| Call Center / vacío | — | no entra |

### 2.2 Cuánto necesita cada tienda

`necesita = máx(1 si está en quiebre, ventas × días de cobertura ÷ días del reporte − existencia)`

### 2.3 Quién le da

1. Se ordenan las tiendas que necesitan: **primero las en quiebre**, luego las por quebrarse; entre iguales, la que más vende.
2. A cada una le da **la tienda donante que llega más rápido por carretera** (tiempo real de la tabla de rutas).
3. Si esa no alcanza, sigue con la siguiente más cercana.

### 2.4 Casos especiales

- **Descontinuados** (no se van a reponer): ninguna tienda se queda con más de 30 días de venta. Lo que sobra va a las tiendas que lo venden y, si sale de una tienda que no lo vende, **al almacén**.
- **Parados que decidiste mover**: si en el modelo elegiste «mover» un parado a una tienda, se agrega ese traslado con lo que no esté moviendo ya otro.
- **Cantidad a mano**: en «Sugerencias de traslado» se puede cambiar la cantidad; se guarda por `código | tienda que da | tienda que recibe` y manda sobre la sugerida.

### 2.5 Filtros y vistas

- **«Solo lo que no voy a comprar (o que Claro no tiene)»**: deja fuera los modelos que ya cubre la compra (`necesitaTraslado`). Siempre entran los descontinuados, los que no se van a comprar y los que el suplidor no tiene completos.
- **Tiempo máximo**: sin límite, 30 min, 1 h o 2 h de viaje.
- **Por modelo** o **Por tienda que envía**. Los traslados de más de 2 h salen marcados como «lejos».

---

## 3. Ruta

### 3.1 Qué entra en la ruta

1. Los traslados de **Qué mover** (con sus filtros).
2. Los de los modelos que **estás comprando** y los que **cambiaste a mano**.
3. Si está marcado **«Llevar también lo que compras»**: las entregas del pedido, del almacén a cada tienda según el reparto.
4. Con **«Solo mis dispositivos»** no entra la lista general de Qué mover: solo lo que compras o cambiaste.

Cada cosa se puede **quitar** con su casilla, y se puede agregar una **parada extra** (pasar por una tienda aunque no se mueva nada).

### 3.2 Zonas

El Norte y Santo Domingo van en rutas separadas (el almacén está en el Norte). Lo que va de una zona a la otra sale en **«Entre zonas»**. (`zonaDeEncargo` en `ruta.ts`.)

### 3.3 Cómo decide el orden

- Cada tienda donde se **recoge** es un punto y cada tienda donde se **deja** es otro.
- Única regla: **nunca se deja algo antes de recogerlo**. Si en una tienda se deja y se recoge, va en la misma parada.
- **Hasta 16 puntos**: prueba todos los órdenes posibles (programación dinámica, resultado exacto, al instante).
- **Más de 16**: arma un orden empezando por los puntos más cercanos (desde 6 inicios distintos) y lo mejora moviendo pedazos de 1 a 3 paradas y dando vuelta tramos, hasta que ya no mejora.
- Busca el **menor tiempo manejando**, no los menos km.
- Por la regla de recoger antes de dejar, a veces conviene **pasar dos veces** por la misma tienda (por ejemplo, Jumbo Moca 5 y 9 en la Ruta Norte de hoy).

### 3.4 Ajustes

Todos menos «Sale de» se guardan en el navegador (`ruta-ajustes`).

| Ajuste | Por defecto |
|---|---|
| Sale de | Norte y Entre zonas: el almacén. Santo Domingo: empieza en la primera parada. Se puede cambiar por zona. |
| Hora de salida | 9:00 |
| Minutos en cada tienda | 10 |
| Volver al inicio | sí |
| Llevar lo que compras | sí |
| Solo mis dispositivos | no |

### 3.5 La hoja de ruta

Por cada parada: **hora de llegada**, tramo (min y km desde la anterior), lo que **deja** (y de dónde viene), lo que **recoge** (y para quién) y cuántos equipos van **en el carro**.

- **«Ya que pasas por ahí»**: hasta 5 traslados sugeridos que suman como mucho **15 minutos** de camino (`MAX_DE_PASO`).
- **Imprimir**, **Excel** y **Google Maps**. Google solo acepta pocas paradas por enlace, así que la app lo parte en tramos de 10 puntos (salida + 8 + llegada), y por eso salen «1/2, 2/2».
- Los tiempos son **sin tráfico**.

---

## 4. Las distancias por carretera

### 4.1 De dónde salen

- Tabla **`rutas`** en la base: `a`, `b` (ids de tienda), `seg` (segundos), `m` (metros), `geo` (la línea de la calle, lista de `[lng, lat]`) y `fuente`.
- La primera vez se llena desde `apps/server/semilla/rutas.json` (calculado con OSRM, 27 nov 2026).
- La web la pide con **`GET /api/rutas`** (con la geometría) y arma:
  - `ctx.ruta(i, j)` → `{ min, km, real }` para los cálculos (`crearFnRuta` en `calculo.ts`).
  - `geo(i, j)` → la línea para dibujar (si solo está B→A, usa esa al revés).
- **Si falta una ruta**: línea recta × 1.3, a 50 km/h, marcada como `real: false`. En el mapa se dibuja **punteada**.

### 4.2 Calcular rutas nuevas (por ejemplo, al abrir una tienda)

```powershell
npm run -w @baldera/server rutas
```

Calcula solo las que faltan. Con `-- --todas` las recalcula todas. Solo se envían las coordenadas de las tiendas.

- Sin `OSRM_URL` en `.env` usa el **servidor público de prueba** de OSRM (espera 1.1 s entre consultas, que es lo que pide su regla de uso).
- Con un servidor propio: ver la sección 7.

---

## 5. El mapa

### 5.1 Las piezas

| Pieza | Qué es | Costo |
|---|---|---|
| **MapLibre GL** (`maplibre-gl`) | La librería que dibuja el mapa en el navegador | Gratis, código abierto |
| **OpenFreeMap** | El fondo del mapa (calles, nombres) | Gratis, sin clave ni límite |
| **Tabla `rutas`** | La línea por donde va cada tramo | Ya está en la base |
| **Tiendas** | `lat` / `lng` de cada tienda | Ya está en la base |

MapLibre se descarga **solo cuando se abre un mapa** (es lo más pesado de la web). Su *worker* se publica como archivo propio con `setWorkerUrl` para que funcione igual en desarrollo y en el instalador.

### 5.2 Mapas que ya existen

| Componente | Dónde se ve | Qué muestra |
|---|---|---|
| `MapaRuta` | Detalle de un traslado | Una tienda a otra por carretera, con los km |
| `MapaRecorrido` | Traslados › Ruta | Toda la ruta con sus paradas |
| `MapaTiendas` | Tiendas › Mapa | Todas las tiendas; tamaño = ventas, color = quiebres |

Los tres están en `apps/web/src/componentes/` y usan `estiloMapa()` de `MapaRuta.tsx`.

### 5.3 Lo que tiene que tener el mapa de una ruta

**Obligatorio**
- [ ] Los tramos **por la calle real** (de la tabla `rutas`), no en línea recta; punteado solo si no hay ruta guardada.
- [ ] Un **borde oscuro** (o blanco en tema claro) debajo de la línea para que se vea sobre cualquier fondo.
- [ ] **Flechas** del sentido de la ruta.
- [ ] Un **marcador numerado** por parada; el inicio con otro estilo (A).
- [ ] **Un solo marcador por tienda**: si se pasa dos veces, lleva los dos números (`5·9`).
- [ ] El **nombre de la tienda** visible al elegirla o al pasar el ratón (no todos a la vez, para que no se encimen).
- [ ] Al elegir una parada: su tramo **resaltado**, el resto **tenue**, el marcador elegido **encima** de los demás, y el mapa **se acerca** a ese tramo.
- [ ] Tocar un marcador **elige** esa parada (si se pasa dos veces, va a la siguiente visita).
- [ ] Al inicio, **encuadrar toda la ruta**.
- [ ] Rueda del ratón = mover la página; **Ctrl + rueda** = acercar (`cooperativeGestures`).
- [ ] Respetar **«reducir movimiento»** del sistema (sin animaciones).
- [ ] Créditos de OpenStreetMap / OpenFreeMap (la licencia lo pide), plegados en la ⓘ.
- [ ] Mensaje claro si las tiendas no tienen ubicación.

**Recomendado (lo que mejoran los bocetos)**
- Mapa **más grande** (en el boceto A, dos tercios del ancho).
- La lista y el mapa **se mueven juntos**: tocar en uno elige en el otro.
- Si el panel cambia de tamaño, el mapa se reajusta (`ResizeObserver` → `m.resize()`).

### 5.4 Cómo se arma, paso a paso

```ts
import { LngLatBounds, Map as MapaML, Marker } from 'maplibre-gl';

// 1. Crear el mapa con el estilo del tema
const m = new MapaML({ container: caja, style: estiloMapa(), bounds: todaLaRuta, fitBoundsOptions: { padding: 40, maxZoom: 14 },
  attributionControl: { compact: true }, cooperativeGestures: true });

// 2. Los tramos: uno por parada, con el número de paso para poder resaltarlo
const datos = { type: 'FeatureCollection', features: tramos.map(t => ({
  type: 'Feature', properties: { paso: t.paso, recta: !geo(t.de, t.a) },
  geometry: { type: 'LineString', coordinates: geo(t.de, t.a) ?? [[A.lng, A.lat], [B.lng, B.lat]] } })) };

m.on('load', () => {
  m.addSource('tramos', { type: 'geojson', data: datos });
  // 3. Capas, de abajo hacia arriba: borde → línea → línea resaltada → flechas
  m.addLayer({ id: 'tramos-borde', type: 'line', source: 'tramos', paint: { 'line-color': oscuro ? '#1C1C20' : '#fff', 'line-width': 8 } });
  m.addLayer({ id: 'tramos', type: 'line', source: 'tramos', paint: { 'line-color': '#FF3A3B', 'line-width': 4.5 } });
  m.addLayer({ id: 'tramo-sel', type: 'line', source: 'tramos', filter: ['==', ['get', 'paso'], -999], paint: { 'line-color': '#FF3A3B', 'line-width': 7 } });
  m.addLayer({ id: 'flechas', type: 'symbol', source: 'tramos', layout: { 'symbol-placement': 'line', 'icon-image': 'flecha', 'symbol-spacing': 70 } });
});

// 4. Marcadores HTML (uno por tienda) con el número y el nombre
new Marker({ element: divDelMarcador }).setLngLat([t.lng, t.lat]).addTo(m);

// 5. Elegir una parada
m.setFilter('tramo-sel', ['==', ['get', 'paso'], paso]);
m.setPaintProperty('tramos', 'line-opacity', 0.22);
m.fitBounds(cajaDelTramo, { padding: 70, maxZoom: 14, duration: 600 });
```

Cuidados:
- Lo que se pinta **antes** de que cargue el mapa se pierde: guarda la parada elegida y vuelve a aplicarla en `load`.
- El contenedor necesita alto fijo y `position:absolute; inset:0` en línea (MapLibre le pone `position: relative` a su clase).
- Limpiar al salir: `observer.disconnect(); m.remove();`.

---

## 6. Adaptar el mapa a otros estilos (temas)

### 6.1 Cómo está hoy

`estiloMapa()` mira el tema de la app (`<html data-theme>`):

| Tema de la app | Fondo del mapa | Borde de la línea | Texto / halo de nombres |
|---|---|---|---|
| `baldera-noche` (oscuro) | `openfreemap.org/styles/dark` | `#1C1C20` | blanco / `#1C1C20` |
| `baldera` (claro) | `openfreemap.org/styles/positron` | `#FFFFFF` | `#111113` / blanco |

El rojo de la ruta es el primario de la marca (`#FF3A3B`).

### 6.2 Para que cambie al cambiar el tema sin recargar

`setStyle` borra las capas propias, así que hay que volver a ponerlas:

```ts
useEffect(() => {
  const m = mapa.current; if (!m || !m.isStyleLoaded()) return;
  m.setStyle(estiloMapa());
  m.once('style.load', () => ponerCapas(m));   // tramos, flechas, nombres…
}, [tema]);
```

`MapaTiendas` ya lo hace así. `MapaRuta` y `MapaRecorrido` toman el tema solo al crearse: cambian cuando el mapa se vuelve a armar (otra ruta u otra pantalla), no en el momento. Para igualarlos hay que aplicarles este mismo patrón.

### 6.3 Agregar un tema nuevo

1. Crear el tema en `apps/web/src/estilos.css` (`@plugin "daisyui/theme" { name: "…" }`).
2. En `estiloMapa()`, devolver el fondo que le combine.
3. Sacar los colores de borde y halo de un solo lugar (por ejemplo, una función `coloresMapa()`), en vez del `osc ? … : …` que hoy se repite en cada mapa.
4. Probar que la línea roja y los nombres se lean bien sobre ese fondo.

### 6.4 Fondos que se pueden usar

| Fondo | Clave | Notas |
|---|---|---|
| OpenFreeMap **dark** / **positron** / **bright** / **liberty** | No | Los que se usan hoy (dark y positron). Gratis, sin límite. **Recomendado.** |
| MapTiler, Stadia Maps | Sí | Más estilos (satélite, calles detalladas); plan gratis con límite. |
| Protomaps (archivo propio) | No | Se puede servir desde la PC, sin internet, solo con la RD. |
| Google Maps / Mapbox | Sí | De pago por uso; no hace falta. |

Cualquier estilo **vectorial compatible con MapLibre** sirve: solo cambia la URL en `estiloMapa()`.

---

## 7. Servicios para calcular rutas: ¿cuál conviene?

Hay dos trabajos distintos:
1. **Tiempo, km y línea entre dos tiendas** → un *motor de rutas*.
2. **En qué orden pasar** (recoger antes de dejar) → lo hace la app sola (`ruta.ts`), sin servicio externo.

### 7.1 Motor de rutas (trabajo 1)

| Servicio | Costo | Tráfico | Privacidad | Comentario |
|---|---|---|---|---|
| **OSRM propio** (Docker, `osrm/`) | Gratis | No | Todo queda en la PC | **El recomendado.** Rápido, sin límites, ya está preparado. |
| OSRM público de prueba | Gratis | No | Se envían coordenadas | Lo que se usa hoy. Es de prueba: 1 consulta por segundo, sin garantía. |
| Valhalla / GraphHopper propio | Gratis | No | En la PC | Parecidos a OSRM; no aportan nada nuevo aquí. |
| OpenRouteService | Gratis con clave y límite diario | No | Se envían coordenadas | Alternativa en la nube si no se quiere Docker. |
| Google Routes API / Mapbox Directions | De pago | **Sí** | Se envían coordenadas | Únicos con tráfico real. Caros para todas las parejas de tiendas. |

**Recomendación:** dejar **OSRM propio** para todas las distancias (se calculan una vez y quedan guardadas). Si algún día hace falta la hora con tráfico, pedirla a Google **solo para la ruta del día** (pocas consultas), no para la tabla completa.

Para levantar OSRM propio:

```powershell
powershell -ExecutionPolicy Bypass -File osrm\preparar-osrm.ps1
```
```powershell
docker compose -f osrm\docker-compose.yml up -d
```

Luego, en `.env`: `OSRM_URL=http://localhost:5000`. Después:

```powershell
npm run -w @baldera/server rutas -- --todas
```

### 7.2 Orden de paradas (trabajo 2)

| Opción | ¿Respeta «recoger antes de dejar»? | Comentario |
|---|---|---|
| **La app (`ruta.ts`)** | Sí | Exacto hasta 16 puntos; muy bueno con más. **Se queda así.** |
| OSRM `/trip` | No | Solo ordena visitas, sin recoger/dejar. No sirve. |
| VROOM | Sí (envíos) | Útil solo si algún día hay **varios carros** o **horarios por tienda**. |
| Google Route Optimization | Sí | De pago; lo mismo que VROOM. |

### 7.3 ¿Qué diseño sirve mejor para llevar la ruta en la calle?

| Uso | Diseño del boceto |
|---|---|
| Planear en la oficina (ver todo, quitar, agregar) | **A · Lista + mapa** |
| El chofer en el teléfono, parada por parada | **B · Paso a paso** (una parada a la vez, botón «Siguiente», el mapa muestra el tramo que toca) |
| Mostrar la ruta en una pantalla grande | **C · Mapa completo** |

Para el carro, lo más práctico es **B** + el botón **Google Maps** para la navegación con voz, y la **hoja impresa** de respaldo.

---

## 8. Mapa de archivos

| Archivo | Qué tiene |
|---|---|
| `packages/core/src/calculo.ts` | Estados de tienda, Qué mover (`trasladosModelo`, `todosLosTraslados`), `crearFnRuta`, formatos de min y km |
| `packages/core/src/ruta.ts` | `planearRuta` (orden), `minutosDeMas` («ya que pasas»), zonas |
| `packages/core/test/core.test.ts` | Pruebas de todo lo anterior |
| `apps/web/src/componentes/Traslados.tsx` | Pantalla, pestañas, filtros, Excel y correo |
| `apps/web/src/componentes/RutaTraslados.tsx` | Ruta: ajustes, hoja, imprimir, Excel, Google Maps |
| `apps/web/src/componentes/MapaRuta.tsx` | `estiloMapa`, `MapaRuta`, `MapaRecorrido` |
| `apps/web/src/componentes/MapaTiendas.tsx` | Mapa de tiendas (con cambio de tema en vivo) |
| `apps/server/src/calcular-rutas.ts` | `npm run rutas`: pide a OSRM las rutas que faltan |
| `apps/server/semilla/rutas.json` | Rutas iniciales (con geometría) |
| `osrm/` | Servidor de rutas propio (Docker) |
| `bocetos/traslados-ruta-v3.html` | Boceto con menos texto (A, B, C) |
