// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ISponsor, ISponsorRegistry} from "./ISponsor.sol";
import {TestDollar} from "./TestDollar.sol";

/// @title Pharaday: get paid in test dollars and use them with zero gas.
/// @notice One contract, two roles:
///   1. The app. A payer (space admin) invites people, pays them on payday, and each member can
///      `send` test dollars. Members have a monthly "charge": a number of free sends per period.
///   2. The Cage. Its own `willPay`, so this contract can be the 0x53 payer for calls to itself.
///      It refuses before any app gas is spent: strangers, used invites, wrong functions, big gas,
///      high fees, members out of charge or out of gas budget.
/// Works on either sponsorship path:
///   - TargetedSponsor allowlist (Pharos pays for any caller of this contract): the app rules in
///     `join` / `send` are the limits. A refusal there still costs the sponsor a cheap call, so
///     refused sends count against the member's charge and never revert.
///   - Our own vault (this contract locked in SponsorRegistry): `willPay` refuses first, and the
///     sender pays for refusals (that is Pharos's rule), so the pool is not spent on them.
/// Parallel safety: willPay writes only `members[sender]` (one slot per member). It reads config
/// and the member's space but never writes a shared slot, never reads block time or number, and
/// makes no external call except the ecrecover precompile for invites.
contract Pharaday is ISponsor {
    // ------------------------------------------------------------------ types
    enum Reason {
        Ok,
        SponsoringOff,
        WrongChain,
        SenderMismatch,
        NotSingleCall,
        WrongTarget,
        NonZeroValue,
        GasLimitTooHigh,
        FeeTooHigh,
        UnknownFunction,
        BadCalldata,
        NotMember,
        SpaceNotApproved,
        SpacePaused,
        NoSendsLeft,
        AmountTooHigh,
        GasBudgetUsed,
        InviteInvalid,
        AlreadyMember,
        SpaceFull,
        InsufficientBalance
    }

    struct Space {
        address admin;
        uint32 period; // bumped on payday; resets every member's charge
        uint32 sendsPerPeriod;
        uint16 seats; // 0 = not approved by the owner yet
        uint16 memberCount;
        bool paused;
        uint128 maxPerSend; // tUSD (6 decimals)
        uint128 gasBudgetWei; // per member per period, reserved as gasLimit * maxFeePerGas
        uint64 lastPayday; // timestamp (only read in payday, never in willPay)
    }

    struct Member {
        uint64 space;
        uint32 period;
        uint32 sendsUsed;
        uint128 gasReservedWei;
    }

    // ------------------------------------------------------------------ storage
    TestDollar public immutable dollar;
    ISponsorRegistry public immutable registry;

    address public owner;
    bool public sponsoring;
    uint64 public maxGasLimit = 200_000;
    uint256 public maxFeePerGasCap = 10 gwei;
    uint128 public maxGasBudgetPerMember = 0.005 ether;
    uint32 public maxSendsPerPeriod = 100;
    uint64 public minPaydayGap = 1 days;

    uint256 public spaceCount;
    mapping(uint256 => Space) public spaces;
    mapping(address => Member) public members;
    mapping(address => uint256) public inviteSpace; // invite key address => space id

    bytes4 public constant JOIN = bytes4(keccak256("join(bytes)"));
    bytes4 public constant SEND = bytes4(keccak256("send(address,uint256)"));

    // ------------------------------------------------------------------ events
    event Sponsored(address indexed member, uint64 nonce, bytes4 indexed fn, uint256 reservedWei);
    event SpaceCreated(uint256 indexed space, address indexed admin);
    event SpaceApproved(uint256 indexed space, uint16 seats);
    event InviteAdded(uint256 indexed space, address inviteKey);
    event InviteRevoked(uint256 indexed space, address inviteKey);
    event Joined(uint256 indexed space, address indexed member, address inviteKey);
    event Removed(uint256 indexed space, address indexed member);
    event Payday(uint256 indexed space, uint32 period, uint256 people, uint256 total);
    event Sent(address indexed from, address indexed to, uint256 amount, uint32 sendsLeft);
    event SendRefused(address indexed from, address indexed to, uint256 amount, Reason reason);

    // ------------------------------------------------------------------ errors
    error NotOwner();
    error NotAdmin();
    error Refused(Reason reason);
    error TooSoon();
    error BadLimits();
    error LengthMismatch();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyAdmin(uint256 id) {
        if (msg.sender != spaces[id].admin) revert NotAdmin();
        _;
    }

    constructor(TestDollar dollar_, ISponsorRegistry registry_) {
        dollar = dollar_;
        registry = registry_;
        owner = msg.sender;
    }

    // ================================================================== the Cage
    /// @inheritdoc ISponsor
    function willPay(PaymentContext calldata ctx) external override returns (bool) {
        if (ctx.sender != msg.sender) return false; // trust only msg.sender
        (Reason r, Member memory m, uint256 reserve) = _evaluate(ctx);
        if (r != Reason.Ok) return false;
        bytes4 fn = bytes4(ctx.calls[0].data[:4]);
        if (fn == SEND) {
            m.gasReservedWei += uint128(reserve);
            members[msg.sender] = m; // the only write: this member's own slot
        }
        emit Sponsored(msg.sender, ctx.nonce, fn, reserve);
        return true;
    }

    /// @notice Read-only twin of willPay: why would it say no? Uses ctx.sender (no msg.sender check).
    function check(PaymentContext calldata ctx) external view returns (Reason reason, uint256 reserveWei) {
        Member memory m;
        (reason, m, reserveWei) = _evaluate(ctx);
    }

    function _evaluate(PaymentContext calldata ctx)
        internal
        view
        returns (Reason, Member memory m, uint256 reserve)
    {
        if (!sponsoring) return (Reason.SponsoringOff, m, 0);
        if (ctx.chainId != block.chainid) return (Reason.WrongChain, m, 0);
        if (ctx.calls.length != 1) return (Reason.NotSingleCall, m, 0);
        Call calldata c = ctx.calls[0];
        if (c.to != address(this)) return (Reason.WrongTarget, m, 0);
        if (c.value != 0) return (Reason.NonZeroValue, m, 0);
        if (ctx.gasLimit > maxGasLimit) return (Reason.GasLimitTooHigh, m, 0);
        if (ctx.maxFeePerGas > maxFeePerGasCap) return (Reason.FeeTooHigh, m, 0);
        if (c.data.length < 4) return (Reason.UnknownFunction, m, 0);
        bytes4 fn = bytes4(c.data[:4]);
        reserve = uint256(ctx.gasLimit) * ctx.maxFeePerGas;

        if (fn == JOIN) {
            if (c.data.length < 4 + 64) return (Reason.BadCalldata, m, reserve);
            bytes memory sig = abi.decode(c.data[4:], (bytes));
            (Reason jr,) = _joinCheck(ctx.sender, sig);
            return (jr, m, reserve);
        }
        if (fn == SEND) {
            if (c.data.length != 4 + 64) return (Reason.BadCalldata, m, reserve);
            (, uint256 amount) = abi.decode(c.data[4:], (address, uint256));
            m = members[ctx.sender];
            if (m.space == 0) return (Reason.NotMember, m, reserve);
            Space storage s = spaces[m.space];
            if (s.seats == 0) return (Reason.SpaceNotApproved, m, reserve);
            if (s.paused) return (Reason.SpacePaused, m, reserve);
            if (m.period != s.period) {
                m.period = s.period;
                m.sendsUsed = 0;
                m.gasReservedWei = 0;
            }
            if (m.sendsUsed >= s.sendsPerPeriod) return (Reason.NoSendsLeft, m, reserve);
            if (amount > s.maxPerSend) return (Reason.AmountTooHigh, m, reserve);
            if (uint256(m.gasReservedWei) + reserve > s.gasBudgetWei) return (Reason.GasBudgetUsed, m, reserve);
            return (Reason.Ok, m, reserve);
        }
        return (Reason.UnknownFunction, m, reserve);
    }

    // ================================================================== members
    /// @notice The digest an invite key signs (EIP-191 personal_sign of these 32 bytes).
    function joinDigest(address member) public view returns (bytes32) {
        return keccak256(abi.encode("Pharaday join", block.chainid, address(this), member));
    }

    function _joinCheck(address member, bytes memory sig) internal view returns (Reason, address inviteKey) {
        if (members[member].space != 0) return (Reason.AlreadyMember, address(0));
        inviteKey = _recover(joinDigest(member), sig);
        uint256 id = inviteKey == address(0) ? 0 : inviteSpace[inviteKey];
        if (id == 0) return (Reason.InviteInvalid, inviteKey);
        Space storage s = spaces[id];
        if (s.seats == 0) return (Reason.SpaceNotApproved, inviteKey);
        if (s.paused) return (Reason.SpacePaused, inviteKey);
        if (s.memberCount >= s.seats) return (Reason.SpaceFull, inviteKey);
        return (Reason.Ok, inviteKey);
    }

    /// @notice Join with an invite. The link holds a one-time invite key; it signs this member's
    /// address, so a copied transaction can't be replayed for anyone else.
    function join(bytes calldata inviteSig) external {
        (Reason r, address inviteKey) = _joinCheck(msg.sender, inviteSig);
        if (r != Reason.Ok) revert Refused(r);
        uint256 id = inviteSpace[inviteKey];
        delete inviteSpace[inviteKey];
        Space storage s = spaces[id];
        s.memberCount += 1;
        members[msg.sender] = Member({space: uint64(id), period: s.period, sendsUsed: 0, gasReservedWei: 0});
        emit Joined(id, msg.sender, inviteKey);
    }

    /// @notice Send test dollars. Policy refusals don't revert: they use up one send and emit
    /// SendRefused, so a member can't spam failing calls on the sponsor's money.
    function send(address to, uint256 amount) external returns (bool ok) {
        Member storage m = members[msg.sender];
        if (m.space == 0) revert Refused(Reason.NotMember);
        Space storage s = spaces[m.space];
        if (s.seats == 0) revert Refused(Reason.SpaceNotApproved);
        if (s.paused) revert Refused(Reason.SpacePaused);
        if (m.period != s.period) {
            m.period = s.period;
            m.sendsUsed = 0;
            m.gasReservedWei = 0;
        }
        if (m.sendsUsed >= s.sendsPerPeriod) revert Refused(Reason.NoSendsLeft);
        m.sendsUsed += 1;
        Reason r = Reason.Ok;
        if (amount > s.maxPerSend) r = Reason.AmountTooHigh;
        else if (to == address(0)) r = Reason.BadCalldata;
        else if (dollar.balanceOf(msg.sender) < amount) r = Reason.InsufficientBalance;
        if (r != Reason.Ok) {
            emit SendRefused(msg.sender, to, amount, r);
            return false;
        }
        dollar.operatorTransfer(msg.sender, to, amount);
        emit Sent(msg.sender, to, amount, s.sendsPerPeriod - m.sendsUsed);
        return true;
    }

    function leave() external {
        uint256 id = members[msg.sender].space;
        if (id == 0) revert Refused(Reason.NotMember);
        delete members[msg.sender];
        spaces[id].memberCount -= 1;
        emit Removed(id, msg.sender);
    }

    /// @notice Free sends left this period (what the app's charge meter shows).
    function chargeLeft(address member) external view returns (uint32 sendsLeft, uint256 gasLeftWei) {
        Member memory m = members[member];
        if (m.space == 0) return (0, 0);
        Space storage s = spaces[m.space];
        if (m.period != s.period) return (s.sendsPerPeriod, s.gasBudgetWei);
        sendsLeft = m.sendsUsed >= s.sendsPerPeriod ? 0 : s.sendsPerPeriod - m.sendsUsed;
        gasLeftWei = m.gasReservedWei >= s.gasBudgetWei ? 0 : s.gasBudgetWei - m.gasReservedWei;
    }

    // ================================================================== payers (space admins)
    /// @notice Anyone can open a space; it is sponsored only after the owner approves its seats.
    function createSpace(uint32 sendsPerPeriod, uint128 maxPerSend, uint128 gasBudgetWei) external returns (uint256 id) {
        _checkLimits(sendsPerPeriod, gasBudgetWei);
        id = ++spaceCount;
        spaces[id] = Space({
            admin: msg.sender,
            period: 1,
            sendsPerPeriod: sendsPerPeriod,
            seats: 0,
            memberCount: 0,
            paused: false,
            maxPerSend: maxPerSend,
            gasBudgetWei: gasBudgetWei,
            lastPayday: 0
        });
        emit SpaceCreated(id, msg.sender);
    }

    function setSpaceLimits(uint256 id, uint32 sendsPerPeriod, uint128 maxPerSend, uint128 gasBudgetWei)
        external
        onlyAdmin(id)
    {
        _checkLimits(sendsPerPeriod, gasBudgetWei);
        Space storage s = spaces[id];
        s.sendsPerPeriod = sendsPerPeriod;
        s.maxPerSend = maxPerSend;
        s.gasBudgetWei = gasBudgetWei;
    }

    function setSpacePaused(uint256 id, bool paused) external onlyAdmin(id) {
        spaces[id].paused = paused;
    }

    function addInvites(uint256 id, address[] calldata keys) external onlyAdmin(id) {
        for (uint256 i; i < keys.length; ++i) {
            if (keys[i] == address(0) || inviteSpace[keys[i]] != 0) revert Refused(Reason.InviteInvalid);
            inviteSpace[keys[i]] = id;
            emit InviteAdded(id, keys[i]);
        }
    }

    function revokeInvite(uint256 id, address key) external onlyAdmin(id) {
        if (inviteSpace[key] != id) revert Refused(Reason.InviteInvalid);
        delete inviteSpace[key];
        emit InviteRevoked(id, key);
    }

    function removeMember(uint256 id, address member) external onlyAdmin(id) {
        if (members[member].space != id) revert Refused(Reason.NotMember);
        delete members[member];
        spaces[id].memberCount -= 1;
        emit Removed(id, member);
    }

    /// @notice Pay people and recharge everyone's charge. At most once per `minPaydayGap`.
    function payday(uint256 id, address[] calldata to, uint256[] calldata amounts) external onlyAdmin(id) {
        if (to.length != amounts.length) revert LengthMismatch();
        Space storage s = spaces[id];
        if (s.lastPayday != 0 && block.timestamp < uint256(s.lastPayday) + minPaydayGap) revert TooSoon();
        s.lastPayday = uint64(block.timestamp);
        s.period += 1;
        uint256 total;
        for (uint256 i; i < to.length; ++i) {
            if (members[to[i]].space != id) revert Refused(Reason.NotMember);
            dollar.operatorTransfer(msg.sender, to[i], amounts[i]);
            total += amounts[i];
        }
        emit Payday(id, s.period, to.length, total);
    }

    // ================================================================== owner
    function approveSpace(uint256 id, uint16 seats) external onlyOwner {
        spaces[id].seats = seats;
        emit SpaceApproved(id, seats);
    }

    function setSponsoring(bool on) external onlyOwner {
        sponsoring = on;
    }

    function setCaps(uint64 gasLimit_, uint256 feeCap_, uint128 budgetCap_, uint32 sendsCap_, uint64 paydayGap_)
        external
        onlyOwner
    {
        maxGasLimit = gasLimit_;
        maxFeePerGasCap = feeCap_;
        maxGasBudgetPerMember = budgetCap_;
        maxSendsPerPeriod = sendsCap_;
        minPaydayGap = paydayGap_;
    }

    function transferOwnership(address to) external onlyOwner {
        owner = to;
    }

    function setVaultMaxGasPrice(uint256 priceWei) external onlyOwner {
        registry.setMaxGasPrice(priceWei);
    }

    function fundAndLock() external payable onlyOwner {
        registry.lockFor{value: msg.value}(address(this));
    }

    function requestVaultExit() external onlyOwner {
        registry.withdraw(registry.lockedBalanceOf(address(this)));
    }

    function claimVaultExit() external onlyOwner {
        registry.claim();
        (bool ok,) = payable(owner).call{value: address(this).balance}("");
        require(ok);
    }

    receive() external payable {}

    // ================================================================== internal
    function _checkLimits(uint32 sendsPerPeriod, uint128 gasBudgetWei) internal view {
        if (sendsPerPeriod == 0 || sendsPerPeriod > maxSendsPerPeriod || gasBudgetWei > maxGasBudgetPerMember) {
            revert BadLimits();
        }
    }

    function _recover(bytes32 digest, bytes memory sig) internal pure returns (address) {
        if (sig.length != 65) return address(0);
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := mload(add(sig, 32))
            s := mload(add(sig, 64))
            v := byte(0, mload(add(sig, 96)))
        }
        if (v < 27) v += 27;
        if (uint256(s) > 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0) return address(0);
        bytes32 h = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", digest));
        return ecrecover(h, v, r, s);
    }
}
