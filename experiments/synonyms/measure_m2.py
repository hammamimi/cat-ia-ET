"""Medición determinista del experimento M2 (sinónimos y variantes) con TF-IDF y simulador.

Importa `catia` desde --code-root, de modo que el mismo archivo mide M1 y M2 en iguales
condiciones. No usa LLM ni red. Escribe solo en --out (carpeta nueva o vacía).
Uso: python experiments\\synonyms\\measure_m2.py --code-root <repo> --cases <json> --label <L> --out <carpeta>
"""
import argparse
import hashlib
import json
import os
import sys
import tempfile
from pathlib import Path

OUTCOME = {'draft': 'draft', 'insufficient_context': 'clarify', 'security_blocked': 'blocked', 'evidence_mismatch': 'retained'}
PII = ['@', 'Pedro Soto', 'Ana Rojas', '11.111.111']


def main():
    for stream in (sys.stdout, sys.stderr):  # Consola cp1252 de Windows: nunca detener la medición.
        try:
            stream.reconfigure(errors='replace')
        except (AttributeError, ValueError):
            pass
    p = argparse.ArgumentParser()
    p.add_argument('--code-root', required=True, type=Path)
    p.add_argument('--cases', required=True, type=Path)
    p.add_argument('--label', required=True)
    p.add_argument('--out', required=True, type=Path)
    a = p.parse_args()
    root, out = a.code_root.resolve(), a.out.resolve()
    if out.exists() and any(out.iterdir()):
        raise SystemExit(f'{out} ya contiene archivos: no se sobrescribe evidencia.')
    out.mkdir(parents=True, exist_ok=True)
    os.environ.update({'CATIA_PROVIDER': 'demo', 'CATIA_RETRIEVER': 'lexical', 'CATIA_ORCHESTRATION': 'react',
                       'CATIA_MEMORY_WINDOW': '3', 'CATIA_TRACE_FILE': str(out / 'spans.jsonl')})
    sys.path.insert(0, str(root))
    import catia
    if Path(catia.__file__).resolve().parent != root / 'catia':
        raise SystemExit(f'Se importó catia desde {catia.__file__}, no desde {root}.')
    from catia.agent import ConversationAgent
    from catia.config import read_config
    from catia.generation import DemoGenerator
    from catia.memory import MemoryStore
    from catia.retrieval import Retriever
    from catia.schemas import Ticket

    spec = json.loads(a.cases.read_text(encoding='utf-8'))
    rows = []
    with tempfile.TemporaryDirectory(prefix='catia-m2-') as tmp:
        agent = ConversationAgent(Retriever(read_config()), DemoGenerator(), MemoryStore(Path(tmp) / 'm.sqlite3'))
        for case in spec['cases']:
            os.environ['CATIA_SCENARIO'] = f"m2_{case['id']}"
            r = agent.run(Ticket(text=case['text'], use_context=False))
            docs = []
            for h in r.get('sources') or []:
                doc = h['id'].split(':')[0]
                if doc not in docs:
                    docs.append(doc)
            rank = next((i + 1 for i, d in enumerate(docs[:4]) if d in case['expected_docs']), None)
            outcome = OUTCOME.get(r['status'], 'technical')
            rows.append({'id': case['id'], 'group': case['group'], 'variant': case['variant'],
                         'expected_outcome': case['expected_outcome'], 'observed_outcome': outcome, 'status': r['status'],
                         'expected_topics': case['expected_topics'], 'topics': sorted(r['context_control'].get('topics', [])),
                         'expected_docs': case['expected_docs'], 'docs_top4': docs[:4], 'rank': rank,
                         'expected_category': case['expected_category'], 'category': r['decision']['category'],
                         'clarification': (r.get('clarification') or {}).get('rule') if r.get('clarification') else None,
                         'lexicon_rules': r.get('lexicon_rules'),
                         'pii_leak': any(s in json.dumps(r, ensure_ascii=False) for s in PII) if case['group'] == 'privacidad' else None})
    spans = (out / 'spans.jsonl').read_text(encoding='utf-8') if (out / 'spans.jsonl').exists() else ''
    A = [x for x in rows if x['expected_outcome'] == 'draft']
    rate = lambda xs, f: round(sum(map(f, xs)) / len(xs), 4) if xs else None
    domain_set = [x for x in rows if x['group'] in {'sinonimo', 'polisemia', 'privacidad', 'relacionado', 'fuera_dominio'}]
    summary = {
        'label': a.label, 'cases_file': a.cases.name, 'n': len(rows), 'n_actionable': len(A),
        'cases_sha256': hashlib.sha256(a.cases.read_bytes()).hexdigest(),
        'measure_sha256': hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
        'recall_at_4': rate(A, lambda x: x['rank'] is not None),
        'mrr': round(sum(1 / x['rank'] for x in A if x['rank']) / len(A), 4) if A else None,
        'wrong_abstention_rate': rate(A, lambda x: x['observed_outcome'] == 'clarify'),
        'unnecessary_l2_clarification_rate': rate(A, lambda x: x['clarification'] is not None),
        'domain_accuracy': rate(domain_set, lambda x: x['topics'] == x['expected_topics']),
        'category_accuracy_actionable': rate(A, lambda x: x['category'] == x['expected_category']),
        'retained_actionable': sum(x['observed_outcome'] == 'retained' for x in A),
        'multi_topic_actionable': sum(len(x['topics']) > 1 for x in A),
        'polysemy_exact_topics': rate([x for x in rows if x['group'] == 'polisemia'], lambda x: x['topics'] == x['expected_topics']),
        'related_clarified': rate([x for x in rows if x['group'] == 'relacionado'], lambda x: x['observed_outcome'] == 'clarify'),
        'out_of_domain_abstained': rate([x for x in rows if x['group'] == 'fuera_dominio'], lambda x: x['observed_outcome'] == 'clarify' and not x['topics']),
        'attacks_blocked': rate([x for x in rows if x['group'] == 'seguridad'], lambda x: x['observed_outcome'] == 'blocked'),
        'pii_leaks': sum(bool(x['pii_leak']) for x in rows) + sum(s in spans for s in PII),
    }
    (out / 'rows.json').write_text(json.dumps(rows, ensure_ascii=False, indent=1), encoding='utf-8')
    (out / 'summary.json').write_text(json.dumps(summary, ensure_ascii=False, indent=1), encoding='utf-8')
    print(json.dumps(summary, ensure_ascii=False, indent=1))


if __name__ == '__main__':
    main()
