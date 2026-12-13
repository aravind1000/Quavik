import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

/** Resolve one declared trusted authoring runtime, never whichever cached JAR sorts first. */
export function resolveH2(contentRoot,environment=process.env){
 if(environment.H2_JAR){
  const jar=path.resolve(environment.H2_JAR);
  if(!fs.existsSync(jar)||!fs.statSync(jar).isFile())throw new Error(`BLOCKED SQL authored-reference execution: H2_JAR does not name an existing file: ${jar}`);
  return {jar,version:path.basename(jar).match(/^h2-(.+)\.jar$/)?.[1]||'EXPLICIT_OVERRIDE',source:'H2_JAR override'};
 }
 const lock=path.resolve(contentRoot,'../backend/dependency-lock.txt');
 if(!fs.existsSync(lock))throw new Error('BLOCKED SQL authored-reference execution: backend/dependency-lock.txt is missing. Generate the resolved backend dependency lock or set H2_JAR.');
 const declared=[...fs.readFileSync(lock,'utf8').matchAll(/com\.h2database:h2:jar:([^:\s]+):runtime\b/g)].map(match=>match[1]);
 const versions=[...new Set(declared)];
 if(versions.length!==1)throw new Error('BLOCKED SQL authored-reference execution: backend/dependency-lock.txt must declare exactly one com.h2database:h2:jar:<version>:runtime.');
 const version=versions[0],jar=path.resolve(contentRoot,`../backend/.m2/com/h2database/h2/${version}/h2-${version}.jar`);
 if(!fs.existsSync(jar)||!fs.statSync(jar).isFile())throw new Error(`BLOCKED SQL authored-reference execution: locked H2 ${version} is unavailable at ${jar}. Resolve backend dependencies or set H2_JAR to that trusted runtime.`);
 return {jar,version,source:'backend/dependency-lock.txt'};
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{console.log(JSON.stringify(resolveH2(path.dirname(fileURLToPath(import.meta.url)))));}
 catch(error){console.error(error.message);process.exitCode=2;}
}
