//! In-process ledger. Publish runs the program, which mints one frozen Token-2022 NFT per seat.

use anchor_lang::InstructionData;
use solana_program_test::{processor, BanksClient, ProgramTest};
use solana_sdk::account::Account;
use solana_sdk::account_info::AccountInfo;
use solana_sdk::entrypoint::ProgramResult;
use solana_sdk::instruction::{AccountMeta, Instruction};
use solana_sdk::pubkey::Pubkey;
use solana_sdk::signature::{Keypair, Signer};
use solana_system_interface::instruction as system_instruction;
use solana_sdk::transaction::Transaction;
use spl_token_2022::extension::StateWithExtensions;
use spl_token_2022::state::{Account as TokenAccount, AccountState, Mint};

use crate::state::{class_pda, config_pda, delegate_pda, escrow_pda, holder_pda, mint_pda, ticket_pda, token_pda, vault_pda};

fn process_instruction(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    // Anchor's entry requires the slice and each AccountInfo to share one lifetime.
    // The accounts only live for this call, so rebinding that lifetime is sound here.
    let accounts: &[AccountInfo] = unsafe { std::mem::transmute(accounts) };
    crate::entry(program_id, accounts, data)
}

#[derive(Clone)]
pub struct MintJob {
    pub event_id: [u8; 32],
    pub class_id: [u8; 32],
    pub face_price: u64,
    pub quantity: u32,
    pub resale_allowed: bool,
    pub cap_percent: u16,
    pub seats: Vec<u32>,
}

pub struct MintedNft {
    pub supply: u64,
    pub decimals: u8,
    pub mint_authority_revoked: bool,
    pub amount: u64,
    pub frozen: bool,
}

pub struct TokenHolding {
    pub amount: u64,
    pub frozen: bool,
}

pub struct ChainAccount {
    pub lamports: u64,
    pub owner: Pubkey,
    pub executable: bool,
    pub rent_epoch: u64,
    pub data: Vec<u8>,
}

struct Inner {
    banks: BanksClient,
    payer: Keypair,
}

enum Call {
    Issue(MintJob, std::sync::mpsc::Sender<Result<(), String>>),
    Inspect(Pubkey, std::sync::mpsc::Sender<Result<MintedNft, String>>),
    Holding(Pubkey, std::sync::mpsc::Sender<Result<TokenHolding, String>>),
    Submit(Vec<u8>, Vec<AccountMeta>, std::sync::mpsc::Sender<Result<(), String>>),
    Account(Pubkey, std::sync::mpsc::Sender<Result<Option<ChainAccount>, String>>),
    Blockhash(std::sync::mpsc::Sender<Result<String, String>>),
    Fund(Pubkey, u64, std::sync::mpsc::Sender<Result<(), String>>),
    SubmitPayment(Vec<u8>, Pubkey, u64, std::sync::mpsc::Sender<Result<(), String>>),
}

#[derive(Clone)]
pub struct Ledger {
    calls: std::sync::mpsc::Sender<Call>,
    payer: Pubkey,
}

impl Ledger {
    pub fn start() -> Result<Self, String> {
        let (calls_tx, calls_rx) = std::sync::mpsc::channel();
        let (ready_tx, ready_rx) = std::sync::mpsc::channel();
        std::thread::Builder::new().name("sorak-ledger".into()).spawn(move || {
            let started = (|| -> Result<_, String> {
                let mut test = ProgramTest::default();
                test.add_program("sorak", crate::ID, processor!(process_instruction));
                let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().map_err(|error| error.to_string())?;
                let context = runtime.block_on(test.start_with_context());
                Ok((runtime, Inner { banks: context.banks_client, payer: context.payer }))
            })();
            let (runtime, mut inner) = match started {
                Ok(ready) => {
                    let _ = ready_tx.send(Ok(ready.1.payer.pubkey()));
                    ready
                }
                Err(error) => {
                    let _ = ready_tx.send(Err(error));
                    return;
                }
            };
            while let Ok(call) = calls_rx.recv() {
                match call {
                    Call::Issue(job, reply) => {
                        let _ = reply.send(runtime.block_on(issue_job(&mut inner, &job)));
                    }
                    Call::Inspect(mint, reply) => {
                        let _ = reply.send(runtime.block_on(inspect_mint(&mut inner, mint)));
                    }
                    Call::Holding(account, reply) => {
                        let _ = reply.send(runtime.block_on(read_holding(&mut inner, account)));
                    }
                    Call::Submit(data, accounts, reply) => {
                        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| runtime.block_on(send(&mut inner, data, accounts))));
                        let _ = reply.send(match result {
                            Ok(value) => value,
                            Err(_) => Err("The ledger call failed.".to_string()),
                        });
                    }
                    Call::Account(key, reply) => {
                        let _ = reply.send(runtime.block_on(read_account(&mut inner, key)));
                    }
                    Call::Blockhash(reply) => {
                        let _ = reply.send(runtime.block_on(async {
                            inner.banks.get_latest_blockhash().await.map(|hash| hash.to_string()).map_err(|error| error.to_string())
                        }));
                    }
                    Call::Fund(to, lamports, reply) => {
                        let _ = reply.send(runtime.block_on(fund_wallet(&mut inner, to, lamports)));
                    }
                    Call::SubmitPayment(bytes, from, lamports, reply) => {
                        let _ = reply.send(runtime.block_on(submit_payment(&mut inner, &bytes, from, lamports)));
                    }
                }
            }
        }).map_err(|error| error.to_string())?;
        let payer = ready_rx.recv().map_err(|error| error.to_string())??;
        Ok(Self { calls: calls_tx, payer })
    }

    pub fn issue(&self, job: &MintJob) -> Result<(), String> {
        self.call(|reply| Call::Issue(job.clone(), reply))
    }

    pub fn inspect(&self, mint: Pubkey) -> Result<MintedNft, String> {
        self.call(|reply| Call::Inspect(mint, reply))
    }

    pub fn account(&self, key: Pubkey) -> Result<Option<ChainAccount>, String> {
        self.call(|reply| Call::Account(key, reply))
    }

    pub fn latest_blockhash(&self) -> Result<String, String> {
        self.call(|reply| Call::Blockhash(reply))
    }

    pub fn treasury(&self) -> Pubkey {
        self.payer
    }

    pub fn fund(&self, to: Pubkey, lamports: u64) -> Result<(), String> {
        self.call(|reply| Call::Fund(to, lamports, reply))
    }

    pub fn submit_payment(&self, transaction: Vec<u8>, from: Pubkey, lamports: u64) -> Result<(), String> {
        self.call(|reply| Call::SubmitPayment(transaction, from, lamports, reply))
    }

    pub fn holding(&self, account: Pubkey) -> Result<TokenHolding, String> {
        self.call(|reply| Call::Holding(account, reply))
    }

    pub fn hold(&self, ticket: Pubkey, person: [u8; 32], hold_id: [u8; 16], resale: bool) -> Result<(), String> {
        self.submit(
            crate::instruction::HoldTicket { buyer: person, hold_id, resale }.data(),
            metas(&[(self.payer, true, true), (config_pda().0, false, false), (ticket, false, true), (holder_pda(&person).0, false, false)]),
        )
    }

    pub fn release(&self, ticket: Pubkey, hold_id: [u8; 16]) -> Result<(), String> {
        self.submit(
            crate::instruction::ReleaseTicket { hold_id }.data(),
            metas(&[(self.payer, true, true), (config_pda().0, false, false), (ticket, false, true)]),
        )
    }

    pub fn complete_primary(&self, ticket: Pubkey, person: [u8; 32], hold_id: [u8; 16], mint: Pubkey, escrow: Pubkey) -> Result<(), String> {
        let holder = holder_pda(&person).0;
        self.submit(
            crate::instruction::CompletePrimary { person, hold_id }.data(),
            metas(&[
                (self.payer, true, true),
                (config_pda().0, false, false),
                (ticket, false, true),
                (holder, false, false),
                (delegate_pda().0, false, false),
                (mint, false, true),
                (escrow, false, true),
                (token_pda(&holder, &mint).0, false, true),
                (spl_token_2022::id(), false, false),
                (solana_sdk::system_program::id(), false, false),
            ]),
        )
    }

    pub fn list(&self, ticket: Pubkey, class: Pubkey, person: [u8; 32], price: u64) -> Result<(), String> {
        self.submit(
            crate::instruction::ListTicket { person, price }.data(),
            metas(&[(self.payer, true, true), (config_pda().0, false, false), (ticket, false, true), (class, false, false)]),
        )
    }

    pub fn cancel_listing(&self, ticket: Pubkey, person: [u8; 32]) -> Result<(), String> {
        self.submit(
            crate::instruction::CancelListing { person }.data(),
            metas(&[(self.payer, true, true), (config_pda().0, false, false), (ticket, false, true)]),
        )
    }

    pub fn complete_resale(&self, ticket: Pubkey, class: Pubkey, person: [u8; 32], hold_id: [u8; 16], mint: Pubkey, source: Pubkey) -> Result<(), String> {
        let holder = holder_pda(&person).0;
        self.submit(
            crate::instruction::CompleteResale { person, hold_id }.data(),
            metas(&[
                (self.payer, true, true),
                (config_pda().0, false, false),
                (ticket, false, true),
                (class, false, false),
                (holder, false, false),
                (delegate_pda().0, false, false),
                (mint, false, true),
                (source, false, true),
                (token_pda(&holder, &mint).0, false, true),
                (spl_token_2022::id(), false, false),
                (solana_sdk::system_program::id(), false, false),
            ]),
        )
    }

    pub fn redeem(&self, ticket: Pubkey) -> Result<(), String> {
        self.submit(
            crate::instruction::Redeem.data(),
            metas(&[(self.payer, true, true), (config_pda().0, false, false), (ticket, false, true)]),
        )
    }

    fn submit(&self, data: Vec<u8>, accounts: Vec<AccountMeta>) -> Result<(), String> {
        self.call(|reply| Call::Submit(data, accounts, reply))
    }

    fn call<T>(&self, make: impl FnOnce(std::sync::mpsc::Sender<Result<T, String>>) -> Call) -> Result<T, String> {
        let (reply_tx, reply_rx) = std::sync::mpsc::channel();
        self.calls.send(make(reply_tx)).map_err(|_| "Mint ledger stopped.".to_string())?;
        let wait = || match reply_rx.recv() {
            Ok(result) => result,
            Err(_) => Err("Mint ledger stopped.".to_string()),
        };
        if tokio::runtime::Handle::try_current().is_ok() {
            tokio::task::block_in_place(wait)
        } else {
            wait()
        }
    }
}

async fn issue_job(inner: &mut Inner, job: &MintJob) -> Result<(), String> {
    ensure_config(inner).await?;
    ensure_class(inner, job).await?;
    let mut seats = job.seats.clone();
    seats.sort_unstable();
    for seat in seats {
        ensure_ticket(inner, job, seat).await?;
    }
    Ok(())
}

async fn fund_wallet(inner: &mut Inner, to: Pubkey, lamports: u64) -> Result<(), String> {
    let balance = inner.banks.get_balance(to).await.map_err(|error| error.to_string())?;
    let needed = lamports.saturating_add(1_500_000);
    if balance >= needed {
        return Ok(());
    }
    let ix = system_instruction::transfer(&inner.payer.pubkey(), &to, needed - balance);
    let blockhash = inner.banks.get_latest_blockhash().await.map_err(|error| error.to_string())?;
    let transaction = Transaction::new_signed_with_payer(&[ix], Some(&inner.payer.pubkey()), &[&inner.payer], blockhash);
    inner.banks.process_transaction(transaction).await.map_err(|error| error.to_string())
}

async fn submit_payment(inner: &mut Inner, bytes: &[u8], from: Pubkey, lamports: u64) -> Result<(), String> {
    let transaction: Transaction = bincode::deserialize(bytes).map_err(|_| "Signed transaction could not be read.".to_string())?;
    let payer = transaction.message.account_keys.first().copied().ok_or_else(|| "Transaction has no fee payer.".to_string())?;
    if payer != from {
        return Err("Transaction fee payer is not the connected wallet.".into());
    }
    let instruction = transaction.message.instructions.first().ok_or_else(|| "Transaction has no payment.".to_string())?;
    if transaction.message.instructions.len() != 1 {
        return Err("Transaction must only pay the ticket.".into());
    }
    let program = transaction.message.account_keys.get(instruction.program_id_index as usize).copied().ok_or_else(|| "Payment program is missing.".to_string())?;
    if program != solana_sdk::system_program::id() || instruction.accounts.len() < 2 || instruction.data.len() < 12 || instruction.data[..4] != [2, 0, 0, 0] {
        return Err("Transaction is not a wallet payment.".into());
    }
    let paid = u64::from_le_bytes(instruction.data[4..12].try_into().map_err(|_| "Payment amount is unreadable.".to_string())?);
    let source = transaction.message.account_keys.get(instruction.accounts[0] as usize).copied().ok_or_else(|| "Payment source is missing.".to_string())?;
    let destination = transaction.message.account_keys.get(instruction.accounts[1] as usize).copied().ok_or_else(|| "Payment destination is missing.".to_string())?;
    if source != from || destination != inner.payer.pubkey() || paid != lamports {
        return Err("Payment does not match the ticket total.".into());
    }
    inner.banks.process_transaction(transaction).await.map_err(|error| error.to_string())
}

async fn read_account(inner: &mut Inner, key: Pubkey) -> Result<Option<ChainAccount>, String> {
    let Some(account) = inner.banks.get_account(key).await.map_err(|error| error.to_string())? else {
        return Ok(None);
    };
    Ok(Some(ChainAccount {
        lamports: account.lamports,
        owner: account.owner,
        executable: account.executable,
        rent_epoch: account.rent_epoch,
        data: account.data,
    }))
}

async fn read_holding(inner: &mut Inner, account: Pubkey) -> Result<TokenHolding, String> {
    let token = load(&mut inner.banks, account).await?;
    let state = StateWithExtensions::<TokenAccount>::unpack(&token.data).map_err(|error| error.to_string())?;
    Ok(TokenHolding { amount: state.base.amount, frozen: state.base.state == AccountState::Frozen })
}

async fn inspect_mint(inner: &mut Inner, mint: Pubkey) -> Result<MintedNft, String> {
    let mint_account = load(&mut inner.banks, mint).await?;
    let escrow = load(&mut inner.banks, escrow_pda(&mint).0).await?;
    let mint_state = StateWithExtensions::<Mint>::unpack(&mint_account.data).map_err(|error| error.to_string())?;
    let token_state = StateWithExtensions::<TokenAccount>::unpack(&escrow.data).map_err(|error| error.to_string())?;
    Ok(MintedNft {
        supply: mint_state.base.supply,
        decimals: mint_state.base.decimals,
        mint_authority_revoked: mint_state.base.mint_authority.is_none(),
        amount: token_state.base.amount,
        frozen: token_state.base.state == AccountState::Frozen,
    })
}

async fn ensure_config(inner: &mut Inner) -> Result<(), String> {
    if load(&mut inner.banks, config_pda().0).await.is_ok() {
        return Ok(());
    }
    let payer = inner.payer.pubkey();
    send(
        inner,
        crate::instruction::Initialize { hot_key: payer }.data(),
        metas(&[
            (payer, true, true),
            (config_pda().0, false, true),
            (delegate_pda().0, false, false),
            (solana_sdk::system_program::id(), false, false),
        ]),
    )
    .await
}

async fn ensure_class(inner: &mut Inner, job: &MintJob) -> Result<(), String> {
    let class = class_pda(&job.event_id, &job.class_id).0;
    if load(&mut inner.banks, class).await.is_ok() {
        return Ok(());
    }
    let payer = inner.payer.pubkey();
    send(
        inner,
        crate::instruction::CreateClass {
            event_id: job.event_id,
            class_id: job.class_id,
            face_price: job.face_price,
            quantity: job.quantity,
            resale_allowed: job.resale_allowed,
            cap_percent: job.cap_percent,
        }
        .data(),
        metas(&[
            (payer, true, true),
            (config_pda().0, false, false),
            (class, false, true),
            (solana_sdk::system_program::id(), false, false),
        ]),
    )
    .await
}

async fn ensure_ticket(inner: &mut Inner, job: &MintJob, seat: u32) -> Result<(), String> {
    let class = class_pda(&job.event_id, &job.class_id).0;
    let ticket = ticket_pda(&class, seat).0;
    if load(&mut inner.banks, ticket).await.is_ok() {
        return Ok(());
    }
    let mint = mint_pda(&class, seat).0;
    let payer = inner.payer.pubkey();
    send(
        inner,
        crate::instruction::IssueTicket { seat }.data(),
        metas(&[
            (payer, true, true),
            (config_pda().0, false, false),
            (class, false, true),
            (ticket, false, true),
            (delegate_pda().0, false, false),
            (vault_pda(&job.event_id).0, false, false),
            (mint, false, true),
            (escrow_pda(&mint).0, false, true),
            (spl_token_2022::id(), false, false),
            (solana_sdk::system_program::id(), false, false),
        ]),
    )
    .await
}

async fn load(banks: &mut BanksClient, key: Pubkey) -> Result<Account, String> {
    banks.get_account(key).await.map_err(|error| error.to_string())?.ok_or_else(|| format!("Account {key} is missing."))
}

async fn send(inner: &mut Inner, data: Vec<u8>, accounts: Vec<AccountMeta>) -> Result<(), String> {
    let blockhash = inner.banks.get_latest_blockhash().await.map_err(|error| error.to_string())?;
    let instruction = Instruction { program_id: crate::ID, accounts, data };
    let transaction = Transaction::new_signed_with_payer(&[instruction], Some(&inner.payer.pubkey()), &[&inner.payer], blockhash);
    inner.banks.process_transaction(transaction).await.map_err(|error| error.to_string())
}

fn metas(accounts: &[(Pubkey, bool, bool)]) -> Vec<AccountMeta> {
    accounts.iter().map(|(pubkey, is_signer, is_writable)| AccountMeta { pubkey: *pubkey, is_signer: *is_signer, is_writable: *is_writable }).collect()
}
