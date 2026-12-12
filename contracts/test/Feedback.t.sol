// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Base} from "./Base.t.sol";
import {Feedback, IPharadayMembers} from "../src/Feedback.sol";

contract FeedbackTest is Base {
    Feedback fb;
    address alice;
    address stranger = address(0xBAD);

    function setUp() public override {
        super.setUp();
        fb = new Feedback(IPharadayMembers(address(app)));
        alice = addMember(0xA1, 0xB1);
    }

    function test_memberIsStampedWithTheirSpace() public {
        (uint8 role, uint256 s) = fb.roleOf(alice, 0);
        eq(role, 1, "member role");
        eq(s, space, "member space");
        vm.prank(alice);
        fb.leave(5, 3, "cash-out to my bank", 0);
    }

    function test_payerOnlyIfReallyAdmin() public {
        (uint8 role, uint256 s) = fb.roleOf(admin, space);
        eq(role, 2, "payer role");
        eq(s, space, "payer space");
        (role, s) = fb.roleOf(stranger, space); // claims to pay for the space but is not its admin
        eq(role, 0, "stranger can't claim payer");
        eq(s, 0, "no space");
        (role, s) = fb.roleOf(alice, space); // a member claiming payer stays a member
        eq(role, 1, "member stays member");
    }

    function test_visitor() public {
        (uint8 role, uint256 s) = fb.roleOf(stranger, 0);
        eq(role, 0, "visitor");
        eq(s, 0, "no space");
    }

    function test_rejectsBadInput() public {
        vm.expectRevert(Feedback.BadRating.selector);
        fb.leave(0, 0, "x", 0);
        vm.expectRevert(Feedback.BadRating.selector);
        fb.leave(6, 0, "x", 0);
        vm.expectRevert(Feedback.BadKind.selector);
        fb.leave(3, 4, "x", 0);
        vm.expectRevert(Feedback.BadText.selector);
        fb.leave(3, 0, "", 0);
        vm.expectRevert(Feedback.BadText.selector);
        fb.leave(3, 0, string(new bytes(501)), 0);
    }
}
