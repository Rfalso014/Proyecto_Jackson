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
- **Leer foto:** en Precios, pega la foto con Ctrl+V, arrástrala o pulsa «Leer foto o PDF de una lista». La foto se lee **en la PC de la app** con el OCR de Windows (cuatro lecturas; de cada precio se queda el que más lecturas dan con su «$»). Tarda unos 5 a 10 segundos y no sale a internet.
- **Revisar:** la foto queda al lado; al pasar por una fila se marca en la foto. Lo dudoso sale en amarillo con el motivo. Se corrige el modelo o el precio, se marca ✓, se quita ✕ o se añade una fila. El suplidor y la vigencia se leen de la foto. No deja guardar una fila con precio y sin modelo. Si la lista viene sin ITBIS, se le suma el 18 % al comparar.
- **Guardar:** la lista queda con su foto. La más nueva de cada suplidor entra en la comparativa igual que los enlaces (📷 = por foto, 🔗 = por enlace). Se ve qué subió, bajó, es nuevo o ya no está contra la lista anterior, y se baja a Excel. Si la última lista de un suplidor tiene más de 7 días, sale un aviso.
- **Revisar de nuevo** (barra de suplidores): vuelve a leer ahora las páginas de los suplidores por enlace y dice cuántos precios subieron, bajaron o son nuevos. No borra nada.
- **Nueva comparativa** (barra de suplidores): los suplidores se quedan, pero se borran sus precios guardados y se vuelven a leer los enlaces ahora; con la casilla «Quitar también las listas por foto», hay que volver a subir las fotos. Lo confirmado en «Por revisar» se recuerda y el historial de cambios de precio no se pierde.
- **Papelera:** «Quitar» un suplidor lo guarda entero (listas, fotos, precios e historial) en la papelera de la barra de suplidores durante 30 días; «Restaurar» lo devuelve tal cual. Pasados los 30 días se borra solo. Queda anotado en el Registro.
- **Cambios de precio** (en Precios): cada vez que un suplidor o tu lista del ERP trae un precio nuevo o distinto queda anotado en `precio_registro`, que no se borra aunque cambie la lista o se use «Quitar todo». Se ve en la barra «Cambios de precio» de la tabla de la comparativa (ver abajo); al abrir un equipo se ve su historia en cada suplidor y quién lo tiene más barato hoy. Sin comparar, debajo de cada precio sale cuánto cambió desde la vez anterior.
- **Buscar modelo:** busca en todas las listas (fotos y enlaces), de la más nueva a la más vieja, con tu precio del ERP al lado.
- En Claro no aplica: ahí solo se compra a Claro.
- Formatos que lee: `$5,200`, `5,200`, `$ 2,400.00`, `RD$ 16,500.00` (con o sin centavos, el «$» pegado o aparte), en una o varias columnas. Las filas con «TS», «-» o sin precio quedan como «consultar»; un bloque sin precios al final («EQUIPOS EN CAMINO») no se toma.
- **Por revisar** (en la comparativa): cada producto trae el equipo sugerido con su parecido y la diferencia de precio. «Aceptar todos» une los marcados de una vez; los que tienen un precio más de 40 % distinto al tuyo salen sin marcar.
- **La app recuerda** lo que confirmas («Es este») o descartas («No es»): si vuelve a llegar el mismo producto, aunque venga escrito distinto («ITEL A100C 8 / 64GB» o «Itel A100C 8/64GB»), de otro suplidor o en otra foto, se une solo y no vuelve a preguntar. Se ve en «Lo que la app recuerda», con «Olvidar» para que vuelva a preguntar.

Necesita el mismo Python del bot con `pillow` (ya está en `bot\requirements.txt`).

### La página «Precios»
Arriba, una línea dice cómo está todo (lista del ERP, suplidores, WhatsApp) y hay dos botones: **Buscar modelo** y **Agregar precios** (leer una foto, buscar imágenes en WhatsApp, agregar un suplidor con página web o actualizar la lista del ERP). Debajo, tres pestañas:
- **Comparativa:** tarjetas por suplidor (clic = ver solo ese) y la tabla. Su barra **Cambios de precio** pone debajo de cada precio cuánto costaba antes (su precio anterior, hace 7/30/90 días, 1 año o en una fecha) y cuánto subió o bajó; con los botones ▼ Bajaron, ▲ Subieron y Nuevos (con cuántos hay de cada uno) se ve solo eso.
- **Por hacer:** lo que espera por ti, con un número en la pestaña: fotos y PDF nuevos de WhatsApp, productos por revisar y listas viejas.
- **Suplidores y listas:** la lista del ERP, WhatsApp, los suplidores (leer, ver lista, lista nueva; pausar y quitar en «⋯»), lo que la app recuerda, la papelera y «Empezar una comparativa nueva».

Mientras algo tarda (subir la lista del ERP, conectar WhatsApp, buscar imágenes, desconectar) sale una pantalla de carga que dice en qué paso va.

### Catálogos en PDF (accesorios)
Los suplidores de accesorios mandan un catálogo en PDF. Entra igual que una foto: llega solo por WhatsApp (o con «Buscar fotos y PDF»), o se sube con «Leer foto o PDF de una lista». Nada se guarda sin revisarlo.
- **Con qué se lee:** Windows dibuja cada página (`ocr/pdf.ps1`, con `Windows.Data.Pdf`, que ya viene con Windows: no hay que instalar nada) y se lee con el mismo OCR de las fotos (`ocr/leer_pdf.py`). Por eso un PDF escaneado se lee igual. Cada página se lee dos veces. Un catálogo de 30 páginas tarda alrededor de medio minuto; el máximo es 150 páginas y 20 MB. Con contraseña no se puede leer.
- **Qué precio toma:** «PRECIO» (el «PRECIO VENTA CAC» queda como nota) o, si vende por subcaja, el de cada unidad («c/u»); el de la caja completa queda como nota. «Agotado» se guarda sin precio.
- **Qué sale en amarillo:** si unidades × c/u no da el total de la subcaja, si no se leyó el «c/u» (se calcula: total ÷ unidades), si las dos lecturas no coinciden, si un código se repite o si un precio quedó sin su código (hay que escribir el producto o quitar la fila).
- **Revisar:** la página del PDF queda al lado y cambia sola al pasar por cada fila. Se puede corregir también el código.
- **De quién es:** lo dice el catálogo. UNYKO y UNYKO GO son dos suplidores, aunque lleguen del mismo número: cada lista nueva reemplaza la anterior de su suplidor, y así una no borra a la otra.
- **Cómo se une a tu lista:** primero por el código (el del artículo en el ERP o el que va dentro de su descripción, «… - GAR152»; no importan los ceros de más ni la letra del color). Si tu lista no tiene ese código, se busca por nombre, sin ofrecer artículos que ya tienen otro código de la misma marca.
- **Contra qué se compara:** en Accesorios, contra **tu costo con ITBIS** (columna «costo» del `report_xls` × 1.18), no contra tu precio de venta. Hay que cargar la lista del ERP una vez después de esta actualización; mientras tanto sale un aviso y se compara con el precio de venta. Un artículo sin costo dice «sin costo» y no se compara. Claro y Equipos propios siguen igual.
- Si el PDF no trae códigos (es una tabla), cada página se lee como una foto.

### Fotos y PDF desde WhatsApp Web (página «Precios»)
En vez de pegar la foto a mano, la app la trae del WhatsApp donde llegan las listas de los suplidores.
1. **Conectar con WhatsApp Web** (pestaña «Suplidores y listas», o «Agregar precios» → «Buscar listas en WhatsApp»): sale un código QR. En el teléfono que recibe las listas: WhatsApp → ⋮ → Dispositivos vinculados → Vincular un dispositivo, y se escanea. Se hace una sola vez: la sesión queda en `data\whatsapp` y, si la PC se reinicia, la app entra sola.
2. **Números → Agregar número** (en la tarjeta de WhatsApp): el número de cada suplidor (con 809, 829 u 849), quién es (vendedor, oficina…) y a qué suplidor por foto pertenece (o «Nuevo suplidor…»). Un suplidor puede tener varios números. Solo se buscan fotos de estos números.
3. Mientras está conectado, **cada foto o PDF que llega de esos números se guarda sola** (sin palabra clave ni texto). **Buscar fotos y PDF** (pestaña «Por hacer») revisa además los chats de los últimos 3, 7, 15 o 30 días. Si llega una imagen repetida, la app avisa: si ya estaba pendiente no se pone dos veces; si ya se leyó, sale otra vez marcada «es la misma imagen que leíste…».
4. Cada foto (en «Por hacer») tiene **Leer y revisar** (la pantalla de revisión de siempre, con el suplidor ya puesto por el número) o **No es lista** (no vuelve a salir). Al guardar la lista, la foto queda «leída» y su copia temporal se borra. Con varias fotos nuevas, **Leer todas** las abre una tras otra (de la más vieja a la más nueva): al guardar una se abre la siguiente; «Saltar esta» pasa a la otra y «Terminar» deja el resto para después.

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
**Actualizar:** lo que llega solo (bot o carpeta de entrada) no reemplaza enseguida lo que se está usando. Arriba aparece «Llegaron datos nuevos del ERP» con el botón **Actualizar**: se quitan los datos de ahora (quedan en el Histórico) y se usan los nuevos. Con la ✕ se descarta. Ese mismo botón sale debajo, en «Bajar o importar los reportes». Lo que **importas a mano** desde la app (arrastrando los Excel) se usa al momento: no hace falta pulsar «Actualizar». La existencia que importas a mano va al módulo marcado en «La existencia es de» (viene puesto el módulo en el que estás), aunque la base esté vacía; si el nombre del Excel dice otro (_claro, _ep, _acc), manda el nombre.
**En la pantalla principal**, sin entrar a «Reportes», arriba de cada vista (menos Ajustes) hay una línea discreta, **Hojas del ERP**: cuándo se cargó lo que usa cada módulo y la lista de precios (al pasar el ratón, la hora y los nombres de los archivos; sobre «Hojas del ERP», lo último que se importó). Se refresca sola (también si alguien importa desde otra PC). Para importar, y para «Actualizar», está el botón **Reportes** de arriba.
**Importar a mano** (botón «Reportes» › «Importar a mano»):
- **Última hoja importada:** arriba dice, por módulo, lo que la app está usando ahora (archivo de ventas y de existencia, sus fechas y cuándo se cargó) y la última lista de precios del ERP. El botón **Actualizar** vuelve a leerlo, por si alguien importó desde otra PC o llegó algo del bot.
- **Hasta 12 Excel de una vez** (por ejemplo ventas, las existencias y la lista de precios juntas); con más, la app pide importarlos en dos partes.
- **Al elegir los Excel** se ve enseguida qué es cada uno (Ventas, Existencia y de qué módulo, Lista de precios, o «No es un reporte del ERP») y cuántos artículos trae, antes de pulsar Importar.
- **Hojas importadas:** al importar sale al momento qué se cargó, con la hora; lo recién importado lleva la marca «recién». **Limpiar** deja en blanco esa lista y todas las pantallas (Inicio, Comprar, Mover, Tiendas, Alertas y Precios, de los tres módulos) hasta que importes las hojas nuevas: salen como «Pantalla limpia». El **Histórico no se limpia**. Es solo visual (en esa PC): no se borra nada de la base. Al importar las hojas nuevas de un módulo, ese módulo vuelve a mostrarse solo; los demás siguen limpios hasta que importes las suyas (y Precios, hasta la lista de precios nueva). «Ver las anteriores» o «Volver a mostrar los datos de antes» lo deshacen.
- **Si se recarga la página** no se pierde nada: los Excel elegidos y aún no importados vuelven a aparecer (quedan guardados en el navegador de esa PC, no en la base, y se borran de ahí al importarlos o quitarlos), y también la lista de hojas importadas con sus marcas «recién».
**Los reportes que alimentan la app** (arriba en «Bot ERP», y la primera vez en la pantalla de inicio): un lugar para Ventas, Existencia y la Lista de precios. Se sube cada Excel en su lugar, o todos juntos; la app mira hoja por hoja qué es y, si no corresponde (por ejemplo, la existencia en el lugar de ventas, o la de otro módulo), lo dice ahí mismo. Las ventas del ERP no traen las fechas y al importar a mano no se preguntan: la app usa la regla de «Meses» guardada en Bot ERP; si no hay, el mismo período que la última carga (hasta hoy) y, la primera vez, los últimos 3 meses. El resultado dice qué fechas usó. «Actualizar» carga todo; lo de antes pasa al Histórico. El botón «Subir Excel» de arriba lleva ahí.
**Subir a mano:** en «Carpeta de entrada» se pueden arrastrar los Excel desde cualquier PC de la red; se cargan al momento. El servidor arranca el bot solo en `127.0.0.1:5186` con una clave interna (`data\bot\.clave`).

### Grabar un reporte desde otra PC (`/grabar-remoto`)
El «Grabar» de siempre abre la ventana del navegador **en la PC del servidor**. Para grabar desde cualquier otra PC hay una página aparte: `https://<la dirección de la app>/grabar-remoto` (también en el menú del usuario → «Grabar reporte del ERP (desde cualquier PC)»).
- El navegador del bot sigue corriendo **oculto en la PC del servidor** (1366×850). La página muestra la imagen en vivo y le manda los clics, el teclado (con ñ, acentos, Enter, Tab, atajos como Ctrl+A), la rueda y lo que se pega. Los pasos se graban igual que con una persona.
- Se pide la dirección del ERP, el nombre, el tipo y el módulo, o se elige un reporte que ya existe para **volver a grabarlo**. Se ven los pasos grabados, el archivo que bajó, y los botones **Terminar y guardar** y **Cancelar**. «Atrás» y «Recargar» manejan la página del ERP.
- Si el ERP abre otra pestaña o ventana, se muestra sola y arriba se puede cambiar entre ellas.
- Las **listas desplegables** (`<select>`) y los **calendarios del navegador** no salen en la imagen (se comprobó con Edge oculto). Al pulsarlos aparece una ventanita en la página con las opciones o la fecha. Lo elegido queda grabado como paso.
- Si se corta la conexión, la página avisa y se reconecta; al volver a abrir `/grabar-remoto` se sigue en la misma grabación. Si nadie la mira durante **5 minutos**, se cancela y se cierra el navegador.
- **Seguridad:** solo usuarios con sesión y rol **comprador** (también para ver la imagen). Sin usuarios creados, la función está apagada. Una sola grabación a la vez, y solo la ve y la maneja quien la empezó. Solo funciona por **HTTPS** (por ejemplo, la dirección de Tailscale) o en la **propia PC del servidor** (`http://localhost`), porque se escribe la contraseña del ERP. Desde otra PC por `http://10.x.x.x` no deja. No se guarda en registros ni en disco lo que se teclea ni las imágenes. Las contraseñas siguen yendo solo al Administrador de credenciales de Windows. Solo se aceptan direcciones http o https, y nunca la de esta app ni la del bot.
- Para probar sin el ERP real: `bot\pruebas\erp_falso.py` (ERP falso con inicio de sesión, lista, calendario, ventana nueva y Excel) y `bot\pruebas\servicio_prueba.py` (el bot con las contraseñas en memoria, sin tocar Windows). Pruebas del modo remoto: `bot\.venv\Scripts\python -m unittest discover -s bot\pruebas`.

## Vistas
El menú de la izquierda (blanco; el rojo solo marca dónde estás) tiene dos grupos:
- **El día a día:** Inicio · Comprar · Mover · Tiendas. El número al lado dice lo que espera: modelos que urgen, traslados sugeridos y tiendas con modelos en cero.
- **Para consultar:** Alertas · Precios · Histórico.

Abajo: «Datos al día» (lleva a los reportes del ERP y avisa si hay nuevos), **Ajustes** y tu usuario con **Salir** siempre a la vista (para entrar con otro usuario). Al tocar tu nombre: cambiar de usuario, cambiar tu contraseña y grabar un reporte desde otra PC. El botón ▯ de arriba deja el menú solo con íconos (se recuerda). Claro/oscuro está arriba a la derecha.

- **Inicio:** lo que toca hoy (tiendas en cero, traslados, lo que urge comprar), ventas por tienda, la salud del inventario y dónde falta más.
- **Comprar:** cifras arriba, filtros rápidos con su número, buscador, cobertura y revisados en una sola barra. La barra del pedido flota abajo solo en Comprar.
- **Comprar en Claro:** columna **«Precio»** al lado de «Sug.» y, debajo de la tabla, el **total de la compra** (y en la barra del pedido), que solo suma lo que está en la columna «Comprar»: ni el sugerido ni los traslados cuentan hasta que los pones en el pedido. El precio es el **costo** de la lista de precios del ERP (`report_xls`, columna `costo`; en Claro el `importe` viene en 0 o 100). Se ve **con ITBIS** (18 %) o **sin ITBIS**, a elegir arriba de la tabla (se recuerda en esa PC); al pasar el ratón salen los dos y la fecha del costo. Si un modelo tiene colores con costo distinto, sale el rango y el total usa el de cada color. Lo que no está en la lista dice «sin precio» y no suma. Lo que compras se marca en rojo, y además está el check **«Rev.»** con su filtro «Sin revisar», como en los otros módulos.
- **«Disp. Claro»** (solo en Claro): cuántas unidades te puede vender Claro, color por color, de lo que pusiste en «Comprar». Vacío = no se sabe o tiene todo; 0 = no tiene. Si tiene menos, dice cuántas faltan, sale en el correo del pedido y el modelo vuelve a aparecer en «Mover» para buscarlas entre tiendas. No cambia la cantidad ni el total de la compra. Es el mismo dato que «Claro tiene» al abrir el modelo.
- **«Comprar» empieza vacío con cada importación:** al poner en uso ventas y existencia nuevas de un módulo, se vacía el pedido en curso de ese módulo (cantidades, disponibilidad y «Rev.»); los otros módulos no se tocan, y la lista de precios sola no vacía nada. Lo que bajó el bot no lo vacía hasta que pulsas «Actualizar». Si ya compraste, marca el pedido como enviado **antes** de importar: así queda en el Histórico. Lo que se vacía no se borra: arriba de la tabla sale **«Tenías un pedido sin enviar…»** con **«Recuperar»** (vuelven cantidades, disponibilidad, almacén, reparto y «Rev.»; lo que ya pusiste después de importar no cambia, y lo que no viene en las hojas nuevas se avisa y no vuelve) y **«Descartar»** (pide confirmar). El aviso se queda hasta que eliges. Si hay varios, sale primero el más reciente. En la base el pedido pasa de `borrador` a `reemplazado`, y de ahí otra vez a `borrador` o a `descartado`. Una pestaña que quedó abierta con el pedido viejo no puede volver a llenarlo.
- **Comparar precios al comprar:** al abrir un modelo en «Comprar», abajo sale su fila de la comparativa: tu precio (en Accesorios, tu costo con ITBIS) y el de cada suplidor, con la diferencia en % y ✓ en el más barato. En Claro sale lo que cuesta, con o sin ITBIS según lo elegido en Comprar.
- **Suplidores de Accesorios:** en «Comprar», el selector «Suplidor» de Accesorios ofrece BTS, 1HORA, UNYKO, OSORIO y ALTA SEÑAL; Equipos propios conserva los suyos. Se cambian en `packages/core/src/pedido-ui.ts`. En Equipos propios y Accesorios sale puesto el primero de esa lista que tenga precio del modelo en «Precios»; si no lo tiene ninguno queda «Elegir…» (y «Sin suplidor» en el correo y el Excel) hasta que elijas uno.
- **«+ Otro suplidor…»** (al final de la lista «Suplidor», en Comprar y en el detalle; no en Claro): se escribe el nombre o se toca uno de los sugeridos, y queda en la lista de ese módulo para todas las PC. Ahí mismo se quita con la ✕; los pedidos hechos no cambian. Uno agregado a mano nunca se pone solo.
- **Almacén arriba en Accesorios:** al abrir un accesorio en «Comprar», el almacén sale de primero en «Repartir por tiendas», tenga o no existencia; debajo van las tiendas en el orden de siempre (quiebre, por quebrarse, bien…). En Claro y Equipos propios el orden no cambia.
- **Sugerido en Claro (solo compras):** se calcula **tienda por tienda**: lo que le falta a cada tienda para la cobertura, sumado, sin contar que lo que sobra en una tienda se pueda mover a otra (no cuentan almacenes, Call Center ni tiendas inactivas). En Equipos propios y Accesorios sigue igual (ventas de todas las tiendas × cobertura − stock de todas).
- **La lista de precios del ERP** se importa como siempre (Reportes › Importar a mano). Trae también el costo de los equipos de Claro y de los accesorios: «Última hoja importada» › «Lista de precios» dice de cuántos.
- **Mover** en tres pasos: 1) elegir qué mover, 2) revisar la ruta (con el mapa y las calles reales), 3) enviar a Luis (estado de la conexión, «Enviar a Luis», Excel y correo).
- **Tiendas:** vista «Lista» (ordenar por más en cero o más ventas; al lado, el detalle de la tienda con sus modelos en cero y por quebrarse), además del mapa de calor, tarjetas y mapa.
- **Precios:** todos los filtros a la vista: red, «Solo con precio de suplidor», orden, marcas en botones, tipo, cambios de precio en botones y los filtros puestos con su ×.

Letras: Sora (títulos y cifras) y Manrope (texto). Colores Baldera: rojo #E8023B, coral #FB644B, rosado #FF507D. Las gráficas se animan al entrar (y no se animan si el sistema pide menos movimiento).

En Ajustes se corrige lo que la app recuerda:
- columnas del ERP que no se reconocen (asignarlas a una tienda o ignorarlas) y "Volver a procesar la última carga" con los archivos guardados,
- tiendas activas o inactivas,
- agrupación de colores (separar un color o unir un modelo a otro),
- descontinuados, sustitutos y accesorios enlazados.

**Sustitutos** (Equipos propios y Accesorios) se arman desde el detalle del modelo. El grupo se compra mirando el stock de todos juntos, y la necesidad se reparte entre los miembros. Los descontinuados reciben 0.

**Accesorios enlazados** (solo Accesorios): cuando el mismo producto está en el ERP con dos nombres o códigos, ábrelo y toca «Es el mismo que…», busca el otro y elige el **principal**. Desde ese momento es una sola fila en toda la web, con las ventas y la existencia sumadas, y siempre se compra con el código principal (lo que ya tenías en el pedido pasa a él). Los precios que un suplidor dio con cualquiera de los nombres sirven para los dos, y manda tu precio o costo del principal. En «Mover», cada traslado dice el código que esa tienda tiene de verdad («código …»), y así va a Luis. Se guarda por código, así que sigue con cada reporte nuevo. Se quita en la misma ventana o en Ajustes → «Accesorios enlazados», y cada uno vuelve a su fila. Los pedidos ya enviados no cambian. «Borrar datos → Decisiones guardadas» también borra los enlaces.

### Velocidad

- **Comprar** dibuja las primeras 40 filas y añade las demás al bajar; al escribir una cantidad solo se vuelve a dibujar esa fila. Como las de abajo no están dibujadas todavía, para encontrar un modelo usa el buscador de la página (busca en todos), no Ctrl+F.
- El cálculo de los modelos solo se repite cuando cambian los datos, no con cada tecla.
- El mapa se descarga la primera vez que se ve un recorrido o una tienda, no al abrir la web.
- `apps/server/src/comprimir.ts` manda la web y los datos comprimidos (gzip de Node, sin librerías) y el navegador guarda los archivos hasta la próxima versión.

## Reparto aprendido (Ajustes → «Reparto aprendido»)
La app reparte lo comprado como lo haces tú. Aprende de tres cosas:
- **Tus distribuciones de Excel:** «Elegir carpeta…» o escribir la ruta de la carpeta **o del .zip** (por ejemplo `Downloads\2026 (1).zip`). Lee la hoja «modelo» (por tienda: Ventas | Existencia | Distribucion) y salta las pruebas («ia», «Prueba», «Modelo(act…», «ANALISIS…»). La fecha sale del nombre (d-m-aa; si la carpeta se llama «2026», manda ese año). Volver a leer un archivo lo reemplaza. Unos 130 archivos tardan ~35 s.
- **Los repartos que cambias en la app:** al marcar enviado un pedido, cada línea en la que escribiste a mano en «Enviar» se guarda como una distribución más.
- **El análisis de ventas** (detalle de «Equipos más vendidos», hoja «Datos»): ventas por mes → temporada; ventas por tienda y marca → qué marcas vende más cada tienda (columna «Vende más»). Si trae tiendas que la app no reconoce, avisa: agrégalas como alias en Tiendas y vuelve a subirlo.

Qué cambia con eso (cada cosa se apaga con su interruptor, por módulo):
- **Dar más o menos según la tienda:** lo que cada tienda necesita se multiplica por cómo le sueles dar frente a su parte de las ventas (entre ×0.6 y ×1.8; con pocos datos queda cerca de ×1; lo de hace 6 meses pesa la mitad).
- **Muestras de 1:** si sobra lo comprado, 1 unidad a las tiendas que no lo tienen ni lo vendieron y donde sueles sembrar (15 de cada 100 veces o más). Las tiendas que venden mucho esa marca (×1.3 o más) entran aunque siembres menos ahí, y van primero. Lo demás, al almacén.
- **Temporada:** el sugerido de compra y el reparto se multiplican por cuánto más (o menos) se vende en los próximos días que en el período del reporte (entre ×0.7 y ×1.6). Los traslados no cambian.

**Mover › «Solo lo que no voy a comprar»:** esconde los traslados de los modelos que **pusiste en el pedido** (columna «Comprar»), porque esos se reparten con la compra. El sugerido de compra no cuenta como compra: un modelo que solo tiene sugerido sigue con sus traslados en «Mover» hasta que lo pones en el pedido.

Si escribes a mano en «Enviar» y después cambias «Comprar» (en la tabla o en el modelo), la cantidad nueva se reparte solo entre las tiendas que marcaste, en la misma proporción; «Volver al reparto sugerido» lo deshace. La ventana «Pedido y reparto» dice cuántas van a cada tienda (el número primero) y avisa si falta o sobra algo por repartir; con «Por tienda» se ve lo que hay que llevar a cada una, y en «Traslados» lo que se mueve entre tiendas (de dónde sale, a dónde llega, cuántas y cuánto camino), de los modelos del pedido y de los que les cambiaste un traslado. En «Repartir por tiendas», cada tienda dice también si le llegan o le salen unidades por traslado. En «Sugerencias de traslado», cada traslado dice cuántas tiene hoy la tienda que da y la que recibe, con cuántas queda cada una (contando todos los traslados de ese color) y para cuántos días le alcanza; debajo, «Cómo quedan las tiendas» muestra todas las tiendas con lo que tienen, lo que sale, lo que llega y lo que les queda.

**Traslados › Ruta:** se actualiza sola con lo que haces en la app. Junta los traslados de «Qué mover» (con sus filtros), los de los modelos que estás comprando, los que cambiaste en «Sugerencias de traslado» y, si está marcado «Llevar también lo que compras», las entregas del pedido (del almacén a cada tienda según el reparto; lo del almacén a Santo Domingo va en «Entre zonas»). Con «Solo mis dispositivos» no entra la lista general de «Qué mover»: solo los modelos que compras o cuyos traslados cambiaste a mano. Dice en qué orden pasar por las tiendas para recoger y dejar con el menor tiempo manejando, usando las distancias por carretera entre tiendas. Nunca deja algo antes de recogerlo; si en una tienda se deja y se recoge, va en la misma parada. Santo Domingo y el Norte van en rutas separadas (los traslados de una zona a otra van en «Entre zonas»). Se elige de dónde sale (en el Norte, el almacén), la hora de salida, los minutos en cada tienda y si vuelve al inicio; la hoja de ruta da la hora de llegada a cada tienda y cuántos equipos van en el carro. Se puede quitar un traslado, agregar una «parada extra» y, en «Ya que pasas por ahí», sumar traslados sugeridos que quedan de camino. El mapa se queda a la vista al bajar por la hoja: con ‹ › (o tocando una parada o un marcador) se sigue la ruta parada por parada; se resalta el tramo que llega a esa parada, con flechas del sentido y el nombre de las dos tiendas. Sale para imprimir, en Excel o en Google Maps (le pasa a Google las ubicaciones de las tiendas). Hasta 16 puntos para recoger o dejar prueba todos los órdenes; con más, busca uno muy bueno. Los tiempos son sin tráfico.

**Conexión con Luis** (si está configurada): la Ruta **se le manda sola a Luis por la API** cada vez que cambia (unos 20 s después del último cambio, y una revisión cada 5 min; solo si la lista cambió, y quitando antes lo que Luis ya marcó hecho). `LUIS_AUTO=no` en `.env` lo apaga. La dirección de Luis se pega en **Ajustes › Conexión con Luis** (solo la dirección, sin llave; sirve en cualquier PC donde esté la web). En **Ajustes › Enlace para Luis** está el enlace que Luis pega en su web para leer la Ruta de Jackson (`docs/enlace-para-luis.md`). En la Ruta también está el botón **«Enviar ahora»** (antes «Enviar a Luis»), que le manda a la web de Luis los traslados de tu Ruta (todas las zonas, con las cantidades que elegiste y sin lo que quitaste con la casilla; las entregas del pedido no van). Cada envío reemplaza el anterior, y en la web de Luis lo tuyo pesa más que su Redistribución. La pestaña **«Traslados de Luis»** muestra lo que tiene Luis (tus sugerencias, su Redistribución y los traslados por IMEI). Ahí se ponen, cambian y cancelan tus traslados por IMEI, se marca **«Hecho»** cualquier traslado (y se deshace) y se ven los equipos por vencer que están en tienda (solo para ver; «Mover» pone un traslado). Lo que ya está hecho en la web de Luis (lo marcó Luis, Carlos o tú) sale tachado con ✔ en Qué mover y en «Ya hechos» de la Ruta: no cuenta como pendiente, no entra en el recorrido y no se vuelve a enviar. Los avisos de Luis (sus traslados, lo que se marca hecho y los choques) llegan cada 45 s. En **Ajustes › Conexión con Luis** se ve el estado y se prueba la conexión. La dirección va en `app\.env` (`LUIS_API_URL=http://127.0.0.1:8002/api/v1` si la web de Luis corre en esta PC). En la PC de Luis no hay llave: entra como «jackson». Desde otra PC de la oficina va `LUIS_API_URL=http://10.0.0.138:8002/api/v1` con la llave de Jackson en `LUIS_API_LLAVE` (solo por la red local; guía de Luis: `CONEXION_JACKSON.md`), también solo en `app\.env` (el navegador nunca la ve). Si Luis no responde, el Asistente sigue igual. Guía de la API: `docs/api-luis.md`. Cómo funcionan Traslados y Ruta: `docs/traslados-y-ruta.md`.

En el detalle del modelo, cada tienda del reparto sugerido dice por qué recibe lo que recibe. «Olvidar» borra solo esa fuente; «Borrar datos» → «Reparto aprendido» la borra toda.

## Alertas, pedido y correo
- **Alertas → Sin venta en 30 días:** modelos con existencia que no vendieron ni una unidad en ninguna tienda en 30 días o más (el período del reporte y, si cargas seguido, las cargas anteriores). En Equipos propios y Accesorios, «Marcar descontinuado» deja de sugerir comprarlo y lo que sobra pasa a «Descontinuados con exceso».
- **Ver pedido y reparto:** con tu lista del ERP y los precios de suplidores cargados en Precios, cada línea dice su costo (precio del suplidor elegido; si ese no lo tiene, el más barato, en amarillo) y abajo sale el total del pedido en RD$, lo que se vendería a tu precio (el «importe» de la lista del ERP) y el margen. Si el importe incluye ITBIS, el margen real es menor.
- **Excel de la compra** («Exportar Excel», el del correo y el de las compras viejas en Registro): la hoja «Compra» tiene la forma de tu «Cuadro comparativo», con **una fila por modelo**: precio de venta y con ITBIS, precio de compra y con ITBIS, margen, ventas, existencia, cantidad a pedir, TOTAL y una columna por cada suplidor **que elegiste en ese pedido**, con su precio en amarillo. Los suplidores a los que no les compras y sus precios no salen. Debajo, el resumen de a quién se le compra cada cosa, con una casilla para elegir «pedido» o «no pedido» y los colores.
  - Lleva fórmulas: si cambias la cantidad o escribes el precio en la casilla amarilla, se calculan el TOTAL y la suma.
  - Un precio que la app no tiene sale vacío y no suma. El «10%», «9%» y «mas impuesto» de arriba de los suplidores son solo la nota: no se le suman al precio.
  - Si los colores de un modelo costaron distinto, sale el costo de la compra más reciente. Un pedido ya enviado sale con los precios de ese día.
  - Claro no lleva suplidores: dice el almacén y el TOTAL es la cantidad por el precio de compra con ITBIS. Las otras hojas: «Por color», «Reparto a tiendas» y, si los hay, «Traslados» (solo de los modelos del pedido).
  - El costo sale del `report_xls`. Las listas cargadas antes de este cambio no guardaron el de Equipos propios: hay que cargarla otra vez en Precios.
  - Los suplidores de Equipos propios, sus colores y sus notas se cambian en `packages/core/src/cuadro.ts`.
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

**Desde la app:** en **Ajustes → Inicio de sesión** se crea el primer usuario (queda «comprador» y con la sesión abierta). Desde ese momento, en **Ajustes → Usuarios** un comprador crea usuarios, cambia su rol, les pone otra contraseña y los activa o desactiva. Siempre tiene que quedar un comprador activo. Cada persona cambia su propia contraseña en el menú de su nombre → «Cambiar mi contraseña» (pide la actual). Al cambiar una contraseña o un rol, o al desactivar a alguien, se cierran sus sesiones abiertas.

**Crear cuenta:** en la pantalla de entrada, «Crear cuenta» pide una cuenta nueva (nombre, usuario y contraseña). Queda **pendiente**: no puede entrar hasta que un comprador la aprueba en **Ajustes → Cuentas por aprobar** (como Almacén o Comprador) o la rechaza (se borra). Desde una misma PC se pueden pedir 5 cuentas por hora.

**Desde la consola** (igual que antes):
```powershell
npm run usuarios -- crear jackson comprador "Jackson"
npm run usuarios -- crear luis almacen "Luis"
npm run usuarios -- listar
npm run usuarios -- clave jackson          # cambiar contraseña
npm run usuarios -- desactivar luis
```
- **comprador**: puede hacer todo y administra los usuarios.
- **almacen**: solo consulta y descarga Excel; no carga reportes, no cambia pedidos ni ajustes.

En la consola, la contraseña se escribe y no se muestra. Mínimo 10 caracteres, con letras y números. La sesión dura 12 horas; por HTTPS la cookie lleva además `Secure`. Después de 8 intentos fallidos con un mismo usuario desde una misma PC, esa PC no puede probar ese usuario por 15 minutos (y 30 fallos con cualquier usuario bloquean esa PC). Los demás siguen entrando, también por Tailscale (se usa la dirección real de cada persona). Los intentos se cuentan al momento, así que mandarlos todos a la vez no salta el límite. La respuesta es la misma, y tarda lo mismo, exista o no el usuario.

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
Para instalar la app en la PC que hará de servidor, sin Node ni git. **No pide clave ni token**: el programa viene dentro de `InstalarAsistente.exe` (por eso, quien tenga ese archivo puede instalarlo; compártelo solo con quien deba). Hace falta internet para bajar Node.js, las librerías y PostgreSQL.

1. Copia `instalador\salida\InstalarAsistente.exe` a esa PC.
2. Ábrelo y elige la carpeta (por defecto `C:\Baldera\AsistenteCompras`).
   - «Traer datos de»: opcional. Es la carpeta de la versión anterior (o su `data\pglite`), para no empezar de cero. Esa app debe estar apagada.
   - PostgreSQL: si ya está instalado, te pide la contraseña de `postgres` (no se guarda). Si no está, lo instala. Crea la base `asistente_compras` y pasa los datos.
   - Abre el puerto en el firewall (solo redes privadas o de dominio; Windows pide permiso de administrador).
3. Al terminar abre la página y deja el **Panel del Asistente** en el escritorio. El panel arranca la app solo al iniciar sesión en Windows.

**Puerto:** usa el 5180. Si otro programa lo tiene ocupado, el instalador y el panel pasan solos al siguiente libre (5181, 5182…), lo guardan en `panel.ini` y, si las otras PC ya entraban, abren también ese puerto en el firewall. El panel muestra abajo la dirección correcta para las otras PC.

**Panel:** Iniciar, Abrir la página, Reiniciar, Apagar, Respaldar ahora y Actualizar. Abajo muestra la dirección para las otras PC de la red.

**Actualizar:** abre el `InstalarAsistente.exe` nuevo (actualiza sin tocar los datos), o pulsa «Actualizar» en el panel y elige ese .exe. Si la PC tiene acceso a GitHub (un token guardado o git con sesión iniciada), «Actualizar» lo baja solo de la rama `update`. Antes de cambiar nada hace un respaldo de la base. Si la versión nueva no arranca, vuelve sola a la anterior. Nunca toca `data`, `respaldos`, `logs` ni `.env`.

**Publicar una versión nueva** (en esta PC, rama `update`, con todo guardado en git):
```powershell
npm run publicar
```
Compila la web y el panel, arma el paquete (.zip), rehace `instalador\salida\InstalarAsistente.exe` (con el paquete dentro) y sube el paquete a `origin/update`. Con `npm run publicar -- --sin-subir` solo arma el instalador para probar. `main` queda como la versión estable: cuando lo de `update` funcione bien, se une a `main`.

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
- Pensada para la red local. **No la publiques a internet.** Sin usuarios, cualquiera que llegue a la URL puede ver y cambiar datos. Crea usuarios para Jackson y Luis (Ajustes → Inicio de sesión).
- «Grabar desde otra PC» (`/grabar-remoto`) solo funciona con usuarios creados, para el rol comprador y por HTTPS o en la propia PC (ver «Bot del ERP»).
- Las peticiones que cambian datos exigen un encabezado propio de la app, lo que bloquea que otro sitio web las haga desde el navegador.
- Solo se aceptan archivos .xlsx o .xls de hasta 20 MB. Las consultas a la base son parametrizadas.
- `.env` (contraseña de la base) no se comparte ni se sube a git.
- Respaldo manual por consola: `npm run respaldo` (pide la contraseña del usuario asistente).
