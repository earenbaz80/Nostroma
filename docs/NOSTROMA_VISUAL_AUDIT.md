# Auditoría de identidad: Nostroma frente a su base Strata

Fecha: 13 de diciembre de 2026.
Referencia comparada: [`Niko1221/Strata`](https://github.com/Niko1221/Strata), commit
`68d642db54d4e41054f74ff09d9d173dbcaa446d` (12 de diciembre de 2026).
Alcance: app de escritorio, kit de interfaz, página web del servidor, Terminal, sitio, marca y capturas.

Contexto: Nostroma era Strata. Strata es la base anterior; Nostroma es el sucesor. El objetivo no es
parecerse a Strata, sino conservar su función o mejorarla con otro nombre y otra identidad visual.
Este documento no es un dictamen legal.

> **Estado actual, 15 de diciembre de 2026:** la Fase 1 de la web está aplicada. `serve/web` tiene la
> marca N en la cabecera, IBM Plex Mono (400 y 600) en lugar de Outfit, papel ámbar y esquinas a cero.
> La cabecera, el estado vacío y el composer están rediseñados, y la página usa hojas propias:
> `nostroma.css` para chat, Ajustes, Monitor e Images, y `nostroma-monitor.css` para el Monitor suelto.
> Outfit salió de `serve/web/fonts`; su licencia se sustituyó por `OFL-IBMPlexMono.txt`. Desde el
> traslado del mismo día, todas las reglas viven en `nostroma.css` y `app.css` quedó como archivo vacío
> (sección 10). El 15 de diciembre se reescribió `nostroma.css` sin el bloque heredado de `app.css`
> de Strata y se rehízo el marcado de `index.html`; las cifras están en la sección 10. Las mediciones
> y descripciones anteriores de este informe se conservan como registro.
>
> **Estado actual, 16 de diciembre de 2026:** la Fase 2 de la app está aplicada y cerrada. La barra
> lateral, la cabecera única, el Workbench con riel vertical, la conversación con hoja y etiqueta de
> modelo y el composer rectangular viven en `apps/host/src/styles/instrument-shell.css` y
> `apps/host/src/screens/Chat.tsx`. La medición de 1024, 1280 y 1440 px, con el Workbench abierto y
> cerrado, está en la Fase 2 (sección 5): no hay scroll horizontal ni controles ni paneles cortados.
>
> **Estado actual, 17 de diciembre de 2026:** se cerraron los tres hallazgos de la proyección nativa
> del Monitor (fin, caché de conversación y fila Cache) y se verificó el punto Responsive de la Fase 5.
> El detalle está en la sección 5. La auditoría de esa fecha (sección 11) no encontró la marca
> anterior en la interfaz; después se aplicaron los arreglos de la sección 12: iconos móviles,
> capturas de la Terminal, selector SYCL, nombres de animación, sitio con Exo 2 sin Outfit, retiro
> del maestro GT Walsheim y su generador, sonido regenerado y tres capturas de benchmarks con la
> marca anterior eliminadas con sus enlaces. Los controles internos y este informe ya no usan el
> nombre anterior en sus archivos. `LICENSE` ya nombra a earenbaz80 y a los contribuyentes de
> Nostroma, y no a Niko1221. Quedan la atribución de avisos de terceros, los registros históricos y
> el código funcional compartido. La prueba del selector SYCL con el
> servidor real y el motor simulado, y la reproducción sin cambios de los 33 iconos y las 7 capturas,
> quedaron registradas en la sección 12.

## 1. Resumen

Strata no es un competidor separado ni un parecido casual: es la base anterior de Nostroma. Por eso
comparte el mismo esqueleto de aplicación, el mismo kit de componentes y buena parte del CSS. La
tarea es conservar o mejorar la función y separar el nombre y la identidad visual.

La app de escritorio actual, sin embargo, ya tiene una identidad visible distinta: papel ámbar, esquinas
rectas, IBM Plex Mono, VT323, textura CRT y la marca N. En una captura normal no se confunde con la
captura blanca, verde y redondeada de Strata.

La coincidencia que queda es sobre todo estructural:

- la misma cáscara de tres columnas, barra lateral, cabecera y panel Workbench;
- el mismo kit de tarjetas, pestañas, píldoras, tablas, formularios, composer y toasts;
- la misma página web del servidor, que es la superficie más parecida a Strata;
- el mismo vocabulario de iconos y los nombres de clase `st-`;
- la misma retícula de 268 px de barra lateral, 64 px de cabecera y 1160 px de contenido.

**Recomendación:** no hacer un rediseño completo. Hacer una pasada de diferenciación por prioridades.
Primero la página web del servidor, después la estructura de la app de escritorio y al final los iconos,
los nombres de clase y los materiales de documentación. La dirección actual es la correcta: la app ya
lleva la identidad propia. El problema no es el color ámbar, sino la estructura compartida que queda
debajo y que todavía aparece en la web del servidor.

## 2. Método y límites

Comparé el código y las capturas de Strata con estos archivos de Nostroma:

- `apps/host/src/styles/kit/tokens.css` y `components.css`;
- `apps/host/src/styles/app.css`, `liquid.css` y `nostroma-crt.css`;
- `serve/web/tokens.css`, `components.css`, `nostroma.css` (hoy con las reglas de `app.css`), `app.css` e `index.html`;
- `apps/host/public/icons/sprite.svg` y las marcas;
- capturas de `docs/media` y `mockups`;
- la app web viva en `http://127.0.0.1:8080/`, en tema claro y oscuro.

Para comparar CSS cambié solo el prefijo de tokens (`--st-` por `--ns-`) y el nombre de marca
(`Strata` por `Nostroma`). Después conté las líneas que quedaban iguales. Es una medida de estructura,
no de píxeles ni una prueba de copia.

Límites:

- No abrí la app de escritorio en vivo. Usé las capturas versionadas y el CSS.
- No comparé todas las pantallas de Strata en vivo; usé su captura y su código.
- No hice una auditoría legal ni una auditoría completa de accesibilidad. El objetivo es la identidad
del sucesor, no un litigio.
- La Terminal es una interfaz de texto. Revisé sus colores, pero no la comparé pantalla por pantalla.
- Las capturas de la app y de Strata muestran tareas distintas; no son una comparación pixel a pixel.

## 3. Qué se parece

| Superficie | Coincidencia | Evidencia | Nivel |
| --- | --- | --- | --- |
| Cáscara de la app | Tres columnas; barra lateral, cabecera, chat y Workbench a la derecha | `--ns-nav-w:268px`, `--ns-header-h:64px` y `--ns-content-max:1160px` son idénticos a `--st-nav-w`, `--st-header-h` y `--st-content-max` | Alta |
| Kit de componentes | Tarjetas, pestañas, píldoras, tablas, drawers, toasts, composer y mensajes | 119 de 128 líneas del `components.css` remoto quedan iguales después de normalizar: 93 % | Alta |
| CSS de la app | Misma estructura de sidebar, chat, Workbench, barra y estados | 5.238 de 7.828 líneas remotas quedan iguales: 66,9 %; la proporción de secuencia es 73,7 % | Alta |
| Tokens | Colores, escala de espacio, radios, tipografía base y sombras | 83 de 90 líneas remotas quedan iguales: 92,2 % | Alta |
| Web del servidor | Cabecera con marca, pestañas Chat/Monitor/About, estado, botón Unload, estado vacío y composer | `serve/web` conserva el 88 % del `index.html`, el 90 % del `app.css` y el 93 % del `components.css` remotos. Hoy esas reglas viven en `nostroma.css`; ver la sección 10 | Muy alta |
| Tipografía web | En la auditoría: Outfit en Nostroma y en Strata. Ahora: IBM Plex Mono en Nostroma | `serve/web/tokens.css` cargaba Outfit; desde P0 carga IBM Plex Mono 400/600. Outfit salió de `serve/web/fonts` | Resuelta |
| Iconos | Mismos nombres y misma familia visual | 56 de los 58 nombres remotos existen; solo 1 dibujo tiene el mismo `path`. Nostroma tiene 61 iconos (hoy: 62 iconos y 0 dibujos idénticos; sección 10) | Media |
| Movimiento | Duraciones, entradas, salida y elevación de controles | La capa `liquid.css` y los tokens de movimiento vienen del mismo sistema | Media |
| Nombres visibles | Tasks, Workspaces, Skills, Monitor, Models, Settings, Workbench, Subagents | Misma jerarquía y mismo orden en la barra lateral y la cabecera | Media |
| Código | Prefijo `st-` en clases y componentes | 110 clases únicas y 1.275 usos en contextos de clase en `apps/host/src` y `serve/web` (hoy: 105 y 1.525; sección 10) | Media |

### 3.1 La página web del servidor es el caso más claro

En la auditoría, la página que sirve `serve/web` se veía como el kit de Strata con acento ámbar. Esa
era la descripción de aquel día:

- usaba Outfit, no IBM Plex Mono;
- tenía la misma cabecera con el nombre como texto, las mismas pestañas, el mismo estado y el mismo
  botón Unload;
- tenía el mismo estado vacío centrado y el mismo compositor;
- usaba esquinas rectas y ámbar, pero conservaba la estructura y la tipografía del kit.

La abrí en `http://127.0.0.1:8080/` en claro y en oscuro. En claro es una página blanca, negra y ámbar,
con Outfit y esquinas rectas. Strata es blanca, negra y verde, con Outfit y esquinas redondeadas. La
diferencia de color es visible; la diferencia de estructura y de tipografía no.

**Estado actual:** esta descripción corresponde a la auditoría. Hoy `serve/web` usa IBM Plex Mono
400/600, papel ámbar y esquinas a cero; Outfit y su licencia ya no están en el paquete. La cabecera
lleva la marca N, las pestañas con subrayado y el estado a la derecha. El estado vacío y el composer
tienen composición propia, y las etiquetas en mono están a 11 px con contraste medido. El Monitor usa
su hoja aparte (`nostroma-monitor.css`) y la vista Images tiene su sección en `nostroma.css`. La
comparación de líneas se repitió el 15 de diciembre de 2026; los números están en la sección 10.

### 3.2 La app de escritorio se parece, pero ya no se confunde

La app actual usa la capa `nostroma-crt.css`:

- papel ámbar y fósforo ámbar en oscuro;
- IBM Plex Mono para la interfaz y VT323 para la marca y Workbench;
- cero radios, textura de líneas y viñeta;
- marca N y mapa del mundo;
- Workbench y Nono con un lenguaje propio.

La captura de Strata es blanca, verde, con GT Walsheim, tarjetas redondeadas y una marca de tres barras.
La app de Nostroma no es un calco visual de esa captura. Lo que comparte es la retícula y el repertorio
de componentes.

### 3.3 La marca y el sitio ya están separados

- La marca N de Nostroma es propia. La de Strata son tres barras horizontales.
- El sitio de Nostroma usa papel, ámbar, tipografía monoespaciada, diagramas de instrumento y la marca N.
- No encontré texto visible "Strata" en la app, el sitio o las capturas. Solo aparece en el control de
  nombres retirados y en un comentario interno sobre el antiguo panel compartido.
- `.github/scripts/check-retired-names.sh` impide que vuelvan el prefijo retirado y el antiguo nombre de dos palabras al texto versionado.

## 4. Qué no es un problema

Estos elementos son funcionales o son parte de la identidad actual. No conviene cambiarlos solo para
parecer distintos:

- la barra lateral con Tasks y Workspaces;
- el panel Workbench a la derecha;
- la fila de estado del modelo;
- el composer con adjuntos, Skills y envío;
- las pestañas de Monitor, Models y Settings;
- los colores semánticos de éxito, aviso y error;
- la retícula de 4 puntos y la escala tipográfica.

La familiaridad ayuda a usar la app. El objetivo es que Nostroma tenga una firma propia, no que cambie
cada control.

## 5. Plan de rediseño y mejoras

### Decisión

No hace falta un rediseño completo. La app ya tiene una identidad fuerte. Hace falta una **pasada de
diferenciación** en tres capas: la web del servidor, la estructura de la app y el sistema de componentes.

El objetivo es el que ya definiste: la misma función o mejor, un nombre distinto y una mirada distinta.
No se trata de imitar a Strata ni de borrar la historia. Se trata de que Nostroma sea reconocible por sí
mismo. Este plan cubre la parte visual y técnica.

### Dirección recomendada: instrumento de papel

Mantener el papel ámbar, el fósforo, la tipografía monoespaciada y las esquinas rectas. Cambiar la
estructura para que no sea una cáscara de tres columnas genérica:

- barra lateral más estrecha, con índice numerado y una sola acción principal;
- cabecera reducida a migas de pan y estado;
- Workbench como pestaña lateral o bandeja inferior, no como un tercer panel fijo;
- conversación con texto y reglas, no con tarjetas de burbuja;
- métricas como libro de cuentas, no como tarjetas de tres columnas.

Es una evolución, no un cambio de producto. Conserva lo que ya funciona.

### Fase 0: preparar, 1 o 2 días

1. Congelar capturas de las pantallas principales en claro y oscuro.
2. Añadir una prueba visual de regresión para la app y la web.
3. Elegir la dirección y aprobar el alcance.
4. Guardar la referencia de Strata y este informe como material interno.

### Fase 1: web del servidor, 2 o 3 días

Es la prioridad más alta porque es la superficie más parecida.

1. Sustituir el texto "Nostroma" de la cabecera por la marca N y el lockup.
2. Cargar IBM Plex Mono y VT323 en `serve/web`, no Outfit. Si se retira Outfit, borrar sus archivos y
   su licencia del paquete web.
3. Aplicar el papel ámbar y el fósforo ámbar de `nostroma-crt.css`; mantener las esquinas a cero.
4. Cambiar la cabecera: marca a la izquierda, pestañas con subrayado y estado a la derecha. Evitar la
   píldora de estado y el botón Unload con la forma del kit.
5. Dar al estado vacío una composición propia: marca, una frase corta y una acción. No usar el mismo
   titular centrado genérico.
6. Rediseñar el composer como campo de papel con barra inferior; conservar adjuntos, dictado, ajustes y
   envío.
7. Probar 360, 768 y 1280 px, claro y oscuro, y teclado.

**Estado:** los siete pasos están aplicados. La cabecera, el estado vacío y el composer se
rediseñaron. La página tiene dos hojas propias: `serve/web/nostroma.css`, compartida por chat,
Ajustes, Monitor e Images, y `serve/web/nostroma-monitor.css`, para la página suelta del Monitor. Se
midió a 320, 360, 390, 420, 640, 768 y 1280 px, en claro y oscuro y con teclado, sin scroll horizontal
ni controles cortados. El 15 de diciembre se cerró el ancho de 360 px con 10 capturas (cinco vistas en
claro y oscuro) y dos recorridos de teclado: 15 controles en la página, 15 en el panel, 10 anillos por
recorrido, 0 fallas y 0 elementos fuera de la ventana.

Criterio de aceptación: una captura de la web debe reconocerse como Nostroma sin leer el nombre.

### Fase 2: cáscara y conversación, 1 o 2 semanas

1. Reducir la barra lateral a 232–248 px. Numerar las secciones. Dejar una sola acción "Nueva nota" o
   "Nueva conversación", no una píldora grande.
2. Quitar la cabecera duplicada. El título de la conversación puede vivir en la barra lateral o en una
   línea fina sobre el texto.
3. Convertir Workbench en una pestaña vertical a la derecha o en una bandeja inferior. Si sigue a la
   derecha, darle un lomo y un encabezado propios, no el mismo tratamiento de panel.
4. Cambiar los mensajes: el asistente como texto sobre papel con una regla fina y una etiqueta de modelo;
   el usuario como una hoja con borde, sin burbuja redondeada.
5. Cambiar el composer: campo rectangular, barra de acciones separada por una línea, botón de envío
   cuadrado. Mantener las teclas y el comportamiento actuales.
6. Revisar el ancho de lectura y el espacio del Workbench a 1024, 1280 y 1440 px.

**Estado, 16 de diciembre de 2026:** los seis pasos están aplicados. La barra lateral mide 248 px
(`--ns-nav-w`) y numera sus secciones; la conversación usa una sola cabecera con pestañas; el
Workbench queda a la derecha con riel vertical de pestañas y un encabezado de 36 px; los mensajes
son hojas para el usuario y texto con regla y etiqueta de modelo para el asistente; el composer es
rectangular con barra de acciones separada. El paso 6 se midió el 16 de diciembre en Chromium sin
cabeza con Playwright, ventana de 800 px de alto, tema oscuro, chat de seis mensajes y zoom de
interfaz al 90 %, en los seis estados (1024, 1280 y 1440 px, Workbench cerrado y abierto):

- **Sin scroll horizontal.** `documentElement.scrollWidth` es igual a `clientWidth` en los seis
  estados, y el contenedor del chat también tiene `scrollWidth` igual a `clientWidth` (879 px
  cerrado y 519 px abierto a 1024; 1163 y 803 a 1280; 1341 y 967 a 1440, en px CSS).
- **Sin contenido fuera de la ventana.** 0 elementos fuera de la ventana, 0 controles fuera de la
  ventana y 0 controles fuera del Workbench en los seis estados. El Workbench termina en el borde
  derecho en los tres anchos y no tiene desborde horizontal interno (`scrollWidth` = `clientWidth`
  en su caja y en su cuerpo). Sus cinco pestañas verticales (Live, Terminal, Browser, Files, Run)
  caben completas (47/47 px cada una).
- **Lectura y espacio.** La prosa del asistente mantiene un ancho máximo de 436,8 px en todos los
  anchos. El ancho interior del chat es 791 px cerrado y 467 px abierto a 1024; 828 y 723 a 1280;
  828 y 828 a 1440. Las etiquetas de modelo miden 200/200 px (sin corte) y los mensajes caben dentro
  del chat en los seis estados.
- **Elipsis.** Las únicas elipsis son rótulos con `data-overflow-x`, que se desplazan al pasar el
  ratón o al recibir foco: el título largo de la sesión en la barra lateral, el selector de modelo
  del composer y la etiqueta «No page yet» del Workbench (58/75 px a 1024 y 1280, 73/75 px a 1440).
  No hay controles ni paneles cortados.
- **Capturas y consola.** Se revisaron las seis capturas (1024, 1280 y 1440 px, Workbench cerrado y
  abierto) y la consola no dio errores.

### Fase 3: pantallas de datos, 2 semanas

1. Models: lista o tabla con columnas de tamaño, memoria y ajuste; no una cuadrícula de tarjetas.
2. Monitor: panel de instrumento con etiquetas verticales, cifras monoespaciadas y gráficas de línea.
   Evitar las tarjetas de métricas y los cuadros de colores.
3. Settings: página completa con índice a la izquierda y secciones numeradas; evitar el modal genérico.
4. Onboarding: una guía de campo por pasos, con una sola acción principal y el mapa como fondo.
5. Skills y Workbench: mantener la función, cambiar la jerarquía y el borde.

**Estado, 16 de diciembre de 2026:** el paso 1 está aplicado. Models muestra las versiones de la familia elegida en una tabla (`VersionTable`) con columnas Version, Size, Memory y Fit en lugar de tarjetas. Las versiones recomendadas y descargadas van primero, More versions abre el resto, la fila seleccionada queda marcada y Use your own GGUF… sigue debajo. AppGuide y sus ocho traducciones describen la tabla. Se midió con un catálogo simulado en Chromium sin cabeza (Playwright), tema oscuro y zoom de interfaz al 90 %, a 1024, 1280 y 1440 px: sin scroll horizontal, 0 celdas con texto desbordado y la selección cambia al pulsar una fila; More versions abrió las 10 filas del catálogo de prueba.

**Estado, 16 de diciembre de 2026:** el paso 2 está aplicado. Monitor deja las tarjetas y muestra secciones planas sobre el papel, separadas por reglas, con una etiqueta vertical numerada en el margen izquierdo (`01 · Now`, `02 · Speed`, `03 · System health`, `04 · Recent requests`), cifras monoespaciadas con dígitos tabulares, barras de salud de extremos rectos y tres gráficas de línea sin relleno (velocidad, carga de la GPU y temperatura de la GPU). La fuente de las cifras es una etiqueta mono con un cuadrado, sin píldora de color. AppGuide y sus ocho traducciones mencionan las etiquetas verticales y las dos gráficas de línea. Se midió con datos simulados en Chromium sin cabeza (Playwright), tema oscuro, a 1024, 1280 y 1440 px: sin scroll horizontal ni del documento ni del cuerpo, 4 etiquetas verticales visibles, paneles sin fondo ni recorte, 0 gráficas con relleno y 2/1/1 líneas en las gráficas de velocidad, carga y temperatura. La consola no dio errores.

**Monitor contra un motor real, 16 de diciembre de 2026:** se probó el Monitor de `apps/host` contra `nostroma.exe` 0.1.62 con `qwen4-ud-q4_k_xl` en `http://127.0.0.1:8080`, sin reiniciar el motor ni modificar datos. El host de desarrollo (`http://127.0.0.1:8791`) está en modo simulado (`/api/native` con `available:false`), así que la prueba abrió la app a través de un proxy temporal de solo lectura que sirvió los `/metrics?requests=all` reales del motor en `/api/native`, el hardware real de `/api/hardware` y `/api/monitor` sin sensores simulados, vació `/api/chats` y marcó el setup como completo; `/api/events` no envió datos simulados del monitor. Se usó Chromium sin cabeza con Playwright, tema oscuro, zoom de interfaz al 90 %, ventana de 800 px de alto y anchos de 1024, 1280 y 1440 px, esperando a que cargara el hardware real.

- **Diseño:** las cuatro etiquetas verticales siguen visibles (`Now`, `Speed`, `System health`, `Recent requests`); los paneles no tienen fondo (`rgba(0, 0, 0, 0)`), ni borde superior, tienen borde inferior de 1,11 px, radio 0, `clip-path: none` y sin `::before`/`::after`; 0 gráficas con relleno y 2/1/1 líneas en velocidad, carga y temperatura. Se revisaron las capturas de los tres anchos.
- **Ancho e interacción:** `documentElement.scrollWidth` es igual a `clientWidth` a 1024, 1280 y 1440 px, con 0 elementos fuera de la ventana y 0 desbordes horizontales internos. `Show all (104)` mostró las 104 solicitudes sin desbordes y `Show fewer` volvió a 12; el diálogo `Details` (pestañas Model y Conversation cache) cupo sin desbordes. 0 errores de consola, de página o de red.
- **Datos reales:** 104 solicitudes y 60 muestras en `history`; modelo `Qwen4 35B A3B · qwen4-ud-q4_k_xl · 32K`, GPU `NVIDIA GeForce RTX 5060 Ti`, estado Idle, dos fuentes Measured, 28.8 tok/s de salida y 13.5 tok/s de prefill de la última solicitud (85 tokens en 9.8 s), 176 / 32K de contexto, VRAM 15.1–15.3 / 16 GB, 40–41 °C, 0–1 % de carga, 14–26 W y totales «In 104 requests your average output was 62.2 tok/s and prompt reading 223 tok/s, reusing 18k tokens».
- **Hallazgos de la proyección nativa:** el `/metrics` real trae `finish` (`stop`, `disconnect`, `cancel`, `length`) y no `finish_reason`, y `nativeMonitorData` solo marca `error` cuando existe `r.error`, así que todas las solicitudes visibles salen como Done aunque haya canceladas, desconectadas o cortadas por longitud. Tampoco existe `engine.experts`: con `expert_slots: 5390` y `expert_cache_mib: 10735` la fila Cache muestra `5,390 / —` (la barra usa la memoria, 65 % de 16 GB). `engine.conversation_cache` real (parked 1, 42 solicitudes reutilizadas, 18.158 tokens) no se proyecta; la pestaña Conversation cache muestra el texto genérico, «0 of 91 prompt tokens reused» en la última solicitud y «Reused since start 18k tokens». Se deja registrado sin cambiar código.

**Estado, 17 de diciembre de 2026:** se cerraron los tres hallazgos de la proyección nativa del Monitor. `nativeMonitorData` usa `finish` cuando no hay `finish_reason` (y marca error si vale `error`), proyecta `conversation_cache` a `conversationCache` y la fila Cache muestra la memoria (`10.5 GB`) cuando el motor no informa el total de expertos. Se probó de nuevo contra `nostroma.exe` 0.1.62 con `qwen4-ud-q4_k_xl` en `http://127.0.0.1:8080`, con el mismo proxy de solo lectura y Playwright en tema oscuro, zoom al 90 % y 800 px de alto a 1024, 1280 y 1440 px: de las 104 solicitudes, 54 salen Done, 38 Stopped y 12 Max tokens; la fila Cache muestra `10.5 GB` sin desbordes; la pestaña Conversation cache muestra `Parked conversations 1 / 4`, `Their memory (RAM) 0.1 / 6.0 GB`, `Last request 0 of 91 prompt tokens reused`, `Reused since start 18k tokens`, `Parked / restored 1 / 0` y `Last switch Parked 97 tokens`; no hay scroll horizontal ni errores de consola, de página ni de red. La prueba nueva de `tests/native-monitor-projection.test.mjs` cubre los tres casos. Pasaron `npm run typecheck`, `npm run build`, `npm run audit`, `tests/native-monitor-projection.test.mjs` (7 pruebas) y `tests/monitor-dashboard.test.mjs` (19 pruebas).

**Estado, 16 de diciembre de 2026:** el paso 3 está aplicado. Settings dejó de ser un diálogo modal y ahora es una página completa en el área principal, dentro de la cáscara con la barra lateral. La cabecera de la página lleva el título Settings, Reset all settings y el botón para cerrar; Escape también cierra la página salvo que haya un diálogo interno abierto. El índice de la izquierda queda fijo al desplazarse, numera sus once paneles del 01 al 11 con un contador CSS (los rótulos accesibles conservan el nombre de cada pestaña) y la barra lateral marca Settings como destino actual. AppGuide y sus ocho traducciones describen Settings como página completa con índice numerado. Se midió en Chromium sin cabeza (Playwright), tema oscuro, a 1024, 1280 y 1440 px: sin scroll horizontal del documento, del cuerpo ni del área principal; 11 entradas en el índice; 0 diálogos modales; el índice queda a 4 px de la cabecera al desplazar el contenido 500 px; cambiar a Appearance marca la pestaña y el botón Close Settings vuelve a `#/chat`. La prueba `settings-reopen-app-guide.test.mjs` pasa: la guía se reabre tras recargar con las mismas secciones plegadas. Con el Workbench abierto, la página se adapta al ancho de su propia columna y no al de la ventana: si el área de contenido mide 760 px o menos, el índice numerado pasa a filas sobre los paneles; si mide 600 px o menos, los campos apilan rótulo y control; la lista de modelos descargados ocupa toda la fila. Se revisaron los 11 paneles en los seis estados (1024, 1280 y 1440 px, Workbench abierto y cerrado): sin scroll horizontal del documento ni del área principal, sin controles fuera de la vista y sin texto cortado. La tira de fondos de Appearance conserva su carrusel horizontal con flechas.

**Estado, 16 de diciembre de 2026:** el paso 4 está aplicado. El onboarding se lee como una guía de campo sobre el mapa del mundo: el modal usa el mapa como fondo, la hoja es un papel rectangular sin sombras ni esquinas redondeadas y se divide en un índice vertical numerado (`01`–`04`, con estado hecho y paso actual) y la página del paso. Cada paso y la tarjeta del motor tienen una sola acción primaria rellena; Back, Finish later, Skip to the app y los enlaces de carpeta quedan como acciones secundarias. Los pasos 2, 3 y 4 usan tarjetas, tablas y diagramas planos de extremos rectos; la ilustración de descarga y la de ajuste conservan su función sin animaciones ni sombras. En pantallas estrechas el índice pasa a una cuadrícula de dos por dos sobre la página y la tarjeta del motor apila sus acciones. AppGuide no menciona el onboarding, así que no hubo filas que actualizar. Se midió con el fixture de onboarding en Chromium sin cabeza (Playwright), tema oscuro y zoom de interfaz al 90 %, a 1024, 1280 y 1440 px: sin scroll horizontal del documento ni de la hoja; una sola acción primaria visible por paso; los pasos 1, 3 y 4 caben completos en la hoja en los tres anchos y el paso 2 desplaza solo su lista de versiones dentro de la página. A 390 px la hoja cabe con el índice en dos filas; probado en tema claro en el paso 1 y con la tarjeta del motor a 1280 y 390 px. El 16 de diciembre de 2026 se recorrió además contra el host real en `http://127.0.0.1:8791` (perfil real, sin persistir cambios: todas las escrituras se interceptaron en Playwright y se comprobó que `/api/setup`, trabajos nativos, catálogo y resumen quedaran iguales) con hardware real y catálogo del fixture: descarga en curso y preparando, error de almacenamiento, error de descarga, error de ajuste, error del plan, carpeta abierta (desde el paso y desde el error de almacenamiento, también con error de lectura), catálogo vacío con motor desconectado y con catálogo sin familias, tarjeta del motor no disponible, motor sin conexión con el paquete offline abierto y aviso de motor durante la descarga. Se corrigió la apertura de la carpeta (se desplaza hasta el panel y su error queda visible, con una sola acción primaria y filas de índice sin radios), el ajuste en curso (el diagrama queda pegado al estado y se quitan los adornos flotantes), el paquete offline abierto (la tarjeta desplaza como una sola hoja, numeración sin duplicar y nota con borde), el catálogo vacío (nota con borde y una sola acción primaria), el aviso de motor (nota compacta) y los errores (radios rectos también dentro de tarjetas y etapas). Medido a 1024, 1280 y 1440 px (y 390 px en los estados con más controles): sin scroll horizontal del documento ni desbordes, una acción primaria visible por estado, radios en 0 y sin errores de página; los dos 500 simulados de plan y lectura solo dejan la línea de red esperada en consola. Queda pendiente correr las pruebas de navegador del proyecto.

**Estado, 16 de diciembre de 2026:** el paso 5 está aplicado. Skills se lee como una hoja de catálogo: un solo panel de papel con borde y regla superior, la barra de acciones separada por líneas, grupos con encabezado común y numeración CSS (`01`, `02`, ...), filas separadas por reglas finas, iconos planos en caja de 28 px y el panel de memoria con el mismo tratamiento. Las filas se reorganizan en dos columnas cuando el panel embebido mide 520 px o menos, y la barra de acciones pasa a cuadrícula con la búsqueda en su propia fila. Workbench conserva los cinco paneles, eventos y atajos; el riel vertical de 52 px numera sus pestañas (`01`–`05`), el lomo izquierdo marca el borde, las barras de herramientas y de sección son tiras planas con lámpara cuadrada, los controles y deslizadores son rectos y los estados vacíos de Browser y Files se leen como fichas de campo. AppGuide y sus ocho traducciones describen el riel numerado y los grupos numerados de Skills. Se midió en Chromium sin cabeza (Playwright) con host temporal, a 1024, 1280 y 1440 px en tema claro y oscuro, con Workbench cerrado, abierto en cada uno de los cinco paneles y en Skills: 0 scroll horizontal, 0 controles fuera de la vista, 5 pestañas visibles, 0 filas fuera del panel y 0 errores de consola; la ficha vacía de Browser mide 83 px de alto y ya no ocupa todo el panel. A 390 px se comprobaron Skills y el cajón de Workbench en ambos temas. Se actualizó la guía y pasaron `npm run typecheck`, `npm run build`, las pruebas `app-guide-translations.test.mjs`, `skills-search.test.mjs`, `workbench-check-run.test.mjs` y `settings-reopen-app-guide.test.mjs`, y los flujos `skills`, `skillgroups`, `empties`, `addskill`, `filepreview` y `skilluse` con 0 errores de consola. También pasaron los 39 flujos de navegador. La suite completa `npm test` pasa entera: 2.415 pruebas, 2.291 pasan, 124 se omiten, 0 fallan y 0 se cancelan, en 566 s. Antes de cerrarla se arreglaron dos cosas ajenas a estos cambios. El doble de prueba de `lib/router` en `sidebar-delete-chats.test.mjs` ahora devuelve `query`, como hace el router real. Y el bucle de espera de 30 s de los tests que arrancan host se movió a un ayudante compartido, `waitForHostStart` en `tests/helpers/own-host.mjs`: si el host no responde, lo mata y espera su salida antes de lanzar el error, para que no queden hijos vivos colgando la suite. Los nueve tests de host con ese bucle usan el ayudante, y `host-startup-cleanup.test.mjs` cubre el caso de fallo con un host falso que nunca responde.

### Fase 4: sistema y limpieza, 1 semana

1. Convertir `nostroma-crt.css` en la base oficial. Hoy es una capa que se puede quitar; el comentario
   "delete that one import line" deja una puerta abierta al look antiguo. La identidad no debe ser
   opcional.
2. Renombrar `st-` a `ns-` en 105 clases y 1.525 usos. Es un cambio mecánico, no visual. Hacerlo después
   de cerrar el diseño y con pruebas.
3. Separar el kit compartido en una capa `nostroma` propia. No editar el kit sincronizado sin actualizar
   `npm run audit` y `sync:kit`.
4. Sustituir los 62 iconos Anron por un juego propio de trazo de 1,5 px, o al menos redibujar los más
   visibles. Los nombres compartidos y la familia duotone son una huella del sistema anterior.
5. Actualizar `docs/MEDIA_KIT.md`, capturas de `docs/media`, `mockups` y textos de marca. Las capturas
   actuales de la app son ámbar; no hay que blanquearlas.
6. Añadir al CI una comprobación de marca visible y una prueba de captura de la web.

**Estado, 16 de diciembre de 2026:** el paso 1 está aplicado. `nostroma-crt.css` es la base oficial de la app: la cabecera ya no invita a quitar su import y `tests/crt-base.test.mjs` falla si el import desaparece, si la paleta o las esquinas vuelven a las del kit, si una hoja posterior redefine esos tokens o si el archivo se vuelve a describir como una capa opcional. La hoja sigue cargándose después del kit y de `liquid.css` para conservar la apariencia actual (misma paleta ámbar, IBM Plex Mono y VT323, esquinas rectas y textura CRT); las reglas CSS no cambiaron. Pasaron `tests/crt-base.test.mjs`, `tests/palette-contrast.test.mjs`, `tests/theme-eink-paper.test.mjs`, `tests/screen-titles.test.mjs`, `tests/kit-copy.test.mjs` y `tests/french-catalog.test.mjs`, además de `npm run typecheck` y `npm run build`.

**Estado, 16 de diciembre de 2026:** el paso 2 está aplicado. Las 105 clases `st-` del kit y la página web, más `st-iconbtn`, pasaron a `ns-` (106 clases) en hojas de estilo, TSX, HTML, JS, pruebas, guiones y documentos; los nombres de animación (`@keyframes st-*`, sus usos y las reglas que los referencian) no son clases y quedan igual. `serve/web/components.css` sigue idéntica byte a byte a `apps/host/src/styles/kit/components.css`. No hubo cambio visual: se renombraron a la vez las hojas, el marcado y los selectores. Las 40 capturas de `node serve/web/scripts/capture-web.mjs` (360, 390, 768 y 1280 px, claro y oscuro, cinco estados) comparadas píxel a píxel contra el commit anterior dieron 0 diferencias. En la app pasaron los 39 flujos de navegador con 0 errores de consola, 275 pruebas enfocadas de los archivos modificados, 28 pruebas de hojas, tokens, catálogo y guía (`crt-base`, `palette-contrast`, `theme-eink-paper`, `screen-titles`, `kit-copy`, `french-catalog` y `app-guide-translations`) y 10 pruebas de Python de la web, además de `npm run audit` (clean), `npm run typecheck` y `npm run build`. Se actualizaron `apps/host/README.md`, `apps/host/docs/design-system-notes.md` y `apps/host/docs/interaction-guidelines.md`, y se sincronizó la copia ignorada del instalador en `apps/desktop/src-tauri/resources/control/serve/web`; en este documento se conservan las menciones históricas a las clases `st-`.

**Estado, 16 de diciembre de 2026:** el paso 3 está aplicado. El kit compartido pasó a ser la capa propia de Nostroma en `src/styles/nostroma/{tokens,components}.css`; la carpeta `src/styles/kit/` ya no existe y `sync:kit` tampoco. `src/styles/sheets.ts` carga la capa primero, `serve/web/components.css` sigue idéntica byte a byte a `src/styles/nostroma/components.css` y `scripts/audit-ui.mjs` lee la capa nueva, falla si vuelve `src/styles/kit/` e informa `nostroma layer: owned by Nostroma, shared with serve/web`. `tests/kit-copy.test.mjs` comprueba las dos hojas de la capa, la ausencia de la carpeta vieja y la copia web; `tests/crt-base.test.mjs` comprueba que la capa carga primero y que la base carga después. Se actualizaron `apps/host/README.md`, `apps/host/docs/README.md`, `apps/host/docs/design-system-notes.md` y `apps/host/docs/interaction-guidelines.md`, y los comentarios de las hojas y componentes que citaban el kit sincronizado. No cambió ninguna regla CSS ni la página web (`serve/web` no se modificó). Pasaron `npm run audit` (clean), `npm run typecheck`, `npm run build`, 181 pruebas de capa, paletas, temas, títulos, catálogo, guía e iconos, y los flujos `chat`, `light` y `palette` con 0 errores de consola.

**Estado, 16 de diciembre de 2026:** el paso 4 está aplicado en la app y en la web. La app tiene 62 iconos propios de trazo de 1,5 px, sin relleno ni dibujo idéntico a Strata; los 56 nombres compartidos se redibujaron. `serve/web/sprite.svg` ya usa los 33 dibujos nuevos de la app en el mismo orden de ids; `i-edit` está mapeado al dibujo de `pencil` (la app no tiene `edit`) y se quitaron los metadatos C2PA del archivo anterior. Las 40 capturas de `node serve/web/scripts/capture-web.mjs --out .shots/web-icons` (360, 390, 768 y 1280 px, claro y oscuro, cinco estados) pasaron con código 0; se revisaron chat, Monitor, About y el panel de ajustes a 1280 px en claro y oscuro, y los iconos se ven con el trazo nuevo y `currentColor` en ambos temas.

**Estado, 16 de diciembre de 2026:** el paso 5 está aplicado. `docs/MEDIA_KIT.md` tiene la fecha y la versión al día (16 de diciembre de 2026, Nostroma 0.2.17), corrige la disponibilidad de instaladores (Windows y Linux; macOS desde código fuente), documenta las capturas actuales de la app y añade reglas de marca y de captura: la apariencia ámbar y la textura CRT son parte de la interfaz y no se blanquean ni se recolorean. En `docs/media`, `app-chat.png` se recapturó a 1600×1000 con la app actual en primer inicio y sin modelo cargado, y se añadieron `app-chat-dark.png`, `app-models.png`, `app-monitor.png`, `app-settings.png`, `app-skills.png` y `app-workbench.png`; las 23 capturas de `docs/media/shell-prototype` se rehicieron con la app actual a 1024, 1280 y 1440 px en claro y oscuro, con Workbench cerrado, abierto y en Run, además de los recortes del composer. Las figuras y los lockups ya estaban en la identidad actual y no cambiaron. En `mockups`, los 26 PNG se actualizaron con capturas actuales de la app y del sitio: chat con respuesta del host de demostración, Models, Monitor, Settings, Skills, Tools, Workbench, GitHub sin conectar y conectado, guía de la aplicación en español, Monitor en escritorio y móvil, y las secciones del sitio; el prototipo HTML/CSS/JS de `mockups/monitor-redesign` queda como registro histórico. En los textos de marca, `apps/host/docs/design-system-notes.md` pasa a 62 iconos propios de trazo y da por resuelta la falta de glifos de archivo y carpeta; los comentarios de `apps/host/src/styles/nostroma/tokens.css` ya no citan Gainsty, GT Walsheim ni Anron (los valores y las reglas no cambian), y se actualizaron los comentarios de `apps/host/scripts/measure.mjs` y `apps/host/src/styles/annotation-fixes.css`. Se comprobó que `serve/web/components.css` sigue idéntica byte a byte a `apps/host/src/styles/nostroma/components.css`. Pasaron `python tools/release_manifest.py --check` (0.2.17, engine 0.1.62), `python tools/check_links.py` y `--anchors` (133 páginas actuales, todos los enlaces resuelven), `python tools/check --only docs` (8 pruebas), `npm run audit` (clean), `npm run typecheck`, `npm run build` y 25 pruebas de `kit-copy`, `crt-base` y `palette-contrast`. Las capturas se generaron con hosts temporales y Chromium sin cabeza, y se revisaron en hoja de contacto; no se tocó el perfil real ni se hizo push.

**Estado, 16 de diciembre de 2026:** el paso 6 está aplicado. El job `web-probes` de `.github/workflows/check.yml` ahora ejecuta una comprobación de marca visible y una prueba de captura de la web. La marca visible se comprueba en la app con `apps/host/scripts/brand-visible.mjs` (el lockup de la barra lateral en tema claro y oscuro: imagen cargada, caja dentro de la ventana, texto `ostroma`, contraste y píxeles de tinta y acento pintados) y en la web del servidor con `serve/web/scripts/check-brand-visible.mjs` (cabecera de `index.html` y `monitor.html` a 1280 y 390 px, en claro y oscuro: rol, nombre accesible, caja, colores, contraste y píxeles pintados; a 390 px en la página principal se exige la N porque el texto se oculta por diseño). La prueba de captura ejecuta `serve/web/scripts/capture-web.mjs --check`: saca las 40 imágenes de 1280, 768, 390 y 360 px, en claro y oscuro y en los cinco estados, y falla si hay un error de página, si falta una captura o si el PNG no mide el tamaño de la ventana; el job sube la carpeta `web-captures` como artefacto. En local pasaron `brand-visible.mjs` (2/2 temas), `check-brand-visible.mjs` (8/8 casos) y `capture-web.mjs --check` (40 capturas, check ok).

### Fase 5: mejoras continuas

- **Toasts:** la captura de la app muestra tres avisos apilados que cubren la conversación. Mostrar uno
  a la vez, con una cola y un historial; no tapar el composer.
- **Estado duplicado:** el modelo aparece en la barra lateral, la cabecera y el composer. Dejar una sola
  fuente principal y un detalle secundario.
- **Foco:** `annotation-fixes.css` quita el outline y usa una sombra interior. Comprobar el foco de botones,
  enlaces, pestañas y campos con teclado; el anillo debe verse en claro y oscuro.
- **Contraste:** ejecutar `npm run contrast` y `npm run audit`; revisar texto apagado, botones desactivados,
  ámbar sobre papel y los estados de error.
- **Movimiento:** conservar la elevación de teclas y el pulso del LED, pero respetar `prefers-reduced-motion`
  y la opción de la app.
- **Responsive:** probar 1024, 1280 y 1440 px; el Workbench fijo puede dejar el chat demasiado estrecho.
- **Idiomas:** no añadir texto nuevo específico de marca a las nueve traducciones si se puede evitar.
- **Web:** mostrar errores de conexión y de modelo en la propia página, no solo en la consola o en un toast.

**Estado, 16 de diciembre de 2026:** el primer punto de la Fase 5 está aplicado. Los avisos de la app se muestran de uno en uno en una cola: el siguiente espera a que el anterior termine su animación de salida y recibe su propia ventana de lectura. Cada aviso que sale queda en un historial desplegable (`History`) fuera de la región viva, para que no se anuncie dos veces. La tira de avisos dejó de ser fija sobre la esquina inferior derecha y ahora ocupa un espacio propio en el flujo de la página, encima de la conversación, así que no tapa ni la conversación ni el composer. AppGuide y sus ocho traducciones describen el historial. Se actualizó `toast-window.test.mjs` para cubrir la cola, el historial y la región viva.

**Estado, 16 de diciembre de 2026:** el segundo punto de la Fase 5 está aplicado. La cabecera del chat (`ChatToolbar`) ya no muestra el modelo: las tres apariciones reales eran el chip de la barra lateral, la tarjeta de resumen de la parte superior del chat vacío y el selector del composer. El selector del composer queda como fuente principal: nombra el modelo activo (o `No modelo cargado` si no hay ninguno) y sigue siendo el control para cambiarlo. El chip de la barra lateral pasa a ser detalle secundario: muestra el estado del motor (`Ready`, `Generating`, `No model loaded`, etc.), la cuantización o GPU y el chat que trabaja en otra vista, mientras el nombre del modelo queda en el tooltip y en la etiqueta accesible. La tarjeta superior deja de repetir nombre, versión, GPU y tarjetas gráficas: conserva el icono, el estado del motor, el motor que sirve al modelo, la ventana de contexto y el botón `Choose a model` cuando no hay nada cargado. El selector del composer tampoco usa ya la primera familia descargada como si estuviera cargada: sin modelo activo muestra `No model loaded`. AppGuide y sus ocho traducciones describen el nuevo reparto y `start-screen.test.mjs` comprueba que la tarjeta ya no nombra el modelo.

**Estado, 16 de diciembre de 2026:** el tercer punto de la Fase 5 está aplicado. `annotation-fixes.css` ya no quita el `outline` global ni lo reemplaza por una sombra interior de 1 px; tampoco borra el foco de `input`, `textarea`, `[contenteditable]`, `.ns-input` o `.ns-input--bare`, ni pisa `--ns-focus` con `--ns-ink-muted`. El anillo vuelve a ser el de la base: 2 px en `--ns-focus` con 2 px de separación y el resplandor de `nostroma-crt.css`, que en la paleta ámbar es `#0a5563` en claro y `#6fe9ff` en oscuro. Se restauró el anillo en los campos que lo apagaban por especificidad: `.ns-input`, `.ns-input--bare`, el `textarea` del composer, el campo de carpeta del onboarding y los campos del Workbench (código, terminal y dirección); también se quitó la sombra interior de `.rz > summary`. En Chromium a 1280×860, con teclado y en claro y oscuro, se midieron 19 controles (botones, enlaces, pestañas de Ajustes, Workbench y segmentadas, y campos del composer, guía, paleta de comandos y búsqueda de tareas): todos muestran el anillo, con contraste de 6,93:1 en claro y 14,07:1 en oscuro contra la superficie contigua, y 0 errores de consola. Pasaron `npm run typecheck`, `npm run build`, `npm run audit`, 70 pruebas enfocadas y la comparación byte a byte de `components.css`; no se tocó `serve/web` ni se hizo push.

**Estado, 16 de diciembre de 2026:** el cuarto punto de la Fase 5 está aplicado. `npm run contrast` pasa con código 0 (169 pares WCAG AA en la corrida final) y `npm run audit` sale limpio.

**Estado, 16 de diciembre de 2026:** el cuarto punto de la Fase 5 queda cubierto por `scripts/contrast.mjs`, sin hoja temporal. El script monta ahora una hoja de estados sobre la app con las clases reales y mide, en claro y oscuro, 37 pares nuevos: texto apagado en papel, tarjeta y `--ns-surface-2`, placeholders, ámbar como texto y como relleno sobre papel y tarjeta, botones desactivados (`.ns-btn`, Workbench, selector y menú), avisos y campos de error, y texto del terminal, la consola y los bloques de código. Las filas entran en la lista de obligatorias del tema claro y oscuro y el piso de la corrida subió a 235 pares; la composición de opacidad de grupo también hace fallar un botón desactivado si vuelve a bajar su opacidad. Pasó la corrida contra un host temporal con el paso 1 del setup descartado y sin modelo: 235/235 pares, 0 fallos y 0 errores de consola. No cambió ningún control ni texto de la guía; no se tocó `serve/web` ni se hizo push. Se midieron en Chromium a 1280×900, con host temporal y modelo simulado, en claro y oscuro, las rutas de chat, Models, Monitor, Settings (los 11 paneles), Skills y Tasks, las cinco pestañas del Workbench y una hoja de prueba con texto apagado, botones desactivados, ámbar sobre papel y errores; 0 fallos de contraste en el recorrido y 0 errores de consola. El texto apagado (`--ns-ink-muted`) mide 6,04:1 sobre el papel y 6,69:1 sobre una tarjeta en claro, y 7,28:1/6,90:1 en oscuro; los campos de búsqueda, dirección y terminal usan ese token al 100 % (6,04–6,69:1 en claro y 6,90–7,28:1 en oscuro). El ámbar (`--ns-accent`) mide 5,12:1 sobre el papel, 5,67:1 sobre una tarjeta y 4,76:1 sobre `--ns-surface-2` como color no textual, y `--ns-accent-text` mide 6,51:1, 7,22:1 y 6,05:1 como texto; en oscuro todos superan 9,6:1. Los botones desactivados dejaron de bajar su opacidad: `.ns-btn:disabled` pasa de 2,75:1 en claro y 3,36:1 en oscuro a 5,61:1 y 6,47:1 con tinta apagada sobre `--ns-surface-2`, y los controles desactivados del Workbench, selectores, menús, compositor, tarjetas y guía usan el mismo criterio (5,5–7,3:1). Los estados de error se revisaron en avisos, campos inválidos, Monitor, Workbench, onboarding y toasts: el peor par en la hoja de prueba es 6,69:1 en claro y 6,90:1 en oscuro; `.inline-error` ahora usa `--ns-danger-text` (8,6:1/9,33:1). También se corrigió el terminal y la consola sobre `--ns-code-bg`, que en claro usaban tinta de papel (1,9–2,6:1): nuevos tokens `--ns-code-muted`, `--ns-code-dim`, `--ns-code-accent`, `--ns-code-warn` y `--ns-code-danger` dan 5,27–15,61:1 en claro y 5,69–16,87:1 en oscuro en sus líneas. No se cambió ningún control ni texto de la guía; no se tocó `serve/web` ni se hizo push.

**Estado, 16 de diciembre de 2026:** el quinto punto de la Fase 5 está aplicado. La opción `Reduced` de la app (`data-motion='reduced'`) tiene ahora la misma paridad que `@media (prefers-reduced-motion: reduce)`: `app.css` pone `--ns-dur: 1ms` y `animation-iteration-count: 1 !important` en el bloque global, detiene las animaciones que faltaban (transcripción, Time-skip, ajuste, plan, actividad, dropzone, tema, etc.), anula las transiciones de movimiento y el escalado de pulsación, y deja el subtítulo con la variante de fundido `st-subtitle-fade`; `liquid.css`, `start.css`, `boot.css`, `onboarding.css`, `app-tour.css` y `annotation-fixes.css` tienen su equivalente para el interruptor de la app. La elevación de teclas y el pulso del LED se conservan: la tecla sube `translate: 0 -2px` con `--ns-key-dur: 1ms` y el LED mantiene `animation-iteration-count: infinite !important` con 4.6 s en reducido; se corrigió el comentario de cabecera de `nostroma-crt.css` que decía lo contrario. En el código, `reducedMotion()` en `src/lib/responsive.ts` responde al sistema o a la opción de la app, y lo usan `ChatMedia`, `Num`, `OnboardingArt`, `TaskTree` y `text-scroll`; `ChatToolbar` y `NativeModels` usan `scrollBehavior()`, y el borrado de tareas en `TaskTree` no espera la animación cuando hay movimiento reducido. Se añadió `tests/motion-preferences.test.mjs` (3 pruebas) para fijar el helper y las puertas CSS/TS. En Chromium a 1280×900, contra un host temporal con el setup descartado, se midieron cinco combinaciones (sistema normal/reducido × opción System/Full/Reduced, más sistema reducido con Full): LED a 2.6 s en normal y 4.6 s infinito en reducido; tecla a `0 -2px` en hover y `0 1px` activa con transición de 1 ms; bucles genéricos a una pasada; animaciones específicas apagadas; subtítulo en fundido; barra de onboarding al 100 %; mando de interruptor sin escala y transiciones a 0 s; 0 errores de página en las cinco corridas. Pasaron `npm run typecheck`, `npm run build`, `npm run audit`, 223 pruebas enfocadas (220 de los archivos existentes más las 3 nuevas), la sonda de movimiento y la comparación byte a byte de `components.css`; no cambió ningún texto visible ni de AppGuide, no se tocó `serve/web` ni se hizo push.

**Estado, 16 de diciembre de 2026:** los controles desactivados que ya usaban tinta apagada de base tienen ahora una señal visual propia. Los botones desactivados (`Cancel` y variantes), los enlaces e iconos del Workbench (`.workbench__link`, `.workbench__icon`, `.workbench__send`), las flechas de pestañas (`.chat-tabs__step`), los chips del composer (`.composer-choice`) y los pasos de tareas (`.ns-tab` y `.task-editor-steps button`) llevan un borde o contorno interior discontinuo en `currentColor` y, donde hacía falta, el fondo plano `--ns-surface-2`; el texto sigue en `--ns-ink-muted` y el tamaño de caja no cambia. La sonda `scripts/contrast.mjs` añade cinco filas de estado (icono y botón de envío del Workbench, flecha de pestañas, chip del composer y paso de tarea), exige en las filas de desactivado un borde o contorno discontinuo y corrige la fila de metadatos apagados para medir la respuesta visible (`.ns-msg--assistant .ns-msg__meta`) en vez de la metadatos del mensaje del usuario que está oculta hasta el hover; el piso subió a 245 pares. La corrida completa en claro y oscuro pasó con 0 fallos (262 parejas medidas, 0 errores de página): las diez filas de controles desactivados dieron 5,61:1 en claro y 6,47:1 en oscuro, todas con borde discontinuo. Se revisaron capturas de los estados en ambos temas. Pasaron `npm run typecheck`, `npm run build`, `npm run audit`, `tests/palette-contrast.test.mjs` (14 pruebas) y la comparación byte a byte de `components.css`; no se cambió ningún texto visible ni de AppGuide, no se tocó `serve/web` ni se hizo push.

**Estado, 16 de diciembre de 2026:** se quitaron las numeraciones decorativas fuera de las secciones del sidebar. El contador `shell-section` queda limitado a las etiquetas de Tasks y Workspaces dentro de `.nav__scroll .ws__head`, de modo que otros `.navgroup__label` de la app no reciben número; se quitaron los números de las etiquetas verticales de Monitor (`01`–`04`), del índice de Settings, de los encabezados de grupo de Skills, de las pestañas del Workbench, de las filas de datos del onboarding y de los atajos de chat del riel lateral (el atajo y su teclado siguen funcionando y aparecen en el tooltip). Se actualizaron las tres frases de AppGuide que mencionaban esas numeraciones y sus ocho traducciones. En Chromium a 1440×950, con host temporal y modelo simulado, se revisaron chat, Settings, Skills, Monitor, el Workbench y una fila de onboarding: en el sidebar solo Tasks y Workspaces muestran contador, el resto de las secciones no tiene `::before` con contenido y no hubo errores de página; también se revisaron capturas. Pasaron `npm run build`, `npm run typecheck`, `npm run audit`, 37 pruebas enfocadas (`app-guide-translations`, `app-guide-fold`, `settings-panels-locales`, `monitor-dashboard`, `workbench-check-run`, `chat-shortcuts`) y la comparación byte a byte de `components.css`; no se tocó `serve/web` ni se hizo push.

**Estado, 16 de diciembre de 2026:** se quitaron también los números del sidebar: Tasks y Workspaces ya no muestran `01` ni `02` delante. Se eliminaron el contador `shell-section` y su pseudo-elemento `::before` de `instrument-shell.css`; las etiquetas conservan su disposición y el resto de la app sigue sin numeraciones decorativas. Pasaron `npm run build`, `npm run typecheck`, `npm run audit`, la comprobación en Chromium de que las etiquetas del sidebar no tienen `::before` con contenido y la comparación byte a byte de `components.css`; no se tocó `serve/web` ni se hizo push.

**Estado, 16 de diciembre de 2026:** se quitó el contador de tareas que necesitan atención junto a Tasks en el sidebar (`.navcount`). El marcado de `TaskTree.tsx` y la regla `.navcount` de `board.css` ya no existen; el tablero conserva sus propios contadores con contexto. En Chromium a 1440×950, con tres tareas fallidas simuladas en `/api/tasks`, el encabezado del sidebar muestra solo `Tasks`, sin insignia, y las tres tareas aparecen en la lista; 0 errores de página. Pasaron `npm run build`, `npm run typecheck`, `npm run audit` y la comparación byte a byte de `components.css`; no se tocó `serve/web` ni se hizo push.

**Estado, 16 de diciembre de 2026:** se quitaron las numeraciones decorativas que quedaban en la app. Las tarjetas de inicio (`Ask something`, `Open a folder`, `Start a mission`) ya no muestran las teclas `1`, `2` y `3` (los atajos siguen funcionando y el test de `start-screen` lo comprueba); Onboarding perdió los capítulos `01 / 04` y los números del riel de pasos, que conserva etiquetas, marca de actual y check de completados; Time-skip quitó el `01`, `02` de sus pasos; el tour de la app quitó el texto visible `Step N of M` y dejó las barras y sus etiquetas accesibles; y el asistente de Cloudflare quitó los números de sus círculos de progreso (conserva check y estado actual). Seguí el resto de la app: no quedan contadores CSS ni índices decorativos; los números que quedan son datos o estados funcionales (contadores del tablero, pasos de un plan, números de línea del código, versiones y medidas). En Chromium a 1440×950 se revisaron las tarjetas de inicio y el onboarding: 0 teclas visibles, 0 capítulos, el riel muestra `Say hello Choose a model Get the files Make it fit` sin dígitos y 0 errores de página; también se revisaron capturas. Pasaron `npm run build`, `npm run typecheck`, `npm run audit` y 15 pruebas enfoqueadas (`start-screen`, `app-guide-translations`, `app-tour-nono`) y `components.css` sigue idéntica byte a byte; no se tocó `serve/web` ni se hizo push.

**Estado, 16 de diciembre de 2026:** se restauró el contador de tareas que necesitan atención junto a Tasks en el sidebar (`.navcount`). Volvieron el marcado de `TaskTree.tsx` y la regla `.navcount` de `board.css`; en Chromium a 1440×950 con tres tareas fallidas simuladas en `/api/tasks`, el encabezado muestra `Tasks` con la insignia `3` y el título `3 need your attention`, con 0 errores de página. Pasaron `npm run build`, `npm run typecheck`, `npm run audit` y la comparación byte a byte de `components.css`; no se tocó `serve/web` ni se hizo push.

**Estado, 16 de diciembre de 2026:** se quitó el anillo de foco del `textarea` del composer, como excepción pedida a la restauración general de anillos. La regla de `app.css` ya no dibuja el contorno de 2 px ni el resplandor de 12 px alrededor del campo al escribir (`outline: none; box-shadow: none`); el foco sigue visible porque el plato exterior del composer cambia a `--ns-accent` con `:focus-within`. Se verificó en Chromium que al enfocar y escribir en el `textarea` su `outline` computado es `none`, su `box-shadow` es `none` y el plato pasa de `rgb(215, 195, 155)` a `rgb(143, 82, 0)`; el resto de los controles mantiene su anillo. Pasaron `npm run build`, `npm run typecheck`, `npm run audit` y la comparación byte a byte de `components.css`; no se tocó `serve/web` ni se hizo push.

**Estado, 16 de diciembre de 2026:** se cambió el icono del esfuerzo de razonamiento en el composer y del bloque de razonamiento de los mensajes. Se añadió el símbolo `i-reasoning` al sprite (`apps/host/public/icons/sprite.svg`), una bombilla en el mismo trazo de 1,5 px y 24 de grilla, y se usa en `ComposerControls.tsx` y `ReasoningBlock.tsx` en lugar de `thinking`; el resto de los usos de `thinking` no cambió. Se revisó en Chromium a 1440×950: el botón del esfuerzo muestra la bombilla junto a `Medium` (0 errores de página), un mensaje de prueba muestra la bombilla junto a `Thought for 4s`, y una hoja de muestra del icono a 14, 16, 24 y 32 px se ve nítida. Pasaron `npm run build`, `npm run typecheck`, `npm run audit`, `node --test tests/icon-square.test.mjs` y la comparación byte a byte de `components.css`; no se tocó `serve/web` ni se hizo push.

**Estado, 16 de diciembre de 2026:** en Ajustes → About quedaba el nombre repetido en tres títulos (el lockup `NOSTROMA`, la línea `Nostroma 0.2.17` y la fila `Nostroma 0.2.17` de Update). Queda solo el lockup como identidad: se quitó la línea `AboutVersions` y su regla CSS, y la fila de la app en Update pasa a llamarse `Version` (clave ya traducida) en lugar de `Nostroma`; los diálogos y la lógica de actualización siguen usando `Nostroma` como nombre interno. Se ajustó la aserción de `qa1-storage` para comprobar que la fila usa la versión de la app. Se verificó en Chromium a 1440×950 que About muestra el lockup y las filas `Version` y `Engine`, con 0 errores de página. Pasaron `npm run build`, `npm run typecheck`, `npm run audit`, `node --test tests/qa1-storage.test.mjs` y la comparación byte a byte de `components.css`; no se tocó `serve/web` ni se hizo push.

**Estado, 16 de diciembre de 2026:** el selector de modo del composer y su menú ahora llevan icono. El botón muestra el icono del modo activo y cada fila del menú lleva el suyo: Build (`tool`, llave), Plan (`file`, hoja), Mission (`clock`, reloj) y Bypass permissions (`bolt`, rayo), todos del sprite existente. Se verificó en Chromium a 1440×950: Build muestra la llave, Plan la hoja tras elegirlo, y el menú abierto lista los cuatro modos con su icono, sin errores de página. Pasaron `npm run build`, `npm run typecheck`, `npm run audit` y la comparación byte a byte de `components.css`; no se tocó `serve/web` ni se hizo push.

**Estado, 16 de diciembre de 2026:** About muestra bajo el lockup la línea `Created by Edel Arencibia Báez on November 18, 2026`, con la fecha formateada según el idioma (`Created by {0} on {1}`, clave `fxcreator1` en los nueve catálogos `fix-*.json`) y la fila About de la guía actualizada en los nueve idiomas. La fecha es la del primer commit del proyecto (18 de noviembre de 2026) y el nombre sale de la configuración de git/email del autor. Se verificó en Chromium a 1440×950 que About muestra el lockup y la línea de creador y fecha, con 0 errores de página. Pasaron `npm run build`, `npm run typecheck`, `npm run audit`, `app-guide-translations`, `locale-gaps` y `english-catalog-duplicates` (15 pruebas) y la comparación byte a byte de `components.css`; no se tocó `serve/web` ni se hizo push.

**Estado, 16 de diciembre de 2026:** el menú del selector de modelo del composer ahora ofrece `Unload model` (eject) cuando hay un modelo local cargado, tanto en el selector nativo como en el de la biblioteca heredada. Se añadió el icono `i-eject` al sprite (triángulo sobre una barra, mismo trazo de 1,5 px), se actualizó la fila `Model picker` de la guía en los nueve idiomas y se añadió estado de error y pendiente en el menú. Se verificó en Chromium a 1440×950 con `/api/native` y `/api/models` simulados: con un modelo cargado el menú muestra `Unload model` con `#i-eject`; al pulsarlo se envía un POST de descarga, el selector pasa a `No model loaded` y no hay errores de página. Pasaron `npm run build`, `npm run typecheck`, `npm run audit`, `app-guide-translations`, `locale-gaps`, `icon-square` y `native-two-models` (17 pruebas) y la comparación byte a byte de `components.css`; no se tocó `serve/web` ni se hizo push.

**Estado, 16 de diciembre de 2026:** el chequeo de actualización del motor salió de About y ahora vive en Ajustes → Engine, como primera tarjeta antes de la lista de motores instalados. About conserva la versión y el chequeo de actualización de la app. El panel compartido (`SettingsUpdates.tsx`) separa `SettingsUpdates` (app) y `EngineUpdates` (motor), filtra el progreso y los errores de actualización por componente y mantiene el mismo botón `Check for updates` y el diálogo de actualización con modelo cargado. Se actualizaron los textos que remitían a About en los nueve catálogos (`et02`, `et33`, `s9212`, `s9213`), la fila `Engine` y `About` de AppGuide en los nueve idiomas, y las pruebas de ubicación (`engine-tab`, `update-cache`, `engine-update-model`, `engine-version`). Se verificó en Chromium a 1440×950 con el host demo y `/api/updates/check` simulado: Engine muestra la fila `Engine`, `Check for updates` y al pulsar hace un solo GET y pasa a `Check again` con `Update available`; About muestra solo la fila `Version` y ningún motor; 0 errores de página, y se revisó la captura. Pasaron `npm run build`, `npm run typecheck`, `npm run audit` y 97 pruebas enfocadas; `components.css` sigue idéntica byte a byte y no se tocó `serve/web` ni se hizo push.

**Estado, 16 de diciembre de 2026:** la guía de Nono se corrigió en los nueve idiomas. La fila de `Quiet Nono` ya no dice que corta los comentarios: explica que solo lo deja quieto (sin parpadeo, sin mirar alrededor y sin respirar mientras llega una respuesta) y remite a `Silence for an hour`, `Quiet hours` u `Ocultar este consejo` para silenciar los consejos. La fila de `Nono settings` describe el diálogo desplazable y se añadieron filas para `Put Nono back`, `Silence for an hour` (con `Resume Nono`), `Quiet hours` (`Desde`/`Hasta`), `Corner` (`Abajo`/`Arriba`), `Reset Nono`, `Every tip` (`Ocultar este consejo`/`Mostrar este consejo`), `Expressions` (con `Sad`, `Annoyed`, las nueve expresiones y el halo/bombilla) y `Moments` (los ocho momentos). Se añadió una prueba en `settings-nono.test.mjs` que fija esos textos y sus claves en los nueve idiomas. Pasaron `npm run typecheck`, `npm run build`, `npm run audit`, 37 pruebas enfocadas (`app-guide-translations`, `settings-nono`, `app-guide-fold`, `locale-gaps`, `english-catalog-duplicates`) y la comparación byte a byte de `components.css`; no se tocó `serve/web` ni se hizo push.

**Estado, 16 de diciembre de 2026:** el diálogo `Nono settings` usa ahora una hoja más ancha y alta con dos columnas: los controles a la izquierda y la galería de expresiones a la derecha. En una ventana de 1440×950 (escala de interfaz del 90 %) se ven completos al abrirlo los siete controles (`Show Nono`, `Quiet Nono`, `Put Nono back`, `Silence for an hour`, `Quiet hours`, `Corner` y `Reset Nono`) y las diez fichas de expresiones (`Idle` a `Annoyed` y `Has something to say`), sin cortes; la lista `Every tip` y `The moments` siguen abajo. En 1280×800 también se ven los siete controles y las diez expresiones completos; en alturas menores (1280×720 y 390×844) el cuerpo se desplaza con la barra visible y un tirador fijo abajo que marca que hay más contenido. La hoja mide 1188×833 en 1440×950 y no hay desborde horizontal ni errores de página en los cuatro tamaños. La guía no cambió porque ya describía el diálogo desplazable y no se agregaron controles nuevos. Se añadió una prueba en `settings-nono.test.mjs` para las dos columnas y la señal de desplazamiento. Pasaron `npm run typecheck`, `npm run build`, `npm run audit`, las pruebas enfocadas y la comparación byte a byte de `components.css`; no se tocó `serve/web` ni se hizo push.

**Estado, 16 de diciembre de 2026:** la fila `Mode` de AppGuide se corrigió en los nueve idiomas para incluir `Mission` entre `Plan` y `Bypass permissions`, con la misma etiqueta localizada que muestra el selector del chat y el comportamiento del menú: acceso completo sin preguntar y un objetivo que sigue trabajando hasta terminar. Se añadió una prueba en `app-guide-translations.test.mjs` que fija la presencia y el orden de las cuatro opciones en inglés y la etiqueta de Mission en cada idioma. Pasaron las pruebas de traducción de la guía y `npm run typecheck`; no se tocó `serve/web` ni se hizo push.

**Estado, 16 de diciembre de 2026:** el diálogo de confirmación de actualización separa los textos: `Update Nostroma?` conserva el aviso del instalador nativo de la app, y `Update engine?` explica que actualiza solo el motor, que la app Nostroma no cambia y que se conservan los modelos y ajustes. Se añadió la clave `s9902` en los nueve catálogos de idioma y una prueba en `engine-update-model.test.mjs`. Pasaron 44 pruebas enfocadas (`engine-update-model`, `locale-gaps`, `english-catalog-duplicates`, `engine-tab`, `settings-about-updates`, `update-cache`) y `npm run typecheck`; no se tocó `serve/web` ni se hizo push.

**Estado, 16 de diciembre de 2026:** About quedó dividido en dos bloques. El bloque About reúne la identidad y la actualización de la app: lockup, creador y fecha, versión y comprobación de actualización de la app, más una línea que indica que el motor se actualiza en `Settings > Engine`. El bloque Privacy queda aparte con las notas de privacidad. Se quitó el bloque Update separado (`SETTINGS_PANELS` pasa a `['About', 'Privacy']`), se añadió la clave `s9903` en los nueve catálogos, se actualizó la fila `About` de AppGuide en los nueve idiomas y se añadieron pruebas en `privacy-paragraph.test.mjs` y `app-guide-translations.test.mjs`. Pasaron `npm run typecheck` y 55 pruebas enfocadas (`privacy-paragraph`, `app-guide-translations`, `settings-panels-locales`, `locale-gaps`, `english-catalog-duplicates`, `settings-about-updates`, `engine-tab`, `update-cache`, `engine-update-model`). No se abrió la app para revisar el resultado en pantalla; no se tocó `serve/web` ni `components.css`, y no se hizo push.

**Estado, 16 de diciembre de 2026:** `PrivacyNotes` quedó dividida en tres bloques cortos con título y un párrafo cada uno: qué se queda en este equipo, qué sale solo si eliges una API o un túnel, y qué guardan los registros y las herramientas. En pantalla ancha los bloques van en tres columnas con borde y, por debajo de 900 px, en una columna. Se añadieron las claves `s9904` a `s9909` en los nueve catálogos, se actualizó la fila `About` de AppGuide en los nueve idiomas y se reescribieron las pruebas de `privacy-paragraph.test.mjs` para los tres bloques y sus traducciones. Pasaron `npm run typecheck` y 26 pruebas enfocadas (`privacy-paragraph`, `app-guide-translations`, `settings-panels-locales`, `locale-gaps`, `english-catalog-duplicates`, `settings-about-updates`). No se abrió la app para revisar el resultado en pantalla; no se tocó `serve/web` ni `components.css`, y no se hizo push.

**Estado, 16 de diciembre de 2026:** el diálogo `Nono settings` ahora muestra una barra de desplazamiento ancha (12 px), con pista y pulgar en color de tinta, y un tirador fijo más grande abajo (36×4 px) para indicar que hay más contenido. La altura de la hoja se ajusta al espacio real de la capa del diálogo (`calc(100dvh - 48px)` en escritorio y `calc(100dvh - 24px)` en pantallas de hasta 767 px), en lugar de sobresalir del relleno y recortar el título o las primeras filas. No cambió la guía porque ya describía el diálogo desplazable y no se agregaron controles nuevos. Pasaron `npm run typecheck` y 15 pruebas de `settings-nono.test.mjs`. No se abrió la app para revisar el resultado en pantalla; no se tocó `serve/web` ni `components.css`, y no se hizo push.

**Estado, 16 de diciembre de 2026:** la línea que indica que el motor se actualiza en `Settings > Engine` pasó del bloque de identidad de About al bloque Privacy, debajo de los tres bloques de privacidad y con el estilo `settings-privacy-engine`. Se actualizó la fila `About` de AppGuide en los nueve idiomas para decir que la línea está en el bloque Privacy, y se ajustaron las pruebas de `privacy-paragraph.test.mjs` y `app-guide-translations.test.mjs`. Se revisó en Chromium a 1440×950, 1280×800 y 390×844 en inglés y español: la línea queda dentro de la tarjeta Privacy, con 14 px sobre ella y 8 px de margen inferior, sin cortes ni desbordes; tras esa revisión se amplió el margen inferior de 2 a 8 px. Pasaron `npm run typecheck` y 10 pruebas enfocadas (`privacy-paragraph`, `app-guide-translations`). No se tocó `serve/web` ni `components.css`, y no se hizo push.

**Estado, 16 de diciembre de 2026:** se revisó el diálogo `Nono settings` en la app en ejecución con la barra de desplazamiento visible, a 1440×950, 1280×800, 1280×720 y 390×844 en inglés y español. La barra ahora usa el estilo propio de 12 px con pulgar redondeado y pista visible, sin los botones de flecha del estilo nativo; se quitó el tirador fijo inferior porque se superponía a las filas al final del área visible. En pantallas de hasta 520 px, las filas con botón o selector de horario apilan el texto arriba y el control abajo, para que las etiquetas y ayudas no queden en una columna estrecha ni desborden. Las primeras filas quedan completas al abrir y no hay desborde horizontal en ningún tamaño. Se actualizó la prueba de `settings-nono.test.mjs` para la barra visible, la ausencia del tirador superpuesto y el apilado en pantallas angostas. Pasaron `npm run typecheck` y 15 pruebas de `settings-nono.test.mjs`. No cambió la guía porque no se agregaron controles nuevos; no se tocó `serve/web` ni `components.css`, y no se hizo push.

**Estado, 16 de diciembre de 2026:** se revisó el diálogo `Nono settings` en tema oscuro con la interfaz al 100 % y al 125 %, a 1440×950 y 1280×800, en inglés y español. El ancho y el alto de la hoja ahora se dividen por `--ns-root-zoom`, igual que la hoja del Workbench, para que al 125 % el diálogo no se salga de la ventana ni recorte la cuarta columna de expresiones. También se redujo un poco el espacio vertical entre fichas de expresiones para que las diez entren completas al 100 % en 1280×800 en español. En los cuatro tamaños y escalas el diálogo queda dentro de la ventana, sin desborde horizontal, con la barra de desplazamiento visible y sin textos recortados; los siete controles y las diez expresiones se alcanzan completos al desplazarse. Al 100 % se ven todos al abrir; al 125 % las filas inferiores quedan bajo el pliegue y se llega a ellas con la barra. Se actualizó la prueba de `settings-nono.test.mjs` para el tamaño dividido por el zoom. Pasaron `npm run typecheck` y 15 pruebas de `settings-nono.test.mjs`. No se tocó `serve/web` ni `components.css`, y no se hizo push.

**Estado, 16 de diciembre de 2026:** revisión final del diálogo `Nono settings`: la conversión del zoom quedó en una sola propiedad local (`--nono-zoom`), se quitó la altura repetida del bloque de 860 px y, en pantallas de hasta 520 px, las filas de consejos envuelven el botón debajo del texto para no desbordar al 125 %. Verificado en tema oscuro a 100 % y 125 % en 1440×950 y 1280×800, y a 125 % en 390×844: diálogo dentro de la ventana, barra visible, sin desborde horizontal y todos los controles y expresiones alcanzables completos. Pasaron `npm run typecheck` y 36 pruebas enfocadas. No se tocó `serve/web` ni `components.css`, y no se hizo push.

**Estado, 16 de diciembre de 2026:** el punto Web de la Fase 5 está aplicado. La página principal muestra una franja de error persistente debajo de la cabecera (`#page-error`, `role="alert"`), visible en todas las pestañas, con título y detalle en los nueve idiomas; cubre los fallos de conexión (`health` y `metrics`, incluida la falta de clave), de carga y descarga del modelo, del chat y de las imágenes, y se limpia cuando la operación se recupera. La franja solo reescribe su texto cuando cambia el error, también en los reintentos de `health` cada 2 s. Se agregó `serve/test_web_errors.py` con 8 pruebas (marcado, estilos, llamadas de las rutas y comportamiento en Node de `health`, `poll`, carga y reintento sin cambios). Pasaron `node --check serve/web/app.js`, `python tools/web_i18n.py` y 36 pruebas enfocadas (`serve.test_web_errors`, `test_web_i18n`, `test_web_load_unload`, `test_web_follow`, `test_web_api_key`, `test_web_badges`). Se revisó en Chromium a 1280×800 y 390×844 en tema oscuro: la franja queda bajo la cabecera, sin scroll horizontal, con los errores de carga y de conexión visibles. No se tocó la app ni `components.css`, y no se hizo push.

**Estado, 17 de diciembre de 2026:** el punto Responsive de la Fase 5 queda verificado. En Chromium sin cabeza con Playwright, tema oscuro, zoom de interfaz al 90 % y ventana de 800 px de alto, se midieron Chat, Models, Monitor, Tasks y Settings a 1024, 1280 y 1440 px: sin scroll horizontal del documento (`scrollWidth` = `clientWidth`), 0 elementos visibles sin recorte fuera de la ventana y 0 errores de consola. En Chat, al abrir el Workbench el área principal mide 477, 733 y 880 px (frente a 801, 1.057 y 1.217 px con el Workbench cerrado) y tampoco hay scroll horizontal ni elementos fuera de la ventana. Los únicos desbordes horizontales internos son los previstos: la tira de fondos de Appearance, que es un carrusel con flechas, y el texto de archivo del Workbench. La medición usó el host de `http://127.0.0.1:8791` con `/api/chats` vacío interceptado en Playwright.

## 6. Prioridades

| Prioridad | Trabajo | Coste | Motivo |
| --- | --- | --- | --- |
| P0 | Web del servidor con marca, tipografía y composición propias | Hecha | Es la superficie más parecida a Strata |
| P1 | Cáscara, Workbench y conversación | Hecha | Rompe la retícula compartida sin perder funciones |
| P2 | Models, Monitor, Settings y onboarding | Hecha | Elimina el repertorio de tarjetas del kit |
| P3 | Iconos, clases `st-`, kit y capturas | Hecha | Limpia la huella del sistema anterior |
| P4 | Accesibilidad, toasts, foco y responsive | Continua | Mejora la app y evita que vuelva la apariencia de la etapa Strata |

## 7. Criterios de aceptación

- Una persona ve una captura de la web o de la app y dice "Nostroma", no "Strata".
- La app conserva cada función de Strata o la mejora; no se pierde ninguna capacidad para diferenciarse.
- La marca N aparece en la web, la app, el instalador y las capturas.
- La web y la app comparten tipografía, paleta, geometría y tono.
- La app no vuelve al look blanco, verde y redondeado al quitar una capa.
- Claro y oscuro pasan contraste AA en texto y controles.
- El foco de teclado se ve en todos los controles.
- No hay avisos que tapen la conversación ni el composer.
- 1024, 1280 y 1440 px no tienen scroll horizontal ni contenido cortado.
- Las pruebas de comportamiento y las capturas de regresión pasan.

## 8. Lo que no hay que hacer

- No reutilizar la marca, las capturas ni el aspecto de la etapa Strata. El código funcional se conserva; la identidad se cambia.
- No cambiar el motor, los modelos ni el comportamiento para "diferenciar".
- No convertir la app en una imitación de su etapa Strata.
- No hacer un rediseño completo solo por la similitud estructural.
- No renombrar las clases antes de cerrar el diseño visual.
- No quitar funciones conocidas para conseguir una firma visual.

## 9. Evidencia reproducible

**Los números de esta sección son del 13 de diciembre de 2026.** Son el registro de la auditoría. La
comparación repetida el 15 de diciembre de 2026 está en la sección 10, y sus cifras mandan: 105
clases `st-` con 1.525 usos, 62 iconos en Nostroma y ningún dibujo idéntico. Si las dos secciones no
coinciden, la
que vale es la 10.

- Strata: <https://github.com/Niko1221/Strata>
- Captura de Strata: <https://raw.githubusercontent.com/Niko1221/Strata/main/docs/media/app-chat.png>
- Tokens de Strata: <https://raw.githubusercontent.com/Niko1221/Strata/main/app/host/src/styles/kit/tokens.css>
- Componentes de Strata: <https://raw.githubusercontent.com/Niko1221/Strata/main/app/host/src/styles/kit/components.css>
- Web de Strata: <https://raw.githubusercontent.com/Niko1221/Strata/main/terminal/serve/web/app.css>
- Captura local: `docs/media/app-chat.png` (1600 × 1000).
- Captura de Strata: 3200 × 1910; SHA-256 `ba777d1b064820059a30aee0e833da3755f9a00c69192df547ffa3e264a1e5c9`.
- Captura local: SHA-256 `7eb4104199be3c241504e1620c22ad34950ae6216655e059b51b3717b25ff29d`.
- Iconos: 56 nombres compartidos de 58 remotos; 1 dibujo idéntico; 61 iconos locales.
- `st-`: 110 clases únicas y 1.275 usos en contextos de clase en `apps/host/src` y `serve/web`.

La comparación de líneas se hizo sobre el commit indicado de la base anterior. Si esa base cambia,
hay que repetirla. Nostroma no debe volver a parecerse a ella.

## 10. Comparación actualizada el 15 de diciembre de 2026

Repetí la comparación contra el mismo commit de Strata,
`68d642db54d4e41054f74ff09d9d173dbcaa446d`. **Los números son del 15 de diciembre de 2026** y
corresponden a `main` en `61fdbb66` (mismo árbol que `4dbca67b`). No son los de la auditoría del 13
de diciembre; la última columna del cuadro es la que había entonces.

**Método.** Bajé cada archivo de Strata desde `raw.githubusercontent.com` en ese commit. Les cambié
solo el prefijo de tokens (`--st-` por `--ns-`) y el nombre de marca («Strata» por «Nostroma»).
Después comparé línea por línea, **sin contar las líneas en blanco**. En el CSS también dejé fuera
las líneas que son solo sintaxis: las que tienen únicamente llaves (`{` o `}`) y las que empiezan con
`@media`. «Iguales» recorre cada línea restante de Strata y cuenta si ese texto aparece en el archivo
de Nostroma; «orden» es la proporción de secuencia que da `difflib.SequenceMatcher` sobre las dos
listas de líneas restantes. Es una medida de estructura, no de píxeles.

| Archivo de Strata → Nostroma | Iguales | % | Orden | Auditoría (13 dic) |
| --- | --- | --- | --- | --- |
| `kit/tokens.css` → `apps/host/src/styles/kit/tokens.css` | 66 de 73 | 90,4 % | 79,0 % | 92,2 % |
| `kit/tokens.css` → `serve/web/tokens.css` | 15 de 73 | 20,5 % | 20,5 % | 92,2 % |
| `kit/components.css` → las dos copias del kit | 101 de 112 | 90,2 % | 93,1 % | 93 % |
| `styles/app.css` → `apps/host/src/styles/app.css` | 4.988 de 6.217 | 80,2 % | 73,7 % | 66,9 % / 73,7 % |
| `serve/web/app.css` → `serve/web/app.css` (antes del traslado, `5bc16352`) | 304 de 342 | 88,9 % | 90,6 % | 90 % |
| `serve/web/app.css` → `serve/web/app.css` (después del traslado, `8ddaba84`) | 0 de 342 | 0,0 % | 0,0 % | — |
| `serve/web/app.css` → `serve/web/nostroma.css` (después del traslado) | 302 de 342 | 88,3 % | 44,6 % | — |
| `serve/web/app.css` → `serve/web/nostroma.css` (tras la reescritura) | 4 de 342 | 1,2 % | 0,3 % | — |
| `serve/web/index.html` → `serve/web/index.html` (tras el nuevo marcado) | 45 de 342 | 13,2 % | 3,9 % | 88 % |

- **Iconos:** Strata tiene 58. Nostroma conserva 56 nombres, tiene 62 dibujos y ningún dibujo idéntico
  (en la auditoría había uno).
- **Clases `st-`:** 105 únicas y 1.525 usos en `apps/host/src` y `serve/web`. En la auditoría eran 110
  y 1.275.
- **Retícula de la app:** 248 px de barra lateral y 1.080 px de contenido (`instrument-shell.css`).
  Strata usa 268 y 1.160.

### Reescritura del CSS y del marcado (15 de diciembre)

`serve/web/nostroma.css` se reescribió entero, sin el bloque que venía de `app.css` de Strata. Quedó
organizado en secciones propias (base, cabecera, chat, lista, mensajes, historial, composer, Monitor,
Images, About, panel, foco y pantallas chicas), con cada llave en su propia línea y reglas multilínea.
Conserva los mismos ganchos de JavaScript, los selectores que leen las pruebas y el foco de dos
bandas. Con la medición filtrada da **4 de 342 líneas (1,2 %)** y orden 0,3 %. Son las cuatro líneas
de la regla genérica de la tabla de peticiones (`#req-wrap .st-table th,`, `#req-wrap .st-table td {`,
`white-space: nowrap;` y `padding-inline: 8px;`). Sin el filtro de sintaxis daría 25 de 363: las 4
anteriores más 10 líneas `@media` y 11 llaves.

`serve/web/index.html` se rehízo con indentación de cuatro espacios, atributos en líneas propias y
otro orden, sin cambiar ids, clases, atributos `data-*`, textos `data-i18n` ni el orden de los scripts.
La comparación contra `terminal/serve/web/index.html` de Strata baja de 302 de 342 líneas (88,3 %) a
**45 de 342 (13,2 %)**, con orden 3,9 %. Las 45 que coinciden son etiquetas de cierre y las líneas
sueltas de `<html>`, `<head>`, `<body>`, `<header>` y `<main>`.

**Comprobación.** `python tools/web_i18n.py` pasa sin problemas. Pasan `serve.test_web_load_unload`,
`serve.test_web_history`, `serve.test_web_math`,
`tests.terminal.test_issues_022.Issue2971WebToolRowFitsPhones` y las 14 pruebas de
`apps/host/tests/palette-contrast.test.mjs`. `capture-web.mjs` sacó las 30 capturas sin errores y 10 más a 360 px (se agregó 360 px a sus anchos).
`capture-keyboard.mjs` pasó sus seis recorridos (1280, 768 y 390 px, claro y oscuro) y dos más a 320 y
360 px: 0 fallas, 0 elementos fuera de la ventana, sin scroll horizontal y los 10 anillos por recorrido
con contrastes por encima de 3:1.

### El traslado del 14 de diciembre

Ese mismo día, después de la comparación del cuadro, las reglas de `serve/web/app.css` pasaron a
`serve/web/nostroma.css` (commit `8ddaba84`). `app.css` quedó en dos líneas de comentario: sigue
enlazado desde `index.html` para que una página en caché reciba una hoja vacía y no un 404. Las reglas
no se reescribieron: entraron en su orden de antes, al principio de `nostroma.css`, que carga después.
Así la cascada no cambia y ninguna regla gana donde antes perdía.

**Cómo se comprobó.** Con el script de capturas (`serve/web/scripts/capture-web.mjs`, ya versionado,
levanta la página él mismo y sirve las hojas de un commit con `--rev`, sin tocar el árbol) saqué 20
imágenes: chat, Monitor, About, Images y el panel de Ajustes, en 1280 y 390 px de ancho, en claro y en
oscuro (después fueron 30, con 768 px). Reloj fijo, animaciones apagadas y el texto del indicador de
servidor fijado, porque esa frase sale de la red y no del CSS. Primero capturé con las dos hojas del
commit anterior y después con las nuevas; comparé píxel a píxel: **0 píxeles distintos en las 20
capturas**. Para no dar un falso «no cambió nada», agregué después `.st-header { height: 70px }` y el
mismo comparador marcó las 20 capturas. El script sirve las hojas del árbol o, con `--rev`, las de un
commit, así que el antes y el después leyeron versiones distintas de verdad. Las cifras de arriba se
repitieron con el script versionado, a los tres anchos, y volvieron a dar 0 en 30 de 30. Después agregué el ancho de 768 px: 10 capturas más, también con 0
píxeles distintos entre el antes y el después, y la misma prueba de sensibilidad marcó 10 de 10.

**Teclado.** El recorrido está en `serve/web/scripts/capture-keyboard.mjs`, con las mismas opciones
que el de capturas (`--out`, `--width`, `--theme`, `--port`) y seis corridas: tres anchos por dos
temas. Cuenta 15 controles con Tab en los tres anchos, un anillo de 2 px en cada uno, y comprueba que
el panel cerrado no recibe foco, que Escape lo cierra, que el foco vuelve a «Chat settings» y que las
flechas mueven y eligen en los grupos «Thinking» y «When busy». El panel es un diálogo modal:
`role="dialog"`, `aria-modal="true"` e `inert` en la cabecera y en el cuerpo mientras está abierto, así
que el foco no sale detrás de la cortina. Las seis corridas pasan sin fallos.

**El foco al abrir el panel.** El botón «Chat settings» queda inerte al abrir, así que dejaba el foco
en un botón que ya no responde. Ahora, en el mismo cuadro en que el panel se abre, el foco pasa al
primer control de adentro, que es el botón de cerrar. Escape lo devuelve a «Chat settings». El script
anota ese primer control como parte del recorrido: sin eso marcaba el botón de cerrar como no
alcanzado. Las seis corridas dan el foco en `drawer-close` al abrir, 0 paradas detrás de la cortina y
0 fallas.

**El anillo de los controles con relleno ámbar.** Tienen relleno ámbar el botón de enviar, el de
enviar de Images («Generate»), el «Save» de las opciones del modelo, el «Apply» del panel, los
interruptores encendidos (el del tema y los de las opciones) y, en Monitor, «Load model» y
«Connect». En todos, el anillo era del mismo ámbar: 1,0:1 contra el relleno, así que solo lo separaba
la franja de 2 px del fondo. Ahora el anillo tiene dos bandas, una pegada al relleno y otra por fuera,
en `nostroma.css` y en `nostroma-monitor.css`:

| Banda | Claro | Oscuro |
| --- | --- | --- |
| De adentro, del color del texto del botón | `#fff6e2`, 5,79:1 contra el relleno `#8f5200` | `#1a1200`, 10,14:1 contra el relleno `#ffb000` |
| De afuera, de la tinta de la página | `#2b1e0a`, 13,37:1 contra el fondo `#f3e8d2` | `#ffe7c2`, 16,63:1 contra el fondo `#0b0803` |
| Banda contra banda | 15,11:1 | 15,45:1 |

Los tres contrastes de cada tema pasan el 3:1 que pide la norma para el indicador de foco. Enfocados,
esos botones pierden el resplandor y la línea clara de adentro que trae el kit: el anillo los reemplaza
mientras tienen el foco. La regla lleva también `#view-images #img-go`, porque la hoja de la página le
quita la sombra con un selector de dos identificadores y, sin eso, «Generate» se quedaba con una sola
banda. La banda de afuera mide 14,81:1 contra la tarjeta en claro y 15,76:1 contra la tarjeta en oscuro,
en los botones que están sobre una tarjeta.

**Cómo se midió.** Ahora sale del mismo recorrido de teclado, sin prueba aparte. Después del
recorrido, `capture-keyboard.mjs` enfoca cada control que el Tab no alcanza, lee el estilo calculado y
guarda un recorte con foco y otro sin foco; el script cuenta los píxeles que difieren entre los dos.
Para llegar a ellos revela las vistas que esperan su pestaña («Images», el Monitor de la página, la
tarjeta de ajustes del modelo) y las dos filas de interruptores que el servidor de prueba no muestra.
No cambia ningún estado de los controles.

Cada corrida mide diez anillos: enviar, «Generate», «Save», «Apply», el interruptor del tema, los tres
interruptores encendidos del panel («Show thinking», «Use tools from MCP servers», «Experimental speed
projection»), «Load model» y «Connect». Los dos últimos están en `monitor.html`, que es otra página:
el script la abre en la misma corrida, en el mismo ancho y tema, y la mide también. Son 60 casos: 3
anchos por 2 temas por 10 anillos. En los 60, la banda de adentro mide 5,79:1 contra el relleno en claro
y 10,14:1 en oscuro; la de afuera 14,81:1 sobre la tarjeta en claro y 15,76:1 en oscuro, y 13,37:1 y
16,63:1 sobre el fondo de la página y del panel; banda contra banda 15,11:1 y 15,45:1. El recorte con
foco cambia entre 448 y 4.473 píxeles respecto del que no tiene foco, así que el anillo se dibuja en
todos. Las seis corridas dan 0 fallas.

**El foco de «Load model».** La página del monitor se sondea a sí misma cada 2 segundos, y cada
refresco deshabilita «Load model» porque `/health` dice que el modelo está cargado. Un botón
deshabilitado no toma el foco. Una corrida a 320 px en oscuro perdió ese anillo una vez por eso: un
`setTimeout` de 2 s ya programado se ejecutó después de que el recorrido habilitó el botón y volvió a
deshabilitarlo. Ahora el recorrido apaga el sondeo antes de cargar esa página, así no se vuelve a
programar y el botón queda como el recorrido lo deja. Además, antes de medir mira que el foco haya
quedado en el control y reintenta hasta tres veces; si no queda, la corrida lo marca como falla («the
ring of … cannot take the focus») y no sigue con ese anillo. Los chequeos no bajaron: un botón con el
foco y sin anillo sigue fallando como antes. Con `test-focus-stuck.js`, que vuelve a deshabilitar el botón siempre, la corrida a 320 px en oscuro da 9 anillos y esa falla, y además sale con código 1; con `test-focus-retry.js` da 10 anillos, 0 fallas y sale con código 0.

**El sondeo de la página principal.** La página principal también se sondea cada segundo. Ese sondeo
no deshabilita ningún anillo: «enviar» se apaga solo al enviar o mientras se escribe una respuesta, y
«Generate» solo al generar una imagen. Pero si una consulta caía a mitad de la corrida, cambiaba el
cartel del encabezado y podía recortarlo. Ahora el recorrido apaga sus temporizadores antes de
cargarla, igual que en el monitor, así no se vuelve a programar. Los números a 320 px en los dos temas
no cambiaron: 10 anillos, 0 fallas, nada fuera de la ventana y los mismos contrastes.

El interruptor del tema es ámbar solo con la página oscura, que es el estado que enciende. El script lo
enciende con la página y lo mide al final de la corrida, porque al encenderlo la página pasa a oscura y
los anillos que vinieran después quedarían con los colores de oscuro. Por eso, en las seis corridas da
los números de oscuro: 10,14:1 adentro, 15,76:1 afuera (está sobre una tarjeta) y 15,45:1 banda contra
banda, y cambia 448 píxeles. Antes quedaba fuera de la cuenta; ya no.

**El desborde.** Cada corrida mira si algo queda fuera de la ventana y si la página se corre de lado,
dos veces: con el panel cerrado y con el panel abierto. Cuenta como falla un elemento que pase del
borde o un ancho de página mayor que el de la ventana. Cuenta también lo que está fijo en la ventana,
como el panel y los avisos, porque un elemento fijo también se puede salir. Solo deja afuera lo que se
esconde a propósito: el panel cerrado, que espera fuera del borde derecho, y lo oculto o transparente.
Los datos quedan en `overflow.closed` y
`overflow.open` de `report.json`, con el detalle de cada elemento que se pasa.

Un detalle del orden: el botón de enviar se mide antes de revelar las otras vistas. Con tres vistas a
la vez la columna del chat se angosta y, a 768 px, el botón se sale de la ventana y los dos recortes
salen iguales. El primer intento marcó esa falla; se corrigió midiendo el botón primero.

El recorrido de teclado de los seis casos sigue sin fallas: 0 paradas detrás de la cortina, el foco en
el botón de cerrar al abrir y Escape lo devuelve a «Chat settings».

**A 320 px.** La corrida del 14 de diciembre a 320 px, en los dos temas, mide los diez anillos y no da
fallas: 15 controles con Tab, 0 fugas, el foco en `drawer-close` al abrir, 0 elementos fuera de la
ventana y un ancho de página de 320 en los dos estados. Los contrastes son los mismos que a 390 px:
5,79:1 y 10,14:1 adentro, 13,37:1 y 16,63:1 afuera, 15,11:1 y 15,45:1 banda contra banda, y el
interruptor del tema 10,14:1, 15,76:1 y 15,45:1. El recorte con foco cambia entre 344 y 4.053 píxeles.
Se corre con `--width 320`.

**Qué cambió en los números.** `serve/web/app.css` ya no se parece a la de Strata: 0 % de líneas y
0 % de orden. Pero la semejanza no desapareció, se mudó: `nostroma.css` conserva 323 de las 363
líneas de Strata, el 89,0 %, y su orden bajó de 88,4 % a 41,4 % porque el traslado puso esas
líneas delante de las que la página ya tenía. De las 1.197 líneas no vacías de la hoja de la página,
323 vienen de Strata: el 27,0 %. La hoja del kit viejo ya no existe, pero el contenido sigue ahí, y
ese es el próximo trabajo.

**Qué dicen los números.** La página web sigue siendo lo más parecido: dentro de su hoja
(`nostroma.css`) quedan casi el 90 % de las líneas de la `app.css` de Strata, y su `index.html` conserva
el 88,3 %, porque el marcado no cambió. El kit de componentes casi no cambió: 90,2 % de líneas y 93,1 %
en orden. Los tokens de la app siguen al 90,7 %; los de la web bajaron al 22,7 %, por las fuentes, los
colores y los espacios propios. El CSS de la app se lee casi igual que antes en orden (73,6 % contra
73,7 %); la subida de «iguales» a 83,2 % viene de que hoy comparte más líneas sueltas con Strata, no
de un rediseño.

### Cómo repetir las mediciones

Los dos scripts están versionados en `serve/web/scripts/`. Se corren desde la raíz del repo. Los dos
levantan la página ellos mismos en un puerto libre y contestan `/health` y `/api/requests` con datos
fijos, así que no hace falta un servidor de Nostroma. Necesitan Node 20 o más, Chrome y Playwright:
usan el Playwright de `apps/host/node_modules` cuando no está en el PATH. Si Chrome no arranca,
`CHROME_PATH` apunta a su ejecutable.

**El del teclado y los anillos.**

```sh
node serve/web/scripts/capture-keyboard.mjs --out .shots/kbd
node serve/web/scripts/capture-keyboard.mjs --width 390 --theme dark
```

| Opción | Qué hace | Valor por defecto |
| --- | --- | --- |
| `--out <dir>` | carpeta de salida | `.shots/kbd` |
| `--width <px>` | un solo ancho, cualquiera desde 240 px (por ejemplo 320) | los tres: 1280, 768 y 390 |
| `--theme both\|light\|dark` | tema claro, oscuro o los dos | `both` |
| `--port <n>` | puerto fijo | uno libre |
| `--inject <archivo>` | agrega un script a cada página después de cargarla, para probar una falla; `serve/web/scripts/test-overflow-fixed.js` pone un elemento fijo más ancho que la ventana, y `test-focus-retry.js` y `test-focus-stuck.js` deshabilitan «Load model» para probar el foco, y `test-hide-ring.js` apaga un interruptor para que el recorrido mida nueve anillos sin fallas y salga con código 1 | nada |

Deja `report.json` con el orden de Tab, los estilos que cambian con el foco, el desborde del panel
cerrado y del abierto, los diez anillos de cada corrida con sus tres contrastes y sus píxeles, y las
fallas. Sale con código 0 cuando no hay fallas y con código 1 cuando hay alguna, cuando algo queda
fuera de la ventana o cuando una corrida mide menos de diez anillos; imprime cuántos de cada uno, así
sirve en un chequeo automático: `node serve/web/scripts/capture-keyboard.mjs --width 320 || echo falló`. Deja también la carpeta `clips/` con un
recorte sin foco y otro con foco por control; el nombre empieza por ancho y tema
(`1280-light-...`), y los botones que el Tab no alcanza llevan `amber` en el nombre
(`1280-light-amber-save-focus.png`). En la consola imprime una línea por anillo con los tres
contrastes y los píxeles que cambia el recorte. La consola no cuenta las fallas: están en `failures`
de `report.json`, una lista vacía cuando la corrida pasa.

**El de las capturas.**

```sh
node serve/web/scripts/capture-web.mjs --out .shots/web
node serve/web/scripts/capture-web.mjs --out .shots/antes --rev 8ddaba84^ --width 768
```

| Opción | Qué hace | Valor por defecto |
| --- | --- | --- |
| `--out <dir>` | carpeta de salida | `.shots/web` |
| `--rev <commit>` | sirve `app.css` y `nostroma.css` de ese commit, sin tocar el árbol | el árbol de trabajo |
| `--width <px>` | un solo ancho: 1280, 768 o 390 | los tres |
| `--theme both\|light\|dark` | tema claro, oscuro o los dos | `both` |
| `--state both\|chat\|monitor\|about\|images\|drawer` | un solo estado, o las cinco | `both` |
| `--port <n>` | puerto fijo | uno libre |

Deja una imagen por estado, ancho y tema, con el nombre `1280-light-monitor.png`. Imprime cuántas
capturas escribió. Para comparar dos versiones, dos carpetas distintas y un comparador de píxeles:
`--rev` solo cambia las dos hojas que cubre.

`.shots/` está fuera de git, así que las imágenes no se versionan.

## 11. Nueva auditoría: qué queda de Strata (17 de diciembre de 2026)

Esta sección parte del relevamiento anterior a la hoja de ruta; la sección 12 registra los cambios
aplicados después y el estado final.

Repetí la comparación contra el mismo commit de Strata,
`68d642db54d4e41054f74ff09d9d173dbcaa446d`. Descargué el repositorio completo de Strata y lo comparé
con el árbol de Nostroma en `52276457` (sin cambios pendientes). No abrí la app ni el servidor en vivo
en esta pasada: usé los archivos versionados, hashes SHA-256, las hojas de estilo y las imágenes.

**Método.** En las líneas normalicé el prefijo retirado (`--st-` y `st-` por `x-`, igual que `--ns-`
y `ns-`) y el nombre de marca («Strata» por «Nostroma»), quité las líneas en blanco y, en CSS, las
líneas que son solo una llave y las que empiezan con `@media`. Cuento cuántas líneas de Strata
aparecen en el archivo de Nostroma y el orden con `difflib.SequenceMatcher`. Para binarios comparé el
SHA-256 de cada archivo versionado de Nostroma contra todos los archivos del repositorio de Strata.
Para iconos comparé los nombres de `<symbol>` y los trazos `d`. Para texto busqué en todos los
archivos versionados, incluidos binarios, «Strata» (sin distinguir mayúsculas, incluido el prefijo de
modelo retirado), `Niko1221`, `Gainsty`, `GT Walsheim`, `Anron`, `Outfit` y `--st-`. Revisé a ojo las
imágenes que coincidían o que podían llevar marca.

**Lo que ya es propio**

- **Texto y marca visible:** «Strata» no aparece en el HTML, CSS, JS, TSX, JSON, SVG ni los catálogos
  de idioma del producto, la web ni el sitio. En el relevamiento inicial solo estaba en archivos
  internos: el verificador de CI (`.github/scripts/check-retired-names.sh`), su workflow, un comentario
  de `icon-square.test.mjs`, la regla de `docs/MEDIA_KIT.md` y este informe; la sección 12 actualizó
  esos controles. La marca N, el lockup, el favicon (mismo SHA-256 en
  app, web y sitio), los iconos PWA y los iconos de escritorio son propios; el favicon y los revisados
  (`icon.png`, `icon-192.png`) muestran la N ámbar.
- **Tipografía de la app y la web:** la app y `serve/web` usan IBM Plex Mono 400/600 (y VT323 en la
  app); `serve/web/fonts` no tiene Outfit ni GT Walsheim. La app sirve Exo 2 para el lockup, IBM Plex
  Mono y VT323. Las fuentes GT Walsheim y Outfit de Strata no se sirven al usuario.
- **Iconos:** la app tiene 64 iconos propios; Strata tiene 58, con 56 nombres compartidos, 0 trazos
  `d` idénticos y 0 cuerpos idénticos. El sprite web tiene 33 iconos; comparte 32 nombres con el de
  Strata y ningún dibujo es idéntico.
- **Web del servidor:** `serve/web/nostroma.css` conserva 4 de 342 líneas (1,2 %) de la `app.css` de
  Strata y 0,3 % de orden; `nostroma-monitor.css` tiene 0 de 342 (0,0 %). `tokens.css` conserva 15 de
  70 líneas (21,4 %) y 21,0 % de orden. `index.html` conserva 41 de 342 líneas (12,0 %) y 3,5 % de
  orden contando la sangría; sin sangría aparecen 135 (39,5 %), en su mayoría etiquetas de cierre y
  atributos compartidos. El Monitor (`monitor.html`) tiene título «Nostroma API Monitor», la marca N
  dibujada en SVG y su propia hoja; conserva el mismo cuerpo de identificadores y controles que el
  Monitor de Strata.
- **Capturas y sitio:** las capturas actuales de `docs/media`, `mockups` y `site/assets/images` que
  revisé (por ejemplo `site/assets/images/app-chat.png`) muestran la interfaz ámbar con la N.

**Lo que quedaba en el relevamiento (resuelto en la sección 12)**

1. **Iconos de Android e iOS (33 PNG).** Son idénticos byte a byte a los de Strata: negro redondeado
   con tres barras horizontales blancas y verdes, la marca de Strata. Revisé
   `ios/AppIcon-512@2x.png` y `android/mipmap-xxxhdpi/ic_launcher.png`. Los iconos de escritorio y los
   PWA ya son la N. `tauri.conf.json` empaqueta `icons/icon.png` e `icons/icon.ico` para escritorio,
   pero los directorios `android/` e `ios/` están versionados y el icono adaptable de Android usa esos
   PNG. Se regeneraron desde la N en la sección 12.
2. **Capturas de la Terminal en la documentación (7 PNG).** `docs/terminal-previews/*.png` son
   idénticos a los de Strata y están enlazados desde `docs/TERMINAL.md` (seis de ellos;
   `serving-110-stage-inflight.png` está en la carpeta). La revisión de `serving-80-light.png`
   muestra «Strata Monitor», «STRATA Serving» y «without stopping Strata». Se regeneraron con la
   Terminal actual en la sección 12.
3. **Historial de benchmarks (5 imágenes).** Dos capturas del Monitor web antiguo
   (`bench/results/2026-10-08-community-2x-rtx3080-20gb-ud-q4-k-xl-512k-pool/images/monitor-decode-109.png`
   y `monitor-prefill-3124.png`) muestran «Strata» y la interfaz verde anterior;
   `bench/results/2026-10-09-rope-yarn-long-context/overview.png` dice «Existing Strata on untouched
   main». Son evidencia histórica del 8 y 9 de octubre de 2026 y no interfaz actual.
   `p4-prefill-roofline.png` y `green.png` también son idénticos pero no muestran la marca. En la
   sección 12 se quitaron las tres capturas visibles y sus enlaces; estos dos archivos quedan como
   datos y gráficos del registro.
4. **Hoja del selector de modelo del servidor SYCL.** `sycl/serve/web/switcher.css` usa tokens
   `--st-*` (`--st-s-2`, `--st-fs-sm`, `--st-ink-muted`, etc.) que ya no existen en
   `serve/web/tokens.css` (hoy son `--ns-*`). `sycl/serve/server_intel.py` inyecta esa hoja en la
   página principal actual, así que el selector de modelo perdía colores, borde y foco. Era el único
   archivo de producción con tokens `--st-`; la sección 12 lo pasó a `--ns-*`.
5. **Nombres internos `st-*`.** No queda ninguna clase `st-` en el marcado, pero sí 22 nombres de
   animación (`@keyframes st-*` y sus usos) en `app.css` y `liquid.css`, además de referencias en
   `audit-ui.mjs` y notas de diseño. No se veían en pantalla; la sección 12 los pasó a `ns-*`.
6. **Fuentes y assets heredados.** El sitio cargaba Outfit (`site/assets/fonts/outfit-*.woff2`,
   idénticos a los de la web de Strata) y `apps/host/scripts/fonts/GTWalsheimPro-Bold.woff2` era la
   fuente maestra de `prepare-brand-assets.py`; el sonido `nostroma-done-sound.wav` era idéntico a
   `strata-done-sound.wav` solo con otro nombre. En la sección 12 se quitaron Outfit y su licencia,
   se borraron GT Walsheim y su generador viejo, y se regeneró el sonido. Los ejemplos
   `fieldnotes-*`, `docs/media/pagoda-preview.webp`, `docs/media/models/qwen.svg` y los archivos de
   KaTeX en `serve/web/vendor` también son idénticos, pero son contenido de ejemplo o de terceros.
7. **Atribución y nombres internos.** `LICENSE` quedó con «Copyright (c) 2026 earenbaz80 and the
   Nostroma contributors» y ya no nombra a Niko1221; los avisos de terceros, como
   `third_party/sfnx/NOTICE.md`, y las menciones a Niko1221 en un método de benchmark y
   `tools/trellis/make_corpus.py` se conservan sin cambios.
   Los controles internos (`.github/scripts/check-retired-names.sh` y
   `.github/workflows/retired-names.yml`) y este informe (`NOSTROMA_VISUAL_AUDIT.md`) quedaron como
   referencias internas, ya sin el nombre anterior en sus archivos. Es atribución y control, no marca visible.

**Código compartido**

La identidad visible cambió, pero el código no es totalmente distinto: Nostroma es el sucesor y
conserva la base funcional. Con el método de líneas:

- **Capa de componentes:** `apps/host/src/styles/nostroma/components.css` (y su copia idéntica en
  `serve/web/components.css`) conserva 101 de 112 líneas de Strata (90,2 %) y 93,1 % de orden. Los
  tokens cambiaron el color, la tipografía y los radios, pero muchas recetas de componentes son las
  mismas.
- **CSS de la app:** `apps/host/src/styles/app.css` conserva 4.959 de 6.217 líneas de Strata
  (79,8 %) y 71,8 % de orden. Otras hojas mantienen casi todas las líneas de Strata: `monitor.css`
  93/93, `engine-tab.css` 17/17, `board.css` 60/61, `time-skip.css` 169/170; y en menor medida
  `onboarding.css` 154/217 (71,0 %), `annotation-fixes.css` 475/827 (57,4 %), `liquid.css`
  2.830/5.708 (49,6 %) y `model-run.css` 38/312 (12,2 %).
- **JavaScript de la web:** `monitor.js` 120/124 (96,8 %), `chats-ui.js` 441/458 (96,3 %),
  `chatstore.js` 63/65 (96,9 %), `math.js` 137/138 (99,3 %), `math-adapter.js` 34/34 (100 %),
  `preview.js` 76/76 (100 %), `i18n.js` 71/78 (91,0 %), `app.js` 1.547/1.883 (82,2 %), `history.js`
  93/215 (43,3 %); los catálogos `en.json` y `es.json` conservan 93,9 %. `monitor.html` conserva 31
  de 38 líneas (81,6 %), sobre todo el cuerpo de controles e identificadores, con título, marca y
  hoja propios.

**Conclusión**

Nostroma ya no se ve como Strata en la app de escritorio, la web del servidor, el sitio, la marca,
las fuentes ni los iconos de escritorio: usa N, papel ámbar, IBM Plex Mono, esquinas rectas, iconos
redibujados y una web con 1,2 % de líneas de Strata. Los arreglos posteriores de la sección 12
cerraron los restos visibles: los 33 iconos de Android/iOS, las 7 capturas de la Terminal, las tres
capturas de benchmarks con la marca anterior, el selector SYCL, los nombres de animación, Outfit en
el sitio, el maestro GT Walsheim y su generador, y el sonido copiado. Quedan el código estructural
compartido, los registros históricos, los dos archivos de benchmark sin marca visible y la
atribución de avisos de terceros. El copyright de `LICENSE` ya nombra a earenbaz80 y a los
contribuyentes de Nostroma, no a Niko1221. En código estructural, la capa de componentes
(90,2 %), la `app.css` (79,8 %) y el JavaScript del servidor (82 % a 100 %) siguen siendo en gran
parte los de Strata; eso es herencia funcional, no identidad visible.

## 12. Hoja de ruta de cierre (17 de diciembre de 2026)

La sección 11 separa tres clases de restos: lo que se ve y se puede arreglar ya, lo que es código heredado sin
marca visible y lo que conviene conservar como registro o por atribución. Esta hoja de ruta ordena el cierre;
los puntos de las fases 1, 2 y 3 se aplicaron el mismo día.

### Fase 1. Identidad visible (aplicada)

| # | Acción | Cambio | Estado |
|---|---|---|---|
| 1 | Iconos Android e iOS (33 PNG) | Generados desde la N con `apps/desktop/scripts/make-mobile-icons.py`: los 18 iconos iOS usan la baldosa oscura `#0b0803` y la N ámbar; Android usa `ic_launcher` redondeado, `ic_launcher_round` circular y `ic_launcher_foreground` transparente con la N dentro de la zona segura. `values/ic_launcher_background.xml` pasa de `#FFFFFF` a `#0b0803`. | Aplicada |
| 2 | Capturas de la Terminal (7 PNG) | `docs/terminal-previews/*.png` regeneradas por `tests/terminal/monitor_previews.py` desde `nostroma_cli.render.render_view`, con «Nostroma Monitor», cabecera NOSTROMA, temas actuales y datos de ejemplo «layout fixture». Dos ejecuciones escriben los mismos bytes; `docs/TERMINAL.md` enlaza ya las siete, incluida `serving-110-stage-inflight.png`. | Aplicada |

### Fase 2. Código heredado sin marca visible (aplicada)

| # | Acción | Cambio | Estado |
|---|---|---|---|
| 3 | Selector SYCL | `sycl/serve/web/switcher.css` usa `--ns-*` en lugar de `--st-*`; los ocho tokens existen en `serve/web/tokens.css`. Se probó con el servidor real que instala `sycl/serve/server_intel.py` y un motor simulado (`tests/sycl/test_model_switcher_web.py`, 2 pruebas): sirve `switcher.css` y `switcher.js`, los inyecta en `/` y filtra las opciones al puerto de la página. | Aplicada |
| 4 | Nombres de animación `st-*` | Los 22 nombres pasan a `ns-*` en `app.css`, `liquid.css`, `annotation-fixes.css`, `time-skip.css`, `boot.css`, `audit-ui.mjs`, `flow.mjs`, pruebas y notas de diseño; también los prefijos temporales `st-qa2-` y `st-bundled-engine-` de las pruebas. | Aplicada |

### Fase 3. Cierre de restos y atribución

| # | Resto | Cambio |
|---|---|---|
| 5 | Historial de benchmarks | Se quitaron las 3 capturas que mostraban la marca anterior y sus enlaces en los README (`monitor-prefill-3124.png`, `monitor-decode-109.png` y `overview.png`). Quedan `p4-prefill-roofline.png` y `green.png`, idénticas pero sin marca visible, como datos y gráficos del registro. |
| 6 | Fuentes y assets heredados | El sitio usa Exo 2 para título y cuerpo; se borraron los dos `outfit-*.woff2` y `docs/media/OFL-Outfit.txt`, y se actualizó `docs/MEDIA_KIT.md`. Se borraron `GTWalsheimPro-Bold.woff2` y el generador viejo `prepare-brand-assets.py`, y se limpió `source-manifest.json`. `nostroma-done-sound.wav` se regeneró con un chime original. Se conservan los ejemplos `fieldnotes-*`, `pagoda-preview.webp`, `qwen.svg` y KaTeX por ser contenido de ejemplo o de terceros. |
| 7 | Atribución y controles internos | `LICENSE` usa ahora `Copyright (c) 2026 earenbaz80 and the Nostroma contributors` y ya no nombra a Niko1221; `third_party/sfnx/NOTICE.md` y las menciones a Niko1221 en un método de benchmark y `tools/trellis/make_corpus.py` se conservan sin cambios por atribución. Los controles internos se renombraron a `.github/scripts/check-retired-names.sh` y `.github/workflows/retired-names.yml`, el comentario de `icon-square.test.mjs` y la regla de `docs/MEDIA_KIT.md` ya no usan el nombre anterior, y este informe pasó a `docs/NOSTROMA_VISUAL_AUDIT.md`. |

### Verificación

- Iconos: 33 PNG reescritos (18 iOS y 15 Android); se revisaron a ojo `ios/AppIcon-512@2x.png` y `android/mipmap-xxxhdpi/ic_launcher.png`, `ic_launcher_round.png` e `ic_launcher_foreground.png` con la N. Volver a ejecutar `python apps/desktop/scripts/make-mobile-icons.py` reproduce los 33 PNG sin cambios en git.
- Capturas: 7 PNG revisados a ojo, sin «Strata», con cabecera NOSTROMA y título «Nostroma Monitor»; el script comprueba que no aparece «Strata» y que sí aparece «NOSTROMA». Volver a ejecutar `python tests/terminal/monitor_previews.py` reproduce las 7 capturas sin cambios en git.
- Host: `node --test tests/ui-r3.test.mjs tests/chat-details.test.mjs tests/motion-preferences.test.mjs` (24 pruebas), `node --test tests/developer-previews.test.mjs tests/crt-base.test.mjs tests/brand-word.test.mjs` (11 pruebas), `npm run audit`, `npm run typecheck` y `npm run build` terminan sin error.
- Selector SYCL: `python -m pytest tests/sycl/test_model_switcher_web.py -q` (2 pruebas) pasa con el servidor real que instala `server_intel.py` y un motor simulado de respuestas fijas: comprueba que `switcher.css` no usa `--st-*` y que sus tokens `var(--ns-*)` existen en `serve/web/tokens.css`; inicia los servidores HTTP y verifica que `install_switcher` sirve `switcher.css` y `switcher.js`, los inyecta en `/` y filtra las opciones al puerto de la página.
- Monitor en desarrollo: `scripts/dev.mjs` y `scripts/dev-host.mjs` usan `NOSTROMA_SERVER_URL=http://127.0.0.1:8080/v1` por defecto; el host expone el motor real como instancia externa de solo lectura (`external-8080`), bloquea su descarga con 409 y `/api/monitor` devuelve las solicitudes reales. En `http://127.0.0.1:5199/#/monitor` se vio «Expert routing» con fuente «Measured», 12 barras y la última solicitud 97% / 0% / 2%, sin desborde horizontal; la consola solo mostró 404 de `/api/chat/attach`, ajeno al Monitor.
- Sitio: `site/styles.css` usa Exo 2 para el cuerpo y el título; no quedan referencias a Outfit y `node site/build.mjs --check` pasa.
- Assets: se borraron el maestro GT Walsheim, `prepare-brand-assets.py`, las fuentes Outfit y `docs/media/OFL-Outfit.txt`; el manifiesto de marca ya no los nombra y el sonido regenerado es un WAV mono de 0,95 s.
- Benchmarks: se quitaron las tres capturas visibles y sus enlaces; no quedan referencias a ellas fuera de este informe.
- Repositorio: `sh .github/scripts/check-retired-names.sh` y `git diff --check` en verde; este informe conserva CRLF.

Con las fases 1, 2 y 3 aplicadas, no queda marca visible de Strata en la interfaz ni en los iconos o capturas visibles del producto. Los restos que quedan son el código funcional compartido (sección 11), los registros históricos, los archivos de benchmark sin marca visible y la atribución de avisos de terceros. `LICENSE` ya nombra a earenbaz80 y a los contribuyentes de Nostroma, no a Niko1221. Los avisos de terceros no se tocaron.
