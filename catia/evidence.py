"""ET · Protección de evidencias: las ejecuciones nuevas escriben en reports/et/ sin sobrescribir.

Los resultados históricos de EA1, EA2 y EP3 en reports/ se leen, pero ningún evaluador
los reemplaza. Cada ejecución lleva un sello UTC; si el nombre ya existe se añade un contador.
"""
import json
from datetime import datetime, timezone
from pathlib import Path

from .config import ROOT

ET_DIR = ROOT / 'reports' / 'et'


def run_stamp():
    """Sello de ejecución compartido por los archivos de una misma corrida."""
    return datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')


def et_path(name, stamp=None, directory=None):
    """Ruta nueva dentro de reports/et/; nunca devuelve un archivo existente."""
    base = Path(directory or ET_DIR)
    base.mkdir(parents=True, exist_ok=True)
    stem, suffix = Path(name).stem, Path(name).suffix
    if Path(name).name != name or not stem:
        raise ValueError('Nombre de evidencia inválido: use solo un nombre de archivo')
    stamp = stamp or run_stamp()
    candidate, n = base / f'{stem}_{stamp}{suffix}', 1
    while candidate.exists():
        candidate, n = base / f'{stem}_{stamp}_{n}{suffix}', n + 1
    return candidate


def _source_parameters(root):
    """Lee del código las opciones y timeouts realmente usados (no se copian a mano)."""
    import re
    found = {}
    for rel in ['catia/generation.py', 'catia/orchestration.py', 'catia/retrieval.py']:
        path = Path(root) / rel
        if path.exists():
            text = path.read_text(encoding='utf-8')
            found[rel] = {'options': re.findall(r'"options":\s*(\{[^}]*\})', text),
                          'timeouts': re.findall(r'timeout=(\d+)', text)}
    return found


def environment_snapshot(url=None, model=None, root=None):
    """ET: condiciones de una corrida (versión de Ollama, digest del modelo, prompt, parámetros).

    Si el servidor no responde se registra el error en vez de inventar valores.
    """
    import hashlib, os, platform, subprocess, sys
    import httpx
    root = Path(root or ROOT)
    url = (url or os.getenv('OLLAMA_URL', 'http://127.0.0.1:11434')).rstrip('/')
    model = model or os.getenv('OLLAMA_MODEL', 'qwen2.5:1.5b')
    snap = {'captured_at': datetime.now(timezone.utc).isoformat(), 'code_root': str(root),
            'python': sys.version.split()[0], 'platform': platform.platform(), 'ollama_url': url, 'model': model,
            'env': {k: os.getenv(k) for k in ['CATIA_PROVIDER', 'CATIA_RETRIEVER', 'CATIA_ORCHESTRATION',
                                              'CATIA_MEMORY_WINDOW', 'OLLAMA_MODEL', 'OLLAMA_URL']},
            'prompt_v5_sha256': hashlib.sha256((root / 'prompts/v5.txt').read_bytes()).hexdigest(),
            'rag_config': json.loads((root / 'config/rag.json').read_text(encoding='utf-8')),
            'source_parameters': _source_parameters(root)}
    try:
        snap['git_commit'] = subprocess.run(['git', '-C', str(root), 'rev-parse', 'HEAD'], capture_output=True,
                                            text=True, timeout=10).stdout.strip() or None
        snap['git_dirty'] = bool(subprocess.run(['git', '-C', str(root), 'status', '--porcelain', '--untracked-files=no'],
                                                capture_output=True, text=True, timeout=10).stdout.strip())
    except Exception as exc:
        snap['git_commit'], snap['git_error'] = None, type(exc).__name__
    try:
        snap['ollama_version'] = httpx.get(url + '/api/version', timeout=10).json().get('version')
        tags = httpx.get(url + '/api/tags', timeout=10).json().get('models', [])
        match = next((m for m in tags if m.get('name') == model or m.get('model') == model), None)
        snap['model_digest'] = match.get('digest') if match else None
        snap['model_details'] = match.get('details') if match else None
    except Exception as exc:
        snap['ollama_error'] = f'{type(exc).__name__}: servidor no disponible o respuesta inválida'
    return snap
