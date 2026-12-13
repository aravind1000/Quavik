import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {incidentDefinitions} from '../content/incidents.mjs';
const root=path.dirname(fileURLToPath(import.meta.url));
const repo=path.dirname(root);
const tool=process.env.MAVEN_HOME?path.join(process.env.MAVEN_HOME,'bin',process.platform==='win32'?'mvn.cmd':'mvn'):path.join(repo,'backend','.tools','apache-maven-3.9.11','bin',process.platform==='win32'?'mvn.cmd':'mvn');
const settings=path.join(repo,'backend','.tools','settings.xml');
const reportDir=path.join(root,'.verification');fs.mkdirSync(reportDir,{recursive:true});
const selection=new Set(process.argv.slice(2).filter(arg=>arg.startsWith('--lab=')).map(arg=>arg.slice('--lab='.length)));
if([...selection].some(id=>!incidentDefinitions.some(meta=>meta.id===id)))throw new Error('Unknown authored lab selection');
const previous=selection.size&&fs.existsSync(path.join(reportDir,'results.json'))?JSON.parse(fs.readFileSync(path.join(reportDir,'results.json'),'utf8')).results:[];
const results=previous.filter(result=>!selection.has(result.id));
const expectedFailure={
 'the-last-seat':'one physical seat must have exactly one winner',
 'the-slow-catalogue':'at most two SELECT calls expected; actual=21',
 'the-half-finished-order':'failed checkout left an order',
 'the-stale-profile':'API must reflect renamed row',
 'the-retry-spiral':'total budget includes initial call'
};
for(const meta of incidentDefinitions.filter(meta=>!selection.size||selection.has(meta.id))){
 for(const variant of ['starter','reference']){
  const dir=path.join(root,meta.id,variant),pom=path.join(dir,'pom.xml');
  const report=path.join(dir,'target','surefire-reports','TEST-dev.quavik.lab.IncidentAcceptanceTest.xml');
  fs.rmSync(report,{force:true}); // A failed compilation must never reuse an earlier test report.
  // Only fixed, trusted authored projects are executed. This command never accepts learner source.
  // Clean authored build outputs so renamed packages cannot leave stale test classes behind.
  const args=[...(fs.existsSync(settings)?['-s',settings]:[]),'-f',pom,'clean','test','-q'];
  console.log(`Checking authored ${meta.id}/${variant} ...`);
  const mavenRoot=path.dirname(path.dirname(tool));
  const bootJar=fs.readdirSync(path.join(mavenRoot,'boot')).find(x=>x.startsWith('plexus-classworlds-')&&x.endsWith('.jar'));
  const command=process.env.LAB_JAVA||'java';
  const commandArgs=[`-Dmaven.multiModuleProjectDirectory=${dir}`,`-Dmaven.home=${mavenRoot}`,`-Dclassworlds.conf=${path.join(mavenRoot,'bin','m2.conf')}`,'-classpath',path.join(mavenRoot,'boot',bootJar),'org.codehaus.plexus.classworlds.launcher.Launcher',...args];
  const out=spawnSync(command,commandArgs,{encoding:'utf8',timeout:240000,maxBuffer:8*1024*1024});
  fs.writeFileSync(path.join(reportDir,`${meta.id}-${variant}.log`),`${out.stdout||''}\n${out.stderr||''}`);
  const xml=fs.existsSync(report)?fs.readFileSync(report,'utf8'):'';
  if(xml)fs.writeFileSync(path.join(reportDir,`${meta.id}-${variant}.xml`),xml);
  const attrs=Object.fromEntries([...((xml.match(/<testsuite\s[^>]+>/)||[''])[0]).matchAll(/([a-z]+)="([^"]*)"/g)].map(m=>[m[1],m[2]]));
  const tests=Number(attrs.tests||0),failures=Number(attrs.failures||0),errors=Number(attrs.errors||0),skipped=Number(attrs.skipped||0);
  const intendedFailure=variant==='starter'&&out.status!==0&&tests>=2&&failures>0&&errors===0&&skipped===0&&xml.includes('org.opentest4j.AssertionFailedError')&&xml.includes(expectedFailure[meta.id]);
  const passed=variant==='reference'&&out.status===0&&tests>=2&&failures===0&&errors===0&&skipped===0;
  const ok=intendedFailure||passed;
  const manifest=JSON.parse(fs.readFileSync(path.join(root,meta.id,'manifest.json'),'utf8'));
  const result={id:meta.id,variant,contentVersion:manifest.contentVersion,runnerVersion:manifest.runnerVersion,springBootVersion:manifest.springBootVersion,h2Version:manifest.h2Version,tests,failures,errors,skipped,exitCode:out.status,outcome:ok?(variant==='starter'?'INTENDED_BASELINE_ASSERTION_FAILURE':'REFERENCE_PASS'):'UNEXPECTED_OR_ENVIRONMENT_FAILURE',timestamp:new Date().toISOString(),equivalentMavenCommand:`mvn ${args.join(' ')}`,invocation:{executable:command,args:commandArgs}};results.push(result);console.log(`${ok?'PASS':'FAIL'} ${meta.id}/${variant}: tests=${tests} failures=${failures} errors=${errors}`);
  if(!ok)console.log((out.stderr||out.stdout||String(out.error)).slice(-5000));
 }
}
fs.writeFileSync(path.join(reportDir,'results.json'),JSON.stringify({scope:'Trusted authored local Spring/H2 regressions only; Last Seat includes two independent local JVMs. Not hosted learner execution or PostgreSQL/multi-host proof',verifiedNow:selection.size?[...selection]:incidentDefinitions.map(meta=>meta.id),retainedUnchanged:selection.size?incidentDefinitions.filter(meta=>!selection.has(meta.id)).map(meta=>meta.id):[],results},null,2)+'\n');
if(results.some(x=>x.outcome==='UNEXPECTED_OR_ENVIRONMENT_FAILURE'))process.exit(1);
console.log(`PASS ${selection.size?'selected authored labs '+[...selection].join(', '):'all five authored labs'}: intended buggy baselines and maintained references, including follow-ups. These are authored local regressions, not learner VERIFIED reports.`);
