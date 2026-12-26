// Only imported by QA's private server process. No request leaves this process.
import assert from 'node:assert/strict';
const names={
 'api.anthropic.com':'anthropic','openrouter.ai':'openrouter','api.openai.com':'openai',
 'api.groq.com':'groq','generativelanguage.googleapis.com':'gemini','api.deepseek.com':'deepseek',
 'api.x.ai':'xai','api.perplexity.ai':'perplexity','api.dev.runwayml.com':'runway','api.resend.com':'resend'
};
const jobs=new Map();
let count=0;
globalThis.fetch=async (url,opt)=>{
 const {hostname,pathname}=new URL(url),provider=names[hostname];
 assert.ok(provider,'Unknown provider');assert.equal(opt.redirect,'error');
 const credential=opt.headers[provider==='anthropic'?'x-api-key':'Authorization'];
 if(credential!==(provider==='anthropic'?'':'Bearer ')+'qa-'+provider)return Response.json({}, {status:401});
 if(provider==='resend'){
  const mail=JSON.parse(opt.body);
  assert.ok(opt.headers['Idempotency-Key']);assert.deepEqual(mail.to,['hiring@example.org']);
  assert.equal(mail.text,'Fixture application letter.');assert.equal(Buffer.from(mail.attachments[0].content,'base64').toString(),'Fixture CV.');
  return Response.json({id:'qa-mail-001'});
 }
 if(provider==='runway'){
  if(pathname.endsWith('/text_to_video')){
   const body=JSON.parse(opt.body);assert.equal(body.model,'gen4.5');assert.equal(body.duration,5);
   const id='qa-'+(++count);jobs.set(id,body.promptText);return Response.json({id});
  }
  const prompt=jobs.get(pathname.split('/').pop());assert.ok(prompt);
  return Response.json(prompt.includes('FAIL')?{status:'FAILED',failure:'Fixture render failed'}:{status:'SUCCEEDED',output:['https://media.invalid/qa.mp4']});
 }
 if(pathname.includes('transcriptions')){
  assert.ok(opt.body instanceof FormData);assert.ok(opt.body.get('file').size>0);
  assert.ok(opt.body.get('model'));return Response.json({text:'Fixture transcript.'});
 }
 const body=JSON.parse(opt.body),prompt=body.messages.at(-1).content;
 let reply='Fixture response '+body.messages.length;
 if(prompt.includes('LIMIT_CASE'))return Response.json({}, {status:429});
 if(prompt.includes('EMPTY_CASE'))reply='';
 if(prompt.includes('Return JSON only.')){
  const input=JSON.parse(prompt.split('Return JSON only.\n').at(-1));
  const revision=input.feedback==='Revise the draft';
  if(input.task.includes('SLOW_CASE'))await new Promise(r=>setTimeout(r,1300));
  if(input.task.includes('BAD_JSON'))reply='invalid model JSON';
  else if(input.changes){
   const approved=!input.task.includes('REJECT_CASE') && (!input.task.includes('REVISE_CASE')||input.changes.summary==='Revised');
   reply=JSON.stringify({approved,feedback:approved?'Approved':'Revise the draft'});
  }else{
   const files=input.task.includes('job')?[{path:'application.txt',content:'Fixture application letter.'},{path:'resume.txt',content:'Fixture CV.'}]:[{path:'report.md',content:revision?'Revision 2':'Revision 1'}];
   reply=JSON.stringify({summary:revision?'Revised':'Prepared',files});
  }
 }
 return Response.json(provider==='anthropic'?{content:[{type:'text',text:reply}]}:{choices:[{message:{content:reply}}],citations:provider==='perplexity'?['https://sources.invalid/example']:[]});
};
