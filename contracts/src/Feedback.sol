// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IPharadayMembers {
    function members(address) external view returns (uint64 space, uint32 period, uint32 sendsUsed, uint128 gasReservedWei);
    function spaces(uint256) external view returns (
        address admin, uint32 period, uint32 sendsPerPeriod, uint16 seats, uint16 memberCount,
        bool paused, uint128 maxPerSend, uint128 gasBudgetWei, uint64 lastPayday);
}

/// Public feedback for Pharaday, sent gasless like everything else.
/// Stores nothing: one event per note, so it costs little and anyone can read every note.
/// The contract stamps who wrote it (member of space N / payer of space N / visitor) so notes can't fake a role.
contract Feedback {
    IPharadayMembers public immutable pharaday;

    uint8 public constant ROLE_VISITOR = 0;
    uint8 public constant ROLE_MEMBER = 1;
    uint8 public constant ROLE_PAYER = 2;

    // kind: 0 problem, 1 idea, 2 praise, 3 "what I'd need to use it for real"
    event Note(address indexed from, uint256 indexed space, uint8 role, uint8 rating, uint8 kind, string text);

    error BadRating();
    error BadKind();
    error BadText();

    constructor(IPharadayMembers app) {
        pharaday = app;
    }

    /// @param payerOfSpace a space you pay for (0 if none); only counted if you really are its admin.
    function leave(uint8 rating, uint8 kind, string calldata text, uint256 payerOfSpace) external {
        if (rating < 1 || rating > 5) revert BadRating();
        if (kind > 3) revert BadKind();
        uint256 n = bytes(text).length;
        if (n == 0 || n > 500) revert BadText();
        (uint8 role, uint256 space) = roleOf(msg.sender, payerOfSpace);
        emit Note(msg.sender, space, role, rating, kind, text);
    }

    function roleOf(address who, uint256 payerOfSpace) public view returns (uint8 role, uint256 space) {
        if (payerOfSpace != 0) {
            (address admin,,,,,,,,) = pharaday.spaces(payerOfSpace);
            if (admin == who) return (ROLE_PAYER, payerOfSpace);
        }
        (uint64 s,,,) = pharaday.members(who);
        if (s != 0) return (ROLE_MEMBER, s);
        return (ROLE_VISITOR, 0);
    }
}
