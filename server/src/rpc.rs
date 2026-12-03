use axum::body::Bytes;
use axum::extract::State;
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use serde_json::{json, Value};
use spl_token_2022::extension::permanent_delegate::PermanentDelegate;
use spl_token_2022::extension::{BaseStateWithExtensions, StateWithExtensions};
use spl_token_2022::state::{Account as TokenAccount, AccountState, Mint};

use crate::store::Store;

pub async fn rpc(State(app): State<std::sync::Arc<crate::App>>, headers: HeaderMap, body: Bytes) -> Response {
    if headers.get(header::ACCESS_CONTROL_REQUEST_METHOD).is_some() && body.is_empty() {
        return empty(StatusCode::NO_CONTENT, &headers);
    }
    let request = serde_json::from_slice::<Value>(&body).unwrap_or(Value::Null);
    let result = if let Some(batch) = request.as_array() {
        Value::Array(batch.iter().map(|item| answer(&app.store, item)).collect())
    } else {
        answer(&app.store, &request)
    };
    let mut response = (StatusCode::OK, result.to_string()).into_response();
    cors(&headers, response.headers_mut());
    response.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json"));
    response
}

pub async fn rpc_options(headers: HeaderMap) -> Response {
    empty(StatusCode::NO_CONTENT, &headers)
}

fn answer(store: &Store, request: &Value) -> Value {
    let id = request.get("id").cloned().unwrap_or(Value::Null);
    let method = request.get("method").and_then(Value::as_str).unwrap_or("");
    let params = request.get("params").cloned().unwrap_or(json!([]));
    match dispatch(store, method, &params) {
        Ok(value) => json!({ "jsonrpc": "2.0", "result": value, "id": id }),
        Err(error) => {
            if error.code == -32601 {
                eprintln!("rpc method {method} is not served");
            }
            json!({ "jsonrpc": "2.0", "error": { "code": error.code, "message": error.message }, "id": id })
        }
    }
}

struct RpcError {
    code: i64,
    message: String,
}

fn dispatch(store: &Store, method: &str, params: &Value) -> Result<Value, RpcError> {
    match method {
        "getHealth" => Ok(json!("ok")),
        "getVersion" => Ok(json!({ "solana-core": "2.3.0", "feature-set": 0 })),
        "getSlot" | "getBlockHeight" => Ok(json!(1)),
        "getGenesisHash" | "getIdentity" => Ok(json!("11111111111111111111111111111111")),
        "getEpochInfo" => Ok(json!({
            "epoch": 0, "slotIndex": 1, "slotsInEpoch": 432000, "absoluteSlot": 1, "blockHeight": 1, "transactionCount": 1
        })),
        "getRecentPrioritizationFees" | "getSignaturesForAddress" | "getTokenLargestAccounts" => Ok(json!([])),
        "getLatestBlockhash" => {
            let blockhash = store.chain_blockhash().map_err(fail)?;
            Ok(json!({ "context": { "slot": 1 }, "value": { "blockhash": blockhash, "lastValidBlockHeight": 300 } }))
        }
        "getBalance" => {
            let account = account(store, address_at(params, 0)?)?;
            Ok(json!({ "context": { "slot": 1 }, "value": account.map(|item| item.lamports).unwrap_or(0) }))
        }
        "getMultipleAccounts" => {
            let list = params.as_array().and_then(|items| items.first()).and_then(Value::as_array).cloned().unwrap_or_default();
            let mut values = Vec::new();
            for item in list {
                let address = item.as_str().ok_or_else(|| RpcError { code: -32602, message: "Address is missing.".into() })?;
                values.push(account_value(store, address, encoding(params))?);
            }
            Ok(json!({ "context": { "slot": 1 }, "value": values }))
        }
        "getAccountInfo" => {
            let address = address_at(params, 0)?;
            Ok(json!({ "context": { "slot": 1 }, "value": account_value(store, address, encoding(params))? }))
        }
        "getTokenSupply" => token_supply(store, address_at(params, 0)?),
        "getMinimumBalanceForRentExemption" => Ok(json!(890880)),
        _ => Err(RpcError { code: -32601, message: format!("Method {method} is not available on the local ledger.") }),
    }
}

fn account_value(store: &Store, address: &str, encoding: &str) -> Result<Value, RpcError> {
    let Some(account) = account(store, address)? else {
        return Ok(Value::Null);
    };
    let data = if encoding == "jsonParsed" {
        parsed_data(&account).unwrap_or_else(|| json!([base64(&account.data), "base64"]))
    } else {
        json!([base64(&account.data), "base64"])
    };
    Ok(json!({
        "lamports": account.lamports,
        "owner": account.owner.to_string(),
        "executable": account.executable,
        "rentEpoch": account.rent_epoch,
        "space": account.data.len(),
        "data": data
    }))
}

fn token_supply(store: &Store, address: &str) -> Result<Value, RpcError> {
    let Some(account) = account(store, address)? else {
        return Err(RpcError { code: -32602, message: "Mint account is missing.".into() });
    };
    let mint = StateWithExtensions::<Mint>::unpack(&account.data).map_err(|_| RpcError { code: -32602, message: "Account is not a mint.".into() })?;
    let supply = mint.base.supply.to_string();
    let decimals = mint.base.decimals;
    Ok(json!({
        "context": { "slot": 1 },
        "value": { "amount": supply, "decimals": decimals, "uiAmount": mint.base.supply as f64 / 10f64.powi(decimals as i32), "uiAmountString": supply }
    }))
}

fn parsed_data(account: &sorak::svm::ChainAccount) -> Option<Value> {
    if account.owner.to_string() != spl_token_2022::id().to_string() {
        return None;
    }
    if let Ok(mint) = StateWithExtensions::<Mint>::unpack(&account.data) {
        let mut extensions = Vec::new();
        if let Ok(delegate) = mint.get_extension::<PermanentDelegate>() {
            extensions.push(json!({
                "extension": "permanentDelegate",
                "state": { "delegate": Option::<sorak::Pubkey>::from(delegate.delegate).map(|key| key.to_string()) }
            }));
        }
        return Some(json!({
            "program": "spl-token-2022",
            "parsed": {
                "type": "mint",
                "info": {
                    "decimals": mint.base.decimals,
                    "isInitialized": mint.base.is_initialized,
                    "mintAuthority": option_key(Option::<sorak::Pubkey>::from(mint.base.mint_authority)),
                    "freezeAuthority": option_key(Option::<sorak::Pubkey>::from(mint.base.freeze_authority)),
                    "supply": mint.base.supply.to_string(),
                    "extensions": extensions
                }
            },
            "space": account.data.len()
        }));
    }
    let token = StateWithExtensions::<TokenAccount>::unpack(&account.data).ok()?;
    let state = match token.base.state {
        AccountState::Frozen => "frozen",
        AccountState::Initialized => "initialized",
        AccountState::Uninitialized => "uninitialized",
    };
    Some(json!({
        "program": "spl-token-2022",
        "parsed": {
            "type": "account",
            "info": {
                "mint": token.base.mint.to_string(),
                "owner": token.base.owner.to_string(),
                "state": state,
                "isNative": false,
                "tokenAmount": {
                    "amount": token.base.amount.to_string(),
                    "decimals": 0,
                    "uiAmount": token.base.amount,
                    "uiAmountString": token.base.amount.to_string()
                }
            }
        },
        "space": account.data.len()
    }))
}

fn option_key(value: Option<sorak::Pubkey>) -> Option<String> {
    value.map(|key| key.to_string())
}

fn account(store: &Store, address: &str) -> Result<Option<sorak::svm::ChainAccount>, RpcError> {
    store.chain_account(address).map_err(fail)
}

fn address_at<'a>(params: &'a Value, index: usize) -> Result<&'a str, RpcError> {
    params.as_array().and_then(|items| items.get(index)).and_then(Value::as_str).ok_or_else(|| RpcError { code: -32602, message: "Address is missing.".into() })
}

fn encoding(params: &Value) -> &str {
    let Some(config) = params.as_array().and_then(|items| items.get(1)) else {
        return "base64";
    };
    config.as_str().or_else(|| config.get("encoding").and_then(Value::as_str)).unwrap_or("base64")
}

fn fail(error: String) -> RpcError {
    RpcError { code: -32603, message: error }
}

fn base64(data: &[u8]) -> String {
    const TABLE: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    let mut index = 0;
    while index + 3 <= data.len() {
        let word = ((data[index] as u32) << 16) | ((data[index + 1] as u32) << 8) | data[index + 2] as u32;
        out.push(TABLE[((word >> 18) & 63) as usize] as char);
        out.push(TABLE[((word >> 12) & 63) as usize] as char);
        out.push(TABLE[((word >> 6) & 63) as usize] as char);
        out.push(TABLE[(word & 63) as usize] as char);
        index += 3;
    }
    let rest = data.len() - index;
    if rest == 1 {
        let word = (data[index] as u32) << 16;
        out.push(TABLE[((word >> 18) & 63) as usize] as char);
        out.push(TABLE[((word >> 12) & 63) as usize] as char);
        out.push('=');
        out.push('=');
    } else if rest == 2 {
        let word = ((data[index] as u32) << 16) | ((data[index + 1] as u32) << 8);
        out.push(TABLE[((word >> 18) & 63) as usize] as char);
        out.push(TABLE[((word >> 12) & 63) as usize] as char);
        out.push(TABLE[((word >> 6) & 63) as usize] as char);
        out.push('=');
    }
    out
}

fn empty(status: StatusCode, request: &HeaderMap) -> Response {
    let mut response = status.into_response();
    cors(request, response.headers_mut());
    response
}

fn cors(request: &HeaderMap, headers: &mut HeaderMap) {
    let origin = request.get(header::ORIGIN).and_then(|value| value.to_str().ok()).unwrap_or("*");
    if let Ok(value) = HeaderValue::from_str(origin) {
        headers.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, value);
    }
    headers.insert(header::VARY, HeaderValue::from_static("origin"));
    headers.insert("access-control-allow-private-network", HeaderValue::from_static("true"));
    headers.insert(header::ACCESS_CONTROL_ALLOW_METHODS, HeaderValue::from_static("POST, GET, OPTIONS"));
    headers.insert(header::ACCESS_CONTROL_ALLOW_HEADERS, HeaderValue::from_static("content-type, solana-client"));
}
