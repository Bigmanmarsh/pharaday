// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./Base.t.sol";

/// A sponsor with no rules: approves everything (what a naive "app pays gas" setup does).
contract OpenSponsor is ISponsor {
    function willPay(PaymentContext calldata) external pure returns (bool) {
        return true;
    }
}

/// Cage Test (LOCAL ONLY, never on-chain: Pharos rules say don't flood the network).
/// 500 bot wallets and 20 real members hit the same pool. Bots go first every round (worst case).
/// Same pool, same traffic, rules off vs on.
contract StormTest is Base {
    uint256 constant MEMBERS = 20;
    uint256 constant BOTS = 500;
    uint256 constant ROUNDS = 5;
    uint64 constant GAS = 100_000;
    uint256 constant FEE = 1 gwei;
    uint256 constant POOL = 1000 * uint256(GAS) * FEE; // pays for 1,000 sponsored txs

    address[] members;

    function setUp() public override {
        super.setUp();
        app.approveSpace(space, uint16(MEMBERS));
        vm.prank(admin);
        app.setSpaceLimits(space, uint32(ROUNDS), 500e6, uint128(ROUNDS * uint256(GAS) * FEE));
        for (uint256 i; i < MEMBERS; ++i) members.push(addMember(0x1000 + i, 0x9000 + i));
    }

    function run(ISponsor sponsor) internal returns (uint256 served, uint256 botsPaid, uint256 poolLeft) {
        poolLeft = POOL;
        for (uint256 r; r < ROUNDS; ++r) {
            for (uint256 b; b < BOTS; ++b) {
                address bot = address(uint160(0xB07000 + b));
                ISponsor.PaymentContext memory c = ctxFor(bot, sendData(bot, 1), GAS, FEE);
                vm.prank(bot);
                bool yes = sponsor.willPay(c);
                if (yes && poolLeft >= GAS * FEE) {
                    poolLeft -= GAS * FEE;
                    botsPaid++;
                }
            }
            for (uint256 m; m < MEMBERS; ++m) {
                ISponsor.PaymentContext memory c = ctxFor(members[m], sendData(admin, 1), GAS, FEE);
                vm.prank(members[m]);
                bool yes = sponsor.willPay(c);
                if (yes && poolLeft >= GAS * FEE) {
                    poolLeft -= GAS * FEE;
                    served++;
                }
            }
        }
    }

    function test_storm_rules_off_vs_on() public {
        (uint256 offServed, uint256 offBots, uint256 offLeft) = run(new OpenSponsor());
        (uint256 onServed, uint256 onBots, uint256 onLeft) = run(app);
        emit log_named_uint("member sends wanted", MEMBERS * ROUNDS);
        emit log_named_uint("rules OFF: member sends served", offServed);
        emit log_named_uint("rules OFF: bot sends paid by pool", offBots);
        emit log_named_uint("rules OFF: pool left (wei)", offLeft);
        emit log_named_uint("rules ON:  member sends served", onServed);
        emit log_named_uint("rules ON:  bot sends paid by pool", onBots);
        emit log_named_uint("rules ON:  pool left (wei)", onLeft);
        eq(onServed, MEMBERS * ROUNDS, "every member send served with rules on");
        eq(onBots, 0, "no bot paid with rules on");
        require(offServed < MEMBERS * ROUNDS, "rules off: bots starve members");
    }
}
