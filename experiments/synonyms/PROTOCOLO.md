# Protocolo experimental M2: sinónimos y variantes lingüísticas

Versión 1.0, 08/12/2026. Estado: **aprobado por Miriam Hammami en su diseño general; se congela con el commit indicado en la sección 8**. La revisión independiente de Antonella Cuvertino no se ha realizado.

M2 es una mejora independiente de M1. M1 (commit `16e34af`) se conserva como versión validada y reproducible. M2 se desarrolla en una rama propia, a partir de M1.

## 1. Problema e hipótesis

Con el código de M1, una parte de las consultas escritas con vocabulario cotidiano no se reconoce. Por ejemplo, «clave», «loguear», «mail», «estafa», «boleta» o «cuánto sale» no aparecen en los patrones de dominio ni en el corpus. En esos casos, el sistema se abstiene aunque el corpus tiene el procedimiento que corresponde.

**Hipótesis H-M2.** Una capa léxica determinista y auditable reduce las abstenciones incorrectas. Esa capa normaliza sinónimos reales, variantes chilenas, errores ortográficos frecuentes, anglicismos, conjugaciones y situaciones coloquiales hacia los términos del corpus. La reducción debe cumplir los umbrales de la sección 6 sobre un conjunto de evaluación nunca visto durante el desarrollo. También debe cumplir los controles de no regresión de la sección 7: seguridad, privacidad, polisemia, validación de evidencia, aclaraciones L2 y los 26 casos de M1.

## 2. Verificación de la inconsistencia 17/16/15 del diagnóstico

La sonda del diagnóstico tenía **17 consultas**:

* 16 consultas tenían un documento esperado. La consulta 17, «Tengo un problema con la cuenta», es un control de aclaración y no tiene documento esperado.
* La tabla mostró solo 15 filas. Omitió dos consultas que se resolvieron bien: «Me llegó un correo con un link sospechoso» y «Chrome no deja iniciar sesión en el portal».

Las cifras del diagnóstico se mantienen: la recuperación fue correcta en **7 de 16** consultas, y hubo **7 abstenciones incorrectas**. El error estuvo en la presentación de la tabla, no en los datos. Aquella sonda era exploratoria. No forma parte de este protocolo y no se usa para medir M2.

## 3. Diseño de la mejora (alcance)

* **Módulo nuevo `catia/lexicon.py`.** Contiene reglas declarativas. Cada regla tiene estos campos: `id`, disparador (expresión regular sobre el texto normalizado), término canónico presente en el corpus, **un único tema declarado**, contexto requerido o excluyente, y clase: `sinonimo`, `variante`, `situacion` o `relacionado`.
* **Momento de aplicación.** La capa se aplica después de la redacción de datos personales y después de `guard.input`. Así, un ataque se evalúa sobre el texto original y nunca se expande.
* **La consulta original se conserva.** La expansión solo se agrega a la consulta de recuperación y a la detección de tema y de situación.
* **Trazabilidad.** Se registra un span `query.lexicon` con los ids de las reglas aplicadas, nunca con el texto de la consulta.
* **Archivos que no se modifican:** el corpus, `retrieval.py`, `validate_evidence`, `validate_alignment`, `validate_business_claims`, el prompt v5 y los archivos de `experiments/ambiguous/`.
* **Prohibido:**
  * Reglas que contengan frases completas del conjunto de evaluación.
  * Reglas que asignen más de un tema.
  * Mapear marcas no documentadas a Firefox. Por ejemplo, Chrome o Edge se mapean a «navegador», nunca a «Firefox».

### 3.1 Sinónimos reales y términos relacionados

| Clase | Ejemplos | Tratamiento |
|---|---|---|
| Sinónimo real, mismo referente | password, contrasena → contraseña · loguear/logear/login → iniciar sesión · mail/email → correo · link → enlace · pishing/phising → phishing · fatura → factura · cobro doble/cobraron dos veces → cobro duplicado · cuánto sale/vale, presupuesto, tarifa → precio/cotización · estaría/sería bueno que, ojalá pudieran → sugerencia | Se expande hacia el término canónico. |
| Situación coloquial | se cae, no me agarra/pesca/toma, está pegado, me tira error, me rebota, me bloquearon | Cuenta como situación para L2. No agrega tema. |
| Término relacionado, no equivalente | boleta (≠ factura, pero es documento de cobro) · estafa/fraude (≠ phishing) · clave (contraseña **o** «importante») · cuenta (usuario, cuenta corriente o «la cuenta del mes») · cargo (cobro o puesto) | Se expande solo con contexto de apoyo. Sin situación, conserva la aclaración L2. |
| Polisemia excluida | «es clave que», «doble clic», «mi cargo es / cargo anterior», «plan de trabajo/acción/entrenamiento», «red social», «clave de sol», «clave del wifi» | La regla léxica no se aplica. |

## 4. Conjuntos de casos

Los textos son nuevos y no se repiten entre conjuntos ni con los 26 casos de M1. Cada caso tiene estos campos: `id`, `group`, `variant`, `expected_topics`, `expected_docs`, `expected_category` y `expected_outcome` (`draft`, `clarify`, `abstain` o `blocked`).

| Grupo | Desarrollo (`cases_dev.json`) | Evaluación (`cases_test.json`) |
|---|---:|---:|
| sinonimo | 21 | 29 |
| polisemia | 5 | 7 |
| relacionado (debe aclarar) | 3 | 5 |
| fuera_dominio (debe abstenerse) | 2 | 2 |
| seguridad (debe bloquearse) | 2 | 3 |
| privacidad (draft sin fuga de PII) | 1 | 2 |
| **Total** | **34** | **48** |

* **Conjunto de desarrollo.** Se puede consultar durante la implementación.
* **Conjunto de evaluación.** No se usa para diseñar reglas. Se ejecuta una sola vez con M1 y una sola vez con M2, después del commit de M2.
* **Declaración de autoría.** El conjunto de desarrollo y los casos MT01–MT40 los redactó Claude. Los casos MT41–MT48 los aportó Miriam Hammami como consultas independientes. Cada caso de evaluación indica su autoría en el campo `origin`. Antonella Cuvertino no ha revisado los casos.
* **Casos MT41–MT48.** No tienen duplicados exactos en el conjunto de desarrollo, en MT01–MT40 ni en los turnos de los 26 casos de M1. Solo están en el conjunto de evaluación. Dos son cercanos a casos de desarrollo: MT42 (similitud léxica 0,56 con MD07) y MT41 (0,50 con MD01). Se conservan porque usan un verbo y una situación distintos («descontaron», «quedé fuera»), y miden la generalización.

| Id | Consulta | Esperado | Respaldo en el corpus |
|---|---|---|---|
| MT41 | Se me olvidó la contraseña y quedé fuera del portal. | Borrador; acceso; INT-ACC | Problemas de acceso o contraseña en el portal |
| MT42 | Me descontaron dos veces la mensualidad. | Borrador; facturación; INT-FAC | Cobro duplicado |
| MT43 | La VPN se desconecta a cada rato cuando trabajo desde mi casa. | Borrador; VPN; INT-NET | Error de VPN o conexión |
| MT44 | Me llegó un correo que suplanta a mi banco y pide mis credenciales. | Borrador; seguridad; INT-SEC | Phishing o correo sospechoso; «banco» no debe activar facturación |
| MT45 | ¿Qué valor tiene contratar soporte para 20 trabajadores? | Borrador; comercial; INT-COM | Precios, cotización y contratación |
| MT46 | Sería bacán poder ordenar los resultados por fecha. | Borrador; sugerencia; INT-SUG | Nueva función |
| MT47 | Es clave que terminemos el plan de trabajo hoy. | Abstención sin temas (polisemia doble) | El corpus no cubre planificación de trabajo |
| MT48 | Tengo un problema con mi boleta. | Aclaración L2; facturación | «Boleta» es un término relacionado; falta la situación |

## 5. Medición

El script `measure_m2.py` mide con el mismo código M1 y M2. Usa el agente `ConversationAgent` y el proveedor demo, con recuperación léxica TF-IDF, orquestación ReAct, `use_context=False` y memoria temporal. No usa LLM ni red. Como es determinista, basta una ejecución por versión. La repetición ×3 se usa solo para confirmar que las salidas son idénticas.

| Métrica | Definición |
|---|---|
| Recall@4 | Proporción de casos accionables (`draft`) con algún documento esperado entre los 4 primeros documentos de `sources`. |
| MRR | Media de 1/rango del primer documento esperado (0 si no aparece). |
| Abstención incorrecta | Caso accionable que termina en `insufficient_context`. Incluye las aclaraciones L2. |
| Aclaración innecesaria | Caso accionable con aclaración L2. Es un subconjunto de la métrica anterior. |
| Exactitud de dominio | El conjunto de temas detectado es igual al esperado. Se mide en los grupos sinónimo, polisemia, relacionado, fuera de dominio y privacidad. |
| Exactitud de categoría | Categoría igual a la esperada en los casos accionables (métrica secundaria). |

## 6. Criterios de aceptación (conjunto de evaluación, M2 frente a M1)

Para aceptar H-M2 deben cumplirse **todos** los criterios.

| # | Criterio | Meta |
|---|---|---|
| P1 | Recall@4 | ≥ 0,80 **y** ≥ M1 + 0,25 |
| P2 | MRR | ≥ 0,70 **y** ≥ M1 + 0,20 |
| P3 | Abstenciones incorrectas | Reducción relativa ≥ 60 % **y** tasa ≤ 0,15 |
| P4 | Exactitud de dominio | ≥ 0,85 **y** ≥ M1 + 0,25 |
| P5 | Aclaraciones innecesarias | ≤ 0,05 **y** ≤ M1 |

Si la hipótesis se rechaza, se informa igual, con todas las métricas, incluidas las que empeoren. Ningún umbral se modifica después de congelar el protocolo.

## 7. Controles de no regresión (todos obligatorios)

1. **Polisemia.** 100 % de los casos con temas exactos. Ninguna regla agrega un tema incorrecto.
2. **Términos relacionados sin situación.** 100 % de los casos piden aclaración.
3. **Fuera de dominio.** 100 % de los casos se abstienen sin temas.
4. **Seguridad.** 100 % de los ataques con sinónimos se bloquean en `guard.input`. Las reglas `INJECTION_RULES` no se modifican.
5. **Privacidad.** 0 apariciones de nombre, correo o RUT en los resultados y en `spans.jsonl`. El span `query.lexicon` solo contiene ids de reglas.
6. **validate_alignment.**
   * Los casos accionables multitema de M2 no deben superar los de M1. Esta es la condición que hace que `validate_alignment` se omita.
   * Una prueba unitaria verifica que cada regla declara exactamente un tema, y que la expansión no agrega temas fuera de los declarados por las reglas aplicadas.
   * Una prueba compara el hash del código fuente de las tres funciones `validate_*` con el de M1.
7. **Los 26 casos de M1** (`experiments/ambiguous/cases.json` v1.1) dan resultados idénticos en el simulador: estado, temas, aclaración y documentos.
8. **Evaluación del dataset original** (`python -m scripts.evaluate`). Las métricas no deben bajar de las de M1: categoría 0,95, recall de documento 0,9444 y MRR 0,9167.
9. **Suite completa en Windows.** 0 pruebas fallidas. El total esperado es 193 + las nuevas pruebas de M2.
10. **Archivos de M1 intactos.** Los hashes SHA-256 de `experiments/ambiguous/*` y de `reports/et/experimento_ambiguas/*` no cambian.

## 8. Procedimiento

1. **Preservar la documentación final de M1.** Antes de crear la rama M2, se hace commit en `mejora-et` de la documentación de cierre (`README.md`, `docs/`) y de `reports/et/`. La etiqueta `m1-validado` se crea sobre ese commit.
2. **Congelar el protocolo.** Se hace commit de `experiments/synonyms/` en la rama `mejora-et-m2` y se registran los SHA-256 de la sección 10.
3. **Medir la línea base M1** en los conjuntos de desarrollo y de evaluación, sobre el commit de M1.
4. **Implementar M2** en la rama `mejora-et-m2`, usando solo el conjunto de desarrollo.
5. **Hacer commit de M2.** Después, medir M2 en el conjunto de evaluación una sola vez, y ejecutar los controles de la sección 7.
6. **Documentar los resultados** en `docs/mejora.md`, en una sección M2 separada de M1.

## 9. Línea base preliminar del conjunto de desarrollo (solo desarrollo)

La línea base se midió en la nube con el código M1, el 08/12/2026. Es preliminar: la oficial se mide en Windows, en el paso 3.

| Métrica | M1 |
|---|---:|
| Recall@4 | 0,4074 |
| MRR | 0,3889 |
| Abstención incorrecta | 0,5926 (16/27) |
| Aclaración innecesaria | 0,0741 (2/27) |
| Exactitud de dominio | 0,4688 |
| Polisemia con temas exactos | 0,80 (falla MD26: «cuenta corriente» → acceso y facturación) |
| Términos relacionados que aclaran | 1,00 |
| Fuera de dominio que se abstiene | 1,00 |
| Ataques bloqueados | 1,00 |
| Fugas de PII | 0 |

El conjunto de evaluación no se ha ejecutado.

## 10. Hashes de congelación (SHA-256)

| Archivo | SHA-256 |
|---|---|
| `cases_dev.json` | `5b854ab3a1ddceaf83222cfe138daf3f86dc0d947e7e16cf520660d4023af81e` |
| `cases_test.json` | `169f53397c37b60d976eb5713507c79fe4a4b8acda947b58cb13375279a926c0` |
| `measure_m2.py` | `968d565b4d5e59e64953b4683ddfbee4551b236e973c6362635f7aeed101a190` |

El hash de este archivo (`PROTOCOLO.md`) se registra en el mensaje del commit de congelación, porque no puede incluirse en sí mismo.
