import { describe, expect, it } from 'vitest';
import { detectTopics } from './topics';

describe('automatyczne wykrywanie tematów', () => {
  it('przypisuje tematy dla przykładów użytkownika', () => {
    expect(detectTopics('学', ['to learn', 'to study'])).toContain('szkoła');
    expect(detectTopics('是', ['to be'])).toContain('podstawowe');
    expect(detectTopics('机场', ['airport'])).toContain('podróże');
    expect(detectTopics('苹果', ['apple'])).toEqual(['jedzenie']);
    expect(detectTopics('熊猫', ['panda'])).toEqual(['zwierzęta']);
    expect(detectTopics('火车', ['train'])).toContain('transport');
  });

  it('nie daje fałszywego dopasowania z fragmentu słowa (np. learn ≠ ear)', () => {
    expect(detectTopics('学习', ['to learn'])).not.toContain('ciało');
  });

  it('zwraca pustą tablicę dla nieznanego słowa bez dopasowań', () => {
    expect(detectTopics('氺', ['obscure archaic character'])).toEqual([]);
  });
});
