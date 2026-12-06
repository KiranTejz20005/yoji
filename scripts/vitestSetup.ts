// Pins what a developer's machine would otherwise leak into tests: its language (the app formats dates with the device's
// regional tag, so en-IN writes "3 Nov") and the Convex URL from a local .env (a set URL skips first run's Connect button).
import { vi } from 'vitest';

const nav = globalThis.navigator as Navigator | undefined;
if (nav) Object.defineProperty(nav, 'languages', { value: ['en-US', 'en'], configurable: true });
vi.stubEnv('VITE_CONVEX_URL', '');
