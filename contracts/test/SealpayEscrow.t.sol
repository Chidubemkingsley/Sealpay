// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {SealpayEscrow} from "../src/SealpayEscrow.sol";

contract Token is ERC20 {
    constructor() ERC20("Test fUSD", "fUSD") {
        _mint(msg.sender, 1_000_000e6);
    }
}

contract SealpayEscrowTest is Test {
    SealpayEscrow escrow;
    Token token;
    address payer = address(0xA11CE);
    address recipient = address(0xB0B);
    address stranger = address(0xC0DE);
    bytes32 salt = keccak256("a secret from the opened envelope");
    uint256 amount = 100e6;
    uint256 nonce = 7;

    function setUp() public {
        escrow = new SealpayEscrow();
        token = new Token();
        token.transfer(payer, 1_000e6);
        vm.startPrank(payer);
        token.approve(address(escrow), type(uint256).max);
        vm.stopPrank();
    }

    function paymentId() internal view returns (bytes32) {
        return escrow.claimId(payer, address(token), recipient, amount, nonce);
    }

    function depositPayment(uint256 expiry) internal returns (bytes32 id) {
        id = paymentId();
        bytes32 h = escrow.secretHash(id, salt); // compute before the prank: staticcalls consume pranks too
        vm.startPrank(payer);
        escrow.deposit(address(token), recipient, amount, nonce, h, expiry);
        vm.stopPrank();
    }

    function test_claim_by_recipient() public {
        bytes32 id = depositPayment(block.timestamp + 1000);
        vm.startPrank(recipient);
        escrow.claim(id, salt);
        vm.stopPrank();
        assertEq(token.balanceOf(recipient), amount);
        (, , , , , , bool settled) = escrow.payments(id);
        assertTrue(settled);
    }

    function test_stranger_cannot_claim() public {
        bytes32 id = depositPayment(block.timestamp + 1000);
        vm.startPrank(stranger);
        vm.expectRevert(SealpayEscrow.NotRecipient.selector);
        escrow.claim(id, salt);
        vm.stopPrank();
    }

    function test_wrong_salt_cannot_claim() public {
        bytes32 id = depositPayment(block.timestamp + 1000);
        vm.startPrank(recipient);
        vm.expectRevert(SealpayEscrow.BadSecret.selector);
        escrow.claim(id, bytes32("wrong"));
        vm.stopPrank();
    }

    function test_cannot_claim_twice() public {
        bytes32 id = depositPayment(block.timestamp + 1000);
        vm.startPrank(recipient);
        escrow.claim(id, salt);
        vm.expectRevert(SealpayEscrow.AlreadySettled.selector);
        escrow.claim(id, salt);
        vm.stopPrank();
    }

    function test_claim_after_expiry_refused() public {
        bytes32 id = depositPayment(block.timestamp + 100);
        vm.warp(block.timestamp + 101);
        vm.startPrank(recipient);
        vm.expectRevert(SealpayEscrow.PastExpiry.selector);
        escrow.claim(id, salt);
        vm.stopPrank();
    }

    function test_payer_refunds_after_expiry() public {
        uint256 before = token.balanceOf(payer);
        bytes32 id = depositPayment(block.timestamp + 100);
        vm.warp(block.timestamp + 101);
        vm.startPrank(payer);
        escrow.refund(id);
        vm.stopPrank();
        assertEq(token.balanceOf(payer), before);
    }

    function test_no_refund_before_expiry() public {
        bytes32 id = depositPayment(block.timestamp + 100);
        vm.startPrank(payer);
        vm.expectRevert(SealpayEscrow.NotExpired.selector);
        escrow.refund(id);
        vm.stopPrank();
    }

    function test_duplicate_nonce_refused() public {
        bytes32 id = paymentId();
        bytes32 h = escrow.secretHash(id, salt);
        vm.startPrank(payer);
        escrow.deposit(address(token), recipient, amount, nonce, h, block.timestamp + 100);
        vm.expectRevert(SealpayEscrow.AlreadyExists.selector);
        escrow.deposit(address(token), recipient, amount, nonce, h, block.timestamp + 100);
        vm.stopPrank();
    }

    function test_zero_amount_and_past_expiry_refused() public {
        vm.startPrank(payer);
        vm.expectRevert(SealpayEscrow.ZeroAmount.selector);
        escrow.deposit(address(token), recipient, 0, nonce, bytes32(0), block.timestamp + 100);
        vm.expectRevert(SealpayEscrow.PastExpiry.selector);
        escrow.deposit(address(token), recipient, amount, nonce, bytes32(0), block.timestamp);
        vm.stopPrank();
    }

    function testFuzz_claim_only_with_salt(bytes32 fuzzSalt) public {
        bytes32 id = depositPayment(block.timestamp + 1000);
        vm.startPrank(recipient);
        if (fuzzSalt == salt) {
            escrow.claim(id, fuzzSalt);
            assertEq(token.balanceOf(recipient), amount);
        } else {
            vm.expectRevert(SealpayEscrow.BadSecret.selector);
            escrow.claim(id, fuzzSalt);
        }
        vm.stopPrank();
    }
}
