// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console2} from "forge-std/Test.sol";
import {SessionKeyModule} from "../src/SessionKeyModule.sol";
import {MockERC20} from "../src/mocks/MockERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @notice Foundry test for SessionKeyModule (ERC-6900).
contract SessionKeyModuleTest is Test {
    SessionKeyModule public module;
    MockERC20 public token;
    address public owner = makeAddr("owner");
    address public msca = makeAddr("msca");
    address public sessionKey = makeAddr("sessionKey");
    address public stranger = makeAddr("stranger");

    event SessionKeyRegistered(address indexed sessionKey, uint48 validUntil, uint128 maxSpendWei, uint128 maxPerTxWei);
    event SessionKeyRevoked(address indexed sessionKey);

    function setUp() public {
        token = new MockERC20("USD Coin", "USDC", 6);
        module = new SessionKeyModule(msca, owner, address(token));
        token.mint(address(module), 1_000_000 * 1e6);
    }

    // ── Construction ──
    function test_Construction() public view {
        assertEq(module.msca(), msca);
        assertEq(module.owner(), owner);
        assertEq(module.registeredKeyCount(), 0);
    }

    function test_RevertZeroMsca() public {
        vm.expectRevert(SessionKeyModule.ZeroAddress.selector);
        new SessionKeyModule(address(0), owner, address(token));
    }

    function test_RevertZeroOwner() public {
        vm.expectRevert(SessionKeyModule.ZeroAddress.selector);
        new SessionKeyModule(msca, address(0), address(token));
    }

    // ── Registration ──
    function test_RegisterSessionKey() public {
        uint48 expiry = uint48(block.timestamp + 365 days);
        vm.prank(owner);
        module.registerSessionKey(sessionKey, expiry, 100_000_000, 10_000_000); // 100 USDC budget, 10 USDC/tx

        (bool active,,,) = module.getSessionStatus(sessionKey);
        assertTrue(active);
    }

    function test_RevertNonOwnerRegistration() public {
        vm.expectRevert(SessionKeyModule.NotOwner.selector);
        vm.prank(stranger);
        module.registerSessionKey(sessionKey, uint48(block.timestamp + 1 days), 100, 10);
    }

    function test_RevertDuplicateRegistration() public {
        uint48 expiry = uint48(block.timestamp + 1 days);
        vm.prank(owner);
        module.registerSessionKey(sessionKey, expiry, 100, 10);
        vm.expectRevert(SessionKeyModule.SessionKeyAlreadyRegistered.selector);
        vm.prank(owner);
        module.registerSessionKey(sessionKey, expiry, 100, 10);
    }

    // ── Revoke ──
    function test_RevokeSessionKey() public {
        uint48 expiry = uint48(block.timestamp + 1 days);
        vm.prank(owner);
        module.registerSessionKey(sessionKey, expiry, 100, 10);

        vm.prank(owner);
        module.revokeSessionKey(sessionKey);

        (bool active,,,) = module.getSessionStatus(sessionKey);
        assertFalse(active);
    }

    // ── Execution: every call needs the signature of its key ──
    uint256 constant SK_PK = 0xB0B0B0B0B0B0B0B0B0B0B0B0B0B0B0B0B0B0B0B0B0B0B0B0B0B0B0B0B0B0B0B;
    uint256 constant OTHER_PK = 0xCAFE_CAFE;

    function _registerRealKey(uint128 maxSpend, uint128 maxPerTx) internal returns (address key) {
        key = vm.addr(SK_PK);
        vm.startPrank(owner);
        module.registerSessionKey(key, uint48(block.timestamp + 1 days), maxSpend, maxPerTx);
        module.setApprovedCall(address(token), IERC20.transfer.selector, true);
        vm.stopPrank();
    }

    function _sign(uint256 pk, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    function _signCall(uint256 pk, address key, address target, uint256 value, bytes memory data) internal view returns (bytes memory) {
        return _sign(pk, keccak256(abi.encode(
            block.chainid, address(module), key, target, value, keccak256(data), module.nonce(key)
        )));
    }

    function _transfer(uint256 amount) internal view returns (bytes memory) {
        return abi.encodeWithSelector(IERC20.transfer.selector, stranger, amount);
    }

    /// Runs a correctly signed call; `reason` is the expected revert, or 0 for success.
    function _run(address key, address target, uint256 value, bytes memory data, bytes4 reason) internal {
        bytes memory signature = _signCall(SK_PK, key, target, value, data);
        if (reason != 0) vm.expectRevert(reason);
        vm.prank(msca);
        module.executeFromSessionKeySigned(key, target, value, data, signature);
    }

    function test_SignedTransferSpendsTheBudget() public {
        address key = _registerRealKey(50_000_000, 20_000_000);
        _run(key, address(token), 0, _transfer(5_000_000), 0);

        (bool active,, uint128 remaining,) = module.getSessionStatus(key);
        assertTrue(active);
        assertEq(remaining, 45_000_000);
        assertEq(token.balanceOf(stranger), 5_000_000);
    }

    function test_SignedTransferFromSpendsTheBudget() public {
        address key = _registerRealKey(50_000_000, 20_000_000);
        address payer = makeAddr("payer");
        token.mint(payer, 30_000_000);
        vm.prank(payer);
        token.approve(address(module), 30_000_000);
        bytes memory data = abi.encodeWithSelector(IERC20.transferFrom.selector, payer, stranger, 5_000_000);

        _run(key, address(token), 0, data, SessionKeyModule.CallNotApproved.selector);
        vm.prank(owner);
        module.setApprovedCall(address(token), IERC20.transferFrom.selector, true);
        _run(key, address(token), 0, data, 0);
        (,, uint128 remaining,) = module.getSessionStatus(key);
        assertEq(remaining, 45_000_000);
    }

    function test_RevertExpiredKeyExecution() public {
        address key = _registerRealKey(100, 10);
        vm.warp(block.timestamp + 1 days + 1);
        _run(key, address(token), 0, _transfer(1), SessionKeyModule.SessionKeyExpired.selector);
    }

    function test_RevertRevokedKeyExecution() public {
        address key = _registerRealKey(100, 10);
        vm.prank(owner);
        module.revokeSessionKey(key);
        _run(key, address(token), 0, _transfer(1), SessionKeyModule.SessionKeyNotActive.selector);
    }

    function test_RevertExceedsMaxPerTx() public {
        address key = _registerRealKey(100_000_000, 10_000_000);
        _run(key, address(token), 0, _transfer(10_000_001), SessionKeyModule.ExceedsMaxPerTx.selector);
    }

    function test_RevertExceedsMaxSpend() public {
        address key = _registerRealKey(15_000_000, 10_000_000);
        _run(key, address(token), 0, _transfer(9_000_000), 0);
        _run(key, address(token), 0, _transfer(9_000_000), SessionKeyModule.ExceedsMaxSpend.selector);
    }

    function test_RevertNonMSCAExecution() public {
        address key = _registerRealKey(100, 10);
        bytes memory signature = _signCall(SK_PK, key, address(token), 0, _transfer(1));
        vm.expectRevert(SessionKeyModule.NotMSCA.selector);
        vm.prank(stranger);
        module.executeFromSessionKeySigned(key, address(token), 0, _transfer(1), signature);
    }

    // ── A correct signature does not widen what a key may call ──
    function test_RevertUnlistedTarget() public {
        address key = _registerRealKey(100_000_000, 10_000_000);
        MockERC20 other = new MockERC20("Other", "OTH", 18);
        other.mint(address(module), 1e18);
        _run(key, address(other), 0, _transfer(1), SessionKeyModule.CallNotApproved.selector);
    }

    function test_RevertAllowanceAndUnknownFunctions() public {
        address key = _registerRealKey(100_000_000, 10_000_000);
        bytes4 refused = SessionKeyModule.CallNotApproved.selector;
        _run(key, address(token), 0, abi.encodeWithSelector(IERC20.approve.selector, stranger, 1), refused);
        _run(key, address(token), 0, abi.encodeWithSignature("increaseAllowance(address,uint256)", stranger, 1), refused);
        _run(key, address(token), 0, "", refused);
    }

    function test_RevertNativeValue() public {
        address key = _registerRealKey(100_000_000, 10_000_000);
        _run(key, address(token), 1, _transfer(1), SessionKeyModule.NativeValueNotAllowed.selector);
    }

    function test_RevertTruncatedCalldata() public {
        address key = _registerRealKey(100_000_000, 10_000_000);
        bytes memory data = abi.encodePacked(IERC20.transfer.selector, bytes32(uint256(uint160(stranger))));
        bytes memory signature = _signCall(SK_PK, key, address(token), 0, data);
        vm.expectRevert();
        vm.prank(msca);
        module.executeFromSessionKeySigned(key, address(token), 0, data, signature);
    }

    /// Only calls whose cost is counted in the budget token can be listed at all.
    function test_OnlyMeasurableCallsCanBeListed() public {
        bytes4 reason = SessionKeyModule.SpendNotMeasurable.selector;
        vm.startPrank(owner);
        vm.expectRevert(reason);
        module.setApprovedCall(makeAddr("another token"), IERC20.transfer.selector, true);
        vm.expectRevert(reason);
        module.setApprovedCall(address(token), IERC20.approve.selector, true);
        vm.expectRevert(reason);
        module.setApprovedCall(address(token), bytes4(keccak256("increaseAllowance(address,uint256)")), true);
        vm.stopPrank();
        vm.expectRevert(SessionKeyModule.NotOwner.selector);
        vm.prank(stranger);
        module.setApprovedCall(address(token), IERC20.transfer.selector, true);
    }

    // ── Signatures ──
    function test_RevertInvalidSignature() public {
        address key = _registerRealKey(100, 10);
        vm.expectRevert(SessionKeyModule.InvalidSignature.selector);
        vm.prank(msca);
        module.executeFromSessionKeySigned(key, address(token), 0, _transfer(1), hex"00");
    }

    /// One key cannot spend the budget of another.
    function test_RevertWrongSigner() public {
        address key = _registerRealKey(100, 10);
        bytes memory signature = _signCall(OTHER_PK, key, address(token), 0, _transfer(1));
        vm.expectRevert(SessionKeyModule.InvalidSignature.selector);
        vm.prank(msca);
        module.executeFromSessionKeySigned(key, address(token), 0, _transfer(1), signature);
    }

    function test_RevertReplay() public {
        address key = _registerRealKey(100, 10);
        bytes memory signature = _signCall(SK_PK, key, address(token), 0, _transfer(1));
        vm.startPrank(msca);
        module.executeFromSessionKeySigned(key, address(token), 0, _transfer(1), signature);
        vm.expectRevert(SessionKeyModule.InvalidSignature.selector);
        module.executeFromSessionKeySigned(key, address(token), 0, _transfer(1), signature);
        vm.stopPrank();
    }

    // ── User operation validation ──
    bytes32 constant OP_HASH = keccak256("user operation");

    function _accountCall(address target, uint256 value, bytes memory inner) internal pure returns (bytes memory) {
        return abi.encodeWithSignature("execute(address,uint256,bytes)", target, value, inner);
    }

    function _moduleCall(address key) internal view returns (bytes memory) {
        return abi.encodeCall(module.executeFromSessionKeySigned, (key, address(token), 0, _transfer(1), hex"00"));
    }

    function _validate(address key, bytes memory callData, uint256 pk) internal view returns (uint256) {
        return module.validateSessionKeyOperation(key, callData, OP_HASH, _sign(pk, OP_HASH));
    }

    function test_ValidateOwnExecutionReturnsTheKeyWindow() public {
        address key = _registerRealKey(100, 10);
        uint256 result = _validate(key, _accountCall(address(module), 0, _moduleCall(key)), SK_PK);
        assertEq(address(uint160(result)), address(0), "no failure flag");
        assertEq(uint48(result >> 160), uint48(block.timestamp + 1 days));
        assertEq(uint48(result >> 208), uint48(block.timestamp));
    }

    function test_ValidateRefusesEveryOtherOperation() public {
        address key = _registerRealKey(100, 10);
        bytes memory own = _moduleCall(key);
        assertEq(_validate(key, _accountCall(address(token), 0, _transfer(1)), SK_PK), 1, "direct token call");
        assertEq(_validate(key, _accountCall(address(module), 1, own), SK_PK), 1, "with native value");
        assertEq(_validate(key, _accountCall(address(module), 0, _moduleCall(stranger)), SK_PK), 1, "another key");
        assertEq(_validate(key, _accountCall(address(module), 0, abi.encodeCall(module.revokeSessionKey, (key))), SK_PK), 1, "another function");
        assertEq(_validate(key, own, SK_PK), 1, "not an account execution");
        assertEq(_validate(key, "", SK_PK), 1, "empty call");
        assertEq(_validate(key, _accountCall(address(module), 0, own), OTHER_PK), 1, "another signer");
        assertEq(_validate(stranger, _accountCall(address(module), 0, _moduleCall(stranger)), SK_PK), 1, "unknown key");
    }
}
