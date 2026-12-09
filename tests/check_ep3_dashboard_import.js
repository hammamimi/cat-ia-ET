// Prueba independiente del navegador: requiere Node solo para verificar el frontend.
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

class Element {
  constructor() { this.children=[]; this.style={}; this.value=''; this._text=''; }
  replaceChildren(...items) {
    this.children=items; this._text='';
    this.value=items.length && 'value' in items[0] ? items[0].value : '';
  }
  append(...items) { this.children.push(...items); }
  set textContent(value) { this._text=String(value); this.children=[]; }
  get textContent() { return this._text+this.children.map(item=>item.textContent||'').join(''); }
}
class Option { constructor(label,value) { this.textContent=label; this.value=value; } }
const elements={};
const context={document:{
  getElementById:id=>elements[id]??(elements[id]=new Element()),
  createElement:()=>new Element(),
},Option};
vm.createContext(context);
vm.runInContext(fs.readFileSync('web/ep3.js','utf8'),context);

// Se comprueba el contrato propio existente y la sustitución de métricas anteriores.
context.load(fs.readFileSync('reports/ep3_traces.jsonl','utf8'));
assert(elements.metrics.textContent.includes('Turnos6'));
const trace='teacher-test';
const teacher=[
  {ts:'2026-11-30T12:00:00Z',trace_id:trace,span_id:'s2',parent_span_id:'s1',
   kind:'llm',name:'select_action',status:'error',duration_ms:60,
   input_tokens:null,output_tokens:null,error_type:'ReadTimeout',
   error_message:'No copiar usuario@example.com',input:'clave privada'},
  {ts:'2026-11-30T12:00:00Z',trace_id:trace,span_id:'s1',parent_span_id:null,
   kind:'turn',name:'ConversationAgent.run',status:'ok',duration_ms:80,
   input:{ticket:'RUT 12.345.678-9'},output:{status:'provider_error',category:'No determinado',
   suggested_reply:'Información privada'}},
].map(JSON.stringify).join('\n');
const projected=context.parse(teacher);
assert(projected.every(row=>!('input' in row)&&!('output' in row)));
assert.equal(projected[0].error_type,'ReadTimeout');
context.load(teacher);
assert(elements['file-status'].textContent.includes('1 turnos y 2 spans'));
assert(elements.metrics.textContent.includes('100.0%'));
assert(elements.metrics.textContent.includes('Sin evaluaci'));
assert(!elements.tree.textContent.includes('usuario@example.com'));
assert(!elements.metrics.textContent.includes('118686.5'));

// Un archivo inválido no deja visibles los números del archivo anterior.
context.load('{broken');
assert(elements.error.textContent.includes('JSON inv'));
assert.equal(elements.metrics.textContent,'');
assert.equal(elements['file-status'].textContent,'');
console.log('Importación EP3 y limpieza de métricas: OK');

// ET · Fase 2. Mensaje original saneado (formato del docente): visible el error técnico,
// ausentes correo, RUT, teléfono y clave. input/output nunca llegan a la vista.
const teacherPII=[
  {ts:'2026-11-30T12:00:00Z',trace_id:'pii',span_id:'s1',parent_span_id:null,kind:'turn',name:'ConversationAgent.run',
   status:'ok',duration_ms:300,input:{ticket:'Soy Ana, RUT 12.345.678-9'},output:{status:'provider_error',suggested_reply:'Hola Ana'}},
  {ts:'2026-11-30T12:00:00Z',trace_id:'pii',span_id:'s2',parent_span_id:'s1',kind:'tool',name:'tool_draft_response',
   status:'error',duration_ms:250,error_type:'HTTPStatusError',error_message:"Client error '404 Not Found' for url 'http://127.0.0.1:11434/api/chat'"},
  {ts:'2026-11-30T12:00:00Z',trace_id:'pii',span_id:'s3',parent_span_id:'s2',kind:'llm',name:'select_action',
   status:'error',duration_ms:200,error_type:'HTTPStatusError',
   error_message:"Client error '404 Not Found' for url 'http://127.0.0.1:11434/api/chat' usuario@example.com RUT 12.345.678-9 fono +56 9 8765 4321 clave=Hola123",
   input:'ticket privado de Ana'},
].map(JSON.stringify).join('\n');
context.load(teacherPII);
const shown=elements.diagnosis.textContent+elements.tree.textContent;
assert(elements.diagnosis.textContent.includes('Error original: s3 · select_action · HTTPStatusError'));
assert(elements.diagnosis.textContent.includes('404 Not Found'), 'el mensaje técnico debe verse');
assert(elements.diagnosis.textContent.includes('Propagado en: tool_draft_response'));
assert(elements.diagnosis.textContent.includes('Error técnico'));
for(const secret of ['usuario@example.com','12.345.678','8765 4321','Hola123','Ana','ticket privado'])
  assert(!shown.includes(secret), 'dato personal visible: '+secret);
assert(shown.includes('[EMAIL]') && shown.includes('[RUT]') && shown.includes('[TELEFONO]') && shown.includes('[SECRETO]'));
assert(elements.metrics.textContent.includes('Trazas con error técnico100.0%'));

// Formato CAT-IA v1 con campos no previstos: se proyectan y se descartan input/output.
const v1=[{schema_version:1,trace_id:'v1',span_id:'r',parent_span_id:null,name:'turn',scenario:'x',started_at:'2026-12-07T00:00:00Z',
  latency_ms:5,tokens_in:null,tokens_out:null,ok:true,error_type:null,error_message:null,status:'draft',
  input:'correo persona@example.com',output:{suggested_reply:'RUT 11.111.111-1'},prompt:'system secreto'}].map(JSON.stringify).join('\n');
context.load(v1);
for(const secret of ['persona@example.com','11.111.111','system secreto'])assert(!elements.tree.textContent.includes(secret));

// Bloqueos esperados y retenciones no cuentan como error técnico (archivo histórico sin «outcome»).
const reviewDemo=fs.readFileSync('reports/review_demo_traces.jsonl','utf8');
context.load(reviewDemo);
assert(elements.metrics.textContent.includes('Trazas con error técnico0.0%'));
assert(elements.metrics.textContent.includes('Bloqueos de seguridad1'));
const blockedTrace=context.parse(reviewDemo).find(r=>r.name==='guard.input'&&!r.ok).trace_id;
elements.trace.value=blockedTrace;context.showTrace();
assert(elements.diagnosis.textContent.includes('Bloqueo de seguridad esperado'));
assert(elements.guards.textContent.includes('guard.input · Bloqueado'));

// Archivo nuevo con decisiones explícitas de guard de entrada y salida.
const guardFile=[
  {schema_version:1,trace_id:'g',span_id:'root',parent_span_id:null,name:'turn',scenario:'x',started_at:'2026-12-07T00:00:00Z',latency_ms:9,tokens_in:null,tokens_out:null,ok:true,error_type:null,error_message:null,status:'evidence_mismatch'},
  {schema_version:1,trace_id:'g',span_id:'gi',parent_span_id:'root',name:'guard.input',scenario:'x',started_at:'2026-12-07T00:00:00Z',latency_ms:1,tokens_in:null,tokens_out:null,ok:true,error_type:null,error_message:null,guard_decision:'allowed',guard_rule:null},
  {schema_version:1,trace_id:'g',span_id:'td',parent_span_id:'root',name:'tool_draft_response',scenario:'x',started_at:'2026-12-07T00:00:00Z',latency_ms:5,tokens_in:null,tokens_out:null,ok:false,error_type:'EvidenceMismatch',error_message:'Las citas no contienen una señal del tema detectado',outcome:'retained',error_origin:'propagated',origin_span_id:'go'},
  {schema_version:1,trace_id:'g',span_id:'go',parent_span_id:'td',name:'guard.output',scenario:'x',started_at:'2026-12-07T00:00:00Z',latency_ms:1,tokens_in:null,tokens_out:null,ok:false,error_type:'EvidenceMismatch',error_message:'Las citas no contienen una señal del tema detectado',outcome:'retained',error_origin:'original',origin_span_id:'go',guard_decision:'retained',guard_rule:'coherencia_tematica'},
].map(JSON.stringify).join('\n');
context.load(guardFile);
assert(elements.guards.textContent.includes('guard.input · Permitido'));
assert(elements.guards.textContent.includes('guard.output · Retenido · regla coherencia_tematica'));
assert(elements.diagnosis.textContent.includes('Error original: go · guard.output'));
assert(elements.diagnosis.textContent.includes('Retención controlada'));
assert(elements.metrics.textContent.includes('Retenciones de salida1'));
assert(elements.metrics.textContent.includes('Trazas con error técnico0.0%'));
console.log('ET · mensajes saneados, origen/propagación y decisiones de guard: OK');

// ET · input/output: ocultos por defecto; con la casilla se muestran saneados y acotados.
const content=[
  {ts:'2026-12-07T00:00:00Z',trace_id:'c',span_id:'s1',parent_span_id:null,kind:'turn',name:'ConversationAgent.run',status:'ok',duration_ms:40,
   input:{ticket:'Soy Ana María Pérez, vivo en Av. Siempre Viva 742, mi RUT 12.345.678-9, correo ana@example.com y fono +56 9 8765 4321. No conecta la VPN.'},
   output:{status:'draft',suggested_reply:'Hola Ana, registre el mensaje de error de la VPN. Su clave es Hola123'}},
].map(JSON.stringify).join('\n');
context.load(content);
assert(!elements.tree.textContent.includes('No conecta la VPN'), 'input oculto por defecto');
elements['show-content'].checked=true;context.showTrace();
const visible=elements.tree.textContent;
assert(visible.includes('No conecta la VPN') && visible.includes('mensaje de error de la VPN'), 'contenido técnico visible');
for(const secret of ['Ana María','Pérez','Siempre Viva','742','12.345.678','ana@example.com','8765 4321','Hola123'])
  assert(!visible.includes(secret), 'dato personal visible en input/output: '+secret);
assert(visible.includes('[NOMBRE]') && visible.includes('[DIRECCION]') && visible.includes('Contenido saneado por patrones'));
elements['show-content'].checked=false;
// Un bloqueo no reduce el p95 de los turnos que sí se procesaron.
context.load(reviewDemo);
assert(elements.metrics.textContent.includes('p95 ms sin bloqueos'));
console.log('ET · input/output saneados bajo demanda y p95 sin bloqueos: OK');

// ET · L2: la decisión de aclaración se muestra como decisión de guard, sin contar como error.
const clarityFile=[
  {schema_version:1,trace_id:'cl',span_id:'root',parent_span_id:null,name:'turn',scenario:'x',started_at:'2026-12-08T00:00:00Z',latency_ms:3,tokens_in:null,tokens_out:null,ok:true,error_type:null,error_message:null,status:'insufficient_context'},
  {schema_version:1,trace_id:'cl',span_id:'gi',parent_span_id:'root',name:'guard.input',scenario:'x',started_at:'2026-12-08T00:00:00Z',latency_ms:1,tokens_in:null,tokens_out:null,ok:true,error_type:null,error_message:null,guard_decision:'allowed',guard_rule:null},
  {schema_version:1,trace_id:'cl',span_id:'gc',parent_span_id:'root',name:'guard.clarity',scenario:'x',started_at:'2026-12-08T00:00:00Z',latency_ms:1,tokens_in:null,tokens_out:null,ok:true,error_type:null,error_message:null,guard_decision:'clarify',guard_rule:'servicio_sin_situacion',clarity_topics:['vpn']},
].map(JSON.stringify).join('\n');
context.load(clarityFile);
assert(elements.guards.textContent.includes('guard.clarity · Aclaración solicitada · regla servicio_sin_situacion'));
assert(elements.metrics.textContent.includes('Trazas con error técnico0.0%'));
assert(elements.tree.textContent.includes('"clarity_topics"'));
console.log('ET · L2: decisión de aclaración visible en el dashboard: OK');

// Defensa · archivos JSON/JSONL de estructura desconocida (sintéticos, sin datos reales).
const txt=id=>elements[id].textContent;
// 1. Arreglo JSON con el formato del docente.
context.load(JSON.stringify(teacher.split('\n').map(l=>JSON.parse(l))),{name:'docente.json',size:900});
assert(txt('file-status').includes('1 turnos y 2 spans'));
assert(txt('file-details').includes('JSON (arreglo)') && txt('file-details').includes('docente.json'));
assert(txt('errors').includes('ReadTimeout') && txt('errors').includes('inferido por jerarquía'));
assert(!txt('errors').includes('usuario@example.com'), 'mensaje saneado en la tabla de errores');
assert(txt('trace-summary').includes('Dónde falló') && txt('trace-summary').includes('se agotó el tiempo de espera'));
assert(txt('trace-summary').includes('Qué NO se puede determinar'));
assert(txt('timeline').includes('no trae horas de inicio distintas'));
// 2. Objeto con lista «spans», nombres alternativos, registros malos, estado y unidad ambiguos.
const generic={spans:[
  {traceId:'g1',spanId:'r',parentSpanId:null,operation:'agent.run',start_time:'2026-12-08T10:00:00Z',end_time:'2026-12-08T10:00:02Z',status:'success'},
  {traceId:'g1',spanId:'a',parentSpanId:'r',operation:'retriever.search',start_time:'2026-12-08T10:00:00.100Z',duration_s:0.5,status:'success',prompt_tokens:0,completion_tokens:0},
  {traceId:'g1',spanId:'b',parentSpanId:'r',operation:'llm.generate',start_time:'2026-12-08T10:00:00.700Z',duration_ms:900,status:'failed',
   exception:{type:'ConnectError',message:'sin conexión; avisar a ana@example.com'}},
  {traceId:'g1',spanId:'c',parentSpanId:'r',operation:'tool.sla',start_time:'2026-12-08T10:00:01.700Z',duration_ms:20,status:'error',error_type:'KeyError',error_message:'falta priority'},
  {traceId:'g2',spanId:'r',parentSpanId:null,operation:'agent.run',start_time:'2026-12-08T10:01:00Z',duration:5,status:'pending'},
  {traceId:'g3',spanId:'x',parentSpanId:'no-existe',operation:'tool.search',start_time:'2026-12-08T10:02:00Z',duration_ms:10,status:'ok'},
  {operation:'sin identificadores'},
  'texto suelto',
]};
context.load(JSON.stringify(generic),{name:'desconocido.json',size:2000});
assert(txt('file-details').includes('objeto con lista «spans»'));
assert(txt('partial').includes('Análisis parcial: se omitieron 2 de 8 registros') && txt('partial').includes('solo sobre los 6 registros válidos'));
assert(txt('partial').includes('traza(s) incompleta(s)') && txt('partial').includes('estado desconocido') && txt('partial').includes('no se supone'));
assert(txt('file-details').includes('traceId → trace_id') && txt('file-details').includes('duration → sin unidad declarada'));
assert(txt('metrics').includes('Turnos2'), 'g3 es incompleta: no cuenta como consulta');
assert(txt('metrics').includes('Trazas incompletas1') && txt('metrics').includes('Spans con estado desconocido1'));
assert(txt('metrics').includes('Consultas sin incidencias0 de 2'), 'un estado desconocido no es éxito');
assert(txt('metrics').includes('Tokens conocidos0 / 0'), '0 medido se muestra como 0');
assert(txt('metrics').includes('Promedio ms2000.0'), 'latencia desde inicio y fin; la duración ambigua se excluye');
assert(txt('basis').includes('análisis parcial'));
assert(!txt('errors').includes('ana@example.com') && txt('errors').includes('[EMAIL]'));
const firstTrace=elements.trace.value;assert.equal(firstTrace,'g1');
assert((txt('trace-summary').match(/Dónde falló/g)||[]).length===2, 'dos errores independientes, ambos visibles');
assert(txt('trace-summary').includes('Recuperación RAG') && txt('trace-summary').includes('Generación') && txt('trace-summary').includes('Herramienta'));
assert(txt('timeline').includes('Barras ubicadas por started_at'));
// 3. Filtros y búsqueda.
elements['f-status'].value='incomplete';context.fillTraces();assert(txt('trace-count').startsWith('1 traza'));
assert.equal(elements.trace.value,'g3');assert(txt('trace-summary').includes('INCOMPLETA'));
elements['f-status'].value='';elements['trace-search'].value='g2';context.fillTraces();assert.equal(elements.trace.value,'g2');
assert(txt('tree').includes('estado desconocido') && txt('tree').includes('duración desconocida'));
elements['trace-search'].value='';elements['f-errors'].checked=true;context.fillTraces();assert(txt('trace-count').startsWith('1 traza'));
elements['f-errors'].checked=false;elements['f-min'].value='1000';context.fillTraces();assert(txt('trace-count').startsWith('1 traza'));
elements['f-min'].value='';
// 4. Sin tokens registrados: N/D, no 0. Origen confirmado por el registro.
context.load(guardFile);assert(txt('metrics').includes('Tokens conocidosN/D'));
assert(txt('errors').includes('confirmado por el registro')||txt('errors').includes('inferido'));
// 5. Archivo sin registros válidos: error comprensible y vista limpia.
context.load('[{"a":1},{"b":2}]');assert(txt('error').includes('Ningún registro válido') && txt('metrics')==='' && txt('partial')==='');
context.load('{"meta":"sin lista"}');assert(txt('error').includes('no contiene una lista de registros'));
// 6. Texto ET actualizado en el panel y en la interfaz principal.
const html=fs.readFileSync('web/ep3.html','utf8'),app=fs.readFileSync('web/app.js','utf8');
assert(html.includes('ET · Mejoras implementadas') && !/no implementada/i.test(html.replace('Trabajo futuro (no implementado)','')) && !app.includes("'ET · Propuesta'"));
console.log('Defensa · JSON/JSONL desconocidos, análisis parcial, errores, filtros y recorrido: OK');
