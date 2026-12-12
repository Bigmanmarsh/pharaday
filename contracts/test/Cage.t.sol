// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./Base.t.sol";

/// Every Cage rule: one approval path and one refusal per rule, each with its reason.
contract CageTest is Base {
    address bob;
    address eve = address(0xE7E);

    function setUp() public override {
        super.setUp();
        bob = addMember(0xB0B, 0x1111);
    }

    function test_selector_is_protocol_fixed() public pure {
        require(Pharaday.willPay.selector == 0x1e0cf379, "selector");
    }

    function test_member_send_approved_and_reserves_own_slot() public {
        ISponsor.PaymentContext memory c = ctxFor(bob, sendData(eve, 1e6), 100_000, 1 gwei);
        require(reason(c) == Pharaday.Reason.Ok, "reason");
        require(asks(bob, c), "approve");
        (, , , uint128 reserved) = app.members(bob);
        eq(reserved, 100_000 * 1 gwei, "reserve written to member slot");
    }

    function test_spoofed_sender_declined() public {
        ISponsor.PaymentContext memory c = ctxFor(bob, sendData(eve, 1e6), 100_000, 1 gwei);
        require(!asks(eve, c), "eve describing bob must be declined");
    }

    function test_stranger_declined() public {
        ISponsor.PaymentContext memory c = ctxFor(eve, sendData(bob, 1e6), 100_000, 1 gwei);
        require(reason(c) == Pharaday.Reason.NotMember, "reason");
        require(!asks(eve, c), "stranger");
    }

    function test_wrong_target_value_multicall_declined() public {
        ISponsor.PaymentContext memory c = ctxFor(bob, sendData(eve, 1e6), 100_000, 1 gwei);
        c.calls[0].to = address(dollar);
        require(reason(c) == Pharaday.Reason.WrongTarget, "target");
        c = ctxFor(bob, sendData(eve, 1e6), 100_000, 1 gwei);
        c.calls[0].value = 1;
        require(reason(c) == Pharaday.Reason.NonZeroValue, "value");
        ISponsor.Call[] memory two = new ISponsor.Call[](2);
        two[0] = c.calls[0];
        two[1] = c.calls[0];
        c.calls = two;
        require(reason(c) == Pharaday.Reason.NotSingleCall, "multi");
    }

    function test_gas_and_fee_caps() public {
        require(reason(ctxFor(bob, sendData(eve, 1e6), 200_001, 1 gwei)) == Pharaday.Reason.GasLimitTooHigh, "gas");
        require(reason(ctxFor(bob, sendData(eve, 1e6), 100_000, 10 gwei + 1)) == Pharaday.Reason.FeeTooHigh, "fee");
    }

    function test_unknown_function_and_bad_calldata() public {
        require(reason(ctxFor(bob, abi.encodeWithSignature("leave()"), 100_000, 1 gwei)) == Pharaday.Reason.UnknownFunction, "fn");
        require(reason(ctxFor(bob, hex"01", 100_000, 1 gwei)) == Pharaday.Reason.UnknownFunction, "short");
        require(reason(ctxFor(bob, abi.encodePacked(app.SEND(), uint256(1)), 100_000, 1 gwei)) == Pharaday.Reason.BadCalldata, "len");
    }

    function test_amount_cap() public {
        require(reason(ctxFor(bob, sendData(eve, 500e6 + 1), 100_000, 1 gwei)) == Pharaday.Reason.AmountTooHigh, "amount");
    }

    function test_gas_budget_runs_out_then_payday_recharges() public {
        // budget 0.002 PROS; each ask reserves 100k * 10 gwei = 0.001 → two fit, the third doesn't
        require(asks(bob, ctxFor(bob, sendData(eve, 1), 100_000, 10 gwei)), "1");
        require(asks(bob, ctxFor(bob, sendData(eve, 1), 100_000, 10 gwei)), "2");
        ISponsor.PaymentContext memory c = ctxFor(bob, sendData(eve, 1), 100_000, 10 gwei);
        require(reason(c) == Pharaday.Reason.GasBudgetUsed, "budget");
        require(!asks(bob, c), "3 declined");
        vm.prank(admin);
        app.payday(space, new address[](0), new uint256[](0));
        require(asks(bob, ctxFor(bob, sendData(eve, 1), 100_000, 10 gwei)), "recharged");
    }

    function test_sends_charge_runs_out() public {
        vm.prank(admin);
        app.setSpaceLimits(space, 2, 500e6, 0.002 ether);
        vm.prank(admin);
        dollar.transfer(bob, 100e6);
        vm.startPrank(bob);
        require(app.send(eve, 1e6), "s1");
        require(app.send(eve, 1e6), "s2");
        vm.stopPrank();
        require(reason(ctxFor(bob, sendData(eve, 1), 50_000, 1 gwei)) == Pharaday.Reason.NoSendsLeft, "willPay sees it");
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(Pharaday.Refused.selector, Pharaday.Reason.NoSendsLeft));
        app.send(eve, 1e6);
    }

    function test_paused_space_and_sponsoring_off() public {
        vm.prank(admin);
        app.setSpacePaused(space, true);
        require(reason(ctxFor(bob, sendData(eve, 1), 50_000, 1 gwei)) == Pharaday.Reason.SpacePaused, "paused");
        app.setSponsoring(false);
        require(reason(ctxFor(bob, sendData(eve, 1), 50_000, 1 gwei)) == Pharaday.Reason.SponsoringOff, "off");
    }

    function test_unapproved_space_not_sponsored() public {
        vm.prank(eve);
        uint256 s2 = app.createSpace(20, 1e6, 0.001 ether);
        address[] memory keys = new address[](1);
        keys[0] = vm.addr(0x2222);
        vm.prank(eve);
        app.addInvites(s2, keys);
        address sock = vm.addr(0x50C);
        ISponsor.PaymentContext memory c = ctxFor(sock, abi.encodeWithSignature("join(bytes)", inviteSig(0x2222, sock)), 150_000, 1 gwei);
        require(reason(c) == Pharaday.Reason.SpaceNotApproved, "eve can't fund her own sock puppets from our pool");
    }

    function test_wrong_chain() public {
        ISponsor.PaymentContext memory c = ctxFor(bob, sendData(eve, 1), 50_000, 1 gwei);
        c.chainId = 1;
        require(reason(c) == Pharaday.Reason.WrongChain, "chain");
    }

    function test_declined_ask_writes_nothing() public {
        ISponsor.PaymentContext memory c = ctxFor(bob, sendData(eve, 1), 100_000, 11 gwei);
        require(!asks(bob, c), "declined");
        (, , , uint128 reserved) = app.members(bob);
        eq(reserved, 0, "no write on decline");
    }
}
