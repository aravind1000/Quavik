// Runs only the two fixed, original reviewed alternatives. Never accepts uploaded source.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=path.dirname(fileURLToPath(import.meta.url)),repo=path.dirname(root);
const reportDir=path.join(root,'.verification');fs.mkdirSync(reportDir,{recursive:true});
const mavenRoot=process.env.MAVEN_HOME||path.join(repo,'backend','.tools','apache-maven-3.9.11');
const settings=path.join(repo,'backend','.tools','settings.xml');
const bootJar=fs.readdirSync(path.join(mavenRoot,'boot')).find(file=>file.startsWith('plexus-classworlds-')&&file.endsWith('.jar'));
const sha=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const results=[];
for(const id of ['the-half-finished-order','the-stale-profile']){
 const manifest=JSON.parse(fs.readFileSync(path.join(root,id,'manifest.json'),'utf8'));
 for(const approach of manifest.approaches||[]){
  if(!/^[a-z0-9-]+$/.test(approach.id)||!manifest.allowedFiles.includes(approach.permittedSource))throw new Error('Invalid trusted approach manifest');
  const reference=path.join(root,id,'reference');
  const source=path.resolve(reference,approach.file);
  if(!source.startsWith(reference+path.sep)||fs.lstatSync(source).isSymbolicLink())throw new Error('Invalid trusted approach source boundary');
  const isolated=fs.mkdtempSync(path.join(reportDir,`${id}-${approach.id}-`));
  fs.cpSync(reference,isolated,{recursive:true,filter:file=>{const relative=path.relative(reference,file);return !relative.split(path.sep).some(part=>['target','approaches'].includes(part))&&!fs.lstatSync(file).isSymbolicLink();}});
  // Check local practice tests match the independent immutable evaluator before copying any code.
  const testRelative='src/test/java/dev/quavik/lab/IncidentAcceptanceTest.java';
  const immutable=path.join(root,id,'evaluator','IncidentAcceptanceTest.java');
  if(sha(immutable)!==sha(path.join(reference,testRelative))||sha(immutable)!==sha(path.join(isolated,testRelative)))throw new Error('Reference/evaluator test source diverged');
  fs.copyFileSync(source,path.join(isolated,approach.permittedSource));
  let replaced=0;
  function checkOnlyPermitted(dir){for(const entry of fs.readdirSync(dir,{withFileTypes:true})){if(['target','approaches'].includes(entry.name))continue;const file=path.join(dir,entry.name);if(entry.isDirectory()){checkOnlyPermitted(file);continue;}const relative=path.relative(reference,file).replaceAll(path.sep,'/');if(sha(file)!==sha(path.join(isolated,relative))){if(relative!==approach.permittedSource)throw new Error('Alternate changed a non-permitted file: '+relative);replaced++;}}}
  checkOnlyPermitted(reference);if(replaced!==1)throw new Error('Expected exactly one permitted service replacement');
  const args=[...(fs.existsSync(settings)?['-s',settings]:[]),'-f',path.join(isolated,'pom.xml'),'test','-q'];
  const command=process.env.LAB_JAVA||'java';
  const commandArgs=[`-Dmaven.multiModuleProjectDirectory=${isolated}`,`-Dmaven.home=${mavenRoot}`,`-Dclassworlds.conf=${path.join(mavenRoot,'bin','m2.conf')}`,'-classpath',path.join(mavenRoot,'boot',bootJar),'org.codehaus.plexus.classworlds.launcher.Launcher',...args];
  console.log(`Checking authored alternate ${id}/${approach.id} with unchanged immutable tests ...`);
  const out=spawnSync(command,commandArgs,{encoding:'utf8',timeout:240000,maxBuffer:8*1024*1024});
  fs.writeFileSync(path.join(reportDir,`${id}-${approach.id}.log`),`${out.stdout||''}\n${out.stderr||''}`);
  const report=path.join(isolated,'target','surefire-reports','TEST-dev.quavik.lab.IncidentAcceptanceTest.xml');
  const xml=fs.existsSync(report)?fs.readFileSync(report,'utf8'):'';
  if(xml)fs.writeFileSync(path.join(reportDir,`${id}-${approach.id}.xml`),xml);
  const attrs=Object.fromEntries([...((xml.match(/<testsuite\s[^>]+>/)||[''])[0]).matchAll(/([a-z]+)="([^"]*)"/g)].map(match=>[match[1],match[2]]));
  const tests=Number(attrs.tests||0),failures=Number(attrs.failures||0),errors=Number(attrs.errors||0),skipped=Number(attrs.skipped||0);
  const passed=out.status===0&&tests===3&&failures===0&&errors===0&&skipped===0&&sha(immutable)===sha(path.join(isolated,testRelative));
  results.push({id,approach:approach.id,contentVersion:manifest.contentVersion,runnerVersion:manifest.runnerVersion,springBootVersion:manifest.springBootVersion,h2Version:manifest.h2Version,tests,failures,errors,skipped,exitCode:out.status,outcome:passed?'ALTERNATE_REFERENCE_PASS':'UNEXPECTED_OR_ENVIRONMENT_FAILURE',timestamp:new Date().toISOString(),onlySourceReplaced:approach.permittedSource,immutableTestSha256:sha(immutable),alternateSourceSha256:sha(source),isolatedProject:path.relative(repo,isolated).replaceAll(path.sep,'/'),invocation:{executable:command,args:commandArgs}});
  console.log(`${passed?'PASS':'FAIL'} ${id}/${approach.id}: tests=${tests} failures=${failures} errors=${errors}`);
  if(!passed)console.log((out.stderr||out.stdout||String(out.error)).slice(-5000));
 }
}
fs.writeFileSync(path.join(reportDir,'approach-results.json'),JSON.stringify({scope:'Trusted authored alternative reference regressions; separate from main reference totals and never learner VERIFIED evidence',results},null,2)+'\n');
if(results.length!==2||results.some(result=>result.outcome!=='ALTERNATE_REFERENCE_PASS'))process.exit(1);
console.log('PASS both reviewed alternate implementations against the same immutable contracts.');
