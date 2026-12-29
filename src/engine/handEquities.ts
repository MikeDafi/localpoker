import { createDeck, mulberry32, type Card, type Seed } from './cards';
import { compareHands, evaluateHand, type HandEvaluation } from './handEvaluator';

/**
 * All-in equity across KNOWN hands.
 *
 * `monteCarloEquity` answers a bot's question: my two cards against some number
 * of *unknown* opponents. This answers the table's question at an all-in
 * showdown: given every still-in player's actual hole cards and the board so
 * far, what is each player's chance to win the pot once the rest of the board
 * runs out. Every hand here is face up, so there is nothing to guess, only
 * remaining board cards to deal.
 *
 * The result is a win share per player id, summing to 1. A split counts as a
 * fraction of a win (two players chopping every runout each read 50%), which is
 * what makes this equity rather than a raw win count.
 *
 * Determinism: when few enough board cards remain the runouts are enumerated
 * exactly, so the answer is the true probability and does not move between
 * calls. Only a preflop all-in (five cards to come, over a million runouts) is
 * too large to enumerate, and that one case samples with the engine's seeded
 * PRNG, so a given seed always returns the same figure.
 */

export interface KnownHand {
  id: string;
  /** Exactly two cards. A hand without two known cards is ignored. */
  holeCards: readonly Card[];
}

/**
 * Enumerate runouts exactly up to this many combinations; above it, sample.
 * Flop (two cards to come, ~1,000 runouts) and the turn (~45) sit well under
 * this; only a preflop all-in (~1.7M) crosses it.
 */
const EXACT_MAX_COMBOS = 50_000;
const DEFAULT_SIMS = 5_000;

function cardKey(card: Card): string {
  return `${card.rank}${card.suit}`;
}

/** Binomial coefficient. k is small here (at most 5), so this stays exact. */
function choose(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  const kk = Math.min(k, n - k);
  let r = 1;
  for (let i = 0; i < kk; i += 1) r = (r * (n - i)) / (i + 1);
  return Math.round(r);
}

/**
 * Every way to pick `k` cards from `deck`, in index order. `k === 0` yields one
 * empty runout, so a complete board (river all-in) flows through the same path
 * as any other.
 */
function eachCombination(deck: readonly Card[], k: number, visit: (combo: Card[]) => void): void {
  if (k === 0) {
    visit([]);
    return;
  }
  const n = deck.length;
  const idx = Array.from({ length: k }, (_, i) => i);
  for (;;) {
    visit(idx.map((i) => deck[i]));
    let p = k - 1;
    while (p >= 0 && idx[p] === n - k + p) p -= 1;
    if (p < 0) break;
    idx[p] += 1;
    for (let q = p + 1; q < k; q += 1) idx[q] = idx[q - 1] + 1;
  }
}

export function handEquities(
  hands: readonly KnownHand[],
  board: readonly Card[],
  opts: { sims?: number; seed?: Seed } = {},
): Record<string, number> {
  const players = hands.filter((h) => h.holeCards.length === 2);
  const result: Record<string, number> = {};
  for (const p of players) result[p.id] = 0;

  if (players.length === 0) return result;
  // A lone player left in the pot wins all of it; no cards need dealing.
  if (players.length === 1) {
    result[players[0].id] = 1;
    return result;
  }

  const known = new Set<string>(
    [...board, ...players.flatMap((p) => [...p.holeCards])].map(cardKey),
  );
  const deck = createDeck().filter((c) => !known.has(cardKey(c)));
  const boardNeeded = 5 - board.length;
  // A malformed board (too long, or more cards needed than remain) has no
  // honest answer; return the zeroed shares rather than a wrong number.
  if (boardNeeded < 0 || boardNeeded > deck.length) return result;

  // Awards one complete runout: the best hand takes it, a tie splits it.
  const award = (fullBoard: readonly Card[]) => {
    let best: HandEvaluation | null = null;
    let winners: string[] = [];
    for (const p of players) {
      const ev = evaluateHand([...p.holeCards, ...fullBoard]);
      if (best === null) {
        best = ev;
        winners = [p.id];
        continue;
      }
      const cmp = compareHands(ev, best);
      if (cmp > 0) {
        best = ev;
        winners = [p.id];
      } else if (cmp === 0) {
        winners.push(p.id);
      }
    }
    const share = 1 / winners.length;
    for (const id of winners) result[id] += share;
  };

  let trials = 0;
  const combos = choose(deck.length, boardNeeded);

  if (combos <= EXACT_MAX_COMBOS) {
    eachCombination(deck, boardNeeded, (runout) => {
      award(runout.length === 0 ? board : board.concat(runout));
      trials += 1;
    });
  } else {
    const sims = opts.sims ?? DEFAULT_SIMS;
    const random = mulberry32(opts.seed ?? 'equity');
    const pool = deck.slice();
    for (let t = 0; t < sims; t += 1) {
      // Partial Fisher-Yates: only the cards this runout needs are shuffled.
      for (let i = 0; i < boardNeeded; i += 1) {
        const j = i + Math.floor(random() * (pool.length - i));
        const tmp = pool[i];
        pool[i] = pool[j];
        pool[j] = tmp;
      }
      award(board.concat(pool.slice(0, boardNeeded)));
    }
    trials = sims;
  }

  if (trials > 0) {
    for (const id of Object.keys(result)) result[id] /= trials;
  }
  return result;
}
