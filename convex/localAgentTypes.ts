// The coding agents a deployment can relay replies to. Its own file, with nothing else imported, so the schema, models.ts and
// localAgent.ts can all use it without a circular import.
import { v } from 'convex/values';

export const localAgent = v.union(v.literal('claude'), v.literal('opencode'));
