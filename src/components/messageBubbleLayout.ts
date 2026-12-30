/**
 * Sizing for a typed chat message shown above a seat.
 *
 * The bubble used to be capped at 150pt and two lines while a message may be
 * forty characters, about eighteen to a 13pt line at that width: anything past
 * thirty-odd characters ran onto a third line and was cut off with an
 * ellipsis, and the narrow cap broke even short messages into a full line and
 * a stray last word. Wide enough that a full message is one line on a phone,
 * it only wraps on a narrow table, and then evenly (see the text props in
 * Seat).
 */

/** Widest a message bubble may be, outside edge to outside edge. */
export const MESSAGE_MAX_WIDTH = 320;
/** Kept between a bubble and the side of the table. */
export const MESSAGE_EDGE_MARGIN = 6;

/** The widest a message bubble may be on a table `areaWidth` wide. */
export function messageBubbleMaxWidth(areaWidth: number): number {
  const room = Number.isFinite(areaWidth) ? areaWidth - 2 * MESSAGE_EDGE_MARGIN : MESSAGE_MAX_WIDTH;
  return Math.max(0, Math.min(MESSAGE_MAX_WIDTH, room));
}

/**
 * How far to slide a bubble sideways so it stays on the table.
 *
 * It starts centred over the seat at `centerX`; near either edge it moves in
 * just far enough to keep `MESSAGE_EDGE_MARGIN` clear. A bubble wider than the
 * table (not reachable through `messageBubbleMaxWidth`) is pinned to the left
 * margin.
 */
export function messageBubbleShift(centerX: number, bubbleWidth: number, areaWidth: number): number {
  const left = centerX - bubbleWidth / 2;
  const minLeft = MESSAGE_EDGE_MARGIN;
  const maxLeft = Math.max(minLeft, areaWidth - MESSAGE_EDGE_MARGIN - bubbleWidth);
  return Math.min(maxLeft, Math.max(minLeft, left)) - left;
}

/**
 * Longest message a player can type, in the same units the text box counts
 * (UTF-16, like `TextInput.maxLength`).
 *
 * Forty fits on one line of the widest bubble and two on the narrowest
 * phone, so a message is always shown in full and never cut off with an
 * ellipsis. The text box shows how much of it is left.
 */
export const MESSAGE_MAX_LENGTH = 40;

/**
 * A typed message ready to send: trimmed and held to `MESSAGE_MAX_LENGTH`.
 *
 * Cuts on whole characters. Slicing to forty UTF-16 units could split an
 * emoji in half and send a broken glyph. Runs of whitespace, line breaks
 * included, become single spaces.
 */
export function clampMessage(input: string): string {
  let out = '';
  // A pasted line break would stack the bubble; a message is one line of talk.
  for (const ch of input.replace(/\s+/g, ' ').trim()) {
    if (out.length + ch.length > MESSAGE_MAX_LENGTH) break;
    out += ch;
  }
  return out.trim();
}
