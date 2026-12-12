// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./Base.t.sol";

contract AppTest is Base {
    address bob;
    address carol = address(0xCA201);

    function setUp() public override {
        super.setUp();
        bob = addMember(0xB0B, 0x1111);
    }

    function test_payday_pays_and_send_moves_dollars() public {
        address[] memory to = new address[](1);
        to[0] = bob;
        uint256[] memory amt = new uint256[](1);
        amt[0] = 300e6;
        vm.prank(admin);
        app.payday(space, to, amt);
        eq(dollar.balanceOf(bob), 300e6, "paid");
        vm.prank(bob);
        require(app.send(carol, 120e6), "send");
        eq(dollar.balanceOf(carol), 120e6, "carol");
        (uint32 left,) = app.chargeLeft(bob);
        eq(left, 19, "charge meter");
    }

    function test_payday_only_admin_only_members_and_not_too_often() public {
        address[] memory to = new address[](1);
        to[0] = carol;
        uint256[] memory amt = new uint256[](1);
        vm.prank(bob);
        vm.expectRevert(Pharaday.NotAdmin.selector);
        app.payday(space, to, amt);
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(Pharaday.Refused.selector, Pharaday.Reason.NotMember));
        app.payday(space, to, amt);
        vm.prank(admin);
        app.payday(space, new address[](0), new uint256[](0));
        vm.prank(admin);
        vm.expectRevert(Pharaday.TooSoon.selector);
        app.payday(space, new address[](0), new uint256[](0));
        vm.warp(block.timestamp + 1 days);
        vm.prank(admin);
        app.payday(space, new address[](0), new uint256[](0));
    }

    function test_refused_send_does_not_revert_but_costs_a_send() public {
        vm.prank(bob);
        require(!app.send(carol, 5e6), "no balance -> false, not revert");
        (uint32 left,) = app.chargeLeft(bob);
        eq(left, 19, "a refusal still uses one send (protects the allowlist path)");
        vm.prank(bob);
        require(!app.send(carol, 501e6), "over cap");
    }

    function test_only_pharaday_moves_member_dollars() public {
        vm.expectRevert(TestDollar.NotOperator.selector);
        dollar.operatorTransfer(admin, carol, 1);
        vm.expectRevert(TestDollar.OperatorAlreadySet.selector);
        dollar.setOperator(address(this));
    }

    function test_space_limits_capped_by_owner() public {
        vm.prank(carol);
        vm.expectRevert(Pharaday.BadLimits.selector);
        app.createSpace(101, 1e6, 0.001 ether);
        vm.prank(carol);
        vm.expectRevert(Pharaday.BadLimits.selector);
        app.createSpace(10, 1e6, 0.006 ether);
    }

    function test_owner_only_controls() public {
        vm.prank(bob);
        vm.expectRevert(Pharaday.NotOwner.selector);
        app.approveSpace(space, 1000);
        vm.prank(bob);
        vm.expectRevert(Pharaday.NotOwner.selector);
        app.setSponsoring(false);
    }

    function test_vault_lock_goes_to_registry() public {
        vm.deal(address(this), 1 ether);
        app.fundAndLock{value: 1 ether}();
        eq(registry.lockedBalanceOf(address(app)), 1 ether, "locked for the app");
    }

    function test_leave() public {
        vm.prank(bob);
        app.leave();
        (uint64 sp,,,) = app.members(bob);
        eq(sp, 0, "left");
    }

    // ---------------- fuzz: willPay never approves outside the rules, and never over budget
    function testFuzz_willPay_never_overspends(uint64 gasLimit, uint256 fee, uint8 tries) public {
        fee = fee % (20 gwei);
        uint256 spent;
        for (uint256 i; i < uint256(tries) % 40; ++i) {
            ISponsor.PaymentContext memory c = ctxFor(bob, sendData(carol, 1), gasLimit, fee);
            bool ok = asks(bob, c);
            if (ok) {
                require(gasLimit <= app.maxGasLimit() && fee <= app.maxFeePerGasCap(), "approved outside caps");
                spent += uint256(gasLimit) * fee;
            }
        }
        require(spent <= 0.002 ether, "member spent more than their gas budget");
    }

    function testFuzz_stranger_never_approved(address who, uint64 gasLimit, uint256 fee, bytes calldata data) public {
        vm.assume(who != bob);
        ISponsor.PaymentContext memory c = ctxFor(who, data, gasLimit, fee % 20 gwei);
        // a stranger may only get a `join` through, and only with a valid invite they can't have
        require(!asks(who, c), "stranger approved");
    }
}
