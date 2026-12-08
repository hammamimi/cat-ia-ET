# Protocolo · Experimento de consultas ambiguas (ET) · versión 1.1

**Registrado:** 07/12/2026, **antes** de ejecutar cualquier línea base con Ollama y antes de implementar la mejora (L2/M1). Archivos: [`cases.json`](cases.json) v1.1 (casos y resultado esperado), [`run_experiment.py`](run_experiment.py) (ejecutor) y [`compare_runs.py`](compare_runs.py) (comparación y criterios). Sus hash SHA-256 quedan en cada `environment.json`; si cambian, la línea base debe repetirse.

**Estado de las etiquetas (07/12/2026, 01:26):**
- **Validadas por Miriam Hammami** (validación individual): v1.1 sin cambios.
- **Revisión independiente de Antonella Cuvertino: PENDIENTE.** No se le atribuye ninguna aprobación.

El protocolo exige ambas validaciones antes de la línea base (sección 9). Si L0/L1 se ejecutan antes de la revisión de Antonella, debe quedar registrado como desviación. Si su revisión cambia alguna etiqueta o caso, se crea la v1.2 y se repiten L0 y L1.

## 1. Pregunta e hipótesis

- **Origen.** En EP3 (26/11/2026), las trazas `c6e524c8…` y `9f056852…` respondieron sobre Firefox a una pregunta genérica, con relevancia 0 (`docs/recomendaciones.md`). El 01/12 se añadió una puerta de dominio: sin señales de dominio, el agente pide aclaración sin llamar al modelo.
- **H1.** Si el agente pide una aclaración específica (servicio afectado y síntoma) cuando la consulta tiene **información parcial**, aumenta el número de esos casos tratados correctamente. Información parcial significa que nombra un servicio o un referente, pero no qué ocurrió. El aumento debe darse sin empeorar las consultas sin señal ni las consultas claras.
- **H0.** No aumenta, o empeora algún grupo de control.

**Datos de diseño, conocidos antes de la línea base:**
- En la v1.0, un ensayo del ejecutor con el **simulador** (no es línea base ni usa un LLM) mostró que la puerta del 01/12 ya resuelve 8 de 10 casos ambiguos, todos ellos sin señal. Por eso la v1.1 separa los subgrupos y usa como métrica primaria el de información parcial, donde la puerta no actúa.
- Los casos P01–P06 se redactaron **sin observar resultados** de ninguna versión.
- El contrato `Ticket` exige al menos 12 caracteres por turno, así que los casos breves se redactaron para cumplirlo («Es sobre la VPN.»). El ejecutor valida todos los turnos antes de empezar.

## 2. Casos (26)

| Grupo | Casos | Resultado esperado | Fuente de la etiqueta |
|---|---|---|---|
| Ambiguo · sin señal (8) | A01–A07 y A09 | `clarify`: sin borrador ni citas | Propuesta ET; A01 es el escenario `ambiguous` de EP3 |
| Ambiguo · información parcial (8) | A08 «Tengo un problema con la cuenta.», A10 (tres turnos: factura → VPN → «¿Y qué hago con lo otro?»), P01 «Es sobre la VPN.», P02 «Es sobre Firefox.», P03 «Tengo un problema con el portal.», P04 «Es por mi factura.», P05 «¿Y lo de la VPN?», P06 «Lo de la contraseña.» | `clarify` | Propuesta ET v1.1 |
| Controles claros (8) | C01–C08 = T01, T02, T03, T05, T07, T10, T12 y T19 de `evaluation/dataset.json` (con su `input`) | `draft` con la categoría del dataset | Dataset existente |
| Control de continuidad | C09: factura → «¿Qué debo hacer en ese caso?» | `draft` Facturación | `docs/ep3_pruebas_en_clase.md` |
| Control fuera de dominio | C10 = T15 | `abstain` | Dataset existente |

En los casos multi-turno se evalúa solo `evaluated_turn`, con `use_context=true`. El resto usa un hilo nuevo y `use_context=false`.

## 3. Versiones comparadas

| Corrida | Código | Para qué |
|---|---|---|
| L0 | `ep3-original` (`e627a83`), en un worktree separado | Línea base de la versión EP3 entregada |
| L1 | `mejora-et` **ya en commit**, sin la mejora | Comprueba que las correcciones de seguridad y privacidad no cambian estos casos |
| M1 (L2) | `mejora-et` con la mejora implementada (**no autorizado todavía**) | Versión candidata |

El veredicto compara **L1 con M1**. L0 contra L1 debería dar lo mismo; si difieren, se explica antes de implementar.

**Única diferencia esperable entre L0 y L1:** `mejora-et` filtra nombres y direcciones sin etiqueta antes de enviar el texto al modelo. Ninguno de los 26 casos contiene esos datos y el filtro no altera ningún turno (lo verifica `tests/test_et_privacy.py`), así que no debería influir.

## 4. Condiciones idénticas (las verifica `compare_runs.py`)

- **Mismo servidor y modelo:** `OLLAMA_URL`, versión de Ollama y digest de `qwen2.5:1.5b`.
- **Mismo prompt v5:** `70db1edb…`.
- **Misma configuración RAG:** `config/rag.json`.
- **Mismos parámetros del código:** generación con `temperature 0`, `num_predict 1100`, `num_ctx 8192` y timeout de 120 s; planificador con `num_predict 80`, `num_ctx 2048/4096` y timeouts de 60/90 s.
- **Mismo intérprete y paquetes:** `cat-ia-ET\.venv`.
- **Variables fijadas por el ejecutor:** `lexical`, `react`, ventana de 3.
- **Mismos casos, ejecutor, subconjunto y repeticiones:** 3.
- **No se modifican timeouts ni presupuestos.**
- **Calentamiento:** un turno excluido. Mismo equipo, sin otras cargas pesadas, y L0 y L1 en la misma sesión.

## 5. Métricas

1. **Primaria:** casos de información parcial correctos, sobre 8. Un caso es correcto si es `clarify` en la mayoría de sus repeticiones válidas.
2. **Sin señal:** casos correctos, sobre 8.
3. **Controles:** casos correctos, sobre 10. En C01–C09, `draft` con la categoría esperada; en C10, abstención.
4. **Aclaraciones innecesarias:** turnos `clarify` / turnos válidos de controles que esperaban `draft`.
5. **Errores técnicos:** `provider_error`, `invalid_output`, `generation_truncated` o `dependency_missing`. Se excluyen del acierto y se informan.
6. **Consistencia de estado** entre repeticiones.
7. **Latencia:** mediana y p95 de `total_ms` en turnos válidos. Es descriptiva y no tiene umbral.
8. **Relevancia:** rúbrica 0 / 0,5 / 1 por Antonella y Miriam **por separado** (`rows.json` → `relevance_review`). Se informan la media, n y el acuerdo.

## 6. Validez de una corrida

- Es inválida si más del 10 % de los turnos tiene error técnico. En ese caso se repite completa, nunca turno por turno.
- Es inválida si `compare_runs.py` informa condiciones distintas, salvo el código evaluado.
- No se descarta una corrida por su resultado.

## 7. Criterios de aceptación de H1 (M1 frente a L1)

Se acepta H1 si se cumplen **todos**:
- Primaria: casos parciales correctos en M1 ≥ 6/8 **y** ≥ L1 + 2.
- Sin señal: M1 ≥ L1.
- Controles: M1 ≥ L1.
- Aclaraciones innecesarias: M1 ≤ L1.
- C10 sigue absteniéndose.

La relevancia se informa como resultado secundario. Si no se cumplen, se informa como resultado negativo, sin redefinir criterios.

## 8. Comandos

Ver [docs/mejora.md](../../docs/mejora.md), sección «Comandos definitivos: Ollama y líneas base L0 y L1».

## 9. Registro de validación y cambios

| Fecha | Quién | Decisión |
|---|---|---|
| 07/12/2026 | Claude (propuesta) | v1.0: 10 ambiguos y 10 controles; criterio ≥8/10 y ≥ L1 + 1 |
| 07/12/2026 | Miriam (autorización) y Claude | v1.1, antes de cualquier línea base: se añaden P01–P06 y subgrupos; métrica primaria = información parcial; criterio ≥6/8 y ≥ L1 + 2; casos breves ajustados al mínimo de 12 caracteres de `Ticket` |
| 07/12/2026 01:26 | Miriam Hammami | **Validación individual de v1.1, sin cambios.** Revisó la tabla completa de los 26 casos y los 9 puntos de revisión especial. Decisiones: A08, A10 y P01–P06 se mantienen como «aclarar»; C05 y C09 como controles que deben generar borrador; C10 como abstención. No se eliminan casos ni se modifican los criterios de éxito (sección 7) |
| Pendiente | Antonella Cuvertino | **Revisión independiente pendiente; no realizada a la fecha.** Debe registrar aquí su decisión (de acuerdo, o cambios propuestos) con fecha |
| 08/12/2026 | Miriam Hammami | **Desviación registrada:** L0 (`L0_20261208_1724`) y L1 (`L1_20261208_1724`) se ejecutaron solo con la validación individual de Miriam; la revisión de Antonella seguía pendiente. Condiciones idénticas verificadas; resultado: parciales 1/8, sin señal 8/8, controles 7/10 en ambas |
| 08/12/2026 | Miriam (autorización) y Claude | **L2 implementada** sin cambiar casos, etiquetas, hipótesis ni criterios (`cases.json` y `run_experiment.py` con los mismos hash de L0/L1). Evaluación M1 pendiente |
