import { mkdir, writeFile } from 'node:fs/promises';

const web = new URL(process.env.QUAVIK_WEB_URL ?? 'http://127.0.0.1:5173');
const api = new URL(process.env.QUAVIK_API_URL ?? 'http://127.0.0.1:8080');
const checks = [
  ['frontend', new URL('/', web), 'html'],
  ['sameOriginReadiness', new URL('/api/health/ready', web), 'health'],
  ['apiHealth', new URL('/actuator/health', api), 'health'],
  ['readiness', new URL('/actuator/health/readiness', api), 'health'],
  ['config', new URL('/api/config', api), 'config'],
  ['catalogue', new URL('/api/catalogue', api), 'catalogue'],
  ['openapi', new URL('/api/openapi', api), 'openapi'],
];

const results = await Promise.all(checks.map(async ([name, url, kind]) => {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
    const data = kind === 'html' ? await response.text() : await response.json();
    let body;
    let valid = response.ok;
    if (kind === 'html') {
      body = { htmlDocument: /<!doctype html>/i.test(data), appRoot: data.includes('id="root"') };
      valid &&= body.htmlDocument && body.appRoot;
    } else if (kind === 'health') {
      body = data;
      valid &&= data.status === 'UP';
    } else if (kind === 'config') {
      const { name, tagline, development, executionAvailable, paymentAvailable, aiAvailable } = data;
      body = { name, tagline, development, executionAvailable, paymentAvailable, aiAvailable };
      valid &&= typeof name === 'string' && typeof executionAvailable === 'boolean';
    } else if (kind === 'catalogue') {
      body = { total: data.total, pageItems: data.items?.length };
      valid &&= Number.isInteger(data.total) && Array.isArray(data.items);
    } else {
      const missingPathParameters = [];
      for (const [path, operations] of Object.entries(data.paths ?? {})) {
        for (const [method, operation] of Object.entries(operations)) {
          if (!['get', 'post', 'put', 'patch', 'delete', 'head', 'options'].includes(method)) continue;
          const parameters = [...(operations.parameters ?? []), ...(operation.parameters ?? [])];
          for (const [, parameter] of path.matchAll(/\{([^}]+)\}/g)) {
            if (!parameters.some(p => p.in === 'path' && p.name === parameter && p.required)) {
              missingPathParameters.push(`${method.toUpperCase()} ${path}: ${parameter}`);
            }
          }
        }
      }
      body = { openapi: data.openapi, pathCount: Object.keys(data.paths ?? {}).length, missingPathParameters };
      valid &&= typeof data.openapi === 'string' && body.pathCount > 0 && !missingPathParameters.length;
    }
    return { name, url: url.href, status: response.status, valid, body };
  } catch (error) {
    return { name, url: url.href, valid: false, error: error.name };
  }
}));

const report = { checkedAt: new Date().toISOString(), results };
await mkdir(new URL('../backend/target/health/', import.meta.url), {recursive:true});
await writeFile(new URL('../backend/target/health/health.json', import.meta.url), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
if (results.some(result => !result.valid)) process.exitCode = 1;
