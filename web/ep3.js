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
 if(r.ok)return 'ok';
 if(['blocked','retained','error'].includes(r.outcome))return r.outcome;
 if(r.error_type==='UnsafeInstruction')return 'blocked';
 if(r.error_type==='EvidenceMismatch')return 'retained';
 return 'error';
}
const CLASS_LABEL={blocked:'Bloqueo de seguridad esperado (no es falla técnica)',retained:'Retención controlada del borrador',error:'Error técnico'};

function parse(text){
 if(text.length>10*1024*1024)throw Error('Máximo 10 MB.');
 const lines=text.replace(/^﻿/,'').split(/\r?\n/).filter(x=>x.trim());
 if(lines.length>20000)throw Error('Máximo 20000 spans.');
 const seen=new Set();
 const parsed=lines.map((line,i)=>{
  let r;try{r=JSON.parse(line);}catch{throw Error('JSON inválido en línea '+(i+1));}
  // El docente puede entregar el formato instrumentado original. Proyectamos
  // solo metadatos: input/output pueden contener tickets y datos personales.
  if(r&&r.schema_version===undefined&&r.ts!==undefined&&r.duration_ms!==undefined){
   if(!Number.isFinite(r.duration_ms)||r.duration_ms<0||!['ok','error'].includes(r.status)||
      !Number.isFinite(Date.parse(r.ts))||
      (r.input_tokens!=null&&(!Number.isInteger(r.input_tokens)||r.input_tokens<0))||
      (r.output_tokens!=null&&(!Number.isInteger(r.output_tokens)||r.output_tokens<0)))
    throw Error('Formato del docente inválido en línea '+(i+1));
   const output=r.output&&typeof r.output==='object'&&!Array.isArray(r.output)?r.output:{};
   const safeError=typeof r.error_type==='string'&&/^[A-Za-z][A-Za-z0-9_.]{0,63}$/.test(r.error_type)?r.error_type:'Error';
   // ET: el mensaje original se conserva saneado y acotado; si falta, se indica.
   const message=typeof r.error_message==='string'&&r.error_message.trim()?r.error_message:(typeof r.error==='string'&&r.error.trim()?r.error:null);
   r={schema_version:1,trace_id:r.trace_id,span_id:r.span_id,parent_span_id:r.parent_span_id,
      name:r.name,scenario:'Sin escenario etiquetado',started_at:r.ts,latency_ms:r.duration_ms,
      tokens_in:r.input_tokens??null,tokens_out:r.output_tokens??null,ok:r.status==='ok',
      error_type:r.status==='error'?safeError:null,
      error_message:r.status==='error'?(message?redact(message).slice(0,500):'El archivo no incluye mensaje de error.'):null,
      status:r.parent_span_id===null&&typeof output.status==='string'?output.status:r.status,
      category:r.parent_span_id===null&&typeof output.category==='string'?output.category:undefined,
      count:Number.isInteger(output.count)&&output.count>=0?output.count:undefined,
      source_ids:Array.isArray(output.source_ids)?output.source_ids.filter(id=>typeof id==='string'&&/^[A-Z0-9_:-]{1,100}$/.test(id)):undefined,
      model:typeof r.model==='string'?r.model:undefined,source_format:'docente',
      input_preview:preview(r.input),output_preview:preview(r.output)};
  }
  if(!r||typeof r!=='object'||['trace_id','span_id','name','scenario'].some(k=>typeof r[k]!=='string')||typeof r.ok!=='boolean'||!Number.isFinite(r.latency_ms)||r.latency_ms<0||!(r.parent_span_id===null||typeof r.parent_span_id==='string'))throw Error('Contrato inválido en línea '+(i+1));
  for(const k of ['tokens_in','tokens_out'])if(r[k]!==null&&(!Number.isInteger(r[k])||r[k]<0))throw Error('Tokens inválidos en línea '+(i+1));
  for(const k of ['error_type','error_message'])if(r[k]!==null&&r[k]!==undefined&&typeof r[k]!=='string')throw Error('Error mal formado');
  const key=r.trace_id+'/'+r.span_id;if(seen.has(key))throw Error('span_id duplicado en su traza');seen.add(key);
  return project(r);
 });
 // Los padres pueden aparecer después del hijo, pero deben existir y no formar ciclos.
 const map=new Map(parsed.map(r=>[r.trace_id+'/'+r.span_id,r]));
 const roots=new Set();
 for(const r of parsed){
  if(r.schema_version!==1||typeof r.started_at!=='string'||!Number.isFinite(Date.parse(r.started_at)))throw Error('Versión o fecha inválida');
  if(r.parent_span_id===null){if(roots.has(r.trace_id))throw Error('Más de una raíz por traza');roots.add(r.trace_id);}
  for(const k of ['error_type','error_message'])if(r[k]!==null&&r[k]!==undefined&&typeof r[k]!=='string')throw Error('Error mal formado');
  if(r.quality)for(const k of ['faithfulness','context_precision','answer_relevancy'])if(r.quality[k]!==null&&(!Number.isFinite(r.quality[k])||r.quality[k]<0||r.quality[k]>1))throw Error('Calidad fuera de rango');
 }
 for(const r of parsed){let p=r;const chain=new Set();while(p){if(chain.has(p.span_id))throw Error('Ciclo en jerarquía');chain.add(p.span_id);if(chain.size>100)throw Error('Máximo 100 niveles por traza');if(p.parent_span_id===null)break;p=map.get(p.trace_id+'/'+p.parent_span_id);if(!p)throw Error('Padre ausente: archivo parcial o inválido');}}
 inferOrigins(parsed);
 return parsed;
}
// ET: archivos sin error_origin (EP3 o docente): un span fallido es «propagado» si algún
// descendiente falló con el mismo tipo de error; si no, es el origen. Se marca como inferido.
function inferOrigins(list){
 const kids=new Map();
 for(const r of list){const k=r.trace_id+'/'+r.parent_span_id;kids.set(k,[...(kids.get(k)||[]),r]);}
 const failedBelow=(r,type)=>(kids.get(r.trace_id+'/'+r.span_id)||[]).some(c=>(!c.ok&&c.error_type===type)||failedBelow(c,type));
 for(const r of list){
  if(r.ok||['original','propagated'].includes(r.error_origin))continue;
  r.error_origin=failedBelow(r,r.error_type)?'propagated':'original';r.origin_inferred=true;
 }
}
function clearResults(){rows=[];$('scenario').replaceChildren(new Option('Todos',''));for(const id of ['metrics','chart','trace','diagnosis','guards','tree'])$(id).replaceChildren();$('file-status').textContent='';}
function load(text){try{const next=parse(text);rows=next;$('error').textContent='';$('scenario').replaceChildren(new Option('Todos',''),...[...new Set(rows.map(r=>r.scenario))].map(s=>new Option(s,s)));$('file-status').textContent='Archivo cargado: '+rows.filter(r=>r.parent_span_id===null).length+' turnos y '+rows.length+' spans. '+(rows.some(r=>r.source_format==='docente')?'Formato del docente; sin etiquetas de calidad ni categoría esperada.':'Formato CAT-IA v1.');render();}catch(e){clearResults();$('error').textContent=e.message;}}
$('file').onchange=async e=>{const f=e.target.files[0];if(!f)return;if(f.size>10*1024*1024){clearResults();$('error').textContent='Máximo 10 MB';return;}load(await f.text());};
$('sample').onclick=async()=>{try{const r=await fetch('/api/ep3/sample');if(!r.ok)throw Error('Aún no se generó la evidencia.');load(await r.text());}catch(e){clearResults();$('error').textContent=e.message;}};
function quantile(a,q){if(!a.length)return null;const s=[...a].sort((a,b)=>a-b),p=(s.length-1)*q,i=Math.floor(p);return s[i]+(s[Math.ceil(p)]-s[i])*(p-i);}
function render(){
 const filtered=rows.filter(r=>!$('scenario').value||r.scenario===$('scenario').value);
 const roots=filtered.filter(r=>r.parent_span_id===null),lat=roots.map(r=>r.latency_ms);
 // ET: la tasa de error técnico excluye bloqueos y retenciones controladas; se cuentan aparte.
 const withClass=c=>new Set(filtered.filter(r=>classify(r)===c).map(r=>r.trace_id));
 const technical=withClass('error'),blocked=withClass('blocked'),retained=withClass('retained');
 for(const r of roots)if(r.status==='security_blocked')blocked.add(r.trace_id);
 const known=filtered.filter(r=>r.tokens_in!==null&&r.tokens_in!==undefined),tokens=known.reduce((n,r)=>n+r.tokens_in,0);
 const out=filtered.filter(r=>r.tokens_out!==null&&r.tokens_out!==undefined).reduce((n,r)=>n+r.tokens_out,0);
 const share=set=>roots.length?(100*roots.filter(r=>set.has(r.trace_id)).length/roots.length).toFixed(1)+'%':'N/D';
 const cards=[['Turnos',roots.length],['Mediana ms',quantile(lat,.5)?.toFixed(1)??'N/D'],['p95 ms',quantile(lat,.95)?.toFixed(1)??'N/D'],
  // ET: un bloqueo termina en milisegundos y reduce artificialmente la latencia típica.
  ['p95 ms sin bloqueos',quantile(roots.filter(r=>!blocked.has(r.trace_id)).map(r=>r.latency_ms),.95)?.toFixed(1)??'N/D'],
  ['Trazas con error técnico',share(technical)],
  ['Bloqueos de seguridad',roots.filter(r=>blocked.has(r.trace_id)).length],
  ['Retenciones de salida',roots.filter(r=>retained.has(r.trace_id)).length],
  ['Tokens conocidos',tokens+' / '+out],['Spans con tokens',known.length+'/'+filtered.length]];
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
 $('metrics').replaceChildren(...cards.map(([k,v])=>{const d=node('div',k);d.className='metric';d.append(node('strong',v));return d;}));
 $('chart').replaceChildren(...roots.map(r=>{const d=node('div',r.trace_id.slice(0,8)+' · '+r.scenario+' · '+r.latency_ms.toFixed(1)+' ms');const b=document.createElement('div');b.className='bar';b.style.width=(100*r.latency_ms/Math.max(1,...lat))+'%';d.append(b);return d;}));
 $('trace').replaceChildren(...roots.map(r=>new Option(r.trace_id,r.trace_id)));showTrace();
}
const GUARD_LABEL={allowed:'Permitido',accepted:'Aceptado',blocked:'Bloqueado',retained:'Retenido',clarify:'Aclaración solicitada',clear:'Consulta accionable',lexicon:'Léxico aplicado',lexicon_none:'Sin reglas léxicas'};
function showTrace(){
 const group=rows.filter(r=>r.trace_id===$('trace').value),map=new Map(group.map(r=>[r.span_id,r]));
 const depth=r=>{let n=0;while(r.parent_span_id!==null){r=map.get(r.parent_span_id);n++;}return n;};
 const bad=group.filter(r=>!r.ok).sort((a,b)=>depth(b)-depth(a));
 // ET: el diagnóstico parte del error original más profundo; los propagados se listan aparte.
 const originals=bad.filter(r=>r.error_origin!=='propagated'),propagated=bad.filter(r=>r.error_origin==='propagated');
 if(bad.length){
  const first=originals[0]||bad[0];
  let text='Error original: '+first.span_id+' · '+first.name+' · '+first.error_type+' · '+(first.error_message??'Sin mensaje')+' · '+CLASS_LABEL[classify(first)]+'.';
  if(originals.length>1)text+=' Otros orígenes: '+originals.slice(1).map(r=>r.name+' ('+r.error_type+')').join(', ')+'.';
  if(propagated.length)text+=' Propagado en: '+propagated.map(r=>r.name).join(', ')+'; no son fallas independientes.';
  if(first.origin_inferred)text+=' Origen inferido por jerarquía y tipo de error.';
  $('diagnosis').textContent=text;
 }else $('diagnosis').textContent='No hay excepciones registradas. count=0 con ok=true significa búsqueda sin evidencia, no falla de red.';
 // ET: decisiones de guard de entrada y salida del turno seleccionado.
 const guards=group.filter(r=>/^guard\./.test(r.name)||r.name==='query.lexicon');
 $('guards').replaceChildren(...(guards.length?guards.map(r=>{
  const decision=r.name==='query.lexicon'&&r.ok?(Array.isArray(r.lexicon_rules)&&r.lexicon_rules.length?'lexicon':'lexicon_none'):r.guard_decision||(r.ok?(r.name==='guard.input'?'allowed':r.name==='guard.clarity'?'clear':'accepted'):classify(r));
  const p=node('p',r.name+' · '+(GUARD_LABEL[decision]||decision)+(r.guard_rule?' · regla '+r.guard_rule:'')+(Array.isArray(r.lexicon_rules)&&r.lexicon_rules.length?' · léxico '+r.lexicon_rules.join(', '):'')+' · '+r.latency_ms+' ms'+(r.ok?'':' · '+(r.error_message??'Sin mensaje')));
  p.className='guard '+decision;return p;
 }):[node('p','Este turno no registra decisiones de guard (formato anterior o flujo sin guard).')]));
 // Indexar los hijos evita recorrer toda la traza por cada nodo. La profundidad
 // se valida al cargar para que archivos externos no agoten la pila del navegador.
 const children=new Map();for(const r of group)children.set(r.parent_span_id,[...(children.get(r.parent_span_id)||[]),r]);
 const display=[];function visit(parent){for(const r of children.get(parent)||[]){display.push(r);visit(r.span_id);}}visit(null);
 const total=k=>group.reduce((n,r)=>n+(r[k]??0),0);
 const coverage=group.filter(r=>r.tokens_in!=null&&r.tokens_out!=null).length;
 const resource=node('p','Este turno · tokens conocidos entrada/salida: '+total('tokens_in')+' / '+total('tokens_out')+' · spans con ambos valores: '+coverage+'/'+group.length+'. Los valores desconocidos no están incluidos.');
 const label=r=>r.ok?'ok':(classify(r)==='error'?'error':classify(r)==='blocked'?'bloqueado':'retenido')+(r.error_origin==='propagated'?' · propagado':' · origen');
 const showContent=Boolean($('show-content').checked);
 $('tree').replaceChildren(resource,...display.map(r=>{const d=document.createElement('div');d.className='span'+(r.ok?'':' failed');d.style.marginLeft=Math.min(depth(r)*18,100)+'px';
  const {input_preview,output_preview,...meta}=r;
  d.append(node('strong',r.name+' · '+r.latency_ms+' ms · '+label(r)),node('pre',JSON.stringify(meta,null,2)));
  if(showContent&&(input_preview||output_preview)){
   const c=node('pre','Contenido saneado por patrones (parcial; revisar antes de compartir)\ninput: '+(input_preview??'—')+'\noutput: '+(output_preview??'—'));
   c.className='content-preview';d.append(c);
  }
  return d;}));
}
$('scenario').onchange=render;$('trace').onchange=showTrace;$('show-content').onchange=showTrace;
