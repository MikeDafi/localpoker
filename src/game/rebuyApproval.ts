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

/** A pending rebuy as the table sees it: who asked, and for how much. */
export interface PendingRebuy {
  playerId: string;
  amount?: number;
  ts: number;
}

/** The answers recorded so far on each requester's rebuy, keyed requester then voter. */
export type RebuyVoteBook = Record<string, Record<string, { approve: boolean }> | undefined>;

/**
 * The table's verdict on one requester's rebuy, from the votes on record.
 *
 * Everyone seated except the requester gets a say, bots and players who
 * stepped away excepted: someone sitting out is not watching the table, and
 * counting them would only hold a request open until the rebuy clock ran out.
 * The requester's own answer is ignored, so nobody can vouch for themself. A
 * seat that has not answered counts as undecided, so the request stays open
 * until somebody vouches or everyone has said no.
 */
export function tallyRebuy(
  players: readonly RebuySeat[],
  requesterId: string,
  votes: RebuyVoteBook | undefined,
): RebuyOutcome {
  const answers = votes?.[requesterId] ?? {};
  const ballots: RebuyVote[] = players
    .filter((p) => p.id !== requesterId && !p.sittingOut)
    .map((p) => ({ voterId: p.id, approve: p.isBot ? null : answers[p.id]?.approve ?? null, isBot: !!p.isBot }));
  return rebuyOutcome(ballots);
}

/**
 * The rebuy this player should be asked to approve, if any.
 *
 * Only a busted requester counts: the same request node also carries
 * cash-game top-ups from players who still have chips, and those are not put
 * to a vote. Nor is an unsized request, which comes from an older build and
 * is settled by the host without a vote. A request this player already
 * answered, or their own, is skipped. Oldest first, so two busts in the same
 * hand are asked about in order.
 */
export function rebuyToApprove(
  requests: readonly PendingRebuy[],
  votes: RebuyVoteBook | undefined,
  players: readonly RebuySeat[],
  viewerId: string,
): PendingRebuy | null {
  const busted = new Set(players.filter((p) => p.chips <= 0).map((p) => p.id));
  const open = requests
    .filter((r) => r.playerId !== viewerId
      && r.amount !== undefined
      && busted.has(r.playerId)
      && votes?.[r.playerId]?.[viewerId] === undefined)
    .sort((a, b) => a.ts - b.ts);
  return open[0] ?? null;
}

/**
 * The amount a rebuy slider at `progress` (0 to 1 along the track) stands for.
 *
 * Snapped to whole steps (a big blind) from the floor, so dragging lands on
 * round amounts rather than 1,037. The far end of the track is always exactly
 * the ceiling even when the range is not a whole number of steps, so "as deep
 * as the chip leader" is always reachable by dragging all the way.
 */
export function rebuyAmountAt(progress: number, bounds: RebuyBounds, step: number): number {
  if (bounds.max <= bounds.min) return bounds.max;
  const p = Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : 0;
  if (p >= 1) return bounds.max;
  const unit = Math.max(1, Math.floor(step));
  const raw = bounds.min + p * (bounds.max - bounds.min);
  const stepped = bounds.min + Math.round((raw - bounds.min) / unit) * unit;
  return clampRebuyAmount(stepped, bounds);
}

/** Where along the slider track (0 to 1) an amount sits. The inverse of `rebuyAmountAt`. */
export function rebuyProgressOf(amount: number, bounds: RebuyBounds): number {
  if (bounds.max <= bounds.min) return 1;
  return Math.max(0, Math.min(1, (amount - bounds.min) / (bounds.max - bounds.min)));
}
