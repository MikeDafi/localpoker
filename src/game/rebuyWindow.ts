/**
 * What happens when the table runs out of players who can bet.
 *
 * A hand needs two seated players holding chips. When somebody busts, the
 * table used to simply stop and say it was waiting, with no indication of what
 * it was waiting for or how long it would wait, which is forever. The busted
 * player, meanwhile, had no prompt at all unless they happened to be the local
 * one, so two people could sit looking at each other indefinitely.
 *
 * So the wait is now explicit and bounded: everybody who busted gets a window
 * to rebuy, the table says whose it is and how long is left, and when it runs
 * out whoever did not take it is shown the door rather than left occupying a
 * seat nobody can play against.
 *
 * Tournaments are the exception. No chips means eliminated there, not waiting
 * to buy more, so every query takes the mode and asks the tournament helper
 * rather than duplicating that rule at the table.
 */

import { isEliminated } from './tournament';
import { tableRebuyCeiling } from './rebuyApproval';

/**
 * How long a busted player has to decide.
 *
 * Long enough to notice a prompt, read it, and mean the answer; short enough
 * that the rest of the table is not held hostage by somebody who put their
 * phone down. iOS also closes the socket within seconds of backgrounding, so a
 * much longer window would mostly be spent waiting on people who already left.
 */
export const REBUY_WINDOW_MS = 45_000;

/** A hand cannot be dealt to fewer than two players who can put chips in. */
export const MIN_PLAYERS_TO_DEAL = 2;

export interface SeatedPlayer {
  id: string;
  name: string;
  chips: number;
  sittingOut?: boolean;
}

/** Players who could be dealt in right now. */
export function playersAbleToDeal(players: readonly SeatedPlayer[]): SeatedPlayer[] {
  return players.filter((p) => p.chips > 0 && !p.sittingOut);
}

/** Whether a hand can start at all. */
export function canDealHand(players: readonly SeatedPlayer[]): boolean {
  return playersAbleToDeal(players).length >= MIN_PLAYERS_TO_DEAL;
}

/**
 * Players holding nothing.
 *
 * Sitting out is a choice and not the same as being broke, so somebody who
 * stepped away with chips in front of them is left alone.
 */
export function bustedPlayers(players: readonly SeatedPlayer[], tournament = false): SeatedPlayer[] {
  return players.filter((p) => p.chips <= 0 && !p.sittingOut && !isEliminated(p, tournament));
}

/** Players whose tournament is done rather than paused for a rebuy. */
export function eliminatedPlayers(players: readonly SeatedPlayer[], tournament: boolean): SeatedPlayer[] {
  return players.filter((p) => !p.sittingOut && isEliminated(p, tournament));
}

export type RebuyPhase =
  /** Nobody is holding the table up. */
  | { phase: 'none' }
  /** Waiting on at least one player to decide, with time left on the clock. */
  | { phase: 'waiting'; msLeft: number; secondsLeft: number; players: SeatedPlayer[] }
  /** The window closed and these players have to go. */
  | { phase: 'expired'; players: SeatedPlayer[] };

/**
 * Where the rebuy window stands.
 *
 * `openedAt` is null until a hand actually fails to start, so simply busting
 * on the last hand of the night does not start a clock nobody is watching.
 */
export function rebuyPhase(input: {
  players: readonly SeatedPlayer[];
  openedAt: number | null;
  now: number;
  windowMs?: number;
  tournament?: boolean;
}): RebuyPhase {
  const windowMs = input.windowMs ?? REBUY_WINDOW_MS;
  const busted = bustedPlayers(input.players, input.tournament ?? false);

  /*
   * Nobody is being waited on if the hand could be dealt regardless.
   *
   * With three players and one busted, the other two can simply play on, and
   * putting the short player on a countdown would evict somebody the table
   * never needed to wait for.
   */
  if (busted.length === 0 || canDealHand(input.players)) return { phase: 'none' };
  if (input.openedAt === null) return { phase: 'waiting', msLeft: windowMs, secondsLeft: Math.ceil(windowMs / 1000), players: busted };

  const msLeft = input.openedAt + windowMs - input.now;
  if (msLeft <= 0) return { phase: 'expired', players: busted };
  return { phase: 'waiting', msLeft, secondsLeft: Math.ceil(msLeft / 1000), players: busted };
}

/**
 * What to put on screen while the clock runs.
 *
 * Names the player, because "waiting for players" tells somebody staring at a
 * frozen table nothing about whether to keep waiting.
 */
export function rebuyNotice(phase: RebuyPhase, localPlayerId: string): string | null {
  if (phase.phase !== 'waiting') return null;
  const others = phase.players.filter((p) => p.id !== localPlayerId);
  const youAreBusted = phase.players.some((p) => p.id === localPlayerId);
  const clock = `${phase.secondsLeft}s`;

  if (youAreBusted && others.length === 0) return `Rebuy to keep playing \u00b7 ${clock}`;
  if (youAreBusted) return `Rebuy to keep playing \u00b7 ${clock}`;
  if (others.length === 1) return `Waiting for ${others[0]!.name} to rebuy \u00b7 ${clock}`;
  return `Waiting for ${others.length} players to rebuy \u00b7 ${clock}`;
}

/**
 * Who leaves when the window closes.
 *
 * Everyone still holding nothing. A player who rebought is no longer busted,
 * so they simply are not in this list.
 *
 * Nobody, in a tournament. This used to return the eliminated players, on the
 * reasoning that out is out, and a tester on build 67 busted and was thrown
 * off the table they had just been playing at. Out of a tournament means out
 * of the *betting*, not out of the room: the engine already deals a stack of
 * zero out of every hand (`startHand` folds it), so a seat with no chips costs
 * the table nothing and the player gets to watch the rest of it, the way a
 * real tournament lets you rail the final table. They leave when they choose
 * to. Do not put the eliminated players back in here.
 */
export function playersToEvict(players: readonly SeatedPlayer[], tournament = false): SeatedPlayer[] {
  return tournament ? [] : bustedPlayers(players);
}

/**
 * How many chips a rebuy grants, decided on the host.
 *
 * The ceiling is the biggest live stack at the table: a returning player may
 * come back as deep as the chip leader, never deeper, so a rebuy cannot mint
 * the biggest stack out of nothing. When no one else has chips (a heads-up
 * table where both busted the same hand), there is nothing to match, so the
 * configured starting stack stands in rather than leaving a zero ceiling that
 * no rebuy could satisfy. The requested amount is only a proposal; it is
 * clamped into [one big blind, ceiling] here, because trusting the number a
 * guest sends would let a modified client print chips. With no amount (an
 * older client) the configured starting stack is restored unchanged, which is
 * the behaviour the table had before sized rebuys.
 */
export function rebuyGrant(input: {
  players: readonly SeatedPlayer[];
  playerId: string;
  startingStack: number;
  requestedAmount?: number;
  bigBlind?: number;
}): number {
  const ceiling = tableRebuyCeiling(input.players, input.playerId);
  const effectiveMax = ceiling > 0 ? ceiling : Math.max(1, Math.floor(input.startingStack));
  const floor = Math.min(Math.max(1, Math.floor(input.bigBlind ?? 1)), effectiveMax);
  return Number.isFinite(input.requestedAmount)
    ? Math.max(floor, Math.min(effectiveMax, Math.floor(input.requestedAmount as number)))
    : Math.floor(input.startingStack);
}

export type RebuyRequestDecision<T extends SeatedPlayer = SeatedPlayer> =
  | { status: 'applied'; playerId: string; chips: number; players: T[] }
  | { status: 'already-applied'; playerId: string; chips: number }
  | { status: 'rejected'; reason: 'unknown-player' | 'invalid-starting-stack' | 'not-in-rebuy-window' | 'eliminated' };

/**
 * Settles a rebuy request on the host, never on the requesting device.
 *
 * The request is only a signal that a player tapped the button. The stack
 * size comes from the table config held by the host, because taking a number
 * from a guest would let a modified client print chips.
 */
export function applyRebuyRequest<T extends SeatedPlayer>(input: {
  players: readonly T[];
  playerId: string;
  startingStack: number;
  /** The guest's requested chips, clamped here to the table ceiling. Undefined
   *  keeps the old behaviour of restoring the configured starting stack. */
  requestedAmount?: number;
  /** Used only to floor the clamp at one big blind. */
  bigBlind?: number;
  windowOpen: boolean;
  openedAt: number | null;
  now: number;
  windowMs?: number;
  tournament?: boolean;
}): RebuyRequestDecision<T> {
  const player = input.players.find((p) => p.id === input.playerId);
  if (!player) return { status: 'rejected', reason: 'unknown-player' };

  if (isEliminated(player, input.tournament ?? false)) {
    return { status: 'rejected', reason: 'eliminated' };
  }

  if (!Number.isFinite(input.startingStack) || input.startingStack <= 0) {
    return { status: 'rejected', reason: 'invalid-starting-stack' };
  }

  const grant = rebuyGrant({
    players: input.players,
    playerId: input.playerId,
    startingStack: input.startingStack,
    requestedAmount: input.requestedAmount,
    bigBlind: input.bigBlind,
  });

  if (player.chips >= grant && !player.sittingOut) {
    return { status: 'already-applied', playerId: input.playerId, chips: player.chips };
  }

  if (!input.windowOpen) {
    return { status: 'rejected', reason: 'not-in-rebuy-window' };
  }

  const phase = rebuyPhase({
    players: input.players,
    openedAt: input.openedAt,
    now: input.now,
    windowMs: input.windowMs,
    tournament: input.tournament,
  });
  if (phase.phase !== 'waiting' || !phase.players.some((p) => p.id === input.playerId)) {
    return { status: 'rejected', reason: 'not-in-rebuy-window' };
  }

  return {
    status: 'applied',
    playerId: input.playerId,
    chips: grant,
    players: input.players.map((p) => (
      p.id === input.playerId
        ? { ...p, chips: grant, sittingOut: false } as T
        : p
    )),
  };
}

/**
 * Whether the local player is the one being shown the door.
 *
 * Their own eviction is a navigation, everyone else's is a seat opening up,
 * and the two must not be confused or a spectator gets thrown out of a table
 * they were still playing at.
 */
export function localPlayerEvicted(phase: RebuyPhase, localPlayerId: string, tournament = false): boolean {
  // Same rule as `playersToEvict`: a tournament shows nobody the door. The
  // phase cannot normally name an eliminated player, since `bustedPlayers`
  // leaves them out, but this is the call that navigates somebody off the
  // table, so it does not lean on that.
  if (tournament) return false;
  return phase.phase === 'expired' && phase.players.some((p) => p.id === localPlayerId);
}

/**
 * Topping a stack back up in a cash game, by choice rather than because it ran out.
 *
 * Play money, so a top-up is free and simply restores the starting stack. It
 * only ever lands between hands: chips appearing in front of somebody while a
 * pot is being contested would change what every bet so far meant, so a
 * request made mid-hand waits (`deferred`) until the hand is over.
 * Tournaments have no top-ups, the same as no rebuys.
 */
export type TopUpDecision<T extends SeatedPlayer> =
  | { status: 'applied'; players: T[]; chips: number }
  | { status: 'deferred' }
  | { status: 'not-needed' }
  | { status: 'rejected'; reason: 'tournament' | 'unknown-player' | 'invalid-starting-stack' };

export function applyTopUp<T extends SeatedPlayer>(input: {
  players: readonly T[];
  playerId: string;
  startingStack: number;
  handOver: boolean;
  tournament?: boolean;
  /** Stack to bring the player up to. Defaults to the starting stack; a
   *  busted player's approved, sized rebuy passes its clamped grant here. */
  target?: number;
}): TopUpDecision<T> {
  if (input.tournament) return { status: 'rejected', reason: 'tournament' };
  const player = input.players.find((p) => p.id === input.playerId);
  if (!player) return { status: 'rejected', reason: 'unknown-player' };
  if (!Number.isFinite(input.startingStack) || input.startingStack <= 0) {
    return { status: 'rejected', reason: 'invalid-starting-stack' };
  }
  const target = input.target !== undefined && Number.isFinite(input.target) && input.target > 0
    ? Math.floor(input.target)
    : input.startingStack;
  if (player.chips >= target) return { status: 'not-needed' };
  if (!input.handOver) return { status: 'deferred' };
  return {
    status: 'applied',
    chips: target,
    players: input.players.map((p) => (
      p.id === input.playerId ? { ...p, chips: target, sittingOut: false } as T : p
    )),
  };
}
