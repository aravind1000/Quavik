import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../../frontend/practice/network-sw.js', import.meta.url), 'utf8');
const origin = 'http://job-12345678-1234-1234-1234-123456789abc.practice.localhost:5174';
const cdn = 'https://cjrtnc.leaningtech.com';
const paths = [
  '/5.0/loader.js','/5.0/cj3.js','/5.0/cj3.wasm','/5.0/cheerpOS.js','/5.0/cj3n21.wasm',
  '/5.0/etc/users','/5.0/etc/localtime','/5.0/21/lib/modules','/5.0/21/lib/ct.sym',
  '/5.0/21/lib/tzdb.dat','/5.0/21/lib/jfxrt.jar','/5.0/21/conf/security/java.security',
  '/5.0/21/jre/lib/cheerpj-handlers.jar','/5.0/21/jre/lib/cheerpj-awt.jar',
  '/5.0/21/jre/lib/cheerpj-jsobject.jar',
];

function harness(reply = () => new Response('asset')) {
  const handlers = new Map(), sent = [];
  let claimed = 0, skipped = 0;
  const self = {
    location: { origin },
    clients: { claim: async () => { claimed++; } },
    skipWaiting: async () => { skipped++; },
    addEventListener: (name, callback) => handlers.set(name, callback),
  };
  vm.runInNewContext(source, { self, URL, Request, Response, Headers, fetch: async request => {
    sent.push(request); return reply(request);
  } });
  return {
    sent,
    handle(request) {
      let result;
      handlers.get('fetch')({ request, respondWith: promise => { result = promise; } });
      return result;
    },
    async lifecycle() {
      for (const phase of ['install','activate']) {
        let waiting;
        handlers.get(phase)({ waitUntil: promise => { waiting = promise; } });
        await waiting;
      }
      return { claimed, skipped };
    },
  };
}

test('service worker claims clients and permits only pinned static origins/paths', async () => {
  const policy = harness();
  assert.deepEqual(await policy.lifecycle(), { claimed: 1, skipped: 1 });
  for (const path of ['/assets/worker-abc.js','/vendor/pyodide/pyodide.mjs','/config.json','/index.html','/network-sw.js','/health'])
    assert.equal((await policy.handle(new Request(origin + path))).status,200);
  for (const path of paths) assert.equal((await policy.handle(new Request(cdn + path))).status,200);
  assert.equal(policy.sent.length,21);
});

test('writes, application APIs, other jobs, proxy URLs and unlisted CDN paths never reach fetch', async () => {
  const policy = harness();
  const targets = [origin + '/api/auth/csrf',origin + '/',origin + '/private.txt',
    'http://127.0.0.1:8080/api/auth/csrf','http://job-other.practice.localhost:5174/health',
    'https://example.test/5.0/loader.js',cdn + '/5.0/proxy',cdn + '/5.0/loader.js/extra',
    cdn + '/5.1/loader.js',cdn + '/5.0/loader.js?secret=private',cdn + '/5.0/loader.js#secret',
    origin + '/vendor/asset.wasm?code=private',origin + '/vendor/%2Fapi',origin + '/assets/a%20b.js'];
  for (const target of targets) assert.equal((await policy.handle(new Request(target))).status,403,target);
  for (const method of ['POST','PUT','PATCH','DELETE','OPTIONS'])
    assert.equal((await policy.handle(new Request(cdn + paths[0], { method, body: method==='OPTIONS'?undefined:'private code' }))).status,403);
  assert.equal(policy.sent.length,0);
});

test('credential/auth headers are rejected and safe forwarding strips all other user-controlled metadata', async () => {
  const policy = harness();
  for (const header of ['Authorization','Proxy-Authorization','Cookie'])
    assert.equal((await policy.handle(new Request(cdn + paths[0], { headers: { [header]:'private' } }))).status,403);
  assert.equal(policy.sent.length,0);
  const request = new Request(cdn + '/5.0/21/lib/modules', {
    credentials:'include', referrer: origin + '/index.html',
    headers:{ Accept:'application/octet-stream',Range:'bytes=0-32767','X-Private':'secret','Accept-Language':'secret' },
  });
  assert.equal((await policy.handle(request)).status,200);
  const sent = policy.sent[0];
  assert.equal(sent.credentials,'omit');assert.equal(sent.redirect,'error');assert.equal(sent.referrer,'');
  assert.equal(sent.referrerPolicy,'no-referrer');
  assert.deepEqual([...sent.headers], [['accept','application/octet-stream'],['range','bytes=0-32767']]);
});

test('only one bounded byte range and the fixed Accept values are allowed', async () => {
  const policy = harness();
  for (const range of ['bytes=0-32767','bytes=123-','bytes=999999999999-999999999999'])
    assert.equal((await policy.handle(new Request(cdn + paths[0], { headers:{Range:range} }))).status,200);
  for (const range of ['bytes=-100','bytes=20-10','bytes=0-1,4-8','bytes=1234567890123-','x=0-100','bytes=0- 1'])
    assert.equal((await policy.handle(new Request(cdn + paths[0], { headers:{Range:range} }))).status,403,range);
  for (const accept of ['*/*','application/wasm','application/octet-stream'])
    assert.equal((await policy.handle(new Request(cdn + paths[0], { headers:{Accept:accept} }))).status,200);
  for (const accept of ['text/html','application/json','*/*;secret=private'])
    assert.equal((await policy.handle(new Request(cdn + paths[0], { headers:{Accept:accept} }))).status,403,accept);
});

test('legacy CDN scripts use CORS to retain redirect:error while local modes are preserved', async () => {
  const cors = { type:'cors',status:200,redirected:false };
  const policy = harness(request => {
    // This is the browser Fetch invariant that the initial opaque-response mock missed.
    if(new URL(request.url).origin!==origin && request.mode==='no-cors' && request.redirect!=='follow')
      throw new TypeError('Cross-origin no-cors requires redirect follow');
    return cors;
  });
  assert.equal(await policy.handle(new Request(cdn + paths[0], {mode:'no-cors'})),cors);
  assert.equal(policy.sent[0].mode,'cors');
  assert.equal(policy.sent[0].redirect,'error');
  await policy.handle(new Request(origin + '/assets/worker.js',{mode:'no-cors'}));
  assert.equal(policy.sent[1].mode,'no-cors');
  assert.equal(policy.sent[1].credentials,'omit');
  assert.equal((await harness(() => new Response(null,{status:302,headers:{Location:'https://example.test'}})).handle(new Request(cdn + paths[0]))).status,502);
  assert.equal((await harness(() => { throw new Error('private transport detail'); }).handle(new Request(cdn + paths[0]))).status,502);
});
