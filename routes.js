// Stable order preserves model selections in rooms saved on this device.
const capabilities=[
 {id:'general',name:'General answers',provider:'openai',model:'gpt-4o'},
 {id:'coding',name:'Coding',provider:'anthropic',model:'claude-sonnet-4-6'},
 {id:'reasoning',name:'Reasoning',provider:'deepseek',model:'deepseek-reasoner'},
 {id:'deep',name:'Deep research',provider:'perplexity',model:'sonar-deep-research'},
 {id:'audio',name:'Transcription',provider:'openai',model:'gpt-4o-mini-transcribe'}
];
const providerLabels={openrouter:'OpenRouter',openai:'OpenAI',anthropic:'Anthropic',groq:'Groq',gemini:'Google Gemini',deepseek:'DeepSeek',xai:'xAI',perplexity:'Perplexity'};
const defaultTextModels={openrouter:'openai/gpt-4o',openai:'gpt-4o',anthropic:'claude-sonnet-4-6',groq:'llama-3.3-70b-versatile',gemini:'gemini-2.5-flash',deepseek:'deepseek-chat',xai:'grok-4',perplexity:'sonar-pro'};
function allowedProviders(id){
 if(id==='audio')return ['openai','groq'];
 if(id==='deep')return ['perplexity'];
 return Object.keys(providerLabels);
}
function readSaved(key,fallback){
 try{return JSON.parse(localStorage.getItem(key))??fallback}catch{return fallback}
}
const savedRoutes=readSaved('capabilityRoutes',{});
const routes=Object.fromEntries(capabilities.map(c=>{
 const saved=savedRoutes[c.id];
 const valid=saved && allowedProviders(c.id).includes(saved.provider) && typeof saved.model==='string' && saved.model.trim();
 return [c.id,{provider:valid?saved.provider:c.provider,model:valid?saved.model:c.model,enabled:!!valid&&saved.enabled===true,key:''}];
}));
function drawConnections(){
 const container=document.querySelector('#routeFields');container.replaceChildren();
 for(const c of capabilities){
  const route=routes[c.id],group=document.createElement('details');
  group.dataset.id=c.id;
  const title=document.createElement('summary');title.textContent=c.name;group.append(title);
  function field(caption,control){
   const label=document.createElement('label');label.append(caption,control);group.append(label);return control;
  }
  const enabled=document.createElement('input');enabled.type='checkbox';enabled.checked=route.enabled;
  enabled.className='route-enabled';field('Use this specialist ',enabled);
  const provider=field('Provider',document.createElement('select'));
  for(const id of allowedProviders(c.id))provider.add(new Option(providerLabels[id],id));
  provider.value=route.provider;
  const model=field('Model ID',document.createElement('input'));model.value=route.model;model.className='route-model';
  const secret=field('Provider API key',document.createElement('input'));secret.type='password';secret.autocomplete='off';secret.value=route.key;
  provider.onchange=()=>{
   secret.value='';
   model.value=c.id==='audio'?(provider.value==='groq'?'whisper-large-v3-turbo':'gpt-4o-mini-transcribe'):defaultTextModels[provider.value];
  };
  container.append(group);
 }
}
function commitConnections(){
 for(const group of document.querySelectorAll('#routeFields details')){
  const id=group.dataset.id;
  routes[id]={enabled:group.querySelector('.route-enabled').checked,provider:group.querySelector('select').value,model:group.querySelector('.route-model').value.trim(),key:group.querySelector('[type=password]').value.trim()};
 }
 localStorage.setItem('capabilityRoutes',JSON.stringify(Object.fromEntries(Object.entries(routes).map(([id,{enabled,provider,model}])=>[id,{enabled,provider,model}]))));
}
