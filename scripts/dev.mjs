import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';
import { createServer } from 'node:net';
import {
  prepareNativeRuntimeJar,
  resolveNativeDatabase,
} from './native-runtime.mjs';
import { loadInterviewEnvironment } from './interview-env.mjs';
import { loadPaymentEnvironment, withoutPaymentSecrets } from './payment-env.mjs';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const usage = `Usage: run.cmd [both|frontend|backend]
       node scripts/dev.mjs [both|frontend|backend]

  both      Start the API, frontend and local IDE practice service (default).
  frontend  Start the frontend and local IDE practice service; no Java required.
  backend   Start only the API, using the existing native database selection.

Ctrl+C stops only the services started by this command.
Build the backend first with backend\\mvnw.cmd package; install frontend
dependencies with npm ci in frontend before its first start.`;
if (args.length === 1 && ['--help', '-h', 'help'].includes(args[0])) {
  console.log(usage);
  process.exit(0);
}
const mode = args[0] ?? 'both';
if (args.length > 1 || !['both', 'frontend', 'backend'].includes(mode)) {
  console.error(`Unknown startup mode or extra arguments.\n\n${usage}`);
  process.exit(1);
}
const withBackend = mode !== 'frontend';
const withFrontend = mode !== 'backend';
if (withBackend) {
  try {
    const payment = await loadPaymentEnvironment(root);
    console.log(payment.credentialsPresent
      ? `Razorpay ${payment.mode}: credentials loaded; the API still verifies account and checkout configuration.`
      : 'Razorpay: not configured. Add server-only Razorpay keys and webhook secret to .env.local to enable checkout.');
    const configuration = await loadInterviewEnvironment(root);
    console.log(configuration.configured
      ? 'Gemini Interview: key configured; Live/text model access and quota are checked per request.'
      : 'Gemini Interview: no provider key. Add GEMINI_API_KEY to .env.local and restart; guided practice is available.');
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
const selectedPorts = [
  ...(withBackend ? [8080] : []),
  ...(withFrontend ? [5173, 5174] : []),
];
// Never mistake another running instance for a newly started service.
for (const port of selectedPorts) {
  try {
    await new Promise((resolvePort, rejectPort) => {
      const server = createServer();
      server.once('error', rejectPort);
      server.listen({ host: '127.0.0.1', port, exclusive: true }, () =>
        server.close((error) => (error ? rejectPort(error) : resolvePort())),
      );
    });
  } catch (error) {
    console.error(
      `Cannot start ${mode}: port ${port} is unavailable (${error.code ?? 'bind failed'}). Stop the service using it or select a different mode. No existing service was stopped.`,
    );
    process.exit(1);
  }
}
const jar = join(root, 'backend/target/quavik-api-0.1.0.jar');
if (withBackend && !existsSync(jar)) {
  console.error('Build the backend first: cd backend && .\\mvnw.cmd package');
  process.exit(1);
}
if (
  withFrontend &&
  !existsSync(join(root, 'frontend/node_modules/vite/bin/vite.js'))
) {
  console.error('Install frontend dependencies first: cd frontend && npm ci');
  process.exit(1);
}
const javaCandidates = [
  ...(process.env.JAVA_HOME
    ? [
        join(
          process.env.JAVA_HOME,
          'bin',
          process.platform === 'win32' ? 'java.exe' : 'java',
        ),
      ]
    : []),
  'java',
];
const java =
  withBackend &&
  javaCandidates.find((candidate) => {
    const probe = spawnSync(candidate, ['-version'], {
      encoding: 'utf8',
      timeout: 5000,
      windowsHide: true,
    });
    return (
      probe.status === 0 &&
      /version\s+"21[.\"]/.test(probe.stderr + probe.stdout)
    );
  });
if (withBackend && !java) {
  console.error(
    'Java 21 is required. Set JAVA_HOME to a JDK 21 installation or put Java 21 on PATH.',
  );
  process.exit(1);
}
let runtime, database;
try {
  if (withBackend) {
    database = await resolveNativeDatabase(root);
    runtime = await prepareNativeRuntimeJar(root);
  }
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
const children = [];
let stopping = false;
const frontend = join(root, 'frontend');
const frontendEnvironment = withoutPaymentSecrets();
for (const args of withFrontend
  ? [
      [
        join(frontend, 'node_modules/vite/bin/vite.js'),
        'build',
        '--config',
        'vite.practice.config.ts',
      ],
      [join(frontend, 'scripts/prepare-practice.mjs')],
    ]
  : []) {
  const result = spawnSync(process.execPath, args, {
    cwd: frontend,
    env: frontendEnvironment,
    stdio: 'inherit',
    windowsHide: true,
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
function start(command, args, cwd, env = process.env) {
  const child = spawn(command, args, {
    cwd,
    env,
    stdio: 'inherit',
    shell: false,
    windowsHide: true,
  });
  const owned = { child, closed: false };
  children.push(owned);
  child.once('close', () => {
    owned.closed = true;
  });
  child.on('error', (e) => {
    console.error(e.message);
    stop(1);
  });
  child.on('exit', (code) => {
    if (!stopping) {
      console.error(
        `A selected service exited unexpectedly (code ${code ?? 'signal'}).`,
      );
      stop(code || 1);
    }
  });
  return child;
}
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  const active = children.filter((owned) => !owned.closed);
  const closed = active.map(
    ({ child }) => new Promise((done) => child.once('close', done)),
  );
  const deadline = setTimeout(() => {
    for (const owned of active) if (!owned.closed) owned.child.kill('SIGKILL');
    process.exit(code);
  }, 5000);
  for (const { child } of active) child.kill();
  Promise.all(closed).then(() => {
    clearTimeout(deadline);
    process.exit(code);
  });
}
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
if (withBackend)
  start(
    java,
    [
      '-Dspring.profiles.active=native-dev',
      '-jar',
      runtime.jarPath,
      `--spring.datasource.url=${database.url}`,
    ],
    join(root, 'backend'),
  );
if (withFrontend) {
  start(process.execPath, [join(root, 'runner/browser/server.mjs')], root, {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    NODE_ENV: 'development',
  });
  start(
    process.execPath,
    [
      join(root, 'frontend/node_modules/vite/bin/vite.js'),
      '--host',
      '127.0.0.1',
      '--port',
      '5173',
      '--strictPort',
    ],
    join(root, 'frontend'),
    frontendEnvironment,
  );
}
let ready = false;
const readinessChecks = [
  ...(withBackend
    ? [
        {
          name: 'API',
          url: 'http://127.0.0.1:8080/actuator/health/readiness',
          valid: (body) => body?.status === 'UP',
        },
      ]
    : []),
  ...(withFrontend
    ? [
        {
          name: 'Browser practice',
          url: 'http://127.0.0.1:5174/health',
          valid: (body) =>
            body?.status === 'UP' &&
            body.verified === false &&
            Array.isArray(body.runtimes) &&
            ['javascript', 'typescript', 'python', 'sql', 'java'].every(
              (runtime) => body.runtimes.includes(runtime),
            ),
        },
        {
          name: 'Frontend',
          url: 'http://127.0.0.1:5173/',
          valid: (body) =>
            typeof body === 'string' && body.includes('/src/main.tsx'),
          text: true,
        },
      ]
    : []),
];
let unavailable = readinessChecks.map((check) => check.name);
for (let i = 0; i < 120 && !stopping; i++) {
  const checks = await Promise.all(
    readinessChecks.map(async (check) => {
      try {
        const response = await fetch(check.url, {
          signal: AbortSignal.timeout(1000),
          credentials: 'omit',
          redirect: 'error',
        });
        return (
          response.ok &&
          check.valid(
            check.text ? await response.text() : await response.json(),
          )
        );
      } catch {
        return false;
      }
    }),
  );
  unavailable = readinessChecks
    .filter((_check, index) => !checks[index])
    .map((check) => check.name);
  if (unavailable.length === 0) {
    ready = true;
    break;
  }
  await new Promise((r) => setTimeout(r, 500));
}
if (ready && !stopping) {
  const lines = [`\nQuavik ${mode} mode is ready.`];
  if (withFrontend)
    lines.push(
      'Frontend: http://127.0.0.1:5173',
      'Local IDE practice: http://127.0.0.1:5174/health (unverified).',
    );
  if (withBackend)
    lines.push(
      'API ready: http://127.0.0.1:8080/actuator/health/readiness',
      `Native database: ${database.name} (${database.source}); runtime JAR ${runtime.sha256.slice(0, 12)}.`,
    );
  if (mode === 'frontend')
    lines.push(
      'The API is not started in this mode. Start it separately with run.cmd backend for account and learning data.',
    );
  lines.push('Ctrl+C stops only the services started by this command.\n');
  console.log(lines.join('\n'));
} else if (!stopping) {
  console.error(
    `${unavailable.join(', ')} did not become ready. Inspect startup errors above.`,
  );
  stop(1);
}
