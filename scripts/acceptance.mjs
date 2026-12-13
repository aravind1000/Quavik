// Real HTTP acceptance checks. Run only against disposable native/dev data.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const base=process.env.QA_API_URL??'http://127.0.0.1:8080';
const run=Date.now().toString(36); const evidence=[];
class Client {
  cookies=new Map(); csrf=null;
  async request(path,method='GET',body){
    if(path==='/auth/login')this.csrf=null;
    if(method!=='GET'&&!this.csrf){const response=await this.request('/auth/csrf');assert.equal(response.status,200);this.csrf=response.data;}
    const headers={Accept:'application/json',Cookie:[...this.cookies].map(([k,v])=>`${k}=${v}`).join('; ')};
    if(body!==undefined)headers['Content-Type']='application/json';
    if(method!=='GET')headers[this.csrf.headerName]=this.csrf.token;
    const res=await fetch(base+'/api'+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),redirect:'manual',signal:AbortSignal.timeout(15000)});
    for(const value of res.headers.getSetCookie()) {const [part]=value.split(';');const i=part.indexOf('=');const key=part.slice(0,i),val=part.slice(i+1);if(/max-age=0/i.test(value))this.cookies.delete(key);else this.cookies.set(key,val);}
    const text=await res.text();let data;try{data=text?JSON.parse(text):null;}catch{data=text;}
    if(path==='/auth/login'||path==='/auth/logout')this.csrf=null;
    return {status:res.status,data,headers:res.headers};
  }
  async ok(path,method='GET',body){const res=await this.request(path,method,body);assert.ok(res.status>=200&&res.status<300,`${method} ${path}: ${res.status} ${typeof res.data==='object'?res.data?.message:''}`);return res.data;}
}
async function check(name,fn){const started=Date.now();try{await fn();evidence.push({name,status:'PASS',durationMs:Date.now()-started});console.log('PASS '+name);}catch(e){evidence.push({name,status:'FAIL',message:e.message,durationMs:Date.now()-started});console.error('FAIL '+name+': '+e.message);}}
const visitor=new Client(), a=new Client(),b=new Client(),admin=new Client();
const config=await visitor.ok('/config');
if(config.development!==true)throw new Error('Refusing state-changing QA against non-development application');
const password='Local-QA-password-2026!';const emailA=`qa-${run}-a@example.test`,emailB=`qa-${run}-b@example.test`;
let dsa,sql,lesson,incident,paid,note,task,portfolio,shareToken;
await check('health, real catalogue counts and protected listing',async()=>{
  const health=await visitor.ok('/health/ready');assert.ok(health);
  const all=await visitor.ok('/catalogue?size=100');const items=all.items;
  assert.ok(items.length>=45);for(const [kind,count]of [['DSA',20],['SQL',8],['LESSON',8],['DESIGN',4],['INCIDENT',5]])assert.ok(items.filter(x=>x.kind===kind).length>=count,kind+' seed count');
  assert.ok(items.every(i=>!('solution'in i)&&!('referenceCode'in i)&&!('checks'in i)));
  dsa=items.find(i=>i.kind==='DSA'&&i.access==='FREE');sql=items.find(i=>i.kind==='SQL'&&i.access==='FREE');lesson=items.find(i=>i.id==='lesson-collections');incident=items.find(i=>i.id==='the-last-seat');paid=items.find(i=>i.kind==='INCIDENT'&&i.access==='PACK');assert.ok(dsa&&sql&&lesson&&incident&&paid);
});
await check('new accounts verify, single-use verification, login and cookie session',async()=>{
  for(const [client,email]of [[a,emailA],[b,emailB]]){
    const registration=await client.ok('/auth/register','POST',{email,password,displayName:'Acceptance learner',timezone:'Asia/Kolkata'});
    assert.ok(registration.developmentVerificationToken,'development-only verification token');
    let token=registration.developmentVerificationToken;
    if(client===a){const resent=await client.ok('/auth/resend-verification','POST',{email});assert.ok(resent.developmentVerificationToken);assert.notEqual(resent.developmentVerificationToken,token);assert.equal((await client.request('/auth/verify','POST',{token})).status,400);token=resent.developmentVerificationToken;}
    await client.ok('/auth/verify','POST',{token});
    assert.equal((await client.request('/auth/verify','POST',{token})).status,400);
    await client.ok('/auth/login','POST',{email,password});
    const me=await client.ok('/auth/me');assert.equal(me.email,email);assert.equal(me.role,'LEARNER');
  }
});
await check('ordered roadmap preserves authored sections and prerequisites',async()=>{
  const roadmap=await visitor.ok('/roadmap');assert.equal(roadmap.sections.length,5);
  const items=roadmap.sections.flatMap(s=>s.items);assert.equal(items.length,45);assert.equal(new Set(items.map(i=>i.id)).size,45);assert.equal(items[0].id,'lesson-collections');
  const seen=new Set();for(const item of items){for(const prerequisite of item.prerequisites??[])assert.ok(seen.has(prerequisite),`${item.id} should follow ${prerequisite}`);seen.add(item.id);}
});
await check('CSRF rejects unprotected mutation',async()=>{
  const res=await fetch(base+'/api/notes',{method:'POST',headers:{'Content-Type':'application/json',Cookie:[...a.cookies].map(([k,v])=>`${k}=${v}`).join('; ')},body:JSON.stringify({contentId:dsa.id,text:'must not save'})});assert.equal(res.status,403);
});
await check('note, draft, bookmark and self completion persist across logout/login',async()=>{
  note=await a.ok('/notes','POST',{contentId:dsa.id,text:'Private acceptance note '+run});
  assert.ok(note.id);
  await a.ok('/drafts/'+dsa.id,'PUT',{code:'public class Solution { public static String solve(String input) { return input; } }'});
  await a.ok('/bookmarks','POST',{contentId:dsa.id});
  await a.ok('/progress/'+dsa.id,'POST',{status:'SELF_COMPLETED'});
  await a.ok('/auth/logout','POST');assert.equal((await a.request('/notes')).status,401);
  await a.ok('/auth/login','POST',{email:emailA,password});
  const notes=await a.ok('/notes');assert.ok((Array.isArray(notes)?notes:notes.items).some(n=>n.id===note.id));
  const draft=await a.ok('/drafts/'+dsa.id);assert.ok(draft.code.includes('return input'));
  const dashboard=await a.ok('/dashboard');assert.equal(dashboard.verified,0);
});
await check('ownership and admin authorization',async()=>{
  for(const method of ['PUT','DELETE'])assert.ok([403,404].includes((await b.request('/notes/'+note.id,method,{contentId:dsa.id,text:'intrusion'})).status));
  assert.ok(!(await b.ok('/notes')).some(n=>n.id===note.id));
  assert.equal((await b.request('/admin/content')).status,403);
});
await check('planner shortfall and manual/completed preservation',async()=>{
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const result=await a.ok('/planner/generate','POST',{days:[1,2,3,4,5,6,7],minutesPerDay:15,targetDate:today,goals:[incident.id]});
  assert.ok(result.shortfallMinutes>0,'insufficient capacity must be visible');
  const targetDate=new Date(Date.now()+21*86400000).toISOString().slice(0,10);
  await a.ok('/planner/generate','POST',{days:[1,2,3,4,5,6,7],minutesPerDay:120,targetDate,goals:[incident.id]});
  let plan=await a.ok('/planner');assert.ok(plan.tasks.length>0);task=plan.tasks[0];
  await a.ok('/planner/'+task.id,'PATCH',{status:'COMPLETED',date:task.scheduledDate,manual:true});
  await a.ok('/planner/generate','POST',{days:[1,2,3,4,5,6,7],minutesPerDay:120,targetDate,goals:[incident.id]});
  plan=await a.ok('/planner');assert.equal(plan.tasks.filter(t=>t.id===task.id).length,1);assert.equal(plan.tasks.find(t=>t.id===task.id).status,'COMPLETED');
  assert.ok([403,404].includes((await b.request('/planner/'+task.id,'PATCH',{status:'SKIPPED'})).status));
});
await check('hosted execution unavailable cannot pass; self report is not verified',async()=>{
  assert.equal(config.executionAvailable,false);
  const before=await a.ok('/attempts?contentId='+dsa.id);
  const res=await a.request('/attempts','POST',{contentId:dsa.id,mode:'SUBMIT',code:'wrong'});assert.equal(res.status,503);
  assert.equal(res.data.status,'EXECUTION_UNAVAILABLE');assert.equal(res.data.provenance,'NOT_EXECUTED');assert.equal(res.data.verified,false);assert.ok(!res.data.id);
  const attempts=await a.ok('/attempts?contentId='+dsa.id);const list=Array.isArray(attempts)?attempts:attempts.items;
  assert.deepEqual(attempts,before);assert.ok(list.every(t=>t.status!=='ACCEPTED'));
  const report=await a.ok('/attempts','POST',{contentId:incident.id,mode:'SELF_REPORT',report:'Local acceptance report: synthetic self-report only'});assert.equal(report.provenance,'SELF_REPORTED');
  if(report.id)assert.ok([403,404].includes((await b.request('/attempts/'+report.id)).status));
});
await check('review schedule persists inputs and timezone remains valid',async()=>{
  const failed=await a.ok('/content/'+lesson.id+'/check','POST',{answers:[0]});assert.equal(failed.passed,false);
  const failedReviews=await a.ok('/revision');assert.ok(failedReviews.some(r=>r.contentId===lesson.id&&r.reason==='KNOWLEDGE_CHECK_FAILED'));
  await a.ok('/progress/'+dsa.id,'POST',{status:'REVIEW_REQUESTED'});
  const reviews=await a.ok('/revision');const list=Array.isArray(reviews)?reviews:reviews.items;const review=list.find(r=>r.contentId===dsa.id);assert.ok(review);
  await a.ok('/revision/'+review.id+'/feedback','POST',{rating:'HARD'});
  const me=await a.ok('/profile');assert.equal(me.timezone,'Asia/Kolkata');
});
await check('SQL writes are rejected without touching application data',async()=>{
  for(const code of ['DELETE FROM accounts','SELECT 1; DROP TABLE accounts',"SELECT pg_read_file('/etc/passwd')"]){const rejected=await a.request('/attempts','POST',{contentId:sql.id,mode:'SUBMIT',code});assert.equal(rejected.status,400);}
  assert.equal((await a.ok('/auth/me')).email,emailA);
  const allowed=await a.request('/attempts','POST',{contentId:sql.id,mode:'SAMPLES',code:'SELECT 1'});assert.equal(allowed.status,503);assert.equal(allowed.data.verified,false);
});
await check('paid detail, solution, hint, download, attempts gated on backend',async()=>{
  for(const path of ['/content/'+paid.id,'/content/'+paid.id+'/solution','/labs/'+paid.id+'/download?variant=starter'])assert.equal((await a.request(path)).status,403,path);
  assert.equal((await a.request('/attempts','POST',{contentId:paid.id,mode:'SELF_REPORT',report:'x'})).status,403);
  assert.equal((await a.request('/labs/'+paid.id+'/hints/0','POST')).status,403);
});
await check('free incident accessible to visitor and notebook persists',async()=>{
  assert.equal((await visitor.request('/content/'+incident.id)).status,200);
  const archive=await visitor.request('/labs/'+incident.id+'/download?variant=starter');assert.equal(archive.status,200);assert.ok(archive.headers.get('content-disposition').includes('v1'));
  await a.ok('/labs/'+incident.id+'/progress','PUT',{step:2,hypothesis:'Two requests both observe one remaining seat.',rootCause:'Non-atomic check then decrement',chosenFix:'Conditional database update',rejectedAlternative:'JVM lock alone cannot coordinate instances',monitoring:'Failed reservations and constraint violations',reflection:'Use deterministic scheduling',followUp:''});
  const saved=await a.ok('/labs/'+incident.id+'/progress');assert.equal(saved.step,2);
});
await check('portfolio private, publish sanitized, revoke invalidates old link',async()=>{
  portfolio=await a.ok('/portfolio','POST',{contentId:incident.id,title:'Acceptance case study',explanation:'Root cause: non-atomic reservation. Fix: conditional database update. Alternative: JVM locking. Monitoring: rejected attempts.',patchSummary:'Changed reservation transaction',limitations:'SELF_REPORTED local practice only'});
  assert.ok(portfolio.id);assert.ok([403,404].includes((await b.request('/portfolio/'+portfolio.id,'PUT',{title:'intrusion'})).status));
  const published=await a.ok('/portfolio/'+portfolio.id+'/publish','POST');shareToken=published.shareToken??published.token;
  assert.ok(shareToken);const share=await visitor.ok('/shares/'+shareToken);const text=JSON.stringify(share);assert.ok(!text.includes('Private acceptance note'));assert.ok(!('solution'in share));assert.equal(share.provenance,'SELF_REPORTED');
  await a.ok('/portfolio/'+portfolio.id+'/revoke','POST');assert.equal((await visitor.request('/shares/'+shareToken)).status,404);
});
await check('learner export contains own data only',async()=>{
  const exported=await a.ok('/export');const value=JSON.stringify(exported);assert.ok(value.includes('Private acceptance note'));assert.ok(!value.includes(emailB));
});
await check('local mail adapter, reset token single use and session invalidation',async()=>{
  await a.ok('/auth/forgot-password','POST',{email:emailA});
  const mail=await a.ok('/dev/mail');const reset=mail.find(m=>m.subject==='Reset your password');assert.ok(reset);
  const token=new URL(reset.body).searchParams.get('token');assert.ok(token);
  await visitor.ok('/auth/reset-password','POST',{token,password:password+'-new'});
  assert.equal((await visitor.request('/auth/reset-password','POST',{token,password:password+'-again'})).status,400);
  assert.equal((await a.request('/auth/me')).status,401);
  assert.equal((await a.request('/auth/login','POST',{email:emailA,password})).status,401);
  await a.ok('/auth/login','POST',{email:emailA,password:password+'-new'});
  assert.ok((await a.ok('/notes')).some(n=>n.id===note.id));
});
await check('admin draft preview, validate, publish, archive and audit',async()=>{
  await admin.ok('/auth/login','POST',{email:process.env.QA_ADMIN_EMAIL??'admin@quavik.local',password:process.env.QA_ADMIN_PASSWORD??'AdminQuavik!2026'});
  const item={id:'qa-lesson-'+run,version:1,kind:'LESSON',title:'QA lesson '+run,topic:'Testing',difficulty:'Easy',minutes:15,access:'FREE',summary:'A disposable acceptance test lesson.',body:'An assertion states an observable contract.\n\nExample: assertEquals(2, sum(1, 1)).\n\nMisconception: passing one example proves all inputs correct.',prerequisites:[],hints:[],checks:[{question:'What does an assertion describe?',options:['Observable contract','A random delay'],answer:0,explanation:'It states required behavior.'}]};
  await admin.ok('/admin/content','POST',item);
  const draft=await admin.ok('/content/'+item.id);assert.equal(draft.title,item.title);
  assert.equal((await visitor.request('/content/'+item.id)).status,404);
  const validation=await admin.ok('/admin/content/'+item.id+'/validate','POST');assert.equal(validation.errors?.length??0,0);
  await admin.ok('/admin/content/'+item.id+'/publish','POST');assert.equal((await visitor.request('/content/'+item.id)).status,200);
  const revised={...item,title:item.title+' revised'};
  await admin.ok('/admin/content/'+item.id,'PUT',revised);
  const liveBeforePublish=await visitor.ok('/content/'+item.id);assert.equal(liveBeforePublish.title,item.title);assert.equal(liveBeforePublish.version,1);
  const draftPreview=await admin.ok('/admin/content/'+item.id);assert.equal(draftPreview.title,revised.title);assert.equal(draftPreview.version,2);
  await admin.ok('/admin/content/'+item.id+'/validate','POST');await admin.ok('/admin/content/'+item.id+'/publish','POST');
  const liveAfterPublish=await visitor.ok('/content/'+item.id);assert.equal(liveAfterPublish.title,revised.title);assert.equal(liveAfterPublish.version,2);
  await admin.ok('/admin/content/'+item.id+'/archive','POST');assert.equal((await visitor.request('/content/'+item.id)).status,404);
  const audit=await admin.ok('/admin/audit');assert.ok(audit.some(event=>event.contentId===item.id));
});
await check('idempotent seed import does not duplicate content versions',async()=>{
  const before=await admin.ok('/admin/import','POST');const repeated=await admin.ok('/admin/import','POST');
  assert.equal(before.totalVersions,repeated.totalVersions);assert.equal(repeated.importedItems,45);
  const catalogue=await visitor.ok('/catalogue?size=100');assert.equal(catalogue.total,45);
});
const reportDirectory=resolve(root,'backend/target/acceptance');
await mkdir(reportDirectory,{recursive:true});
await writeFile(resolve(reportDirectory,'api-acceptance.json'),JSON.stringify({timestamp:new Date().toISOString(),base,environment:'development-only',checks:evidence,externalBlocked:['Hosted isolated Java/SQL/lab execution','Real provider payment and production mail','Docker deployment']},null,2)+'\n');
const failures=evidence.filter(e=>e.status!=='PASS').length;console.log(`${evidence.length-failures}/${evidence.length} acceptance checks passed`);if(failures)process.exitCode=1;
