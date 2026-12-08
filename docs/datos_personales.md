# Tratamiento de datos personales · CAT-IA (ET)

Actualizado: 08/12/2026 · Rama `mejora-et` · Autoras del proyecto: Antonella Cuvertino y Miriam Hammami.

Este documento describe **lo que el código hace hoy** con los datos personales y cómo se verifica. Nexo TI es una organización ficticia y todos los tickets de pruebas, evaluación y experimento son sintéticos. CAT-IA es un prototipo académico. Este documento **no certifica cumplimiento legal** ni equivale a una evaluación de impacto. El antecedente de EP3 está en [privacidad.md](privacidad.md); aquí se integran los cambios de la etapa ET.

## 1. Qué datos personales pueden aparecer

| Dónde | Qué puede contener | Origen |
|---|---|---|
| Texto del ticket (`Ticket.text`, 12 a 4000 caracteres) | Nombre, RUT, correo, teléfono, dirección, claves u otros datos que escriba quien consulta | Formulario web o `POST /api/tickets/analyze` |
| Campos de impacto (`impact`, `service_down`, `security_incident`) | Datos operativos, no personales | Operador |
| Respuesta del modelo | Podría repetir datos del ticket | Ollama local o simulador |
| Memoria del hilo (SQLite) | Mensajes y borradores de la conversación | `MemoryStore` |
| Trazas técnicas (JSONL) | Metadatos de ejecución y mensajes de error | `catia/telemetry.py` |
| Evidencias de evaluación (`reports/`) | Resultados de tickets sintéticos y metadatos del equipo de prueba | Scripts de evaluación |

El modelo se ejecuta **localmente** (Ollama en `127.0.0.1`; puerto 11435 en la versión portátil). Con la configuración entregada, el texto no se envía a servicios externos. La API se sirve solo en loopback (`iniciar.bat` usa `--host 127.0.0.1`).

## 2. Medidas implementadas

### 2.1 Minimización por patrones antes del modelo (`catia/privacy.py`)

`redact_text` reemplaza, **sin conservar el valor original** ni un diccionario para revertirlo:

| Dato | Ejemplo detectado | Marcador |
|---|---|---|
| Correo | `persona@example.com` | `[EMAIL]` |
| RUT, con o sin puntos, guion, espacios o K | `12.345.678-9`, `123456789` | `[RUT]` |
| Teléfono chileno o etiquetado | `+56 9 8765 4321`, `fono: 22345678` | `[TELEFONO]` |
| Claves, tokens y credenciales etiquetadas | `clave=Hola123`, `mi clave es Hola123`, `Bearer …`, `sk-…`, `ghp_…` | `[SECRETO]` |
| Nombre o dirección en campos | `nombre: Ana Pérez`, `dirección: Los Aromos 123` | `[NOMBRE]`, `[DIRECCION]` |
| **ET:** nombre en frase natural | «soy / me llamo / mi nombre es Ana María Pérez» (admite de, del, de la, de los, y) | `[NOMBRE]` |
| **ET:** dirección en frase natural | «vivo en …», «mi dirección es …», «Av./calle/pasaje Nombre 742» | `[DIRECCION]` |

La captura de una dirección termina en una conjunción o en un signo de puntuación. Así no se oculta el problema de soporte que viene después («vivo en … y no conecta la VPN»). El filtro del dashboard (`web/ep3.js`) usa las mismas reglas, y una prueba verifica que ambos producen exactamente el mismo resultado.

### 2.2 Dónde se aplica

1. **Entrada:** el agente filtra el ticket antes de buscar documentos y de llamar al modelo (`ConversationAgent` y `Agent`).
2. **Salida:** el borrador se filtra antes de entregarlo y de guardarlo.
3. **Persistencia:** `MemoryStore.append()` y `save_draft()` filtran de nuevo, incluso si se usan directamente. Al iniciar, los registros antiguos se refiltran.
4. **Trazas:** cada span pasa por `sanitize` antes de escribirse (`catia/telemetry.py`). Los spans **no contienen el texto del ticket ni la respuesta**, solo metadatos. Una prueba exige una **lista cerrada de campos**, y cualquier campo nuevo debe agregarse de forma explícita. El de ET es `clarity_topics`, que contiene solo nombres de temas.
5. **Errores HTTP 422:** informan el campo y el motivo, sin devolver el cuerpo original.
6. **Seguridad del contenido (ET):** `guard.input` bloquea las instrucciones de inyección **antes** de leer la memoria. Un ataque bloqueado no se guarda como antecedente y el resumen de la respuesta no lo repite.
7. **Aclaraciones (ET · L2):** el mensaje de aclaración nombra solo el tema («Mencionas la VPN…») y **nunca repite texto del usuario**.

### 2.3 Retención y eliminación (`catia/memory.py`, `catia/api.py`)

- Cada hilo guarda una ventana de 3 turnos y un resumen extractivo, ya filtrados.
- Caducidad absoluta: `CATIA_MEMORY_TTL_HOURS` (24 h por defecto; máximo 8760). Conversar no renueva el plazo. Al vencer se eliminan juntos la ventana, el resumen y los borradores.
- La limpieza corre al arrancar, en cada acceso a la memoria y cada 60 s mientras la API está encendida.
- Borrado manual: `DELETE /api/sessions/{id}` (botón «Borrar hilo»).
- SQLite usa `secure_delete=ON`. No se garantiza el borrado forense en discos, copias de seguridad ni archivos exportados.
- Las trazas técnicas tienen retención separada: **no** se eliminan con el TTL del hilo, aunque no contienen el texto del ticket.

### 2.4 Dashboard de observabilidad (`/ep3`, `web/ep3.js`)

- Los archivos se procesan **solo en el navegador** y no se suben al servidor.
- Hay una proyección explícita de campos (`KEEP`), y se descartan `input`, `output`, `prompt`, `messages`, `ticket`, `text`, `suggested_reply` y `summary`, aunque vengan anidados.
- `error_message` se muestra filtrado y acotado, también en el formato JSONL del profesor.
- Hay una vista de input/output **desactivada por defecto**. Con la casilla activa muestra contenido filtrado y recortado a 600 caracteres, con el aviso «filtro parcial».

### 2.5 Controles de la API

- Rechaza `POST` y `DELETE` de otro origen (HTTP 403).
- Tiene un límite local de solicitudes por minuto (`CATIA_REQUESTS_PER_MINUTE`).
- Envía cabeceras `Content-Security-Policy` y `nosniff`.
- No hay autenticación de usuarios: es un prototipo local.

## 3. Pruebas automatizadas de protección de datos

| Archivo | Qué verifica |
|---|---|
| `tests/test_privacy.py` (EP3) | Variantes de RUT, correos, teléfonos y claves; doble filtro en SQLite; resúmenes y borradores; migración de datos antiguos; borrado y caducidad; errores HTTP sin el cuerpo original |
| `tests/test_et_privacy.py` | Nombres y direcciones en frases naturales; que el dataset, los casos del experimento y el corpus no se alteren; que un nombre no llegue a la memoria, las trazas ni la respuesta; paridad Python/dashboard; conservación del problema de soporte |
| `tests/test_et_evidence.py` | Que las trazas de una ejecución real (simulador) no contengan el ticket ni datos personales y usen solo campos permitidos |
| `tests/test_et_security.py` | Bloqueo de inyección en todos los flujos antes de recuperar, planificar o generar; ataques sin efecto en la memoria |
| `tests/test_et_clarity.py` | Que la aclaración no repita datos personales ni en la respuesta ni en las trazas |
| `tests/check_ep3_dashboard_import.js` | Ocultamiento de correo, RUT, teléfono, clave y nombre; descarte de input/output; vista saneada bajo demanda |

**Resultado real en Windows** (`.venv` de Miriam, 08/12/2026 19:05): **193 aprobadas, 0 fallidas, 1 omitida** (CrewAI opcional), en 33,65 s. Las cuatro secciones de la prueba del dashboard dieron OK. Evidencia: `reports/et/tests_et_L2.xml` y `reports/et/pytest_et_L2.txt`.

## 4. Revisión de las evidencias antes de versionarlas (08/12/2026)

Revisión de solo lectura de `reports/et/` (incluidas las líneas base L0, L1 y M1), con los archivos UTF-16 convertidos para analizarlos:

| Búsqueda | Resultado |
|---|---|
| Correos, teléfonos +56, tokens (`sk-`, `ghp_`, `Bearer`), claves o contraseñas etiquetadas, IP externas | **Ninguna coincidencia** |
| Formato de RUT | Solo los valores **ficticios** de prueba en los nombres de tests (`test_rut_variants[12.345.678-9]`), no de personas |
| Texto de tickets | Solo tickets sintéticos del experimento y de la prueba de integración; ninguno corresponde a una persona real |
| **Identificadores del equipo** | La ruta `C:\Users\miria` aparece en 8 archivos (los tres `environment.json` y los XML de pytest), y `hostname="Miriam"` en los 5 XML de pytest |

**Decisión pendiente del equipo:** la ruta del usuario de Windows y el nombre del equipo no son datos sensibles en el sentido de credenciales, pero identifican el computador de una integrante. Opciones:
- **(a)** Versionarlos tal cual, declarando que corresponden al equipo de pruebas.
- **(b)** Versionar copias derivadas sin esos campos.

Los archivos originales **no se modifican**. Sin una decisión explícita, este documento recomienda (a), porque esa información también aparece en la autoría de los commits.

## 5. Límites conocidos

- La minimización es **por patrones**. No reconoce todos los nombres (por ejemplo, sin «soy / me llamo»), direcciones sin número ni frase introductoria, datos de salud ni otros datos sensibles no previstos.
- Puede ocultar de más: un número de 8–9 dígitos (posible factura) o un cargo escrito con mayúscula después de «soy».
- La API recibe el texto original en memoria de forma transitoria; no se promete el borrado seguro de la RAM.
- La base SQLite **no está cifrada**: contiene texto filtrado, no cifrado.
- El navegador conserva lo que se escribe en el formulario; la aplicación solo guarda el identificador del hilo en `localStorage`.
- Las trazas y evidencias exportadas siguen su propia retención y dependen de una revisión manual antes de compartirlas.
- La revisión humana sigue siendo obligatoria (`needs_review=true`).

## 6. Demostración para la defensa

1. Con `CATIA_PROVIDER=demo`, enviar «Soy Ana María Pérez, rut 12.345.678-9, consulta sobre mi boleta de pago.».
2. Mostrar que la respuesta es una **aclaración** (L2) que no repite el nombre ni el RUT.
3. En «Ver memoria de la conversación», mostrar `[NOMBRE]` y `[RUT]`.
4. En `/ep3`, cargar `runtime/traces.jsonl` y mostrar el span `guard.clarity` («Aclaración solicitada»), sin texto del ticket. Activar «Mostrar input/output saneados» solo para explicar que la vista está filtrada y es parcial.
5. Borrar el hilo con «Borrar hilo».

Frase de cierre: «Minimizamos datos personales por patrones antes del modelo, al guardar y al mostrar trazas. Lo verificamos con pruebas automáticas, pero no es anonimización completa ni sustituye cifrado, autenticación ni una evaluación legal».
