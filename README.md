# Asistente de Compras y Traslados · Baldera Comunicaciones

Versión web con base de datos del asistente que reemplaza al HTML v34. Diseño basado en el boceto C2.

**Etapa 1 (lista): Equipos propios.** Carga de reportes del ERP, compra agrupada por colores, overlay con mapa y rutas reales, pedido con reparto a tiendas, Excel y correo. Claro y Accesorios usan la misma pantalla, pero sus reglas propias llegan en la etapa 2.

## Estructura
| Carpeta | Qué tiene |
|---|---|
| `packages/core` | Lógica: lectura de los Excel del ERP, agrupación de colores, sugerido, traslados por tiempo de viaje, reparto, Excel y correo. Tiene tests. |
| `apps/server` | API (Fastify) + PostgreSQL. Guarda los reportes originales, los datos, los pedidos y un registro de eventos. |
| `apps/web` | Pantalla (React + Tailwind + daisyUI + MapLibre). |
| `db/` | Script para crear la base en PostgreSQL 18 y script de respaldo. |

## Primera vez (con PostgreSQL 18 de esta PC)
1. Abre `db\crear-base.sql`, cambia `CAMBIA_ESTA_CONTRASEÑA` y ejecútalo como `postgres`:
   ```powershell
   & "C:\Program Files\PostgreSQL\18\bin\psql.exe" -U postgres -p 5432 -f db\crear-base.sql
   ```
2. Copia `.env.example` como `.env` y pon la misma contraseña en `DATABASE_URL`.
3. Instala, compila y arranca:
   ```powershell
   npm install
   npm run build
   npm start
   ```
4. Abre `http://localhost:5180`. Desde otra PC de la red: `http://NOMBRE-O-IP-DE-ESTA-PC:5180`. La primera vez hay que permitir el puerto 5180 en el firewall de Windows.

Sin `.env`, la app usa una base de prueba interna (`data\pglite`). Sirve para probar sin tocar PostgreSQL.

## Desarrollo
```powershell
npm run dev:server   # API en :5180 (se reinicia sola)
npm run dev:web      # pantalla en :5181 con recarga en caliente
npm test             # pruebas de la lógica (core) y del servidor (base PGlite en memoria: no toca data\ ni la red)
npm run typecheck
npm run lint         # ESLint (revisa código sin usar, hooks de React, etc.)
```
ESLint está instalado aparte en `herramientas/eslint` (la primera vez: `npm install --prefix herramientas/eslint`): typescript-eslint todavía no acepta TypeScript 7, que es el de la app, así que allí usa su propio TypeScript solo para leer el código. La configuración está en `eslint.config.js`.

La web se descarga por partes: al abrir solo baja lo principal; el mapa (MapLibre, lo más pesado), Tiendas, Alertas, Histórico, Bot ERP, Ajustes, Primeros pasos y la ventana Reportes se descargan la primera vez que se abren.

## Cómo se sacan los reportes
- **Existencia:** *Existencia por tiendas → Consultar*. En **Estado** quita **"Verificar"** (equipos en tránsito por venta o devolución que ya no están en la tienda). Filtra por el módulo (en Claro: **Origen = Claro**).
- **Ventas:** *Facturación →* ventas por artículo y tienda. Rango: de hace 3 a 4 meses hasta **ayer** en Equipos propios, unos 20 días en Claro. Puede traer todo (recargas, otros módulos): la app usa solo los artículos del módulo.
- En **Reportes** se suben los dos archivos y se indica el período. Todo queda guardado.
- O se dejan que los baje el **bot del ERP** (abajo), o se copian a la **carpeta de entrada**.

## Listas de precios por foto (página «Precios»)
Para los suplidores que mandan su lista en una foto (WhatsApp o correo). Es el programa «Lista de precios» dentro de la app (`ocr/leer.py`).
- **Leer foto:** en Precios, pega la foto con Ctrl+V, arrástrala o pulsa «Leer foto de una lista». La foto se lee **en la PC de la app** con el OCR de Windows (cuatro lecturas; de cada precio se queda el que más lecturas dan con su «$»). Tarda unos 5 a 10 segundos y no sale a internet.
- **Revisar:** la foto queda al lado; al pasar por una fila se marca en la foto. Lo dudoso sale en amarillo con el motivo. Se corrige el modelo o el precio, se marca ✓, se quita ✕ o se añade una fila. El suplidor y la vigencia se leen de la foto. No deja guardar una fila con precio y sin modelo. Si la lista viene sin ITBIS, se le suma el 18 % al comparar.
- **Guardar:** la lista queda con su foto. La más nueva de cada suplidor entra en la comparativa igual que los enlaces (📷 = por foto, 🔗 = por enlace). Se ve qué subió, bajó, es nuevo o ya no está contra la lista anterior, y se baja a Excel. Si la última lista de un suplidor tiene más de 7 días, sale un aviso.
- **Revisar de nuevo** (barra de suplidores): vuelve a leer ahora las páginas de los suplidores por enlace y dice cuántos precios subieron, bajaron o son nuevos. No borra nada.
- **Nueva comparativa** (barra de suplidores): los suplidores se quedan, pero se borran sus precios guardados y se vuelven a leer los enlaces ahora; con la casilla «Quitar también las listas por foto», hay que volver a subir las fotos. Lo confirmado en «Por revisar» se recuerda y el historial de cambios de precio no se pierde.
- **Papelera:** «Quitar» un suplidor lo guarda entero (listas, fotos, precios e historial) en la papelera de la barra de suplidores durante 30 días; «Restaurar» lo devuelve tal cual. Pasados los 30 días se borra solo. Queda anotado en el Registro.
- **Cambios de precio** (en Precios): cada vez que un suplidor o tu lista del ERP trae un precio nuevo o distinto queda anotado en `precio_registro`, que no se borra aunque cambie la lista o se use «Quitar todo». Dice qué bajó (▼, verde), qué subió (▲, rojo), cuánto y en qué %, por 7, 30, 90 días o un año; al abrir uno se ve la historia de ese equipo en cada suplidor y quién lo tiene más barato hoy. En la tabla, debajo de cada precio sale cuánto cambió desde la vez anterior.
- **Buscar modelo:** busca en todas las listas (fotos y enlaces), de la más nueva a la más vieja, con tu precio del ERP al lado.
- En Claro no aplica: ahí solo se compra a Claro.
- Formatos que lee: `$5,200`, `5,200`, `$ 2,400.00`, `RD$ 16,500.00` (con o sin centavos, el «$» pegado o aparte), en una o varias columnas. Las filas con «TS», «-» o sin precio quedan como «consultar»; un bloque sin precios al final («EQUIPOS EN CAMINO») no se toma.
- **Por revisar** (en la comparativa): cada producto trae el equipo sugerido con su parecido y la diferencia de precio. «Aceptar todos» une los marcados de una vez; los que tienen un precio más de 40 % distinto al tuyo salen sin marcar.
- **La app recuerda** lo que confirmas («Es este») o descartas («No es»): si vuelve a llegar el mismo producto, aunque venga escrito distinto («ITEL A100C 8 / 64GB» o «Itel A100C 8/64GB»), de otro suplidor o en otra foto, se une solo y no vuelve a preguntar. Se ve en «Lo que la app recuerda», con «Olvidar» para que vuelva a preguntar.

Necesita el mismo Python del bot con `pillow` (ya está en `bot\requirements.txt`).

### Fotos desde WhatsApp Web (página «Precios»)
En vez de pegar la foto a mano, la app la trae del WhatsApp donde llegan las listas de los suplidores.
1. **Conectar con WhatsApp Web** (al lado de «Leer foto de una lista»): sale un código QR. En el teléfono que recibe las listas: WhatsApp → ⋮ → Dispositivos vinculados → Vincular un dispositivo, y se escanea. Se hace una sola vez: la sesión queda en `data\whatsapp` y, si la PC se reinicia, la app entra sola.
2. **Números → Agregar número:** el número de cada suplidor (con 809, 829 u 849), quién es (vendedor, oficina…) y a qué suplidor por foto pertenece (o «Nuevo suplidor por foto…»). Un suplidor puede tener varios números. Solo se buscan fotos de estos números.
3. **Buscar imágenes:** revisa los chats de esos números y trae las fotos que llegaron en los últimos 3, 7, 15 o 30 días y todavía no se trajeron. La misma foto reenviada por dos números se trae una vez.
4. Cada foto tiene **Leer y revisar** (la pantalla de revisión de siempre, con el suplidor ya puesto por el número) o **No es lista** (no vuelve a salir). Al guardar la lista, la foto queda «leída» y su copia temporal se borra.

- WhatsApp Web corre dentro de la app, en la PC servidor, con el Chrome o Edge que ya tiene (sin ventana). Es una sola conexión para toda la app. **Solo lee** los chats de los números agregados: nunca envía mensajes.
- **Desconectar** desvincula la PC del teléfono y borra la sesión guardada.
- Con usuarios activados, solo el rol comprador ve el código QR y puede conectar, agregar números y buscar.
- **Aviso:** WhatsApp no permite oficialmente automatizar WhatsApp Web; podría desvincular o bloquear el número. Si WhatsApp cambia su web, puede dejar de funcionar hasta actualizar la librería `whatsapp-web.js`.
- Para que el servidor no se conecte solo al arrancar: `WHATSAPP=no` en `.env`. Para usar otro navegador: `WHATSAPP_NAVEGADOR=ruta\al\chrome.exe`.

## Bot del ERP y carpeta de entrada (vista «Archivos»)
Es el mismo motor del sistema de Luis (`bot/motor_bot`): se le enseña una vez cómo bajar cada reporte y después lo repite solo.
- **Agregar reporte:** nombre, tipo (ventas, existencia o lista de precios), módulo y la URL del ERP → **Grabar**. Se abre un navegador **en la PC donde corre la app**: haz los pasos y descarga el Excel; el bot guarda los pasos. En ventas se eligen los «Meses» del ERP (por ejemplo 3): la app guarda ese número y cada día sabe qué fechas bajó (del día 1 de hace N-1 meses hasta hoy).
- **Descargar / Descargar todos:** repite los pasos. Si el ERP pide usuario y contraseña, se escriben en la misma vista y se guardan en el **Administrador de credenciales de Windows**, nunca en la app.
- **Carpeta de entrada** (`app\data\entrada`): todo Excel que llegue ahí se reconoce por sus columnas y se carga solo (se revisa cada 10 s). Ventas y existencia del mismo módulo se juntan en una carga; la lista de precios (`report_xls`) se carga directo. Lo cargado se archiva en `data\procesados\AAAA\MM`; lo que no se reconoce va a `data\errores` con un .txt que dice por qué.

Instalación del bot (una vez, necesita Python 3.12 o más nuevo):
```powershell
python -m venv bot\.venv
bot\.venv\Scripts\pip install -r bot\requirements.txt
```
**Navegador:** la página detecta los que hay instalados en la PC de la app (Edge, Chrome, Brave, Vivaldi, Opera, Chromium) y deja elegir uno para todos los reportes, o uno distinto por reporte. «Probar» lo abre oculto y lo cierra para confirmar que funciona. Firefox se muestra pero el bot no lo puede usar. Si el elegido se desinstala, el bot usa otro (Edge primero) y lo dice en el registro. Cada navegador guarda su propia sesión del ERP.
**Actualizar:** lo que llega solo (bot o carpeta de entrada) no reemplaza enseguida lo que se está usando. Arriba aparece «Llegaron datos nuevos del ERP» con el botón **Actualizar**: se quitan los datos de ahora (quedan en el Histórico) y se usan los nuevos. Con la ✕ se descarta.
**Los reportes que alimentan la app** (arriba en «Bot ERP», y la primera vez en la pantalla de inicio): un lugar para Ventas, Existencia y la Lista de precios. Se sube cada Excel en su lugar, o todos juntos; la app mira hoja por hoja qué es y, si no corresponde (por ejemplo, la existencia en el lugar de ventas, o la de otro módulo), lo dice ahí mismo. Las ventas del ERP no traen las fechas: se pide cuántos «Meses» eliges en el ERP (vienen puestos 3). «Actualizar» carga todo; lo de antes pasa al Histórico. El botón «Subir Excel» de arriba lleva ahí.
**Subir a mano:** en «Carpeta de entrada» se pueden arrastrar los Excel desde cualquier PC de la red; se cargan al momento. El servidor arranca el bot solo en `127.0.0.1:5186` con una clave interna (`data\bot\.clave`).

## Vistas
Resumen · Compra · Traslados · Tiendas · Alertas · Histórico · **Ajustes**.
En Ajustes se corrige lo que la app recuerda:
- columnas del ERP que no se reconocen (asignarlas a una tienda o ignorarlas) y "Volver a procesar la última carga" con los archivos guardados,
- tiendas activas o inactivas,
- agrupación de colores (separar un color o unir un modelo a otro),
- descontinuados y sustitutos.

**Sustitutos** (Equipos propios y Accesorios) se arman desde el detalle del modelo. El grupo se compra mirando el stock de todos juntos, y la necesidad se reparte entre los miembros. Los descontinuados reciben 0.

## Reparto aprendido (Ajustes → «Reparto aprendido»)
La app reparte lo comprado como lo haces tú. Aprende de tres cosas:
- **Tus distribuciones de Excel:** «Elegir carpeta…» o escribir la ruta de la carpeta **o del .zip** (por ejemplo `Downloads\2026 (1).zip`). Lee la hoja «modelo» (por tienda: Ventas | Existencia | Distribucion) y salta las pruebas («ia», «Prueba», «Modelo(act…», «ANALISIS…»). La fecha sale del nombre (d-m-aa; si la carpeta se llama «2026», manda ese año). Volver a leer un archivo lo reemplaza. Unos 130 archivos tardan ~35 s.
- **Los repartos que cambias en la app:** al marcar enviado un pedido, cada línea en la que escribiste a mano en «Enviar» se guarda como una distribución más.
- **El análisis de ventas** (detalle de «Equipos más vendidos», hoja «Datos»): ventas por mes → temporada; ventas por tienda y marca → qué marcas vende más cada tienda (columna «Vende más»). Si trae tiendas que la app no reconoce, avisa: agrégalas como alias en Tiendas y vuelve a subirlo.

Qué cambia con eso (cada cosa se apaga con su interruptor, por módulo):
- **Dar más o menos según la tienda:** lo que cada tienda necesita se multiplica por cómo le sueles dar frente a su parte de las ventas (entre ×0.6 y ×1.8; con pocos datos queda cerca de ×1; lo de hace 6 meses pesa la mitad).
- **Muestras de 1:** si sobra lo comprado, 1 unidad a las tiendas que no lo tienen ni lo vendieron y donde sueles sembrar (15 de cada 100 veces o más). Las tiendas que venden mucho esa marca (×1.3 o más) entran aunque siembres menos ahí, y van primero. Lo demás, al almacén.
- **Temporada:** el sugerido de compra y el reparto se multiplican por cuánto más (o menos) se vende en los próximos días que en el período del reporte (entre ×0.7 y ×1.6). Los traslados no cambian.

En el detalle del modelo, cada tienda del reparto sugerido dice por qué recibe lo que recibe. «Olvidar» borra solo esa fuente; «Borrar datos» → «Reparto aprendido» la borra toda.

## Alertas, pedido y correo
- **Alertas → Sin venta en 30 días:** modelos con existencia que no vendieron ni una unidad en ninguna tienda en 30 días o más (el período del reporte y, si cargas seguido, las cargas anteriores). En Equipos propios y Accesorios, «Marcar descontinuado» deja de sugerir comprarlo y lo que sobra pasa a «Descontinuados con exceso».
- **Ver pedido y reparto:** con tu lista del ERP y los precios de suplidores cargados en Precios, cada línea dice su costo (precio del suplidor elegido; si ese no lo tiene, el más barato, en amarillo) y abajo sale el total del pedido en RD$, lo que se vendería a tu precio (el «importe» de la lista del ERP) y el margen. Si el importe incluye ITBIS, el margen real es menor.
- **Correo:** recuerda la próxima quincena (se cobra el 15 y el 30; en febrero, el último día): la mercancía debe estar en las tiendas el día antes, y lo mejor es que salga a más tardar el jueves anterior.

## Registro (Histórico → Registro)

- **Lo que hiciste:** todo lo hecho en la app, por día, con «Ver más». Compras enviadas: cada artículo, la cantidad, a quién se pidió, el precio del suplidor y el de tu lista ese día, y a qué tiendas fue. Traslados (al descargar su Excel): qué equipo, de qué tienda a cuál. También reportes, listas de precios (cuántos subieron o bajaron) y lo demás. Se filtra por módulo (Claro, Equipos propios, Accesorios o todos), por tipo y con el buscador (artículo, tienda o suplidor).
- **Artículos comprados:** cada artículo que has comprado, cuántas veces, cuántas unidades, el precio la última vez y si salió más caro o más barato que la compra anterior, y a qué tiendas fue.
- Los precios de una compra se guardan al pulsar «Ya lo envié»; las compras de antes de esta versión no los tienen.

## Borrar datos (Ajustes → «Borrar datos»)
Para empezar de cero o quitar una parte: reportes cargados, pedidos, suplidores y precios, decisiones guardadas, registro y los reportes grabados en el bot. Se marca lo que se quiere borrar y se escribe BORRAR. Antes de borrar se guarda un respaldo en `respaldos\antes-de-borrar` (no se borra solo). Las tiendas, sus rutas y los usuarios no se borran.

## Distancias entre tiendas
Las rutas por carretera (tiempo y km) están calculadas con OSRM sobre OpenStreetMap y guardadas en la base. Si se agrega una tienda con coordenadas, `npm run -w @baldera/server rutas` calcula solo las rutas que faltan. Solo se envían coordenadas de las tiendas. Los tiempos son sin tráfico.

## Usuarios (login opcional)
Mientras no exista ningún usuario activo, la app no pide login. Al crear el primero, empieza a pedirlo.
```powershell
npm run usuarios -- crear jackson comprador "Jackson"
npm run usuarios -- crear luis almacen "Luis"
npm run usuarios -- listar
npm run usuarios -- clave jackson          # cambiar contraseña
npm run usuarios -- desactivar luis
```
- **comprador**: puede hacer todo.
- **almacen**: solo consulta y descarga Excel; no carga reportes, no cambia pedidos ni ajustes.

La contraseña se escribe en la consola y no se muestra. Mínimo 10 caracteres, con letras y números. La sesión dura 12 horas. Después de 8 intentos fallidos desde una misma PC, se bloquea 15 minutos.

## Respaldos automáticos
- La app guarda un respaldo al arrancar (si el último tiene más de un día) y otro todos los días a las 10 p. m., en `app\respaldos\`. Conserva los últimos 30.
- En **Ajustes → Respaldos** se ve la lista y hay un botón "Respaldar ahora".
- Con PostgreSQL usa `pg_dump`. Para restaurar:
  ```powershell
  & "C:\Program Files\PostgreSQL\18\bin\pg_restore.exe" -U asistente -d asistente_compras --clean archivo.dump
  ```
- Se puede cambiar con variables en `.env`: `RESPALDO_HORA=22`, `RESPALDOS_MANTENER=30`, `RESPALDOS_DIR=...`, `RESPALDOS=no`.
- Recomendado: copiar de vez en cuando la carpeta `respaldos` a otro disco o a la nube de la empresa.

## Instalador y actualizaciones (InstalarAsistente.exe)
Para instalar la app en la PC que hará de servidor, sin Node ni git. Hace falta internet y un **token de GitHub** con acceso de lectura a este repositorio (es privado).

**Sacar el token** (una vez): en GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token. En «Repository access» elige solo `Proyecto_Jackson` y en «Permissions» pon **Contents: Read-only**. Copia el token (empieza por «github_pat…»); GitHub no lo vuelve a mostrar. Trátalo como una contraseña.

1. Copia `instalador\salida\InstalarAsistente.exe` a esa PC. El instalador es pequeño: el programa lo baja de la rama `update` al instalar, así siempre instala la última versión.
2. Ábrelo. Elige la carpeta (por defecto `C:\Baldera\AsistenteCompras`) y pega el token en «Token de GitHub» (o elige con «Archivo…» un .txt que lo tenga). Al salir del campo dice si el token tiene acceso.
   - Si esa PC ya tiene el token guardado (o inició sesión en GitHub con git), puedes dejarlo vacío.
   - «Traer datos de»: opcional. Es la carpeta de la versión anterior (o su `data\pglite`), para no empezar de cero. Esa app debe estar apagada.
   - PostgreSQL: si ya está instalado, te pide la contraseña de `postgres` (no se guarda). Si no está, lo instala. Crea la base `asistente_compras` y pasa los datos.
   - Abre el puerto en el firewall (solo redes privadas o de dominio; Windows pide permiso de administrador).
3. Al terminar abre la página y deja el **Panel del Asistente** en el escritorio. El panel arranca la app solo al iniciar sesión en Windows. El token queda guardado en el Administrador de credenciales de Windows para «Actualizar».

**Panel:** Iniciar, Abrir la página, Reiniciar, Apagar, Respaldar ahora y Actualizar. Abajo muestra la dirección para las otras PC de la red.

**Actualizar:** el panel baja `paquete/asistente.pkg` de la rama `update` con el token guardado (si no hay, lo pide). Antes de cambiar nada hace un respaldo de la base. Si la versión nueva no arranca, vuelve sola a la anterior. Nunca toca `data`, `respaldos`, `logs` ni `.env`.

**Publicar una versión nueva** (en esta PC, rama `update`, con todo guardado en git):
```powershell
npm run publicar
```
Compila la web y el panel, arma el paquete (.zip), rehace `instalador\salida\InstalarAsistente.exe` y sube el paquete a `origin/update`. Con `npm run publicar -- --sin-subir` solo arma el instalador para probar. `main` queda como la versión estable: cuando lo de `update` funcione bien, se une a `main`.

## Pasar a PostgreSQL (dejar la base de prueba)
Hasta ahora, sin `.env`, la app guarda todo en la base de prueba `data\pglite`. Para pasarlo a PostgreSQL 18 de esta PC sin perder nada:
1. Abre `db\crear-base.sql`, cambia `CAMBIA_ESTA_CONTRASEÑA` por una contraseña tuya y ejecútalo como `postgres` (te pide la contraseña de `postgres`):
   ```powershell
   & "C:\Program Files\PostgreSQL\18\bin\psql.exe" -U postgres -p 5432 -f db\crear-base.sql
   ```
   Luego deshaz el cambio del archivo (`git checkout db\crear-base.sql`) para que la contraseña no quede guardada en git.
2. Copia `.env.example` como `.env` y pon la misma contraseña en `DATABASE_URL`. El `.env` no se sube a git.
3. **Apaga la app** y copia los datos (lo que haya en PostgreSQL se reemplaza; la base de prueba no se toca):
   ```powershell
   npm run pasar-a-postgres
   ```
   Dice cuántas filas copió de cada tabla. Los ids se conservan.
4. Arranca la app (`npm start`): con `.env` ya usa PostgreSQL. En Ajustes → Respaldos debe decir «PostgreSQL». Los respaldos pasan a hacerse con `pg_dump`.
5. Instala el servicio de Windows (abajo) para que arranque sola.

## Arranque automático (servicio de Windows)
En PowerShell **como administrador**, después de `npm run build` y con el `.env` listo:
```powershell
powershell -ExecutionPolicy Bypass -File scripts\instalar-servicio.ps1
```
Crea una tarea programada que arranca la app al encender la PC, aunque nadie inicie sesión, y la reinicia si se cae. También abre el puerto 5180 solo para redes privadas o de dominio. El registro queda en `app\logs\servidor.log`. Para quitarlo, el mismo comando con `-Quitar`.

## Servidor de rutas propio (OSRM)
Para no depender del servidor público de prueba de OSRM:
1. Abre Docker Desktop.
2. Ejecuta:
   ```powershell
   powershell -ExecutionPolicy Bypass -File osrm\preparar-osrm.ps1
   ```
   Descarga unos 89 MB del mapa de RD (OpenStreetMap, Geofabrik) y lo prepara.
3. Levanta el servidor:
   ```powershell
   docker compose -f osrm\docker-compose.yml up -d
   ```
   Escucha solo en esta PC, en el puerto 5000.
4. En `.env` agrega `OSRM_URL=http://localhost:5000` y recalcula todo:
   ```powershell
   npm run -w @baldera/server rutas -- --todas
   ```
Para actualizar el mapa, repite los pasos 2 a 4.

## Seguridad
- Pensada para la red local. **No la publiques a internet.** Sin usuarios, cualquiera que llegue a la URL puede ver y cambiar datos. Crea usuarios para Jackson y Luis.
- Las peticiones que cambian datos exigen un encabezado propio de la app, lo que bloquea que otro sitio web las haga desde el navegador.
- Solo se aceptan archivos .xlsx o .xls de hasta 20 MB. Las consultas a la base son parametrizadas.
- `.env` (contraseña de la base) no se comparte ni se sube a git.
- Respaldo manual por consola: `npm run respaldo` (pide la contraseña del usuario asistente).
