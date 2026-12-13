// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./Base.t.sol";

/// Edge cases and fuzz properties a judge might try: spoofing, replay, other chains, empty balances.
contract EdgeTest is Base {
    address bob;
    address carol = address(0xCA201);

    function setUp() public override {
        super.setUp();
        bob = addMember(0xB0B, 0x1111);
    }

    function pay(address to, uint256 amount) internal {
        address[] memory a = new address[](1);
        a[0] = to;
        uint256[] memory v = new uint256[](1);
        v[0] = amount;
        vm.prank(admin);
        app.payday(space, a, v);
    }

    function reserved(address m) internal view returns (uint128 r) {
        (, , , r) = app.members(m);
    }

    // ---- send refusals: no revert, no money moves
    function test_send_more_than_balance_moves_nothing() public {
        pay(bob, 10e6);
        vm.prank(bob);
        require(!app.send(carol, 10e6 + 1), "over balance must be refused");
        eq(dollar.balanceOf(bob), 10e6, "bob keeps his money");
        eq(dollar.balanceOf(carol), 0, "carol gets nothing");
    }

    function test_send_to_zero_address_refused() public {
        pay(bob, 10e6);
        vm.prank(bob);
        require(!app.send(address(0), 1e6), "burn by mistake must be refused");
        eq(dollar.balanceOf(bob), 10e6, "nothing burned");
    }

    function test_send_exact_balance_and_exact_cap_allowed() public {
        pay(bob, 500e6);
        vm.prank(bob);
        require(app.send(carol, 500e6), "exactly the cap and exactly the balance");
        eq(dollar.balanceOf(carol), 500e6, "moved");
    }

    function test_stranger_send_reverts_not_member() public {
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(Pharaday.Refused.selector, Pharaday.Reason.NotMember));
        app.send(bob, 1);
    }

    function test_payday_recharges_sends() public {
        pay(bob, 100e6);
        for (uint256 i; i < 20; ++i) {
            vm.prank(bob);
            app.send(carol, 1);
        }
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(Pharaday.Refused.selector, Pharaday.Reason.NoSendsLeft));
        app.send(carol, 1);
        vm.warp(block.timestamp + 1 days);
        pay(bob, 1e6);
        vm.prank(bob);
        require(app.send(carol, 1), "new period, sends are back");
    }

    // ---- willPay: only msg.sender counts, nothing is written on a no
    function test_willPay_for_join_writes_no_member_slot() public {
        ISponsor.PaymentContext memory c = ctxFor(carol, abi.encodeWithSignature("join(bytes)", hex""), 100_000, 1 gwei);
        asks(carol, c);
        (uint64 sp, , , ) = app.members(carol);
        eq(sp, 0, "asking never makes you a member");
    }

    function test_same_context_twice_reserves_twice() public {
        // replaying a context can't get gas for free: each approval reserves again
        ISponsor.PaymentContext memory c = ctxFor(bob, sendData(carol, 1), 100_000, 1 gwei);
        require(asks(bob, c) && asks(bob, c), "approve");
        eq(reserved(bob), 2 * 100_000 * 1 gwei, "two approvals, two reserves");
    }

    function testFuzz_spoofed_caller_always_declined_and_writes_nothing(address caller) public {
        vm.assume(caller != bob);
        ISponsor.PaymentContext memory c = ctxFor(bob, sendData(carol, 1), 100_000, 1 gwei);
        uint128 before = reserved(bob);
        require(!asks(caller, c), "someone else describing bob must be declined");
        eq(reserved(bob), before, "bob's budget untouched");
    }

    function testFuzz_other_chain_always_refused(uint256 chainId) public {
        vm.assume(chainId != block.chainid);
        ISponsor.PaymentContext memory c = ctxFor(bob, sendData(carol, 1), 100_000, 1 gwei);
        c.chainId = chainId;
        require(reason(c) == Pharaday.Reason.WrongChain, "reason");
        require(!asks(bob, c), "replay on another chain");
    }

    function testFuzz_any_value_refused(uint256 value) public {
        vm.assume(value != 0);
        ISponsor.PaymentContext memory c = ctxFor(bob, sendData(carol, 1), 100_000, 1 gwei);
        c.calls[0].value = value;
        require(!asks(bob, c), "no PROS may ride along");
    }

    function testFuzz_any_other_target_refused(address target) public {
        vm.assume(target != address(app));
        ISponsor.PaymentContext memory c = ctxFor(bob, sendData(carol, 1), 100_000, 1 gwei);
        c.calls[0].to = target;
        require(!asks(bob, c), "only Pharaday itself is sponsored");
    }

    function testFuzz_approved_reserve_is_exact(uint64 gasLimit, uint256 fee) public {
        gasLimit = uint64(bound(gasLimit, 21_000, app.maxGasLimit()));
        fee = bound(fee, 1, app.maxFeePerGasCap());
        vm.assume(uint256(gasLimit) * fee <= 0.002 ether);
        ISponsor.PaymentContext memory c = ctxFor(bob, sendData(carol, 1), gasLimit, fee);
        (Pharaday.Reason r, uint256 reserveWei) = app.check(c);
        require(r == Pharaday.Reason.Ok, "should be approved");
        eq(reserveWei, uint256(gasLimit) * fee, "reserve = gasLimit x maxFee, never less");
        require(asks(bob, c), "approve");
        eq(reserved(bob), uint256(gasLimit) * fee, "written to bob's own slot");
    }

    function bound(uint256 x, uint256 lo, uint256 hi) internal pure returns (uint256) {
        return lo + (x % (hi - lo + 1));
    }
}
