> Historical design note in Spanish. For the implemented architecture, see [How a check works](architecture.md).

# Arquitectura y evidencia

[Inicio](../README.md) · [Mejoras](mejoras.md) · [Validación](validacion.md)

## Decisiones para el primer experimento

El alcance inicial es una corrección de lógica pura en TypeScript con Vitest. Una sola familia de errores, un adaptador y dos revisiones. El primer caso debe poder ejecutarse localmente sin servicios externos. Windows y Linux son objetivos de prueba. El soporte se declara por combinación efectivamente verificada.

| Pieza propuesta | Responsabilidad | Límite |
| --- | --- | --- |
| Skill en SKILL.md | Solicita criterios y diseña casos independientes | No decide si el proceso realmente pasó |
| CLI de Node.js y TypeScript | Coordina Git, presupuestos, pruebas e informes | Sin proveedor de IA obligatorio para replay |
| Adaptador de pruebas | Ejecuta un test y recoge aserciones por identificador | Un proceso fallido no demuestra una regresión |
| StrykerJS | Genera y ejecuta mutaciones seleccionadas | Medir primero si el filtrado por rangos funciona con el proyecto |
| fast-check | Genera y reduce entradas válidas | Conservar una copia del caso reducido |
| Archivos JSON | Guardan evidencias y referencias versionadas | Sin conversaciones, secretos ni bases locales |

Posponer el servidor MCP, la interfaz web y otros lenguajes hasta que haya una integración concreta que los necesite. Primero probar el flujo como una tarea de verificación reutilizable en un repositorio de prueba. Independizar la CLI cuando un segundo proyecto pueda repetirlo sin lógica específica del primero.

## Secuencia de ejecución

1. **Fijar el contrato.** Registrar la fuente, el texto exacto del criterio, los supuestos y ejemplos. Si una decisión de negocio falta, dejarla pendiente.
2. **Diseñar los casos.** Dar a un revisor aislado únicamente el contrato y la interfaz pública. Guardar el plan antes de revelar la implementación. Si el entorno comparte historia o permite leer el parche, declarar aislamiento parcial o ausente.
3. **Preparar dos copias.** Resolver las revisiones a hashes completos. Crear worktrees temporales separados. Un cambio sin commit requiere una instantánea explícita y revisada. Conservar intactos el índice y los archivos de trabajo del usuario.
4. **Establecer la línea de base.** Usar el runtime fijado y los lockfiles de cada revisión. Registrar incompatibilidades. Verificar que el entorno funciona primero con una prueba de control conocida.
5. **Ejecutar el mismo test.** Copiar el archivo sin alterarlo entre revisiones. Comprobar que se descubrió el test esperado y que la causa de fallo coincide con el criterio.
6. **Medir valor adicional.** Usar el mismo conjunto de mutaciones antes y después de añadir el test. Contar qué errores artificiales solo detecta la nueva prueba.
7. **Repetir y limpiar.** Reproducir en procesos limpios. Guardar evidencia antes de retirar exclusivamente los worktrees temporales creados por esa ejecución. Si hay cambios ajenos, conservar la copia y avisar.

Un worktree separa archivos y revisiones. El código ejecutado conserva los permisos del proceso. Para contribuciones externas usar entornos desechables sin secretos ni escritura en el repositorio de origen. Desactivar red durante las pruebas que no la requieran.

## Decisión por caso

| Base | Candidata | Interpretación |
| --- | --- | --- |
| Falla el criterio | Pasa | Regresión demostrada si los controles y repeticiones coinciden |
| Pasa | Pasa | Cobertura adicional posible, sin evidencia de esa corrección |
| Pasa | Falla el criterio | Posible regresión introducida, revisar intención del cambio |
| Falla | Falla | Defecto persistente, criterio incorrecto o test defectuoso |
| Entorno roto, test omitido o sin descubrir | Cualquier estado | Inconcluso |
| Cualquier estado | Entorno roto, test omitido o sin descubrir | Inconcluso |

Una ejecución inestable invalida el veredicto automático. Un fallo confirmado contra un mutante demuestra sensibilidad de la prueba a ese cambio artificial. El informe lo separa de un error observado en el código real.

## Contrato propuesto para blindcheck-report.json

Ejemplo ilustrativo incompleto para discutir el formato. Los campos nulos son datos pendientes y deben impedir que el caso figure como verificado.

```json
{
  "schemaVersion": 1,
  "id": "BC-1042",
  "status": "inconclusive",
  "kind": "historical",
  "criterion": {"id": "C1", "source": "SPEC.md", "sha256": null},
  "review": {"isolation": "unknown", "planSha256": null},
  "git": {"base": null, "head": null},
  "runtime": {"os": null, "node": null, "runner": null, "lockHashes": []},
  "test": {"path": "coupon.test.ts", "sha256": null, "assertion": "C1"},
  "input": {"at": "2026-01-01T18:00:00Z", "seed": 42, "shrinkPath": null},
  "commands": [],
  "attempts": [],
  "artifacts": [],
  "budget": {"partial": true, "modelCalls": null},
  "reason": "Example only"
}
```

Cada intento incluiría revisión, identificador de aserción, código de salida, duración, resultado esperado y observado, y referencia al registro saneado. Los comandos se documentan como argumentos separados, con directorio relativo y valores sensibles omitidos. El replay reconstruye la orden con el adaptador de confianza.

## Interfaz propuesta

| Comando futuro | Resultado esperado |
| --- | --- |
| `blindcheck init` | Detecta el adaptador y propone configuración sin sobrescribir archivos |
| `blindcheck check --base main --profile quick` | Evalúa el diff con presupuesto pequeño |
| `blindcheck replay BC-1042` | Comprueba las huellas y repite un caso guardado |
| `blindcheck check --ci` | Emite JSON y un resumen legible sin interacción |

Códigos de salida propuestos. 0 para alcance completado sin incumplimientos observados, 1 para incumplimiento funcional reproducido y 2 para ejecución incompleta o inválida. Si existen fallos confirmados junto con comprobaciones pendientes, devolver 1 e indicar alcance parcial. Ningún resultado acredita corrección total.
