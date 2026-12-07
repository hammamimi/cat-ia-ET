"""ET · Nombres y direcciones sin etiqueta: filtro en Python (memoria, trazas, modelo) y paridad con el dashboard."""
import json
import shutil
import subprocess

import pytest

from catia.agent import ConversationAgent
from catia.config import RAGConfig, ROOT, read_config
from catia.generation import DemoGenerator
from catia.memory import MemoryStore
from catia.privacy import redact_text
from catia.retrieval import Retriever
from catia.schemas import Ticket

PERSONAL = [
    ('Soy Ana María Pérez y no conecta la VPN', ['Ana', 'María', 'Pérez'], 'Soy [NOMBRE]'),
    ('Me llamo José de la Fuente, mi factura tiene un cobro duplicado', ['José', 'Fuente'], 'Me llamo [NOMBRE]'),
    ('Mi nombre es María del Carmen Rojas y Soto; no puedo entrar al portal', ['María', 'Carmen', 'Rojas', 'Soto'], '[NOMBRE]'),
    ('Vivo en Av. Siempre Viva 742, departamento 5, y la VPN falla', ['Siempre Viva', '742'], '[DIRECCION]'),
    ('Mi dirección es Los Aromos 123, Santiago', ['Aromos', '123'], 'Mi dirección es [DIRECCION]'),
    ('Despachar a calle Los Pinos 55 la factura corregida', ['Pinos', '55'], '[DIRECCION]'),
]


@pytest.mark.parametrize('text,secrets,marker', PERSONAL)
def test_natural_names_and_addresses_are_redacted(text, secrets, marker):
    clean = redact_text(text)
    assert marker in clean and all(s not in clean for s in secrets), clean


def test_support_content_and_project_texts_are_unchanged():
    """El filtro no altera el dataset, los casos del experimento ni el corpus."""
    texts = [c['text'] for c in json.loads((ROOT / 'evaluation/dataset.json').read_text('utf-8'))]
    texts += [t for c in json.loads((ROOT / 'experiments/ambiguous/cases.json').read_text('utf-8'))['cases'] for t in c['turns']]
    texts += [c.text for c in Retriever(read_config()).chunks]
    texts += ['Soy cliente nuevo y no puedo entrar al portal', 'Soy de Santiago y no conecta la VPN']
    assert [t for t in texts if redact_text(t) != t] == []


def test_names_never_reach_memory_traces_or_result(tmp_path, monkeypatch):
    trace = tmp_path / 'spans.jsonl'
    monkeypatch.setenv('CATIA_TRACE_FILE', str(trace))
    agent = ConversationAgent(Retriever(RAGConfig()), DemoGenerator(), MemoryStore(tmp_path / 'memory.sqlite3'))
    result = agent.run(Ticket(text='Soy Ana María Pérez, vivo en Av. Siempre Viva 742 y no conecta la VPN'))
    with agent.memory.connect() as db:
        stored = str(db.execute('SELECT * FROM sessions').fetchall()) + str(db.execute('SELECT * FROM case_notes').fetchall())
    everything = stored + json.dumps(result, ensure_ascii=False) + trace.read_text('utf-8')
    assert all(s not in everything for s in ['Ana María', 'Pérez', 'Siempre Viva', '742'])
    assert result['status'] == 'draft' and result['decision']['category'] == 'Soporte Técnico'


@pytest.mark.skipif(shutil.which('node') is None, reason='Node no disponible')
def test_dashboard_and_python_filters_match():
    samples = [text for text, _, _ in PERSONAL] + ['Correo ana@example.com, RUT 12.345.678-9, fono +56 9 8765 4321']
    script = ("const fs=require('fs'),vm=require('vm');const c={document:{getElementById:()=>({}),createElement:()=>({})},"
              "Option:function(){}};vm.createContext(c);vm.runInContext(fs.readFileSync('web/ep3.js','utf8'),c);"
              "process.stdout.write(JSON.stringify(JSON.parse(process.argv[1]).map(c.redact)));")
    out = subprocess.run(['node', '-e', script, json.dumps(samples)], cwd=ROOT, capture_output=True, text=True,
                         encoding='utf-8', timeout=60)
    assert out.returncode == 0, out.stderr
    assert json.loads(out.stdout) == [redact_text(s) for s in samples]


@pytest.mark.parametrize('text,kept', [
    ('Vivo en Santiago centro y la VPN no conecta', 'la VPN no conecta'),
    ('Soy Ana Pérez, vivo en Av. Siempre Viva 742 y no conecta la VPN', 'no conecta la VPN'),
    ('Mi domicilio es Pasaje Uno 4 pero la factura llegó mal', 'la factura llegó mal'),
])
def test_redaction_keeps_the_support_problem(text, kept):
    """Regresión: «vivo en …» no debe ocultar el problema que viene después de la dirección."""
    assert kept in redact_text(text)
