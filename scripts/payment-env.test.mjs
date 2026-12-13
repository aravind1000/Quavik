import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPaymentEnvironment, withoutPaymentSecrets } from './payment-env.mjs';

const base = fileURLToPath(new URL('../backend/target/payment-env-tests/', import.meta.url));
async function fixture(t) {
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, 'case-'));
  t.after(async () => {
    assert.ok(resolve(root).startsWith(resolve(base) + sep));
    await rm(root, { recursive: true, force: true });
  });
  return root;
}
test('missing payment credentials keep test checkout unavailable', async t => {
  assert.deepEqual(await loadPaymentEnvironment(await fixture(t), {}), { loaded: [], mode: 'TEST', credentialsPresent: false });
});
test('process settings take precedence over .env.local and .env without loading unrelated or obsolete secrets', async t => {
  const root = await fixture(t);
  await writeFile(join(root, '.env'), 'RAZORPAY_KEY_ID=synthetic-base\nRAZORPAY_KEY_SECRET=synthetic-secret\nRAZORPAY_WEBHOOK_SECRET=synthetic-hook\nRAZORPAY_MODE=TEST\nNODE_OPTIONS=unsafe\nSTRIPE_SECRET_KEY=obsolete\nVITE_RAZORPAY_KEY_SECRET=unsafe\n');
  await writeFile(join(root, '.env.local'), 'RAZORPAY_KEY_ID=synthetic-local\nPUBLIC_URL=http://127.0.0.1:5173\nPACK_CURRENCY=INR\n');
  const env = { RAZORPAY_KEY_SECRET: 'synthetic-process' };
  const result = await loadPaymentEnvironment(root, env);
  assert.equal(env.RAZORPAY_KEY_ID, 'synthetic-local');
  assert.equal(env.RAZORPAY_KEY_SECRET, 'synthetic-process');
  assert.equal(env.PUBLIC_URL, 'http://127.0.0.1:5173');
  assert.equal(env.PACK_CURRENCY, 'INR');
  assert.equal(env.NODE_OPTIONS, undefined);
  assert.equal(env.STRIPE_SECRET_KEY, undefined);
  assert.equal(env.VITE_RAZORPAY_KEY_SECRET, undefined);
  assert.equal(result.credentialsPresent, true);
  assert.equal(JSON.stringify(result).includes('synthetic'), false);
});
test('an explicit empty process key prevents fallback to file credentials', async t => {
  const root = await fixture(t);
  await writeFile(join(root, '.env.local'), 'RAZORPAY_KEY_ID=synthetic\nRAZORPAY_KEY_SECRET=synthetic-secret\nRAZORPAY_WEBHOOK_SECRET=synthetic-hook\n');
  const env = { RAZORPAY_KEY_ID: '' };
  assert.equal((await loadPaymentEnvironment(root, env)).credentialsPresent, false);
  assert.equal(env.RAZORPAY_KEY_ID, '');
});
test('oversized and multiline payment configuration fails without disclosing secrets', async t => {
  const root = await fixture(t);
  await writeFile(join(root, '.env.local'), 'RAZORPAY_KEY_SECRET="synthetic\nprivate"');
  await assert.rejects(loadPaymentEnvironment(root, {}), error => /invalid value/.test(error.message) && !error.message.includes('synthetic'));
  await writeFile(join(root, '.env.local'), '#'.repeat(65537));
  await assert.rejects(loadPaymentEnvironment(root, {}), /at most 64 KiB/);
});
test('live mode is never inferred from the key or an ambiguous opt-in flag', async t => {
  const root = await fixture(t);
  assert.equal((await loadPaymentEnvironment(root, { RAZORPAY_KEY_ID: 'rzp_live_synthetic' })).mode, 'TEST');
  await assert.rejects(loadPaymentEnvironment(root, { RAZORPAY_MODE: 'automatic' }), /TEST or LIVE/);
  await assert.rejects(loadPaymentEnvironment(root, { RAZORPAY_LIVE_ENABLED: 'yes' }), /true or false/);
});
test('frontend and practice builds receive no payment credentials or accidentally public payment variables', () => {
  const env = { PATH: 'native-path', NODE_ENV: 'development', RAZORPAY_KEY_ID: 'synthetic-id', RAZORPAY_KEY_SECRET: 'synthetic-secret', VITE_RAZORPAY_KEY_SECRET: 'synthetic-public-mistake', STRIPE_SECRET_KEY: 'obsolete', QUAVIK_SUBSCRIPTIONS_ENABLED: 'true' };
  assert.deepEqual(withoutPaymentSecrets(env), { PATH: 'native-path', NODE_ENV: 'development' });
  assert.equal(env.RAZORPAY_KEY_SECRET, 'synthetic-secret');
});

test('recurring subscription opt-in loads only server-side and requires an unambiguous flag', async t => {
  const root = await fixture(t);
  await writeFile(join(root, '.env.local'), 'QUAVIK_SUBSCRIPTIONS_ENABLED=true\n');
  const env = {};
  await loadPaymentEnvironment(root, env);
  assert.equal(env.QUAVIK_SUBSCRIPTIONS_ENABLED, 'true');
  assert.equal(withoutPaymentSecrets(env).QUAVIK_SUBSCRIPTIONS_ENABLED, undefined);
  await assert.rejects(loadPaymentEnvironment(root, { QUAVIK_SUBSCRIPTIONS_ENABLED: 'yes' }), /true or false/);
  const disabled = { QUAVIK_SUBSCRIPTIONS_ENABLED: 'false' };
  await loadPaymentEnvironment(root, disabled);
  assert.equal(disabled.QUAVIK_SUBSCRIPTIONS_ENABLED, 'false');
});
