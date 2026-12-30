import React, { useEffect, useState } from 'react';
import { View, StyleSheet, Text } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withTiming, Easing, SharedValue, WithTimingConfig } from 'react-native-reanimated';
import { PlayingCard, Suit } from './PlayingCard';
import { REVEAL_BEATS } from '../game/showdownLayout';
import { colors, motion, easings, fonts } from '../theme/theme';

export interface RevealCard {
  rank: number;
  suit: string;
}

export interface ShowdownRevealProps {
  /** The two hole-card slots, in the order they should land. Null stays face down. */
  cards: (RevealCard | null)[];
  /** Winner's seat centre, in table-area coordinates. */
  from: { x: number; y: number };
  /** Resting centre of each card's slot in the community row, same coordinates. */
  to: { x: number; y: number }[];
  /** Size the cards sit at beside the avatar, and the size they grow to. */
  smallSize: number;
  bigSize: number;
  /**
   * Gold for a hand that took the pot, red for one that was beaten, neither
   * while a run-out is still deciding which it is.
   */
  tone: 'won' | 'lost' | 'pending';
  /** Whether each card is part of the winning five. Only read for a winner. */
  highlight: boolean[];
  /** Off when animations are disabled, cards are simply placed, face up. */
  animate?: boolean;
  /** Changes per hand so the sequence replays. */
  revealKey?: string;
  /**
   * The hand this pair makes ("Straight", "High Card"), shown on the pair's
   * bottom edge once the verdict lands. Empty for a hand still running out.
   */
  label?: string;
}

/*
 * No drop shadow on a ringed card. The card's shadow falls a point below it,
 * and inside a ring that read as a dark strip between the card and the
 * border, at the bottom only: the "gap" a tester kept seeing.
 */
export const NO_SHADOW = { shadowOpacity: 0, elevation: 0 } as const;
const CAPTION_H = 20;

/**
 * Beats of the reveal, in ms from the start of the showdown.
 *
 * Defined in `showdownLayout` rather than here because the run-out pacing has
 * to outlast them, and it cannot import a component. Re-exported so callers
 * that care about the animation keep reading it from the thing that plays it.
 */
export const REVEAL = REVEAL_BEATS;

/*
 * When each tabled hand started its entrance, by reveal key.
 *
 * The reveal remounts whenever the row under the board is rebuilt, which
 * happens mid-showdown: a hand joins or leaves the row, or a card's face
 * becomes known. Every remount started the sequence again from the seat, so
 * the player watched their own cards fly out, get yanked back and fly out a
 * second time. Remembering when it started lets a remount pick up where the
 * first one had got to instead.
 */
const revealStarts = new Map<string, number>();
const REVEAL_MEMORY_MS = 10 * 60 * 1000;

const startedAtFor = (revealKey: string | undefined): number => {
  const now = Date.now();
  if (!revealKey) return now;
  const known = revealStarts.get(revealKey);
  if (known !== undefined && now - known < REVEAL_MEMORY_MS) return known;
  for (const [key, at] of revealStarts) {
    if (now - at >= REVEAL_MEMORY_MS) revealStarts.delete(key);
  }
  revealStarts.set(revealKey, now);
  return now;
};

/** How far a beat has got `elapsed` ms into the sequence, 0 to 1. */
const progressAt = (elapsed: number, delay: number, duration: number): number =>
  Math.min(1, Math.max(0, (elapsed - delay) / duration));

/** Run one beat from wherever `elapsed` puts it, rather than from the start. */
const resumeBeat = (
  value: SharedValue<number>,
  elapsed: number,
  delay: number,
  duration: number,
  easing?: WithTimingConfig['easing'],
): void => {
  const p = progressAt(elapsed, delay, duration);
  value.value = p;
  if (p >= 1) return;
  const timing = withTiming(1, { duration: duration * (1 - p), ...(easing ? { easing } : {}) });
  value.value = elapsed < delay ? withDelay(delay - elapsed, timing) : timing;
};

/**
 * The winner's hole cards being shown and then laid out with the board.
 *
 * A showdown used to just flip two 18pt cards face-up beside an avatar, which
 * is unreadable and tells you nothing about *why* the hand won. This plays the
 * sequence a dealer would: turn the cards over, lift them so they can be read,
 * then push them across to sit beside the community cards, where the five cards
 * that actually make the hand are ringed in gold.
 *
 * The cards are positioned absolutely over the felt so nothing about the pod or
 * the community row can clip them mid-flight.
 */
export function ShowdownReveal({
  cards,
  from,
  to,
  smallSize,
  bigSize,
  tone,
  highlight,
  animate = true,
  revealKey,
  label,
}: ShowdownRevealProps) {
  const [startedAt] = useState(() => startedAtFor(revealKey));
  return (
    <View style={styles.layer} pointerEvents="none">
      {cards.map((card, i) => (
        <RevealedCard
          // By slot alone. Keying on the card's face remounted a card the
          // moment it became known, which replayed its entrance.
          key={`${revealKey}-${i}`}
          card={card}
          from={from}
          to={to[i] ?? { x: from.x, y: from.y }}
          smallSize={smallSize}
          bigSize={bigSize}
          tone={tone}
          highlight={!!highlight[i]}
          animate={animate}
          index={i}
          startedAt={startedAt}
          /*
           * Carried by the last card, so it draws over both of them (an earlier
           * card's caption would sit under the card drawn after it), offset
           * back to the middle of the pair.
           */
          caption={label && i === cards.length - 1
            ? { text: label, dx: ((to[0]?.x ?? 0) - (to[i]?.x ?? 0)) / 2, span: Math.abs((to[i]?.x ?? 0) - (to[0]?.x ?? 0)) + bigSize }
            : undefined}
        />
      ))}
    </View>
  );
}

function RevealedCard({
  card,
  from,
  to,
  smallSize,
  bigSize,
  tone,
  highlight,
  animate,
  index,
  startedAt,
  caption,
}: {
  card: RevealCard | null;
  from: { x: number; y: number };
  to: { x: number; y: number };
  smallSize: number;
  bigSize: number;
  tone: 'won' | 'lost' | 'pending';
  highlight: boolean;
  animate: boolean;
  index: number;
  startedAt: number;
  caption?: { text: string; dx: number; span: number };
}) {
  const h = bigSize * 1.42;
  const minScale = smallSize / bigSize;

  const stagger = index * REVEAL.perCard;
  const [mountedAt] = useState(() => Date.now() - startedAt);
  const initial = (delay: number, duration: number) =>
    animate ? progressAt(mountedAt, delay + stagger, duration) : 1;

  // 0 = still at the seat, 1 = resting in the community row.
  const travel = useSharedValue(initial(REVEAL.move, REVEAL.travelMs));
  // 0 = face down, 1 = face up.
  const flip = useSharedValue(initial(REVEAL.flip, motion.base));
  // 0 = seat-sized, 1 = full size.
  const grow = useSharedValue(initial(REVEAL.grow, 320));
  const ring = useSharedValue(initial(REVEAL.ring, motion.base));

  useEffect(() => {
    if (!animate) {
      travel.value = 1;
      flip.value = 1;
      grow.value = 1;
      ring.value = 1;
      return;
    }
    const elapsed = Date.now() - startedAt;
    resumeBeat(flip, elapsed, REVEAL.flip + stagger, motion.base, Easing.bezier(...easings.inOut));
    resumeBeat(grow, elapsed, REVEAL.grow + stagger, 320, Easing.bezier(...easings.out));
    resumeBeat(travel, elapsed, REVEAL.move + stagger, REVEAL.travelMs, Easing.bezier(...easings.inOut));
    // Always runs: it drives the gold ring on the winning cards *and* the fade
    // on the ones that aren't part of the best five. Gating it on `highlight`
    // left the unused hole card at full brightness while the unused board card
    // dimmed, which read as though it counted.
    resumeBeat(ring, elapsed, REVEAL.ring + stagger, motion.base);
    /*
     * Deliberately not keyed on `highlight` or `tone`.
     *
     * Running it twice on the same tabled hand sends the cards back to the
     * seat to be flipped and pushed out again. Nothing about the hand has
     * changed when that happens; the board above it has. During a run-out the
     * verdict flips with every board, so this used to replay the whole
     * entrance two or three times a hand, which is exactly the cards coming
     * and going that the hands are meant to sit still through. Once the ring
     * has landed it stays at 1, and the two styles below simply read the
     * current verdict from it.
     */
  }, [animate, stagger, startedAt, travel, flip, grow, ring]);

  const moveStyle = useAnimatedStyle(() => {
    const t = travel.value;
    const x = from.x + (to.x - from.x) * t;
    const y = from.y + (to.y - from.y) * t;
    const scale = minScale + (1 - minScale) * grow.value;
    return {
      // Positioned by its centre so growing and travelling stay concentric.
      left: x - bigSize / 2,
      top: y - h / 2,
      transform: [{ scale }],
    };
  });

  // Same 2D squash-through-zero flip used when cards are dealt: no 3D layer, so
  // nothing mis-composites against the felt.
  const flipStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: Math.abs(1 - 2 * flip.value) }],
  }));
  const faceStyle = useAnimatedStyle(() => ({ opacity: flip.value >= 0.5 ? 1 : 0 }));
  const backStyle = useAnimatedStyle(() => ({ opacity: flip.value >= 0.5 ? 0 : 1 }));
  /*
   * A beaten hand is ringed whole.
   *
   * For a winner the ring still marks only the cards that make the best five,
   * because that is the answer to "why did it win". A loser has no best five
   * to point at, and ringing one of their cards and not the other would be
   * claiming something about a hand that simply lost, so both are ringed and
   * neither is dimmed.
   */
  const lost = tone === 'lost';
  /*
   * A hand that is face up but not yet decided.
   *
   * Everyone is all in and the board is still coming, so there is no verdict
   * to draw. Falling through to the winner's branch would have dimmed every
   * card, because nothing is part of a best five yet, and a table of dimmed
   * cards reads as every hand having lost.
   */
  const undecided = tone === 'pending';
  const ringed = !undecided && (lost || highlight);
  const ringStyle = useAnimatedStyle(() => ({ opacity: ringed ? ring.value : 0 }));
  // Its own fade: a winner's card outside the best five carries no ring, and
  // the caption still has to show on it.
  const captionStyle = useAnimatedStyle(() => ({ opacity: undecided ? 0 : ring.value }));
  const dimStyle = useAnimatedStyle(() => ({
    // Cards outside the best five fade back once the ring lands on the others.
    opacity: ringed || undecided ? 1 : 1 - 0.55 * ring.value,
  }));

  return (
    <Animated.View style={[styles.card, { width: bigSize, height: h }, moveStyle]}>
      <Animated.View style={[{ width: bigSize, height: h }, flipStyle]}>
        <Animated.View
          style={[styles.ring, lost && styles.ringLost, { borderRadius: bigSize * 0.085 + 2 }, ringStyle]}
          pointerEvents="none"
        />
        <Animated.View style={[styles.stack, backStyle]}>
          <PlayingCard size={bigSize} faceDown />
        </Animated.View>
        <Animated.View style={[styles.stack, faceStyle, dimStyle]}>
          <PlayingCard size={bigSize} rank={card?.rank} suit={card?.suit as Suit | undefined} faceDown={!card} style={ringed ? NO_SHADOW : undefined} />
        </Animated.View>
      </Animated.View>
      {caption && !undecided ? (
        /*
         * On the pair's bottom edge rather than below it: a seat sits a few
         * points under the row, and a line of text there landed on it. It
         * fades in with the ring, so it never names a hand before the verdict.
         */
        <Animated.View
          pointerEvents="none"
          style={[
            styles.caption,
            // Mostly over the cards' bottom edge, a quarter below it: a seat
            // sits a few points under the row and the pill must clear it.
            { top: h - CAPTION_H * 0.75, left: bigSize / 2 + caption.dx - caption.span / 2, width: caption.span },
            captionStyle,
          ]}
        >
          {/* The pill is a view, not a styled Text: iOS stretches a Text's
              background box and pins the words to its bottom-left corner. */}
          <View style={[styles.pill, lost ? styles.pillLost : styles.pillWon]}>
            <Text style={[styles.captionText, lost ? styles.captionTextLost : styles.captionTextWon]} numberOfLines={1}>
              {caption.text}
            </Text>
          </View>
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  layer: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 30 },
  card: { position: 'absolute' },
  stack: { position: 'absolute', top: 0, left: 0 },
  ring: {
    position: 'absolute',
    top: -2,
    left: -2,
    right: -2,
    bottom: -2,
    borderWidth: 2,
    borderColor: colors.gold,
    backgroundColor: 'rgba(214,180,92,0.16)',
  },
  ringLost: { borderColor: colors.red, backgroundColor: 'rgba(238,81,64,0.16)' },
  caption: { position: 'absolute', height: CAPTION_H, alignItems: 'center', justifyContent: 'center' },
  // The pill is only as wide as its words; the box above spans the pair so it
  // can centre them.
  pill: { height: CAPTION_H, paddingHorizontal: 10, borderRadius: CAPTION_H / 2, borderWidth: 1, justifyContent: 'center' },
  pillWon: { backgroundColor: colors.gold, borderColor: colors.goldDeep },
  pillLost: { backgroundColor: 'rgba(20,24,30,0.94)', borderColor: colors.red },
  captionText: { fontFamily: fonts.bold, fontSize: 12, lineHeight: 15, textAlign: 'center' },
  captionTextWon: { color: '#2A2210' },
  captionTextLost: { color: colors.onDark },
});
