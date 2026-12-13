import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, rm, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { LIMITS, safeOutcome, validateJob } from './protocol.mjs';

const MAIN = `import java.nio.charset.StandardCharsets;
public final class Main {
  public static void main(String[] args) throws Exception {
    String input = new String(System.in.readAllBytes(), StandardCharsets.UTF_8);
    String result = Solution.solve(input);
    if (result != null) System.out.print(result);
  }
}`;

export function assertConfiguration(env) {
  if (String(env.NODE_ENV).toLowerCase().includes('prod') || String(env.SPRING_PROFILES_ACTIVE).toLowerCase().includes('prod')) throw new Error('Development Docker runner is forbidden in production. Provision an independently reviewed sandbox worker.');
  if (env.NODE_ENV !== 'development') throw new Error('Explicit NODE_ENV=development is required');
  if (env.QUAVIK_DEV_EXECUTION !== 'explicitly-enabled') throw new Error('Development execution is disabled');
  if (!/^sha256:[0-9a-f]{64}$/.test(env.EVALUATOR_IMAGE_ID ?? '')) throw new Error('Set a prebuilt immutable local evaluator image SHA256 ID');
  return env.EVALUATOR_IMAGE_ID;
}

export function dockerArgs(name, image, workspace, command, readonly = false) {
  return ['run', '--rm', '--name', name, '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--user', '10001:10001', '--cpus', '0.5', '--memory', '256m', '--memory-swap', '256m', '--pids-limit', '64', '--ulimit', 'nofile=64:64', '--tmpfs', '/tmp:rw,noexec,nosuid,size=64m,uid=10001,gid=10001', '--mount', `type=bind,source=${workspace},target=/work${readonly ? ',readonly' : ''}`, '--workdir', '/work', '-i', image, ...command];
}

function command(args, stdin, timeoutMs, outputLimit = LIMITS.outputBytes, signal) {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', args, { shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '', bytes = 0, exceeded = false, timedOut = false, cancelled = false;
    const abort = () => { cancelled = true; child.kill(); };
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
    const append = (chunk, isError) => {
      bytes += chunk.length;
      if (bytes > outputLimit) { exceeded = true; child.kill(); return; }
      if (isError) err += chunk.toString('utf8'); else out += chunk.toString('utf8');
    };
    child.stdout.on('data', c => append(c, false)); child.stderr.on('data', c => append(c, true));
    child.on('error', e => { clearTimeout(timer); signal?.removeEventListener('abort', abort); reject(e); });
    child.on('close', code => { clearTimeout(timer); signal?.removeEventListener('abort', abort); resolve({ code, out, err, timedOut, exceeded, cancelled }); });
    child.stdin.on('error', () => {}); child.stdin.end(stdin ?? '');
  });
}

export async function evaluateJava(rawJob, evaluator, env = process.env, signal) {
  const job = validateJob(rawJob), image = assertConfiguration(env);
  if (!evaluator || evaluator.contentId !== job.contentId || evaluator.version !== job.contentVersion) throw new Error('Immutable evaluator version unavailable');
  const tests = job.mode === 'SAMPLES' ? evaluator.samples : evaluator.tests;
  if (!Array.isArray(tests) || tests.length < 1 || tests.length > 100 || tests.some(t => typeof t.input !== 'string' || typeof t.output !== 'string' || Buffer.byteLength(t.input) > 65536)) throw new Error('Invalid trusted evaluator');
  const workspace = await mkdtemp(join(tmpdir(), 'lr-job-'));
  const containers = [];
  let passed = 0;
  const execute = async (cmd, input, timeout, readOnly) => {
    const name = `lr-${randomUUID()}`; containers.push(name);
    const result = await command(dockerArgs(name, image, workspace, cmd, readOnly), input, timeout, LIMITS.outputBytes, signal);
    // docker CLI termination alone does not guarantee container termination.
    await command(['rm', '-f', name], '', 5000).catch(() => {});
    return result;
  };
  try {
    await chmod(workspace, 0o777);
    await writeFile(join(workspace, 'Solution.java'), job.files[0].content, { mode: 0o644, flag: 'wx' });
    await writeFile(join(workspace, 'Main.java'), MAIN, { mode: 0o644, flag: 'wx' });
    const compiled = await execute(['javac', '-J-Xmx128m', '-proc:none', '--release', '21', '-d', '/work', 'Solution.java', 'Main.java'], '', LIMITS.compileMs, false);
    if (compiled.cancelled) return safeOutcome('INFRASTRUCTURE_ERROR', 0, tests.length, { message: 'Execution cancelled after lease loss' });
    if (compiled.timedOut) return safeOutcome('TIMEOUT', 0, tests.length, { stage: 'compilation' });
    if (compiled.code === 125 || compiled.code === 126 || compiled.code === 127) return safeOutcome('INFRASTRUCTURE_ERROR', 0, tests.length);
    if (compiled.code !== 0 || compiled.exceeded) return safeOutcome('COMPILE_ERROR', 0, tests.length, { message: 'Compilation failed. Check the Solution.solve(String) signature and Java 21 syntax.' });
    for (let index = 0; index < tests.length; index++) {
      if (signal?.aborted) return safeOutcome('INFRASTRUCTURE_ERROR', passed, tests.length, { message: 'Execution cancelled after lease loss' });
      const result = await execute(['java', '-Xmx128m', '-XX:ActiveProcessorCount=1', '-cp', '/work', 'Main'], tests[index].input, LIMITS.runMs, true);
      if (result.cancelled) return safeOutcome('INFRASTRUCTURE_ERROR', passed, tests.length, { message: 'Execution cancelled after lease loss' });
      if (result.timedOut) return safeOutcome('TIMEOUT', passed, tests.length, { test: index + 1 });
      if ([125, 126, 127].includes(result.code)) return safeOutcome('INFRASTRUCTURE_ERROR', passed, tests.length);
      if (result.code !== 0 || result.exceeded) return safeOutcome('RUNTIME_ERROR', passed, tests.length, { test: index + 1, message: result.exceeded ? 'Output limit exceeded' : 'Program exited with an error' });
      if (result.out.replace(/\r\n/g, '\n').trim() !== tests[index].output.replace(/\r\n/g, '\n').trim()) return safeOutcome('WRONG_ANSWER', passed, tests.length, { test: index + 1 });
      passed++;
    }
    return safeOutcome(job.mode === 'SAMPLES' ? 'SAMPLES_PASSED' : 'ACCEPTED', passed, tests.length, { contentVersion: job.contentVersion, provenance: job.mode === 'SAMPLES' ? 'SAMPLES_ONLY' : 'VERIFIED' });
  } catch {
    return safeOutcome('INFRASTRUCTURE_ERROR', passed, tests.length, { message: 'Evaluator infrastructure unavailable' });
  } finally {
    await Promise.allSettled(containers.map(name => command(['rm', '-f', name], '', 5000)));
    await rm(workspace, { recursive: true, force: true });
  }
}
