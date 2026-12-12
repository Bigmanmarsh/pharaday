// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Pharaday} from "../src/Pharaday.sol";
import {TestDollar} from "../src/TestDollar.sol";
import {ISponsor, ISponsorRegistry} from "../src/ISponsor.sol";

/// Minimal Foundry cheatcodes (no forge-std needed, so a fresh clone builds with nothing to install).
interface Vm {
    function prank(address) external;
    function startPrank(address) external;
    function stopPrank() external;
    function sign(uint256 pk, bytes32 digest) external returns (uint8 v, bytes32 r, bytes32 s);
    function addr(uint256 pk) external returns (address);
    function warp(uint256) external;
    function expectRevert(bytes calldata) external;
    function expectRevert() external;
    function expectRevert(bytes4) external;
    function deal(address, uint256) external;
    function assume(bool) external;
}

contract MockRegistry is ISponsorRegistry {
    mapping(address => uint256) public locked;
    mapping(address => uint256) public cap;
    function lockFor(address payer) external payable { locked[payer] += msg.value; }
    function setMaxGasPrice(uint256 p) external { cap[msg.sender] = p; }
    function withdraw(uint256) external {}
    function claim() external {}
    function lockedBalanceOf(address p) external view returns (uint256) { return locked[p]; }
    function maxGasPriceOf(address p) external view returns (uint256) { return cap[p]; }
    function withdrawalOf(address) external pure returns (uint256, uint256) { return (0, 0); }
}

abstract contract Base {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    event log_named_uint(string key, uint256 val);
    event log_named_string(string key, string val);

    TestDollar dollar;
    Pharaday app;
    MockRegistry registry;
    address admin = address(0xA11CE);
    uint256 space;
    uint64 nonce;

    function setUp() public virtual {
        dollar = new TestDollar();
        registry = new MockRegistry();
        app = new Pharaday(dollar, registry);
        dollar.setOperator(address(app));
        app.setSponsoring(true);
        vm.prank(admin);
        space = app.createSpace(20, 500e6, 0.002 ether);
        app.approveSpace(space, 50);
        vm.prank(admin);
        dollar.drip();
    }

    function eq(uint256 a, uint256 b, string memory what) internal pure {
        require(a == b, what);
    }

    function invite(uint256 keyPk) internal returns (address key) {
        key = vm.addr(keyPk);
        address[] memory keys = new address[](1);
        keys[0] = key;
        vm.prank(admin);
        app.addInvites(space, keys);
    }

    function inviteSig(uint256 keyPk, address member) internal returns (bytes memory) {
        bytes32 h = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", app.joinDigest(member)));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(keyPk, h);
        return abi.encodePacked(r, s, v);
    }

    function addMember(uint256 memberPk, uint256 keyPk) internal returns (address m) {
        m = vm.addr(memberPk);
        invite(keyPk);
        bytes memory sig = inviteSig(keyPk, m);
        vm.prank(m);
        app.join(sig);
    }

    function ctxFor(address sender, bytes memory data, uint64 gasLimit, uint256 fee)
        internal
        returns (ISponsor.PaymentContext memory ctx)
    {
        ISponsor.Call[] memory calls = new ISponsor.Call[](1);
        calls[0] = ISponsor.Call({to: address(app), value: 0, data: data});
        ctx = ISponsor.PaymentContext({
            chainId: block.chainid,
            sender: sender,
            nonce: nonce++,
            gasLimit: gasLimit,
            maxFeePerGas: fee,
            effectivePriorityFeePerGas: 0,
            calls: calls,
            payerData: ""
        });
    }

    function sendData(address to, uint256 amount) internal pure returns (bytes memory) {
        return abi.encodeWithSignature("send(address,uint256)", to, amount);
    }

    function reason(ISponsor.PaymentContext memory ctx) internal view returns (Pharaday.Reason r) {
        (r,) = app.check(ctx);
    }

    function asks(address sender, ISponsor.PaymentContext memory ctx) internal returns (bool) {
        vm.prank(sender);
        return app.willPay(ctx);
    }
}
