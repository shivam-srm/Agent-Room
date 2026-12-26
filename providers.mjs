const textEndpoints = new Map([
 ['openrouter','https://openrouter.ai/api/v1/chat/completions'],
 ['openai','https://api.openai.com/v1/chat/completions'],
 ['groq','https://api.groq.com/openai/v1/chat/completions'],
 ['gemini','https://generativelanguage.googleapis.com/v1beta/openai/chat/completions'],
 ['deepseek','https://api.deepseek.com/chat/completions'],
 ['xai','https://api.x.ai/v1/chat/completions'],
 ['anthropic','https://api.anthropic.com/v1/messages'],
 ['perplexity','https://api.perplexity.ai/chat/completions']
]);
const audioEndpoints = new Map([
 ['openai','https://api.openai.com/v1/audio/transcriptions'],
 ['groq','https://api.groq.com/openai/v1/audio/transcriptions']
]);
export class RequestError extends Error {
 constructor(status,message){super(message);this.status=status}
}
function credentials(endpoint,key,model){
 if(!endpoint || typeof key!=='string' || !key.trim() || /[\r\n]/.test(key) || typeof model!=='string' || !model.trim())throw new RequestError(400,'Choose a supported provider and enter its key and model ID.');
}
async function upstream(url,options,provider,signal){
 const response=await fetch(url,{method:'POST',redirect:'error',signal,...options});
 if(!response.ok){
  const hint={401:'Check the API key.',403:'Check model permissions.',402:'Check account credits.',429:'Check rate limits or credits.',400:'Check the model ID, input format and account limits.',404:'Check the model ID.'};
  throw new RequestError(response.status,provider+' returned HTTP '+response.status+'. '+(hint[response.status]||'Try again later.'));
 }
 return response.json();
}
export async function chat({provider='openrouter',key,model,messages},signal){
 const url=textEndpoints.get(provider);
 credentials(url,key,model);
 if(!Array.isArray(messages)||!messages.length||messages.some(m=>!m||!['assistant','user'].includes(m.role)||typeof m.content!=='string'))throw new RequestError(400,'A valid conversation is required.');
 const anthropic=provider==='anthropic';
 const headers=anthropic?{'x-api-key':key,'anthropic-version':'2023-06-01'}:{Authorization:'Bearer '+key};
 headers['Content-Type']='application/json';
 const body={model,messages:messages.map(({role,content})=>({role,content}))};
 if(anthropic)body.max_tokens=8192;
 const data=await upstream(url,{headers,body:JSON.stringify(body)},provider,signal);
 const reply=anthropic?data.content?.filter(x=>x.type==='text').map(x=>x.text).join('\n'):data.choices?.[0]?.message?.content;
 if(typeof reply!=='string'||!reply.trim())throw new RequestError(502,'The provider returned no text.');
 const sources=Array.isArray(data.citations)?data.citations.filter(x=>typeof x==='string'&&/^https?:\/\//.test(x)):[];
 return {reply,sources};
}
export async function transcribe(form,key,signal){
 const provider=form.get('provider'),model=form.get('model'),file=form.get('file');
 const url=audioEndpoints.get(provider);
 credentials(url,key,model);
 if(!(file instanceof Blob)||!file.size||file.size>24*1024*1024)throw new RequestError(400,'Choose a non-empty audio file up to 24 MiB.');
 const body=new FormData();
 body.set('file',file,file.name);body.set('model',model);body.set('response_format','json');
 const data=await upstream(url,{headers:{Authorization:'Bearer '+key},body},provider,signal);
 if(typeof data.text!=='string'||!data.text.trim())throw new RequestError(502,'No speech transcript was returned.');
 return {reply:data.text};
}
