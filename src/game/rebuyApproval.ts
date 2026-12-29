/**
 * A rebuy the player sizes, and the table approves.
 *
 * The old rebuy was a fixed top-up to the starting stack, and the stack size
 * came from the host's config on purpose: taking a number from a guest would
 * let a modified client print chips. This lets a busted player ask for an
 * amount instead, up to the biggest stack at the table, and makes that safe two
 * ways at once. The host still clamps the request to its own view of the table
 * (a guest cannot ask for more than the real ceiling), and the rest of the
 * table has to approve before any chips are granted. Both rules live here, away
 * from the screen and the network, so both are tested rather than trusted.
 *
 * Play money only: this is chips in a friendly game, never a purchase.
 */

export interface RebuySeat {
  id: string;
  chips: number;
  sittingOut?: boolean;
  isBot?: boolean;
}

/**
 * The largest live stack at the table, which is the most a rebuy may match.
 *
 * The requester's own (busted) seat is excluded, as are players who stepped
 * away. Matching the chip leader is the ceiling: a returning player can come
 * back as deep as the deepest stack, but not deeper, so a rebuy never creates
 * the biggest stack at the table out of nothing.
 */
export function tableRebuyCeiling(players: readonly RebuySeat[], requesterId: string): number {
  const others = players.filter((p) => p.id !== requesterId && !p.sittingOut && p.chips > 0);
  return others.reduce((max, p) => Math.max(max, p.chips), 0);
}

export interface RebuyBounds {
  /** Smallest allowed rebuy. */
  min: number;
  /** Largest allowed rebuy: the biggest stack at the table. */
  max: number;
  /** A sensible default to open the picker on. */
  suggested: number;
}

/**
 * The range a rebuy may be chosen within.
 *
 * The floor is one big blind, so a rebuy is always enough to post, but never
 * more than the ceiling: at a table whose biggest stack is under a big blind
 * the floor is pulled down to the ceiling rather than above it. The default is
 * the configured starting stack, clamped into the same range, so the common
 * case is one tap.
 */
export function rebuyBounds(input: {
  players: readonly RebuySeat[];
  requesterId: string;
  bigBlind: number;
  startingStack: number;
}): RebuyBounds {
  const max = tableRebuyCeiling(input.players, input.requesterId);
  if (max <= 0) return { min: 0, max: 0, suggested: 0 };
  const min = Math.min(Math.max(1, Math.floor(input.bigBlind)), max);
  const suggested = Math.min(Math.max(Math.floor(input.startingStack), min), max);
  return { min, max, suggested };
}

/** Clamp a requested amount into the allowed range, as a whole number of chips. */
export function clampRebuyAmount(requested: number, bounds: RebuyBounds): number {
  if (!Number.isFinite(requested)) return bounds.min;
  return Math.max(bounds.min, Math.min(bounds.max, Math.floor(requested)));
}

/** One seat's answer on a pending rebuy. `approve` is null until they decide. */
export interface RebuyVote {
  voterId: string;
  approve: boolean | null;
  isBot: boolean;
}

/**
 * Whether everyone who gets a say has answered.
 *
 * Bots do not vote, the same as the run-it-twice decision: a bot cannot weigh
 * whether to let a player back in. A table of only bots (offline play against
 * the computer) is complete immediately, so a solo game never waits on a vote.
 */
export function rebuyVotesComplete(votes: readonly RebuyVote[]): boolean {
  const human = votes.filter((v) => !v.isBot);
  return human.length === 0 || human.every((v) => v.approve !== null);
}

export type RebuyOutcome = 'approved' | 'denied' | 'pending';

/**
 * The table's verdict on a rebuy: one yes from anybody carries it.
 *
 * Letting a busted player back in needs a single human at the table to vouch for
 * it, not the whole room, so the moment anyone approves it is on, even before the
 * others answer. It is denied only when every human who gets a say has said no.
 * Bots do not vote, so a table of only bots (offline) auto-approves, which is
 * what lets a solo rebuy apply at once.
 */
export function rebuyOutcome(votes: readonly RebuyVote[]): RebuyOutcome {
  const human = votes.filter((v) => !v.isBot);
  if (human.length === 0) return 'approved';
  if (human.some((v) => v.approve === true)) return 'approved';
  if (human.every((v) => v.approve === false)) return 'denied';
  return 'pending';
}

/** Whether the rebuy carried: at least one human approved. */
export function rebuyApproved(votes: readonly RebuyVote[]): boolean {
  return rebuyOutcome(votes) === 'approved';
}

/** Whether the rebuy is settled as a no, so the request can be closed early. */
export function rebuyDenied(votes: readonly RebuyVote[]): boolean {
  return rebuyOutcome(votes) === 'denied';
}
