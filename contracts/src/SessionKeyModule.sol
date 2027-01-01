// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title SessionKeyModule — ERC-6900 Executor Module for Circle MSCA
/// @notice Stores on-chain session keys with USDC spend limits and validates
///         user operations signed by authorized session keys.
///
/// A session key can do one thing: move the budget token (USDC) with `transfer` or
/// `transferFrom`, through `executeFromSessionKeySigned`, within its own limits. Any other
/// token, function or native value is refused, because its cost cannot be counted in the budget.
/// Gas that the account pays for an operation is not part of the budget.
/// @dev Designed for Arcis / Circle Modular Smart Contract Accounts (MSCA)
///      on Arc Testnet (5042002). Implements IERC6900Executor and IERC6900Module.
///
/// Session keys are secp256k1 EOAs generated client-side. Only the MSCA owner
/// (passkey) can register or revoke session keys via this module.
contract SessionKeyModule {
    // ─────────────────────────────────────────────────────────
    //  TYPES
    // ─────────────────────────────────────────────────────────
    struct SessionKeyData {
        uint48 validAfter;          // Unix ts — activation start
        uint48 validUntil;          // Unix ts — expiry
        uint128 maxSpendWei;        // Total USDC budget (6-dec, in wei-equivalent)
        uint128 spentWei;           // USDC spent so far
        uint128 maxPerTxWei;        // Single transaction cap
        bool active;                // Soft-kill without uninstall
    }

    // ─────────────────────────────────────────────────────────
    //  STORAGE
    // ─────────────────────────────────────────────────────────
    mapping(address => SessionKeyData) public sessionKeys;
    address[] public registeredKeys;

    /// @notice Per-session-key replay counter. Each signed execution must consume
    ///         the current nonce and include it in the signed payload (M-2/M-4 fix).
    mapping(address => uint256) public nonce;

    /// @notice Calls a session key may make: target => function selector => approved.
    mapping(address => mapping(bytes4 => bool)) public approvedCalls;

    address public immutable msca;
    address public immutable owner;
    /// @notice The only token a session key can move. All limits are in its smallest unit.
    address public immutable spendToken;

    bytes4 private constant TRANSFER = 0xa9059cbb; // transfer(address,uint256)
    bytes4 private constant TRANSFER_FROM = 0x23b872dd; // transferFrom(address,address,uint256)
    bytes4 private constant ACCOUNT_EXECUTE = 0xb61d27f6; // execute(address,uint256,bytes)
    uint256 private constant SIG_VALIDATION_FAILED = 1;

    // ─────────────────────────────────────────────────────────
    //  EVENTS
    // ─────────────────────────────────────────────────────────
    event SessionKeyRegistered(address indexed sessionKey, uint48 validUntil, uint128 maxSpendWei, uint128 maxPerTxWei);
    event SessionKeyRevoked(address indexed sessionKey);
    event SessionSpent(address indexed sessionKey, uint128 amountWei);
    event CallApprovalChanged(address indexed target, bytes4 indexed selector, bool approved);
    event ModuleExecuted(address indexed sessionKey, address target, bytes data);

    // ─────────────────────────────────────────────────────────
    //  ERRORS
    // ─────────────────────────────────────────────────────────
    error NotOwner();
    error NotMSCA();
    error SessionKeyNotActive();
    error SessionKeyExpired();
    error ExceedsMaxPerTx();
    error ExceedsMaxSpend();
    error SessionKeyAlreadyRegistered();
    error SessionKeyNotFound();
    error ZeroAddress();
    error InvalidParameters();
    error InvalidSignature();
    error HighSValue();
    error CallNotApproved();
    error SpendNotMeasurable();
    error NativeValueNotAllowed();
    error SessionKeyNotYetValid();

    modifier onlyOwner() { if (msg.sender != owner) revert NotOwner(); _; }
    modifier onlyMSCA() { if (msg.sender != msca) revert NotMSCA(); _; }

    /// @dev Recovers the signing address from a 65-byte (r || s || v) secp256k1 signature.
    ///      v is normalized to ecrecover's expected [27, 28] range, accepting both the modern
    ///      0/1 convention and the legacy EIP-155 27/28 convention (M-3).
    function _recoverSessionKey(bytes32 userOpHash, bytes calldata signature)
        internal pure returns (address)
    {
        if (signature.length < 65) return address(0);

        bytes32 r; bytes32 s; uint8 v;
        assembly {
            r := calldataload(signature.offset)
            s := calldataload(add(signature.offset, 0x20))
            v := byte(0, calldataload(add(signature.offset, 0x40)))
        }
        uint8 vNorm = v >= 27 ? v : uint8(27 + v); // 0->27, 1->28, 27->27, 28->28
        // EIP-2: reject malleable high-s signatures (security fix — replay hardening)
        if (uint256(s) > 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0) {
            revert HighSValue();
        }
        address recovered = ecrecover(userOpHash, vNorm, r, s);
        if (recovered == address(0)) revert InvalidSignature();
        return recovered;
    }

    /// @param _owner Registers and revokes keys. Pass the MSCA itself, so that its passkey decides.
    constructor(address _msca, address _owner, address _spendToken) {
        if (_msca == address(0) || _owner == address(0) || _spendToken == address(0)) revert ZeroAddress();
        msca = _msca;
        owner = _owner;
        spendToken = _spendToken;
    }

    // ─────────────────────────────────────────────────────────
    //  ERC-6900: onInstall / onUninstall
    // ─────────────────────────────────────────────────────────
    function onInstall(bytes calldata) external onlyMSCA {}
    function onUninstall(bytes calldata) external onlyMSCA {
        uint256 len = registeredKeys.length;
        for (uint256 i = 0; i < len; i++) delete sessionKeys[registeredKeys[i]];
        delete registeredKeys;
    }
// ─────────────────────────────────────────────────────────
    //  SESSION KEY MANAGEMENT (owner-only = passkey)
    // ─────────────────────────────────────────────────────────
    function registerSessionKey(
        address key, uint48 validUntil, uint128 maxSpendWei, uint128 maxPerTxWei
    ) external onlyOwner {
        if (key == address(0)) revert ZeroAddress();
        if (validUntil <= block.timestamp || maxSpendWei == 0 || maxPerTxWei == 0) revert InvalidParameters();
        if (maxPerTxWei > maxSpendWei) revert InvalidParameters();
        if (sessionKeys[key].active) revert SessionKeyAlreadyRegistered();

        sessionKeys[key] = SessionKeyData({
            validAfter: uint48(block.timestamp),
            validUntil: validUntil,
            maxSpendWei: maxSpendWei,
            spentWei: 0,
            maxPerTxWei: maxPerTxWei,
            active: true
        });
        registeredKeys.push(key);
        emit SessionKeyRegistered(key, validUntil, maxSpendWei, maxPerTxWei);
    }

    function revokeSessionKey(address key) external onlyOwner {
        if (!sessionKeys[key].active) revert SessionKeyNotFound();
        sessionKeys[key].active = false;
        emit SessionKeyRevoked(key);
    }

    function getSessionStatus(address key)
        external view returns (bool isValid, uint48 expiredAt, uint128 remainingWei, uint128 maxPerTxWei)
    {
        SessionKeyData storage s = sessionKeys[key];
        if (!s.active || block.timestamp > s.validUntil) {
            return (false, s.validUntil, 0, s.maxPerTxWei);
        }
        uint128 remaining = s.maxSpendWei > s.spentWei ? s.maxSpendWei - s.spentWei : 0;
        return (true, s.validUntil, remaining, s.maxPerTxWei);
    }

    function registeredKeyCount() external view returns (uint256) { return registeredKeys.length; }

    /// @notice Lists a call. Only calls whose cost the budget can count may be listed.
    function setApprovedCall(address target, bytes4 selector, bool approved) external onlyOwner {
        if (target != spendToken || (selector != TRANSFER && selector != TRANSFER_FROM)) revert SpendNotMeasurable();
        approvedCalls[target][selector] = approved;
        emit CallApprovalChanged(target, selector, approved);
    }

    // ─────────────────────────────────────────────────────────
    //  EXECUTION (via ERC-6900 executor interface)
    //  ────────────────────────────────────────────────────────
    /// @notice The only execution path. It requires a secp256k1 signature of the session key over the
    ///         exact call, so nobody can spend the budget of a key that did not sign.
    function executeFromSessionKeySigned(
        address sessionKey, address target, uint256 value, bytes calldata data, bytes calldata signature
    ) external onlyMSCA returns (bytes memory) {
        // Replay-hardened hash: binds the signature to chainId, this module, the session
        // key, the exact payload AND a per-key nonce. Replaying the same signature is
        // impossible because the nonce is consumed on every successful validation.
        uint256 currentNonce = nonce[sessionKey];
        bytes32 userOpHash = keccak256(abi.encode(
            block.chainid, address(this), sessionKey, target, value, keccak256(data), currentNonce
        ));
        address recovered = _recoverSessionKey(userOpHash, signature);
        if (recovered != sessionKey) revert InvalidSignature();
        nonce[sessionKey] = currentNonce + 1;
        return _execute(sessionKey, target, value, data);
    }

    /// @dev Checks the call against the list and the limits of the key, counts its cost, then runs it.
    function _execute(
        address sessionKey, address target, uint256 value, bytes calldata data
    ) internal returns (bytes memory) {
        SessionKeyData storage sk = sessionKeys[sessionKey];
        if (!sk.active) revert SessionKeyNotActive();
        if (block.timestamp < sk.validAfter) revert SessionKeyNotYetValid();
        if (block.timestamp > sk.validUntil) revert SessionKeyExpired();

        if (value != 0) revert NativeValueNotAllowed();
        if (data.length < 4 || !approvedCalls[target][bytes4(data[:4])]) revert CallNotApproved();

        uint256 effectiveSpend;
        if (bytes4(data[:4]) == TRANSFER) {
            (, effectiveSpend) = abi.decode(data[4:], (address, uint256));
        } else {
            (,, effectiveSpend) = abi.decode(data[4:], (address, address, uint256));
        }

        if (effectiveSpend > type(uint128).max || effectiveSpend > sk.maxPerTxWei) revert ExceedsMaxPerTx();
        uint128 txValue = uint128(effectiveSpend);
        if (uint256(sk.spentWei) + txValue > sk.maxSpendWei) revert ExceedsMaxSpend();

        sk.spentWei += txValue;
        emit SessionSpent(sessionKey, txValue);

        (bool success, bytes memory result) = target.call(data);
        if (!success) { assembly { revert(add(result, 32), mload(result)) } }

        emit ModuleExecuted(sessionKey, target, data);
        return result;
    }

    // ─────────────────────────────────────────────────────────
    //  ERC-6900: SIGNATURE VALIDATION
    // ─────────────────────────────────────────────────────────
    /// @notice Validates a user operation signed by a session key. The account passes the `callData` of the
    ///         same operation that `userOpHash` covers. Only `execute(thisModule, 0, executeFromSessionKeySigned(sessionKey, ...))`
    ///         is accepted, so a session key can never authorize another call of the account.
    /// @return ERC-4337 validation data: 1 when refused, else the validity window of the key.
    function validateSessionKeyOperation(
        address sessionKey, bytes calldata callData, bytes32 userOpHash, bytes calldata signature
    ) external view returns (uint256) {
        SessionKeyData storage sk = sessionKeys[sessionKey];
        if (!sk.active || !_isOwnExecution(sessionKey, callData)) return SIG_VALIDATION_FAILED;
        if (_recoverSessionKey(userOpHash, signature) != sessionKey) return SIG_VALIDATION_FAILED;
        return (uint256(sk.validUntil) << 160) | (uint256(sk.validAfter) << 208);
    }

    function _isOwnExecution(address sessionKey, bytes calldata callData) internal view returns (bool) {
        if (callData.length < 4 || bytes4(callData[:4]) != ACCOUNT_EXECUTE) return false;
        (address target, uint256 value, bytes memory inner) = abi.decode(callData[4:], (address, uint256, bytes));
        if (target != address(this) || value != 0 || inner.length < 36) return false;
        bytes4 selector;
        address innerKey;
        assembly {
            selector := mload(add(inner, 32))
            innerKey := mload(add(inner, 36))
        }
        return selector == this.executeFromSessionKeySigned.selector && innerKey == sessionKey;
    }
}
