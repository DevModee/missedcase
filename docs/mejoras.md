> Historical proposal in Spanish under the original name. See [the current capabilities](../README.md#what-the-evidence-means) and [current limits](limitations.md).

# Las 20 mejoras de Blindcheck

[Inicio](../README.md) · [Arquitectura](arquitectura.md) · [Validación](validacion.md)

Cada punto describe una propuesta. El orden numérico conserva la discusión original. Las etapas indican en qué momento conviene invertir en ella.

## Verificar la calidad de los tests

### 1. Mutaciones acotadas al cambio · Piloto

Calcular el diff entre la base común y la revisión del PR. Cruzar los rangos añadidos o modificados con los nodos ejecutables del árbol sintáctico. Generar variantes en copias temporales con un único cambio por vez. Por ejemplo, reemplazar un límite inclusivo por uno estricto. Ignorar archivos generados, dependencias y los propios tests.

**Aceptación.** Cada variante identifica archivo, rango y operador. Un cambio de comentarios produce cero candidatos y un resultado sin puntuación. Registrar también líneas eliminadas que requieren comparar revisiones en vez de mutarlas. Medir cuánto tiempo ahorra frente al análisis completo.

### 2. Fallo antes y éxito después · Piloto

Copiar exactamente el mismo test a dos revisiones aisladas. Confirmar primero que sus entornos funcionan. Comparar la aserción que falla con el criterio de aceptación y comprobar que la corrección la satisface. Conservar el hash del test y las dos revisiones.

**Aceptación.** Un fallo por importación, compilación o instalación queda inconcluso. Si el test pasa en ambas versiones, puede conservar valor como cobertura general, pero queda fuera de las regresiones demostradas. Para una función nueva sin versión anterior compatible, usar una variante controlada y etiquetar la evidencia como sintética.

### 3. Mutantes equivalentes · Clasificación inicial en piloto

Un cambio de código puede conservar el resultado para todas las entradas admitidas. Buscar primero un contraejemplo. Si no aparece, guardar los límites de la búsqueda y marcar la variante para revisión. Solo excluirla con una justificación verificable, como enumerar todo un dominio finito, o una revisión documentada.

**Aceptación.** Publicar por separado supervivientes, sospechas y exclusiones justificadas. La falta de un contraejemplo nunca basta para subir la puntuación. Una revisión puede reabrir una exclusión.

### 4. Tests inestables · Piloto

Repetir el caso en procesos nuevos con datos, semilla, reloj y zona horaria fijos. Empezar con tres repeticiones por versión como presupuesto configurable. Después variar las semillas para explorar otros casos.

**Aceptación.** Si la misma entrada cambia de resultado, aislar el test y mostrar las ejecuciones. Si otra semilla descubre un fallo, guardar la entrada y reproducirla antes de clasificarlo. Tres repeticiones consistentes aportan evidencia limitada.

## Verificar el comportamiento

### 5. Revisión a ciegas con contrato · Piloto

Extraer criterios numerados de una incidencia, especificación o decisión pública. Entregar a un contexto independiente solo el contrato y la interfaz. Congelar los casos antes de revelar el parche. Para el cupón del README, el criterio C1 exige aceptar exactamente el instante de vencimiento.

**Aceptación.** Cada hallazgo apunta al texto de un criterio. Registrar qué material vio el revisor y el hash del plan. Si ya vio el cambio, declarar contexto compartido. Si dos criterios se contradicen, mostrar el conflicto.

### 6. Pruebas por propiedades · Primera versión

Usar fast-check para entradas válidas en JavaScript y TypeScript. Diseñar generadores que incluyan límites, vacíos y duplicados. Para ordenar, verificar orden y conservación de cantidades. Una función que siempre devuelve una lista vacía también cumple la idempotencia. Evaluar proptest con un adaptador Rust posterior.

**Aceptación.** Conservar semilla, ruta de reducción, versión de la biblioteca y entrada reducida. El caso concreto debe ejecutarse incluso sin regenerar toda la secuencia. Hablar del menor caso observado, sin prometer un mínimo global.

### 7. Comparación diferencial · Segunda etapa

Ejecutar una referencia y la revisión candidata sobre las mismas entradas. Normalizar solo campos irrelevantes definidos por contrato, por ejemplo un identificador aleatorio. Separar cambios intencionales de compatibilidad y cambios inesperados.

**Aceptación.** Presentar ambas salidas y el criterio que decide cuál es válida. Sin criterio, registrar una diferencia pendiente. La versión anterior también puede contener errores.

### 8. Diseño por contrato · Segunda etapa

Traducir una regla aprobada en una precondición y una poscondición ejecutables dentro de las pruebas. Para un descuento en centavos con precio válido y porcentaje entre cero y cien, el total debe quedar entre cero y el precio inicial. Acordar el redondeo por separado.

**Aceptación.** Mostrar qué entradas fueron descartadas por precondición. Si ninguna cumple, la propiedad queda sin evaluar. Probar un caso válido, uno fuera de dominio y otro que viole la poscondición.

## Aprovechar el historial

### 9. Project DNA · Experimento desde el piloto

Usar los mensajes de corrección como pista inicial. Confirmar cada patrón leyendo el cambio y reproduciendo su prueba en el padre y en el commit corregido. Guardar módulo, categoría, hash, criterio y evidencia. Empezar con un solo patrón, como errores de límites inclusivos.

**Aceptación.** Cada sugerencia enlaza su antecedente. Un repositorio sin historial funciona en modo genérico. Para evaluar un cambio solo se permite consultar antecedentes disponibles antes de ese cambio.

### 10. Mutaciones derivadas del historial · Experimento

Extraer la transformación inversa de una corrección validada. Aplicarla a un nodo compatible del diff actual, comprobando operador, tipos y contexto. Si una corrección sustituyó una comparación estricta por una inclusiva, probar la inversión donde el contrato también exige inclusión.

**Aceptación.** Guardar el hash de origen y el motivo de selección. Distinguir una variante artificial de un defecto real. Comparar contra operadores genéricos con igual presupuesto y eliminar duplicados. Quitar esta prioridad si no aporta detecciones adicionales.

### 11. Tests con poco poder de detección · Segunda etapa

Cruzar cobertura por test con variantes que cambian resultados relevantes. Un test que ejecuta una rama y sigue pasando cuando cambia el valor esperado puede estar verificando una condición demasiado débil.

**Aceptación.** Mostrar un caso concreto en el que cambia la salida y el test sigue pasando, junto con una aserción más precisa. Nunca borrar automáticamente tests por su antigüedad o por llevar meses en verde.

## Evidencia y distribución

### 12. Pruebas visuales · Extensión posterior

Empezar con una vista local y datos sintéticos en Playwright. Probar un ancho pequeño y uno de escritorio, textos largos, navegación por teclado, doble clic y latencia simulada. Formular una expectativa observable, como que un doble clic genere una sola operación.

**Aceptación.** Adjuntar pasos, navegador, tamaño, captura recortada y test repetible. Comparar con fuentes y animaciones controladas. Una diferencia de píxeles por sí sola queda pendiente de revisión. Excluir datos privados de las capturas.

### 13. Informe reproducible · Piloto

Guardar blindcheck-report.json con versión de formato, revisiones, huellas del contrato y del test, entradas, comandos, versiones y resultados. Conservar el test exacto para poder repetirlo sin regenerar código. Ver el [modelo de evidencia](arquitectura.md).

**Aceptación.** Otra persona puede reconstruir el caso desde un checkout limpio. Si falta una dependencia o difiere una huella, el informe indica qué requisito impide compararlo. Revisar secretos y rutas personales antes de compartir.

### 14. Integración continua e insignia · Antes del lanzamiento estable

El modo propuesto --ci genera un resumen por PR con detectados, supervivientes, exclusiones, tiempo y alcance. La insignia del README mostraría la última evaluación válida de la rama principal. Al inicio, usar comentarios informativos sin bloquear fusiones.

**Aceptación.** Enlazar cada cifra con el informe del commit. Si no hubo variantes válidas, mostrar sin datos. No ejecutar código externo con secretos o permisos de escritura. Un badge visible no acredita una dependencia del paquete.

### 15. Benchmark público · Antes de promocionar

Seleccionar cinco repositorios públicos con correcciones reproducibles. Separar generación de tests, eficacia de mutaciones y comprobación de regresiones. Publicar criterios, versiones, presupuesto y resultados negativos según el [protocolo](validacion.md).

**Aceptación.** Un tercero puede repetir los casos publicados y ver los descartados con su motivo. Distinguir fallos del entorno, defectos históricos y mutaciones sintéticas.

## Uso cotidiano con agentes

### 16. Replay local · Piloto

Asignar a cada caso un identificador estable derivado del contrato, revisiones, entrada y test. Un futuro comando blindcheck replay BC-1042 recuperaría los artefactos, validaría sus huellas y repetiría las aserciones sin llamar al modelo.

**Aceptación.** Con dependencias disponibles, reproducir sin acceso a un proveedor de IA. Los informes externos son datos. El ejecutor solo acepta adaptadores locales autorizados y nunca ejecuta texto de comandos recibido de un JSON.

### 17. Registro de autoría técnica · Opcional

Si el entorno lo informa y el usuario lo habilita, registrar modelo, versión, rol y fase. Separar quién propuso el cambio, quién diseñó el test y qué ejecutó el verificador. Mantener estos datos locales por defecto.

**Aceptación.** La ausencia de datos se indica como desconocida. No inferir autoría por estilo ni publicar conversaciones. Las comparaciones entre modelos requieren tareas, herramientas y presupuestos equivalentes.

### 18. Presupuesto de ejecución · Piloto

Ofrecer perfiles rápido, normal, profundo y local. Limitar tiempo, variantes, procesos, llamadas y tokens cuando el proveedor informe consumo. Reservar tiempo para repetir el primer fallo. En modo local permitir únicamente pruebas y artefactos existentes.

**Aceptación.** Al alcanzar un límite, guardar el avance y marcar el informe parcial. Mostrar lo que quedó sin comprobar. Si el proveedor no informa tokens, indicar consumo desconocido y aplicar límites de llamadas y tiempo.

### 19. Memoria de regresiones · Segunda etapa

Project DNA busca antecedentes en Git. La memoria conserva los casos que Blindcheck ya confirmó y sus condiciones de validez. Empezar con fichas JSON revisables, indexadas por módulo y criterio. Considerar SQLite solo como caché local si el volumen lo requiere.

**Aceptación.** Al editar un módulo, recuperar primero sus regresiones vigentes. Si cambia el contrato, pedir revisión del caso anterior. Permitir borrar, exportar y deduplicar fichas. Nunca versionar bases locales.

### 20. Verificación automática al terminar · Opcional

Integrar un evento de finalización cuando el agente lo admita. En otros entornos, ofrecer ejecución manual o en CI. Congelar el diff, verificarlo y devolver al agente únicamente fallos reproducibles. La corrección automática requiere autorización separada.

**Aceptación.** Ignorar informes propios para evitar recursión. Limitar los ciclos y detenerse si se repite el mismo error sin cambios. Conservar el estado del usuario y devolver una lista clara de pendientes cuando se agote el presupuesto.
