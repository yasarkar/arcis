import { initiateUserControlledWalletsClient } from "@circle-fin/user-controlled-wallets";
import { getNetworkByCircleBlockchain, type NetworkMode } from "../src/config/networks/networkRegistry.js";
import { validateCircleBlockchainForApiKey } from "../src/config/walletAuthPolicy.js";
import { isRealTxHash } from "../src/utils/ucwTxHash.js";
import { checkRateLimit } from "./_utils/rateLimiter.js";
import { apiSuccess, apiError, safeJsonParse } from "./_utils/apiResponse.js";
import { extractTrustedClientIp } from "./_utils/trustedIp.js";
// ARC-022: Circle error bodies may carry the account e-mail and the userToken, so they are
// redacted before they reach a log line or a diagnostic payload.
import { circleErrorForLog, redactCircleErrorPayload } from "./_utils/circleError.js";
import {
  buildClearUcwSessionCookie,
  buildUcwSessionCookie,
  isSecureRequest,
  readUcwSession,
  resolveUcwUserToken,
} from "./_utils/ucwSession.js";
import { checkAndRecordMainnetMaw, getMainnetMawStatus } from "./_utils/ucwMawGuard.js";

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

function getCircleApiKey(mode: NetworkMode = "testnet"): string {
  const globalEnv = (typeof globalThis !== 'undefined' && (globalThis as any).process?.env) || {};
  if (mode === "mainnet") {
    return (globalEnv.CIRCLE_API_KEY_MAINNET || process.env.CIRCLE_API_KEY_MAINNET || "").trim();
  }
  return (globalEnv.CIRCLE_API_KEY || process.env.CIRCLE_API_KEY || "").trim();
}

function getCircleClient(mode: NetworkMode = "testnet") {
  const apiKey = getCircleApiKey(mode);
  if (!apiKey) {
    const envVar = mode === "mainnet" ? "CIRCLE_API_KEY_MAINNET" : "CIRCLE_API_KEY";
    throw new Error(`${envVar} is not configured in environment variables.`);
  }
  return initiateUserControlledWalletsClient({ apiKey });
}

function checkCircleKeyConfigured(mode: NetworkMode): Response | null {
  if (!getCircleApiKey(mode)) {
    return apiError(
      mode === "mainnet"
        ? "Mainnet Circle UCW is not configured on this server (CIRCLE_API_KEY_MAINNET missing)."
        : "Circle UCW is not configured on this server (CIRCLE_API_KEY missing).",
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

async function enforceMainnetMawBudget(
  mode: NetworkMode,
  walletKey?: string | null,
  dryRun = false
): Promise<Response | null> {
  if (mode !== "mainnet") return null;
  const guard = await checkAndRecordMainnetMaw(walletKey, { dryRun });
  if (!guard.allowed) {
    return apiError(
      `Mainnet Circle UCW monthly free-tier cap (${guard.snapshot.cap} MAW) has been reached for ${guard.snapshot.monthKey}. Connect an EVM browser wallet or Solflare for Mainnet.`,
      "UCW_MAW_CAP_REACHED",
      429,
      { budget: guard.snapshot }
    );
  }
  return null;
}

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
      const walletId = sanitizeString(body.walletId, 128);
      const address = sanitizeString(body.address, 128);
      const deviceToken = sanitizeString(body.deviceToken, 1024);
      const deviceEncryptionKey = sanitizeString(body.deviceEncryptionKey, 1024);

      if (!userToken) {
        return apiError("userToken is required.", "MISSING_USER_TOKEN", 400);
      }

      try {
        const setCookie = await buildUcwSessionCookie(
          { userToken, encryptionKey, walletId, address, deviceToken, deviceEncryptionKey },
          { secure, mode: networkMode }
        );
        return apiSuccess(
          { session: true, networkMode, walletId: walletId || undefined, address: address || undefined },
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
          hasDeviceToken: Boolean(session?.deviceToken),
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

      // Rate Limit 1: Max 5 requests / 60s per IP
      const ipCheck = await checkRateLimit(`otpIp:${clientIp}`, 5, 60_000);
      if (!ipCheck.allowed) {
        return apiError(
          `Too many OTP requests. Please try again in ${ipCheck.retryAfterSeconds} seconds.`,
          "RATE_LIMIT_EXCEEDED",
          429,
          null,
          { retryAfter: ipCheck.retryAfterSeconds }
        );
      }

      // Rate Limit 2: Max 3 requests / 120s per Email (Anti-Spam / Anti-Bombing)
      const emailCheck = await checkRateLimit(`otpEmail:${email}`, 3, 120_000);
      if (!emailCheck.allowed) {
        return apiError(
          `Verification code was requested too frequently for this email. Please wait ${emailCheck.retryAfterSeconds} seconds.`,
          "EMAIL_RATE_LIMIT_EXCEEDED",
          429,
          null,
          { retryAfter: emailCheck.retryAfterSeconds }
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

      const mawBlock = await enforceMainnetMawBudget(networkMode, undefined, true);
      if (mawBlock) return mawBlock;

      const client = getCircleClient(networkMode);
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
      if (networkMode === "mainnet" && wallets.length > 0) {
        const primaryWallet = wallets[0];
        const walletKey = primaryWallet?.address || primaryWallet?.id;
        if (walletKey) {
          await checkAndRecordMainnetMaw(walletKey);
        }
      }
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
      let existingAccountKey = "";
      try {
        const walletsRes = await client.listWallets({ userToken });
        const allWallets = walletsRes.data?.wallets || [];
        existingAccountKey = allWallets[0]?.address || allWallets[0]?.id || "";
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
      }

      const mawBlock = await enforceMainnetMawBudget(networkMode, existingAccountKey || undefined, !existingAccountKey);
      if (mawBlock) return mawBlock;

      console.log("[UCW API] Creating user wallet on blockchain:", blockchain);
      const response = await client.createWallet({
        userToken,
        blockchains: [blockchain as any],
        accountType: "EOA" as any,
      });

      return apiSuccess({
        challengeId: response.data?.challengeId,
        blockchain,
      });
    }

    // ── Action: Create Contract Execution Challenge ──────────
    if (action === "createContractExecution") {
      const userToken = await resolveUcwUserToken(req, body, networkMode);
      let walletId = sanitizeString(body.walletId, 128);
      const walletAddress = body.walletAddress ? sanitizeString(body.walletAddress, 128) : undefined;
      const contractAddress = sanitizeString(body.contractAddress, 128);
      const abiFunctionSignature = sanitizeString(body.abiFunctionSignature, 256);
      const abiParameters = Array.isArray(body.abiParameters) ? body.abiParameters : undefined;
      const callData = body.callData ? sanitizeString(body.callData, 4096) : undefined;
      const amount = body.amount ? sanitizeString(body.amount, 64) : undefined;
      const blockchain = body.blockchain ? sanitizeString(body.blockchain, 64) : defaultArcBlockchain;

      if (!userToken || !contractAddress) {
        return apiError("userToken and contractAddress are required.", "MISSING_PARAMETERS", 400);
      }
      const missingKey = checkCircleKeyConfigured(networkMode);
      if (missingKey) return missingKey;

      const envMismatch = checkCircleBlockchainEnv(blockchain, networkMode);
      if (envMismatch) return envMismatch;

      const client = getCircleClient(networkMode);

      // Resolve the wallet that owns the requested blockchain.
      //
      // SECURITY: Circle executes the transaction on the wallet's own blockchain, so
      // never fall back to a wallet created on a different chain — the call would run
      // (and revert) on the source chain after the user's source funds were burned.
      let targetWalletId = walletId;
      let resolvedWalletAddress = walletAddress || "";
      if (blockchain) {
        try {
          const walletsRes = await client.listWallets({ userToken });
          const userWallets = walletsRes.data?.wallets || [];
          const matchingWallet = userWallets.find(
            (w: any) => w.blockchain?.toUpperCase() === blockchain.toUpperCase()
          );
          targetWalletId = matchingWallet ? matchingWallet.id : "";
          if (matchingWallet?.address) resolvedWalletAddress = matchingWallet.address;
        } catch (wErr) {
          console.warn("[UCW API] listWallets warning:", circleErrorForLog(wErr));
          return apiError(
            `Unable to resolve the ${blockchain} wallet for this account.`,
            "WALLET_LOOKUP_FAILED",
            502
          );
        }
      } else if (!targetWalletId) {
        try {
          const walletsRes = await client.listWallets({ userToken });
          targetWalletId = walletsRes.data?.wallets?.[0]?.id || "";
        } catch (wErr) {
          console.warn("[UCW API] listWallets warning:", circleErrorForLog(wErr));
        }
      }

      if (!targetWalletId && !walletAddress) {
        return apiError(
          blockchain
            ? `No ${blockchain} wallet exists for this account yet. Create it first (action=createUserWallet) and retry.`
            : "No Circle wallet found for this user account.",
          blockchain ? "NO_WALLET_FOR_BLOCKCHAIN" : "NO_WALLET_FOUND",
          blockchain ? 409 : 404
        );
      }

      const mawBlock = await enforceMainnetMawBudget(networkMode, resolvedWalletAddress || targetWalletId);
      if (mawBlock) return mawBlock;

      const execParams: any = {
        userToken,
        contractAddress,
        fee: {
          type: "level",
          config: {
            feeLevel: "MEDIUM",
          },
        },
      };

      if (targetWalletId) {
        // NOTE: Per Circle API specifications, `walletId` and `blockchain`/`walletAddress`
        // are mutually exclusive. The blockchain was used above to select the wallet.
        execParams.walletId = targetWalletId;
      } else {
        execParams.walletAddress = walletAddress;
        execParams.blockchain = blockchain;
      }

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
        walletId: targetWalletId || undefined,
      });
    }

    // ── Action: Sign Typed Data (EIP-712) ────────────────────
    if (action === "signTypedData") {
      const userToken = await resolveUcwUserToken(req, body, networkMode);
      let walletId = sanitizeString(body.walletId, 128);
      const rawData = body.data;
      const memo = body.memo ? sanitizeString(body.memo, 128) : undefined;
      const blockchain = body.blockchain ? sanitizeString(body.blockchain, 64) : defaultArcBlockchain;

      if (!userToken || !rawData) {
        return apiError("userToken and data are required.", "MISSING_PARAMETERS", 400);
      }
      const missingKey = checkCircleKeyConfigured(networkMode);
      if (missingKey) return missingKey;

      const envMismatch = checkCircleBlockchainEnv(blockchain, networkMode);
      if (envMismatch) return envMismatch;

      const client = getCircleClient(networkMode);

      // Resolve the wallet that owns the requested blockchain (no cross-chain fallback:
      // a signature produced by a wallet on a different chain is invalid for this domain).
      let targetWalletId = walletId;
      let resolvedWalletAddress = "";
      if (blockchain) {
        try {
          const walletsRes = await client.listWallets({ userToken });
          const userWallets = walletsRes.data?.wallets || [];
          const matchingWallet = userWallets.find(
            (w: any) => w.blockchain?.toUpperCase() === blockchain.toUpperCase()
          );
          targetWalletId = matchingWallet ? matchingWallet.id : "";
          if (matchingWallet?.address) resolvedWalletAddress = matchingWallet.address;
        } catch (wErr) {
          console.warn("[UCW API] listWallets warning:", circleErrorForLog(wErr));
          return apiError(
            `Unable to resolve the ${blockchain} wallet for this account.`,
            "WALLET_LOOKUP_FAILED",
            502
          );
        }
      } else if (!targetWalletId) {
        try {
          const walletsRes = await client.listWallets({ userToken });
          const first = walletsRes.data?.wallets?.[0];
          targetWalletId = first?.id || "";
          if (first?.address) resolvedWalletAddress = first.address;
        } catch (wErr) {
          console.warn("[UCW API] listWallets warning:", circleErrorForLog(wErr));
        }
      }

      if (!targetWalletId) {
        return apiError(
          blockchain
            ? `No ${blockchain} wallet exists for this account yet. Create it first (action=createUserWallet) and retry.`
            : "No Circle wallet found for this user account.",
          blockchain ? "NO_WALLET_FOR_BLOCKCHAIN" : "NO_WALLET_FOUND",
          blockchain ? 409 : 404
        );
      }

      const mawBlock = await enforceMainnetMawBudget(networkMode, resolvedWalletAddress || targetWalletId);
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
      let walletId = sanitizeString(body.walletId, 128);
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

      // Resolve the wallet that owns the requested blockchain. Never fall back to a
      // wallet on another chain — Circle executes on the wallet's own blockchain and
      // returning 409 NO_WALLET_FOR_BLOCKCHAIN lets the client provision it first.
      let targetWalletId = walletId;
      let resolvedWalletAddress = "";
      if (blockchainParam) {
        try {
          const walletsRes = await client.listWallets({ userToken });
          const userWallets = walletsRes.data?.wallets || [];
          const matchingWallet = userWallets.find(
            (w: any) => w.blockchain?.toUpperCase() === blockchainParam.toUpperCase()
          );
          targetWalletId = matchingWallet ? matchingWallet.id : "";
          if (matchingWallet?.address) resolvedWalletAddress = matchingWallet.address;
        } catch (wErr) {
          console.warn("[UCW API] listWallets warning in createTransfer:", circleErrorForLog(wErr));
          return apiError(
            `Unable to resolve the ${blockchainParam} wallet for this account.`,
            "WALLET_LOOKUP_FAILED",
            502
          );
        }
      } else if (!targetWalletId) {
        try {
          const walletsRes = await client.listWallets({ userToken });
          const first = walletsRes.data?.wallets?.[0];
          targetWalletId = first?.id || "";
          if (first?.address) resolvedWalletAddress = first.address;
        } catch (wErr) {
          console.warn("[UCW API] listWallets fallback warning:", circleErrorForLog(wErr));
        }
      }
      if (targetWalletId) {
        const mawBlock = await enforceMainnetMawBudget(networkMode, resolvedWalletAddress || targetWalletId);
        if (mawBlock) return mawBlock;
      }

      if (!targetWalletId) {
        return apiError(
          blockchainParam
            ? `No ${blockchainParam} wallet exists for this account yet. Create it first (action=createUserWallet) and retry.`
            : "No Circle wallet found for this user account.",
          blockchainParam ? "NO_WALLET_FOR_BLOCKCHAIN" : "NO_WALLET_FOUND",
          blockchainParam ? 409 : 404
        );
      }
      walletId = targetWalletId;

      let resolvedTokenId = tokenId;
      let resolvedTokenAddress = tokenAddressParam;

      // Auto-resolve token if neither tokenId nor tokenAddress was explicitly provided
      if (!resolvedTokenId && resolvedTokenAddress === undefined) {
        const isArcChain = blockchainParam.toUpperCase().includes("ARC");
        if (tokenSymbol === "NATIVE" || (tokenSymbol === "USDC" && isArcChain)) {
          // On Arc Testnet native token is USDC: empty string tokenAddress indicates native transfer
          resolvedTokenAddress = "";
        } else {
          const registryUsdc =
            tokenSymbol === "USDC"
              ? getNetworkByCircleBlockchain(blockchainParam)?.tokens.USDC
              : undefined;

          if (registryUsdc) {
            resolvedTokenAddress = registryUsdc;
          } else {
            try {
              const balanceRes = await client.getWalletTokenBalance({ walletId, userToken });
              const balances = balanceRes.data?.tokenBalances || [];
              const matchedToken = balances.find((t: any) => 
                t.token?.symbol?.toUpperCase() === tokenSymbol.toUpperCase() ||
                t.token?.name?.toUpperCase() === tokenSymbol.toUpperCase()
              );
              if (matchedToken) {
                if (matchedToken.token?.id) {
                  resolvedTokenId = matchedToken.token.id;
                } else if (matchedToken.token?.tokenAddress) {
                  resolvedTokenAddress = matchedToken.token.tokenAddress;
                }
              }
            } catch (bErr) {
              console.warn("[UCW API] Failed to auto-resolve token from wallet balance:", circleErrorForLog(bErr));
              resolvedTokenAddress = "";
            }
          }
        }
      }

      // If tokenAddress is provided but tokenId is not, check wallet balances for a matching tokenId
      if (!resolvedTokenId && resolvedTokenAddress) {
        try {
          const balanceRes = await client.getWalletTokenBalance({ walletId, userToken });
          const balances = balanceRes.data?.tokenBalances || [];
          const matchedToken = balances.find((t: any) =>
            t.token?.tokenAddress?.toLowerCase() === resolvedTokenAddress.toLowerCase() ||
            (tokenSymbol && (
              t.token?.symbol?.toUpperCase() === tokenSymbol.toUpperCase() ||
              t.token?.name?.toUpperCase() === tokenSymbol.toUpperCase()
            ))
          );
          if (matchedToken?.token?.id) {
            resolvedTokenId = matchedToken.token.id;
          }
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
      const walletId = sanitizeString(body.walletId, 128);
      const blockchain = sanitizeString(body.blockchain, 64);

      if (!userToken) {
        return apiError("userToken is required.", "MISSING_USER_TOKEN", 400);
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

        // 2. Query exact transaction if transactionId is available
        if (transactionId) {
          try {
            const txRes = await client.getTransaction({ userToken, id: transactionId });
            const tx = txRes.data?.transaction;
            const txHash = tx?.txHash;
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

        // 3. Query listTransactions across both CONTRACT_EXECUTION and TRANSFER
        const fetchTxList = async (operation: "CONTRACT_EXECUTION" | "TRANSFER", withFilters: boolean) => {
          try {
            const params: any = {
              userToken,
              operation,
              includeAll: true,
              order: "DESC",
              pageSize: 10,
            };
            if (withFilters) {
              if (blockchain) params.blockchain = blockchain;
              if (walletId) params.walletIds = [walletId];
            }
            const res = await client.listTransactions(params);
            return res.data?.transactions || [];
          } catch (err: any) {
            console.warn(`[UCW API] listTransactions (${operation}, filters=${withFilters}) warning:`, circleErrorForLog(err));
            return [];
          }
        };

        // Query both operations in parallel (with filters if provided)
        let [contractTxs, transferTxs] = await Promise.all([
          fetchTxList("CONTRACT_EXECUTION", Boolean(blockchain || walletId)),
          fetchTxList("TRANSFER", Boolean(blockchain || walletId)),
        ]);

        let allTxs = [...contractTxs, ...transferTxs];

        // If no transactions found with filters, do broad query without blockchain/walletId
        if (allTxs.length === 0 && (blockchain || walletId)) {
          const [broadContract, broadTransfer] = await Promise.all([
            fetchTxList("CONTRACT_EXECUTION", false),
            fetchTxList("TRANSFER", false),
          ]);
          allTxs = [...broadContract, ...broadTransfer];
        }

        // Sort descending by updateDate or createDate
        allTxs.sort((a: any, b: any) => {
          const tA = new Date(a.updateDate || a.createDate || 0).getTime();
          const tB = new Date(b.updateDate || b.createDate || 0).getTime();
          return tB - tA;
        });

        const validTx = allTxs.find((t: any) => isRealTxHash(t.txHash));
        if (validTx) {
          console.log("[UCW API] Found on-chain txHash from listTransactions:", validTx.txHash, "operation:", validTx.operation, "blockchain:", validTx.blockchain);
          return apiSuccess({
            txHash: validTx.txHash,
            state: validTx.state,
            id: validTx.id,
            blockchain: validTx.blockchain,
            operation: validTx.operation,
          });
        }

        return apiSuccess({
          txHash: null,
          state: allTxs[0]?.state || "PENDING",
          id: allTxs[0]?.id || transactionId || null,
          message: "Transaction broadcasted; hash pending on-chain indexing.",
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
