import { describe, expect, it } from 'vitest';
import { tabOf } from './tabs';

describe('the lit section of the bottom bar', () => {
  it('follows the page', () => {
    expect(tabOf('/')).toBe('home');
    expect(tabOf('/attendance')).toBe('attendance');
    expect(tabOf('/results')).toBe('results');
    expect(tabOf('/fees')).toBe('fees');
    expect(tabOf('/inbox')).toBe('inbox');
  });

  it('keeps the section of a page opened from it', () => {
    expect(tabOf('/result/s1/e1')).toBe('results');
    expect(tabOf('/receipt/r1')).toBe('fees');
    expect(tabOf('/inbox/m1')).toBe('inbox');
  });

  it('is "More" for the pages of the menu', () => {
    for (const path of ['/notices', '/notices/n1', '/events', '/forms', '/settings', '/ai'])
      expect(tabOf(path)).toBe('more');
  });
});
