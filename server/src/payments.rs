use std::time::{Duration, SystemTime, UNIX_EPOCH};

use axum::http::StatusCode;
use serde_json::{json, Value};
use sha2::{Digest, Sha256, Sha512};

use crate::error::{ApiError, ApiResult};

const CHANNELS: &[&str] = &[
    "qris", "dana", "ovo", "gopay", "shopeepay", "linkaja", "bca_va", "bni_va", "bri_va", "mandiri_va", "permata_va", "cimb_va", "danamon_va", "maybank_va", "bsi_va", "muamalat_va", "alfamart", "indomaret",
];

const MIDTRANS_KINDS: &[&str] = &["qris", "gopay", "shopeepay", "dana", "bank_transfer", "echannel", "cstore", "credit_card"];
const MIDTRANS_BANKS: &[&str] = &["bca", "bni", "bri", "permata", "cimb", "mandiri", "danamon", "maybank", "bsi", "muamalat"];
const MIDTRANS_STORES: &[&str] = &["alfamart", "indomaret"];

pub const DEFAULT_FEE_BPS: i64 = 250;
pub const MAX_FEE_BPS: i64 = 1_000;

pub fn default_payment() -> Value {
    json!({
        "active": "midtrans",
        "platformFeeBps": DEFAULT_FEE_BPS,
        "midtrans": { "serverKey": "", "clientKey": "", "isProduction": false, "isSanitized": true, "is3ds": true, "integration": "snap", "paymentType": "qris", "apiChannel": "" },
        "paymenku": { "baseUrl": "https://paymenku.com/api/v1", "token": "", "webhookSecret": "", "paymentChannel": "qris", "isProduction": false }
    })
}

pub fn fee_bps(payment: &Value) -> i64 {
    payment.get("platformFeeBps").and_then(Value::as_i64).filter(|bps| (0..=MAX_FEE_BPS).contains(bps)).unwrap_or(DEFAULT_FEE_BPS)
}

pub fn fee_of(amount: i64, bps: i64) -> i64 {
    if amount <= 0 || bps <= 0 {
        return 0;
    }
    amount.saturating_mul(bps) / 10_000
}

fn read_fee_bps(body: Option<&Value>) -> ApiResult<i64> {
    let Some(value) = body.and_then(|item| item.get("platformFeeBps")) else {
        return Ok(DEFAULT_FEE_BPS);
    };
    value.as_i64().filter(|bps| (0..=MAX_FEE_BPS).contains(bps)).ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "The platform fee is not valid."))
}

pub fn normalize(body: Option<&Value>) -> ApiResult<Value> {
    let active = body.and_then(|item| item.get("active")).and_then(Value::as_str).unwrap_or("").trim();
    if active != "midtrans" && active != "paymenku" {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Choose Midtrans or Paymenku."));
    }
    let midtrans = body.and_then(|item| item.get("midtrans"));
    let paymenku = body.and_then(|item| item.get("paymenku"));
    let server_key = secret(midtrans, "serverKey")?;
    let client_key = secret(midtrans, "clientKey")?;
    let base_url = url_field(paymenku, "baseUrl")?;
    let token = secret(paymenku, "token")?;
    let webhook_secret = secret(paymenku, "webhookSecret")?;
    let channel = paymenku.and_then(|item| item.get("paymentChannel")).and_then(Value::as_str).unwrap_or("").trim();
    let channel = if channel.is_empty() { "qris" } else { channel };
    if !CHANNELS.contains(&channel) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "The payment channel is not valid."));
    }
    let base_url = if base_url.is_empty() { "https://paymenku.com/api/v1".to_string() } else { base_url.trim_end_matches('/').to_string() };
    let integration = midtrans.and_then(|item| item.get("integration")).and_then(Value::as_str).unwrap_or("").trim();
    let integration = if integration.is_empty() { "snap" } else { integration };
    if integration != "snap" && integration != "api" {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Choose Midtrans Snap or API."));
    }
    let payment_type = midtrans.and_then(|item| item.get("paymentType")).and_then(Value::as_str).unwrap_or("").trim();
    let payment_type = if payment_type.is_empty() { "qris" } else { payment_type };
    if !MIDTRANS_KINDS.contains(&payment_type) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "The Midtrans payment type is not valid."));
    }
    let api_channel = midtrans.and_then(|item| item.get("apiChannel")).and_then(Value::as_str).unwrap_or("").trim();
    let channels: &[&str] = if payment_type == "bank_transfer" { MIDTRANS_BANKS } else if payment_type == "cstore" { MIDTRANS_STORES } else { &[] };
    if !api_channel.is_empty() && !channels.contains(&api_channel) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "The Midtrans channel is not valid."));
    }
    let platform_fee_bps = read_fee_bps(body)?;
    Ok(json!({
        "active": active,
        "platformFeeBps": platform_fee_bps,
        "midtrans": {
            "serverKey": server_key,
            "clientKey": client_key,
            "isProduction": flag(midtrans, "isProduction", false),
            "isSanitized": flag(midtrans, "isSanitized", true),
            "is3ds": flag(midtrans, "is3ds", true),
            "integration": integration,
            "paymentType": payment_type,
            "apiChannel": api_channel
        },
        "paymenku": {
            "baseUrl": base_url,
            "token": token,
            "webhookSecret": webhook_secret,
            "paymentChannel": channel,
            "isProduction": flag(paymenku, "isProduction", false)
        }
    }))
}

pub fn coerce(raw: &str) -> Value {
    serde_json::from_str(raw).ok().filter(|item: &Value| item.get("active").and_then(Value::as_str).is_some()).unwrap_or_else(default_payment)
}

pub fn ready(payment: &Value) -> bool {
    match payment.get("active").and_then(Value::as_str).unwrap_or("midtrans") {
        "paymenku" => !text(payment, &["paymenku", "baseUrl"]).is_empty() && !text(payment, &["paymenku", "token"]).is_empty() && !text(payment, &["paymenku", "webhookSecret"]).is_empty(),
        _ => !text(payment, &["midtrans", "serverKey"]).is_empty() && !text(payment, &["midtrans", "clientKey"]).is_empty(),
    }
}

pub fn active(payment: &Value) -> String {
    let name = payment.get("active").and_then(Value::as_str).unwrap_or("midtrans");
    if name == "paymenku" { "paymenku".into() } else { "midtrans".into() }
}

pub fn mode(payment: &Value) -> String {
    let key = if active(payment) == "paymenku" { "paymenku" } else { "midtrans" };
    let production = payment[key]["isProduction"].as_bool().unwrap_or(false);
    if production { "production".into() } else { "sandbox".into() }
}

pub struct Buyer {
    pub name: String,
    pub email: String,
    pub phone: String,
}

pub fn start(payment: &Value, hold_id: &str, amount: i64, buyer: &Buyer, origin: &str) -> ApiResult<Value> {
    if !ready(payment) {
        return Err(ApiError::new(StatusCode::CONFLICT, "Online payment is not configured."));
    }
    if active(payment) == "paymenku" {
        paymenku_create(payment, hold_id, amount, buyer, origin)
    } else {
        midtrans_create(payment, hold_id, amount, buyer, origin)
    }
}

pub fn confirmed(payment: &Value, hold_id: &str, amount: i64, provider_ref: &str) -> ApiResult<bool> {
    if !ready(payment) {
        return Ok(false);
    }
    if active(payment) == "paymenku" {
        paymenku_status(payment, hold_id, provider_ref, amount)
    } else {
        midtrans_status(payment, hold_id, amount)
    }
}

pub fn paymenku_settled(payment: &Value, hold_id: &str, amount: i64, provider_ref: &str) -> ApiResult<bool> {
    if text(payment, &["paymenku", "baseUrl"]).is_empty() || text(payment, &["paymenku", "token"]).is_empty() {
        return Ok(false);
    }
    paymenku_status(payment, hold_id, provider_ref, amount)
}

pub struct Notice {
    pub hold_id: String,
    pub paid: bool,
    pub amount: i64,
}

pub fn midtrans_notice(payment: &Value, raw: &[u8]) -> ApiResult<Notice> {
    let body: Value = serde_json::from_slice(raw).map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "The payment notice is not valid."))?;
    let order_id = body.get("order_id").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let status_code = json_text(body.get("status_code"));
    let gross = json_text(body.get("gross_amount"));
    let signature = body.get("signature_key").and_then(Value::as_str).unwrap_or("");
    let server_key = text(payment, &["midtrans", "serverKey"]);
    if server_key.is_empty() || order_id.is_empty() || status_code.is_empty() || gross.is_empty() || signature.is_empty() {
        return Err(ApiError::new(StatusCode::UNAUTHORIZED, "The payment notice is not valid."));
    }
    let expected = hex(&Sha512::digest(format!("{order_id}{status_code}{gross}{server_key}").as_bytes()));
    if !same(&expected, signature) {
        return Err(ApiError::new(StatusCode::UNAUTHORIZED, "The payment notice is not valid."));
    }
    let status = body.get("transaction_status").and_then(Value::as_str).unwrap_or("").to_ascii_lowercase();
    let fraud = body.get("fraud_status").and_then(Value::as_str).unwrap_or("").to_ascii_lowercase();
    let paid = (status == "settlement" || status == "capture") && fraud != "deny" && fraud != "challenge";
    Ok(Notice { hold_id: order_id, paid, amount: money_text(&gross) })
}

pub fn paymenku_notice(payment: &Value, raw: &[u8], timestamp: &str, signature: &str) -> ApiResult<Notice> {
    let secret = text(payment, &["paymenku", "webhookSecret"]);
    if secret.is_empty() || timestamp.is_empty() || signature.is_empty() || !timestamp.chars().all(|item| item.is_ascii_digit()) {
        return Err(ApiError::new(StatusCode::UNAUTHORIZED, "The payment notice is not valid."));
    }
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|item| item.as_secs()).unwrap_or(0);
    let sent: u64 = timestamp.parse().unwrap_or(0);
    if now.abs_diff(sent) > 300 {
        return Err(ApiError::new(StatusCode::UNAUTHORIZED, "The payment notice is not valid."));
    }
    let expected = hex(&hmac_sha256(secret.as_bytes(), format!("{timestamp}.").as_bytes(), raw));
    if !same(&expected, signature) {
        return Err(ApiError::new(StatusCode::UNAUTHORIZED, "The payment notice is not valid."));
    }
    let body: Value = serde_json::from_slice(raw).unwrap_or_else(|_| json!({}));
    let data = body.get("data").filter(|item| item.is_object()).unwrap_or(&body);
    let hold_id = data.get("reference_id").and_then(Value::as_str).or_else(|| body.get("reference_id").and_then(Value::as_str)).unwrap_or("").trim().to_string();
    if hold_id.is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "The payment notice is not valid."));
    }
    let status = data.get("status").and_then(Value::as_str).or_else(|| body.get("status").and_then(Value::as_str)).unwrap_or("").to_ascii_lowercase();
    Ok(Notice { hold_id, paid: is_paid(&status), amount: 0 })
}

fn midtrans_create(payment: &Value, hold_id: &str, amount: i64, buyer: &Buyer, origin: &str) -> ApiResult<Value> {
    if text(payment, &["midtrans", "integration"]) == "api" {
        return midtrans_charge(payment, hold_id, amount, buyer);
    }
    let production = payment["midtrans"]["isProduction"].as_bool().unwrap_or(false);
    let host = if production { "https://app.midtrans.com" } else { "https://app.sandbox.midtrans.com" };
    let mut customer = serde_json::Map::new();
    customer.insert("first_name".into(), json!(buyer.name));
    if !buyer.email.is_empty() {
        customer.insert("email".into(), json!(buyer.email));
    }
    if !buyer.phone.is_empty() {
        customer.insert("phone".into(), json!(buyer.phone));
    }
    let payload = json!({
        "transaction_details": { "order_id": hold_id, "gross_amount": amount },
        "customer_details": customer,
        "credit_card": { "secure": payment["midtrans"]["is3ds"].as_bool().unwrap_or(true) },
        "callbacks": { "finish": format!("{origin}/checkout?hold={hold_id}") }
    });
    let response = http_json(
        "POST",
        &format!("{host}/snap/v1/transactions"),
        Some(&payload),
        &[("authorization", &format!("Basic {}", b64(&format!("{}:", text(payment, &["midtrans", "serverKey"])))))],
        Duration::from_secs(20),
    )?;
    let token = response.get("token").and_then(Value::as_str).unwrap_or("").to_string();
    if token.is_empty() {
        return Err(ApiError::new(StatusCode::BAD_GATEWAY, "Could not start payment. Try again."));
    }
    Ok(json!({
        "provider": "midtrans",
        "snapToken": token,
        "clientKey": text(payment, &["midtrans", "clientKey"]),
        "snapJsUrl": format!("{host}/snap/snap.js")
    }))
}

fn midtrans_charge(payment: &Value, hold_id: &str, amount: i64, buyer: &Buyer) -> ApiResult<Value> {
    let production = payment["midtrans"]["isProduction"].as_bool().unwrap_or(false);
    let host = if production { "https://api.midtrans.com" } else { "https://api.sandbox.midtrans.com" };
    let kind = text(payment, &["midtrans", "paymentType"]);
    let kind = if kind.is_empty() { "qris".to_string() } else { kind };
    let channel = text(payment, &["midtrans", "apiChannel"]);
    let mut customer = serde_json::Map::new();
    customer.insert("first_name".into(), json!(buyer.name));
    if !buyer.email.is_empty() {
        customer.insert("email".into(), json!(buyer.email));
    }
    if !buyer.phone.is_empty() {
        customer.insert("phone".into(), json!(buyer.phone));
    }
    let mut payload = json!({
        "payment_type": kind.clone(),
        "transaction_details": { "order_id": hold_id, "gross_amount": amount },
        "customer_details": customer
    });
    match kind.as_str() {
        "bank_transfer" => {
            let bank = if MIDTRANS_BANKS.contains(&channel.as_str()) { channel } else { "bca".to_string() };
            payload["bank_transfer"] = json!({ "bank": bank });
        }
        "echannel" => payload["echannel"] = json!({ "bill_info1": "Payment", "bill_info2": "Ticket" }),
        "cstore" => {
            let store = if MIDTRANS_STORES.contains(&channel.as_str()) { channel } else { "indomaret".to_string() };
            payload["cstore"] = json!({ "store": store });
        }
        "credit_card" => payload["credit_card"] = json!({ "secure": payment["midtrans"]["is3ds"].as_bool().unwrap_or(true) }),
        _ => {}
    }
    let auth = format!("Basic {}", b64(&format!("{}:", text(payment, &["midtrans", "serverKey"]))));
    let mut response = http_json(
        "POST",
        &format!("{host}/v2/charge"),
        Some(&payload),
        &[("authorization", &auth)],
        Duration::from_secs(20),
    )?;
    if is_conflict(&response) {
        if let Ok(existing) = http_json(
            "GET",
            &format!("{host}/v2/{hold_id}/status"),
            None,
            &[("authorization", &auth)],
            Duration::from_secs(20),
        ) {
            response = resolve_charge(response, Some(existing));
        }
    }
    finish_charge(&response)
}

fn finish_charge(response: &Value) -> ApiResult<Value> {
    let reference = response.get("transaction_id").and_then(Value::as_str).unwrap_or("").trim();
    match charge_view(response) {
        ChargeView::Redirect(redirect) => Ok(json!({ "provider": "midtrans", "redirectUrl": redirect, "reference": reference, "api": true })),
        ChargeView::Instructions(instructions) => Ok(json!({ "provider": "midtrans", "reference": reference, "api": true, "instructions": instructions })),
        ChargeView::Failed(message) => Err(ApiError::new(StatusCode::BAD_GATEWAY, message)),
    }
}

enum ChargeView {
    Redirect(String),
    Instructions(Value),
    Failed(String),
}

fn charge_view(body: &Value) -> ChargeView {
    let status_code = status_code_of(body);
    if status_code.starts_with('4') || status_code.starts_with('5') || business_failure(body) {
        return ChargeView::Failed(midtrans_message(body));
    }
    let redirect = midtrans_redirect(body);
    if !redirect.is_empty() {
        return ChargeView::Redirect(redirect);
    }
    if let Some(instructions) = payment_instructions(body) {
        return ChargeView::Instructions(instructions);
    }
    ChargeView::Failed("Could not start payment. Try again.".into())
}

fn payment_instructions(body: &Value) -> Option<Value> {
    let mut lines = Vec::new();
    if let Some(numbers) = body.get("va_numbers").and_then(Value::as_array) {
        for item in numbers {
            let bank = item.get("bank").and_then(Value::as_str).unwrap_or("").trim();
            let number = item.get("va_number").and_then(Value::as_str).unwrap_or("").trim();
            if number.is_empty() {
                continue;
            }
            if !bank.is_empty() {
                lines.push(json!({ "label": "Bank", "value": bank.to_ascii_uppercase() }));
            }
            lines.push(json!({ "label": "Virtual account", "value": number }));
        }
    }
    if let Some(number) = body.get("permata_va_number").and_then(Value::as_str).map(str::trim).filter(|item| !item.is_empty()) {
        lines.push(json!({ "label": "Bank", "value": "PERMATA" }));
        lines.push(json!({ "label": "Virtual account", "value": number }));
    }
    let biller = body.get("biller_code").and_then(Value::as_str).unwrap_or("").trim();
    let bill = body.get("bill_key").and_then(Value::as_str).unwrap_or("").trim();
    if !bill.is_empty() {
        if !biller.is_empty() {
            lines.push(json!({ "label": "Biller code", "value": biller }));
        }
        lines.push(json!({ "label": "Bill key", "value": bill }));
    }
    if let Some(code) = body.get("payment_code").and_then(Value::as_str).map(str::trim).filter(|item| !item.is_empty()) {
        lines.push(json!({ "label": "Payment code", "value": code }));
    }
    let qr = body
        .get("actions")
        .and_then(Value::as_array)
        .and_then(|actions| {
            actions.iter().find_map(|action| {
                let name = action.get("name").and_then(Value::as_str).unwrap_or("");
                let url = action.get("url").and_then(Value::as_str).unwrap_or("");
                (name.contains("qr") && (url.starts_with("https://") || url.starts_with("http://"))).then(|| url.to_string())
            })
        })
        .unwrap_or_default();
    if lines.is_empty() && qr.is_empty() {
        return None;
    }
    let mut value = json!({ "lines": lines });
    if !qr.is_empty() {
        value["qrUrl"] = json!(qr);
    }
    if let Some(expiry) = body.get("expiry_time").and_then(Value::as_str).map(str::trim).filter(|item| !item.is_empty()) {
        value["expiresAt"] = json!(expiry);
    }
    Some(value)
}

fn status_code_of(body: &Value) -> String {
    match body.get("status_code") {
        Some(Value::String(text)) => text.trim().to_string(),
        Some(Value::Number(number)) => number.as_u64().map(|item| item.to_string()).unwrap_or_default(),
        _ => String::new(),
    }
}

fn is_conflict(body: &Value) -> bool {
    status_code_of(body) == "409"
        || body.get("status_message").and_then(Value::as_str).unwrap_or("").to_ascii_lowercase().contains("conflict")
}

fn resolve_charge(charge: Value, status: Option<Value>) -> Value {
    if !is_conflict(&charge) {
        return charge;
    }
    let Some(status) = status else { return charge };
    if is_conflict(&status) || matches!(charge_view(&status), ChargeView::Failed(_)) {
        return charge;
    }
    status
}

fn midtrans_redirect(body: &Value) -> String {
    if let Some(url) = body.get("redirect_url").and_then(Value::as_str) {
        if url.starts_with("https://") || url.starts_with("http://") {
            return url.to_string();
        }
    }
    let actions = body.get("actions").and_then(Value::as_array);
    if let Some(actions) = actions {
        for action in actions {
            let name = action.get("name").and_then(Value::as_str).unwrap_or("");
            let url = action.get("url").and_then(Value::as_str).unwrap_or("");
            if (name.contains("redirect") || name.contains("deeplink")) && (url.starts_with("https://") || url.starts_with("http://")) {
                return url.to_string();
            }
        }
    }
    String::new()
}

fn midtrans_message(body: &Value) -> String {
    let message = body.get("status_message").and_then(Value::as_str).or_else(|| body.get("error_messages").and_then(|item| item.as_array()).and_then(|item| item.first()).and_then(Value::as_str)).unwrap_or("").trim();
    if message.is_empty() || message.chars().count() > 160 {
        "Could not start payment. Try again.".into()
    } else {
        format!("Midtrans: {message}")
    }
}

fn midtrans_status(payment: &Value, hold_id: &str, amount: i64) -> ApiResult<bool> {
    let production = payment["midtrans"]["isProduction"].as_bool().unwrap_or(false);
    let host = if production { "https://api.midtrans.com" } else { "https://api.sandbox.midtrans.com" };
    let response = http_json(
        "GET",
        &format!("{host}/v2/{hold_id}/status"),
        None,
        &[("authorization", &format!("Basic {}", b64(&format!("{}:", text(payment, &["midtrans", "serverKey"])))))],
        Duration::from_secs(5),
    )?;
    if response.as_object().map(|item| item.is_empty()).unwrap_or(true) {
        return Ok(false);
    }
    let status = response.get("transaction_status").and_then(Value::as_str).unwrap_or("").to_ascii_lowercase();
    let fraud = response.get("fraud_status").and_then(Value::as_str).unwrap_or("").to_ascii_lowercase();
    let remote = money(response.get("gross_amount"));
    let paid = (status == "settlement" || status == "capture" || status == "success") && fraud != "deny" && fraud != "challenge" && (remote == 0 || remote == amount);
    if !paid {
        eprintln!("midtrans not settled yet: status={status} fraud={fraud} amount={remote} expected={amount}");
    }
    Ok(paid)
}

fn paymenku_create(payment: &Value, hold_id: &str, amount: i64, buyer: &Buyer, origin: &str) -> ApiResult<Value> {
    let base = text(payment, &["paymenku", "baseUrl"]);
    let channel = text(payment, &["paymenku", "paymentChannel"]);
    let payload = json!({
        "reference_id": hold_id,
        "amount": amount,
        "customer_name": buyer.name,
        "customer_email": buyer.email,
        "channel_code": channel,
        "payment_channel": channel,
        "callback_url": format!("{origin}/api/payments/paymenku"),
        "webhook_url": format!("{origin}/api/payments/paymenku"),
        "return_url": format!("{origin}/checkout?hold={hold_id}"),
        "redirect_url": format!("{origin}/checkout?hold={hold_id}")
    });
    let response = http_json(
        "POST",
        &format!("{base}/transaction/create"),
        Some(&payload),
        &[("authorization", &format!("Bearer {}", text(payment, &["paymenku", "token"]))), ("user-agent", "Paymenku-App/1.0")],
        Duration::from_secs(20),
    )?;
    if business_failure(&response) {
        return Err(ApiError::new(StatusCode::BAD_GATEWAY, provider_message(&response)));
    }
    let redirect = redirect_url(&response);
    if redirect.is_empty() {
        return Err(ApiError::new(StatusCode::BAD_GATEWAY, "Could not start payment. Try again."));
    }
    let reference = response.get("trx_id").and_then(Value::as_str).or_else(|| response.get("data").and_then(|item| item.get("trx_id")).and_then(Value::as_str)).unwrap_or("").trim();
    Ok(json!({ "provider": "paymenku", "redirectUrl": redirect, "reference": reference }))
}

fn paymenku_status(payment: &Value, hold_id: &str, trx_id: &str, amount: i64) -> ApiResult<bool> {
    let body = paymenku_check(payment, hold_id, trx_id)?;
    if body.as_object().map(|item| item.is_empty()).unwrap_or(true) {
        return Ok(false);
    }
    let data = body.get("data").filter(|item| item.is_object()).unwrap_or(&body);
    let status = data.get("status").and_then(Value::as_str).or_else(|| data.get("payment_status").and_then(Value::as_str)).unwrap_or("").to_ascii_lowercase();
    let remote = ["amount_received", "amount", "gross_amount", "total_amount", "total", "bill_amount"].iter().map(|key| money(data.get(*key))).find(|item| *item > 0).unwrap_or(0);
    let paid = is_paid(&status) && amount > 0 && (remote == 0 || remote == amount);
    if !paid {
        eprintln!("paymenku not settled yet: status={status} amount={remote} expected={amount}");
    }
    Ok(paid)
}

fn paymenku_check(payment: &Value, hold_id: &str, trx_id: &str) -> ApiResult<Value> {
    let base = text(payment, &["paymenku", "baseUrl"]);
    let id = if trx_id.is_empty() { hold_id } else { trx_id };
    http_json(
        "GET",
        &format!("{base}/check-status/{}", urlencoding(id)),
        None,
        &[("authorization", &format!("Bearer {}", text(payment, &["paymenku", "token"]))), ("user-agent", "Paymenku-App/1.0")],
        Duration::from_secs(5),
    )
}

fn http_json(method: &str, url: &str, payload: Option<&Value>, headers: &[(&str, &str)], timeout: Duration) -> ApiResult<Value> {
    let send = || {
        let client = reqwest::blocking::Client::builder().timeout(timeout).build().map_err(|error| error.to_string())?;
        let mut request = match method {
            "POST" => client.post(url).json(payload.unwrap_or(&json!({}))),
            _ => client.get(url),
        };
        for (name, value) in headers {
            request = request.header(*name, *value);
        }
        request = request.header("accept", "application/json");
        let response = request.send().map_err(|error| error.to_string())?;
        let status = response.status();
        let text = response.text().unwrap_or_default();
        if !status.is_success() {
            eprintln!("payment gateway {method} {url} status {}", status.as_u16());
            if let Ok(body) = serde_json::from_str::<Value>(&text) {
                if body.get("status_code").is_some() || body.get("status_message").is_some() {
                    return Ok(body);
                }
            }
            if method == "GET" && matches!(status.as_u16(), 404 | 202 | 409) {
                return Ok(json!({}));
            }
            return Err(if method == "GET" { "The payment could not be confirmed yet." } else { "Could not start payment. Try again." }.into());
        }
        serde_json::from_str(&text).map_err(|_| "Could not start payment. Try again.".to_string())
    };
    let result = if tokio::runtime::Handle::try_current().is_ok() { tokio::task::block_in_place(send) } else { send() };
    result.map_err(|error| ApiError::new(StatusCode::BAD_GATEWAY, error))
}

fn secret(object: Option<&Value>, key: &str) -> ApiResult<String> {
    let text = object.and_then(|item| item.get(key)).and_then(Value::as_str).unwrap_or("").trim();
    if text.chars().count() > 500 || text.chars().any(|item| item.is_control()) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Text is too long."));
    }
    Ok(text.to_string())
}

fn url_field(object: Option<&Value>, key: &str) -> ApiResult<String> {
    let text = secret(object, key)?;
    if !text.is_empty() && (!text.starts_with("https://") && !text.starts_with("http://") || text.contains(' ')) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "The payment URL is not valid."));
    }
    Ok(text)
}

fn flag(object: Option<&Value>, key: &str, default: bool) -> bool {
    object.and_then(|item| item.get(key)).and_then(Value::as_bool).unwrap_or(default)
}

fn text(value: &Value, path: &[&str]) -> String {
    let mut current = value;
    for key in path {
        current = match current.get(*key) {
            Some(next) => next,
            None => return String::new(),
        };
    }
    current.as_str().unwrap_or("").trim().to_string()
}

fn json_text(value: Option<&Value>) -> String {
    match value {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Number(number)) => number.to_string(),
        _ => String::new(),
    }
}

fn money(value: Option<&Value>) -> i64 {
    match value {
        Some(Value::Number(number)) => number.as_i64().or_else(|| number.as_f64().map(|item| item.round() as i64)).unwrap_or(0),
        Some(Value::String(text)) => money_text(text),
        _ => 0,
    }
}

fn money_text(text: &str) -> i64 {
    text.trim().parse::<f64>().map(|item| item.round() as i64).unwrap_or(0)
}

fn is_paid(status: &str) -> bool {
    matches!(status, "paid" | "success" | "settlement" | "completed")
}

fn business_failure(body: &Value) -> bool {
    if body.get("success").and_then(Value::as_bool) == Some(false) {
        return true;
    }
    let status = body.get("status").and_then(Value::as_str).or_else(|| body.get("data").and_then(|item| item.get("status")).and_then(Value::as_str)).unwrap_or("").to_ascii_lowercase();
    matches!(status.as_str(), "error" | "failed" | "fail")
}

fn provider_message(body: &Value) -> String {
    let message = body.get("message").and_then(Value::as_str).or_else(|| body.get("error").and_then(Value::as_str)).unwrap_or("").trim();
    if message.is_empty() || message.chars().count() > 160 {
        "Could not start payment. Try again.".into()
    } else {
        format!("Paymenku: {message}")
    }
}

fn redirect_url(body: &Value) -> String {
    for key in ["checkout_url", "payment_url", "redirect_url", "pay_url", "url"] {
        if let Some(url) = body.get(key).and_then(Value::as_str) {
            if url.starts_with("https://") || url.starts_with("http://") {
                return url.to_string();
            }
        }
        if let Some(url) = body.get("data").and_then(|item| item.get(key)).and_then(Value::as_str) {
            if url.starts_with("https://") || url.starts_with("http://") {
                return url.to_string();
            }
        }
    }
    String::new()
}

fn hmac_sha256(key: &[u8], prefix: &[u8], body: &[u8]) -> Vec<u8> {
    const BLOCK: usize = 64;
    let mut key_block = [0u8; BLOCK];
    if key.len() > BLOCK {
        let digest = Sha256::digest(key);
        key_block[..digest.len()].copy_from_slice(&digest);
    } else {
        key_block[..key.len()].copy_from_slice(key);
    }
    let mut inner = Sha256::new();
    inner.update(key_block.map(|item| item ^ 0x36));
    inner.update(prefix);
    inner.update(body);
    let mut outer = Sha256::new();
    outer.update(key_block.map(|item| item ^ 0x5c));
    outer.update(inner.finalize());
    outer.finalize().to_vec()
}

fn same(left: &str, right: &str) -> bool {
    let left = left.as_bytes();
    let right = right.as_bytes();
    if left.len() != right.len() {
        return false;
    }
    let mut diff = 0u8;
    for (a, b) in left.iter().zip(right) {
        diff |= a ^ b;
    }
    diff == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    fn midtrans() -> Value {
        json!({
            "active": "midtrans",
            "midtrans": { "serverKey": "server-key", "clientKey": "client-key", "isProduction": false }
        })
    }

    #[test]
    fn midtrans_notice_checks_the_signature_and_the_amount() {
        let raw = br#"{"order_id":"hold-1","status_code":"200","gross_amount":"500000.00","signature_key":"nope","transaction_status":"settlement","fraud_status":"accept"}"#;
        assert!(midtrans_notice(&midtrans(), raw).is_err());
        let signature = hex(&Sha512::digest(b"hold-1200500000.00server-key"));
        let paid = format!(r#"{{"order_id":"hold-1","status_code":"200","gross_amount":"500000.00","signature_key":"{signature}","transaction_status":"settlement","fraud_status":"accept"}}"#);
        let notice = midtrans_notice(&midtrans(), paid.as_bytes()).unwrap();
        assert!(notice.paid);
        assert_eq!(notice.hold_id, "hold-1");
        assert_eq!(notice.amount, 500_000);
        let pending = format!(r#"{{"order_id":"hold-1","status_code":"201","gross_amount":"500000.00","signature_key":"{}","transaction_status":"pending","fraud_status":"accept"}}"#, hex(&Sha512::digest(b"hold-1201500000.00server-key")));
        assert!(!midtrans_notice(&midtrans(), pending.as_bytes()).unwrap().paid);
    }

    #[test]
    fn paymenku_notice_checks_the_hmac_and_the_clock() {
        let payment = json!({
            "active": "paymenku",
            "paymenku": { "baseUrl": "https://paymenku.com/api/v1", "token": "token", "webhookSecret": "hook-secret", "paymentChannel": "qris" }
        });
        let raw = br#"{"reference_id":"hold-9","status":"paid"}"#;
        let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs().to_string();
        let signature = hex(&hmac_sha256(b"hook-secret", format!("{now}.").as_bytes(), raw));
        let notice = paymenku_notice(&payment, raw, &now, &signature).unwrap();
        assert!(notice.paid);
        assert_eq!(notice.hold_id, "hold-9");
        assert!(paymenku_notice(&payment, raw, &now, "00").is_err());
        assert!(paymenku_notice(&payment, raw, "1", &signature).is_err());
    }

    #[test]
    fn bank_transfer_shows_the_virtual_account_instead_of_a_page() {
        let body = json!({
            "status_code": "201",
            "transaction_id": "tx-1",
            "va_numbers": [{ "bank": "bca", "va_number": "1234567890" }],
            "expiry_time": "2026-12-09 13:17:33"
        });
        match charge_view(&body) {
            ChargeView::Instructions(value) => {
                assert_eq!(value["lines"][0]["value"], "BCA");
                assert_eq!(value["lines"][1]["label"], "Virtual account");
                assert_eq!(value["lines"][1]["value"], "1234567890");
                assert_eq!(value["expiresAt"], "2026-12-09 13:17:33");
            }
            ChargeView::Redirect(_) | ChargeView::Failed(_) => panic!("expected the virtual account"),
        }
        let conflict = json!({
            "status_code": "409",
            "status_message": "The request could not be completed due to a conflict with the current state of the target resource, please try again"
        });
        let open = json!({
            "status_code": 201,
            "va_numbers": [{ "bank": "bca", "va_number": "1234567890" }]
        });
        let resolved = resolve_charge(conflict, Some(open));
        assert!(matches!(charge_view(&resolved), ChargeView::Instructions(_)));
        assert!(matches!(charge_view(&resolve_charge(json!({"status_code":"409","status_message":"conflict"}), None)), ChargeView::Failed(_)));
        let qr = json!({
            "status_code": "201",
            "actions": [{ "name": "generate-qr-code", "url": "https://api.sandbox.midtrans.com/v2/qris/qr" }]
        });
        match charge_view(&qr) {
            ChargeView::Instructions(value) => assert_eq!(value["qrUrl"], "https://api.sandbox.midtrans.com/v2/qris/qr"),
            ChargeView::Redirect(url) => panic!("qr url was treated as a page: {url}"),
            ChargeView::Failed(message) => panic!("{message}"),
        }
    }

    #[test]
    fn midtrans_api_keeps_its_type_and_channel() {
        let saved = normalize(Some(&json!({
            "active": "midtrans",
            "midtrans": { "serverKey": "server-key", "clientKey": "client-key", "integration": "api", "paymentType": "bank_transfer", "apiChannel": "bni" }
        }))).unwrap();
        assert_eq!(saved["midtrans"]["integration"], "api");
        assert_eq!(saved["midtrans"]["paymentType"], "bank_transfer");
        assert_eq!(saved["midtrans"]["apiChannel"], "bni");
        assert_eq!(saved["platformFeeBps"], DEFAULT_FEE_BPS);
        assert_eq!(fee_of(500_000, 250), 12_500);
        assert_eq!(fee_of(550_000, 250), 13_750);
        assert!(normalize(Some(&json!({ "active": "midtrans", "platformFeeBps": 1001 }))).is_err());
        assert!(normalize(Some(&json!({ "active": "midtrans", "midtrans": { "integration": "popup" } }))).is_err());
        assert!(normalize(Some(&json!({ "active": "midtrans", "midtrans": { "integration": "api", "paymentType": "bank_transfer", "apiChannel": "nope" } }))).is_err());
    }

    #[test]
    fn only_one_gateway_is_active_and_empty_keys_are_not_ready() {
        assert!(normalize(Some(&json!({ "active": "crypto" }))).is_err());
        let saved = normalize(Some(&midtrans())).unwrap();
        assert_eq!(active(&saved), "midtrans");
        assert!(ready(&saved));
        let empty = default_payment();
        assert!(!ready(&empty));
        assert!(!is_paid("pending"));
        assert!(is_paid("settlement"));
    }

    #[test]
    fn the_active_gateway_picks_the_environment() {
        let mut payment = midtrans();
        assert_eq!(mode(&payment), "sandbox");
        payment["midtrans"]["isProduction"] = json!(true);
        assert_eq!(mode(&payment), "production");
        let saved = normalize(Some(&json!({
            "active": "paymenku",
            "paymenku": { "baseUrl": "https://paymenku.com/api/v1", "token": "token", "webhookSecret": "hook", "isProduction": true }
        }))).unwrap();
        assert_eq!(saved["paymenku"]["isProduction"], true);
        assert_eq!(mode(&saved), "production");
        saved_off(&saved);
    }

    fn saved_off(saved: &Value) {
        let mut sandbox = saved.clone();
        sandbox["paymenku"]["isProduction"] = json!(false);
        assert_eq!(mode(&sandbox), "sandbox");
    }
}

fn hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push(HEX[(byte >> 4) as usize] as char);
        out.push(HEX[(byte & 0x0f) as usize] as char);
    }
    out
}

fn b64(value: &str) -> String {
    const TABLE: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let bytes = value.as_bytes();
    let mut out = String::new();
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = chunk.get(1).copied().unwrap_or(0) as u32;
        let b2 = chunk.get(2).copied().unwrap_or(0) as u32;
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 63) as usize] as char);
        out.push(TABLE[((triple >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 { TABLE[((triple >> 6) & 63) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[(triple & 63) as usize] as char } else { '=' });
    }
    out
}

fn urlencoding(value: &str) -> String {
    let mut out = String::new();
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}
