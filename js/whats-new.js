// ============================================================================
// Novedades de Chusy (v67): lo que cada versión trae, escrito para quien USA la
// app (no para quien la programa), y la lógica de quién debe enterarse de qué.
//
// CÓMO SE AÑADE UNA NOVEDAD: una entrada nueva ARRIBA de RELEASES con el número
// de versión (`id`, el de Chusy-N.zip: tiene que ser MAYOR que todos los
// anteriores), su fecha, un título corto y una o varias frases (`items`).
// Al publicar esa versión, cada persona recibe UNA notificación en la campana
// («Novedades de Chusy») la próxima vez que entra, y la lee con un clic; también
// se puede releer desde el menú del nombre → «Novedades de Chusy». Una versión
// sin nada que contar a nadie (un arreglo interno) no necesita entrada.
//
// Quién ve qué: cada cuenta guarda en su perfil `newsSeen` (el id de la última
// versión de la que ya se le avisó) y solo se le avisa de las posteriores. Una
// cuenta creada DESPUÉS de la fecha de una versión no se entera de ella — para
// una persona nueva no es una novedad. (Las cuentas que ya existían cuando se
// estrenó esta función no tienen `newsSeen`, y por eso se avisa a todas las
// anteriores a la fecha de cada entrada.)
//
// Este archivo es puro (sin Firebase ni DOM); quien escribe la notificación es
// announceNews en data/notifications.js, y quien la enseña, el modal
// components/whats-new-modal.js.
// ============================================================================
import { toDate } from "./utils.js";

export const RELEASES = [
  {
    id: 108,
    date: "2026-12-17",
    title: "Copia de seguridad semanal en Drive y transición suave del cubo",
    items: [
      "Nueva copia de seguridad automática y restaurable en Google Drive (menú del administrador → «Copias de seguridad»): guarda la base de datos entera (proyectos, tareas con sus comentarios, etiquetas, piezas y notas del visor, papelera y ajustes) y una copia de todos los archivos adjuntos. La lanza sola, cada 7 días, el primer administrador que abre Chusy; también se puede hacer a mano. Se conservan las últimas 12.",
      "Restaurar desde una copia: eliges qué recuperar (o un solo proyecto), «solo lo que falta» o «volver a como estaba», y los archivos cuyo original se haya borrado se recuperan de la copia.",
      "El cubo de vistas, los botones de vista y los atajos mueven ahora la cámara con una transición suave en lugar de saltar (se corta si tocas el 3D y se respeta «reducir movimiento» del sistema).",
    ],
  },
  {
    id: 107,
    date: "2026-12-16",
    title: "Lista de materiales como ventana suelta y «Abrir Ubicación» en la cabecera",
    items: [
      "La ventana de la lista de materiales del visor 3D ya no está anclada al recuadro del 3D: es una ventana suelta que se mueve y se redimensiona por toda la pantalla (sigue saliendo pegada a la derecha del visor y recuerda dónde la dejaste).",
      "En las tareas y en las ofertas, el botón «📂 Abrir Ubicación» sube a la cabecera, junto al botón de negrita, para tenerlo más a mano. En una oferta abre lo que haya escrito en su Ubicación; en una tarea, la Ubicación del proyecto (si la tiene).",
    ],
  },
  {
    id: 106,
    date: "2026-12-16",
    title: "Visor 3D: cubo de vistas como el de Inventor, separar solo una pieza, lista de materiales movible y gestos",
    items: [
      "El cubo de vistas se puede girar arrastrándolo y cada cara tiene 9 zonas: el centro va a la cara, los bordes a la vista de la arista y las esquinas a la vista diagonal. Alrededor, flechas ▲▼◀▶ para pasar a la cara contigua y ↺ ↻ para girar la vista 90º (⌂ vuelve a la isométrica).",
      "Nuevo «↔ Separar» en la ficha de la pieza o subconjunto elegido (o tecla E): lo separas del resto arrastrando una flecha de color sobre la pieza o con el deslizador, hacia fuera o por X, Y o Z. El resto del conjunto se queda montado y puedes separar varias; «↩» las devuelve a su sitio.",
      "La lista de materiales se mueve (arrastra su cabecera) y se redimensiona (sus bordes y esquinas); recuerda dónde la dejaste y un doble clic en la cabecera la devuelve a su sitio. Quitamos las columnas «Vol. cm³» y «kg total» de la tabla (Copiar y CSV las siguen llevando).",
      "En una tablet el botón «⌨ Atajos» pasa a «✋ Gestos» y enseña los gestos con los dedos del visor (y un enlace para ver los atajos de teclado).",
    ],
  },
  {
    id: 105,
    date: "2026-12-16",
    title: "Tablet: aviso en vez de cierres con piezas sin malla, y las mallas se preparan solas",
    items: [
      "En una tablet, una pieza pesada de Drive que aún no tiene malla precalculada ya no se lee a ciegas (la página se cerraba sola): se avisa y puedes elegir «Leerla igualmente».",
      "Cuando alguien abre desde un ordenador una pieza de Drive sin malla, la malla se prepara sola en segundo plano y después la tablet la abre al instante.",
      "Las mallas anteriores se completan con las descripciones y los subconjuntos: lo hace el administrador al entrar (aunque hiciera otra revisión hace poco) y también cualquiera que abra la pieza desde un ordenador. La descripción aparece la siguiente vez que se abre.",
    ],
  },
  {
    id: 104,
    date: "2026-12-15",
    title: "Visor 3D: subconjuntos que se pueden abrir y elegir, lista de materiales por niveles con descripción y botones por categorías",
    items: [
      "Los subconjuntos de un ensamblaje ya no son un bloque: en la pestaña «Piezas» y en la lista de materiales se abren y ves las piezas (y los subconjuntos) que los componen. Funciona también con las mallas que descarga la tablet.",
      "En el 3D, al elegir una pieza se ve de qué subconjunto es («Dentro de: …») y con «⬆ Subconjunto» (o la tecla U) eliges el conjunto entero. En la pestaña «Conjunto» puedes hacer que un clic elija directamente el subconjunto.",
      "Aparece la descripción de cada pieza y conjunto (la que viaja dentro del STEP) en la lista de piezas, en la ficha, en el buscador y en la lista de materiales.",
      "«📋 Lista de materiales»: por niveles (cada subconjunto con sus piezas debajo, con su peso) o plana. Un clic en una fila la enseña en el 3D, que sigue visible a la izquierda.",
      "Los botones del visor se agrupan en pestañas (Vista, Estilo, Medir, Conjunto, Herramientas) y se pueden plegar con ▴ para dejar más sitio al 3D.",
      "Las mallas 3D ya calculadas se vuelven a calcular una vez (el administrador lo hace solo al entrar) para recoger los subconjuntos y las descripciones; mientras tanto esas piezas se abren leyendo el STEP, como siempre.",
    ],
  },
  {
    id: 103,
    date: "2026-12-15",
    title: "Piezas 3D sin cierres en tablets: la malla se calcula una vez en un ordenador y la tablet solo la descarga",
    items: [
      "Tablets e iPads: los ensamblajes grandes ya no cierran la página. Cada STEP lleva ahora una malla ya calculada (se guarda en Drive, en la carpeta «Mallas 3D») y la tablet la descarga y la dibuja sin leer el STEP, que es lo que agotaba la memoria.",
      "También en el ordenador la pieza se abre antes: se baja menos y no hay que leer el STEP cada vez. «Calidad alta» sigue leyendo el STEP completo, con todo el detalle.",
      "Al subir un STEP desde un ordenador, su malla se calcula sola en segundo plano (abajo aparece un aviso mientras tanto, con un botón para detenerlo).",
      "Administración: al entrar, el administrador revisa los STEP que ya estaban subidos y calcula la malla de los que no la tienen (también a mano, en «Archivos en Google Drive» → «Mallas 3D para las tablets»). Mientras no esté calculada, esa pieza se abre como hasta ahora.",
    ],
  },
  {
    id: 102,
    date: "2026-12-11",
    title: "Visor 3D en tablets sin cierres, lista de piezas, captura, notas en el 3D, atajos, peso estimado y sombreado opcional",
    items: [
      "Tablets e iPads: si al abrir un ensamblaje pesado la página se recargaba sola por falta de memoria, ahora el visor lo detecta, abre la pieza con una malla más simplificada (hasta que quepa) y avisa de ello. En tablets se usa una malla más ligera desde el principio, menos memoria gráfica y no se ofrece «Calidad alta» en piezas pesadas.",
      "«📋 Lista de piezas» (despiece): agrupa las piezas iguales (Tornillo ×40) con sus medidas y, con el material elegido, su peso. Se copia y se pega en Excel o se descarga como CSV.",
      "«📷 Captura»: copia o descarga una imagen PNG de lo que ves (con cotas y notas, y el nombre de la pieza y la fecha) y se puede adjuntar a la tarea.",
      "«📌 Nota»: deja una nota clavada en un punto de la pieza, ligada a la tarea; quien abra el visor la ve como un marcador numerado y puede resolverla. Hay que publicar las reglas de Firestore nuevas.",
      "Atajos de teclado (pulsa ? para verlos) y buscador de piezas dentro del 3D (/ o Ctrl+K): escribes el nombre, se elige la pieza y la cámara se acerca a ella.",
      "Pestaña «Masa»: peso, volumen, superficie y centro de gravedad estimados con el material que elijas (acero, aluminio, inox…), de todo lo que se ve o de la pieza elegida.",
      "«Sombreado (AO)»: oscurece los huecos y las esquinas para leer mejor las formas; se activa y desactiva (apagado de serie).",
      "Las piezas pesadas se leen y se dibujan algo más rápido.",
    ],
  },
  {
    id: 101,
    date: "2026-12-10",
    title: "Visor 3D: piezas transparentes, explosionado, elegir con un clic, sección mejorada, ortográfica, cubo de vistas, ratón 3D y táctil",
    items: [
      "Piezas transparentes: el botón «◌» de cada pieza o conjunto en la pestaña «Piezas» las deja translúcidas (con deslizador de transparencia), y «◎ Ver solo esta» deja el resto transparente (o oculto, a tu elección). Los clics y las medidas atraviesan lo transparente.",
      "Explosionado: un deslizador separa las piezas del ensamblaje desde el centro para ver cómo se monta.",
      "Elegir una pieza con un clic (o un toque) en el 3D: se resalta en azul, sale su ficha con el nombre y las medidas, y se puede ocultar, poner transparente o ver sola. Con el ratón quieto sobre una pieza sale su nombre.",
      "Sección mejorada: tapa de color en la zona cortada, una bolita naranja para arrastrar el plano con el ratón y «🎯 Por una cara» para cortar por una cara plana que elijas.",
      "Vista ortográfica además de perspectiva (botón «Perspectiva / Ortográfica») y un cubo de vistas en la esquina que gira con la cámara: pulsa una cara para ir a esa vista (frontal, trasera, planta, inferior, derecha e izquierda).",
      "Ratón 3D de 3Dconnexion: botón «🖲 Ratón 3D» (en Chrome o Edge) para mover la cámara con tu SpaceMouse, con ajustes para invertir cada movimiento. Sin probar todavía con el aparato.",
      "Táctil (tablet): botones y controles más grandes, un dedo gira, dos dedos acercan y desplazan, toca para elegir o medir y doble toque en el vacío ajusta la vista.",
    ],
  },
  {
    id: 100,
    date: "2026-12-05",
    title: "Visor 3D: las piezas con sus colores originales y un selector de color",
    items: [
      "El visor 3D puede enseñar las piezas con los colores que tienen en el STEP (los de la pieza y los de cada cara), en vez de todo en gris.",
      "Nuevo selector «Color» en la barra del visor: «Gris» (como hasta ahora), «Colores del STEP» o «Cada pieza de un color», que da un color distinto a cada pieza del ensamblaje para distinguirlas mejor.",
      "Si el STEP trae colores, se abre directamente con ellos; si no los trae, o solo tiene una pieza, esa opción sale apagada con el motivo. Se recuerda lo que elijas.",
    ],
  },
  {
    id: 99,
    date: "2026-12-04",
    title: "La animación del logo de Chusy da la bienvenida en la pantalla de acceso",
    items: [
      "Al abrir Chusy sin sesión iniciada, el logo se dibuja con su animación (la cinta que forma la «C», «CHUSY» y «GESTIÓN DE TAREAS») en la parte de arriba de la tarjeta de acceso. Se ve una sola vez y se queda en el logo completo.",
      "Si tu equipo tiene activado «reducir movimiento», verás directamente el logo final, sin animación.",
    ],
  },
  {
    id: 98,
    date: "2026-12-03",
    title: "Visor 3D con sección y piezas de ensamblaje, filtro en el Archivo, Propiedades del proyecto unificadas y conversión a .STP en todas las subidas",
    items: [
      "Nuevo botón «✂️ Sección» en el visor 3D: corta la pieza con un plano (eje X, Y o Z), lo mueves con una barra y puedes invertir el lado. El interior de lo cortado se ve en naranja y puedes seguir midiendo sobre lo que queda a la vista.",
      "En los STEP de ensamblajes aparece la pestaña «Piezas» con el árbol del conjunto: el ojo oculta o muestra una pieza, un subconjunto o todos los tornillos iguales de una vez; «◎» deja solo esa pieza; también hay buscador, «Todo», «Nada», «Invertir» y «Deshacer».",
      "«🖱 Ocultar pieza con clic»: haces clic en una pieza del 3D y desaparece, para llegar a lo que tapa. «👁 Mostrar todo» las recupera.",
      "Las piezas de ensamblajes que ya habías abierto se leen otra vez la primera vez (para guardar su estructura); después vuelven a abrirse al instante.",
      "En «Archivo» hay un cuadro de texto arriba para filtrar los proyectos archivados (por nombre, ID, comercial, ubicación…).",
      "«Editar proyecto» y «Propiedades» son ahora una sola ventana, «Propiedades del proyecto» (nombre, icono, color y datos). Se abre con clic derecho en la barra lateral y en el Archivo, y con el nuevo botón «Propiedades» de la barra superior del proyecto.",
      "Al subir un .ipt o .iam desde «Subir piezas» del Visualizador de piezas también se crea el .STP automáticamente, igual que al adjuntarlo a una tarea (y se sube junto con la pieza).",
    ],
  },
  {
    id: 97,
    date: "2026-12-01",
    title: "Chusy más ágil al abrir y más cómodo de usar: responsables por departamento, ventanas con teclado, aviso sin conexión y retoques visuales",
    items: [
      "Al entrar, Chusy ya no se repinta una y otra vez mientras van llegando los datos: se pinta de una vez y se nota más fluido, sobre todo con muchos proyectos.",
      "Al asignar tareas, la gente sale agrupada por departamento en desplegables (Diseño, Técnicos, Producción, Almacén…): abres el departamento y eliges dentro. Vale en el modal de tarea, en la asignación de varias tareas a la vez, en Creación Rápida y en los desplegables de etapa; se abre solo tu departamento y los que ya tienen a alguien elegido.",
      "Las ventanas (tarea, proyecto, propiedades…) mantienen el teclado dentro: con Tab ya no te vas a lo que hay detrás y, al cerrarlas, el cursor vuelve a donde estabas.",
      "Si se corta la conexión aparece abajo un aviso «Sin conexión»: puedes seguir viendo lo último que cargó Chusy y tus cambios se envían solos cuando vuelve la red.",
      "Retoques visuales: casillas y controles con el color de Chusy, barras de desplazamiento más visibles (con el estilo estándar del navegador), una animación suave mientras carga, cifras alineadas en tablas y Gantt, y botones que se hunden un poco al pulsarlos.",
      "En móvil y tablet, la barra del navegador toma el color del tema que tengas elegido.",
    ],
  },
  {
    id: 96,
    date: "2026-11-26",
    title: "Tabla de planos en las ofertas y verificación del plano al convertir en proyecto",
    items: [
      "Ofertas: nueva tabla de planos debajo del histórico de revisiones. Elige el prefijo (PAC, PD, PDP, POC o PPT) y pulsa «Generar plano»: se añade un código como PDP26123A3 (prefijo + ID de la oferta + versión de la oferta en ese momento). Cada fila tiene su botón 📋 para copiar el código. Para otro plano del mismo tipo en la misma versión, crea antes una versión nueva.",
      "Al convertir una oferta en proyecto, si tiene planos te pide marcar cuál es el verificado: quién lo verificó y cuándo (ya vienen rellenos con el Comercial y la fecha de hoy) y el documento del plano, que se sube ahí mismo. La tabla completa de planos pasa a las Propiedades del proyecto.",
      "Si aceptas sin completar la verificación o sin subir el documento, el proyecto muestra un aviso naranja arriba (y un ⚠️ en la barra lateral) hasta que lo completes con «Completar» o desde Propiedades.",
    ],
  },
  {
    id: 95,
    date: "2026-11-26",
    title: "Ojo para ver la contraseña, menú lateral con la tablet en vertical y fecha de inicio en las ofertas",
    items: [
      "Pantalla de entrada: un ojo dentro del campo de contraseña (también al crear cuenta) para ver lo que estás escribiendo y comprobarlo. Pulsa otra vez para volver a ocultarla; se oculta sola al cambiar de pestaña y al entrar.",
      "Tablet en vertical (y móvil): el botón ☰ de arriba a la izquierda está ahora en TODAS las secciones —Archivo, Papelera, Métricas, Pedidos, Visualizador de piezas, Mis tareas, Línea de tiempo…— y despliega la barra lateral para cambiar de sección o de proyecto sin girar la tablet. Se cierra al elegir algo, al tocar fuera o con Escape.",
      "Ofertas: toda oferta nueva nace con la fecha de inicio igual al día de su creación, la crees como la crees (formulario, Outlook, duplicando, convirtiendo una tarea o importando el histórico). En una oferta nueva el campo «Inicio» ya sale con la fecha de hoy y puedes cambiarla. Una copia de una oferta empieza hoy, y una tarea convertida en oferta empieza el día en que se creó (si ya tenía fecha de inicio, se respeta).",
    ],
  },
  {
    id: 94,
    date: "2026-11-20",
    title: "Visor 3D más rápido con piezas complejas, diámetros por el borde y retoques de Mis tareas",
    items: [
      "Visor 3D con piezas complejas: los ensamblajes pesados se leen en segundo plano (la pestaña no se congela, se ve el tiempo transcurrido y se puede cancelar cerrando el visor). La malla se adapta al tamaño del archivo y el visor enseña primero las piezas grandes («vista simplificada»); la tornillería y las piezas más pequeñas se muestran con el botón «Mostrar todas las piezas». Las medidas siguen siendo exactas.",
      "Visor 3D: la segunda vez que abres la misma pieza en el mismo navegador sale casi al instante (la malla ya leída se guarda en el navegador). Si quieres el aspecto fino de las curvas, el botón «Calidad alta» vuelve a leerla con más detalle.",
      "Visor 3D — ⌀ Diámetro: ya no hay que acertar en la pared interna del agujero. Vale hacer clic en el borde del círculo o cerca de él (unos 12 píxeles), también dentro del hueco por el que se ve el fondo; al pasar el ratón se ilumina el círculo, con su aro y su diámetro.",
      "Visor 3D: el fondo es siempre claro, también con la aplicación en modo oscuro (las piezas grises se distinguen mal sobre fondo oscuro). Las líneas de cota pasan a naranja para verse bien sobre el fondo claro.",
      "Mis tareas: la columna «Proyecto» enseña solo el proyecto (el código está en su propia columna «Código», así lo configura cada persona), y «Comercial» (igual que «Sector» y «Cliente») ya no aparece dos veces en el menú de columnas.",
      "Nuevo departamento «Almacén»: se asigna en «Administrar equipo» y aparece en «Acceso por departamento». Por defecto ve el Visualizador de piezas; Pedidos y las demás secciones se abren desde «Acceso por departamento».",
    ],
  },
  {
    id: 93,
    date: "2026-11-19",
    title: "Mis tareas a tu medida, etiquetas y sugerencias limpias, y diámetros en el visor 3D",
    items: [
      "Mis tareas: el nuevo botón «⚙️ Columnas» te deja elegir qué ver (proyecto u oferta, código, sector, cliente, comercial, tipo, sección, etapa de flujo, proveedor, nº de pedido, estado, fechas, etiquetas y los campos personalizados de los proyectos). Cada persona conserva su propia elección en su navegador, y «Restablecer» vuelve a las de siempre.",
      "Mis tareas: filtros nuevos debajo de la barra — búsqueda instantánea (título, código 26001, proyecto, cliente, proveedor, nº de pedido, etiqueta), tipo o proyecto concreto, sector, comercial, etapa de flujo, proveedor y etiqueta. Solo salen las opciones que hay en TUS tareas.",
      "Etiquetas: en la ventana de la tarea, «✏️ Gestionar etiquetas» muestra cuántas tareas usa cada una (N). Con ✏️ corriges el nombre o el color en todas las tareas a la vez (si ya existe otra con ese nombre, se fusionan sin duplicarse) y con 🗑️ la quitas de todas. Las etiquetas que se quedan sin ninguna tarea desaparecen solas.",
      "Sugerencias al escribir (Comercial y Proveedor): junto a cada sugerencia, ✏️ «Corregir en todo Chusy» cambia el valor mal escrito en todas las tareas, ofertas y proyectos donde esté, y 🗑️ «Quitar sugerencia» deja de proponértelo (y te pregunta si también lo vacía donde aún aparece). Al corregir el último registro con un valor erróneo, deja de sugerirse solo.",
      "Visualizador de piezas: nuevo «⬆ Subir piezas» para subir archivos CAD (.step, .stp, .ipt, .iam) directamente, sin crear una tarea, y enseñárselos al resto del equipo. Quien las sube (o un admin) puede eliminarlas.",
      "Visor 3D: nueva medida «⌀ Diámetro» para agujeros, ejes, redondeos y caras circulares. En «Cara a Cara», los círculos (se iluminan en violeta) se pueden elegir y se mide desde su centro hasta una cara o hasta el centro de otro círculo (distancia entre ejes).",
      "Arreglo: el icono del visor de piezas en la barra lateral queda a la misma altura que el resto.",
      "Importante para el administrador: hay que volver a publicar las reglas de Firestore (firestore.rules) para que funcione «Subir piezas».",
    ],
  },
  {
    id: 92,
    date: "2026-11-14",
    title: "Conversión automática: el STP se crea y se sube solo al subir un .ipt/.iam",
    items: [
      "Al subir un .ipt o .iam sin su .STP, Chusy lo convierte con tu Inventor sin preguntarte (la primera vez te pregunta una sola vez si quieres activarlo) y sube el .STP a la tarea en cuanto está creado. Ya no hay que elegir la ubicación ni pulsar otro botón: el .ipt sube al momento y el .STP aparece solo.",
      "El ayudante recuerda de dónde venía cada archivo: la primera vez de una carpeta puede pedirte que elijas el .ipt; después lo encuentra solo, también los archivos nuevos de esa carpeta. Además mira los archivos recientes de Windows, las carpetas del Explorador que tengas abiertas y la última carpeta del selector del navegador.",
      "En la esquina aparece un aviso con el progreso de cada conversión (buscando, convirtiendo, subido) y, si algo falla, con «Reintentar» y «Subir el .STP a mano». Si no quieres la conversión automática, elige «No convertir nunca» en la pregunta.",
      "Importante: hay que volver a ejecutar Instalar-ConvertirStep.bat (en assets/convertir-step/) en cada PC para actualizar el ayudante. La primera vez, Chrome/Edge pueden pedir permiso para que Chusy hable con tu propio PC («Acceso a la red local»): acepta; si lo denegaste, el aviso te dice cómo permitirlo.",
    ],
  },
  {
    id: 91,
    date: "2026-11-13",
    title: "El convertidor a .STP encuentra el archivo que subes y trabaja como Exportar-IPT",
    items: [
      "«Convertir a .STEP en mi PC» ya no busca el archivo en la carpeta del proyecto: localiza en tu PC el .ipt/.iam que estás subiendo (por su nombre, tamaño y fecha: lo que tengas abierto en Inventor o hayas elegido hace un momento) y deja el .stp en SU carpeta de origen. Si no lo encuentra, te abre una ventana para que lo elijas.",
      "Corregido el ayudante, que se abría y no hacía nada: ahora trabaja como tu Exportar-IPT.ps1 (PowerShell 5.1 en STA, sin diálogos de referencias sin resolver, traductor STEP AP214), muestra una ventana con el progreso y el motivo si algo falla, y guarda un registro en %LOCALAPPDATA%\\Chusy\\convertir-step.log. Sigue convirtiendo SOLO ese archivo, nunca toda la carpeta. Si Inventor está ocupado o la red no responde, ese paso se salta en vez de quedarse parado, y la ventana dice cuál ha sido.",
      "Importante: hay que volver a ejecutar Instalar-ConvertirStep.bat (en assets/convertir-step/) en cada PC para actualizar el ayudante.",
    ],
  },
  {
    id: 90,
    date: "2026-11-12",
    title: "Visor 3D de piezas: ver y medir archivos STEP, y el nuevo «Visualizador de piezas»",
    items: [
      "Los archivos .step, .stp, .ipt y .iam de una tarea tienen ahora un botón 👁️ («Ver y medir en 3D»). Se abre un visor 3D en el que giras la pieza con el ratón, haces zoom y la desplazas, con vistas rápidas (Isométrica, Frontal, Planta, Perfil, Ajustar a pantalla), aristas CAD, modo alámbrico, rejilla y ejes, y siempre a la vista las medidas totales de la pieza en milímetros (X × Y × Z).",
      "Medición Punto a Punto (clic en el punto A y en el B, con imán a vértices y aristas) y Cara a Cara: clic en una cara y en otra y te da el espesor o la distancia perpendicular entre caras paralelas, la distancia mínima y el ángulo entre ellas. Sirve para medir el espesor de una chapa o la luz entre dos bridas sin abrir Inventor.",
      "Un .ipt o .iam se ve en 3D a través de su .STEP/.STP gemelo (el que se llame igual, en la misma tarea o en el mismo proyecto). Si todavía no lo hay, el visor te ofrece convertir ese archivo a .STEP en tu PC o cargar uno desde tu ordenador al vuelo.",
      "Al subir a una tarea un .ipt o .iam sin su .STEP, Chusy te pregunta: convertirlo en tu PC (PowerShell + Inventor, SOLO ese archivo, nunca toda la carpeta), incluir el .STEP generado y subir todo, o subir solo el archivo de Inventor. Necesita instalar una vez el ayudante de assets/convertir-step/ (como el de «Abrir Ubicación»).",
      "Nueva sección «Visualizador de piezas» en la barra lateral: un buscador de referencias entre todos los archivos CAD subidos (por referencia, nombre de archivo, código de proyecto como 26001, comercial o tarea), con filtros de Proyecto, Sector y Disponibilidad 3D. Cada pieza muestra si ya tiene su modelo 3D STEP listo y se abre y mide con un clic. También puedes abrir un .STEP/.STP suelto de tu ordenador sin subirlo.",
      "Quién ve el «Visualizador de piezas» lo decide un administrador en «Accesos por departamento», junto a «Pedidos». De entrada lo ven Diseño, Técnicos y Producción.",
    ],
  },
  {
    id: 89,
    date: "2026-11-10",
    title: "Cronograma de Pedidos interactivo: columnas a tu medida y fechas arrastrando",
    items: [
      "En el Cronograma de «Pedidos» puedes cambiar el ancho de cualquier columna de la izquierda (Proyecto, Descripción, las opcionales y tus campos personalizados): arrastra el borde derecho de su cabecera. Doble clic en ese borde la devuelve a su ancho de siempre, y «↔ Restablecer anchos», dentro de «⚙️ Columnas», lo hace con todas.",
      "Tus columnas visibles, sus anchos, el modo Tabla/Cronograma, la escala (4/8/12 semanas o todo) y el orden se guardan para ti en este navegador: otra persona que use el mismo ordenador tiene los suyos, y lo que ya tenías configurado no se pierde.",
      "Las barras de los pedidos se mueven y se estiran con el ratón, igual que en la línea de tiempo de los proyectos: arrastra la barra para desplazar el pedido sin cambiar su duración, o sus extremos para cambiar el inicio o el fin. Mientras arrastras ves el nuevo rango («09/11 → 13/11 · 5d»), y al soltar aparece «Deshacer». Un clic sin arrastrar sigue abriendo la tarea.",
      "En un pedido «Sin fecha», haz clic en un día del calendario (o arrastra varios días) y se convierte en barra al instante.",
      "Al cambiar un ancho, mover una barra, filtrar por proveedor o recibir un cambio de otro compañero, el cronograma ya no salta al principio: se queda donde estabas.",
    ],
  },
  {
    id: 88,
    date: "2026-11-10",
    title: "Cronograma de Pedidos, con filtro rápido por proveedor",
    items: [
      "En «Pedidos» tienes ahora un conmutador «📋 Tabla | 📅 Cronograma» (se acuerda de lo que elijas). La Tabla sigue como siempre; el Cronograma pone a la izquierda las columnas del pedido y a la derecha un calendario por semanas (S46, S47…) y días, con una barra por pedido que lleva dentro su Nº de pedido.",
      "Encima del listado hay una fila de chips con cada proveedor y cuántos pedidos tiene (más «Sin proveedor»): un clic filtra al momento, en la Tabla y en el Cronograma, y va a la par con el desplegable «Proveedor».",
      "Con «⚙️ Columnas» eliges qué ver a la izquierda del Cronograma (Proveedor, Nº Pedido, Cód. Proveedor, Etapa, Prioridad, Responsable, Comercial, Sector, Fecha Fin y los campos personalizados de tus proyectos). Proyecto, con su color, y Descripción siempre se ven.",
      "Los fines de semana y festivos salen sombreados, hoy va resaltado, puedes ordenar por Proyecto, Fecha o Proveedor, moverte con ◀ Anterior / Hoy / Siguiente ▶, elegir 4, 8 o 12 semanas (o todo el rango) y arrastrar el calendario con el ratón. Los pedidos sin fecha aparecen igualmente, con un botón para asignársela.",
    ],
  },
  {
    id: 87,
    date: "2026-11-09",
    title: "Iconos de coches para Automoción y arreglo del «Flujo de Etapas»",
    items: [
      "Arreglado: en el modal de una tarea, el bloque «Flujo de Etapas» ya no se queda aplastado. Se ve entero —con sus tres etapas, el Proveedor, el Nº de pedido y el Código Proveedor— y, si hay mucho contenido, es el propio modal el que hace scroll. Además, la lista de sugerencias de Proveedor ya no se corta.",
      "Seis iconos nuevos de coches y vehículos en el selector de icono de proyecto, en un grupo «Automoción»: coche turismo / sedán, deportivo / coupé, SUV / todoterreno / 4x4, furgoneta / vehículo comercial, camión / vehículo industrial y chasis / carrocería / taller.",
      "Un proyecto nuevo de Automoción nace con el coche (🚗) en lugar de la carpeta: «Nuevo proyecto» tiene ahora un desplegable de Sector (ya sale marcado si tienes activo el filtro «Automoción» de la barra lateral), y al convertir una oferta de Automoción en proyecto el icono de partida también es el coche. Si cambias el Sector sin haber tocado el icono, este lo sigue; si ya habías elegido uno, se respeta el tuyo.",
      "Los proyectos de Automoción que ya existían con la carpeta pasan solos al coche (se ven así al instante y se guardan la próxima vez que entre un administrador). Los que ya tenían otro icono no se tocan.",
    ],
  },
  {
    id: 86,
    date: "2026-11-06",
    title: "Nueva sección «Pedidos» y datos de compra en las tareas",
    items: [
      "Nueva sección «📦 Pedidos» en la barra lateral, junto a Ofertas, para quien tenga permiso: reúne las tareas de todos los proyectos que ya han llegado a Compra/Pedido, separadas en «Pendientes de pedir», «Pedidos realizados» y «Completados / Recibidos». El contador de la barra lateral te dice cuántos quedan por tramitar.",
      "Las tareas con etapa de Compra/Pedido tienen tres campos nuevos: Proveedor (te sugiere los que ya usaste), Nº de pedido y Código Proveedor. Los rellenas en la propia tarea o, al completar la compra, en la ventana de relevo hacia Recepción/Fabricación, y en «Pedidos» se editan directamente en la fila.",
      "En «Pedidos» hay una barra de búsqueda que filtra mientras escribes por cualquier trozo del Nº de pedido, del Código Proveedor, de la tarea o del proyecto, y desplegables para filtrar por Comercial, Proyecto, Proveedor, Sector y Responsable.",
      "Un administrador decide qué departamentos ven «Pedidos» en «Accesos por departamento», igual que con Ofertas.",
    ],
  },
  {
    id: 85,
    date: "2026-11-04",
    title: "Etapas visibles en la línea de tiempo, filtro por sector y arreglos de la barra lateral",
    items: [
      "En la línea de tiempo, cada tarea con etapas muestra ahora TODAS sus etapas encadenadas: Diseño en azul, Compra en ámbar y Recepción/Fab. en verde. La completada sale con ✓ y más tenue, la que está en curso destacada y las pendientes con borde discontinuo; las que aún no tienen fechas se calculan a continuación de la anterior (5 días laborables) y se marcan como proyectadas. Al pasar el ratón ves etapa, estado, responsable y fechas.",
      "El bloque «Flujo de Etapas» del modal de tarea ya no se sale de la tarjeta: cada etapa se ordena en tres líneas (nombre y estado, responsable y fechas, nota de relevo) y los textos ya no se pisan.",
      "La barra lateral ya no salta arriba del todo al abrir un proyecto: la lista se queda donde estabas.",
      "Nuevo filtro «Todos | Industria | Automoción» sobre la lista de proyectos de la barra lateral, que también filtra la línea de tiempo global. Usa el Sector que ya tiene cada proyecto y se acuerda de tu elección.",
      "Al convertir una oferta en proyecto puedes elegir su icono y su color en la misma ventana.",
    ],
  },
  {
    id: 84,
    date: "2026-11-04",
    title: "Flujo por etapas: Diseño → Compra/Pedido → Recepción/Fabricación",
    items: [
      "Las tareas de proyectos pueden llevar tres etapas (Diseño, Compra/Pedido y Recepción/Fabricación), cada una con su responsable y sus fechas. Las tareas nuevas las traen todas marcadas y puedes quitar las que no necesites; las tareas de siempre no cambian hasta que actives etapas en ellas.",
      "Al completar una etapa con el círculo de la tarea se abre un relevo rápido: eliges quién sigue y las fechas (Compra/Pedido llega con 5 días laborables ya calculados con festivos y ausencias), y esa persona recibe un aviso. La tarea solo se da por completada al terminar la última etapa, y puedes devolverla a la etapa anterior.",
      "Verás la etapa en curso con una insignia de color (Diseño 1/3, Compra/Pedido 2/3…) en Lista, Tablero y Mis tareas, que además tiene una sección plegable con las próximas etapas que te tocarán.",
      "En la línea de tiempo cada etapa se dibuja como un tramo de color, y la carga por persona cuenta a cada uno solo durante los días de su etapa.",
      "Las plantillas de Creación Rápida permiten elegir las etapas de cada tarea, su responsable y su duración, y las fechas salen encadenadas en días laborables.",
      "El botón «Importar histórico de ofertas» de Métricas se ha ocultado por ahora.",
    ],
  },
  {
    id: 83,
    date: "2026-10-30",
    title: "Embudo de ofertas con filtros, efectividad por comercial e importar históricos",
    items: [
      "En Métricas, el «Embudo de ofertas» tiene ahora filtros de Comercial, Año y Mes: al cambiar cualquiera se recalcula todo el bloque al instante (tarjetas, secciones y gráficos), con una evolución mes a mes del año elegido (pulsa un mes para filtrar por él).",
      "Nueva tabla de efectividad por comercial: ofertas totales, en curso, ganadas, sin convertir, % de éxito, tiempo medio de ciclo, revisiones pedidas y media de revisiones por oferta.",
      "Nueva matriz «Impacto de las revisiones en el cierre»: agrupa las ofertas por 0, 1, 2 o 3 o más revisiones y compara cuántas se cierran en cada tramo, con un resumen que te dice si las ofertas con más revisiones se cierran más o menos que las aprobadas a la primera.",
      "Las ofertas que se convierten en proyecto conservan su comercial, sus revisiones y sus fechas, y Métricas las sigue contando aunque se borre la oferta original.",
      "Los administradores pueden importar el histórico de ofertas de antes de Chusy desde un Excel o CSV (botón «Importar histórico» en el embudo): se ve una vista previa antes de guardar y las que ya existían no se duplican.",
    ],
  },
  {
    id: 82,
    date: "2026-10-29",
    title: "Nuevo formato de ID (año + número), calendario y ventanas más claros",
    items: [
      "Los IDs de ofertas y proyectos cambian de formato: ahora llevan primero el año y después el número (por ejemplo 26001 en vez de 00126). Así las carpetas del Explorador y de Google Drive se ordenan por año y, dentro del año, por orden de creación. Chusy convierte solo los que ya existían (en proyectos, ofertas y papelera, y también el nombre y la Ubicación si empezaban por el ID antiguo); las carpetas de tu ordenador tendrás que renombrarlas a mano.",
      "En la ventana de una tarea u oferta, «Vista previa» ya no queda tachada por la línea de la cabecera, el título se ajusta solo a su texto (sin el tirador de la esquina) y el check y el botón B quedan alineados con su primera línea.",
      "En el Calendario laboral, la lista de festivos muestra siempre su barra de desplazamiento. Al abrirlo o al cargar los festivos oficiales se limpian los Lunes de Pascua que no tienen decreto (se conserva el del 6 de abril de 2026, que sí es festivo en Castilla-La Mancha).",
    ],
  },
  {
    id: 81,
    date: "2026-10-28",
    title: "Carga por persona solo para responsables, nuevas métricas y carpetas en un clic",
    items: [
      "La vista «Persona (carga)» de la Línea de tiempo ahora solo la ven los administradores y los Responsables de Departamento (y estos, solo a la gente de su departamento). Un administrador marca quién es Responsable en «Administrar equipo», con la casilla «Resp.» junto al departamento.",
      "Los Responsables de Departamento pueden entrar también en Métricas, con los datos de su departamento.",
      "Métricas estrena el «Embudo de ofertas» (en curso, entregadas y convertidas en proyecto, ratio de conversión, tiempo medio y en qué sección está cada oferta) y la «Salud del flujo» (cuánto llevan las tareas abiertas en su sección y cuáles están estancadas, más de 7 días hábiles en la misma; un clic abre la tarea). Se calculan solos: nadie tiene que apuntar horas.",
      "Abrir Ubicación: Chusy recuerda en este navegador la carpeta raíz de tus proyectos y ofertas y, si la Ubicación está vacía, te ofrece «Asignar carpeta sugerida» con la ruta XXXYY - Nombre en un clic. Con el ayudante de Windows reinstalado, si la carpeta no existe todavía te pregunta si quieres crearla y abrirla.",
    ],
  },
  {
    id: 80,
    date: "2026-10-27",
    title: "Títulos largos más cómodos y arreglos de Outlook y del calendario",
    items: [
      "El título de una tarea u oferta ahora se ve entero, en varias líneas si es largo, y puedes pinchar directamente en cualquier palabra para corregirla. Enter sale del campo (no parte la línea) y al pegar texto los saltos de línea pasan a espacios.",
      "La «Vista previa» del título en negrita ya no queda tachada por la línea de la cabecera.",
      "Calendario laboral: las listas de festivos y de vacaciones y ausencias tienen barra de desplazamiento, con el año y el formulario de añadir siempre a la vista. Los festivos oficiales de los años sin decreto cargado se calculan por año (Jueves y Viernes Santo, Corpus Christi, Día de Castilla-La Mancha, San Juan Bautista y Virgen de Los Llanos).",
      "La oferta que se crea desde la macro de Outlook llega mejor a Chusy: se reconoce tu correo aunque lleve mayúsculas y un fallo con una petición ya no detiene la escucha de las siguientes.",
    ],
  },
  {
    id: 79,
    date: "2026-10-26",
    title: "Plazos en días laborables y carga del equipo",
    items: [
      "«Insertar producto» ya cuenta en días laborables: las fechas de las tareas no caen en fin de semana, festivo ni en vacaciones de quien las tiene asignadas. Verás la fecha de cada tarea al preparar el producto y, al asignar, un resumen «Fechas resultantes» con un aviso si se ha saltado un festivo o unas vacaciones.",
      "Nueva forma de ver la Línea de tiempo global: «Agrupar por: Persona (carga)». Muestra a cada persona de tu departamento con sus tareas (con el código del proyecto), sus vacaciones y festivos sombreados, y avisa en ámbar o rojo cuando hay 3 o más tareas el mismo día, entregas que coinciden o fechas en ausencias, para repartir el trabajo sin que nadie tenga que apuntar horas.",
    ],
  },
  {
    id: 78,
    date: "2026-10-24",
    title: "Calendario laboral: festivos y vacaciones",
    items: [
      "Nuevo «Calendario laboral» en el menú de tu nombre: festivos (nacionales, de Castilla-La Mancha y de Albacete) y las vacaciones y ausencias del equipo. Solo los administradores lo editan; todo el mundo lo puede consultar.",
      "Al poner una fecha límite que cae en fin de semana, festivo o en vacaciones de un responsable, la tarea te avisa y te deja pasarla al siguiente día laborable con un clic.",
      "El Calendario y la Línea de tiempo sombrean los festivos y marcan con ⚠️ las tareas que caen en festivo o en una ausencia. El Excel del Gantt trae una columna de días laborables.",
    ],
  },
  {
    id: 77,
    date: "2026-10-23",
    title: "Barra lateral plegable y Métricas por departamento",
    items: [
      "En la barra lateral, el botón pequeño junto a «Navegación» pliega los botones de arriba (Mis tareas, Línea de tiempo, Archivo, Papelera…) en una tira de iconos, para dejar más sitio a los Proyectos en pantallas bajas. Chusy recuerda tu elección en este navegador.",
      "Las Métricas ahora enseñan a las personas de tu departamento. Los administradores siguen viendo toda la empresa y pueden elegir un departamento en la cabecera.",
    ],
  },
  {
    id: 75,
    date: "2026-10-22",
    title: "Carpetas de Drive con el ID y proyectos archivados",
    items: [
      "Al convertir una oferta en proyecto, su carpeta de Google Drive pasa de «Ofertas» a «Proyectos» y se renombra con el nombre del proyecto, con todos sus archivos dentro.",
      "Las carpetas de Drive se llaman siempre «ID - Nombre» (por ejemplo, 00126 - Cabina Norte) y se renombran solas cuando cambias el nombre de la oferta o del proyecto.",
      "Si ya has escrito la Ubicación local, «Abrir Ubicación» te avisa cuando la carpeta no lleva el ID por delante, y el campo sugiere el nombre con ID.",
      "Si tienes abierto un proyecto archivado, ya no te saca a «Mis tareas» cuando alguien cambia otro proyecto.",
    ],
  },
  {
    id: 70,
    date: "2026-10-17",
    title: "ID único para ofertas y proyectos",
    items: [
      "Cada oferta y cada proyecto tiene ahora un ID de cinco cifras, por ejemplo 00126: las tres primeras son el número de orden, que vuelve a empezar en 000 cada año, y las dos últimas, el año en que se creó (la primera de 2027 será la 00027, la segunda la 00127…). Nace con la oferta y el proyecto en que se convierte lo hereda; un proyecto nuevo recibe el suyo al crearse. Las ofertas y proyectos que ya existían se numeran de más antiguo a más nuevo.",
      "Lo ves en la cabecera de la ventana de la oferta y en «Propiedades» del proyecto (clic derecho sobre él); un clic lo copia.",
      "Los archivos de Drive se guardan ahora en una carpeta con ese ID, la misma para la oferta y para su proyecto.",
    ],
  },
  {
    id: 68,
    date: "2026-10-14",
    title: "Archivos en las tareas",
    items: [
      "Las tareas y las ofertas pueden llevar archivos —imágenes, vídeos, PDF, planos…—: arrastra los archivos a la sección «Archivos» de la tarea, elígelos o pega una captura con Ctrl+V. Pulsa un archivo para verlo (imagen, vídeo, audio y PDF) o descargarlo.",
      "La sección aparece en cuanto un administrador activa el almacenamiento: los archivos se guardan en el Google Drive de la empresa. Mientras una tarea está en la Papelera sus archivos se conservan; al eliminarla para siempre, también se van.",
    ],
  },
  {
    id: 67,
    date: "2026-10-09",
    title: "Deshacer, Papelera y Novedades",
    items: [
      "Deshacer: tras mover, asignar, cambiar fechas, completar o convertir tareas (y tras eliminar) sale un aviso con el botón «Deshacer» durante 10 segundos.",
      "Papelera (en la barra lateral): lo que elimines —tareas y proyectos— se guarda 30 días. Puedes restaurarlo o eliminarlo para siempre. Cada persona ve lo que ha eliminado ella; los admins, lo de todo el equipo.",
      "Novedades: este aviso. Cada versión nueva te lo contará aquí, y puedes volver a leerlo desde el menú de tu nombre → «Novedades de Chusy».",
    ],
  },
  {
    id: 66,
    date: "2026-10-07",
    title: "Chusy descarga menos datos al entrar",
    items: [
      "Para no agotar el cupo diario de lecturas del plan gratuito, Chusy ya no baja las tareas de todos los proyectos al entrar: las pide cuando abres un proyecto, la línea de tiempo global, Métricas o el buscador.",
      "Por eso, la primera vez de cada sesión que abras la línea de tiempo global, Métricas, el buscador (Ctrl+K) o Archivo, verás «Cargando…» unos segundos. Después van al instante.",
    ],
  },
  {
    id: 65,
    date: "2026-10-07",
    title: "La Ubicación se toma de la descripción",
    items: [
      "Al convertir una tarea en oferta, si en su descripción hay escrita una ruta de carpeta (Z:\\…, \\\\servidor\\…), esa ruta pasa a ser la Ubicación de la oferta.",
    ],
  },
  {
    id: 64,
    date: "2026-10-06",
    title: "Convertir tareas en ofertas",
    items: [
      "Clic derecho en una tarea → «Convertir en oferta», o «···» → «Convertir en ofertas» con varias seleccionadas. Solo lo ve quien tiene acceso a Ofertas.",
      "La tarea pasa a Ofertas, a «Nuevas» (o a «Entregadas» si ya estaba completada), con versión A1 y el Sector de tu departamento.",
    ],
  },
];

/** El día (AAAA-MM-DD) en que se creó una cuenta, o null si no se sabe. */
function accountDay(createdAt) {
  const d = toDate(createdAt);
  return d && !isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null;
}

/**
 * Las entradas de `releases` de las que a esta persona aún no se le ha avisado:
 * las posteriores a su `newsSeen` y no anteriores a la creación de su cuenta.
 * `profile` es su perfil (`newsSeen`, `createdAt`). Más reciente primero.
 */
export function unseenReleases(releases, profile) {
  const seen = Number(profile && profile.newsSeen) || 0;
  const day = accountDay(profile && profile.createdAt);
  return releases.filter((r) => r.id > seen && (!day || r.date >= day)).sort((a, b) => b.id - a.id);
}

/** Las entradas con id entre `fromId` y `toId`, ambos incluidos, más reciente primero (lo que cuenta una notificación que abarca varias versiones). */
export function releasesBetween(releases, fromId, toId) {
  return releases.filter((r) => r.id >= fromId && r.id <= toId).sort((a, b) => b.id - a.id);
}

/**
 * Id del documento de la notificación de novedades: fijo por versión y persona,
 * así que avisar dos veces (dos pestañas a la vez) escribe el mismo documento en
 * vez de crear un duplicado.
 */
export function newsNotificationId(uid, latestId) {
  return `news-${latestId}-${uid}`;
}
