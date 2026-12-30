import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, View, Text, StyleSheet, Modal, Pressable, ScrollView, useWindowDimensions } from 'react-native';
import { showAlert } from '../components/alertBus';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import Animated, { FadeInDown, FadeInUp, FadeOut, Easing } from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ScreenBackground } from '../components/ScreenBackground';
import { useTableCoach } from '../components/TableCoach';
import { tutorialBotDecision } from '../game/tutorial';
import { allInEquity } from '../game/allInEquity';
import { ShowdownReveal } from '../components/ShowdownReveal';
import { CARD_ASPECT, feltWidthAt, fitBoardCard, layoutRevealHands, lostAtShowdown, selectShowdownHands, showdownRowOptions } from '../game/showdownLayout';
import { SEAT_GAP, podWidthForOneArc, seatRingBottom, seatRingSlot } from '../game/seatRing';
import { averageStartingStack, potFontSize } from '../game/chipStackLook';
import { isMidGameSafe, pickDeviceOnly, pickMidGameSafe } from '../game/hostControls';
import { BOT_REACTION_INITIAL_MEMORY, botReactionTankThresholdMs, maybeBotReaction } from '../game/botReactions';
import {
  CHIP_SOUND_OPTIONS, SETTINGS_SCHEMA, availableSettingOptions, bigBlindFor, formatBlinds, normalizeSettings,
  roomSettingsJson, tableMenuRuleFields, withPairedBlinds,
  type GameSettings, type SettingField,
} from '../game/settings';
import { applyOutfit } from '../game/outfits';
import { calledThisStreet } from '../game/betLabel';
import { applyRebuyRequest, applyTopUp, canDealHand, localPlayerEvicted, playersToEvict, rebuyGrant, rebuyNotice, rebuyPhase } from '../game/rebuyWindow';
import { clampRebuyAmount, rebuyBounds, rebuyToApprove, tallyRebuy, type RebuyBounds, type RebuyVoteBook } from '../game/rebuyApproval';
import { applyBlindLevel, blindsDue, isEliminated, tournamentWinner } from '../game/tournament';
import { blindsForMode, formatBlindLevel, formatTournamentStatus, isTournamentMode, tournamentLevelForMode, tournamentTableStatus } from '../game/gameMode';
import { FeltSurface } from '../components/FeltSurface';
import { DealtCard } from '../components/DealtCard';
import { HoleCards } from '../components/HoleCards';
import type { Suit } from '../game/cardFace';
import { AnimatedNumber } from '../components/AnimatedNumber';
import { Seat } from '../components/Seat';
import { ActionBar } from '../components/ActionBar';
import { WiiButton } from '../components/WiiButton';
import { CardFlipIcon, ChevronLeft, SettingsIcon, StatsIcon } from '../components/Icons';
import { AdBanner, ADS_ENABLED } from '../components/AdBanner';
import { TurnTimer } from '../components/TurnTimer';
import { LiveStatsPanel } from '../components/LiveStatsPanel';
import { EmoteBar, type Emote } from '../components/EmoteBar';
import { FlyingChipStack } from '../components/FlyingChipStack';
import { RunCountWheel } from '../components/RunCountWheel';
import { colors, fonts, radii, shadows, spacing, type, numeric, motion, easings } from '../theme/theme';
import { useHoldRepeat } from '../components/useHoldRepeat';
import { useApp } from '../state/AppContext';
import { sound } from '../services/sound';
import {
  displayHoleCards,
  exposeHoleCard,
  exposureFromPublicCards,
  mergeHoleCardExposure,
  type HoleCardIndex,
  type HoleCardExposure,
} from '../game/holeCardExposure';
import { playerTapActions } from '../game/playerActions';
import { botShowsHand, showdownOrder } from '../game/showdownOrder';
import { isReveal, noteReveal, revealCountdownKey, revealHoldLeftMs, type RevealHold } from '../game/revealHold';
import { decideHostHandoff } from '../game/hostHandoff';
import {
  advanceReveal,
  pendingPlayer,
  revealComplete,
  startReveal,
} from '../game/showdownReveal';
import { resolveCardBack, resolveChips, resolveFelt } from '../game/cosmetics';
import { TableChipsContext } from '../components/ChipStack';
import { captureError } from '../services/telemetry';
import { palFromSeed, normalizePal, type PalConfig } from '../avatar/palConfig';
import { RootStackParamList } from '../navigation/types';
import { isResumable, resumedTurnStartedAt } from '../game/savedGame';
import { emptyObservedTable, observeTransition } from '../game/observedStats';
import { BOARD_THROW_MS, boardDealDelay, boardLandMs } from '../game/boardDeal';
import { isRunningOut, runoutAction, runoutFelt, runoutLabel, runoutRunLabel, SHOWDOWN_STEP_MS } from '../game/runout';
import { restoredDealHandNumber, shouldAnimateDeal } from '../game/dealAnimation';
import {
  decideNextHandDeal,
  evaluateNextHandReadiness,
  nextHandWaitLabel,
  sameDisconnectedSince,
  type HandReadyRecord,
} from '../game/handReady';
import {
  actionReadDelayMs,
  chipMotionEvents,
  displayedPotAmount,
  heroBetChipPoint,
  heroSeatChipPoint,
  opponentBetChipPoint,
  opponentSeatChipPoint,
  totalCommittedChips,
  type ChipPoint,
} from '../game/chipMotion';
import { applyHostIntent, atLeastAsFresh, hydrateGameState } from '../game/onlineSync';
import { abandonedPlayers, noteActed, noteTimeout, type TimeoutCounts } from '../game/turnTimeouts';
import type { Difficulty } from '../engine/bot';
import {
  createGame, startHand, canStartHand, applyAction, legalActions, decideAction, handName, evaluateHand, compareHands, randomFloat, rerunShowdownFromSettled,
  type GameState, type PlayerAction, type PlayerInput,
} from '../engine';
import {
  agreedRuns,
  canRunItTwice,
  votingComplete,
  type RunCount,
  type RunVote,
} from '../game/runItTwice';
import {
  endRoom,
  clearRebuyRequest,
  removePlayerFromRoom,
  getAuthUid,
  getCachedHostGame,
  isFirebaseConfigured,
  leaveRoom,
  publishHostGameState,
  pushAction,
  requestRebuy,
  voteRunItTwice,
  subscribeActions,
  subscribePendingRebuys,
  subscribeRebuyVotes,
  castRebuyVote,
  clearRebuyVotes,
  sendEmoteToRoom,
  subscribeEmotes,
  exposeOwnCard,
  subscribeExposedCards,
  revealOwnHand,
  TOO_FEW_PLAYERS_REASON,
  markHandReady,
  publishRoomSettings,
  setPlayerPal,
  subscribeHandReady,
  subscribeRoomClosure,
  subscribeShownHands,
  subscribePrivateView,
  subscribeRoom,
  claimHost,
  markPresent,
  type RoomClosureNotice,
  type RoomRebuyRequest,
  type RoomPrivateView,
  type RoomState,
} from '../services/firebase';

type Props = NativeStackScreenProps<RootStackParamList, 'Table'>;

const HUMAN_ID = 'me';

/**
 * The felt oval, as geometry rather than as decoration.
 *
 * The rail is drawn by `styles.feltOval`, and the board is sized from the
 * cloth inside it, so the two have to agree: a rail widened in the stylesheet
 * alone would quietly push the cards over it.
 */
const FELT_INSET = 4;
/** Points the middle of the seat arc rises above the felt, into the empty header band. */
const SEAT_LIFT = 26;
/**
 * Lowest the seats may reach, as a share of the stage height. Measured from a
 * full table, whose lowest pod already sits above it, so only a short table's
 * taller end seats are pulled up to it.
 */
const SEAT_MAX_BOTTOM = 0.4;
const FELT_RAIL = 10;
const BOT_NAMES = ['Ravi', 'Mika', 'Jules', 'Nina', 'Theo', 'Zoe', 'Kai', 'Lena'];

/** How long the blind increase is announced across the board. */
const BLINDS_UP_BANNER_MS = 3000;

/** A pause after the betting closes, before the next street is dealt. */
const STREET_BEAT_MS = 900;

/*
 * Longer before the turn and the river.
 *
 * Every street used to land 900ms after the betting closed, the turn and
 * the river as briskly as the flop, so the hand ran away from the table. A
 * single card is the one people lean in for, so it gets the longer wait.
 */
const STREET_SUSPENSE_MS = 1500;
const streetBeatMs = (boardLength: number): number => (boardLength >= 4 ? STREET_SUSPENSE_MS : STREET_BEAT_MS);

/** Clear air between an action's cue and the cue for whoever is next. */
const ACTION_CUE_SPACING_MS = 420;

/** Floor for the end of hand wait, however short the turn timer is set. */
const SHOWDOWN_HOLD_SEC = 8;

/** Added to that whenever somebody turns their hand over, so it can be seen. */
const SHOWDOWN_REVEAL_EXTRA_SEC = 3;

/** How long a refused host claim waits before looking again, and how often it may. */
const HANDOFF_RETRY_MS = 5_000;
const HANDOFF_MAX_ATTEMPTS = 6;
const DIFFS: Difficulty[] = ['easy', 'medium', 'hard', 'expert'];

const BOT_FOLD_EMOTES: Emote[] = [{ type: 'emoji', value: '😤' }, { type: 'text', value: 'Fold.' }, { type: 'emoji', value: '🙄' }];
const BOT_AGGRO_EMOTES: Emote[] = [{ type: 'emoji', value: '😎' }, { type: 'text', value: 'All in!' }, { type: 'emoji', value: '🔥' }];
const BOT_NEUTRAL_EMOTES: Emote[] = [{ type: 'emoji', value: '🤔' }, { type: 'emoji', value: '👍' }, { type: 'text', value: 'Hmm…' }];
/*
 * A minute to settle the run count. Spinning the wheel used to cast the vote
 * on the first click, so one stray flick locked in a count; now the wheel only
 * picks and Confirm sends it, which needs time to think.
 */
const RUN_VOTE_MS = 60_000;

interface RenderedChipFlight {
  id: number;
  amount: number;
  from: ChipPoint;
  to: ChipPoint;
  delayMs: number;
  durationMs: number;
}

export function TableScreen({ navigation, route }: Props) {
  const app = useApp();
  const { profile, recordHand, savedGame, saveGame, clearSavedGame, reportUser, blockUser, isBlocked, absorbObservedTable, cosmetics, updateSettings } = app;
  const { width, height: winH } = useWindowDimensions();

  /**
   * The table stage is a *fixed* height, derived only from the window.
   *
   * It used to be `flex: 1`, which meant it silently absorbed whatever space the
   * controls below it didn't use, and the controls are ~65pt shorter during a
   * showdown (a compact result card) than on your turn (timer + action bar). The
   * felt, the seats and the community lane therefore grew and shifted every time
   * the hand ended. Pinning the stage and letting the *controls* flex instead
   * keeps the circle exactly where it is for the whole hand.
   */
  /*
   * A longer felt.
   *
   * The old ceiling of 380 left obvious dead space below the seats on a
   * modern phone, because the proportion was tuned when the cap bound far
   * sooner. Raising both the share and the ceiling spreads the seats out and
   * gives the board room, and the floor still protects small screens.
   */
  const stageH = Math.round(Math.max(210, Math.min(470, winH * (winH < 750 ? 0.38 : 0.46))));

  // Resume support: use the saved game's settings/seed when resuming.
  // A friends game abandoned for >15s is not resumable.
  const resuming = !!route.params.resume && isResumable(savedGame);
  /*
   * Live, not fixed at mount. The table menu used to save its changes to the
   * app's defaults while the table went on reading the settings it was opened
   * with, so changing the blinds mid game did nothing at all.
   */
  const [settings, setTableSettings] = useState<GameSettings>(
    () => (resuming && savedGame ? savedGame.settings : route.params.settings),
  );
  /*
   * Menu changes waiting for the next deal.
   *
   * Blinds, the clock, the bots and the look of the table all change between
   * hands, never during one, so a felt does not swap under a pot and a turn
   * clock does not shrink on someone already thinking. Held in a ref as well
   * as state so the deal reads the latest queue even from an older closure.
   */
  const [pendingSettings, setPendingSettings] = useState<Partial<GameSettings>>({});
  const pendingRef = useRef<Partial<GameSettings>>({});
  const seed = resuming && savedGame ? savedGame.seed : route.params.seed;
  const roomCode = resuming && savedGame ? savedGame.roomCode : route.params.roomCode;
  /*
   * The first-run tutorial's practice table: offline, scripted bots, never
   * saved and never counted. See `src/game/tutorial.ts`.
   */
  const tutorial = !!route.params.tutorial && !roomCode && !resuming;
  const coach = useTableCoach(tutorial);
  const tournament = isTournamentMode(settings.gameMode);
  const [localTournamentStartedAt] = useState(() =>
    resuming && savedGame?.tournamentStartedAt && isTournamentMode(savedGame.settings.gameMode)
      ? savedGame.tournamentStartedAt
      : Date.now());
  const isFriends = !!roomCode;
  const firebaseOnline = isFriends && isFirebaseConfigured();
  const [room, setRoom] = useState<RoomState | null>(null);
  const [privateView, setPrivateView] = useState<RoomPrivateView | null>(null);
  const [onlinePlayerId, setOnlinePlayerId] = useState<string | null>(() => getAuthUid());
  const authRoomId = onlinePlayerId ?? getAuthUid();
  const isOnlineHost = !!firebaseOnline && !!room && !!authRoomId && room.hostId === authRoomId;
  const hasOnlinePublicState = !!firebaseOnline && !!room?.publicState;
  const tournamentStartedAt = tournament
    ? (roomCode ? room?.tournamentStartedAt ?? null : localTournamentStartedAt)
    : null;
  /*
   * Synced means the table has arrived, not that you personally hold cards.
   *
   * Requiring a private view treated anyone not dealt into the current hand,
   * someone busted, sitting out, or who joined after the deal, as still
   * connecting: they were shown "Connecting to the live table" over a table
   * that was in fact arriving perfectly well, and their turn handling was
   * suspended with it.
   */
  const onlineSyncActive = hasOnlinePublicState;
  const localPlayerId = firebaseOnline && authRoomId && (onlineSyncActive || !!getCachedHostGame(roomCode ?? ''))
    ? authRoomId
    : HUMAN_ID;

  const botSpeedMs = settings.botSpeed === 'fast' ? 550 : settings.botSpeed === 'slow' ? 1700 : 1050;
  const animsOff = settings.animationSpeed === 'off' || settings.reduceMotion;

  const pals = useMemo<Record<string, PalConfig>>(() => {
    /*
     * The outfit is applied here rather than at each seat, so every surface
     * that draws the local Pal draws the dressed one. Outfits were sold for
     * up to 5,000 coins while `equippedByCategory.outfits` was read nowhere
     * at all, so a bought outfit changed nothing.
     */
    const dressed = applyOutfit(profile.pal, cosmetics.equippedByCategory.outfits);
    const map: Record<string, PalConfig> = { [HUMAN_ID]: dressed, [localPlayerId]: dressed };
    for (let i = 0; i < settings.numOpponents; i++) map[`bot-${i}`] = palFromSeed(`bot-${i}-${seed}`);
    Object.values(room?.players ?? {}).forEach((player) => {
      if (player.id !== localPlayerId) {
        // Their own Pal if the room carries it, so the face at the table
        // matches the one in the friends list rather than a doodle from an id.
        let pal: PalConfig | undefined;
        if (player.palJson) {
          try { pal = normalizePal(JSON.parse(player.palJson) as Partial<PalConfig>); } catch { pal = undefined; }
        }
        map[player.id] = pal ?? palFromSeed(player.palSeed || player.id);
      }
    });
    return map;
  }, [profile.pal, cosmetics.equippedByCategory.outfits, settings.numOpponents, seed, localPlayerId, room?.players]);

  /*
   * Your Pal, as everyone else at the table should see it.
   *
   * The room's player record is written when you join and was never touched
   * again, so editing your Pal from the table menu changed it on your phone
   * and nowhere else. This republishes it whenever the dressed Pal and the
   * room's copy differ, which covers coming back from the designer and a
   * new outfit alike. Comparing against the room rather than remembering
   * "dirty" means a join that already wrote the same JSON costs no write.
   *
   * `lastPalSent` stops a refused or queued write from being retried on every
   * room update while the room still shows the old value.
   */
  const myDressedPal = pals[localPlayerId];
  const myRoomPalJson = room?.players?.[localPlayerId]?.palJson;
  const mySeatInRoom = !!room?.players?.[localPlayerId];
  const lastPalSent = useRef<string | null>(null);
  useEffect(() => {
    if (!roomCode || !firebaseOnline || !mySeatInRoom || !myDressedPal) return;
    if (room?.status === 'ended') return;
    const json = JSON.stringify(myDressedPal);
    if (json === myRoomPalJson || json === lastPalSent.current) return;
    lastPalSent.current = json;
    void setPlayerPal(roomCode, json);
  }, [roomCode, firebaseOnline, mySeatInRoom, myDressedPal, myRoomPalJson, room?.status]);

  const botDiff = useMemo<Record<string, Difficulty>>(() => {
    const map: Record<string, Difficulty> = {};
    for (let i = 0; i < settings.numOpponents; i++) {
      map[`bot-${i}`] = settings.mixedDifficulty ? DIFFS[i % DIFFS.length] : settings.difficulty;
    }
    return map;
  }, [settings.numOpponents, settings.mixedDifficulty, settings.difficulty]);

  const [state, setState] = useState<GameState>(() => {
    const cachedHostState = roomCode ? getCachedHostGame(roomCode) : null;
    if (cachedHostState) {
      return cachedHostState;
    }

    if (resuming && savedGame) {
      try {
        return JSON.parse(savedGame.stateJson) as GameState;
      } catch (error) {
        captureError(error, { tags: { area: 'saved-game', operation: 'parse-resume-state' } });
      }
    }
    const players: PlayerInput[] = [{ id: HUMAN_ID, name: profile.name }];
    for (let i = 0; i < settings.numOpponents; i++) {
      players.push({ id: `bot-${i}`, name: BOT_NAMES[i % BOT_NAMES.length], isBot: true });
    }
    /*
     * A table that can never deal must not take the app down with it.
     *
     * startHand throws when fewer than two seats have chips, which a room
     * reaches on its own: a guest busts, or a saved game is resumed after one.
     * createGame throws on a config it cannot normalise. Both used to escape
     * this useState initialiser and land on the error boundary, so the player
     * got a red screen with engine text instead of being told the table was
     * finished. Returning an undealt game leaves handNumber at 0, which the
     * effect below turns into a plain "Table over".
     */
    try {
      const openingBlinds = blindsForMode(settings.gameMode, settings);
      const game = createGame(
        {
          ...openingBlinds,
          startingStack: settings.startingStack,
          maxPlayers: Math.max(settings.numOpponents + 1, settings.maxPlayers),
          turnTimerSec: settings.turnTimerSec,
        },
        players,
        seed,
      );
      try {
        return startHand(game);
      } catch (error) {
        captureError(error, { tags: { area: 'table', operation: 'start-first-hand' } });
        return game;
      }
    } catch (error) {
      captureError(error, { tags: { area: 'table', operation: 'create-game' } });
      // Nothing about the requested table was usable, so stand up the
      // smallest valid one purely so there is a state to render the message
      // over. It has one seat, so it can never deal, which is the point.
      return createGame(
        { smallBlind: 1, bigBlind: 2, startingStack: 100, maxPlayers: 2, turnTimerSec: 30 },
        [{ id: HUMAN_ID, name: profile.name }],
        seed,
      );
    }
  });
  const stateRef = useRef(state);
  const hydratedKey = useRef('');
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  /*
   * The table could not deal its very first hand.
   *
   * handNumber only stays at 0 when the initialiser above caught startHand
   * refusing, which means fewer than two seats had chips before a card was
   * dealt: a room that emptied, or a saved game resumed after someone busted.
   * There is no hand to show and no way to make one, so say so and leave
   * rather than render a dead table. Checking handNumber rather than
   * canStartHand matters, because players go to zero chips legitimately when
   * they are all in and a live hand must not be mistaken for a finished one.
   */
  const announcedDeadTable = useRef(false);
  useEffect(() => {
    if (state.handNumber !== 0 || announcedDeadTable.current) return;
    announcedDeadTable.current = true;
    showAlert(
      tournament ? 'Tournament over' : 'Table over',
      tournament
        ? 'There are not enough players with chips to start this tournament.'
        : 'There are not enough players with chips to deal a hand.',
      [
        {
          text: 'Back to menu',
          onPress: () => {
            clearSavedGame();
            navigation.replace('Home');
          },
        },
      ],
    );
  }, [state.handNumber, navigation, clearSavedGame, tournament]);

  useEffect(() => {
    if (!roomCode || !firebaseOnline) {
      return undefined;
    }

    // Just the state. Reacting to an ended room lives in one effect below,
    // so a guest is not told twice and the host is not told about its own
    // decision.
    const unsubRoom = subscribeRoom(roomCode, setRoom);
    const unsubView = subscribePrivateView(roomCode, (view) => {
      setPrivateView(view);
      if (view?.playerId) {
        setOnlinePlayerId(view.playerId);
      }
    });

    return () => {
      unsubRoom();
      unsubView();
    };
  }, [firebaseOnline, navigation, roomCode]);

  useEffect(() => {
    if (!roomCode || !firebaseOnline || !room?.publicState) {
      return;
    }

    if (isOnlineHost) {
      /*
       * Never step the host back. The database fires this the moment the
       * host's own write lands locally, before the publish has finished and
       * updated the cache, so taking the cache unconditionally put the host's
       * screen back to the state before their own action: their chips came
       * off the felt and stayed off until somebody else acted.
       */
      const cached = getCachedHostGame(roomCode);
      const live = stateRef.current;
      if (cached && (!live || atLeastAsFresh(cached, live))) setState(cached);
      if (cached) return;
      /*
       * No cache means iOS killed the app and the host came back through
       * Resume. The screen already holds the host's own saved game, deck and
       * every hole card included. Rebuilding from the public copy threw that
       * away: the next street drew from an empty deck and the table crashed,
       * and a showdown paid out against hands it could no longer see.
       */
      if (live && live.deck.length > 0 && live.handNumber >= room.publicState.handNumber) return;
    }

    /*
     * Hydrate whether or not there is a private view.
     *
     * Gating on one meant anybody holding no cards this hand, someone busted,
     * sitting out, or who joined after the deal, never took another update and
     * sat frozen watching a hand that had finished. hydrateGameState already
     * copes with an absent view by giving that player no hole cards, which is
     * exactly right: they are watching, not playing.
     */
    /*
     * Only when the hand itself changed. The room is one listener, so a
     * presence flag, a vote or a reaction arrives as a whole new room with a
     * public state identical to the last one, and rebuilding the game from it
     * redrew the entire table for nothing.
     */
    const key = JSON.stringify([room.publicState, privateView ?? null]);
    if (key === hydratedKey.current) return;
    hydratedKey.current = key;
    setState(hydrateGameState(room.publicState, privateView));
  }, [firebaseOnline, isOnlineHost, privateView, room?.publicState, roomCode]);

  useEffect(() => {
    // Deliberately not gated on the cached host game. That read is not
    // reactive and was not in the dependency list, so a single early run with
    // no cache meant the host never subscribed at all and never retried. The
    // callback below already falls back to the live state, and the lobby now
    // holds the host back until its game exists, so subscribing here is safe.
    if (!roomCode || !firebaseOnline || !isOnlineHost) {
      return undefined;
    }

    return subscribeActions(roomCode, (action) => {
      setState((prev) => {
        // Whichever copy is further along. The cache carries presence folds the
        // screen never saw; the screen can be ahead of a cache that a slow
        // publish has not caught up yet.
        const live = stateRef.current ?? prev;
        const cached = getCachedHostGame(roomCode);
        const currentState = cached && atLeastAsFresh(cached, live) ? cached : live;
        setTurnTimeouts((counts) => noteActed(counts, action.playerId));
        // The sequence lets applyHostIntent refuse an action it has already
        // applied, which a remounted host otherwise replays.
        const result = applyHostIntent(currentState, action.playerId, {
          type: action.type,
          amount: action.amount,
          seq: action.seq,
        });
        if (!result.ok) {
          console.warn('Rejected online poker intent.', result.error);
          return prev;
        }

        publishHostGameState(roomCode, result.state)
          .then((r) => noteSync(r.ok))
          .catch((error) => {
            noteSync(false);
            captureError(error, { tags: { area: 'firebase-room-sync', operation: 'publish-after-intent' } });
          });
        stateRef.current = result.state;
        return result.state;
      });
    });
  }, [firebaseOnline, isOnlineHost, roomCode]);

  /*
   * Who has asked for the next hand, and whether the table is finished.
   *
   * Both are read by everybody, host included. Only the host deals, but the
   * host dealing the moment they personally tapped Next Hand is what made a
   * guest's own button a lie: it said "Waiting for host" and the guest had no
   * say in when their hand was taken away.
   */
  const [handReady, setHandReady] = useState<Record<string, HandReadyRecord>>({});
  const [roomClosure, setRoomClosure] = useState<RoomClosureNotice | null>(null);
  useEffect(() => {
    if (!roomCode || !firebaseOnline) {
      setHandReady({});
      return undefined;
    }
    return subscribeHandReady(roomCode, setHandReady);
  }, [roomCode, firebaseOnline]);
  useEffect(() => {
    if (!roomCode || !firebaseOnline) {
      setRoomClosure(null);
      return undefined;
    }
    return subscribeRoomClosure(roomCode, setRoomClosure);
  }, [roomCode, firebaseOnline]);

  const botTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /*
   * Consecutive missed turns, per player. Acting clears your own count, so
   * this only ever grows for somebody who has actually stopped answering.
   */
  const [turnTimeouts, setTurnTimeouts] = useState<TimeoutCounts>({});
  /** When an action last played a cue, so the turn cue can stay off it. */
  const lastActionSoundAt = useRef(0);
  const handFlags = useRef({ vpip: false, pfr: false });
  const handHintErrorReported = useRef(false);
  // Guard against re-recording a hand that was already scored before we left:
  // if we resume directly into a finished (showdown) hand, treat it as recorded.
  const recorded = useRef(resuming && state.street === 'showdown');
  const prevBoard = useRef(state.board.length);
  /**
   * How much of the board the felt is currently showing.
   *
   * Normally this just tracks `state.board`, but a hand that ends with everyone
   * all in arrives fully dealt, so it lags behind on purpose while the run-out
   * is played out street by street.
   */
  const [revealedBoard, setRevealedBoard] = useState(state.board.length);
  /*
   * Fast-forward, for a hand you have folded out of at a table of bots.
   *
   * Watching bots play out a hand you are not in is the dull part of playing
   * alone. Asking to skip plays the rest of the hand at once, silently, and
   * lands straight on its result. Keyed by hand, so it never carries over.
   */
  const [skipHand, setSkipHand] = useState<number | null>(null);
  const skipping = skipHand === state.handNumber;
  /*
   * The wait before the next board of a run-out, shown as a countdown.
   *
   * Between runs the table holds the finished board for several seconds and
   * nothing on screen said why, so it looked stuck.
   */
  const [runHold, setRunHold] = useState<{ key: string; seconds: number } | null>(null);
  const [runoutRunIndex, setRunoutRunIndex] = useState(0);
  const [runVotes, setRunVotes] = useState<Record<string, RunCount>>({});
  const [runVoteClosed, setRunVoteClosed] = useState(false);
  /** The count on the wheel before Confirm sends it. */
  const [runDraft, setRunDraft] = useState<RunCount>(1);
  /**
   * Whether this hand's betting closed before the board was complete, so the
   * hands were turned face up and the rest of the board run out underneath them.
   *
   * Latched for the whole hand rather than recomputed, because it has to stay
   * true once the result lands: a hand that has been tabled cannot be taken back
   * and mucked, so auto-muck must not close it again.
   */
  const [tabledHand, setTabledHand] = useState(false);
  /** Whether the result of a settled hand may be shown yet. */
  const [resultsOpen, setResultsOpen] = useState(state.street === 'showdown');
  const [earned, setEarned] = useState(0);
  const [sessionHands, setSessionHands] = useState(0);
  const [statsOpen, setStatsOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  /** Which player the stats panel opens on, set by tapping their seat. */
  const [statsFocus, setStatsFocus] = useState<string | null>(null);
  // The result panel is bottom-anchored and its height depends on how many
  // winners there are, so the hole cards are lifted clear of whatever it
  // actually measures rather than of a guess.
  const [resultH, setResultH] = useState(0);
  /*
   * The end-of-hand panel can be swiped down out of the way, to look at the
   * table it covers, and back up again. Only the result is tucked: Next Hand
   * stays, and so does the countdown, which keeps running while hidden.
   */
  const [resultTucked, setResultTucked] = useState(false);
  // Whether the result body actually overflows. Only then does it scroll; a
  // body that scrolls without needing to swallowed the swipe on most of the
  // panel, so it only worked from the buttons.
  const [resultBodyH, setResultBodyH] = useState(0);
  const [resultContentH, setResultContentH] = useState(0);
  const resultScrolls = resultContentH > resultBodyH + 1;
  // How far the controls area runs past the bottom of the safe area. On a
  // full table with several run-out rows the column is taller than the
  // screen, and the panel, pinned to the bottom of the controls, took Next
  // Hand down with it.
  const insets = useSafeAreaInsets();
  const controlsRef = useRef<React.ComponentRef<typeof View>>(null);
  const [controlsOverflow, setControlsOverflow] = useState(0);
  const measureControls = useCallback(() => {
    controlsRef.current?.measureInWindow((_x, y, _w, h) => {
      const over = Math.max(0, Math.round(y + h - (winH - insets.bottom)));
      setControlsOverflow((prev) => (prev === over ? prev : over));
    });
  }, [winH, insets.bottom]);
  const resultSwipe = useMemo(
    () =>
      Gesture.Pan()
        .runOnJS(true)
        .activeOffsetY([-14, 14])
        .failOffsetX([-24, 24])
        .onEnd((e) => {
          if (e.translationY > 36) setResultTucked(true);
          else if (e.translationY < -36) setResultTucked(false);
        }),
    [],
  );
  // Each hand's result arrives in full.
  useEffect(() => { setResultTucked(false); }, [state.handNumber]);
  /**
   * What this table has been seen to do, per player.
   *
   * Opponent stats are inferred from state transitions rather than from the
   * action handlers, because online opponents never pass through this screen's
   * handlers at all, their moves arrive as whole synced states. Watching the
   * state covers bots, local play and networked players with one code path.
   */
  const [observed, setObserved] = useState(() => emptyObservedTable());
  const observedFrom = useRef<typeof state | null>(null);

  /*
   * Fold this table's observations into the long view when the table is done.
   *
   * Once on unmount rather than continuously, so that while you are still
   * sitting there "Previous" means strictly before this game and the two tabs
   * cannot quietly converge into the same numbers. Bots and your own seat are
   * filtered out by the store, since a bot id is regenerated per table.
   */
  const observedRef = useRef(observed);
  observedRef.current = observed;
  useEffect(() => () => {
    absorbObservedTable(observedRef.current.counters);
  }, [absorbObservedTable]);
  useEffect(() => {
    // React runs effects twice in development; skipping a state we have already
    // folded in keeps every count honest.
    if (observedFrom.current === state) return;
    const prev = observedFrom.current;
    observedFrom.current = state;
    setObserved((t) => observeTransition(t, prev, state));
  }, [state]);
  const [reveal, setReveal] = useState<'auto' | 'show' | 'muck'>('auto');
  /**
   * Extra seconds added to the end-of-hand countdown when somebody shows.
   *
   * The countdown was a flat ten seconds keyed on the hand number alone, so
   * it never restarted. Turning your cards over on the ninth second meant the
   * next hand began a second later and the reveal was gone before anyone
   * could look at it, which read as the flip itself resetting the hand.
   *
   * Showing restarts the clock with this added, rather than adding to what is
   * left, because the point is a window long enough to be seen and what was
   * left is exactly the part that was too short.
   */
  /*
   * When somebody last turned cards over this hand, rather than a number of
   * seconds. A constant could not restart anything: the second show set the
   * same value as the first, and so did the empty event the listener sends
   * on subscribing, so the restart was spent before a real flip arrived.
   * See revealHold.ts.
   */
  const [revealHold, setRevealHold] = useState<RevealHold>(null);
  const showdownHold = revealHold?.hand === state.handNumber ? SHOWDOWN_REVEAL_EXTRA_SEC : 0;

  /*
   * How long a finished hand is left on screen.
   *
   * The table's own turn timer, rather than a separate constant. Setting a
   * twenty second clock and then being given ten to look at the result is the
   * table ignoring the one number the player actually chose. Floored so a very
   * fast clock still leaves time to read who won.
   */
  const endOfHandSeconds = Math.max(SHOWDOWN_HOLD_SEC, settings.turnTimerSec);
  const [localCardExposure, setLocalCardExposure] = useState<HoleCardExposure>([false, false]);
  const [area, setArea] = useState({ w: width, h: 0 });
  // Pod heights are measured, but kept as *high-water marks*: a pod grows and
  // shrinks as bet chips and "Folded" tags come and go, and the community lane
  // is derived from them, so taking the running maximum is what stops the board
  // and pot drifting up and down mid-hand.
  const [podH, setPodH] = useState(78);
  /*
   * Null until the hero's pod has been laid out once.
   *
   * This used to start at 96, which was a guess, and `growHero` only ever
   * raises it, so the guess became a floor the table could never get back
   * under. The real pod is nearer 60, and the lane is measured from this, so
   * the board spent the whole session paying for forty points of felt nobody
   * was standing on. Starting from the first real measurement keeps the
   * high-water behaviour that stops the lane jumping, without inventing the
   * number it starts from.
   */
  const [heroH, setHeroH] = useState<number | null>(null);
  const growPod = useCallback((h: number) => setPodH((prev) => (h > prev ? h : prev)), []);
  const growHero = useCallback((h: number) => setHeroH((prev) => (prev === null || h > prev ? h : prev)), []);
  /** The pod's height before it has ever been measured, near enough to start. */
  const heroPodH = heroH ?? 96;
  const [boardBox, setBoardBox] = useState({ x: 0, y: 0, w: 0, h: 0 });
  const [chipFlights, setChipFlights] = useState<RenderedChipFlight[]>([]);
  const chipMotionFrom = useRef<GameState | null>(null);
  const chipFlightSeq = useRef(0);
  /*
   * Flights are cleared together, once the last one lands.
   *
   * Removing each as it finished redrew the whole table once per stack, up to
   * six times in a row as a street's bets swept in, just as the next street
   * began to deal. A landed stack is already invisible, so it can wait.
   */
  const landedFlights = useRef(new Set<number>());
  const removeChipFlight = useCallback((id: number) => {
    landedFlights.current.add(id);
    setChipFlights((flights) => {
      // Ids are never reused, so the set is only ever a few numbers per
      // street, and leaving it uncleared keeps this updater pure.
      return flights.every((flight) => landedFlights.current.has(flight.id)) ? [] : flights;
    });
  }, []);
  const [emotes, setEmotes] = useState<Record<string, Emote>>({});
  const emoteTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const showEmote = useCallback((playerId: string, emote: Emote) => {
    setEmotes((prev) => ({ ...prev, [playerId]: emote }));
    if (emoteTimers.current[playerId]) clearTimeout(emoteTimers.current[playerId]);
    emoteTimers.current[playerId] = setTimeout(() => {
      setEmotes((prev) => {
        const next = { ...prev };
        delete next[playerId];
        return next;
      });
    }, 2600);
  }, []);

  const sendEmote = useCallback((emote: Emote) => {
    sound.play('tap');
    Haptics.selectionAsync().catch(() => {});
    showEmote(localPlayerId, emote);
    // Reactions used to stop here, so the bubble appeared over your own seat
    // and the person it was aimed at never saw a thing. Voided rather than
    // awaited: a reaction that fails to send must not interrupt a hand.
    if (roomCode && firebaseOnline) void sendEmoteToRoom(roomCode, emote);
  }, [localPlayerId, showEmote, roomCode, firebaseOnline]);

  useEffect(() => {
    if (!roomCode || !firebaseOnline) return undefined;
    return subscribeEmotes(roomCode, (playerId, raw) => {
      if (playerId === localPlayerId) return;
      showEmote(playerId, {
        type: raw.type as Emote['type'],
        value: raw.value,
        ...(raw.anim ? { anim: raw.anim as Emote['anim'] } : {}),
      });
    });
  }, [roomCode, firebaseOnline, localPlayerId, showEmote]);

  useEffect(() => () => {
    Object.values(emoteTimers.current).forEach(clearTimeout);
  }, []);


  /**
   * Whether the settled hand on screen still has board left to deal.
   *
   * `runningOut` drives the pacing; `handOver` stays the engine's own answer,
   * so anything that must not run after the hand ends (bots, the turn timer)
   * keeps checking that rather than the presentational `isShowdown` below.
   */
  const handOver = state.street === 'showdown';
  const runResults = state.runResults?.length ? state.runResults : null;
  const runCount = runResults?.length ?? 1;
  const activeRunIndex = Math.min(runoutRunIndex, runCount - 1);
  const activeRunBoard = runResults?.[activeRunIndex]?.board ?? state.board;
  const activeRunBoardLength = activeRunBoard.length;
  const runResetBoardLength = useMemo(() => {
    if (!runResults || runResults.length < 2) return 0;
    let prefix = 0;
    while (prefix < 5) {
      const firstCard: GameState['board'][number] | undefined = runResults[0]?.board[prefix];
      if (!firstCard) break;
      const allMatch = runResults.every((run) => {
        const card = run.board[prefix];
        return !!card && card.rank === firstCard.rank && card.suit === firstCard.suit;
      });
      if (!allMatch) break;
      prefix += 1;
    }
    return prefix;
  }, [runResults]);
  const runningOut = isRunningOut({ street: state.street, board: activeRunBoard }, revealedBoard);
  const showingRunout = handOver && !resultsOpen && (tabledHand || runningOut || runCount > 1);

  /**
   * The hand the felt draws.
   *
   * While a board is running out this is the hand as it stood with the chips in
   * the middle and only the streets dealt so far showing, so the seats, the pot
   * and the hand hint all stay honest instead of giving the result away three
   * cards early. Every other read below is derived from it, which is what keeps
   * the whole felt consistent with itself.
   */
  const felt = useMemo(
    () => (showingRunout ? runoutFelt(state, revealedBoard, activeRunIndex) : state),
    [state, showingRunout, revealedBoard, activeRunIndex],
  );
  /*
   * The board as drawn, which trails the engine by the street beat.
   *
   * The beat used to hold back only `revealedBoard`, and outside a run-out
   * nothing drew from it, so a call that closed the betting put the flop down
   * in the same frame. A run-out's felt is already cut to what has landed.
   */
  /*
   * The bets that closed the last street, held for the street beat.
   *
   * The call that ends a betting round moves the engine to the next street in
   * the same update, which zeroes every bet, so the caller's chips were never
   * drawn in front of them and "Call" was never seen. For the beat before the
   * next card lands, each seat keeps the chips it closed the street with.
   */
  const [closingHold, setClosingHold] = useState<{ hand: number; bets: Record<string, { amount: number; called: boolean }> } | null>(null);
  // Only ever this hand's. The hold is cleared by an effect, which runs after
  // the first frame of the next hand has already drawn the last one's chips.
  const closingBets = closingHold?.hand === state.handNumber ? closingHold.bets : null;
  const prevBetsState = useRef<GameState | null>(null);
  /*
   * The timer lives outside the effect. As effect cleanup it was cancelled by
   * whatever update came next, and one usually lands inside the beat (a bot
   * acting, the guest's private view arriving), so the hold was never lifted
   * and the next street drew the old street's chips and "Call" over its own.
   */
  const closingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (closingTimer.current) clearTimeout(closingTimer.current); }, []);
  useEffect(() => {
    const prev = prevBetsState.current;
    prevBetsState.current = state;
    if (!prev || prev.handNumber !== state.handNumber) {
      if (closingTimer.current) clearTimeout(closingTimer.current);
      setClosingHold(null);
    }
    if (!prev || animsOff || prev.handNumber !== state.handNumber || prev.street === state.street || prev.street === 'showdown') return;
    // Won uncontested: everybody else folded, so nobody called anything and
    // the bet that took it down needs no holding.
    if (state.players.filter((p) => !p.folded).length < 2) return;
    const bets: Record<string, { amount: number; called: boolean }> = {};
    prev.players.forEach((p, i) => {
      const added = (state.contributions[p.id] ?? 0) - (prev.contributions[p.id] ?? 0);
      const amount = p.currentBet + Math.max(0, added);
      if (amount <= 0 || p.folded) return;
      // The player whose chips went in on this update made the closing call.
      bets[p.id] = { amount, called: added > 0 ? amount <= prev.currentBet : calledThisStreet(prev, i) };
    });
    if (Object.keys(bets).length === 0) return;
    setClosingHold({ hand: state.handNumber, bets });
    if (closingTimer.current) clearTimeout(closingTimer.current);
    closingTimer.current = setTimeout(() => setClosingHold(null), streetBeatMs(state.board.length));
  }, [state, animsOff]);
  const seatBet = (p: { id: string; currentBet: number }, called: boolean) => {
    const held = closingBets?.[p.id];
    return held ? { amount: held.amount, called: held.called } : { amount: p.currentBet, called };
  };

  const shownBoard = useMemo(
    () => (showingRunout ? felt.board : felt.board.slice(0, revealedBoard)),
    [showingRunout, felt.board, revealedBoard],
  );

  /*
   * All-in win% per seat, against the cards shown so far.
   *
   * Computed on every client from the same public, tabled hole cards and the
   * same revealed board, so no sync is needed: the engine collapses an all-in
   * to showdown at once, so there is no sequence of partial states to publish,
   * only this reveal to measure against. It must stay on through the single
   * board runout, because that reveal is what the numbers tighten against as
   * each card lands, so it is gated on the run count, not on showingRunout:
   * only a run-it-twice runout (two boards) is skipped, its multiple boards
   * needing their own handling. allInEquity self-gates to undefined off an
   * all-in, so this is a no-op in ordinary play. See src/game/allInEquity.ts.
   */
  const winOdds = useMemo(
    () => (runCount > 1 ? undefined : allInEquity(state, shownBoard)),
    [state, shownBoard, runCount],
  );

  /*
   * Which seat is mine.
   *
   * In a room this is the account and nothing else. It used to fall back to
   * the generic local id and then to whoever happened to be sitting first,
   * which was fine for a local game and wrong in every way for a room: when
   * the host left and sync dropped, a guest stopped finding their own seat,
   * fell through both fallbacks, and was rendered as the host. They were shown
   * the host's stack, the host's hand name, and would have been shown the
   * host's cards. A seat that cannot be found is not a seat to borrow.
   */
  const localSeat = felt.players.find((p) => p.id === localPlayerId);
  const notSeated = !!roomCode && !localSeat;
  const human = localSeat
    ?? (roomCode
      ? felt.players[0]!
      : felt.players.find((p) => p.id === HUMAN_ID) ?? felt.players[0]!);
  /*
   * Bots reacting to what just happened.
   *
   * Gated on the reaction being a *bot's*: in an online room the other seats
   * are real people who send their own, and a local phone puppeting them
   * would be inventing messages nobody wrote.
   *
   * `humanActionElapsedMs` is not passed here: this effect runs on state
   * transitions, and a tank is the absence of one. The effect after the
   * turn clock below handles it with a single timeout per turn, rather than
   * a timer ticking every second, which would be a re-render a second for a
   * joke.
   *
   * `fullCatalog`: bots draw from every reaction in the catalogue, paid ones
   * included. Limited to the free tray they had three emoji and a few GIFs,
   * which is what testers meant by the reactions being slim.
   */
  const botReactionMemory = useRef(BOT_REACTION_INITIAL_MEMORY);
  const botReactionFrom = useRef<GameState | null>(null);
  useEffect(() => {
    const previous = botReactionFrom.current;
    botReactionFrom.current = state;
    if (animsOff || !previous || previous === state) return;

    const nowMs = Date.now();
    for (const player of state.players) {
      if (!player.id.startsWith('bot-')) continue;
      const decision = maybeBotReaction(
        {
          state,
          previousState: previous,
          botId: player.id,
          nowMs,
          humanPlayerId: human.id,
          botDifficulty: botDiff[player.id],
          includeFreeReactions: true,
          fullCatalog: true,
        },
        botReactionMemory.current,
      );
      botReactionMemory.current = decision.memory;
      if (decision.emote) showEmote(player.id, decision.emote as Emote);
    }
  }, [state, animsOff, human.id, botDiff, showEmote]);

  const current = felt.players[felt.currentPlayerIndex];
  const isAwaitingOnlineState = !!roomCode && firebaseOnline && !onlineSyncActive;
  const isHumanTurn = current?.id === human?.id && !handOver && !isAwaitingOnlineState;
  /*
   * Nobody is on the clock when the player to act cannot act.
   *
   * An all-in player has no decision left, so running a countdown over them
   * made the hand appear to be waiting on a choice that did not exist, and
   * the board only moved once the clock expired.
   */
  const actorCanAct = !!current && current.chips > 0 && !current.allIn && !current.folded;
  // Presentational: true only once the run-out has finished and the result has
  // been held back for its beat.
  const isShowdown = handOver && resultsOpen;
  const legal = useMemo(() => (isHumanTurn && human ? legalActions(state, human.id) : null), [state, isHumanTurn, human]);
  const displayedPot = displayedPotAmount(felt);
  const wageringPot = totalCommittedChips(felt);
  // What the centre pot's size is measured against. From the felt, so during a
  // run-out it is the stacks as they stood with the chips in the middle.
  const potReferenceStack = useMemo(
    () => averageStartingStack(felt.players, felt.contributions ?? {}),
    [felt.players, felt.contributions],
  );

  // Track when the current turn's countdown began so leaving/resuming carries
  // over the remaining time instead of resetting the timer to full.
  /*
   * Which turn this is, unique even when the action comes back to the same
   * seat on the same street.
   *
   * Hand, street and seat alone repeat whenever somebody raises behind you:
   * bet, get raised, and it is your turn again with an identical key. Online
   * that matched the turn you had already sent on, so the bar sat dimmed and
   * untappable until the 8s send guard expired, and the clock carried on from
   * the earlier turn instead of starting fresh. Play only returns to a seat
   * after somebody puts more chips in, so the chips committed this hand tell
   * the two turns apart.
   */
  const committedThisHand = Object.values(state.contributions ?? {}).reduce((sum, chips) => sum + (chips || 0), 0);
  const turnKey = `${state.handNumber}:${state.street}:${state.currentPlayerIndex}:${committedThisHand}`;
  /*
   * When the current turn's clock started, carried with the turn it belongs to.
   *
   * These two used to be separate, a key computed during render and a start
   * time written by an effect, and that is a race with teeth. The key changes
   * in the render where play moves to the next seat, but the start time only
   * catches up a render later, so for one render the timer is told "this is a
   * new turn" while still being handed the PREVIOUS turn's start. If the last
   * turn took longer than the clock allows, the remaining time computes as
   * zero and the timer fires immediately.
   *
   * That is not a cosmetic problem. On the host, an expired turn belonging to
   * a remote player makes the host act for them, so the opponent was folded
   * without ever being asked. Pairing the key with its start means a start
   * time can never be read against the wrong turn: until the state catches
   * up, the turn is treated as beginning now, which is the truth.
   */
  const [turnStart, setTurnStart] = useState<{ key: string; at: number }>(() => ({
    key: turnKey,
    at: resuming ? resumedTurnStartedAt(savedGame) : Date.now(),
  }));
  useEffect(() => {
    if (turnStart.key === turnKey) return;
    setTurnStart({ key: turnKey, at: Date.now() });
  }, [turnKey, turnStart.key]);
  const turnStartedAt = turnStart.key === turnKey ? turnStart.at : Date.now();

  /*
   * A bot needling a long tank.
   *
   * One timeout per human turn, set for the moment the tank threshold is
   * crossed, measured from the same turn start the clock uses so a resumed
   * turn is not given a fresh allowance. Nothing ticks. The decision still
   * goes through `maybeBotReaction`, so the same cooldowns, per-hand cap and
   * odds apply, and most tanks pass without a word.
   */
  const humanTurnStartAt = isHumanTurn && turnStart.key === turnKey ? turnStart.at : null;
  useEffect(() => {
    if (animsOff || humanTurnStartAt === null || (roomCode && firebaseOnline)) return undefined;
    const threshold = botReactionTankThresholdMs(state.config.turnTimerSec);
    const wait = Math.max(0, humanTurnStartAt + threshold - Date.now());
    const timer = setTimeout(() => {
      const latest = botReactionFrom.current ?? state;
      const nowMs = Date.now();
      for (const player of latest.players) {
        if (!player.id.startsWith('bot-')) continue;
        const decision = maybeBotReaction(
          {
            state: latest,
            botId: player.id,
            nowMs,
            humanPlayerId: human.id,
            humanActionElapsedMs: nowMs - humanTurnStartAt,
            botDifficulty: botDiff[player.id],
            includeFreeReactions: true,
            fullCatalog: true,
          },
          botReactionMemory.current,
        );
        botReactionMemory.current = decision.memory;
        if (decision.emote) {
          showEmote(player.id, decision.emote as Emote);
          break;
        }
      }
    }, wait);
    return () => clearTimeout(timer);
    // `state` is read through the ref when the timeout fires; listing it here
    // would restart the wait on every render of the same turn.
  }, [humanTurnStartAt, animsOff, roomCode, firebaseOnline, human.id, botDiff, showEmote]); // eslint-disable-line react-hooks/exhaustive-deps

  const humanWon = isShowdown && felt.winners.some((w) => w.playerId === human.id && w.amount > 0);
  const remainingAtEnd = felt.players.filter((p) => !p.folded && !p.sittingOut).length;

  /**
   * Whether the hands still in the pot are lying face up on the felt.
   *
   * Turning them up is what gives a run-out its tension: you can see what each
   * player is holding, so every card that lands means something before the
   * result says so.
   */
  const handsTabled = tabledHand && remainingAtEnd > 1;
  const contestingPlayers = useMemo(
    () => state.players.filter((p) => p.holeCards.length > 0 && !p.folded && !p.sittingOut),
    [state.players],
  );
  const runVotePossible =
    handOver &&
    !state.runResults &&
    !runVoteClosed &&
    state.board.length > revealedBoard &&
    canRunItTwice({ contesting: contestingPlayers, boardLength: revealedBoard });
  const runVoteChoices = room?.runVotes;
  const runVotesForDecision = useMemo<RunVote[]>(
    () => contestingPlayers.map((p) => ({
      playerId: p.id,
      isBot: p.isBot,
      choice: runVotes[p.id] ?? runVoteChoices?.[p.id]?.choice ?? null,
    })),
    [contestingPlayers, runVotes, runVoteChoices],
  );
  const runVoteHasHuman = runVotesForDecision.some((vote) => !vote.isBot);
  const runVotingActive = runVotePossible && runVoteHasHuman;
  const humanRunVote = runVotesForDecision.find((vote) => vote.playerId === human.id && !vote.isBot);
  const runVoteCanAnswer = runVotingActive && !!humanRunVote && humanRunVote.choice === null;
  /*
   * A hand only has losers if somebody stayed to be beaten. When everyone
   * folds the pot is simply uncontested, and painting the folders red would
   * claim their cards lost when nobody ever saw them.
   */
  const contestedShowdown = isShowdown && remainingAtEnd > 1 && felt.board.length === 5;

  /*
   * A finished run-out board is a showdown too.
   *
   * `isShowdown` means the result panel is up, and during a multi board
   * run-out that is deliberately false until the last board has been dealt.
   * So for runs one and two the hands were never laid under the board: the
   * boards came and went, the chips moved to whoever took each one, and
   * nothing on screen said whose hand had actually won it. Reading the felt
   * instead of the panel is what makes each run show its own result, which
   * is the entire reason for dealing them one at a time.
   */
  const runShowdown = showingRunout && felt.street === 'showdown' && felt.winners.length > 0;

  /*
   * The hands are face up for the whole run-out, not just the finished boards.
   *
   * Nobody left can act once the chips are in, so every hand still in the pot
   * is public from the moment the run-out starts. Laying them out only when a
   * board happened to be complete meant they appeared at the river, vanished
   * when the next run reset the board, and were dealt out again, which is the
   * opposite of what the sequence is for: the hands are the fixed thing and
   * the board above them is what changes.
   */
  const runoutTabling = showingRunout && tabledHand && remainingAtEnd > 1;

  /** A verdict is on screen, whether from the result panel or a finished run. */
  const verdictShown = isShowdown || runShowdown;

  /*
   * The result of a board run more than once is told in words, not on the felt.
   *
   * The felt can only hold one board, so the panel's run-by-run list sat under
   * whichever board happened to be last, with every player who took any run
   * ringed in gold. Nobody could tell which run they were looking at, or why
   * everyone had won. Each run already had its own moment on the felt while it
   * was dealt, so once the panel opens the felt is cleared and the panel says
   * who won what.
   */
  const multiRunVerdict = isShowdown && runCount > 1;

  const seatLost = (p: { id: string; folded?: boolean; sittingOut?: boolean; holeCards: unknown[] }) =>
    !multiRunVerdict &&
    // A finished run-out board has losers too. Keyed on `contestedShowdown`
    // alone, the seats stayed plain until the last board, so the two runs
    // before it announced a winner without saying who they had beaten.
    lostAtShowdown(p, felt.winners, { contested: contestedShowdown || runShowdown });

  /**
   * What the table is waiting on while a board runs out, or null when it is not
   * running one. Covers the beat after the river too, which is still part of the
   * wait even though there are no cards left to deal.
   */
  const baseRunoutStatus = runoutLabel(revealedBoard, activeRunBoardLength);
  const activeRunLabel = runoutRunLabel(activeRunIndex, runCount);
  const runoutStatus = runningOut || (handOver && tabledHand)
    ? activeRunLabel
      ? `${activeRunLabel} · ${baseRunoutStatus.replace(/^All in · /, '')}`
      : baseRunoutStatus
    : null;

  /*
   * Each run's result as soon as its river lands.
   *
   * With several runs the table used to deal them all and only then list who
   * took each one, so a run that had already been decided sat unannounced
   * while the next board went out. A run counts as finished once its board is
   * fully dealt, which is the beat before the next run starts.
   */
  const finishedRuns = showingRunout && !isShowdown && runResults && runCount > 1
    ? runResults.slice(0, activeRunIndex + (revealedBoard >= activeRunBoardLength ? 1 : 0))
    : [];
  const runWinnersLine = (run: NonNullable<GameState['runResults']>[number]) => (
    run.winners.length === 0
      ? 'No winner'
      : run.winners
        .map((w) => {
          const p = state.players.find((pp) => pp.id === w.playerId);
          const name = p ? visiblePlayer(p).name : 'Player';
          const hand = w.hand ? ` \u00b7 ${handName(w.hand.category)}` : '';
          return `${name} ${w.amount.toLocaleString()}${hand}`;
        })
        .join(', ')
  );

  // Reads the felt's board, so during a run-out it climbs with each street the
  // player is watching land rather than jumping straight to the final hand.
  const handHint = useMemo(() => {
    if (human.holeCards.length < 2 || human.folded) return null;
    try {
      const evalCards = [...human.holeCards, ...shownBoard];
      if (evalCards.length < 5) return null;
      return handName(evaluateHand(evalCards).category);
    } catch (error) {
      if (!handHintErrorReported.current) {
        handHintErrorReported.current = true;
        captureError(error, { tags: { area: 'table', operation: 'evaluate-hand-hint' } });
      }
      return null;
    }
  }, [human.holeCards, human.folded, shownBoard]);

  // The exact 5 cards that make up the winning hand(s), to highlight at
  // showdown. Also during a run-out, so each board rings its own winner
  // rather than staying plain until the last one.
  const winningCardKeys = useMemo(() => {
    const keys = new Set<string>();
    if (!isShowdown && !runShowdown) return keys;
    for (const w of felt.winners) {
      w.hand?.cards?.forEach((c) => keys.add(`${c.rank}${c.suit}`));
    }
    return keys;
  }, [isShowdown, runShowdown, felt.winners]);

  /*
   * The showdown, walked in order rather than flipped all at once.
   *
   * Who shows first is a real rule: the last player to bet the river has to
   * back the claim up, and if it was checked through it starts left of the
   * button. Everyone after them decides having already seen what is face up,
   * which is the only reason the order is worth having.
   */
  const revealOrder = useMemo(
    () =>
      showdownOrder({
        players: felt.players,
        dealerIndex: felt.dealerIndex,
        lastAggressorIndex: felt.lastAggressorIndex ?? null,
        winnerIds: felt.winners.filter((w) => w.amount > 0).map((w) => w.playerId),
      }),
    [felt.players, felt.dealerIndex, felt.lastAggressorIndex, felt.winners],
  );
  const [revealProgress, setRevealProgress] = useState(startReveal);
  /** Hands already face up, which is what the layout below is allowed to show. */
  const revealShown = contestedShowdown
    ? reveal === 'show' && !revealProgress.shown.includes(human.id)
      ? [...revealProgress.shown, human.id]
      : revealProgress.shown
    : undefined;

  /*
   * Whether the human's cards are visible to the table.
   *
   * At a contested showdown this is no longer a setting, it is the answer they
   * gave when their turn came round: auto-muck decides what happens when they
   * say nothing, and the order decides whether they were ever asked. A hand
   * turned up for a run-out is already public and nothing can put it back.
   */
  const humanCardsShown = handsTabled && !human.folded
    ? true
    : contestedShowdown
      ? revealProgress.shown.includes(human.id) || reveal === 'show'
      : isShowdown
        ? reveal === 'show' || (reveal === 'auto' && !settings.autoMuck && humanWon)
        : true;
  const exposedCardsForPlayer = useCallback(
    (playerId: string) => room?.publicState?.players?.[playerId]?.exposedHoleCards,
    [room?.publicState],
  );
  const cardExposureForPlayer = useCallback(
    (playerId: string): HoleCardExposure => {
      const published = exposureFromPublicCards(exposedCardsForPlayer(playerId));
      return playerId === human.id ? mergeHoleCardExposure(published, localCardExposure) : published;
    },
    [exposedCardsForPlayer, human.id, localCardExposure],
  );
  const humanCardExposure = cardExposureForPlayer(human.id);

  /**
   * The hand that gets laid out in the middle at showdown: the winner's two hole
   * cards, which are flipped, lifted and pushed across to join the board so all
   * seven cards are on show and the best five can be ringed.
   *
   * Null when the pot was won without a showdown (everybody folded): there is
   * no hand to lay out, and the winner is entitled to keep it hidden.
   */
  const showdownHands = useMemo(() => {
    if (multiRunVerdict) return [];
    /*
     * Nothing is laid out in the beat between the last action and the result.
     *
     * The walk only starts once the result opens, and before that `revealShown`
     * is undefined, which reads as "everybody showed". So every hand left in
     * the pot started flying to the felt and was then pulled back the moment
     * the walk began, which on a hand that was later mucked looked like the
     * player was about to show and changed their mind. Found by simulating
     * fourteen hands and logging each seat. A run-out tables its hands on
     * purpose and is not affected.
     */
    if (!isShowdown && !runoutTabling && !runShowdown) return [];
    return selectShowdownHands(felt.winners, felt.players, {
      localPlayerId: human.id,
      label: (w) => handName(w.hand!.category),
      cardExposure: cardExposureForPlayer,
      exposedCards: (id) => displayHoleCards([], exposedCardsForPlayer(id)),
      /*
       * Everything is face up for a run-out, and stays face up once its result
       * opens. Nobody folds once the chips are in, so there is no decision left
       * to respect and no reveal order to walk. Keyed on `runoutTabling` alone,
       * the row emptied the frame the result opened and the hands flew back out
       * from their seats; see `showdownRowOptions`.
       */
      ...showdownRowOptions({
        runoutTabling,
        runShowdown,
        handsTabled,
        localCardsShown: humanCardsShown,
        contested: contestedShowdown,
        shownIds: revealShown,
      }),
    });
  }, [isShowdown, multiRunVerdict, runShowdown, runoutTabling, handsTabled, felt.winners, felt.players, human.id, humanCardsShown, contestedShowdown, revealShown, cardExposureForPlayer, exposedCardsForPlayer]);
  /** The first hand laid out, which is what drives the single-winner layout. */
  const showdownHand = showdownHands[0] ?? null;

  /*
   * Start every hand with nothing shown, so the previous showdown's decisions
   * cannot leak into the next one.
   */
  useEffect(() => {
    setRevealProgress(startReveal());
    setRevealHold(null);
    setLocalCardExposure([false, false]);
    /*
     * Here as well as in startNext, which only the dealing device runs. A guest
     * who once tapped the flip button kept 'show' for the rest of the session,
     * and 'show' switches off the per-card opening, so a single card they
     * showed later reached everyone else but stayed face down in their hand.
     */
    setReveal('auto');
    setRunoutRunIndex(0);
    setRunVotes({});
    setRunVoteClosed(false);
    setRunDraft(1);
  }, [felt.handNumber]);

  /** Whether a hand is still unbeaten by anything already face up. */
  const stillBestAgainstShown = useCallback(
    (playerId: string): boolean => {
      const me = felt.players.find((p) => p.id === playerId);
      if (!me || me.holeCards.length < 2 || felt.board.length < 5) return true;
      const mine = evaluateHand([...me.holeCards, ...felt.board]);
      return !revealProgress.shown.some((id) => {
        const other = felt.players.find((p) => p.id === id);
        if (!other || other.holeCards.length < 2) return false;
        return compareHands(evaluateHand([...other.holeCards, ...felt.board]), mine) > 0;
      });
    },
    [felt.players, felt.board, revealProgress.shown],
  );

  const promptExposeCard = useCallback(() => {
    sound.play('tap');
    const shown = humanCardExposure;
    showAlert('Show one card', 'The whole table will see it, and you cannot take it back.', [
      ...(shown[0] ? [] : [{ text: 'Show left card', onPress: () => exposeCardToTable(0) }]),
      ...(shown[1] ? [] : [{ text: 'Show right card', onPress: () => exposeCardToTable(1) }]),
      { text: 'Cancel', style: 'cancel' as const },
    ]);
    // exposeCardToTable is declared below and is stable, so it is safe to omit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [humanCardExposure]);

  const exposeCardToTable = useCallback((index: HoleCardIndex) => {
    sound.play('tap');
    setLocalCardExposure((prev) => exposeHoleCard(prev, index));
    if (!roomCode || !firebaseOnline) return;
    exposeOwnCard(roomCode, index).then((ok) => {
      if (ok) return;
      showAlert('Card not shown', 'The table could not publish that card. Check your connection and try again.', [
        { text: 'OK', style: 'cancel' },
      ]);
    });
  }, [roomCode, firebaseOnline]);

  /*
   * Turn your whole hand face up at the end of a hand.
   *
   * This used to set `shown`, and only `shown`, which is a showdown decision:
   * it tells the host which contested hands to publish and the host clears it
   * the moment the street is not a showdown. A pot won on a fold never reaches
   * a showdown, so the one case the button exists for - showing a bluff nobody
   * paid to see - cleared itself before anybody could look at it.
   *
   * Exposing both cards is the mechanism that already works. It is the same
   * one behind Show left card, it survives to the end of the hand, and the
   * viewer already draws an exposed card enlarged over the pod, so both cards
   * arrive the size the table can actually read.
   */
  const tableBothCards = useCallback(() => {
    setLocalCardExposure([true, true]);
    // Showing is pointless if the hand ends before anybody looks.
    setRevealHold(noteReveal(stateRef.current.handNumber, Date.now()));
    if (!roomCode || !firebaseOnline) return;
    void revealOwnHand(roomCode);
    void exposeOwnCard(roomCode, 0);
    void exposeOwnCard(roomCode, 1);
  }, [roomCode, firebaseOnline]);

  const applyRunDecision = useCallback((runs: RunCount) => {
    if (roomCode && firebaseOnline && !isOnlineHost && runs > 1) return;
    setRunVoteClosed(true);
    if (runs === 1) return;

    const source = stateRef.current ?? state;
    const next = rerunShowdownFromSettled(source, runs, revealedBoard);
    stateRef.current = next;
    setRunoutRunIndex(0);
    setState(next);
    if (roomCode && firebaseOnline && isOnlineHost) {
      publishHostGameState(roomCode, next)
        .then((r) => noteSync(r.ok))
        .catch((error) => {
          noteSync(false);
          captureError(error, { tags: { area: 'firebase-room-sync', operation: 'publish-run-count' } });
        });
    }
  }, [firebaseOnline, isOnlineHost, revealedBoard, roomCode, state]); // eslint-disable-line react-hooks/exhaustive-deps

  const finishRunVote = useCallback((defaultMissing: boolean) => {
    if (!runVotingActive) return;
    const votes = runVotesForDecision.map((vote) => ({
      ...vote,
      choice: vote.choice ?? (defaultMissing ? 1 : null),
    }));
    if (!votingComplete(votes)) return;
    applyRunDecision(agreedRuns(votes));
  }, [applyRunDecision, runVotesForDecision, runVotingActive]);

  const chooseRunCount = useCallback((choice: RunCount) => {
    sound.play('tap');
    setRunVotes((prev) => ({ ...prev, [human.id]: choice }));
    if (!roomCode || !firebaseOnline) return;
    voteRunItTwice(roomCode, choice)
      .then((result) => {
        if (result.ok) return;
        showAlert('Vote not sent', result.reason ?? 'Your run count vote could not be sent. Check your connection and try again.', [
          { text: 'OK', style: 'cancel' },
        ]);
      })
      .catch((error) => {
        captureError(error, { tags: { area: 'firebase-room-sync', operation: 'vote-run-it-twice' } });
        showAlert('Vote not sent', 'Your run count vote could not be sent. Check your connection and try again.');
      });
  }, [firebaseOnline, human.id, roomCode]);

  useEffect(() => {
    if (runVotingActive && votingComplete(runVotesForDecision)) {
      finishRunVote(false);
    }
  }, [finishRunVote, runVotesForDecision, runVotingActive]);

  /*
   * Step through the order, pausing on anyone who has an actual decision.
   *
   * Bots behave like players who would rather not be laughed at: they table a
   * hand that is still winning and throw away one that is already beaten by
   * something face up. The pause between hands is what makes it read as a
   * showdown rather than as a reveal.
   */
  useEffect(() => {
    /*
     * Not after a run-out. Those hands have been face up since before the
     * board was dealt, so there is nobody left to ask and nothing left to
     * muck, and walking it anyway held the result back a beat per player for
     * a reveal that had already happened.
     */
    if (!isShowdown || !contestedShowdown || handsTabled) return undefined;
    if (revealComplete(revealOrder, revealProgress)) return undefined;
    const pending = pendingPlayer(revealOrder, revealProgress);
    if (pending === null) return undefined;

    const timer = setTimeout(() => {
      setRevealProgress((prev) => {
        const at = pendingPlayer(revealOrder, prev);
        if (at === null || at !== pending) return prev;
        const show =
          at === human.id
            /*
             * Nobody is asked any more. A Show / Muck row under a hand the
             * player could already see was noise, so auto-muck answers for
             * them, and the flip button beside Next Hand still tables it.
             * A forced hand is tabled whatever this says.
             */
            ? reveal === 'show' || !settings.autoMuck
            : botShowsHand({ order: revealOrder, playerId: at, stillBest: stillBestAgainstShown(at) });
        return advanceReveal(revealOrder, prev, show);
      });
    }, SHOWDOWN_STEP_MS);
    return () => clearTimeout(timer);
  }, [
    isShowdown,
    contestedShowdown,
    handsTabled,
    revealOrder,
    revealProgress,
    human.id,
    stillBestAgainstShown,
    reveal,
    settings.autoMuck,
  ]);

  /*
   * Checking, folding and putting chips in each sound like themselves.
   *
   * Betting, raising and shoving all played the same single chip clack as a
   * call, so the table sounded identical whether somebody called 20 or moved
   * all in, and you had to be looking at the screen to know which. Raising now
   * gets its own rising run of chips. Calling keeps the plain clack, because a
   * call really is the small version of the same act.
   */
  /**
   * What an action sounds like.
   *
   * Folding and checking have their own cue, and checking is a knock on the
   * table, which is what checking is. Everything else moves money, so it
   * sounds like money: coins, and more of them the bigger the bet is next to
   * the pot it is going into. A quarter-pot nudge is one coin and a shove is
   * a handful, which is the same comparison a player is already making.
   */
  const actionSound = (action: PlayerAction, amount?: number, actorId?: string) => {
    /*
     * Remember when an action last made a noise.
     *
     * Acting moves play to the next seat in the same instant, so the turn cue
     * below fired on top of this one and the two sounded like a single muddy
     * event. The knock of a check was the clearest casualty: it is a good
     * sound and it was being spoiled by a chime landing on top of it.
     */
    lastActionSoundAt.current = Date.now();
    /*
     * A fold makes no sound at all.
     *
     * It had a cue, and at a full ring most actions are folds, so the table's
     * most common noise was the one carrying the least information. Silence
     * says the same thing and leaves the cues that matter, the knock and the
     * chips, room to be heard.
     */
    if (action === 'fold') return;
    if (action === 'check') { sound.play('check'); return; }
    /*
     * Two real chip recordings rather than a count of synthetic clacks scaled
     * by bet size. The old version said "how big" by playing more of the same
     * sound, which at speed ran together into a rattle and told you nothing.
     * A call and a raise are different acts, so they are different sounds:
     * one short handful against three, which is audible without comparing.
     */
    if (action === 'call') { sound.playChipCall(); return; }
    sound.playChipRaise();
  };

  /**
   * What the table is still showing.
   *
   * The pause before the next player moves is a pause to read the *last*
   * action, so it has to know what that action was. Kept in a ref rather than
   * state because nothing renders from it and a re-render for pacing would be
   * a re-render of the whole table.
   */
  const lastAction = useRef<PlayerAction | null>(null);
  const step = useCallback((action: PlayerAction, amount?: number, actorId?: string) => {
    lastAction.current = action;
    setState((prev) => {
      const id = actorId ?? prev.players[prev.currentPlayerIndex]?.id;
      if (!id) return prev;
      // Acting is proof they are here, so the count starts again from nothing.
      setTurnTimeouts((counts) => noteActed(counts, id));
      // Same guard as applyHostIntent: an engine throw here is a crash
      // inside a state updater, so leave the table as it was instead.
      try {
        const res = applyAction(prev, id, action, amount);
        return res.ok ? res.state : prev;
      } catch (error) {
        captureError(error, { tags: { area: 'table', operation: 'apply-action' } });
        return prev;
      }
    });
  }, []);

  const onHumanAction = (action: PlayerAction, amount?: number) => {
    coach.note(action);
    if (action === 'fold' && settings.confirmFoldWhenCheckAvailable && legal?.actions.includes('check')) {
      showAlert('Fold this hand?', 'You can check for free. Are you sure you want to fold?', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Fold', style: 'destructive', onPress: () => doHumanAction(action, amount) },
      ]);
      return;
    }
    doHumanAction(action, amount);
  };

  /*
   * One action per turn from this phone.
   *
   * Online, the buttons stay up until the host's next update arrives, and on a
   * slow connection that is long enough to tap again. Each extra tap was a
   * second action racing the first for the same sequence number, which the
   * rules refuse, so spamming Check ended in "permission denied". The turn a
   * send went out on is remembered, and the bar sits dimmed until play moves.
   */
  const sentTurnRef = useRef<string | null>(null);
  const [sentTurn, setSentTurn] = useState<string | null>(null);
  const actionSending = !!roomCode && firebaseOnline && sentTurn === turnKey;

  const doHumanAction = (action: PlayerAction, amount?: number) => {
    const online = !!roomCode && firebaseOnline;
    if (online && sentTurnRef.current === turnKey) return;
    if (online) {
      sentTurnRef.current = turnKey;
      setSentTurn(turnKey);
    }
    const unsend = () => {
      sentTurnRef.current = null;
      setSentTurn(null);
    };
    if (settings.hapticsEnabled) {
      Haptics.impactAsync(action === 'fold' ? Haptics.ImpactFeedbackStyle.Rigid : Haptics.ImpactFeedbackStyle.Medium);
    }
    actionSound(action, amount, human.id);

    // Only count the hand toward VPIP/PFR once the action has actually landed.
    // Online the write can be refused (a stale sequence, a lost connection), and
    // recording stats for an action nobody else ever saw would quietly corrupt
    // the player's numbers.
    const markActionStats = () => {
      if (state.street !== 'preflop') return;
      if (action === 'call' || action === 'bet' || action === 'raise' || action === 'allin') handFlags.current.vpip = true;
      if (action === 'bet' || action === 'raise') handFlags.current.pfr = true;
    };

    if (roomCode && firebaseOnline) {
      const warnFailed = (reason: string) => {
        unsend();
        /*
         * Only offer to retry something that retrying could fix.
         *
         * A refused permission is a decision, not a hiccup, so re-sending the
         * identical write produces the identical refusal. Offering Retry for
         * it turned one rejected bet into an unbounded loop of the same
         * dialog, which is how the sequence bug presented: not as "betting is
         * broken" but as a popup that would not go away.
         */
        const permanent = /permission[ _]denied/i.test(reason);
        showAlert(
          'Action not sent',
          permanent
            ? 'The table refused that action. It may have already moved on, so reopen the room and try again.'
            : reason,
          permanent
            ? [{ text: 'OK', style: 'cancel' }]
            : [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Retry', onPress: () => doHumanAction(action, amount) },
              ],
        );
      };

      // One timestamp for both fields. Two `Date.now()` calls can straddle a
      // millisecond boundary, leaving an action whose sequence number and
      // timestamp disagree.
      const now = Date.now();
      pushAction(roomCode, {
        playerId: human.id,
        type: action,
        ...(typeof amount === 'number' ? { amount } : {}),
        seq: now,
        ts: now,
      })
        .then((result) => {
          if (result.ok) {
            markActionStats();
            // The host refusing an action changes nothing on the table, so
            // the turn never moves. Give the buttons back rather than leave
            // them dimmed until the clock runs out.
            setTimeout(() => {
              if (sentTurnRef.current !== turnKey) return;
              sentTurnRef.current = null;
              setSentTurn(null);
            }, 8000);
            return;
          }
          // A refused write means the tap did nothing. Without this the table
          // just sits there looking frozen and the player taps again.
          captureError(new Error(result.reason ?? 'push-action-refused'), {
            tags: { area: 'firebase-room-sync', operation: 'push-online-action' },
          });
          warnFailed(result.reason ?? 'Your action could not be sent. Check your connection and try again.');
        })
        .catch((error) => {
          captureError(error, { tags: { area: 'firebase-room-sync', operation: 'push-online-action' } });
          warnFailed('Your action could not be sent. Check your connection and try again.');
        });
      return;
    }

    markActionStats();
    step(action, amount, human.id);
  };

  /*
   * The banner only earns its space when it has something to say.
   *
   * A working online table said "Room DP8E, live synced table" directly under
   * a header already showing #DP8E, which is the room code twice and a fact
   * the player can see for themselves from the table moving. Everything else
   * here is a real state worth interrupting for.
   */
  /*
   * A failed publish used to be swallowed into telemetry, so the table simply
   * stopped syncing and the two devices drifted apart with nothing on screen
   * to say so. If the host cannot publish, say so on the host's own screen.
   */
  const [syncFailed, setSyncFailed] = useState(false);
  const noteSync = useCallback((ok: boolean) => setSyncFailed(!ok), []);

  const tableNotice = useMemo(() => {
    if (syncFailed) return 'The table could not be published. Other players may be seeing an older hand.';
    if (!firebaseOnline) return `Room ${roomCode} · practice vs bots, live friend play needs Firebase setup`;
    if (room?.status === 'ended') return `Room ${roomCode} ended, host disconnected or left`;
    if (!onlineSyncActive) return 'Connecting to the live table…';
    /*
     * The host's phone is the dealer, so while they are away nothing is going
     * to happen. Said out loud, because the alternative is a table that looks
     * broken: the hand simply stops between hands and nobody is told why.
     * Not shown to the host, who is plainly here if they are reading it.
     */
    if (!isOnlineHost && typeof room?.hostAwayAt === 'number') {
      return 'Waiting for the host to come back. They deal, so the next hand starts when they do.';
    }
    return null;
  }, [firebaseOnline, isOnlineHost, onlineSyncActive, room?.hostAwayAt, room?.status, roomCode, syncFailed]);

  /*
   * Leave the felt when the table is genuinely over.
   *
   * A guest used to be left sitting at a dead room with "waiting for host"
   * under it, because the only thing that noticed the room had ended was a
   * banner. Nothing was going to happen: the host had gone. Told once, then
   * taken back rather than stranded.
   */
  const evicted = useRef(false);
  useEffect(() => {
    if (!roomCode || !roomClosure || evicted.current) return;
    /*
     * The host is normally not told their own table ended, because they are
     * the one who ended it. The exception is a table that ended itself for
     * want of players: nobody chose that, so the host needs telling too.
     *
     * A host is never evicted for their own disconnection either. That
     * closure is derived locally by each client from how long the host has
     * been unreachable, and from the host's own seat the answer is always no.
     */
    const endedForTooFew = roomClosure.reason === TOO_FEW_PLAYERS_REASON;
    if (isOnlineHost && !endedForTooFew) return;
    evicted.current = true;
    clearSavedGameForClosedTable();
    showAlert('Table closed', roomClosure.reason, [
      { text: 'Back to menu', onPress: () => navigation.replace('Home') },
    ]);
  }, [roomClosure, roomCode, isOnlineHost]); // eslint-disable-line react-hooks/exhaustive-deps

  /*
   * Which state a reveal is allowed to republish.
   *
   * Showing a card asks the host to publish again, because only the host may
   * put a real card into public state. It used to republish
   * `getCachedHostGame()`, and that cache is written when the host publishes,
   * so it can sit a hand behind the one being played. Republishing it pushed
   * the entire table back to the previous hand: the cards everybody had just
   * been shown were dealt out again, which from a seat looks exactly like the
   * reveal button redealing the same hand.
   *
   * The live state is never behind, because the ref is updated every render,
   * so the cache is only used when it is demonstrably the same hand.
   */
  const stateToRepublish = useCallback((): GameState | null => {
    const live = stateRef.current;
    if (!live) return null;
    const cached = roomCode ? getCachedHostGame(roomCode) : null;
    /*
     * Same hand was not enough. The cache can trail the screen within a hand
     * too, when publishes overlap, and republishing it for a card being shown
     * took the river back off the board for everyone until the showdown put it
     * back. The showdown republish also bailed on the stale copy because it
     * was not a showdown yet, so the hand that was turned over never arrived.
     */
    return cached && atLeastAsFresh(cached, live) ? cached : live;
  }, [roomCode]);

  /*
   * Republish when somebody tables their hand.
   *
   * The reveal flag lives on the room, but the hole cards only reach anyone
   * through the published public state, so the host has to redact and publish
   * again once the flag changes. Host only: nobody else may publish.
   */
  useEffect(() => {
    if (!roomCode || !firebaseOnline || !isOnlineHost) return undefined;
    return subscribeShownHands(roomCode, (playerIds) => {
      // The empty list on subscribing and the clear at a new hand are not
      // reveals, and must not spend the hold a real one needs.
      if (!isReveal(playerIds)) return;
      /*
       * A guest tabling their hand has to hold the host's clock too, because
       * the host is the only one who deals the next hand. Without this the
       * reveal arrived and the table moved on anyway.
       */
      setRevealHold(noteReveal(stateRef.current.handNumber, Date.now()));
      const current = stateToRepublish();
      if (!current || current.street !== 'showdown') return;
      publishHostGameState(roomCode, current)
        .then((r) => noteSync(r.ok))
        .catch((error) => {
          noteSync(false);
          captureError(error, { tags: { area: 'firebase-room-sync', operation: 'publish-after-reveal' } });
        });
    });
  }, [roomCode, firebaseOnline, isOnlineHost, noteSync, stateToRepublish]);

  /*
   * Republish when somebody exposes one card during the hand.
   *
   * The room node carries only the chosen slot. The host still owns the actual
   * cards and is the only device allowed to place that card into public state.
   */
  useEffect(() => {
    if (!roomCode || !firebaseOnline || !isOnlineHost) return undefined;
    return subscribeExposedCards(roomCode, () => {
      const current = stateToRepublish();
      if (!current) return;
      publishHostGameState(roomCode, current)
        .then((r) => noteSync(r.ok))
        .catch((error) => {
          noteSync(false);
          captureError(error, { tags: { area: 'firebase-room-sync', operation: 'publish-after-card-exposure' } });
        });
    });
  }, [roomCode, firebaseOnline, isOnlineHost, noteSync, stateToRepublish]);

  /*
   * Take the dealer's seat when the host has gone.
   *
   * Every guest runs this and they all reach the same answer from the same
   * roster: the lowest seat claims first and each seat after it waits a
   * little longer, in case the one ahead has its app suspended. The rules let
   * exactly one claim through, so a tie costs a refused write, never a second
   * host. The hand in progress is abandoned and refunded, and the new host
   * deals the next one (see hostHandoff.ts).
   *
   * "Gone since" is when this phone first saw the host's seat empty, because
   * a host that leaves deletes its seat and leaves no timestamp behind.
   */
  const hostGoneSince = useRef<{ hostId: string; at: number } | null>(null);
  const claimAttempts = useRef<{ hostId: string; count: number }>({ hostId: '', count: 0 });
  const claimInFlight = useRef(false);
  const handoffRetry = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [handoffTick, setHandoffTick] = useState(0);
  useEffect(() => () => { if (handoffRetry.current) clearTimeout(handoffRetry.current); }, []);
  useEffect(() => {
    if (!roomCode || !firebaseOnline || !room || isOnlineHost || !authRoomId) return undefined;
    const now = Date.now();
    if (room.players?.[room.hostId]) hostGoneSince.current = null;
    else if (hostGoneSince.current?.hostId !== room.hostId) hostGoneSince.current = { hostId: room.hostId, at: now };

    const decision = decideHostHandoff({ room, myId: authRoomId, now, hostGoneSince: hostGoneSince.current?.at });
    if (decision.kind === 'none') return undefined;
    if (decision.kind === 'wait') {
      const timer = setTimeout(() => setHandoffTick((t) => t + 1), Math.max(0, decision.checkAt - now) + 50);
      return () => clearTimeout(timer);
    }
    if (claimInFlight.current) return undefined;
    // Bounded, so a claim the rules keep refusing (a phone whose clock runs
    // well ahead of the server's) cannot turn into a write loop.
    if (claimAttempts.current.hostId !== room.hostId) claimAttempts.current = { hostId: room.hostId, count: 0 };
    if (claimAttempts.current.count >= HANDOFF_MAX_ATTEMPTS) return undefined;
    claimAttempts.current.count += 1;
    claimInFlight.current = true;
    const code = roomCode;
    claimHost(code)
      .then((result) => {
        if (result.ok) {
          noteSync(true);
          return;
        }
        if (result.state) {
          // Host now, but the hand did not go out. Try once more before
          // telling the table it could not be published.
          publishHostGameState(code, result.state).then((r) => noteSync(r.ok)).catch(() => noteSync(false));
          return;
        }
        // Lost the race, or the host came back. The next room update usually
        // says which; look again in a while in case nothing changes.
        if (handoffRetry.current) clearTimeout(handoffRetry.current);
        handoffRetry.current = setTimeout(() => setHandoffTick((t) => t + 1), HANDOFF_RETRY_MS);
      })
      .catch((error: unknown) => {
        captureError(error, { tags: { area: 'firebase-room-sync', operation: 'claim-host' } });
      })
      .finally(() => {
        claimInFlight.current = false;
      });
    return undefined;
  }, [room, isOnlineHost, authRoomId, roomCode, firebaseOnline, handoffTick, noteSync]);

  /*
   * Put this seat back on the table after a dropped connection.
   *
   * `onDisconnect` marks a seat gone once and nothing marked it back. For the
   * host that now matters a great deal, because a host still marked away is
   * one the table will replace. Keyed on what the room says, so it writes
   * once per stale reading rather than on every update.
   */
  const presenceMarked = useRef('');
  useEffect(() => {
    if (!roomCode || !firebaseOnline || !room || !authRoomId || room.status !== 'playing') return;
    const mine = room.players?.[authRoomId];
    if (!mine) return;
    const iAmHost = room.hostId === authRoomId;
    const stale = mine.connected === false || mine.isHost !== iAmHost || (iAmHost && typeof room.hostAwayAt === 'number');
    if (!stale) {
      presenceMarked.current = '';
      return;
    }
    const key = `${String(mine.connected)}:${String(mine.isHost)}:${room.hostId}:${room.hostAwayAt ?? ''}`;
    if (presenceMarked.current === key) return;
    presenceMarked.current = key;
    void markPresent(roomCode);
  }, [room, authRoomId, roomCode, firebaseOnline]);

  /*
   * Give up the seat of anybody who has stopped answering.
   *
   * Host only, because only the host can change the roster, and only between
   * hands: taking a seat away mid hand would leave chips in a pot belonging
   * to nobody. The count is cleared as they go, so a player who comes back
   * and sits down again starts clean rather than being thrown straight out.
   */
  useEffect(() => {
    if (!roomCode || !firebaseOnline || !isOnlineHost) return;
    const gone = abandonedPlayers(turnTimeouts).filter((id) => id !== human.id);
    if (gone.length === 0 || !handOver) return;
    for (const id of gone) {
      removePlayerFromRoom(roomCode, id).catch((error: unknown) => {
        captureError(error, { tags: { area: 'firebase-room-sync', operation: 'remove-absent-player' } });
      });
    }
    setTurnTimeouts((counts) => gone.reduce((acc, id) => noteActed(acc, id), counts));
  }, [turnTimeouts, handOver, roomCode, firebaseOnline, isOnlineHost, human.id]);

  const onTimerExpire = useCallback(() => {    if (handOver) return;
    // Nobody is timed out of a lesson for stopping to read it.
    if (tutorial) return;
    const actor = state.players[state.currentPlayerIndex];
    if (!actor) return;
    /*
     * A seat that never answers is worse than an empty one: every turn costs
     * the table the whole clock, and the hand only moves because the host
     * acts for them. Counted here, acted on below once the forced action has
     * been applied, so the hand is never left mid air.
     */
    setTurnTimeouts((prev) => noteTimeout(prev, actor.id));
    if (actor.id === human.id) {
      if (!legal) return;
      if (legal.actions.includes('check')) onHumanAction('check');
      else onHumanAction('fold');
    } else if (actor.isBot) {
      // Safety net: force a stalled opponent to act so no turn hangs.
      const decision = decideAction(state, actor.id, botDiff[actor.id] ?? settings.difficulty);
      step(decision.action, decision.amount, actor.id);
    } else if (isOnlineHost && roomCode) {
      /*
       * A remote player who has run out of time.
       *
       * Nobody was handling this: the branch above covers the local human and
       * bots, and a real opponent fell through to nothing, so the clock hit
       * zero and the table simply stopped. The host has to act for them,
       * because it owns the authoritative game and is the only participant
       * that can move a hand on without that player's cooperation.
       *
       * It cannot be pushed as an action: pushAction signs as the sender, and
       * the rules quite rightly refuse one player acting as another. So it is
       * applied directly and published, exactly as an arriving intent is.
       */
      /*
       * An all-in player has nothing left to decide, so there is no action to
       * force and no reason for a clock to be running over them. Bailing out
       * without publishing anything would leave the table waiting on somebody
       * who cannot act, which is the stall this is meant to prevent.
       */
      const options = legalActions(state, actor.id);
      if (options.actions.length === 0) return;
      const type = options.actions.includes('check') ? 'check' : 'fold';
      const result = applyHostIntent(state, actor.id, { type });
      if (!result.ok) return;
      stateRef.current = result.state;
      setState(result.state);
      publishHostGameState(roomCode, result.state)
        .then((r) => noteSync(r.ok))
        .catch((error) => {
          noteSync(false);
          captureError(error, { tags: { area: 'firebase-room-sync', operation: 'publish-after-timeout' } });
        });
    }
  }, [handOver, state, legal, botDiff, settings.difficulty, step, isOnlineHost, roomCode]); // eslint-disable-line react-hooks/exhaustive-deps

  /*
   * Cash-game top-ups waiting for the hand to finish.
   *
   * Held by whoever owns the chips: the host for an online room, this device
   * for a bots table. A guest's request arrives through the rebuy request node
   * and lands here on the host. Kept in memory: if the host's app dies the
   * request is lost and the player taps again, which is cheaper than another
   * room node and another rule.
   */
  // Player id to the stack they are owed: undefined means the starting stack
  // (a plain top-up); a number is a busted player's approved, sized rebuy.
  const pendingTopUps = useRef<Map<string, number | undefined>>(new Map());
  const [topUpTick, setTopUpTick] = useState(0);
  const ownsChips = !roomCode || !firebaseOnline || isOnlineHost;
  useEffect(() => {
    if (!ownsChips || pendingTopUps.current.size === 0) return;
    const base = (roomCode ? getCachedHostGame(roomCode) : null) ?? stateRef.current ?? state;
    if (base.street !== 'showdown') return;
    let players = base.players;
    for (const [id, target] of [...pendingTopUps.current]) {
      const decision = applyTopUp({ players, playerId: id, startingStack: base.config.startingStack, handOver: true, tournament, target });
      if (decision.status === 'deferred') continue;
      pendingTopUps.current.delete(id);
      if (decision.status === 'applied') players = decision.players;
    }
    if (players === base.players) return;
    const next = { ...base, players };
    stateRef.current = next;
    setState(next);
    if (roomCode && firebaseOnline) {
      publishHostGameState(roomCode, next)
        .then((r) => noteSync(r.ok))
        .catch((error) => {
          noteSync(false);
          captureError(error, { tags: { area: 'firebase-room-sync', operation: 'publish-after-top-up' } });
        });
    }
  }, [ownsChips, state, topUpTick, roomCode, firebaseOnline, tournament, noteSync]);

  const canTopUp = !tournament && human.chips > 0 && human.chips < settings.startingStack;
  const topUp = () => {
    setMenuOpen(false);
    if (!canTopUp) return;
    const note = handOver
      ? null
      : `You'll be back to ${settings.startingStack.toLocaleString()} when this hand ends.`;
    if (roomCode && firebaseOnline && !isOnlineHost) {
      requestRebuy(roomCode)
        .then((result) => {
          if (!result.ok) {
            showAlert('Top up not sent', result.reason ?? 'Check your connection and try again.');
            return;
          }
          sound.play('coins');
          if (note) showAlert('Topping up', note);
        })
        .catch((error) => {
          captureError(error, { tags: { area: 'firebase-room-sync', operation: 'request-top-up' } });
          showAlert('Top up not sent', 'Check your connection and try again.');
        });
      return;
    }
    sound.play('coins');
    pendingTopUps.current.set(human.id, undefined);
    setTopUpTick((t) => t + 1);
    if (note) showAlert('Topping up', note);
  };

  /**
   * Buy back in for `amount`, chosen in the rebuy picker.
   *
   * Online, everyone (the host included) asks through the request node, so a
   * bust is put to the table and the host grants the clamped amount once
   * somebody vouches; the host's own bust needs a yes like anyone else's. At a
   * bots table there is nobody to ask, so the chips land at once, clamped to
   * the same bounds the picker showed.
   */
  const rebuy = (amount?: number) => {
    if (tournament) {
      showAlert('No rebuy', 'Tournament players are eliminated when they run out of chips.');
      return;
    }

    if (roomCode && firebaseOnline) {
      requestRebuy(roomCode, amount)
        .then((result) => {
          if (result.ok) {
            sound.play('coins');
            return;
          }
          showAlert('Rebuy not sent', result.reason ?? 'Your rebuy request could not be sent. Check your connection and try again.');
        })
        .catch((error) => {
          captureError(error, { tags: { area: 'firebase-room-sync', operation: 'request-rebuy' } });
          showAlert('Rebuy not sent', 'Your rebuy request could not be sent. Check your connection and try again.');
        });
      return;
    }

    sound.play('coins');
    setState((prev) => {
      const next: GameState = JSON.parse(JSON.stringify(prev));
      const me = next.players.find((p) => p.id === human.id);
      if (!me || me.chips > 0) return next;
      const bounds = rebuyBounds({
        players: next.players,
        requesterId: human.id,
        bigBlind: next.config.bigBlind,
        startingStack: settings.startingStack,
      });
      // Nobody else has chips (the table is over anyway): fall back to the
      // starting stack, as the rebuy always did.
      me.chips = bounds.max > 0 && amount !== undefined ? clampRebuyAmount(amount, bounds) : settings.startingStack;
      me.sittingOut = false;
      return next;
    });
  };

  /*
   * The amount picker, opened from either Rebuy entry point. `thenDeal` is
   * the end-of-hand prompt, which deals the next hand once the rebuy is in.
   */
  const [rebuyPicker, setRebuyPicker] = useState<{ thenDeal: boolean } | null>(null);
  const openRebuy = (thenDeal: boolean) => {
    if (tournament) { rebuy(); return; }
    setRebuyPicker({ thenDeal });
  };

  /**
   * Walk the felt through a board the engine has already finished dealing.
   *
   * When the last player who could act goes all in, the engine deals the rest of
   * the board and settles the pot in one step, so the table would otherwise get
   * the flop, turn, river and the winner in a single frame. This holds the
   * remaining streets back and lets them land one at a time, then waits a beat
   * more before the result is allowed on screen: the cards get to decide the
   * hand in front of the player rather than behind them.
   *
   * Outside a run-out it just keeps the felt in step with the engine, which is
   * what every normally dealt street and every new hand goes through.
   */
  useEffect(() => {
    if (runVotingActive) return undefined;
    const action = runoutAction({
      handOver,
      animationsOff: animsOff || skipping,
      revealed: revealedBoard,
      boardLength: activeRunBoardLength,
      resultsOpen,
      tabled: tabledHand,
      moreRuns: activeRunIndex < runCount - 1,
    });

    switch (action.kind) {
      case 'reset': {
        if (resultsOpen) setResultsOpen(false);
        if (tabledHand) setTabledHand(false);
        if (revealedBoard === action.revealed) return undefined;
        /*
         * A beat before the next street lands.
         *
         * The last player to act closed the betting and the engine advanced
         * the street in the same instant, so the flop appeared on top of the
         * action that paid for it and there was no moment in which to read
         * what had just happened. Only when cards are being ADDED: a new hand
         * resets this to zero and should not be made to wait for it.
         */
        if (action.revealed < revealedBoard || animsOff || skipping) {
          setRevealedBoard(action.revealed);
          return undefined;
        }
        const revealed = action.revealed;
        const beat = setTimeout(() => setRevealedBoard(revealed), streetBeatMs(revealed));
        return () => clearTimeout(beat);
      }
      case 'settle':
        if (revealedBoard !== action.revealed) setRevealedBoard(action.revealed);
        if (!resultsOpen) setResultsOpen(true);
        return undefined;
      case 'deal': {
        const { step } = action;
        if (!tabledHand) setTabledHand(true);
        sound.play(step.cue);
        const timer = setTimeout(() => setRevealedBoard(step.revealed), step.delayMs);
        return () => clearTimeout(timer);
      }
      case 'result': {
        if (activeRunIndex < runCount - 1) {
          setRunHold({ key: `${state.handNumber}:${activeRunIndex}`, seconds: Math.round(action.delayMs / 1000) });
        }
        const timer = setTimeout(() => {
          setRunHold(null);
          if (activeRunIndex < runCount - 1) {
            setRunoutRunIndex((currentRun) => currentRun + 1);
            setRevealedBoard(runResetBoardLength);
            return;
          }
          setResultsOpen(true);
        }, action.delayMs);
        return () => clearTimeout(timer);
      }
      default:
        return undefined;
    }
  }, [
    activeRunBoardLength,
    activeRunIndex,
    animsOff,
    handOver,
    revealedBoard,
    resultsOpen,
    runCount,
    runResetBoardLength,
    runVotingActive,
    skipping,
    state.handNumber,
    tabledHand,
  ]);

  // Follows the felt rather than the engine, so during a run-out each street is
  // dealt with a sound as it lands instead of all five at once.
  useEffect(() => {
    if (revealedBoard > prevBoard.current) sound.play('deal');
    prevBoard.current = revealedBoard;
  }, [revealedBoard]);

  /*
   * How much of the board has finished flying onto the felt.
   *
   * `revealedBoard` moves the moment a street is dealt, while its cards are
   * still in the air. The betting buttons wait on this instead, so nobody is
   * asked to bet on a flop they have not seen land.
   */
  const [landedBoard, setLandedBoard] = useState(revealedBoard);
  useEffect(() => {
    if (revealedBoard <= landedBoard || animsOff || skipping) {
      if (landedBoard !== revealedBoard) setLandedBoard(revealedBoard);
      return undefined;
    }
    const target = revealedBoard;
    const timer = setTimeout(() => setLandedBoard(target), boardLandMs(landedBoard, target));
    return () => clearTimeout(timer);
  }, [revealedBoard, animsOff, skipping]); // eslint-disable-line react-hooks/exhaustive-deps
  const boardOnFelt = landedBoard >= state.board.length;

  useEffect(() => {
    /*
     * Your turn, audibly.
     *
     * Only your own turn. There used to be a second cue for everybody else's
     * turn, which played several times a hand for nothing you had to do, and
     * that is what made the table grating to sit at.
     */
    const cue = isHumanTurn ? 'turn' : null;
    if (!cue) return undefined;
    /*
     * Wait out whatever the action just played rather than talking over it.
     * Delayed rather than dropped: knowing play has moved on is the whole
     * job of this cue, so it still has to arrive, just not at the same
     * moment as the chips or the knock.
     */
    const since = Date.now() - lastActionSoundAt.current;
    const wait = Math.max(0, ACTION_CUE_SPACING_MS - since);
    if (wait === 0) {
      sound.play(cue);
      return undefined;
    }
    const timer = setTimeout(() => sound.play(cue), wait);
    return () => clearTimeout(timer);
  }, [current?.id, isHumanTurn, handOver]);

  // A practice hand is not a game to come back to.
  const shouldSaveLocalState = !tutorial && (!roomCode || !firebaseOnline || isOnlineHost);

  // Persist the active game for resume-after-leaving. Debounced to avoid disk
  // thrash (state changes many times/sec during bot sequences). Full state is
  // kept so a mid-hand resume is correct; this snapshot is local-only.
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /*
   * A closed table must stay closed.
   *
   * Clearing the save and walking away was not enough: the debounced save
   * below, and the flush on unmount, both fire AFTER the clear and wrote the
   * dead table straight back. Home then offered Resume for a room that no
   * longer existed. These two flags make a clear win against anything already
   * in flight, which is the only ordering that is safe.
   */
  const skipNextTableSave = useRef(false);
  const steppedAwaySave = useRef(false);

  const cancelPendingSave = () => {
    if (!saveTimer.current) return;
    clearTimeout(saveTimer.current);
    saveTimer.current = null;
  };

  const clearSavedGameForClosedTable = () => {
    skipNextTableSave.current = true;
    steppedAwaySave.current = false;
    cancelPendingSave();
    clearSavedGame();
  };
  // The latest snapshot, so the unmount flush below writes current data without
  // re-subscribing the effect on every state change.
  const snapshot = useRef({ state, settings, seed, roomCode, turnStartedAt, shouldSaveLocalState, tournamentStartedAt });
  snapshot.current = { state, settings, seed, roomCode, turnStartedAt, shouldSaveLocalState, tournamentStartedAt };
  useEffect(() => {
    if (!shouldSaveLocalState) return undefined;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    // After the frame work, not in the middle of it: serialising the game
    // and writing it out used to land mid-deal. Two seconds of quiet rather
    // than 600 ms, because at 600 ms a fast table rewrote the whole game
    // after nearly every action; leaving the app or the table still saves
    // straight away, so a crash costs at most the last couple of seconds.
    saveTimer.current = setTimeout(() => requestIdleCallback(() => {
      if (skipNextTableSave.current) return;
      saveGame({
        stateJson: JSON.stringify(state),
        settings,
        seed,
        roomCode,
        handNumber: state.handNumber,
        savedAt: Date.now(),
        turnStartedAt,
        ...(tournamentStartedAt !== null ? { tournamentStartedAt } : {}),
      });
    }), 2000);
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [state, turnStartedAt, shouldSaveLocalState, tournamentStartedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Flush a save the moment the table goes away.
   *
   * The debounced save above stamps `savedAt` ~600ms after a turn begins, then
   * never again while you sit and think, so the "time already spent on this
   * turn" it recorded was always ~600ms and the countdown restarted from full on
   * resume. Writing once more on unmount stamps `savedAt` at the instant you
   * actually left, which is what makes the timer pick up where it was.
   */
  /*
   * Leaving the app counts as stepping away.
   *
   * iOS can end a backgrounded app at any time, and when it did, coming back
   * found nothing to resume: a guest never saves the table at all, and a
   * host's last autosave was not marked as a step away, so the 15 second rule
   * for dropped players threw it out. Saving the step away the moment the app
   * goes to the background puts Resume on the home screen either way. Whether
   * the room is still there is checked there before it is offered.
   */
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'background' || skipNextTableSave.current) return;
      const s = snapshot.current;
      if (!s.roomCode) return; // a bots game already saves and always resumes
      cancelPendingSave();
      saveGame({
        stateJson: JSON.stringify(s.state),
        settings: s.settings,
        seed: s.seed,
        roomCode: s.roomCode,
        handNumber: s.state.handNumber,
        savedAt: Date.now(),
        turnStartedAt: s.turnStartedAt,
        ...(s.tournamentStartedAt !== null ? { tournamentStartedAt: s.tournamentStartedAt } : {}),
        steppedAway: true,
      });
    });
    return () => sub.remove();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => {
    // Chips are played on a stagger, so leaving mid-rattle would otherwise
    // carry the sound onto whatever screen comes next.
    sound.stopChips();
    cancelPendingSave();
    if (skipNextTableSave.current) return;
    const s = snapshot.current;
    if (!s.shouldSaveLocalState) return;
    saveGame({
      stateJson: JSON.stringify(s.state),
      settings: s.settings,
      seed: s.seed,
      roomCode: s.roomCode,
      handNumber: s.state.handNumber,
      savedAt: Date.now(),
      turnStartedAt: s.turnStartedAt,
      ...(s.tournamentStartedAt !== null ? { tournamentStartedAt: s.tournamentStartedAt } : {}),
      // A deliberate step away has to survive the flush, or the home screen
      // applies the staleness rule meant for somebody who was dropped.
      ...(steppedAwaySave.current ? { steppedAway: true } : {}),
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Drive bots on their turn.
  useEffect(() => {
    if (handOver) return;
    const actor = state.players[state.currentPlayerIndex];
    if (roomCode && firebaseOnline) return;
    if (!actor || actor.id === human.id || !actor.isBot) return;
    // Not before the street it is acting on is on the felt. The engine deals
    // the moment betting closes, the felt holds the card back for a beat, and
    // a bot timed from the engine would bet into a board nobody can see yet.
    if (!animsOff && !skipping && revealedBoard < state.board.length) return;
    /*
     * Measured from the last action rather than fixed, so a bet is left on
     * the felt long enough to be read before the next player answers it. A
     * check or a fold keeps the short beat; the table should not dawdle over
     * nothing happening.
     */
    const delayMs = skipping ? 30 : botSpeedMs + actionReadDelayMs(animsOff, lastAction.current);
    botTimer.current = setTimeout(() => {
      const decision = tutorial
        ? tutorialBotDecision(state, actor.id)
        : decideAction(state, actor.id, botDiff[actor.id] ?? settings.difficulty);
      if (skipping) {
        step(decision.action, decision.amount, actor.id);
        return;
      }
      actionSound(decision.action, decision.amount, actor.id);
      // Occasionally a bot reacts, so the table feels alive both ways.
      const emoteRoll = randomFloat(`${String(seed)}:emote:${state.handNumber}:${actor.id}:${state.log.length}`);
      if (emoteRoll > 0.9) {
        const pool = decision.action === 'fold' ? BOT_FOLD_EMOTES
          : decision.action === 'raise' || decision.action === 'allin' ? BOT_AGGRO_EMOTES
          : BOT_NEUTRAL_EMOTES;
        showEmote(actor.id, pool[Math.floor(emoteRoll * 997) % pool.length]);
      }
      step(decision.action, decision.amount, actor.id);
    }, delayMs);
    return () => {
      if (botTimer.current) clearTimeout(botTimer.current);
    };
  }, [state, isShowdown, step, botDiff, settings.difficulty, botSpeedMs, animsOff, showEmote, seed, revealedBoard, skipping]);

  // Record stats + award coins once per hand at showdown.
  useEffect(() => {
    if (!isShowdown || recorded.current) return undefined;
    recorded.current = true;
    // Practice hands earn nothing and count for nothing, so the tutorial
    // leaves no history that would read as an experienced player.
    if (tutorial) return undefined;
    const endingStack = state.players.find((p) => p.id === human.id)?.chips ?? 0;
    const winAmt = state.winners.find((w) => w.playerId === human.id)?.amount ?? 0;
    const contributed = state.contributions[human.id] ?? 0;
    const wentToShowdown = remainingAtEnd > 1 && !human.folded && state.board.length === 5;
    const coins = recordHand({
      won: humanWon,
      wentToShowdown,
      wonAtShowdown: humanWon && wentToShowdown,
      potWon: winAmt,
      net: winAmt - contributed,
      vpip: handFlags.current.vpip,
      pfr: handFlags.current.pfr,
      aggressor: handFlags.current.pfr,
      endingStack,
      // One sitting: the room for a live table, the seed for bots. A resumed
      // game keeps both, so it carries on the same record.
      game: { id: `${roomCode ?? 'bots'}:${String(seed)}`, kind: roomCode ? 'friends' : 'bots' },
    });
    setEarned(coins);
    setSessionHands((n) => n + 1);
    if (settings.winFanfare) sound.play(humanWon ? 'win' : 'lose');
    // Cleaned up, so leaving the table during the beat between the result and
    // the coins does not play a sound for a screen that is gone.
    const coinTimer = setTimeout(() => sound.play('coins'), 350);
    return () => clearTimeout(coinTimer);
  }, [isShowdown]); // eslint-disable-line react-hooks/exhaustive-deps

  const nextHand = () => {
    /*
     * Gated on being in a room, rather than on `firebaseOnline`.
     *
     * `firebaseOnline` is a configuration check, not a connection state, so
     * this reads the same either way today; being in a room is simply the
     * thing that actually matters, and it cannot be confused for one.
     *
     * The bogus "Table over" was never this condition. It came from a
     * disconnected player being marked sittingOut, which took them out of
     * every future hand and left the table with one live player. That is
     * fixed in applyConnectionStatusToGameState; the guard below is the
     * second line of defence.
     */
    if (roomCode && !isOnlineHost) {
      // The button is hidden for guests, so reaching here means a stray tap.
      return;
    }

    /*
     * Only the local, offline game can decide a table is finished from its own
     * player list. In a room the roster is authoritative and someone being
     * briefly absent is not the same as being out.
     */
    /*
     * A rebuy still on the clock is not a finished table.
     *
     * The auto-advance timer calls in here the moment a hand ends, so without
     * this the table declared itself over and offered only "Back to menu"
     * while the rebuy window underneath was still counting down, which is a
     * straight contradiction: the player was told to leave and invited to stay
     * at the same time. The window decides; when it expires, the eviction
     * effect takes over.
     */
    if (rebuyState.phase === 'waiting') return;
    /*
     * An expired window belongs to the eviction effect, which has its own
     * message about the clock running out. Falling through would put a second
     * alert on top of that one, and iOS would queue both, so the player
     * dismisses "you ran out of time" only to be told "table over" as well.
     */
    if (localPlayerEvicted(rebuyState, human.id, tournament)) return;

    const active = state.players.filter((p) => p.chips > 0 && !p.sittingOut);
    const roomSeated = Object.keys(room?.players ?? {}).length;
    const endTable = (title: string, message: string, roomReason = message) => {
      showAlert(title, message, [
        {
          text: 'Back to menu',
          onPress: () => {
            if (roomCode && firebaseOnline && isOnlineHost) {
              endRoom(roomCode, roomReason).catch(() => {});
            }
            clearSavedGameForClosedTable();
            navigation.replace('Home');
          },
        },
      ]);
    };

    if (tournamentWinnerId) {
      const name = tournamentWinnerPlayer?.name ?? 'A player';
      endTable(
        'Tournament over',
        tournamentWinnerId === human.id
          ? 'You won the tournament! 🎉'
          : `${name} won the tournament.`,
        `${name} won the tournament.`,
      );
      return;
    }
    /*
     * No "Out of tournament, Back to menu" here any more.
     *
     * That alert had a single button, so busting was being shown the door:
     * the build 67 report was exactly this, a player knocked out and then
     * kicked off the table they had been watching. An eliminated player now
     * stays as a spectator. The engine deals a zero stack out of every hand,
     * the bar is never offered to them, the result panel says they are out,
     * and the back arrow is how they leave. The checks below still end the
     * table once fewer than two stacks are left, which is what actually
     * finishes a tournament.
     */
    if (active.length < 2 && (!roomCode || roomSeated < 2)) {
      /*
       * Who actually ran out matters. This said "Everyone else is out" to a
       * player who had just busted with chips still in front of the opponent,
       * which is the exact opposite of what had happened.
       */
      endTable(
        tournament ? 'Tournament over' : 'Table over',
        tournament
          ? 'The tournament cannot continue because fewer than two players have chips.'
          : human.chips > 0 ? 'You cleaned up! 🎉' : 'You are out of chips.',
      );
      return;
    }
    /*
     * A room with seats still filled but fewer than two stacks left.
     *
     * The check above deliberately lets a room through, because an absent
     * player is not an out player and the roster is what decides. But nobody
     * can be dealt in without chips, so falling through called startHand
     * anyway and it threw: the host got the error boundary the moment their
     * last opponent busted. Say what happened instead.
     */
    if (!canStartHand(state)) {
      endTable(
        tournament ? 'Tournament over' : 'Table over',
        tournament
          ? 'The tournament cannot continue because fewer than two players have chips.'
          : human.chips > 0
            ? 'Everyone else is out of chips.'
            : 'You are out of chips.',
      );
      return;
    }
    if (!tournament && human.chips <= 0) {
      showAlert('Out of chips', 'Rebuy for free and keep playing?', [
        { text: 'Back to menu', style: 'cancel', onPress: () => { clearSavedGameForClosedTable(); navigation.replace('Home'); } },
        { text: 'Rebuy', onPress: () => openRebuy(true) },
      ]);
      return;
    }
    startNext();
  };

  /** Folds the queued menu changes into the table's settings for the hand about to be dealt. */
  const takePendingSettings = (): GameSettings => {
    const queued = pendingRef.current;
    if (Object.keys(queued).length === 0) return settings;
    const next = normalizeSettings({ ...settings, ...queued });
    pendingRef.current = {};
    setPendingSettings({});
    setTableSettings(next);
    if (roomCode && isOnlineHost) {
      publishRoomSettings(roomCode, roomSettingsJson(next)).catch(() => {});
    }
    return next;
  };

  const startNext = () => {
    const rules = takePendingSettings();
    // No sound for an ordinary next hand; only starting the game has one.
    handFlags.current = { vpip: false, pfr: false };
    recorded.current = false;
    setEarned(0);
    setReveal('auto');
    setState((prev) => {
      /*
       * Last line of defence. This runs inside a state updater, so anything
       * thrown here tears down the tree and shows the error boundary. The
       * guards in nextHand catch the situations a table actually reaches; if
       * one is ever missed, hold the current hand rather than crash.
       */
      const dueLevel = tournamentLevelForMode({
        mode: rules.gameMode,
        startedAt: tournamentStartedAt,
        now: Date.now(),
        // The hand about to be dealt, which is the one the new blinds apply
        // to. `prev.handNumber` is the hand just finished.
        handNumber: prev.handNumber + 1,
        levelLengthHands: rules.blindLevelLengthHands,
        startSmallBlind: rules.smallBlind,
      });
      // A cash table plays the blinds it is set to, so a change from the
      // table menu lands on the next hand.
      const level = dueLevel?.level
        ?? (tournament ? null : { smallBlind: rules.smallBlind, bigBlind: bigBlindFor(rules.smallBlind), ante: 0 });
      const ready = level && blindsDue(prev.config, level)
        ? applyBlindLevel(prev, level)
        : prev;
      if (!canStartHand(ready)) return prev;
      let next: GameState;
      try {
        next = startHand(ready);
      } catch (error) {
        captureError(error, { tags: { area: 'table', operation: 'start-next-hand' } });
        return prev;
      }
      if (roomCode && firebaseOnline && isOnlineHost) {
        publishHostGameState(roomCode, next)
          .then((r) => noteSync(r.ok))
          .catch((error) => {
            noteSync(false);
            captureError(error, { tags: { area: 'firebase-room-sync', operation: 'publish-next-hand' } });
          });
      }
      return next;
    });
  };

  /**
   * What the back arrow does, which is not leaving.
   *
   * It used to call straight into `leave()`, and for a host `leave()` calls
   * `endRoom`, so pressing back destroyed the table for everybody. Coming back
   * then found a room that no longer existed, which is why a returning player
   * was shown their own turn with no buttons under it: the local state still
   * said it was their action, and there was no longer a room to send it to.
   *
   * Going to the home screen is not a statement about the game. The seat stays
   * yours, the room stays yours if you were hosting, and the saved game is
   * marked so the home screen offers it back without the staleness deadline
   * meant for a player who was dropped.
   */
  const promptBack = () => {
    sound.play('tap');
    if (tutorial) {
      // Leaving the practice table is skipping the tutorial.
      coach.skip();
      return;
    }
    if (!roomCode || !firebaseOnline) {
      // Nothing to hold open: a bots game is saved either way, so going back
      // needs no decision.
      navigation.replace('Home');
      return;
    }
    // A playing table with two others at it carries on under a new host;
    // anything smaller closes, as it always did. Mirrors leaveRoom.
    const handsOver = isOnlineHost && room?.status === 'playing'
      && Object.keys(room.players ?? {}).filter((id) => id !== authRoomId).length >= 2;
    showAlert(
      'Going back',
      handsOver
        ? 'Keep the table open and come back to it, or leave and let another player take over as host.'
        : isOnlineHost
          ? 'Keep the table open and come back to it, or close it for everyone.'
          : 'Keep your seat and come back to it, or give it up.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Keep my seat', onPress: () => stepAway() },
        {
          text: handsOver ? 'Hand over the table' : isOnlineHost ? 'Close the table' : 'Give up my seat',
          style: 'destructive',
          onPress: () => leaveForGood(),
        },
      ],
    );
  };

  /** Go to the home screen with the table still standing behind you. */
  const stepAway = () => {
    steppedAwaySave.current = true;
    skipNextTableSave.current = false;
    cancelPendingSave();
    const s = snapshot.current;
    saveGame({
      stateJson: JSON.stringify(s.state),
      settings: s.settings,
      seed: s.seed,
      roomCode: s.roomCode,
      handNumber: s.state.handNumber,
      savedAt: Date.now(),
      turnStartedAt: s.turnStartedAt,
      ...(s.tournamentStartedAt !== null ? { tournamentStartedAt: s.tournamentStartedAt } : {}),
      steppedAway: true,
    });
    navigation.replace('Home');
  };

  /**
   * Actually give the seat up. For a host, leaveRoom decides: a playing table
   * with two others at it is handed over, anything smaller is closed.
   */
  const leaveForGood = () => {
    const leavePromise = roomCode
      ? leaveRoom(roomCode, human.id).then(() => ({ ok: true }))
      : Promise.resolve({ ok: true });
    leavePromise
      .catch((error) => {
        captureError(error, { tags: { area: 'firebase-room-sync', operation: 'leave-online-table' } });
      })
      .finally(() => {
        /*
         * The seat is gone, so the saved game pointing at it is a shortcut on
         * the home screen to a table this player is no longer at. Offline
         * games are deliberately kept, because resuming one is the whole
         * point of saving it.
         */
        clearSavedGameForClosedTable();
        navigation.replace('Home');
      });
  };

  const opponents = felt.players.filter((p) => p.id !== human.id);
  const dealerId = state.players[state.dealerIndex]?.id;
  /*
   * The community cards carry the hand, so they get the space.
   *
   * This is a ceiling rather than a size: the board is clamped against the
   * width of the cloth and the height of the lane further down, and on every
   * phone tried so far one of those two is what actually decides. It is set
   * above both deliberately, so that raising the ceiling is never the thing
   * standing between the board and the felt it has room for.
   */
  // Raised 10% (from 68/76) on request. The empty slots are drawn at the
  // same size, so they grow with it. Where the oval's width or the lane is
  // what binds, fitBoardCard still caps the board, so it never reaches the rail.
  const cardSize = width < 380 ? 75 : 84;

  /*
   * The cloth this table is played on.
   *
   * Read from the game's settings rather than from the player, so an online
   * room looks the same to everyone sitting at it: the host's settings travel
   * with the room, and a felt is a property of the table. Falls back to the
   * classic green for anything unowned or unrecognised.
   */
  /*
   * A guest dresses the table from the host's live room settings, not from
   * what this phone was handed on joining, so a felt, deck or chip set the
   * host changes mid-game reaches everyone at the next deal like the rules do.
   */
  const lookJson = roomCode && !isOnlineHost ? room?.settingsJson ?? null : null;
  const look = useMemo((): Pick<GameSettings, 'feltStyle' | 'cardBack' | 'chipStyle'> => {
    if (lookJson) {
      try {
        const host = normalizeSettings(JSON.parse(lookJson) as Partial<GameSettings>);
        return { feltStyle: host.feltStyle, cardBack: host.cardBack, chipStyle: host.chipStyle };
      } catch { /* fall through to this table's own settings */ }
    }
    return { feltStyle: settings.feltStyle, cardBack: settings.cardBack, chipStyle: settings.chipStyle };
  }, [lookJson, settings.feltStyle, settings.cardBack, settings.chipStyle]);
  // The chips follow the host too, like the felt and the card back.
  const tableChips = resolveChips({
    setting: look.chipStyle,
    equippedId: cosmetics.equippedByCategory.chips,
    owned: cosmetics.ownedCosmeticIds,
    published: !!roomCode,
  });
  const feltPalette = resolveFelt({
    setting: look.feltStyle,
    equippedId: cosmetics.equippedByCategory.tables,
    owned: cosmetics.ownedCosmeticIds,
    // An online room carries the host's pinned choice. See pickStyle.
    published: !!roomCode,
  });
  /*
   * Same rule for the deck. The store sold five card backs that changed
   * nothing, because the setting only ever held one of the five built-in
   * names and no purchase could reach it.
   */
  const cardBack = resolveCardBack({
    setting: look.cardBack,
    equippedId: cosmetics.equippedByCategory.cardBacks,
    owned: cosmetics.ownedCosmeticIds,
    // An online room carries the host's pinned choice. See pickStyle.
    published: !!roomCode,
  });
  /*
   * No clock. Levels count hands (see tournamentTableStatus), so a one second
   * tick here redrew the entire table every second of every tournament and
   * changed nothing on it.
   */
  /*
   * The ladder a guest reads is the host's, republished whenever the host
   * changes a rule, rather than whatever this phone joined with.
   */
  const hostRulesJson = roomCode && !isOnlineHost ? room?.settingsJson ?? null : null;
  const ladderRules = useMemo(() => {
    if (!hostRulesJson) return settings;
    try {
      return normalizeSettings(JSON.parse(hostRulesJson) as Partial<GameSettings>);
    } catch {
      return settings;
    }
  }, [hostRulesJson, settings]);
  const tournamentStatus = useMemo(
    () => tournamentTableStatus({
      mode: settings.gameMode,
      startedAt: tournamentStartedAt,
      now: Date.now(),
      currentBlinds: state.config,
      // The hand about to be played, which is what the ladder counts.
      handNumber: state.handNumber + 1,
      levelLengthHands: ladderRules.blindLevelLengthHands,
      startSmallBlind: ladderRules.smallBlind,
    }),
    [settings.gameMode, ladderRules.blindLevelLengthHands, ladderRules.smallBlind, tournamentStartedAt,
      state.config, state.handNumber],
  );
  const tournamentStatusText = tournamentStatus ? formatTournamentStatus(tournamentStatus) : null;

  /*
   * Say it out loud when the blinds go up.
   *
   * The level sits in a small pill in the header, which is exactly where
   * nobody is looking during a hand, so a level change was something you
   * discovered by being surprised at the size of your next blind. It is
   * announced across the board for a few seconds instead, in the one place
   * every player at the table is already watching.
   */
  const [blindsUpAt, setBlindsUpAt] = useState<number | null>(null);
  const announcedLevel = useRef<number | null>(null);
  useEffect(() => {
    const level = tournamentStatus?.levelNumber ?? null;
    if (level === null) {
      announcedLevel.current = null;
      return;
    }
    // The first reading is where the table already was, not a climb.
    if (announcedLevel.current === null) {
      announcedLevel.current = level;
      return;
    }
    if (level <= announcedLevel.current) return;
    announcedLevel.current = level;
    setBlindsUpAt(Date.now());
  }, [tournamentStatus?.levelNumber]);

  useEffect(() => {
    if (blindsUpAt === null) return undefined;
    const timer = setTimeout(() => setBlindsUpAt(null), BLINDS_UP_BANNER_MS);
    return () => clearTimeout(timer);
  }, [blindsUpAt]);
  const tournamentWinnerId = tournament ? tournamentWinner(state.players) : null;
  const tournamentWinnerPlayer = tournamentWinnerId
    ? state.players.find((p) => p.id === tournamentWinnerId)
    : null;
  const humanEliminated = tournament && isEliminated(human, true) && (isShowdown || (!handOver && human.holeCards.length === 0));
  const resultTitle: string | null = tournamentWinnerId
    ? tournamentWinnerId === human.id ? '🎉 Tournament champion!' : 'Tournament over'
    : humanEliminated ? 'Out of tournament'
      : humanWon ? '🎉 You win!'
        : remainingAtEnd === 1 && !human.folded ? 'You take it!' : null;
  // Rebuy is a bust-out recovery, not a top-up: it is offered only once chips
  // are actually gone. A player still holding a short stack (under 5 big blinds)
  // used to get the same button, which let them refill without busting. Topping
  // up a live short stack stays on the separate `canTopUp` path; this one is
  // zero only.
  const bustedOut = !tournament && human.chips <= 0;

  /*
   * Waiting on a rebuy, with a clock on it.
   *
   * A hand needs two players holding chips. When somebody busts the table used
   * to simply stop, saying only that it was waiting, with no sign of what for
   * or for how long, which was forever. Now the wait is named and bounded, and
   * whoever does not take the rebuy is shown out rather than left holding a
   * seat nobody can play against.
   *
   * `openedAt` is set when a hand first fails to start, not when a stack hits
   * zero, so busting on the final hand does not start a clock nobody is
   * watching.
   */
  const [rebuyOpenedAt, setRebuyOpenedAt] = useState<number | null>(null);
  const [rebuyTick, setRebuyTick] = useState(0);
  /*
   * Only once the result is on the felt. The engine settles the pot the moment
   * the last bet goes in, so keying this off `handOver` put "Rebuy to keep
   * playing" up while the run-out was still being dealt and told the player
   * they had lost before the river landed.
   */
  // A run-out's hands were tabled before the board, so its walk is skipped
  // above and there is nothing to wait for.
  const resultShown = isShowdown && (!contestedShowdown || handsTabled || revealComplete(revealOrder, revealProgress));
  /*
   * Bots never buy back in, so a bots game that only a bot busted out of is
   * over, not waiting: it used to sit on "Waiting for Ravi to rebuy" for the
   * whole window. The wait is only for a person, which offline means you.
   */
  const onlyBotsBusted = !roomCode && human.chips > 0;
  const tableBlocked = !tournament && resultShown && !canDealHand(state.players) && !onlyBotsBusted;
  const tableCleared = onlyBotsBusted && !tournament && handOver && !canDealHand(state.players);

  useEffect(() => {
    if (!tableBlocked) {
      if (rebuyOpenedAt !== null) setRebuyOpenedAt(null);
      return undefined;
    }
    if (rebuyOpenedAt === null) {
      setRebuyOpenedAt(Date.now());
      return undefined;
    }
    // One second is the resolution the countdown is displayed at, so polling
    // faster only burns renders.
    const timer = setInterval(() => setRebuyTick((t) => t + 1), 1000);
    return () => clearInterval(timer);
  }, [tableBlocked, rebuyOpenedAt]);

  const rebuyState = useMemo(
    // An all-in player holds nothing behind but is not busted, so there is no
    // window to show until the table actually cannot deal.
    () => (tableBlocked
      ? rebuyPhase({ players: state.players, openedAt: rebuyOpenedAt, now: Date.now(), tournament })
      : { phase: 'none' as const }),
    // rebuyTick is the clock: it exists only to re-evaluate this on the second.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.players, rebuyOpenedAt, rebuyTick, tournament, tableBlocked],
  );
  const rebuyMessage = rebuyNotice(rebuyState, human.id);
  /*
   * Whether the line under the turn timer is naming the player everyone is
   * waiting on, which is the line that gets the larger type. Mirrors the
   * branches of that line's text so a rebuy notice or run-out status keeps its
   * own style.
   */
  const waitingOnPlayer = !!current && !humanEliminated && !actionSending && !(isHumanTurn && !boardOnFelt)
    && !rebuyMessage && !runoutStatus;
  /*
   * Open rebuy requests and the votes on them, mirrored for every online seat.
   *
   * Voters need the live set to be asked (and to stop being asked once a
   * request is settled), the requester needs it to show they are waiting on
   * the table, and the host settles from it.
   */
  const [pendingRebuys, setPendingRebuys] = useState<RoomRebuyRequest[]>([]);
  const [rebuyVoteBook, setRebuyVoteBook] = useState<RebuyVoteBook>({});
  useEffect(() => {
    // Nothing to mirror offline; the room code is fixed for this screen, so
    // the empty initial state is already right.
    if (!roomCode || !firebaseOnline) return undefined;
    const offRequests = subscribePendingRebuys(roomCode, setPendingRebuys);
    const offVotes = subscribeRebuyVotes(roomCode, setRebuyVoteBook);
    return () => { offRequests(); offVotes(); };
  }, [roomCode, firebaseOnline]);

  const mustRebuy = rebuyState.phase === 'waiting' && rebuyState.players.some((p) => p.id === human.id);
  // Asked the table and still busted: the button waits rather than inviting a
  // second request. A denial clears the request, which brings the button back.
  const myRebuyPending = human.chips <= 0 && pendingRebuys.some((r) => r.playerId === human.id);
  const pickerBounds: RebuyBounds = rebuyBounds({
    players: state.players,
    requesterId: human.id,
    bigBlind: state.config.bigBlind,
    startingStack: settings.startingStack,
  });
  /*
   * Another player's bust put to this seat. Bots and players sitting out are
   * not asked (they are not counted either, see tallyRebuy). `answeredRebuy`
   * hides the banner the moment this seat answers, before the vote round-trips.
   */
  const [answeredRebuy, setAnsweredRebuy] = useState<string | null>(null);
  const rebuyAsk = roomCode && firebaseOnline && !human.sittingOut
    ? rebuyToApprove(pendingRebuys, rebuyVoteBook, state.players, human.id)
    : null;
  const rebuyAskKey = rebuyAsk ? `${rebuyAsk.playerId}:${rebuyAsk.ts}` : null;
  const rebuyAskPlayer = rebuyAsk ? state.players.find((p) => p.id === rebuyAsk.playerId) : undefined;
  const rebuyAskAmount = rebuyAsk
    ? rebuyGrant({
      players: state.players,
      playerId: rebuyAsk.playerId,
      startingStack: state.config.startingStack,
      requestedAmount: rebuyAsk.amount,
      bigBlind: state.config.bigBlind,
    })
    : 0;
  const answerRebuy = (approve: boolean) => {
    if (!roomCode || !rebuyAsk || !rebuyAskKey) return;
    sound.play('tap');
    setAnsweredRebuy(rebuyAskKey);
    castRebuyVote(roomCode, rebuyAsk.playerId, approve)
      .then((result) => {
        if (result.ok) return;
        setAnsweredRebuy(null);
        showAlert('Vote not sent', result.reason ?? 'Check your connection and try again.');
      })
      .catch((error) => {
        setAnsweredRebuy(null);
        captureError(error, { tags: { area: 'firebase-room-sync', operation: 'cast-rebuy-vote' } });
      });
  };

  /*
   * When this device asked for the next hand, per hand number.
   *
   * Kept locally as well as written to `handReady`, because the write can be
   * refused or queued offline, and build 46 showed what happens when the
   * screen only believes the database: the tap appeared to do nothing, the
   * button stayed "Next Hand", and the host never dealt. The host's deadline
   * runs off this, so it holds even when no flag ever arrives.
   */
  const [askedForHand, setAskedForHand] = useState<{ hand: number; at: number } | null>(null);
  const askedAt = askedForHand?.hand === state.handNumber ? askedForHand.at : null;
  /*
   * The readiness clock. Only ticks while a finished hand is on screen in a
   * room, because the grace window for an absent player and the host's
   * consent deadline both need time to pass between renders to ever expire.
   *
   * The time is state, set by the interval, rather than `Date.now()` read in
   * render, so a render stays a function of its inputs. The disconnection
   * times are carried in the same tick: build 46 passed none, so every
   * evaluation restarted the grace window and a player who had really gone
   * was waited on forever.
   */
  const [consentNow, setConsentNow] = useState(() => Date.now());
  const [disconnectedSince, setDisconnectedSince] = useState<Record<string, number>>({});
  const consentClockOn = !!roomCode && firebaseOnline && isShowdown;
  const rosterPlayers = room?.players;
  const rosterPublicPlayers = room?.publicState?.players;
  /*
   * What the clock's answer looked like at the last tick it was allowed to
   * redraw. Ticking redrew the whole table every second of every online
   * showdown, right through the reveal and the chip sweep, even when the
   * second that passed changed nothing anybody could see. The tick now
   * re-asks the same questions and only moves the clock when an answer moved.
   * Read through a ref so roster updates do not restart the interval.
   */
  const consentInputs = useRef<() => string>(() => '');
  const rosterRef = useRef({ players: rosterPlayers, publicPlayers: rosterPublicPlayers });
  rosterRef.current = { players: rosterPlayers, publicPlayers: rosterPublicPlayers };
  useEffect(() => {
    if (!consentClockOn) return undefined;
    let lastSeen = '';
    const timer = setInterval(() => {
      const now = Date.now();
      const seen = consentInputs.current();
      if (seen !== lastSeen) {
        lastSeen = seen;
        setConsentNow(now);
      }
      setDisconnectedSince((prev) => {
        // Only the connection times are read off this, so the hand number
        // and ready flags it would otherwise weigh are irrelevant here.
        const next = evaluateNextHandReadiness({
          handNumber: 0,
          players: rosterRef.current.players ?? {},
          publicPlayers: rosterRef.current.publicPlayers,
          disconnectedSince: prev,
          now,
        }).disconnectedSince;
        return sameDisconnectedSince(prev, next) ? prev : next;
      });
    }, 1000);
    return () => clearInterval(timer);
    // The roster is read when the tick fires, not when the clock starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [consentClockOn]);
  /*
   * The next hand needs everybody, not just the host.
   *
   * The host deals, so the host used to decide alone when a hand ended, and
   * every guest got a dead button reading "Waiting for host". That is the
   * wrong way round: the person whose cards are about to be taken away is the
   * one with a reason to want another moment with them. Now everyone asks,
   * and the host deals once nobody is still looking.
   *
   * It only binds when there is somebody to wait for. A table of bots, or one
   * whose other humans have gone, deals on the host's word as before, because
   * otherwise a guest losing signal would stop the game for good.
   */
  const nextHandReadiness = useMemo(
    () =>
      evaluateNextHandReadiness({
        handNumber: state.handNumber,
        players: rosterPlayers ?? {},
        ready: handReady,
        publicPlayers: rosterPublicPlayers,
        disconnectedSince,
        now: consentNow,
      }),
    [state.handNumber, rosterPlayers, rosterPublicPlayers, handReady, disconnectedSince, consentNow],
  );
  const consentRequired =
    !!roomCode && firebaseOnline && nextHandReadiness.activePlayerIds.length >= 2;
  const iAmReady =
    consentRequired &&
    (askedAt !== null || (!!authRoomId && nextHandReadiness.readyPlayerIds.includes(authRoomId)));
  const nextHandDeal = decideNextHandDeal({
    readiness: nextHandReadiness,
    hostId: room?.hostId,
    hostAskedAt: isOnlineHost ? askedAt : null,
    rebuyWaiting: rebuyState.phase === 'waiting',
    revealHeldMs: revealHoldLeftMs(revealHold, state.handNumber, consentNow),
    now: consentNow,
  });
  consentInputs.current = () => {
    const now = Date.now();
    const readiness = evaluateNextHandReadiness({
      handNumber: state.handNumber,
      players: rosterPlayers ?? {},
      ready: handReady,
      publicPlayers: rosterPublicPlayers,
      disconnectedSince,
      now,
    });
    const deal = decideNextHandDeal({
      readiness,
      hostId: room?.hostId,
      hostAskedAt: isOnlineHost ? askedAt : null,
      rebuyWaiting: rebuyState.phase === 'waiting',
      revealHeldMs: revealHoldLeftMs(revealHold, state.handNumber, now),
      now,
    });
    return JSON.stringify([readiness, deal]);
  };
  const waitingOnOthers = authRoomId
    ? nextHandReadiness.waitingPlayers.filter((p) => p.id !== authRoomId)
    : nextHandReadiness.waitingPlayers;
  // The host reads its own deadline; a guest has no clock to show, because
  // only the host's device decides when the wait is over.
  const nextHandWaitText = isOnlineHost
    ? nextHandWaitLabel({ waitingOn: nextHandDeal.waitingOn, secondsLeft: nextHandDeal.secondsLeft })
    : nextHandWaitLabel({ waitingOn: waitingOnOthers });

  /*
   * Only the host deals, and only once per hand.
   *
   * Guarded by hand number rather than by a boolean, because the readiness
   * flags are cleared by the publish that starts the next hand, so there is a
   * window in which they still say everybody is ready for the hand that just
   * finished. The latch is only taken when `decideNextHandDeal` says deal,
   * which it never does over an open rebuy window: taking it while nextHand
   * was bound to bail left the table stuck once the window closed.
   */
  const dealtAfterHand = useRef(-1);
  useEffect(() => {
    if (!isOnlineHost || !consentRequired || !isShowdown) return;
    if (!nextHandDeal.deal) return;
    if (dealtAfterHand.current === state.handNumber) return;
    dealtAfterHand.current = state.handNumber;
    nextHand();
    // nextHand closes over the current hand and is recreated every render, so
    // depending on it would re-fire this on every frame.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnlineHost, consentRequired, isShowdown, nextHandDeal.deal, state.handNumber]);

  /**
   * Ask for the next hand: mine alone offline, everybody's at a live table.
   *
   * A plain function on purpose, not a useCallback. It was memoised on the
   * hand number, which pinned the `nextHand` from the first render of the
   * hand, before anybody had busted. Every check in there, the tournament
   * winner, an eliminated player, the rebuy window, was then read from that
   * stale render: a player who busted was silently dealt into the next hand
   * with a zero stack and offered Skip to the end, and only shown the door a
   * hand later, which is the build 67 report. Nothing takes this as a
   * dependency, and TurnTimer reads its onExpire through a ref, so the
   * memoisation bought nothing. Do not wrap it again without a ref to the
   * current nextHand.
   */
  const askForNextHand = () => {
    if (!consentRequired || !roomCode) {
      nextHand();
      return;
    }
    setAskedForHand((prev) => (prev?.hand === state.handNumber ? prev : { hand: state.handNumber, at: Date.now() }));
    void markHandReady(roomCode, state.handNumber).then((result) => {
      if (!result.ok) noteSync(false);
    });
  };

  /*
   * The host settles each open request, re-tallying as votes arrive.
   *
   * A request from a busted player is put to the table: it waits until one
   * person at the table approves (or everyone says no), and only then are chips
   * granted, clamped on this device to the table's ceiling. A request from a
   * player who still has chips is a cash-game top-up and is not voted on. Bust
   * versus top-up is read from the requester's stack, not from whether the
   * rebuy clock is running: at a table that can still deal (three or more
   * players, one busts) the clock never starts, and keying off it used to wave
   * a bust through as a full-stack top-up with no vote and no sizing.
   *
   * `handledRebuys` remembers the request timestamp each player was settled
   * at, because the request node is only cleared after the result publishes
   * and every snapshot in between would otherwise settle it again.
   */
  const handledRebuys = useRef<Map<string, number>>(new Map());
  useEffect(() => {
    if (!roomCode || !firebaseOnline || !isOnlineHost) return;
    const currentState = getCachedHostGame(roomCode) ?? stateRef.current;
    if (!currentState) return;

    for (const request of pendingRebuys) {
      if (handledRebuys.current.get(request.playerId) === request.ts) continue;
      const requester = currentState.players.find((p) => p.id === request.playerId);
      const busted = !!requester && requester.chips <= 0 && !tournament;
      // Only a sized request goes to a vote. An older build sends no amount and
      // cannot show anyone the approval banner, so waiting on a vote for it
      // could hold the player out indefinitely; it is settled the way it always
      // was, at the starting stack.
      const needsVote = busted && request.amount !== undefined;

      const settle = () => {
        handledRebuys.current.set(request.playerId, request.ts);
        clearRebuyRequest(roomCode, request.playerId).catch((error: unknown) => {
          captureError(error, { tags: { area: 'firebase-room-sync', operation: 'clear-rebuy-request' } });
        });
        if (busted) {
          clearRebuyVotes(roomCode, request.playerId).catch((error: unknown) => {
            captureError(error, { tags: { area: 'firebase-room-sync', operation: 'clear-rebuy-votes' } });
          });
        }
      };

      if (needsVote) {
        const outcome = tallyRebuy(currentState.players, request.playerId, rebuyVoteBook);
        if (outcome === 'pending') continue;
        if (outcome === 'denied') { settle(); continue; }
      }

      const decision = applyRebuyRequest({
        players: currentState.players,
        playerId: request.playerId,
        startingStack: currentState.config.startingStack,
        requestedAmount: request.amount,
        bigBlind: currentState.config.bigBlind,
        windowOpen: currentState.street === 'showdown' && !canDealHand(currentState.players),
        openedAt: rebuyOpenedAt,
        now: Date.now(),
        tournament,
      });

      if (decision.status === 'rejected' && decision.reason === 'not-in-rebuy-window' && !tournament) {
        // No rebuy clock running: either a cash-game top-up, or an approved
        // bust at a table that can still deal. Applied once the hand is over
        // (see the pending top-up effect), a bust at its clamped grant.
        const target = busted
          ? rebuyGrant({
            players: currentState.players,
            playerId: request.playerId,
            startingStack: currentState.config.startingStack,
            requestedAmount: request.amount,
            bigBlind: currentState.config.bigBlind,
          })
          : undefined;
        pendingTopUps.current.set(request.playerId, target);
        setTopUpTick((t) => t + 1);
        settle();
        continue;
      }

      if (decision.status === 'applied') {
        handledRebuys.current.set(request.playerId, request.ts);
        const next = { ...currentState, players: decision.players };
        stateRef.current = next;
        setState(next);
        publishHostGameState(roomCode, next)
          .then((r) => {
            noteSync(r.ok);
            if (r.ok) settle();
            else handledRebuys.current.delete(request.playerId);
          })
          .catch((error) => {
            noteSync(false);
            handledRebuys.current.delete(request.playerId);
            captureError(error, { tags: { area: 'firebase-room-sync', operation: 'publish-after-rebuy' } });
          });
        // One grant per pass: the next request is settled against the state
        // this one produced, on the re-render it causes.
        return;
      }

      if (decision.status === 'rejected') {
        captureError(new Error(`rebuy-request-${decision.reason}`), {
          tags: { area: 'firebase-room-sync', operation: 'reject-rebuy-request' },
        });
      }
      settle();
    }
  }, [pendingRebuys, rebuyVoteBook, firebaseOnline, isOnlineHost, noteSync, rebuyOpenedAt, roomCode, tournament, state]);

  /*
   * The window closed.
   *
   * Two different things happen, and confusing them would throw somebody out
   * of a table they were still playing at: being evicted yourself is a
   * navigation, and somebody else being evicted is a seat opening up. Only the
   * host can act on the room, for the same reason it deals.
   */
  const evictionHandled = useRef<number | null>(null);
  useEffect(() => {
    if (rebuyState.phase !== 'expired') {
      evictionHandled.current = null;
      return;
    }
    if (evictionHandled.current === state.handNumber) return;
    evictionHandled.current = state.handNumber;

    if (localPlayerEvicted(rebuyState, human.id, tournament)) {
      sound.play('lose');
      showAlert(
        'Out of chips',
        'You ran out of time to rebuy, so your seat has been freed up. Thanks for playing!',
        [{ text: 'Back to menu', onPress: () => { clearSavedGameForClosedTable(); navigation.replace('Home'); } }],
      );
      return;
    }

    if (roomCode && firebaseOnline && isOnlineHost) {
      for (const p of playersToEvict(state.players, tournament)) {
        removePlayerFromRoom(roomCode, p.id).catch((error: unknown) => {
          captureError(error, { tags: { area: 'firebase-room-sync', operation: 'evict-no-rebuy' } });
        });
      }
    }
    /*
     * Offline, a bot that cannot pay is simply dropped from the table rather
     * than navigated anywhere, and the hand can then be dealt.
     */
    if (!roomCode) {
      setState((prev) => ({
        ...prev,
        players: prev.players.filter((p) => p.chips > 0 || p.id === human.id),
      }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rebuyState, human.id, roomCode, isOnlineHost, state.handNumber]);

  const visiblePlayer = useCallback(
    (player: GameState['players'][number]) =>
      isBlocked(player.id) ? { ...player, name: 'Blocked player' } : player,
    [isBlocked],
  );
  const visibleEmote = useCallback((playerId: string): Emote | null =>
    isBlocked(playerId) ? null : emotes[playerId] ?? null, [emotes, isBlocked]);

  const reportTablePlayer = async (player: GameState['players'][number]) => {
    const result = await reportUser(player.id, player.name, 'table', roomCode);
    showAlert(
      result.ok ? 'Report sent' : 'Could not report',
      // Says what reporting actually did. It also cuts the line between you,
      // so they can no longer notify you, and someone should not have to
      // guess at that.
      result.reason || `Thanks. ${player.name} can no longer send you notifications.`,
    );
  };

  const confirmBlockTablePlayer = (player: GameState['players'][number]) => {
    showAlert('Block player?', `${player.name} will not be able to send you friend requests, and you will leave this table.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Block',
        style: 'destructive',
        onPress: async () => {
          const result = await blockUser(player.id, player.name);
          if (!result.ok) {
            showAlert('Could not block', result.reason || 'Try again in a moment.');
            return;
          }
          // Blocking someone and then being left sitting at their table is not
          // a block in any sense the player would recognise, so leaving is
          // part of the action rather than a suggestion afterwards.
          if (roomCode && firebaseOnline) {
            // A host leaving hands the table over or closes it; see leaveRoom.
            const away = leaveRoom(roomCode, human.id).then(() => ({ ok: true }));
            away
              .catch((error) => {
                captureError(error, { tags: { area: 'firebase-room-sync', operation: 'leave-after-block' } });
              })
              .finally(() => navigation.replace('Home'));
          } else {
            navigation.replace('Home');
          }
        },
      },
    ]);
  };

  const openPlayerSafety = (player: GameState['players'][number]) => {
    const actions = playerTapActions({
      self: player.id === human.id,
      bot: !!player.isBot,
      showLiveStats: settings.showLiveStats,
    });
    if (actions.length === 0) return;
    const openStats = () => { setStatsFocus(player.id); setStatsOpen(true); };
    // Nothing to choose between, so do not make them choose.
    if (actions.length === 1 && actions[0] === 'stats') { openStats(); return; }
    showAlert(isBlocked(player.id) ? 'Blocked player' : player.name, undefined, [
      ...(actions.includes('stats') ? [{ text: 'View stats', onPress: openStats }] : []),
      ...(actions.includes('report')
        ? [{ text: 'Report offensive content', onPress: () => reportTablePlayer(player) }]
        : []),
      ...(actions.includes('block')
        ? [{
            text: 'Block and leave table',
            style: 'destructive' as const,
            onPress: () => confirmBlockTablePlayer(player),
          }]
        : []),
      { text: 'Cancel', style: 'cancel' as const },
    ]);
  };

  // A subtle in-game reaction for each Pal (uses the expressions they support).
  const reactionFor = (pid: string): 'happy' | 'sad' | 'think' | undefined => {
    if (isShowdown) {
      if (felt.winners.some((w) => w.playerId === pid && w.amount > 0)) return 'happy';
      const pl = felt.players.find((p) => p.id === pid);
      if (pl?.folded) return 'sad';
      return undefined;
    }
    return current?.id === pid ? 'think' : undefined;
  };

  /*
   * Opponents sit above the board, spread across the top rail and curving
   * with it, with a second arc nesting inside the first once there are more
   * of them than one arc holds. The placement, and the proof that no two pods
   * can touch at any seat count on any screen, is in `src/game/seatRing.ts`.
   */
  /**
   * Avatar size scales with how crowded the table is: heads-up there is plenty
   * of felt, so faces can be large and readable; at a full ring they must shrink
   * or the pods overlap along the seat arc.
   */
  const avatarSize = Math.round(Math.max(44, Math.min(72, 80 - opponents.length * 5)));
  /*
   * The pod is as narrow as the avatar inside it allows.
   *
   * Every point of pod width is a point the arc cannot use, and the arc's
   * capacity is what decides whether the usual table needs a second row of
   * seats at all. At `avatarSize + 20` five opponents, which is the default,
   * fit across one arc on every phone from an iPhone 13 mini up, and the
   * board keeps the whole felt. At the old width they did not, and it cost
   * the five community cards a third of their size. The avatar is unchanged,
   * so faces are no smaller, the pod simply stops reserving margin it was not
   * using.
   */
  /*
   * Every opponent sits on the one arc along the rim, at every table size.
   *
   * A full table used to fold into a second arc nested under the first, which
   * read as two rows of players stacked on the felt and took the board down to
   * about two thirds of its heads-up size. The pods narrow to share the rail
   * instead, and the avatar shrinks to fit inside its pod, so the board keeps
   * the same lane however many people are seated.
   */
  const preferredSeatW = Math.max(62, avatarSize + 20);
  const SEAT_W = podWidthForOneArc(opponents.length, area.w, preferredSeatW);
  const crowdedRail = SEAT_W < preferredSeatW;
  /*
   * On a crowded rail the faces touch: the ring may use the gap between pods,
   * so the faces are as big as the rail allows rather than floating apart
   * inside their pods.
   */
  const seatAvatar = crowdedRail ? Math.min(avatarSize, SEAT_W + SEAT_GAP - 10) : avatarSize;
  /*
   * The middle of the arc rises out over the empty band above the felt at
   * every table size, so two players and eight sit on the same curve and the
   * table looks the same shape whoever is seated.
   */
  const seatLift = SEAT_LIFT;
  const seatRingInput = {
    count: opponents.length,
    width: area.w,
    height: stageH,
    podWidth: SEAT_W,
    podHeight: podH,
    lift: seatLift,
    maxBottom: Math.round(stageH * SEAT_MAX_BOTTOM),
  };
  const seatPos = (idx: number, n: number) =>
    seatRingSlot({ ...seatRingInput, index: idx, count: n });

  /**
   * The community-card lane: the band of felt between the seats and the
   * hero's pod. Pod heights are tracked as high-water marks (see `setPodH`)
   * so the lane never jumps when a bet chip or "Folded" tag comes and goes,
   * the table has to stay put between "your turn" and "hand over".
   *
   * Measured from the lowest pod, which is every pod now. Seats briefly sat
   * beside the board instead of above it, and that needed the lane to know
   * which seats were in its way horizontally. It also left the board about
   * half the cloth, which is why it is gone.
   */
  const measuredLaneTop = (opponents.length ? seatRingBottom(seatRingInput) : 0) + 6;
  const measuredLaneBottom = heroPodH + 6;

  /*
   * The lane is latched the first time both pods have really been measured,
   * and never recomputed after that.
   *
   * High-water marks were supposed to be enough, and they are not. The hero's
   * pod starts from a guess of 96 and drops to its real height the frame
   * after it is laid out, which is a shrink the maxima deliberately allow
   * because the guess was wrong. Everything about the board is derived from
   * this lane, so that one step resized the five cards and moved them down
   * the felt, and the placeholders sat in a different place in a hand than
   * between hands.
   *
   * Latching is the only thing that actually delivers what is wanted here,
   * which is that the board does not move. A pod is designed not to change
   * height mid hand anyway, the bet row is reserved whether or not there is a
   * bet, so there is nothing legitimate left to track after the first
   * measurement.
   */
  const [lockedLane, setLockedLane] = useState<{ top: number; bottom: number } | null>(null);
  useEffect(() => {
    if (lockedLane || heroH === null || area.h <= 0) return;
    setLockedLane({ top: measuredLaneTop, bottom: measuredLaneBottom });
  }, [lockedLane, heroH, area.h, measuredLaneTop, measuredLaneBottom]);

  const laneTop = lockedLane ? lockedLane.top : measuredLaneTop;
  const laneBottom = lockedLane ? lockedLane.bottom : measuredLaneBottom;

  /*
   * How much cloth there actually is.
   *
   * The board used to take a flat 82% of the table area, which was a guess
   * made against one phone and then left alone: it put the five cards well
   * inside the rail with a band of empty felt either side, and shrank them to
   * pay for space nothing was using.
   *
   * The felt's geometry is knowable, so it is derived instead. It is an oval,
   * which means width is a function of height: a row under the board has less
   * of it than a row on the waist, and sizing both against the waist is how
   * the winning hands ended up drawn over the rail.
   */
  const clothOval = {
    width: Math.max(0, area.w - 2 * (FELT_INSET + FELT_RAIL)),
    height: Math.max(0, stageH - 2 * (FELT_INSET + FELT_RAIL)),
    centreY: stageH / 2,
  };
  const cloth = (y: number) => feltWidthAt(y, clothOval);

  // --- Dealing the hole cards -------------------------------------------------
  // Cards are thrown one at a time from the middle of the table, going around
  // from the dealer's left (just like a real deal), two rounds.
  const DEAL_STEP = 80;
  const dealOrder = useMemo(() => {
    const n = state.players.length;
    const m: Record<string, number> = {};
    state.players.forEach((p, j) => { m[p.id] = (j - state.dealerIndex - 1 + n) % n; });
    return m;
  }, [state.players, state.dealerIndex]);
  const dealDelay = (playerId: string, cardIndex: number) =>
    ((cardIndex * state.players.length) + (dealOrder[playerId] ?? 0)) * DEAL_STEP;
  /** Middle of the felt, where the dealer pitches cards from. */
  const tableH = stageH;
  const dealOrigin = { x: area.w / 2, y: stageH * 0.45 };
  // The hand a resumed game comes back to is already in progress, so it should
  // simply be there rather than being pitched across the felt again. Every hand
  // dealt *after* that is a real deal and gets the real animation, gating on
  // `resuming` alone killed the deal for the rest of the session, which is a
  // long time to go without one.
  const restoredHand = useRef(restoredDealHandNumber(resuming, state.handNumber));
  const dealAnimate = shouldAnimateDeal(animsOff, state.handNumber, restoredHand.current);

  // --- Showdown lay-out -------------------------------------------------------
  /*
   * The board is always five cards wide.
   *
   * It used to grow to seven at showdown so the winner's hole cards had
   * somewhere to land, which made every card on the table smaller to show two
   * more: at seven across a phone the pips stop being countable. The winning
   * hand now gets a row of its own underneath instead, so the board is never
   * charged for it. `boardBox` is measured rather than derived so the flight
   * targets are exact instead of arithmetic guesses about margins and borders.
   */
  const layingOut = !!showdownHand;
  const BOARD_CELLS = 5;
  /*
   * What a board cell costs on top of the card itself, both sides added up:
   * the 2pt gold win ring, and nothing else.
   *
   * This was 10, which bought a 1pt inset inside the ring and a 2pt margin
   * outside it. Across five cells that is 30pt of felt spent on gaps, which
   * is half a card. The ring reads perfectly well sitting straight on the
   * card edge, and it still leaves 4pt between one card face and the next.
   */
  const CELL_PAD = 4;
  /** The gold win ring, top and bottom, which a card carries at every size. */
  const CARD_FRAME = 4;
  const POT_BLOCK_H = 40; // pot pill plus the gap above it
  const REVEAL_GAP = 8; // breathing room between the board and the hands below it
  /*
   * The winning hands sit smaller than the board. They are the supporting
   * evidence rather than the thing everyone is reading, and the board, the
   * hands and the hero's pod all have to come out of the same strip of felt,
   * so the hands are what gives way.
   */
  const REVEAL_SHRINK = 0.76;
  /*
   * What the hero's pod takes at a showdown.
   *
   * This was a hardcoded 50, on the reasoning that once the bets are swept
   * the pill is only avatar, name and chips. The pill is indeed about 50pt,
   * but it is not the bottom of the pod: a bet slot is reserved *beneath* it
   * whether or not there is a bet, deliberately, so the pod never changes
   * height mid hand. The pod is pinned by its bottom edge, so an empty slot
   * does not give the row 28pt of room, it pushes the pill 28pt *up* into
   * the felt the row wanted. Reserving 50 therefore ran the tabled hands
   * straight through the hero's name and chips, measured at 28pt of overlap
   * on an iPhone 17.
   *
   * `laneBottom` is the measured pod plus its margin, which is the only
   * number that cannot be wrong about this. It is a high-water mark, which
   * costs a few points when a bet chip has been out, and that is the correct
   * direction to be wrong in.
   */
  const heroShowdownH = laneBottom;
  const laneH = Math.max(0, stageH - laneTop - laneBottom);
  /*
   * At a showdown the board sits at the very top of the lane.
   *
   * It used to start 28pt lower, under a pill naming the winning hand. That
   * pill said what the result panel underneath already says, and it was
   * charging the one row that cannot afford it: everything below the board
   * has to clear the hero's pod, and the hands being tabled were landing on
   * top of it. The felt says who won now, in gold and red, so the words were
   * the cheapest thing to give up.
   */
  const boardTopFor = (_showdown: boolean) => laneTop;
  /*
   * One geometry for the whole hand.
   *
   * The board used to be dealt larger and 10pt lower, then shrink and jump up
   * the moment hands were laid out under it, and drop back for the next hand.
   * Players read that as the cards moving for no reason, and the larger
   * mid-hand row pushed the pot down onto the hero's own pod. It is now
   * always the size and place it has at a showdown, so laying hands out
   * underneath moves nothing.
   *
   * Its height is therefore the run from the top of the lane down to the
   * hero's pod, shared in proportion with the row of hands that may be laid
   * out beneath it.
   */
  const boardMaxH = Math.max(28 * CARD_ASPECT,
      (stageH - boardTopFor(true) - heroShowdownH - REVEAL_GAP - CARD_FRAME) / (1 + REVEAL_SHRINK));
  /*
   * A touch smaller than a card is dealt at: the showdown board sits above a
   * second row of cards rather than empty felt, and the pair of them read
   * better slightly trimmed than filling the lane edge to edge.
   */
  const boardShrink = 0.88;
  /*
   * Where the row's bottom edge lands for a card of a given size, which is
   * what decides how much cloth it has. Always the top of the lane.
   */
  const boardRowBottom = (size: number) => {
    const h = size * CARD_ASPECT + CARD_FRAME;
    return boardTopFor(true) + h;
  };
  const sdCardSize = fitBoardCard({
    cells: BOARD_CELLS,
    cellPad: CELL_PAD,
    ceiling: Math.min(cardSize * boardShrink, boardMaxH / CARD_ASPECT),
    minSize: 28,
    rowBottom: boardRowBottom,
    widthAt: cloth,
  });
  const cellW = boardBox.w > 0 ? boardBox.w / BOARD_CELLS : sdCardSize + CELL_PAD;
  /*
   * At a showdown the board's own geometry is derived, not measured.
   *
   * `boardBox` is a frame behind: the first render of a showdown still holds
   * the mid-hand measurement, so the row below was told the board was taller
   * and lower than it had just become, and the clamp, correctly, shrank the
   * tabled hands to nothing for one frame. The showdown board is pinned to
   * the top of the lane at a size this render already knows, so there is
   * nothing to wait for a measurement to learn.
   */
  const boardTop = layingOut ? boardTopFor(true) : laneTop + boardBox.y;
  const boardBottom = layingOut
    ? boardTop + sdCardSize * CARD_ASPECT + CARD_FRAME
    : boardTop + boardBox.h;

  /** Where a winner's cards start their journey: the middle of their pod. */
  const revealFrom = useCallback((playerId: string) => {
    const idx = opponents.findIndex((p) => p.id === playerId);
    if (idx < 0) return { x: area.w / 2, y: Math.max(0, stageH - heroPodH / 2) };
    const pos = seatPos(idx, opponents.length);
    // Beside the avatar rather than on top of it, squarely over the pod the
    // grown cards hide the face of the player who just won, and nudged toward
    // the middle, which is where they're headed anyway.
    const cx = pos.left + SEAT_W / 2;
    const inward = cx < area.w / 2 ? 18 : -18;
    return {
      x: Math.min(area.w - 26, Math.max(26, cx + inward)),
      y: pos.top + 40,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opponents, area.w, stageH, heroPodH]);

  /*
   * One row holding every winning hand, beneath the board.
   *
   * The pot is awarded by the time a hand is tabled, so its block is not
   * rendered and the felt below the board is free. The row is sized by width
   * rather than by the lane, because the lane between the seats and the hero
   * is only about one card tall: stacking a split pot into it shrank both
   * hands to the legibility floor and still ran the lower one onto the hero.
   * Side by side, two hands are four cards under a five card board, so they
   * keep the size a single winner gets.
   */
  const revealTop = boardBottom + REVEAL_GAP;
  const revealSize = Math.floor(sdCardSize * REVEAL_SHRINK);
  const revealHands = layingOut
    ? layoutRevealHands({
      count: showdownHands.length,
      centreX: boardBox.x + boardBox.w / 2,
      top: revealTop,
      preferredSize: revealSize,
      // The cloth at the row's own height, not the board's. The oval has
      // narrowed by the time it gets down here, and giving the row the
      // board's width is what drew the outside hands over the rail.
      availableW: cloth(revealTop + (revealSize * CARD_ASPECT) / 2),
      // The felt below the board, which the awarded pot has vacated, less the
      // hero's own pod.
      //
      // Two faults, one line. It used to run to 8pt from the bottom of the
      // stage, which is straight through the pod sitting there, and it was
      // floored at `revealSize * CARD_ASPECT`, which guaranteed the height
      // offered was at least the height wanted. So the clamp could never
      // bind, and a backstop that cannot fire is not one. The budget above
      // keeps this generous in the ordinary case; this is what catches the
      // cases the budget did not foresee.
      availableH: Math.max(0, stageH - revealTop - heroShowdownH),
      playerIds: showdownHands.map((h) => h.playerId),
    })
    : [];
  const highlightFor = (hand: { hole: ({ rank: number; suit: string } | null)[] }) =>
    hand.hole.map((c) => !!c && winningCardKeys.has(`${c.rank}${c.suit}`));

  /**
   * Community cards are pitched in from the dealer's spot like the hole cards,
   * rather than fading in on the spot. They arrive already face-up (`noFlip`),
   * a dealer turns the flop as it's placed, and a mid-air flip here reads as the
   * board "changing" rather than being dealt.
   */
  const boardThrowFrom = (i: number) => {
    const offsetFromCentre = (i - (BOARD_CELLS - 1) / 2) * cellW;
    return { x: -offsetFromCentre, y: -(stageH * 0.22) };
  };
  /**
   * Stagger for each community card. Deliberately a pure function of the card's
   * own index: deriving it from `state.board.length` made already-placed cards
   * change delay when a new street landed, which restarted their throw
   * animation from transparent and made them blink out mid-hand.
   */
  const boardDelay = (i: number) => boardDealDelay(i);

  useEffect(() => {
    if (animsOff) {
      chipMotionFrom.current = felt;
      setChipFlights((flights) => (flights.length > 0 ? [] : flights));
      return;
    }
    if (area.h <= 0) return;

    const prev = chipMotionFrom.current;
    if (prev === felt) return;
    const events = prev ? chipMotionEvents(prev, felt) : resuming ? [] : chipMotionEvents(null, felt);
    chipMotionFrom.current = felt;
    if (events.length === 0) return;

    const flights: RenderedChipFlight[] = [];
    for (const event of events) {
      const isHero = event.playerId === human.id;
      let seatPoint: ChipPoint | null = null;
      let betPoint: ChipPoint | null = null;
      if (isHero) {
        seatPoint = heroSeatChipPoint(area.w, stageH, heroPodH);
        betPoint = heroBetChipPoint(area.w, stageH);
      } else {
        const opponentIndex = opponents.findIndex((player) => player.id === event.playerId);
        if (opponentIndex >= 0) {
          const pos = seatPos(opponentIndex, opponents.length);
          seatPoint = opponentSeatChipPoint(pos, SEAT_W, podH);
          betPoint = opponentBetChipPoint(pos, SEAT_W, podH);
        }
      }
      if (!seatPoint || !betPoint) continue;
      chipFlightSeq.current += 1;
      flights.push({
        id: chipFlightSeq.current,
        amount: event.amount,
        from: seatPoint,
        to: betPoint,
        delayMs: event.delayMs,
        durationMs: event.durationMs,
      });
    }
    if (flights.length > 0) {
      setChipFlights((currentFlights) => [...currentFlights, ...flights]);
    }
  }, [
    animsOff,
    area.h,
    area.w,
    boardBox,
    heroPodH,
    human.id,
    laneTop,
    opponents,
    podH,
    resuming,
    seatPos,
    SEAT_W,
    stageH,
    felt,
  ]);

  /*
   * No seat here any more.
   *
   * Reached when the room's state no longer holds this player: the host ended
   * the table, or removed them from it. Every hook above has already run, so
   * this is only a question of what to draw, and the answer is not the table.
   * Rendering it would mean rendering somebody else's hand.
   */
  if (notSeated) {
    return (
      <ScreenBackground variant="felt" edges={['top', 'bottom']}>
        <View style={styles.notSeated}>
          <Text style={styles.notSeatedTitle}>You are no longer at this table</Text>
          <Text style={styles.notSeatedBody}>
            The host ended the table or your seat was taken. Your chips and stats are safe.
          </Text>
          <WiiButton
            label="Back to menu"
            variant="green"
            size="lg"
            onPress={() => { clearSavedGameForClosedTable(); navigation.replace('Home'); }}
          />
        </View>
      </ScreenBackground>
    );
  }

  const canExposeHoleCards = !handOver && !human.folded && human.holeCards.length >= 2;

  return (
    <TableChipsContext.Provider value={tableChips}>
    <ScreenBackground variant="felt" edges={['top', 'bottom']}>
      <View style={styles.topBar}>
        <Pressable
          onPress={promptBack}
          style={[styles.iconBtn, shadows.soft]}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Go back"
        >
          <ChevronLeft color={colors.onDark} />
        </Pressable>
        {/* The room code moved into the table menu behind the gear. It sat
            here on every hand of every friends game, holding the crown of the
            seat arc down to clear it, to show four characters that matter
            once: when you are inviting someone. */}
        {tournamentStatusText ? (
          <View style={[styles.roomPill, styles.tournamentPill]}>
            <Text style={styles.roomText} numberOfLines={1}>{tournamentStatusText}</Text>
          </View>
        ) : null}
        {/* The red "!" that used to sit here asked the player to pick someone
            from a list before it could do anything, which is the wrong way
            round: you already know who you mean, you are looking at them.
            Safety now lives behind tapping the player, where the intent
            starts. */}
        <View style={styles.topRight}>
          {settings.showLiveStats && (
            <Pressable onPress={() => { sound.play('tap'); setStatsFocus(null); setStatsOpen(true); }} style={[styles.iconBtn, shadows.soft]} hitSlop={8} accessibilityRole="button" accessibilityLabel="Open live stats">
              <StatsIcon size={22} color={colors.blueLight} />
            </Pressable>
          )}
        </View>
      </View>

      {isFriends && tableNotice && (
        <View style={styles.friendsBanner}>
          <Text style={styles.friendsBannerText}>{tableNotice}</Text>
        </View>
      )}

      <View style={[styles.tableArea, { height: stageH }]} onLayout={(e) => { const { width: w, height: h } = e.nativeEvent.layout; setArea((prev) => (prev.w === w && prev.h === h ? prev : { w, h })); }}>
        {rebuyAsk && rebuyAskKey !== answeredRebuy && (
          <View style={styles.rebuyAsk} accessibilityLiveRegion="polite">
            <Text style={styles.rebuyAskText} numberOfLines={2}>
              {rebuyAskPlayer ? visiblePlayer(rebuyAskPlayer).name : 'A player'} wants to rebuy for {rebuyAskAmount.toLocaleString()}
            </Text>
            <View style={styles.rebuyAskButtons}>
              <WiiButton label="No" variant="white" size="sm" onPress={() => answerRebuy(false)} />
              <WiiButton label="Let them in" variant="green" size="sm" onPress={() => answerRebuy(true)} />
            </View>
          </View>
        )}
        {/* felt oval: matte surface, top-lit rail edge, inner shadow at the rail */}
        {/* A store felt runs corner to corner into its accent hue; the
            classic table keeps its plain top-lit shading. */}
        <LinearGradient
          colors={feltPalette.accent
            ? [feltPalette.light, feltPalette.base, feltPalette.accent, feltPalette.deep]
            : [feltPalette.light, feltPalette.base, feltPalette.deep]}
          start={feltPalette.accent ? { x: 0.1, y: 0 } : { x: 0.5, y: 0 }}
          end={feltPalette.accent ? { x: 0.9, y: 1 } : { x: 0.5, y: 1 }}
          style={[styles.feltOval, shadows.raised]}
          pointerEvents="none"
        >
          {/* woven cloth + suit watermark (CC0 / MIT sources).
              The oval is inset on every side of the table area and its rail
              border sits inside that, so the cloth fills what's left (see
              `feltInnerW`). */}
          <FeltSurface
            width={clothOval.width}
            height={clothOval.height}
            motif={feltPalette.motif}
            motifColor={feltPalette.motifColor}
            {...(feltPalette.motifOpacity !== undefined ? { suitOpacity: feltPalette.motifOpacity } : {})}
          />
          <View style={styles.railHighlight} pointerEvents="none" />
          <View style={styles.feltInner} pointerEvents="none" />
          <View style={[styles.feltGlow, feltPalette.glow ? { backgroundColor: feltPalette.glow, opacity: 0.16 } : null]} pointerEvents="none" />
        </LinearGradient>

        {/* Community cards + pot, in the lane between the seat arc and
            the hero pod (see `laneTop`/`laneBottom`). */}
        {/* Pinned a fixed inset below the top of the lane mid-hand, and to the
            very top at a showdown, where a second row of cards sits under the
            board and has to clear the hero. */}
        <View
          style={[
            styles.centerZone,
            { top: laneTop, bottom: laneBottom },
            // Pinned at the inset the card size is computed from. Centred, the
            // board dropped as soon as the pot pill under it was swept, which
            // is every hand that ends in a fold.
          ]}
          pointerEvents="box-none"
        >
          {blindsUpAt !== null && (
            <Animated.View
              entering={FadeInDown.duration(motion.fast)}
              exiting={FadeOut.duration(motion.base)}
              style={styles.blindsUpBanner}
              pointerEvents="none"
            >
              <Text style={styles.blindsUpText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
                BLINDS UP
              </Text>
              <Text style={styles.blindsUpLevel} numberOfLines={1}>
                {tournamentStatus ? formatBlindLevel(tournamentStatus.level) : ''}
              </Text>
            </Animated.View>
          )}
          <View style={styles.board} onLayout={(e) => { const { x, y, width: w, height: h } = e.nativeEvent.layout; setBoardBox((prev) => (prev.x === x && prev.y === y && prev.w === w && prev.h === h ? prev : { x, y, w, h })); }}>
            {!multiRunVerdict && Array.from({ length: BOARD_CELLS }).map((_, i) => {
              const card = shownBoard[i];
              if (!card) {
                return (
                  <View key={i} style={styles.boardCardWrap}>
                    <View style={[styles.cardSlot, { width: sdCardSize, height: sdCardSize * 1.42 }]} />
                  </View>
                );
              }
              const highlighted = verdictShown && winningCardKeys.has(`${card.rank}${card.suit}`);
              return (
                <View key={`card-${i}-${card.rank}${card.suit}`} style={styles.boardCardWrap}>
                  <DealtCard
                    rank={card.rank}
                    suit={card.suit as any}
                    size={sdCardSize}
                    faceUp
                    noFlip
                    animate={!animsOff}
                    throwMs={BOARD_THROW_MS}
                    delay={boardDelay(i)}
                    fromX={boardThrowFrom(i).x}
                    fromY={boardThrowFrom(i).y}
                    dimmed={verdictShown && !highlighted}
                  />
                  {/* Drawn over the card, not behind it: behind (zIndex -1) it
                      could end up under the card entirely and the board showed
                      no ring at all. Border only, sized to the card so it
                      touches every edge. */}
                  {highlighted ? (
                    <View pointerEvents="none" style={[styles.winRing, { width: sdCardSize + 4, height: sdCardSize * CARD_ASPECT + 4, borderRadius: sdCardSize * 0.085 + 2 }]} />
                  ) : null}
                </View>
              );
            })}
          </View>

          {/* Not while hands are tabled on the felt: they land right over the
              pot, and a number showing through between cards read as clutter. */}
          {displayedPot > 0 && revealHands.length === 0 && (
            <View style={styles.potWrap}>
              {/* No "Pot" label: the pill in the middle of the felt is the pot,
                  and the word only took width from the number. VoiceOver
                  still hears it, and hears the settled figure rather than
                  whatever the count-up is passing through. */}
              <View style={styles.potCenter} accessible accessibilityLabel={`Pot ${displayedPot.toLocaleString()}`}>
                {/* Sized by how much of the stacks in play the pot holds, so
                    the number says "this hand matters" before it is read. */}
                <AnimatedNumber
                  value={displayedPot}
                  style={[styles.potCenterValue, { fontSize: potFontSize(displayedPot, potReferenceStack, width) }]}
                />
              </View>
            </View>
          )}
        </View>

        {/* The winner's cards: turned over at the seat, lifted so they can be
            read, then pushed across to join the board. Rendered above the seats
            so nothing clips them in flight. */}
        {boardBox.w > 0 && revealHands.map((placed, i) => {
          const hand = showdownHands[i];
          if (!hand) return null;
          return (
            <ShowdownReveal
              key={`${state.handNumber}-${placed.playerId}`}
              revealKey={`${roomCode ?? seed}-${state.handNumber}-${placed.playerId}`}
              cards={hand.hole}
              from={revealFrom(placed.playerId)}
              to={placed.targets}
              smallSize={18}
              bigSize={placed.size}
              tone={hand.outcome}
              highlight={highlightFor(hand)}
              animate={!animsOff}
            />
          );
        })}

        {chipFlights.map((flight) => (
          <FlyingChipStack
            key={flight.id}
            amount={flight.amount}
            from={flight.from}
            to={flight.to}
            delayMs={flight.delayMs}
            durationMs={flight.durationMs}
            onDone={() => removeChipFlight(flight.id)}
          />
        ))}

        {/* opponents around the outside of the circle */}
        {opponents.map((p, idx) => {
          const pos = seatPos(idx, opponents.length);
          const visible = visiblePlayer(p);
          // A beaten hand that was mucked in turn stays face down at the seat
          // too, not just in the row under the board.
          const showAllCards = !p.folded && remainingAtEnd > 1 && (handsTabled
            || (isShowdown && (!contestedShowdown || revealProgress.shown.includes(p.id))));
          const shownCards = showAllCards ? [true, true] : cardExposureForPlayer(p.id);
          return (
            <Pressable
              key={p.id}
              /*
               * Lifted while it shows an emote. The bubble's own zIndex only
               * ranks it inside its seat, so at a full table the neighbouring
               * seats, drawn after it, covered half of it.
               */
              style={[styles.seatAbs, { left: pos.left, top: pos.top, width: SEAT_W }, visibleEmote(p.id) ? styles.seatRaised : null]}
              onLayout={idx === 0 ? (e) => growPod(e.nativeEvent.layout.height) : undefined}
              onPress={() => { sound.play('tap'); openPlayerSafety(p); }}
              accessibilityRole="button"
              accessibilityLabel={`${visible.name}, open player options`}
            >
              <Seat
                player={{ ...visible, currentBet: seatBet(p, false).amount }}
                pal={pals[p.id] ?? palFromSeed(p.id)}
                isHuman={false}
                compact
                isCurrent={current?.id === p.id && !isShowdown}
                isDealer={dealerId === p.id}
                // Once the hand is over only the held closing call is drawn.
                // The engine leaves the river's bets on each player, and
                // showing them until the results opened put the caller's
                // amount back up as a bet after the "Call" had gone.
                showBet={!handOver || !!closingBets?.[p.id]}
                called={seatBet(p, calledThisStreet(felt, felt.players.findIndex((fp) => fp.id === p.id))).called}
                showCards={showAllCards}
                shownCards={shownCards}
                displayCards={displayHoleCards(p.holeCards, exposedCardsForPlayer(p.id))}
                back={cardBack}
                /* Cards tuck toward the middle of the table, which for a seat
                   on the right rail means to its left. Always drawing them on
                   the right put the rightmost pod's pair off screen. */
                cardsLeft={pos.left + SEAT_W / 2 > area.w / 2}
                handOff={showdownHands.some((h) => h.playerId === p.id)}
                avatarSize={seatAvatar}
                podWidth={SEAT_W}
                winPct={winOdds ? winOdds[p.id] ?? null : null}
                won={verdictShown && !multiRunVerdict && felt.winners.some((w) => w.playerId === p.id && w.amount > 0)}
                lost={seatLost(p)}
                reaction={reactionFor(p.id)}
                idleMotion={settings.avatarIdleMotion && !animsOff && !handOver}
                emote={visibleEmote(p.id)}
                dealKey={`${state.handNumber}`}
                dealAnimate={dealAnimate}
                dealDelay={dealDelay(p.id, 0)}
                dealStep={state.players.length * DEAL_STEP}
                dealFrom={{ x: dealOrigin.x - (pos.left + SEAT_W / 2), y: dealOrigin.y - pos.top }}
              />
            </Pressable>
          );
        })}

        {/* human seat pinned to the bottom edge (outside the circle) */}
        <View style={[styles.humanSeatAbs]} onLayout={(e) => growHero(e.nativeEvent.layout.height)}>
          <Pressable onPress={() => { sound.play('tap'); navigation.navigate('Profile'); }} accessibilityRole="button" accessibilityLabel="Open your profile">
            <Seat
              player={{ ...visiblePlayer(human), currentBet: seatBet(human, false).amount }}
              pal={pals[human.id] ?? profile.pal}
              isHuman
              winPct={winOdds ? winOdds[human.id] ?? null : null}
              isCurrent={isHumanTurn}
              isDealer={dealerId === human.id}
              showBet={!handOver || !!closingBets?.[human.id]}
              called={seatBet(human, calledThisStreet(felt, felt.players.findIndex((fp) => fp.id === human.id))).called}
              back={cardBack}
              won={humanWon && !multiRunVerdict}
              lost={seatLost(human)}
              reaction={reactionFor(human.id)}
              idleMotion={settings.avatarIdleMotion && !animsOff && !handOver}
              emote={visibleEmote(human.id)}
            />
          </Pressable>
        </View>
      </View>

      {/* Your hand stays on the table when the hand ends. It used to be hidden
          here and reprinted inside the result panel, because the panel was tall
          enough to slice through it; the panel is now short enough that the real
          cards are simply left where they are, which is also what makes the
          reveal worth watching. */}
      <View
        style={[
          styles.humanCardRow,
          /*
           * Lifted clear of the result panel, but never so far that the cards
           * climb back onto the felt.
           *
           * The cap used to be 76, which was exactly enough for the panel as
           * it stood and nothing more. Any extra row, the free rebuy offered
           * to a short stack among them, grew the panel past the lift and it
           * printed straight through the hole cards. The cap now has room for
           * one more button, which is the most this panel ever adds.
           */
          isShowdown && { marginBottom: Math.max(0, Math.min(resultH - 96, 148)) },
        ]}
        /*
         * The cards stack above the bottom panel so a peel can lift over it,
         * which also meant they caught taps aimed at the run-count vote and
         * started a peel instead of turning the wheel or pressing Confirm.
         * During the vote every all-in hand is already face up for the run-out,
         * so there is nothing to peel and the touches belong to the panel.
         *
         * Outside the vote it is 'box-none', never 'auto': the cards and the
         * buttons in this row take touches, the row itself does not. The row
         * is full width and draws above the controls (zIndex 41), and on a
         * 6.1" phone the betting bar is taller than the slot left for it. By
         * this file's own numbers the clock, the sizing panel and the action
         * row come to roughly 210pt against roughly 165pt of room, and the
         * controls' `justifyContent: 'flex-end'` pushes the excess up under
         * this row. Its empty band below and either side of the cards then
         * swallowed any tap on the top of the sizing pills: the press went to
         * a plain View with no handler and simply vanished, so the player had
         * to tap again, usually a little lower, and it worked. Do not put
         * this back to 'auto'.
         */
        pointerEvents={runVotingActive ? 'none' : 'box-none'}
      >
        {handHint && !human.folded ? (
          <View style={styles.handChipSlot} pointerEvents="none">
            {/* Kept to the gutter beside the hole cards. At full size "Three
                of a Kind" reached across the left card. */}
            <View style={[styles.handChip, { maxWidth: Math.max(64, (width - 2 * (width < 380 ? 76 : 86) - 10) / 2 - 10) }]}>
              <Text style={styles.handChipText} numberOfLines={2}>{handHint}</Text>
            </View>
          </View>
        ) : isShowdown && human.folded && !humanCardsShown ? (
          <View style={styles.handChipSlot} pointerEvents="none">
            <View style={styles.muckedChip}>
              <Text style={styles.muckedChipText}>Mucked</Text>
            </View>
          </View>
        ) : null}
        <View style={styles.humanCards} {...coach.cardsTarget}>
          {(() => {
            // The hand you actually read, and the target of the peel gesture,
            // so it stays the same size from deal to showdown. It used to
            // shrink once the hand ended, to clear a result panel that was
            // tall enough to reach it; the panel is compact now and the row
            // lifts clear of it, so there is nothing left to make room for and
            // the cards shrinking just read as the hand being taken away.
            // A short phone (SE-sized) gets slightly smaller cards, the only
            // way to buy the turn clock room without pushing the felt up.
            // The two smaller tiers were 70 and 76, trimmed 3% on request:
            // they crowded the flip on a smaller phone.
            const cardW = winH < 700 ? 68 : width < 380 ? 74 : 86;
            // Out of the hand, or at a showdown where the hand is tabled, the
            // card is simply open - there is nothing left to protect. A hand
            // turned up for a run-out is open for the same reason, early.
            const openAlways = (isShowdown || handsTabled) && humanCardsShown;
            const forceOpen = openAlways ? true : humanCardExposure;
            return (
              <HoleCards
                key={`h${state.handNumber}`}
                cards={human.holeCards.map((c) => ({ rank: c.rank, suit: c.suit as Suit }))}
                size={cardW}
                gap={10}
                animate={dealAnimate}
                delayFor={(i) => dealDelay(human.id, i)}
                // Showing is an act: the cards are peeled up and turned round
                // to face the table. Cards that are merely on show (auto-muck
                // off, and you won) just lie face up, because nobody did
                // anything to reveal them.
                showToTable={isShowdown && reveal === 'show'}
                forceOpen={reveal !== 'show' ? forceOpen : false}
                // thrown down from the middle of the felt, which sits above this row
                fromY={-(tableH * 0.5 + 40)}
                back={cardBack}
                onPeek={() => { sound.play('tap'); coach.note('peeked'); }}
              />
            );
          })()}
        </View>
        <View style={styles.emoteAnchor}>
          {/*
            * The gear sits above Show, which sits above chat: the three
            * things you reach for that are not a betting action, stacked out
            * of the way of the ones that are.
            */}
          <Pressable
            onPress={() => { sound.play('tap'); setMenuOpen(true); }}
            style={styles.gearFab}
            accessibilityRole="button"
            accessibilityLabel="Table menu"
          >
            <SettingsIcon size={20} color={colors.onDark} />
          </Pressable>
          {canExposeHoleCards && (
            <Pressable
              onPress={promptExposeCard}
              style={styles.exposeFab}
              accessibilityRole="button"
              accessibilityLabel="Show one of your cards to the table"
              accessibilityHint="Asks which card, then turns only that one face up"
            >
              {/*
                * One button, and it asks which card.
                *
                * Two buttons sat under the hole cards, where on a smaller
                * phone they overlapped the bet sizing row, so reaching for
                * half pot could expose a card instead. Showing a card cannot
                * be undone, so it is the one control on this screen that must
                * not be possible to hit by accident.
                */}
              <Text style={styles.exposeFabText}>Show</Text>
            </Pressable>
          )}
          {coach.active ? (
            <View {...coach.reactTarget}>
              <EmoteBar onEmote={(emote) => { sendEmote(emote); coach.note('reacted'); }} ownedCosmeticIds={cosmetics.ownedCosmeticIds} pal={profile.pal} />
            </View>
          ) : (
            <EmoteBar onEmote={sendEmote} ownedCosmeticIds={cosmetics.ownedCosmeticIds} pal={profile.pal} />
          )}
        </View>
      </View>

      <View ref={controlsRef} style={styles.controls} onLayout={measureControls}>
        {isAwaitingOnlineState ? (
          <View style={styles.waiting}>
            <Text style={styles.waitingText}>Syncing live table…</Text>
            <Text style={styles.foldedNote}>No local bot actions are being played while the room connects.</Text>
          </View>
        ) : runVotingActive ? (
          <Animated.View
            entering={FadeInUp.duration(motion.base).easing(Easing.bezier(...easings.out))}
            style={styles.resultCard}
          >
            {/*
              * The question sits beside the wheel rather than above it.
              *
              * Stacked, the card was a title, a subtitle, three rows of wheel
              * and a countdown, which ran off the bottom of the screen with
              * the countdown it was timing out on cut off. Side by side the
              * card is only as tall as the wheel.
              */}
            <View style={styles.runVoteRow}>
              <View style={styles.runVoteCopy}>
                <Text style={styles.runVoteTitle}>Run it how many times?</Text>
                <Text style={styles.runVoteNote}>Lowest vote wins. No answer means 1.</Text>
              </View>
              <RunCountWheel
                value={humanRunVote?.choice ?? runDraft}
                enabled={runVoteCanAnswer}
                onChange={setRunDraft}
              />
            </View>
            {runVoteCanAnswer && (
              <View style={{ marginTop: spacing.sm }}>
                <WiiButton
                  label={`Confirm \u00b7 run it ${runDraft === 1 ? 'once' : `${runDraft} times`}`}
                  variant="gold"
                  size="md"
                  fullWidth
                  onPress={() => chooseRunCount(runDraft)}
                />
              </View>
            )}
            {!runVoteCanAnswer && (
              <Text style={styles.foldedNote}>Waiting for the other all-in players…</Text>
            )}
            <View style={{ marginTop: spacing.xs }}>
              <TurnTimer
                seconds={RUN_VOTE_MS / 1000}
                active
                resetKey={`run-vote-${state.handNumber}`}
                onExpire={() => finishRunVote(true)}
                label="Defaulting to 1 in"
              />
            </View>
          </Animated.View>
        ) : isShowdown ? (
          <GestureDetector gesture={resultSwipe}>
          <Animated.View
            entering={FadeInUp.duration(motion.base).easing(Easing.bezier(...easings.out))}
            style={[styles.resultCard, { maxHeight: winH * 0.46, bottom: spacing.sm + controlsOverflow }]}
            onLayout={(e) => { setResultH(e.nativeEvent.layout.height); measureControls(); }}
          >
            <Pressable
              onPress={() => setResultTucked((t) => !t)}
              hitSlop={{ top: 8, bottom: 8, left: 40, right: 40 }}
              style={styles.resultGrabber}
              accessibilityRole="button"
              accessibilityLabel={resultTucked ? 'Show the hand result' : 'Hide the hand result'}
            >
              <View style={styles.resultGrabberBar} />
            </Pressable>
            {/*
              * The result, everything except the buttons, scrolls.
              *
              * On a short phone a hand that ends with a rebuy offer, a winner
              * line per player and a countdown grew the card past the bottom
              * of the screen and took Next Hand with it, so the one control
              * that moves the game on could not be reached at all. The card
              * is capped now and the body gives way, because the buttons are
              * the part that must never be the thing that gets cut.
              */}
            <ScrollView
              // Hidden rather than removed when tucked, so the countdown in
              // it keeps running and still deals the next hand.
              style={[styles.resultBody, resultTucked && { display: 'none' }]}
              contentContainerStyle={styles.resultBodyContent}
              showsVerticalScrollIndicator={false}
              bounces={false}
              scrollEnabled={resultScrolls}
              onLayout={(e) => setResultBodyH(e.nativeEvent.layout.height)}
              onContentSizeChange={(_w, h) => setResultContentH(h)}
            >
            {/* Your cards are not repeated here: they are already on the table
                in front of you, and reprinting them turned the result card into
                a second, smaller copy of your hand competing with the real one. */}
            {/* Outcome and winnings share a row. The panel floats over the
                felt right where the hole cards are, so every line it costs is a
                line of your own hand you cannot see. */}
            {/* No "Hand over" title: it said only that the hand had ended,
                which the cards already show. The winner lines below carry the
                result and are sized as the headline instead. */}
            <View style={styles.resultHead}>
              {resultTitle ? (
                <Text style={styles.resultTitle} numberOfLines={1}>{resultTitle}</Text>
              ) : null}
              {earned !== 0 && (
                <View style={styles.coinRow}>
                  <View style={styles.coin}><Text style={styles.coinT}>$</Text></View>
                  <Text style={[styles.coinEarned, earned < 0 && { color: colors.redDeep }]}>
                    {earned > 0 ? `+${earned}` : `${earned}`}
                  </Text>
                </View>
              )}
            </View>
            {tournamentWinnerId ? (
              <Text style={styles.resultLine} numberOfLines={1}>
                {tournamentWinnerId === human.id
                  ? 'You hold every chip.'
                  : `${tournamentWinnerPlayer?.name ?? 'A player'} holds every chip.`}
              </Text>
            ) : humanEliminated ? (
              <Text style={styles.resultLine} numberOfLines={1}>
                No rebuys in tournament play.
              </Text>
            ) : null}
            {/*
              * Per run when the hand was run more than once.
              *
              * The aggregate was actively misleading: a player who won one
              * run with two pair and lost the other to a flush was printed as
              * "wins 60 - Two Pair" next to a board showing the flush, with
              * no mention of which run either belonged to. `runResults`
              * already scopes the board and the winners per run, so say so.
              */}
            {runResults && runResults.length > 1
              ? runResults.map((run, runIndex) => (
                <View key={`run-${runIndex}`} style={styles.runResultRow}>
                  <Text style={styles.runResultTag}>{`Run ${runIndex + 1}`}</Text>
                  <Text style={styles.resultLine} numberOfLines={1}>{runWinnersLine(run)}</Text>
                </View>
              ))
              : state.winners.map((w) => {
                const p = state.players.find((pp) => pp.id === w.playerId);
                const name = p ? visiblePlayer(p).name : 'Player';
                return (
                  <Text key={w.playerId} style={styles.resultWinner} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
                    {name} wins {w.amount.toLocaleString()}
                    {w.hand ? ` \u00b7 ${handName(w.hand.category)}` : ''}
                  </Text>
                );
              })}

            {!animsOff && !rebuyMessage && (!roomCode || !firebaseOnline || isOnlineHost) && (
              <View style={{ marginTop: spacing.xs }}>
                <TurnTimer
                  seconds={endOfHandSeconds + showdownHold}
                  active
                  resetKey={`showdown-${revealCountdownKey(revealHold, state.handNumber)}`}
                  onExpire={() => { setReveal((r) => (r === 'auto' ? 'muck' : r)); askForNextHand(); }}
                  label="Next hand in"
                />
              </View>
            )}

            {/* The countdown rides on the button rather than taking a line of
                its own: this panel is the one thing tall enough to reach the
                hole cards above it, and every row added here is a row that
                has to be cleared. */}
            {rebuyMessage && !mustRebuy && (
              <Text style={styles.rebuyNotice}>{rebuyMessage}</Text>
            )}
            {((bustedOut && resultShown) || mustRebuy) && (
              <View style={{ marginTop: spacing.sm }}>
                <WiiButton
                  label={myRebuyPending
                    ? 'Waiting for the table to OK it\u2026'
                    : mustRebuy && rebuyState.phase === 'waiting'
                      ? `Rebuy (free) \u00b7 ${rebuyState.secondsLeft}s`
                      : 'Rebuy (free)'}
                  variant="gold"
                  size="md"
                  fullWidth
                  disabled={myRebuyPending}
                  onPress={() => openRebuy(false)}
                />
              </View>
            )}
            <View style={{ height: spacing.sm }} />
            {/* Keyed off being in a room rather than on `firebaseOnline`,
                which is a configuration check rather than a connection
                state and so cannot answer the question being asked here. */}
            {/* The flip toggle rides beside Next Hand rather than taking a
                row of its own. Mucking is the default, so this is a single
                opt-in rather than a two-button choice, and a round icon says
                "turn these over" without spending the width a label needs.
                This panel is the one thing tall enough to reach the hole
                cards above it, so every row it does not take is a row the
                cards keep. */}
            </ScrollView>
            <View style={styles.nextRow}>
              {/*
                * Not while you are the one being waited on. "Waiting for
                * players" under your own Rebuy button was two answers to one
                * question: the only player the table is waiting for is you,
                * and the Rebuy button is how you answer. The back arrow is
                * still there for leaving instead.
                */}
              {!mustRebuy ? (
              <WiiButton
                label={
                  /*
                   * Say what is actually being waited on. A guest was always
                   * told "Waiting for host", including while the table sat on
                   * a rebuy window, which made it look like the host was idle
                   * when the table was waiting for somebody to buy back in.
                   */
                  rebuyState.phase === 'waiting'
                    ? 'Waiting for players…'
                    : tournamentWinnerId
                      ? 'Finish Tournament'
                      : tableCleared
                        ? 'Finish'
                        : consentRequired
                        ? iAmReady
                          ? nextHandWaitText
                          : 'Next Hand'
                        : roomCode && !isOnlineHost
                          ? 'Waiting for host…'
                          : 'Next Hand'
                }
                variant="green"
                size="lg"
                style={styles.nextBtn}
                /*
                 * A guest may ask for the next hand now, and is only locked
                 * out once they have. Still disabled outright at a table with
                 * nobody left to wait for, where the host alone deals.
                 */
                disabled={consentRequired ? iAmReady : !!roomCode && !isOnlineHost}
                onPress={askForNextHand}
              />
              ) : null}
              {/*
                * Only while the hand is still yours to hide.
                *
                * Two ways it stops being a choice. All in, and the cards were
                * turned up for the run-out before this panel ever appeared.
                * Or the showdown already tabled them, by winning with
                * auto-muck off or by tapping show. Either way the table has
                * seen them and the toggle was offering to put them back,
                * which is not a thing poker lets you do: it did nothing, or
                * worse, it hid locally what everyone else had already read.
                *
                * A pot won on a fold is deliberately not covered. Nobody saw
                * that hand, so showing a bluff is still a real choice.
                */}
              {/*
                * Uncontested, `humanCardsShown` can be true with auto-muck
                * off and the pot won, but nothing ever sends those cards to
                * anybody, so the button vanished on exactly the hands it is
                * for. Only an actual show takes it away there.
                */}
              {!handsTabled && !(isShowdown && (contestedShowdown ? humanCardsShown : reveal === 'show')) && (
                <Pressable
                  onPress={() => {
                    sound.play('tap');
                    setReveal('show');
                    tableBothCards();
                  }}
                  style={styles.muckBtn}
                  accessibilityRole="button"
                  accessibilityLabel="Show your cards to the table"
                  accessibilityHint="Turns your hole cards face up for the rest of the table"
                >
                  <CardFlipIcon size={26} color={colors.onDarkMuted} />
                </Pressable>
              )}
            </View>
          </Animated.View>
          </GestureDetector>
        ) : legal && isHumanTurn && !actionSending && boardOnFelt ? (
          <View>
            <TurnTimer
              seconds={settings.turnTimerSec}
              active={isHumanTurn}
              resetKey={turnKey}
              startedAt={turnStartedAt}
              onExpire={onTimerExpire}
              warn
            />
            {/* A plain wrapper, so the tutorial can measure the bar it points at. */}
            <View {...coach.actionsTarget}>
              <ActionBar legal={legal} potSize={wageringPot} step={state.config.bigBlind} onAction={onHumanAction} />
            </View>
          </View>
        ) : (
          <View style={styles.waiting}>
            {/*
              * Once your action is sent the bar goes away rather than sitting
              * there dimmed: a greyed-out Raise reads as "you can't", when
              * the truth is "you already did". The clock goes with it, since
              * it is still your seat's clock until the host moves play on.
              */}
            {/*
              * No "<name>'s turn" over the bar: the line under it already says
              * "Waiting for <name>…", and the tester read the pair as the same
              * sentence twice. The bar runs most of the column's width rather
              * than shrinking to its seconds, which is all that is left in the
              * centred column once the label is gone.
              */}
            {current && !isShowdown && actorCanAct && !actionSending ? (
              <View style={styles.waitingTimer}>
                <TurnTimer
                  seconds={settings.turnTimerSec}
                  active
                  resetKey={turnKey}
                  startedAt={turnStartedAt}
                  onExpire={onTimerExpire}
                  label={null}
                  size="large"
                />
              </View>
            ) : null}
            <Text
              style={[
                styles.waitingText,
                waitingOnPlayer && styles.waitingOnPlayer,
                !!runoutStatus && styles.runoutText,
                !!rebuyMessage && styles.rebuyNotice,
              ]}
            >
              {humanEliminated
                ? 'You are out of the tournament.'
                : actionSending || (isHumanTurn && !boardOnFelt)
                  /*
                   * Blank, not "Sent. Waiting for the table…". That line
                   * lived for the half second between a tap and the host's
                   * reply, so it read as a flash at the bottom of the screen
                   * and told nobody anything. A space keeps the line's height
                   * so the panel does not jump while the action is in flight.
                   */
                  ? ' '
                  : rebuyMessage ?? runoutStatus ?? (current ? `Waiting for ${visiblePlayer(current).name}…` : 'Dealing…')}
            </Text>
            {finishedRuns.map((run, runIndex) => (
              <View key={`live-run-${runIndex}`} style={styles.runResultRow}>
                <Text style={styles.runResultTag}>{`Run ${runIndex + 1}`}</Text>
                <Text style={styles.resultLine} numberOfLines={1}>{runWinnersLine(run)}</Text>
              </View>
            ))}
            {runHold ? (
              <TurnTimer
                seconds={runHold.seconds}
                active
                resetKey={`run-hold-${runHold.key}`}
                label={`Run ${activeRunIndex + 2} of ${runCount} in`}
              />
            ) : null}
            {/* No "You folded this hand" line: your cards are already gone
                from in front of you, and the note only restated that. */}
            {/* Bots only: online, the other players are people, and their
                hand is theirs to play at their own pace. */}
            {/* Never to somebody knocked out of a tournament. The engine deals
                a zero stack out of every hand, so they always look folded,
                and this button was what build 67 called being able to "skip a
                turn" with no chips. A spectator is offered nothing to press;
                the table plays at its own pace and the back arrow leaves. */}
            {human.folded && !handOver && !skipping && !(roomCode && firebaseOnline) && !isEliminated(human, tournament) ? (
              <View style={{ marginTop: spacing.sm }}>
                {/* The felt variant rather than brand blue: an optional
                    pacing control on the table, not a menu action, so it
                    should sit quieter than the betting buttons. WiiButton
                    plays the tap itself, so it is not played twice here. */}
                <WiiButton
                  label="⏩  Skip to the end"
                  variant="felt"
                  size="md"
                  fullWidth
                  onPress={() => setSkipHand(state.handNumber)}
                />
              </View>
            ) : null}
          </View>
        )}
      </View>

      {ADS_ENABLED ? <View style={styles.adWrap}><AdBanner /></View> : null}

      <LiveStatsPanel
        visible={statsOpen}
        onClose={() => setStatsOpen(false)}
        focusPlayerId={statsFocus}
        sessionHands={sessionHands}
        handHint={handHint}
        // The same faces the seats draw, from the same map and fallback, so a
        // tab and the seat it stands for always match.
        opponents={opponents.map((p) => ({ id: p.id, name: visiblePlayer(p).name, pal: pals[p.id] ?? palFromSeed(p.id) }))}
        youPal={pals[human.id] ?? profile.pal}
        observed={observed}
        // Scope the "You" tab to this sitting, the same window the opponent
        // tabs default to. Without it, your own numbers were lifetime while
        // everyone else's were this game, which read as the app disagreeing
        // with itself. Same id `recordHand` tags each hand with.
        currentGameId={`${roomCode ?? 'bots'}:${String(seed)}`}
      />

      {rebuyPicker && (
        <RebuyPicker
          bounds={pickerBounds}
          step={Math.max(1, state.config.bigBlind)}
          online={!!roomCode && firebaseOnline}
          onCancel={() => setRebuyPicker(null)}
          onConfirm={(amount) => {
            const { thenDeal } = rebuyPicker;
            setRebuyPicker(null);
            rebuy(pickerBounds.max > 0 ? amount : undefined);
            if (thenDeal) startNext();
          }}
        />
      )}

      <TableMenu
        visible={menuOpen}
        onClose={() => setMenuOpen(false)}
        /*
         * Pushed over the table rather than replacing it, so Save (which goes
         * back) lands here with the hand still running. The table stays
         * mounted underneath: no unmount save, no leave, and the app is still
         * in the foreground, so the room still sees you as connected. The
         * clock does keep running, exactly as it does on the Profile screen
         * the hero seat already opens, so a turn left too long is acted on by
         * the timer. Not offered in the tutorial, whose steps drive the
         * designer themselves.
         */
        topUpTo={canTopUp && !tutorial ? settings.startingStack : undefined}
        onTopUp={topUp}
        roomCode={roomCode}
        isHost={!roomCode || isOnlineHost}
        settings={{ ...settings, ...pendingSettings }}
        pendingKeys={Object.keys(pendingSettings).filter((key) => (
          pendingSettings[key as keyof GameSettings] !== settings[key as keyof GameSettings]))}
        ownedCosmeticIds={cosmetics.ownedCosmeticIds}
        onChange={(patch) => {
          /*
           * The phone's own sound and who can find the table change now:
           * neither touches a hand. Everything else waits for the next deal.
           */
          const { roomVisibility, ...rules } = withPairedBlinds(pickMidGameSafe(patch));
          const now: Partial<GameSettings> = { ...pickDeviceOnly(patch), ...(roomVisibility ? { roomVisibility } : {}) };
          updateSettings({ ...now, ...rules });
          if (Object.keys(rules).length > 0) {
            pendingRef.current = { ...pendingRef.current, ...rules };
            setPendingSettings(pendingRef.current);
          }
          if (Object.keys(now).length > 0) {
            const next = normalizeSettings({ ...settings, ...now });
            setTableSettings(next);
            if (roomCode && isOnlineHost && roomVisibility) {
              publishRoomSettings(roomCode, roomSettingsJson(next)).catch(() => {});
            }
          }
        }}
      />
      {coach.overlay(!!legal && isHumanTurn && !isAwaitingOnlineState && !runVotingActive && !isShowdown)}
    </ScreenBackground>
    </TableChipsContext.Provider>
  );
}

/**
 * The table menu, behind the gear.
 *
 * Two jobs. It holds the room code, which used to sit in the header on every
 * hand of every friends game to show four characters that matter once, when
 * you are inviting somebody. And it lets the host change the few things that
 * are safe to change while a game is running.
 *
 * "Safe" is not a judgement made here: `pickMidGameSafe` decides, and the
 * test beside it asserts that every term players agreed to by sitting down,
 * the blinds, the stack, the clock, is refused. See `src/game/hostControls.ts`.
 */
function TableMenu({
  visible,
  onClose,
  roomCode,
  isHost,
  settings,
  pendingKeys,
  ownedCosmeticIds,
  onChange,
  topUpTo,
  onTopUp,
}: {
  visible: boolean;
  onClose: () => void;
  roomCode?: string;
  isHost: boolean;
  settings: GameSettings;
  /** Settings changed here that the next hand will pick up. */
  pendingKeys: readonly string[];
  ownedCosmeticIds: readonly string[];
  onChange: (patch: Partial<GameSettings>) => void;
  /** The stack a cash-game top-up restores, when one is on offer. */
  topUpTo?: number;
  onTopUp?: () => void;
}) {
  /*
   * Only the rules this mode uses, and only the ones a live table can
   * honour. `tableMenuRuleFields` already drops what the mode does not use,
   * anything device local and the cosmetics, which have their own rows;
   * `isMidGameSafe` drops the handful that cannot change with seats already
   * dealt in, which is the table size, the bot count and the game mode.
   */
  const midGameFields = useMemo(
    () => tableMenuRuleFields(settings.gameMode, !!roomCode)
      .filter((field) => isMidGameSafe(String(field.key))),
    [settings.gameMode, roomCode],
  );
  /*
   * Whether there is more of the sheet below what is showing.
   *
   * The sheet scrolls, and nothing said so: the indicator was off and the
   * last visible row ended flush with the bottom, so the rules further down
   * read as not being there. A fade and a "More below" line say it until the
   * bottom is reached.
   */
  const [scrollBox, setScrollBox] = useState({ view: 0, content: 0, y: 0 });
  const moreBelow = scrollBox.content - scrollBox.view - scrollBox.y > 8;

  if (!visible) return null;

  const cycle = (key: 'feltStyle' | 'chipStyle' | 'cardBack') => {
    const field = findSettingField(key);
    if (!field) return;
    const options = availableSettingOptions(field, ownedCosmeticIds);
    if (options.length < 2) return;
    const at = options.findIndex((option) => option.value === settings[key]);
    const next = options[(at + 1) % options.length];
    onChange({ [key]: next.value } as Partial<GameSettings>);
  };

  const labelFor = (key: 'feltStyle' | 'chipStyle' | 'cardBack') => {
    const field = findSettingField(key);
    const match = field?.options?.find((option) => option.value === settings[key]);
    return match?.label ?? String(settings[key]);
  };

  const isPublic = settings.roomVisibility === 'public';

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.menuBackdrop} onPress={onClose} accessibilityLabel="Close menu">
        {/* Swallows taps on the sheet so only the backdrop closes it. */}
        <Pressable style={styles.menuSheet} onPress={() => {}}>
          <Text style={styles.menuTitle}>Table</Text>
          <View>
          <ScrollView
            style={styles.menuScroll}
            showsVerticalScrollIndicator
            scrollEventThrottle={32}
            onLayout={(e) => { const view = e.nativeEvent.layout.height; setScrollBox((b) => ({ ...b, view })); }}
            onContentSizeChange={(_, content) => setScrollBox((b) => ({ ...b, content }))}
            onScroll={(e) => { const y = e.nativeEvent.contentOffset.y; setScrollBox((b) => ({ ...b, y })); }}
          >

          {roomCode ? (
            <View style={styles.menuRow} accessibilityLabel={`Room code ${roomCode}`}>
              <Text style={styles.menuRowLabel}>Game code</Text>
              {/*
                * Simply shown.
                *
                * It used to sit behind a Show button, on the reasoning that a
                * room code is what lets someone in and it should not be on
                * screen next to a stranger. That reasoning already paid for
                * itself when the code left the header: this sheet only opens
                * when you ask it to, and the person who opened it is the
                * person who wants the code. Making them tap twice for it
                * protected nothing and just made it hard to read out.
                */}
              <Text style={styles.menuRowValue}>#{roomCode}</Text>
            </View>
          ) : null}

          {/*
            * Editing your Pal is reached by tapping your own seat (the hero
            * seat opens the Profile screen, which has the designer). It used to
            * also sit here as a menu row, which was a second door to the same
            * place; removed so the profile picture is the one way in.
            */}
          {topUpTo && onTopUp ? (
            <Pressable
              style={styles.menuRow}
              onPress={onTopUp}
              accessibilityRole="button"
              accessibilityLabel={`Top up to ${topUpTo.toLocaleString()}`}
              accessibilityHint="Restores your starting stack before the next hand"
            >
              <Text style={styles.menuRowLabel}>Top up</Text>
              <MenuValue text={topUpTo.toLocaleString()} />
            </Pressable>
          ) : null}

          {isHost ? (
            <>
              {roomCode ? (
                <Pressable
                  style={styles.menuRow}
                  onPress={() => onChange({ roomVisibility: isPublic ? 'private' : 'public' })}
                  accessibilityRole="switch"
                  accessibilityState={{ checked: isPublic }}
                  accessibilityLabel="Table visibility"
                >
                  <Text style={styles.menuRowLabel}>Visible to everyone</Text>
                  <MenuValue text={isPublic ? 'Public' : 'Private'} on={isPublic} />
                </Pressable>
              ) : null}
            </>
          ) : null}

          {/*
            * The look of the table, first, and available in every game mode
            * at any point in a hand.
            *
            * Changing the felt or the chips has never affected a single card
            * or chip in the game, so there was never a reason to make
            * somebody close the table to do it. It used to sit below the
            * rules, which buried the one thing in this sheet people open it
            * for.
            */}
          {isHost ? (
            <>
              <Text style={styles.menuSectionTitle}>Look</Text>
              {(['feltStyle', 'cardBack', 'chipStyle'] as const).map((key) => (
                <Pressable
                  key={key}
                  style={styles.menuRow}
                  onPress={() => cycle(key)}
                  accessibilityRole="button"
                  accessibilityLabel={`${MENU_COSMETIC_LABELS[key]}, currently ${labelFor(key)}`}
                  accessibilityHint="Changes to the next one you own"
                >
                  <MenuLabel label={MENU_COSMETIC_LABELS[key]} pending={pendingKeys.includes(key)} />
                  <MenuValue text={labelFor(key)} />
                </Pressable>
              ))}
            </>
          ) : null}

          {/*
            * How a bet sounds, for everyone rather than only the host.
            *
            * It never leaves this phone, so it is not the host's to grant,
            * and `pickDeviceOnly` on the way out is what makes that true
            * rather than something this sheet has to remember.
            */}
          <Pressable
            style={styles.menuRow}
            onPress={() => onChange({ chipSound: nextChipSound(settings.chipSound) })}
            accessibilityRole="button"
            accessibilityLabel={`Chip sound, currently ${chipSoundLabel(settings.chipSound)}`}
            accessibilityHint="Changes to the next chip sound"
          >
            <Text style={styles.menuRowLabel}>Chip sound</Text>
            <MenuValue text={chipSoundLabel(settings.chipSound)} />
          </Pressable>
          {/* This phone's sound, for anyone at the table. Like the chip
              sound it never leaves the device. */}
          <Pressable
            style={styles.menuRow}
            onPress={() => onChange({ soundEnabled: !settings.soundEnabled })}
            accessibilityRole="switch"
            accessibilityState={{ checked: settings.soundEnabled }}
            accessibilityLabel="Sound"
          >
            <Text style={styles.menuRowLabel}>Sound</Text>
            <MenuValue text={settings.soundEnabled ? 'On' : 'Off'} on={settings.soundEnabled} />
          </Pressable>
          {/* Whether tapping a player opens their stats. Device-only too. */}
          <Pressable
            style={styles.menuRow}
            onPress={() => onChange({ showLiveStats: !settings.showLiveStats })}
            accessibilityRole="switch"
            accessibilityState={{ checked: settings.showLiveStats }}
            accessibilityLabel="Live stats button"
          >
            <Text style={styles.menuRowLabel}>Live stats button</Text>
            <MenuValue text={settings.showLiveStats ? 'On' : 'Off'} on={settings.showLiveStats} />
          </Pressable>

          {isHost ? (
            <>
              {/*
                * The rules of the game, the list that matters for this mode,
                * because what matters differs per mode: a cash table has no
                * ante or level length and a tournament does. Level length is
                * only ever asked for here, since before the first hand of a
                * tournament nobody can say how long a level should be.
                *
                * Sound, haptics and animation speed used to live here and do
                * not any more. They are about a phone rather than a table,
                * they belong in Settings, and they were taking the room that
                * the things people actually want to change were missing from.
                */}
              <Text style={styles.menuSectionTitle}>Game rules</Text>
              {midGameFields.map((field) => (
                <MenuSettingRow
                  key={String(field.key)}
                  field={field}
                  value={settings[field.key]}
                  pending={pendingKeys.includes(String(field.key))}
                  onChange={onChange}
                />
              ))}
              <Text style={styles.menuNote}>
                Changes here, the look included, start with the next hand and never move
                under the one being played. Buy-in stays as everyone sat down with.
              </Text>
            </>
          ) : null}

          {/*
            * No Leave game button here any more.
            *
            * Leaving now lives on the back arrow, which is where people were
            * already reaching when they meant "put this down for a minute".
            * Burying the real leave in a menu and making the obvious control
            * destroy the table was the wrong way round, so the arrow asks
            * which one you meant instead.
            */}
          </ScrollView>
          {moreBelow ? (
            <View pointerEvents="none" style={styles.menuMoreWrap}>
              <LinearGradient colors={['rgba(0,0,0,0)', colors.surface]} style={styles.menuMoreFade} />
              <Text style={styles.menuMoreText}>More below ⌄</Text>
            </View>
          ) : null}
          </View>
          <View style={styles.menuActions}>
            <WiiButton label="Close" size="sm" variant="white" onPress={onClose} />
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

/**
 * One editable rule in the table menu.
 *
 * A compact echo of the Game Setup row rather than the row itself: that one
 * is built for a full screen with help text, a slider and a big stepper, and
 * this has to fit a sheet over a live hand. Numbers step, everything else
 * cycles, so every rule is one tap wide and nothing here opens a sub screen.
 */
/** A menu row's name, tagged when the change is waiting for the next hand. */
function MenuLabel({ label, pending }: { label: string; pending?: boolean }) {
  return (
    <View style={styles.menuLabelWrap}>
      <Text style={styles.menuRowLabel}>{label}</Text>
      {pending ? <Text style={styles.menuPendingTag}>Next hand</Text> : null}
    </View>
  );
}

/**
 * The value side of a tappable row, drawn as a button.
 *
 * It used to be bare bold text at the end of the row, which nobody read as
 * something to press: the felt, cards and chips rows looked like a read-out.
 */
function MenuValue({ text, on }: { text: string; on?: boolean }) {
  return (
    <View style={[styles.menuValuePill, on && styles.menuValuePillOn]}>
      <Text style={[styles.menuRowValue, on && styles.menuRowValueOn]} numberOfLines={1}>{text}</Text>
      <Text style={styles.menuValueChevron}>›</Text>
    </View>
  );
}

/**
 * Choose how much to rebuy for: one big blind up to the biggest stack at the
 * table, opening on the starting stack so the common case is one tap. Online
 * the amount is a proposal the host clamps again; the copy says the table has
 * to OK it so nobody is surprised by the wait.
 */
function RebuyPicker({ bounds, step, online, onCancel, onConfirm }: {
  bounds: RebuyBounds;
  step: number;
  online: boolean;
  onCancel: () => void;
  onConfirm: (amount: number) => void;
}) {
  const [amount, setAmount] = useState(bounds.suggested);
  // A functional update, so a held button's repeats build on each other
  // rather than on the value from the render the press started in.
  const nudge = (direction: 1 | -1) => (multiplier: number) => {
    setAmount((prev) => clampRebuyAmount(prev + direction * step * multiplier, bounds));
  };
  const down = useHoldRepeat(nudge(-1));
  const up = useHoldRepeat(nudge(1));
  const pick = (value: number) => setAmount(value);
  const presets = [
    { label: 'Min', value: bounds.min },
    { label: 'Half', value: clampRebuyAmount(bounds.max / 2, bounds) },
    { label: 'Max', value: bounds.max },
  ];
  const noRange = bounds.max <= 0;
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onCancel}>
      <Pressable style={styles.menuBackdrop} onPress={onCancel} accessibilityLabel="Cancel rebuy">
        <Pressable style={styles.menuSheet} onPress={() => {}}>
          <Text style={styles.menuTitle}>Rebuy</Text>
          <Text style={styles.rebuyPickerHint}>
            {noRange
              ? 'Nobody else has chips to match, so you\u2019ll be back to the starting stack.'
              : `Up to ${bounds.max.toLocaleString()}, the biggest stack at the table.${online ? ' Someone at the table has to OK it.' : ''}`}
          </Text>
          {!noRange && (
            <>
              <View style={[styles.menuStepper, styles.rebuyPickerStepper]}>
                <Pressable
                  disabled={amount <= bounds.min}
                  onPressIn={down.onPressIn}
                  onPressOut={down.onPressOut}
                  style={[styles.menuStepBtn, amount <= bounds.min && styles.menuStepBtnOff]}
                  accessibilityRole="button"
                  accessibilityLabel="Less"
                >
                  <Text style={styles.menuStepText}>−</Text>
                </Pressable>
                <Text style={styles.rebuyPickerValue} accessibilityLabel={`Rebuy amount ${amount}`}>{amount.toLocaleString()}</Text>
                <Pressable
                  disabled={amount >= bounds.max}
                  onPressIn={up.onPressIn}
                  onPressOut={up.onPressOut}
                  style={[styles.menuStepBtn, amount >= bounds.max && styles.menuStepBtnOff]}
                  accessibilityRole="button"
                  accessibilityLabel="More"
                >
                  <Text style={styles.menuStepText}>+</Text>
                </Pressable>
              </View>
              <View style={styles.rebuyPickerPresets}>
                {presets.map((p) => (
                  <Pressable
                    key={p.label}
                    onPress={() => pick(p.value)}
                    style={[styles.menuValuePill, amount === p.value && styles.menuValuePillOn]}
                    accessibilityRole="button"
                    accessibilityLabel={`${p.label}, ${p.value}`}
                  >
                    <Text style={[styles.menuRowValue, amount === p.value && styles.menuRowValueOn]}>{p.label}</Text>
                  </Pressable>
                ))}
              </View>
            </>
          )}
          <View style={styles.rebuyPickerActions}>
            <WiiButton label="Cancel" variant="white" size="md" onPress={onCancel} style={{ flex: 1 }} />
            <WiiButton
              label={noRange ? 'Rebuy' : `${online ? 'Ask for' : 'Rebuy'} ${amount.toLocaleString()}`}
              variant="gold"
              size="md"
              onPress={() => onConfirm(amount)}
              style={{ flex: 1.4 }}
            />
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

/** Minus, the value, plus: the same control Game Setup uses, held to ramp. */
function MenuStepper({ field, value, onChange }: {
  field: SettingField;
  value: number;
  onChange: (next: number) => void;
}) {
  const step = field.step ?? 1;
  const min = field.min ?? 0;
  const max = field.max ?? Number.MAX_SAFE_INTEGER;
  // Seeded from the value on screen when a press starts, then advanced by
  // each repeat, which outruns the re-render that would update `value`.
  const live = useRef(value);
  const nudge = (direction: 1 | -1) => (multiplier: number) => {
    const next = Math.max(min, Math.min(max, live.current + direction * step * multiplier));
    if (next === live.current) return;
    live.current = next;
    onChange(next);
  };
  const down = useHoldRepeat(nudge(-1));
  const up = useHoldRepeat(nudge(1));
  const label = field.key === 'smallBlind' ? formatBlinds(value) : value.toLocaleString();
  return (
    <View style={styles.menuStepper}>
      <Pressable
        disabled={value <= min}
        onPressIn={() => { live.current = value; down.onPressIn(); }}
        onPressOut={down.onPressOut}
        style={[styles.menuStepBtn, value <= min && styles.menuStepBtnOff]}
        accessibilityRole="button"
        accessibilityLabel={`Decrease ${field.label}`}
      >
        <Text style={styles.menuStepText}>−</Text>
      </Pressable>
      <Text style={styles.menuStepValue} numberOfLines={1}>{label}</Text>
      <Pressable
        disabled={value >= max}
        onPressIn={() => { live.current = value; up.onPressIn(); }}
        onPressOut={up.onPressOut}
        style={[styles.menuStepBtn, value >= max && styles.menuStepBtnOff]}
        accessibilityRole="button"
        accessibilityLabel={`Increase ${field.label}`}
      >
        <Text style={styles.menuStepText}>+</Text>
      </Pressable>
    </View>
  );
}

function MenuSettingRow({
  field,
  value,
  pending,
  onChange,
}: {
  field: SettingField;
  value: GameSettings[keyof GameSettings];
  pending?: boolean;
  onChange: (patch: Partial<GameSettings>) => void;
}) {
  const set = (next: unknown) => onChange({ [field.key]: next } as Partial<GameSettings>);

  if (field.type === 'toggle') {
    const on = value === true;
    return (
      <Pressable
        style={styles.menuRow}
        onPress={() => set(!on)}
        accessibilityRole="switch"
        accessibilityState={{ checked: on }}
        accessibilityLabel={field.label}
      >
        <MenuLabel label={field.label} pending={pending} />
        <MenuValue text={on ? 'On' : 'Off'} on={on} />
      </Pressable>
    );
  }

  if (field.type === 'select') {
    const options = field.options ?? [];
    const at = options.findIndex((option) => option.value === value);
    const current = options[at];
    return (
      <Pressable
        style={styles.menuRow}
        onPress={() => {
          if (options.length < 2) return;
          set(options[(at + 1) % options.length].value);
        }}
        accessibilityRole="button"
        accessibilityLabel={`${field.label}, currently ${current?.label ?? String(value)}`}
        accessibilityHint="Changes to the next option"
      >
        <MenuLabel label={field.label} pending={pending} />
        <MenuValue text={current?.label ?? String(value)} />
      </Pressable>
    );
  }

  /*
   * Numbers step, with a plus and a minus, exactly as in Game Setup.
   *
   * They were a scrolling strip of preset values for a while, which made the
   * blinds and the clock the only rules in the app that did not work like
   * everywhere else. Holding a button ramps, so big jumps are still quick.
   */
  return (
    <View style={styles.menuRow}>
      <MenuLabel label={field.label} pending={pending} />
      <MenuStepper field={field} value={typeof value === 'number' ? value : field.min ?? 0} onChange={set} />
    </View>
  );
}

const MENU_COSMETIC_LABELS = {
  feltStyle: 'Felt',
  cardBack: 'Card back',
  chipStyle: 'Chips',
} as const;

function nextChipSound(current: GameSettings['chipSound']): GameSettings['chipSound'] {
  const at = CHIP_SOUND_OPTIONS.findIndex((option) => option.value === current);
  return CHIP_SOUND_OPTIONS[(at + 1) % CHIP_SOUND_OPTIONS.length].value;
}

function chipSoundLabel(current: GameSettings['chipSound']): string {
  return CHIP_SOUND_OPTIONS.find((option) => option.value === current)?.label ?? String(current);
}

const ANIMATION_SPEED_ORDER = ['slow', 'normal', 'fast', 'off'] as const;

const ANIMATION_SPEED_LABELS: Record<string, string> = {
  slow: 'Slow', normal: 'Normal', fast: 'Fast', off: 'Off',
};

function nextAnimationSpeed(current: GameSettings['animationSpeed']): GameSettings['animationSpeed'] {
  const at = ANIMATION_SPEED_ORDER.indexOf(current as typeof ANIMATION_SPEED_ORDER[number]);
  return ANIMATION_SPEED_ORDER[(at + 1) % ANIMATION_SPEED_ORDER.length];
}

/** The schema is grouped, so a key has to be hunted for. */
function findSettingField(key: keyof GameSettings) {
  for (const group of SETTINGS_SCHEMA) {
    const found = group.fields.find((field) => field.key === key);
    if (found) return found;
  }
  return undefined;
}

const styles = StyleSheet.create({
  // The safe-area inset already clears the status bar and the island, so the
  // padding on top of it was a second gap for the same hazard and simply
  // pushed the whole table down the screen.
  // Over the table, which follows it: on a full table the top of the seat arc
  // rises into this row and would otherwise draw over the tournament banner.
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.lg, paddingTop: 0, zIndex: 30 },
  iconBtn: { width: 44, height: 44, borderRadius: radii.pill, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.surfaceBorder, alignItems: 'center', justifyContent: 'center' },
  topRight: { minWidth: 44, flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.sm },
  safetyBtn: { width: 44, height: 44, borderRadius: radii.pill, backgroundColor: colors.red, borderWidth: 1, borderColor: colors.surfaceBorder, alignItems: 'center', justifyContent: 'center' },
  safetyBtnText: { fontFamily: fonts.bold, fontSize: 22, color: colors.onDark },
  potWrap: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: spacing.sm },
  potCenter: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.surfaceBorder, borderRadius: radii.pill, paddingHorizontal: spacing.lg, paddingVertical: 6 },
  potCenterValue: { fontFamily: fonts.bold, fontSize: 26, color: colors.onDark, ...numeric },
  roomPill: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.surfaceBorder, borderRadius: radii.pill, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, minWidth: 44, alignItems: 'center' },
  // Slimmer than the room pill so it overlaps the top seat's head as little as
  // possible, and wide enough that the text is never cut short.
  tournamentPill: { flexShrink: 1, maxWidth: '68%', paddingVertical: 4 },
  roomText: { ...type.label, color: colors.onDarkSoft },
  // The gold win ring must not change the board's geometry, or every card
  // visibly jumps outward the moment a hand is won. The border is therefore
  // always present and merely changes colour.
  /*
   * Over the board rather than beside it, and translucent so the cards it
   * covers are still readable underneath. Three seconds is long enough to
   * land and short enough not to be in the way of a hand being played.
   */
  blindsUpBanner: {
    position: 'absolute', left: 0, right: 0, alignItems: 'center', justifyContent: 'center',
    zIndex: 25, paddingVertical: spacing.sm,
    backgroundColor: 'rgba(12,16,14,0.62)',
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.gold,
  },
  blindsUpText: {
    fontFamily: fonts.bold, fontSize: 34, letterSpacing: 2, color: colors.gold, textAlign: 'center',
  },
  blindsUpLevel: {
    fontFamily: fonts.semibold, fontSize: 16, color: colors.onDark, textAlign: 'center', marginTop: 2,
  },
  boardCardWrap: { marginHorizontal: 0, borderRadius: radii.sm + 2, borderWidth: 2, borderColor: 'transparent' },
  winRing: { position: 'absolute', top: -2, left: -2, borderWidth: 2, borderColor: colors.gold, borderRadius: radii.sm + 2 },
  /*
   * Out of the flow, so the cards stay on the table's centre line.
   *
   * These sat in the row as a sibling of the hole cards, so the moment a hand
   * name appeared it took width and shoved the cards to the right of centre.
   * It is the same fault as the bet pill resizing the pod and the pod sliding
   * the board: anything conditional that occupies layout space moves whatever
   * is next to it. Absolute means the label can come and go without the cards
   * knowing about it. Pinned top to bottom so it stays vertically centred
   * without needing to know how tall a card is.
   */
  handChip: { alignSelf: 'flex-start', backgroundColor: colors.surfaceAlt, borderRadius: radii.md, paddingHorizontal: spacing.sm, paddingVertical: 3, marginBottom: 6, marginLeft: 4, borderWidth: 1, borderColor: colors.surfaceBorderStrong },
  /*
   * The slot stretches, the label does not.
   *
   * Making the pill itself absolute and full height took it out of the flow,
   * which was the point, but stretched its background into a tall blob down
   * the side of the cards. Only this wrapper is full height, and it has no
   * background of its own, so the label sits vertically centred at its own
   * size and still costs the cards no width.
   */
  handChipSlot: { position: 'absolute', left: 0, top: 0, bottom: 0, justifyContent: 'center', zIndex: 2 },
  handChipText: { fontFamily: fonts.semibold, fontSize: 12, lineHeight: 15, color: colors.onDark, textAlign: 'center' },
  muckedChip: { alignSelf: 'flex-start', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.surfaceBorder, borderRadius: radii.pill, paddingHorizontal: spacing.md, paddingVertical: spacing.xs, marginBottom: 6 },
  muckedChipText: { fontFamily: fonts.medium, fontSize: 12, color: colors.onDarkSoft },
  friendsBanner: { marginHorizontal: spacing.lg, marginTop: spacing.sm, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.surfaceBorder, borderRadius: radii.md, paddingVertical: 6, paddingHorizontal: spacing.md },
  friendsBannerText: { fontFamily: fonts.medium, fontSize: 11, color: colors.onDarkSoft, textAlign: 'center' },
  // Wider than it looks: every point here is taken off the felt twice over,
  // once on each side, and the board is sized from what is left of the cloth.
  // The table still clears the screen edge, which is all this margin was for.
  tableArea: { marginTop: 0, marginHorizontal: 2, position: 'relative' },
  feltOval: { position: 'absolute', top: FELT_INSET, left: FELT_INSET, right: FELT_INSET, bottom: FELT_INSET, borderRadius: 200, borderWidth: FELT_RAIL, borderColor: colors.feltRail, overflow: 'hidden' },
  // top-lit sliver along the inside of the rail, the single light source
  railHighlight: { position: 'absolute', top: 0, left: 0, right: 0, height: '38%', borderTopLeftRadius: 190, borderTopRightRadius: 190, backgroundColor: colors.feltRailEdge, opacity: 0.35 },
  // inner shadow where the felt meets the rail, so the surface reads as recessed
  feltInner: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, borderRadius: 190, borderWidth: 14, borderColor: colors.feltInnerShadow, opacity: 0.55 },
  feltGlow: { position: 'absolute', alignSelf: 'center', top: '18%', width: 300, height: 300, borderRadius: 150, backgroundColor: colors.feltLight, opacity: 0.22 },
  centerZone: { position: 'absolute', left: 0, right: 0, alignItems: 'center', justifyContent: 'flex-start', gap: 6 },
  // Width is set per-render from SEAT_W: it has to match the width `seatPos`
  // positions the pod with, or the pod sits off-centre by half the difference.
  seatAbs: { position: 'absolute', alignItems: 'center' },
  humanSeatAbs: { position: 'absolute', left: 0, right: 0, bottom: 2, alignItems: 'center' },
  board: { flexDirection: 'row', alignItems: 'center' },
  // The board always occupies five slots so the cards never jump sideways as
  // streets are dealt. The empty ones therefore have to be *visible*, as shallow
  // recesses in the cloth, or a 3- or 4-card board reads as being off-centre.
  cardSlot: { borderRadius: radii.sm, borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)', backgroundColor: 'rgba(0,0,0,0.22)' },
  // A peeled card swings well outside its own bounds, so this row has to sit
  // above the controls or the action bar paints over the lifted corner.
  // The bottom margin is clearance for the turn clock. At `sm` the cards sat
  // close enough to "Your turn" on a small phone to read as covering it.
  humanCardRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.md, marginBottom: spacing.lg, minHeight: 142, zIndex: 41 },
  humanCards: { flexDirection: 'row', position: 'relative' },
  gearFab: { marginBottom: spacing.sm, alignSelf: 'flex-end', width: 36, height: 36, borderRadius: radii.pill, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.surfaceBorder, alignItems: 'center', justifyContent: 'center' },
  menuBackdrop: { flex: 1, backgroundColor: 'rgba(8,10,18,0.74)', alignItems: 'center', justifyContent: 'center', padding: spacing.lg },
  menuSheet: { width: '100%', maxWidth: 420, borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.surfaceBorderStrong, padding: spacing.lg, gap: spacing.xs },
  menuTitle: { fontFamily: fonts.bold, fontSize: 19, color: colors.onDark, marginBottom: spacing.xs },
  menuRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md, minHeight: 44, paddingVertical: 4 },
  menuRowLabel: { fontFamily: fonts.medium, fontSize: 15, color: colors.onDarkSoft, flexShrink: 1 },
  menuRowValue: { fontFamily: fonts.bold, fontSize: 15, color: colors.onDark },
  menuRowValueOn: { color: colors.green },
  menuValuePill: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0, maxWidth: 170, paddingLeft: spacing.md, paddingRight: spacing.sm, height: 34, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.surfaceBorderStrong, backgroundColor: colors.surfaceAlt },
  menuValuePillOn: { borderColor: colors.green },
  menuValueChevron: { fontFamily: fonts.bold, fontSize: 18, lineHeight: 20, color: colors.onDarkMuted },
  menuStepper: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  menuStepBtn: { width: 36, height: 36, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.surfaceBorderStrong, backgroundColor: colors.surfaceAlt, alignItems: 'center', justifyContent: 'center' },
  menuStepBtnOff: { opacity: 0.4 },
  menuStepText: { fontFamily: fonts.bold, fontSize: 20, lineHeight: 22, color: colors.onDark },
  menuStepValue: { fontFamily: fonts.bold, fontSize: 15, color: colors.onDark, minWidth: 64, textAlign: 'center', ...numeric },
  menuLabelWrap: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  menuPendingTag: { fontFamily: fonts.semibold, fontSize: 11, color: colors.gold, textTransform: 'uppercase', letterSpacing: 0.4 },
  menuNote: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 16, color: colors.onDarkMuted, marginTop: spacing.xs },
  // Capped so a long rule list cannot push the Close button off a short
  // phone, which is the same mistake the result card made.
  menuScroll: { maxHeight: 420 },
  menuMoreWrap: { position: 'absolute', left: 0, right: 0, bottom: 0, alignItems: 'center' },
  menuMoreFade: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 56 },
  menuMoreText: { fontFamily: fonts.semibold, fontSize: 12, color: colors.onDarkSoft, paddingBottom: 2 },
  /*
   * The label sits above the values rather than beside them. A row of value
   * pills needs the whole width of the sheet, and sharing it with a label
   * squeezed the pills until the three digit ones broke mid number.
   */
  menuNumberRow: { paddingVertical: spacing.xs, gap: 4 },
  menuChoices: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 2 },
  menuChoice: {
    minHeight: 34, borderRadius: radii.pill, backgroundColor: colors.surfaceAlt,
    borderWidth: 1, borderColor: colors.surfaceBorder,
    paddingHorizontal: spacing.md, paddingVertical: 6,
    alignItems: 'center', justifyContent: 'center',
  },
  menuChoiceOn: { backgroundColor: colors.green, borderColor: colors.green },
  menuChoiceText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.onDarkSoft },
  menuChoiceTextOn: { color: colors.onDark },
  menuSectionTitle: {
    fontFamily: fonts.bold, fontSize: 13, color: colors.onDarkMuted,
    marginTop: spacing.md, marginBottom: spacing.xs, letterSpacing: 0.4,
  },
  menuActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md, marginTop: spacing.md },
  exposeFab: { marginBottom: spacing.sm, alignSelf: 'flex-end', paddingHorizontal: spacing.md, height: 30, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.goldDeep, backgroundColor: 'rgba(214,180,92,0.22)', alignItems: 'center', justifyContent: 'center' },
  exposeFabText: { fontFamily: fonts.bold, fontSize: 12, color: colors.gold },
  exposeBtn: { minWidth: 70, height: 26, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.goldDeep, backgroundColor: 'rgba(214,180,92,0.18)', alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.sm },
  exposeBtnDone: { borderColor: colors.surfaceBorder, backgroundColor: colors.surface },
  exposeBtnText: { fontFamily: fonts.bold, fontSize: 11, color: colors.gold },
  exposeBtnTextDone: { color: colors.onDarkMuted },
  /*
   * Lifted clear of the turn timer.
   *
   * At `bottom: 6` the chat button sat on top of the countdown bar and the
   * "Your turn" line beneath the hole cards, so the one thing on screen with
   * a deadline on it was the thing being covered. The stack is anchored high
   * enough now that the timer always has the row to itself.
   */
  // Right aligned, not centred. The gear, Show and chat are different
  // widths, so centring them on a single anchor staggered their edges
  // and the column read as three unrelated buttons.
  // Low in the hero row, so the gear, Show and chat sit just above the turn
  // timer instead of floating halfway up the cards.
  emoteAnchor: { position: 'absolute', right: spacing.lg, bottom: 30, alignItems: 'flex-end' },
  seatRaised: { zIndex: 40, elevation: 40 },
  controls: { flex: 1, paddingHorizontal: spacing.lg, minHeight: 140, justifyContent: 'flex-end' },
  waiting: { alignItems: 'center', paddingVertical: spacing.lg },
  rebuyNotice: { fontFamily: fonts.semibold, fontSize: 14, color: colors.gold, textAlign: 'center', marginTop: spacing.xs },
  rebuyNoticeUrgent: { color: colors.red },
  rebuyAsk: { position: 'absolute', top: spacing.sm, left: spacing.lg, right: spacing.lg, zIndex: 60, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.goldDeep, borderRadius: radii.md, paddingVertical: spacing.sm, paddingHorizontal: spacing.md, gap: spacing.sm, ...shadows.panel },
  rebuyAskText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.onDark, textAlign: 'center' },
  rebuyAskButtons: { flexDirection: 'row', justifyContent: 'center', gap: spacing.sm },
  rebuyPickerHint: { fontFamily: fonts.medium, fontSize: 13, color: colors.onDarkSoft, marginBottom: spacing.sm },
  rebuyPickerStepper: { justifyContent: 'center', marginVertical: spacing.sm },
  rebuyPickerValue: { fontFamily: fonts.bold, fontSize: 26, color: colors.gold, minWidth: 120, textAlign: 'center', ...numeric },
  rebuyPickerPresets: { flexDirection: 'row', justifyContent: 'center', gap: spacing.sm, marginBottom: spacing.md },
  rebuyPickerActions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs },
  waitingText: { fontFamily: fonts.semibold, fontSize: 15, color: colors.onDarkSoft },
  // The theme's subheading, one step up from the 15pt status lines, so who the
  // table is waiting on reads at a glance. 18pt leaves "Waiting for " plus a
  // 16 character name inside an iPhone SE's 343pt column.
  waitingOnPlayer: { ...type.subheading, color: colors.onDark, textAlign: 'center' },
  // Most of the controls column, centred, rather than the width of "12s".
  waitingTimer: { alignSelf: 'stretch', paddingHorizontal: spacing.xl },
  // A run-out is the loudest moment in the hand, so its status line is the one
  // thing in this row that is allowed to shout.
  runoutText: { fontFamily: fonts.bold, fontSize: 17, color: colors.onDark, letterSpacing: 0.3 },
  foldedNote: { fontFamily: fonts.medium, fontSize: 12, color: colors.onDarkMuted, marginTop: spacing.xs },
  resultCard: { position: 'absolute', left: 0, right: 0, bottom: spacing.sm, marginHorizontal: spacing.lg, backgroundColor: colors.surface, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.surfaceBorder, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, zIndex: 40, ...shadows.panel },
  resultHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
  resultTitle: { fontFamily: fonts.bold, fontSize: 17, color: colors.onDark, textAlign: 'center' },
  // Who won what is the line people actually read at the end of a hand, so
  // it is sized to be read at a glance rather than squinted at.
  resultWinner: { fontFamily: fonts.bold, fontSize: 20, color: colors.onDark, textAlign: 'center', marginTop: 2, ...numeric },
  resultLine: { fontFamily: fonts.medium, fontSize: 15, color: colors.onDarkSoft, textAlign: 'center', marginTop: 2, ...numeric },
  runResultRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 2 },
  runResultTag: {
    fontFamily: fonts.bold,
    fontSize: 12,
    letterSpacing: 0.4,
    color: colors.gold,
    borderWidth: 1,
    borderColor: 'rgba(214,180,92,0.5)',
    borderRadius: radii.pill,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  coinRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5 },
  coin: { width: 17, height: 17, borderRadius: 8.5, backgroundColor: colors.gold, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.goldDeep },
  coinT: { fontFamily: fonts.bold, color: '#2A2210', fontSize: 11 },
  coinEarned: { fontFamily: fonts.bold, fontSize: 13, color: colors.gold, ...numeric },
  // Shrinkable, so the buttons below keep their full height whatever the
  // body contains.
  resultBody: { flexShrink: 1 },
  resultBodyContent: { paddingBottom: spacing.xs },
  nextRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  // The handle that says the panel can be swiped, and a tap target for
  // anyone who would rather not swipe.
  resultGrabber: { alignSelf: 'center', paddingVertical: 4, marginTop: -2, marginBottom: 2 },
  resultGrabberBar: { width: 40, height: 5, borderRadius: 3, backgroundColor: colors.surfaceBorder },
  nextBtn: { flex: 1 },
  // 44pt because that is the smallest target iOS considers reachable, and the
  // button is now a circle with no words to widen it.
  runVoteRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginTop: spacing.xs },
  runVoteCopy: { flex: 1 },
  runVoteTitle: { fontFamily: fonts.bold, fontSize: 16, color: colors.onDark },
  runVoteNote: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 16, color: colors.onDarkMuted, marginTop: 2 },
  notSeated: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl, gap: spacing.md },
  notSeatedTitle: { fontFamily: fonts.bold, fontSize: 20, color: colors.onDark, textAlign: 'center' },
  notSeatedBody: { fontFamily: fonts.regular, fontSize: 14, color: colors.onDarkSoft, textAlign: 'center', marginBottom: spacing.md },
  muckBtn: { width: 48, height: 48, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.surfaceBorder, backgroundColor: colors.surfaceAlt, alignItems: 'center', justifyContent: 'center' },
  adWrap: { paddingHorizontal: spacing.lg, paddingBottom: spacing.md, paddingTop: spacing.xs },
});
