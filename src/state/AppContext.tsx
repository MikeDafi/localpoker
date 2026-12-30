import React, { createContext, useContext, useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { Linking } from 'react-native';
import Constants from 'expo-constants';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { showAlert } from '../components/alertBus';
import { PalConfig, randomPal, normalizePal, palFromSeed } from '../avatar/palConfig';
import { GameSettings, DEFAULT_GAME_SETTINGS, normalizeSettings } from '../game/settings';
import { isCurrentSavedGameWrite, nextSavedGameWriteVersion } from '../game/savedGame';
import { friendRequestAlertKeys, freshFriendRequestForAlert } from '../game/friendRequestAlert';
import { absorbTable, pruneHistory, type OpponentHistory } from '../game/opponentHistory';
import { emptyCosmetics, migrateCosmetics, readCosmetics, type CosmeticsState } from '../game/cosmetics';
import { MAX_NAME_LENGTH, MIN_NAME_LENGTH, overNameCap, randomName } from '../game/playerName';
import {
  nextTutorialStep,
  resolveTutorialStatus,
  shouldStartTutorial,
  type TutorialEvent,
  type TutorialStatus,
  type TutorialStep,
} from '../game/tutorial';
import type { ObservedCounters } from '../game/observedStats';
import {
  Stats, HandResult, DEFAULT_STATS, applyHandResult, derivedStats as computeDerived, mergeStats,
} from '../game/stats';
import { sound } from '../services/sound';
import { installTextScaling, setLargeText } from '../theme/textScale';
import { setAppReduceMotion } from '../theme/motionPreference';
import { captureError } from '../services/telemetry';
import {
  acceptFriendRequest as acceptFirebaseFriendRequest,
  blockUser as blockFirebaseUser,
  deleteOnlineAccount,
  declineFriendRequest as declineFirebaseFriendRequest,
  isFirebaseConfigured,
  normalizeHandle,
  publishUserDirectory,
  removeFriendship,
  reportUser as reportFirebaseUser,
  sendFriendRequest,
  signOutFirebase,
  startPresence,
  subscribeFriendLive,
  subscribeSocialGraph,
  type BlockRecord,
  type FriendEdgeRecord,
  type FriendRequestRecord,
  type ReportContext,
  type SocialSnapshot,
} from '../services/firebase';
import { publicNameIssue } from '../moderation/contentFilter';
import {
  REPORT_EMAIL,
  REPORT_TIMEOUT_MS,
  buildReportEmail,
  reportMailtoUrl,
  withTimeout,
} from '../moderation/reportDelivery';
import { enablePushNotifications, disablePushNotifications } from '../services/pushSetup';
import {
  GUEST_ACCOUNT,
  accountBundleKey,
  isAccountBundleKey,
  restoreAccountBundle,
  type AccountBundle,
} from './accountBundle';

export interface Profile {
  id: string;
  name: string;
  pal: PalConfig;
  coins: number;
  xp: number;
}

/** A published Pal, or undefined when absent or unparseable. */
const parsePalJson = (palJson?: string): PalConfig | undefined => {
  if (!palJson) return undefined;
  try {
    return normalizePal(JSON.parse(palJson) as Partial<PalConfig>);
  } catch {
    // A corrupt record should show the old seeded avatar, not crash the list.
    return undefined;
  }
};

const profileHandleFallback = (profile: Profile): string => friendCodeFor(profile.id).toLowerCase();

/**
 * The name to publish. The profile name is what the player edits, so it wins;
 * `auth.handle` is only the last value the server confirmed, and preferring it
 * would make every rename publish the old name and quietly undo itself.
 */
const handleForDirectory = (auth: AuthState, profile: Profile): string =>
  normalizeHandle(profile.name) ?? normalizeHandle(auth.handle ?? '') ?? profileHandleFallback(profile);

const friendFromEdge = (edge: FriendEdgeRecord): Friend => ({
  id: edge.uid,
  uid: edge.uid,
  handle: edge.handle,
  name: edge.displayName,
  palSeed: edge.handle || edge.uid,
  online: false,
  status: 'Friends',
  friendshipStatus: 'accepted',
});

const friendFromRequest = (request: FriendRequestRecord): Friend => ({
  id: request.fromUid,
  uid: request.fromUid,
  handle: request.fromHandle,
  name: request.fromName,
  palSeed: request.fromHandle || request.fromUid,
  online: false,
  status: 'Friend request received',
  friendshipStatus: 'incoming',
});

const mergeSocialFriends = (current: Friend[], snapshot: SocialSnapshot): Friend[] => {
  const blockedUids = new Set(snapshot.blocked.map((blocked) => blocked.uid));
  const accepted = snapshot.accepted
    .filter((friend) => !blockedUids.has(friend.uid))
    .map(friendFromEdge);
  const incoming = snapshot.incoming
    .filter((request) => !blockedUids.has(request.fromUid))
    .filter((request) => !accepted.some((friend) => friend.uid === request.fromUid))
    .map(friendFromRequest);
  const remoteUids = new Set([
    ...accepted.map((friend) => friend.uid ?? friend.id),
    ...incoming.map((friend) => friend.uid ?? friend.id),
  ]);
  const pending = current.filter((friend) => {
    if (friend.friendshipStatus !== 'pending_outgoing') {
      return false;
    }
    return !remoteUids.has(friend.uid ?? friend.id);
  });

  return [...incoming, ...accepted, ...pending];
};

export interface AuthState {
  loggedIn: boolean;
  provider: 'guest' | 'apple' | 'google' | 'email' | null;
  handle: string | null;
}

export interface Friend {
  id: string;
  uid?: string;
  handle?: string;
  name: string;
  palSeed: string;
  /**
   * The friend's actual Pal, once they have published one. Absent for
   * friendships predating that, which keep falling back to the seeded avatar
   * derived from their handle.
   */
  pal?: PalConfig;
  online: boolean;
  status?: string;
  friendshipStatus?: 'accepted' | 'pending_outgoing' | 'incoming' | 'local';
}

export interface BlockedUser {
  uid: string;
  handle?: string;
  name: string;
  blockedAt: number;
}

export type { Stats, HandResult } from '../game/stats';

const PROFILE_KEY = '@pokerpals/profile';
const STATS_KEY = '@pokerpals/stats';
const AUTH_KEY = '@pokerpals/auth';
const FRIENDS_KEY = '@pokerpals/friends';
const SETTINGS_KEY = '@pokerpals/settings';
/** Set once the player has been asked about notifications, so it is asked only once. */
const PUSH_ASKED_KEY = '@pokerpals/pushAsked';
export const SAVED_GAME_KEY = '@pokerpals/savedgame';
const AGE_KEY = '@pokerpals/ageVerified';
const BLOCKS_KEY = '@pokerpals/blocks';
const OPPONENT_HISTORY_KEY = '@pokerpals/opponentHistory';
/**
 * Whether this device still owes its player the first-run tutorial.
 *
 * A device preference like the age gate rather than account data: it is
 * about whether the person holding the phone has been shown how to play, and
 * signing into another account does not make them forget.
 */
const TUTORIAL_KEY = '@pokerpals/tutorial';
/*
 * Written by the Store, read by the table.
 *
 * It lives here rather than inside StoreScreen because a bought felt has to
 * reach the felt, and a screen that is not mounted cannot tell anyone what is
 * equipped. The shape is read leniently on purpose: `resolveFelt` and
 * `resolveChips` already refuse anything unknown or unowned, so a stale id
 * from an older build is handled where it matters rather than guarded twice.
 */
const COSMETICS_KEY = '@localpoker/cosmetics';

/**
 * Which account the keys above currently hold. See `accountBundle.ts` for why
 * account data is keyed rather than stored once per device.
 *
 * Settings and age verification are deliberately excluded: those are device
 * preferences, not account data, and should survive a switch.
 */
const ACTIVE_ACCOUNT_KEY = '@pokerpals/activeAccount';

type Bundle = AccountBundle<Profile, Friend, BlockedUser, SavedGame>;

type ActionResult = { ok: boolean; reason?: string };

const blockedFromRecord = (record: BlockRecord): BlockedUser => ({
  uid: record.uid,
  handle: record.handle,
  name: record.displayName,
  blockedAt: record.createdAt,
});

const reportStorageError = (operation: string, key: string, error: unknown): void => {
  captureError(error, { tags: { area: 'async-storage', operation, key } });
};

function makeDefaultProfile(): Profile {
  const id = 'me-' + Math.random().toString(36).slice(2, 10);
  return { id, name: randomName(), pal: randomPal(), coins: 5000, xp: 0 };
}

/** A short, shareable friend code derived from a stable user id. */
export function friendCodeFor(id: string): string {
  let h = 5381;
  for (let i = 0; i < id.length; i++) h = ((h << 5) + h + id.charCodeAt(i)) >>> 0;
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) { out += chars[h % chars.length]; h = Math.floor(h / chars.length) + (i + 1) * 2654435761; h = h >>> 0; }
  return out;
}

export interface SavedGame {
  stateJson: string;
  settings: GameSettings;
  seed: number;
  roomCode?: string;
  handNumber: number;
  savedAt: number;
  /** Wall-clock time the current turn's countdown began, so resume can carry over remaining time. */
  turnStartedAt?: number;
  /** Host-published start time for tournament blind levels. */
  tournamentStartedAt?: number;
  /*
   * Set when the player chose to step away from an online table rather than
   * leave it.
   *
   * Going to the home screen is not leaving: the seat is still theirs, and if
   * they were hosting, the room is still theirs too. This is what tells
   * `isResumable` not to apply the staleness deadline meant for a player who
   * was dropped.
   */
  steppedAway?: boolean;
}

interface AppContextValue {
  ready: boolean;
  auth: AuthState;
  ageVerified: boolean;
  verifyAge: (birthYear: number) => { ok: boolean; reason?: string };
  profile: Profile;
  stats: Stats;
  friends: Friend[];
  settings: GameSettings;
  savedGame: SavedGame | null;
  blockedUsers: BlockedUser[];
  /**
   * Bumped when the Large Text scale changes. Nothing reads the value: it is
   * here so the context identity changes and every screen re-renders at the
   * new size.
   */
  textScaleTick: number;
  login: (
    provider: AuthState['provider'],
    options?: { accountKey?: string; name?: string; adoptCurrent?: boolean },
  ) => Promise<ActionResult>;
  logout: () => void;
  updateProfile: (patch: Partial<Profile>) => ActionResult;
  setPal: (pal: PalConfig) => void;
  addCoins: (n: number) => void;
  recordHand: (r: HandResult) => number;
  addFriend: (name: string) => Promise<ActionResult>;
  acceptFriendRequest: (id: string) => Promise<ActionResult>;
  declineFriendRequest: (id: string) => Promise<ActionResult>;
  removeFriend: (id: string) => void;
  blockUser: (uid: string, name: string, handle?: string) => Promise<ActionResult>;
  reportUser: (uid: string, name: string, context: ReportContext, roomCode?: string) => Promise<ActionResult>;
  deleteAccount: () => Promise<ActionResult>;
  isBlocked: (uid: string) => boolean;
  /** What opponents have done at tables before this one. */
  opponentHistory: OpponentHistory;
  /** What has been bought in the Store, and what is currently worn. */
  cosmetics: CosmeticsState;
  setCosmetics: (next: CosmeticsState | ((prev: CosmeticsState) => CosmeticsState)) => void;
  /** Fold a finished table's observations into that long view. */
  absorbObservedTable: (tableCounters: Record<string, ObservedCounters>) => void;
  updateSettings: (patch: Partial<GameSettings>) => void;
  resetStats: () => void;
  saveGame: (g: SavedGame) => void;
  clearSavedGame: () => void;
  /** The tutorial step on screen, or null when no tutorial is running. */
  tutorialStep: TutorialStep | null;
  /** Report what the player did. Moves the tutorial on only if it was this step's lesson. */
  noteTutorial: (event: TutorialEvent) => void;
  /** Start again from the table, from Settings. */
  startTutorial: () => void;
  /** Finished or skipped: either way it is never forced on this device again. */
  finishTutorial: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [auth, setAuth] = useState<AuthState>({ loggedIn: false, provider: null, handle: null });
  const [ageVerified, setAgeVerified] = useState(false);
  const [profile, setProfile] = useState<Profile>(makeDefaultProfile);
  const [stats, setStats] = useState<Stats>(DEFAULT_STATS);
  const [friends, setFriends] = useState<Friend[]>([]);
  const [settings, setSettings] = useState<GameSettings>(DEFAULT_GAME_SETTINGS);
  const [savedGame, setSavedGame] = useState<SavedGame | null>(null);
  const savedGameWriteVersion = useRef(0);
  const [blockedUsers, setBlockedUsers] = useState<BlockedUser[]>([]);
  // 'done' until hydrated, so nothing is started before storage has answered.
  const [tutorialStatus, setTutorialStatus] = useState<TutorialStatus>('done');
  // Null until the tutorial has moved past its first step or been replayed.
  const [chosenTutorialStep, setChosenTutorialStep] = useState<TutorialStep | null>(null);
  const activeAccount = useRef<string>(GUEST_ACCOUNT);
  const seenFriendRequestAlerts = useRef<Set<string>>(new Set());
  const friendRequestAlertsPrimed = useRef(false);

  useEffect(() => {
    (async () => {
      try {
        const [p, s, a, f, st, g, av, b, acct, oh, cos, tut] = await Promise.all([
          AsyncStorage.getItem(PROFILE_KEY), AsyncStorage.getItem(STATS_KEY),
          AsyncStorage.getItem(AUTH_KEY), AsyncStorage.getItem(FRIENDS_KEY),
          AsyncStorage.getItem(SETTINGS_KEY), AsyncStorage.getItem(SAVED_GAME_KEY),
          AsyncStorage.getItem(AGE_KEY), AsyncStorage.getItem(BLOCKS_KEY),
          AsyncStorage.getItem(ACTIVE_ACCOUNT_KEY), AsyncStorage.getItem(OPPONENT_HISTORY_KEY),
          AsyncStorage.getItem(COSMETICS_KEY), AsyncStorage.getItem(TUTORIAL_KEY),
        ]);
        activeAccount.current = acct || GUEST_ACCOUNT;
        /*
         * Each key parses on its own. They shared one try, so a single
         * corrupt value (a half-written saved game, say) skipped every key
         * after it, cosmetics included, and the app came up as if new. A bad
         * key is dropped and reported instead; everything else still loads.
         */
        const read = (raw: string | null, key: string): any => {
          if (!raw) return null;
          try {
            return JSON.parse(raw);
          } catch (error) {
            reportStorageError('parse-on-load', key, error);
            AsyncStorage.removeItem(key).catch(() => {});
            return null;
          }
        };
        const parsedProfile = read(p, PROFILE_KEY);
        if (parsedProfile) { const parsed = parsedProfile; setProfile({ ...makeDefaultProfile(), ...parsed, pal: normalizePal(parsed.pal) }); }
        else {
          // First launch on this device: commit the generated identity so
          // "Play as Guest" resolves to the same user on every future launch
          // (the merge above keeps this id stable once it's persisted).
          setProfile((prev) => {
            AsyncStorage.setItem(PROFILE_KEY, JSON.stringify(prev)).catch((error) => {
              reportStorageError('first-launch-profile-persist', PROFILE_KEY, error);
            });
            return prev;
          });
        }
        const parsedStats = read(s, STATS_KEY);
        if (parsedStats) setStats(mergeStats(parsedStats));
        const parsedAuth = read(a, AUTH_KEY);
        if (parsedAuth) setAuth(parsedAuth);
        const parsedFriends = read(f, FRIENDS_KEY);
        if (parsedFriends) setFriends(parsedFriends);
        const parsedSettings = read(st, SETTINGS_KEY);
        if (parsedSettings) setSettings(normalizeSettings(parsedSettings));
        const parsedGame = read(g, SAVED_GAME_KEY);
        // Settings normalized like every other load: a game saved by an older
        // build lacks newer fields, and the tournament ladder computed NaN.
        if (parsedGame) setSavedGame({ ...parsedGame, settings: normalizeSettings(parsedGame.settings) });
        if (av === 'true') setAgeVerified(true);
        const parsedBlocks = read(b, BLOCKS_KEY);
        if (parsedBlocks) setBlockedUsers(parsedBlocks);
        const parsedHistory = read(oh, OPPONENT_HISTORY_KEY);
        if (parsedHistory) setOpponentHistory(parsedHistory);
        // Read straight from storage rather than from state, which has not
        // settled yet, so an existing player's history is seen on this launch.
        const storedProfile = parsedProfile as Partial<Profile> | null;
        const storedAuth = parsedAuth as Partial<AuthState> | null;
        const tutorial = resolveTutorialStatus({
          stored: tut,
          hadProfile: !!storedProfile,
          signedIn: !!storedAuth?.loggedIn,
          handsPlayed: parsedStats ? mergeStats(parsedStats).handsPlayed : 0,
          xp: storedProfile?.xp ?? 0,
          hasSavedGame: !!g && g !== 'null',
        });
        setTutorialStatus(tutorial);
        if (tutorial !== tut) {
          AsyncStorage.setItem(TUTORIAL_KEY, tutorial).catch((error) => {
            reportStorageError('resolve-tutorial', TUTORIAL_KEY, error);
          });
        }
        const readCloset = readCosmetics(cos);
        const migratedCloset = migrateCosmetics(readCloset, { grantLegacyEmojiEmotes: false });
        setCosmeticsState(migratedCloset);
        if (migratedCloset !== readCloset || !cos) {
          AsyncStorage.setItem(COSMETICS_KEY, JSON.stringify(migratedCloset)).catch((error) => {
            reportStorageError('migrate-cosmetics', COSMETICS_KEY, error);
          });
        }
      } catch (error) {
        captureError(error, { tags: { area: 'async-storage', operation: 'hydrate-app-state' } });
      }
      setReady(true);
    })();
  }, []);

  useEffect(() => {
    sound.configure({
      enabled: settings.soundEnabled,
      volume: settings.soundVolume / 100,
      chipSound: settings.chipSound,
    });
  }, [settings.soundEnabled, settings.soundVolume, settings.chipSound]);

  /**
   * Large Text is a global scale rather than a prop, so nothing re-renders on
   * its own when it changes. Bumping a counter that rides along in the context
   * value is what pushes the new size out to every screen reading `useApp`.
   */
  const [textScaleTick, setTextScaleTick] = useState(0);
  useEffect(() => {
    installTextScaling();
    if (setLargeText(settings.largeText)) setTextScaleTick((n) => n + 1);
  }, [settings.largeText]);

  // Reduce Motion has to reach presentational components that never see the
  // settings object, so it is published rather than passed.
  useEffect(() => {
    setAppReduceMotion(settings.reduceMotion || settings.animationSpeed === 'off');
  }, [settings.reduceMotion, settings.animationSpeed]);

  /** The social lists as last written to storage, to skip identical writes. */
  const savedSocial = useRef<{ blocked?: string; friends?: string }>({});
  const persist = useCallback((key: string, value: unknown) => {
    AsyncStorage.setItem(key, JSON.stringify(value)).catch((error) => {
      reportStorageError('persist', key, error);
    });
  }, []);

  const persistProfile = useCallback((next: Profile) => { setProfile(next); persist(PROFILE_KEY, next); }, [persist]);
  const persistStats = useCallback((next: Stats) => { setStats(next); persist(STATS_KEY, next); }, [persist]);
  const persistAuth = useCallback((next: AuthState) => { setAuth(next); persist(AUTH_KEY, next); }, [persist]);
  const persistFriends = useCallback((next: Friend[]) => { setFriends(next); persist(FRIENDS_KEY, next); }, [persist]);
  const persistBlocked = useCallback((next: BlockedUser[]) => { setBlockedUsers(next); persist(BLOCKS_KEY, next); }, [persist]);

  const publishDirectory = useCallback(async (nextAuth: AuthState, nextProfile: Profile): Promise<string | null> => {
    if (!nextAuth.loggedIn || !isFirebaseConfigured()) {
      return null;
    }

    const desiredHandle = handleForDirectory(nextAuth, nextProfile);
    const palJson = JSON.stringify(nextProfile.pal);
    let result = await publishUserDirectory(desiredHandle, desiredHandle, palJson);
    // Only fall back to a generated name when there is no name to keep. Doing
    // it after a rejected rename would rename the player to a friend code just
    // because the name they asked for was taken.
    if (!result.ok && !result.nameTaken && desiredHandle !== profileHandleFallback(nextProfile)) {
      const fallback = profileHandleFallback(nextProfile);
      result = await publishUserDirectory(fallback, fallback, palJson);
    }
    // The server is the authority on which name you actually hold, so the
    // confirmed one is written back to both places the app reads it from.
    // There is only one name now; `auth.handle` is its claim record.
    if (result.ok && result.handle) {
      if (nextAuth.handle !== result.handle) {
        persistAuth({ ...nextAuth, handle: result.handle });
      }
      if (nextProfile.name !== result.handle) {
        persistProfile({ ...nextProfile, name: result.handle });
      }
      return result.handle;
    }

    // A rejected rename leaves the player showing a name nobody can find them
    // by, so put back the one they actually still hold.
    if (!result.ok && result.nameTaken && nextAuth.handle && nextProfile.name !== nextAuth.handle) {
      persistProfile({ ...nextProfile, name: nextAuth.handle });
    }
    return null;
  }, [persistAuth, persistProfile]);

  /**
   * Park the outgoing account's local data and restore the incoming account's.
   *
   * Without this, signing out of one Google account and into another left the
   * first account's name, Pal, coins, stats and friends in place, so the second
   * account inherited them and then overwrote the name.
   */
  const switchAccount = useCallback(async (
    nextAccount: string,
  ): Promise<{ bundle: Bundle; isNew: boolean } | null> => {
    const current = activeAccount.current;
    if (current === nextAccount) return null;

    try {
      const outgoing: Bundle = { profile, stats, friends, blockedUsers, savedGame };
      await AsyncStorage.setItem(accountBundleKey(current), JSON.stringify(outgoing));

      const stored = await AsyncStorage.getItem(accountBundleKey(nextAccount));
      const incoming = restoreAccountBundle<Profile, Friend, BlockedUser, SavedGame>(stored, {
        makeProfile: makeDefaultProfile,
        mergeStats,
        normalizePal,
        defaultStats: DEFAULT_STATS,
      });

      activeAccount.current = nextAccount;
      setProfile(incoming.profile);
      setStats(incoming.stats);
      setFriends(incoming.friends);
      setBlockedUsers(incoming.blockedUsers);
      setSavedGame(incoming.savedGame);

      await AsyncStorage.multiSet([
        [ACTIVE_ACCOUNT_KEY, nextAccount],
        [PROFILE_KEY, JSON.stringify(incoming.profile)],
        [STATS_KEY, JSON.stringify(incoming.stats)],
        [FRIENDS_KEY, JSON.stringify(incoming.friends)],
        [BLOCKS_KEY, JSON.stringify(incoming.blockedUsers)],
        [SAVED_GAME_KEY, JSON.stringify(incoming.savedGame)],
      ]);
      return { bundle: incoming, isNew: stored === null };
    } catch (error) {
      captureError(error, { tags: { area: 'async-storage', operation: 'switch-account' } });
      return null;
    }
  }, [blockedUsers, friends, profile, savedGame, stats]);

  /**
   * Take the data currently on screen with you into a new account key.
   *
   * Used when a guest signs in with Google and Firebase *linked* the anonymous
   * user rather than swapping it: the uid is unchanged, so the coins, stats,
   * Pal and name the guest just built up belong to this account. Parking them
   * under the guest key and starting fresh, which is what a plain switch would
   * do, silently threw all of it away.
   */
  const adoptAccount = useCallback(async (nextAccount: string): Promise<void> => {
    const current = activeAccount.current;
    if (current === nextAccount) return;

    try {
      activeAccount.current = nextAccount;
      await AsyncStorage.setItem(ACTIVE_ACCOUNT_KEY, nextAccount);
      // The old key's parked copy is stale now that this data has moved.
      await AsyncStorage.removeItem(accountBundleKey(current));
    } catch (error) {
      captureError(error, { tags: { area: 'async-storage', operation: 'adopt-account' } });
    }
  }, []);

  const login = useCallback(async (
    provider: AuthState['provider'],
    options: { accountKey?: string; name?: string; adoptCurrent?: boolean } = {},
  ): Promise<ActionResult> => {
    const requested = options.name?.trim();
    const requestedHandle = requested ? normalizeHandle(requested) : null;
    if (requested && (!requestedHandle || requestedHandle.length > MAX_NAME_LENGTH)) {
      return { ok: false, reason: `Choose a name using ${MIN_NAME_LENGTH} to ${MAX_NAME_LENGTH} letters, numbers, or underscores.` };
    }

    const nextAccount = options.accountKey || GUEST_ACCOUNT;
    let baseProfile = profile;
    // A brand new account is the only one that should take the suggested name.
    // An account that already exists keeps the name it has, so signing in
    // never renames anybody.
    let isNewAccount = false;
    if (options.adoptCurrent) {
      await adoptAccount(nextAccount);
    } else {
      // Swap in this account's own data first, so the name resolved below is
      // written against the right account rather than the previous one's.
      const switched = await switchAccount(nextAccount);
      if (switched) {
        baseProfile = switched.bundle.profile;
        isNewAccount = switched.isNew;
      }
    }

    const suggested = normalizeHandle(requested ?? '');
    const existing = normalizeHandle(baseProfile.name);
    const name = (isNewAccount ? suggested ?? existing : existing ?? suggested)
      ?? profileHandleFallback(baseProfile);

    const nextProfile = { ...baseProfile, name };
    const nextAuth = { loggedIn: true, provider, handle: name };
    persistAuth(nextAuth);
    persistProfile(nextProfile);
    publishDirectory(nextAuth, nextProfile).catch((error) => {
      captureError(error, { tags: { area: 'firebase-friends', operation: 'login-publish-directory' } });
    });
    return { ok: true };
  }, [adoptAccount, persistAuth, persistProfile, profile, publishDirectory, switchAccount]);

  /**
   * The identity last written to the directory.
   *
   * The effect below depends on the whole profile object, and `recordHand`
   * replaces that object after every hand to bump coins and XP. Without this
   * guard each hand fired a read, a transaction and a write against a record
   * whose contents had not changed, which is pure quota burn on the free tier.
   */
  const publishedIdentity = useRef<string | null>(null);

  useEffect(() => {
    if (!ready || !auth.loggedIn) {
      return;
    }

    const identity = [
      activeAccount.current,
      auth.handle ?? '',
      profile.name,
      // Redesigning a Pal has to republish, or friends keep seeing the old one.
      JSON.stringify(profile.pal),
    ].join('|');
    if (publishedIdentity.current === identity) {
      return;
    }
    publishedIdentity.current = identity;

    publishDirectory(auth, profile).catch((error) => {
      publishedIdentity.current = null;
      captureError(error, { tags: { area: 'firebase-friends', operation: 'profile-publish-directory' } });
    });
  }, [auth, profile, publishDirectory, ready]);

  useEffect(() => {
    if (!ready || !auth.loggedIn || !isFirebaseConfigured()) {
      seenFriendRequestAlerts.current = new Set();
      friendRequestAlertsPrimed.current = false;
      return undefined;
    }

    return subscribeSocialGraph((snapshot) => {
      const alertKeys = friendRequestAlertKeys(snapshot);
      if (friendRequestAlertsPrimed.current) {
        const request = freshFriendRequestForAlert(snapshot, seenFriendRequestAlerts.current);
        if (request) {
          showAlert('New friend request', `@${request.fromHandle} wants to play poker with you.`);
        }
      } else {
        friendRequestAlertsPrimed.current = true;
      }
      seenFriendRequestAlerts.current = alertKeys;

      /*
       * Saved and set only when they changed. Every social update, a friend's
       * presence dot included, rewrote both lists to storage and handed every
       * screen reading them a new array to redraw for.
       */
      const nextBlocked = snapshot.blocked.map(blockedFromRecord);
      const blockedKey = JSON.stringify(nextBlocked);
      if (blockedKey !== savedSocial.current.blocked) {
        savedSocial.current.blocked = blockedKey;
        persist(BLOCKS_KEY, nextBlocked);
        setBlockedUsers(nextBlocked);
      }
      setFriends((prev) => {
        const next = mergeSocialFriends(prev, snapshot);
        const friendsKey = JSON.stringify(next);
        if (friendsKey !== savedSocial.current.friends) {
          savedSocial.current.friends = friendsKey;
          persist(FRIENDS_KEY, next);
        }
        return friendsKey === JSON.stringify(prev) ? prev : next;
      });
    });
    // The subscription belongs to one account, so it has to be torn down and
    // rebuilt when the account changes, not only when login state flips.
  }, [auth.handle, auth.loggedIn, persist, ready]);

  // Publish our own presence for as long as someone is signed in, so friends
  // can see a live dot rather than the permanent gray one they had before.
  useEffect(() => {
    if (!ready || !auth.loggedIn || !isFirebaseConfigured()) return undefined;
    return startPresence();
  }, [auth.loggedIn, ready]);

  /**
   * Friends' presence, merged into the friend list on read.
   *
   * Keyed on the uid *set* rather than the friend objects: the objects are
   * replaced whenever anything about a friend changes, and re-subscribing on
   * each of those would tear down and rebuild every listener for nothing.
   */
  const [live, setLive] = useState<Record<string, import('../services/firebase').FriendLive>>({});
  const friendUidKey = useMemo(
    () => friends.map((f) => f.uid ?? f.id).filter(Boolean).sort().join(','),
    [friends],
  );

  useEffect(() => {
    if (!ready || !auth.loggedIn || !isFirebaseConfigured() || !friendUidKey) {
      setLive({});
      return undefined;
    }
    return subscribeFriendLive(friendUidKey.split(','), setLive);
  }, [auth.loggedIn, friendUidKey, ready]);

  /**
   * The friend list as it is right now, rather than as it was when the edge
   * was written. A friend can rename themselves or redesign their Pal at any
   * time, and neither reaches into our copy of the edge, so the live directory
   * values win where they exist.
   */
  const friendsWithPresence = useMemo(
    () => friends.map((f) => {
      const it = live[f.uid ?? f.id];
      if (!it) return { ...f, online: false };
      return {
        ...f,
        online: it.online,
        name: it.displayName || f.name,
        pal: parsePalJson(it.palJson),
      };
    }),
    [friends, live],
  );

  /*
   * Ask about notifications once, after signing in.
   *
   * Notifications were opt in from a Settings toggle almost nobody opened, so
   * a friend invited to a table while out of the app was never told: with no
   * token there was nobody to send to. Turning the toggle on once raises the
   * system prompt; declining it switches the toggle back off below, and the
   * question is never asked again either way.
   */
  useEffect(() => {
    if (!ready || !auth.loggedIn || settings.pushNotifications) return;
    let active = true;
    AsyncStorage.getItem(PUSH_ASKED_KEY).then((asked) => {
      if (!active || asked) return;
      AsyncStorage.setItem(PUSH_ASKED_KEY, '1').catch(() => {});
      setSettings((prev) => {
        if (prev.pushNotifications) return prev;
        const next = { ...prev, pushNotifications: true };
        persist(SETTINGS_KEY, next);
        return next;
      });
    }).catch(() => {});
    return () => { active = false; };
  }, [auth.loggedIn, persist, ready, settings.pushNotifications]);

  /**
   * Keep the push token in step with the toggle.
   *
   * The token is the capability, so turning the setting off has to remove it,
   * not merely stop reading it. A permission the player declined at the system
   * level also switches the setting back off, so the UI never claims to be
   * notifying when it cannot.
   */
  useEffect(() => {
    if (!ready || !auth.loggedIn) return;
    let active = true;
    if (settings.pushNotifications) {
      enablePushNotifications().then((result) => {
        if (!active || result.ok) return;
        if (result.reason === 'denied' || result.reason === 'unsupported') {
          setSettings((prev) => {
            if (!prev.pushNotifications) return prev;
            const next = { ...prev, pushNotifications: false };
            persist(SETTINGS_KEY, next);
            return next;
          });
        }
      });
    } else {
      void disablePushNotifications();
    }
    return () => { active = false; };
  }, [auth.loggedIn, persist, ready, settings.pushNotifications]);

  const verifyAge = useCallback((birthYear: number): { ok: boolean; reason?: string } => {
    const year = Number(birthYear);
    const now = new Date().getFullYear();
    if (!Number.isInteger(year) || year < 1900 || year > now) {
      return { ok: false, reason: 'Enter a valid birth year.' };
    }
    if (now - year < 18) {
      return { ok: false, reason: 'You must be 18 or older to play.' };
    }
    setAgeVerified(true);
    AsyncStorage.setItem(AGE_KEY, 'true').catch((error) => {
      reportStorageError('persist-age-verification', AGE_KEY, error);
    });
    return { ok: true };
  }, []);

  const logout = useCallback(() => {
    // Drop the Firebase session too. Leaving it signed in would keep the next
    // "Play as Guest" writing to the account that just signed out.
    void disablePushNotifications();
    signOutFirebase().catch((error) => {
      captureError(error, { tags: { area: 'firebase-auth', operation: 'logout-sign-out' } });
    });
    // Park this account's data under its own key and bring the guest's back,
    // so the next account to sign in does not inherit this one's name, Pal,
    // coins, stats or friends.
    switchAccount(GUEST_ACCOUNT).catch((error) => {
      captureError(error, { tags: { area: 'async-storage', operation: 'logout-switch-account' } });
    });
    persistAuth({ loggedIn: false, provider: null, handle: null });
  }, [persistAuth, switchAccount]);

  const updateProfile = useCallback((patch: Partial<Profile>): ActionResult => {
    if (typeof patch.name === 'string') {
      const raw = patch.name.trim();
      const issue = publicNameIssue(raw, 'name');
      if (issue) {
        return { ok: false, reason: issue };
      }
      // One name, and it doubles as the handle other players add you by, so it
      // has to satisfy the same rules the handle claim does.
      const name = normalizeHandle(raw);
      // A new name is held to the nine-character cap. Saving the name you
      // already have is not a new name: a player holding a longer one from
      // before the cap keeps it, rather than being told to pick another
      // every time the field loses focus.
      if (!name || overNameCap(name, profile.name)) {
        return { ok: false, reason: `Choose a name using ${MIN_NAME_LENGTH} to ${MAX_NAME_LENGTH} letters, numbers, or underscores.` };
      }
      persistProfile({ ...profile, ...patch, name });
      return { ok: true };
    }
    persistProfile({ ...profile, ...patch });
    return { ok: true };
  }, [profile, persistProfile]);
  const setPal = useCallback((pal: PalConfig) => persistProfile({ ...profile, pal: normalizePal(pal) }), [profile, persistProfile]);
  const addCoins = useCallback((n: number) => persistProfile({ ...profile, coins: Math.max(0, profile.coins + n) }), [profile, persistProfile]);

  const recordHand = useCallback((r: HandResult): number => {
    const { stats: nextStats, coinsEarned } = applyHandResult(stats, { ...r, at: r.at ?? Date.now() });
    persistStats(nextStats);
    persistProfile({
      ...profile,
      coins: Math.max(0, profile.coins + coinsEarned),
      xp: profile.xp + Math.max(0, coinsEarned),
    });
    return coinsEarned;
  }, [stats, profile, persistStats, persistProfile]);

  const addFriend = useCallback(async (name: string): Promise<{ ok: boolean; reason?: string }> => {
    const trimmed = name.trim().replace(/\s+/g, ' ');
    if (trimmed.length < 2) {
      return { ok: false, reason: "Enter your friend's handle." };
    }
    if (trimmed.length > 24) {
      return { ok: false, reason: 'That handle is too long.' };
    }
    if (trimmed.toLowerCase() === profile.name.trim().toLowerCase()) {
      return { ok: false, reason: "That's you!" };
    }
    const handle = normalizeHandle(trimmed);
    if (!handle) {
      return { ok: false, reason: 'Handles use 3 to 20 letters, numbers, or underscores.' };
    }
    if (handle === handleForDirectory(auth, profile)) {
      return { ok: false, reason: "That's you!" };
    }
    if (friends.some((f) => f.name.trim().toLowerCase() === trimmed.toLowerCase() || f.handle === handle)) {
      return { ok: false, reason: `${trimmed} is already in your crew.` };
    }
    if (!auth.loggedIn) {
      return { ok: false, reason: 'Sign in or play as guest before adding online friends.' };
    }
    if (!isFirebaseConfigured()) {
      return {
        ok: false,
        reason: 'Online friend requests need Firebase setup. Share room codes manually for now.',
      };
    }

    const ownHandle = await publishDirectory(auth, profile);
    if (!ownHandle) {
      return { ok: false, reason: 'Could not publish your handle. Try again in a moment.' };
    }
    const result = await sendFriendRequest(handle, profile.name, ownHandle);
    if (!result.ok || !result.toUid || !result.handle || !result.displayName) {
      return { ok: false, reason: result.reason || 'Could not send that friend request.' };
    }

    const friend: Friend = {
      id: result.toUid,
      uid: result.toUid,
      handle: result.handle,
      name: result.displayName,
      palSeed: result.handle,
      online: false,
      status: 'Request sent · pending',
      friendshipStatus: 'pending_outgoing',
    };
    persistFriends([friend, ...friends]);
    return { ok: true };
  }, [auth, friends, persistFriends, profile, publishDirectory]);

  const acceptFriendRequest = useCallback(async (id: string): Promise<{ ok: boolean; reason?: string }> => {
    const result = await acceptFirebaseFriendRequest(id);
    if (!result.ok) {
      return { ok: false, reason: result.reason || 'Could not accept that friend request.' };
    }
    return { ok: true };
  }, []);

  const declineFriendRequest = useCallback(async (id: string): Promise<{ ok: boolean; reason?: string }> => {
    const result = await declineFirebaseFriendRequest(id);
    if (!result.ok) {
      return { ok: false, reason: result.reason || 'Could not decline that friend request.' };
    }
    persistFriends(friends.filter((friend) => friend.id !== id));
    return { ok: true };
  }, [friends, persistFriends]);

  const removeFriend = useCallback((id: string) => {
    const friend = friends.find((candidate) => candidate.id === id);
    persistFriends(friends.filter((f) => f.id !== id));
    if (friend?.friendshipStatus === 'accepted' && friend.uid) {
      removeFriendship(friend.uid).catch((error) => {
        captureError(error, { tags: { area: 'firebase-friends', operation: 'remove-friendship' } });
      });
    }
  }, [friends, persistFriends]);

  const isBlocked = useCallback((uid: string): boolean =>
    blockedUsers.some((blocked) => blocked.uid === uid), [blockedUsers]);

  const blockUser = useCallback(async (uid: string, name: string, handle?: string): Promise<ActionResult> => {
    if (!uid || uid === profile.id) {
      return { ok: false, reason: "You can't block yourself." };
    }

    if (auth.loggedIn && isFirebaseConfigured()) {
      const remote = await blockFirebaseUser(uid, name, handle);
      if (!remote.ok) {
        return { ok: false, reason: remote.reason || 'Could not block that player.' };
      }
    }

    const nextBlocked: BlockedUser = {
      uid,
      handle,
      name: name.trim() || 'Blocked player',
      blockedAt: Date.now(),
    };
    persistBlocked([nextBlocked, ...blockedUsers.filter((blocked) => blocked.uid !== uid)]);
    persistFriends(friends.filter((friend) => (friend.uid ?? friend.id) !== uid));
    return {
      ok: true,
      reason: auth.loggedIn && isFirebaseConfigured() ? undefined : 'Blocked locally. Online blocking needs Firebase setup.',
    };
  }, [auth.loggedIn, blockedUsers, friends, persistBlocked, persistFriends, profile.id]);

  const reportUser = useCallback(async (
    uid: string,
    name: string,
    context: ReportContext,
    roomCode?: string,
  ): Promise<ActionResult> => {
    if (!uid || uid === profile.id) {
      return { ok: false, reason: "You can't report yourself." };
    }

    /*
     * The database write is best effort and strictly bounded.
     *
     * It used to be awaited unbounded, and a Realtime Database write does not
     * reject when the device is offline: the SDK queues it and the promise
     * settles only once a server acknowledges it. So this call never
     * returned, the confirmation alert after it never ran, and the player was
     * left on a frozen screen having just tried to report something
     * offensive. See `src/moderation/reportDelivery.ts`.
     */
    if (auth.loggedIn && isFirebaseConfigured()) {
      const remote = await withTimeout(
        reportFirebaseUser(uid, name, context, roomCode).catch(() => ({ ok: false as const })),
        REPORT_TIMEOUT_MS,
        { ok: false as const },
      );
      if (!remote.ok) {
        captureError(new Error('report-not-acknowledged'), {
          tags: { area: 'moderation', operation: 'report-user' },
        });
      }
    }

    /*
     * The email is what actually reaches a human. Reports were being filed
     * into a database node with no reader, so nothing happened to anyone
     * reported. Composing on the device also means the report survives the
     * app having no backend moderation at all.
     */
    const email = buildReportEmail({
      reportedName: name,
      context,
      roomCode,
      reporterHandle: auth.handle ?? undefined,
      reportedUid: uid,
      reporterUid: profile.id,
      appVersion: Constants.expoConfig?.version,
    });
    const url = reportMailtoUrl(email);
    const opened = await Linking.canOpenURL(url)
      .then((can) => (can ? Linking.openURL(url).then(() => true) : false))
      .catch(() => false);

    return opened
      ? { ok: true }
      : {
        ok: true,
        reason: `Report logged. To add detail, email ${REPORT_EMAIL}.`,
      };
  }, [auth.loggedIn, auth.handle, profile.id]);

  const clearLocalAccountData = useCallback(async (): Promise<void> => {
    const nextProfile = makeDefaultProfile();
    setAuth({ loggedIn: false, provider: null, handle: null });
    setProfile(nextProfile);
    setStats(DEFAULT_STATS);
    setFriends([]);
    setBlockedUsers([]);
    setSavedGame(null);
    // Deleting an account has to take the parked per-account copies with it,
    // or the data would come back the moment that account signed in again.
    const parked = (await AsyncStorage.getAllKeys()).filter(isAccountBundleKey);
    activeAccount.current = GUEST_ACCOUNT;
    await AsyncStorage.multiRemove([
      PROFILE_KEY,
      STATS_KEY,
      AUTH_KEY,
      FRIENDS_KEY,
      SAVED_GAME_KEY,
      BLOCKS_KEY,
      ACTIVE_ACCOUNT_KEY,
      ...parked,
    ]);
  }, []);

  const deleteAccount = useCallback(async (): Promise<ActionResult> => {
    let remoteReason: string | undefined;
    if (auth.loggedIn && isFirebaseConfigured()) {
      const remote = await deleteOnlineAccount({
        knownFriendUids: friends
          .map((friend) => friend.uid ?? friend.id)
          .filter(Boolean),
        knownOutgoingRequestUids: friends
          .filter((friend) => friend.friendshipStatus === 'pending_outgoing')
          .map((friend) => friend.uid ?? friend.id)
          .filter(Boolean),
        knownRoomCodes: savedGame?.roomCode ? [savedGame.roomCode] : [],
      });
      if (!remote.ok) {
        return { ok: false, reason: remote.reason || 'Could not delete online account data.' };
      }
      remoteReason = remote.reason;
    } else if (!isFirebaseConfigured()) {
      remoteReason = 'Firebase is not configured, so only local account data was deleted.';
    }

    await clearLocalAccountData();
    return { ok: true, reason: remoteReason };
  }, [auth.loggedIn, clearLocalAccountData, friends, savedGame?.roomCode]);

  const updateSettings = useCallback((patch: Partial<GameSettings>) => {
    const next = normalizeSettings({ ...settings, ...patch });
    setSettings(next);
    persist(SETTINGS_KEY, next);
  }, [settings, persist]);

  const resetStats = useCallback(() => persistStats(DEFAULT_STATS), [persistStats]);

  const saveGame = useCallback((g: SavedGame) => {
    const writeVersion = nextSavedGameWriteVersion(savedGameWriteVersion.current);
    savedGameWriteVersion.current = writeVersion;
    setSavedGame(g);
    AsyncStorage.setItem(SAVED_GAME_KEY, JSON.stringify(g))
      .then(() => {
        if (isCurrentSavedGameWrite(writeVersion, savedGameWriteVersion.current)) return;
        /*
         * AsyncStorage writes cannot be cancelled once dispatched. If a clear
         * happened while this write was in flight, remove the stale value after
         * it lands so the persisted state still matches the in-memory clear.
         */
        AsyncStorage.removeItem(SAVED_GAME_KEY).catch((error) => {
          reportStorageError('clear-stale-saved-game-write', SAVED_GAME_KEY, error);
        });
      })
      .catch((error) => {
        reportStorageError('persist', SAVED_GAME_KEY, error);
      });
  }, []);

  const clearSavedGame = useCallback(() => {
    savedGameWriteVersion.current = nextSavedGameWriteVersion(savedGameWriteVersion.current);
    setSavedGame(null);
    AsyncStorage.removeItem(SAVED_GAME_KEY).catch((error) => {
      reportStorageError('clear-saved-game', SAVED_GAME_KEY, error);
    });
  }, []);

  /**
   * What opponents have done at previous tables.
   *
   * Kept beside the live observations rather than inside them: the live ones
   * describe the table in front of you and reset with it, which is the point
   * of them, so the long view needs somewhere of its own to live.
   */
  const [opponentHistory, setOpponentHistory] = useState<OpponentHistory>({});
  const [cosmetics, setCosmeticsState] = useState<CosmeticsState>(emptyCosmetics);

  // Takes an updater as well as a value, because buying and equipping both
  // read the current closet to produce the next one.
  const setCosmetics = useCallback((next: CosmeticsState | ((prev: CosmeticsState) => CosmeticsState)) => {
    setCosmeticsState((prev) => {
      const resolved = typeof next === 'function' ? next(prev) : next;
      persist(COSMETICS_KEY, resolved);
      return resolved;
    });
  }, [persist]);

  const absorbObservedTable = useCallback((tableCounters: Record<string, ObservedCounters>) => {
    setOpponentHistory((prev) => {
      const next = pruneHistory(absorbTable(prev, tableCounters));
      if (next === prev) return prev;
      persist(OPPONENT_HISTORY_KEY, next);
      return next;
    });
  }, [persist]);

  /*
   * The step on screen. Derived rather than set by an effect when a new
   * player first signs in, so the navigator already knows to open on the
   * practice table in the same render that takes it past the sign in screen,
   * instead of drawing the menu for a frame and then jumping.
   *
   * Any play history stops it starting, which matters at sign in: that can
   * restore an account's stats onto a device that had only seen the age gate.
   * The stored flag then settles to done on the next launch.
   */
  const tutorialStep = chosenTutorialStep ?? (ready && shouldStartTutorial({
    handsPlayed: stats.handsPlayed,
    xp: profile.xp,
    hasSavedGame: !!savedGame,
    status: tutorialStatus,
    signedIn: auth.loggedIn,
    running: false,
  }) ? 'peel' : null);

  const finishTutorial = useCallback(() => {
    setChosenTutorialStep(null);
    setTutorialStatus('done');
    AsyncStorage.setItem(TUTORIAL_KEY, 'done').catch((error) => {
      reportStorageError('finish-tutorial', TUTORIAL_KEY, error);
    });
  }, []);

  const startTutorial = useCallback(() => setChosenTutorialStep('peel'), []);

  const noteTutorial = useCallback((event: TutorialEvent) => {
    if (!tutorialStep) return;
    const next = nextTutorialStep(tutorialStep, event);
    if (next === 'done') finishTutorial();
    else if (next !== tutorialStep) setChosenTutorialStep(next);
  }, [tutorialStep, finishTutorial]);

  const value = useMemo(() => ({
    ready, auth, ageVerified, verifyAge, profile, stats, friends: friendsWithPresence, settings, savedGame, blockedUsers, textScaleTick, opponentHistory, cosmetics, setCosmetics,
    login, logout, updateProfile, setPal, addCoins, recordHand, addFriend, acceptFriendRequest, declineFriendRequest, removeFriend, blockUser, reportUser, deleteAccount, isBlocked, updateSettings, resetStats, saveGame, clearSavedGame, absorbObservedTable,
    tutorialStep, noteTutorial, startTutorial, finishTutorial,
  }), [tutorialStep, noteTutorial, startTutorial, finishTutorial, ready, auth, ageVerified, verifyAge, profile, stats, friendsWithPresence, settings, savedGame, blockedUsers, textScaleTick, login, logout, updateProfile, setPal, addCoins, recordHand, addFriend, acceptFriendRequest, declineFriendRequest, removeFriend, blockUser, reportUser, deleteAccount, isBlocked, updateSettings, resetStats, saveGame, clearSavedGame, opponentHistory, absorbObservedTable, cosmetics, setCosmetics]);

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used within AppProvider');
  return ctx;
}

export function derivedStats(stats: Stats) {
  return computeDerived(stats);
}

export { palFromSeed };
