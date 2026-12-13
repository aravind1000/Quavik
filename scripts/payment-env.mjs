import { lstat, readFile, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseEnv } from 'node:util';

const allowed = new Set([
  'RAZORPAY_KEY_ID',
  'RAZORPAY_KEY_SECRET',
  'RAZORPAY_WEBHOOK_SECRET',
  'RAZORPAY_MODE',
  'RAZORPAY_LIVE_ENABLED',
  'QUAVIK_SUBSCRIPTIONS_ENABLED',
  'PUBLIC_URL',
  'COOKIE_SECURE',
  'PACK_PRICE',
  'PACK_CURRENCY',
]);

export function withoutPaymentSecrets(env = process.env) {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !/^(?:VITE_)?(?:RAZORPAY_|STRIPE_|GEMINI_|OPENAI_|GOOGLE_API_KEY|QUAVIK_SUBSCRIPTIONS_)/i.test(key)));
}

// Native backend configuration only. The isolated practice service has its own secret-free env.
export async function loadPaymentEnvironment(root, env = process.env) {
  const directory = await realpath(resolve(root));
  const loaded = [];
  for (const filename of ['.env.local', '.env']) {
    const path = join(directory, filename);
    let info;
    try {
      info = await lstat(path);
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw new Error('Cannot read local payment configuration. Check file permissions.');
    }
    if (!info.isFile() || info.isSymbolicLink() || info.size > 65536 || (await realpath(path)) !== path)
      throw new Error('Local payment configuration must be a regular file inside this project, at most 64 KiB.');
    const values = parseEnv(await readFile(path, 'utf8'));
    for (const key of allowed) {
      if (Object.hasOwn(env, key) || !Object.hasOwn(values, key)) continue;
      const value = values[key];
      if (value.length > 16384 || /[\r\n\0]/.test(value))
        throw new Error('Local payment configuration contains an invalid value.');
      env[key] = value;
    }
    loaded.push(filename);
  }
  const mode = env.RAZORPAY_MODE || 'TEST';
  if (!['TEST', 'LIVE'].includes(mode))
    throw new Error('RAZORPAY_MODE must be TEST or LIVE.');
  if (env.RAZORPAY_LIVE_ENABLED && !['true', 'false'].includes(env.RAZORPAY_LIVE_ENABLED))
    throw new Error('RAZORPAY_LIVE_ENABLED must be true or false.');
  if (env.QUAVIK_SUBSCRIPTIONS_ENABLED && !['true', 'false'].includes(env.QUAVIK_SUBSCRIPTIONS_ENABLED))
    throw new Error('QUAVIK_SUBSCRIPTIONS_ENABLED must be true or false.');
  return {
    loaded,
    mode,
    credentialsPresent: ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET'].every(key => Boolean(env[key]?.trim())),
  };
}
