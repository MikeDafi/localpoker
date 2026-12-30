import {
  get,
  limitToLast,
  onDisconnect,
  onValue,
  orderByChild,
  push,
  query,
  ref,
  serverTimestamp,
  set,
  type Database,
} from 'firebase/database';

import { getDb, isFirebaseConfigured } from './config';
import { updateRoot } from './rootUpdate';
import { ensureSignedIn } from './auth';
import { sendPush } from './push';
import type { RoomAction, RoomPlayer, RoomPrivateView, RoomRebuyRequest, RoomRebuyVote, RoomRunVote, RoomState, RoomStatus, RoomSummary, RoomVisibility } from './types';
import { captureError } from '../telemetry';
import { DEFAULT_GAME_SETTINGS, normalizeSettings, type GameSettings } from '../../game/settings';
import { blindsForMode, isTournamentMode, tournamentLevelForMode } from '../../game/gameMode';
import type { HandReadyRecord } from '../../game/handReady';
import {
  HOST_LEFT_REASON,
  evaluateRoomClosure,
  type RoomClosureNotice,
} from '../../game/roomClosure';
import {
  hasExposedHoleCard,
  normalizeHoleCardExposure,
  type HoleCardIndex,
} from '../../game/holeCardExposure';
import { isEndedRoomReclaimable, planHostedRoomOpen } from '../../game/lobbyRoom';
import { readConnection } from '../../game/connectionGrace';
import {
  applyConnectionStatusToGameState,
  redactGameState,
  shouldEndOnlineTableForTooFewPlayers,
  atLeastAsFresh,
  type ExposedHoleCardsByPlayer,
  type PublicGameState,
} from '../../game/onlineSync';
import { maskedPublicName } from '../../moderation/contentFilter';
import { decideHostHandoff, nextHandAfterHandoff } from '../../game/hostHandoff';
import { createGame, startHand, type GameConfig, type GameState, type PlayerInput } from '../../engine';

export { HOST_DISCONNECTED_REASON, HOST_LEFT_REASON } from '../../game/roomClosure';
export type { RoomClosureNotice } from '../../game/roomClosure';

/**
 * When each player was first seen unreachable, keyed by room and player.
 *
 * Module level because the grace window has to survive the individual roster
 * snapshots it is measured across; a value recomputed on every snapshot would
 * restart the countdown every time and never close.
 */
const disconnectedSince = new Map<string, number>();

type Result = { ok: boolean; reason?: string };
type StartRoomGameResult = Result & { state?: GameState; publicState?: PublicGameState };
type PushActionResult = Result & { action?: RoomAction };
type RebuyRequestResult = Result & { request?: RoomRebuyRequest };
type RunVoteResult = Result & { vote?: RoomRunVote };

const NOT_CONFIGURED_REASON =
  'Firebase is not configured. Set EXPO_PUBLIC_FIREBASE_* variables to enable online play.';
const INVALID_KEY_RE = /[.#$\/\[\]]/;
const MAX_ACTION_SEQ = Number.MAX_SAFE_INTEGER - 1;
const ACTION_PUSH_RETRIES = 3;

const noop = (): void => {};

const getErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : 'Unexpected Firebase error';

const reportFirebaseError = (operation: string, error: unknown): void => {
  captureError(error, { tags: { area: 'firebase-room-sync', operation } });
};

const cleanKey = (value: string): string | null => {
  const trimmed = value.trim();
  return trimmed && !INVALID_KEY_RE.test(trimmed) ? trimmed : null;
};

const roomPath = (code: string): string => `localpoker/rooms/${code}`;
const playersPath = (code: string): string => `${roomPath(code)}/players`;
const playerPath = (code: string, playerId: string): string => `${playersPath(code)}/${playerId}`;
const playerConnectedPath = (code: string, playerId: string): string =>
  `${playerPath(code, playerId)}/connected`;
const actionsPath = (code: string): string => `${roomPath(code)}/actions`;
const actionSeqPath = (code: string): string => `${roomPath(code)}/actionSeq`;
const rebuysPath = (code: string): string => `${roomPath(code)}/rebuys`;
const rebuyPath = (code: string, playerId: string): string => `${rebuysPath(code)}/${playerId}`;
const rebuyVotesPath = (code: string, requesterId: string): string => `${roomPath(code)}/rebuyVotes/${requesterId}`;
const rebuyVotePath = (code: string, requesterId: string, voterId: string): string => `${rebuyVotesPath(code, requesterId)}/${voterId}`;
const runVotePath = (code: string, playerId: string): string => `${roomPath(code)}/runVotes/${playerId}`;
const viewPath = (code: string, playerId: string): string => `localpoker/views/${code}/${playerId}`;
const emotePath = (code: string, playerId: string): string => `${roomPath(code)}/emotes/${playerId}`;
const shownPath = (code: string, playerId: string): string => `${roomPath(code)}/shown/${playerId}`;
const handReadyPath = (code: string, playerId: string): string => `${roomPath(code)}/handReady/${playerId}`;
const exposedPath = (code: string, playerId: string, index: HoleCardIndex): string =>
  `${roomPath(code)}/exposed/${playerId}/${index}`;
const userRoomPath = (playerId: string, code: string): string => `localpoker/userRooms/${playerId}/${code}`;
/**
 * Where a room advertises itself.
 *
 * `localpoker/rooms/$code` is readable only by the host and the players already
 * in it, so a browse list cannot be built from it without opening every private
 * game to the world. These two nodes carry a summary instead: `publicRooms` is
 * the open lobby anyone may read, and `roomInvites/$friendUid` is a per-friend
 * inbox used only after the host deliberately taps Invite.
 */
const publicRoomPath = (code: string): string => `localpoker/publicRooms/${code}`;

/** How many open tables the browse list asks for, newest first. */
export const PUBLIC_ROOM_LIST_LIMIT = 50;
const roomInvitePath = (friendUid: string, code: string): string =>
  `localpoker/roomInvites/${friendUid}/${code}`;

const unavailableResult = (): Result => ({ ok: false, reason: NOT_CONFIGURED_REASON });

const getConfiguredDb = (): Database | null => {
  if (!isFirebaseConfigured()) {
    return null;
  }

  return getDb();
};

const toDbPlayer = (player: RoomPlayer, overrides: Partial<RoomPlayer> = {}): RoomPlayer => {
  const merged = { ...player, ...overrides };

  return {
    id: merged.id,
    name: maskedPublicName(merged.name.trim().replace(/\s+/g, ' ').slice(0, 24) || 'Player'),
    ...(merged.palSeed ? { palSeed: merged.palSeed } : {}),
    ...(merged.palJson ? { palJson: merged.palJson.slice(0, 600) } : {}),
    seatIndex: merged.seatIndex,
    chips: merged.chips,
    connected: merged.connected,
    isHost: merged.isHost,
  };
};


const toDbAction = (action: RoomAction, seq: number): RoomAction => ({
  seq,
  playerId: action.playerId,
  type: action.type,
  ...(typeof action.amount === 'number' ? { amount: action.amount } : {}),
  ts: Number.isFinite(action.ts) && action.ts > 0 ? action.ts : (serverTimestamp() as unknown as number),
});

const toDbRebuyRequest = (playerId: string, amount?: number): RoomRebuyRequest => {
  const request: RoomRebuyRequest = { playerId, ts: Date.now() };
  // Only attach a finite, positive proposal; the host still clamps it, and an
  // absent amount keeps the old "restore the starting stack" behaviour.
  if (typeof amount === 'number' && Number.isFinite(amount) && amount > 0) {
    request.amount = Math.floor(amount);
  }
  return request;
};

const toDbRunVote = (choice: 1 | 2 | 3 | 4): RoomRunVote => ({
  choice,
  ts: Date.now(),
});

const toDbHandReady = (handNumber: number): HandReadyRecord | null => {
  if (!Number.isSafeInteger(handNumber) || handNumber < 0) {
    return null;
  }

  return {
    handNumber,
    ts: Date.now(),
  };
};

const roomHandReadyFrom = (value: unknown): HandReadyRecord | null => {
  if (!value || typeof value !== 'object') return null;
  const record = value as Partial<HandReadyRecord>;
  const handNumber = record.handNumber;
  const ts = record.ts;
  if (typeof handNumber !== 'number' || !Number.isSafeInteger(handNumber) || handNumber < 0) return null;
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return null;
  return { handNumber, ts };
};

const exposedFromRoom = (room: Pick<RoomState, 'exposed'>): ExposedHoleCardsByPlayer => {
  const exposed: ExposedHoleCardsByPlayer = {};
  for (const [playerId, value] of Object.entries(room.exposed ?? {})) {
    const exposure = normalizeHoleCardExposure(value);
    if (hasExposedHoleCard(exposure)) {
      exposed[playerId] = exposure;
    }
  }
  return exposed;
};

const nextActionSeq = (roomSeq: unknown): Result & { seq?: number } => {
  const current = roomSeq === null || typeof roomSeq === 'undefined' ? 0 : roomSeq;
  if (typeof current !== 'number' || !Number.isSafeInteger(current) || current < 0 || current >= MAX_ACTION_SEQ) {
    return {
      ok: false,
      reason: 'Room action sequence is invalid. Leave and recreate the room.',
    };
  }

  /*
   * The next seat in the sequence, and nothing cleverer.
   *
   * This used to be Math.max(requestedSeq, current + 1), and the caller passes
   * Date.now() as the requested value, so the very first action of every hand
   * asked to jump the counter from 0 to about 1.7e12. The rule on actionSeq
   * allows an increase of at most 100, to stop anyone exhausting the sequence,
   * so every action was refused with PERMISSION_DENIED and the retry button
   * re-sent the identical doomed write forever.
   *
   * Ordering by time is already carried by `ts`. The sequence only has to be
   * monotonic, so it counts. Two players acting at once both compute the same
   * number and one write loses the race, which is what the retry loop in
   * pushAction is for: it re-reads the counter and takes the next seat.
   */
  const seq = current + 1;
  if (!Number.isSafeInteger(seq) || seq > MAX_ACTION_SEQ) {
    return {
      ok: false,
      reason: 'Room action sequence is exhausted. Leave and recreate the room.',
    };
  }

  return { ok: true, seq };
};

const hostGameCache = new Map<string, GameState>();

export const getCachedHostGame = (code: string): GameState | null => {
  const roomCode = cleanKey(code);
  return roomCode ? hostGameCache.get(roomCode) ?? null : null;
};

const setCachedHostGame = (code: string, state: GameState, fresh = false): void => {
  const roomCode = cleanKey(code);
  if (!roomCode) return;
  // Never let a slower, older publish overwrite a newer one. See atLeastAsFresh.
  const cached = hostGameCache.get(roomCode);
  if (cached && !fresh && !atLeastAsFresh(state, cached)) return;
  hostGameCache.set(roomCode, state);
};

/*
 * Everything this phone remembers about running a room's game.
 *
 * Cleared together: a cache, a last-published copy or a views key left behind
 * from a stint as host would be compared against the next host's hands, and
 * a stale `lastPublished` silently drops publishes it thinks are older.
 */
const forgetHostedGame = (roomCode: string): void => {
  hostGameCache.delete(roomCode);
  lastPublished.delete(roomCode);
  lastViewsKey.delete(roomCode);
};

const isRoomAction = (value: unknown): value is RoomAction => {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const action = value as Partial<RoomAction>;
  const seq = action.seq;
  return (
    typeof seq === 'number' &&
    Number.isSafeInteger(seq) &&
    seq > 0 &&
    typeof action.playerId === 'string' &&
    typeof action.type === 'string' &&
    typeof action.ts === 'number'
  );
};

const isRoomRebuyRequest = (playerId: string, value: unknown): value is RoomRebuyRequest => {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const request = value as Partial<RoomRebuyRequest>;
  const amountOk = request.amount === undefined
    || (typeof request.amount === 'number' && Number.isFinite(request.amount) && request.amount > 0);
  return (
    request.playerId === playerId &&
    amountOk &&
    typeof request.ts === 'number' &&
    Number.isFinite(request.ts) &&
    request.ts > 0
  );
};

const isReclaimableEndedRoom = (room: Partial<RoomState> | null): boolean =>
  isEndedRoomReclaimable(room);

const registerDisconnect = async (
  db: Database,
  code: string,
  playerId: string,
  endRoomOnDisconnect = false,
): Promise<void> => {
  try {
    await onDisconnect(ref(db, playerConnectedPath(code, playerId))).set(false);
    if (endRoomOnDisconnect) {
      /*
       * A host dropping off used to end the table there and then, so locking
       * the phone, taking a call, or walking through a tunnel killed everyone
       * else's game. Losing a connection is not the same as leaving.
       *
       * The room is marked with the first absence instead. Other clients use
       * the same grace window as connection folding before they treat the
       * table as closed, so a short background trip is survivable but a host
       * who really disappeared cannot strand everyone at Next Hand.
       */
      await onDisconnect(ref(db, roomPath(code))).update({
        hostAwayAt: serverTimestamp() as unknown as number,
      });
      // Registering means the host is here now, so clear any marker left by a
      // previous drop; otherwise a host who reconnected still looked absent
      // and the table stayed one sweep away from deletion.
      await set(ref(db, `${roomPath(code)}/hostAwayAt`), null);
    }
  } catch (error) {
    reportFirebaseError('register-disconnect', error);
    console.warn('Unable to register Firebase disconnect handler.', error);
  }
};

/** Creates a private room with the host seated and connected. */
/** Build the public summary of a room from what the room already knows. */
const roomSummaryOf = (
  room: Pick<RoomState, 'code' | 'status'>,
  settingsJson: string,
  hostUid: string,
  hostName: string,
  visibility: RoomVisibility,
): RoomSummary => {
  const settings = settingsFromJson(settingsJson);
  return {
    code: room.code,
    hostUid,
    // Published to strangers in the open lobby, so it gets the same treatment
    // as any other public name rather than being trusted because it is ours.
    hostName: maskedPublicName(hostName).slice(0, 24) || 'Host',
    visibility,
    status: room.status,
    playerCount: 1,
    smallBlind: settings.smallBlind,
    bigBlind: settings.bigBlind,
    startingStack: settings.startingStack,
    gameMode: settings.gameMode,
    /*
     * Server time, because the rules refuse a stamp more than a minute ahead
     * of it: the list sorts newest first, and a far-future stamp from a
     * modified client pinned a listing to the top for good.
     */
    updatedAt: serverTimestamp() as unknown as number,
  };
};

const settingsFromJson = (settingsJson: string): GameSettings => {
  try {
    return normalizeSettings(JSON.parse(settingsJson) as Partial<GameSettings>);
  } catch {
    return DEFAULT_GAME_SETTINGS;
  }
};

/**
 * Rooms this player can see without being handed a code.
 *
 * Friends' tables come back first and flagged, because a game with someone you
 * know is the one you actually want; the open lobby is the fallback. Ended and
 * in-progress rooms are dropped: a list you cannot join is worse than a short
 * one.
 */
export const subscribeOpenRooms = (
  onRooms: (rooms: { friends: RoomSummary[]; public: RoomSummary[] }) => void,
  /*
   * False for a caller that only wants its own invites. The invite banner
   * listens for the whole session, at the table included, and was downloading
   * every public room anyone opened anywhere to read none of them.
   */
  options: { includePublic?: boolean } = {},
): (() => void) => {
  const db = getConfiguredDb();
  if (!db) {
    onRooms({ friends: [], public: [] });
    return () => {};
  }

  let friendRooms: RoomSummary[] = [];
  let publicRooms: RoomSummary[] = [];
  // A host ending a room clears its public advert, but a per-friend invite can
  // outlive the table (the host no longer knows who it was sent to). Age is the
  // backstop: a lobby nobody entered in hours is not worth offering.
  const FRESH_MS = 6 * 60 * 60 * 1000;
  const joinable = (room: RoomSummary | null): boolean =>
    !!room
    && room.status === 'lobby'
    && typeof room.code === 'string'
    && Date.now() - (room.updatedAt ?? 0) < FRESH_MS;
  const byNewest = (a: RoomSummary, b: RoomSummary) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0);

  const emit = () => {
    const friendCodes = new Set(friendRooms.map((room) => room.code));
    onRooms({
      friends: [...friendRooms].sort(byNewest),
      // A friend's public table belongs in the friends list, not in both.
      public: publicRooms.filter((room) => !friendCodes.has(room.code)).sort(byNewest),
    });
  };

  const read = (snapshot: { val: () => unknown }): RoomSummary[] =>
    Object.values((snapshot.val() as Record<string, RoomSummary>) ?? {}).filter(joinable);

  const unsubPublic = options.includePublic === false
    ? () => {}
    /*
     * The newest fifty, not the whole node. Every client keeps this listener
     * open, so an unbounded read let one person listing tables by the
     * hundred cost every other player the download. `updatedAt` is indexed
     * in the rules, which keeps the ordering server side.
     */
    : onValue(query(
      ref(db, 'localpoker/publicRooms'),
      orderByChild('updatedAt'),
      limitToLast(PUBLIC_ROOM_LIST_LIMIT),
    ), (snapshot) => {
      publicRooms = read(snapshot);
      emit();
    }, () => { publicRooms = []; emit(); });

  let unsubInvites: (() => void) | null = null;
  void authedPlayerId().then((uid) => {
    if (!uid) return;
    unsubInvites = onValue(ref(db, `localpoker/roomInvites/${uid}`), (snapshot) => {
      friendRooms = read(snapshot);
      emit();
    }, () => { friendRooms = []; emit(); });
  });

  return () => {
    unsubPublic();
    if (unsubInvites) unsubInvites();
  };
};

/**
 * True when `code` already belongs to a room that cannot be taken over.
 *
 * Room codes are short enough that two hosts can land on the same one, so the
 * create screen checks a candidate before showing it rather than letting the
 * host discover the clash after they have already read the code out.
 *
 * A room that ended long enough ago is reclaimable, so it counts as free here
 * for the same reason `createRoom` lets it be overwritten.
 */
export const isRoomCodeTaken = async (code: string): Promise<boolean> => {
  const db = getConfiguredDb();
  if (!db) return false;

  const roomCode = cleanKey(code);
  if (!roomCode) return false;

  const snapshot = await get(ref(db, roomPath(roomCode)));
  if (!snapshot.exists()) return false;
  return !isReclaimableEndedRoom(snapshot.val() as Partial<RoomState> | null);
};

/**
 * Publish the entries that let other people find a room.
 *
 * Deliberately separate from the room write and deliberately allowed to fail:
 * these are hints. A room missing them is harder to find, not broken, so a
 * refused listing must never read to the host as a refused table.
 */
const publishDiscovery = async (
  db: Database,
  roomCode: string,
  hostId: string,
  hostName: string,
  options: { visibility?: RoomVisibility },
  status: string,
  settingsJson: string,
): Promise<void> => {
  const visibility: RoomVisibility = options.visibility === 'public' ? 'public' : 'private';
  const summary = roomSummaryOf(
    { code: roomCode, hostId, status } as RoomState,
    settingsJson, hostId, hostName, visibility,
  );
  const discovery: Record<string, unknown> = {};
  if (visibility === 'public') discovery[publicRoomPath(roomCode)] = summary;
  if (Object.keys(discovery).length === 0) return;
  try {
    await updateRoot(db, discovery);

    /*
     * Deliberately no onDisconnect teardown of these entries.
     *
     * Removing them when the host's connection dropped seemed like the tidy
     * way to clean up after a client that had gone for good. It is not: iOS
     * closes the socket within seconds of the app being backgrounded, so the
     * host switching apps to send someone the code deleted the public listing,
     * and the friend opened the app to find nothing there.
     *
     * A dropped connection is not an intent to withdraw anything, which is
     * the same reason it no longer ends the room. Listings are withdrawn
     * explicitly when the table starts or ends, and an abandoned room is swept
     * after ten minutes.
     */

  } catch (error) {
    reportFirebaseError('create-room-discovery', error);
    console.warn('Room created but could not publish discovery.', error);
  }
};

const sendRoomInvitePushIfAway = async (
  db: Database,
  friendUid: string,
  hostId: string,
  hostName: string,
  roomCode: string,
): Promise<void> => {
  if (!friendUid || friendUid === hostId) return;
  let away = true;
  try {
    const snap = await get(ref(db, `localpoker/presence/${friendUid}/online`));
    away = snap.val() !== true;
  } catch {
    // Unreadable presence is not a reason to stay silent about an explicit invite.
  }
  if (away) void sendPush(friendUid, 'room-invite', hostName, roomCode);
};

const refreshRoomInviteSummaries = async (
  db: Database,
  roomCode: string,
  hostId: string,
  hostName: string,
  visibility: RoomVisibility,
  status: RoomStatus,
  settingsJson: string,
  friendUids: readonly string[],
): Promise<void> => {
  const summary = roomSummaryOf({ code: roomCode, status }, settingsJson, hostId, hostName, visibility);
  const updates: Record<string, unknown> = {};
  for (const rawUid of friendUids) {
    const uid = cleanKey(rawUid);
    if (uid && uid !== hostId) updates[roomInvitePath(uid, roomCode)] = summary;
  }
  if (Object.keys(updates).length === 0) return;
  try {
    await updateRoot(db, updates);
  } catch (error) {
    /*
     * Existing invites are hints. A failed refresh must not turn a settings
     * edit into a dead lobby, because the room itself already has the truth.
     */
    reportFirebaseError('refresh-room-invite-summaries', error);
  }
};

export const inviteFriendToRoom = async (
  code: string,
  friendUid: string,
): Promise<Result> => {
  const db = getConfiguredDb();
  if (!db) {
    return unavailableResult();
  }

  const roomCode = cleanKey(code);
  const invitee = cleanKey(friendUid);
  if (!roomCode || !invitee) {
    return { ok: false, reason: 'Invite target must be valid.' };
  }

  const hostId = await authedPlayerId();
  if (!hostId) {
    return notSignedInResult();
  }
  if (invitee === hostId) {
    return { ok: false, reason: "You're already at this table." };
  }

  try {
    const snapshot = await get(ref(db, roomPath(roomCode)));
    if (!snapshot.exists()) {
      return { ok: false, reason: 'Room does not exist.' };
    }

    const room = snapshot.val() as Partial<RoomState> | null;
    if (room?.hostId !== hostId) {
      return { ok: false, reason: 'Only the host can invite friends.' };
    }
    if (room.status !== 'lobby') {
      return { ok: false, reason: 'Invite before the first hand starts.' };
    }

    const settingsJson = typeof room.settingsJson === 'string' ? room.settingsJson : '{}';
    const visibility: RoomVisibility = room.visibility === 'public' ? 'public' : 'private';
    const hostName = room.hostName || 'Host';
    const summary = roomSummaryOf(
      { code: roomCode, status: 'lobby' },
      settingsJson,
      hostId,
      hostName,
      visibility,
    );

    await updateRoot(db, {
      [roomInvitePath(invitee, roomCode)]: summary,
      [`${roomPath(roomCode)}/invited/${invitee}`]: true,
    });
    void sendRoomInvitePushIfAway(db, invitee, hostId, hostName, roomCode);
    return { ok: true };
  } catch (error) {
    reportFirebaseError('invite-room-friend', error);
    console.warn('Unable to invite friend to Firebase room.', error);
    return { ok: false, reason: getErrorMessage(error) };
  }
};

/**
 * How many tables one person may have open at once.
 *
 * Without a cap a host accumulates rooms every time they set one up and walk
 * away, and public rooms keep advertising themselves until they are swept.
 * The Join Room list should not fill with tables belonging to one person who
 * is not at any of them.
 */
/**
 * Why a table ended itself.
 *
 * Exported because the table screen matches on it: this is the one ending
 * the host did not choose, so it is the one they have to be told about.
 */
export const TOO_FEW_PLAYERS_REASON = 'Table closed because fewer than two players remain.';

export const MAX_ROOMS_PER_HOST = 3;

/**
 * The codes this player still hosts, oldest first.
 *
 * Counted from `userRooms`, which is the player's own index and readable only
 * by them, rather than by scanning every room in the database.
 */
export const hostedRoomCodes = async (db: Database, hostId: string): Promise<string[]> => {
  try {
    const snapshot = await get(ref(db, `localpoker/userRooms/${hostId}`));
    const entries = Object.values((snapshot.val() as Record<string, { code?: string; role?: string; updatedAt?: number }> | null) ?? {});
    return entries
      .filter((e) => e?.role === 'host' && typeof e.code === 'string')
      .sort((a, b) => (a.updatedAt ?? 0) - (b.updatedAt ?? 0))
      .map((e) => e.code as string);
  } catch (error) {
    reportFirebaseError('count-hosted-rooms', error);
    return [];
  }
};

/** Everyone this room advertised itself to, so the advert can be withdrawn. */
const invitedUidsOf = (room: Partial<RoomState> | null): string[] =>
  Object.keys((room as { invited?: Record<string, unknown> } | null)?.invited ?? {});

/** Paths that advertise a room, which stop being true the moment it starts. */
const discoveryTeardown = (room: Partial<RoomState> | null, roomCode: string): Record<string, null> => {
  const updates: Record<string, null> = { [publicRoomPath(roomCode)]: null };
  for (const uid of invitedUidsOf(room)) updates[roomInvitePath(uid, roomCode)] = null;
  return updates;
};

export const createRoom = async (
  code: string,
  host: RoomPlayer,
  settingsJson: string,
  options: { visibility?: RoomVisibility; friendUids?: readonly string[] } = {},
): Promise<Result> => {
  const db = getConfiguredDb();
  if (!db) {
    return unavailableResult();
  }

  const roomCode = cleanKey(code);
  if (!roomCode) {
    return { ok: false, reason: 'Room code must be a valid Firebase key.' };
  }
  const hostId = await authedPlayerId();
  if (!hostId) {
    return notSignedInResult();
  }

  const visibility: RoomVisibility = options.visibility === 'public' ? 'public' : 'private';
  const hostPlayer = toDbPlayer(host, { id: hostId, connected: true, isHost: true });
  /*
   * Older callers passed the whole friends list here so creation could fan out
   * invite records. Creation is not consent to notify everyone, so friendUids
   * is tolerated for compatibility but deliberate invites use inviteFriendToRoom.
   */

  try {
    const roomRef = ref(db, roomPath(roomCode));
    const existing = await get(roomRef);
    if (existing.exists()) {
      const existingRoom = existing.val() as Partial<RoomState> | null;
      const plan = planHostedRoomOpen(existingRoom, hostId);
      if (plan.type === 'attach') {
        const existingInvitedUids = invitedUidsOf(existingRoom);
        const staleInviteUids = plan.reopenEnded ? existingInvitedUids : [];
        /*
         * A settings edit returns through the host path for the same table.
         * Refresh it in place, including the host's seat and discovery hints,
         * instead of treating the existing code as someone else's collision.
         */
        const updates: Record<string, unknown> = {
          [publicRoomPath(roomCode)]: null,
          [`${roomPath(roomCode)}/settingsJson`]: settingsJson,
          [`${roomPath(roomCode)}/tournamentStartedAt`]: null,
          [`${roomPath(roomCode)}/visibility`]: visibility,
          [`${roomPath(roomCode)}/hostName`]: host.name,
          [userRoomPath(hostId, roomCode)]: { code: roomCode, role: 'host', updatedAt: Date.now() },
        };
        if (plan.reopenEnded) {
          updates[`${roomPath(roomCode)}/status`] = 'lobby';
          updates[`${roomPath(roomCode)}/endedReason`] = null;
          updates[`${roomPath(roomCode)}/endedAt`] = null;
          updates[`${roomPath(roomCode)}/actions`] = null;
          updates[`${roomPath(roomCode)}/publicState`] = null;
          updates[`${roomPath(roomCode)}/shown`] = null;
          updates[`${roomPath(roomCode)}/exposed`] = null;
          updates[`${roomPath(roomCode)}/handReady`] = null;
          updates[`${roomPath(roomCode)}/runVotes`] = null;
          updates[`${roomPath(roomCode)}/invited`] = null;
          updates[playersPath(roomCode)] = { [hostId]: hostPlayer };
        } else {
          updates[playerPath(roomCode, hostId)] = hostPlayer;
        }
        await updateRoot(db, updates);
        for (const uid of staleInviteUids) {
          try {
            await set(ref(db, roomInvitePath(uid, roomCode)), null);
          } catch (error) {
            /*
             * Invitees can delete their own hints, so a missing stale hint must
             * not block the host from returning to the lobby they still own.
             */
            reportFirebaseError('refresh-room-discovery-teardown', error);
          }
        }
        await publishDiscovery(db, roomCode, hostId, host.name, options, 'lobby', settingsJson);
        if (!plan.reopenEnded) {
          await refreshRoomInviteSummaries(
            db,
            roomCode,
            hostId,
            host.name,
            visibility,
            'lobby',
            settingsJson,
            existingInvitedUids,
          );
        }
        await registerDisconnect(db, roomCode, hostId, true);
        return { ok: true };
      }
      if (plan.type === 'reject') {
        return { ok: false, reason: plan.reason };
      }
    }

    /*
     * Tidy up first, then close the oldest tables to make room.
     *
     * A host who set up tables and wandered off would otherwise hit the cap
     * against rooms that no longer exist, so the stale entries are cleared
     * before the count is taken rather than counting ghosts against them.
     *
     * Past that, the new table wins. This used to refuse, and the lobby still
     * showed the code, so the host sat in a room that did not exist and every
     * invite failed. A host can only deal at one table at a time anyway, so
     * the oldest ones are the ones nobody is playing at.
     */
    const hosted = await hostedRoomCodes(db, hostId);
    const others = hosted.filter((c) => c !== roomCode);
    if (others.length >= MAX_ROOMS_PER_HOST) {
      const live: string[] = [];
      for (const other of others) {
        const snap = await get(ref(db, roomPath(other)));
        const room = snap.val() as Partial<RoomState> | null;
        if (!snap.exists() || room?.status === 'ended' || isAbandonedRoom(room)) {
          await set(ref(db, userRoomPath(hostId, other)), null);
          continue;
        }
        live.push(other);
      }
      // `hostedRoomCodes` is oldest first, so these are the stalest tables.
      for (const old of live.slice(0, live.length - MAX_ROOMS_PER_HOST + 1)) {
        const ended = await endRoom(old, 'The host opened a new table.');
        if (ended.ok) {
          await set(ref(db, userRoomPath(hostId, old)), null);
        } else {
          reportFirebaseError('create-room-close-oldest', new Error(ended.reason ?? 'end-room failed'));
        }
      }
    }

    const room: RoomState = {
      code: roomCode,
      hostId,
      status: 'lobby',
      createdAt: serverTimestamp() as unknown as number,
      settingsJson,
      tournamentStartedAt: null,
      visibility,
      hostName: host.name,
      players: {
        [hostId]: hostPlayer,
      },
      actionSeq: 0,
    };

    // The room has to land before its discovery entries, and this cannot be one
    // atomic write.
    //
    // The rule on `publicRooms/$code` checks
    // `root.../rooms/$code/hostId === auth.uid` to prove the writer hosts the
    // room. `root` is the database *before* the write, so during creation that
    // lookup sees nothing and the check fails. Because a multi-path update is
    // atomic, that rejected the entire write: no room, no listing, just
    // PERMISSION_DENIED. It only bit when the write actually included the
    // public path, which is to say whenever the host ticked Public.
    //
    // Rules cannot see a sibling path's `newData`, so the cross-reference
    // cannot simply be rewritten to look at the pending room. Writing in two
    // steps lets the existing strict rule stand. Losing atomicity is benign:
    // discovery entries are hints, and a room without them is merely harder to
    // find, not broken.
    await updateRoot(db, {
      [roomPath(roomCode)]: room,
      [userRoomPath(hostId, roomCode)]: { code: roomCode, role: 'host', updatedAt: Date.now() },
    });

    await publishDiscovery(db, roomCode, hostId, host.name, options, 'lobby', settingsJson);

    await registerDisconnect(db, roomCode, hostId, true);
    return { ok: true };
  } catch (error) {
    reportFirebaseError('create-room', error);
    console.warn('Unable to create Firebase room.', error);
    return { ok: false, reason: getErrorMessage(error) };
  }
};

/**
 * The identity the database rules judge every write by.
 *
 * `database.rules.json` scopes all room writes to `auth.uid`: the room's
 * `hostId`, the `players/$uid` path and each action's `playerId` must equal it.
 * The lobby previously passed the locally-generated `profile.id`, so publishing
 * the rules would have rejected *every* online write, create, join and act
 * alike. Identity is therefore resolved here rather than trusted from the
 * caller, so no call site can get it wrong.
 *
 * Returns null when Firebase is configured but the player could not be signed
 * in; callers surface that instead of writing something the rules will refuse.
 */
const authedPlayerId = async (): Promise<string | null> => {
  const uid = await ensureSignedIn();
  return uid ? cleanKey(uid) : null;
};

/** Shared failure when anonymous sign-in hasn't completed. */
const notSignedInResult = (): Result => ({
  ok: false,
  reason: 'Could not sign in to play online. Check your connection and try again.',
});

const presenceReconcileInFlight = new Set<string>();
/*
 * The newest room that arrived while a reconcile was running.
 *
 * Updates that landed mid-reconcile used to be dropped outright. That was
 * harmless for presence, which the next update repairs, but a guest leaving
 * is often the last update a room ever gets: if it arrived while the host
 * was busy, the table sat open with one player at it and nothing left to
 * close it. The latest room is kept and reconciled once the current pass ends.
 */
const presenceReconcileQueued = new Map<string, RoomState | null>();

const reconcileHostPresence = async (roomCode: string, room: RoomState | null): Promise<void> => {
  if (presenceReconcileInFlight.has(roomCode)) {
    presenceReconcileQueued.set(roomCode, room);
    return;
  }
  if (!room || room.status !== 'playing') {
    return;
  }

  presenceReconcileInFlight.add(roomCode);
  try {
    const hostId = await authedPlayerId();
    if (!hostId || room.hostId !== hostId) {
      return;
    }

    if (shouldEndOnlineTableForTooFewPlayers(room)) {
      await endRoom(roomCode, TOO_FEW_PLAYERS_REASON);
      return;
    }

    const cached = getCachedHostGame(roomCode);
    if (!cached) {
      return;
    }

    /*
     * `=== true` used to live here, which turned a missing flag into a
     * confident false and folded everybody the roster had not described yet.
     * readConnection keeps unknown as unknown, and makes a real disconnection
     * wait out a grace window so a phone blinking between cells does not cost
     * somebody the hand they were in the middle of.
     */
    const connectedByPlayerId = Object.fromEntries(
      cached.players.map((player) => {
        const key = `${roomCode}:${player.id}`;
        const reading = readConnection({
          raw: room.players?.[player.id]?.connected,
          since: disconnectedSince.get(key),
          now: Date.now(),
        });
        if (reading.since === undefined) disconnectedSince.delete(key);
        else disconnectedSince.set(key, reading.since);
        return [player.id, reading.connected];
      }),
    );
    const result = applyConnectionStatusToGameState(cached, connectedByPlayerId);
    if (!result.changed) {
      return;
    }

    setCachedHostGame(roomCode, result.state);
    await publishHostGameState(roomCode, result.state);
  } catch (error) {
    reportFirebaseError('reconcile-host-presence', error);
    console.warn('Unable to reconcile disconnected online players.', error);
  } finally {
    presenceReconcileInFlight.delete(roomCode);
    if (presenceReconcileQueued.has(roomCode)) {
      const next = presenceReconcileQueued.get(roomCode) ?? null;
      presenceReconcileQueued.delete(roomCode);
      void reconcileHostPresence(roomCode, next);
    }
  }
};

/** Adds or updates a player in an existing room and marks them connected. */
/**
 * Drop an invite that turned out to lead nowhere.
 *
 * The host withdraws its invites when the table starts or ends, but it cannot
 * do so if it crashed, lost the network, or was simply killed, and the entry
 * then sits in the invitee's list advertising a table that will refuse them.
 * Whoever discovers it is dead is in the best position to remove it, and the
 * rules already let someone delete their own invite.
 */
const forgetInvite = async (db: Database, roomCode: string, uid: string): Promise<void> => {
  try {
    await set(ref(db, roomInvitePath(uid, roomCode)), null);
  } catch (error) {
    reportFirebaseError('forget-stale-invite', error);
  }
};

/**
 * How long a table survives with nobody attending it.
 *
 * Long enough to cover a lock screen, a lift, or a phone call; short enough
 * that abandoned rooms do not pile up in everyone's Join Room list.
 */
export const ABANDONED_AFTER_MS = 10 * 60 * 1000;

/** True when nothing has attended this room for long enough to bin it. */
export const isAbandonedRoom = (room: Partial<RoomState> | null, now = Date.now()): boolean => {
  if (!room) return false;
  const away = (room as { hostAwayAt?: unknown }).hostAwayAt;
  const ended = (room as { endedAt?: unknown }).endedAt;
  const stamp = typeof away === 'number' ? away : typeof ended === 'number' ? ended : null;
  if (stamp === null) return false;
  return now - stamp > ABANDONED_AFTER_MS;
};

/** True when Firebase refused a read or write, rather than failing some other way. */
const isPermissionDenied = (error: unknown): boolean => {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === 'string' && code.toUpperCase().includes('PERMISSION_DENIED')) return true;
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === 'string' && message.toUpperCase().includes('PERMISSION_DENIED');
};

export const isRoomResumeAvailable = async (code: string): Promise<boolean | null> => {
  const db = getConfiguredDb();
  const roomCode = cleanKey(code);
  if (!db || !roomCode) return null;

  const playerId = await authedPlayerId();
  if (!playerId) return null;

  try {
    const roomSnapshot = await get(ref(db, roomPath(roomCode)));
    if (!roomSnapshot.exists()) return false;
    const room = roomSnapshot.val() as Partial<RoomState> | null;
    return room?.status !== 'ended' && !!room?.players?.[playerId];
  } catch (error) {
    if (isPermissionDenied(error)) return false;
    reportFirebaseError('check-room-resume', error);
    return null;
  }
};

export const joinRoom = async (code: string, player: RoomPlayer): Promise<Result> => {
  const db = getConfiguredDb();
  if (!db) {
    return unavailableResult();
  }

  const roomCode = cleanKey(code);
  if (!roomCode) {
    return { ok: false, reason: 'Room code must be a valid Firebase key.' };
  }
  const playerId = await authedPlayerId();
  if (!playerId) {
    return notSignedInResult();
  }

  try {
    let roomSnapshot;
    try {
      roomSnapshot = await get(ref(db, roomPath(roomCode)));
    } catch (readError) {
      // A room is readable to outsiders only while it sits in the lobby, so a
      // refused read here means the room exists and has already dealt in. Say
      // that, rather than surfacing a raw permission error for what is really
      // an ordinary "you are too late".
      if (isPermissionDenied(readError)) {
        void forgetInvite(db, roomCode, playerId);
        return { ok: false, reason: 'That game has already started.' };
      }
      throw readError;
    }
    if (!roomSnapshot.exists()) {
      void forgetInvite(db, roomCode, playerId);
      return { ok: false, reason: 'Room does not exist.' };
    }

    const room = roomSnapshot.val() as Partial<RoomState> | null;
    if (room?.status === 'ended') {
      void forgetInvite(db, roomCode, playerId);
      return { ok: false, reason: 'Room has ended.' };
    }
    /*
     * Somebody who already has a seat is coming back, not joining.
     *
     * This used to refuse anyone the moment the first hand was dealt, which
     * also refused the players who were already at the table. Going to the
     * home screen keeps your seat, so the table is still holding one for you
     * and the only way back in was the resume card: typing the code said the
     * game had already started, about a game you were in.
     *
     * The rules have always allowed this. A seated player may rewrite their
     * own record on a room that has not ended, provided the seat, the stack
     * and the role do not change, which is why those are carried over from
     * what the table already holds rather than from this device.
     */
    const seated = room?.players?.[playerId];
    if (room?.status && room.status !== 'lobby' && !seated) {
      void forgetInvite(db, roomCode, playerId);
      return { ok: false, reason: 'That game has already started.' };
    }

    const playerValue = toDbPlayer(player, {
      id: playerId,
      connected: true,
      /*
       * The role is the room's hostId, not the seat's old flag: a host that
       * was away long enough to be replaced comes back as a guest, and the
       * rules only accept a seat whose isHost matches who the host is now.
       */
      ...(seated ? { seatIndex: seated.seatIndex, chips: seated.chips, isHost: room?.hostId === playerId } : {}),
    });
    await updateRoot(db, {
      [playerPath(roomCode, playerId)]: playerValue,
      [userRoomPath(playerId, roomCode)]: { code: roomCode, role: 'player', updatedAt: Date.now() },
    });
    await registerDisconnect(db, roomCode, playerId);
    return { ok: true };
  } catch (error) {
    reportFirebaseError('join-room', error);
    console.warn('Unable to join Firebase room.', error);
    return { ok: false, reason: getErrorMessage(error) };
  }
};

/**
 * The host clearing a seat somebody has stopped using.
 *
 * Used when a busted player lets their rebuy window run out. Their seat is
 * holding up everyone else, and with no Cloud Functions the host is the only
 * party that can act on the table's behalf. Deliberate, bounded and announced,
 * which is what separates it from a dropped socket: losing a connection still
 * costs nobody their seat.
 */
export const removePlayerFromRoom = async (code: string, playerId: string): Promise<void> => {
  const db = getConfiguredDb();
  const roomCode = cleanKey(code);
  const target = cleanKey(playerId);
  if (!db || !roomCode || !target) return;
  try {
    await updateRoot(db, {
      [playerPath(roomCode, target)]: null,
      [viewPath(roomCode, target)]: null,
      [userRoomPath(target, roomCode)]: null,
      [`${roomPath(roomCode)}/shown/${target}`]: null,
      [`${roomPath(roomCode)}/exposed/${target}`]: null,
      [`${roomPath(roomCode)}/handReady/${target}`]: null,
      [`${roomPath(roomCode)}/runVotes/${target}`]: null,
    });
  } catch (error) {
    reportFirebaseError('remove-player', error);
  }
};

/** Removes a player from a room; silently no-ops when Firebase is unavailable. */
export const leaveRoom = async (code: string, playerId: string): Promise<void> => {
  const db = getConfiguredDb();
  const roomCode = cleanKey(code);
  const cleanPlayerId = (await authedPlayerId()) ?? cleanKey(playerId);
  if (!db || !roomCode || !cleanPlayerId) {
    return;
  }

  try {
    await onDisconnect(ref(db, playerConnectedPath(roomCode, cleanPlayerId))).cancel();
    const roomSnapshot = await get(ref(db, roomPath(roomCode)));
    const room = roomSnapshot.exists() ? (roomSnapshot.val() as RoomState) : null;
    /*
     * A host leaving a game with at least two other players hands the table
     * on rather than ending it.
     *
     * The host cannot name a successor: the rules only let a uid write
     * itself into hostId. So it just gets up. Its seat disappearing is the
     * signal, and the remaining players agree on who takes over from the
     * roster alone (see hostHandoff.ts). The public state is left behind on
     * purpose, because the new host deals the next hand from its chip counts.
     */
    const othersSeated = Object.keys(room?.players ?? {}).filter((id) => id !== cleanPlayerId).length;
    if (room?.hostId === cleanPlayerId && room.status === 'playing' && othersSeated >= 2) {
      // Otherwise this phone dropping later would stamp hostAwayAt onto a
      // room somebody else is now running.
      await onDisconnect(ref(db, roomPath(roomCode))).cancel();
      await updateRoot(db, {
        [playerPath(roomCode, cleanPlayerId)]: null,
        [viewPath(roomCode, cleanPlayerId)]: null,
        [userRoomPath(cleanPlayerId, roomCode)]: null,
        [`${roomPath(roomCode)}/shown/${cleanPlayerId}`]: null,
        [`${roomPath(roomCode)}/exposed/${cleanPlayerId}`]: null,
        [`${roomPath(roomCode)}/handReady/${cleanPlayerId}`]: null,
        [`${roomPath(roomCode)}/runVotes/${cleanPlayerId}`]: null,
        [`${roomPath(roomCode)}/hostAwayAt`]: null,
        ...discoveryTeardown(room, roomCode),
      });
      forgetHostedGame(roomCode);
      return;
    }
    if (room?.hostId === cleanPlayerId) {
      const updates: Record<string, unknown> = {
        [`${roomPath(roomCode)}/status`]: 'ended',
        [`${roomPath(roomCode)}/endedReason`]: HOST_LEFT_REASON,
        [`${roomPath(roomCode)}/endedAt`]: Date.now(),
        [`${roomPath(roomCode)}/hostAwayAt`]: null,
        [`${roomPath(roomCode)}/actions`]: null,
        [`${roomPath(roomCode)}/publicState`]: null,
        [`${roomPath(roomCode)}/shown`]: null,
        [`${roomPath(roomCode)}/exposed`]: null,
        [`${roomPath(roomCode)}/handReady`]: null,
        [`${roomPath(roomCode)}/runVotes`]: null,
        /*
         * Withdraw the adverts, not just the room.
         *
         * Ending the room left its public listing and every outstanding
         * invite in place, so a table whose host had walked away still showed
         * up under Join Room and still sat in friends' invites. Tapping one
         * got as far as joinRoom before being refused, which reads as the app
         * being broken rather than the room being over. A room that has ended
         * should stop being offered.
         */
        ...discoveryTeardown(room, roomCode),
      };
      for (const id of Object.keys(room.players ?? {})) {
        updates[viewPath(roomCode, id)] = null;
        updates[userRoomPath(id, roomCode)] = null;
      }

      await updateRoot(db, updates);
      forgetHostedGame(roomCode);
      return;
    }

    await updateRoot(db, {
      [playerPath(roomCode, cleanPlayerId)]: null,
      [viewPath(roomCode, cleanPlayerId)]: null,
      [userRoomPath(cleanPlayerId, roomCode)]: null,
      [`${roomPath(roomCode)}/exposed/${cleanPlayerId}`]: null,
      [`${roomPath(roomCode)}/handReady/${cleanPlayerId}`]: null,
      [`${roomPath(roomCode)}/runVotes/${cleanPlayerId}`]: null,
    });
  } catch (error) {
    reportFirebaseError('leave-room', error);
    console.warn('Unable to leave Firebase room.', error);
  }
};

/** Subscribes to room state changes; invokes cb(null) in offline/no-op mode. */
export const subscribeRoom = (
  code: string,
  cb: (room: RoomState | null) => void,
): (() => void) => {
  const db = getConfiguredDb();
  const roomCode = cleanKey(code);
  if (!db || !roomCode) {
    cb(null);
    return noop;
  }

  /*
   * The room without its action queue, and only when that changed.
   *
   * Every check, bet and fold lands in the room's action list, so this fired
   * on every phone for every action and each one redrew the whole table, on
   * top of the redraw the host's update brings a moment later. Nobody reading
   * the room uses the queue or its counter (the host has its own subscription
   * for the queue, and pushAction reads the counter itself), so both are
   * dropped here and an update that only touched them is skipped.
   */
  let lastKey: string | null = null;
  try {
    return onValue(
      ref(db, roomPath(roomCode)),
      (snapshot) => {
        let nextRoom: RoomState | null = null;
        if (snapshot.exists()) {
          const { actions: _actions, actionSeq: _actionSeq, ...rest } = snapshot.val() as RoomState & { actions?: unknown };
          nextRoom = rest as RoomState;
        }
        const key = JSON.stringify(nextRoom);
        if (key === lastKey) return;
        lastKey = key;
        cb(nextRoom);
        void reconcileHostPresence(roomCode, nextRoom);
      },
      (error) => {
        reportFirebaseError('room-subscription-callback', error);
        console.warn('Firebase room subscription failed.', error);
        cb(null);
      },
    );
  } catch (error) {
    reportFirebaseError('subscribe-room', error);
    console.warn('Unable to subscribe to Firebase room.', error);
    cb(null);
    return noop;
  }
};

/**
 * Notifies observers that a room is over, even when the host vanished.
 *
 * A guest cannot safely mark a host's room ended, and there is no server to do
 * it later. The write side stays host-only; everyone else derives the same
 * closure after the connection grace period and can leave the dead table.
 */
export const subscribeRoomClosure = (
  code: string,
  cb: (closure: RoomClosureNotice | null) => void,
): (() => void) => {
  const db = getConfiguredDb();
  const roomCode = cleanKey(code);
  if (!db || !roomCode) {
    cb(null);
    return noop;
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  let latestRoom: RoomState | null = null;
  let hostDisconnectedSince: number | undefined;

  const clearTimer = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const emit = () => {
    clearTimer();
    const closure = evaluateRoomClosure({
      status: latestRoom?.status,
      endedReason: latestRoom?.endedReason,
      endedAt: latestRoom?.endedAt,
      hostId: latestRoom?.hostId,
      players: latestRoom?.players,
      hostAwayAt: latestRoom?.hostAwayAt,
      hostDisconnectedSince,
      now: Date.now(),
    });

    hostDisconnectedSince = closure.hostDisconnectedSince;
    if (closure.closed) {
      cb(closure);
      return;
    }

    cb(null);
    if (typeof closure.checkAgainAt === 'number') {
      timer = setTimeout(emit, Math.max(0, closure.checkAgainAt - Date.now() + 1));
    }
  };

  try {
    const off = onValue(
      ref(db, roomPath(roomCode)),
      (snapshot) => {
        latestRoom = snapshot.exists() ? (snapshot.val() as RoomState) : null;
        emit();
      },
      (error) => {
        reportFirebaseError('room-closure-subscription-callback', error);
        console.warn('Firebase room closure subscription failed.', error);
        clearTimer();
        cb(null);
      },
    );

    return () => {
      clearTimer();
      off();
    };
  } catch (error) {
    reportFirebaseError('subscribe-room-closure', error);
    console.warn('Unable to subscribe to Firebase room closure.', error);
    cb(null);
    return noop;
  }
};

const settingsFromRoom = (room: Partial<RoomState> | null): GameSettings => {
  if (!room?.settingsJson) {
    return DEFAULT_GAME_SETTINGS;
  }

  try {
    return normalizeSettings(JSON.parse(room.settingsJson) as Partial<GameSettings>);
  } catch {
    return DEFAULT_GAME_SETTINGS;
  }
};

const gameConfigFromSettings = (settings: GameSettings, playerCount: number): GameConfig => ({
  ...blindsForMode(settings.gameMode, settings),
  startingStack: settings.startingStack,
  maxPlayers: Math.max(playerCount, settings.maxPlayers),
  turnTimerSec: settings.turnTimerSec,
});

/*
 * Everyone seated, not only everyone whose socket happens to be up.
 *
 * Filtering on `connected` meant a player who had backgrounded the app for a
 * few seconds was simply not dealt in, which is a harsh reading of "away" now
 * that a dropped connection is explicitly tolerated for ten minutes. If they
 * really have gone, the turn timer folds them and the hand carries on.
 */
const sortedRoomPlayers = (room: Pick<RoomState, 'hostId' | 'players'>): RoomPlayer[] =>
  Object.values(room.players ?? {})
    .sort((a, b) => {
      if (a.id === room.hostId) return -1;
      if (b.id === room.hostId) return 1;
      return a.seatIndex - b.seatIndex || a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
    });

/*
 * `isHost` is read off the room's hostId, not the seat's own flag. After a
 * handoff the old host's seat can still say true until its owner comes back
 * and rewrites it, and only the owner may, so the flag alone would put a host
 * badge on two seats.
 */
const playerMetaFromRoom = (room: Pick<RoomState, 'players'> & Partial<Pick<RoomState, 'hostId'>>) =>
  Object.fromEntries(
    Object.values(room.players ?? {}).map((player) => [
      player.id,
      {
        connected: player.connected,
        isHost: room.hostId ? player.id === room.hostId : player.isHost,
        palSeed: player.palSeed,
      },
    ]),
  );

const buildHostGame = (room: RoomState, seed: string): GameState | null => {
  const seated = sortedRoomPlayers(room);
  if (seated.length < 2) {
    return null;
  }

  const settings = settingsFromRoom(room);
  const players: PlayerInput[] = seated.map((player, seatIndex) => ({
    id: player.id,
    name: player.name,
    seatIndex,
    /*
     * Everyone buys in for the amount the table was set up with.
     *
     * This took `player.chips` when it had one, and the lobby writes a stack
     * onto every room player as it seats them, so that value always existed
     * and the host's chosen buy-in was never reached: a table set to 5,000
     * dealt everyone 2,000. The room's settings are the authority on what a
     * seat costs, and this is where a hand is dealt from, so it decides.
     */
    chips: settings.startingStack,
    isBot: false,
  }));

  return startHand(createGame(gameConfigFromSettings(settings, players.length), players, seed));
};

/*
 * Publishes go out one at a time, and never older than the last.
 *
 * Each publish reads the room before writing, so two started close together
 * (a guest's call and the host's own check, or a card being shown just as the
 * river is dealt) could land in either order. When the older one landed
 * second, every guest's board went back a street: the river vanished, and came
 * back with the next update. Chaining keeps the writes in the order they were
 * asked for, and the freshness check drops a caller that hands over a state
 * from earlier in the same hand.
 */
const publishChains = new Map<string, Promise<unknown>>();
const lastPublished = new Map<string, GameState>();
/*
 * What each room's private views last said, without their timestamp.
 *
 * Hole cards change once a hand, but every publish rewrote every player's
 * view, which cost a write per player, a second event and a second redraw on
 * every phone, and held up the next publish behind it. Views are now written
 * only when what they say changed.
 */
const lastViewsKey = new Map<string, string>();

export const publishHostGameState = (code: string, state: GameState): Promise<Result> => {
  const key = cleanKey(code) ?? code;
  const run = (publishChains.get(key) ?? Promise.resolve())
    .catch(() => undefined)
    .then(() => {
      const last = lastPublished.get(key);
      // Already superseded: what the table shows is newer, so this is a no-op
      // rather than a failure the caller should warn about.
      if (last && !atLeastAsFresh(state, last)) return { ok: true };
      return publishHostGameStateNow(code, state);
    });
  publishChains.set(key, run);
  return run;
};

const publishHostGameStateNow = async (code: string, state: GameState): Promise<Result> => {
  const db = getConfiguredDb();
  const roomCode = cleanKey(code);
  if (!db || !roomCode) {
    return unavailableResult();
  }

  const hostId = await authedPlayerId();
  if (!hostId) {
    return notSignedInResult();
  }

  try {
    const roomSnapshot = await get(ref(db, roomPath(roomCode)));
    if (!roomSnapshot.exists()) {
      return { ok: false, reason: 'Room does not exist.' };
    }

    const room = roomSnapshot.val() as RoomState;
    if (room.hostId !== hostId) {
      return { ok: false, reason: 'Only the host can publish game state.' };
    }
    if (room.status === 'ended') {
      return { ok: false, reason: 'Room has ended.' };
    }

    /*
     * A table never goes backwards.
     *
     * Publishing is triggered from several places, including somebody showing
     * a card, and one of those callers was handing over a cached state that
     * could be a hand behind. The result was the whole table being pushed
     * back to the previous hand and the cards everybody had just seen being
     * dealt out again. The caller is fixed, and this is the backstop: an
     * earlier hand is never a legitimate thing to publish, so it is refused
     * here rather than trusted not to arrive.
     */
    const publishedHand = room.publicState?.handNumber;
    if (typeof publishedHand === 'number' && state.handNumber < publishedHand) {
      return { ok: false, reason: 'Refusing to publish a hand older than the table already has.' };
    }

    const isNewPublishedHand = publishedHand !== state.handNumber;
    const { publicState, privateViews } = redactGameState(state, {
      code: roomCode,
      playerMeta: playerMetaFromRoom(room),
      updatedAt: Date.now(),
      // Read from the room, so a player tabling their hand reaches everyone
      // rather than only changing their own screen.
      revealed: Object.entries((room as { shown?: Record<string, unknown> }).shown ?? {})
        .filter(([, v]) => v === true)
        .map(([id]) => id),
      exposed: isNewPublishedHand ? {} : exposedFromRoom(room),
    });
    /*
     * The table first, the hole cards second, as two writes.
     *
     * These used to go up together, so a single view the rules would not
     * accept failed the public state along with it and the table stopped
     * advancing for everyone. Whatever is wrong with one player's cards, the
     * hand itself should still move: the public state is the part everybody
     * depends on, and it is already redacted, so publishing it alone reveals
     * nothing.
     */
    const table: Record<string, unknown> = {
      [`${roomPath(roomCode)}/publicState`]: publicState,
      [`${roomPath(roomCode)}/status`]: 'playing',
    };
    // A new hand forgets what was tabled in the last one, or cards stay face
    // up across hands. Keyed on the hand number rather than on the street:
    // tying it to "not a showdown" wiped a hand tabled after a pot won on a
    // fold, which never reaches a showdown and is the one case the Show
    // button exists for.
    if (isNewPublishedHand) {
      table[`${roomPath(roomCode)}/shown`] = null;
      table[`${roomPath(roomCode)}/exposed`] = null;
      table[`${roomPath(roomCode)}/handReady`] = null;
      table[`${roomPath(roomCode)}/runVotes`] = null;
      // Last hand's actions are spent. Left alone they piled up all night,
      // 286 of them in one room, and every phone joining or rejoining
      // downloaded the lot.
      table[`${roomPath(roomCode)}/actions`] = null;
    }
    // Cached before the write, so the room event this write raises on the
    // host already finds the state it describes rather than an older one.
    setCachedHostGame(roomCode, state);
    await updateRoot(db, table);
    lastPublished.set(roomCode, state);

    // Clear the view of anyone not holding cards this hand, rather than
    // leaving last hand's behind for them to look at.
    const views: Record<string, unknown> = {};
    const said: Record<string, unknown> = {};
    for (const playerId of Object.keys(room.players ?? {})) {
      const view = privateViews[playerId];
      views[viewPath(roomCode, playerId)] = view ?? null;
      said[playerId] = view ? [view.handNumber, view.holeCards] : null;
    }
    const viewsKey = JSON.stringify(said);
    if (lastViewsKey.get(roomCode) === viewsKey) return { ok: true };
    try {
      await updateRoot(db, views);
      lastViewsKey.set(roomCode, viewsKey);
    } catch (error) {
      // The hand is published and playable; someone may be missing their own
      // cards. Worth reporting, not worth failing the publish over.
      reportFirebaseError('publish-private-views', error);
      console.warn('Published the table but could not publish every private view.', error);
    }
    return { ok: true };
  } catch (error) {
    reportFirebaseError('publish-host-game-state', error);
    console.warn('Unable to publish Firebase game state.', error);
    return { ok: false, reason: getErrorMessage(error) };
  }
};

/*
 * One start per room at a time.
 *
 * A second tap on Start Game ran a second start against a room the first had
 * already moved to 'playing', and the rules refuse that rewrite, so the host
 * was told "permission denied" for a game that had in fact started. A tap
 * while a start is in flight now shares it, and a start for a room that is
 * already playing hands back the game it is playing.
 */
const startsInFlight = new Map<string, Promise<StartRoomGameResult>>();

export const startRoomGame = (code: string): Promise<StartRoomGameResult> => {
  const roomCode = cleanKey(code);
  const running = roomCode ? startsInFlight.get(roomCode) : undefined;
  if (running) return running;
  const start = startRoomGameOnce(code);
  if (roomCode) {
    startsInFlight.set(roomCode, start);
    void start.finally(() => startsInFlight.delete(roomCode));
  }
  return start;
};

const startRoomGameOnce = async (code: string): Promise<StartRoomGameResult> => {
  const db = getConfiguredDb();
  const roomCode = cleanKey(code);
  if (!db || !roomCode) {
    return unavailableResult();
  }

  const hostId = await authedPlayerId();
  if (!hostId) {
    return notSignedInResult();
  }

  try {
    const roomSnapshot = await get(ref(db, roomPath(roomCode)));
    if (!roomSnapshot.exists()) {
      return { ok: false, reason: 'Room does not exist.' };
    }

    const room = roomSnapshot.val() as RoomState;
    if (room.hostId !== hostId) {
      return { ok: false, reason: 'Only the host can start the game.' };
    }
    if (room.status === 'ended') {
      return { ok: false, reason: 'Room has ended.' };
    }
    const running = getCachedHostGame(roomCode);
    if (room.status === 'playing' && running) {
      return { ok: true, state: running };
    }

    const settings = settingsFromRoom(room);
    const tournamentStartedAt = isTournamentMode(settings.gameMode) ? Date.now() : null;
    const state = buildHostGame(room, `${roomCode}:${hostId}:${Date.now()}`);
    if (!state) {
      return { ok: false, reason: 'At least two connected players are required to start.' };
    }

    const { publicState, privateViews } = redactGameState(state, {
      code: roomCode,
      playerMeta: playerMetaFromRoom(room),
      updatedAt: Date.now(),
    });
    const updates: Record<string, unknown> = {
      [`${roomPath(roomCode)}/status`]: 'playing',
      // The browse list offers tables you can sit at, and this one has
      // started. Per-friend invites have to go too: clearing only the public
      // advert left a friend's invite pointing at a table that would refuse
      // them, which is what made Join Table look like it did nothing.
      ...discoveryTeardown(room, roomCode),
      [`${roomPath(roomCode)}/tournamentStartedAt`]: tournamentStartedAt,
      [`${roomPath(roomCode)}/publicState`]: publicState,
      [`${roomPath(roomCode)}/actions`]: null,
      [`${roomPath(roomCode)}/actionSeq`]: 0,
      [`${roomPath(roomCode)}/handReady`]: null,
    };

    // Same rule as every other publish: a view only exists for someone who
    // was dealt in, because one carrying an empty hand is refused and would
    // take the whole multi-path write down with it.
    for (const playerId of Object.keys(room.players ?? {})) {
      updates[viewPath(roomCode, playerId)] = privateViews[playerId] ?? null;
    }

    await updateRoot(db, updates);
    await registerDisconnect(db, roomCode, hostId, true);
    // A new game in a room that has hosted one before starts again at hand 1.
    setCachedHostGame(roomCode, state, true);
    lastPublished.set(roomCode, state);
    lastViewsKey.delete(roomCode);
    return { ok: true, state, publicState };
  } catch (error) {
    reportFirebaseError('start-room-game', error);
    console.warn('Unable to start Firebase room game.', error);
    return { ok: false, reason: getErrorMessage(error) };
  }
};

type ClaimHostResult = Result & { state?: GameState };

/**
 * Take over as host of a room whose host has gone, and deal the next hand.
 *
 * Two writes, in order:
 *
 * 1. The claim: hostId, hostName and this seat's isHost, with hostAwayAt
 *    cleared. The rules accept it only from a seated player, only while the
 *    current host's seat is empty or it has been away past the threshold and
 *    is not marked connected. A successful claim leaves a present host behind
 *    it, so a second claim racing the first is refused. That refusal is what
 *    makes "two phones both think it is them" safe.
 * 2. The next hand, published as host through the ordinary path, which also
 *    clears last hand's actions, reveals, votes and ready flags.
 *
 * They cannot be one write, because publicState and the private views are
 * host-only and the rules judge them against the room as it was before the
 * claim. If the publish fails it is retried a few times; the claim stands
 * either way, and this phone holds the dealt game in its cache.
 */
export const claimHost = async (code: string): Promise<ClaimHostResult> => {
  const db = getConfiguredDb();
  const roomCode = cleanKey(code);
  if (!db || !roomCode) return unavailableResult();
  const me = await authedPlayerId();
  if (!me) return notSignedInResult();

  try {
    const snapshot = await get(ref(db, roomPath(roomCode)));
    if (!snapshot.exists()) return { ok: false, reason: 'Room does not exist.' };
    const room = snapshot.val() as RoomState;
    // Rank and stagger are the caller's business; this only asks "may I at all".
    const decision = decideHostHandoff({ room, myId: me, now: Date.now(), hostGoneSince: 0 });
    if (decision.kind !== 'claim') return { ok: false, reason: 'The host is still here.' };
    const mine = room.players?.[me];
    if (!mine) return { ok: false, reason: 'Not seated at this table.' };

    const settings = settingsFromRoom(room);
    const nextHandNumber = (room.publicState?.handNumber ?? 0) + 1;
    /*
     * The tournament clock is the room's, not the old host's: the level comes
     * from tournamentStartedAt and the hand number, both published, so the new
     * host lands on the level everybody else would compute.
     */
    const level = tournamentLevelForMode({
      mode: settings.gameMode,
      startedAt: room.tournamentStartedAt ?? null,
      now: Date.now(),
      handNumber: nextHandNumber,
      levelLengthHands: settings.blindLevelLengthHands,
      startSmallBlind: settings.smallBlind,
    })?.level ?? null;
    const seated = Object.values(room.players ?? {}).filter((player) => player.id !== room.hostId);
    const state = room.publicState
      ? nextHandAfterHandoff({ publicState: room.publicState, seated, seed: `${roomCode}:${me}:${Date.now()}`, level })
      : null;

    /*
     * Cached before the claim lands. The claim's own room event makes this
     * phone the host on screen, and a host with no cache rebuilds itself from
     * the abandoned hand's public state, which has no deck, and could act on
     * a stale queued action against it before the new hand is published.
     */
    forgetHostedGame(roomCode);
    if (state) setCachedHostGame(roomCode, state, true);
    try {
      await updateRoot(db, {
        [`${roomPath(roomCode)}/hostId`]: me,
        [`${roomPath(roomCode)}/hostName`]: (mine.name ?? '').slice(0, 64),
        [`${roomPath(roomCode)}/hostAwayAt`]: null,
        [`${playerPath(roomCode, me)}/isHost`]: true,
        [`${playerPath(roomCode, me)}/connected`]: true,
      });
    } catch (error) {
      forgetHostedGame(roomCode);
      throw error;
    }
    await registerDisconnect(db, roomCode, me, true);

    if (!state) {
      // Fewer than two stacks left to play with: the table is over, and as
      // host this phone is now the one allowed to say so.
      await endRoom(roomCode, TOO_FEW_PLAYERS_REASON);
      return { ok: false, reason: TOO_FEW_PLAYERS_REASON };
    }

    let published: Result = { ok: false };
    for (let attempt = 0; attempt < 3 && !published.ok; attempt += 1) {
      // Full jitter, so a flaky connection is not hammered in lockstep.
      if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, Math.random() * 500 * 2 ** attempt));
      published = await publishHostGameState(roomCode, state);
    }
    return published.ok ? { ok: true, state } : { ...published, state };
  } catch (error) {
    // A refused claim is the ordinary outcome of losing the race.
    if (!isPermissionDenied(error)) reportFirebaseError('claim-host', error);
    return { ok: false, reason: getErrorMessage(error) };
  }
};

/**
 * Tell the room this phone is here, after a dropped connection.
 *
 * `onDisconnect` fires once. Nothing used to put `connected` back to true or
 * clear `hostAwayAt` when a phone came back, so a host who blinked looked
 * away for good, which now means somebody else takes the table over. The
 * seat's `isHost` is rewritten from the room as well: a host replaced while
 * away still says true, and the rules refuse every write to that seat that
 * does not correct it.
 */
export const markPresent = async (code: string): Promise<void> => {
  const db = getConfiguredDb();
  const roomCode = cleanKey(code);
  if (!db || !roomCode) return;
  const me = await authedPlayerId();
  if (!me) return;
  try {
    const snapshot = await get(ref(db, roomPath(roomCode)));
    if (!snapshot.exists()) return;
    const room = snapshot.val() as RoomState;
    if (room.status === 'ended' || !room.players?.[me]) return;
    const isHost = room.hostId === me;
    // A host replaced while away is a guest now. Its old game must not be
    // mistaken for the table's on the next mount or a later claim.
    if (!isHost) forgetHostedGame(roomCode);
    await updateRoot(db, {
      [`${playerPath(roomCode, me)}/connected`]: true,
      [`${playerPath(roomCode, me)}/isHost`]: isHost,
    });
    await registerDisconnect(db, roomCode, me, isHost);
  } catch (error) {
    reportFirebaseError('mark-present', error);
  }
};

export const subscribePrivateView = (
  code: string,
  cb: (view: RoomPrivateView | null) => void,
): (() => void) => {
  const db = getConfiguredDb();
  const roomCode = cleanKey(code);
  if (!db || !roomCode) {
    cb(null);
    return noop;
  }

  let unsubscribed = false;
  let offValue: (() => void) | null = null;

  authedPlayerId()
    .then((playerId) => {
      if (unsubscribed) {
        return;
      }
      if (!playerId) {
        cb(null);
        return;
      }
      offValue = onValue(
        ref(db, viewPath(roomCode, playerId)),
        (snapshot) => {
          cb(snapshot.exists() ? (snapshot.val() as RoomPrivateView) : null);
        },
        (error) => {
          reportFirebaseError('private-view-subscription-callback', error);
          console.warn('Firebase private view subscription failed.', error);
          cb(null);
        },
      );
    })
    .catch((error) => {
      reportFirebaseError('subscribe-private-view-auth', error);
      console.warn('Unable to subscribe to Firebase private view.', error);
      cb(null);
    });

  return () => {
    unsubscribed = true;
    offValue?.();
  };
};

export const endRoom = async (code: string, reason = 'ended'): Promise<Result> => {
  const db = getConfiguredDb();
  const roomCode = cleanKey(code);
  if (!db || !roomCode) {
    return unavailableResult();
  }

  const hostId = await authedPlayerId();
  if (!hostId) {
    return notSignedInResult();
  }

  try {
    const roomSnapshot = await get(ref(db, roomPath(roomCode)));
    if (!roomSnapshot.exists()) {
      return { ok: false, reason: 'Room does not exist.' };
    }
    const room = roomSnapshot.val() as RoomState;
    if (room.hostId !== hostId) {
      return { ok: false, reason: 'Only the host can end the room.' };
    }

    const updates: Record<string, unknown> = {
      [`${roomPath(roomCode)}/status`]: 'ended',
      [`${roomPath(roomCode)}/endedReason`]: reason.slice(0, 120),
      [`${roomPath(roomCode)}/endedAt`]: Date.now(),
      [`${roomPath(roomCode)}/hostAwayAt`]: null,
      [`${roomPath(roomCode)}/actions`]: null,
      [`${roomPath(roomCode)}/publicState`]: null,
      [`${roomPath(roomCode)}/handReady`]: null,
      // Stop advertising a table nobody can join any more, to anybody.
      ...discoveryTeardown(room, roomCode),
    };

    for (const playerId of Object.keys(room.players ?? {})) {
      updates[viewPath(roomCode, playerId)] = null;
      updates[userRoomPath(playerId, roomCode)] = null;
    }

    await updateRoot(db, updates);
    hostGameCache.delete(roomCode);
    return { ok: true };
  } catch (error) {
    reportFirebaseError('end-room', error);
    console.warn('Unable to end Firebase room.', error);
    return { ok: false, reason: getErrorMessage(error) };
  }
};

/**
 * A reaction, sent to the rest of the table.
 *
 * Emotes were local-only: tapping one showed a bubble over your own seat and
 * nothing left the device, so the feature looked like it worked while being
 * invisible to the person it was aimed at.
 *
 * Written under the sender's own uid and overwritten each time rather than
 * appended, so the node cannot be used as an unbounded log, and never throws:
 * a reaction that fails to send must not interrupt a hand.
 */
/** Matches the rules' one-second gate, plus slack for network jitter. */
export const EMOTE_MIN_GAP_MS = 1200;
const lastEmoteSentAt = new Map<string, number>();

export const sendEmoteToRoom = async (
  code: string,
  emote: { type: string; value: string; anim?: string },
): Promise<boolean> => {
  const db = getConfiguredDb();
  const roomCode = cleanKey(code);
  if (!db || !roomCode) return false;
  /*
   * The rules hold each sender to one reaction a second of server time.
   * Checking here as well keeps a fast double tap from becoming a refused
   * write and an error report; the slightly longer local gap absorbs network
   * jitter between two sends that left a second apart.
   */
  const now = Date.now();
  const previous = lastEmoteSentAt.get(roomCode) ?? 0;
  if (now - previous < EMOTE_MIN_GAP_MS) return false;
  lastEmoteSentAt.set(roomCode, now);
  try {
    const playerId = await authedPlayerId();
    if (!playerId) return false;
    await set(ref(db, emotePath(roomCode, playerId)), {
      type: emote.type,
      value: emote.value,
      ...(emote.anim ? { anim: emote.anim } : {}),
      // Server time, which the rules' one-a-second gate is measured in.
      ts: serverTimestamp(),
    });
    return true;
  } catch (error) {
    // A refusal here is the rate limit or the slur screen doing its job.
    if (!/permission[_ ]denied/i.test(getErrorMessage(error))) {
      reportFirebaseError('send-emote', error);
    }
    return false;
  }
};

/**
 * Who is sitting at a listed table.
 *
 * Read from the room rather than carried on the summary, because the summary
 * is written by the host and nobody updates it when a guest sits down, so its
 * player count was stale the moment anybody joined. A lobby is readable by
 * anyone signed in, which is what makes this possible without a second write
 * path and without trusting a count the host last touched at creation.
 */
/**
 * Delete the tables you host and are no longer at.
 *
 * The rules were changed to permit clearing an abandoned room, but nothing
 * ever did it, so a table survived its host indefinitely: one left over from
 * an older build sat in Public tables refusing everyone who tapped it. Only
 * the host can reliably tidy up, since only they may delete the room and its
 * adverts, so they do it on the way past.
 *
 * Deliberately called from the menu rather than from a table: reaching the
 * menu means you are not sitting at one of these. A room is spared unless it
 * has ended, or has gone untouched for longer than the grace period, so
 * stepping out to answer a message does not bin your own game.
 */
export const sweepMyStaleRooms = async (): Promise<number> => {
  const db = getConfiguredDb();
  if (!db) return 0;
  const uid = await authedPlayerId();
  if (!uid) return 0;

  let removed = 0;
  try {
    for (const code of await hostedRoomCodes(db, uid)) {
      const snapshot = await get(ref(db, roomPath(code)));
      const room = snapshot.val() as Partial<RoomState> | null;

      if (!snapshot.exists() || !room) {
        await updateRoot(db, { [userRoomPath(uid, code)]: null, [publicRoomPath(code)]: null });
        removed += 1;
        continue;
      }
      if (room.hostId !== uid) continue;

      const ended = room.status === 'ended';
      // createdAt covers rooms from before hostAwayAt existed, which is
      // exactly the case that produced the one that would not go away.
      const stamp = typeof (room as { hostAwayAt?: number }).hostAwayAt === 'number'
        ? (room as { hostAwayAt?: number }).hostAwayAt as number
        : typeof room.createdAt === 'number' ? room.createdAt : null;
      const stale = stamp !== null && Date.now() - stamp > ABANDONED_AFTER_MS;
      if (!ended && !stale) continue;

      const teardown: Record<string, unknown> = {
        [roomPath(code)]: null,
        [userRoomPath(uid, code)]: null,
        ...discoveryTeardown(room, code),
      };
      await updateRoot(db, teardown);
      removed += 1;
    }
  } catch (error) {
    reportFirebaseError('sweep-stale-rooms', error);
  }
  return removed;
};

export type RoomListingInfo = {
  seats: { id: string; name: string; palSeed?: string; palJson?: string }[];
  /** False when the advert outlived the table it points at. */
  joinable: boolean;
};

/**
 * What a listed table actually looks like right now.
 *
 * The advert is written by the host and then never touched, so on its own it
 * cannot say whether the room still exists, has already dealt, or was
 * abandoned hours ago. A table whose host walked away kept being offered, and
 * refused everyone who tapped it. Reading the room settles all three, and is
 * possible because a lobby is readable by anyone signed in.
 */
export const getRoomListingInfo = async (code: string, limit = 3): Promise<RoomListingInfo> => {
  const db = getConfiguredDb();
  const roomCode = cleanKey(code);
  if (!db || !roomCode) return { seats: [], joinable: true };
  try {
    const snapshot = await get(ref(db, roomPath(roomCode)));
    const room = snapshot.val() as Partial<RoomState> | null;
    if (!snapshot.exists() || !room) return { seats: [], joinable: false };
    if (room.status !== 'lobby' || isAbandonedRoom(room)) return { seats: [], joinable: false };
    return { seats: seatsOf(room, limit), joinable: true };
  } catch {
    // A table we cannot read is left alone rather than hidden on a guess.
    return { seats: [], joinable: true };
  }
};

const seatsOf = (room: Partial<RoomState>, limit: number) => {
  const players = (room.players as Record<string, RoomPlayer> | undefined) ?? {};
  return Object.values(players)
      // The host first, then everyone else, so the row always leads with the
      // person whose table it is.
    .sort((a, b) => Number(!!b.isHost) - Number(!!a.isHost) || (a.seatIndex ?? 0) - (b.seatIndex ?? 0))
    .slice(0, limit)
    .map((p) => ({ id: p.id, name: p.name, palSeed: p.palSeed, palJson: p.palJson }));
};

/**
 * Table your own hand, so the rest of the room can see it.
 *
 * Hole cards are published at a real showdown automatically, but a hand that
 * won because everyone folded is never shown, which is precisely when someone
 * wants to reveal a bluff. Choosing to show was local state and changed
 * nothing on anybody else's screen.
 *
 * Only the owner can set their own flag, so this cannot be used to expose
 * another player, and the host clears the node when the next hand is dealt.
 */
export const revealOwnHand = async (code: string): Promise<boolean> => {
  const db = getConfiguredDb();
  const roomCode = cleanKey(code);
  if (!db || !roomCode) return false;
  try {
    const playerId = await authedPlayerId();
    if (!playerId) return false;
    await set(ref(db, shownPath(roomCode, playerId)), true);
    return true;
  } catch (error) {
    reportFirebaseError('reveal-own-hand', error);
    return false;
  }
};

/**
 * Expose one hole card during a live hand.
 *
 * This is deliberately separate from `shown`: showing one card is not a
 * showdown decision, and the host publishes only the chosen slot rather than
 * treating the whole hand as tabled.
 */
export const exposeOwnCard = async (code: string, index: HoleCardIndex): Promise<boolean> => {
  const db = getConfiguredDb();
  const roomCode = cleanKey(code);
  if (!db || !roomCode) return false;
  try {
    const playerId = await authedPlayerId();
    if (!playerId) return false;
    await set(ref(db, exposedPath(roomCode, playerId, index)), true);
    return true;
  } catch (error) {
    reportFirebaseError('expose-own-card', error);
    return false;
  }
};

/** Who has tabled their hand this hand. */
export const subscribeShownHands = (
  code: string,
  cb: (playerIds: string[]) => void,
): (() => void) => {
  const db = getConfiguredDb();
  const roomCode = cleanKey(code);
  if (!db || !roomCode) return noop;
  try {
    return onValue(ref(db, `${roomPath(roomCode)}/shown`), (snapshot) => {
      const value = (snapshot.val() as Record<string, unknown> | null) ?? {};
      cb(Object.entries(value).filter(([, v]) => v === true).map(([k]) => k));
    });
  } catch (error) {
    reportFirebaseError('subscribe-shown-hands', error);
    return noop;
  }
};

/** Who has exposed at least one card during this hand. */
export const subscribeExposedCards = (
  code: string,
  cb: () => void,
): (() => void) => {
  const db = getConfiguredDb();
  const roomCode = cleanKey(code);
  if (!db || !roomCode) return noop;
  try {
    return onValue(ref(db, `${roomPath(roomCode)}/exposed`), (snapshot) => {
      if (snapshot.exists()) cb();
    });
  } catch (error) {
    reportFirebaseError('subscribe-exposed-cards', error);
    return noop;
  }
};

/** Mark this player ready to leave the current hand behind. */
export const markHandReady = async (code: string, handNumber: number): Promise<Result> => {
  const db = getConfiguredDb();
  const roomCode = cleanKey(code);
  if (!db || !roomCode) return unavailableResult();

  const playerId = await authedPlayerId();
  if (!playerId) return notSignedInResult();

  const record = toDbHandReady(handNumber);
  if (!record) {
    return { ok: false, reason: 'Hand number is invalid.' };
  }

  try {
    await set(ref(db, handReadyPath(roomCode, playerId)), record);
    return { ok: true };
  } catch (error) {
    reportFirebaseError('mark-hand-ready', error);
    return { ok: false, reason: getErrorMessage(error) };
  }
};

/** Readiness flags for the hand number stored in each value. */
export const subscribeHandReady = (
  code: string,
  cb: (ready: Record<string, HandReadyRecord>) => void,
): (() => void) => {
  const db = getConfiguredDb();
  const roomCode = cleanKey(code);
  if (!db || !roomCode) return noop;

  try {
    return onValue(ref(db, `${roomPath(roomCode)}/handReady`), (snapshot) => {
      const value = (snapshot.val() as Record<string, unknown> | null) ?? {};
      const ready: Record<string, HandReadyRecord> = {};
      for (const [playerId, record] of Object.entries(value)) {
        const parsed = roomHandReadyFrom(record);
        if (parsed) ready[playerId] = parsed;
      }
      cb(ready);
    });
  } catch (error) {
    reportFirebaseError('subscribe-hand-ready', error);
    return noop;
  }
};

/** Vote for how many boards to run after everyone is all in. */
export const voteRunItTwice = async (code: string, choice: 1 | 2 | 3 | 4): Promise<RunVoteResult> => {
  const db = getConfiguredDb();
  const roomCode = cleanKey(code);
  if (!db || !roomCode) return unavailableResult();

  const playerId = await authedPlayerId();
  if (!playerId) return notSignedInResult();

  const vote = toDbRunVote(choice);
  try {
    await set(ref(db, runVotePath(roomCode, playerId)), vote);
    return { ok: true, vote };
  } catch (error) {
    reportFirebaseError('vote-run-it-twice', error);
    return { ok: false, reason: getErrorMessage(error) };
  }
};

/**
 * Ask the host to rebuy this seat.
 *
 * A guest cannot mutate the game state that matters. The node carries no chip
 * amount on purpose: the host derives that from its table config when it
 * handles the request.
 */
export const requestRebuy = async (code: string, amount?: number): Promise<RebuyRequestResult> => {
  const db = getConfiguredDb();
  const roomCode = cleanKey(code);
  if (!db || !roomCode) return unavailableResult();

  const playerId = await authedPlayerId();
  if (!playerId) return notSignedInResult();

  const request = toDbRebuyRequest(playerId, amount);
  try {
    await set(ref(db, rebuyPath(roomCode, playerId)), request);
    return { ok: true, request };
  } catch (error) {
    reportFirebaseError('request-rebuy', error);
    console.warn('Unable to request Firebase rebuy.', error);
    return { ok: false, reason: getErrorMessage(error) };
  }
};

/** Clears a rebuy request after the host has handled it. */
export const clearRebuyRequest = async (code: string, playerId: string): Promise<void> => {
  const db = getConfiguredDb();
  const roomCode = cleanKey(code);
  const cleanPlayerId = cleanKey(playerId);
  if (!db || !roomCode || !cleanPlayerId) return;

  try {
    await set(ref(db, rebuyPath(roomCode, cleanPlayerId)), null);
  } catch (error) {
    reportFirebaseError('clear-rebuy-request', error);
  }
};

/**
 * Cast this seat's approve/deny on another player's pending rebuy.
 *
 * Written under the requester's node keyed by the voter, so each player owns
 * only their own answer. The host tallies these; a single approval carries it.
 */
export const castRebuyVote = async (code: string, requesterId: string, approve: boolean): Promise<Result> => {
  const db = getConfiguredDb();
  const roomCode = cleanKey(code);
  const cleanRequesterId = cleanKey(requesterId);
  if (!db || !roomCode || !cleanRequesterId) return unavailableResult();

  const voterId = await authedPlayerId();
  if (!voterId) return notSignedInResult();

  try {
    const vote: RoomRebuyVote = { approve, ts: Date.now() };
    await set(ref(db, rebuyVotePath(roomCode, cleanRequesterId, voterId)), vote);
    return { ok: true };
  } catch (error) {
    reportFirebaseError('cast-rebuy-vote', error);
    return { ok: false, reason: getErrorMessage(error) };
  }
};

/** Clears every vote on a requester's rebuy once the host has settled it. */
export const clearRebuyVotes = async (code: string, requesterId: string): Promise<void> => {
  const db = getConfiguredDb();
  const roomCode = cleanKey(code);
  const cleanRequesterId = cleanKey(requesterId);
  if (!db || !roomCode || !cleanRequesterId) return;

  try {
    await set(ref(db, rebuyVotesPath(roomCode, cleanRequesterId)), null);
  } catch (error) {
    reportFirebaseError('clear-rebuy-votes', error);
  }
};

/** Rebuy requests from seated players, delivered to the host. */
export const subscribeRebuyRequests = (
  code: string,
  cb: (request: RoomRebuyRequest) => void,
): (() => void) => {
  const db = getConfiguredDb();
  const roomCode = cleanKey(code);
  if (!db || !roomCode) return noop;

  const seen = new Map<string, number>();
  try {
    return onValue(ref(db, rebuysPath(roomCode)), (snapshot) => {
      const value = snapshot.val() as Record<string, unknown> | null;
      if (!value) return;
      for (const [playerId, raw] of Object.entries(value)) {
        if (!isRoomRebuyRequest(playerId, raw)) continue;
        if ((seen.get(playerId) ?? 0) >= raw.ts) continue;
        seen.set(playerId, raw.ts);
        cb(raw);
      }
    }, (error) => {
      reportFirebaseError('rebuy-subscription-callback', error);
      console.warn('Firebase rebuy subscription failed.', error);
    });
  } catch (error) {
    reportFirebaseError('subscribe-rebuy-requests', error);
    console.warn('Unable to subscribe to Firebase rebuy requests.', error);
    return noop;
  }
};

/**
 * Every rebuy request currently open in the room, on every change.
 *
 * Unlike `subscribeRebuyRequests`, which hands the host each new request once,
 * this delivers the whole set each time, removals included. Voters need that to
 * know when a request they were asked about has been settled, and the host
 * needs it to keep re-tallying a request while its votes come in.
 */
export const subscribePendingRebuys = (
  code: string,
  cb: (requests: RoomRebuyRequest[]) => void,
): (() => void) => {
  const db = getConfiguredDb();
  const roomCode = cleanKey(code);
  if (!db || !roomCode) return noop;

  try {
    return onValue(ref(db, rebuysPath(roomCode)), (snapshot) => {
      const value = snapshot.val() as Record<string, unknown> | null;
      const requests: RoomRebuyRequest[] = [];
      for (const [playerId, raw] of Object.entries(value ?? {})) {
        if (isRoomRebuyRequest(playerId, raw)) requests.push(raw);
      }
      cb(requests);
    }, (error) => {
      reportFirebaseError('pending-rebuys-callback', error);
    });
  } catch (error) {
    reportFirebaseError('subscribe-pending-rebuys', error);
    return noop;
  }
};

/** Every approve/deny on open rebuys, keyed requester then voter, on every change. */
export const subscribeRebuyVotes = (
  code: string,
  cb: (votes: Record<string, Record<string, RoomRebuyVote>>) => void,
): (() => void) => {
  const db = getConfiguredDb();
  const roomCode = cleanKey(code);
  if (!db || !roomCode) return noop;

  try {
    return onValue(ref(db, `${roomPath(roomCode)}/rebuyVotes`), (snapshot) => {
      const value = snapshot.val() as Record<string, Record<string, unknown>> | null;
      const votes: Record<string, Record<string, RoomRebuyVote>> = {};
      for (const [requesterId, byVoter] of Object.entries(value ?? {})) {
        for (const [voterId, raw] of Object.entries(byVoter ?? {})) {
          const vote = raw as Partial<RoomRebuyVote> | null;
          if (!vote || typeof vote.approve !== 'boolean' || typeof vote.ts !== 'number') continue;
          (votes[requesterId] ??= {})[voterId] = { approve: vote.approve, ts: vote.ts };
        }
      }
      cb(votes);
    }, (error) => {
      reportFirebaseError('rebuy-votes-callback', error);
    });
  } catch (error) {
    reportFirebaseError('subscribe-rebuy-votes', error);
    return noop;
  }
};

/** Reactions from everyone else at the table. */
export const subscribeEmotes = (
  code: string,
  cb: (playerId: string, emote: { type: string; value: string; anim?: string; ts: number }) => void,
): (() => void) => {
  const db = getConfiguredDb();
  const roomCode = cleanKey(code);
  if (!db || !roomCode) return noop;

  // Only fire for reactions newer than the moment we subscribed, or joining a
  // table would replay whatever the last person happened to send.
  const joinedAt = Date.now();
  const lastSeen = new Map<string, number>();
  try {
    return onValue(ref(db, `${roomPath(roomCode)}/emotes`), (snapshot) => {
      const value = snapshot.val() as Record<string, { type?: unknown; value?: unknown; anim?: unknown; ts?: unknown }> | null;
      if (!value) return;
      for (const [playerId, raw] of Object.entries(value)) {
        const ts = typeof raw?.ts === 'number' ? raw.ts : 0;
        if (ts <= joinedAt) continue;
        if ((lastSeen.get(playerId) ?? 0) >= ts) continue;
        lastSeen.set(playerId, ts);
        if (typeof raw?.type !== 'string' || typeof raw?.value !== 'string') continue;
        cb(playerId, {
          type: raw.type,
          value: raw.value,
          ...(typeof raw.anim === 'string' ? { anim: raw.anim } : {}),
          ts,
        });
      }
    });
  } catch (error) {
    reportFirebaseError('subscribe-emotes', error);
    return noop;
  }
};

/** Pushes an action event and advances the room action sequence when possible. */
export const pushAction = async (code: string, action: RoomAction): Promise<PushActionResult> => {
  const db = getConfiguredDb();
  const roomCode = cleanKey(code);
  if (!db || !roomCode) {
    return unavailableResult();
  }
  const playerId = await authedPlayerId();
  if (!playerId) {
    return notSignedInResult();
  }

  let lastFailure: string | undefined;
  for (let attempt = 0; attempt < ACTION_PUSH_RETRIES; attempt += 1) {
    try {
      const seqSnapshot = await get(ref(db, actionSeqPath(roomCode)));
      const sequenced = nextActionSeq(seqSnapshot.exists() ? seqSnapshot.val() : 0);
      if (!sequenced.ok || typeof sequenced.seq !== 'number') {
        return sequenced;
      }

      const actionRef = push(ref(db, actionsPath(roomCode)));
      if (!actionRef.key) {
        return { ok: false, reason: 'Could not allocate an action key.' };
      }

      const actionValue = toDbAction({ ...action, playerId }, sequenced.seq);
      await updateRoot(db, {
        [`${actionsPath(roomCode)}/${actionRef.key}`]: actionValue,
        [actionSeqPath(roomCode)]: actionValue.seq,
      });
      return { ok: true, action: actionValue };
    } catch (error) {
      lastFailure = getErrorMessage(error);
      if (attempt === ACTION_PUSH_RETRIES - 1) {
        reportFirebaseError('push-action', error);
        console.warn('Unable to push Firebase room action.', error);
      }
    }
  }

  return { ok: false, reason: lastFailure ?? 'Unable to push action.' };
};

/** Subscribes to newly observed room actions and ignores duplicates by push key. */
export const subscribeActions = (code: string, cb: (action: RoomAction) => void): (() => void) => {
  const db = getConfiguredDb();
  const roomCode = cleanKey(code);
  if (!db || !roomCode) {
    return noop;
  }

  const seenKeys = new Set<string>();
  let lastDeliveredSeq = 0;

  try {
    return onValue(
      ref(db, actionsPath(roomCode)),
      (snapshot) => {
        const value = snapshot.val() as Record<string, unknown> | null;
        if (!value) {
          return;
        }

        Object.entries(value)
          .filter((entry): entry is [string, RoomAction] => isRoomAction(entry[1]))
          .filter(([key]) => !seenKeys.has(key))
          .sort(([, actionA], [, actionB]) => actionA.seq - actionB.seq || actionA.ts - actionB.ts)
          .forEach(([key, action]) => {
            seenKeys.add(key);
            if (action.seq <= lastDeliveredSeq) {
              return;
            }
            lastDeliveredSeq = action.seq;
            cb(action);
          });
      },
      (error) => {
        reportFirebaseError('action-subscription-callback', error);
        console.warn('Firebase action subscription failed.', error);
      },
    );
  } catch (error) {
    reportFirebaseError('subscribe-actions', error);
    console.warn('Unable to subscribe to Firebase room actions.', error);
    return noop;
  }
};

/** Updates a player's presence and registers onDisconnect cleanup when connected. */
/**
 * Republish the table's rules after the host changes one mid game.
 *
 * Only the host's engine deals, so the blinds themselves reach everybody
 * through the published hand. This is for what guests derive on their own,
 * like the tournament ladder in the header, which otherwise kept reading the
 * rules the room was opened with.
 */
export const publishRoomSettings = async (code: string, settingsJson: string): Promise<Result> => {
  const db = getConfiguredDb();
  const roomCode = cleanKey(code);
  if (!db || !roomCode) return unavailableResult();
  try {
    await updateRoot(db, { [`${roomPath(roomCode)}/settingsJson`]: settingsJson });
    return { ok: true };
  } catch (error) {
    reportFirebaseError('publish-room-settings', error);
    return { ok: false, reason: getErrorMessage(error) };
  }
};

/**
 * Republish your own Pal to a room you are seated at, after editing it mid game.
 *
 * The room's player record is where everyone else reads your face from, and it
 * was only ever written on joining, so a Pal changed at the table stayed the
 * old one on every other phone until the next game.
 *
 * Only the one child is written. The rules let a seated player rewrite their
 * own record on a room that has not ended as long as the seat, the stack and
 * the role are unchanged, and evaluate that against the merged record, so a
 * single-field write passes without carrying the rest along. Callers do not
 * await it: like any Realtime Database write it can sit queued while offline,
 * and nobody is waiting on a face to arrive.
 */
export const setPlayerPal = async (code: string, palJson: string): Promise<Result> => {
  const db = getConfiguredDb();
  const roomCode = cleanKey(code);
  if (!db || !roomCode) return unavailableResult();
  // Over the rules' 600 character cap the write would be refused anyway, and
  // `toDbPlayer` truncating it would publish JSON that no longer parses.
  if (palJson.length > 600) return { ok: false, reason: 'Pal is too large to publish.' };
  try {
    const playerId = await authedPlayerId();
    if (!playerId) return { ok: false, reason: 'Not signed in.' };
    await set(ref(db, `${playerPath(roomCode, playerId)}/palJson`), palJson);
    return { ok: true };
  } catch (error) {
    reportFirebaseError('set-player-pal', error);
    return { ok: false, reason: getErrorMessage(error) };
  }
};

export const setPlayerConnected = async (
  code: string,
  playerId: string,
  connected: boolean,
): Promise<void> => {
  const db = getConfiguredDb();
  const roomCode = cleanKey(code);
  const cleanPlayerId = (await authedPlayerId()) ?? cleanKey(playerId);
  if (!db || !roomCode || !cleanPlayerId) {
    return;
  }

  try {
    const connectedRef = ref(db, playerConnectedPath(roomCode, cleanPlayerId));
    if (connected) {
      await registerDisconnect(db, roomCode, cleanPlayerId);
    } else {
      await onDisconnect(connectedRef).cancel();
    }

    await set(connectedRef, connected);
  } catch (error) {
    reportFirebaseError('set-player-connected', error);
    console.warn('Unable to update Firebase player presence.', error);
  }
};
