@echo off
cd /d "%~dp0"
REM ET: las pruebas y metricas nuevas se guardan en reports\et\ para no sobrescribir la evidencia historica de EA1, EA2 y EP3.
if not exist reports\et mkdir reports\et
REM Ejecuta pruebas de comportamiento y guarda resultados JUnit.
".venv\Scripts\python.exe" -m pytest -q tests --junitxml=reports/et/tests_verificar.xml
if errorlevel 1 exit /b 1
REM CrewAI se comprueba arriba; medir cobertura sin instrumentar su catalogo de importacion.
".venv\Scripts\python.exe" -m pytest -q tests -k "not test_crewai_executes_real_sequential_framework_in_demo" --cov=catia --cov-report=json:reports/et/coverage_verificar.json
if errorlevel 1 exit /b 1
REM Prueba del importador del dashboard (formato propio, formato docente y saneamiento).
node tests\check_ep3_dashboard_import.js
if errorlevel 1 exit /b 1
REM Evalua el simulador de forma explicita; esta ejecucion no mide un LLM real. Escribe en reports\et\.
".venv\Scripts\python.exe" -m scripts.evaluate --provider demo
if errorlevel 1 exit /b 1
REM Prueba la continuidad EA2 con simulador; no acredita calidad del LLM. Escribe en reports\et\.
".venv\Scripts\python.exe" -m scripts.smoke_ea2 --provider demo --mode react --followup
if errorlevel 1 exit /b 1
REM ET: ya no se regeneran documentos ni presentaciones (scripts.build_documents reescribe
REM docs\, deliverables\ y reports\*.md historicos). Ejecutarlo solo de forma manual y deliberada.
pause
