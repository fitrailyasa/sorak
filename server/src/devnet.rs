//! A public Solana devnet copy of a ticket.
//!
//! The sale rules stay in the in-memory program. This module writes one frozen
//! supply-1 token to devnet so an explorer can open it. The fee payer is a key
//! created in DATA_DIR. It is not the door key and it is not a buyer's wallet.

use std::collections::HashSet;
use std::str::FromStr;
use std::sync::Mutex;
use std::time::Duration;

use sha2::{Digest, Sha256};
use solana_sdk::hash::Hash;
use solana_sdk::instruction::{AccountMeta, Instruction};
use solana_sdk::pubkey::Pubkey;
use solana_sdk::signature::{Keypair, Signer};
use solana_sdk::transaction::Transaction;
use serde_json::{json, Value};

const TOKEN_PROGRAM: &str = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const MEMO_PROGRAM: &str = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
const MINT_SPACE: u64 = 82;
const TOKEN_SPACE: u64 = 165;

pub fn enabled() -> bool {
    rpc_url().is_some()
}

pub fn prepare() -> Result<String, String> {
    let payer = payer()?;
    ensure_funds(&payer)?;
    Ok(payer.pubkey().to_string())
}

pub fn publish(ticket_id: &str, number: &str, state: &str, previous: Option<&Value>) -> Result<Value, String> {
    if fresh(previous, state) {
        return Ok(previous.cloned().unwrap_or(Value::Null));
    }
    let payer = payer()?;
    ensure_funds(&payer)?;
    let token_program = pubkey(TOKEN_PROGRAM)?;
    let mint_seed = seed_for(ticket_id, "mint");
    let hold_seed = seed_for(ticket_id, "hold");
    let mint = Pubkey::create_with_seed(&payer.pubkey(), &mint_seed, &token_program).map_err(|error| error.to_string())?;
    let hold = Pubkey::create_with_seed(&payer.pubkey(), &hold_seed, &token_program).map_err(|error| error.to_string())?;
    let signature = if account_exists(&mint)? {
        memo(&payer, number, state, &mint)?
    } else {
        create_token(&payer, &mint, &mint_seed, &hold, &hold_seed, number, state)?
    };
    Ok(record(&mint, &hold, &signature, state))
}

fn fresh(previous: Option<&Value>, state: &str) -> bool {
    let Some(previous) = previous else { return false };
    previous.get("cluster").and_then(Value::as_str) == Some("devnet")
        && previous.get("state").and_then(Value::as_str) == Some(state)
        && previous.get("mint").and_then(Value::as_str).is_some_and(|mint| mint.len() > 30)
}

fn record(mint: &Pubkey, hold: &Pubkey, signature: &str, state: &str) -> Value {
    json!({
        "cluster": "devnet",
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
    let need = rent(MINT_SPACE)? + rent(TOKEN_SPACE)? + 20_000;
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

fn create_token(payer: &Keypair, mint: &Pubkey, mint_seed: &str, hold: &Pubkey, hold_seed: &str, number: &str, state: &str) -> Result<String, String> {
    let token_program = pubkey(TOKEN_PROGRAM)?;
    let mint_rent = rent(MINT_SPACE)?;
    let hold_rent = rent(TOKEN_SPACE)?;
    let instructions = vec![
        create_with_seed(&payer.pubkey(), mint, mint_seed, mint_rent, MINT_SPACE, &token_program),
        initialize_mint2(mint, &payer.pubkey(), &token_program),
        create_with_seed(&payer.pubkey(), hold, hold_seed, hold_rent, TOKEN_SPACE, &token_program),
        mint_to(mint, hold, &payer.pubkey(), &token_program),
        freeze_account(hold, mint, &payer.pubkey(), &token_program),
        revoke_mint(mint, &payer.pubkey(), &token_program),
        memo_ix(&payer.pubkey(), number, state)?,
    ];
    submit(payer, &instructions)
}

fn memo(payer: &Keypair, number: &str, state: &str, _mint: &Pubkey) -> Result<String, String> {
    submit(payer, &[memo_ix(&payer.pubkey(), number, state)?])
}

fn memo_ix(payer: &Pubkey, number: &str, state: &str) -> Result<Instruction, String> {
    Ok(Instruction {
        program_id: pubkey(MEMO_PROGRAM)?,
        accounts: vec![AccountMeta::new(*payer, true)],
        data: format!("sorak {number} {state}").into_bytes(),
    })
}

fn submit(payer: &Keypair, instructions: &[Instruction]) -> Result<String, String> {
    let blockhash = Hash::from_str(&latest_blockhash()?).map_err(|error| error.to_string())?;
    let transaction = Transaction::new_signed_with_payer(instructions, Some(&payer.pubkey()), &[payer], blockhash);
    let raw = bincode::serialize(&transaction).map_err(|error| error.to_string())?;
    let signature = rpc(&json!({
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
    let value = rpc(&json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "getAccountInfo",
        "params": [account.to_string(), { "encoding": "base64" }]
    }))?;
    Ok(!value.is_null())
}

fn balance(account: &Pubkey) -> Result<u64, String> {
    let value = rpc(&json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "getBalance",
        "params": [account.to_string()]
    }))?;
    value.get("value").and_then(Value::as_u64).ok_or_else(|| "Devnet balance was not a number.".to_string())
}

fn rent(space: u64) -> Result<u64, String> {
    let value = rpc(&json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "getMinimumBalanceForRentExemption",
        "params": [space]
    }))?;
    value.as_u64().ok_or_else(|| "Devnet rent was not a number.".to_string())
}

fn latest_blockhash() -> Result<String, String> {
    let value = rpc(&json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "getLatestBlockhash",
        "params": [{ "commitment": "confirmed" }]
    }))?;
    value.get("value").and_then(|item| item.get("blockhash")).and_then(Value::as_str).map(str::to_string).ok_or_else(|| "Devnet did not return a blockhash.".to_string())
}

fn confirm(signature: &str) -> Result<(), String> {
    for _ in 0..20 {
        let value = rpc(&json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "getSignatureStatuses",
            "params": [[signature], { "searchTransactionHistory": true }]
        }))?;
        let status = value.get("value").and_then(Value::as_array).and_then(|items| items.first()).cloned().unwrap_or(Value::Null);
        if let Some(error) = status.get("err").filter(|item| !item.is_null()) {
            return Err(format!("Devnet rejected the transaction: {error}"));
        }
        if status.get("confirmationStatus").and_then(Value::as_str).is_some() {
            return Ok(());
        }
        std::thread::sleep(Duration::from_secs(1));
    }
    Err("Devnet did not confirm the transaction.".into())
}

fn rpc(body: &Value) -> Result<Value, String> {
    let url = rpc_url().ok_or_else(|| "Devnet is off.".to_string())?;
    let client = reqwest::blocking::Client::builder().timeout(Duration::from_secs(20)).build().map_err(|error| error.to_string())?;
    let response = client.post(url).json(body).send().map_err(|error| format!("Devnet could not be reached: {error}"))?;
    let parsed: Value = response.json().map_err(|error| error.to_string())?;
    if let Some(error) = parsed.get("error") {
        let message = error.get("message").and_then(Value::as_str).unwrap_or("Devnet request failed.");
        return Err(message.to_string());
    }
    parsed.get("result").cloned().ok_or_else(|| "Devnet returned an empty result.".to_string())
}

fn create_with_seed(from: &Pubkey, to: &Pubkey, seed: &str, lamports: u64, space: u64, owner: &Pubkey) -> Instruction {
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
        accounts: vec![AccountMeta::new(*from, true), AccountMeta::new(*to, false)],
        data,
    }
}

fn initialize_mint2(mint: &Pubkey, authority: &Pubkey, token_program: &Pubkey) -> Instruction {
    let mut data = vec![20, 0];
    data.extend_from_slice(authority.as_ref());
    data.extend_from_slice(&[1, 0, 0, 0]);
    data.extend_from_slice(authority.as_ref());
    Instruction { program_id: *token_program, accounts: vec![AccountMeta::new(*mint, false)], data }
}

fn mint_to(mint: &Pubkey, account: &Pubkey, authority: &Pubkey, token_program: &Pubkey) -> Instruction {
    let mut data = vec![7];
    data.extend_from_slice(&1u64.to_le_bytes());
    Instruction {
        program_id: *token_program,
        accounts: vec![AccountMeta::new(*mint, false), AccountMeta::new(*account, false), AccountMeta::new_readonly(*authority, true)],
        data,
    }
}

fn freeze_account(account: &Pubkey, mint: &Pubkey, authority: &Pubkey, token_program: &Pubkey) -> Instruction {
    Instruction {
        program_id: *token_program,
        accounts: vec![AccountMeta::new(*account, false), AccountMeta::new(*mint, false), AccountMeta::new_readonly(*authority, true)],
        data: vec![10],
    }
}

fn revoke_mint(mint: &Pubkey, authority: &Pubkey, token_program: &Pubkey) -> Instruction {
    Instruction {
        program_id: *token_program,
        accounts: vec![AccountMeta::new(*mint, false), AccountMeta::new_readonly(*authority, true)],
        data: vec![6, 0, 0, 0, 0, 0],
    }
}

fn seed_for(ticket_id: &str, kind: &str) -> String {
    let digest = Sha256::digest(format!("sorak-devnet-v1\n{kind}\n{ticket_id}").as_bytes());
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

pub fn spawn(database: String, ticket_id: String, number: String, state: String, previous: Option<Value>) {
    static INFLIGHT: Mutex<Option<HashSet<String>>> = Mutex::new(None);
    let mut guard = match INFLIGHT.lock() {
        Ok(guard) => guard,
        Err(_) => return,
    };
    let inflight = guard.get_or_insert_with(HashSet::new);
    if !inflight.insert(ticket_id.clone()) {
        return;
    }
    drop(guard);
    std::thread::Builder::new().name("sorak-devnet".into()).spawn(move || {
        let result = publish(&ticket_id, &number, &state, previous.as_ref());
        if let Err(error) = &result {
            note(error);
        }
        if let Ok(value) = &result {
            if !value.is_null() {
                if let Ok(conn) = crate::db::open(&database) {
                    let saved = value.to_string();
                    let _ = conn.execute("UPDATE tickets SET devnet_json = ?1 WHERE id = ?2", crate::db::params![saved, ticket_id]);
                }
            }
        } else if let Err(error) = &result {
            eprintln!("devnet: {error}");
        }
        if let Ok(mut guard) = INFLIGHT.lock() {
            if let Some(inflight) = guard.as_mut() {
                inflight.remove(&ticket_id);
            }
        }
    }).ok();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seed_is_stable_and_addresses_follow_the_payer() {
        let ticket = "b55a37f8-0ff1-4494-9358-fa3984849e1e";
        let mint_seed = seed_for(ticket, "mint");
        assert_eq!(mint_seed.len(), 32);
        assert_eq!(mint_seed, seed_for(ticket, "mint"));
        assert_ne!(mint_seed, seed_for(ticket, "hold"));
        let payer = Keypair::new();
        let token_program = pubkey(TOKEN_PROGRAM).unwrap();
        let mint = Pubkey::create_with_seed(&payer.pubkey(), &mint_seed, &token_program).unwrap();
        let again = Pubkey::create_with_seed(&payer.pubkey(), &mint_seed, &token_program).unwrap();
        assert_eq!(mint, again);
        let saved = record(&mint, &mint, "sig", "owned");
        assert!(saved["explorer"].as_str().unwrap().contains("cluster=devnet"));
        assert!(saved["explorer"].as_str().unwrap().contains(&mint.to_string()));
        assert!(fresh(Some(&saved), "owned"));
        assert!(!fresh(Some(&saved), "redeemed"));
    }

    #[test]
    #[ignore]
    fn publishes_a_devnet_token() {
        std::env::set_var("DEVNET_RPC", "https://api.devnet.solana.com");
        std::env::set_var("DATA_DIR", "/tmp/sorak-devnet");
        let value = publish("devnet-smoke-1", "SRK-SMOKE-001", "owned", None).expect("devnet publish");
        println!("mint {}", value["mint"].as_str().unwrap_or(""));
        println!("explorer {}", value["explorer"].as_str().unwrap_or(""));
        println!("transaction {}", value["transaction"].as_str().unwrap_or(""));
    }
}
