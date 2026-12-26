import {RequestError} from './providers.mjs';
const emailPattern=/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
function requireText(value,max){
 if(typeof value!=='string'||!value.trim()||value.length>max)throw new RequestError(400,'Check the required fields and their length.');
 return value;
}
async function call(url,options){
 const response=await fetch(url,{...options,redirect:'error'});
 if(!response.ok)throw new RequestError(response.status,'Provider returned HTTP '+response.status+'. Check access, request details and credits.');
 return response.json();
}
export async function performAction(path,input,key,signal){
 requireText(key,1000);
 const headers={Authorization:'Bearer '+key,'Content-Type':'application/json'};
 if(path==='/api/application/send'){
  const {from,to,subject,body,attachments,sendId,confirmed}=input;
  if(confirmed!==true||!emailPattern.test(requireText(from,254))||!emailPattern.test(requireText(to,254))||!/^[-a-f0-9]{36}$/.test(sendId))throw new RequestError(400,'Review and confirm the sender and one recipient.');
  requireText(subject,250);requireText(body,50000);
  if(!Array.isArray(attachments)||attachments.length>24)throw new RequestError(400,'Invalid attachment list.');
  const files=attachments.map(f=>{
   if(!f || typeof f.name!=='string' || !/^[\p{L}\p{M}\p{N} _.()-]{1,120}$/u.test(f.name) || ['.','..'].includes(f.name) || typeof f.content!=='string')throw new RequestError(400,'Invalid attachment.');
   return {filename:f.name,content:Buffer.from(f.content).toString('base64')};
  });
  headers['Idempotency-Key']=sendId;
  const data=await call('https://api.resend.com/emails',{method:'POST',headers,signal,body:JSON.stringify({from,to:[to],subject,text:body,attachments:files})});
  if(!data.id)throw new RequestError(502,'Email provider returned no receipt.');
  return {receipt:data.id};
 }
 headers['X-Runway-Version']='2024-11-06';
 const root='https://api.dev.runwayml.com/v1';
 if(path==='/api/video/create'){
  const prompt=requireText(input.prompt,1000);
  const data=await call(root+'/text_to_video',{method:'POST',signal,headers,body:JSON.stringify({model:'gen4.5',promptText:prompt,ratio:'1280:720',duration:5})});
  if(!data.id)throw new RequestError(502,'Video provider returned no task ID.');
  return {id:data.id,status:'PENDING'};
 }
 if(!/^[a-zA-Z0-9_-]{1,100}$/.test(requireText(input.id,100)))throw new RequestError(400,'Invalid video task ID.');
 const data=await call(root+'/tasks/'+input.id,{headers,signal});
 return {id:input.id,status:data.status,progress:data.progress,url:data.output?.find(u=>typeof u==='string'&&u.startsWith('https://')),error:data.failure};
}
