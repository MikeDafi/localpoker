import { describe, expect, it } from 'vitest';
import {
  tableRebuyCeiling,
  rebuyBounds,
  clampRebuyAmount,
  rebuyVotesComplete,
  rebuyApproved,
  rebuyDenied,
  rebuyOutcome,
  tallyRebuy,
  rebuyToApprove,
  rebuyAmountAt,
  rebuyProgressOf,
  type RebuySeat,
  type RebuyVote,
} from '../rebuyApproval';

const seat = (id: string, chips: number, over: Partial<RebuySeat> = {}): RebuySeat => ({ id, chips, ...over });

describe('tableRebuyCeiling', () => {
  it('is the biggest other live stack', () => {
    const players = [seat('me', 0), seat('a', 1200), seat('b', 800)];
    expect(tableRebuyCeiling(players, 'me')).toBe(1200);
  });

  it('excludes the requester, sitting-out, and busted seats', () => {
    const players = [seat('me', 0), seat('a', 5000, { sittingOut: true }), seat('b', 0), seat('c', 400)];
    expect(tableRebuyCeiling(players, 'me')).toBe(400);
  });

  it('is zero when no one else has chips', () => {
    expect(tableRebuyCeiling([seat('me', 0), seat('a', 0)], 'me')).toBe(0);
  });
});

describe('rebuyBounds', () => {
  it('ranges from one big blind to the table ceiling, default at starting stack', () => {
    const b = rebuyBounds({
      players: [seat('me', 0), seat('a', 1500), seat('b', 600)],
      requesterId: 'me',
      bigBlind: 20,
      startingStack: 1000,
    });
    expect(b).toEqual({ min: 20, max: 1500, suggested: 1000 });
  });

  it('clamps the suggested default down to the ceiling when starting stack is deeper', () => {
    const b = rebuyBounds({
      players: [seat('me', 0), seat('a', 300)],
      requesterId: 'me',
      bigBlind: 20,
      startingStack: 1000,
    });
    expect(b).toEqual({ min: 20, max: 300, suggested: 300 });
  });

  it('pulls the floor down to the ceiling when the big blind is above it', () => {
    const b = rebuyBounds({
      players: [seat('me', 0), seat('a', 10)],
      requesterId: 'me',
      bigBlind: 20,
      startingStack: 1000,
    });
    expect(b).toEqual({ min: 10, max: 10, suggested: 10 });
  });

  it('zeroes out when there is no ceiling to match', () => {
    const b = rebuyBounds({ players: [seat('me', 0), seat('a', 0)], requesterId: 'me', bigBlind: 20, startingStack: 1000 });
    expect(b).toEqual({ min: 0, max: 0, suggested: 0 });
  });
});

describe('clampRebuyAmount', () => {
  const bounds = { min: 20, max: 1500, suggested: 1000 };
  it('keeps an in-range whole amount', () => {
    expect(clampRebuyAmount(750, bounds)).toBe(750);
  });
  it('clamps above and below, and floors fractions', () => {
    expect(clampRebuyAmount(99999, bounds)).toBe(1500);
    expect(clampRebuyAmount(5, bounds)).toBe(20);
    expect(clampRebuyAmount(750.9, bounds)).toBe(750);
  });
  it('falls back to the floor for a non-finite request', () => {
    expect(clampRebuyAmount(Number.NaN, bounds)).toBe(20);
  });
});

describe('rebuy voting', () => {
  const v = (voterId: string, approve: boolean | null, isBot = false): RebuyVote => ({ voterId, approve, isBot });

  it('waits until every human has answered', () => {
    expect(rebuyVotesComplete([v('a', true), v('b', null)])).toBe(false);
    expect(rebuyVotesComplete([v('a', true), v('b', false)])).toBe(true);
  });

  it('is complete and granted when only bots would vote', () => {
    const votes = [v('bot-1', null, true), v('bot-2', null, true)];
    expect(rebuyVotesComplete(votes)).toBe(true);
    expect(rebuyApproved(votes)).toBe(true);
  });

  it('carries on a single human yes', () => {
    // One yes is enough, whatever anyone else does.
    expect(rebuyOutcome([v('a', true), v('b', false), v('c', false)])).toBe('approved');
    expect(rebuyOutcome([v('a', true)])).toBe('approved');
    // A lone no, with nobody to vouch, is a denial.
    expect(rebuyOutcome([v('a', false)])).toBe('denied');
  });

  it('settles the moment anyone approves, before the rest answer', () => {
    expect(rebuyApproved([v('a', true), v('b', null), v('c', null)])).toBe(true);
    // Still open while the only answers so far are no and nobody has vouched.
    expect(rebuyOutcome([v('a', false), v('b', null)])).toBe('pending');
    // Denied only once every human has said no.
    expect(rebuyOutcome([v('a', false), v('b', false)])).toBe('denied');
    expect(rebuyDenied([v('a', false), v('b', false)])).toBe(true);
  });

  it('does not count bots as the approver', () => {
    // One human yes carries; a bot no is ignored.
    expect(rebuyApproved([v('a', true), v('bot-1', false, true)])).toBe(true);
    // A bot yes does not carry it over a lone human no.
    expect(rebuyApproved([v('a', false), v('bot-1', true, true)])).toBe(false);
    expect(rebuyDenied([v('a', false), v('bot-1', true, true)])).toBe(true);
  });
});

describe('tallyRebuy', () => {
  const players = [seat('me', 0), seat('a', 900), seat('b', 400)];

  it('is pending until someone answers', () => {
    expect(tallyRebuy(players, 'me', undefined)).toBe('pending');
  });

  it('carries on one yes', () => {
    expect(tallyRebuy(players, 'me', { me: { a: { approve: true } } })).toBe('approved');
  });

  it('stays open on one no while another seat is undecided, denies on all no', () => {
    expect(tallyRebuy(players, 'me', { me: { a: { approve: false } } })).toBe('pending');
    expect(tallyRebuy(players, 'me', { me: { a: { approve: false }, b: { approve: false } } })).toBe('denied');
  });

  it('ignores votes filed under another requester and a requester vouching for themself', () => {
    expect(tallyRebuy(players, 'me', { other: { a: { approve: true } }, me: { me: { approve: true } } })).toBe('pending');
  });

  it('does not wait on a player who stepped away', () => {
    const table = [seat('me', 0), seat('a', 900), seat('b', 400, { sittingOut: true })];
    expect(tallyRebuy(table, 'me', { me: { a: { approve: false } } })).toBe('denied');
  });

  it('auto-approves when everyone else is a bot', () => {
    expect(tallyRebuy([seat('me', 0), seat('bot', 500, { isBot: true })], 'me', undefined)).toBe('approved');
  });
});

describe('rebuyToApprove', () => {
  const players = [seat('me', 800), seat('a', 0), seat('b', 0), seat('c', 300)];

  it('asks about the oldest busted request I have not answered', () => {
    const requests = [{ playerId: 'b', ts: 20, amount: 500 }, { playerId: 'a', ts: 10, amount: 300 }];
    expect(rebuyToApprove(requests, undefined, players, 'me')).toEqual({ playerId: 'a', ts: 10, amount: 300 });
    expect(rebuyToApprove(requests, { a: { me: { approve: true } } }, players, 'me')).toEqual({ playerId: 'b', ts: 20, amount: 500 });
  });

  it('skips my own request and top-ups from players with chips', () => {
    const requests = [{ playerId: 'c', ts: 5, amount: 300 }, { playerId: 'me', ts: 6, amount: 300 }];
    expect(rebuyToApprove(requests, undefined, players, 'me')).toBeNull();
  });

  it('does not ask about an older build\'s unsized request, which the host settles without a vote', () => {
    expect(rebuyToApprove([{ playerId: 'a', ts: 10 }], undefined, players, 'me')).toBeNull();
  });
});

describe('rebuy slider', () => {
  const bounds = { min: 20, max: 2000, suggested: 1000 };

  it('pins both ends of the track to the floor and the ceiling', () => {
    expect(rebuyAmountAt(0, bounds, 20)).toBe(20);
    expect(rebuyAmountAt(1, bounds, 20)).toBe(2000);
  });

  it('snaps to whole big blinds in between', () => {
    expect(rebuyAmountAt(0.5, bounds, 20)).toBe(1020);
    expect(rebuyAmountAt(0.2513, bounds, 20) % 20).toBe(0);
  });

  it('reaches the exact ceiling even when the range is not a whole number of steps', () => {
    const odd = { min: 20, max: 1337, suggested: 1000 };
    expect(rebuyAmountAt(1, odd, 20)).toBe(1337);
    expect(rebuyAmountAt(0.9999, odd, 20)).toBeLessThanOrEqual(1337);
  });

  it('clamps nonsense progress instead of throwing', () => {
    expect(rebuyAmountAt(-3, bounds, 20)).toBe(20);
    expect(rebuyAmountAt(7, bounds, 20)).toBe(2000);
    expect(rebuyAmountAt(Number.NaN, bounds, 20)).toBe(20);
  });

  it('round-trips an amount through its track position', () => {
    for (const amount of [20, 500, 1000, 2000]) {
      expect(rebuyAmountAt(rebuyProgressOf(amount, bounds), bounds, 20)).toBe(amount);
    }
  });

  it('treats a one-point range as a full track', () => {
    const flat = { min: 10, max: 10, suggested: 10 };
    expect(rebuyProgressOf(10, flat)).toBe(1);
    expect(rebuyAmountAt(0, flat, 20)).toBe(10);
  });
});
