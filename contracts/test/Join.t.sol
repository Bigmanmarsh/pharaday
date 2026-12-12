// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./Base.t.sol";

contract JoinTest is Base {
    function test_join_with_invite_and_willPay_approves_first() public {
        address m = vm.addr(0xA1);
        invite(0x77);
        bytes memory data = abi.encodeWithSignature("join(bytes)", inviteSig(0x77, m));
        ISponsor.PaymentContext memory c = ctxFor(m, data, 150_000, 1 gwei);
        require(reason(c) == Pharaday.Reason.Ok, "join ok");
        require(asks(m, c), "approve join");
        vm.prank(m);
        (bool ok,) = address(app).call(data);
        require(ok, "join call");
        (uint64 sp,,,) = app.members(m);
        eq(sp, space, "member");
    }

    function test_invite_is_single_use() public {
        address m1 = vm.addr(0xA1);
        address m2 = vm.addr(0xA2);
        invite(0x77);
        bytes memory s1 = inviteSig(0x77, m1);
        vm.prank(m1);
        app.join(s1);
        bytes memory s2 = inviteSig(0x77, m2);
        require(reason(ctxFor(m2, abi.encodeWithSignature("join(bytes)", s2), 150_000, 1 gwei)) == Pharaday.Reason.InviteInvalid, "reused");
        vm.prank(m2);
        vm.expectRevert(abi.encodeWithSelector(Pharaday.Refused.selector, Pharaday.Reason.InviteInvalid));
        app.join(s2);
    }

    function test_copied_join_tx_cannot_be_used_by_someone_else() public {
        address m = vm.addr(0xA1);
        address thief = vm.addr(0xBAD);
        invite(0x77);
        bytes memory sig = inviteSig(0x77, m); // seen in the mempool
        require(reason(ctxFor(thief, abi.encodeWithSignature("join(bytes)", sig), 150_000, 1 gwei)) == Pharaday.Reason.InviteInvalid, "thief");
        vm.prank(thief);
        vm.expectRevert(abi.encodeWithSelector(Pharaday.Refused.selector, Pharaday.Reason.InviteInvalid));
        app.join(sig);
    }

    function test_member_cannot_join_twice() public {
        address m = addMember(0xA1, 0x77);
        invite(0x78);
        require(reason(ctxFor(m, abi.encodeWithSignature("join(bytes)", inviteSig(0x78, m)), 150_000, 1 gwei)) == Pharaday.Reason.AlreadyMember, "twice");
    }

    function test_seats_limit() public {
        app.approveSpace(space, 1);
        addMember(0xA1, 0x77);
        address m2 = vm.addr(0xA2);
        invite(0x78);
        require(reason(ctxFor(m2, abi.encodeWithSignature("join(bytes)", inviteSig(0x78, m2)), 150_000, 1 gwei)) == Pharaday.Reason.SpaceFull, "full");
    }

    function test_garbage_signature() public {
        address m = vm.addr(0xA1);
        invite(0x77);
        require(reason(ctxFor(m, abi.encodeWithSignature("join(bytes)", hex"1234"), 150_000, 1 gwei)) == Pharaday.Reason.InviteInvalid, "garbage");
    }

    function test_revoked_invite_and_removed_member() public {
        address key = invite(0x77);
        vm.prank(admin);
        app.revokeInvite(space, key);
        address m = vm.addr(0xA1);
        require(reason(ctxFor(m, abi.encodeWithSignature("join(bytes)", inviteSig(0x77, m)), 150_000, 1 gwei)) == Pharaday.Reason.InviteInvalid, "revoked");
        address b = addMember(0xB1, 0x79);
        vm.prank(admin);
        app.removeMember(space, b);
        require(reason(ctxFor(b, sendData(m, 1), 50_000, 1 gwei)) == Pharaday.Reason.NotMember, "removed");
    }
}
