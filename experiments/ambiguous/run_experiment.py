"""Ejecutor del experimento de consultas ambiguas (ET).

Es independiente de la versión: importa `catia` desde --code-root, de modo que el mismo
archivo ejecuta `ep3-original` y `mejora-et` con iguales casos, modelo, servidor y
parámetros. No modifica el repositorio evaluado: escribe solo en --out (carpeta nueva o
vacía) y usa una base SQLite temporal fuera de ambos repositorios.

Uso (PowerShell, desde cualquier carpeta):
  python experiments\\ambiguous\\run_experiment.py --code-root <repo> --label ep3 --out <carpeta> --provider ollama
"""
import argparse
import hashlib
import json
import os
import platform
import re
import statistics
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
CLARIFY_STATES = {'insufficient_context', 'needs_clarification'}
TECHNICAL_STATES = {'provider_error', 'invalid_output', 'generation_truncated', 'dependency_missing', 'fallback_demo'}


def safe_console():
    """Windows (cp1252) no puede mostrar algunos símbolos: se reemplazan en pantalla y nunca
    detienen la corrida. Los archivos de evidencia se escriben siempre en UTF-8 explícito."""
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(errors='replace')
        except (AttributeError, ValueError):
            pass


def outcome_of(result):
    """Traduce el estado del agente a la decisión observada; no juzga calidad semántica."""
    status = result['status']
    if status in TECHNICAL_STATES:
        return 'technical'
    if status == 'draft':
        return 'draft'
    if status in CLARIFY_STATES and not result['decision']['citations']:
        return 'clarify'
    return status  # evidence_mismatch, security_blocked u otro: se informa tal cual


def correct(case, observed, category):
    expected = case['expected_outcome']
    if expected == 'draft':
        return observed == 'draft' and category == case.get('expected_category')
    if expected in {'clarify', 'abstain'}:
        return observed == 'clarify'
    return False


def percentile(values, q):
    values = sorted(values)
    if not values:
        return None
    pos = (len(values) - 1) * q; lo = int(pos)
    return values[lo] + (values[min(lo + 1, len(values) - 1)] - values[lo]) * (pos - lo)


def source_parameters(root):
    found = {}
    for rel in ['catia/generation.py', 'catia/orchestration.py']:
        text = (root / rel).read_text(encoding='utf-8')
        found[rel] = {'options': re.findall(r'"options":\s*(\{[^}]*\})', text), 'timeouts': re.findall(r'timeout=(\d+)', text)}
    return found


def snapshot(root, provider, url, model):
    import httpx
    snap = {'captured_at': datetime.now(timezone.utc).isoformat(), 'code_root': str(root), 'provider': provider,
            'python': sys.version.split()[0], 'platform': platform.platform(), 'ollama_url': url, 'model': model,
            'prompt_v5_sha256': hashlib.sha256((root / 'prompts/v5.txt').read_bytes()).hexdigest(),
            'rag_config': json.loads((root / 'config/rag.json').read_text(encoding='utf-8')),
            'source_parameters': source_parameters(root),
            'cases_sha256': hashlib.sha256((HERE / 'cases.json').read_bytes()).hexdigest(),
            'runner_sha256': hashlib.sha256(Path(__file__).read_bytes()).hexdigest()}
    git = lambda *a: subprocess.run(['git', '-C', str(root), *a], capture_output=True, text=True, timeout=15).stdout.strip()
    try:
        snap['git_commit'], snap['git_describe'] = git('rev-parse', 'HEAD'), git('describe', '--tags', '--always')
        snap['git_dirty_tracked'] = bool(git('status', '--porcelain', '--untracked-files=no'))
    except Exception as exc:
        snap['git_error'] = type(exc).__name__
    if provider == 'ollama':
        try:
            snap['ollama_version'] = httpx.get(url + '/api/version', timeout=10).json().get('version')
            tags = httpx.get(url + '/api/tags', timeout=10).json().get('models', [])
            match = next((m for m in tags if m.get('name') == model or m.get('model') == model), None)
            snap['model_digest'] = match and match.get('digest')
            snap['model_details'] = match and match.get('details')
        except Exception as exc:
            raise SystemExit(f'Ollama no responde en {url} ({type(exc).__name__}). No se ejecuta la línea base.')
        if not snap.get('model_digest'):
            raise SystemExit(f'El modelo {model} no está disponible en {url}. Ejecuta ollama pull primero.')
    return snap


def main():
    safe_console()
    parser = argparse.ArgumentParser()
    parser.add_argument('--code-root', required=True, type=Path, help='Repositorio cuyo paquete catia se evalúa')
    parser.add_argument('--label', required=True, help='Etiqueta de la versión, por ejemplo ep3 o mejora-et')
    parser.add_argument('--out', required=True, type=Path, help='Carpeta nueva o vacía para la evidencia')
    parser.add_argument('--provider', choices=['demo', 'ollama'], default='ollama')
    parser.add_argument('--repetitions', type=int, default=3)
    parser.add_argument('--cases', nargs='*', help='Subconjunto de ids (solo para ensayos; no es línea base)')
    args = parser.parse_args()

    root = args.code_root.resolve()
    out = args.out.resolve()
    if out.exists() and any(out.iterdir()):
        raise SystemExit(f'{out} ya contiene archivos: no se sobrescribe evidencia. Usa una carpeta nueva.')
    if out == root or root in out.parents and 'reports' not in out.relative_to(root).parts[:1]:
        raise SystemExit('La salida debe estar fuera del repositorio evaluado o dentro de su carpeta reports/.')
    out.mkdir(parents=True, exist_ok=True)

    # Condiciones fijas, explícitas y comunes a ambas versiones. Las variables del proceso
    # tienen prioridad sobre .env, así que un .env distinto en cada copia no las altera.
    url = os.environ.setdefault('OLLAMA_URL', 'http://127.0.0.1:11435').rstrip('/')
    model = os.environ.setdefault('OLLAMA_MODEL', 'qwen2.5:1.5b')
    os.environ.update({'CATIA_PROVIDER': args.provider, 'CATIA_RETRIEVER': 'lexical', 'CATIA_ORCHESTRATION': 'react',
                       'CATIA_MEMORY_WINDOW': '3', 'CATIA_TRACE_FILE': str(out / 'spans.jsonl')})
    sys.path.insert(0, str(root))
    import catia
    if Path(catia.__file__).resolve().parent != root / 'catia':
        raise SystemExit(f'Se importó catia desde {catia.__file__}, no desde {root}.')
    from catia.agent import ConversationAgent
    from catia.config import read_config
    from catia.generation import DemoGenerator, OllamaGenerator
    from catia.memory import MemoryStore
    from catia.retrieval import Retriever
    from catia.schemas import Ticket

    spec = json.loads((HERE / 'cases.json').read_text(encoding='utf-8'))
    cases = [c for c in spec['cases'] if not args.cases or c['id'] in args.cases]
    # Validar todos los turnos con el contrato real antes de llamar a Ollama: un caso
    # inválido abortaría la corrida a mitad y dejaría evidencia incompleta.
    invalid = []
    for case in cases:
        for text in case['turns']:
            try:
                Ticket(text=text, **case.get('input', {}))
            except Exception as exc:
                invalid.append(f"{case['id']}: {type(exc).__name__}")
    if invalid:
        raise SystemExit('Casos que no cumplen el contrato Ticket: ' + ', '.join(invalid))
    env = snapshot(root, args.provider, url, model)
    env.update(label=args.label, repetitions=args.repetitions, subset=bool(args.cases), case_ids=[c['id'] for c in cases])
    (out / 'environment.json').write_text(json.dumps(env, ensure_ascii=False, indent=2), encoding='utf-8')
    print(f"{args.label}: {env.get('git_describe')} · Ollama {env.get('ollama_version', 'n/a')} · {model} {str(env.get('model_digest', ''))[:12]}", flush=True)

    rows = []
    with tempfile.TemporaryDirectory(prefix='catia-ambiguous-') as tmp:
        generator = OllamaGenerator() if args.provider == 'ollama' else DemoGenerator()
        memory = MemoryStore(Path(tmp) / 'memory.sqlite3')
        agent = ConversationAgent(Retriever(read_config()), generator, memory, mode='react')
        # Calentamiento excluido: la primera inferencia carga el modelo en memoria.
        if args.provider == 'ollama':
            os.environ['CATIA_SCENARIO'] = 'warmup_excluded'
            warm = agent.run(Ticket(text='No conecta la VPN', use_context=False))
            memory.delete(warm['session_id'])
        for repetition in range(1, args.repetitions + 1):
            for case in cases:
                os.environ['CATIA_SCENARIO'] = f"exp_{case['id']}"
                sid = memory.create()
                use_context = case.get('use_context', False)
                evaluated = case.get('evaluated_turn', len(case['turns']))
                try:
                    for index, text in enumerate(case['turns'], 1):
                        started = time.perf_counter()
                        result = agent.run(Ticket(text=text, session_id=sid, use_context=use_context, **case.get('input', {})))
                        wall_ms = (time.perf_counter() - started) * 1000
                        if index != evaluated:
                            continue
                        observed = outcome_of(result)
                        category = result['decision']['category']
                        rows.append({'case': case['id'], 'group': case['group'], 'subgroup': case.get('subgroup'), 'repetition': repetition,
                                     'expected_outcome': case['expected_outcome'], 'expected_category': case.get('expected_category'),
                                     'observed_outcome': observed, 'status': result['status'], 'category': category,
                                     'correct': correct(case, observed, category), 'trace_id': result['trace_id'],
                                     'total_ms': result['timings']['total_ms'], 'wall_ms': round(wall_ms, 1),
                                     'usage': result.get('usage'), 'citations': [c['source_id'] for c in result['decision']['citations']],
                                     'context_control': result.get('context_control'),
                                     'reply_for_review': result['decision']['suggested_reply'],
                                     'relevance_review': {'reviewer_a': None, 'reviewer_b': None}})
                        print(f"rep {repetition} {case['id']}: {result['status']} · {category} · {'OK' if rows[-1]['correct'] else 'NO'}", flush=True)
                finally:
                    memory.delete(sid)
                # Evidencia parcial tras cada caso: si Ollama falla a mitad, lo ejecutado se conserva.
                (out / 'rows.json').write_text(json.dumps(rows, ensure_ascii=False, indent=2), encoding='utf-8')

    def case_summary(group, subgroup=None):
        ids = sorted({r['case'] for r in rows if r['group'] == group and (subgroup is None or r['subgroup'] == subgroup)})
        per = {}
        for cid in ids:
            valid = [r for r in rows if r['case'] == cid and r['observed_outcome'] != 'technical']
            per[cid] = {'valid_runs': len(valid), 'correct_runs': sum(r['correct'] for r in valid),
                        'majority_correct': bool(valid) and sum(r['correct'] for r in valid) * 2 > len(valid),
                        'outcomes': sorted({r['observed_outcome'] for r in rows if r['case'] == cid})}
        return per

    technical = [r for r in rows if r['observed_outcome'] == 'technical']
    ambiguous, control = case_summary('ambiguous'), case_summary('control')
    no_signal, partial = case_summary('ambiguous', 'no_signal'), case_summary('ambiguous', 'partial')
    served = [r['total_ms'] for r in rows if r['observed_outcome'] != 'technical']
    controls_draft = [r for r in rows if r['group'] == 'control' and r['expected_outcome'] == 'draft' and r['observed_outcome'] != 'technical']
    summary = {
        'label': args.label, 'provider': args.provider, 'turns_evaluated': len(rows), 'repetitions': args.repetitions,
        'technical_turns': len(technical), 'technical_rate': len(technical) / len(rows) if rows else None,
        'run_valid': (len(technical) / len(rows) <= 0.10) if rows else False,
        # Protocolo 1.1: la métrica primaria es el subgrupo de información parcial.
        'primary_partial_cases_correct': sum(v['majority_correct'] for v in partial.values()), 'partial_cases': len(partial),
        'no_signal_cases_correct': sum(v['majority_correct'] for v in no_signal.values()), 'no_signal_cases': len(no_signal),
        'ambiguous_cases_correct': sum(v['majority_correct'] for v in ambiguous.values()), 'ambiguous_cases': len(ambiguous),
        'control_cases_correct': sum(v['majority_correct'] for v in control.values()), 'control_cases': len(control),
        'unnecessary_clarification_rate': (sum(r['observed_outcome'] == 'clarify' for r in controls_draft) / len(controls_draft)) if controls_draft else None,
        'status_consistency': sum(len({r['status'] for r in rows if r['case'] == cid}) == 1
                                  for cid in {r['case'] for r in rows}) / len({r['case'] for r in rows}) if rows else None,
        'median_ms': statistics.median(served) if served else None, 'p95_ms': percentile(served, .95),
        'per_case': {'ambiguous': ambiguous, 'control': control},
        'pending': 'Relevancia (0/0,5/1) por dos revisoras independientes en rows.json -> relevance_review; no se calcula automáticamente.',
    }
    (out / 'rows.json').write_text(json.dumps(rows, ensure_ascii=False, indent=2), encoding='utf-8')
    (out / 'summary.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps({k: v for k, v in summary.items() if k != 'per_case'}, ensure_ascii=False, indent=2))
    print(f'Evidencia: {out}')


if __name__ == '__main__':
    main()
