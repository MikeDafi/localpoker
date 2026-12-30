/**
 * The starter handle a fresh install gets.
 *
 * This was eight adjectives by eight nouns. Sixty four combinations sounds
 * like plenty until you notice that every eighth new player is called "turbo"
 * something, which is exactly what a real player noticed. The problem is not
 * randomness, it is that the pool was small enough for the eye to spot the
 * repetition, and a name that obviously came out of a tiny list does not feel
 * like yours.
 *
 * Lives here rather than in AppContext because it is pure and worth asserting
 * on: the test below the pool is what stops someone quietly shrinking it again.
 */

/**
 * The longest name a player can be given or choose.
 *
 * Names sit under avatars on a phone-width felt, and the generated ones
 * (fourteen to eighteen characters) were routinely cut off with an ellipsis
 * ("noble_mag..."), which is the one place the name exists to be read.
 * Lookups and the server rules
 * still accept the old 3 to 20 range, so a player who already holds a longer
 * name keeps it, stays findable, and can still be added by friends; only new
 * names are held to this.
 */
export const MAX_NAME_LENGTH = 9;
export const MIN_NAME_LENGTH = 3;

/**
 * The name doubles as the handle other players add you by, so every word has
 * to be handle shaped: lowercase ASCII, no spaces, nothing that needs
 * escaping in a database key or a URL. Every word is three or four letters,
 * so any adjective and noun together leave room for at least one digit inside
 * the nine-character cap. There is no underscore between them: at nine
 * characters it costs a digit, and a digit is what keeps two players from
 * drawing the same name.
 */
export const NAME_ADJECTIVES = [
  'sly', 'bold', 'wild', 'calm', 'keen', 'neon', 'cool', 'epic',
  'rad', 'zen', 'fab', 'icy', 'shy', 'odd', 'red', 'mega',
  'glad', 'deft', 'wise', 'wily', 'zany', 'hazy', 'cozy', 'rosy',
  'tidy', 'gold', 'jade', 'ruby', 'blue', 'mint', 'fast', 'true',
  'warm', 'spry', 'hip', 'posh', 'lush', 'pure', 'fine', 'rare',
] as const;

export const NAME_NOUNS = [
  'ace', 'fox', 'yak', 'owl', 'cat', 'elk', 'ram', 'bee',
  'emu', 'eel', 'ant', 'jay', 'chip', 'king', 'rook', 'hawk',
  'lynx', 'ibis', 'flop', 'turn', 'tell', 'rail', 'bear', 'wolf',
  'crow', 'seal', 'newt', 'crab', 'duck', 'frog', 'lion', 'mole',
  'puma', 'toad', 'wren', 'dove', 'hare', 'deer', 'colt', 'pike',
  'bass', 'jack', 'card', 'pot', 'bet', 'gem', 'orca', 'kiwi',
  'bat', 'cub', 'fawn', 'lark', 'moth', 'swan', 'yeti',
] as const;

/**
 * Every combination the pool can produce, before the numeric suffix.
 *
 * Over two thousand, so no single word carries more than about two and a half
 * percent of new names.
 */
export const NAME_COMBINATIONS = NAME_ADJECTIVES.length * NAME_NOUNS.length;

/**
 * A fresh install's name: adjective, noun, then digits filling it out to
 * exactly nine characters ("slyfox427", "boldhawk5"). The suffix never starts
 * with a zero, so it reads as a number rather than a typo.
 *
 * A name somebody already holds is handled where it is claimed: the claim
 * fails and the account falls back to its friend code, which is six
 * characters and so also inside the cap.
 *
 * `random` is injectable so the test can pin it. It must behave like
 * `Math.random`: in [0, 1).
 */
export function randomName(random: () => number = Math.random): string {
  const pick = <T,>(list: readonly T[]): T => list[Math.min(list.length - 1, Math.floor(random() * list.length))];
  const words = `${pick(NAME_ADJECTIVES)}${pick(NAME_NOUNS)}`;
  const digits = Math.max(1, MAX_NAME_LENGTH - words.length);
  const low = 10 ** (digits - 1);
  const span = 9 * low;
  const suffix = low + Math.min(span - 1, Math.floor(random() * span));
  return `${words}${suffix}`;
}

/**
 * Fit a suggested name (an email's local part, Apple's given name) to a name
 * a new account can hold: lowercase, letters, digits and underscores only,
 * cut to the nine-character cap. Undefined when fewer than three usable
 * characters are left, so sign-up falls back to a generated name instead.
 */
export function fitSuggestedName(input: string | null | undefined): string | undefined {
  const cleaned = (input ?? '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, MAX_NAME_LENGTH);
  return cleaned.length >= MIN_NAME_LENGTH ? cleaned : undefined;
}

/**
 * Whether `next` breaks the name cap for a player whose name is `current`.
 *
 * Keeping the name you already have never does, even when it is longer than
 * the cap: names from before the cap stay valid until their owner changes them.
 */
export function overNameCap(next: string, current: string): boolean {
  return next !== current && next.length > MAX_NAME_LENGTH;
}
