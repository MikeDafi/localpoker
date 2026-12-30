import { isFirebaseConfigured } from './config';
import { getAuthInstance, noteSignedInUid } from './auth';
import { captureError } from '../telemetry';
import { fitSuggestedName } from '../../game/playerName';

/**
 * Sign in with Apple, offered beside Google.
 *
 * App Review guideline 4.8: an app that offers a third-party login (Google)
 * must also offer one that collects only name and email, lets the user hide
 * their email, and does no ad tracking. Sign in with Apple is that option, and
 * 1.0.0 was rejected for not having it.
 *
 * Native iOS only. The Apple sheet hands back an identity token whose `nonce`
 * claim is the SHA-256 of a random string we generated; Firebase checks it
 * against the raw string, so a token lifted from somewhere else cannot be
 * replayed into a session here.
 */

export type AppleIdentity = {
  uid: string;
  email: string | null;
  /** Only sent by Apple the first time this Apple ID signs into the app. */
  givenName: string | null;
  /** True when the anonymous guest session was upgraded in place. */
  linked: boolean;
};

export type AppleSignInResult =
  | { ok: true; identity: AppleIdentity }
  | { ok: false; reason: string; cancelled?: boolean };

const ALREADY_CLAIMED = new Set([
  'auth/credential-already-in-use',
  'auth/email-already-in-use',
  'auth/account-exists-with-different-credential',
  'auth/provider-already-linked',
]);

const errorCode = (error: unknown): string =>
  typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code: unknown }).code)
    : '';

const SIGN_IN_FAILED = 'Apple sign-in did not complete. Check your connection and try again.';

/** True when this device can show the Apple sheet and online play is set up. */
export async function isAppleSignInAvailable(platform: string): Promise<boolean> {
  if (platform !== 'ios' || !isFirebaseConfigured()) return false;
  try {
    const Apple = await import('expo-apple-authentication');
    return await Apple.isAvailableAsync();
  } catch {
    return false;
  }
}

/**
 * Show the Apple sheet and turn its answer into a Firebase session, linking an
 * anonymous guest in place exactly like the Google flow does, and falling back
 * to the existing account when this Apple ID already has one.
 */
export async function signInWithApple(): Promise<AppleSignInResult> {
  if (!isFirebaseConfigured()) {
    return { ok: false, reason: 'Online play is not configured in this build.' };
  }

  let identityToken: string | null = null;
  let rawNonce = '';
  let givenName: string | null = null;
  let appleEmail: string | null = null;
  try {
    const Apple = await import('expo-apple-authentication');
    const Crypto = await import('expo-crypto');
    rawNonce = Crypto.randomUUID() + Crypto.randomUUID();
    const hashedNonce = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, rawNonce);
    const credential = await Apple.signInAsync({
      requestedScopes: [
        Apple.AppleAuthenticationScope.FULL_NAME,
        Apple.AppleAuthenticationScope.EMAIL,
      ],
      nonce: hashedNonce,
    });
    identityToken = credential.identityToken;
    givenName = credential.fullName?.givenName?.trim() || null;
    appleEmail = credential.email;
  } catch (error) {
    if (errorCode(error) === 'ERR_REQUEST_CANCELED') {
      return { ok: false, reason: '', cancelled: true };
    }
    captureError(error, { tags: { area: 'firebase-auth', operation: 'apple-sheet' } });
    return { ok: false, reason: SIGN_IN_FAILED };
  }
  if (!identityToken) return { ok: false, reason: SIGN_IN_FAILED };

  try {
    const authMod = await import('firebase/auth');
    const auth = await getAuthInstance();
    if (!auth) return { ok: false, reason: SIGN_IN_FAILED };

    const credential = new authMod.OAuthProvider('apple.com').credential({ idToken: identityToken, rawNonce });
    const anonymous = auth.currentUser?.isAnonymous ? auth.currentUser : null;

    let user: import('firebase/auth').User;
    let linked = false;
    if (anonymous) {
      try {
        user = (await authMod.linkWithCredential(anonymous, credential)).user;
        linked = true;
      } catch (error) {
        if (!ALREADY_CLAIMED.has(errorCode(error))) throw error;
        user = (await authMod.signInWithCredential(auth, credential)).user;
      }
    } else {
      user = (await authMod.signInWithCredential(auth, credential)).user;
    }

    noteSignedInUid(user.uid);
    return {
      ok: true,
      identity: { uid: user.uid, email: user.email ?? appleEmail, givenName, linked },
    };
  } catch (error) {
    captureError(error, { tags: { area: 'firebase-auth', operation: 'apple-sign-in' } });
    return { ok: false, reason: SIGN_IN_FAILED };
  }
}

/**
 * The name to seed a brand new account with. Apple's first-sign-in given name
 * wins; a hidden relay address (`xyz@privaterelay.appleid.com`) is gibberish
 * as a name, so it is skipped and the directory falls back to a friend code.
 */
export function appleSignUpField(identity: AppleIdentity): { name?: string } {
  const fromGivenName = fitSuggestedName(identity.givenName);
  if (fromGivenName) return { name: fromGivenName };
  const email = identity.email ?? '';
  if (!email || email.endsWith('@privaterelay.appleid.com')) return {};
  const name = fitSuggestedName(email.split('@')[0]);
  return name ? { name } : {};
}
