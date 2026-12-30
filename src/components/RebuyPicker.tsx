import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { AnimatedNumber } from './AnimatedNumber';
import { ChipStack } from './ChipStack';
import { WiiButton } from './WiiButton';
import { clampRebuyAmount, rebuyAmountAt, rebuyProgressOf, type RebuyBounds } from '../game/rebuyApproval';
import { colors, easings, fonts, motion, radii, shadows, spacing } from '../theme/theme';

const THUMB = 30;
const SHEET_TRAVEL = 480;
const SPRING = { damping: 18, stiffness: 180, mass: 0.9 } as const;

export interface RebuyPickerProps {
  bounds: RebuyBounds;
  /** Slider step, a big blind. */
  step: number;
  /** Online the amount goes to the table for a yes; the button says so. */
  online: boolean;
  /** Shown when there is no range to pick from (nobody else has chips). */
  fallbackAmount: number;
  haptics: boolean;
  /** Online, the request is out and the table has not answered yet. */
  waiting?: boolean;
  /** Share of the rebuy clock left, 1 down to 0, when one is running for this player. */
  timeLeft?: number;
  /** Give up the seat. The other way out of the sheet; there is no close. */
  onLeave: () => void;
  onConfirm: (amount: number) => void;
}

/**
 * Pick how much to rebuy for.
 *
 * A bottom sheet in the same idiom as Live Stats, deliberately light on words:
 * the chips and the number are the message. It used to be a centred dialog
 * with a sentence of explanation, a hold-to-repeat stepper and a Cancel
 * button; a slider you can drag to any amount, with Min, half and Max one tap
 * away, replaces all three. The range is already the rule (a big blind up to
 * the biggest stack), so it does not need explaining, only showing.
 *
 * Gesture Handler needs its own root inside a React Native Modal on iOS, or
 * the slider never receives a touch.
 */
export function RebuyPicker({ bounds, step, online, fallbackAmount, haptics, waiting = false, timeLeft, onLeave, onConfirm }: RebuyPickerProps) {
  const noRange = bounds.max <= 0;
  // Clear of the home indicator on phones that have one.
  const insets = useSafeAreaInsets();
  const [amount, setAmount] = useState(noRange ? fallbackAmount : bounds.suggested);

  // Sheet in and out. Modal unmounts instantly, so leaving animates first and
  // only then hands control back.
  const sheetY = useSharedValue(SHEET_TRAVEL);
  const scrim = useSharedValue(0);
  const closing = useRef(false);
  useEffect(() => {
    sheetY.set(withSpring(0, SPRING));
    scrim.set(withTiming(1, { duration: motion.base, easing: Easing.bezier(...easings.out) }));
  }, [sheetY, scrim]);
  const leave = useCallback((then: () => void) => {
    if (closing.current) return;
    closing.current = true;
    scrim.set(withTiming(0, { duration: motion.base }));
    sheetY.set(withTiming(SHEET_TRAVEL, { duration: motion.base, easing: Easing.bezier(...easings.in) }, (done) => {
      if (done) runOnJS(then)();
    }));
  }, [scrim, sheetY]);

  /*
   * The rebuy clock as a bar that shrinks, not a number. The clock ticks once
   * a second, so each tick eases the bar to its new length over that second
   * and it reads as a steady shrink rather than a jump.
   */
  const clock = useSharedValue(timeLeft ?? 1);
  useEffect(() => {
    if (timeLeft === undefined) return;
    clock.set(withTiming(Math.max(0, Math.min(1, timeLeft)), { duration: 1000, easing: Easing.linear }));
  }, [timeLeft, clock]);
  const clockStyle = useAnimatedStyle(() => ({ width: `${clock.get() * 100}%` }));
  const clockUrgent = timeLeft !== undefined && timeLeft <= 0.22;

  // The slider. `progress` follows the finger exactly; the amount snaps to
  // whole big blinds and the thumb settles onto it when the finger lifts.
  const [trackWidth, setTrackWidth] = useState(0);
  const width = useSharedValue(0);
  const progress = useSharedValue(noRange ? 1 : rebuyProgressOf(bounds.suggested, bounds));

  const buzz = useCallback(() => {
    if (haptics) Haptics.selectionAsync().catch(() => {});
  }, [haptics]);

  /*
   * A tick when the amount lands on either end, so you can feel the floor and
   * the ceiling without looking. Not on every step, which on a wide range
   * would buzz continuously under the finger. Skipped on open, where the
   * suggested amount can already sit at the ceiling.
   */
  const opened = useRef(false);
  useEffect(() => {
    if (!opened.current) { opened.current = true; return; }
    if (amount === bounds.min || amount === bounds.max) buzz();
  }, [amount, bounds.min, bounds.max, buzz]);

  const fromTrack = useCallback((p: number) => setAmount(rebuyAmountAt(p, bounds, step)), [bounds, step]);
  // On release the thumb settles onto the snapped amount it is standing for.
  const settleThumb = useCallback((p: number) => {
    progress.set(withSpring(rebuyProgressOf(rebuyAmountAt(p, bounds, step), bounds), SPRING));
  }, [progress, bounds, step]);

  const slide = useMemo(() => {
    const follow = (x: number) => {
      'worklet';
      const w = width.get();
      if (w <= 0) return;
      const p = Math.max(0, Math.min(1, x / w));
      progress.set(p);
      runOnJS(fromTrack)(p);
    };
    return Gesture.Pan()
      .minDistance(0)
      .hitSlop({ top: 16, bottom: 16 })
      .onBegin((e) => follow(e.x))
      .onUpdate((e) => follow(e.x))
      .onFinalize(() => {
        runOnJS(settleThumb)(progress.get());
      });
  }, [width, progress, fromTrack, settleThumb]);

  const jumpTo = (value: number) => {
    const next = clampRebuyAmount(value, bounds);
    // The ends tick through the effect above; this covers taps in between.
    if (next !== bounds.min && next !== bounds.max) buzz();
    setAmount(next);
    progress.set(withSpring(rebuyProgressOf(next, bounds), SPRING));
  };

  const scrimStyle = useAnimatedStyle(() => ({ opacity: scrim.get() }));
  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: sheetY.get() }] }));
  const fillStyle = useAnimatedStyle(() => ({ width: progress.get() * width.get() }));
  const thumbStyle = useAnimatedStyle(() => ({ transform: [{ translateX: progress.get() * width.get() - THUMB / 2 }] }));

  // No Min: nobody rebuys for one big blind, and the slider still reaches it.
  const presets = [
    { label: '½', value: clampRebuyAmount(bounds.max / 2, bounds) },
    { label: 'Max', value: bounds.max },
  ];
  /*
   * Offline the chips land at once, so the sheet animates away and then
   * hands over. Online it stays up after asking, showing the wait, and closes
   * when the chips arrive; if the table says no it comes back to life.
   */
  const confirm = () => {
    if (waiting) return;
    if (online) onConfirm(amount);
    else leave(() => onConfirm(amount));
  };

  return (
    /*
     * Not dismissable. This is the only way back into the game, so closing it
     * would leave a busted player with no rebuy and no way to leave but the
     * back arrow: the two buttons are the two answers. Android's back button
     * does nothing here for the same reason.
     */
    <Modal visible transparent animationType="none" onRequestClose={() => {}} statusBarTranslucent>
      <GestureHandlerRootView style={styles.root}>
        <Animated.View style={[styles.scrim, scrimStyle]} />
        <Animated.View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.md }, shadows.raised, sheetStyle]} accessibilityViewIsModal>
          <View style={styles.handle} />
          <View style={styles.header}>
            <Text style={styles.title}>{waiting ? 'Waiting for the table' : 'Rebuy'}</Text>
          </View>
          {timeLeft !== undefined && (
            <View style={styles.clockTrack} accessibilityLabel="Time left to rebuy" accessibilityValue={{ min: 0, max: 100, now: Math.round(timeLeft * 100) }}>
              <Animated.View style={[styles.clockFill, clockUrgent && styles.clockFillUrgent, clockStyle]} />
            </View>
          )}

          <View style={styles.hero}>
            <View style={styles.chips} pointerEvents="none">
              <ChipStack amount={amount} size={30} showLabel={false} />
            </View>
            <AnimatedNumber
              value={amount}
              durationMs={260}
              format={(n) => Math.round(n).toLocaleString()}
              style={styles.amount}
              accessibilityLabel={`Rebuy amount ${amount}`}
            />
          </View>

          {!noRange && (
            <View style={[styles.controls, waiting && styles.controlsWaiting]} pointerEvents={waiting ? 'none' : 'auto'}>
              <GestureDetector gesture={slide}>
                <View
                  style={styles.track}
                  onLayout={(e) => {
                    const w = e.nativeEvent.layout.width;
                    width.set(w);
                    setTrackWidth(w);
                  }}
                  accessible
                  accessibilityRole="adjustable"
                  accessibilityLabel="Rebuy amount"
                  accessibilityValue={{ min: bounds.min, max: bounds.max, now: amount }}
                  accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
                  onAccessibilityAction={(e) => jumpTo(amount + (e.nativeEvent.actionName === 'increment' ? step : -step))}
                >
                  <View style={styles.rail} />
                  <Animated.View style={[styles.fill, fillStyle]} />
                  {trackWidth > 0 && <Animated.View style={[styles.thumb, shadows.soft, thumbStyle]} />}
                </View>
              </GestureDetector>
              <View style={styles.ends}>
                <Text style={styles.end}>{bounds.min.toLocaleString()}</Text>
                <Text style={styles.end}>{bounds.max.toLocaleString()}</Text>
              </View>
              <View style={styles.presets}>
                {presets.map((p) => {
                  const on = amount === p.value;
                  return (
                    <Pressable
                      key={p.label}
                      onPress={() => jumpTo(p.value)}
                      style={[styles.preset, on && styles.presetOn]}
                      accessibilityRole="button"
                      accessibilityLabel={`${p.label === '½' ? 'Half' : p.label}, ${p.value}`}
                      accessibilityState={{ selected: on }}
                    >
                      <Text style={[styles.presetText, on && styles.presetTextOn]}>{p.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}

          <View style={styles.actions}>
            <WiiButton label="Leave table" variant="white" size="md" onPress={() => leave(onLeave)} style={styles.leave} />
            <WiiButton
              label={waiting ? 'Waiting\u2026' : `Rebuy ${amount.toLocaleString()}`}
              variant="gold"
              size="md"
              disabled={waiting}
              onPress={confirm}
              style={styles.rebuy}
            />
          </View>
        </Animated.View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  scrim: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(8,10,18,0.66)' },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.lg + 6,
    borderTopRightRadius: radii.lg + 6,
    borderWidth: 1,
    borderBottomWidth: 0,
    borderColor: colors.surfaceBorderStrong,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    gap: spacing.md,
  },
  handle: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: colors.surfaceBorderStrong },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontFamily: fonts.bold, fontSize: 20, color: colors.onDark },
  clockTrack: { height: 4, borderRadius: 2, backgroundColor: colors.surfaceAlt, overflow: 'hidden', marginTop: -spacing.xs },
  clockFill: { height: 4, borderRadius: 2, backgroundColor: colors.gold },
  clockFillUrgent: { backgroundColor: colors.red },
  controls: { gap: spacing.md },
  controlsWaiting: { opacity: 0.45 },
  actions: { flexDirection: 'row', gap: spacing.sm },
  leave: { flex: 1 },
  // Sized so "Leave table" stays on one line; at the large size it wrapped.
  rebuy: { flex: 1.3 },
  hero: { alignItems: 'center', gap: spacing.xs, minHeight: 112, justifyContent: 'flex-end' },
  chips: { minHeight: 52, justifyContent: 'flex-end' },
  amount: { fontFamily: fonts.bold, fontSize: 40, lineHeight: 46, color: colors.gold, fontVariant: ['tabular-nums'] },
  track: { height: THUMB, justifyContent: 'center', marginHorizontal: THUMB / 2 },
  rail: { height: 8, borderRadius: 4, backgroundColor: colors.surfaceAlt, borderWidth: 1, borderColor: colors.surfaceBorderStrong },
  fill: { position: 'absolute', left: 0, height: 8, borderRadius: 4, backgroundColor: colors.gold },
  thumb: {
    position: 'absolute', left: 0, width: THUMB, height: THUMB, borderRadius: THUMB / 2,
    backgroundColor: colors.onDark, borderWidth: 3, borderColor: colors.gold,
  },
  ends: { flexDirection: 'row', justifyContent: 'space-between', marginTop: -spacing.sm },
  end: { fontFamily: fonts.medium, fontSize: 12, color: colors.onDarkSoft, fontVariant: ['tabular-nums'] },
  presets: { flexDirection: 'row', justifyContent: 'center', gap: spacing.sm },
  preset: {
    minWidth: 64, height: 36, paddingHorizontal: spacing.md, borderRadius: radii.pill,
    borderWidth: 1, borderColor: colors.surfaceBorderStrong, backgroundColor: colors.surfaceAlt,
    alignItems: 'center', justifyContent: 'center',
  },
  presetOn: { borderColor: colors.gold, backgroundColor: 'rgba(240,180,42,0.16)' },
  presetText: { fontFamily: fonts.semibold, fontSize: 15, color: colors.onDarkSoft },
  presetTextOn: { color: colors.gold },
});
