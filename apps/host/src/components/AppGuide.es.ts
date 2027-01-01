/**
 * The App guide in Spanish. It lives beside the guide because most long rows
 * are not interface strings: the English catalogue has no id for them. The keys
 * match the English section ids and item names.
 */
import type { GuideTranslation } from './AppGuide.types';

export const GUIDE_ES: GuideTranslation = {
  around: {
    title: 'Cómo moverte',
    intro: 'El marco que comparten todas las pantallas.',
    items: {
      Sidebar: {
        name: 'Barra lateral',
        text: 'La columna de la izquierda muestra tus espacios de trabajo, sus chats, el árbol de tareas y los destinos fijos al pie. El control de arriba la pliega en una barra de iconos; las mismas filas siguen ahí, en el mismo orden, con sus nombres en una información emergente.',
      },
      'New chat': {
        name: 'Nuevo chat',
        text: 'Inicia una conversación vacía en el espacio de trabajo actual. Aparece en la lista de ese espacio en cuanto tiene un mensaje, y su título sale de lo que pediste.',
      },
      'Search chats': {
        name: 'Buscar chats',
        text: 'La lupa junto a Espacios de trabajo abre un campo que filtra la lista de chats por título mientras escribes. La × cierra el campo y devuelve la lista; Escape hace lo mismo.',
      },
      'Workspace name': {
        name: 'Nombre del espacio de trabajo',
        text: 'Haz clic en un espacio para plegar o desplegar sus chats. El ⋯ de al lado cambia el nombre del espacio, inicia un chat allí, abre los ajustes del proyecto, comparte sus chats como Markdown, conecta un remoto de Git, lo archiva, le asigna un color o lo quita de la barra lateral. Quitarlo nunca borra la carpeta ni sus archivos.',
      },
      'Chat rows': {
        name: 'Filas de chats',
        text: 'Haz clic en una fila para abrir esa conversación. Haz clic derecho en ella, o usa su ⋯, para cambiar el nombre, fijar, archivar o eliminar el chat. Una fila enfocada también responde a la tecla Supr con la misma confirmación. Los chats archivados se encuentran con Mostrar chats archivados y se pueden desarchivar desde el mismo menú.',
      },
      'Task tree': {
        name: 'Árbol de tareas',
        text: 'Bajo Espacios de trabajo, el Tablero de tareas y cada tarea programada. El lápiz abre una tarea para editarla, la papelera la elimina, y un reloj junto a un nombre indica que la tarea está desactivada. Un punto indica que necesita atención.',
      },
      'Fixed destinations': {
        name: 'Destinos fijos',
        text: 'Monitor, Modelos, Área de trabajo, Historial, Ajustes, el perfil actual y Salir están al pie de la barra lateral y no se mueven mientras los chats de arriba se desplazan. Cada uno abre su pantalla o, en el caso del Área de trabajo, el panel de la derecha; Historial abre los avisos que ya se fueron. Habilidades, Perfiles y esta guía son paneles dentro de Ajustes.',
      },
      'Model chip': {
        name: 'Indicador del modelo',
        text: 'La última fila muestra el estado del motor: el punto y la línea indican si el modelo está listo, cargando, ocupado o sin cargar, qué versión y tarjeta gráfica usa y qué chat trabaja en otra vista. El selector del cuadro de mensaje nombra el modelo activo; haz clic aquí para abrir Modelos. El botón de expulsar junto a la fila, Descargar modelo de la memoria, libera el modelo cargado de la memoria.',
      },
      'Command palette': {
        name: 'Paleta de comandos',
        text: 'Ctrl+K (Cmd+K en un Mac) abre un campo sobre tus chats, pantallas y acciones. Empieza una línea con > para buscar solo comandos, # para conversaciones o @ para espacios de trabajo. Enter ejecuta la fila resaltada.',
      },
      History: {
        name: 'Historial',
        text: 'Los avisos aparecen de uno en uno sobre la conversación, así nunca la tapan ni tapan el cuadro de mensaje. Cuando un aviso desaparece, la fila Historial al pie de la barra lateral abre la lista para que puedas leerlo otra vez. La fila aparece cuando hay un aviso que guardar, y el número junto a ella dice cuántos se guardan. Borrar historial elimina los avisos guardados y cierra el diálogo.',
      },
      'Focus mode': {
        name: 'Modo de concentración',
        text: 'Ctrl+Shift+F (Cmd+Shift+F) oculta la barra lateral, las barras y las lecturas para dejar solo la conversación y el cuadro de mensaje. Escape, o el botón de la esquina, devuelve el resto.',
      },
      'Keyboard shortcuts': {
        name: 'Atajos de teclado',
        text: 'Ctrl+/ (Cmd+/) enumera todos los atajos. La misma lista se puede editar en Ajustes, en Atajos de teclado, para cambiar una combinación que choque con otra aplicación.',
      },
      'Tour with Nono': {
        name: 'Tour con Nono',
        text: 'Vuelve a mostrar el tour de la primera vez. Nono recorre cada área de la app y puedes omitirlo cuando quieras. También se abre desde Ajustes → Guía de la aplicación.',
      },
    },
  },
  chat: {
    title: 'Chat',
    intro: 'La conversación, el cuadro donde escribes y lo que puede llevar la respuesta.',
    items: {
      'Message box': {
        name: 'Cuadro de mensaje',
        text: 'Escribe tu mensaje; Enter lo envía y Mayús+Enter empieza una línea nueva. Lo que hace Enter mientras se escribe una respuesta se elige en Ajustes, en Mientras se escribe una respuesta.',
      },
      '+ (Add or open)': {
        name: '+ (Agregar o abrir)',
        text: 'Un solo menú para todo lo que puedes poner junto a un mensaje: archivos o fotos, una carpeta como proyecto en el que trabajar, un archivo para abrir en la vista previa y la lista de comandos con barra. Los adjuntos aparecen como etiquetas sobre el cuadro y se envían con tu siguiente mensaje; la × de una etiqueta la quita.',
      },
      Microphone: {
        name: 'Micrófono',
        text: 'Dicta en el cuadro de mensaje (Ctrl+Shift+D). Se detiene cuando dejas de hablar o cuando vuelves a pulsarlo; el texto queda donde estaba el cursor.',
      },
      Mode: {
        name: 'Modo',
        text: 'Construir ejecuta las herramientas que necesita el asistente. Plan pide primero un plan escrito, que apruebas antes de que se ejecute nada. Misión da acceso total sin preguntar, y el mensaje inicia un objetivo que sigue trabajando hasta terminarlo. Omitir permisos ejecuta las herramientas conectadas sin preguntar en cada paso; úsalo cuando confíes en la tarea y quieras que termine sin supervisión.',
      },
      'Coding agent runtime': {
        name: 'Motor del agente de código',
        text: 'Los chats nuevos usan el bucle de código propio de Nostroma. El instalador no incluye el Harness de DeepSeek opcional; para usarlo, armá el instalador con el overlay del Harness (o instalá el componente aparte), poné NOSTROMA_AGENT=harness y reiniciá Nostroma. Sin esa variable (o con NOSTROMA_AGENT=own) y tras reiniciar, los chats nuevos vuelven al bucle propio. Los chats existentes conservan el motor que tienen registrado.',
      },
      Skills: {
        name: 'Habilidades',
        text: 'Qué habilidades están activadas para uso automático. El número junto al nombre indica cuántas están activas; al abrirlo se muestra cada una con su propio interruptor, para desactivar una habilidad durante un tramo de trabajo sin salir del chat.',
      },
      'Reasoning effort': {
        name: 'Esfuerzo de razonamiento',
        text: 'Cuánto puede pensar el modelo antes de responder y el presupuesto para ese razonamiento. Desactivado responde de inmediato; los esfuerzos altos van mejor con código difícil y planes largos. Con un modelo de API se usa el valor predeterminado del proveedor.',
      },
      'Model picker': {
        name: 'Selector de modelo',
        text: 'Muestra qué va a responder: un modelo local (Local) o un modelo de API. Es el sitio principal donde se nombra el modelo activo; el indicador de la barra lateral solo guarda el estado del motor y la versión. Al abrirlo aparecen los modelos que pueden responder ahora, un acceso a Modelos para el resto y, mientras haya un modelo local cargado, Descargar modelo de la memoria para liberar su memoria sin borrar el archivo. Cambiar a mitad del chat cambia quién responde al siguiente mensaje; las respuestas anteriores quedan como estaban. Cada respuesta del asistente muestra arriba el modelo que la escribió.',
      },
      'Model summary': {
        name: 'Resumen del modelo',
        text: 'El cuadro de la parte superior de un chat vacío muestra el estado del motor, el motor que sirve al modelo y su ventana de contexto; el selector del cuadro de mensaje es donde se nombra y cambia el modelo activo. Si no hay nada cargado, ofrece Elegir un modelo y abre la página Modelos.',
      },
      Nono: {
        name: 'Nono',
        text: 'El asistente junto al cuadro de mensaje: sus ojos siguen lo que hace el chat, se retuerce mientras llega una respuesta y asiente en verde cuando la respuesta termina. Haz clic en él para ver el siguiente consejo; arrástralo para moverlo; haz clic derecho para ocultarlo. El halo y la bombilla indican que tiene algo que decir. Cada consejo se puede ocultar con Deshacer, y sus ajustes están en Apariencia → Lectura y concentración → Ajustes de Nono.',
      },
      'End-of-turn summary': {
        name: 'Resumen al terminar',
        text: 'Cuando una respuesta termina, una tarjeta pequeña al final de la respuesta resume qué hizo: las acciones, los archivos tocados, cada comprobación del proyecto como superada o fallida y los ayudantes que inició, con cómo terminó cada uno. Se queda en el hilo con la respuesta; las tarjetas de archivo y de comprobaciones siguen abriendo su detalle.',
      },
      'While you were away': {
        name: 'Mientras no mirabas',
        text: 'Al volver a un chat tras ocultarse la ventana, Nono dice una línea sobre lo que dejó la respuesta que terminó mientras tanto: archivos cambiados, comprobaciones superadas o fallidas, pasos fallidos y ayudantes que terminaron. Nunca resume las palabras de la respuesta. Los chats que terminaron fuera de la vista también se cuentan.',
      },
      'Send and Stop': {
        name: 'Enviar y Detener',
        text: 'Enviar muestra solo su icono; su nombre está en una información emergente. Publica el mensaje y sus adjuntos. Mientras se escribe una respuesta, el mismo botón es Detener: termina la respuesta donde está y conserva lo que ya llegó. En una ventana estrecha, Detener también muestra solo su icono.',
      },
      'Slash commands': {
        name: 'Comandos con barra',
        text: 'Escribir / en el cuadro de mensaje abre los comandos que entiende la app, como /compact para resumir una conversación antigua y /time-skip para probar un cambio en una copia. La lista se filtra mientras escribes; Enter ejecuta el resaltado.',
      },
      'Message actions': {
        name: 'Acciones del mensaje',
        text: 'Pasa el cursor por un mensaje para ver sus acciones. Copiar toma todo el texto. Volver a preguntar ejecuta otra vez la última respuesta y la sustituye. Continuar pide otro turno desde la respuesta más reciente. Citar lleva un mensaje a tu siguiente prompt. Rama desde aquí copia la conversación hasta ese punto en un chat nuevo, sin tocar el original. En tu propio mensaje, Editar y volver a preguntar devuelve el texto al cuadro y lo envía de nuevo.',
      },
      'Tool cards': {
        name: 'Tarjetas de herramientas',
        text: 'Cada llamada que hace el asistente aparece en la transcripción con lo que ejecutó y lo que devolvió. En el modo Manual, una llamada que cambia algo espera a Aprobar o Denegar; después la tarjeta muestra el resultado en el mismo lugar, para que la conversación se lea en orden.',
      },
      'Plan cards': {
        name: 'Tarjetas de plan',
        text: 'Una respuesta que propuso un plan lo muestra como una tarjeta: los pasos, qué toca cada uno y un botón para empezar. Al iniciar un plan, los pasos pasan a la misma conversación, uno tras otro.',
      },
      'Chat tabs': {
        name: 'Pestañas de chat',
        text: 'Los chats que abres se quedan como pestañas en la parte superior. El ⋯ enumera todas las pestañas abiertas, y la × de una pestaña cierra la pestaña, no el chat: la conversación sigue en la barra lateral.',
      },
      'Workbench toggle': {
        name: 'Botón del área de trabajo',
        text: 'Abre el panel de la derecha. El indicador cuenta los errores que encontró la página del panel, para que una vista previa rota se vea sin tener que vigilarla.',
      },
      'Theme switch': {
        name: 'Cambio de tema',
        text: 'Cambia entre claro y oscuro en toda la ventana. El conjunto completo de temas, incluidos Matrix, Solarized y E-ink, está en Ajustes, en Apariencia.',
      },
      'Chat options': {
        name: 'Opciones del chat',
        text: 'El ⋯ a la derecha de la barra abre Ajustes de respuesta, el mismo panel de muestreo que la temperatura y compañía del modelo, y Descargar registro de sesión, que guarda toda la conversación como archivo de texto.',
      },
      'Learn a skill': {
        name: 'Aprender una habilidad',
        text: 'Convierte esta conversación en una habilidad guardada',
      },
      'Restore files': {
        name: 'Restaurar archivos',
        text: 'Recupera un archivo que el asistente cambió, o abre Revisar cambios en un turno para conservar o rechazar cada bloque de su diff',
      },
      'Not copied for undo': {
        name: 'No copiado para deshacer',
        text: 'Una copia para deshacer puede usar hasta 64 MB. Un archivo de más de 8 MB se enumera en la copia para deshacer, pero no se copia, así que ese archivo no se puede deshacer.',
      },
      'Some files were not saved.': {
        name: 'Algunos archivos no se guardaron.',
        text: 'Un punto de restauración puede enumerar un archivo que no guardó. El diálogo indica los archivos que no se pueden recuperar; los demás sí vuelven. El punto queda marcado como incompleto.',
      },
      'Jump to latest': {
        name: 'Ir al último mensaje',
        text: 'Cuando subes por una respuesta larga aparece un botón pequeño abajo; vuelve al mensaje más reciente. También avisa cuando una respuesta terminó mientras leías más arriba.',
      },
      'Readings under the box': {
        name: 'Lecturas bajo el cuadro',
        text: 'Una etiqueta, abierta para ver su detalle: cuánto se llenó la ventana de contexto, qué usó este chat de entrada y salida, y en qué se fue el tiempo: pensar, escribir y herramientas. Cuando la ventana está casi llena, ofrece Compactar conversación. Aparece después de la primera respuesta, cuando hay algo que medir.',
      },
      Subagents: {
        name: 'Subagentes',
        text: 'El botón junto a las lecturas enumera los ayudantes que inició esta conversación y en qué estado está cada uno. Al abrirlo se muestra una fila por ayudante; si uno falló, abre los detalles que registró el host.',
      },
      'Helper work in the chat': {
        name: 'Trabajo de los ayudantes en el chat',
        text: 'Cada ayudante iniciado en esta conversación aparece como su propia fila bajo la respuesta que lo inició. La fila cerrada muestra su nombre, su estado, lo que está haciendo y sus cifras; ábrela para ver la tarea que recibió, lo que hizo, su rama y cómo terminó. El botón Subagentes junto a las lecturas sigue mostrándolos todos en un solo lugar.',
      },
      'Mission bar at the top': {
        name: 'Barra de misión arriba',
        text: 'Mientras un objetivo o un plan está en marcha, una barra fina se queda arriba del chat, sobre los mensajes y fuera del área de desplazamiento: el objetivo y su estado, el plan y su progreso y el paso en curso. Pulsa la fila del plan para abrirlo. Los controles del objetivo (Pausar, Reanudar, Editar y Quitar) pasan ahí mientras corre; al completarse, su barra vuelve sobre el cuadro de mensaje.',
      },
      'Project actions': {
        name: 'Acciones del proyecto',
        text: 'El botón junto a las lecturas abre las acciones del proyecto en el que está este chat. Auditoría general pide al asistente que revise el proyecto, ejecute sus pruebas, comprobaciones de tipos, linter y compilación, corrija errores reales e informe de lo que encontró y cambió; no hace commit ni push. Guardar cambios muestra los archivos pendientes, enseña sus cambios y guarda los elegidos en un commit con el mensaje que escribas. Subir cambios envía los commits guardados de la rama actual a origin después de que confirmes. Nada se ejecuta hasta que pulsas su botón.',
      },
      Vitals: {
        name: 'Vitales',
        text: 'Tres porcentajes de este equipo: carga del procesador, uso de la tarjeta gráfica y RAM del sistema. Mientras corre un modelo vienen del motor; cuando no hay ninguno cargado, las cifras del procesador y la memoria vienen de la muestra del host, y la de la tarjeta viene del controlador cuando responde. Una lectura que el controlador no da muestra un guion, no un cero. La flecha pliega la fila a una palabra.',
      },
    },
  },
  workbench: {
    title: 'Área de trabajo',
    intro: 'El panel de la derecha, con sus herramientas en un riel, que se abre desde la barra lateral o desde el botón del propio chat.',
    items: {
      Live: {
        name: 'En vivo',
        text: 'La página o sitio que construye la conversación, servida desde la carpeta del proyecto. Recargar la vuelve a dibujar, y Seguir proyecto la mantiene en el archivo que estás editando.',
      },
      Run: {
        name: 'Ejecutar',
        text: 'El muestreo con el que responde el modelo: Temperatura, Top-p y Máximo de tokens de salida. Guardar los escribe en el motor y la próxima petición los usa; Restablecer devuelve los recomendados.',
      },
      'Start dev server': {
        name: 'Arrancar el servidor de desarrollo',
        text: 'El botón Arrancar el servidor de desarrollo aparece cuando el package.json del proyecto tiene un script dev, y al abrir el área de trabajo se arranca solo. Ejecuta ese script, muestra su salida debajo de la vista previa, espera a que responda la dirección local y apunta la vista previa a esa dirección. Detener el servidor de desarrollo lo cierra; cambiar de proyecto o cerrar el área de trabajo también lo detiene.',
      },
      'Project bar': {
        name: 'Barra del proyecto',
        text: 'La fila sobre la vista previa: recarga la página, muestra u oculta su código, exporta todo el proyecto como un archivo ZIP y publica el proyecto en GitHub. Publicar crea el repositorio y sube la carpeta.',
      },
      'Preview size': {
        name: 'Tamaño de la vista previa',
        text: 'Escritorio, tableta o teléfono. La página se maqueta con el ancho de ese dispositivo y se reduce para caber en el panel, así se ve entera.',
      },
      Terminal: {
        name: 'Terminal',
        text: 'Un shell que arranca en la carpeta del proyecto. Los comandos se ejecutan allí, en el espacio de trabajo, no en la carpeta de la app, para que la salida de compilación y los registros se queden con el proyecto.',
      },
      Browser: {
        name: 'Navegador',
        text: 'Un navegador dentro de la ventana: escribe una dirección, avanza y retrocede, y abre la página fuera cuando necesita un navegador completo. Útil para comprobar una vista previa local en la dirección que imprime el proyecto.',
      },
      Files: {
        name: 'Archivos',
        text: 'El espacio de trabajo como árbol. Haz clic en un archivo para previsualizarlo junto al chat, Actualizar archivos para volver a leer la carpeta, y Agregar carpeta o Agregar desde GitHub para traer otro proyecto. El árbol también marca los archivos que cambió el asistente.',
      },
      'Resize and close': {
        name: 'Redimensionar y cerrar',
        text: 'Arrastra el borde izquierdo del panel para ensancharlo; el ancho se recuerda. El control de cierre de arriba lo oculta, y el mismo botón del chat lo vuelve a abrir.',
      },
    },
  },
  models: {
    title: 'Modelos',
    intro: 'Qué puede responder y cómo llega hasta aquí.',
    items: {
      'Otros modelos GGUF': {
        name: "Otros modelos GGUF",
        text: "El botón Otros modelos GGUF en Modelos abre otros modelos GGUF que funcionan con su propio motor opcional. Sin un proyector de visión usan solo texto; elige «Vision projector (optional)» antes de Descargar, o deja un archivo mmproj junto a un modelo local, para que el modelo lea imágenes en el chat y en la API. La salida estructurada nunca se ofrece. Si no hay un motor compatible, el área dice «Not available on this computer yet» y no ofrece Descargar ni Cargar. Busca o pega un repositorio para ver su licencia y archivos, o elige «Use a local GGUF file…» para añadir archivos que ya tengas. Los archivos marcados como «not verified for text chat» no se recomiendan. Cada modelo instalado tiene Cargar o Descargar, Ajustes y Quitar; Ajustes incluye Contexto, CPU o GPU y «Engine version» con «Newest (automatic)», la versión anterior conservada y cualquier versión fijada por el modelo. Elegir o cargar un modelo nunca actualiza el motor. Si al cargar un modelo falla una versión más nueva del motor, se nombra la versión; para volver sin descargar, elige la versión anterior o pulsa «Use newest (clear pin)» cuando la versión fijada no existe para el backend elegido. Un modelo genérico cargado aparece en Monitor solo con sus cifras reales y las que faltan se muestran como «—»; las imágenes solo se ofrecen en el chat cuando su proyector de visión está cargado. Arriba, Recommended muestra modelos GGUF elegidos y verificados por Nostroma con un botón Descargar; la búsqueda en Hugging Face queda debajo. La nota de cada modelo sigue el idioma de la interfaz. Encima de la lista, el selector Etiqueta (Todas las etiquetas, o una etiqueta del modelo: chat, code, small, vision, reasoning) la filtra, y el selector Orden (Recomendado, Primero los que caben en este PC, Primero los más pequeños) la ordena. Cuando se conoce el informe de hardware, cada fila dice además Cabe en la memoria o Necesita más memoria.",
      },
      'Model family': {
        name: 'Familia de modelos',
        text: 'El título de la parte superior de Modelos abre la lista de familias de modelos. Al elegir una se muestran sus versiones en la tabla. Un modelo del feed de actualizaciones aparece después de las familias integradas; cuando el motor instalado no puede ejecutarlo, el menú lo muestra con el motivo en claro y no lo ofrece.',
      },
      'Model search': {
        name: 'Búsqueda de modelos',
        text: 'El cuadro de búsqueda sobre la tabla de versiones recorre todos los modelos y versiones por nombre, familia, tamaño o ID exacto del modelo. Las listas filtran por tamaño, familia y estado (descargado, cabe en este PC o puede funcionar más lento) y ordenan por orden del catálogo, tamaño de descarga o nombre. Elige un resultado para abrir ese modelo y versión en la tabla; Borrar filtros vuelve a la lista simple. El catálogo de modelos no incluye fechas de creación, así que no hay filtro por fecha.',
      },
      'Version table': {
        name: 'Tabla de versiones',
        text: 'Las versiones de la familia de modelo elegida están en una sola tabla con cuatro columnas: Versión, Tamaño, Memoria y Ajuste. Tamaño es la descarga; Memoria es la RAM y la memoria gráfica que necesita; Ajuste dice Cabe o puede ir más lento, con cuánto se lee del SSD. Las versiones recomendadas y descargadas van primero, Más versiones abre el resto y la fila seleccionada está marcada. Bajo el nombre de la versión, cada fila muestra el modelo base y su ID exacto del modelo. Usar tu propio GGUF… debajo de la tabla elige un archivo local en su lugar. Pasa el puntero sobre una versión, o enfócala con el teclado, para ver un tooltip que dice para qué es buena y cuáles son sus ventajas y desventajas.',
      },
      'Conversation context': {
        name: 'Contexto de conversación',
        text: 'El menú Contexto de conversación, bajo la tabla de versiones, fija cuánto texto puede ver el modelo a la vez. La mayoría de las familias ofrecen de 8K a 512K y se abren en 128K. Un modelo con su propio límite de contexto ofrece solo ese tamaño: Nostra1-Tiny ofrece 4K.',
      },
      Load: {
        name: 'Cargar',
        text: 'Lee el modelo en la tarjeta gráfica y lo convierte en el que responde. Cargar sustituye lo que estaba cargado; la app pregunta primero cuando el modelo es más grande que la tarjeta y se desbordaría a la memoria del sistema.',
      },
      Unload: {
        name: 'Quitar de la memoria',
        text: 'Libera la tarjeta sin borrar el archivo. Hazlo cuando otro programa necesite la memoria; el modelo sigue en la lista y se vuelve a cargar en segundos.',
      },
      'Too large': {
        name: 'Demasiado grande',
        text: 'Un modelo que no cabe en esta tarjeta ni con su memoria libre. La fila sigue ofreciendo cargarlo para no ocultar nada, pero pregunta primero e indica el costo, porque la respuesta será lenta, no imposible.',
      },
      Downloads: {
        name: 'Descargas',
        text: 'Cada descarga indica su tamaño y cuánto tardará aproximadamente con esta conexión. Se puede pausar y reanudar; el archivo se comprueba al terminar, y un archivo parcial no se ofrece como modelo.',
      },
      'API models': {
        name: 'Modelos de API',
        text: 'Los proveedores que agregaste en Proveedor de modelos aparecen aquí como modelos con una marca de API. Responden sin cargar nada en la tarjeta y facturan a la cuenta del proveedor, no a este equipo.',
      },
      'Model folder': {
        name: 'Carpeta de modelos',
        text: 'Dónde viven los archivos de modelo. Se puede mover en Ajustes → Almacenamiento; la lista sigue la carpeta, así que un disco externo puede contener los modelos y la app los sigue viendo.',
      },
      'Qwen4 35B A3B': {
        name: 'Qwen4 35B A3B',
        text: 'Un modelo con motor propio, listado después de las demás familias integradas. Se ofrecen todas las cuantizaciones de Unsloth, desde UD-IQ1_S (21,3 GB) hasta UD-Q8_K_XL (62,3 GB); UD-Q4_K_XL y Q8_0 son los tamaños medidos. Al instalarlo se descarga su propio motor para este equipo desde el feed firmado. Funciona solo con texto, sin capa de borrador, hasta 128K de contexto.',
      },
    },
  },
  engine: {
    title: 'Motor y ajuste',
    intro: 'El programa que ejecuta el modelo y los ajustes con los que arranca.',
    items: {
      'Tune model': {
        name: 'Ajustar modelo',
        text: 'Mide ajustes del motor en este equipo y conserva los más rápidos. Está en Modelos para un modelo descargado. Un modelo con su propio motor para su forma de modelo, como Nostra1-Tiny, no tiene ajustes que optimizar: Ajustar modelo lo indica, no mide nada y no cambia nada.',
      },
      'Native engine settings': {
        name: 'Ajustes del motor nativo',
        text: 'Los parámetros que entiende el motor de este equipo, agrupados por lo que afectan (Respuestas, GPU y memoria, Servicio, Lectura de imágenes, Herramientas, Recuperación). Los valores en blanco usan los predeterminados del motor, y los que difieren del conjunto recomendado se cuentan arriba. Está en Modelos, fuera de Modo experto: Ajustar modelo da un conjunto rápido y este panel te permite cambiar los parámetros a mano.',
      },
      'Parameters, JSON, MCP tools': {
        name: 'Parámetros, JSON, herramientas MCP',
        text: 'Tres formas de entrar en los mismos ajustes: los campos con etiqueta, el JSON sin formato para opciones que no tienen campo y la lista de programas locales y servidores HTTP de herramientas que el motor puede llamar. Las tres editan una sola configuración, así que un cambio en una aparece en las otras.',
      },
      'Search parameters': {
        name: 'Buscar parámetros',
        text: 'Filtra los campos con etiqueta por nombre o grupo. Reduce lo que se muestra, nunca lo que se guarda.',
      },
      'Context size': {
        name: 'Tamaño del contexto',
        text: 'Cuánta conversación puede mantener el modelo a la vez. Una ventana más grande permite chats más largos y usa más memoria; una más pequeña deja memoria para el modelo. La etiqueta de contexto del chat informa sobre este número.',
      },
      'GPU layers': {
        name: 'Capas de GPU',
        text: 'Cuánto del modelo se ejecuta en la tarjeta gráfica. Todo en la tarjeta es lo más rápido; menos capas pasan parte del trabajo al procesador y lo ralentizan, y es la forma de hacer caber un modelo un poco demasiado grande.',
      },
      'Saved settings': {
        name: 'Ajustes guardados',
        text: 'Un conjunto con nombre de ajustes del motor se puede guardar y volver a aplicar, para no reescribir una configuración rápida para un tipo de trabajo y una cuidadosa para otro.',
      },
      'Restart engine': {
        name: 'Reiniciar motor',
        text: 'Detiene y vuelve a iniciar el motor con los ajustes actuales. Después se carga otra vez el modelo que estaba cargado; la conversación no se toca.',
      },
      'Engine install and update': {
        name: 'Instalar y actualizar el motor',
        text: 'El motor se instala para la tarjeta gráfica de este equipo, y se ofrecen actualizaciones cuando existe una compilación más nueva. Hasta que se instala un motor, la app usa un motor simulado, indicado como tal donde se use.',
      },
    },
  },
  skills: {
    title: 'Habilidades',
    intro: 'Instrucciones que el asistente aplica por su cuenta cuando tu mensaje coincide. Las gestionas en Ajustes → Habilidades.',
    items: {
      'The list': {
        name: 'La lista',
        text: 'Una fila por habilidad con su nombre, su descripción y el espacio de trabajo al que está limitada, bajo encabezados de grupo: recomendadas, integradas, agregadas y lo que Nono recuerda. Una habilidad que nunca se ejecutó dice No se usa, que es la forma más rápida de encontrar una cuyos disparadores son demasiado estrechos.',
      },
      'Search skills': {
        name: 'Buscar habilidades',
        text: 'Filtra la lista por nombre y descripción mientras escribes. Es solo un filtro: las habilidades no cambian al buscar.',
      },
      'Available in (All workspaces / one)': {
        name: 'Disponible en (todos los espacios de trabajo / uno)',
        text: 'Todos los espacios de trabajo deja que la habilidad se aplique en todas partes. Un espacio de trabajo la limita a ese proyecto, para que una regla sobre sus convenciones no te siga a otro proyecto.',
      },
      'New skill': {
        name: 'Nueva habilidad',
        text: 'Escribe una habilidad aquí: un nombre, una descripción, las palabras o situaciones que deben activarla y las instrucciones en sí. Las instrucciones son lo que lee el modelo cuando la aplica, así que se escriben como indicaciones, no como un resumen.',
      },
      'About this skill (?)': {
        name: 'Acerca de esta habilidad (?)',
        text: 'Explica qué hace la habilidad y cuándo se ejecuta, con sus frases de activación. Las instrucciones están en su editor.',
      },
      'Add skill': {
        name: 'Agregar habilidad',
        text: 'Trae una habilidad desde una carpeta o un archivo de este equipo, para habilidades escritas en otro lugar. Comunidad enumera habilidades publicadas para Nostroma e instala la que elijas.',
      },
      'Editing and deleting': {
        name: 'Editar y eliminar',
        text: 'Una habilidad se puede editar en cualquier momento; el cambio se aplica desde el siguiente mensaje. La lista sigue la carpeta de habilidades, así que una habilidad eliminada de esa carpeta sale de la lista; la app no guarda una segunda copia.',
      },
    },
  },
  tasks: {
    title: 'Tareas',
    intro: 'Trabajo que se ejecuta con un horario, estés atento o no.',
    items: {
      'Board and list': {
        name: 'Tablero y lista',
        text: 'El tablero agrupa las tareas por lo que necesitan de ti; la lista son las mismas tareas en orden de programación. Ambos abren el mismo editor, así que la vista es una preferencia, no un conjunto distinto de tareas.',
      },
      'New task': {
        name: 'Nueva tarea',
        text: 'Una tarea es un prompt, la carpeta en la que trabaja y cuándo se ejecuta. Escribirla es como escribir un mensaje: di cómo se ve terminada, porque no habrá nadie para responder una pregunta.',
      },
      Schedule: {
        name: 'Horario',
        text: 'Con qué frecuencia se ejecuta la tarea: una vez, cada hora, cada día o en días concretos. El resumen junto al campo dice la próxima ejecución en palabras sencillas, para que una zona horaria equivocada o un cada-minuto accidental se vean antes de guardar.',
      },
      'Run now': {
        name: 'Ejecutar ahora',
        text: 'Ejecuta la tarea una vez, de inmediato, sin cambiar su horario. Útil para comprobar una tarea nueva antes de dejarla correr sola.',
      },
      'Enable, edit, delete': {
        name: 'Activar, editar, eliminar',
        text: 'Un reloj junto a la tarea indica que está desactivada: sigue en la lista pero no se ejecutará. El lápiz la abre para editar, y la papelera la elimina tras una confirmación. Una tarea en ejecución debe detenerse antes de poder editarla o eliminarla.',
      },
      'Where results go': {
        name: 'Dónde van los resultados',
        text: 'Cada ejecución guarda su propio resultado: la respuesta, los archivos que cambió y cualquier error. Abre el resultado desde la tarea o continúalo en un chat nuevo para que el asistente conserve el mismo contexto.',
      },
    },
  },
  monitor: {
    title: 'Monitor',
    intro: 'Lo que hace el equipo mientras responde.',
    items: {
      Now: {
        name: 'Ahora',
        text: 'La banda superior dice qué hace el motor ahora mismo: su fase, el modelo cargado y la tarjeta en la que corre, y las tres cifras que más se mueven. La barra de debajo muestra cuánto de la respuesta está escrita. Cuando no corre nada, dice que espera una solicitud. Cada panel lleva su nombre escrito en vertical en el margen izquierdo.',
      },
      Speed: {
        name: 'Velocidad',
        text: 'La velocidad de generación y la de entrada son las dos cifras grandes. El gráfico de al lado guarda el último minuto de ambas, y al pasar el cursor se lee el valor de ese momento. El primer token, la caché reutilizada y el número de solicitudes están bajo el gráfico, con la fuente de las cifras junto al título.',
      },
      'System health': {
        name: 'Estado del sistema',
        text: 'Uso de la tarjeta gráfica, memoria, temperatura, energía, contexto y caché en un panel. Cada fila tiene una barra y una marca del límite de la tarjeta, para que una lectura cerca del límite se vea antes de ser un problema. Un valor que la tarjeta no puede informar muestra No disponible, no un cero. Detalles abre los paneles de modelo, caché y MCP. Dos gráficas de línea bajo las filas guardan el último minuto de la carga y la temperatura de la tarjeta gráfica.',
      },
      'Expert routing': {
        name: 'Enrutado de expertos',
        text: 'Un diagrama de dónde salieron los expertos enrutados de las últimas solicitudes: memoria de la tarjeta gráfica, el enlace PCIe o el procesador y la memoria del sistema. Las tres barras muestran la última solicitud y se mueven mientras el modelo lee o escribe; las barras pequeñas guardan una columna por solicitud terminada, la más nueva a la derecha. Las cifras vienen del motor cuando informa de dónde se sirvió cada consulta.',
      },
      'Recent requests': {
        name: 'Solicitudes recientes',
        text: 'Cada solicitud es una fila: hora, estado, tokens de salida y velocidad. Elige una fila para abrirla: tokens de prompt y de salida, tokens reutilizados, la fuente de las cifras y, si falló, el error. Todas y Errores filtran la lista, y Mostrar todas agrega el resto.',
      },
      'This computer': {
        name: 'Este equipo',
        text: 'La franja bajo las solicitudes muestra el uso del procesador, la RAM del sistema, las lecturas de disco y la energía consumida desde que arrancó la app. Cada una viene de la misma lectura que usa el panel de salud.',
      },
      Cost: {
        name: 'Costo',
        text: 'Cuando se define un precio de la electricidad en Ajustes, Detalles bajo Modelo agrega lo que costó la tarjeta gráfica desde que arrancó la app. Deja el precio vacío y el costo queda oculto.',
      },
      Screenshot: {
        name: 'Captura',
        text: 'La cámara de arriba a la derecha guarda la pantalla como imagen, con el modelo, la hora y las mismas tablas y cifras.',
      },
    },
  },
  settings: {
    title: 'Ajustes',
    intro: 'Cada panel y lo que deciden sus campos. Ajustes se abre como página completa desde la barra lateral, con un índice a la izquierda.',
    items: {
      'Appearance: Reset': {
        name: 'Apariencia: Restablecer',
      },
      GitHub: {
        name: 'GitHub',
      },
      'Appearance → General: Language': {
        name: 'Apariencia → General: Idioma',
        text: 'El idioma de la interfaz y de las palabras del propio asistente. Se aplica de inmediato; un idioma cuyo catálogo aún no se descargó muestra inglés hasta que llega.',
      },
      'Appearance → General: While an answer is being written': {
        name: 'Apariencia → General: Mientras se escribe una respuesta',
        text: 'Qué hace Enter cuando envías mientras una respuesta todavía se está transmitiendo. Esperar deja tu texto en el cuadro; Enviar después de la respuesta lo pone en cola; Interrumpir detiene la respuesta y envía la tuya ahora.',
      },
      'Appearance → General: Sound when work finishes': {
        name: 'Apariencia → General: Sonido al terminar un trabajo',
        text: 'Un sonido breve cuando termina una respuesta larga o una tarea, para no tener que vigilar un trabajo lento. Una respuesta rápida mientras miras la ventana no suena; el trabajo largo y el que termina en segundo plano sí.',
      },
      'Appearance → General: Retro sounds': {
        name: 'Apariencia → General: Sonidos retro',
        text: 'Sonidos retro breves para clics, menús, acciones y las expresiones de Nono. Empiezan apagados hasta que los activas.',
      },
      'Appearance → General: Notify me when Nostroma needs an answer': {
        name: 'Apariencia → General: Avisarme cuando Nostroma necesite una respuesta',
        text: 'Una notificación de escritorio cuando el asistente espera una aprobación y Nostroma está en segundo plano. Es lo que hace usable el modo Manual mientras trabajas en otra cosa.',
      },
      'Appearance → General: Minimise to tray': {
        name: 'Apariencia → General: Minimizar a la bandeja',
        text: 'Cerrar la ventana mantiene Nostroma en ejecución, junto al reloj. Salir desde el menú de la bandeja lo detiene. El ajuste se aplica la próxima vez que arranca la app.',
      },
      'Appearance → General: App port': {
        name: 'Apariencia → General: Puerto de la app',
        text: 'El puerto que usan la ventana y la dirección local. Déjalo vacío para que la app elija uno libre (47831 cuando está libre). Se aplica en el próximo arranque, y cambiarlo no mueve tus datos.',
      },
      'Appearance → General: Electricity price': {
        name: 'Apariencia → General: Precio de la electricidad',
        text: 'El precio de un kilovatio-hora, usado para mostrar cuánto costó ejecutar una respuesta. Déjalo vacío para ocultar el costo en todas partes.',
      },
      'Appearance → General: Keyboard shortcuts': {
        name: 'Apariencia → General: Atajos de teclado',
        text: 'Abre el editor de atajos. Cada acción puede recibir otra combinación, y un atajo que choca con uno existente se informa en vez de ganar en silencio.',
      },
      'Appearance → General: Start dev server automatically': {
        name: 'Apariencia → General: Arrancar el servidor de desarrollo automáticamente',
        text: 'Al abrir el área de trabajo en un proyecto con script dev, su servidor se arranca solo. Activado por defecto; desactívalo aquí para arrancarlo solo con el botón Arrancar el servidor de desarrollo.',
      },
      'Appearance → Reading & focus: Font, Reading size, Spacing': {
        name: 'Apariencia → Lectura y concentración: Fuente, Tamaño de lectura, Espaciado',
        text: 'La tipografía, el tamaño del texto de la conversación y el aire entre líneas. Solo cambian la conversación; la interfaz conserva su propio tamaño.',
      },
      'Appearance → Reading & focus: Interface size': {
        name: 'Apariencia → Lectura y concentración: Tamaño de la interfaz',
        text: 'Escala todos los controles, menús y etiquetas. Úsalo en una pantalla grande o cuando la ventana está lejos; el tamaño de lectura es independiente, así que agrandar uno no agranda todo.',
      },
      'Appearance → Reading & focus: Appearance': {
        name: 'Apariencia → Lectura y concentración: Apariencia',
        text: 'El tema. Sistema sigue al equipo; los temas con nombre (Claro, Oscuro, Matrix, Solarized, Norton Commander, E-ink) lo fijan solo para Nostroma.',
      },
      'Appearance → Reading & focus: Background': {
        name: 'Apariencia → Lectura y concentración: Fondo',
        text: 'La pared detrás de la conversación: la de la app, una imagen de la carpeta de fondos o una que elijas. La imagen se copia a la carpeta de la app, así que mover el original no la rompe.',
      },
      'Appearance → Reading & focus: Motion, Transparency': {
        name: 'Apariencia → Lectura y concentración: Movimiento, Transparencia',
        text: 'Cuánto se anima la interfaz y si las superficies son sólidas o dejan pasar la pared. Reducir el movimiento también silencia las transiciones del compositor.',
      },
      'Appearance → Reading & focus: CRT effect': {
        name: 'Apariencia → Lectura y concentración: Efecto CRT',
        text: 'Líneas de barrido y un viñeteado suave sobre toda la ventana, en todos los temas. Activado por defecto.',
      },
      'Appearance → Reading & focus: Focus reading, Show Nono, Quiet Nono': {
        name: 'Apariencia → Lectura y concentración: Lectura sin distracciones, Mostrar a Nono, Nono en reposo',
        text: 'Lectura sin distracciones es lo que deja el modo de concentración en pantalla. Mostrar a Nono oculta o muestra el pequeño compañero del asistente. Nono en reposo lo deja quieto: sin parpadeos, sin mirar alrededor y sin respirar mientras llega una respuesta. No silencia los consejos; usa Silencio durante una hora, Horario de silencio u Ocultar este consejo.',
      },
      'Appearance → Reading & focus: Nono settings': {
        name: 'Apariencia → Lectura y concentración: Ajustes de Nono',
        text: 'Abre un diálogo desplazable con los controles de Nono, todas las expresiones que puede hacer y todos los consejos que ha mostrado. Los controles de abajo están dentro del diálogo.',
      },
      'Appearance → Reading & focus: Nono: Put Nono back': {
        name: 'Apariencia → Lectura y concentración: Nono: Devolver a Nono a su sitio',
        text: 'Devuelve a Nono al borde del chat después de que lo arrastraste a otro lugar.',
      },
      'Appearance → Reading & focus: Nono: Silence for an hour': {
        name: 'Apariencia → Lectura y concentración: Nono: Silencio durante una hora',
        text: 'Impide que Nono diga consejos y comentarios durante una hora y mantiene su cara visible. Mientras está en silencio, el botón dice Reanudar a Nono y muestra la hora a la que vuelve.',
      },
      'Appearance → Reading & focus: Nono: Quiet hours': {
        name: 'Apariencia → Lectura y concentración: Nono: Horario de silencio',
        text: 'Impide que Nono diga consejos y comentarios entre las horas Desde y Hasta y mantiene su cara visible. Deja ambas vacías para desactivarlo.',
      },
      'Appearance → Reading & focus: Nono: Corner': {
        name: 'Apariencia → Lectura y concentración: Nono: Esquina',
        text: 'Elige dónde se sienta Nono en el chat: Abajo o Arriba.',
      },
      'Appearance → Reading & focus: Nono: Reset Nono': {
        name: 'Apariencia → Lectura y concentración: Nono: Restablecer Nono',
        text: 'Olvida los consejos que Nono ocultó o usó, lo que ya dijo y dónde se sienta, y devuelve cada preferencia a su valor inicial.',
      },
      'Appearance → Reading & focus: Nono: Every tip': {
        name: 'Apariencia → Lectura y concentración: Nono: Todos los consejos',
        text: 'Muestra todos los consejos que puede enseñar Nono, cada uno con su interruptor Ocultar este consejo o Mostrar este consejo. Un consejo oculto no se vuelve a mostrar.',
      },
      'Appearance → Reading & focus: Nono: Expressions': {
        name: 'Apariencia → Lectura y concentración: Nono: Expresiones',
        text: 'Todas las expresiones que puede hacer Nono: Inactivo, Curioso, Pensando, En espera, Hecho, Contento, Ups, Triste, Molesto y Tiene algo que decir, el halo y la bombilla cuando tiene un consejo o una pregunta.',
      },
      'Appearance → Reading & focus: Nono: Moments': {
        name: 'Apariencia → Lectura y concentración: Nono: Los gestos',
        text: 'Los ocho gestos que hace Nono por su cuenta: Parpadeo, Sueño, Guiño, Leer, Escribiendo, Comprobando, Búsqueda y Ayudante.',
      },
      'Models provider': {
        name: 'Proveedor de modelos',
        text: 'Las conexiones de modelos y sus claves. Cada conexión agrega sus modelos al selector del chat, donde se elige el modelo de un chat. La clave se guarda en este equipo y nunca se vuelve a mostrar completa; reemplazarla es pegar sobre la máscara.',
      },
      Tools: {
        name: 'Herramientas',
        text: 'Los programas locales y servidores HTTP que el asistente puede llamar como herramientas, cada uno activado o desactivado. Una herramienta solo llega a las carpetas y direcciones indicadas en su propia configuración.',
      },
      'Project checks': {
        name: 'Comprobaciones del proyecto',
        text: 'Después de que el asistente cambie un archivo, ejecuta las comprobaciones que tu proyecto ya define y lee el resultado. Está activado por defecto; desactívalo en Ajustes → Herramientas. Un turno que cambia código no puede cerrarse como verificado sin una comprobación superada reciente.',
      },
      'Editor diagnostics': {
        name: 'Diagnóstico del editor',
        text: 'Después de que el asistente cambie un archivo TypeScript, JavaScript o Python, el editor lo comprueba y muestra los errores. Para Python usa pylsp o pyright si hay uno instalado. Cada comprobación corre en un sandbox de solo lectura: puede leer archivos, pero no puede escribirlos. Desactivado por defecto; actívalo en Ajustes → Herramientas. Si no se encuentra un editor, el turno continúa y lo indica.',
      },
      'Automatic visual check': {
        name: 'Chequeo visual automático',
        text: 'Después de que el asistente cambie un archivo de estilos o de página, Nostroma abre la página del proyecto en el navegador y agrega al turno una imagen de antes y otra de después. Abre el index.html de la raíz del proyecto. Desactivado por defecto; actívalo en Ajustes → Herramientas. Si falta el navegador o la página, el turno continúa y lo indica.',
      },
      'Helper worktrees': {
        name: "Worktrees de los helpers",
      },
      'Helper commits': {
        name: "Commits de helpers",
      },
      'Recommended coding tools': {
        name: "Herramientas recomendadas para programar",
        text: "Un botón en los ajustes de herramientas enciende el diagnóstico del editor, el chequeo visual automático, los worktrees de helpers y los commits de helpers, y mantiene encendidas las comprobaciones del proyecto. No apaga nada. Cada interruptor se puede cambiar por separado.",
      },
      'Structured plans': {
        name: "Planes estructurados",
        text: "Permite al asistente escribir y actualizar un plan en el panel de planes compartido mientras trabaja. Está desactivado por defecto; actívalo en Ajustes → Herramientas. Manual pregunta antes de cambiar el plan y el modo Plan lo rechaza.",
      },
      'GitHub: OAuth App client ID': {
        name: 'GitHub: ID de cliente de la OAuth App',
        text: 'El ID de cliente de la OAuth App registrada para Nostroma. Activa Device Flow en esa aplicación; el secreto de cliente no se usa ni se guarda. Cada perfil guarda su propio inicio de sesión.',
      },
      Storage: {
        name: 'Almacenamiento',
        text: 'Dónde viven los modelos, los chats y los archivos descargados, cuánto espacio ocupan y cómo moverlos a otra carpeta o unidad. Cambiar directorio abre el campo Ruta del directorio y Elegir carpeta abre la ventana de carpetas del sistema para elegirla. Al mover, primero copia y cambia cuando la copia está completa. Bajo cada nombre de la lista de modelos descargados está su ID exacto del modelo, como en Modelos.',
      },
      'AppContainer toolchain cache': {
        name: 'Caché de toolchains de AppContainer',
        text: 'En Windows, esta parte de Almacenamiento muestra las copias de Node y Python que usan los comandos aislados, con su tamaño y cantidad de archivos. Comprobar caché vuelve a leer el caché. Borrar caché pide confirmación y luego elimina las copias; los comandos del agente en curso deben terminar primero, y el siguiente comando aislado reconstruye el caché. Los proyectos, chats y archivos de modelos no se cambian.',
      },
      Engine: {
        name: 'Motor',
        text: 'Los motores instalados, sus backends y la comprobación de actualizaciones del motor. Aquí se instala para otra tarjeta gráfica o se reinstala tras cambiar de controlador.',
      },
      Server: {
        name: 'Servidor',
        text: 'La dirección compatible con OpenAI y la clave que usan otras apps, el túnel que la expone fuera de este equipo y las solicitudes atendidas. La dirección se copia con un clic; la clave se puede mostrar y reemplazar.',
      },
      Phone: {
        name: 'Teléfono',
        text: 'Empareja este equipo con la app de Android de Nostroma. Inicia el emparejamiento para mostrar un código QR y un código de 6 dígitos; el teléfono podrá usar tu modelo cargado y leer y escribir tus chats aquí. Los teléfonos conectados aparecen en una lista y se pueden revocar desde el mismo panel. Mantén el emparejamiento activo mientras usas el teléfono.',
      },
      'App guide': {
        name: 'Guía de la aplicación',
        text: 'Abre este manual: una fila por cada pantalla, botón y opción, con búsqueda, secciones plegables y Expandir todo o Contraer todo. También es donde se puede volver a ver el recorrido con Nono.',
      },
      About: {
        name: 'Acerca de',
        text: 'Muestra el logotipo de Nostroma, quién la creó y cuándo, la versión de la app y la comprobación de actualizaciones de la app. Buscar actualizaciones consulta en GitHub la última versión publicada, y cuando hay una versión nueva aparece un aviso con un enlace Descargar. La privacidad va aparte y tiene tres bloques cortos: qué queda en este equipo, qué sale solo si eliges un modelo de API o un túnel, y qué guardan los registros y las herramientas. Una línea en el bloque Privacidad indica que las actualizaciones del motor están en Ajustes > Motor.',
      },
    },
  },
  profiles: {
    title: 'Perfiles',
    intro: 'Más de una persona, o más de una forma de trabajar, en una misma instalación. Se gestionan en Ajustes → Perfiles; la barra lateral muestra quién está trabajando ahora.',
    items: {
      'What a profile holds': {
        name: 'Qué guarda un perfil',
        text: 'Sus propios chats, espacios de trabajo, ajustes y modelos, en su propia carpeta. El trabajo de un perfil no se ve desde otro, y eso lo hace útil para un equipo compartido o para separar el trabajo de los proyectos personales.',
      },
      Switching: {
        name: 'Cambiar de perfil',
        text: 'Elegir otro perfil se aplica la próxima vez que arranca Nostroma: la app lo dice al elegirlo, porque las ventanas abiertas todavía pertenecen al perfil actual.',
      },
      Password: {
        name: 'Contraseña',
        text: 'Un perfil se puede proteger con una contraseña. El host la pide antes de mostrar nada, así que el bloqueo no es una pantalla que la página pueda saltarse. Si se olvida, el perfil no se puede abrir; no hay recuperación.',
      },
      Delete: {
        name: 'Eliminar',
        text: 'Eliminar un perfil borra su carpeta con todo lo que contiene. La confirmación indica el perfil y lo que se irá, y solo se pueden borrar los perfiles creados aquí; el predeterminado no se puede.',
      },
    },
  },
};
