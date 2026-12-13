// The five lab POMs share an identical declared dependency graph. Only IDs and
// Last Seat's loopback-only Surefire setting differ. Query public coordinates only.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.dirname(fileURLToPath(import.meta.url));
await mkdir(path.join(root,'.verification'),{recursive:true});
const mainLock=await readFile(path.resolve(root,'../backend/dependency-lock.txt'),'utf8');
const main=new Set([...mainLock.matchAll(/([\w.-]+):([\w.-]+):jar:(?:[^: \r\n]+:)?([^: \r\n]+):(compile|runtime|test)/g)].map(match=>`${match[1]}:${match[2]}@${match[3]}`));
const mainReport=JSON.parse(await readFile(path.resolve(root,'../docs/reports/maven-osv-audit.json'),'utf8'));
if(main.size<10||mainReport.status!=='COMPLETE'||!mainReport.paginationComplete||mainReport.findings.length)throw new Error('Current main dependency graph needs its own complete zero-advisory audit first');
const labIds=['the-last-seat','the-slow-catalogue','the-half-finished-order','the-stale-profile','the-retry-spiral'];
let declaration;
for(const id of labIds)for(const variant of ['starter','reference']){
 const pom=await readFile(path.join(root,id,variant,'pom.xml'),'utf8');
 const current=[pom.match(/<parent>[\s\S]*?<\/parent>/)?.[0],pom.match(/<properties>[\s\S]*?<\/properties>/)?.[0],pom.match(/<dependencies>[\s\S]*?<\/dependencies>/)?.[0]].join('').replace(/\s/g,'');
 if(!declaration)declaration=current;else if(current!==declaration)throw new Error('Lab dependency declarations diverged; resolve and audit each differing graph');
}
const tree=JSON.parse(await readFile(path.join(root,'dependency-lock.json'),'utf8'));
const unique=new Map();
function visit(node){if(node.groupId&&node.artifactId&&node.version&&node.groupId!=='dev.quavik.labs')unique.set(`${node.groupId}:${node.artifactId}@${node.version}`,{package:{ecosystem:'Maven',name:`${node.groupId}:${node.artifactId}`},version:node.version,scope:node.scope});for(const child of node.children||[])visit(child);}
visit(tree);
const additional=[...unique].filter(([key])=>!main.has(key)).map(([,value])=>value);
let pending=additional.map(({scope,...query},index)=>({query,index}));const findings=additional.map(()=>new Map());
try{
 for(let page=0;pending.length&&page<5;page++){
  const response=await fetch('https://api.osv.dev/v1/querybatch',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({queries:pending.map(row=>row.query)}),signal:AbortSignal.timeout(25000)});
  if(!response.ok)throw new Error('OSV HTTP '+response.status);const body=await response.json();if(!Array.isArray(body.results)||body.results.length!==pending.length)throw new Error('Unexpected OSV response');
  const next=[];body.results.forEach((result,index)=>{for(const vulnerability of result.vulns||[])findings[pending[index].index].set(vulnerability.id,vulnerability);if(result.next_page_token)next.push({index:pending[index].index,query:{...pending[index].query,page_token:result.next_page_token}})});pending=next;
 }
 if(pending.length)throw new Error('OSV pagination limit exceeded');
 const affected=additional.flatMap((pkg,index)=>findings[index].size?[{...pkg,vulnerabilities:[...findings[index].values()]}]:[]);
 const report={timestamp:new Date().toISOString(),status:'COMPLETE',springBootVersion:'4.1.2',h2Version:'2.3.232',source:'https://api.osv.dev/v1/querybatch',scope:'Shared lab Maven dependency graph; test dependencies included; no OS/JVM/container scan',labCoordinates:unique.size,inCurrentMainGraph:unique.size-additional.length,additionalCoordinatesChecked:additional.length,mainAuditTimestamp:mainReport.timestamp,paginationComplete:true,additionalCoordinates:additional,findings:affected};
 await writeFile(path.join(root,'.verification/lab-maven-osv-audit.json'),JSON.stringify(report,null,2)+'\n');
 console.log(`${unique.size} lab coordinates: ${report.inCurrentMainGraph} already in zero-advisory main graph; ${additional.length} additional coordinates checked; ${affected.length} advisory packages.`);if(affected.length)process.exitCode=1;
}catch(error){await writeFile(path.join(root,'.verification/lab-maven-osv-audit.json'),JSON.stringify({timestamp:new Date().toISOString(),status:'UNAVAILABLE',message:error.message},null,2)+'\n');console.error(error.message);process.exitCode=2;}
