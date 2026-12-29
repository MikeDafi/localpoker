import { describe, expect, it } from 'vitest';
import { allInEquity, showsAllInEquity } from '../allInEquity';
import type { Card, Suit } from '../../engine/cards';
import type { GameState, Player } from '../../engine/types';

function card(text: string): Card {
  const rankText = text.slice(0, -1);
  const suit = text.slice(-1) as Suit;
  const ranks: Record<string, number> = { T: 10, J: 11, Q: 12, K: 13, A: 14 };
  const rank = (ranks[rankText] ?? Number(rankText)) as Card['rank'];
  return { rank, suit };
}
const hand = (...t: string[]) => t.map(card);

function player(id: string, holeCards: Card[], over: Partial<Player> = {}): Player {
  return {
    id, name: id, seatIndex: 0, chips: 0, holeCards,
    folded: false, allIn: true, currentBet: 0, hasActed: true,
    isBot: false, sittingOut: false, ...over,
  };
}

function state(players: Player[], board: Card[]): GameState {
  return { players, board, seed: 'seed-1', handNumber: 4 } as unknown as GameState;
}

const sum = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);

describe('showsAllInEquity', () => {
  it('shows for an all-in showdown with two or more live hands', () => {
    const s = state([player('a', hand('As', 'Ad')), player('b', hand('Ks', 'Kd'))], hand('2c', '7h', 'Td'));
    expect(showsAllInEquity(s)).toBe(true);
  });

  it('does not show when nobody is all-in', () => {
    const s = state(
      [player('a', hand('As', 'Ad'), { allIn: false, chips: 500 }), player('b', hand('Ks', 'Kd'), { allIn: false, chips: 500 })],
      hand('2c', '7h', 'Td'),
    );
    expect(showsAllInEquity(s)).toBe(false);
  });

  it('does not show with fewer than two contesting hands', () => {
    const s = state([player('a', hand('As', 'Ad')), player('b', hand('Ks', 'Kd'), { folded: true })], hand('2c', '7h', 'Td'));
    expect(showsAllInEquity(s)).toBe(false);
  });
});

describe('allInEquity', () => {
  it('returns undefined when odds should not show', () => {
    const s = state([player('a', hand('As', 'Ad'), { allIn: false, chips: 500 }), player('b', hand('Ks', 'Kd'), { allIn: false, chips: 500 })], hand('2c', '7h', 'Td'));
    expect(allInEquity(s, s.board)).toBeUndefined();
  });

  it('measures against the revealed prefix, not the finished board', () => {
    const full = hand('2c', '7h', 'Td', '9s', '4h');
    const s = state([player('a', hand('As', 'Ad')), player('b', hand('Ks', 'Kd'))], full);
    // Finished board: aces hold, so A is the settled winner at 100%.
    const settled = allInEquity(s, full)!;
    expect(settled.a).toBeCloseTo(1, 10);
    expect(settled.b).toBeCloseTo(0, 10);
    // Earlier in the runout (flop only) A is ahead but not certain.
    const onFlop = allInEquity(s, full.slice(0, 3))!;
    expect(onFlop.a).toBeGreaterThan(0.5);
    expect(onFlop.a).toBeLessThan(1);
    expect(sum(onFlop)).toBeCloseTo(1, 10);
  });

  it('is stable across calls at the same step (seeded)', () => {
    const s = state([player('a', hand('As', 'Ad')), player('b', hand('Ks', 'Kd'))], hand());
    expect(allInEquity(s, [])).toEqual(allInEquity(s, []));
  });
});
