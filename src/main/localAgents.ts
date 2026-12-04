// Local coding agents (Claude Code, OpenCode) on this computer, which answer yoji's chats under the user's own sign-in in
// place of an API key. The deployment relays each reply here (convex/localAgent.ts, src/renderer/src/localAgentRunner.ts);
// this file finds the program, runs it once with the conversation on stdin and no tools allowed, in an empty folder, and
// returns what it printed. Nothing is kept: no history, no files. The program runs as the user, so every argument is fixed
// by this file except the model name, which must look like one.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

export type LocalAgentId = 'claude' | 'opencode';
export const LOCAL_AGENT_IDS: readonly LocalAgentId[] = ['claude', 'opencode'];
export const LOCAL_AGENT_NAMES: Record<LocalAgentId, string> = { claude: 'Claude Code', opencode: 'OpenCode' };

/** How the apps see an agent on this computer. */
export interface LocalAgentState { agent: LocalAgentId; installed: boolean; version: string | null }
export type LocalRunResult = { ok: true; text: string } | { ok: false; error: string };
export interface LocalRunInput { agent: LocalAgentId; model: string; prompt: string }

/** A reply may take a few minutes (the deployment waits eight); the program is stopped before then. */
export const RUN_TIMEOUT_MS = 7 * 60_000;
export const VERSION_TIMEOUT_MS = 8_000;
const MAX_OUTPUT = 1_000_000;
export const MAX_PROMPT = 400_000;
const MAX_PARALLEL = 2;

/** A model name as a command line may carry it: it can't start with a dash or hold a space or shell character. */
export const validModel = (m: unknown): m is string => typeof m === 'string' && /^[\w][\w./:@+-]{0,99}$/.test(m);

/** The tools Claude Code is refused: a chat reply only writes text. */
const CLAUDE_REFUSED = 'Bash,Edit,MultiEdit,Write,Read,Glob,Grep,WebFetch,WebSearch,Task,NotebookEdit,TodoWrite';

/** The arguments each agent runs with, the conversation arriving on stdin. `default` leaves the model to the agent. */
export function commandArgs(agent: LocalAgentId, model: string): string[] {
  const pick = model && model !== 'default';
  if (agent === 'claude') return ['-p', '--output-format', 'text', '--disallowedTools', CLAUDE_REFUSED, ...(pick ? ['--model', model] : [])];
  return ['run', ...(pick ? ['--model', model] : []), 'Respond'];
}

/** Where a program may live: the PATH, and the places an installer puts one that a GUI app's PATH may not list. */
export function searchDirs(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, home = homedir()): string[] {
  const path = (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean);
  const extra = platform === 'win32'
    ? [join(env.APPDATA ?? join(home, 'AppData', 'Roaming'), 'npm'), join(env.LOCALAPPDATA ?? join(home, 'AppData', 'Local'), 'Programs', 'claude'), join(home, '.local', 'bin'), join(home, '.opencode', 'bin'), join(home, '.claude', 'local')]
    : ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', join(home, '.local', 'bin'), join(home, '.claude', 'local'), join(home, '.opencode', 'bin'), join(home, '.bun', 'bin'), join(home, '.npm-global', 'bin'), join(home, 'bin')];
  return [...new Set([...path, ...extra])];
}

const isFile = (p: string): boolean => {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
};

/** The program's file, or null. On Windows a command may be an .exe, or an npm .cmd shim. */
export function findProgram(name: string, dirs: string[] = searchDirs(), platform: NodeJS.Platform = process.platform): string | null {
  const names = platform === 'win32' ? ['.exe', '.cmd', '.bat'].map((e) => name + e) : [name];
  for (const dir of dirs) for (const n of names) if (isFile(join(dir, n))) return join(dir, n);
  return null;
}

/** A .cmd or .bat can only be started through the shell. */
const needsShell = (file: string, platform: NodeJS.Platform = process.platform): boolean => platform === 'win32' && /\.(cmd|bat)$/i.test(file);

const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007]*\u0007/g;
export const stripAnsi = (s: string): string => s.replace(ANSI, '');

export interface ExecOptions { cwd: string; timeoutMs: number; maxBytes?: number; shell?: boolean }
export type ExecResult = { code: number | null; stdout: string; stderr: string; timedOut: boolean; tooBig: boolean; spawnError?: string };

/** Starts a program with `stdin` as its input and gathers what it prints; stops it at the timeout or past maxBytes. */
export function execute(file: string, args: string[], stdin: string, o: ExecOptions): Promise<ExecResult> {
  return new Promise((resolve) => {
    let out = '', err = '', timedOut = false, tooBig = false, done = false;
    let child: ChildProcess;
    const finish = (r: Partial<ExecResult> & { code: number | null }) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ stdout: out, stderr: err, timedOut, tooBig, ...r });
    };
    const stop = () => {
      if (!child || child.killed || child.pid === undefined) return;
      if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => child.kill());
      else child.kill('SIGKILL');
    };
    const timer = setTimeout(() => ((timedOut = true), stop()), o.timeoutMs);
    try {
      child = spawn(file, args, { cwd: o.cwd, shell: !!o.shell, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0', CI: '1' } });
    } catch (e) {
      return finish({ code: null, spawnError: e instanceof Error ? e.message : String(e) });
    }
    const max = o.maxBytes ?? MAX_OUTPUT;
    child.stdout?.on('data', (d: Buffer) => {
      out += d.toString('utf8');
      if (out.length > max) ((tooBig = true), (out = out.slice(0, max)), stop());
    });
    child.stderr?.on('data', (d: Buffer) => {
      err = (err + d.toString('utf8')).slice(-4000);
    });
    child.on('error', (e) => finish({ code: null, spawnError: e.message }));
    child.on('close', (code) => finish({ code }));
    child.stdin?.on('error', () => undefined);
    child.stdin?.end(stdin);
  });
}

/** A folder with nothing in it for the agent to start in, so even a tool it wrongly used has nothing to read. */
export function workFolder(): string {
  const dir = join(tmpdir(), 'yoji-local-agent');
  mkdirSync(dir, { recursive: true });
  return dir;
}

const SIGN_IN_HINT: Record<LocalAgentId, string> = {
  claude: 'Open a terminal, run `claude` once and sign in, then try again.',
  opencode: 'Open a terminal, run `opencode auth login` (or `opencode` once) and connect a provider, then try again.',
};
const LOOKS_SIGNED_OUT = /not (logged|signed) in|please (log|sign) in|\/login|authenticat|unauthorized|credentials|api key|no provider|auth login/i;

/** What a failed run says: the program's own last words, and how to get back in when they sound like a sign-in problem. */
export function failure(agent: LocalAgentId, r: ExecResult): string {
  const name = LOCAL_AGENT_NAMES[agent];
  if (r.spawnError) return `${name} couldn’t start: ${r.spawnError}`;
  if (r.timedOut) return `${name} took too long to answer and was stopped.`;
  if (r.tooBig) return `${name} sent back more text than yoji takes.`;
  const said = stripAnsi(`${r.stderr}\n${r.stdout}`).trim().split('\n').filter(Boolean).slice(-4).join(' ').slice(0, 300);
  return `${name} stopped with code ${r.code}${said ? `: ${said}` : '.'}${LOOKS_SIGNED_OUT.test(said) ? ` ${SIGN_IN_HINT[agent]}` : ''}`;
}

let running = 0;
const waiting: (() => void)[] = [];
async function slot<T>(work: () => Promise<T>): Promise<T> {
  if (running >= MAX_PARALLEL) await new Promise<void>((r) => waiting.push(r));
  running++;
  try {
    return await work();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

export interface RunDeps { dirs?: string[]; platform?: NodeJS.Platform; timeoutMs?: number; cwd?: string }

/** One reply: runs the agent once on the conversation and returns what it wrote, or why it couldn't. */
export async function runLocalAgent(input: LocalRunInput, deps: RunDeps = {}): Promise<LocalRunResult> {
  const { agent, model, prompt } = input;
  if (!LOCAL_AGENT_IDS.includes(agent)) return { ok: false, error: 'That isn’t an agent yoji can run.' };
  if (!validModel(model)) return { ok: false, error: 'That isn’t a model name.' };
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > MAX_PROMPT) return { ok: false, error: 'There was nothing to send.' };
  const name = LOCAL_AGENT_NAMES[agent], platform = deps.platform ?? process.platform;
  const file = findProgram(agent, deps.dirs ?? searchDirs(), platform);
  if (!file) return { ok: false, error: `${name} isn’t installed on this computer, or isn’t on its PATH. Install it, sign in once in a terminal, then try again.` };
  const r = await slot(() => execute(file, commandArgs(agent, model), prompt, { cwd: deps.cwd ?? workFolder(), timeoutMs: deps.timeoutMs ?? RUN_TIMEOUT_MS, shell: needsShell(file, platform) }));
  const text = stripAnsi(r.stdout).trim();
  if (r.code === 0 && !r.timedOut && !r.tooBig && text) return { ok: true, text };
  if (r.code === 0 && !text && !r.timedOut) return { ok: false, error: `${name} answered with nothing.` };
  return { ok: false, error: failure(agent, r) };
}

/** Which agents are on this computer, and their versions. Starts each once with --version; never a model call. */
export async function detectLocalAgents(deps: Pick<RunDeps, 'dirs' | 'platform'> = {}): Promise<LocalAgentState[]> {
  const platform = deps.platform ?? process.platform, dirs = deps.dirs ?? searchDirs();
  return Promise.all(LOCAL_AGENT_IDS.map(async (agent): Promise<LocalAgentState> => {
    const file = findProgram(agent, dirs, platform);
    if (!file || !existsSync(file)) return { agent, installed: false, version: null };
    const r = await execute(file, ['--version'], '', { cwd: workFolder(), timeoutMs: VERSION_TIMEOUT_MS, shell: needsShell(file, platform) });
    const version = stripAnsi(r.stdout).trim().split('\n')[0]?.slice(0, 60) ?? '';
    return { agent, installed: r.code === 0 || !!version, version: version || null };
  }));
}
