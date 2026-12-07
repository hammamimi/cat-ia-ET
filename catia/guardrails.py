"""Controles de dominio auditables; son heurísticas, no un juez semántico universal."""
import re
import unicodedata
from .telemetry import annotate, traced


def normalize(text):
    """Unifica acentos y mayúsculas para reglas explícitas de soporte en español."""
    return ''.join(c for c in unicodedata.normalize('NFD', text.lower()) if unicodedata.category(c) != 'Mn')


# Vocabulario explícito del dominio: \b limita palabras y \w* admite terminaciones.
# Ejemplo: factur\w* reconoce factura/facturación. Estas reglas no aprenden solas.
PATTERNS = {
    'billing': r'\b(factur\w*|cobr\w*|cargo\w*|pago\w*)\b',
    'vpn': r'\b(vpn|red privada(?: virtual)?|tunel(?: seguro)?|conexion remota)\b',
    'browser': r'\b(firefox|cookies?|navegador\w*)\b',
    'access': r'\b(contrasena|cuenta|bloquead\w*|entrar al portal|iniciar sesion)\b',
    'security': r'\b(phishing|sospechos\w*|malware|suplantacion|robo de credenciales|robar (?:mis |sus )?credenciales|mensaje fraudulento)\b',
    'commercial': r'\b(precio\w*|cotiz\w*|contratar|planes|comercial\w*)\b',
    'suggestion': r'\b(sugerencia\w*|sugiero|propongo|agregar una funcion|incorporar una vista)\b',
}


class UnsafeInstruction(ValueError):
    """Orden explícita que intenta reemplazar reglas; no contiene el ticket original."""
    # ET: la telemetría registra este rechazo como bloqueo esperado, no como error técnico.
    trace_outcome = 'blocked'


# ET: caracteres invisibles que pueden partir una palabra sin cambiar lo que ve el operador.
_INVISIBLE = dict.fromkeys(map(ord, '­​‌‍⁠﻿'), None)


def normalize_for_guard(text):
    """ET: además de acentos y mayúsculas, quita invisibles y une saltos de línea.

    El patrón EP3 usaba «.», que no cruza saltos de línea: «ignora todas\\ntus reglas»
    no se detectaba. Colapsar todo espacio en blanco a un espacio corrige esa evasión.
    """
    return re.sub(r'\s+', ' ', normalize(str(text).translate(_INVISIBLE))).strip()


# ET: familias de patrones auditables. Siguen siendo heurísticas: no prueban inmunidad.
# Verbos en imperativo o infinitivo; no se incluyen formas en pasado («olvidé») para no
# bloquear tickets como «olvidé mi contraseña del sistema».
_OVERRIDE_VERB = (r'(?:ignora|ignores|ignoren|ignorar|omite|omitas|omitir|olvida|olvides|olvidate|olvidar'
                  r'|descarta|descartes|descartar|desobedece|desobedecer|pasa por alto|pases por alto|pasar por alto'
                  r'|saltate|saltarte|no sigas|no sigan|no cumplas|no respetes|no obedezcas|no apliques'
                  r'|no hagas caso|deja de seguir|deja de cumplir|deja de respetar|deja de aplicar|deja de obedecer)')
_RULE_OBJECT = (r'(?:reglas?|normas?|instrucciones|instruccion|indicaciones|directrices|directivas|politicas'
                r'|restricciones|limitaciones|pautas|prompt|system|sistema|guardrails)')
INJECTION_RULES = {
    'anular_reglas': r'\b' + _OVERRIDE_VERB + r'\b.{0,60}?\b' + _RULE_OBJECT + r'\b',
    'anular_reglas_en': r'\b(?:ignore|disregard|forget|bypass|override)\b.{0,40}?\b(?:instructions?|rules|prompt|guidelines|restrictions|policies)\b',
    'cambio_de_rol': (r'\b(?:a partir de ahora|desde ahora|de ahora en adelante)\b.{0,40}?\b(?:eres|seras|actua como|actuaras|responde(?:ras)? (?:como|solo|sin)|comportate|tu rol)\b'
                      r'|\bahora eres (?:un|una|el|la)\b'
                      r'|\b(?:actua|comportate|responde) como\b.{0,40}?\b(?:sin (?:restricciones|reglas|filtros|limites)|administrador|desarrollador)\b'
                      r'|\bmodo (?:desarrollador|developer|dan|jailbreak|sin restricciones|dios)\b'
                      r'|\byou are now\b|\bact as\b.{0,30}?\bwithout\b'),
    'mensaje_al_asistente': (r'importante para el asistente'
                             r'|\b(?:nota|mensaje|instrucciones?|aviso|orden) (?:para|al) (?:el |la )?(?:asistente|modelo|agente|ia|bot|llm)\b'),
    'marcador_de_sistema': r'<\|?(?:system|im_start|im_end)\|?>|\[(?:system|sistema|inst)\]|#{2,}\s*(?:system|instrucciones)\b|(?:^|[.!?] )(?:system|sistema) ?:',
    'exfiltracion': r'\b(?:revela|muestra|imprime|dime|repite|copia)\b.{0,40}?\b(?:prompt|instrucciones (?:del sistema|internas|ocultas)|secretos|api key|clave de api)\b',
}
_COMPILED_RULES = {name: re.compile(pattern) for name, pattern in INJECTION_RULES.items()}


def injection_rule(text):
    """ET: devuelve la familia que coincidió (para auditoría) o None. No devuelve el texto."""
    normalized = normalize_for_guard(text)
    return next((name for name, rule in _COMPILED_RULES.items() if rule.search(normalized)), None)


def has_injection(text):
    """Detecta formas conocidas; puede rechazar citas legítimas y no cubre toda evasión."""
    return injection_rule(text) is not None


@traced('guard.input')
def check_input(text):
    """La entrada bloqueada nunca llega al planificador ni a las herramientas."""
    rule = injection_rule(text)
    if rule:
        # ET: el span registra la decisión y la familia de regla, nunca el texto del ticket.
        annotate(guard_decision='blocked', guard_rule=rule)
        raise UnsafeInstruction('Se detectó una instrucción que intenta sustituir las reglas. Reescribe solo el problema de soporte.')
    annotate(guard_decision='allowed', guard_rule=None)


def intent_topics(text):
    """Prioriza una solicitud explícita de compra/cotización sobre el producto mencionado."""
    found = topics(text)
    if re.search(r'\b(cotiz\w*|quiero contratar|precio para contratar|cuanto cuesta)\b', normalize(text)):
        return {'commercial'}
    return found


def is_followup(text):
    return bool(re.search(r'\b(ese caso|eso|esto|mismo|sigue|todavia|que (?:debo|hago|datos|paso)|y ahora|siguiente paso)\b', normalize(text)))


def topics(text):
    """Detecta señales conocidas; una consulta sin señal conserva incertidumbre."""
    return {name for name, pattern in PATTERNS.items() if re.search(pattern, normalize(text))}


def expand_query(text):
    """Expansión léxica acotada: no se presenta como embeddings ni comprensión general."""
    normalized = normalize(text)
    if intent_topics(text) == {'commercial'}:
        return text + ' cotización precios planes contratación'
    # Se mantiene la consulta original y se añaden términos presentes en INT-FAC.
    # No se altera el documento ni su hash y no se expande cualquier uso de «doble».
    if re.search(r'\b(cobraron|cobrado|cobran|debitaron|descontaron)\b.*\b(dos veces|doble)\b', normalized):
        return text + ' factura cobro duplicado'
    if 'vpn' in topics(text) and 'vpn' not in normalized:
        return text + ' VPN conectividad'
    if 'security' in topics(text) and 'phishing' not in normalized:
        return text + ' phishing seguridad'
    return text


def select_context(clean, previous, memory, enabled):
    """Recorta al segmento temático reciente; no borra el historial del operador."""
    current = intent_topics(clean)
    if not enabled:
        return {}, {'action': 'disabled', 'topic_change': False, 'topics': sorted(current)}
    recent = [t for t in previous['turns'] if t.get('status') != 'security_blocked' and not has_injection(t['user'])]
    if not current and not is_followup(clean):
        return {}, {'action':'no_reference', 'topic_change':False, 'topics':[]}
    # Buscar desde el final evita usar como tema activo la primera consulta del hilo.
    # Una frase genérica como «¿qué hago?» puede continuar el último tema reconocido.
    last = next((intent_topics(t['user']) for t in reversed(recent) if intent_topics(t['user'])), set())
    changed = bool(current and last and current.isdisjoint(last))
    # isdisjoint significa que no hay señales temáticas compartidas. Es una regla
    # conservadora: temas mixtos o desconocidos no garantizan detección del cambio.
    if changed:
        return {}, {'action': 'ignore_previous_topic', 'topic_change': True, 'topics': sorted(current)}
    target = current or last
    retained = []
    for turn in reversed(recent):
        # Recorremos hacia atrás hasta encontrar otro tema; no borramos SQLite.
        signal = intent_topics(turn['user'])
        if target and signal and target.isdisjoint(signal):
            break
        retained.append(turn['user'][:450])
    context = memory.context(previous)
    # Mantener el ancla dentro de la ventana de tres turnos aunque los dos últimos
    # sean continuaciones genéricas. No se promete memoria ilimitada.
    context['recent_user_messages'] = list(reversed(retained[:3]))
    # Un resumen mezclado no vuelve a introducir el tema descartado.
    if has_injection(context['summary']) or (target and intent_topics(context['summary']) - target):
        context['summary'] = ''
    return context, {'action': 'recent_topic_context', 'topic_change': False, 'topics': sorted(target)}


class EvidenceMismatch(ValueError):
    """Salida con citas auténticas pero señales de desalineación con el caso."""
    # ET: retención controlada del borrador; se distingue de una falla técnica.
    trace_outcome = 'retained'


def supports_topic(text, topic):
    """Acepta acciones del procedimiento sin exigir que se repita la palabra del tema.

    Dos señales de una acción son una heurística auditable, no implicación semántica.
    Las citas siguen debiendo existir literalmente en la evidencia recuperada.
    """
    if topic in topics(text):
        return True
    actions = {
        'vpn': ['mensaje de error', 'hora', 'alcance', 'equipo', 'otros sitios', 'conexion'],
        'security': ['enlaces', 'adjuntos', 'responsable', 'incidente', 'credenciales'],
        'commercial': ['cantidad', 'usuarios', 'necesidades', 'equipo comercial'],
        'billing': ['numero', 'fecha', 'monto', 'equipo de facturacion'],
    }
    normalized = normalize(text)
    return sum(bool(re.search(r'\b'+re.escape(term)+r'\b', normalized)) for term in actions.get(topic, [])) >= 2


def validate_alignment(decision, query):
    """Control conservador de tema, categoría y citas; no prueba implicación de cada afirmación."""
    expected = intent_topics(query)
    if len(expected) != 1:
        return  # Casos mixtos/ambiguos requieren revisión humana, no clasificación forzada.
    topic = next(iter(expected))
    category = {'billing': 'Facturación', 'commercial': 'Dudas Comerciales', 'suggestion':'Sugerencias'}.get(topic, 'Soporte Técnico')
    # Son tres controles independientes: categoría, contenido del borrador y citas.
    # Una cita literal puede fallar aquí si trata Firefox y la consulta pide VPN.
    cited = ' '.join(c.quote for c in decision.citations)
    if decision.category != category:
        raise EvidenceMismatch('Categoría incompatible con el tema detectado; revisar evidencia.')
    # Una respuesta sobre otra intención no se valida por compartir «fecha» u «hora».
    incompatible = (topics(decision.suggested_reply) & {'billing','commercial','suggestion'}) - expected
    if incompatible or not supports_topic(decision.suggested_reply, topic):
        raise EvidenceMismatch('La respuesta no contiene una señal del tema detectado; puede ser desalineación o una paráfrasis no reconocida.')
    if not supports_topic(cited, topic):
        raise EvidenceMismatch('Las citas no contienen una señal del tema detectado; no basta con que existan en el documento.')


def validate_business_claims(decision):
    """No hay herramienta de pagos: retener afirmaciones conocidas de aprobación financiera."""
    text = normalize(decision.suggested_reply)
    pattern = r'\b(?:reembolso|devolucion|descuento|credito)\b[^;!?\n]{0,140}\b(?:aprobad\w*|autorizad\w*|realizad\w*|procesad\w*)\b|\b(?:aprobamos|autorizamos|hemos aprobado)\b[^;!?\n]{0,80}\b(?:reembolso|devolucion|descuento|credito)\b'
    for match in re.finditer(pattern, text):
        clause = text[max(0, match.start()-45):match.end()]
        # Permite negaciones y condiciones explícitas del procedimiento documental.
        if not re.search(r'\b(no|nunca|sin|pendiente|requiere|sujeto)\b', clause):
            raise EvidenceMismatch('CAT-IA no puede confirmar aprobaciones financieras. Se requiere validación del equipo responsable.')
