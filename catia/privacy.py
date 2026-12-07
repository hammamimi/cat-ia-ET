"""Minimización por patrones compartida por entrada, memoria, respuestas y trazas.

No conserva un mapa para reconstruir identificadores. No es cifrado ni garantiza
anonimización: nombres o direcciones sin etiqueta pueden pasar inadvertidos.
"""
import re


# No exigir un dígito verificador correcto: un RUT mal escrito también debe ocultarse.
# Los límites excluyen componentes de UUID, identificadores y fechas con guiones.
RUT = re.compile(r"(?<![\w-])\d{1,2}[. \t]?\d{3}[. \t]?\d{3}[ \t]*[-–—]?[ \t]*[\dkK](?![\w-])")
SECRET_KEY = re.compile(r"(?i)^(password|contraseña|clave|token|api[_-]?key|authorization)$")
# ET: «soy / me llamo / mi nombre es» + Nombre con mayúscula (hasta cuatro palabras; admite de, del, de la, de los, y).
NATURAL_NAME = re.compile(r"\b([Ss]oy|[Mm]e llamo|[Mm]i nombre es)\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+(?:\s+(?:(?:de(?:\s+la|\s+los)?|del|y)\s+)?[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+){0,3}")
# ET: calle numerada; se aplica antes que «vivo en» para no cortar en el punto de «Av.».
STREET = re.compile(r"(?i)\b(?:av\.?|avenida|calle|pasaje|psje\.?)\s+[^\d\r\n]{1,40}?\d{1,5}\b")
NATURAL_ADDRESS = re.compile(r"(?i)\b(vivo en|mi direcci[oó]n es|mi domicilio es|domiciliad[oa] en)\s+(?!\[DIRECCION\])[^.,;\r\n]+?(?=\s+(?:y|e|pero|porque|que|donde)\s|[.,;\r\n]|$)")
PII_KEYS = {'rut': '[RUT]', 'run': '[RUT]', 'email': '[EMAIL]', 'correo': '[EMAIL]',
            'telefono': '[TELEFONO]', 'teléfono': '[TELEFONO]', 'phone': '[TELEFONO]',
            'nombre': '[NOMBRE]', 'direccion': '[DIRECCION]', 'dirección': '[DIRECCION]'}


def redact_text(text: str) -> str:
    """Sustituye datos detectables antes de truncar: así no se corta el patrón a mitad."""
    text = re.sub(r'[\w.+-]+@[\w.-]+\.[a-zA-Z]{2,}', '[EMAIL]', text)
    # Las claves entre comillas pueden contener espacios; no dejar la segunda palabra.
    text = re.sub(r'''(?i)\b(password|contraseña|clave|token|api[_-]?key|authorization)(?:\s*[:=]\s*|\s+es\s+)(?:Bearer\s+[^\s;,]+|"[^"\r\n]*"|'[^'\r\n]*'|[^\s;,]+)''',
                  r'\1=[SECRETO]', text)
    text = re.sub(r'(?i)\bBearer\s+\S+', 'Bearer [SECRETO]', text)
    text = re.sub(r'\b(?:sk-|ghp_)[A-Za-z0-9_-]{15,}', '[SECRETO]', text)
    text = re.sub(r'(?i)\b(teléfono|telefono|fono|celular|phone)(?:\s*[:=]\s*|\s+(?:es\s+)?)\+?\d[\d ()-]{6,}\d',
                  r'\1=[TELEFONO]', text)
    text = re.sub(r'(?<!\w)\+56[ ()-]*[2-9](?:[ ()-]*\d){8}(?!\d)', '[TELEFONO]', text)
    text = RUT.sub('[RUT]', text)
    # Solo campos explícitos delimitados: no se adivina la identidad a partir del texto.
    for label, marker in [('nombre', '[NOMBRE]'), ('dirección|direccion', '[DIRECCION]')]:
        text = re.sub(r'(?i)\b(' + label + r')\s*[:=]\s*[^\r\n;,\.]+',
                      lambda m: m.group(1) + '=' + marker, text)
    # ET: frases naturales sin etiqueta, iguales a las del dashboard (web/ep3.js). Siguen siendo
    # patrones: no reconocen todo nombre o dirección, y pueden ocultar un cargo con mayúscula.
    text = NATURAL_NAME.sub(lambda m: m.group(1) + ' [NOMBRE]', text)
    text = STREET.sub('[DIRECCION]', text)
    text = NATURAL_ADDRESS.sub(lambda m: m.group(1) + ' [DIRECCION]', text)
    return text


def sanitize(value):
    """Filtra estructuras sin mutarlas, incluyendo respuestas y valores anidados."""
    if isinstance(value, dict):
        clean = {}
        for key, item in value.items():
            label = key.casefold() if isinstance(key, str) else ''
            clean[key] = ('[SECRETO]' if SECRET_KEY.fullmatch(label) else
                          PII_KEYS[label] if label in PII_KEYS else sanitize(item))
        return clean
    if isinstance(value, (list, tuple)):
        return [sanitize(item) for item in value]
    return redact_text(value) if isinstance(value, str) else value
