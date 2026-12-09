// EP3: importar registros como datos, nunca como HTML ni código ejecutable.
const $=id=>document.getElementById(id);
let rows=[];
const node=(tag,text)=>{const e=document.createElement(tag);e.textContent=text;return e;};

// ET: redacción por patrones equivalente a catia/privacy.py. Se aplica a los textos libres
// importados (mensajes de error y revisiones). Es parcial: no reconoce nombres sin etiqueta.
function redact(value){
 if(typeof value!=='string')return value;
 let t=value;
 t=t.replace(/[\w.+-]+@[\w.-]+\.[a-zA-Z]{2,}/g,'[EMAIL]');
 t=t.replace(/\b(password|contraseña|clave|token|api[_-]?key|authorization)(?:\s*[:=]\s*|\s+es\s+)(?:Bearer\s+[^\s;,]+|"[^"\r\n]*"|'[^'\r\n]*'|[^\s;,]+)/gi,'$1=[SECRETO]');
 t=t.replace(/\bBearer\s+\S+/gi,'Bearer [SECRETO]');
 t=t.replace(/\b(?:sk-|ghp_)[A-Za-z0-9_-]{15,}/g,'[SECRETO]');
 t=t.replace(/\b(teléfono|telefono|fono|celular|phone)(?:\s*[:=]\s*|\s+(?:es\s+)?)\+?\d[\d ()-]{6,}\d/gi,'$1=[TELEFONO]');
 t=t.replace(/(?<!\w)\+56[ ()-]*[2-9](?:[ ()-]*\d){8}(?!\d)/g,'[TELEFONO]');
 t=t.replace(/(?<![\w-])\d{1,2}[. \t]?\d{3}[. \t]?\d{3}[ \t]*[-–—]?[ \t]*[\dkK](?![\w-])/g,'[RUT]');
 t=t.replace(/\b(nombre|dirección|direccion)\s*[:=]\s*[^\r\n;,.]+/gi,(m,label)=>label+'='+(/^nombre$/i.test(label)?'[NOMBRE]':'[DIRECCION]'));
 // ET: frases naturales sin etiqueta («soy Ana Pérez», «vivo en…», «Av. Siempre Viva 742»).
 t=t.replace(/\b([Ss]oy|[Mm]e llamo|[Mm]i nombre es)\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+(?:\s+(?:(?:de(?:\s+la|\s+los)?|del|y)\s+)?[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+){0,3}/g,'$1 [NOMBRE]');
 t=t.replace(/\b(?:av\.?|avenida|calle|pasaje|psje\.?)\s+[^\d\r\n]{1,40}?\d{1,5}\b/gi,'[DIRECCION]');
 t=t.replace(/\b(vivo en|mi direcci[oó]n es|mi domicilio es|domiciliad[oa] en)\s+(?!\[DIRECCION\])[^.,;\r\n]+?(?=\s+(?:y|e|pero|porque|que|donde)\s|[.,;\r\n]|$)/gi,'$1 [DIRECCION]');
 return t;
}
// ET: vista previa opcional de input/output. Se serializa, se sanea y se acota; nunca se
// interpreta como HTML. Se muestra solo si el operador lo pide (casilla «show-content»).
function preview(value){
 if(value===undefined||value===null)return undefined;
 let text;try{text=typeof value==='string'?value:JSON.stringify(value);}catch{return '[contenido no serializable]';}
 const clean=redact(text);return clean.length>600?clean.slice(0,600)+' …[recortado]':clean;
}
// ET: proyección explícita. Solo estos campos llegan a la vista; input, output, prompts,
// tickets o respuestas presentes en cualquier formato se descartan al importar.
const KEEP=['schema_version','trace_id','span_id','parent_span_id','name','scenario','started_at','latency_ms',
 'tokens_in','tokens_out','ok','error_type','error_message','process_cpu_ms','count','status','provider','model',
 'category','expected_category','evaluation_case','repetition','quality','quality_method','review_evidence',
 'done_reason','output_budget','source_ids','outcome','error_origin','origin_span_id','guard_decision','guard_rule','source_format','clarity_topics','lexicon_rules','lexicon_topics','lexicon_suppressed',
 'kind','status_known','duration_raw','orphan',
 'input_preview','output_preview'];
const FREE_TEXT=new Set(['error_message','quality_method','review_evidence']);
const DROP=new Set(['input','output','prompt','response','messages','ticket','text','suggested_reply','summary']);
function scrub(v){
 if(typeof v==='string')return redact(v).slice(0,1500);
 if(Array.isArray(v))return v.map(scrub);
 if(v&&typeof v==='object'){const o={};for(const [k,x] of Object.entries(v))if(!DROP.has(k))o[k]=scrub(x);return o;}
 return v;
}
function project(r){
 const o={};for(const k of KEEP)if(r[k]!==undefined)o[k]=FREE_TEXT.has(k)?scrub(r[k]):r[k];
 // ET: input/output originales nunca se conservan; solo su vista previa saneada.
 if(o.input_preview===undefined&&r.input!==undefined)o.input_preview=preview(r.input);
 if(o.output_preview===undefined&&r.output!==undefined)o.output_preview=preview(r.output);
 for(const k of ['input_preview','output_preview'])if(typeof o[k]==='string')o[k]=redact(o[k]).slice(0,620);
 return o;
}

// ET: clase del span fallido. blocked/retained son controles esperados, no fallas técnicas.
// Archivos anteriores sin «outcome» se clasifican por el tipo de excepción conocido.
function classify(r){
 // Defensa: un estado desconocido (ok nulo) no se interpreta como éxito ni como error.
 if(r.ok===null||r.ok===undefined)return 'unknown';
 if(r.ok)return 'ok';
 if(['blocked','retained','error'].includes(r.outcome))return r.outcome;
 if(r.error_type==='UnsafeInstruction')return 'blocked';
 if(r.error_type==='EvidenceMismatch')return 'retained';
 return 'error';
}
const CLASS_LABEL={blocked:'Bloqueo de seguridad esperado (no es falla técnica)',retained:'Retención controlada del borrador',error:'Error técnico',unknown:'Estado desconocido (no se cuenta como éxito ni como error)',ok:'Correcto'};

// ---------------------------------------------------------------------------------------
// Defensa · carga tolerante de JSON y JSONL de estructura desconocida.
// Cada registro se valida por separado: los inválidos se omiten y se informan (análisis
// parcial). Son fatales solo los problemas que hacen ambiguo todo el archivo: tamaño,
// span_id duplicado y que no quede ningún registro válido.
let meta={issues:[],format:'',aliases:[],incomplete:new Set(),total:0,valid:0,file:null};
const MAX_BYTES=10*1024*1024,MAX_RECORDS=20000;
const ARRAY_KEYS=['spans','records','events','data','traces','items','logs','entries','rows'];
const OK_WORDS=new Set(['ok','success','succeeded','successful','completed','complete','done','passed','pass','status_code_ok','true']);
const ERROR_WORDS=new Set(['error','failed','failure','fail','exception','timeout','timed_out','aborted','crash','crashed','status_code_error','false']);
const pick=(o,keys)=>{for(const k of keys){const v=k.includes('.')?k.split('.').reduce((x,p)=>x&&typeof x==='object'?x[p]:undefined,o):o[k];if(v!==undefined&&v!==null&&v!=='')return [k,v];}return [null,undefined];};
// Solo fechas en texto (ISO u otro formato estándar). Un número no declara si son s, ms o ns.
const isoMs=v=>typeof v==='string'?Date.parse(v):NaN;

function readItems(text){
 const body=text.replace(/^﻿/,'').trim();
 if(!body)throw Error('El archivo está vacío.');
 if(body[0]==='['||body[0]==='{'){
  let doc;try{doc=JSON.parse(body);}catch{doc=undefined;}
  if(Array.isArray(doc))return {format:'JSON (arreglo)',items:doc.map((v,i)=>({v,where:'elemento '+(i+1)}))};
  if(doc&&typeof doc==='object'){
   if(['trace_id','span_id','traceId','spanId'].some(k=>k in doc))return {format:'JSON (un registro)',items:[{v:doc,where:'registro 1'}]};
   const key=ARRAY_KEYS.find(k=>Array.isArray(doc[k]))||Object.keys(doc).find(k=>Array.isArray(doc[k])&&doc[k].some(x=>x&&typeof x==='object'));
   if(key)return {format:'JSON (objeto con lista «'+key+'»)',items:doc[key].map((v,i)=>({v,where:key+'['+(i+1)+']'}))};
   throw Error('JSON válido, pero no contiene una lista de registros reconocible (se buscó: '+ARRAY_KEYS.join(', ')+').');
  }
 }
 // JSONL: un objeto JSON por línea. Si el texto completo no era JSON, se intenta así.
 const items=[];text.replace(/^﻿/,'').split(/\r?\n/).forEach((line,i)=>{if(line.trim()){let v;try{v=JSON.parse(line);}catch{v=Symbol.for('invalid');}items.push({v,where:'línea '+(i+1)});}});
 return {format:'JSONL (un registro por línea)',items};
}

// Convierte un registro (CAT-IA v1, formato del docente o estructura genérica) al modelo
// interno. Devuelve {row} o {issue}. Nunca supone unidades ni éxito cuando son ambiguos.
function normalize(r,aliases){
 if(r===Symbol.for('invalid'))return {issue:'JSON inválido'};
 if(!r||typeof r!=='object'||Array.isArray(r))return {issue:'no es un objeto JSON'};
 if(r.schema_version===1){
  if(['trace_id','span_id','name','scenario'].some(k=>typeof r[k]!=='string'))return {issue:'faltan trace_id, span_id, name o scenario'};
  if(typeof r.ok!=='boolean')return {issue:'ok no es booleano'};
  if(!Number.isFinite(r.latency_ms)||r.latency_ms<0)return {issue:'latency_ms ausente o negativa'};
  if(!(r.parent_span_id===null||typeof r.parent_span_id==='string'))return {issue:'parent_span_id mal formado'};
  for(const k of ['tokens_in','tokens_out'])if(r[k]!==null&&r[k]!==undefined&&(!Number.isInteger(r[k])||r[k]<0))return {issue:'tokens inválidos'};
  for(const k of ['error_type','error_message'])if(r[k]!==null&&r[k]!==undefined&&typeof r[k]!=='string')return {issue:'error mal formado'};
  if(typeof r.started_at!=='string'||!Number.isFinite(Date.parse(r.started_at)))return {issue:'started_at ausente o inválido'};
  if(r.quality)for(const k of ['faithfulness','context_precision','answer_relevancy'])if(r.quality[k]!==null&&r.quality[k]!==undefined&&(!Number.isFinite(r.quality[k])||r.quality[k]<0||r.quality[k]>1))return {issue:'calidad fuera de rango 0–1'};
  return {row:project({...r,status_known:true}),format:'CAT-IA v1'};
 }
 // Formato instrumentado del docente (EP3): ts, duration_ms, status ok/error.
 if(r.ts!==undefined&&r.duration_ms!==undefined&&['ok','error'].includes(r.status)){
  if(!Number.isFinite(r.duration_ms)||r.duration_ms<0)return {issue:'duration_ms ausente o negativa'};
  if(!Number.isFinite(Date.parse(r.ts)))return {issue:'ts inválido'};
  for(const k of ['input_tokens','output_tokens'])if(r[k]!=null&&(!Number.isInteger(r[k])||r[k]<0))return {issue:'tokens inválidos'};
  if(typeof r.trace_id!=='string'||typeof r.span_id!=='string')return {issue:'faltan trace_id o span_id'};
  const output=r.output&&typeof r.output==='object'&&!Array.isArray(r.output)?r.output:{};
  const safeError=typeof r.error_type==='string'&&/^[A-Za-z][A-Za-z0-9_.]{0,63}$/.test(r.error_type)?r.error_type:'Error';
  // ET: el mensaje original se conserva saneado y acotado; si falta, se indica.
  const message=typeof r.error_message==='string'&&r.error_message.trim()?r.error_message:(typeof r.error==='string'&&r.error.trim()?r.error:null);
  return {format:'docente (ts, duration_ms, status)',row:project({schema_version:1,trace_id:r.trace_id,span_id:r.span_id,parent_span_id:r.parent_span_id??null,
     name:typeof r.name==='string'?r.name:'(sin nombre)',scenario:'Sin escenario etiquetado',started_at:r.ts,latency_ms:r.duration_ms,
     tokens_in:r.input_tokens??null,tokens_out:r.output_tokens??null,ok:r.status==='ok',status_known:true,
     error_type:r.status==='error'?safeError:null,
     error_message:r.status==='error'?(message?redact(message).slice(0,500):'El archivo no incluye mensaje de error.'):null,
     status:r.parent_span_id==null&&typeof output.status==='string'?output.status:r.status,
     category:r.parent_span_id==null&&typeof output.category==='string'?output.category:undefined,
     count:Number.isInteger(output.count)&&output.count>=0?output.count:undefined,
     source_ids:Array.isArray(output.source_ids)?output.source_ids.filter(id=>typeof id==='string'&&/^[A-Z0-9_:-]{1,100}$/.test(id)):undefined,
     model:typeof r.model==='string'?r.model:undefined,kind:typeof r.kind==='string'?r.kind:undefined,source_format:'docente',
     input_preview:preview(r.input),output_preview:preview(r.output)})};
 }
 // Estructura genérica: nombres alternativos conocidos; se registra cada correspondencia.
 const use=(label,keys)=>{const [k,v]=pick(r,keys);if(k&&k!==keys[0])aliases.add(k+' → '+label);return v;};
 const trace=use('trace_id',['trace_id','traceId','traceID','trace','context.trace_id']);
 const span=use('span_id',['span_id','spanId','spanID','id','span','context.span_id']);
 if(trace===undefined||span===undefined)return {issue:'falta trace_id o span_id (o un equivalente reconocible)'};
 const parentRaw=use('parent_span_id',['parent_span_id','parentSpanId','parent_id','parentId','parent']);
 const name=use('name',['name','span_name','operation','operation_name','step','tool','event']);
 const start=use('started_at',['started_at','start_time','startTime','timestamp','ts','time','start']);
 const end=use('fin',['ended_at','end_time','endTime','end']);
 // Duración: solo campos con unidad explícita o calculada desde inicio y fin.
 let latency=null,durationRaw;
 const ms=use('latency_ms',['latency_ms','duration_ms','elapsed_ms','time_ms','durationMs']);
 const sec=use('latency_ms (s × 1000)',['duration_s','latency_s','elapsed_s','duration_seconds','seconds']);
 const ns=use('latency_ms (ns ÷ 10⁶)',['duration_ns','durationNs','duration_nanos']);
 if(Number.isFinite(ms)&&ms>=0)latency=ms;
 else if(Number.isFinite(sec)&&sec>=0)latency=sec*1000;
 else if(Number.isFinite(ns)&&ns>=0)latency=ns/1e6;
 else if(start!==undefined&&end!==undefined&&Number.isFinite(isoMs(start))&&Number.isFinite(isoMs(end))&&isoMs(end)>=isoMs(start)){latency=isoMs(end)-isoMs(start);aliases.add('fin − inicio → latency_ms');}
 else{const [k,v]=pick(r,['duration','latency','elapsed','time_taken']);if(k){durationRaw=k+'='+String(v).slice(0,40);aliases.add(k+' → sin unidad declarada (no se usa)');}}
 // Estado: solo palabras conocidas; cualquier otra queda como desconocido.
 const [statusKey,statusVal]=pick(r,['ok','status','status.code','state','outcome','result','success']);
 let ok=null;
 const word=String(typeof statusVal==='object'?statusVal?.code:statusVal).toLowerCase();
 if(typeof statusVal==='boolean')ok=statusVal;else if(OK_WORDS.has(word))ok=true;else if(ERROR_WORDS.has(word))ok=false;
 const errType=use('error_type',['error_type','errorType','exception_type','error.type','exception.type']);
 const errMsg=use('error_message',['error_message','errorMessage','error.message','exception.message','error']);
 if(ok===null&&(errType!==undefined||(errMsg!==undefined&&typeof errMsg!=='object')))ok=false;
 if(statusKey&&statusKey!=='ok')aliases.add(statusKey+' → ok'+(ok===null?' (valor «'+word.slice(0,30)+'» desconocido)':''));
 const tin=use('tokens_in',['tokens_in','input_tokens','prompt_tokens','usage.input_tokens','usage.prompt_tokens']);
 const tout=use('tokens_out',['tokens_out','output_tokens','completion_tokens','usage.output_tokens','usage.completion_tokens']);
 const tok=v=>Number.isInteger(v)&&v>=0?v:null;
 const startIso=start!==undefined&&Number.isFinite(isoMs(start))?new Date(isoMs(start)).toISOString():null;
 const msg=typeof errMsg==='string'?errMsg:(errMsg&&typeof errMsg==='object'&&typeof errMsg.message==='string'?errMsg.message:null);
 return {format:'genérico (campos reconocidos por nombre)',row:project({schema_version:1,trace_id:String(trace),span_id:String(span),
  parent_span_id:parentRaw===undefined||parentRaw===null||parentRaw===''?null:String(parentRaw),
  name:typeof name==='string'?name:'(sin nombre)',scenario:typeof r.scenario==='string'?r.scenario:'Sin escenario etiquetado',
  started_at:startIso,latency_ms:latency,duration_raw:durationRaw,tokens_in:tok(tin),tokens_out:tok(tout),ok,status_known:ok!==null,
  error_type:ok===false?(typeof errType==='string'&&/^[A-Za-z][A-Za-z0-9_.]{0,63}$/.test(errType)?errType:'Error'):null,
  error_message:ok===false?(msg?redact(msg).slice(0,500):'El archivo no incluye mensaje de error.'):null,
  status:typeof statusVal==='string'?statusVal.slice(0,60):undefined,kind:typeof r.kind==='string'?r.kind:(typeof r.span_kind==='string'?r.span_kind:undefined),
  model:typeof r.model==='string'?r.model:undefined,category:typeof r.category==='string'?r.category:undefined,
  input_preview:preview(r.input),output_preview:preview(r.output)})};
}

function parse(text){
 if(text.length>MAX_BYTES)throw Error('Máximo 10 MB.');
 const {format,items}=readItems(text);
 if(items.length>MAX_RECORDS)throw Error('Máximo 20000 registros.');
 const issues=[],aliases=new Set(),formats=new Set(),seen=new Set(),parsed=[];
 for(const {v,where} of items){
  const res=normalize(v,aliases);
  if(res.issue){issues.push(where+': '+res.issue);continue;}
  const key=res.row.trace_id+'/'+res.row.span_id;
  // Dos registros con el mismo span_id hacen ambigua toda la traza: se rechaza el archivo.
  if(seen.has(key))throw Error('span_id duplicado en su traza ('+where+'): el archivo es ambiguo.');
  seen.add(key);formats.add(res.format);parsed.push(res.row);
 }
 // Jerarquía: padre ausente → traza incompleta; ciclo o profundidad excesiva → traza omitida.
 const map=new Map(parsed.map(r=>[r.trace_id+'/'+r.span_id,r]));
 const incomplete=new Set(),dropped=new Set(),roots=new Map();
 for(const r of parsed){
  if(r.parent_span_id===null){roots.set(r.trace_id,(roots.get(r.trace_id)||0)+1);continue;}
  let p=r;const chain=new Set();
  while(p&&p.parent_span_id!==null){
   if(chain.has(p.span_id)){dropped.add(r.trace_id);break;}
   chain.add(p.span_id);
   if(chain.size>=100){dropped.add(r.trace_id);break;}
   const parent=map.get(p.trace_id+'/'+p.parent_span_id);
   if(!parent){p.orphan=true;incomplete.add(r.trace_id);break;}
   p=parent;
  }
 }
 for(const t of new Set(parsed.map(r=>r.trace_id)))if(!roots.has(t))incomplete.add(t);
 for(const [t,n] of roots)if(n>1){dropped.add(t);}
 for(const t of dropped){issues.push('traza '+t.slice(0,12)+': ciclo, más de 100 niveles o varias raíces; se omite completa');incomplete.delete(t);}
 const kept=parsed.filter(r=>!dropped.has(r.trace_id));
 if(!kept.length)throw Error(issues.length?'Ningún registro válido. Primer problema: '+issues[0]+'.':'El archivo no contiene registros.');
 inferOrigins(kept);
 meta={issues,format:format+' · '+[...formats].join(' + '),aliases:[...aliases],incomplete,total:items.length,valid:kept.length,file:meta.file};
 return kept;
}
// ET: archivos sin error_origin (EP3 o docente): un span fallido es «propagado» si algún
// descendiente falló con el mismo tipo de error; si no, es el origen. Se marca como inferido.
function inferOrigins(list){
 const kids=new Map();
 for(const r of list){const k=r.trace_id+'/'+r.parent_span_id;kids.set(k,[...(kids.get(k)||[]),r]);}
 const failedBelow=(r,type)=>(kids.get(r.trace_id+'/'+r.span_id)||[]).some(c=>(c.ok===false&&c.error_type===type)||failedBelow(c,type));
 for(const r of list){
  if(r.ok!==false||['original','propagated'].includes(r.error_origin))continue;
  r.error_origin=failedBelow(r,r.error_type)?'propagated':'original';r.origin_inferred=true;
 }
}

const GUARD_LABEL={allowed:'Permitido',accepted:'Aceptado',blocked:'Bloqueado',retained:'Retenido',clarify:'Aclaración solicitada',clear:'Consulta accionable',lexicon:'Léxico aplicado',lexicon_none:'Sin reglas léxicas'};
const IDS=['metrics','chart','trace','diagnosis','guards','tree','errors','timeline','trace-summary','partial','file-details','basis','trace-count'];
function clearResults(){rows=[];$('scenario').replaceChildren(new Option('Todos',''));for(const id of IDS)$(id).replaceChildren();$('file-status').textContent='';}
function load(text,file){
 try{
  meta.file=file||null;const next=parse(text);rows=next;$('error').textContent='';
  $('scenario').replaceChildren(new Option('Todos',''),...[...new Set(rows.map(r=>r.scenario))].map(s=>new Option(s,s)));
  $('f-name').replaceChildren(new Option('Todos',''),...[...new Set(rows.map(r=>r.name))].sort().map(s=>new Option(s,s)));
  const traces=new Set(rows.map(r=>r.trace_id));
  $('file-status').textContent='Archivo cargado: '+rows.filter(r=>r.parent_span_id===null).length+' turnos y '+rows.length+' spans. '+
   (rows.some(r=>r.source_format==='docente')?'Formato del docente; sin etiquetas de calidad ni categoría esperada.':'Formato '+meta.format.split(' · ').pop()+'.');
  const facts=[['Archivo',file?.name?file.name+' ('+(file.size/1024).toFixed(1)+' KB)':'evidencia incluida o texto'],['Estructura',meta.format],
   ['Registros leídos',meta.total],['Registros válidos',meta.valid],['Omitidos',meta.issues.length],['Trazas',traces.size],
   ['Trazas incompletas',meta.incomplete.size],['Spans',rows.length]];
  if(meta.aliases.length)facts.push(['Campos interpretados',meta.aliases.join(' · ')]);
  $('file-details').replaceChildren(...facts.map(([k,v])=>{const s=node('span',k+': ');s.className='fact';s.append(node('b',String(v)));return s;}));
  const warn=[];
  if(meta.issues.length){const d=node('div','⚠ Análisis parcial: se omitieron '+meta.issues.length+' de '+meta.total+' registros. Todas las métricas se calculan solo sobre los '+meta.valid+' registros válidos.');d.className='warning';
   const det=document.createElement('details');det.append(node('summary','Ver registros omitidos y motivo'),node('pre',meta.issues.slice(0,200).join('\n')+(meta.issues.length>200?'\n…':'')));d.append(det);warn.push(d);}
  if(meta.incomplete.size){const d=node('div','⚠ '+meta.incomplete.size+' traza(s) incompleta(s): falta su raíz o el padre de algún span. Se muestran en el análisis de trazas, pero no cuentan como consultas completas.');d.className='warning';warn.push(d);}
  const unknown=rows.filter(r=>r.ok===null||r.ok===undefined).length;
  if(unknown){const d=node('div','⚠ '+unknown+' span(s) con estado desconocido: no se cuentan como éxito ni como error.');d.className='warning';warn.push(d);}
  const noLat=rows.filter(r=>!Number.isFinite(r.latency_ms)).length;
  if(noLat){const d=node('div','⚠ '+noLat+' span(s) sin duración con unidad conocida: se excluyen de las latencias'+(rows.some(r=>r.duration_raw)?' (el campo «duration» u otro similar no declara si son ms o s, y no se supone).':'.'));d.className='warning';warn.push(d);}
  $('partial').replaceChildren(...warn);
  render();
 }catch(e){clearResults();$('error').textContent=e.message;}
}
$('file').onchange=async e=>{const f=e.target.files[0];if(!f)return;if(f.size>MAX_BYTES){clearResults();$('error').textContent='Máximo 10 MB';return;}load(await f.text(),{name:f.name,size:f.size});};
$('sample').onclick=async()=>{try{const r=await fetch('/api/ep3/sample');if(!r.ok)throw Error('Aún no se generó la evidencia.');load(await r.text(),{name:'ep3_traces.jsonl (incluida)',size:0});}catch(e){clearResults();$('error').textContent=e.message;}};
function quantile(a,q){if(!a.length)return null;const s=[...a].sort((a,b)=>a-b),p=(s.length-1)*q,i=Math.floor(p);return s[i]+(s[Math.ceil(p)]-s[i])*(p-i);}
const secs=ms=>Number.isFinite(ms)?(ms/1000).toFixed(2).replace('.',',')+' s':'';
const msText=ms=>Number.isFinite(ms)?ms.toFixed(1)+' ms ('+secs(ms)+')':'duración desconocida';

// Ayuda de cada indicador: fórmula, significado y una línea visible en lenguaje sencillo.
const HELP={
 'Turnos':['Raíces de traza (spans sin padre).','Cuántas consultas completas registra el archivo.'],
 'Promedio ms':['Suma de latencias de las raíces ÷ número de raíces con duración conocida.','Tiempo medio por consulta; un caso muy lento lo eleva.'],
 'Mediana ms':['Valor central de las latencias de las raíces.','La mitad de las consultas tardó esto o menos.'],
 'p95 ms':['Percentil 95 interpolado de las latencias de las raíces.','El 95 % de las consultas tardó esto o menos. Con pocas trazas lo deciden los casos más lentos; no es una garantía.'],
 'p95 ms sin bloqueos':['p95 calculado sin las consultas bloqueadas por seguridad.','Un bloqueo termina en milisegundos y haría parecer más rápido el sistema.'],
 'Trazas con error técnico':['Consultas con al menos un span de error técnico ÷ consultas.','Excluye bloqueos y retenciones (controles esperados) y estados desconocidos. Una raíz puede figurar ok=true si el agente controló el error de un paso hijo.'],
 'Bloqueos de seguridad':['Consultas detenidas por el guard de entrada (UnsafeInstruction o status security_blocked).','Prevención intencional, no una falla.'],
 'Retenciones de salida':['Consultas cuyo borrador retuvo la validación de salida (EvidenceMismatch).','El sistema prefirió no entregar una respuesta sin respaldo.'],
 'Consultas sin incidencias':['Raíces sin error técnico, bloqueo, retención ni estado desconocido.','Terminaron sin problemas registrados. No prueba que la respuesta sea correcta.'],
 'Estado final de las consultas':['Conteo del campo status de cada raíz, tal como viene en el archivo.','Resultado declarado por el sistema (por ejemplo draft o provider_error).'],
 'Tokens conocidos':['Suma de tokens de entrada / salida en los spans que los registran.','Uso del modelo. null significa «no medido» y no se suma como 0.'],
 'Spans con tokens':['Spans con tokens de entrada registrados ÷ spans totales.','Cobertura: cuánto del archivo informa tokens.'],
 'Exactitud categoría':['Raíces con category igual a expected_category ÷ raíces etiquetadas.','Solo existe si el archivo trae la categoría esperada.'],
 'Consistencia de estado':['Grupos de repeticiones del mismo caso con igual status ÷ grupos.','Si repetir la misma consulta da el mismo resultado.'],
 'Fidelidad':['Promedio de quality.faithfulness (0–1).','Proporción de afirmaciones respaldadas por la evidencia, según una revisión registrada. Las citas por sí solas no la prueban.'],
 'Precisión de contexto':['Promedio de quality.context_precision (0–1).','Proporción de fragmentos recuperados que eran pertinentes, según revisión.'],
 'Relevancia de respuesta':['Promedio de quality.answer_relevancy (0–1).','Cuánto atiende la respuesta a la pregunta, según revisión.'],
 'CPU Python mediana ms':['Mediana del tiempo de CPU del proceso Python por raíz.','No incluye el trabajo del servidor del modelo.'],
 'Trazas incompletas':['Trazas sin raíz o con algún padre ausente en el archivo.','Archivo parcial o recortado: no se tratan como consultas completas.'],
 'Spans con estado desconocido':['Spans cuyo estado no es ok/error ni un sinónimo reconocido.','No se cuentan como éxito ni como error.'],
};
const GROUPS=[['Volumen y resultado',['Turnos','Consultas sin incidencias','Trazas con error técnico','Bloqueos de seguridad','Retenciones de salida','Estado final de las consultas','Trazas incompletas','Spans con estado desconocido']],
 ['Latencia',['Promedio ms','Mediana ms','p95 ms','p95 ms sin bloqueos','CPU Python mediana ms']],
 ['Tokens',['Tokens conocidos','Spans con tokens']],
 ['Calidad (requiere etiquetas o revisión)',['Exactitud categoría','Consistencia de estado','Fidelidad','Precisión de contexto','Relevancia de respuesta']]];
const TONE={'Trazas con error técnico':v=>v!=='0.0%'&&v!=='N/D'?'bad':'good','Bloqueos de seguridad':v=>v>0?'block':'','Retenciones de salida':v=>v>0?'warn':'',
 'Trazas incompletas':v=>v>0?'warn':'','Spans con estado desconocido':v=>v>0?'warn':'','Consultas sin incidencias':()=>'good'};

function render(){
 const filtered=rows.filter(r=>!$('scenario').value||r.scenario===$('scenario').value);
 const roots=filtered.filter(r=>r.parent_span_id===null),lat=roots.map(r=>r.latency_ms).filter(Number.isFinite);
 // ET: la tasa de error técnico excluye bloqueos y retenciones controladas; se cuentan aparte.
 const withClass=c=>new Set(filtered.filter(r=>classify(r)===c).map(r=>r.trace_id));
 const technical=withClass('error'),blocked=withClass('blocked'),retained=withClass('retained'),unknownT=withClass('unknown');
 for(const r of roots)if(r.status==='security_blocked')blocked.add(r.trace_id);
 const known=filtered.filter(r=>r.tokens_in!==null&&r.tokens_in!==undefined),tokens=known.reduce((n,r)=>n+r.tokens_in,0);
 const out=filtered.filter(r=>r.tokens_out!==null&&r.tokens_out!==undefined).reduce((n,r)=>n+r.tokens_out,0);
 const share=set=>roots.length?(100*roots.filter(r=>set.has(r.trace_id)).length/roots.length).toFixed(1)+'%':'N/D';
 const blockedRoots=roots.filter(r=>blocked.has(r.trace_id));
 const cards=[['Turnos',roots.length],['Mediana ms',quantile(lat,.5)?.toFixed(1)??'N/D'],['p95 ms',quantile(lat,.95)?.toFixed(1)??'N/D'],
  // ET: un bloqueo termina en milisegundos y reduce artificialmente la latencia típica.
  ['p95 ms sin bloqueos',quantile(roots.filter(r=>!blocked.has(r.trace_id)).map(r=>r.latency_ms).filter(Number.isFinite),.95)?.toFixed(1)??'N/D'],
  ['Trazas con error técnico',share(technical)],
  ['Bloqueos de seguridad',blockedRoots.length],
  ['Retenciones de salida',roots.filter(r=>retained.has(r.trace_id)).length],
  ['Tokens conocidos',known.length?tokens+' / '+out:'N/D'],['Spans con tokens',known.length+'/'+filtered.length]];
 const tagged=roots.filter(r=>typeof r.expected_category==='string'&&typeof r.category==='string');
 cards.push(['Exactitud categoría',tagged.length?(100*tagged.filter(r=>r.category===r.expected_category).length/tagged.length).toFixed(1)+'% · n='+tagged.length:'N/D']);
 const groups=new Map();for(const r of roots){if(r.evaluation_case){const key=(r.provider||'')+'/'+r.evaluation_case;groups.set(key,[...(groups.get(key)||[]),r]);}}
 const repeated=[...groups.values()].filter(g=>g.length>=2);
 cards.push(['Consistencia de estado',repeated.length?(100*repeated.filter(g=>g.every(r=>r.status===g[0].status)).length/repeated.length).toFixed(1)+'% · grupos='+repeated.length:'N/D']);
 for(const [k,label] of [['faithfulness','Fidelidad'],['context_precision','Precisión de contexto'],['answer_relevancy','Relevancia de respuesta']]){
  const scored=roots.filter(r=>Number.isFinite(r.quality?.[k]));
  cards.push([label,scored.length?(100*scored.reduce((n,r)=>n+r.quality[k],0)/scored.length).toFixed(1)+'% · n='+scored.length:'Sin evaluación']);
 }
 const cpus=roots.filter(r=>Number.isFinite(r.process_cpu_ms));
 cards.push(['CPU Python mediana ms',quantile(cpus.map(r=>r.process_cpu_ms),.5)?.toFixed(1)??'N/D']);
 // Defensa: indicadores descriptivos adicionales; no reemplazan ni alteran los anteriores.
 cards.push(['Promedio ms',lat.length?(lat.reduce((a,b)=>a+b,0)/lat.length).toFixed(1):'N/D']);
 cards.push(['Consultas sin incidencias',roots.filter(r=>![technical,blocked,retained,unknownT].some(s=>s.has(r.trace_id))).length+' de '+roots.length]);
 const statuses=new Map();for(const r of roots){const s=r.status??'(sin status)';statuses.set(s,(statuses.get(s)||0)+1);}
 cards.push(['Estado final de las consultas',statuses.size?[...statuses].map(([s,n])=>s+': '+n).join(' · '):'N/D']);
 const traceIds=new Set(filtered.map(r=>r.trace_id));
 cards.push(['Trazas incompletas',[...meta.incomplete].filter(t=>traceIds.has(t)).length]);
 cards.push(['Spans con estado desconocido',filtered.filter(r=>r.ok===null||r.ok===undefined).length]);
 const byLabel=new Map(cards);
 $('basis').textContent='Calculado sobre '+filtered.length+' spans y '+roots.length+' consultas completas'+($('scenario').value?' del escenario «'+$('scenario').value+'»':'')+
  (meta.issues.length?' (análisis parcial: '+meta.issues.length+' registros omitidos)':'')+'. N/D o «Sin evaluación» = el archivo no trae el dato; 0 = medido como cero.';
 $('metrics').replaceChildren(...GROUPS.map(([title,labels])=>{
  const g=document.createElement('div');g.className='group';g.append(node('h3',title));
  const grid=document.createElement('div');grid.className='cards';
  grid.append(...labels.map(k=>{const v=byLabel.get(k);const d=node('div',k);d.className='metric '+(TONE[k]?TONE[k](v):'');
   d.append(node('strong',String(v)));
   if(/ ms$/.test(k)&&Number.isFinite(Number(v)))d.append(node('small','= '+secs(Number(v))));
   const [formula,meaning]=HELP[k]||['',''];d.append(node('p',meaning));
   const det=document.createElement('details');det.append(node('summary','Fórmula'),node('p',formula));d.append(det);return d;}));
  g.append(grid);return g;}));
 const maxLat=Math.max(1,...lat);
 $('chart').replaceChildren(...roots.map(r=>{const d=node('div',r.trace_id.slice(0,8)+' · '+r.scenario+' · '+msText(r.latency_ms));d.className='chart-row';const b=document.createElement('div');b.className='bar '+classify(r)+(technical.has(r.trace_id)?' error':'');b.style.width=(Number.isFinite(r.latency_ms)?100*r.latency_ms/maxLat:0)+'%';d.append(b);return d;}));
 renderErrors(filtered);
 fillTraces();
}

// Tabla de todos los spans fallidos (orígenes, propagaciones, bloqueos y retenciones).
function renderErrors(filtered){
 const bad=filtered.filter(r=>r.ok===false);
 if(!bad.length){$('errors').replaceChildren(node('p','No hay spans con ok=false en '+(filtered.length?'este conjunto':'el archivo')+'. Un paso con count=0 y ok=true es una búsqueda sin resultados, no un error.'));return;}
 const order={error:0,blocked:1,retained:2};
 bad.sort((a,b)=>(order[classify(a)]-order[classify(b)])||((a.error_origin==='propagated')-(b.error_origin==='propagated')));
 const head=['Clase','Origen','Traza','Paso (span)','Tipo de error','Mensaje (saneado)','Duración',''];
 const table=document.createElement('table');
 const tr=document.createElement('tr');tr.append(...head.map(h=>node('th',h)));table.append(tr);
 for(const r of bad){
  const row=document.createElement('tr');row.className=classify(r);
  const origin=r.error_origin==='propagated'?'Propagado':'Origen';
  const how=r.origin_inferred?' (inferido por jerarquía)':' (confirmado por el registro)';
  const btn=node('button','Ver traza');btn.type='button';btn.onclick=()=>{$('trace-search').value='';$('f-status').value='';$('f-name').value='';$('f-errors').checked=false;$('f-min').value='';fillTraces(r.trace_id);};
  const cell=document.createElement('td');cell.append(btn);
  row.append(node('td',{error:'Error técnico',blocked:'Bloqueo',retained:'Retención'}[classify(r)]),node('td',origin+how),node('td',r.trace_id.slice(0,12)),
   node('td',r.name+' · '+r.span_id),node('td',r.error_type??'—'),node('td',r.error_message??'Sin mensaje'),node('td',msText(r.latency_ms)),cell);
  table.append(row);
 }
 const wrap=document.createElement('div');wrap.className='table-wrap';wrap.append(table);
 const originals=bad.filter(r=>r.error_origin!=='propagated'&&classify(r)==='error');
 $('errors').replaceChildren(node('p',originals.length+' error(es) técnico(s) de origen en '+new Set(originals.map(r=>r.trace_id)).size+' traza(s); '+
  bad.filter(r=>r.error_origin==='propagated').length+' registro(s) propagado(s); '+bad.filter(r=>classify(r)==='blocked').length+' bloqueo(s) y '+bad.filter(r=>classify(r)==='retained').length+' retención(es).'),wrap);
}

// Filtros del selector de trazas: búsqueda, estado, paso, solo errores y duración mínima.
function traceState(id,group){
 const cls=new Set(group.map(classify));const root=group.find(r=>r.parent_span_id===null);
 return {incomplete:meta.incomplete.has(id),error:cls.has('error'),blocked:cls.has('blocked')||root?.status==='security_blocked',retained:cls.has('retained'),unknown:cls.has('unknown'),root};
}
function fillTraces(select){
 const byTrace=new Map();for(const r of rows.filter(r=>!$('scenario').value||r.scenario===$('scenario').value))byTrace.set(r.trace_id,[...(byTrace.get(r.trace_id)||[]),r]);
 const q=String($('trace-search').value||'').trim().toLowerCase(),st=$('f-status').value,nm=$('f-name').value,onlyErr=Boolean($('f-errors').checked);
 const min=$('f-min').value===''||$('f-min').value===undefined?null:Number($('f-min').value);
 const ids=[...byTrace.keys()].filter(id=>{
  const g=byTrace.get(id),s=traceState(id,g);
  if(!s.root&&!s.incomplete)return false;
  if(q&&!id.toLowerCase().includes(q))return false;
  if(nm&&!g.some(r=>r.name===nm))return false;
  if(onlyErr&&!g.some(r=>r.ok===false))return false;
  if(min!==null&&Number.isFinite(min)&&!(Number.isFinite(s.root?.latency_ms)&&s.root.latency_ms>=min))return false;
  if(st==='ok')return !s.error&&!s.blocked&&!s.retained&&!s.unknown&&!s.incomplete;
  if(st)return s[st];
  return true;
 });
 $('trace').replaceChildren(...ids.map(id=>{const s=traceState(id,byTrace.get(id));return new Option(id+(s.incomplete?' · incompleta':'')+(s.error?' · error':s.blocked?' · bloqueo':s.retained?' · retención':''),id);}));
 if(select&&ids.includes(select))$('trace').value=select;
 $('trace-count').textContent=ids.length+' traza(s) coinciden con los filtros.';
 showTrace();
}

// Etapa según kind o nombre del span: es una lectura del nombre, no una medición.
function stage(r){
 const n=(r.name||'').toLowerCase(),k=(r.kind||'').toLowerCase();
 if(r.parent_span_id===null&&!r.orphan)return 'Consulta';
 if(/^guard\.|valid/.test(n))return 'Validación';
 if(/lexicon/.test(n))return 'Comprensión';
 if(/plan|select_action|router/.test(n))return 'Planificación';
 if(/search|retriev|rag|knowledge|embed|vector/.test(n)||/retriev/.test(k))return 'Recuperación RAG';
 if(/draft|generat|chat|complet|llm/.test(n)||k==='llm')return 'Generación';
 if(/^tool|sla|policy/.test(n)||k==='tool')return 'Herramienta';
 return 'Otra';
}
// Significado general de tipos de error conocidos. No indica la causa concreta.
const ERROR_MEANING={ReadTimeout:'se agotó el tiempo de espera de una respuesta',ConnectTimeout:'se agotó el tiempo para establecer la conexión',TimeoutError:'se agotó un tiempo de espera',
 ConnectError:'no se pudo establecer una conexión',ConnectionError:'falló una conexión',HTTPStatusError:'el servicio respondió con un código HTTP de error',
 UnsafeInstruction:'el guard de entrada detectó una instrucción que intentaba reemplazar reglas',EvidenceMismatch:'la validación de salida no encontró respaldo suficiente en las citas o el tema',
 ValidationError:'la respuesta no cumplió el contrato esperado',JSONDecodeError:'una respuesta no era JSON válido',ValueError:'un valor no cumplió una condición del programa',
 KeyError:'faltó una clave esperada en los datos',GenerationTruncated:'la generación se cortó por límite de tokens',ImportError:'faltó una dependencia del programa'};

function showTrace(){
 const group=rows.filter(r=>r.trace_id===$('trace').value),map=new Map(group.map(r=>[r.span_id,r]));
 const depth=r=>{let n=0;while(r&&r.parent_span_id!==null){r=map.get(r.parent_span_id);n++;}return n;};
 const bad=group.filter(r=>r.ok===false).sort((a,b)=>depth(b)-depth(a));
 // ET: el diagnóstico parte del error original más profundo; los propagados se listan aparte.
 const originals=bad.filter(r=>r.error_origin!=='propagated'),propagated=bad.filter(r=>r.error_origin==='propagated');
 if(bad.length){
  const first=originals[0]||bad[0];
  let text='Error original: '+first.span_id+' · '+first.name+' · '+first.error_type+' · '+(first.error_message??'Sin mensaje')+' · '+CLASS_LABEL[classify(first)]+'.';
  if(originals.length>1)text+=' Otros orígenes: '+originals.slice(1).map(r=>r.name+' ('+r.error_type+')').join(', ')+'.';
  if(propagated.length)text+=' Propagado en: '+propagated.map(r=>r.name).join(', ')+'; no son fallas independientes.';
  if(first.origin_inferred)text+=' Origen inferido por jerarquía y tipo de error.';
  $('diagnosis').textContent=text;$('diagnosis').className='diag '+classify(first);
 }else $('diagnosis').textContent=group.length?'No hay excepciones registradas. count=0 con ok=true significa búsqueda sin evidencia, no falla de red.':'';
 summarize(group,originals,propagated,depth);
 timeline(group,depth);
 // ET: decisiones de guard de entrada y salida del turno seleccionado.
 const guards=group.filter(r=>/^guard\./.test(r.name)||r.name==='query.lexicon');
 $('guards').replaceChildren(...(guards.length?guards.map(r=>{
  const decision=r.name==='query.lexicon'&&r.ok?(Array.isArray(r.lexicon_rules)&&r.lexicon_rules.length?'lexicon':'lexicon_none'):r.guard_decision||(r.ok?(r.name==='guard.input'?'allowed':r.name==='guard.clarity'?'clear':'accepted'):classify(r));
  const p=node('p',r.name+' · '+(GUARD_LABEL[decision]||decision)+(r.guard_rule?' · regla '+r.guard_rule:'')+(Array.isArray(r.lexicon_rules)&&r.lexicon_rules.length?' · léxico '+r.lexicon_rules.join(', '):'')+' · '+r.latency_ms+' ms'+(r.ok?'':' · '+(r.error_message??'Sin mensaje')));
  p.className='guard '+decision;return p;
 }):[node('p',group.length?'Este turno no registra decisiones de guard (formato anterior o flujo sin guard).':'')]));
 // Indexar los hijos evita recorrer toda la traza por cada nodo. La profundidad
 // se valida al cargar para que archivos externos no agoten la pila del navegador.
 const display=order(group);
 const total=k=>group.reduce((n,r)=>n+(r[k]??0),0);
 const coverage=group.filter(r=>r.tokens_in!=null&&r.tokens_out!=null).length;
 const resource=node('p',group.length?'Este turno · tokens conocidos entrada/salida: '+total('tokens_in')+' / '+total('tokens_out')+' · spans con ambos valores: '+coverage+'/'+group.length+'. Los valores desconocidos no están incluidos.':'');
 const label=r=>r.ok===true?'ok':(classify(r)==='unknown'?'estado desconocido':(classify(r)==='error'?'error':classify(r)==='blocked'?'bloqueado':'retenido')+(r.error_origin==='propagated'?' · propagado':' · origen'));
 const showContent=Boolean($('show-content').checked);
 $('tree').replaceChildren(resource,...display.map(r=>{const d=document.createElement('div');d.className='span '+classify(r)+(r.ok===false?' failed':'');d.style.marginLeft=Math.min(depth(r)*18,100)+'px';
  const {input_preview,output_preview,...rest}=r;
  d.append(node('strong',r.name+' · '+(Number.isFinite(r.latency_ms)?r.latency_ms+' ms':'duración desconocida')+' · '+label(r)+(r.orphan?' · padre ausente':'')));
  const det=document.createElement('details');det.append(node('summary','Metadatos del span'),node('pre',JSON.stringify(rest,null,2)));d.append(det);
  if(showContent&&(input_preview||output_preview)){
   const c=node('pre','Contenido saneado por patrones (parcial; revisar antes de compartir)\ninput: '+(input_preview??'—')+'\noutput: '+(output_preview??'—'));
   c.className='content-preview';d.append(c);
  }
  return d;}));
}
// Orden padre → hijos; los spans con padre ausente se cuelgan al final como raíces parciales.
function order(group){
 const children=new Map(),ids=new Set(group.map(r=>r.span_id));
 for(const r of group){const p=r.parent_span_id!==null&&ids.has(r.parent_span_id)?r.parent_span_id:(r.parent_span_id===null?null:'__orphan__');children.set(p,[...(children.get(p)||[]),r]);}
 const out=[],seen=new Set();
 const visit=parent=>{for(const r of (children.get(parent)||[]).sort((a,b)=>(Date.parse(a.started_at)||0)-(Date.parse(b.started_at)||0))){if(seen.has(r.span_id))continue;seen.add(r.span_id);out.push(r);visit(r.span_id);}};
 visit(null);visit('__orphan__');return out;
}

// Resumen descriptivo: qué ocurrió, dónde y qué campos del registro lo respaldan.
function summarize(group,originals,propagated,depth){
 if(!group.length){$('trace-summary').replaceChildren(node('p','Selecciona una traza.'));return;}
 const id=group[0].trace_id,root=group.find(r=>r.parent_span_id===null),s=traceState(id,group);
 const stages=[...new Set(order(group).map(stage).filter(x=>x!=='Consulta'&&x!=='Otra'))];
 const lines=[];
 lines.push(['Qué es',(s.incomplete?'Traza INCOMPLETA (falta la raíz o algún padre): no representa una consulta completa. ':'Consulta completa. ')+group.length+' spans'+(root?'; duración total '+msText(root.latency_ms):'')+'.']);
 lines.push(['Resultado registrado',root?('status de la raíz: «'+(root.status??'sin status')+'»; ok de la raíz: '+String(root.ok)+'.'+(root.ok===true&&originals.some(r=>classify(r)==='error')?' La raíz figura ok porque el agente controló el error del paso hijo.':'')):'sin raíz en el archivo.']);
 lines.push(['Etapas observadas',stages.length?stages.join(' → ')+' (según kind y nombre de los spans).':'el archivo no permite identificar etapas por nombre.']);
 const tech=originals.filter(r=>classify(r)==='error');
 if(tech.length)for(const r of tech)lines.push(['Dónde falló',r.name+' (span '+r.span_id+', etapa '+stage(r)+', profundidad '+depth(r)+') · '+r.error_type+' tras '+msText(r.latency_ms)+'. '+
  (ERROR_MEANING[r.error_type]?'Significado del tipo: '+ERROR_MEANING[r.error_type]+'.':'Tipo de error no reconocido por el panel; se muestra tal como viene.')+(r.origin_inferred?' Origen inferido por jerarquía.':' Origen confirmado por el registro.')]);
 for(const r of originals.filter(r=>classify(r)!=='error'))lines.push([classify(r)==='blocked'?'Bloqueo preventivo':'Retención controlada',r.name+' · '+(r.error_type??'')+' · '+String(r.error_message??'').replace(/[.\s]+$/,'')+'. Es un control esperado, no una falla técnica.']);
 if(propagated.length)lines.push(['Propagación',propagated.map(r=>r.name+' ('+r.span_id+')').join(', ')+(propagated.length>1?' registran':' registra')+' el mismo error al recibirlo: no son fallas adicionales.']);
 const later=tech.length?group.filter(r=>r.ok===true&&tech.some(t=>Date.parse(r.started_at)>Date.parse(t.started_at))).map(r=>r.name):[];
 lines.push(['Qué se puede concluir',tech.length?'En qué paso ocurrió el error, su tipo, su duración y si se propagó.'+(later.length?' Después del error se registraron: '+[...new Set(later)].join(', ')+'.':''):(s.blocked||s.retained?'Que un control preventivo actuó y en qué paso.':'Que no hay errores registrados en esta traza.')]);
 lines.push(['Qué NO se puede determinar','La causa raíz externa (servidor caído, red, carga), la calidad o veracidad de la respuesta y cualquier dato que el archivo no registre.'+(s.unknown?' Hay spans con estado desconocido.':'')]);
 lines.push(['Evidencia usada','Campos trace_id, span_id, parent_span_id, name, ok/status, error_type, error_message, latency_ms'+(group.some(r=>r.kind)?', kind':'')+' de '+group.length+' registros de esta traza.']);
 const dl=document.createElement('dl');for(const [k,v] of lines)dl.append(node('dt',k),node('dd',v));
 $('trace-summary').replaceChildren(dl);
}

// Recorrido temporal: posición según started_at relativo al inicio de la traza.
function timeline(group,depth){
 if(!group.length){$('timeline').replaceChildren();return;}
 const list=order(group),starts=list.map(r=>Date.parse(r.started_at)).filter(Number.isFinite);
 const t0=starts.length?Math.min(...starts):NaN;
 const end=Math.max(...list.map(r=>{const s=Date.parse(r.started_at);return (Number.isFinite(s)?s-t0:0)+(Number.isFinite(r.latency_ms)?r.latency_ms:0);}),1);
 const timed=starts.length>1&&new Set(starts).size>1;
 const note=node('p',timed?'Barras ubicadas por started_at y su duración; escala total '+msText(end)+'.':'El archivo no trae horas de inicio distintas por span: las barras muestran solo la duración, en orden jerárquico.');note.className='note';
 $('timeline').replaceChildren(note,...list.map(r=>{
  const rowEl=document.createElement('div');rowEl.className='tl-row';
  const lab=node('div',r.name);lab.className='tl-label';lab.style.paddingLeft=Math.min(depth(r)*12,72)+'px';
  const chip=node('span',stage(r));chip.className='chip';lab.append(chip);
  const track=document.createElement('div');track.className='tl-track';
  const bar=document.createElement('div');bar.className='tl-bar '+classify(r);
  const off=timed&&Number.isFinite(Date.parse(r.started_at))?100*(Date.parse(r.started_at)-t0)/end:0;
  bar.style.marginLeft=Math.min(off,99)+'%';bar.style.width=Math.max(0.5,Number.isFinite(r.latency_ms)?100*r.latency_ms/end:0.5)+'%';
  track.append(bar);
  const val=node('div',msText(r.latency_ms));val.className='tl-value';
  rowEl.append(lab,track,val);return rowEl;}));
}
$('scenario').onchange=render;$('trace').onchange=showTrace;$('show-content').onchange=showTrace;
for(const id of ['trace-search','f-status','f-name','f-min','f-errors'])$(id).oninput=$(id).onchange=()=>fillTraces($('trace').value);
