// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title Pharaday Test Dollar (tUSD)
/// @notice TESTNET ONLY. NO VALUE. Anyone can mint some with `drip()`. It exists so people can
/// rehearse getting paid and spending without real money.
/// The Pharaday app contract is the one `operator`: it moves a member's tUSD when that member
/// calls Pharaday.send, so every gasless action targets one contract.
contract TestDollar {
    string public constant name = "Pharaday Test Dollar (testnet only, no value)";
    string public constant symbol = "tUSD";
    uint8 public constant decimals = 6;
    uint256 public constant DRIP = 10_000e6;

    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    address public immutable deployer;
    address public operator; // set once, to the Pharaday contract

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);
    event OperatorSet(address operator);

    error NotDeployer();
    error OperatorAlreadySet();
    error NotOperator();
    error InsufficientBalance();
    error InsufficientAllowance();
    error ZeroAddress();

    constructor() {
        deployer = msg.sender;
    }

    function setOperator(address op) external {
        if (msg.sender != deployer) revert NotDeployer();
        if (operator != address(0)) revert OperatorAlreadySet();
        if (op == address(0)) revert ZeroAddress();
        operator = op;
        emit OperatorSet(op);
    }

    /// @notice Free test dollars for whoever asks. No value, testnet only.
    function drip() external {
        _mint(msg.sender, DRIP);
    }

    function transfer(address to, uint256 value) external returns (bool) {
        _move(msg.sender, to, value);
        return true;
    }

    function approve(address spender, uint256 value) external returns (bool) {
        allowance[msg.sender][spender] = value;
        emit Approval(msg.sender, spender, value);
        return true;
    }

    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        uint256 a = allowance[from][msg.sender];
        if (a != type(uint256).max) {
            if (a < value) revert InsufficientAllowance();
            allowance[from][msg.sender] = a - value;
        }
        _move(from, to, value);
        return true;
    }

    /// @notice Only Pharaday. It calls this with `from` = the member who called Pharaday itself.
    function operatorTransfer(address from, address to, uint256 value) external {
        if (msg.sender != operator) revert NotOperator();
        _move(from, to, value);
    }

    function _move(address from, address to, uint256 value) internal {
        if (to == address(0)) revert ZeroAddress();
        uint256 b = balanceOf[from];
        if (b < value) revert InsufficientBalance();
        unchecked {
            balanceOf[from] = b - value;
        }
        balanceOf[to] += value;
        emit Transfer(from, to, value);
    }

    function _mint(address to, uint256 value) internal {
        totalSupply += value;
        balanceOf[to] += value;
        emit Transfer(address(0), to, value);
    }
}
