//! KYAJPY fallback: a CIS-2 token for the testnet demo, used only if the KYAJPY protocol-level
//! token (PLT) is not issued in time.
//!
//! It mirrors the controls the PLT has on chain, as `FakeRail` in kya-core models them:
//! - one token (the unit token id), 2 decimals, minted and burned by the issuer only, to and
//!   from the issuer's own balance;
//! - an allow list and a deny list kept by the issuer: a transfer needs both parties on the allow
//!   list and neither on the deny list;
//! - pause by the issuer: while paused, transfers, mint and burn fail; list updates still work;
//! - a memo: the CIS-2 `data` of a transfer, up to 256 bytes (the PLT memo limit), logged in a
//!   `Memo` event after the `Transfer` event, so a seller can match a payment to its 402 nonce.
//!
//! Checks run in the order FakeRail uses: paused, deny list (sender, then recipient), allow list
//! (sender, then recipient), authorisation, balance.
//!
//! The contract is a testnet fallback. It is not audited and not meant for real value.
#![no_std]

use concordium_cis2::*;
use concordium_std::*;

/// Token ids are read as byte strings so an unknown id is refused with INVALID_TOKEN_ID, as
/// CIS-2 asks. The only token is the empty id, serialized exactly as `TokenIdUnit`.
pub type ContractTokenId = TokenIdVec;

/// The only token in this contract: the empty id.
pub fn the_token() -> ContractTokenId { TokenIdVec(Vec::new()) }
/// Smallest units: 1 KYAJPY = 100.
pub type ContractTokenAmount = TokenAmountU64;

pub const DECIMALS: u8 = 2;
/// The PLT memo limit, kept here so both rails accept the same memos.
pub const MEMO_MAX_BYTES: usize = 256;

pub const LIST_UPDATE_EVENT_TAG: u8 = 0;
pub const PAUSE_EVENT_TAG: u8 = 1;
pub const MEMO_EVENT_TAG: u8 = 2;

const SUPPORTS_STANDARDS: [StandardIdentifier<'static>; 2] =
    [CIS0_STANDARD_IDENTIFIER, CIS2_STANDARD_IDENTIFIER];

#[derive(Serial, DeserialWithState)]
#[concordium(state_parameter = "S")]
pub struct State<S = StateApi> {
    issuer: AccountAddress,
    paused: bool,
    total_supply: ContractTokenAmount,
    metadata_url: MetadataUrl,
    balances: StateMap<Address, ContractTokenAmount, S>,
    /// (owner, operator)
    operators: StateSet<(Address, Address), S>,
    allowed: StateSet<Address, S>,
    denied: StateSet<Address, S>,
}

/// The issuer's two lists.
#[derive(Debug, Serialize, SchemaType, Clone, Copy, PartialEq, Eq)]
pub enum List {
    Allow,
    Deny,
}

#[derive(Debug, Serialize, SchemaType, Clone, Copy, PartialEq, Eq)]
pub enum ListAction {
    Add,
    Remove,
}

#[derive(Debug, Serialize, SchemaType, Clone)]
pub struct UpdateListParams {
    pub list: List,
    pub action: ListAction,
    pub address: Address,
}

#[derive(Debug, Serialize, SchemaType, Clone)]
pub struct InitParams {
    pub metadata_url: MetadataUrl,
}

/// Answer of `viewInfo`, shaped like kya-core's TokenInfo.
#[derive(Debug, Serialize, SchemaType, PartialEq, Eq)]
pub struct InfoView {
    pub issuer: AccountAddress,
    pub decimals: u8,
    pub total_supply: ContractTokenAmount,
    pub paused: bool,
    pub metadata_url: MetadataUrl,
}

/// Answer of `listStatus` for one address.
#[derive(Debug, Serialize, SchemaType, PartialEq, Eq, Clone, Copy)]
pub struct ListStatus {
    pub allowed: bool,
    pub denied: bool,
}

#[derive(Debug, Serialize, SchemaType)]
pub struct ListStatusParams(#[concordium(size_length = 2)] pub Vec<Address>);

#[derive(Debug, Serialize, SchemaType, PartialEq, Eq)]
pub struct ListStatusResponse(#[concordium(size_length = 2)] pub Vec<ListStatus>);

#[derive(Debug, Serialize, SchemaType, PartialEq, Eq)]
pub struct ListUpdateEvent {
    pub list: List,
    pub address: Address,
    pub member: bool,
}

#[derive(Debug, Serialize, SchemaType, PartialEq, Eq)]
pub struct PauseEvent {
    pub paused: bool,
}

#[derive(Debug, Serialize, SchemaType, PartialEq, Eq)]
pub struct MemoEvent {
    pub from: Address,
    pub to: Address,
    pub amount: ContractTokenAmount,
    #[concordium(size_length = 2)]
    pub memo: Vec<u8>,
}

/// The CIS-2 events (tags 251 to 255) and this contract's own (0 to 2).
#[derive(Debug, Serialize, SchemaType, PartialEq, Eq)]
#[concordium(repr(u8))]
pub enum Event {
    #[concordium(tag = 0)]
    ListUpdate(ListUpdateEvent),
    #[concordium(tag = 1)]
    Pause(PauseEvent),
    #[concordium(tag = 2)]
    Memo(MemoEvent),
    #[concordium(tag = 251)]
    TokenMetadata(TokenMetadataEvent<ContractTokenId>),
    #[concordium(tag = 252)]
    UpdateOperator(UpdateOperatorEvent),
    #[concordium(tag = 253)]
    Burn(BurnEvent<ContractTokenId, ContractTokenAmount>),
    #[concordium(tag = 254)]
    Mint(MintEvent<ContractTokenId, ContractTokenAmount>),
    #[concordium(tag = 255)]
    Transfer(TransferEvent<ContractTokenId, ContractTokenAmount>),
}

/// Contract errors. Reject codes: -1 for the first variant, -2 for the next, and so on.
/// The rail maps these codes to the PLT reject reasons.
#[derive(Debug, PartialEq, Eq, Reject, Serialize, SchemaType)]
pub enum CustomContractError {
    /// -1
    #[from(ParseError)]
    ParseParams,
    /// -2
    LogFull,
    /// -3
    LogMalformed,
    /// -4
    InvokeContractError,
    /// -5
    Paused,
    /// -6
    SenderDenied,
    /// -7
    RecipientDenied,
    /// -8
    SenderNotAllowed,
    /// -9
    RecipientNotAllowed,
    /// -10
    MemoTooLong,
    /// -11
    Overflow,
}

pub type ContractError = Cis2Error<CustomContractError>;
pub type ContractResult<A> = Result<A, ContractError>;

impl From<LogError> for CustomContractError {
    fn from(le: LogError) -> Self {
        match le {
            LogError::Full => Self::LogFull,
            LogError::Malformed => Self::LogMalformed,
        }
    }
}

impl<T> From<CallContractError<T>> for CustomContractError {
    fn from(_: CallContractError<T>) -> Self { Self::InvokeContractError }
}

impl From<CustomContractError> for ContractError {
    fn from(c: CustomContractError) -> Self { Cis2Error::Custom(c) }
}

fn custom(e: CustomContractError) -> ContractError { Cis2Error::Custom(e) }

impl State {
    fn balance(&self, address: &Address) -> ContractTokenAmount {
        self.balances.get(address).map(|a| *a).unwrap_or_else(|| 0u64.into())
    }

    fn is_operator(&self, owner: &Address, operator: &Address) -> bool {
        self.operators.contains(&(*owner, *operator))
    }

    /// The token rules for a transfer, in FakeRail's order. Authorisation and balance come after.
    fn transfer_rejection(&self, from: &Address, to: &Address) -> Option<CustomContractError> {
        if self.paused {
            return Some(CustomContractError::Paused);
        }
        if self.denied.contains(from) {
            return Some(CustomContractError::SenderDenied);
        }
        if self.denied.contains(to) {
            return Some(CustomContractError::RecipientDenied);
        }
        if !self.allowed.contains(from) {
            return Some(CustomContractError::SenderNotAllowed);
        }
        if !self.allowed.contains(to) {
            return Some(CustomContractError::RecipientNotAllowed);
        }
        None
    }

    fn credit(&mut self, address: Address, amount: ContractTokenAmount) -> ContractResult<()> {
        let current = self.balance(&address);
        let next = current.0.checked_add(amount.0).ok_or(custom(CustomContractError::Overflow))?;
        let _ = self.balances.insert(address, next.into());
        Ok(())
    }

    fn debit(&mut self, address: Address, amount: ContractTokenAmount) -> ContractResult<()> {
        let current = self.balance(&address);
        ensure!(current >= amount, Cis2Error::InsufficientFunds);
        let _ = self.balances.insert(address, (current.0 - amount.0).into());
        Ok(())
    }
}

fn only_issuer(ctx: &ReceiveContext, state: &State) -> ContractResult<()> {
    ensure!(ctx.sender() == Address::Account(state.issuer), Cis2Error::Unauthorized);
    Ok(())
}

/// The account that sends the init transaction becomes the issuer.
#[init(contract = "kyajpy_cis2", parameter = "InitParams", event = "Event", enable_logger)]
fn contract_init(
    ctx: &InitContext,
    state_builder: &mut StateBuilder,
    logger: &mut Logger,
) -> InitResult<State> {
    let params: InitParams = ctx.parameter_cursor().get()?;
    let state = State {
        issuer: ctx.init_origin(),
        paused: false,
        total_supply: 0u64.into(),
        metadata_url: params.metadata_url.clone(),
        balances: state_builder.new_map(),
        operators: state_builder.new_set(),
        allowed: state_builder.new_set(),
        denied: state_builder.new_set(),
    };
    logger.log(&Event::TokenMetadata(TokenMetadataEvent {
        token_id: the_token(),
        metadata_url: params.metadata_url,
    }))?;
    Ok(state)
}

type TransferParameter = TransferParams<ContractTokenId, ContractTokenAmount>;

/// CIS-2 transfer, with the token's list and pause rules.
#[receive(
    contract = "kyajpy_cis2",
    name = "transfer",
    parameter = "TransferParameter",
    error = "ContractError",
    enable_logger,
    mutable
)]
fn contract_transfer(
    ctx: &ReceiveContext,
    host: &mut Host<State>,
    logger: &mut Logger,
) -> ContractResult<()> {
    let TransferParams(transfers): TransferParameter = ctx.parameter_cursor().get()?;
    let sender = ctx.sender();
    for Transfer {
        token_id,
        amount,
        from,
        to,
        data,
    } in transfers
    {
        ensure_eq!(token_id, the_token(), Cis2Error::InvalidTokenId);
        ensure!(data.as_ref().len() <= MEMO_MAX_BYTES, custom(CustomContractError::MemoTooLong));
        let to_address = to.address();
        {
            let state = host.state();
            if let Some(reason) = state.transfer_rejection(&from, &to_address) {
                return Err(custom(reason));
            }
            ensure!(from == sender || state.is_operator(&from, &sender), Cis2Error::Unauthorized);
        }
        let state = host.state_mut();
        state.debit(from, amount)?;
        state.credit(to_address, amount)?;

        logger.log(&Event::Transfer(TransferEvent {
            token_id: token_id.clone(),
            amount,
            from,
            to: to_address,
        }))?;
        if !data.as_ref().is_empty() {
            logger.log(&Event::Memo(MemoEvent {
                from,
                to: to_address,
                amount,
                memo: data.as_ref().to_vec(),
            }))?;
        }

        if let Receiver::Contract(address, function) = to {
            let parameter = OnReceivingCis2Params {
                token_id,
                amount,
                from,
                data,
            };
            host.invoke_contract(
                &address,
                &parameter,
                function.as_entrypoint_name(),
                Amount::zero(),
            )
            .map_err(|e| custom(e.into()))?;
        }
    }
    Ok(())
}

/// Mint to the issuer's own balance. Issuer only; fails while paused.
#[receive(
    contract = "kyajpy_cis2",
    name = "mint",
    parameter = "ContractTokenAmount",
    error = "ContractError",
    enable_logger,
    mutable
)]
fn contract_mint(
    ctx: &ReceiveContext,
    host: &mut Host<State>,
    logger: &mut Logger,
) -> ContractResult<()> {
    let amount: ContractTokenAmount = ctx.parameter_cursor().get()?;
    let state = host.state_mut();
    only_issuer(ctx, state)?;
    ensure!(!state.paused, custom(CustomContractError::Paused));
    let issuer = Address::Account(state.issuer);
    state.total_supply = state
        .total_supply
        .0
        .checked_add(amount.0)
        .ok_or(custom(CustomContractError::Overflow))?
        .into();
    state.credit(issuer, amount)?;
    logger.log(&Event::Mint(MintEvent {
        token_id: the_token(),
        amount,
        owner: issuer,
    }))?;
    Ok(())
}

/// Burn from the issuer's own balance. Issuer only; fails while paused.
#[receive(
    contract = "kyajpy_cis2",
    name = "burn",
    parameter = "ContractTokenAmount",
    error = "ContractError",
    enable_logger,
    mutable
)]
fn contract_burn(
    ctx: &ReceiveContext,
    host: &mut Host<State>,
    logger: &mut Logger,
) -> ContractResult<()> {
    let amount: ContractTokenAmount = ctx.parameter_cursor().get()?;
    let state = host.state_mut();
    only_issuer(ctx, state)?;
    ensure!(!state.paused, custom(CustomContractError::Paused));
    let issuer = Address::Account(state.issuer);
    state.debit(issuer, amount)?;
    state.total_supply = (state.total_supply.0 - amount.0).into();
    logger.log(&Event::Burn(BurnEvent {
        token_id: the_token(),
        amount,
        owner: issuer,
    }))?;
    Ok(())
}

/// Add an address to, or remove it from, the allow list or the deny list. Issuer only; works
/// while paused.
#[receive(
    contract = "kyajpy_cis2",
    name = "updateList",
    parameter = "UpdateListParams",
    error = "ContractError",
    enable_logger,
    mutable
)]
fn contract_update_list(
    ctx: &ReceiveContext,
    host: &mut Host<State>,
    logger: &mut Logger,
) -> ContractResult<()> {
    let params: UpdateListParams = ctx.parameter_cursor().get()?;
    let state = host.state_mut();
    only_issuer(ctx, state)?;
    let set = match params.list {
        List::Allow => &mut state.allowed,
        List::Deny => &mut state.denied,
    };
    let member = match params.action {
        ListAction::Add => {
            set.insert(params.address);
            true
        }
        ListAction::Remove => {
            set.remove(&params.address);
            false
        }
    };
    logger.log(&Event::ListUpdate(ListUpdateEvent {
        list: params.list,
        address: params.address,
        member,
    }))?;
    Ok(())
}

/// Pause (`true`) or unpause (`false`). Issuer only.
#[receive(
    contract = "kyajpy_cis2",
    name = "setPaused",
    parameter = "bool",
    error = "ContractError",
    enable_logger,
    mutable
)]
fn contract_set_paused(
    ctx: &ReceiveContext,
    host: &mut Host<State>,
    logger: &mut Logger,
) -> ContractResult<()> {
    let paused: bool = ctx.parameter_cursor().get()?;
    let state = host.state_mut();
    only_issuer(ctx, state)?;
    state.paused = paused;
    logger.log(&Event::Pause(PauseEvent { paused }))?;
    Ok(())
}

/// CIS-2 updateOperator.
#[receive(
    contract = "kyajpy_cis2",
    name = "updateOperator",
    parameter = "UpdateOperatorParams",
    error = "ContractError",
    enable_logger,
    mutable
)]
fn contract_update_operator(
    ctx: &ReceiveContext,
    host: &mut Host<State>,
    logger: &mut Logger,
) -> ContractResult<()> {
    let UpdateOperatorParams(updates) = ctx.parameter_cursor().get()?;
    let owner = ctx.sender();
    let state = host.state_mut();
    for UpdateOperator { update, operator } in updates {
        match update {
            OperatorUpdate::Add => {
                state.operators.insert((owner, operator));
            }
            OperatorUpdate::Remove => {
                state.operators.remove(&(owner, operator));
            }
        }
        logger.log(&Event::UpdateOperator(UpdateOperatorEvent {
            owner,
            operator,
            update,
        }))?;
    }
    Ok(())
}

type BalanceOfParameter = BalanceOfQueryParams<ContractTokenId>;
type BalanceOfResponse = BalanceOfQueryResponse<ContractTokenAmount>;

/// CIS-2 balanceOf.
#[receive(
    contract = "kyajpy_cis2",
    name = "balanceOf",
    parameter = "BalanceOfParameter",
    return_value = "BalanceOfResponse",
    error = "ContractError"
)]
fn contract_balance_of(
    ctx: &ReceiveContext,
    host: &Host<State>,
) -> ContractResult<BalanceOfResponse> {
    let params: BalanceOfParameter = ctx.parameter_cursor().get()?;
    let mut response = Vec::with_capacity(params.queries.len());
    for query in params.queries {
        ensure_eq!(query.token_id, the_token(), Cis2Error::InvalidTokenId);
        response.push(host.state().balance(&query.address));
    }
    Ok(BalanceOfQueryResponse(response))
}

/// CIS-2 operatorOf.
#[receive(
    contract = "kyajpy_cis2",
    name = "operatorOf",
    parameter = "OperatorOfQueryParams",
    return_value = "OperatorOfQueryResponse",
    error = "ContractError"
)]
fn contract_operator_of(
    ctx: &ReceiveContext,
    host: &Host<State>,
) -> ContractResult<OperatorOfQueryResponse> {
    let params: OperatorOfQueryParams = ctx.parameter_cursor().get()?;
    let response = params
        .queries
        .iter()
        .map(|q| host.state().is_operator(&q.owner, &q.address))
        .collect();
    Ok(OperatorOfQueryResponse(response))
}

type TokenMetadataParameter = TokenMetadataQueryParams<ContractTokenId>;

/// CIS-2 tokenMetadata.
#[receive(
    contract = "kyajpy_cis2",
    name = "tokenMetadata",
    parameter = "TokenMetadataParameter",
    return_value = "TokenMetadataQueryResponse",
    error = "ContractError"
)]
fn contract_token_metadata(
    ctx: &ReceiveContext,
    host: &Host<State>,
) -> ContractResult<TokenMetadataQueryResponse> {
    let params: TokenMetadataParameter = ctx.parameter_cursor().get()?;
    let mut response = Vec::with_capacity(params.queries.len());
    for token_id in params.queries {
        ensure_eq!(token_id, the_token(), Cis2Error::InvalidTokenId);
        response.push(host.state().metadata_url.clone());
    }
    Ok(TokenMetadataQueryResponse(response))
}

/// CIS-0 supports.
#[receive(
    contract = "kyajpy_cis2",
    name = "supports",
    parameter = "SupportsQueryParams",
    return_value = "SupportsQueryResponse",
    error = "ContractError"
)]
fn contract_supports(
    ctx: &ReceiveContext,
    _host: &Host<State>,
) -> ContractResult<SupportsQueryResponse> {
    let params: SupportsQueryParams = ctx.parameter_cursor().get()?;
    let results: Vec<SupportResult> = params
        .queries
        .into_iter()
        .map(|std_id| {
            if SUPPORTS_STANDARDS.contains(&std_id.as_standard_identifier()) {
                SupportResult::Support
            } else {
                SupportResult::NoSupport
            }
        })
        .collect();
    Ok(SupportsQueryResponse::from(results))
}

/// Issuer, decimals, supply, pause state and metadata.
#[receive(
    contract = "kyajpy_cis2",
    name = "viewInfo",
    return_value = "InfoView",
    error = "ContractError"
)]
fn contract_view_info(_ctx: &ReceiveContext, host: &Host<State>) -> ContractResult<InfoView> {
    let state = host.state();
    Ok(InfoView {
        issuer: state.issuer,
        decimals: DECIMALS,
        total_supply: state.total_supply,
        paused: state.paused,
        metadata_url: state.metadata_url.clone(),
    })
}

/// Allow-list and deny-list membership for each address.
#[receive(
    contract = "kyajpy_cis2",
    name = "listStatus",
    parameter = "ListStatusParams",
    return_value = "ListStatusResponse",
    error = "ContractError"
)]
fn contract_list_status(
    ctx: &ReceiveContext,
    host: &Host<State>,
) -> ContractResult<ListStatusResponse> {
    let ListStatusParams(addresses) = ctx.parameter_cursor().get()?;
    let state = host.state();
    Ok(ListStatusResponse(
        addresses
            .iter()
            .map(|a| ListStatus {
                allowed: state.allowed.contains(a),
                denied: state.denied.contains(a),
            })
            .collect(),
    ))
}
