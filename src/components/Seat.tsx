import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, Image } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { useAnimatedStyle, useSharedValue, withRepeat, withTiming, withSequence, cancelAnimation, Easing, ZoomIn, FadeOut, FadeInDown } from 'react-native-reanimated';
import { AnimatedPal } from './AnimatedPal';
import { PalMotion } from './PalMotion';
import { ChipStack } from './ChipStack';
import { PlayingCard } from './PlayingCard';
import { DealtCard } from './DealtCard';
import { colors, fonts, radii, shadows, spacing, numeric, motion, easings } from '../theme/theme';
import type { PalConfig } from '../avatar/palConfig';
import type { PalExpression } from './PalAvatar';
import type { Emote } from './EmoteBar';
import type { Player } from '../engine';
import type { CardBackVariant } from './CardBack';
import type { MaybeHoleCard } from '../game/holeCardExposure';
import { propsEqual } from './propsEqual';
import { MESSAGE_MAX_WIDTH, messageBubbleMaxWidth, messageBubbleShift } from './messageBubbleLayout';

export interface SeatProps {
  player: Player;
  pal: PalConfig;
  isCurrent: boolean;
  isDealer: boolean;
  isHuman: boolean;
  showCards?: boolean;
  shownCards?: readonly boolean[];
  displayCards?: readonly MaybeHoleCard[];
  won?: boolean;
  /**
   * Beaten at a showdown.
   *
   * Gold alone only says who won; it leaves everyone else looking exactly as
   * they did mid-hand, so a player has to read the result panel to find out
   * they lost. Red says it on the seat, and only for someone who actually got
   * to the end of the hand: folding is not losing a showdown.
   */
  lost?: boolean;
  reaction?: PalExpression;
  idleMotion?: boolean;
  /**
   * This seat's chance to win the pot right now, 0..1, or null for no badge.
   * Set only during an all-in showdown, where every live hand is face up and
   * the board is running out, so the figure is the same on every device.
   */
  winPct?: number | null;
  /** Compact vertical pod (avatar over a small name tag), used for opponents. */
  compact?: boolean;
  /** A reaction the player is currently "saying" (shown as a bubble). */
  emote?: Emote | null;
  /**
   * Where this seat sits across the table, so a typed message can be wider
   * than the seat and still stay on screen: the seat's centre and the table's
   * width, in the table's own coordinates.
   */
  bubbleRoom?: { centerX: number; areaWidth: number };
  /** Changes each hand so the deal animation replays. */
  dealKey?: string;
  /** Offset (px) the cards are thrown from, the middle of the felt. */
  dealFrom?: { x: number; y: number };
  /** Delay before this player's first card is thrown. */
  dealDelay?: number;
  /** Gap between this player's first and second card (one lap of the table). */
  dealStep?: number;
  /** Whether to animate the deal at all (off when resuming or anims disabled). */
  dealAnimate?: boolean;
  showBet?: boolean;
  /** The chips in front of this seat are a call, so the pill says so instead of the amount. */
  called?: boolean;
  /**
   * Avatar diameter for a compact pod. A short-handed table has room to spare,
   * so faces get bigger the fewer opponents there are - at six-plus they have to
   * shrink or neighbouring pods collide on the seat arc.
   */
  avatarSize?: number;
  /**
   * Width the pod has on the rail. A full table narrows every pod so all of
   * them fit along one arc; the tag, the stack and the cards beside the head
   * shrink with it rather than spilling onto the next seat.
   */
  podWidth?: number;
  /**
   * The showdown overlay has taken ownership of this player's hole cards and is
   * flying them to the middle, so the pod must stop drawing its own copy.
   */
  handOff?: boolean;
  /** Which card back design to print, from Settings. */
  back?: CardBackVariant;
  /**
   * Draw the hole cards on the pod's left instead of its right.
   *
   * For a seat pinned to the right rail. The cards hang outside the pod by
   * design, so they can look tucked beside the head rather than under it, and
   * on the rightmost seat that put them off the edge of the screen.
   */
  cardsLeft?: boolean;
}

/** A player pod around the felt: animated Pal, name, stack, status, and cards. */
/**
 * How tall the bet row is, with or without a pill in it.
 *
 * Big enough for the whole pill: the text, its padding, its border and the
 * margin above it. Set too small, the slot clipped the amount somebody had
 * bet, which is the one number on a pod that must never be half readable.
 *
 * A constant rather than a measurement, because the entire point is that it
 * never changes: the pod's height is what the lane and the board are measured
 * from, so anything that can resize it moves the whole table.
 */
const BET_SLOT_H = 28;

/**
 * How wide one chip in front of a seat is.
 *
 * Chosen so that the tallest stack the compact look will draw, six chips,
 * still fits the reserved slot: a chip is `0.52w` of face plus `0.24w` of
 * wall, and each one below the top adds `0.173w`. At 16 that is 26 points
 * against a 28 point slot. Larger and a big bet would climb over the name.
 */
const BET_CHIP_W = 16;

/** How big an opponent's hole card is while it is still face down. */
const SEAT_CARD = 26;

/**
 * How much bigger a card gets once its owner turns it over, on the screens of
 * everybody except the person who turned it.
 *
 * An opponent's cards are tiny, which is enough to say "two cards, face down"
 * and nowhere near enough to read a rank across the table. Turning one over is
 * a deliberate act aimed at the other players, so if they cannot read it the
 * act does nothing.
 *
 * It used to be 4, and it was never applied: the constant lived on the branch
 * that draws a non-compact seat, and the only non-compact seat is the hero's
 * own, which never renders cards here. Every opponent is compact, and the
 * compact branch drew a shown card at 24pt against 18pt face down. So the card
 * that mattered barely moved while the code claimed it quadrupled.
 */
const EXPOSED_CARD_SCALE = 2.5;

/** A compact pod's width when the rail has room for it. */
const COMPACT_POD_W = 84;

function SeatInner({ player, pal, isCurrent, isDealer, isHuman, showCards, shownCards, displayCards, won, lost, reaction, idleMotion = true, compact = false, emote = null, dealKey, dealFrom, dealDelay = 0, dealStep = 400, dealAnimate = true, showBet = true, called = false, handOff = false, back, cardsLeft = false, avatarSize = 42, podWidth = COMPACT_POD_W, winPct = null, bubbleRoom }: SeatProps) {
  const dimmed = player.folded || player.sittingOut;
  const pulse = useSharedValue(0);

  useEffect(() => {
    if (isCurrent) {
      /*
       * Three beats to catch the eye, then a steady ring.
       *
       * It used to pulse for the whole turn, and measured on the simulator
       * that one ring was the single most expensive thing on the table:
       * about 13% CPU with it against 8% without, for a whole 20-60 second
       * turn, every turn. The cue that matters is the change of turn, which
       * the beats still give; after that a lit ring says the same thing
       * without asking for a new frame sixty times a second.
       */
      pulse.value = withSequence(
        withRepeat(withSequence(
          withTiming(1, { duration: 700, easing: Easing.inOut(Easing.quad) }),
          withTiming(0.35, { duration: 700, easing: Easing.inOut(Easing.quad) }),
        ), 3, false),
        withTiming(1, { duration: 500, easing: Easing.inOut(Easing.quad) }),
      );
    } else {
      cancelAnimation(pulse);
      pulse.value = 0;
    }
    return () => cancelAnimation(pulse);
  }, [isCurrent, pulse]);

  const glowStyle = useAnimatedStyle(() => ({ opacity: pulse.value, transform: [{ scale: 1 + pulse.value * 0.06 }] }));

  // Hole cards sit tiny beside the avatar while they're face down. Once they're
  // turned over they have to be readable, so they're rendered at full size and
  // scaled *down* while hidden, scaling a 18pt card up would just look soft.
  const HOLE_SIZE = 24;
  const HOLE_MIN = 18 / HOLE_SIZE;
  /*
   * Face down the cards are only a marker that this player is still in, and
   * at 18pt, tucked against the head, they covered a good part of the face on
   * a full table. They sit at 12pt now. A shown or tabled card is sized as it
   * always was, from the 18pt reference, so showing still reads the same.
   */
  const HOLE_FACE_DOWN = 12 / HOLE_SIZE;
  const anyCardShown = !!showCards || shownCards?.some(Boolean) === true;
  const shown = useSharedValue(anyCardShown ? 1 : HOLE_FACE_DOWN);
  useEffect(() => {
    shown.value = withTiming(anyCardShown ? 1 : HOLE_FACE_DOWN, {
      duration: motion.base,
      easing: Easing.bezier(...easings.out),
    });
  }, [anyCardShown, shown, HOLE_FACE_DOWN]);
  const holeStyle = useAnimatedStyle(() => ({ transform: [{ scale: shown.value }] }));
  const cardsToDisplay = displayCards ?? player.holeCards;
  const hasHoleCardsToDisplay = cardsToDisplay.some(Boolean);
  const cardFaceUp = (index: number): boolean => !!showCards || shownCards?.[index] === true;
  /** Turned over by its owner mid hand, rather than tabled at a showdown. */
  const deliberatelyShown = (index: number): boolean => !showCards && shownCards?.[index] === true;
  const anyDeliberatelyShown = !showCards && shownCards?.some(Boolean) === true;
  /*
   * The size a card jumps to when its owner turns it over, measured against
   * the 18pt it sits at face down.
   *
   * Showing a card is aimed at the rest of the table, so the only size that
   * matters is the size it is on *their* screens. The person who showed it
   * already knows what it is, which is why their own copy no longer grows.
   */
  const seatCardSize = (index: number): number => (
    deliberatelyShown(index) ? Math.round(HOLE_SIZE * HOLE_MIN * EXPOSED_CARD_SCALE) : HOLE_SIZE
  );

  /*
   * A motion is performed by the Pal already sitting here, not by a second
   * one drawn above it.
   *
   * It used to render a whole `PalMotion` in the emote slot above the head,
   * which put a 64 point copy of the same character directly over a 42 point
   * one: the gesture read as a stranger leaning into the seat rather than as
   * the player waving. Swapping the avatar for the duration is the thing the
   * gesture is actually describing, and it needs no extra room on the felt.
   */
  const motionEmote = emote && emote.type === 'palMotion' ? emote : null;
  /*
   * A fresh key per arriving reaction, so the same motion sent twice in a row
   * plays twice. An `Emote` carries no timestamp by the time it reaches a
   * seat, so object identity is the only thing that changes.
   */
  const motionReplayKey = useMemo(() => Date.now(), [emote]);
  const palReaction = won ? 'happy' : lost ? 'sad' : reaction;
  // The win% badge, present only when a figure was passed (an all-in showdown).
  const winBadge = typeof winPct === 'number' ? `${Math.round(winPct * 100)}%` : null;
  const renderPal = (size: number) => (
    motionEmote
      ? <PalMotion config={pal} motionId={motionEmote.value} size={size} replayKey={motionReplayKey} />
      : (
        <AnimatedPal
          config={pal}
          size={size}
          alive={idleMotion && !dimmed}
          reaction={palReaction}
          // Whoever the table is waiting on, or who just reacted, gets the
          // full idle; everyone else fidgets in bursts.
          energy={isCurrent || emote ? 'full' : 'calm'}
        />
      )
  );

  // The ring is the avatar plus a fixed border allowance.
  const ringSize = avatarSize + 10;
  // Narrow pods share the rail with a neighbour a few points away, so the
  // cards tuck in over the head instead of hanging off its side.
  const narrow = podWidth < COMPACT_POD_W - 20;
  const cardTuck = narrow ? -4 : -15;
  // A roomy table keeps the pod it always had; only a crowded rail narrows it.
  const wrapW = narrow ? podWidth + 4 : COMPACT_POD_W;

  // Compact vertical pod for opponents: a round avatar with a small name/stack
  // tag beneath it. Keeps each seat narrow so the felt stays uncluttered.
  if (compact) {
    return (
      <View style={[styles.cWrap, { width: wrapW }]}>
        {emote && <EmoteBubble emote={emote} pal={pal} mine={isHuman} room={bubbleRoom} />}
        <View style={styles.cAvatarWrap}>
        {winBadge && !dimmed && (
          <View style={styles.winPill} pointerEvents="none"><Text style={styles.winPillText}>{winBadge}</Text></View>
        )}
        {hasHoleCardsToDisplay && !dimmed && !handOff && (
          <Animated.View
            key={dealKey}
            style={[
              styles.cCards,
              /*
               * The side offset is applied here rather than in the stylesheet
               * because it has to be able to switch sides. Setting both edges
               * and relying on one being overridden does not work: whichever
               * loses is still applied, and the group stretches across the
               * pod instead of sitting beside the head.
               */
              cardsLeft
                ? { left: anyCardShown ? -8 : cardTuck }
                : { right: anyCardShown ? -8 : cardTuck },
              anyCardShown && styles.cCardsShown,
              // A card turned over on purpose is drawn large, so the group it
              // sits in has to move clear of the avatar rather than tuck
              // behind it. Centred on the pod, not pushed further right: the
              // seats are packed to within a pod's width of each other, and
              // anything reaching outside `cWrap` lands on a neighbour.
              anyDeliberatelyShown && styles.cCardsExposed,
              holeStyle,
            ]}
            pointerEvents="none"
          >
            <View style={{ transform: [{ rotate: anyDeliberatelyShown ? '-3deg' : '-6deg' }] }}>
              <DealtCard
                rank={cardsToDisplay[0]?.rank}
                suit={cardsToDisplay[0]?.suit as any}
                size={seatCardSize(0)}
                dimmed={dimmed}
                back={back}
                faceUp={cardFaceUp(0)}
                animate={dealAnimate}
                delay={dealDelay}
                fromX={dealFrom?.x ?? 0}
                fromY={dealFrom?.y ?? 120}
              />
            </View>
            <View style={{
              marginLeft: -seatCardSize(1) * (anyDeliberatelyShown ? 0.2 : 0.6),
              transform: [{ rotate: anyDeliberatelyShown ? '5deg' : '10deg' }],
            }}>
              <DealtCard
                rank={cardsToDisplay[1]?.rank}
                suit={cardsToDisplay[1]?.suit as any}
                size={seatCardSize(1)}
                dimmed={dimmed}
                back={back}
                faceUp={cardFaceUp(1)}
                animate={dealAnimate}
                delay={dealDelay + dealStep}
                fromX={dealFrom?.x ?? 0}
                fromY={dealFrom?.y ?? 120}
              />
            </View>
          </Animated.View>
        )}
          {isCurrent && (
            <Animated.View
              style={[styles.cGlow, { borderRadius: ringSize / 2 + 6 }, glowStyle]}
              pointerEvents="none"
            />
          )}
          <View style={[
            styles.cRing,
            { width: ringSize, height: ringSize, borderRadius: ringSize / 2 },
            isCurrent && styles.cRingActive,
            won && styles.cRingWon,
            lost && styles.cRingLost,
            { opacity: dimmed ? 0.34 : 1 },
          ]}>
            {renderPal(avatarSize)}
          </View>

          {isDealer && <View style={styles.cDealer}><Text style={styles.dealerText}>D</Text></View>}
        </View>
        <View style={[styles.cTag, { maxWidth: wrapW }, narrow && styles.cTagNarrow, won && styles.cTagWon, lost && styles.cTagLost, { opacity: dimmed ? 0.45 : 1 }]}>
          <Text style={[styles.cName, { maxWidth: wrapW - 8 }, narrow && styles.cNameNarrow]} numberOfLines={1}>{player.name}</Text>
          <Text style={[styles.cChips, narrow && styles.cChipsNarrow]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{player.chips.toLocaleString()}</Text>
        </View>
        {player.allIn && <View style={styles.allIn}><Text style={styles.allInText}>ALL IN</Text></View>}
        {/*
          * The slot is always here, the pill is not.
          *
          * Rendering the pill only when there were chips in front of somebody
          * made the pod taller the moment they bet and shorter again when the
          * pot was swept. The avatar and the name tag jumped every street, and
          * because the whole table is measured down from the pod, the board
          * slid with it. Reserving the row costs a few points of felt once and
          * holds everything still.
          */}
        <View style={styles.betSlot}>
          {showBet && player.currentBet > 0 && !player.sittingOut && (
            <BetChips amount={player.currentBet} called={called} />
          )}
        </View>
      </View>
    );
  }

  return (
    <View style={styles.wrap}>
      {emote && <EmoteBubble emote={emote} pal={pal} mine={isHuman} room={bubbleRoom} />}
      {!isHuman && hasHoleCardsToDisplay && (
        <View style={styles.cards}>
          {/*
            * A card somebody turned over on purpose is drawn at twice size.
            *
            * An opponent's cards are 26 points, which is enough to say "two
            * cards, face down" and nowhere near enough to read a rank across
            * the table. Turning one over is a deliberate act aimed at the
            * other players, so if they cannot actually see it the act does
            * nothing. Only mid hand: at a showdown every hand is face up and
            * enlarging all of them would crowd the felt.
            */}
          <PlayingCard
            faceDown={!cardFaceUp(0)}
            rank={cardsToDisplay[0]?.rank}
            suit={cardsToDisplay[0]?.suit as any}
            size={seatCardSize(0)}
            dimmed={dimmed}
            back={back}
            style={deliberatelyShown(0) ? styles.liftedCard : undefined}
          />
          <PlayingCard
            faceDown={!cardFaceUp(1)}
            rank={cardsToDisplay[1]?.rank}
            suit={cardsToDisplay[1]?.suit as any}
            size={seatCardSize(1)}
            dimmed={dimmed}
            back={back}
            style={[{ marginLeft: -10 }, deliberatelyShown(1) ? styles.liftedCard : null]}
          />
        </View>
      )}

      <View style={styles.podWrap}>
        {isCurrent && <Animated.View style={[styles.glow, glowStyle]} pointerEvents="none" />}
        <View style={[styles.pod, shadows.soft, isCurrent && styles.podActive, won && styles.podWon, lost && styles.podLost, { opacity: dimmed ? 0.5 : 1 }]}>
          <View style={styles.avatarWrap}>
            {renderPal(40)}
            {winBadge && !dimmed && (
              <View style={styles.winPill} pointerEvents="none"><Text style={styles.winPillText}>{winBadge}</Text></View>
            )}
          </View>
          <View style={styles.info}>
            <View style={styles.nameRow}>
              <Text style={styles.name} numberOfLines={1}>{player.name}</Text>
              {isDealer && (
                <View style={styles.dealer}><Text style={styles.dealerText}>D</Text></View>
              )}
            </View>
            <View style={styles.stackRow}>
              <Text style={styles.chips}>{player.chips.toLocaleString()}</Text>
              {player.allIn && (
                <View style={styles.allIn}><Text style={styles.allInText}>ALL IN</Text></View>
              )}
            </View>
          </View>
        </View>
      </View>

      {/* Reserved whether or not there are chips out, so the pod never
          changes height mid hand. See the note on the compact seat above. */}
      <View style={styles.betSlot}>
        {showBet && player.currentBet > 0 && !player.sittingOut && (
          <BetChips amount={player.currentBet} called={called} />
        )}
      </View>
    </View>
  );
}

/**
 * The chips somebody has actually pushed out, next to what they are worth.
 *
 * The bet used to be a number in a pill with no chips anywhere near it: the
 * only chips on the felt were the ones in flight, so between animations the
 * table had money on it that was drawn as text. A stack in front of the seat
 * is what the amount means.
 *
 * The box around the stack is a fixed height on purpose. The pod's height is
 * what the lane and the board are measured from, so a stack that grew the
 * slot would move the whole table every time somebody bet, which is the
 * thing the reserved slot above exists to prevent. The stack is pinned to the
 * bottom of that box and allowed to grow up past it, which is also how real
 * chips behave, and it has the rest of the slot to grow into before it could
 * reach the name.
 */
function BetChips({ amount, called }: { amount: number; called?: boolean }) {
  return (
    <View style={styles.betRow}>
      <View style={styles.betChips} pointerEvents="none">
        <ChipStack amount={amount} size={BET_CHIP_W} showLabel={false} compact />
      </View>
      <View style={styles.bet}><Text style={styles.betText}>{called ? 'Call' : amount.toLocaleString()}</Text></View>
    </View>
  );
}

/** A short-lived reaction bubble that pops above a player's seat. */
function EmoteBubble({ emote, pal, mine, room }: { emote: Emote; pal: PalConfig; mine: boolean; room?: { centerX: number; areaWidth: number } }) {
  const t = useSharedValue(0);
  // How far a typed message slides in from the edge of the table, worked out
  // from its own measured width once it has laid out.
  const [shift, setShift] = useState(0);
  /*
   * Below the seat instead of above it, when above would run under the
   * status bar or the Dynamic Island. A seat on the top of the rail has only
   * a few points between its face and the top of the screen, and a message
   * grown upward from there was drawn straight through the island.
   */
  const [below, setBelow] = useState(false);
  const anchorRef = useRef<React.ComponentRef<typeof View>>(null);
  const insets = useSafeAreaInsets();
  useEffect(() => {
    if (emote.anim) {
      const dur = emote.anim === 'spin' ? 850 : emote.anim === 'shake' ? 220 : 480;
      t.value = withRepeat(withTiming(1, { duration: dur, easing: Easing.inOut(Easing.quad) }), -1, emote.anim !== 'spin');
    } else {
      t.value = 0;
    }
    return () => cancelAnimation(t);
  }, [emote, t]);

  const animStyle = useAnimatedStyle(() => {
    switch (emote.anim) {
      case 'bounce': return { transform: [{ translateY: -12 * t.value }] };
      case 'spin': return { transform: [{ rotate: `${t.value * 360}deg` }] };
      case 'pulse': return { transform: [{ scale: 1 + t.value * 0.35 }] };
      case 'shake': return { transform: [{ rotate: `${(t.value - 0.5) * 34}deg` }] };
      case 'burst': return { transform: [{ scale: 1 + t.value * 0.28 }] };
      default: return {};
    }
  });

  const isText = emote.type === 'text';
  const isGif = emote.type === 'gif';
  // Text/GIF slide in gently; emoji & stickers keep a lively pop.
  // Fast, small, eased, no springy overshoot.
  const entering = isText || isGif
    ? FadeInDown.duration(motion.fast).easing(Easing.bezier(...easings.out))
    : ZoomIn.duration(motion.fast).easing(Easing.bezier(...easings.out));
  const isEmoji = emote.type === 'emoji';
  const textStyle = isText ? [styles.emoteText, styles.messageText] : emote.type === 'sticker' ? styles.emoteSticker : styles.emoteEmoji;

  /*
   * A motion has nothing to put up here.
   *
   * The seat performs it with the Pal already drawn at the pod, which is the
   * whole point of a gesture: it belongs to the character, not to a bubble
   * floating over their head. This used to draw a second, larger Pal in the
   * emote slot, so a wave appeared as another copy of you leaning in.
   */
  if (emote.type === 'palMotion') return null;

  /*
   * A typed message gets its own anchor: wide, centred on the seat, and hung
   * from the top of the seat so it grows upward into the empty space above
   * the face rather than down over it.
   *
   * The anchor has to be the bubble's full width. It used to span the seat,
   * about 118pt, and a child cannot lay out wider than its parent, so every
   * message wrapped at the seat's width whatever the bubble's own cap said.
   */
  const maxW = room ? messageBubbleMaxWidth(room.areaWidth) : MESSAGE_MAX_WIDTH;
  const anchorStyle = isText
    ? [styles.messageAnchor, below ? styles.messageAnchorBelow : styles.messageAnchorAbove, { width: maxW, marginLeft: -maxW / 2, transform: [{ translateX: shift }] }]
    : styles.emoteAnchor;
  const checkRoomAbove = () => {
    if (below) return; // once moved down it stays, so it cannot flicker between the two
    // A frame later: in the layout pass itself the view is not attached to
    // the window yet and reports zeros, which read as "no room above" and
    // sent every bubble below its seat.
    requestAnimationFrame(() => {
      anchorRef.current?.measureInWindow((_x, y, _w, h) => {
        if (h > 0 && y < insets.top + 4) setBelow(true);
      });
    });
  };

  return (
    <View ref={anchorRef} style={anchorStyle} pointerEvents="none" onLayout={isText ? checkRoomAbove : undefined}>
      {/*
        * The entrance and the loop live on two views. A layout animation and an
        * animated transform on the same view fight over `transform`.
        *
        * The loop moves the whole bubble, not the glyph inside it. On the
        * glyph, a bounce lifted the emoji 12pt out through the top of the
        * bubble and a pulse grew it 35% past the sides, which is the emoji
        * "cut off by the border" a tester reported.
        */}
      <Animated.View entering={entering} exiting={FadeOut.duration(motion.instant)}>
        <Animated.View
          style={[styles.emoteBubble, isEmoji && styles.emoteBubbleEmoji, isText && styles.messageBubble, isText && { maxWidth: maxW }, isText && (mine ? styles.messageBubbleMine : styles.messageBubbleTheirs), emote.type === 'sticker' && styles.emoteBubbleSticker, isGif && styles.emoteBubbleGif, shadows.soft, animStyle]}
          onLayout={isText && room ? (e) => setShift(messageBubbleShift(room.centerX, e.nativeEvent.layout.width, room.areaWidth)) : undefined}
        >
          {isGif ? (
            <Image source={{ uri: emote.value }} style={styles.emoteGif} resizeMode="cover" />
          ) : isText ? (
            /*
             * No line limit, so a message is never cut off with an ellipsis.
             * The text box caps a message at MESSAGE_MAX_LENGTH, which needs
             * at most two lines even on the narrowest phone, and the server
             * caps every reaction at 64 characters, so an older build's
             * longer message still shows in full on a third line. Balanced
             * and push-out breaking keep a wrapped message from leaving one
             * short word alone on its last line.
             */
            <Text style={textStyle} textBreakStrategy="balanced" lineBreakStrategyIOS="push-out">{emote.value}</Text>
          ) : (
            <Text style={textStyle} numberOfLines={2}>{emote.value}</Text>
          )}
        </Animated.View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center' },
  emoteAnchor: { position: 'absolute', top: -44, left: 0, right: 0, alignItems: 'center', zIndex: 30 },
  // Above and below are separate styles, not one overriding the other: a
  // later `bottom: undefined` does not clear an earlier `bottom`, and with both
  // edges pinned the bubble was crushed to a blank sliver.
  messageAnchor: { position: 'absolute', left: '50%', alignItems: 'center', zIndex: 30 },
  messageAnchorAbove: { bottom: '100%', marginBottom: 6 },
  messageAnchorBelow: { top: '100%', marginTop: 6 },
  emoteBubble: {
    backgroundColor: colors.surface, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.surfaceBorderStrong,
    paddingHorizontal: spacing.md, paddingVertical: 5, maxWidth: 150,
    // Centred both ways, so whatever is inside sits in the middle of the
    // bubble rather than at the top left of a box sized by somebody else.
    alignItems: 'center', justifyContent: 'center',
  },
  /*
   * A round bubble sized from the emoji's line, not a pill sized by padding.
   *
   * iOS draws emoji from Apple Color Emoji, whose glyphs sit higher and run
   * wider than the line box a 30pt system font reserves, so with no line
   * height the top of the glyph met the border and the glyph sat off centre.
   * The line height below gives the glyph its full box, and the minimum size
   * is that box plus the padding, so a single emoji is a circle with it in
   * the middle. Two emoji just make it a wider pill.
   */
  emoteBubbleEmoji: { minWidth: 50, minHeight: 50, paddingHorizontal: spacing.sm, paddingVertical: 6 },
  messageBubble: { borderWidth: 0, paddingVertical: spacing.sm },
  messageBubbleMine: { backgroundColor: colors.green },
  messageBubbleTheirs: { backgroundColor: colors.panelAlt },
  emoteBubbleSticker: { backgroundColor: 'transparent', borderWidth: 0, paddingHorizontal: 0, paddingVertical: 0 },
  emoteBubbleGif: { padding: 3, paddingHorizontal: 3, paddingVertical: 3, borderRadius: radii.md, maxWidth: 120 },
  emoteGif: { width: 96, height: 72, borderRadius: radii.sm },
  // Line heights at least 1.2x the size, for the reason on `emoteBubbleEmoji`.
  emoteEmoji: { fontSize: 28, lineHeight: 36, textAlign: 'center' },
  emoteSticker: { fontSize: 44, lineHeight: 54, textAlign: 'center' },
  emoteText: { fontFamily: fonts.semibold, fontSize: 13, lineHeight: 17, color: colors.onDark, textAlign: 'center' },
  // Centred like every other reaction. These are one or two word quick
  // reactions capped at 40 characters, not paragraphs, so a ragged left edge
  // only made a short word look as if it had slid to one side of its bubble.
  messageText: { color: colors.ink },
  cards: { flexDirection: 'row', marginBottom: 3 },
  podWrap: { alignItems: 'center', justifyContent: 'center' },
  glow: {
    position: 'absolute', top: -3, left: -3, right: -3, bottom: -3,
    borderRadius: radii.pill, borderWidth: 2, borderColor: colors.blue,
  },
  pod: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface,
    borderRadius: radii.pill, borderWidth: 1, borderColor: colors.surfaceBorder,
    paddingRight: spacing.md, paddingLeft: spacing.xs, paddingVertical: spacing.xs, minWidth: 118,
  },
  podActive: { borderColor: colors.blue, borderWidth: 2 },
  podWon: { borderColor: colors.gold, borderWidth: 2, backgroundColor: 'rgba(214,180,92,0.14)' },
  podLost: { borderColor: colors.red, borderWidth: 2, backgroundColor: 'rgba(238,81,64,0.14)' },
  avatarWrap: { width: 40, height: 40 },
  nameRow: { flexDirection: 'row', alignItems: 'center', minHeight: 18 },
  dealer: {
    marginLeft: 5, width: 18, height: 18, borderRadius: 9,
    backgroundColor: colors.gold, alignItems: 'center', justifyContent: 'center',
  },
  dealerText: { fontFamily: fonts.bold, fontSize: 10, color: '#2A2210' },
  stackRow: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 16 },
  allIn: { backgroundColor: colors.red, borderRadius: radii.pill, paddingHorizontal: 6, paddingVertical: 1 },
  allInText: { fontFamily: fonts.semibold, fontSize: 9, color: '#fff' },
  // Absolute so it overlays the avatar corner and never reflows the pod, which
  // the whole table is measured down from. Placement is intentionally outside
  // the avatar box by a few points; confirm on a simulator before shipping.
  winPill: {
    position: 'absolute', top: -6, right: -6, zIndex: 6,
    backgroundColor: colors.green, borderRadius: radii.pill,
    paddingHorizontal: 5, paddingVertical: 1, borderWidth: 1, borderColor: '#0006',
  },
  winPillText: { fontFamily: fonts.semibold, fontSize: 9, color: '#fff' },
  info: { marginLeft: 8 },
  name: { fontFamily: fonts.semibold, fontSize: 12, color: colors.onDark, maxWidth: 74, flexShrink: 1 },
  /* Bumped from 13. These are the numbers a decision is made on, and they
     were the smallest text on the felt. */
  chips: { fontFamily: fonts.bold, fontSize: 16, color: colors.onDark, ...numeric },
  /** Height of the bet row, held constant so the pod cannot resize. */
  /** Lifted clear so the enlarged card is not clipped by its neighbour. */
  liftedCard: { zIndex: 3 },
  betSlot: { height: BET_SLOT_H, justifyContent: 'flex-start', alignItems: 'center' },
  // The margin that used to sit on the pill, moved out so the chips beside it
  // share it and the two line up.
  betRow: { flexDirection: 'row', alignItems: 'flex-end', marginTop: spacing.xs },
  // Fixed height, so however tall the stack is the pod stays the same size.
  betChips: { height: BET_SLOT_H - spacing.xs, justifyContent: 'flex-end', marginRight: 3 },
  bet: { backgroundColor: colors.surfaceAlt, borderWidth: 1, borderColor: colors.surfaceBorder, borderRadius: radii.pill, paddingHorizontal: spacing.sm, paddingVertical: 2 },
  betText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.gold, ...numeric },

  // Compact vertical opponent pod
  cWrap: { alignItems: 'center', width: COMPACT_POD_W },
  // Tucked against the avatar's right edge, stacked above the head they read
  // as goggles/ears rather than as playing cards.
  // Rendered at full size and scaled down (see HOLE_SIZE), so the box is sized
  // for the big cards; the offsets keep the shrunken pair tucked beside the head.
  cCards: { position: 'absolute', top: 22, flexDirection: 'row', alignItems: 'center', zIndex: 2 },
  // Seats sit close together on the arc, so shown cards are only lifted a
  // little and tucked down-right: any bigger and neighbouring pods collide.
  cCardsShown: { top: 28, zIndex: 6 },
  /*
   * Where a deliberately shown card goes, which is a different problem.
   *
   * At 2.5x it no longer fits beside the avatar, and the felt to the right
   * belongs to the next seat along, so it is centred over the pod and lifted
   * above everything instead. It covers the avatar and the name tag while it
   * is up, which is the right trade: somebody chose to show this card, and
   * the whole point is that it is the thing you look at.
   */
  cCardsExposed: { left: 0, right: 0, top: 10, justifyContent: 'center', zIndex: 12 },
  cAvatarWrap: { alignItems: 'center', justifyContent: 'center' },
  cGlow: {
    position: 'absolute', top: -4, left: -4, right: -4, bottom: -4,
    borderRadius: 40, borderWidth: 2, borderColor: colors.blue,
  },
  cRing: {
    width: 52, height: 52, borderRadius: 26, backgroundColor: colors.surface,
    alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: colors.surfaceBorderStrong,
    overflow: 'hidden', ...shadows.soft,
  },
  cRingActive: { borderColor: colors.blue },
  cRingWon: { borderColor: colors.gold },
  cRingLost: { borderColor: colors.red },
  cDealer: {
    position: 'absolute', bottom: -2, right: 10, width: 18, height: 18, borderRadius: 9,
    backgroundColor: colors.gold, alignItems: 'center', justifyContent: 'center',
  },
  cTag: {
    marginTop: 3, alignItems: 'center', backgroundColor: colors.surface, borderRadius: radii.pill,
    borderWidth: 1, borderColor: colors.surfaceBorder, paddingHorizontal: 10, paddingVertical: 2, maxWidth: 84, ...shadows.soft,
  },
  cTagWon: { borderColor: colors.gold, backgroundColor: 'rgba(214,180,92,0.14)' },
  cTagLost: { borderColor: colors.red, backgroundColor: 'rgba(238,81,64,0.14)' },
  foldedChip: { marginTop: spacing.xs, backgroundColor: 'rgba(0,0,0,0.45)', borderRadius: radii.pill, paddingHorizontal: spacing.sm, paddingVertical: 1, borderWidth: 1, borderColor: colors.surfaceBorder },
  foldedChipText: { fontFamily: fonts.semibold, fontSize: 9, color: colors.onDarkMuted, letterSpacing: 0.3 },
  cName: { fontFamily: fonts.semibold, fontSize: 12, color: colors.onDark, maxWidth: 84 },
  cChips: { fontFamily: fonts.bold, fontSize: 15, color: colors.onDark, ...numeric },
  cTagNarrow: { paddingHorizontal: 4 },
  cNameNarrow: { fontSize: 10 },
  cChipsNarrow: { fontSize: 12 },
});

/**
 * Memoised by value: the table hands this fresh object literals on every
 * render, a timer tick included, so reference equality never skipped one.
 * See propsEqual.
 */
export const Seat = React.memo(SeatInner, propsEqual);
