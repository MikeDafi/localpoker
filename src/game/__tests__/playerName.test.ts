import { describe, expect, it } from 'vitest';
import {
  MAX_NAME_LENGTH,
  NAME_ADJECTIVES,
  NAME_COMBINATIONS,
  NAME_NOUNS,
  fitSuggestedName,
  overNameCap,
  randomName,
} from '../playerName';
import { publicNameIssue } from '../../moderation/contentFilter';

describe('randomName', () => {
  it('is handle shaped and exactly the name cap long', () => {
    for (let i = 0; i < 2000; i += 1) {
      const name = randomName();
      expect(name).toMatch(/^[a-z]+[1-9]\d*$/);
      expect(name).toHaveLength(MAX_NAME_LENGTH);
    }
  });

  /*
   * Every adjective and noun pairing, at both ends of the suffix range. A
   * sampled check can miss the one long pairing that tips over the cap; this
   * cannot.
   */
  it('never exceeds the cap for any word pairing or suffix', () => {
    for (let a = 0; a < NAME_ADJECTIVES.length; a += 1) {
      for (let n = 0; n < NAME_NOUNS.length; n += 1) {
        for (const tail of [0, 0.999999]) {
          const draws = [(a + 0.5) / NAME_ADJECTIVES.length, (n + 0.5) / NAME_NOUNS.length, tail];
          let i = 0;
          const name = randomName(() => draws[i++]);
          expect(name.startsWith(`${NAME_ADJECTIVES[a]}${NAME_NOUNS[n]}`)).toBe(true);
          expect(name.length).toBe(MAX_NAME_LENGTH);
        }
      }
    }
  });

  it('keeps every word handle safe and short enough to leave room for a digit', () => {
    for (const word of [...NAME_ADJECTIVES, ...NAME_NOUNS]) {
      expect(word).toMatch(/^[a-z]{3,4}$/);
    }
  });

  /*
   * Words are run together with no separator now, so two clean words can
   * spell something across the join. Every pairing goes through the same
   * filter a typed name does.
   */
  it('never pairs two words into a name the filter would refuse', () => {
    for (const a of NAME_ADJECTIVES) {
      for (const n of NAME_NOUNS) {
        expect(publicNameIssue(`${a}${n}`, 'name')).toBeNull();
      }
    }
  });

  it('has no duplicate words, which would skew the draw', () => {
    expect(new Set(NAME_ADJECTIVES).size).toBe(NAME_ADJECTIVES.length);
    expect(new Set(NAME_NOUNS).size).toBe(NAME_NOUNS.length);
  });

  /*
   * The actual complaint: "seems like every new player is called turbo
   * something". With eight adjectives that was one name in eight. This pins
   * the pool large enough that no single word is noticeable.
   */
  it('gives no single word more than 3% of new names', () => {
    expect(NAME_COMBINATIONS).toBeGreaterThan(2000);
    expect(1 / NAME_ADJECTIVES.length).toBeLessThan(0.03);
    expect(1 / NAME_NOUNS.length).toBeLessThan(0.03);
  });

  it('stays inside both pools and the suffix range at the extremes of random', () => {
    const low = randomName(() => 0);
    const lowWords = `${NAME_ADJECTIVES[0]}${NAME_NOUNS[0]}`;
    expect(low).toBe(`${lowWords}${10 ** (MAX_NAME_LENGTH - lowWords.length - 1)}`);
    const high = randomName(() => 0.999999);
    const highWords = `${NAME_ADJECTIVES[NAME_ADJECTIVES.length - 1]}${NAME_NOUNS[NAME_NOUNS.length - 1]}`;
    expect(high).toBe(`${highWords}${'9'.repeat(MAX_NAME_LENGTH - highWords.length)}`);
  });
});

describe('fitSuggestedName', () => {
  it('cuts a long suggestion to the cap and makes it handle shaped', () => {
    expect(fitSuggestedName('Ada.Lovelace')).toBe('adalovela');
    expect(fitSuggestedName('  Michael ')).toBe('michael');
    expect(fitSuggestedName('sam_k')).toBe('sam_k');
  });

  it('gives up on anything with fewer than three usable characters', () => {
    expect(fitSuggestedName('Al')).toBeUndefined();
    expect(fitSuggestedName('.!?')).toBeUndefined();
    expect(fitSuggestedName('')).toBeUndefined();
    expect(fitSuggestedName(null)).toBeUndefined();
    expect(fitSuggestedName(undefined)).toBeUndefined();
  });
});

describe('overNameCap', () => {
  it('refuses a new name past nine characters and allows one at nine', () => {
    expect(overNameCap('abcdefghij', 'slyfox427')).toBe(true);
    expect(overNameCap('abcdefghi', 'slyfox427')).toBe(false);
  });

  it('lets a player keep a longer name they already hold', () => {
    expect(overNameCap('noble_magpie4844', 'noble_magpie4844')).toBe(false);
  });

  it('holds a player with a long name to the cap once they change it', () => {
    expect(overNameCap('noble_magpie48', 'noble_magpie4844')).toBe(true);
    expect(overNameCap('magpie48', 'noble_magpie4844')).toBe(false);
  });
});
