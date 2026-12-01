// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/**
 * SealpayEscrow holds an ERC-20 payment until the named recipient proves that
 * it could open the sealed note. The note carries a random `salt`; the deposit
 * carries only `keccak256(claimId, salt)`. Only someone who decrypted the
 * envelope (or the payer who made the salt) can supply it, and the contract
 * pays the named recipient, never the caller. The payer can reclaim after
 * expiry. Nothing in the contract learns the amount's plaintext: it is given
 * by the payer in the clear, while the note's confidentiality lives in the
 * QoreSeal envelope off chain.
 */
contract SealpayEscrow {
    using SafeERC20 for IERC20;

    struct Payment {
        address payer;
        address token;
        address recipient;
        uint256 amount;
        uint256 expiry;
        bytes32 secretHash;
        bool settled;
    }

    mapping(bytes32 => Payment) public payments;

    event Deposited(bytes32 indexed id, address indexed payer, address indexed recipient, address token, uint256 amount, uint256 expiry);
    event Claimed(bytes32 indexed id, address indexed recipient);
    event Refunded(bytes32 indexed id, address indexed payer);

    error ZeroAddress();
    error ZeroAmount();
    error PastExpiry();
    error AlreadyExists();
    error UnknownPayment();
    error AlreadySettled();
    error NotRecipient();
    error NotExpired();
    error BadSecret();

    /** The public identity of one payment: all its fields except the secret. */
    function claimId(address payer, address token, address recipient, uint256 amount, uint256 nonce) public view returns (bytes32) {
        return keccak256(abi.encode(address(this), payer, token, recipient, amount, nonce));
    }

    /** Hash of the claim id and the salt inside the sealed note. */
    function secretHash(bytes32 id, bytes32 salt) public pure returns (bytes32) {
        return keccak256(abi.encodePacked(id, salt));
    }

    function deposit(address token, address recipient, uint256 amount, uint256 nonce, bytes32 hash, uint256 expiry) external returns (bytes32 id) {
        if (token == address(0) || recipient == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
        if (expiry <= block.timestamp) revert PastExpiry();
        id = claimId(msg.sender, token, recipient, amount, nonce);
        if (payments[id].payer != address(0)) revert AlreadyExists();
        payments[id] = Payment(msg.sender, token, recipient, amount, expiry, hash, false);
        emit Deposited(id, msg.sender, recipient, token, amount, expiry);
        IERC20(token).safeTransferFrom(msg.sender, address(this), amount);
    }

    /** Only the named recipient can claim, and only with the salt from the note. */
    function claim(bytes32 id, bytes32 salt) external {
        Payment storage p = payments[id];
        if (p.payer == address(0)) revert UnknownPayment();
        if (p.settled) revert AlreadySettled();
        if (msg.sender != p.recipient) revert NotRecipient();
        if (block.timestamp > p.expiry) revert PastExpiry();
        if (secretHash(id, salt) != p.secretHash) revert BadSecret();
        p.settled = true;
        IERC20(p.token).safeTransfer(p.recipient, p.amount);
        emit Claimed(id, p.recipient);
    }

    /** The payer gets the funds back if the note was never claimed in time. */
    function refund(bytes32 id) external {
        Payment storage p = payments[id];
        if (p.payer == address(0)) revert UnknownPayment();
        if (p.settled) revert AlreadySettled();
        if (block.timestamp <= p.expiry) revert NotExpired();
        p.settled = true;
        IERC20(p.token).safeTransfer(p.payer, p.amount);
        emit Refunded(id, p.payer);
    }
}
