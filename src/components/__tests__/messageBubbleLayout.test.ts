import { describe, expect, it } from 'vitest';
import { MESSAGE_EDGE_MARGIN, MESSAGE_MAX_LENGTH, MESSAGE_MAX_WIDTH, clampMessage, messageBubbleMaxWidth, messageBubbleShift } from '../messageBubbleLayout';

describe('messageBubbleMaxWidth', () => {
  it('is wide enough for a full 40 character message on one line on a phone', () => {
    // 40 characters of 13pt semibold measure roughly 270 to 290pt, plus 24pt of padding.
    expect(messageBubbleMaxWidth(386)).toBeGreaterThanOrEqual(300);
  });

  it('never exceeds the cap or the table less its margins', () => {
    expect(messageBubbleMaxWidth(1200)).toBe(MESSAGE_MAX_WIDTH);
    expect(messageBubbleMaxWidth(200)).toBe(200 - 2 * MESSAGE_EDGE_MARGIN);
  });

  it('survives a table that has not been measured yet', () => {
    expect(messageBubbleMaxWidth(0)).toBe(0);
    expect(messageBubbleMaxWidth(Number.NaN)).toBe(MESSAGE_MAX_WIDTH);
  });
});

describe('messageBubbleShift', () => {
  it('leaves a bubble centred over a seat in the middle', () => {
    expect(messageBubbleShift(195, 200, 390)).toBe(0);
  });

  it('slides a bubble in from the left edge', () => {
    expect(40 - 100 + messageBubbleShift(40, 200, 390)).toBe(MESSAGE_EDGE_MARGIN);
  });

  it('slides a bubble in from the right edge', () => {
    expect(360 + 100 + messageBubbleShift(360, 200, 390)).toBe(390 - MESSAGE_EDGE_MARGIN);
  });

  it('pins a bubble wider than the table to the left margin', () => {
    expect(100 - 200 + messageBubbleShift(100, 400, 300)).toBe(MESSAGE_EDGE_MARGIN);
  });
});

describe('clampMessage', () => {
  it('trims and leaves a message under the cap alone', () => {
    expect(clampMessage('  nice hand  ')).toBe('nice hand');
  });

  it('holds a long message to the cap', () => {
    expect(clampMessage('x'.repeat(100))).toHaveLength(MESSAGE_MAX_LENGTH);
  });

  it('folds pasted line breaks and runs of spaces into single spaces', () => {
    expect(clampMessage('nice\n\nhand   lol')).toBe('nice hand lol');
  });

  it('never splits an emoji at the cut', () => {
    const msg = `${'a'.repeat(MESSAGE_MAX_LENGTH - 1)}😀`;
    const out = clampMessage(msg);
    expect(out).toBe('a'.repeat(MESSAGE_MAX_LENGTH - 1));
    expect(out).not.toMatch(/[\uD800-\uDBFF]$/);
  });
});
