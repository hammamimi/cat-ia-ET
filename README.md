# CAT-IA · Asistente de tickets con evidencia

Proyecto académico de **Antonella Cuvertino y Miriam Hammami** para ISY0101, Ingeniería de Soluciones con IA. Docente: **Sebastián Ignacio Sánchez Morales**. Nexo TI es una organización **ficticia** usada para el caso de estudio.

CAT-IA clasifica tickets, recupera procedimientos internos simulados y dos síntesis de guías públicas de Mozilla, calcula la prioridad con reglas y propone una **respuesta útil para quien abrió el ticket**, con citas para revisión humana. Funciona localmente con Ollama o con un simulador identificado como tal. No ejecuta acciones sobre cuentas ni envía respuestas a clientes.

## Qué revisar primero

| Etapa | Documento principal | Demostración y evidencia |
|---|---|---|
| Evolución EA1 → EP3 | [Bitácora escrita desde la perspectiva de Antonella](docs/bitacora_evolucion_EA1_EP3.md) y [PDF](deliverables/bitacora_evolucion_EA1_EP3.pdf) | Hitos respaldados por commits y resultados, sin inventar fechas de clases. |
| EA1 · LLM y RAG | [Informe técnico](docs/02_informe_tecnico.md), [dossier](deliverables/dossier_completo_CAT-IA.pdf) y [presentación](deliverables/presentacion_CAT-IA.pdf) | [Resultados EA1](reports/RESUMEN_RESULTADOS.md) y [fuentes](data/sources.json). |
| EP2 · agentes y memoria | [Arquitectura y decisiones](docs/03_agentes_ea2.md) y [presentación](docs/presentacion_EA2_CAT-IA.pdf) | [Resultados EP2](reports/EA2_RESULTADOS.md) y [retroalimentación](reports/FEEDBACK_RESULTADOS.md). |
| **ET · mejora con hipótesis (rama `mejora-et`)** | [Registro de la mejora y resultados](docs/mejora.md), [protocolo experimental](experiments/ambiguous/PROTOCOLO.md), [datos personales](docs/datos_personales.md) y [diagnóstico](docs/diagnostico_et.md) | Evidencias en `reports/et/` (pruebas en Windows y experimento L0·L1·M1 con Ollama). Ver «Etapa ET» más abajo. |
| EP3 · observabilidad y seguridad | [Presentación actual](docs/presentacion_EP3_CAT-IA.pdf), [texto editable](docs/15_presentacion_ep3.md), [revisión docente](docs/revision_docente_EP3.md) y [contrato JSONL](docs/ep3_registros.md) | [Hallazgos](docs/ep3_hallazgos.md), [pruebas](reports/tests_ep3.xml), [guion](docs/ep3_guion.md) y [recorrido](docs/ep3_pruebas_en_clase.md). |

El [índice de documentos](docs/indice.md) distingue los archivos vigentes de las versiones históricas. Los informes antiguos describen el estado de cada evaluación en su momento; el código de `main` corresponde al estado de EP3 (etiqueta `ep3-original`). La rama `mejora-et` contiene la etapa ET.

## Ejecutar

En Windows, con Python 3.12:

```powershell
.\instalar.bat
.\instalar_ea2.bat
.\iniciar.bat
```

Abre **http://127.0.0.1:8000** para el agente, **http://127.0.0.1:8000/ep3** para el dashboard y `/docs` para la API. La configuración de ejemplo es [.env.example](.env.example). El modo `demo` redacta orientaciones con **plantillas condicionadas por la evidencia recuperada** para practicar sin Ollama; **no es una inferencia LLM** ni mide la calidad de un modelo. Por ejemplo, ante «Necesito cotizar soporte técnico para mi VPN», pide cantidad de usuarios y necesidades para derivar la cotización, en vez de copiar la definición de Dudas Comerciales. Para Ollama local, instala `qwen2.5:1.5b`, configura `CATIA_PROVIDER=ollama` y la URL de tu servidor en `.env`, y reinicia la app. En el equipo que dispone de `.tools/ollama/ollama.exe`, ejecuta primero `iniciar_modelo_local.bat` en otra ventana: utiliza el puerto `11435`, por lo que `.env` debe indicar `OLLAMA_URL=http://127.0.0.1:11435`. El ejecutable y los modelos portátiles **no están en Git ni en el ZIP**; en otro equipo hay que instalarlos. La recuperación híbrida opcional requiere además `nomic-embed-text` y `CATIA_RETRIEVER=hybrid`; las mediciones entregadas identifican el recuperador utilizado.

Para mostrar EP3: carga `reports/review_ollama_traces.jsonl` con el selector del dashboard, filtra un escenario, selecciona `trace_id` y lee el span fallido más profundo. **Abrir evidencia incluida** muestra el baseline anterior, `reports/ep3_traces.jsonl`. Los dos conjuntos corresponden a momentos distintos y no deben mezclarse como una mejora estadística. El dashboard también admite el formato del [archivo JSONL del docente](docs/ep3_lectura_archivo_docente.md), aunque ese archivo no traiga etiquetas de calidad. [Consultas copiables](docs/ep3_pruebas_en_clase.md).

## Etapa ET (ramas `mejora-et` y `mejora-et-m2`)

**Resumen:**
- Integra RAG (EA1), herramientas y memoria (EP2) y observabilidad (EP3).
- Corrige la seguridad: el guard de inyección se aplica en todos los flujos.
- Mejora la observabilidad: bloqueos frente a errores, origen de cada error y decisiones de los guards.
- Amplía la protección de datos personales.
- Aplica una mejora derivada de las recomendaciones de EP3: **aclarar consultas con información parcial** (L2).
- La mejora se evaluó con una hipótesis registrada antes de implementarla: parciales de 1/8 a **8/8**, sin pérdidas en los controles; **hipótesis aceptada** (evaluación real con Ollama, 3 repeticiones).
- Segunda mejora, **M2: léxico controlado de sinónimos y variantes** (chilenismos, anglicismos, errores ortográficos, conjugaciones y polisemia) en `catia/lexicon.py`. Con un protocolo congelado y 48 casos de evaluación, las abstenciones incorrectas bajaron de 21/37 a 1/37 y Recall@4 subió de 0,43 a 0,97; **hipótesis aceptada** en evaluación **determinista** (simulador y TF-IDF, sin LLM). Las respuestas retenidas subieron de 2 a 6.
- Detalle, métricas que empeoran y límites en [docs/mejora.md](docs/mejora.md). Etiquetas: `ep3-original`, `m1-validado`, `m2-protocolo`.

### 1. Instalación (Windows, PowerShell)

Requiere **Python 3.12 o 3.13** (las versiones fijadas de `numpy` y `scipy` no admiten 3.10). Ejemplo con el Python 3.13 de Laragon:

```powershell
cd C:\ruta\a\cat-ia
& "C:\laragon\bin\python\python-3.13\python.exe" -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

`instalar.bat` hace lo mismo con el `python` del PATH, que también debe ser 3.12 o superior. CrewAI es opcional (`instalar_ea2.bat`); sin él se omite una prueba.

### 2. Ejecución

```powershell
.\iniciar.bat
```

- Agente: http://127.0.0.1:8000
- Dashboard: http://127.0.0.1:8000/ep3
- API: http://127.0.0.1:8000/docs

Por defecto `CATIA_PROVIDER=demo` (simulador, no es un LLM). Para el modelo real, ver la sección 4.

### 3. Pruebas

```powershell
Remove-Item Env:PYTHONUTF8, Env:PYTHONIOENCODING -ErrorAction SilentlyContinue
$env:CATIA_PROVIDER = "demo"
.\.venv\Scripts\python.exe -m pytest -q -p no:cacheprovider tests --junitxml=reports\et\tests_verificar.xml
node tests\check_ep3_dashboard_import.js
```

- **Resultado registrado en Windows (08/12/2026):** con L2, 193 aprobadas, 0 fallidas y 1 omitida (CrewAI), en 33,65 s (`reports/et_publico/tests_et_L2.xml`). Con M2, **258 aprobadas, 0 fallidas y 1 omitida**, en 22,77 s (`reports/et_publico/tests_et_M2.xml`). La prueba del dashboard tiene cuatro secciones OK.
- `verificar.bat` ejecuta la suite, la cobertura, la prueba del dashboard y las evaluaciones demo, y escribe solo en `reports\et\`.
- Las pruebas de ET están en `tests/test_et_*.py`: seguridad, evidencias, privacidad, experimento y aclaración.

### 4. Ollama local con `qwen2.5:1.5b` (condiciones del experimento)

```powershell
.\.venv\Scripts\python.exe -m scripts.prepare_local_ollama      # Ollama portátil v0.33.3 (CPU) en .tools\ (fuera de Git)
.\iniciar_modelo_local.bat                                        # terminal A: servidor en 127.0.0.1:11435
$env:OLLAMA_HOST = "127.0.0.1:11435"                              # terminal B
.\.tools\ollama\ollama.exe pull qwen2.5:1.5b
```

Para usar el modelo en la app, en `.env` hay que fijar `CATIA_PROVIDER=ollama` y `OLLAMA_URL=http://127.0.0.1:11435`, y después reiniciar con `iniciar.bat`. Para una prueba breve real, que escribe en `reports\et\`: `.\.venv\Scripts\python.exe -m scripts.smoke_llm`.

### 5. Dashboard de observabilidad (`/ep3`)

- **Formatos:** acepta JSONL, un arreglo JSON o un objeto con una lista (`spans`, `records`, `events`…), en formato CAT-IA v1, el del docente o con nombres de campo alternativos. Los registros inválidos se omiten con aviso de **análisis parcial**; las trazas sin raíz o con un padre ausente se marcan **incompletas**; los estados y las duraciones sin unidad declarada no se suponen.
- **Vistas:** resumen con fórmula y explicación de cada indicador, tabla de errores (origen confirmado o inferido, propagación, bloqueo y retención), filtros de trazas, resumen descriptivo de la traza y recorrido temporal.
- Con «Archivo de trazas» se carga `runtime/traces.jsonl` (uso local) o el `spans.jsonl` de un experimento en el repositorio: `reports/et_publico/experimento_ambiguas/<corrida>/spans.jsonl` (M1) o `reports/et_publico/experimento_sinonimos/<corrida>/spans.jsonl` (M2). El archivo se procesa solo en el navegador.
- **Tarjetas:** «Trazas con error técnico» (excluye bloqueos y retenciones), «Bloqueos de seguridad», «Retenciones de salida» y «p95 ms sin bloqueos».
- **Por traza:** «Error original» con sus propagaciones y el panel «Decisiones de guard». Muestra `guard.input` (permitido/bloqueado), `query.lexicon` (M2: ids de las reglas léxicas aplicadas, o «Sin reglas léxicas»), `guard.clarity` (aclaración solicitada/accionable) y `guard.output` (aceptado/retenido). El span `query.lexicon` no contiene texto del ticket.
- La casilla «Mostrar input/output saneados» está desactivada por defecto y su filtro es parcial. Detalle en [datos_personales.md](docs/datos_personales.md).

### 6. Reproducir el experimento (L0 · L1 · M1)

El protocolo, los casos y los criterios están en [experiments/ambiguous/PROTOCOLO.md](experiments/ambiguous/PROTOCOLO.md). L0 es el código EP3, L1 `mejora-et` sin L2 (commit `9dea6c9`) y M1 `mejora-et` con L2.

```powershell
git worktree add --detach ..\cat-ia-EP3 ep3-original          # L0 en una carpeta separada
$env:OLLAMA_URL = "http://127.0.0.1:11435"; $env:OLLAMA_MODEL = "qwen2.5:1.5b"
$stamp = Get-Date -Format "yyyyMMdd_HHmm"; $base = "reports\et\experimento_ambiguas"
.\.venv\Scripts\python.exe experiments\ambiguous\run_experiment.py --code-root ..\cat-ia-EP3 --label L0 --out "$base\L0_$stamp" --provider ollama --repetitions 3
.\.venv\Scripts\python.exe experiments\ambiguous\run_experiment.py --code-root . --label M1 --out "$base\M1_$stamp" --provider ollama --repetitions 3
.\.venv\Scripts\python.exe experiments\ambiguous\compare_runs.py "$base\L0_$stamp" "$base\M1_$stamp"
```

- Para reproducir L1, crea otro worktree en `9dea6c9` y úsalo como `--code-root`.
- El ejecutor se detiene si Ollama no responde, si falta el modelo, si un caso no cumple el contrato `Ticket` o si la carpeta de salida no está vacía.
- `compare_runs.py --decision` aplica los criterios registrados y se niega a dar un veredicto si las condiciones difieren.
- Sin Ollama, `--provider demo` permite ensayar el ejecutor, pero **no** es una evaluación del LLM.

### 6b. Reproducir M2 (sinónimos y variantes, evaluación determinista)

El protocolo, los casos y los criterios están en [experiments/synonyms/PROTOCOLO.md](experiments/synonyms/PROTOCOLO.md), congelados en la etiqueta `m2-protocolo`. La medición usa el simulador y TF-IDF, sin Ollama, y no sobrescribe carpetas existentes.

```powershell
git worktree add --detach ..\cat-ia-M1 m1-validado               # código M1 en una carpeta separada
$o = "reports\et\experimento_sinonimos"; $t = "experiments\synonyms\cases_test.json"
.\.venv\Scripts\python.exe -B experiments\synonyms\measure_m2.py --code-root ..\cat-ia-M1 --cases $t --label M1-test --out "$o\M1_test"
.\.venv\Scripts\python.exe -B experiments\synonyms\measure_m2.py --code-root . --cases $t --label M2-test --out "$o\M2_test"
```

Cada carpeta contiene `rows.json` (un resultado por caso, con `lexicon_rules`), `summary.json` (métricas y hashes de casos y script) y `spans.jsonl` (cargable en `/ep3`). Las corridas nuevas se escriben en `reports/et/` (local); para publicarlas, ejecuta `scripts\sanitize_evidence.py` (sección 7). Para extender el léxico, agrega una `Rule` o una `Mask` con un id nuevo en `catia/lexicon.py` y una prueba en `tests/test_et_lexicon.py`.

### 7. Evidencias ET

Las evidencias publicadas están en **`reports/et_publico/`**: son copias de los originales sin la ruta del usuario de Windows ni el nombre del equipo, y por lo demás idénticas byte a byte. Los originales se generan en `reports/et/`, que queda solo en la copia local y no se versiona.

- `reports/et_publico/MANIFIESTO.csv` enlaza cada copia con su original: tamaño y SHA-256 de ambos, codificación, reemplazos y estado (`saneado` o `copia_identica`).
- `reports/et_publico/SHA256SUMS.txt` contiene los hashes de las copias.
- Para comprobarlas, o para agregar evidencias nuevas sin reescribir las existentes: `.\.venv\Scripts\python.exe scripts\sanitize_evidence.py --user <usuario> --host <equipo> [--verify]`.

| Evidencia (en `reports/et_publico/`) | Contenido |
|---|---|
| `tests_et_*.xml` y `pytest_et_*.txt` | Pruebas en Windows: línea base, rondas 1 a 3, L2 y M2 (258 aprobadas, 1 omitida) |
| `llm_smoke_20261207T041925Z.json` | Prueba de integración real con Ollama |
| `experimento_ambiguas/{L0,L1,M1}_*/` | M1, evaluación **real con Ollama**: `environment.json` (condiciones), `rows.json` (78 turnos), `summary.json` y `spans.jsonl` (trazas para el dashboard) |
| `experimento_ambiguas/comparacion_*.txt` y `*.log` | Comparaciones L0-L1 y L1-M1 con la decisión, y salida de consola de cada corrida |
| `experimento_sinonimos/{M1_dev,M1_test,M1_test_r2,M2_test,M2_test_r2,M2_test_r3}/` | M2, evaluación **determinista** (simulador y TF-IDF): `rows.json`, `summary.json` y `spans.jsonl`. Las tres ejecuciones de M2 son idénticas |

Las evidencias de EP3 en `reports/` no se modifican: los evaluadores escriben siempre en `reports/et/` con fecha y hora. **No implementado en ET** (registrado como mejora futura): reducción de `evidence_mismatch`, arranque en frío, rediseño visual del dashboard y evaluación de M2 con Ollama. Los sinónimos se implementaron como M2.

## Observabilidad EP3 en breve

Cada consulta crea una raíz `turn` y spans hijos para controles, planificación, herramientas, generación y validación. El agente escribe `runtime/traces.jsonl`; cada línea lleva `trace_id` (consulta), `span_id` (paso), `parent_span_id` (paso que lo llamó), `name`, `started_at`, `latency_ms`, `tokens_in`, `tokens_out`, `ok` y, cuando falla, `error_type` y `error_message`. Los tokens no conocidos son `null`, no cero. [Contrato completo y cálculo](docs/ep3_registros.md).

El dashboard calcula mediana y p95 con las duraciones de las raíces; la tasa de error cuenta consultas con al menos un span fallido. La exactitud compara `category` con `expected_category` solo si hay etiquetas. La consistencia compara el estado entre repeticiones del mismo caso. Fidelidad, precisión de contexto y relevancia se muestran únicamente si existe una revisión anotada; un archivo nuevo puede mostrar **Sin evaluación**. Los tres escenarios reproducibles son consulta típica, consulta ambigua y fallo de herramienta. Para generarlos, ejecuta `python -m scripts.evaluate_ep3 --provider demo` u `--provider ollama` desde `.venv`; los resultados de ambos proveedores se mantienen separados.

Ejemplo de salida en modo demo: «Necesito cotizar soporte técnico para mi VPN» → `Dudas Comerciales`, prioridad `Baja`, cita `INT-COM` y una respuesta que pide cantidad aproximada de usuarios y necesidades. Es un borrador con `needs_review=true`, no una cotización emitida. Las versiones exactas de FastAPI, Pydantic, CrewAI y otras dependencias están fijadas en [requirements.txt](requirements.txt) y [requirements-ea2.txt](requirements-ea2.txt); la API del modelo es [Ollama Chat](https://docs.ollama.com/api/chat). Las fuentes y sus URL originales están en [data/sources.json](data/sources.json).

## Verificar y entregar

```powershell
.\.venv\Scripts\python.exe -m pytest -q tests --junitxml=reports/et/tests_verificar.xml
.\.venv\Scripts\python.exe -m scripts.evaluate_teacher_review --provider demo
.\.venv\Scripts\python.exe -m scripts.build_ep3_documents
.\.venv\Scripts\python.exe -m scripts.package
.\.venv\Scripts\python.exe -m scripts.check_package
```

`reports/tests_ep3.xml` es evidencia histórica de EP3; las ejecuciones nuevas escriben en `reports/et/`. `scripts.build_ep3_documents` regenera documentos de EP3 y solo debe usarse de forma deliberada. Para comprobar el importador del dashboard con ambos formatos JSONL y el borrado de métricas anteriores, ejecuta `node tests/check_ep3_dashboard_import.js` si tienes Node instalado. Esta prueba es adicional a la suite Python.

En EP3 la suite registró **90 pruebas aprobadas**; en ET, **258 aprobadas y 1 omitida** con M2 (ver «Etapa ET»). En seis casos nuevos el simulador coincidió con el estado y categoría esperados; en un subconjunto posterior de tres casos con Ollama coincidieron dos. Una consulta sobre «red privada» siguió retenida por el control temático. Las pruebas funcionales no certifican fidelidad semántica. La evaluación de tres borradores del baseline fue asistida por Codex y está pendiente de validación independiente por las estudiantes. [Interpretación y límites](docs/revision_docente_EP3.md).

El ZIP entregable se genera en `dist/CAT-IA_entrega.zip`. `.env`, modelos, memoria SQLite, trazas locales, cachés y ZIP generados quedan fuera de Git. El paquete incluye código, dependencias, corpus, pruebas, documentación, evidencias y presentaciones, y se verifica por hashes y arranque desde una extracción aislada usando las dependencias instaladas.

## Dónde está cada componente

| Ruta | Función |
|---|---|
| `catia/` | FastAPI, recuperación, agentes, memoria, políticas, privacidad y telemetría. |
| `web/` | Interfaz del agente y dashboard EP3. |
| `data/`, `config/` | Fuentes internas simuladas, síntesis externas y parámetros RAG. |
| `prompts/v1.txt`–`v5.txt` | Versiones de las instrucciones del **agente CAT-IA**; `v5` es la activa en el agente conversacional. Son código del proyecto, no instrucciones para quien revisa el repositorio. |
| `tests/`, `evaluation/`, `reports/` | Pruebas, conjunto sintético y resultados identificados por etapa y proveedor. |
| `docs/`, `deliverables/` | Fuentes editables y PDF para evaluación y defensa. |

La memoria SQLite conserva tres turnos y caduca por defecto a las 24 horas; se filtran patrones de datos personales antes del modelo y de nuevo al guardar. [Alcance real del filtro](docs/privacidad.md). Las citas prueban procedencia textual, no respaldo completo; toda salida exige revisión humana. No hay autenticación empresarial, cifrado de la base ni evaluación generalizable de calidad. El chat con selección y carga de documentos se documenta como [propuesta para ET](docs/recomendaciones.md).
