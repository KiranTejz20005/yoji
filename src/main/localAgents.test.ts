import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { commandArgs, failure, findProgram, runLocalAgent, stripAnsi, validModel } from './localAgents';

describe('local agents', () => {
  it('accepts only model names that are safe on a command line', () => {
    for (const ok of ['default', 'sonnet', 'anthropic/claude-sonnet-4', 'gpt-5.1:high']) expect(validModel(ok)).toBe(true);
    for (const bad of ['--help', 'a b', 'x;rm', '$(id)', '', 5]) expect(validModel(bad)).toBe(false);
  });
  it('builds the commands, tools refused, model only when picked', () => {
    const c = commandArgs('claude', 'sonnet');
    expect(c).toEqual(expect.arrayContaining(['-p', '--model', 'sonnet', '--disallowedTools']));
    expect(commandArgs('claude', 'default')).not.toContain('--model');
    expect(commandArgs('opencode', 'a/b')).toEqual(['run', '--model', 'a/b', 'Respond']);
  });
  it('finds a program in the given folders only', () => {
    const dir = mkdtempSync(join(tmpdir(), 'yoji-la-'));
    writeFileSync(join(dir, 'claude'), '');
    expect(findProgram('claude', [dir], 'linux')).toBe(join(dir, 'claude'));
    expect(findProgram('opencode', [dir], 'linux')).toBeNull();
  });
  it('says so when the program is missing, and refuses bad input', async () => {
    const r = await runLocalAgent({ agent: 'claude', model: 'default', prompt: 'hi' }, { dirs: [] });
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining('isn’t installed') });
    expect(await runLocalAgent({ agent: 'claude', model: '--x', prompt: 'hi' })).toMatchObject({ ok: false });
    expect(await runLocalAgent({ agent: 'claude', model: 'default', prompt: ' ' })).toMatchObject({ ok: false });
  });
  it('explains a sign-in failure and strips colour codes', () => {
    expect(stripAnsi('\u001b[31mred\u001b[0m')).toBe('red');
    const e = failure('claude', { code: 1, stdout: '', stderr: 'Please run /login', timedOut: false, tooBig: false });
    expect(e).toContain('run `claude` once');
  });
});
