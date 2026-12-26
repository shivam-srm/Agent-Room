const toolKeys={runway:'',resend:''};
const videoChecks=new Map();
const sendingApplications=new Set();
function resolvedWorkflow(){
 const selected=document.querySelector('#workflow').value;
 if(selected!=='auto')return selected;
 const text=document.querySelector('#taskText').value.toLowerCase();
 if(/^\s*(explain|how (do|can|should|to)|what is|teach me|tell me how|kaise|mujhe batao)\b/.test(text))return 'general';
 const rules=[
  ['writing',/\b(script|storyboard|outline)\b.*\b(video|reel)\b|\b(video|reel)\b.*\b(script|storyboard|outline)\b/],
  ['job',/\b(cover letter|job application|apply for|apply to|résumé|resume)\b|\bjob\b.*\b(apply|appky)\b/],
  ['video',/\b(create|generate|make|render)\b.*\b(video|reel|clip)\b|\b(video|reel)\b.*\b(bana\w*|generat\w*)\b/],
  ['audio',/\b(transcribe|transcription)\b/],
  ['deep',/\b(deep research|research the web|search the web)\b/],
  ['coding',/\b(code|debug|python|javascript|implement)\b/],
  ['analysis',/\b(analyze|analyse|csv|dataset)\b/],
  ['planning',/\b(plan|roadmap)\b/],
  ['writing',/\b(write|draft|rewrite|edit)\b/]
 ];
 return rules.find(([,pattern])=>pattern.test(text))?.[0]||'general';
}
async function actionRequest(path,key,input){
 const response=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json','X-Provider-Key':key},body:JSON.stringify(input)});
 const data=await response.json();if(!response.ok)throw Error(data.error||'Provider request failed.');
 return data;
}
async function createVideo(prompt){
 if(!toolKeys.runway){settings('tools');return}
 if(!prompt||prompt.length>1000){$('#routeNote').textContent='Enter a video prompt of 1–1000 characters.';return}
 const submit=$('#taskForm button');submit.disabled=true;
 try{
  const job=await actionRequest('/api/video/create',toolKeys.runway,{prompt});
  start(routes.general.enabled?specialistIndex('general'):0);
  current.title=prompt.slice(0,60);current.video={...job,prompt};save();openRoom(current);
  $('#taskText').value='';updateRouting();
 }catch(e){$('#routeNote').textContent=e.message}finally{submit.disabled=false}
}
function watchVideo(r){
 if(videoChecks.has(r.id)||!toolKeys.runway||['SUCCEEDED','FAILED','CANCELED','CANCELLED'].includes(r.video.status)||r.video.pollError)return;
 const timer=setTimeout(async()=>{
  try{
   const result=await actionRequest('/api/video/status',toolKeys.runway,{id:r.video.id});
   Object.assign(r.video,result);
  }catch(e){r.video.pollError=e.message}
  finally{videoChecks.delete(r.id);save();if(current===r)renderActions(r)}
 },5000);
 videoChecks.set(r.id,timer);
}
function videoPanel(r,panel){
 const job=r.video;
 panel.append(el('h3','Video render'),el('p',job.prompt),el('p',job.status+(Number.isFinite(job.progress)?' · '+Math.round(job.progress*100)+'%':'')));
 if(job.url){
  const player=document.createElement('video');player.src=job.url;player.controls=true;player.preload='metadata';
  const link=el('a','Open video file ↗');link.href=job.url;link.target='_blank';link.rel='noopener noreferrer';panel.append(player,link);
 }
 if(job.error||job.pollError)panel.append(el('p',job.error||job.pollError));
 if(job.pollError||!toolKeys.runway||job.status==='SUCCEEDED'){
  const refresh=el('button','Refresh render status');
  refresh.onclick=async()=>{
   if(!toolKeys.runway){settings('tools');return}
   refresh.disabled=true;
   try{Object.assign(job,await actionRequest('/api/video/status',toolKeys.runway,{id:job.id}));delete job.pollError}
   catch(e){job.pollError=e.message}
   save();if(current===r)renderActions(r);
  };panel.append(refresh);
 }
 watchVideo(r);
}
function appendField(form,title,type,value=''){
 const label=el('label',title);const input=document.createElement(type==='textarea'?'textarea':'input');
 if(type!=='textarea')input.type=type;
 input.value=value;input.required=true;label.append(input);form.append(label);return input;
}
function showApplication(r,panel){
 const files=r.project.files;
 const state=r.application||(r.application={});
 panel.append(el('h3','Submit application'));
 if(state.receipt){panel.append(el('p','Email accepted by Resend · '+state.receipt));return}
 if(!r.project.runs.some(run=>run.status==='Applied')){panel.append(el('p','Apply the reviewed documents to prepare your submission.'));return}
 const portal=el('form','','handoff');
 const url=appendField(portal,'Employer application URL (for portal jobs)','url');
 const open=el('button','Open employer form ↗');portal.append(open);
 portal.onsubmit=e=>{e.preventDefault();if(new URL(url.value).protocol==='https:')window.open(url.value,'_blank','noopener,noreferrer');else url.setCustomValidity('Use an HTTPS employer link.');url.reportValidity()};
 url.oninput=()=>url.setCustomValidity('');
 panel.append(portal,el('p','For email applications, review the message and select the files to send via Resend.'));
 const form=el('form','','handoff');panel.append(form);
 const from=appendField(form,'From · verified Resend sender','email',state.from);
 const to=appendField(form,'Employer email','email',state.to);
 const subject=appendField(form,'Subject','text',state.subject||'Job application');
 const body=appendField(form,'Application message','textarea',state.body??files.find(f=>f.path==='application.txt')?.content??'');
 body.rows=7;
 for(const [name,input] of Object.entries({from,to,subject,body}))input.oninput=()=>{state[name]=input.value;save()};
 const choices=[];
 for(const f of files){
  const label=el('label',''),check=document.createElement('input');check.type='checkbox';check.checked=f.path==='resume.txt';
  label.append(check,document.createTextNode(' Attach '+f.path));form.append(label);choices.push([check,f]);
 }
 const send=el('button','Review email');form.append(send);
 const status=el('p',state.error||'');status.setAttribute('role','status');form.append(status);
 send.disabled=sendingApplications.has(r.id);
 form.onsubmit=async event=>{
  event.preventDefault();if(sendingApplications.has(r.id))return;
  if(!toolKeys.resend){settings('tools');return}
  const attachments=choices.filter(([check])=>check.checked).map(([,f])=>({name:f.path.split('/').pop(),content:f.content}));
  const payload={from:from.value.trim(),to:to.value.trim(),subject:subject.value.trim(),body:body.value,attachments};
  if(!window.confirm('Send this application now?\n\nFrom: '+payload.from+'\nTo: '+payload.to+'\nSubject: '+payload.subject+'\nAttachments: '+(attachments.map(f=>f.name).join(', ')||'None')+'\n\n'+payload.body))return;
  const fingerprint=JSON.stringify(payload);
  if(state.fingerprint!==fingerprint){state.fingerprint=fingerprint;state.sendId=crypto.randomUUID()}
  save();sendingApplications.add(r.id);send.disabled=true;status.textContent='Sending…';
  try{
   const result=await actionRequest('/api/application/send',toolKeys.resend,{...payload,confirmed:true,sendId:state.sendId});
   state.receipt=result.receipt;delete state.fingerprint;delete state.error;
  }catch(e){state.error=e.message}
  finally{sendingApplications.delete(r.id);save();if(current===r)renderActions(r)}
 };
}
function renderActions(r){
 const panel=$('#actionPanel');panel.replaceChildren();
 if(r.video)videoPanel(r,panel);
 if(r.project?.workflow==='job')showApplication(r,panel);
}
