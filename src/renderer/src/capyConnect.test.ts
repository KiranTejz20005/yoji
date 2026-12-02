// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConvexError } from 'convex/values';

// Capy, connected where a Captain first needs it: what it is and that only Captains need it, a button to Capy's
// Settings → API (the page keys are made on), then the key pasted and checked, with Capy's reason shown inline when it
// won't take it.

const state = vi.hoisted(() => ({ connect: vi.fn(async (_key: string) => null as unknown), toast: vi.fn() }));
vi.mock('./integrationsData', async (original) => ({
  ...(await original<typeof import('./integrationsData')>()),
  useIntegrationsSource: () => ({ connectCapy: state.connect }),
}));
vi.mock('./store', async (original) => ({ ...(await original<typeof import('./store')>()), toast: state.toast }));

const { CapyConnect } = await import('./CapyConnect');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root, host: HTMLElement;
beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => root.render(createElement(CapyConnect)));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  state.connect.mockReset();
  state.toast.mockReset();
  vi.restoreAllMocks();
});

const field = () => host.querySelector<HTMLInputElement>('input[type=password]')!;
const button = (text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === text)!;
function type(value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), value);
    field().dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const submit = () => act(async () => button('Connect').click());

describe('Capy, connected from the starter Captain', () => {
  it('says what Capy is, that only Captains need it, and the two steps, with no dashes in the copy', () => {
    expect(host.querySelector('.capc-title')?.textContent).toBe('Captains run on Capy');
    expect(host.textContent).toContain('Capy is a separate service that runs AI agents in the cloud.');
    expect(host.textContent).toContain('You need Capy only for Captains. Tasks, Calendar, Inbox and Documents work without it.');
    expect([...host.querySelectorAll('.capc-body > b')].map((b) => b.textContent)).toEqual(['Make an API key in Capy', 'Paste the key here']);
    expect(host.textContent).not.toMatch(/[–—]/);
  });

  it('opens Capy’s Settings → API, where keys are made', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    act(() => button('Open Capy’s API page').click());
    expect(open).toHaveBeenCalledWith('https://capy.ai/settings/api', '_blank', 'noopener');
  });

  it('checks a pasted key with Capy, saying so while it waits', async () => {
    expect(button('Connect').disabled).toBe(true);
    let done = (_: unknown) => undefined as void;
    state.connect.mockReturnValueOnce(new Promise((resolve) => (done = resolve)));
    type('  capy_example ');
    await submit();
    expect(state.connect).toHaveBeenCalledWith('  capy_example ');
    expect(button('Checking with Capy…').disabled).toBe(true);
    await act(async () => done(null));
    expect(state.toast).toHaveBeenCalledWith('Connected Capy', false, 'success');
  });

  it('shows why Capy turned the key down beside the field, and clears it on the next edit', async () => {
    state.connect.mockRejectedValueOnce(new ConvexError('Capy turned the API key down. It may have been revoked or expired, or copied only in part. Make a new key on Capy’s API page and paste it here.'));
    type('capy_revoked');
    await submit();
    expect(host.querySelector('[role=alert]')?.textContent).toContain('Make a new key on Capy’s API page');
    expect(field().getAttribute('aria-invalid')).toBe('true');
    expect(button('Connect').disabled).toBe(false);
    type('capy_fresh');
    expect(host.querySelector('[role=alert]')).toBeNull();
    expect(host.textContent).toContain('yoji checks the key with Capy before saving it');
  });
});
