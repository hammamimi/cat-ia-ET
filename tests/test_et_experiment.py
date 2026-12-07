"""ET · El ejecutor del experimento funciona con el simulador y nunca sobrescribe evidencia."""
import json
import os
import subprocess
import sys

from catia.config import ROOT

RUNNER = ROOT / 'experiments/ambiguous/run_experiment.py'


def run(out, *extra, encoding=None):
    """encoding simula la consola: 'cp1252' reproduce Windows aunque la prueba corra en otro sistema."""
    env = dict(os.environ)
    if encoding:
        env.update(PYTHONIOENCODING=encoding, PYTHONUTF8='0')
    return subprocess.run([sys.executable, str(RUNNER), '--code-root', str(ROOT), '--label', 'prueba',
                           '--out', str(out), '--provider', 'demo', '--repetitions', '1', *extra],
                          capture_output=True, text=True, encoding=encoding, errors='replace', env=env, timeout=300)


def test_cases_are_registered_and_balanced():
    spec = json.loads((ROOT / 'experiments/ambiguous/cases.json').read_text('utf-8'))
    groups = [(c['group'], c.get('subgroup')) for c in spec['cases']]
    assert spec['version'] == '1.1'
    assert groups.count(('ambiguous', 'no_signal')) == 8 and groups.count(('ambiguous', 'partial')) == 8
    assert groups.count(('control', None)) == 10
    assert len({c['id'] for c in spec['cases']}) == 26
    assert all(c['expected_outcome'] in spec['expected_outcomes'] for c in spec['cases'])


def test_runner_writes_complete_evidence_in_demo(tmp_path):
    out = tmp_path / 'demo'
    result = run(out, '--cases', 'A01', 'C03')
    assert result.returncode == 0, result.stderr
    summary = json.loads((out / 'summary.json').read_text('utf-8'))
    env = json.loads((out / 'environment.json').read_text('utf-8'))
    assert summary['turns_evaluated'] == 2 and summary['technical_turns'] == 0
    assert env['subset'] is True and env['prompt_v5_sha256'] and env['cases_sha256']
    rows = json.loads((out / 'rows.json').read_text('utf-8'))
    assert {r['case']: r['observed_outcome'] for r in rows} == {'A01': 'clarify', 'C03': 'draft'}
    assert (out / 'spans.jsonl').exists()


def test_runner_refuses_non_empty_output(tmp_path):
    out = tmp_path / 'existente'
    out.mkdir(); (out / 'evidencia.json').write_text('{}', encoding='utf-8')
    result = run(out, '--cases', 'A01')
    assert result.returncode != 0 and 'no se sobrescribe' in (result.stderr + result.stdout)
    assert (out / 'evidencia.json').read_text(encoding='utf-8') == '{}'


def test_compare_refuses_verdict_when_conditions_differ(tmp_path):
    a, b = tmp_path / 'a', tmp_path / 'b'
    assert run(a, '--cases', 'A01').returncode == 0 and run(b, '--cases', 'A01', 'C03').returncode == 0
    compare = ROOT / 'experiments/ambiguous/compare_runs.py'
    same = subprocess.run([sys.executable, str(compare), str(a), str(a)], capture_output=True, text=True, timeout=60)
    assert same.returncode == 0 and 'CONDICIONES DISTINTAS' not in same.stdout
    # b usa otro subconjunto de casos: no se permite un veredicto.
    differ = subprocess.run([sys.executable, str(compare), str(a), str(b), '--decision'], capture_output=True, text=True, timeout=60)
    assert differ.returncode != 0 and 'Sin veredicto' in (differ.stdout + differ.stderr)


def test_runner_and_compare_survive_windows_cp1252_console(tmp_path):
    """Regresión del 07/12/2026: en Windows (cp1252) el resumen con «→» detenía el ejecutor."""
    out = tmp_path / 'cp1252'
    result = run(out, '--cases', 'A01', 'P01', encoding='cp1252')
    assert result.returncode == 0, result.stderr
    assert 'UnicodeEncodeError' not in result.stderr
    summary = json.loads((out / 'summary.json').read_text('utf-8'))
    assert summary['partial_cases'] == 1 and summary['no_signal_cases'] == 1
    env = dict(os.environ, PYTHONIOENCODING='cp1252', PYTHONUTF8='0')
    compare = subprocess.run([sys.executable, str(ROOT / 'experiments/ambiguous/compare_runs.py'), str(out), str(out), '--decision'],
                             capture_output=True, text=True, encoding='cp1252', errors='replace', env=env, timeout=60)
    assert compare.returncode == 0 and 'UnicodeEncodeError' not in compare.stderr and 'HIPOTESIS' in compare.stdout


def test_every_turn_satisfies_the_ticket_contract():
    """Un caso de menos de 12 caracteres sería rechazado por el sistema (HTTP 422), no aclarado."""
    from catia.schemas import Ticket
    spec = json.loads((ROOT / 'experiments/ambiguous/cases.json').read_text('utf-8'))
    for case in spec['cases']:
        for text in case['turns']:
            Ticket(text=text, **case.get('input', {}))
