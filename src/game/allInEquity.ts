import type { Card } from '../engine/cards';
import type { GameState, Player } from '../engine/types';
import { handEquities } from '../engine/handEquities';

/**
 * Win% for an all-in showdown, decided here rather than in the screen.
 *
 * The engine resolves an all-in by running every remaining street at once, so
 * by the time a hand reaches showdown the board is already complete. The table
 * then reveals those cards one at a time, and this is what the running
 * percentages read against: the prefix revealed so far, not the finished board.
 * Each client reveals the same cards against the same (public, at showdown)
 * hole cards, so every seat sees the same numbers without anything being
 * synced.
 *
 * Nothing about real money: this is the same published equity math the bots
 * use, shown to everyone instead of kept to one bot's decision.
 */

/** A still-in player whose two cards are known. Folded and sitting-out are out. */
function contestingPlayers(players: readonly Player[]): Player[] {
  return players.filter((p) => !p.folded && !p.sittingOut && p.holeCards.length === 2);
}

/**
 * Whether the win% should be on display at all: an all-in showdown with two or
 * more players still contesting the pot. A normal showdown, where nobody is
 * all-in, does not show odds, because there is nothing left to run out and the
 * result speaks for itself. The flag stays set through showdown (the engine
 * only clears it when the next hand starts), which is what lets this fire for
 * the hand that just went all in.
 */
export function showsAllInEquity(state: Pick<GameState, 'players'>): boolean {
  const contesting = contestingPlayers(state.players);
  return contesting.length >= 2 && contesting.some((p) => p.allIn);
}

/**
 * Each contesting player's chance to win, measured against `revealedBoard`, the
 * cards shown so far. As the runout animates and more cards show, the numbers
 * tighten to the result. Returns undefined when odds should not be displayed.
 *
 * `revealedBoard` is clamped to the hand's real board, so a caller passing the
 * finished five-card board gets the settled result (the winner at 100%).
 */
export function allInEquity(
  state: Pick<GameState, 'players' | 'board' | 'seed' | 'handNumber'>,
  revealedBoard: readonly Card[],
): Record<string, number> | undefined {
  if (!showsAllInEquity(state)) return undefined;
  const hands = contestingPlayers(state.players).map((p) => ({ id: p.id, holeCards: p.holeCards }));
  const shown = revealedBoard.slice(0, Math.min(revealedBoard.length, state.board.length, 5));
  // A stable seed per board length keeps a preflop all-in (the only case that
  // samples rather than enumerates) from jittering between renders of the same
  // step, while still moving as each new card is shown.
  const seed = `${String(state.seed)}:equity:${String(state.handNumber)}:${shown.length}`;
  return handEquities(hands, shown, { seed });
}
