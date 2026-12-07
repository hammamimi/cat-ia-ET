"""Escenarios reproducibles; separa simulación, inferencia y fallo inyectado."""
import argparse
import json
import os
import statistics
from unittest.mock import patch
import httpx
from catia.agent import ConversationAgent
from catia.config import ROOT, read_config
from catia.evidence import environment_snapshot, et_path, run_stamp
from catia.generation import DemoGenerator, OllamaGenerator
from catia.memory import MemoryStore
from catia.retrieval import Retriever


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--provider',choices=['demo','ollama'],default='demo')
    args=parser.parse_args()
    # ET: la línea base EP3 (reports/ep3_*.json*) se conserva; cada corrida nueva va a reports/et/.
    stamp=run_stamp()
    path=et_path(f'ep3_{args.provider}.jsonl',stamp)
    path.write_text('',encoding='utf-8')
    os.environ['CATIA_TRACE_FILE']=str(path)
    generator=DemoGenerator() if args.provider=='demo' else OllamaGenerator()
    (ROOT/'runtime').mkdir(exist_ok=True)
    memory=MemoryStore(ROOT/'runtime/ep3_test.sqlite3')
    agent=ConversationAgent(Retriever(read_config()),generator,memory)
    from catia.schemas import Ticket
    rows=[]
    for scenario,text,expected in [('typical','Mi factura tiene un cobro duplicado','Facturación'),
            ('ambiguous','¿Qué debo hacer en ese caso?','No determinado'),
            ('tool_failure','Mi factura tiene un cobro duplicado','No determinado')]:
        os.environ['CATIA_SCENARIO']=scenario
        for repetition in range(2):
            sid=memory.create()
            try:
                if scenario=='tool_failure':
                    with patch.object(agent.retriever,'search',side_effect=httpx.ConnectError('Falla de conexión inyectada para EP3')):
                        result=agent.run(Ticket(text=text,session_id=sid))
                else:
                    result=agent.run(Ticket(text=text,session_id=sid))
                rows.append({'scenario':scenario,'repetition':repetition,'expected_category':expected,'result':result,
                             'quality':{'faithfulness':None,'context_precision':None,'answer_relevancy':None},
                             'quality_method':'Pendiente revisión semántica; no se sustituye por coincidencia literal'})
                print(scenario,result['status'],flush=True)
            finally:
                memory.delete(sid)
    def percentile(values, q):
        """Interpolación lineal, igual que el dashboard; None si no hay valores."""
        values = sorted(values)
        if not values:
            return None
        position = (len(values) - 1) * q; lo = int(position)
        return values[lo] + (values[min(lo + 1, len(values) - 1)] - values[lo]) * (position - lo)
    lat=[r['result']['timings']['total_ms'] for r in rows]
    # ET: el escenario tool_failure inyecta un ConnectError; sus latencias no describen
    # el servicio y se excluyen del p95 «de servicio» (recomendaciones.md lo exige).
    served=[r for r in rows if r['scenario']!='tool_failure']
    groups={}
    for r in rows: groups.setdefault(r['scenario'],[]).append(r['result']['status'])
    repeated=[g for g in groups.values() if len(g)>=2]
    summary={'provider':args.provider,'n':len(rows),'median_ms':statistics.median(lat),
             'p95_ms':percentile(lat,.95),
             'median_ms_excluding_injected':statistics.median([r['result']['timings']['total_ms'] for r in served]) if served else None,
             'p95_ms_excluding_injected':percentile([r['result']['timings']['total_ms'] for r in served],.95),
             'category_accuracy':sum(r['expected_category']==r['result']['decision']['category'] for r in rows)/len(rows),
             'category_accuracy_excluding_injected':(sum(r['expected_category']==r['result']['decision']['category'] for r in served)/len(served)) if served else None,
             # ET: antes se dividía por 3 fijo y se emparejaban filas consecutivas; ahora se agrupa por escenario.
             'status_consistency':sum(len(set(g))==1 for g in repeated)/len(repeated) if repeated else None,
             'status_consistency_groups':len(repeated),
             'environment':environment_snapshot() if args.provider=='ollama' else {'provider':'demo','note':'Simulador: no aplica versión de Ollama ni digest del modelo.'},
             'scope':'6 casos conocidos, 2 repeticiones; fallo de herramienta inyectado, no incidente real', 'rows':rows}
    summary_path=et_path(f'ep3_{args.provider}_evaluation.json',stamp)
    summary_path.write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding='utf-8')
    print(f'Resumen: {summary_path}')
    # Conservar la muestra revisada: una nueva ejecución no hereda etiquetas de
    # calidad anteriores ni reemplaza la evidencia que se muestra en clase.
    print(f'Registros nuevos: {path}. Cárgalos con el selector del dashboard.')


if __name__=='__main__':
    main()
