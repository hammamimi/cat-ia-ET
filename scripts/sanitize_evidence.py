"""ET: copias publicables de las evidencias sin identificadores del equipo de pruebas.

Lee reports/et/ (solo lectura) y escribe reports/et_publico/ con la misma estructura.
Reemplaza únicamente:
  * la ruta del usuario de Windows (C:\\Users\\<usuario>, también escapada en JSON o con /)
    por %USERPROFILE%, y la carpeta temporal de pytest «pytest-of-<usuario>» por
    «pytest-of-usuario»;
  * el atributo hostname="<equipo>" de los XML de pytest por hostname="equipo-prueba".
Todo lo demás se copia byte a byte, con la misma codificación (UTF-8 o UTF-16) y los mismos
saltos de línea. Escribe MANIFIESTO.csv, que enlaza el SHA-256 de cada original con el de su
copia, y SHA256SUMS.txt de las copias.

Uso:
  python scripts/sanitize_evidence.py --user miria --host Miriam            # generar
  python scripts/sanitize_evidence.py --user miria --host Miriam --verify   # comprobar
No modifica los originales (lo verifica antes y después) ni reescribe copias ya publicadas: si
reports/et_publico/ ya tiene manifiesto, solo agrega las evidencias nuevas (por ejemplo, una
repetición posterior) y falla si un original ya registrado cambió.
"""
import argparse
import codecs
import csv
import hashlib
import io
import json
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC, OUT = ROOT / 'reports' / 'et', ROOT / 'reports' / 'et_publico'
FIELDS = ['ruta', 'bytes_original', 'sha256_original', 'bytes_publico', 'sha256_publico',
          'codificacion', 'reemplazos_ruta_usuario', 'reemplazos_hostname', 'estado']


def sha(data):
    return hashlib.sha256(data).hexdigest()


def decode(data):
    """Devuelve (texto, códec, bom) o None si el archivo no es texto."""
    for bom, codec in ((codecs.BOM_UTF8, 'utf-8'), (codecs.BOM_UTF16_LE, 'utf-16-le'), (codecs.BOM_UTF16_BE, 'utf-16-be')):
        if data.startswith(bom):
            return data[len(bom):].decode(codec), codec, bom
    try:
        return data.decode('utf-8'), 'utf-8', b''
    except UnicodeDecodeError:
        return None


def patterns(user, host):
    u = re.escape(user)
    path = re.compile(r'(?i)\b[a-z]:(\\\\|\\|/)users\1' + u + r'\b|(?i:/[a-z]/users/' + u + r'\b)')
    temp = re.compile(r'(?i)\bpytest-of-' + u + r'\b')
    hostname = re.compile(r'hostname=(["\'])' + re.escape(host) + r'\1')
    leftover = re.compile(r'(?i)\b(?:' + u + '|' + re.escape(host) + r')\b')
    return (path, temp), hostname, leftover


def validate(rel, data):
    """La copia debe seguir siendo legible para el dashboard y las herramientas."""
    suffix = rel.suffix.lower()
    if suffix in {'.json', '.jsonl', '.xml'}:
        text, _, _ = decode(data)
        if suffix == '.json':
            json.loads(text)
        elif suffix == '.jsonl':
            for line in text.splitlines():
                if line.strip():
                    json.loads(line)
        else:
            ET.parse(io.BytesIO(data))


def snapshot():
    return {p.relative_to(SRC).as_posix(): sha(p.read_bytes()) for p in sorted(SRC.rglob('*')) if p.is_file()}


def generate(user, host):
    manifest = OUT / 'MANIFIESTO.csv'
    rows = []
    if manifest.exists():
        with open(manifest, newline='', encoding='utf-8') as fh:
            rows = list(csv.DictReader(fh))
    elif OUT.exists() and any(OUT.iterdir()):
        raise SystemExit(f'{OUT} tiene archivos pero no MANIFIESTO.csv: no se sobrescribe.')
    path_rx, host_rx, leftover_rx = patterns(user, host)
    before = snapshot()
    known = {r['ruta']: r for r in rows}
    changed = [k for k, v in known.items() if before.get(k) != v['sha256_original']]
    if changed:
        raise SystemExit('Originales distintos de los registrados en el manifiesto: ' + ', '.join(changed))
    problems, pending = [], []
    for rel_posix in (k for k in before if k not in known):
        rel = Path(rel_posix)
        original = (SRC / rel).read_bytes()
        decoded = decode(original)
        n_path = n_host = 0
        public = original
        codec = 'binario'
        if decoded:
            text, codec, bom = decoded
            text, n_path = path_rx[0].subn('%USERPROFILE%', text)
            text, n_temp = path_rx[1].subn('pytest-of-usuario', text)
            n_path += n_temp
            text, n_host = host_rx.subn(r'hostname=\1equipo-prueba\1', text)
            if leftover_rx.search(text):
                problems.append(f'{rel_posix}: quedan identificadores después de sanear')
            public = bom + text.encode(codec) if (n_path or n_host) else original
        validate(rel, public)
        target = OUT / rel
        if target.exists():
            raise SystemExit(f'{target} existe sin entrada en el manifiesto: no se sobrescribe.')
        pending.append((target, public))
        rows.append({'ruta': rel_posix, 'bytes_original': len(original), 'sha256_original': sha(original),
                     'bytes_publico': len(public), 'sha256_publico': sha(public), 'codificacion': codec,
                     'reemplazos_ruta_usuario': n_path, 'reemplazos_hostname': n_host,
                     'estado': 'saneado' if public != original else 'copia_identica'})
    if problems:  # nada se escribe si alguna copia conservaría identificadores
        raise SystemExit('\n'.join(problems))
    for target, public in pending:
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(public)
    if snapshot() != before:
        raise SystemExit('Los originales cambiaron durante la ejecución: revisar.')
    added = len(rows) - len(known)
    rows.sort(key=lambda r: r['ruta'])
    write_manifest(rows)
    saneados = sum(r['estado'] == 'saneado' for r in rows)
    print(f'{len(rows)} archivos ({added} nuevos): {saneados} saneados, {len(rows) - saneados} copias idénticas. '
          'Originales sin cambios.')


def write_manifest(rows):
    with open(OUT / 'MANIFIESTO.csv', 'w', newline='', encoding='utf-8') as fh:
        writer = csv.DictWriter(fh, fieldnames=FIELDS)
        writer.writeheader()
        writer.writerows(rows)
    sums = ''.join(f"{r['sha256_publico']}  {r['ruta']}\n" for r in rows)
    (OUT / 'SHA256SUMS.txt').write_text(sums, encoding='utf-8', newline='\n')


def verify(user, host):
    _, _, leftover_rx = patterns(user, host)
    with open(OUT / 'MANIFIESTO.csv', newline='', encoding='utf-8') as fh:
        rows = list(csv.DictReader(fh))
    errors = []
    for r in rows:
        original, public = SRC / r['ruta'], OUT / r['ruta']
        if not original.is_file():
            errors.append(f"{r['ruta']}: falta el original")
        elif sha(original.read_bytes()) != r['sha256_original']:
            errors.append(f"{r['ruta']}: el original no coincide con el manifiesto")
        data = public.read_bytes() if public.is_file() else None
        if data is None or sha(data) != r['sha256_publico']:
            errors.append(f"{r['ruta']}: la copia publicable no coincide con el manifiesto")
            continue
        decoded = decode(data)
        if decoded and leftover_rx.search(decoded[0]):
            errors.append(f"{r['ruta']}: la copia contiene identificadores")
    extra = set(snapshot()) - {r['ruta'] for r in rows}
    if extra:
        errors.append('Originales sin entrada en el manifiesto: ' + ', '.join(sorted(extra)))
    print('\n'.join(errors) if errors else f'OK: {len(rows)} archivos; originales y copias coinciden con el manifiesto.')
    sys.exit(1 if errors else 0)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--user', required=True, help='nombre de usuario de Windows que aparece en las rutas')
    parser.add_argument('--host', required=True, help='nombre del equipo en los XML de pytest')
    parser.add_argument('--verify', action='store_true')
    args = parser.parse_args()
    (verify if args.verify else generate)(args.user, args.host)
