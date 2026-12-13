// Trusted release operation. Never run with learner-controlled catalogue/evaluators.
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, dirname, join } from 'node:path';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const catalogue = JSON.parse(await readFile(join(root, 'content/catalogue.json'), 'utf8'));
const target = join(root, 'runner/evaluators'); await mkdir(target, {recursive:true});
let count=0;
for (const filename of await readdir(join(root, 'content/evaluators/dsa'))) {
  if (!filename.endsWith('.json')) continue;
  const source=JSON.parse(await readFile(join(root, 'content/evaluators/dsa', filename), 'utf8'));
  const item=catalogue.items.find(i=>i.id===source.contentId && i.version===source.version);
  if (!item || !Array.isArray(source.cases) || source.cases.length===0 || !item.examples?.length) throw new Error('Missing immutable evaluator for '+filename);
  await writeFile(join(target, `${item.id}-v${item.version}.json`),JSON.stringify({contentId:item.id,version:item.version,samples:item.examples.map(e=>({input:e.input,output:e.output})),tests:source.cases},null,2)+'\n');
  count++;
}
console.log(`Prepared ${count} private evaluator manifests. Do not publish runner/evaluators.`);
