# Blindcheck

Can the tests in a pull request catch the bug the patch claims to fix?

Blindcheck is a proposed local verification workflow for coding agents. It pairs an acceptance criterion with a test, runs that test against two revisions and keeps the evidence needed to repeat the comparison.

**Estado actual** · Diseño técnico en discusión. Este repositorio contiene documentación. La CLI, la skill, la integración continua y los resultados de evaluación están pendientes. Todavía no hay un paquete oficial para instalar.

## Una prueba que vale la pena guardar

Supongamos que un cupón se puede usar hasta las 18:00 inclusive. El cambio reemplaza una comparación estricta por una inclusiva. Los tests actuales solo prueban las 17:59 y las 18:01. Pasan tanto antes como después.

Blindcheck debería pedirle a un revisor que lea el requisito y elija casos antes de ver la solución. Para el caso de las 18:00, con reloj y zona horaria fijos, el resultado esperado sería el siguiente.

| Ejecución propuesta | Resultado que justificaría guardar el test |
| --- | --- |
| Versión previa | Falla la aserción porque el cupón se rechaza |
| Versión corregida | El mismo test acepta el cupón |
| Versión corregida con el error reintroducido | La aserción vuelve a fallar |
| Repetición local | Se observa la misma diferencia sin consultar al modelo |

Es un ejemplo hipotético. Si falla la instalación o falta un módulo, el resultado es inconcluso. Si el requisito omite si el límite es inclusivo, corresponde pedir una definición.

## Qué queremos comprobar

La hipótesis es que los fallos históricos del propio proyecto permiten encontrar regresiones que se escapan a los operadores de mutación genéricos con el mismo tiempo de ejecución. El primer experimento comparará ambas estrategias sobre correcciones posteriores a los antecedentes utilizados.

## Documentación

1. [Las 20 mejoras y sus criterios de aceptación](docs/mejoras.md)
2. [Arquitectura, aislamiento y evidencia](docs/arquitectura.md)
3. [Experimento público, distribución y publicación](docs/validacion.md)

## Cómo participar

El aporte más útil en esta etapa es un ejemplo público y pequeño con el requisito original, el commit de corrección, el comando de prueba y una explicación de qué resultado distingue las versiones. Usá datos sintéticos. Evitá credenciales, registros privados y reportes de producción.

Inspiración inicial en el [Short de FaztCode sobre tests adversariales](https://www.youtube.com/shorts/sycK_zcfoLc). La propuesta combina revisión independiente, pruebas por propiedades y mutaciones locales sobre lógica funcional.
