import { describe, expect, it } from 'vitest';
import { handEquities, type KnownHand } from '../handEquities';
import type { Card, Suit } from '../cards';

/** "Ah" / "Td" / "7c" -> Card */
function card(text: string): Card {
  const rankText = text.slice(0, -1);
  const suit = text.slice(-1) as Suit;
  const ranks: Record<string, number> = { T: 10, J: 11, Q: 12, K: 13, A: 14 };
  const rank = (ranks[rankText] ?? Number(rankText)) as Card['rank'];
  return { rank, suit };
}
const hand = (...texts: string[]) => texts.map(card);
const he = (id: string, ...texts: string[]): KnownHand => ({ id, holeCards: hand(...texts) });
const board = (...texts: string[]) => hand(...texts);
const sum = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);

describe('handEquities', () => {
  it('gives a lone remaining player the whole pot', () => {
    expect(handEquities([he('a', 'As', 'Ks')], board())).toEqual({ a: 1 });
  });

  it('ignores a hand without two known cards', () => {
    const r = handEquities([he('a', 'As', 'Ad'), { id: 'b', holeCards: hand('Ks') }], board('Qs', 'Jd', '2c', '3h', '9s'));
    // 'b' is dropped, so 'a' is the only valid hand and takes it all.
    expect(r).toEqual({ a: 1 });
  });

  it('settles a decided river with no cards to come', () => {
    // Trip aces vs pair of kings, board complete.
    const r = handEquities(
      [he('a', 'As', 'Ad'), he('b', 'Ks', 'Kd')],
      board('Ah', '7c', '2d', '9s', '4h'),
    );
    expect(r.a).toBe(1);
    expect(r.b).toBe(0);
  });

  it('splits a chopped pot evenly', () => {
    // A royal flush sits on the board; neither hole card can improve on it, so
    // both players play the board and chop.
    const r = handEquities(
      [he('a', '2c', '3d'), he('b', '2h', '3s')],
      board('Ac', 'Kc', 'Qc', 'Jc', 'Tc'),
    );
    expect(r.a).toBeCloseTo(0.5, 10);
    expect(r.b).toBeCloseTo(0.5, 10);
  });

  it('enumerates the turn exactly (one card to come)', () => {
    // A holds pocket eights; B has two pair, aces and kings, and is ahead. With
    // one card to come, A wins only by hitting a third eight for trips, which
    // nothing on this board lets B beat. Two eights remain (8h, 8s) out of 44
    // unseen cards, and no river pairs the board for A any other way, so A is
    // exactly 2/44.
    const r = handEquities(
      [he('a', '8c', '8d'), he('b', 'Ac', 'Kc')],
      board('Ah', 'Kd', '2s', '3h'),
    );
    expect(r.a).toBeCloseTo(2 / 44, 10);
    expect(r.b).toBeCloseTo(42 / 44, 10);
    expect(sum(r)).toBeCloseTo(1, 10);
  });

  it('shares add up to one on an incomplete flop', () => {
    const r = handEquities(
      [he('a', 'As', 'Ks'), he('b', 'Qd', 'Jd')],
      board('Ad', '7h', '2c'),
    );
    expect(sum(r)).toBeCloseTo(1, 10);
    // Top pair top kicker is well ahead of two overcards with a backdoor draw.
    expect(r.a).toBeGreaterThan(r.b);
  });

  it('samples a preflop all-in and lands near the known AA vs KK figure', () => {
    // Heads-up AA vs KK is ~82% / ~18% including the rare chops.
    const r = handEquities([he('a', 'As', 'Ad'), he('b', 'Ks', 'Kd')], board(), { sims: 8000, seed: 'aa-kk' });
    expect(sum(r)).toBeCloseTo(1, 6);
    expect(r.a).toBeGreaterThan(0.78);
    expect(r.a).toBeLessThan(0.86);
  });

  it('is deterministic for a given seed', () => {
    const args = [[he('a', 'As', 'Ad'), he('b', 'Ks', 'Kd')], board(), { sims: 2000, seed: 'same' }] as const;
    expect(handEquities(...args)).toEqual(handEquities(...args));
  });

  it('handles a three-way all-in with shares summing to one', () => {
    const r = handEquities(
      [he('a', 'As', 'Ad'), he('b', 'Ks', 'Kd'), he('c', 'Qs', 'Qd')],
      board('2c', '7h', 'Td'),
    );
    expect(Object.keys(r)).toEqual(['a', 'b', 'c']);
    expect(sum(r)).toBeCloseTo(1, 10);
    expect(r.a).toBeGreaterThan(r.b);
    expect(r.b).toBeGreaterThan(r.c);
  });
});
