import { describe, expect, it } from 'vitest';
import { applyProgress, cleanTag, cleanTags, TAGS_MAX, TAG_MAX } from './linkLibrary';

describe('tags', () => {
  it('are lower case, hyphenated, without a leading #', () => {
    expect(cleanTag('  #System Design ')).toBe('system-design');
    expect(cleanTag('###')).toBe('');
    expect(cleanTag('x'.repeat(50))).toHaveLength(TAG_MAX);
  });
  it('drop blanks and repeats and stop at the limit', () => {
    expect(cleanTags(['A', 'a', '#a', ' ', 'B'])).toEqual(['a', 'b']);
    expect(cleanTags(Array.from({ length: 30 }, (_, i) => `t${i}`))).toHaveLength(TAGS_MAX);
  });
});

describe('progress', () => {
  const todo = { status: 'todo' as const, percent: 0 };
  it('keeps percent and status in step', () => {
    expect(applyProgress(todo, { percent: 40 })).toEqual({ status: 'doing', percent: 40 });
    expect(applyProgress(todo, { percent: 100 })).toEqual({ status: 'done', percent: 100 });
    expect(applyProgress({ status: 'done', percent: 100 }, { percent: 0 })).toEqual({ status: 'todo', percent: 0 });
    expect(applyProgress(todo, { percent: 250 })).toEqual({ status: 'done', percent: 100 });
    expect(applyProgress(todo, { percent: Number.NaN })).toEqual(todo);
  });
  it('moves the percent with a status alone, keeping a partial one for doing', () => {
    expect(applyProgress(todo, { status: 'done' })).toEqual({ status: 'done', percent: 100 });
    expect(applyProgress({ status: 'done', percent: 100 }, { status: 'doing' })).toEqual({ status: 'doing', percent: 0 });
    expect(applyProgress({ status: 'doing', percent: 60 }, { status: 'doing' })).toEqual({ status: 'doing', percent: 60 });
    expect(applyProgress({ status: 'doing', percent: 60 }, { status: 'todo' })).toEqual(todo);
    expect(applyProgress({ status: 'doing', percent: 60 }, {})).toEqual({ status: 'doing', percent: 60 });
  });
});
