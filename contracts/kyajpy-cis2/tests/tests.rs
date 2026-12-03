//! Integration tests on the built module (concordium-out/module.wasm.v1), with the
//! concordium-smart-contract-testing chain. Run: `cargo concordium test --out concordium-out/module.wasm.v1`.
use concordium_cis2::*;
use concordium_smart_contract_testing::*;
use concordium_std::{AccountAddress, Address, Deserial, MetadataUrl, OwnedEntrypointName};
use kyajpy_cis2::*;

const ISSUER: AccountAddress = AccountAddress([1; 32]);
const AGENT: AccountAddress = AccountAddress([2; 32]);
const SELLER: AccountAddress = AccountAddress([3; 32]);
const OTHER: AccountAddress = AccountAddress([4; 32]);
const ACCOUNTS: [AccountAddress; 4] = [ISSUER, AGENT, SELLER, OTHER];

const SIGNER: Signer = Signer::with_one_key();
const ENERGY: Energy = Energy { energy: 100_000 };

// Reject codes. CIS-2 errors first, then the contract's own (-1, -2, ... in declaration order).
const INSUFFICIENT_FUNDS: i32 = -42000002;
const UNAUTHORIZED: i32 = -42000003;
const INVALID_TOKEN_ID: i32 = -42000001;
const PAUSED: i32 = -5;
const SENDER_DENIED: i32 = -6;
const RECIPIENT_DENIED: i32 = -7;
const SENDER_NOT_ALLOWED: i32 = -8;
const RECIPIENT_NOT_ALLOWED: i32 = -9;
const MEMO_TOO_LONG: i32 = -10;

const fn acc(a: AccountAddress) -> Address { Address::Account(a) }

struct Token {
    chain: Chain,
    contract: ContractAddress,
}

type Outcome = Result<ContractInvokeSuccess, ContractInvokeError>;

impl Token {
    fn new() -> Self {
        let mut chain = Chain::new();
        for a in ACCOUNTS {
            chain.create_account(Account::new(a, Amount::from_ccd(10_000)));
        }
        let module = module_load_v1("concordium-out/module.wasm.v1").expect("module exists");
        let deployed = chain.module_deploy_v1(SIGNER, ISSUER, module).expect("deploys");
        let init = chain
            .contract_init(SIGNER, ISSUER, ENERGY, InitContractPayload {
                amount:    Amount::zero(),
                mod_ref:   deployed.module_reference,
                init_name: OwnedContractName::new_unchecked("init_kyajpy_cis2".to_string()),
                param:     OwnedParameter::from_serial(&InitParams {
                    metadata_url: MetadataUrl {
                        url:  "https://example.invalid/kyajpy.json".to_string(),
                        hash: None,
                    },
                })
                .expect("param"),
            })
            .expect("inits");
        Token {
            chain,
            contract: init.contract_address,
        }
    }

    fn payload<P: concordium_std::Serial>(&self, entry: &str, param: &P) -> UpdateContractPayload {
        UpdateContractPayload {
            amount:       Amount::zero(),
            address:      self.contract,
            receive_name: OwnedReceiveName::new_unchecked(format!("kyajpy_cis2.{entry}")),
            message:      OwnedParameter::from_serial(param).expect("param"),
        }
    }

    fn update<P: concordium_std::Serial>(&mut self, sender: AccountAddress, entry: &str, param: &P) -> Outcome {
        let payload = self.payload(entry, param);
        self.chain.contract_update(SIGNER, sender, acc(sender), ENERGY, payload)
    }

    fn view<P: concordium_std::Serial, R: Deserial>(&self, entry: &str, param: &P) -> R {
        self.chain
            .contract_invoke(ISSUER, acc(ISSUER), ENERGY, self.payload(entry, param))
            .expect("view works")
            .parse_return_value()
            .expect("parses")
    }

    fn list(&mut self, sender: AccountAddress, list: List, action: ListAction, who: AccountAddress) -> Outcome {
        self.update(sender, "updateList", &UpdateListParams {
            list,
            action,
            address: acc(who),
        })
    }

    fn allow(&mut self, who: AccountAddress) { self.list(ISSUER, List::Allow, ListAction::Add, who).expect("allow"); }

    fn mint(&mut self, sender: AccountAddress, amount: u64) -> Outcome {
        self.update(sender, "mint", &TokenAmountU64(amount))
    }

    fn burn(&mut self, sender: AccountAddress, amount: u64) -> Outcome {
        self.update(sender, "burn", &TokenAmountU64(amount))
    }

    fn pause(&mut self, sender: AccountAddress, paused: bool) -> Outcome { self.update(sender, "setPaused", &paused) }

    fn transfer_as(&mut self, sender: AccountAddress, from: AccountAddress, to: AccountAddress, amount: u64, memo: &[u8]) -> Outcome {
        let params = TransferParams::from(vec![concordium_cis2::Transfer {
            token_id: the_token(),
            amount:   TokenAmountU64(amount),
            from:     acc(from),
            to:       Receiver::from_account(to),
            data:     AdditionalData::from(memo.to_vec()),
        }]);
        self.update(sender, "transfer", &params)
    }

    fn transfer(&mut self, from: AccountAddress, to: AccountAddress, amount: u64, memo: &[u8]) -> Outcome {
        self.transfer_as(from, from, to, amount, memo)
    }

    fn balance(&self, who: AccountAddress) -> u64 {
        let r: BalanceOfQueryResponse<TokenAmountU64> = self.view("balanceOf", &BalanceOfQueryParams {
            queries: vec![BalanceOfQuery {
                token_id: the_token(),
                address:  acc(who),
            }],
        });
        r.0[0].0
    }

    fn info(&self) -> InfoView { self.view("viewInfo", &()) }

    fn status(&self, who: AccountAddress) -> ListStatus {
        let r: ListStatusResponse = self.view("listStatus", &ListStatusParams(vec![acc(who)]));
        r.0[0]
    }

    /// The issuer's set-up as for the PLT: issuer allowed, ¥1,000 minted, ¥100 to the agent,
    /// agent and seller allowed.
    fn funded() -> Self {
        let mut t = Token::new();
        for a in [ISSUER, AGENT, SELLER] {
            t.allow(a);
        }
        t.mint(ISSUER, 100_000).expect("mint");
        t.transfer(ISSUER, AGENT, 10_000, b"").expect("fund agent");
        t
    }
}

fn code(outcome: Outcome) -> i32 {
    outcome.expect_err("should reject").reject_code().expect("a contract reject")
}

fn events(success: &ContractInvokeSuccess) -> Vec<Event> {
    success
        .events()
        .flat_map(|(_, evs)| evs.iter().map(|e| e.parse::<Event>().expect("event parses")))
        .collect()
}

#[test]
fn init_sets_the_sender_as_issuer_and_supports_cis2() {
    let t = Token::new();
    let info = t.info();
    assert_eq!(info.issuer, ISSUER);
    assert_eq!(info.decimals, 2);
    assert_eq!(info.total_supply, TokenAmountU64(0));
    assert!(!info.paused);
    let r: SupportsQueryResponse = t.view("supports", &SupportsQueryParams {
        queries: vec![
            StandardIdentifierOwned::new_unchecked("CIS-0".into()),
            StandardIdentifierOwned::new_unchecked("CIS-2".into()),
            StandardIdentifierOwned::new_unchecked("CIS-3".into()),
        ],
    });
    assert!(matches!(r.results[..], [SupportResult::Support, SupportResult::Support, SupportResult::NoSupport]));
}

#[test]
fn only_the_issuer_mints_and_burns_and_both_use_the_issuer_balance() {
    let mut t = Token::new();
    let minted = t.mint(ISSUER, 1_000_00).expect("issuer mints");
    assert_eq!(events(&minted), vec![Event::Mint(MintEvent {
        token_id: the_token(),
        amount:   TokenAmountU64(1_000_00),
        owner:    acc(ISSUER),
    })]);
    assert_eq!(t.balance(ISSUER), 1_000_00);
    assert_eq!(code(t.mint(AGENT, 1)), UNAUTHORIZED);

    t.burn(ISSUER, 400_00).expect("issuer burns");
    assert_eq!(t.balance(ISSUER), 600_00);
    assert_eq!(t.info().total_supply, TokenAmountU64(600_00));
    assert_eq!(code(t.burn(AGENT, 1)), UNAUTHORIZED);
    assert_eq!(code(t.burn(ISSUER, 600_01)), INSUFFICIENT_FUNDS);
}

#[test]
fn a_transfer_needs_both_parties_on_the_allow_list() {
    let mut t = Token::new();
    t.mint(ISSUER, 100_00).expect("mint");
    // The issuer itself is not allowed yet: as on the PLT, allowing it is the first step.
    assert_eq!(code(t.transfer(ISSUER, AGENT, 1_00, b"")), SENDER_NOT_ALLOWED);
    t.allow(ISSUER);
    assert_eq!(code(t.transfer(ISSUER, AGENT, 1_00, b"")), RECIPIENT_NOT_ALLOWED);
    t.allow(AGENT);
    t.transfer(ISSUER, AGENT, 1_00, b"").expect("both allowed");
    assert_eq!(t.balance(AGENT), 1_00);

    t.list(ISSUER, List::Allow, ListAction::Remove, AGENT).expect("disallow");
    assert_eq!(code(t.transfer(AGENT, ISSUER, 1_00, b"")), SENDER_NOT_ALLOWED);
    assert_eq!(t.status(AGENT), ListStatus {
        allowed: false,
        denied:  false,
    });
}

#[test]
fn the_deny_list_wins_over_the_allow_list() {
    let mut t = Token::funded();
    t.list(ISSUER, List::Deny, ListAction::Add, AGENT).expect("deny");
    assert_eq!(t.status(AGENT), ListStatus {
        allowed: true,
        denied:  true,
    });
    assert_eq!(code(t.transfer(AGENT, SELLER, 5_00, b"")), SENDER_DENIED);
    assert_eq!(code(t.transfer(ISSUER, AGENT, 5_00, b"")), RECIPIENT_DENIED);
    t.list(ISSUER, List::Deny, ListAction::Remove, AGENT).expect("undeny");
    t.transfer(AGENT, SELLER, 5_00, b"").expect("allowed again");
}

#[test]
fn only_the_issuer_changes_the_lists_and_each_change_is_logged() {
    let mut t = Token::new();
    assert_eq!(code(t.list(AGENT, List::Allow, ListAction::Add, AGENT)), UNAUTHORIZED);
    assert_eq!(code(t.list(OTHER, List::Deny, ListAction::Remove, AGENT)), UNAUTHORIZED);
    let added = t.list(ISSUER, List::Deny, ListAction::Add, OTHER).expect("issuer");
    assert_eq!(events(&added), vec![Event::ListUpdate(ListUpdateEvent {
        list:    List::Deny,
        address: acc(OTHER),
        member:  true,
    })]);
}

#[test]
fn pause_stops_transfers_mint_and_burn_but_not_list_updates() {
    let mut t = Token::funded();
    assert_eq!(code(t.pause(AGENT, true)), UNAUTHORIZED);
    let paused = t.pause(ISSUER, true).expect("issuer pauses");
    assert_eq!(events(&paused), vec![Event::Pause(PauseEvent { paused: true })]);
    assert!(t.info().paused);

    assert_eq!(code(t.transfer(AGENT, SELLER, 5_00, b"")), PAUSED);
    assert_eq!(code(t.mint(ISSUER, 1)), PAUSED);
    assert_eq!(code(t.burn(ISSUER, 1)), PAUSED);
    // The issuer can still act on the lists during an incident.
    t.list(ISSUER, List::Deny, ListAction::Add, OTHER).expect("deny while paused");

    t.pause(ISSUER, false).expect("unpause");
    t.transfer(AGENT, SELLER, 5_00, b"").expect("works again");
}

#[test]
fn a_transfer_logs_the_cis2_event_then_the_memo() {
    let mut t = Token::funded();
    let memo = b"\x76kya-x402:PaQwXdvlh2k5H6EG9QZLog"; // the nonce as CBOR text, as the agent sends it
    let paid = t.transfer(AGENT, SELLER, 5_00, memo).expect("transfer");
    assert_eq!(events(&paid), vec![
        Event::Transfer(TransferEvent {
            token_id: the_token(),
            amount:   TokenAmountU64(5_00),
            from:     acc(AGENT),
            to:       acc(SELLER),
        }),
        Event::Memo(MemoEvent {
            from:   acc(AGENT),
            to:     acc(SELLER),
            amount: TokenAmountU64(5_00),
            memo:   memo.to_vec(),
        }),
    ]);
    assert_eq!((t.balance(AGENT), t.balance(SELLER)), (95_00, 5_00));
    // No memo, no memo event.
    let plain = t.transfer(AGENT, SELLER, 1, b"").expect("transfer");
    assert_eq!(events(&plain).len(), 1);
}

#[test]
fn a_memo_over_256_bytes_is_refused_as_on_the_plt() {
    let mut t = Token::funded();
    t.transfer(AGENT, SELLER, 1, &[7u8; 256]).expect("256 bytes is the limit");
    assert_eq!(code(t.transfer(AGENT, SELLER, 1, &[7u8; 257])), MEMO_TOO_LONG);
}

#[test]
fn only_the_owner_or_its_operator_moves_tokens() {
    let mut t = Token::funded();
    assert_eq!(code(t.transfer_as(SELLER, AGENT, SELLER, 1_00, b"")), UNAUTHORIZED);
    t.update(AGENT, "updateOperator", &UpdateOperatorParams(vec![UpdateOperator {
        update:   OperatorUpdate::Add,
        operator: acc(SELLER),
    }]))
    .expect("add operator");
    let r: OperatorOfQueryResponse = t.view("operatorOf", &OperatorOfQueryParams {
        queries: vec![OperatorOfQuery {
            owner:   acc(AGENT),
            address: acc(SELLER),
        }],
    });
    assert_eq!(r.0, vec![true]);
    t.transfer_as(SELLER, AGENT, SELLER, 1_00, b"").expect("operator moves");
    // An operator is still bound by the lists.
    t.list(ISSUER, List::Deny, ListAction::Add, AGENT).expect("deny");
    assert_eq!(code(t.transfer_as(SELLER, AGENT, SELLER, 1_00, b"")), SENDER_DENIED);
}

#[test]
fn insufficient_funds_and_unknown_token_ids_are_refused() {
    let mut t = Token::funded();
    assert_eq!(code(t.transfer(AGENT, SELLER, 100_01, b"")), INSUFFICIENT_FUNDS);
    let wrong_id = TransferParams::from(vec![concordium_cis2::Transfer {
        token_id: TokenIdVec(vec![1]),
        amount:   TokenAmountU64(1),
        from:     acc(AGENT),
        to:       Receiver::from_account(SELLER),
        data:     AdditionalData::empty(),
    }]);
    assert_eq!(code(t.update(AGENT, "transfer", &wrong_id)), INVALID_TOKEN_ID);
}

#[test]
fn a_rejected_transfer_changes_nothing() {
    let mut t = Token::funded();
    t.list(ISSUER, List::Deny, ListAction::Add, SELLER).expect("deny seller");
    let before = (t.balance(AGENT), t.balance(SELLER), t.info().total_supply);
    assert_eq!(code(t.transfer(AGENT, SELLER, 5_00, b"memo")), RECIPIENT_DENIED);
    assert_eq!((t.balance(AGENT), t.balance(SELLER), t.info().total_supply), before);
}

fn transfer_to(from: AccountAddress, to: Receiver, amount: u64) -> TransferParams<ContractTokenId, TokenAmountU64> {
    TransferParams::from(vec![concordium_cis2::Transfer {
        token_id: the_token(),
        amount:   TokenAmountU64(amount),
        from:     acc(from),
        to,
        data:     AdditionalData::empty(),
    }])
}

#[test]
fn a_batch_is_all_or_nothing() {
    let mut t = Token::funded();
    let batch = TransferParams::from(vec![
        concordium_cis2::Transfer {
            token_id: the_token(),
            amount:   TokenAmountU64(1_00),
            from:     acc(AGENT),
            to:       Receiver::from_account(SELLER),
            data:     AdditionalData::empty(),
        },
        // OTHER is not on the allow list, so the whole batch fails.
        concordium_cis2::Transfer {
            token_id: the_token(),
            amount:   TokenAmountU64(1_00),
            from:     acc(AGENT),
            to:       Receiver::from_account(OTHER),
            data:     AdditionalData::empty(),
        },
    ]);
    assert_eq!(code(t.update(AGENT, "transfer", &batch)), RECIPIENT_NOT_ALLOWED);
    assert_eq!((t.balance(AGENT), t.balance(SELLER), t.balance(OTHER)), (100_00, 0, 0));
}

#[test]
fn a_zero_transfer_still_obeys_the_lists() {
    let mut t = Token::funded();
    t.transfer(AGENT, SELLER, 0, b"").expect("zero between allowed parties");
    assert_eq!(code(t.transfer(AGENT, OTHER, 0, b"")), RECIPIENT_NOT_ALLOWED);
}

#[test]
fn a_contract_recipient_must_be_allowed_and_its_hook_must_accept() {
    let mut t = Token::funded();
    let me = t.contract;
    // This contract's own viewInfo stands in for a receiving contract's hook: it ignores the
    // parameter and accepts.
    let hook = Receiver::from_contract(me, OwnedEntrypointName::new_unchecked("viewInfo".into()));
    assert_eq!(code(t.update(AGENT, "transfer", &transfer_to(AGENT, hook.clone(), 1_00))), RECIPIENT_NOT_ALLOWED);

    t.update(ISSUER, "updateList", &UpdateListParams {
        list:    List::Allow,
        action:  ListAction::Add,
        address: Address::Contract(me),
    })
    .expect("allow the contract");
    t.update(AGENT, "transfer", &transfer_to(AGENT, hook, 1_00)).expect("hook accepts");
    let r: BalanceOfQueryResponse<TokenAmountU64> = t.view("balanceOf", &BalanceOfQueryParams {
        queries: vec![BalanceOfQuery {
            token_id: the_token(),
            address:  Address::Contract(me),
        }],
    });
    assert_eq!(r.0[0].0, 1_00);

    // A recipient without the hook: the call fails and the transfer is undone.
    let no_hook = Receiver::from_contract(me, OwnedEntrypointName::new_unchecked("noSuchHook".into()));
    assert_eq!(code(t.update(AGENT, "transfer", &transfer_to(AGENT, no_hook, 1_00))), -4);
    assert_eq!(t.balance(AGENT), 99_00);
}

#[test]
fn an_operator_can_be_removed() {
    let mut t = Token::funded();
    let set = |update| {
        UpdateOperatorParams(vec![UpdateOperator {
            update,
            operator: acc(SELLER),
        }])
    };
    t.update(AGENT, "updateOperator", &set(OperatorUpdate::Add)).expect("add");
    let removed = t.update(AGENT, "updateOperator", &set(OperatorUpdate::Remove)).expect("remove");
    assert_eq!(events(&removed), vec![Event::UpdateOperator(UpdateOperatorEvent {
        update:   OperatorUpdate::Remove,
        owner:    acc(AGENT),
        operator: acc(SELLER),
    })]);
    assert_eq!(code(t.transfer_as(SELLER, AGENT, SELLER, 1_00, b"")), UNAUTHORIZED);
}

#[test]
fn views_report_metadata_and_list_status_for_several_addresses() {
    let mut t = Token::funded();
    t.list(ISSUER, List::Deny, ListAction::Add, OTHER).expect("deny");
    let meta: TokenMetadataQueryResponse = t.view("tokenMetadata", &TokenMetadataQueryParams {
        queries: vec![the_token()],
    });
    assert_eq!(meta.0[0].url, "https://example.invalid/kyajpy.json");
    let r: ListStatusResponse = t.view("listStatus", &ListStatusParams(vec![acc(AGENT), acc(OTHER)]));
    assert_eq!(r.0, vec![
        ListStatus {
            allowed: true,
            denied:  false,
        },
        ListStatus {
            allowed: false,
            denied:  true,
        },
    ]);
}
