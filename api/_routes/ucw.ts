import { circleApiKeyName, getCircleApiKey } from '../_utils/circleCredentials.js';
import { initiateUserControlledWalletsClient } from "@circle-fin/user-controlled-wallets";
import { getNetworkByCircleBlockchain, type NetworkMode } from "../../src/config/networks/networkRegistry.js";
import { validateCircleBlockchainForApiKey } from "../../src/config/walletAuthPolicy.js";
import { isRealTxHash } from "../../src/utils/ucwTxHash.js";
import { checkOtpLimits } from "../_utils/otpLimits.js";
import { checkRateLimit } from "../_utils/rateLimiter.js";
import { hasJsonContentType, isSameOriginRequest } from "../_utils/requestOrigin.js";
import { apiSuccess, apiError, safeJsonParse } from "../_utils/apiResponse.js";
import { extractTrustedClientIp } from "../_utils/trustedIp.js";
// ARC-022: Circle error bodies may carry the account e-mail and the userToken, so they are
// redacted before they reach a log line or a diagnostic payload.
import { circleErrorForLog, redactCircleErrorPayload } from "../_utils/circleError.js";
import {
  buildClearUcwSessionCookie,
  buildUcwSessionCookie,
  isSecureRequest,
  readUcwSession,
  resolveUcwUserToken,
} from "../_utils/ucwSession.js";
import { checkAndRecordMainnetMaw, getMainnetMawStatus, reserveMainnetMaw, type MainnetMawGuardResult } from "../_utils/ucwMawGuard.js";

// ─────────────────────────────────────────────────────────────
// 2. INPUT SANITIZATION & VALIDATION HELPERS
// ─────────────────────────────────────────────────────────────
const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

function isValidEmail(email: string): boolean {
  if (!email || typeof email !== "string") return false;
  const trimmed = email.trim().toLowerCase();
  if (trimmed.length > 254 || trimmed.length < 5) return false;
  return EMAIL_REGEX.test(trimmed);
}

function sanitizeString(input: any, maxLen = 128): string {
  if (typeof input !== "string") return "";
  return input.trim().slice(0, maxLen);
}

// ─────────────────────────────────────────────────────────────
// 3. CIRCLE CLIENT INITIALIZATION (DUAL-MODE TESTNET / MAINNET)
// ─────────────────────────────────────────────────────────────
function resolveRequestNetworkMode(url: URL, body: any): NetworkMode {
  const raw = sanitizeString(body?.networkMode || url.searchParams.get("networkMode"), 16).toLowerCase();
  return raw === "mainnet" ? "mainnet" : "testnet";
}

function getCircleClient(mode: NetworkMode = "testnet") {
  const apiKey = getCircleApiKey(mode);
  if (!apiKey) {
    const envVar = circleApiKeyName(mode);
    throw new Error(`${envVar} is not configured in environment variables.`);
  }
  return initiateUserControlledWalletsClient({ apiKey });
}

function checkCircleKeyConfigured(mode: NetworkMode): Response | null {
  if (!getCircleApiKey(mode)) {
    return apiError(
      mode === "mainnet"
        ? "Mainnet Circle UCW is not configured on this server (CIRCLE_MAINNET_API_KEY missing)."
        : "Circle UCW is not configured on this server (CIRCLE_TESTNET_API_KEY missing).",
      mode === "mainnet" ? "UCW_MAINNET_NOT_CONFIGURED" : "UCW_NOT_CONFIGURED",
      503
    );
  }
  return null;
}

function checkCircleBlockchainEnv(blockchain: string, mode: NetworkMode = "testnet"): Response | null {
  const check = validateCircleBlockchainForApiKey(blockchain, getCircleApiKey(mode));
  if (!check.allowed) {
    return apiError(
      check.reason || `Blockchain ${blockchain} does not match the configured Circle API environment.`,
      "CIRCLE_ENV_MISMATCH",
      403
    );
  }
  return null;
}

function mawCapError(guard: MainnetMawGuardResult): Response {
  return apiError(
    `Mainnet Circle UCW monthly free-tier cap (${guard.snapshot.cap} MAW) has been reached for ${guard.snapshot.monthKey}. Connect an EVM browser wallet or Solflare for Mainnet.`,
    "UCW_MAW_CAP_REACHED",
    429,
    { budget: guard.snapshot }
  );
}

/** Counts a wallet that Circle returned for this user. Never pass a value from the request. */
async function enforceMainnetMawBudget(mode: NetworkMode, wallet: any): Promise<Response | null> {
  const walletKey = wallet?.address || wallet?.id;
  if (mode !== "mainnet" || !walletKey) return null;
  const guard = await checkAndRecordMainnetMaw(walletKey, { userId: wallet.userId });
  // `guard.counted` is ignored here: the wallet exists and may hold funds, so a counter outage must
  // not lock its owner out. The guard logs the outage.
  return guard.allowed ? null : mawCapError(guard);
}

/**
 * Takes a place in the monthly quota before Circle creates a first wallet. Creation stops when the
 * place cannot be counted, unlike the use of a wallet that exists.
 */
async function reserveMainnetWallet(
  mode: NetworkMode,
  client: ReturnType<typeof getCircleClient>,
  userToken: string
): Promise<{ blocked: Response } | { blocked: null; release: () => Promise<void> }> {
  if (mode !== "mainnet") return { blocked: null, release: async () => {} };
  const userId = (await client.getUserStatus({ userToken })).data?.id;
  const reservation = userId ? await reserveMainnetMaw(userId) : null;
  if (!reservation?.counted) {
    return { blocked: apiError("New Mainnet wallets are unavailable right now. Please try again later.", "UCW_BUDGET_UNAVAILABLE", 503) };
  }
  return reservation.allowed
    ? { blocked: null, release: reservation.release }
    : { blocked: mawCapError(reservation) };
}

/**
 * The user's own wallet on `blockchain`, as Circle lists it.
 *
 * SECURITY: Circle executes on the wallet's own blockchain, so there is no fallback to a wallet on
 * another chain, and no address or wallet id from the request is used in its place. A missing wallet
 * is a 409, which lets the client create it first.
 */
async function resolveUcwWallet(
  client: ReturnType<typeof getCircleClient>,
  userToken: string,
  blockchain: string
): Promise<{ wallet: any; failure: null } | { wallet: null; failure: Response }> {
  try {
    const wallets: any[] = (await client.listWallets({ userToken })).data?.wallets || [];
    const wallet = wallets.find((w) => w.blockchain?.toUpperCase() === blockchain.toUpperCase());
    if (wallet?.id) return { wallet, failure: null };
  } catch (wErr) {
    console.warn("[UCW API] listWallets warning:", circleErrorForLog(wErr));
    return { wallet: null, failure: apiError(`Unable to resolve the ${blockchain} wallet for this account.`, "WALLET_LOOKUP_FAILED", 502) };
  }
  return {
    wallet: null,
    failure: apiError(
      `No ${blockchain} wallet exists for this account yet. Create it first (action=createUserWallet) and retry.`,
      "NO_WALLET_FOR_BLOCKCHAIN",
      409
    ),
  };
}

/** EVM addresses ignore case; a Solana mint does not. */
function isSameToken(a: unknown, b: string): boolean {
  if (typeof a !== "string") return false;
  return b.startsWith("0x") ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/**
 * The contract address for a symbol from the network registry; "" is the network's own coin and
 * undefined is unknown. Token names reported by a wallet are no source: anyone can deploy a "USDC".
 */
function registryTokenAddress(blockchain: string, symbol: string): string | undefined {
  const network = getNetworkByCircleBlockchain(blockchain);
  const wanted = symbol.toUpperCase();
  if (!wanted) return undefined;
  if (wanted === "NATIVE" || wanted === network?.nativeCurrency.symbol.toUpperCase()) return "";
  return Object.entries(network?.tokens ?? {}).find(([key]) => key.toUpperCase() === wanted)?.[1] || undefined;
}

/** Actions that never call Circle. Signing out must work even for a throttled client. */
const LOCAL_ACTIONS = new Set(["budgetStatus", "issueSessionToken", "getSession", "clearSession"]);

/** Matches the session length in the client, so the cookie does not outlive the sign-in it belongs to. */
const SESSION_MAX_AGE_SECONDS = 55 * 60;

// ─────────────────────────────────────────────────────────────
// 4. HTTP REQUEST HANDLER (POST & OPTIONS)
// ─────────────────────────────────────────────────────────────
export async function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    },
  });
}

export async function POST(req: Request) {
  const url = new URL(req.url);
  const action = url.searchParams.get("action");
  const clientIp = extractTrustedClientIp(req);

  // Another site can make a browser send a POST and store the cookie of its answer.
  if (!isSameOriginRequest(req)) {
    return apiError("This request must come from the app itself.", "CROSS_ORIGIN_REQUEST", 403);
  }
  if (!hasJsonContentType(req)) {
    return apiError("Content-Type must be application/json.", "UNSUPPORTED_MEDIA_TYPE", 415);
  }

  const jsonResult = await safeJsonParse(req);
  if (!jsonResult.success) {
    return apiError(
      jsonResult.error || "Invalid or malformed JSON payload in request body.",
      "INVALID_JSON",
      400
    );
  }

  const body = jsonResult.data || {};
  const networkMode = resolveRequestNetworkMode(url, body);
  const defaultArcBlockchain = networkMode === "mainnet" ? "ARC" : "ARC-TESTNET";

  if (!LOCAL_ACTIONS.has(action ?? "")) {
    const rateCheck = await checkRateLimit(`ucw:${clientIp}`, 300, 60_000);
    if (!rateCheck.allowed) {
      return apiError(
        "Too many wallet requests. Please wait before retrying.",
        "RATE_LIMIT_EXCEEDED",
        429,
        null,
        { retryAfter: rateCheck.retryAfterSeconds }
      );
    }
  }

  try {
    // ── Action: Read Mainnet UCW Free-Tier MAW Budget Status ──
    if (action === "budgetStatus") {
      const status = await getMainnetMawStatus();
      return apiSuccess(
        {
          ...status,
          mainnetConfigured: Boolean(getCircleApiKey("mainnet")),
        },
        200,
        { "Cache-Control": "no-store" }
      );
    }

    // ── Action: Establish the httpOnly UCW Session ────────────
    // The Circle userToken authorizes signing challenges on the user's wallet,
    // so it is handed to this endpoint once — over the same origin — and kept in
    // a signed httpOnly cookie instead of browser storage. Every other action
    // then reads it from that cookie (`resolveUcwUserToken`), which still accepts
    // a body token so older clients keep working during the rollout.
    if (action === "establishSession") {
      const secure = isSecureRequest(req);
      // The BODY token wins here, never an existing cookie: a user signing in as
      // a different account must replace the session, not re-issue the old one.
      const userToken = sanitizeString(body.userToken, 1024);
      const encryptionKey = sanitizeString(body.encryptionKey, 1024);

      if (!userToken) {
        return apiError("userToken is required.", "MISSING_USER_TOKEN", 400);
      }

      const missingKey = checkCircleKeyConfigured(networkMode);
      if (missingKey) return missingKey;

      // The address comes from Circle for this token, never from the request.
      let wallets: any[];
      try {
        wallets = (await getCircleClient(networkMode).listWallets({ userToken })).data?.wallets || [];
      } catch (wErr) {
        console.warn("[UCW API] Session token could not be verified:", circleErrorForLog(wErr));
        return apiError("The wallet session could not be verified with Circle.", "UCW_SESSION_UNVERIFIED", 502);
      }
      const wallet = wallets.find((w) => w.blockchain?.toUpperCase() === defaultArcBlockchain) ?? wallets[0];
      if (!wallet?.address) {
        return apiError("No Circle wallet found for this user account.", "NO_WALLET_FOUND", 409);
      }

      try {
        const setCookie = await buildUcwSessionCookie(
          { userToken, encryptionKey, walletId: wallet.id, address: wallet.address },
          { secure, mode: networkMode, maxAgeSeconds: SESSION_MAX_AGE_SECONDS }
        );
        return apiSuccess(
          { session: true, networkMode, walletId: wallet.id, address: wallet.address },
          200,
          { "Set-Cookie": setCookie, "Cache-Control": "no-store" }
        );
      } catch (sessionErr: any) {
        // No signing secret configured: refuse to issue a forgeable credential
        // cookie rather than degrading to an unsigned session.
        console.error("[UCW API] Session could not be established:", circleErrorForLog(sessionErr));
        return apiError(
          "Wallet sessions are unavailable on this server. Please try again later.",
          "UCW_SESSION_UNAVAILABLE",
          503
        );
      }
    }

    // ── Action: Hand the Session Token Back to the Browser SDK ──
    // Circle's user-controlled web SDK runs a user's challenge IN THE BROWSER, so
    // it needs the token in memory there. The cookie is still the credential
    // store: a token can only be obtained by a same-origin request that already
    // presents the signed cookie, and it is never written to storage — so a
    // stolen localStorage/disk snapshot can no longer sign anything.
    if (action === "issueSessionToken") {
      const session = await readUcwSession(req, networkMode);
      if (!session) {
        return apiError("No active wallet session.", "NO_SESSION", 401);
      }
      return apiSuccess(
        {
          userToken: session.userToken,
          encryptionKey: session.encryptionKey || "",
          walletId: session.walletId || "",
          address: session.address || "",
          networkMode,
        },
        200,
        { "Cache-Control": "no-store" }
      );
    }

    // ── Action: Read the Current UCW Session (never returns the token) ──
    if (action === "getSession") {
      const session = await readUcwSession(req, networkMode);
      return apiSuccess(
        {
          active: Boolean(session),
          networkMode,
          walletId: session?.walletId || "",
          address: session?.address || "",
        },
        200,
        { "Cache-Control": "no-store" }
      );
    }

    // ── Action: Clear the UCW Session ────────────────────────
    if (action === "clearSession") {
      return apiSuccess(
        { session: false, networkMode },
        200,
        {
          "Set-Cookie": buildClearUcwSessionCookie({ secure: isSecureRequest(req), mode: networkMode }),
          "Cache-Control": "no-store",
        }
      );
    }

    // ── Action: Create User & Obtain userToken ────────────────
    if (action === "createUserToken") {
      // Security (SEC-02): Disable arbitrary user token generation until verified application sessions are implemented
      return apiError(
        "Direct unauthenticated user token creation is disabled pending application session verification.",
        "USER_TOKEN_AUTHENTICATION_REQUIRED",
        503
      );
    }

    // ── Action: Request Email OTP Token ───────────────────────
    if (action === "requestEmailOtp") {
      const email = sanitizeString(body.email, 254).toLowerCase();
      const deviceId = sanitizeString(body.deviceId, 128);

      if (!deviceId || !email) {
        return apiError("deviceId and email are required.", "MISSING_PARAMETERS", 400);
      }

      if (!isValidEmail(email)) {
        return apiError("Please enter a valid email address.", "INVALID_EMAIL", 400);
      }

      const limit = await checkOtpLimits(email, clientIp);
      if (!limit.allowed) {
        return apiError(
          limit.scope === "ip"
            ? `Too many OTP requests. Please try again in ${limit.retryAfterSeconds} seconds.`
            : `Verification code was requested too frequently for this email. Please wait ${limit.retryAfterSeconds} seconds.`,
          limit.scope === "ip" ? "RATE_LIMIT_EXCEEDED" : "EMAIL_RATE_LIMIT_EXCEEDED",
          429,
          null,
          { retryAfter: limit.retryAfterSeconds }
        );
      }

      const missingKey = checkCircleKeyConfigured(networkMode);
      if (missingKey) return missingKey;

      const client = getCircleClient(networkMode);
      const response = await client.createDeviceTokenForEmailLogin({
        deviceId,
        email,
      });

      return apiSuccess({
        deviceToken: response.data?.deviceToken,
        deviceEncryptionKey: response.data?.deviceEncryptionKey,
        otpToken: response.data?.otpToken,
      });
    }

    // ── Action: Create Device Token for Social OAuth ─────────
    if (action === "createSocialDeviceToken") {
      const rateCheck = await checkRateLimit(`socialToken:${clientIp}`, 25, 60_000);
      if (!rateCheck.allowed) {
        return apiError(
          "Too many social login requests. Please wait before retrying.",
          "RATE_LIMIT_EXCEEDED",
          429,
          null,
          { retryAfter: rateCheck.retryAfterSeconds }
        );
      }

      const deviceId = sanitizeString(body.deviceId, 128);
      if (!deviceId) {
        return apiError("deviceId is required.", "MISSING_DEVICE_ID", 400);
      }

      const missingKey = checkCircleKeyConfigured(networkMode);
      if (missingKey) return missingKey;

      const client = getCircleClient(networkMode);
      const response = await client.createDeviceTokenForSocialLogin({
        deviceId,
      });

      return apiSuccess({
        deviceToken: response.data?.deviceToken,
        deviceEncryptionKey: response.data?.deviceEncryptionKey,
      });
    }

    // ── Action: Initialize Wallet Creation with PIN Challenge ─
    if (action === "createPinWallet" || action === "initializeUser") {
      const rateCheck = await checkRateLimit(`pinWallet:${clientIp}`, 15, 60_000);
      if (!rateCheck.allowed) {
        return apiError(
          "Too many PIN setup attempts. Please wait before retrying.",
          "RATE_LIMIT_EXCEEDED",
          429,
          null,
          { retryAfter: rateCheck.retryAfterSeconds }
        );
      }

      const userToken = await resolveUcwUserToken(req, body, networkMode);
      if (!userToken) {
        return apiError("userToken is required.", "MISSING_USER_TOKEN", 400);
      }

      const missingKey = checkCircleKeyConfigured(networkMode);
      if (missingKey) return missingKey;

      const client = getCircleClient(networkMode);
      let releaseReservation = async () => {};
      if (networkMode === "mainnet") {
        // A returning user needs no new place, also when the month is full.
        const known = await client.listWallets({ userToken }).catch((wErr: unknown) => {
          console.warn("[UCW API] listWallets warning before wallet setup:", circleErrorForLog(wErr));
          return null;
        });
        if (known?.data?.wallets?.length) {
          return apiSuccess({ code: 155106, message: "User already initialized" });
        }
        const reservation = await reserveMainnetWallet(networkMode, client, userToken);
        if (reservation.blocked) return reservation.blocked;
        releaseReservation = reservation.release;
      }
      try {
        const targetBlockchain = defaultArcBlockchain;
        console.log(`[UCW API] Initializing user on blockchain: ${targetBlockchain} (${networkMode})...`);

        let response: any;
        try {
          response = await client.createUserPinWithWallets({
            userToken,
            blockchains: [targetBlockchain as any],
            accountType: "EOA",
          });
          console.log("[UCW API] createUserPinWithWallets (EOA) success, challengeId:", response.data?.challengeId);
        } catch (eoaErr: any) {
          const eoaCode = eoaErr?.code || eoaErr?.response?.data?.code;
          if (eoaCode === 155106) {
            console.log("[UCW API] User already initialized (code 155106)");
            await releaseReservation();
            return apiSuccess({
              code: 155106,
              message: "User already initialized",
            });
          }
          console.warn("[UCW API] EOA creation failed, attempting fallback without explicit accountType:", circleErrorForLog(eoaErr));
          response = await client.createUserPinWithWallets({
            userToken,
            blockchains: [targetBlockchain as any],
          });
          console.log("[UCW API] createUserPinWithWallets (fallback) success, challengeId:", response.data?.challengeId);
        }

        return apiSuccess({
          challengeId: response.data?.challengeId,
        });
      } catch (err: any) {
        await releaseReservation();
        const errCode = err?.response?.data?.code || err?.code;
        if (errCode === 155106) {
          console.log("[UCW API] User already initialized (155106)");
          return apiSuccess({
            code: 155106,
            message: "User already initialized",
          });
        }
        console.error("[UCW API] createUserPinWithWallets error:", circleErrorForLog(err));
        throw err;
      }
    }

    // ── Action: Fetch User Wallets ────────────────────────────
    if (action === "getUserWallets" || action === "listWallets") {
      const userToken = await resolveUcwUserToken(req, body, networkMode);
      if (!userToken) {
        return apiError("userToken is required.", "MISSING_USER_TOKEN", 400);
      }

      const missingKey = checkCircleKeyConfigured(networkMode);
      if (missingKey) return missingKey;

      const client = getCircleClient(networkMode);
      const response = await client.listWallets({ userToken });
      const wallets = response.data?.wallets || [];
      // Record newly initialized Mainnet wallets against the monthly MAW cap (idempotent per wallet).
      if (wallets.length > 0) await enforceMainnetMawBudget(networkMode, wallets[0]);
      return apiSuccess({
        wallets,
      });
    }

    // ── Action: Fetch Token Balances for a Specific UCW Blockchain ──
    if (action === "getWalletBalances") {
      const userToken = await resolveUcwUserToken(req, body, networkMode);
      const blockchain = sanitizeString(body.blockchain, 64).toUpperCase() || defaultArcBlockchain;

      if (!userToken) {
        return apiError("userToken is required.", "MISSING_USER_TOKEN", 400);
      }
      const missingKey = checkCircleKeyConfigured(networkMode);
      if (missingKey) return missingKey;

      const envMismatch = checkCircleBlockchainEnv(blockchain, networkMode);
      if (envMismatch) return envMismatch;

      const client = getCircleClient(networkMode);
      const walletsRes = await client.listWallets({ userToken });
      const matchingWallet = (walletsRes.data?.wallets || []).find(
        (w: any) => w.blockchain?.toUpperCase() === blockchain
      );
      if (!matchingWallet?.id) {
        return apiSuccess({
          exists: false,
          blockchain,
          walletId: null,
          address: null,
          balances: [],
        });
      }

      const balanceRes = await client.getWalletTokenBalance({
        walletId: matchingWallet.id,
        userToken,
      });
      return apiSuccess({
        exists: true,
        blockchain,
        walletId: matchingWallet.id,
        address: matchingWallet.address || null,
        balances: balanceRes.data?.tokenBalances || [],
      });
    }

    // ── Action: Create Wallet on an additional blockchain ─────
    // Circle executes transactions on the wallet's own blockchain, so a UCW user
    // must own a wallet (same EVM address) on every chain they act on. Without
    // this, a destination-chain mint would silently run on the source chain.
    if (action === "createUserWallet") {
      const userToken = await resolveUcwUserToken(req, body, networkMode);
      const blockchain = sanitizeString(body.blockchain, 64).toUpperCase() || defaultArcBlockchain;

      if (!userToken || !blockchain) {
        return apiError("userToken and blockchain are required.", "MISSING_PARAMETERS", 400);
      }
      const missingKey = checkCircleKeyConfigured(networkMode);
      if (missingKey) return missingKey;

      const envMismatch = checkCircleBlockchainEnv(blockchain, networkMode);
      if (envMismatch) return envMismatch;

      const rateCheck = await checkRateLimit(`createWallet:${clientIp}`, 20, 60_000);
      if (!rateCheck.allowed) {
        return apiError(
          "Too many wallet creation attempts. Please wait before trying again.",
          "RATE_LIMIT_EXCEEDED",
          429,
          null,
          { retryAfter: rateCheck.retryAfterSeconds }
        );
      }

      const client = getCircleClient(networkMode);

      // Idempotency: if the wallet already exists on that blockchain, do not create another.
      let existingAccount: any;
      try {
        const walletsRes = await client.listWallets({ userToken });
        const allWallets = walletsRes.data?.wallets || [];
        existingAccount = allWallets[0];
        const existing = allWallets.find(
          (w: any) => w.blockchain?.toUpperCase() === blockchain
        );
        if (existing) {
          return apiSuccess({
            alreadyExists: true,
            walletId: existing.id,
            address: existing.address,
          });
        }
      } catch (wErr) {
        console.warn("[UCW API] listWallets warning during createUserWallet:", circleErrorForLog(wErr));
        return apiError("Your existing wallets could not be checked; no wallet was created.", "WALLET_LOOKUP_FAILED", 502);
      }

      let releaseReservation = async () => {};
      if (existingAccount) {
        const mawBlock = await enforceMainnetMawBudget(networkMode, existingAccount);
        if (mawBlock) return mawBlock;
      } else {
        const reservation = await reserveMainnetWallet(networkMode, client, userToken);
        if (reservation.blocked) return reservation.blocked;
        releaseReservation = reservation.release;
      }

      console.log("[UCW API] Creating user wallet on blockchain:", blockchain);
      const response = await client.createWallet({
        userToken,
        blockchains: [blockchain as any],
        accountType: "EOA" as any,
      }).catch(async (createErr: unknown) => {
        await releaseReservation();
        throw createErr;
      });

      return apiSuccess({
        challengeId: response.data?.challengeId,
        blockchain,
      });
    }

    // ── Action: Create Contract Execution Challenge ──────────
    if (action === "createContractExecution") {
      const userToken = await resolveUcwUserToken(req, body, networkMode);
      const contractAddress = sanitizeString(body.contractAddress, 128);
      const abiFunctionSignature = sanitizeString(body.abiFunctionSignature, 256);
      const abiParameters = Array.isArray(body.abiParameters) ? body.abiParameters : undefined;
      const callData = body.callData ? sanitizeString(body.callData, 4096) : undefined;
      const amount = body.amount ? sanitizeString(body.amount, 64) : undefined;
      const blockchain = sanitizeString(body.blockchain, 64) || defaultArcBlockchain;

      if (!userToken || !contractAddress) {
        return apiError("userToken and contractAddress are required.", "MISSING_PARAMETERS", 400);
      }
      const missingKey = checkCircleKeyConfigured(networkMode);
      if (missingKey) return missingKey;

      const envMismatch = checkCircleBlockchainEnv(blockchain, networkMode);
      if (envMismatch) return envMismatch;

      const client = getCircleClient(networkMode);

      const { wallet, failure } = await resolveUcwWallet(client, userToken, blockchain);
      if (failure) return failure;
      const targetWalletId: string = wallet.id;

      const mawBlock = await enforceMainnetMawBudget(networkMode, wallet);
      if (mawBlock) return mawBlock;

      const rawFeeLevel = sanitizeString(body.feeLevel, 16).toUpperCase() || "MEDIUM";
      const validFeeLevel = (rawFeeLevel === "LOW" || rawFeeLevel === "HIGH") ? rawFeeLevel : "MEDIUM";

      const execParams: any = {
        userToken,
        // `walletId` and `blockchain` are mutually exclusive; the blockchain selected the wallet above.
        walletId: targetWalletId,
        contractAddress,
        fee: {
          type: "level",
          config: {
            feeLevel: validFeeLevel,
          },
        },
      };

      // Prefer abiFunctionSignature and abiParameters for user-controlled wallets
      // (Circle's challenge UI requires decoded function signatures to display on user confirmation modal)
      if (abiFunctionSignature && abiParameters) {
        execParams.abiFunctionSignature = abiFunctionSignature;
        execParams.abiParameters = abiParameters;
      } else if (callData) {
        execParams.callData = callData;
      }

      if (amount) {
        execParams.amount = amount;
      }

      console.log("[UCW API] Creating contract execution challenge for wallet:", targetWalletId, "contract:", contractAddress);
      const response = await client.createUserTransactionContractExecutionChallenge(execParams);
      return apiSuccess({
        challengeId: response.data?.challengeId,
        walletId: targetWalletId,
      });
    }

    // ── Action: Sign Typed Data (EIP-712) ────────────────────
    if (action === "signTypedData") {
      const userToken = await resolveUcwUserToken(req, body, networkMode);
      const rawData = body.data;
      const memo = body.memo ? sanitizeString(body.memo, 128) : undefined;
      const blockchain = sanitizeString(body.blockchain, 64) || defaultArcBlockchain;

      if (!userToken || !rawData) {
        return apiError("userToken and data are required.", "MISSING_PARAMETERS", 400);
      }
      const missingKey = checkCircleKeyConfigured(networkMode);
      if (missingKey) return missingKey;

      const envMismatch = checkCircleBlockchainEnv(blockchain, networkMode);
      if (envMismatch) return envMismatch;

      const client = getCircleClient(networkMode);

      const { wallet, failure } = await resolveUcwWallet(client, userToken, blockchain);
      if (failure) return failure;
      const targetWalletId: string = wallet.id;

      const mawBlock = await enforceMainnetMawBudget(networkMode, wallet);
      if (mawBlock) return mawBlock;

      const dataStr = typeof rawData === "string" ? rawData : JSON.stringify(rawData);

      const signParams: any = {
        userToken,
        walletId: targetWalletId,
        data: dataStr,
      };

      if (memo) signParams.memo = memo;

      // NOTE: Per Circle API specifications, `walletId` and `blockchain` are mutually exclusive.
      // Passing `blockchain` when `walletId` is present causes "API parameter invalid".
      // Therefore, `blockchain` is used solely to select the appropriate `targetWalletId` above.

      console.log("[UCW API] Creating signTypedData challenge for wallet:", targetWalletId, "blockchain:", blockchain || "default");
      const response = await client.signTypedData(signParams);
      return apiSuccess({
        challengeId: response.data?.challengeId,
        walletId: targetWalletId,
      });
    }

    // ── Action: Create Transfer Challenge ─────────────────────
    if (action === "createTransfer") {
      const userToken = await resolveUcwUserToken(req, body, networkMode);
      const destinationAddress = sanitizeString(body.destinationAddress, 128);
      const amount = sanitizeString(body.amount, 64);
      const tokenId = body.tokenId ? sanitizeString(body.tokenId, 128) : undefined;
      const tokenAddressParam = body.tokenAddress !== undefined ? sanitizeString(body.tokenAddress, 128) : undefined;
      const blockchainParam = sanitizeString(body.blockchain, 64) || defaultArcBlockchain;
      const tokenSymbol = sanitizeString(body.tokenSymbol || body.token, 32);

      if (!userToken || !destinationAddress || !amount) {
        return apiError("userToken, destinationAddress, and amount are required.", "MISSING_PARAMETERS", 400);
      }
      const missingKey = checkCircleKeyConfigured(networkMode);
      if (missingKey) return missingKey;

      const envMismatch = checkCircleBlockchainEnv(blockchainParam, networkMode);
      if (envMismatch) return envMismatch;

      const client = getCircleClient(networkMode);

      const { wallet, failure } = await resolveUcwWallet(client, userToken, blockchainParam);
      if (failure) return failure;
      const walletId: string = wallet.id;
      const mawBlock = await enforceMainnetMawBudget(networkMode, wallet);
      if (mawBlock) return mawBlock;

      const resolvedTokenAddress = tokenAddressParam ?? (tokenId ? undefined : registryTokenAddress(blockchainParam, tokenSymbol));
      if (!tokenId && resolvedTokenAddress === undefined) {
        return apiError("This token is not known on the selected network. No transfer was prepared.", "TOKEN_UNRESOLVED", 400);
      }
      // An empty address sends the network's own coin; never let it stand for a token without an address.
      if (resolvedTokenAddress === "" && tokenSymbol && registryTokenAddress(blockchainParam, tokenSymbol) !== "") {
        return apiError(`No ${tokenSymbol} contract is known on the selected network. No transfer was prepared.`, "TOKEN_UNRESOLVED", 400);
      }

      // A known address decides alone. A name or symbol match could pick a worthless token with the same name.
      let resolvedTokenId = resolvedTokenAddress === undefined ? tokenId : undefined;
      if (resolvedTokenAddress) {
        try {
          const balanceRes = await client.getWalletTokenBalance({ walletId, userToken });
          resolvedTokenId = (balanceRes.data?.tokenBalances || []).find((t: any) =>
            isSameToken(t.token?.tokenAddress, resolvedTokenAddress)
          )?.token?.id;
        } catch (bErr) {
          console.warn("[UCW API] Balance lookup for tokenId fallback warning:", circleErrorForLog(bErr));
        }
      }

      const feeLevel = sanitizeString(body.feeLevel, 16).toUpperCase() || "MEDIUM";
      const validFeeLevel = (feeLevel === "LOW" || feeLevel === "HIGH") ? feeLevel : "MEDIUM";

      const transferParams: any = {
        userToken,
        walletId,
        destinationAddress,
        amounts: [amount],
        fee: {
          type: "level",
          config: {
            feeLevel: validFeeLevel,
          },
        },
      };

      if (resolvedTokenId) {
        transferParams.tokenId = resolvedTokenId;
      } else {
        transferParams.tokenAddress = resolvedTokenAddress ?? "";
        transferParams.blockchain = blockchainParam;
      }

      console.log("[UCW API] Creating transfer challenge:", {
        walletId,
        destinationAddress,
        blockchain: blockchainParam,
        tokenId: resolvedTokenId || undefined,
        tokenAddress: resolvedTokenId ? undefined : (resolvedTokenAddress ?? ""),
        amount,
        feeLevel: validFeeLevel,
        networkMode,
      });
      const response = await client.createTransaction(transferParams);
      return apiSuccess({
        challengeId: response.data?.challengeId,
        walletId,
      });
    }

    // ── Action: Get Latest On-Chain Transaction Hash ──────────
    if (action === "getLatestTransaction" || action === "pollTransactionHash") {
      const userToken = await resolveUcwUserToken(req, body, networkMode);
      const challengeId = sanitizeString(body.challengeId, 128);

      if (!userToken) {
        return apiError("userToken is required.", "MISSING_USER_TOKEN", 400);
      }
      if (!challengeId && !body.transactionId) {
        return apiError("challengeId or transactionId is required.", "MISSING_PARAMETERS", 400);
      }
      const missingKey = checkCircleKeyConfigured(networkMode);
      if (missingKey) return missingKey;

      const client = getCircleClient(networkMode);
      try {
        let transactionId = sanitizeString(body.transactionId, 128);

        // 1. Resolve exact transaction ID from challenge correlationIds (quick attempt)
        if (challengeId && !transactionId) {
          try {
            const chRes = await client.getUserChallenge({ userToken, challengeId });
            const correlationIds = chRes.data?.challenge?.correlationIds || [];
            if (correlationIds.length > 0 && correlationIds[0]) {
              transactionId = correlationIds[0];
              console.log("[UCW API] Resolved transactionId from challenge correlationIds:", transactionId);
            }
          } catch (cErr) {
            console.warn("[UCW API] getUserChallenge lookup warning:", circleErrorForLog(cErr));
          }
        }

        // 2. Query that transaction, and only that one. The latest transaction of the wallet can be an
        // older or an incoming payment, whose hash would prove this one falsely.
        let state = "PENDING";
        if (transactionId) {
          try {
            const txRes = await client.getTransaction({ userToken, id: transactionId });
            const tx = txRes.data?.transaction;
            const txHash = tx?.txHash;
            if (tx?.state) state = tx.state;
            if (isRealTxHash(txHash)) {
              console.log("[UCW API] Found on-chain txHash from getTransaction:", txHash);
              return apiSuccess({
                txHash,
                state: tx?.state,
                id: tx?.id,
                blockchain: tx?.blockchain,
                operation: tx?.operation,
              });
            }
          } catch (tErr) {
            console.warn("[UCW API] getTransaction warning:", circleErrorForLog(tErr));
          }
        }

        return apiSuccess({
          txHash: null,
          state,
          id: transactionId || null,
          message: "Circle has not published a hash for this transaction yet.",
        });
      } catch (err: any) {
        console.error("[UCW API] getLatestTransaction error:", circleErrorForLog(err));
        return apiError(err.message || "Failed to fetch transaction hash", "FETCH_TX_FAILED", 500);
      }
    }

    return apiError(`Invalid action: ${action}`, "INVALID_ACTION", 400);
  } catch (error: any) {
    // A single redacted entry: code, HTTP status and a scrubbed message. The provider body is
    // reduced to non-sensitive fields and never stringified verbatim.
    const safeError = circleErrorForLog(error);
    console.error("[UCW API Error]:", safeError);
    const code = safeError.code ?? "UCW_INTERNAL_ERROR";
    const msg = safeError.message || "Internal server error occurred in Circle UCW service.";
    // The caller receives its own provider diagnostics with the same masking applied, so a
    // provider message that quotes the account e-mail is not echoed back either.
    const details = error?.response?.data ?? error?.details ?? null;
    return apiError(msg, String(code), 500, details === null ? null : redactCircleErrorPayload(details));
  }
}
