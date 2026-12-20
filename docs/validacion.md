> Original evaluation proposal in Spanish. See [the actual study](benchmarks.md) for the executed protocol and results.

# Validación y publicación

[Inicio](../README.md) · [Mejoras](mejoras.md) · [Arquitectura](arquitectura.md)

## Qué tendría que demostrar Blindcheck

La primera pregunta es si un test diseñado desde el contrato detecta una regresión real que la suite inicial deja pasar. La segunda es si priorizar patrones históricos mejora ese resultado al mantener fijo el tiempo disponible.

La [revisión adversarial de jpcaparas](https://skills.sh/jpcaparas/skills/adversarial-test-sweep) ya propone buscar falsos negativos y conservar evidencia. [Stryker](https://stryker-mutator.io/) permite evaluar la capacidad de los tests para detectar cambios artificiales. [TestDelta](https://github.com/mertdotdev/testdelta) compara tests entre revisiones. [AgentTrust](https://github.com/higorasilverio/agenttrust) sirve como antecedente para estudiar el aislamiento del evaluador.

La propuesta propia consiste en enlazar un criterio, un antecedente de Git, un caso mínimo y su repetición. Antes de mantener una herramienta separada, comprobar cuánta funcionalidad puede resolverse integrando las existentes. Si una configuración sencilla consigue resultados equivalentes, publicar esa integración y documentar los límites.

## Orden de trabajo sugerido

| Etapa | Entrega verificable | Condición para avanzar |
| --- | --- | --- |
| Diseño | Contrato, matriz de resultados y protocolo | Otro desarrollador puede explicar qué evidencia cuenta |
| Piloto | Un caso histórico JS/TS y un control negativo | Repetición en copia limpia sin volver a consultar al modelo |
| Alfa | Diff, contratos, estabilidad, presupuesto e informe | Un segundo proyecto funciona con el mismo adaptador |
| Experimento | Priorización por antecedentes frente a selección genérica | Datos suficientes para decidir si conservar la estrategia |
| Beta | Propiedades, CI informativa y replay local | Diferencia entre fallo funcional e infraestructura comprobada |
| Lanzamiento estable | Benchmark público de cinco proyectos e insignia trazable | Otra persona puede reproducir el procedimiento y consultar los fallos |
| Extensiones | Rust, pruebas visuales, memoria y automatización | Cada extensión responde a una necesidad demostrada |

Se puede compartir el diseño y pedir revisión antes de la versión estable. Reservar la campaña de lanzamiento para cuando existan evidencia y una integración usable.

## Protocolo de evaluación

### Elegir casos antes de correr

Seleccionar cinco repositorios públicos con licencias compatibles y versiones instalables. Buscar al menos dos correcciones por proyecto como objetivo inicial, sin presentar ese tamaño como representativo de todo el ecosistema. Para cada caso publicar una ficha con repositorio, licencia, incidencia, padre, corrección, requisito, runtime, lockfile, comando y motivo de inclusión.

Usar correcciones funcionales acotadas que puedan reproducirse sin datos privados. Elegir también cambios de control sin modificación del comportamiento esperado. Registrar el listado y los descartes antes de observar resultados. Si faltan casos, informar cuántos quedaron.

### Evitar que la respuesta se filtre

Reservar la corrección y su test original para el evaluador. Al generador entregarle el requisito disponible antes del arreglo y la interfaz pública. En el experimento histórico, usar únicamente ancestros de la revisión defectuosa. Excluir el arreglo objetivo, ramas posteriores y ejemplos usados para ajustar el método. El evaluador comprueba por separado que la prueba original distingue las dos versiones.

### Comparar tareas equivalentes

| Pregunta | Comparación | Medición |
| --- | --- | --- |
| ¿El test detecta el bug histórico? | Suite inicial, agente con contexto completo y revisión a ciegas | Bugs detectados por la aserción correcta |
| ¿El historial mejora la selección? | Misma configuración con y sin antecedentes | Detecciones adicionales por minuto y por caso |
| ¿Mejora la suite? | Stryker con idénticos mutantes antes y después | Variantes adicionales detectadas |
| ¿Coincide la comprobación entre versiones? | Blindcheck y TestDelta sobre los mismos tests compatibles | Acuerdos, desacuerdos y motivos |
| ¿Se puede repetir? | Segundo entorno limpio con artefactos congelados | Casos que reproducen la misma aserción |

Fijar versiones, modelos disponibles, acceso a herramientas, límite de llamadas, procesos, tiempo y semillas. Alternar el orden de las estrategias para reducir el efecto de cachés. Separar la generación variable del modelo de la repetición determinista de un test ya guardado.

### Publicar los denominadores

- **Detección histórica.** Correcciones identificadas con evidencia válida sobre casos elegibles. Mostrar además el total intentado y cuántos quedaron inconclusos.
- **Detección de mutaciones.** Para la métrica propia, dividir variantes detectadas por variantes detectadas más supervivientes ejecutables, incluidas las que carecen de cobertura. Mostrar aparte exclusiones justificadas, errores y tiempos agotados. Las sospechas de equivalencia siguen en el denominador. Evitar porcentajes cuando sea cero.
- **Falsas alarmas.** Informar controles negativos señalados erróneamente sobre el total de controles válidos. Publicar los casos ambiguos por separado.
- **Costo.** Contabilizar duración, llamadas y tokens conocidos. Publicar mediana y valores por caso. Separar gastos de instalación y ejecución.
- **Repetibilidad.** Casos con mismo veredicto y misma aserción sobre repeticiones intentadas. Documentar divergencias de versiones o entorno.

Publicar el manifiesto, las entradas permitidas por licencia, los informes saneados y los pasos de reconstrucción. Si el historial pierde frente al método genérico, explicar dónde y mantenerlo experimental.

## Distribución y confianza

1. Verificar disponibilidad del nombre en GitHub y npm. Decidir la licencia antes de publicar software reutilizable. MIT es la propuesta inicial.
2. Empezar con instalación local reproducible. Preparar el paquete npm con una lista explícita de archivos y revisar su contenido antes de distribuirlo. Probar la skill en cada cliente anunciado.
3. Exponer en cada PR el alcance, las pruebas añadidas y enlaces al informe. La insignia de la rama principal debe enlazar a una ejecución real, con fecha y revisión.
4. Abrir tareas pequeñas solo cuando exista una carencia verificable. Buenos primeros aportes posibles son un caso de límite inclusivo, un control negativo de compilación y una prueba de rutas con espacios en Windows.
5. Para LinkedIn y Reddit, mostrar una grabación real de la suite original, el caso omitido y su repetición. Enlazar al método y mencionar una limitación concreta. No atribuir cifras a pruebas que aún no se hicieron.

## Lista previa a publicar

- Revisar enlaces, ortografía, ejemplos y estado real de cada función.
- Ejecutar los controles de documentación y, cuando haya código, lint, compilación y tests del proyecto. Registrar los códigos de salida.
- Auditar los archivos preparados, excluir datos privados y completar la revisión de seguridad previa al push.
- Comprobar desde un entorno limpio la instalación, el caso de ejemplo y el enlace de la insignia antes de anunciar la versión estable.
- Registrar adopción mediante usos verificables, problemas resueltos y contribuciones aceptadas. Un paquete publicado o una insignia copiada no demuestran por sí solos usuarios activos.
