export { getDb, isFirebaseConfigured } from './config';
export { startPresence, subscribeFriendLive } from './presence';
export type { PresenceRecord, FriendLive } from './presence';
export { deleteCurrentAuthUser, ensureSignedIn, getAuthUid, authReady, signOutFirebase } from './auth';
export {
  GOOGLE_ANDROID_CLIENT_ID,
  GOOGLE_IOS_CLIENT_ID,
  GOOGLE_WEB_CLIENT_ID,
  googleSignUpField,
  isGoogleSignInConfigured,
  signInWithGoogleIdToken,
} from './googleAuth';
export type { GoogleIdentity, GoogleSignInResult } from './googleAuth';
export { appleSignUpField, isAppleSignInAvailable, signInWithApple } from './appleAuth';
export type { AppleIdentity, AppleSignInResult } from './appleAuth';
export {
  acceptFriendRequest,
  blockUser,
  deleteOnlineAccount,
  declineFriendRequest,
  normalizeHandle,
  publishUserDirectory,
  removeFriendship,
  reportUser,
  resolveHandle,
  searchHandles,
  HANDLE_SEARCH_MIN_PREFIX,
  sendFriendRequest,
  subscribeSocialGraph,
} from './friends';
export type {
  BlockRecord,
  DeleteAccountHints,
  DirectoryMatch,
  DirectoryUser,
  FirebaseFriendResult,
  FriendEdgeRecord,
  FriendRequestRecord,
  ReportContext,
  ReportRecord,
  SocialSnapshot,
} from './friends';
export {
  createRoom,
  clearRebuyRequest,
  castRebuyVote,
  clearRebuyVotes,
  endRoom,
  HOST_DISCONNECTED_REASON,
  HOST_LEFT_REASON,
  TOO_FEW_PLAYERS_REASON,
  markHandReady,
  publishRoomSettings,
  subscribeHandReady,
  subscribeRoomClosure,
  getCachedHostGame,
  inviteFriendToRoom,
  isRoomResumeAvailable,
  joinRoom,
  leaveRoom,
  removePlayerFromRoom,
  publishHostGameState,
  pushAction,
  requestRebuy,
  voteRunItTwice,
  setPlayerConnected,
  setPlayerPal,
  subscribeActions,
  subscribeRebuyRequests,
  subscribePendingRebuys,
  subscribeRebuyVotes,
  sendEmoteToRoom,
  subscribeEmotes,
  exposeOwnCard,
  subscribeExposedCards,
  revealOwnHand,
  subscribeShownHands,
  getRoomListingInfo,
  sweepMyStaleRooms,
  subscribePrivateView,
  isRoomCodeTaken,
  subscribeRoom,
  startRoomGame,
  claimHost,
  markPresent,
} from './roomSync';
export type { RoomClosureNotice } from './roomSync';
export type { RoomAction, RoomPlayer, RoomPrivateView, RoomRebuyRequest, RoomState, RoomStatus } from './types';
