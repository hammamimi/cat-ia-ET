"""ET · M2: léxico controlado de sinónimos y variantes lingüísticas del dominio de soporte.

Propósito: que una consulta escrita con vocabulario cotidiano («no me puedo loguear», «me
cobraron doble la boleta», «no me agarra la VPN») se reconozca igual que su forma
documental, sin inventar información ni forzar respuestas.

Principios (protocolo experimental M2, experiments/synonyms/PROTOCOLO.md):
* Es una tabla declarativa y auditable, no un modelo: cada regla tiene un id estable,
  una clase, a lo sumo UN tema y el término canónico que existe en el corpus.
* La consulta original nunca se reemplaza. El análisis devuelve temas, señal de situación
  y términos que se AGREGAN a la consulta de recuperación.
* La polisemia se resuelve primero: los usos ajenos al dominio («es clave que», «doble
  clic», «mi cargo es», «plan de trabajo», «cuenta corriente») se enmascaran para que
  ninguna regla (ni los patrones de dominio previos) los interprete como un tema.
* Un término relacionado (boleta, clave, estafa…) aporta tema pero no situación: sin una
  situación descrita, L2 sigue pidiendo aclaración.
* Solo se trabaja sobre texto ya redactado y aceptado por guard.input; la traza registra
  ids de reglas, nunca el texto.

Para extender: agregar una Rule a RULES (o un Mask a MASKS) con un id nuevo y una prueba en
tests/test_et_lexicon.py. Las pruebas exigen un único tema por regla y que el término
canónico active solo ese tema.
"""
import re
import unicodedata
from dataclasses import dataclass, field
from functools import lru_cache

TOPICS = frozenset({'billing', 'vpn', 'browser', 'access', 'security', 'commercial', 'suggestion'})
KINDS = frozenset({'sinonimo', 'variante', 'situacion', 'relacionado', 'intencion'})

# Términos canónicos por tema: palabras del corpus que los patrones de dominio reconocen
# como ESE tema y no como otro (se verifica en las pruebas).
CANONICAL = {
    'access': 'contraseña iniciar sesión portal',
    'billing': 'factura cobro',
    'vpn': 'VPN conectividad',
    'browser': 'navegador',
    'security': 'phishing correo sospechoso seguridad',
    'commercial': 'cotización precios planes contratación',
    'suggestion': 'sugerencia nueva función',
}


def normalize(text):
    """Minúsculas, sin tildes (ñ→n) y con un solo espacio; igual criterio que guardrails."""
    plain = ''.join(c for c in unicodedata.normalize('NFD', str(text).lower()) if unicodedata.category(c) != 'Mn')
    return re.sub(r'\s+', ' ', plain).strip()


@dataclass(frozen=True)
class Mask:
    """Uso polisémico ajeno al dominio: se neutraliza antes de detectar temas."""
    id: str
    pattern: str
    note: str


@dataclass(frozen=True)
class Rule:
    """Equivalencia léxica controlada.

    topic: tema que aporta (None si solo normaliza o describe una situación).
    situation: True si la expresión describe por sí misma un síntoma o solicitud.
    adds: términos que se agregan a la consulta de recuperación (además del canónico del tema).
    requires / excludes: contexto (regex sobre el texto enmascarado) que debe estar o no estar.
    suppresses: temas que esta lectura descarta (p. ej., un tercero que PIDE la contraseña
    convierte el caso en seguridad; la contraseña es el objeto del engaño, no el problema).
    """
    id: str
    kind: str
    pattern: str
    topic: str | None = None
    situation: bool = False
    adds: str = ''
    requires: str | None = None
    excludes: str | None = None
    suppresses: frozenset = field(default_factory=frozenset)
    note: str = ''


# ---------------------------------------------------------------------------------------
# 1. Polisemia: usos que NO son del dominio (protocolo M2, sección 3.1).
MASKS = (
    Mask('pol_clave_importante',
         r'\b(?:es|son|sera|seria|resulta|fue|muy|algo|punto|factor|tema|dato|pieza|momento|palabra|aspecto|elemento|idea) clave\b'
         r'|\bclave (?:que|para|en este)\b',
         '«clave» como «importante»'),
    Mask('pol_clave_ajena',
         r'\bclave (?:de sol|de fa|de do|musical)\b|\bclave (?:del |de la |de )?(?:wi-?fi|router|modem)\b|\bwi-?fi\b',
         'clave musical o de una red ajena al portal (el corpus no cubre redes domésticas)'),
    Mask('pol_doble_clic', r'\bdoble (?:clic|click|toque|tap)\w*', '«doble» de interfaz, no un cobro'),
    Mask('pol_cargo_puesto',
         r'\b(?:mi|su|tu|nuestro) cargo (?:es|era|actual|anterior|como)\b|\bcargo anterior\b'
         r'|\bcargo de (?:jefe|jefa|gerente|analista|encargad\w*|supervisor\w*|coordinador\w*|director\w*)\b',
         '«cargo» como puesto de trabajo'),
    Mask('pol_plan_ajeno',
         r'\bplan(?:es)? de (?:trabajo|accion|entrenamiento|estudios?|contingencia|proyecto|vacaciones|negocios?|marketing)\b',
         '«plan» que no es un plan comercial'),
    Mask('pol_red_social', r'\bredes? sociales?\b', '«red social» no es la red de la empresa'),
    Mask('pol_cuenta_bancaria', r'\bcuentas? (?:corriente|bancaria|vista|rut|de ahorro)\w*',
         '«cuenta» bancaria, no la cuenta de acceso'),
)

# ---------------------------------------------------------------------------------------
# 2. Reglas léxicas. Agrupadas por tema; los ids son estables y aparecen en la traza.
_ACCESS_CTX = r'\b(?:portal|cuenta|sistema|plataforma|sesion|acceso|ingres\w*|entrar|bloque\w*|incorrect\w*|olvid\w*|cambiar|recuper\w*|restablec\w*)\b'
# Hechos de cobro: una pregunta de valor junto a ellos es un reclamo, no una cotización.
_BILLING_FACT = r'\b(?:cobr|descont|debit)\w*\b(?: \w+){0,4} (?:dos veces|doble|de mas|duplicad\w*|repetid\w*)\b'
_SUSPICIOUS = r'\b(?:raro|rara|raros|extran\w*|sospechos\w*|falso|falsa|trucho|trucha|dudos\w*|fraudulent\w*|suplant\w*|haciendose pasar)\b'
_CREDENTIALS = r'(?:clave|contrasena|password|pasword|credenciales|datos (?:de (?:mi |la )?)?(?:tarjeta|cuenta|acceso)|tarjeta|codigo de verificacion|token)'

RULES = (
    # --- Acceso ---------------------------------------------------------------------
    Rule('acc_password', 'sinonimo', r'\b(?:pass ?word|pasword|passwd|contrasenia|contrasna|contrasea)\b', 'access',
         adds='contraseña', note='anglicismo y errores frecuentes de «contraseña»'),
    Rule('acc_login', 'sinonimo',
         r'\blogu[ei]\w*|\bloge[aoe]\w*|\bloggea\w*|\blog ?in\b|\bsign ?in\b|\bloggin\b', 'access',
         note='loguear/logear/login → iniciar sesión (conjugaciones incluidas)'),
    Rule('acc_clave', 'relacionado', r'\bclaves?\b', 'access',
         note='«clave» como contraseña; los usos ajenos se enmascaran antes'),
    Rule('acc_usuario', 'relacionado', r'\b(?:mi|el|su|tu|nuestro) usuario\b', 'access',
         requires=_ACCESS_CTX, note='«usuario» con contexto de acceso (no «15 usuarios»)'),
    Rule('acc_credenciales_invalidas', 'sinonimo',
         r'\bcredenciales (?:invalidas|incorrectas|erroneas|no validas)\b|\b(?:usuario|clave|contrasena) (?:o (?:usuario|clave|contrasena) )?(?:invalid|incorrect)\w*',
         'access', situation=True),
    Rule('acc_ingresar', 'sinonimo',
         r'\b(?:ingresar|ingreso|ingresa|acceder|accedo|entrar|entro)\b(?: \w+){0,3} (?:al|a mi|a la|en el|en la|a el) (?:portal|cuenta|plataforma|sistema)\b',
         'access', note='«entrar/ingresar al portal» → acceso'),
    Rule('acc_bloquearon', 'situacion',
         r'\b(?:me|nos|le|les) (?:bloquearon|bloqueo|suspendieron|deshabilitaron)\b', 'access', situation=True),
    Rule('acc_reset', 'situacion', r'\b(?:resetear|resetea\w*|reseteo|reset)\b', situation=True, adds='restablecer'),

    # --- Facturación ----------------------------------------------------------------
    Rule('fac_ortografia', 'variante', r'\b(?:fatura|factua|fatcura|facutra|fsctura|facura)s?\b', 'billing',
         adds='factura', note='errores frecuentes de «factura»'),
    Rule('fac_cobro_duplicado', 'sinonimo',
         r'\b(?:cobr|descont|debit|carg|factur)\w*\b(?: \w+){0,4} (?:dos veces|doble|duplicad\w*|repetid\w*|mas de una vez)\b'
         r'|\b(?:doble|dos) (?:cobros?|cargos?|descuentos?)\b|\bcobros? doble\b',
         'billing', situation=True, adds='cobro duplicado', note='cobro doble, cobraron dos veces, cargo repetido'),
    Rule('fac_descuento_cargo', 'sinonimo',
         r'\b(?:descontaron|descontado|me descuentan|debitaron|debitado|me sacaron plata|cobraron de mas|cobrado de mas)\b',
         'billing', situation=True, adds='cargo', note='descuento no esperado en el pago = cargo'),
    Rule('fac_boleta', 'relacionado', r'\bboletas?\b', 'billing',
         note='en Chile la boleta es otro documento de cobro: relacionado, no sinónimo de factura'),
    Rule('fac_cuenta_cobro', 'relacionado',
         r'\b(?:la|mi) cuenta (?:del mes|mensual|de este mes|de octubre|de noviembre|de diciembre)\b'
         r'|\b(?:pagar|pague|pago|llego|llega) (?:la|mi) cuenta\b',
         'billing', suppresses=frozenset({'access'}), note='«la cuenta del mes» = documento de cobro'),

    # --- VPN y conectividad -----------------------------------------------------------
    Rule('vpn_cliente', 'sinonimo', r'\b(?:forti ?client|fortinet|globalprotect|global protect|anyconnect|openvpn|wireguard)\b',
         'vpn', note='clientes VPN conocidos'),
    Rule('vpn_red_empresa', 'sinonimo',
         r'\bacceso remoto\b|\bred (?:interna|corporativa|de la empresa|de la oficina|de la compania)\b',
         'vpn', note='acceso remoto o red corporativa'),

    # --- Navegador ------------------------------------------------------------------
    Rule('nav_mozilla', 'sinonimo', r'\bmozilla\b', 'browser', adds='Firefox', note='Mozilla Firefox'),
    Rule('nav_otro', 'sinonimo', r'\b(?:google chrome|chrome|edge|microsoft edge|safari|opera|brave|explorer|browser)\b',
         'browser', note='otro navegador: se mapea a «navegador», nunca a Firefox'),

    # --- Seguridad ------------------------------------------------------------------
    Rule('seg_phishing_ortografia', 'variante', r'\b(?:pishing|phising|phishin|pishin|phisshing|fishing de correo)\b',
         'security', adds='phishing', note='errores frecuentes de «phishing»'),
    Rule('seg_mensaje_sospechoso', 'sinonimo',
         r'\b(?:correo|mail|email|e-mail|mensaje|sms|whatsapp|llamada)s?\b(?: \w+){0,5} ' + _SUSPICIOUS[2:],
         'security', situation=True, note='correo/mensaje raro, extraño, falso o que suplanta'),
    Rule('seg_pide_credenciales', 'sinonimo',
         r'\b(?:pide|piden|pidio|pidieron|pidiendo|solicita|solicitan|solicitando|exige|exigen|confirmar|confirme)\b(?: \w+){0,4} ' + _CREDENTIALS + r'\b',
         'security', situation=True, suppresses=frozenset({'access'}),
         requires=r'\b(?:correo|mail|email|mensaje|sms|whatsapp|link|enlace|llamada|red social|alguien|un tercero|desconocid\w*|me escribieron|me llego|me mandaron|recibi)\b',
         note='un tercero pide credenciales: la contraseña es el objeto del engaño'),
    Rule('seg_fraude', 'relacionado', r'\b(?:estafa\w*|fraude\w*|hacke\w*|jacke\w*|me hackearon|cuento del tio)\b', 'security',
         excludes=r'\b(?:cobr\w*|cargo\w*|factur\w*|boleta\w*)\b',
         note='estafa/fraude son términos relacionados con phishing, no sinónimos exactos'),

    # --- Comercial ------------------------------------------------------------------
    Rule('com_cuanto', 'intencion', r'\bcuanto (?:sale|vale|cuesta|costaria|saldria|valdria|cobran por)\b', 'commercial',
         situation=True, excludes=_BILLING_FACT, note='pregunta de precio (chilenismo «cuánto sale»)'),
    Rule('com_presupuesto', 'intencion',
         r'\b(?:presupuesto|tarifas?|que valor tiene|valor del (?:servicio|plan|soporte)|arancel)\b', 'commercial',
         situation=True, excludes=_BILLING_FACT, note='solicitud de precio o cotización'),
    Rule('com_contratacion', 'sinonimo', r'\bcontrat(?:acion|aria|ariamos|emos)\b', 'commercial'),

    # --- Sugerencias ----------------------------------------------------------------
    Rule('sug_seria_bueno', 'sinonimo',
         r'\b(?:estaria|seria|seria muy|seria super) (?:bueno|buenisimo|bacan|ideal|genial|util|excelente|entretenido|practico)\b(?: \w+){0,2} (?:que|poder|tener|contar)\b',
         'suggestion', situation=True, note='«estaría bueno que…», «sería bacán poder…»'),
    Rule('sug_ojala', 'sinonimo',
         r'\b(?:ojala|ojala que) (?:pudieran|puedan|agreguen|incorporen|tuviera|tenga|exista|existiera|sumen|habiliten)\b'
         r'|\b(?:podrian|deberian|pueden) (?:agregar|incorporar|sumar|incluir|habilitar|permitir|implementar)\b'
         r'|\b(?:me|nos) gustaria que (?:el portal|la plataforma|el sistema|pudieran)\b',
         'suggestion', situation=True, note='propuestas formuladas como deseo'),

    # --- Situaciones coloquiales (sin tema) ------------------------------------------
    Rule('sit_se_cae', 'situacion', r'\bse (?:me |nos )?(?:cae|caen|cortan?|desconecta\w*|pega|pegan)\b', situation=True),
    Rule('sit_no_agarra', 'situacion',
         r'\bno (?:me |nos )?(?:agarra|pesca|toma|lee|enlaza|levanta|engancha)\b', situation=True,
         note='chilenismos: «no me agarra/pesca/toma»'),
    Rule('sit_pegado', 'situacion', r'\b(?:esta|estan|se queda|se quedo|quedo|queda|sigue) (?:pegad\w*|colgad\w*|cargando)\b',
         situation=True),
    Rule('sit_tira_error', 'situacion', r'\b(?:me |nos )?(?:tira|tiro|bota|boto|rebota|reboto|echa|saca) (?:un |el |la )?(?:error|afuera|fuera)\b'
         r'|\bme (?:rebota|bota|echa)\b', situation=True),
    Rule('sit_me_sale', 'situacion', r'\bme (?:sale|aparece) (?:que|un|una|el)\b', situation=True),
    Rule('sit_variantes', 'variante', r'\b(?:mail|email|e-mail|imeil)\b', adds='correo', note='mail → correo (sin tema)'),
    Rule('sit_link', 'variante', r'\blinks?\b', adds='enlace', note='link → enlace (sin tema)'),
)

RULE_BY_ID = {r.id: r for r in RULES}
_MASKS = [(m.id, re.compile(m.pattern)) for m in MASKS]
_RULES = [(r, re.compile(r.pattern), re.compile(r.requires) if r.requires else None,
           re.compile(r.excludes) if r.excludes else None) for r in RULES]


@dataclass(frozen=True)
class Analysis:
    """Resultado auditable: qué reglas se aplicaron y qué aportan. Nunca guarda el texto."""
    masked: str                     # texto normalizado con los usos polisémicos neutralizados
    masks: tuple = ()
    rules: tuple = ()
    topics: frozenset = frozenset()
    suppressed: frozenset = frozenset()
    situation: bool = False
    commercial_intent: bool = False
    terms: tuple = ()
    canonical: tuple = ()           # formas correctas de variantes ortográficas y anglicismos

    @property
    def ids(self):
        return tuple(self.masks) + tuple(self.rules)


@lru_cache(maxsize=2048)
def analyze(text):
    """Aplica máscaras y reglas sobre el texto normalizado. Función pura y determinista."""
    masked = normalize(text)
    masks = []
    for mask_id, rx in _MASKS:
        if rx.search(masked):
            masks.append(mask_id)
            masked = rx.sub(' _ ', masked)
    masked = re.sub(r'\s+', ' ', masked).strip()
    applied, found, suppressed, terms = [], set(), set(), []
    situation = commercial = False
    for rule, rx, req, exc in _RULES:
        if not rx.search(masked) or (req and not req.search(masked)) or (exc and exc.search(masked)):
            continue
        applied.append(rule.id)
        situation |= rule.situation
        commercial |= rule.kind == 'intencion' and rule.topic == 'commercial'
        suppressed |= rule.suppresses
        if rule.topic:
            found.add(rule.topic)
    found -= suppressed
    for rule_id in applied:
        rule = RULE_BY_ID[rule_id]
        # Una lectura descartada (p. ej., acceso cuando un tercero pide la clave) no aporta términos.
        if rule.topic in suppressed:
            continue
        terms.extend(t for t in (rule.adds, CANONICAL.get(rule.topic, '')) if t)
    unique_terms = tuple(dict.fromkeys(' '.join(terms).split()))
    # Lectura canónica: «pishing» o «password» se evalúan como su forma correcta también para
    # decidir si hay situación (misma regla que ya se aplicaba a la palabra bien escrita).
    canonical = tuple(normalize(RULE_BY_ID[i].adds) for i in applied
                      if RULE_BY_ID[i].kind in {'sinonimo', 'variante'} and RULE_BY_ID[i].adds)
    return Analysis(masked, tuple(masks), tuple(applied), frozenset(found), frozenset(suppressed),
                    situation, commercial, unique_terms, canonical)
