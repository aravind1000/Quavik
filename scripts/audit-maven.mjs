// Queries only public dependency coordinates. No source, learner data, credentials or paths leave the machine.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const reportPath=resolve(root,'docs/reports/maven-osv-audit.json');
const unique=new Map();
for(const row of (await readFile(resolve(root,'backend/dependency-lock.txt'),'utf8')).split(/\r?\n/)){
  const match=row.match(/([\w.-]+):([\w.-]+):jar:(?:[^: ]+:)?([^: ]+):(compile|runtime|test)/);
  if(match)unique.set(`${match[1]}:${match[2]}@${match[3]}`,{package:{ecosystem:'Maven',name:`${match[1]}:${match[2]}`},version:match[3],scope:match[4]});
}
if(unique.size<10)throw new Error('Resolved Maven dependency tree is missing or invalid');
const packages=[...unique.values()];const results=packages.map(()=>new Map());
let pending=packages.map(({scope,...query},index)=>({query,index}));
try{
  for(let page=0;pending.length&&page<5;page++){
    const response=await fetch('https://api.osv.dev/v1/querybatch',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({queries:pending.map(p=>p.query)}),signal:AbortSignal.timeout(25000)});
    if(!response.ok)throw new Error('OSV HTTP '+response.status);
    const body=await response.json();
    if(!Array.isArray(body.results)||body.results.length!==pending.length)throw new Error('Unexpected advisory response');
    const next=[];
    body.results.forEach((result,index)=>{
      for(const vuln of result.vulns??[])results[pending[index].index].set(vuln.id,vuln);
      if(result.next_page_token)next.push({index:pending[index].index,query:{...pending[index].query,page_token:result.next_page_token}});
    });
    pending=next;
  }
  if(pending.length)throw new Error('Advisory pagination exceeded safety limit');
  const findings=packages.flatMap((pkg,index)=>results[index].size?[{...pkg,vulnerabilities:[...results[index].values()]}]:[]);
  const report={timestamp:new Date().toISOString(),status:'COMPLETE',source:'https://api.osv.dev/v1/querybatch',packagesChecked:packages.length,paginationComplete:true,findings,scope:'Public advisory coordinate query. Includes test dependencies. Findings need application-context triage; does not scan OS/container/JVM binaries.'};
  await mkdir(dirname(reportPath),{recursive:true});await writeFile(reportPath,JSON.stringify(report,null,2)+'\n');
  console.log(`${packages.length} Maven packages checked; ${findings.length} packages have advisory records. See docs/reports/maven-osv-audit.json and docs/dependency-security.md.`);
  for(const item of findings)console.log(`${item.package.name}@${item.version}: ${item.vulnerabilities.map(v=>v.id).join(', ')}`);
  if(findings.length)process.exitCode=1;
}catch(error){
  await mkdir(dirname(reportPath),{recursive:true});await writeFile(reportPath,JSON.stringify({timestamp:new Date().toISOString(),status:'UNAVAILABLE',packagesChecked:0,message:error.message},null,2)+'\n');
  console.error('Advisory check unavailable: '+error.message);process.exitCode=2;
}
