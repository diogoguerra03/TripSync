#!/usr/bin/env node
// Cross-platform dev helper behind the root Makefile. Node is already required for the frontend,
// so this adds no dependencies. Usage: node scripts/dev.mjs <command> [tag]
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BACKEND = path.join(ROOT, 'backend');
const FRONTEND = path.join(ROOT, 'frontend');
const IS_WIN = process.platform === 'win32';
const REQUIRED_JAVA = 21;
const TAGS = ['web', 'android', 'ios'];

const HELP = `TripSync - available commands

  make help                      Show this help
  make run                       Start Spring Boot and Expo Web together (Ctrl+C stops both)
  make run-backend               Start Spring Boot only (http://localhost:8080)
  make run-frontend TAG=web      Start Expo Web only (default)
  make run-frontend TAG=android  Start Expo for Android
  make run-frontend TAG=ios      Start Expo for iOS
  make test                      Run frontend (Jest) and backend (Maven) tests
  make lint                      Run frontend lint and TypeScript checks
  make build                     Build the backend jar and export the frontend for Web
  make seed-check | seed-approve | seed | seed-remove | seed-reset
                                 Local demo data (see README; needs SEED_DB, SEED_DB_USER, SEED_USER_EMAIL)
`;

function die(message, code = 1) {
  console.error(`\n[tripsync] ${message}`);
  process.exit(code);
}

// ---- Preconditions ---------------------------------------------------------------------------

function javaMajor() {
  const home = process.env.JAVA_HOME;
  const bin = home ? path.join(home, 'bin', IS_WIN ? 'java.exe' : 'java') : 'java';
  if (home && !existsSync(bin)) die(`JAVA_HOME points to a missing JDK: ${home}`);
  const res = spawnSync(bin, ['-version'], { encoding: 'utf8' });
  if (res.error) die('Java not found. Install JDK 21 and set JAVA_HOME (or put it on PATH).');
  const match = /version "(\d+)(?:\.(\d+))?/.exec(`${res.stderr}${res.stdout}`);
  if (!match) die('Could not determine the Java version.');
  // Legacy "1.8" style versions report major 1.
  return match[1] === '1' ? Number(match[2]) : Number(match[1]);
}

function requireBackend() {
  const major = javaMajor();
  if (major < REQUIRED_JAVA) {
    die(
      `Java ${REQUIRED_JAVA}+ is required, found ${major}` +
        `${process.env.JAVA_HOME ? ` (JAVA_HOME=${process.env.JAVA_HOME})` : ' on PATH; set JAVA_HOME to a JDK 21'}.`,
    );
  }
  if (!existsSync(path.join(ROOT, '.env'))) {
    console.warn('[tripsync] warning: .env not found at repo root (cp .env.example .env). Backend may fail to start.');
  }
}

function requireFrontend() {
  const probe = spawnSync('pnpm --version', { shell: true, encoding: 'utf8' });
  if (probe.error || probe.status !== 0) die('pnpm not found. Install it (`corepack enable`) and retry.');
  if (!existsSync(path.join(FRONTEND, 'node_modules'))) {
    die('Frontend dependencies missing. Run: cd frontend && pnpm install');
  }
}

// ---- Task definitions ------------------------------------------------------------------------

const mvnw = () => (IS_WIN ? 'mvnw.cmd' : './mvnw');
const mvn = (...goals) => ({ name: 'backend', cwd: BACKEND, cmd: mvnw(), args: ['-B', ...goals] });
const pnpm = (name, ...args) => ({ name, cwd: FRONTEND, cmd: 'pnpm', args });

const frontendStart = (tag) =>
  pnpm('frontend', 'exec', 'expo', 'start', ...(tag === 'web' ? ['--web'] : [`--${tag}`]));

// Spring Boot reads ../.env itself (application.yml) when started from backend/.
const backendRun = () => ({ name: 'backend', cwd: BACKEND, cmd: mvnw(), args: ['spring-boot:run'] });

// ---- Process handling ------------------------------------------------------------------------

function spawnTask(task, { prefix = false } = {}) {
  // On Windows .cmd shims (mvnw.cmd, pnpm.cmd) need a shell; args are fixed literals, never user input.
  const child = spawn(...(IS_WIN ? [[task.cmd, ...task.args].join(' ')] : [task.cmd, task.args]), {
    cwd: task.cwd,
    shell: IS_WIN,
    detached: !IS_WIN, // own process group on POSIX so the whole tree can be signalled
    stdio: prefix ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    env: { ...process.env, ...(prefix ? { FORCE_COLOR: '1' } : {}) },
  });
  if (prefix) {
    const tag = `[${task.name}]`.padEnd(11);
    for (const [stream, out] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
      let buf = '';
      stream.on('data', (chunk) => {
        buf += chunk.toString();
        const lines = buf.split(/\r?\n/);
        buf = lines.pop();
        for (const line of lines) out.write(`${tag}${line}\n`);
      });
      stream.on('end', () => buf && out.write(`${tag}${buf}\n`));
    }
  }
  return child;
}

function killTree(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (IS_WIN) {
      spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      process.kill(-child.pid, 'SIGTERM'); // negative pid = whole process group
    }
  } catch {
    /* already gone */
  }
}

function forceKillTree(child) {
  if (IS_WIN || child.exitCode !== null || child.signalCode !== null) return;
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    /* already gone */
  }
}

function exitCodeOf(code, signal) {
  if (code !== null) return code;
  return signal ? 128 : 1;
}

/** Run tasks one after another; stop at the first failure and return its exit code. */
async function runSequence(tasks) {
  for (const task of tasks) {
    console.log(`\n[tripsync] > ${task.name}: ${task.cmd} ${task.args.join(' ')}`);
    const child = spawnTask(task);
    const onSignal = () => {
      killTree(child);
      process.exit(130);
    };
    process.once('SIGINT', onSignal);
    process.once('SIGTERM', onSignal);
    const code = await new Promise((resolve) => {
      child.on('error', (err) => {
        console.error(`[tripsync] failed to start ${task.cmd}: ${err.message}`);
        resolve(1);
      });
      child.on('exit', (c, s) => resolve(exitCodeOf(c, s)));
    });
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
    if (code !== 0) die(`${task.name} step failed (exit code ${code}).`, code);
  }
}

/** Run tasks concurrently; if any stops, stop the rest and exit with that task's code. */
function runTogether(tasks) {
  const children = [];
  let shuttingDown = false;

  const shutdown = (code) => {
    if (shuttingDown) return;
    shuttingDown = true;
    children.forEach(killTree);
    // Escalate if something ignores SIGTERM, then exit once everything is gone.
    const timer = setTimeout(() => {
      children.forEach(forceKillTree);
      process.exit(code);
    }, 8000);
    Promise.all(children.map((c) => new Promise((r) => (c.exitCode !== null || c.signalCode !== null ? r() : c.once('exit', r))))).then(() => {
      clearTimeout(timer);
      process.exit(code);
    });
  };

  for (const task of tasks) {
    const child = spawnTask(task, { prefix: true });
    children.push(child);
    child.on('error', (err) => {
      console.error(`[tripsync] failed to start ${task.name}: ${err.message}`);
      shutdown(1);
    });
    child.on('exit', (code, signal) => {
      if (shuttingDown) return;
      const exit = exitCodeOf(code, signal);
      console.error(`\n[tripsync] ${task.name} exited (code ${exit}); stopping the other process.`);
      shutdown(exit === 0 ? 1 : exit); // a dev server stopping on its own is never a success
    });
  }

  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(sig, () => {
      if (!shuttingDown) console.log('\n[tripsync] stopping...');
      shutdown(130);
    });
  }
  console.log('[tripsync] starting backend (http://localhost:8080) and Expo Web. Press Ctrl+C to stop.');
}

// ---- Commands --------------------------------------------------------------------------------

const [command, arg] = process.argv.slice(2);

switch (command) {
  case undefined:
  case 'help':
    console.log(HELP);
    break;
  case 'run':
    requireBackend();
    requireFrontend();
    runTogether([backendRun(), frontendStart('web')]);
    break;
  case 'run-backend':
    requireBackend();
    await runSequence([backendRun()]);
    break;
  case 'run-frontend': {
    const tag = arg || 'web';
    if (!TAGS.includes(tag)) die(`Invalid TAG "${tag}". Use one of: ${TAGS.join(', ')}.`, 2);
    requireFrontend();
    await runSequence([frontendStart(tag)]);
    break;
  }
  case 'test':
    requireBackend();
    requireFrontend();
    process.env.CI = 'true'; // Jest runs once instead of watch mode
    await runSequence([pnpm('frontend-test', 'test'), mvn('verify')]);
    break;
  case 'lint':
    requireFrontend();
    await runSequence([pnpm('lint', 'lint'), pnpm('typecheck', 'typecheck')]);
    break;
  case 'build':
    requireBackend();
    requireFrontend();
    await runSequence([
      mvn('-DskipTests', 'package'),
      pnpm('frontend-export', 'exec', 'expo', 'export', '--platform', 'web'),
    ]);
    break;
  default:
    die(`Unknown command "${command}". Run: make help`, 2);
}
