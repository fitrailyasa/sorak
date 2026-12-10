//! Public Solana devnet copy of one ticket.
//!
//! Sale rules stay in the in-process program. This module submits one frozen
//! Token-2022 mint so an explorer can open it. Supply is 1, decimals are 0,
//! mint authority is revoked in the same transaction, and the freeze authority
//! and permanent delegate are the program delegate. The fee payer is a key in
//! DATA_DIR. It is not the token owner.

use std::str::FromStr;
use std::sync::Mutex;
use std::time::Duration;

use sha2::{Digest, Sha256};
use solana_sdk::hash::Hash;
use solana_sdk::instruction::Instruction;
use solana_sdk::pubkey::Pubkey;
use solana_sdk::signature::{Keypair, Signer};
use solana_sdk::transaction::Transaction;
use spl_token_2022::extension::ExtensionType;
use spl_token_2022::instruction::{self as token_instruction, AuthorityType};
use crate::state::delegate_pda;

const TOKEN_SPACE: u64 = 165;

const MEMO_PROGRAM: &str = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";

pub fn enabled() -> bool {
    rpc_url().is_some()
}

pub fn prepare() -> Result<String, String> {
    let payer = payer()?;
    ensure_funds(&payer)?;
    Ok(payer.pubkey().to_string())
}

pub fn publish(ticket_id: &str, number: &str, state: &str, previous: Option<&serde_json::Value>) -> Result<serde_json::Value, String> {
    let result = write_copy(ticket_id, number, state, previous);
    if let Err(error) = &result {
        note(error);
    }
    result
}

fn write_copy(ticket_id: &str, number: &str, state: &str, previous: Option<&serde_json::Value>) -> Result<serde_json::Value, String> {
    if fresh(previous, state) {
        return Ok(previous.cloned().unwrap_or(serde_json::Value::Null));
    }
    let payer = payer()?;
    ensure_funds(&payer)?;
    let token_program = spl_token_2022::id();
    let mint_seed = seed_for(ticket_id, "mint");
    let hold_seed = seed_for(ticket_id, "hold");
    let mint = Pubkey::create_with_seed(&payer.pubkey(), &mint_seed, &token_program).map_err(|error| error.to_string())?;
    let hold = Pubkey::create_with_seed(&payer.pubkey(), &hold_seed, &token_program).map_err(|error| error.to_string())?;
    let signature = if account_exists(&mint)? {
        memo(&payer, number, state)?
    } else {
        create_token(&payer, &mint, &mint_seed, &hold, &hold_seed, number, state)?
    };
    Ok(record(&mint, &hold, &signature, state))
}

pub fn fresh(previous: Option<&serde_json::Value>, state: &str) -> bool {
    let Some(previous) = previous else { return false };
    previous.get("cluster").and_then(serde_json::Value::as_str) == Some("devnet")
        && previous.get("tokenProgram").and_then(serde_json::Value::as_str) == Some("token-2022")
        && previous.get("state").and_then(serde_json::Value::as_str) == Some(state)
        && previous.get("mint").and_then(serde_json::Value::as_str).is_some_and(|mint| mint.len() > 30)
}

fn record(mint: &Pubkey, hold: &Pubkey, signature: &str, state: &str) -> serde_json::Value {
    serde_json::json!({
        "cluster": "devnet",
        "tokenProgram": "token-2022",
        "mint": mint.to_string(),
        "tokenAccount": hold.to_string(),
        "signature": signature,
        "state": state,
        "explorer": format!("https://explorer.solana.com/address/{mint}?cluster=devnet"),
        "transaction": format!("https://explorer.solana.com/tx/{signature}?cluster=devnet")
    })
}

fn rpc_url() -> Option<String> {
    let value = std::env::var("DEVNET_RPC").ok()?;
    let value = value.trim();
    if value.starts_with("https://") && value.len() <= 200 { Some(value.to_string()) } else { None }
}

fn payer() -> Result<Keypair, String> {
    let path = std::path::PathBuf::from(std::env::var("DATA_DIR").unwrap_or_else(|_| "data".into())).join("devnet.key");
    if let Some(key) = read_payer(&path) {
        return Ok(key);
    }
    let created = Keypair::new();
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let tmp = path.with_file_name(format!("devnet.key.{}", std::process::id()));
    write_payer(&tmp, &created.to_bytes()).map_err(|error| error.to_string())?;
    if std::fs::rename(&tmp, &path).is_err() {
        let _ = std::fs::remove_file(&tmp);
        if let Some(key) = read_payer(&path) {
            return Ok(key);
        }
        return Err("The devnet key could not be saved.".into());
    }
    Ok(created)
}

fn read_payer(path: &std::path::Path) -> Option<Keypair> {
    let bytes = std::fs::read(path).ok()?;
    if bytes.len() != 64 {
        return None;
    }
    Keypair::try_from(bytes.as_slice()).ok()
}

fn write_payer(path: &std::path::Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path)?;
    file.write_all(bytes)?;
    Ok(())
}

fn ensure_funds(payer: &Keypair) -> Result<(), String> {
    let need = rent(mint_space())? + rent(token_space())? + 20_000;
    if balance(&payer.pubkey())? >= need {
        note("");
        return Ok(());
    }
    Err("The devnet fee payer has no test SOL. Request some at https://faucet.solana.com".into())
}

pub fn payer_public() -> Result<String, String> {
    Ok(payer()?.pubkey().to_string())
}

pub fn funding_note() -> String {
    FUNDING.lock().ok().map(|guard| guard.clone()).unwrap_or_default()
}

fn note(message: &str) {
    if let Ok(mut guard) = FUNDING.lock() {
        *guard = message.to_string();
    }
}

static FUNDING: Mutex<String> = Mutex::new(String::new());

fn mint_space() -> u64 {
    ExtensionType::try_calculate_account_len::<spl_token_2022::state::Mint>(&[ExtensionType::PermanentDelegate])
        .expect("permanent delegate size") as u64
}

fn token_space() -> u64 {
    TOKEN_SPACE
}

fn create_token(payer: &Keypair, mint: &Pubkey, mint_seed: &str, hold: &Pubkey, hold_seed: &str, number: &str, state: &str) -> Result<String, String> {
    let instructions = ticket_instructions(payer, mint, mint_seed, hold, hold_seed, number, state, rent(mint_space())?, rent(token_space())?)?;
    submit(payer, &instructions)
}

fn ticket_instructions(
    payer: &Keypair,
    mint: &Pubkey,
    mint_seed: &str,
    hold: &Pubkey,
    hold_seed: &str,
    number: &str,
    state: &str,
    mint_rent: u64,
    hold_rent: u64,
) -> Result<Vec<Instruction>, String> {
    let token_program = spl_token_2022::id();
    let delegate = delegate_pda().0;
    let payer_key = payer.pubkey();
    Ok(vec![
        create_with_seed(&payer_key, mint, mint_seed, mint_rent, mint_space(), &token_program),
        ix(token_instruction::initialize_permanent_delegate(&token_program, mint, &delegate))?,
        ix(token_instruction::initialize_mint2(&token_program, mint, &payer_key, Some(&payer_key), 0))?,
        create_with_seed(&payer_key, hold, hold_seed, hold_rent, token_space(), &token_program),
        ix(token_instruction::initialize_account3(&token_program, hold, mint, &delegate))?,
        ix(token_instruction::mint_to(&token_program, mint, hold, &payer_key, &[], 1))?,
        ix(token_instruction::freeze_account(&token_program, hold, mint, &payer_key, &[]))?,
        ix(token_instruction::set_authority(&token_program, mint, None, AuthorityType::MintTokens, &payer_key, &[]))?,
        ix(token_instruction::set_authority(&token_program, mint, Some(&delegate), AuthorityType::FreezeAccount, &payer_key, &[]))?,
        memo_ix(&payer_key, number, state)?,
    ])
}

fn create_with_seed(from: &Pubkey, to: &Pubkey, seed: &str, lamports: u64, space: u64, owner: &Pubkey) -> Instruction {
    // The base is the fee payer, so the instruction carries two accounts.
    // A third meta for the same key is rejected as a duplicate.
    let mut data = Vec::new();
    data.extend_from_slice(&3u32.to_le_bytes());
    data.extend_from_slice(from.as_ref());
    data.extend_from_slice(&(seed.len() as u64).to_le_bytes());
    data.extend_from_slice(seed.as_bytes());
    data.extend_from_slice(&lamports.to_le_bytes());
    data.extend_from_slice(&space.to_le_bytes());
    data.extend_from_slice(owner.as_ref());
    Instruction {
        program_id: pubkey("11111111111111111111111111111111").expect("system program"),
        accounts: vec![
            solana_sdk::instruction::AccountMeta::new(*from, true),
            solana_sdk::instruction::AccountMeta::new(*to, false),
        ],
        data,
    }
}

fn ix(instruction: Result<Instruction, impl ToString>) -> Result<Instruction, String> {
    instruction.map_err(|error| error.to_string())
}

fn memo(payer: &Keypair, number: &str, state: &str) -> Result<String, String> {
    submit(payer, &[memo_ix(&payer.pubkey(), number, state)?])
}

fn memo_ix(payer: &Pubkey, number: &str, state: &str) -> Result<Instruction, String> {
    Ok(Instruction {
        program_id: pubkey(MEMO_PROGRAM)?,
        accounts: vec![solana_sdk::instruction::AccountMeta::new(*payer, true)],
        data: format!("sorak {number} {state}").into_bytes(),
    })
}

fn submit(payer: &Keypair, instructions: &[Instruction]) -> Result<String, String> {
    let blockhash = Hash::from_str(&latest_blockhash()?).map_err(|error| error.to_string())?;
    let transaction = Transaction::new_signed_with_payer(instructions, Some(&payer.pubkey()), &[payer], blockhash);
    let raw = bincode::serialize(&transaction).map_err(|error| error.to_string())?;
    let signature = rpc(&serde_json::json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "sendTransaction",
        "params": [b64(&raw), { "encoding": "base64" }]
    }))?;
    let signature = signature.as_str().ok_or_else(|| "Devnet did not return a signature.".to_string())?.to_string();
    confirm(&signature)?;
    Ok(signature)
}

fn account_exists(account: &Pubkey) -> Result<bool, String> {
    let value = rpc(&serde_json::json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "getAccountInfo",
        "params": [account.to_string(), { "encoding": "base64" }]
    }))?;
    // `result` is `{ context, value }`. A missing account has `value: null`, not a null result.
    Ok(account_is_present(&value))
}

fn account_is_present(result: &serde_json::Value) -> bool {
    result.get("value").is_some_and(|value| !value.is_null())
}

fn balance(account: &Pubkey) -> Result<u64, String> {
    let value = rpc(&serde_json::json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "getBalance",
        "params": [account.to_string()]
    }))?;
    value.get("value").and_then(serde_json::Value::as_u64).ok_or_else(|| "Devnet balance was not a number.".to_string())
}

fn rent(space: u64) -> Result<u64, String> {
    let value = rpc(&serde_json::json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "getMinimumBalanceForRentExemption",
        "params": [space]
    }))?;
    value.as_u64().ok_or_else(|| "Devnet rent was not a number.".to_string())
}

fn latest_blockhash() -> Result<String, String> {
    let value = rpc(&serde_json::json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "getLatestBlockhash",
        "params": [{ "commitment": "confirmed" }]
    }))?;
    value.get("value").and_then(|item| item.get("blockhash")).and_then(serde_json::Value::as_str).map(str::to_string).ok_or_else(|| "Devnet did not return a blockhash.".to_string())
}

fn confirm(signature: &str) -> Result<(), String> {
    for _ in 0..20 {
        let value = rpc(&serde_json::json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "getSignatureStatuses",
            "params": [[signature], { "searchTransactionHistory": true }]
        }))?;
        let status = value.get("value").and_then(serde_json::Value::as_array).and_then(|items| items.first()).cloned().unwrap_or(serde_json::Value::Null);
        if let Some(error) = status.get("err").filter(|item| !item.is_null()) {
            return Err(format!("Devnet rejected the transaction: {error}"));
        }
        if status.get("confirmationStatus").and_then(serde_json::Value::as_str).is_some() {
            return Ok(());
        }
        std::thread::sleep(Duration::from_secs(1));
    }
    Err("Devnet did not confirm the transaction.".into())
}

fn rpc(body: &serde_json::Value) -> Result<serde_json::Value, String> {
    let url = rpc_url().ok_or_else(|| "Devnet is off.".to_string())?;
    let client = reqwest::blocking::Client::builder().timeout(Duration::from_secs(20)).build().map_err(|error| error.to_string())?;
    let response = client.post(url).json(body).send().map_err(|error| format!("Devnet could not be reached: {error}"))?;
    let parsed: serde_json::Value = response.json().map_err(|error| error.to_string())?;
    if let Some(error) = parsed.get("error") {
        let message = error.get("message").and_then(serde_json::Value::as_str).unwrap_or("Devnet request failed.");
        return Err(message.to_string());
    }
    parsed.get("result").cloned().ok_or_else(|| "Devnet returned an empty result.".to_string())
}

fn seed_for(ticket_id: &str, kind: &str) -> String {
    let digest = Sha256::digest(format!("sorak-devnet-v2\n{kind}\n{ticket_id}").as_bytes());
    digest[..16].iter().map(|byte| format!("{byte:02x}")).collect()
}

fn pubkey(value: &str) -> Result<Pubkey, String> {
    Pubkey::from_str(value).map_err(|_| "Devnet program id is not valid.".to_string())
}

fn b64(bytes: &[u8]) -> String {
    const TABLE: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    let mut index = 0;
    while index + 3 <= bytes.len() {
        let chunk = ((bytes[index] as u32) << 16) | ((bytes[index + 1] as u32) << 8) | bytes[index + 2] as u32;
        out.push(TABLE[((chunk >> 18) & 63) as usize] as char);
        out.push(TABLE[((chunk >> 12) & 63) as usize] as char);
        out.push(TABLE[((chunk >> 6) & 63) as usize] as char);
        out.push(TABLE[(chunk & 63) as usize] as char);
        index += 3;
    }
    if index < bytes.len() {
        let left = bytes.len() - index;
        let mut chunk = (bytes[index] as u32) << 16;
        if left == 2 {
            chunk |= (bytes[index + 1] as u32) << 8;
        }
        out.push(TABLE[((chunk >> 18) & 63) as usize] as char);
        out.push(TABLE[((chunk >> 12) & 63) as usize] as char);
        out.push(if left == 2 { TABLE[((chunk >> 6) & 63) as usize] as char } else { '=' });
        out.push('=');
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use spl_token_2022::instruction::TokenInstruction;

    #[test]
    fn seed_is_stable_and_the_copy_is_token_2022() {
        let ticket = "b55a37f8-0ff1-4494-9358-fa3984849e1e";
        let mint_seed = seed_for(ticket, "mint");
        assert_eq!(mint_seed.len(), 32);
        assert_eq!(mint_seed, seed_for(ticket, "mint"));
        assert_ne!(mint_seed, seed_for(ticket, "hold"));
        let payer = Keypair::new();
        let token_program = spl_token_2022::id();
        let mint = Pubkey::create_with_seed(&payer.pubkey(), &mint_seed, &token_program).unwrap();
        let hold_seed = seed_for(ticket, "hold");
        let hold = Pubkey::create_with_seed(&payer.pubkey(), &hold_seed, &token_program).unwrap();
        let again = Pubkey::create_with_seed(&payer.pubkey(), &mint_seed, &token_program).unwrap();
        assert_eq!(mint, again);
        let saved = record(&mint, &hold, "sig", "owned");
        assert_eq!(saved["tokenProgram"], "token-2022");
        assert!(saved["explorer"].as_str().unwrap().contains("cluster=devnet"));
        assert!(saved["explorer"].as_str().unwrap().contains(&mint.to_string()));
        assert!(fresh(Some(&saved), "owned"));
        assert!(!fresh(Some(&saved), "redeemed"));
        let legacy = serde_json::json!({ "cluster": "devnet", "state": "owned", "mint": mint.to_string() });
        assert!(!fresh(Some(&legacy), "owned"));

        let instructions = ticket_instructions(&payer, &mint, &mint_seed, &hold, &hold_seed, "SRK-1", "owned", 1, 1).unwrap();
        let system = pubkey("11111111111111111111111111111111").unwrap();
        assert_eq!(instructions[0].program_id, system);
        assert_eq!(instructions[0].accounts.len(), 2);
        assert!(instructions.iter().any(|item| item.program_id == token_program));
        let minted = instructions.iter().any(|item| matches!(TokenInstruction::unpack(&item.data), Ok(TokenInstruction::MintTo { amount: 1 })));
        assert!(minted);
        let decimals = instructions.iter().any(|item| matches!(TokenInstruction::unpack(&item.data), Ok(TokenInstruction::InitializeMint2 { decimals: 0, .. })));
        assert!(decimals);
        let revoked = instructions.iter().any(|item| matches!(
            TokenInstruction::unpack(&item.data),
            Ok(TokenInstruction::SetAuthority { authority_type: AuthorityType::MintTokens, .. })
        ));
        assert!(revoked);
        assert!(mint_space() > 82);
    }

    #[test]
    fn a_missing_account_info_is_not_present() {
        let missing = serde_json::json!({ "context": { "slot": 1 }, "value": null });
        assert!(!account_is_present(&missing));
        let present = serde_json::json!({ "context": { "slot": 1 }, "value": { "lamports": 1 } });
        assert!(account_is_present(&present));
    }
}
