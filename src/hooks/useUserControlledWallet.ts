import { useState, useEffect, useCallback, useRef } from 'react';
import { getSocialProviderInfo } from '../config/socialAuthConfig';
import type { NetworkMode } from '../config/networks/networkRegistry';
import { useNetworkMode } from '../context/NetworkModeContext';
import { normalizeCircleBlockchain } from '../utils/circleBlockchain';
import { isRealTxHash } from '../utils/ucwTxHash';
import { prepareCircleTypedData } from '../services/ucwTypedData';
import { setLastAuthMethod } from '../utils/lastAuthMethod';

export interface UcwWalletInfo {
  id: string;
  address: string;
  blockchain: string;
  state: string;
  userToken?: string;
}

export interface ExecuteContractCallParams {
  contractAddress: string;
  abiFunctionSignature?: string;
  abiParameters?: any[];
  callData?: string;
  amount?: string;
  blockchain?: string;
  walletId?: string;
  feeLevel?: 'LOW' | 'MEDIUM' | 'HIGH';
}

export interface SignTypedDataParams {
  data: any;
  memo?: string;
  blockchain?: string;
  walletId?: string;
}

export interface ExecuteTransferParams {
  destinationAddress: string;
  amount: string;
  tokenId?: string;
  tokenAddress?: string;
  tokenSymbol?: string;
  blockchain?: string;
  feeLevel?: 'LOW' | 'MEDIUM' | 'HIGH';
  walletId?: string;
}

export type AuthMethodType = 'google' | 'apple' | 'facebook' | 'email' | 'pin' | null;
export type AuthPhaseType = 'idle' | 'requesting' | 'awaiting_code' | 'creating_wallet' | 'success' | 'error';

const UCW_TOKEN_EXPIRY_MS = 55 * 60 * 1000; // 55 minutes validity

export function cleanupCircleIframe(): void {
  if (typeof document === 'undefined') return;
  const iframe = document.getElementById('sdkIframe');
  if (iframe && iframe.parentNode) {
    iframe.parentNode.removeChild(iframe);
  }
}

export function parseCircleAuthError(err: any): string {
  if (!err) return 'An unknown error occurred.';
  const msg = err?.message || (typeof err === 'string' ? err : JSON.stringify(err));
  const code = err?.code || err?.response?.data?.code || err?.statusCode || err?.status;

  if (code === 401 || String(code) === '401' || msg.includes('401') || msg.toLowerCase().includes('invalid credentials')) {
    return 'Circle API authentication error (401). Please verify the Circle API key for the selected network.';
  }
  if (code === 429 || String(code) === '429' || msg.includes('429') || msg.toLowerCase().includes('rate limit')) {
    return 'Too many requests. Please wait a moment and try again.';
  }
  if (code === 155138 || msg.toLowerCase().includes('smtp') || msg.includes('email sending failed')) {
    return 'Email delivery error: SMTP provider might not be configured on Circle Console.';
  }
  if (code === 155104 || String(code) === '155104') {
    return 'Session expired (invalid user token). Please sign in again.';
  }
  if (code === 155101 || String(code) === '155101') {
    return 'Device session not found. Please refresh the page and try again.';
  }
  if (code === 155130 || String(code) === '155130') {
    return 'Verification code (OTP) expired. Please request a new code.';
  }
  if (code === 155131 || String(code) === '155131') {
    return 'Invalid verification code token. Please request a new code.';
  }
  if (code === 155133 || String(code) === '155133') {
    return 'The verification code you entered is invalid. Please check the 6-digit code.';
  }
  if (code === 155134 || String(code) === '155134') {
    return 'Verification code does not match. Please verify the code sent to your email.';
  }
  if (code === 155139 || String(code) === '155139') {
    return 'Social login token expired. Please try signing in again.';
  }
  if (code === 155140 || String(code) === '155140') {
    return 'Circle rejected the SSO token (155140): verify that the Google Client ID in Circle Developer Console matches VITE_GOOGLE_CLIENT_ID for this network (Testnet/Mainnet).';
  }
  if (code === 155143 || String(code) === '155143' || code === 155144 || String(code) === '155144') {
    return 'Device login token expired or invalid. Please try signing in again.';
  }
  if (code === 155146 || String(code) === '155146') {
    return 'Security lock applied due to 3 failed attempts. Please request a new verification code.';
  }
  if (code === 'UCW_MAW_CAP_REACHED' || msg.includes('UCW_MAW_CAP_REACHED') || msg.includes('monthly free-tier cap')) {
    return 'Mainnet Circle UCW monthly free-tier wallet cap reached. Connect an EVM browser wallet or Solflare for Mainnet.';
  }
  if (code === 'UCW_MAINNET_NOT_CONFIGURED' || msg.includes('UCW_MAINNET_NOT_CONFIGURED')) {
    return 'Circle UCW Mainnet is not configured on this server yet. Use an EVM wallet or Solflare on Mainnet.';
  }
  if (code === 155106 || String(code) === '155106') {
    return 'User account already exists.';
  }
  return msg || 'An error occurred during the operation.';
}

function ucwStorageKey(
  baseKey: 'address' | 'encryption_key' | 'auth_method' | 'token_expires_at' | 'device_id' | 'oauth_dt' | 'oauth_dek',
  mode: NetworkMode
): string {
  return mode === 'mainnet' ? `arc_ucw_mainnet_${baseKey}` : `arc_ucw_${baseKey}`;
}

function ucwApiUrl(action: string, mode: NetworkMode): string {
  return `/api/ucw?action=${encodeURIComponent(action)}&networkMode=${mode}`;
}

const ucwMemorySessions: Record<
  NetworkMode,
  { userToken: string; deviceToken: string; deviceEncryptionKey: string }
> = {
  testnet: { userToken: '', deviceToken: '', deviceEncryptionKey: '' },
  mainnet: { userToken: '', deviceToken: '', deviceEncryptionKey: '' },
};

/** Mirrors the session into the API's mode-scoped httpOnly cookie. Never throws. */
async function persistUcwSession(
  payload: {
    userToken?: string;
    encryptionKey?: string;
    walletId?: string;
    address?: string;
    deviceToken?: string;
    deviceEncryptionKey?: string;
  },
  mode: NetworkMode = 'testnet'
): Promise<boolean> {
  // establishSession requires userToken; skip pre-auth device-token calls until login completes.
  if (!payload.userToken) return false;
  try {
    const res = await fetch('/api/ucw?action=establishSession', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, networkMode: mode }),
    });
    const data = await res.json().catch(() => ({}));
    return Boolean(res.ok && data?.success)
  } catch {
    return false
  }
}

/** Drops the server-side session cookie for the active mode (best effort). */
async function clearUcwSession(mode: NetworkMode = 'testnet'): Promise<void> {
  try {
    await fetch('/api/ucw?action=clearSession', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ networkMode: mode }),
    })
  } catch {
    // Ignore: the local state is cleared by the caller regardless.
  }
}

/**
 * Removes the legacy credential keys an earlier build left in localStorage.
 */
function purgeLegacyUcwCredentials(): void {
  if (typeof window === 'undefined') return
  localStorage.removeItem('arc_ucw_user_token')
  localStorage.removeItem('arc_ucw_device_token')
  localStorage.removeItem('arc_ucw_device_encryption_key')
}

/**
 * Whether this tab may restore a UCW identity on load for `mode`.
 */
function isStoredTokenValid(mode: NetworkMode = 'testnet'): boolean {
  if (typeof window === 'undefined') return false;
  const addrKey = ucwStorageKey('address', mode);
  const expKey = ucwStorageKey('token_expires_at', mode);
  const address = localStorage.getItem(addrKey);
  const expiresAt = Number(localStorage.getItem(expKey) || 0);
  if (!address) return false;
  if (Date.now() > expiresAt) {
    localStorage.removeItem(addrKey);
    localStorage.removeItem(ucwStorageKey('encryption_key', mode));
    localStorage.removeItem(ucwStorageKey('auth_method', mode));
    localStorage.removeItem(expKey);
    if (mode === 'testnet') purgeLegacyUcwCredentials();
    return false;
  }
  return true;
}

export function useUserControlledWallet() {
  const { mode } = useNetworkMode();
  const defaultArcBlockchain = mode === 'mainnet' ? 'ARC' : 'ARC-TESTNET';
  const isInitialValid = isStoredTokenValid(mode);

  const [ucwAddress, setUcwAddress] = useState<string>(() => {
    return isInitialValid ? localStorage.getItem(ucwStorageKey('address', mode)) || '' : '';
  });
  const [userToken, setUserToken] = useState<string>(() => {
    return isInitialValid ? ucwMemorySessions[mode].userToken : '';
  });
  const [encryptionKey, setEncryptionKey] = useState<string>(() => {
    return isInitialValid ? localStorage.getItem(ucwStorageKey('encryption_key', mode)) || '' : '';
  });
  const [authMethod, setAuthMethod] = useState<AuthMethodType>(() => {
    return isInitialValid
      ? ((localStorage.getItem(ucwStorageKey('auth_method', mode)) as AuthMethodType) || null)
      : null;
  });

  const [otpStep, setOtpStep] = useState<'input' | 'verify'>('input');
  const [authPhase, setAuthPhase] = useState<AuthPhaseType>('idle');
  const [pendingEmail, setPendingEmail] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [sdkInstance, setSdkInstance] = useState<any>(null);
  const [deviceId, setDeviceId] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem(ucwStorageKey('device_id', mode)) || '';
    }
    return '';
  });

  const appIdName = mode === 'mainnet' ? 'VITE_CIRCLE_MAINNET_APP_ID' : 'VITE_CIRCLE_TESTNET_APP_ID';
  const circleAppId =
    mode === 'mainnet'
      ? (import.meta.env.VITE_CIRCLE_MAINNET_APP_ID || '').trim()
      : (import.meta.env.VITE_CIRCLE_TESTNET_APP_ID || '').trim();

  const sdkRef = useRef<any>(null);
  const initPromiseRef = useRef<Promise<any> | null>(null);
  const onLoginCompleteRef = useRef<((err: unknown, result: unknown) => void) | null>(null);
  const activeModeRef = useRef<NetworkMode>(mode);

  // Isolate SDK instance & hydrated React state whenever runtime mode switches between Testnet and Mainnet.
  useEffect(() => {
    if (activeModeRef.current === mode) return;
    activeModeRef.current = mode;
    sdkRef.current = null;
    initPromiseRef.current = null;
    setSdkInstance(null);
    setError(null);
    setAuthPhase('idle');
    setOtpStep('input');

    const validForMode = isStoredTokenValid(mode);
    setUcwAddress(validForMode ? localStorage.getItem(ucwStorageKey('address', mode)) || '' : '');
    setUserToken(validForMode ? ucwMemorySessions[mode].userToken : '');
    setEncryptionKey(validForMode ? localStorage.getItem(ucwStorageKey('encryption_key', mode)) || '' : '');
    setAuthMethod(
      validForMode
        ? ((localStorage.getItem(ucwStorageKey('auth_method', mode)) as AuthMethodType) || null)
        : null
    );
    setDeviceId(typeof window !== 'undefined' ? localStorage.getItem(ucwStorageKey('device_id', mode)) || '' : '');
  }, [mode]);

  /**
   * Restores this tab's UCW session on load and on mode switch.
   */
  useEffect(() => {
    if (typeof window === 'undefined') return
    let cancelled = false

    const restoreSession = async () => {
      if (mode === 'testnet') {
        const legacyToken = localStorage.getItem('arc_ucw_user_token')
        if (legacyToken) {
          ucwMemorySessions.testnet.userToken = legacyToken
          setUserToken(legacyToken)
          await persistUcwSession(
            {
              userToken: legacyToken,
              encryptionKey: localStorage.getItem('arc_ucw_encryption_key') || undefined,
              address: localStorage.getItem('arc_ucw_address') || undefined,
            },
            'testnet'
          )
          purgeLegacyUcwCredentials()
        }
      }

      if (cancelled || ucwMemorySessions[mode].userToken) return
      if (!isStoredTokenValid(mode)) return

      try {
        const res = await fetch('/api/ucw?action=issueSessionToken', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ networkMode: mode }),
        })
        const data = await res.json().catch(() => ({}))
        if (cancelled || !res.ok || !data?.success || typeof data.userToken !== 'string' || !data.userToken) {
          return
        }
        ucwMemorySessions[mode].userToken = data.userToken
        setUserToken(data.userToken)
        if (typeof data.encryptionKey === 'string' && data.encryptionKey) setEncryptionKey(data.encryptionKey)
        if (typeof data.address === 'string' && data.address) setUcwAddress(data.address)
      } catch {
        // Offline: keep identity-only state; next authenticated action reports session expiration.
      }
    }

    void restoreSession()
    return () => {
      cancelled = true
    }
  }, [mode])

  // Circle Official Authentication Completion Callback (for Social & Email OTP)
  const onLoginComplete = useCallback(async (err: unknown, result: unknown) => {
    // Clean up ephemeral OAuth redirect device tokens
    if (typeof window !== 'undefined') {
      try {
        sessionStorage.removeItem('arc_ucw_oauth_dt');
        sessionStorage.removeItem(ucwStorageKey('oauth_dt', mode));
        sessionStorage.removeItem(ucwStorageKey('oauth_dek', mode));
        localStorage.removeItem(ucwStorageKey('oauth_dt', mode));
        localStorage.removeItem(ucwStorageKey('oauth_dek', mode));
        // Clear Circle SDK's OAuth markers so a failed social login cannot block future getDeviceId() calls.
        localStorage.removeItem('socialLoginProvider');
        localStorage.removeItem('state');
        localStorage.removeItem('nonce');
      } catch {
        // Storage access fallback
      }
    }

    if (err) {
      console.error("[Circle UCW] Auth Callback Error:", err);
      const userFriendlyMsg = parseCircleAuthError(err);
      setError(userFriendlyMsg);
      setAuthPhase('error');
      setIsLoading(false);
      return;
    }

    if (result && typeof result === 'object') {
      const { userToken: uToken, encryptionKey: eKey } = result as { userToken: string; encryptionKey: string };
      if (uToken && eKey) {
        console.log("[Circle UCW] OTP Verification successful! Starting wallet initialization...");
        setAuthPhase('creating_wallet');
        setIsLoading(true);
        setUserToken(uToken);
        setEncryptionKey(eKey);
        ucwMemorySessions[mode].userToken = uToken;
        void persistUcwSession({ userToken: uToken, encryptionKey: eKey }, mode);
        localStorage.setItem(ucwStorageKey('encryption_key', mode), eKey);
        localStorage.setItem(ucwStorageKey('token_expires_at', mode), String(Date.now() + UCW_TOKEN_EXPIRY_MS));

        // Initialize User & Wallets
        try {
          // Allow Circle's OTP verification iframe to cleanly unmount before next challenge
          await new Promise((r) => setTimeout(r, 600));

          console.log(`[Circle UCW] Initializing user via backend (${mode})...`);
          const initRes = await fetch(ucwApiUrl('initializeUser', mode), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userToken: uToken, networkMode: mode }),
          });
          const initData = await initRes.json();
          console.log("[Circle UCW] initializeUser response:", initData);
          if (!initData.success && initData.code === 'UCW_MAW_CAP_REACHED') {
            throw new Error(parseCircleAuthError(initData));
          }

          const targetSdk = sdkRef.current || sdkInstance;

          const runSetupChallenge = (challengeId: string, label: string) =>
            new Promise<void>((resolve, reject) => {
              let settled = false;
              let uiShown = false;
              const finish = (err?: Error) => {
                if (settled) return;
                settled = true;
                clearTimeout(timeoutId);
                window.removeEventListener('message', onChallengeMessage);
                if (err) reject(err);
                else resolve();
              };

              const onChallengeMessage = (event: MessageEvent) => {
                if (event.origin !== 'https://pw-auth.circle.com' || !event.data || typeof event.data !== 'object') return;
                const keys = Object.keys(event.data);
                console.log(`[Circle UCW] ${label} iframe event:`, keys.join(', '));
                if (event.data.showUi) {
                  uiShown = true;
                } else if (event.data.onError) {
                  const msg = parseCircleAuthError(event.data.error);
                  finish(new Error(msg));
                } else if (event.data.onClose) {
                  // W3SSdk's onClose removes the iframe without invoking execute()'s callback.
                  finish(new Error('Wallet setup window was closed before completion. Please try again.'));
                }
              };

              const timeoutId = setTimeout(() => {
                if (!uiShown) {
                  cleanupCircleIframe();
                  finish(new Error('Circle wallet setup timed out waiting for confirmation iframe. Check Brave Shields / AdBlock / popup blockers and try again.'));
                }
              }, 20000);

              window.addEventListener('message', onChallengeMessage);
              cleanupCircleIframe();
              // Reset SDK's stale readiness flag from the prior OTP/OAuth iframe and guarantee active appId.
              if ('receivedResponseFromService' in targetSdk) {
                targetSdk.receivedResponseFromService = false;
              }
              if (typeof targetSdk.setAppSettings === 'function') {
                targetSdk.setAppSettings({ appId: circleAppId });
              }
              targetSdk.setAuthentication({ userToken: uToken, encryptionKey: eKey });

              targetSdk.execute(challengeId, (cErr: any) => {
                if (cErr) {
                  console.error(`[Circle UCW] ${label} execution error:`, cErr);
                  finish(new Error(parseCircleAuthError(cErr)));
                  return;
                }
                console.log(`[Circle UCW] ${label} executed successfully!`);
                finish();
              });
            });

          if (initData.success && initData.challengeId && targetSdk) {
            console.log("[Circle UCW] User requires wallet creation challenge. Executing challengeId:", initData.challengeId);
            await runSetupChallenge(initData.challengeId, 'initializeUser challenge');
          }

          // Fetch user wallets and ensure an Arc wallet exists for the active mode
          console.log("[Circle UCW] Fetching user wallets...");
          const wRes = await fetch(ucwApiUrl('getUserWallets', mode), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userToken: uToken, networkMode: mode }),
          });
          const wData = await wRes.json();
          console.log("[Circle UCW] getUserWallets response:", wData);

          const arcWallet = (wData.wallets || []).find((w: any) =>
            w.blockchain?.toUpperCase() === defaultArcBlockchain
          );
          let walletAddr = arcWallet?.address || wData.wallets?.[0]?.address;

          // If user exists but has no wallet created on Arc for this mode yet, create one
          if (!arcWallet) {
            console.log(`[Circle UCW] No wallet found for user on ${defaultArcBlockchain}. Requesting createUserWallet...`);
            const cwRes = await fetch(ucwApiUrl('createUserWallet', mode), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ userToken: uToken, blockchain: defaultArcBlockchain, networkMode: mode }),
            });
            const cwData = await cwRes.json();
            console.log("[Circle UCW] createUserWallet response:", cwData);
            if (!cwData.success && cwData.code === 'UCW_MAW_CAP_REACHED') {
              throw new Error(parseCircleAuthError(cwData));
            }

            if (cwData.success && cwData.challengeId && targetSdk) {
              await runSetupChallenge(cwData.challengeId, 'createUserWallet challenge');
            }

            // Refetch wallets to guarantee Arc wallet is loaded
            const retryWRes = await fetch(ucwApiUrl('getUserWallets', mode), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ userToken: uToken, networkMode: mode }),
            });
            const retryWData = await retryWRes.json();
            const retryArcWallet = (retryWData.wallets || []).find((w: any) =>
              w.blockchain?.toUpperCase() === defaultArcBlockchain
            );
            walletAddr = retryArcWallet?.address || retryWData.wallets?.[0]?.address || cwData.address;
          }

          if (walletAddr) {
            console.log("[Circle UCW] ✅ Successfully resolved wallet address:", walletAddr);
            const savedMethod =
              (localStorage.getItem(ucwStorageKey('auth_method', mode)) as AuthMethodType) || 'email';
            setUcwAddress(walletAddr);
            setAuthMethod(savedMethod);
            setAuthPhase('success');
            localStorage.setItem(ucwStorageKey('address', mode), walletAddr);
            localStorage.setItem(ucwStorageKey('auth_method', mode), savedMethod);
            if (savedMethod === 'google' || savedMethod === 'apple' || savedMethod === 'facebook' || savedMethod === 'email') {
              setLastAuthMethod(savedMethod);
            }
            setIsLoading(false);
            setOtpStep('input');
          } else {
            console.warn("[Circle UCW] ❌ Could not obtain wallet address from Circle API.");
            setError("Could not retrieve wallet address from Circle service. Please try again.");
            setAuthPhase('error');
            setIsLoading(false);
          }
        } catch (e: any) {
          console.error("[Circle UCW] Error setting up wallet after auth:", e);
          const msg = parseCircleAuthError(e);
          setError(msg);
          setAuthPhase('error');
          setIsLoading(false);
        }
      }
    }
  }, [sdkInstance, mode, defaultArcBlockchain, circleAppId]);

  // Keep latest onLoginComplete callback reference
  useEffect(() => {
    onLoginCompleteRef.current = onLoginComplete;
  }, [onLoginComplete]);

  // Asynchronous SDK Initializer with promise caching and non-blocking deviceId negotiation
  const initializeSdk = useCallback(async () => {
    if (!circleAppId) {
      console.error(`${appIdName} is missing. Circle User-Controlled Wallets cannot initialize.`);
      return null;
    }
    if (sdkRef.current) return sdkRef.current;
    if (initPromiseRef.current) return initPromiseRef.current;

    initPromiseRef.current = (async () => {
      try {
        const { W3SSdk } = await import('@circle-fin/w3s-pw-web-sdk');

        // Device tokens must survive the OAuth redirect (Google/Facebook/Apple).
        // Check in-memory first, then sessionStorage / localStorage fallback.
        let storedDeviceToken = ucwMemorySessions[mode].deviceToken;
        let storedDeviceEncryptionKey = ucwMemorySessions[mode].deviceEncryptionKey;
        if (typeof window !== 'undefined') {
          try {
            if (!storedDeviceToken) {
              storedDeviceToken =
                sessionStorage.getItem(ucwStorageKey('oauth_dt', mode)) ||
                localStorage.getItem(ucwStorageKey('oauth_dt', mode)) ||
                '';
            }
            if (!storedDeviceEncryptionKey) {
              storedDeviceEncryptionKey =
                sessionStorage.getItem(ucwStorageKey('oauth_dek', mode)) ||
                localStorage.getItem(ucwStorageKey('oauth_dek', mode)) ||
                '';
            }
          } catch {
            // Storage access fallback
          }
        }

        const sdkConfigs = {
          appSettings: { appId: circleAppId },
          loginConfigs: {
            deviceToken: storedDeviceToken,
            deviceEncryptionKey: storedDeviceEncryptionKey,
            google: {
              clientId: import.meta.env.VITE_GOOGLE_CLIENT_ID || '',
              redirectUri: window.location.origin,
              selectAccountPrompt: true,
            },
            facebook: {
              appId: import.meta.env.VITE_FACEBOOK_APP_ID || '',
              redirectUri: window.location.origin,
            },
            apple: {
              clientId: import.meta.env.VITE_APPLE_CLIENT_ID || '',
              redirectUri: window.location.origin,
            } as any,
          },
        };
        const sdkLoginCallback = (err: unknown, result: unknown) => {
          if (onLoginCompleteRef.current) {
            onLoginCompleteRef.current(err, result);
          }
        };

        const sdk = new W3SSdk(sdkConfigs, sdkLoginCallback);
        // W3SSdk's singleton constructor returns the existing instance without updating its configs on mode switch.
        if ((sdk as any)?.configs?.appSettings?.appId !== circleAppId && typeof sdk.updateConfigs === 'function') {
          sdk.updateConfigs(sdkConfigs, sdkLoginCallback);
        }

        // Instantly register SDK instance so methods can execute without waiting for iframe handshake
        sdkRef.current = sdk;
        setSdkInstance(sdk);

        // Preload cached deviceId if available
        const cachedDeviceId = localStorage.getItem(ucwStorageKey('device_id', mode));
        if (cachedDeviceId) {
          setDeviceId(cachedDeviceId);
        }

        // Establish session with Circle iframe via getDeviceId ONLY if we don't have a cached deviceId
        // AND no social login callback is currently processing in the URL hash.
        // Calling getDeviceId() while an OAuth verification iframe is running destroys the verification iframe!
        const isOAuthCallback = typeof window !== 'undefined' && Boolean(
          window.location.hash.includes('id_token') ||
          window.location.hash.includes('access_token') ||
          localStorage.getItem('socialLoginProvider')
        );

        if (!cachedDeviceId && !isOAuthCallback && typeof sdk.getDeviceId === 'function') {
          try {
            const timeoutPromise = new Promise<string>((_, reject) =>
              setTimeout(() => reject(new Error('Iframe handshake timeout (check Brave Shields / AdBlock)')), 5000)
            );
            const dId = await Promise.race([sdk.getDeviceId(), timeoutPromise]);
            if (dId) {
              setDeviceId(dId);
              localStorage.setItem(ucwStorageKey('device_id', mode), dId);
            }
          } catch (devErr: any) {
            console.warn("[Circle UCW] Note on getDeviceId handshake:", devErr?.message || devErr);
          }
        }

        return sdk;
      } catch (err: any) {
        console.error("Failed to initialize Circle W3S Web SDK:", err);
        const msg = err?.message || "Failed to initialize Circle Web SDK. Please disable AdBlock or Brave Shields if active.";
        setError(msg);
        return null;
      } finally {
        initPromiseRef.current = null;
      }
    })();

    return initPromiseRef.current;
  }, [circleAppId, mode]);

  // Ensure SDK is fully ready before triggering user interactions
  const ensureSdk = useCallback(async (): Promise<any> => {
    if (sdkRef.current) return sdkRef.current;
    if (initPromiseRef.current) {
      try {
        const sdk = await initPromiseRef.current;
        if (sdk) return sdk;
      } catch (e) {
        console.warn("[Circle UCW] Error awaiting SDK initialization promise:", e);
      }
    }
    return await initializeSdk();
  }, [initializeSdk]);

  // Initialize Web SDK on component mount
  useEffect(() => {
    initializeSdk();
  }, [initializeSdk]);

  // Step 1: Request Email OTP
  const requestEmailOtp = useCallback(async (email: string) => {
    setIsLoading(true);
    setAuthPhase('requesting');
    setError(null);
    try {
      if (!circleAppId) {
        const errMsg = `${appIdName} is not configured in environment variables (check .env file).`;
        setError(errMsg);
        setAuthPhase('error');
        setIsLoading(false);
        return { success: false, error: errMsg };
      }

      const activeSdk = sdkInstance || (await ensureSdk());
      if (!activeSdk) {
        const errMsg = 'Failed to initialize Circle Web SDK. Please disable Brave Shields or AdBlock and refresh the page.';
        setError(errMsg);
        setAuthPhase('error');
        setIsLoading(false);
        return { success: false, error: errMsg };
      }

      // Obtain current deviceId (cache -> state -> sdk fallback)
      let currentDeviceId = deviceId || localStorage.getItem(ucwStorageKey('device_id', mode)) || '';
      if (!currentDeviceId && typeof activeSdk.getDeviceId === 'function') {
        try {
          const timeoutPromise = new Promise<string>((_, reject) =>
            setTimeout(() => reject(new Error('Device ID handshake timeout')), 6000)
          );
          currentDeviceId = await Promise.race([activeSdk.getDeviceId(), timeoutPromise]);
          if (currentDeviceId) {
            localStorage.setItem(ucwStorageKey('device_id', mode), currentDeviceId);
            setDeviceId(currentDeviceId);
          }
        } catch (e) {
          console.warn('[Circle UCW] Fallback getDeviceId attempt failed:', e);
        }
      }

      if (!currentDeviceId) {
        const errMsg = 'Failed to establish Circle security session (iframe/deviceId). Please disable Brave Shields or AdBlock and refresh the page.';
        setError(errMsg);
        setAuthPhase('error');
        setIsLoading(false);
        return { success: false, error: errMsg };
      }

      // Live flow: request device token & OTP token for email login via backend
      const res = await fetch(ucwApiUrl('requestEmailOtp', mode), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId: currentDeviceId, email, networkMode: mode }),
      });
      const data = await res.json();
      if (!data.success) {
        const friendlyError = parseCircleAuthError(data);
        throw new Error(friendlyError || data.error || 'Failed to send Email OTP');
      }

      // Update SDK config with returned tokens
      activeSdk.updateConfigs({
        appSettings: { appId: circleAppId },
        loginConfigs: {
          deviceToken: data.deviceToken,
          deviceEncryptionKey: data.deviceEncryptionKey,
          otpToken: data.otpToken,
        },
      });

      // Device tokens are credentials too: they go to the session cookie rather
      // than to browser storage.
      void persistUcwSession(
        {
          userToken: userToken || ucwMemorySessions[mode].userToken,
          deviceToken: data.deviceToken,
          deviceEncryptionKey: data.deviceEncryptionKey,
        },
        mode
      );

      // Launch Circle's hosted OTP input UI modal
      activeSdk.verifyOtp();

      setPendingEmail(email);
      setOtpStep('verify');
      setAuthPhase('awaiting_code');
      setIsLoading(false);
      return { success: true };
    } catch (err: any) {
      const errMsg = parseCircleAuthError(err);
      setError(errMsg);
      setAuthPhase('error');
      setIsLoading(false);
      return { success: false, error: errMsg };
    }
  }, [circleAppId, sdkInstance, deviceId, ensureSdk, mode, userToken]);

  // Step 2: Fallback Verify Email OTP Code (In-App or Hosted UI completion)
  const verifyEmailOtpCode = useCallback(async (otpCode?: string) => {
    setIsLoading(true);
    setError(null);
    try {
      if (!circleAppId) {
        const errMsg = `${appIdName} is not configured in environment variables.`;
        setError(errMsg);
        setAuthPhase('error');
        setIsLoading(false);
        return { success: false, error: errMsg };
      }

      const activeSdk = sdkInstance || (await ensureSdk());
      if (!activeSdk) {
        const errMsg = 'Failed to initialize Circle Web SDK. Please refresh the page.';
        setError(errMsg);
        setAuthPhase('error');
        setIsLoading(false);
        return { success: false, error: errMsg };
      }

      // If userToken is already populated via callback, finalize wallet
      if (userToken) {
        const wRes = await fetch(ucwApiUrl('getUserWallets', mode), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userToken, networkMode: mode }),
        });
        const wData = await wRes.json();
        const address = wData.wallets?.[0]?.address;

        if (!address) {
          throw new Error('No wallet address found for this user in Circle system.');
        }

        setUcwAddress(address);
        setAuthMethod('email');
        setAuthPhase('success');
        localStorage.setItem(ucwStorageKey('address', mode), address);
        localStorage.setItem(ucwStorageKey('auth_method', mode), 'email');
        setIsLoading(false);
        setOtpStep('input');
        return { success: true, address };
      }

      // Trigger OTP modal iframe if not already visible
      activeSdk.verifyOtp();
      setIsLoading(false);
      return { success: true };
    } catch (err: any) {
      const errMsg = parseCircleAuthError(err);
      setError(errMsg);
      setAuthPhase('error');
      setIsLoading(false);
      return { success: false, error: errMsg };
    }
  }, [circleAppId, sdkInstance, userToken, ensureSdk]);

  // Helper to re-open the Circle verification window if closed or obscured
  const reopenOtpVerificationWindow = useCallback(() => {
    const activeSdk = sdkInstance || sdkRef.current;
    if (activeSdk) {
      try {
        activeSdk.verifyOtp();
        return true;
      } catch (e) {
        console.warn('[useUserControlledWallet] reopenOtpVerificationWindow error:', e);
      }
    }
    return false;
  }, [sdkInstance]);

  // Helper to cleanly remove Circle iframe from DOM on modal close or cancel
  const cleanupIframe = useCallback(() => {
    cleanupCircleIframe();
    setAuthPhase('idle');
  }, []);

  // Login via Email direct wrapper
  const loginWithEmail = useCallback(async (email: string) => {
    return requestEmailOtp(email);
  }, [requestEmailOtp]);

  // Login via PIN & Security Questions
  const loginWithPin = useCallback(async (userIdInput?: string) => {
    setIsLoading(true);
    setError(null);
    try {
      const uId = userIdInput || `user_${Date.now()}`;
      if (!circleAppId) {
        const errMsg = `${appIdName} is not configured in environment variables.`;
        setError(errMsg);
        setIsLoading(false);
        return { success: false, error: errMsg };
      }

      const activeSdk = sdkInstance || (await ensureSdk());
      if (!activeSdk) {
        const errMsg = 'Failed to initialize Circle Web SDK. Please disable Brave Shields or AdBlock.';
        setError(errMsg);
        setIsLoading(false);
        return { success: false, error: errMsg };
      }

      // Step 1: Create User Token
      const res = await fetch(ucwApiUrl('createUserToken', mode), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: uId, networkMode: mode }),
      });
      const data = await res.json();
      if (!data.success) {
        throw new Error(data.error || 'Failed to generate user token');
      }

      setUserToken(data.userToken);
      setEncryptionKey(data.encryptionKey);
      ucwMemorySessions[mode].userToken = data.userToken;
      void persistUcwSession({ userToken: data.userToken, encryptionKey: data.encryptionKey }, mode);
      localStorage.setItem(ucwStorageKey('encryption_key', mode), data.encryptionKey);
      localStorage.setItem(ucwStorageKey('token_expires_at', mode), String(Date.now() + UCW_TOKEN_EXPIRY_MS));

      activeSdk.setAuthentication({
        userToken: data.userToken,
        encryptionKey: data.encryptionKey,
      });

      // Step 2: Request PIN challenge
      const pinRes = await fetch(ucwApiUrl('createPinWallet', mode), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userToken: data.userToken, networkMode: mode }),
      });
      const pinData = await pinRes.json();

      if (pinData.success && pinData.challengeId) {
        return new Promise<{ success: boolean; address?: string; error?: string }>((resolve) => {
          activeSdk.execute(pinData.challengeId, async (err: any) => {
            if (err) {
              const errMsg = err.message || 'Challenge failed';
              setError(errMsg);
              setIsLoading(false);
              resolve({ success: false, error: errMsg });
              return;
            }

            const wRes = await fetch(ucwApiUrl('getUserWallets', mode), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ userToken: data.userToken, networkMode: mode }),
            });
            const wData = await wRes.json();
            const createdAddr = wData.wallets?.[0]?.address;

            if (!createdAddr) {
              const errMsg = 'No wallet address found after PIN challenge execution';
              setError(errMsg);
              setIsLoading(false);
              resolve({ success: false, error: errMsg });
              return;
            }

            setUcwAddress(createdAddr);
            setAuthMethod('pin');
            localStorage.setItem(ucwStorageKey('address', mode), createdAddr);
            localStorage.setItem(ucwStorageKey('auth_method', mode), 'pin');
            setIsLoading(false);
            resolve({ success: true, address: createdAddr });
          });
        });
      } else {
        throw new Error(pinData.error || 'Failed to create PIN challenge');
      }
    } catch (err: any) {
      const errMsg = err.message || 'PIN login failed';
      setError(errMsg);
      setIsLoading(false);
      return { success: false, error: errMsg };
    }
  }, [circleAppId, sdkInstance, ensureSdk, mode]);

  // Login via Social (Google / Apple / Facebook)
  const loginWithSocial = useCallback(async (provider: 'google' | 'apple' | 'facebook') => {
    setIsLoading(true);
    setError(null);
    try {
      // Step 0: Validate client ID configuration
      const providerInfo = getSocialProviderInfo(provider);
      if (!providerInfo.isConfigured) {
        console.warn(`[Circle UCW] ⚠️ ${providerInfo.name} OAuth is not configured: ${providerInfo.envKey} is missing in .env`);
        setError(providerInfo.helpMessage);
        setIsLoading(false);
        return { success: false, error: providerInfo.helpMessage };
      }

      setAuthMethod(provider);
      localStorage.setItem(ucwStorageKey('auth_method', mode), provider);

      if (!circleAppId) {
        const errMsg = `${appIdName} is not configured in environment variables.`;
        setError(errMsg);
        setIsLoading(false);
        return { success: false, error: errMsg };
      }

      const activeSdk = sdkInstance || (await ensureSdk());
      if (!activeSdk) {
        const errMsg = 'Failed to initialize Circle Web SDK. Please disable Brave Shields or AdBlock.';
        setError(errMsg);
        setIsLoading(false);
        return { success: false, error: errMsg };
      }

      // Step 1: Obtain deviceId if not set yet
      let currentDeviceId = deviceId || localStorage.getItem(ucwStorageKey('device_id', mode)) || '';
      if (!currentDeviceId && typeof activeSdk.getDeviceId === 'function') {
        try {
          const timeoutPromise = new Promise<string>((_, reject) =>
            setTimeout(() => reject(new Error('Device ID timeout')), 6000)
          );
          currentDeviceId = await Promise.race([activeSdk.getDeviceId(), timeoutPromise]);
          if (currentDeviceId) {
            localStorage.setItem(ucwStorageKey('device_id', mode), currentDeviceId);
            setDeviceId(currentDeviceId);
          }
        } catch (devErr) {
          console.warn('[Circle UCW] Social login device ID retrieval failed:', devErr);
        }
      }

      // Step 2: Create device token for social login
      const res = await fetch(ucwApiUrl('createSocialDeviceToken', mode), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId: currentDeviceId, networkMode: mode }),
      });
      const data = await res.json();
      if (!data.success) {
        throw new Error(data.error || 'Failed to create social device token');
      }

      // Device tokens for post-OAuth redirect restoration:
      // Must be kept across the OAuth redirect navigation and wiped once auth completes.
      if (typeof window !== 'undefined') {
        try {
          sessionStorage.setItem(ucwStorageKey('oauth_dt', mode), data.deviceToken);
          sessionStorage.setItem(ucwStorageKey('oauth_dek', mode), data.deviceEncryptionKey);
          localStorage.setItem(ucwStorageKey('oauth_dt', mode), data.deviceToken);
          localStorage.setItem(ucwStorageKey('oauth_dek', mode), data.deviceEncryptionKey);
        } catch {
          // Fallback if storage access is restricted
        }
      }

      ucwMemorySessions[mode].deviceToken = data.deviceToken;
      ucwMemorySessions[mode].deviceEncryptionKey = data.deviceEncryptionKey;
      void persistUcwSession(
        {
          userToken: userToken || ucwMemorySessions[mode].userToken,
          deviceToken: data.deviceToken,
          deviceEncryptionKey: data.deviceEncryptionKey,
        },
        mode
      );

      activeSdk.updateConfigs({
        appSettings: { appId: circleAppId },
        loginConfigs: {
          deviceToken: data.deviceToken,
          deviceEncryptionKey: data.deviceEncryptionKey,
          google: {
            clientId: providerInfo.id === 'google' ? providerInfo.clientId : (import.meta.env.VITE_GOOGLE_CLIENT_ID || ''),
            redirectUri: window.location.origin,
            selectAccountPrompt: true,
          },
          facebook: {
            appId: providerInfo.id === 'facebook' ? providerInfo.clientId : (import.meta.env.VITE_FACEBOOK_APP_ID || ''),
            redirectUri: window.location.origin,
          },
          apple: {
            clientId: providerInfo.id === 'apple' ? providerInfo.clientId : (import.meta.env.VITE_APPLE_CLIENT_ID || ''),
            redirectUri: window.location.origin,
          } as any,
        },
      });

      // Step 3: Trigger Social OAuth Redirect
      const providerMap: Record<string, string> = {
        google: 'Google',
        facebook: 'Facebook',
        apple: 'Apple',
      };
      const sdkProvider = providerMap[provider] || provider;
      if (typeof activeSdk.performLogin === 'function') {
        activeSdk.performLogin(sdkProvider);
      } else if (typeof activeSdk.performSocialLogin === 'function') {
        activeSdk.performSocialLogin(sdkProvider);
      }
      setIsLoading(false);
      return { success: true };
    } catch (err: any) {
      const errMsg = err.message || 'Social login error';
      setError(errMsg);
      setIsLoading(false);
      return { success: false, error: errMsg };
    }
  }, [circleAppId, sdkInstance, deviceId, ensureSdk, mode, userToken]);

  // Helper: resolve the blockchain param through the shared fail-closed whitelist.
  // The previous substring heuristic collapsed unknown chains into ETH-SEPOLIA
  // (e.g. Unichain_Sepolia) and rewrote mainnet identifiers to their testnet
  // counterparts (ETH → ETH-SEPOLIA) — both sign the challenge on the wrong
  // chain. Unknown chains now throw, which each caller surfaces as
  // { success: false, error }.
  const normalizeCircleBlockchainParam = useCallback((bc?: string): string | undefined => {
    if (!bc) return undefined;
    return normalizeCircleBlockchain(bc);
  }, []);

  // Helper: Ensure user wallet exists on the target blockchain (auto-creates if missing)
  const ensureWalletForChain = useCallback(
    async (
      targetBlockchain: string,
      targetSdk: any,
      uToken: string,
      eKey: string
    ): Promise<boolean> => {
      try {
        console.log(`[Circle UCW] Ensuring wallet on ${targetBlockchain} (${mode})...`);
        const cwRes = await fetch(ucwApiUrl('createUserWallet', mode), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userToken: uToken, blockchain: targetBlockchain, networkMode: mode }),
        });
        const cwData = await cwRes.json();
        if (cwData.alreadyExists) {
          return true;
        }
        if (cwData.success && cwData.challengeId && targetSdk) {
          targetSdk.setAuthentication({ userToken: uToken, encryptionKey: eKey });
          await new Promise<void>((resolve, reject) => {
            targetSdk.execute(cwData.challengeId, (cwErr: any) => {
              if (cwErr) {
                reject(new Error(parseCircleAuthError(cwErr)));
                return;
              }
              resolve();
            });
          });
          return true;
        }
        return Boolean(cwData.success);
      } catch (err) {
        console.warn(`[Circle UCW] ensureWalletForChain failed for ${targetBlockchain}:`, err);
        return false;
      }
    },
    [mode]
  );

  // Helper: Poll Circle API for broadcasted on-chain transaction hash
  const pollForTxHash = useCallback(
    async (
      uToken: string,
      challengeId?: string,
      walletId?: string,
      blockchain?: string
    ): Promise<string | undefined> => {
      const maxAttempts = 20;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        await new Promise((r) => setTimeout(r, 1800));
        try {
          const pollRes = await fetch(ucwApiUrl('getLatestTransaction', mode), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userToken: uToken,
              challengeId,
              walletId,
              blockchain,
              networkMode: mode,
            }),
          });
          const pollData = await pollRes.json();
          if (pollData.success && isRealTxHash(pollData.txHash)) {
            console.log(`[Circle UCW] Found txHash on attempt ${attempt}:`, pollData.txHash);
            return pollData.txHash;
          }
        } catch (pErr) {
          console.warn(`[Circle UCW] Poll txHash attempt ${attempt} warning:`, pErr);
        }
      }
      return undefined;
    },
    [mode]
  );

  const pollChallengeTx = useCallback(
    async (challengeId?: string, blockchain?: string): Promise<string | undefined> => {
      const uToken = userToken || ucwMemorySessions[mode].userToken
      if (!challengeId) return undefined
      return pollForTxHash(uToken, challengeId, undefined, blockchain)
    },
    [userToken, pollForTxHash, mode]
  )

  // ── Action: Execute Smart Contract Call via Circle Challenge ─────────
  const executeContractCall = useCallback(
    async (params: {
      contractAddress: string;
      abiFunctionSignature?: string;
      abiParameters?: any[];
      callData?: string;
      amount?: string;
      blockchain?: string;
      walletId?: string;
      feeLevel?: 'LOW' | 'MEDIUM' | 'HIGH';
    }): Promise<{
      success: boolean;
      txHash?: string;
      /** The challenge executed, but Circle has not published the broadcast hash yet. */
      hashPending?: boolean;
      challengeId?: string;
      error?: string;
    }> => {
      try {
        const uToken = userToken || ucwMemorySessions[mode].userToken;
        const eKey =
          encryptionKey ||
          (typeof window !== 'undefined' ? localStorage.getItem(ucwStorageKey('encryption_key', mode)) || '' : '');

        if (!uToken || !eKey) {
          return {
            success: false,
            error: 'Session expired or wallet not connected. Please sign in again.',
          };
        }

        const activeSdk = sdkRef.current || sdkInstance || (await ensureSdk());
        if (!activeSdk) {
          return { success: false, error: 'Failed to initialize Circle Web SDK.' };
        }

        const targetBlockchain = normalizeCircleBlockchainParam(params.blockchain) || defaultArcBlockchain;

        const requestChallenge = async () => {
          const res = await fetch(ucwApiUrl('createContractExecution', mode), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userToken: uToken,
              contractAddress: params.contractAddress,
              abiFunctionSignature: params.abiFunctionSignature,
              abiParameters: params.abiParameters,
              callData: params.callData,
              amount: params.amount,
              blockchain: targetBlockchain,
              walletId: params.walletId,
              ...(params.feeLevel ? { feeLevel: params.feeLevel } : {}),
              networkMode: mode,
            }),
          });
          return res.json();
        };

        let data = await requestChallenge();

        // Multi-chain auto-wallet provisioning if not yet initialized on target chain
        if (
          !data.success &&
          (data.code === 'NO_WALLET_FOR_BLOCKCHAIN' ||
            data.error?.includes('NO_WALLET_FOR_BLOCKCHAIN')) &&
          targetBlockchain
        ) {
          console.log(
            `[Circle UCW] No wallet exists for ${targetBlockchain}. Auto-creating multi-chain wallet...`
          );
          const created = await ensureWalletForChain(targetBlockchain, activeSdk, uToken, eKey);
          if (created) {
            console.log(
              `[Circle UCW] Multi-chain wallet created for ${targetBlockchain}. Retrying contract execution...`
            );
            data = await requestChallenge();
          }
        }

        if (!data.success || !data.challengeId) {
          return {
            success: false,
            error: data.error || 'Failed to create contract call challenge.',
          };
        }

        // Execute challenge in Circle SDK iframe
        activeSdk.setAuthentication({ userToken: uToken, encryptionKey: eKey });

        await new Promise<void>((resolve, reject) => {
          activeSdk.execute(data.challengeId, (cErr: any) => {
            if (cErr) {
              const parsed = parseCircleAuthError(cErr);
              reject(new Error(parsed));
              return;
            }
            resolve();
          });
        });

        // Poll for the broadcasted on-chain transaction hash.
        const txHash = await pollForTxHash(uToken, data.challengeId, data.walletId, targetBlockchain);

        // Never hand callers a placeholder. `pending_<challengeId>` is not a transaction, and returning
        // it as `txHash` let callers report success with nothing verifiable on chain. Report the real
        // hash when Circle published one, otherwise surface the pending state explicitly.
        if (!isRealTxHash(txHash)) {
          return {
            success: true,
            hashPending: true,
            challengeId: data.challengeId,
          };
        }

        return {
          success: true,
          txHash,
        };
      } catch (err: any) {
        console.error('[Circle UCW] executeContractCall error:', err);
        const errMsg = err?.message || 'An error occurred during the transaction.';
        return { success: false, error: errMsg };
      }
    },
    [userToken, encryptionKey, sdkInstance, ensureSdk, normalizeCircleBlockchainParam, ensureWalletForChain, pollForTxHash, mode, defaultArcBlockchain]
  );

  // ── Action: Sign Typed Data (EIP-712) via Circle Challenge ───────────
  const signTypedData = useCallback(
    async (params: {
      data: any;
      memo?: string;
      blockchain?: string;
      walletId?: string;
    }): Promise<{ success: boolean; signature?: string; error?: string }> => {
      try {
        const uToken = userToken || ucwMemorySessions[mode].userToken;
        const eKey =
          encryptionKey ||
          (typeof window !== 'undefined' ? localStorage.getItem(ucwStorageKey('encryption_key', mode)) || '' : '');

        if (!uToken || !eKey) {
          return {
            success: false,
            error: 'Session expired or wallet not connected. Please sign in again.',
          };
        }

        const activeSdk = sdkRef.current || sdkInstance || (await ensureSdk());
        if (!activeSdk) {
          return { success: false, error: 'Failed to initialize Circle Web SDK.' };
        }

        const targetBlockchain = normalizeCircleBlockchainParam(params.blockchain) || defaultArcBlockchain;

        const requestChallenge = async () => {
          const res = await fetch(ucwApiUrl('signTypedData', mode), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userToken: uToken,
              // Last-resort guard for every Circle challenge, so a caller that forgets the
              // domain type or sends a bigint still produces a payload Circle accepts.
              data: prepareCircleTypedData(params.data),
              memo: params.memo,
              blockchain: targetBlockchain,
              walletId: params.walletId,
              networkMode: mode,
            }),
          });
          return res.json();
        };

        let data = await requestChallenge();

        // Multi-chain auto-wallet provisioning if not yet initialized on target chain
        if (
          !data.success &&
          (data.code === 'NO_WALLET_FOR_BLOCKCHAIN' ||
            data.error?.includes('NO_WALLET_FOR_BLOCKCHAIN')) &&
          targetBlockchain
        ) {
          console.log(
            `[Circle UCW] No wallet exists for ${targetBlockchain}. Auto-creating wallet for signTypedData...`
          );
          const created = await ensureWalletForChain(targetBlockchain, activeSdk, uToken, eKey);
          if (created) {
            data = await requestChallenge();
          }
        }

        if (!data.success || !data.challengeId) {
          return {
            success: false,
            error: data.error || 'Failed to create signature challenge.',
          };
        }

        // Execute challenge in Circle SDK iframe
        activeSdk.setAuthentication({ userToken: uToken, encryptionKey: eKey });

        const signResult = await new Promise<{ success: boolean; signature?: string; error?: string }>(
          (resolve) => {
            activeSdk.execute(data.challengeId, (cErr: any, cResult: any) => {
              if (cErr) {
                const parsed = parseCircleAuthError(cErr);
                resolve({ success: false, error: parsed });
                return;
              }

              const rawSig =
                cResult?.signature ||
                cResult?.data?.signature ||
                cResult?.data?.signatureString ||
                (typeof cResult === 'string' && cResult.startsWith('0x') ? cResult : undefined);

              if (rawSig) {
                resolve({ success: true, signature: rawSig });
              } else {
                const fallbackSig = cResult?.signature || cResult?.data;
                resolve({
                  success: true,
                  signature: typeof fallbackSig === 'string' ? fallbackSig : JSON.stringify(fallbackSig),
                });
              }
            });
          }
        );

        return signResult;
      } catch (err: any) {
        console.error('[Circle UCW] signTypedData error:', err);
        const errMsg = err?.message || 'An error occurred during signing.';
        return { success: false, error: errMsg };
      }
    },
    [userToken, encryptionKey, sdkInstance, ensureSdk, normalizeCircleBlockchainParam, ensureWalletForChain, mode, defaultArcBlockchain]
  );

  // ── Action: Execute Direct Token Transfer via Circle Challenge ───────
  const executeTransfer = useCallback(
    async (params: {
      destinationAddress: string;
      amount: string;
      tokenId?: string;
      tokenAddress?: string;
      tokenSymbol?: string;
      blockchain?: string;
      feeLevel?: 'LOW' | 'MEDIUM' | 'HIGH';
      walletId?: string;
    }): Promise<{
      success: boolean;
      txHash?: string;
      /** The challenge executed, but Circle has not published the broadcast hash yet. */
      hashPending?: boolean;
      challengeId?: string;
      error?: string;
    }> => {
      try {
        const uToken = userToken || ucwMemorySessions[mode].userToken;
        const eKey =
          encryptionKey ||
          (typeof window !== 'undefined' ? localStorage.getItem(ucwStorageKey('encryption_key', mode)) || '' : '');

        if (!uToken || !eKey) {
          return {
            success: false,
            error: 'Session expired or wallet not connected. Please sign in again.',
          };
        }

        const activeSdk = sdkRef.current || sdkInstance || (await ensureSdk());
        if (!activeSdk) {
          return { success: false, error: 'Failed to initialize Circle Web SDK.' };
        }

        const targetBlockchain = normalizeCircleBlockchainParam(params.blockchain) || defaultArcBlockchain;

        const requestChallenge = async () => {
          const res = await fetch(ucwApiUrl('createTransfer', mode), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userToken: uToken,
              destinationAddress: params.destinationAddress,
              amount: params.amount,
              tokenId: params.tokenId,
              tokenAddress: params.tokenAddress,
              tokenSymbol: params.tokenSymbol,
              blockchain: targetBlockchain,
              feeLevel: params.feeLevel || 'MEDIUM',
              walletId: params.walletId,
              networkMode: mode,
            }),
          });
          return res.json();
        };

        let data = await requestChallenge();

        // Multi-chain auto-wallet provisioning if not yet initialized on target chain
        if (
          !data.success &&
          (data.code === 'NO_WALLET_FOR_BLOCKCHAIN' ||
            data.error?.includes('NO_WALLET_FOR_BLOCKCHAIN')) &&
          targetBlockchain
        ) {
          console.log(
            `[Circle UCW] No wallet exists for ${targetBlockchain}. Auto-creating wallet for transfer...`
          );
          const created = await ensureWalletForChain(targetBlockchain, activeSdk, uToken, eKey);
          if (created) {
            data = await requestChallenge();
          }
        }

        if (!data.success || !data.challengeId) {
          return {
            success: false,
            error: data.error || 'Failed to create transfer challenge.',
          };
        }

        // Execute challenge in Circle SDK iframe
        activeSdk.setAuthentication({ userToken: uToken, encryptionKey: eKey });

        await new Promise<void>((resolve, reject) => {
          activeSdk.execute(data.challengeId, (cErr: any) => {
            if (cErr) {
              const parsed = parseCircleAuthError(cErr);
              reject(new Error(parsed));
              return;
            }
            resolve();
          });
        });

        // Poll for the broadcasted on-chain transaction hash.
        const txHash = await pollForTxHash(uToken, data.challengeId, data.walletId, targetBlockchain);

        // Same rule as executeContractCall: never hand callers a fabricated `pending_<challengeId>`
        // hash. The send UI rendered it as a real explorer link and a "success" receipt.
        if (!isRealTxHash(txHash)) {
          return {
            success: true,
            hashPending: true,
            challengeId: data.challengeId,
          };
        }

        return {
          success: true,
          txHash,
        };
      } catch (err: any) {
        console.error('[Circle UCW] executeTransfer error:', err);
        const errMsg = err?.message || 'An error occurred during the transfer.';
        return { success: false, error: errMsg };
      }
    },
    [userToken, encryptionKey, sdkInstance, ensureSdk, normalizeCircleBlockchainParam, ensureWalletForChain, pollForTxHash, mode, defaultArcBlockchain]
  );

  // Disconnect UCW (active network mode only)
  const disconnectUcw = useCallback(() => {
    cleanupCircleIframe();
    setUcwAddress('');
    setUserToken('');
    setEncryptionKey('');
    setAuthMethod(null);
    setOtpStep('input');
    setAuthPhase('idle');
    setPendingEmail('');
    localStorage.removeItem(ucwStorageKey('address', mode));
    localStorage.removeItem(ucwStorageKey('encryption_key', mode));
    localStorage.removeItem(ucwStorageKey('auth_method', mode));
    localStorage.removeItem(ucwStorageKey('token_expires_at', mode));
    if (typeof window !== 'undefined') {
      try {
        sessionStorage.removeItem(ucwStorageKey('oauth_dt', mode));
        sessionStorage.removeItem(ucwStorageKey('oauth_dek', mode));
        localStorage.removeItem(ucwStorageKey('oauth_dt', mode));
        localStorage.removeItem(ucwStorageKey('oauth_dek', mode));
        // Clear Circle SDK's OAuth markers so a failed social login cannot block future getDeviceId() calls.
        localStorage.removeItem('socialLoginProvider');
        localStorage.removeItem('state');
        localStorage.removeItem('nonce');
      } catch {
        // Storage access fallback
      }
    }
    ucwMemorySessions[mode].userToken = '';
    ucwMemorySessions[mode].deviceToken = '';
    ucwMemorySessions[mode].deviceEncryptionKey = '';
    void clearUcwSession(mode);
    if (mode === 'testnet') purgeLegacyUcwCredentials();
  }, [mode]);

  return {
    ucwAddress,
    userToken,
    authMethod,
    authPhase,
    otpStep,
    pendingEmail,
    isUcwConnected: Boolean(ucwAddress),
    isLoading,
    error,
    isSdkReady: Boolean(sdkInstance || sdkRef.current),
    requestEmailOtp,
    verifyEmailOtpCode,
    reopenOtpVerificationWindow,
    cleanupIframe,
    loginWithEmail,
    loginWithPin,
    loginWithSocial,
    executeContractCall,
    signTypedData,
    executeTransfer,
    pollChallengeTx,
    disconnectUcw,
    setOtpStep,
    setAuthPhase,
  };
}



