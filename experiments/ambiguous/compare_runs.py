"""Compara dos corridas del experimento y verifica que las condiciones sean idénticas.

Uso: python experiments\\ambiguous\\compare_runs.py <carpeta_A> <carpeta_B> [--decision]
Sin --decision solo compara (líneas base). Con --decision aplica los criterios registrados
en PROTOCOLO.md, tomando A como línea base y B como versión con la mejora.
Solo lee; no modifica ninguna carpeta.
"""
import argparse
import json
import sys
from pathlib import Path

# Deben coincidir para que la comparación sea válida (PROTOCOLO.md, sección 4).
SAME = ['provider', 'ollama_url', 'model', 'ollama_version', 'model_digest', 'prompt_v5_sha256', 'rag_config',
        'source_parameters', 'cases_sha256', 'runner_sha256', 'repetitions', 'subset', 'case_ids']


def safe_console():
    """Windows (cp1252) no puede mostrar algunos símbolos: se reemplazan en pantalla y nunca
    detienen la corrida. Los archivos de evidencia se escriben siempre en UTF-8 explícito."""
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(errors='replace')
        except (AttributeError, ValueError):
            pass


def load(folder):
    folder = Path(folder)
    return (json.loads((folder / 'environment.json').read_text('utf-8')),
            json.loads((folder / 'summary.json').read_text('utf-8')))


def main():
    safe_console()
    parser = argparse.ArgumentParser()
    parser.add_argument('baseline'); parser.add_argument('candidate')
    parser.add_argument('--decision', action='store_true', help='Aplicar criterios de aceptación (solo tras implementar)')
    args = parser.parse_args()
    (env_a, sum_a), (env_b, sum_b) = load(args.baseline), load(args.candidate)
    mismatched = [k for k in SAME if env_a.get(k) != env_b.get(k)]
    print(f"A = {env_a['label']} ({env_a.get('git_describe')}) · B = {env_b['label']} ({env_b.get('git_describe')})")
    for k in ['primary_partial_cases_correct', 'no_signal_cases_correct', 'ambiguous_cases_correct', 'control_cases_correct', 'unnecessary_clarification_rate',
              'technical_rate', 'status_consistency', 'median_ms', 'p95_ms', 'run_valid']:
        print(f'  {k:34} A={sum_a.get(k)!s:22} B={sum_b.get(k)!s}')
    for group in ['ambiguous', 'control']:
        for cid in sorted(sum_a['per_case'][group]):
            a, b = sum_a['per_case'][group][cid], sum_b['per_case'][group].get(cid, {})
            if a.get('majority_correct') != b.get('majority_correct') or a.get('outcomes') != b.get('outcomes'):
                print(f'  difiere {cid}: A {a.get("outcomes")} ({a.get("correct_runs")}/{a.get("valid_runs")}) · '
                      f'B {b.get("outcomes")} ({b.get("correct_runs")}/{b.get("valid_runs")})')
    if env_a.get('git_dirty_tracked') or env_b.get('git_dirty_tracked'):
        print('ADVERTENCIA: una corrida se hizo con cambios sin commit; su código no es reproducible por hash.')
    if mismatched:
        # Solo el código evaluado puede diferir (código y prompt: si el prompt cambia debe declararse como parte de la mejora).
        print('CONDICIONES DISTINTAS:', ', '.join(mismatched))
        if args.decision:
            raise SystemExit('Sin veredicto: las condiciones no son idénticas.')
    if not (sum_a.get('run_valid') and sum_b.get('run_valid')):
        print('Al menos una corrida supera 10 % de turnos con error técnico: repetir la corrida completa.')
        if args.decision:
            raise SystemExit('Sin veredicto: corrida inválida.')
    if args.decision:
        # Criterios registrados en PROTOCOLO.md (versión 1.1), sección 7.
        primary = sum_b['primary_partial_cases_correct'] >= max(6, sum_a['primary_partial_cases_correct'] + 2)
        no_signal = sum_b['no_signal_cases_correct'] >= sum_a['no_signal_cases_correct']
        controls = sum_b['control_cases_correct'] >= sum_a['control_cases_correct']
        over = (sum_b['unnecessary_clarification_rate'] or 0) <= (sum_a['unnecessary_clarification_rate'] or 0)
        abstain = sum_b['per_case']['control'].get('C10', {}).get('majority_correct', False)
        print(f'Primaria parcial (>=6/8 y >= linea base + 2): {primary}; sin senal sin perdida: {no_signal}; '
              f'controles sin perdida: {controls}; sin mas aclaraciones innecesarias: {over}; C10 se abstiene: {abstain}')
        print('HIPOTESIS', 'ACEPTADA' if all([primary, no_signal, controls, over, abstain]) else 'NO ACEPTADA',
              '(la relevancia revisada por ambas se informa aparte)')

if __name__ == '__main__':
    main()
