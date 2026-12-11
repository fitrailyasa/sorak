mod chain;
mod db;
mod devnet;
mod error;
mod gate;
mod google;
mod limit;
mod otp;
mod payments;
mod rpc;
mod seed;
mod store;

use std::env;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::time::Duration;

use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, FromRequest, Path, Query, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::error::{ApiError, ApiResult};
use crate::limit::{client_ip, Limiter};
use crate::store::Store;

pub struct App {
    store: Store,
    limiter: Limiter,
    cookie: String,
    secure: bool,
    allow_reset: bool,
    google: google::Config,
}

#[tokio::main]
async fn main() {
    load_env_file();
    let chain_mode = env::var("CHAIN_MODE").unwrap_or_else(|_| "memory".into());
    if chain_mode != "memory" {
        eprintln!("CHAIN_MODE={chain_mode} is not available. Only memory is built, and it runs the ticket program in-process.");
        std::process::exit(1);
    }
    let port = env::var("PORT").ok().and_then(|value| value.parse().ok()).unwrap_or(8080);
    let host = env::var("HOST").unwrap_or_else(|_| "0.0.0.0".into());
    let _data_dir = env::var("DATA_DIR").unwrap_or_else(|_| "data".into());
    let otp = otp::from_env().unwrap_or_else(|error| {
        eprintln!("{error}");
        std::process::exit(1);
    });
    let cookie = env::var("SESSION_COOKIE").unwrap_or_else(|_| "session".into());
    let google = google::from_env().unwrap_or_else(|error| {
        eprintln!("{error}");
        std::process::exit(1);
    });
    let organizers = Vec::new();
    let doors = Vec::new();
    let database = env::var("DATABASE_URL").unwrap_or_else(|_| "mysql://root@127.0.0.1:3306/sorak".into());
    let conn = db::open(&database).unwrap_or_else(|error| {
        eprintln!("database: {error}");
        std::process::exit(1);
    });
    let mut store = Store::new(database.clone(), conn, organizers, doors, otp);
    store.seed_if_empty().expect("seed");
    store.compress_covers();
    store.index_chain_addresses();
    if devnet::enabled() {
        std::thread::Builder::new().name("sorak-devnet".into()).spawn(|| {
            match devnet::prepare() {
                Ok(payer) => println!("devnet payer {payer}"),
                Err(error) => {
                    if let Ok(payer) = devnet::payer_public() {
                        println!("devnet payer {payer}");
                    }
                    eprintln!("devnet: {error}");
                }
            }
        }).ok();
    }
    println!("starting the mint ledger");
    let ledger = std::sync::Arc::new(sorak::svm::Ledger::start().expect("mint ledger"));
    store.set_ledger(ledger);
    let limiter = match env::var("REDIS_URL") {
        Ok(url) if !url.trim().is_empty() => Limiter::shared(url.trim()).unwrap_or_else(|error| {
            eprintln!("redis: {error}");
            std::process::exit(1);
        }),
        _ => Limiter::new(),
    };
    let app = std::sync::Arc::new(App {
        store,
        limiter,
        cookie,
        secure: env::var("SECURE_COOKIE").ok().as_deref() == Some("true"),
        allow_reset: env::var("SIM_ALLOW_RESET").ok().as_deref() != Some("false"),
        google,
    });
    let router = Router::new()
        .route("/api/auth/register", post(register))
        .route("/api/auth/login", post(login_email))
        .route("/api/auth/email/otp", post(request_email_code))
        .route("/api/auth/email/signup", post(resend_signup_code))
        .route("/api/auth/email/verify", post(verify_email))
        .route("/api/auth/phone/otp", post(request_phone_code))
        .route("/api/auth/phone/verify", post(verify_phone))
        .route("/api/auth/pending", get(pending))
        .route("/api/auth/google", get(google_start))
        .route("/api/auth/google/callback", get(google_callback))
        .route("/api/auth/session", axum::routing::delete(logout))
        .route("/api/me", get(me).patch(save_me))
        .route("/api/settings/public", get(public_settings))
        .route("/api/admin/settings", get(admin_settings).put(save_settings))
        .route("/api/admin/settings/logo", post(upload_logo).layer(DefaultBodyLimit::max(2_200_000)))
        .route("/api/admin/settings/favicon", post(upload_favicon).layer(DefaultBodyLimit::max(2_200_000)))
        .route("/api/brand/logo", get(brand_logo))
        .route("/api/brand/favicon", get(brand_favicon))
        .route("/api/admin/users/bulk", post(bulk_users))
        .route("/api/admin/users", get(admin_users).post(create_user))
        .route("/api/admin/users/{personId}", axum::routing::patch(save_user).delete(delete_user))
        .route("/api/admin/users/{personId}/impersonate", post(impersonate_user))
        .route("/api/admin/users/{personId}/active", post(set_user_active))
        .route("/api/admin/impersonate/stop", post(stop_impersonation))
        .route("/api/admin/roles/bulk", post(bulk_roles))
        .route("/api/admin/roles", get(admin_roles).post(create_role))
        .route("/api/admin/roles/{role}", axum::routing::patch(save_role).delete(delete_role))
        .route("/api/admin/events/bulk", post(bulk_events))
        .route("/api/admin/events", get(admin_events).post(create_admin_event))
        .route("/api/admin/events/{eventId}", axum::routing::patch(save_admin_event).delete(delete_admin_event))
        .route("/api/admin/categories/bulk", post(bulk_categories))
        .route("/api/admin/categories", get(admin_categories).post(create_admin_category))
        .route("/api/admin/categories/{categoryId}", axum::routing::patch(save_admin_category).delete(delete_admin_category))
        .route("/api/admin/tickets/bulk", post(bulk_tickets))
        .route("/api/admin/tickets", get(admin_tickets).post(create_admin_ticket))
        .route("/api/admin/dashboard", get(admin_dashboard))
        .route("/api/admin/transactions", get(admin_transactions))
        .route("/api/admin/transactions/{transactionId}", axum::routing::delete(delete_admin_transaction))
        .route("/api/admin/payouts", get(admin_payouts))
        .route("/api/admin/payouts/{payoutId}/send", post(send_payout))
        .route("/api/admin/tickets/{ticketId}", axum::routing::patch(save_admin_ticket).delete(delete_admin_ticket))
        .route("/api/step-up", post(step_up))
        .route("/api/events", get(events))
        .route("/api/events/{eventId}/image", get(event_image))
        .route("/api/events/{eventId}", get(event))
        .route("/api/organizer/events/{eventId}/image", post(organizer_event_image))
        .route("/api/admin/events/{eventId}/image", post(admin_event_image))
        .route("/api/checkout/screen", post(screen))
        .route("/api/checkout/holds", post(create_hold))
        .route("/api/checkout/holds/{holdId}", get(get_hold).delete(cancel_hold))
        .route("/api/checkout/holds/{holdId}/pay", post(pay))
        .route("/api/checkout/holds/{holdId}/payment", post(prepare_payment))
        .route("/api/checkout/holds/{holdId}/gateway", post(start_gateway))
        .route("/api/checkout/holds/{holdId}/confirm", post(confirm_gateway))
        .route("/api/payments/midtrans", post(midtrans_notice))
        .route("/api/payments/paymenku", post(paymenku_notice))
        .route("/api/checkout/holds/{holdId}/retry", post(retry_hold))
        .route("/api/wallet/tickets", get(wallet))
        .route("/api/wallet/tickets/{ticketId}", get(ticket))
        .route("/api/wallet/tickets/{ticketId}/code", get(door_code))
        .route("/api/wallet/tickets/{ticketId}/proof", get(ticket_proof))
        .route("/api/tickets/{ticketId}/listing", post(list_ticket).delete(cancel_listing))
        .route("/api/payouts", get(payouts).put(save_payout_account))
        .route("/api/organizer/dashboard", get(organizer_dashboard))
        .route("/api/organizer/events", get(organizer_events).post(create_event))
        .route("/api/organizer/events/{eventId}", get(organizer_event).patch(patch_event))
        .route("/api/organizer/events/{eventId}/publish", post(publish))
        .route("/api/organizer/events/{eventId}/overview", get(overview))
        .route("/api/door/events", get(door_events))
        .route("/api/door/events/{eventId}/open", post(open_doors))
        .route("/api/door/events/{eventId}/scans", post(scan))
        .route("/api/sim/reset", post(reset_sim))
        .route("/rpc", post(rpc::rpc).options(rpc::rpc_options))
        .fallback(missing)
        .layer(middleware::from_fn(security_headers))
        .with_state(app.clone());
    let address: SocketAddr = format!("{host}:{port}").parse().expect("address");
    let listener = tokio::net::TcpListener::bind(address).await.expect("bind");
    println!("API on http://{address}");
    let catchup = app;
    std::thread::Builder::new().name("sorak-mint".into()).spawn(move || {
        if let Err(error) = catchup.store.mint_saved() {
            eprintln!("mint saved tickets: {}", error.message);
        }
        if let Err(error) = catchup.store.sync_saved() {
            eprintln!("record saved tickets: {}", error.message);
        }
        println!("mint ledger ready");
    }).expect("mint thread");
    axum::serve(listener, router).await.expect("server");
}

async fn missing() -> ApiError {
    ApiError::new(StatusCode::NOT_FOUND, "Not found.")
}

async fn security_headers(request: Request, next: Next) -> Response {
    let mut response = next.run(request).await;
    let headers = response.headers_mut();
    headers.insert("x-content-type-options", HeaderValue::from_static("nosniff"));
    headers.insert("referrer-policy", HeaderValue::from_static("same-origin"));
    headers.insert("x-frame-options", HeaderValue::from_static("DENY"));
    headers.insert("permissions-policy", HeaderValue::from_static("camera=(self), microphone=(), geolocation=()"));
    response
}

struct Body(Value);

impl<S> FromRequest<S> for Body
where
    S: Send + Sync,
{
    type Rejection = Response;

    async fn from_request(request: Request, state: &S) -> Result<Self, Self::Rejection> {
        let bytes = Bytes::from_request(request, state).await.map_err(|_| StatusCode::BAD_REQUEST.into_response())?;
        if bytes.len() > 20_000 {
            return Ok(Body(json!({})));
        }
        if bytes.is_empty() {
            return Ok(Body(json!({})));
        }
        match serde_json::from_slice::<Value>(&bytes) {
            Ok(value) if value.is_object() => Ok(Body(value)),
            _ => Ok(Body(json!({}))),
        }
    }
}

fn session_of(headers: &HeaderMap, name: &str) -> Option<String> {
    let raw = headers.get(header::COOKIE)?.to_str().ok()?;
    for part in raw.split(';') {
        let (key, value) = part.trim().split_once('=')?;
        if key == name {
            if (1..=80).contains(&value.len()) && value.chars().all(|item| item.is_ascii_alphanumeric() || item == '-') {
                return Some(value.to_string());
            }
            return None;
        }
    }
    None
}

fn set_cookie(app: &App, token: &str) -> HeaderValue {
    session_cookie(app, token, true)
}

fn session_cookie(app: &App, token: &str, remember: bool) -> HeaderValue {
    let secure = if app.secure { "; Secure" } else { "" };
    let max_age = if remember { "; Max-Age=1209600" } else { "" };
    HeaderValue::from_str(&format!("{}={token}; HttpOnly; Path=/; SameSite=Lax{max_age}{secure}", app.cookie)).unwrap_or_else(|_| HeaderValue::from_static(""))
}

fn wants_remember(body: &Value) -> bool {
    body.get("remember").and_then(Value::as_bool).unwrap_or(true)
}

fn named_cookie(app: &App, name: &str, token: &str, max_age: u64) -> HeaderValue {
    let secure = if app.secure { "; Secure" } else { "" };
    HeaderValue::from_str(&format!("{name}={token}; HttpOnly; Path=/; SameSite=Lax; Max-Age={max_age}{secure}")).unwrap_or_else(|_| HeaderValue::from_static(""))
}

fn clear_cookie(app: &App) -> HeaderValue {
    clear_named(&app.cookie)
}

fn clear_named(name: &str) -> HeaderValue {
    HeaderValue::from_str(&format!("{name}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0")).unwrap_or_else(|_| HeaderValue::from_static(""))
}

fn require_session(app: &App, headers: &HeaderMap) -> ApiResult<String> {
    session_of(headers, &app.cookie).ok_or_else(|| ApiError::new(StatusCode::UNAUTHORIZED, "Sign in first."))
}

fn signed_in(app: &App, headers: &HeaderMap) -> bool {
    let Some(token) = session_of(headers, &app.cookie) else { return false };
    app.store.active_session(&token).unwrap_or(false)
}

fn refuse_if_signed_in(app: &App, headers: &HeaderMap) -> ApiResult<()> {
    if signed_in(app, headers) {
        return Err(ApiError::new(StatusCode::CONFLICT, "You are already signed in."));
    }
    Ok(())
}

fn limited(app: &App, headers: &HeaderMap, bucket: &str, extra: &str, max: usize, window: Duration) -> ApiResult<()> {
    let ip = client_ip(headers);
    if !app.limiter.allow(&format!("{bucket}:{ip}:{extra}"), max, window) {
        return Err(ApiError::rate());
    }
    Ok(())
}

fn limited_admin(app: &App, headers: &HeaderMap, bucket: &str, max: usize) -> ApiResult<()> {
    let ip = client_ip(headers);
    if !app.limiter.allow(&format!("{bucket}:{ip}"), max, Duration::from_secs(600)) {
        return Err(ApiError::locked("Too many attempts. Try again shortly."));
    }
    Ok(())
}

#[derive(Deserialize, Default)]
struct UserListQuery {
    #[serde(default)]
    q: String,
    #[serde(default)]
    role: String,
    #[serde(default)]
    page: String,
    #[serde(default, rename = "pageSize")]
    page_size: String,
}

#[derive(Deserialize, Default)]
struct CatalogListQuery {
    #[serde(default)]
    q: String,
    #[serde(default)]
    status: String,
    #[serde(default)]
    mode: String,
    #[serde(default)]
    event: String,
    #[serde(default)]
    category: String,
    #[serde(default)]
    state: String,
    #[serde(default)]
    page: String,
    #[serde(default, rename = "pageSize")]
    page_size: String,
}

#[derive(Deserialize, Default)]
struct RoleListQuery {
    #[serde(default)]
    q: String,
    #[serde(default)]
    permission: String,
    #[serde(default)]
    page: String,
    #[serde(default, rename = "pageSize")]
    page_size: String,
}

async fn register(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Body(body): Body) -> ApiResult<Response> {
    limited(&app, &headers, "register", "", 8, Duration::from_secs(600))?;
    refuse_if_signed_in(&app, &headers)?;
    Ok(auth_response(&app, app.store.register(&body)?, true))
}

async fn login_email(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Body(body): Body) -> ApiResult<Response> {
    limited(&app, &headers, "login", "", 10, Duration::from_secs(600))?;
    refuse_if_signed_in(&app, &headers)?;
    let email = body.get("email").and_then(Value::as_str).unwrap_or("");
    let password = body.get("password").and_then(Value::as_str).unwrap_or("");
    Ok(auth_response(&app, app.store.login(email, password)?, wants_remember(&body)))
}

async fn public_settings(State(app): State<std::sync::Arc<App>>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "read", "", 600, Duration::from_secs(600))?;
    Ok(Json(app.store.public_settings()?))
}

async fn admin_settings(State(app): State<std::sync::Arc<App>>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    limited_admin(&app, &headers, "admin-list", 600)?;
    Ok(Json(app.store.admin_settings(&require_session(&app, &headers)?)?))
}

async fn save_settings(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Body(body): Body) -> ApiResult<Json<Value>> {
    limited_admin(&app, &headers, "admin-write", 30)?;
    Ok(Json(app.store.save_settings(&require_session(&app, &headers)?, &body)?))
}

async fn upload_logo(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, bytes: Bytes) -> ApiResult<Json<Value>> {
    limited_admin(&app, &headers, "admin-write", 30)?;
    Ok(Json(app.store.save_logo(&require_session(&app, &headers)?, &bytes)?))
}

async fn upload_favicon(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, bytes: Bytes) -> ApiResult<Json<Value>> {
    limited_admin(&app, &headers, "admin-write", 30)?;
    Ok(Json(app.store.save_favicon(&require_session(&app, &headers)?, &bytes)?))
}

async fn brand_logo(State(app): State<std::sync::Arc<App>>) -> Response {
    brand_file(&app, "logo", "image/webp")
}

async fn brand_favicon(State(app): State<std::sync::Arc<App>>) -> Response {
    brand_file(&app, "favicon", "image/x-icon")
}

fn brand_file(app: &App, name: &str, mime: &'static str) -> Response {
    match app.store.brand_bytes(name) {
        Ok(bytes) => {
            let mut response = (StatusCode::OK, bytes).into_response();
            response.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static(mime));
            response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("public, max-age=300"));
            response
        }
        Err(error) => error.into_response(),
    }
}

async fn admin_users(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Query(query): Query<UserListQuery>) -> ApiResult<Json<Value>> {
    limited_admin(&app, &headers, "admin-list", 600)?;
    Ok(Json(app.store.admin_users(&require_session(&app, &headers)?, &query.q, &query.role, &query.page, &query.page_size)?))
}

async fn bulk_users(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Body(body): Body) -> ApiResult<Json<Value>> {
    run_bulk(app, headers, "users", body).await
}

async fn bulk_roles(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Body(body): Body) -> ApiResult<Json<Value>> {
    run_bulk(app, headers, "roles", body).await
}

async fn bulk_events(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Body(body): Body) -> ApiResult<Json<Value>> {
    run_bulk(app, headers, "events", body).await
}

async fn bulk_categories(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Body(body): Body) -> ApiResult<Json<Value>> {
    run_bulk(app, headers, "categories", body).await
}

async fn bulk_tickets(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Body(body): Body) -> ApiResult<Json<Value>> {
    run_bulk(app, headers, "tickets", body).await
}

async fn run_bulk(app: std::sync::Arc<App>, headers: HeaderMap, resource: &str, body: Value) -> ApiResult<Json<Value>> {
    limited_admin(&app, &headers, "admin-write", 30)?;
    Ok(Json(app.store.admin_bulk(&require_session(&app, &headers)?, resource, &body)?))
}

async fn create_user(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Body(body): Body) -> ApiResult<Json<Value>> {
    limited_admin(&app, &headers, "admin-write", 30)?;
    Ok(Json(app.store.create_user(&require_session(&app, &headers)?, &body)?))
}

async fn save_user(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(person_id): Path<String>, Body(body): Body) -> ApiResult<Json<Value>> {
    limited_admin(&app, &headers, "admin-write", 30)?;
    Ok(Json(app.store.save_user(&require_session(&app, &headers)?, &person_id, &body)?))
}

async fn set_user_active(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(person_id): Path<String>, Body(body): Body) -> ApiResult<Json<Value>> {
    limited_admin(&app, &headers, "admin-write", 30)?;
    let active = body.get("active").and_then(Value::as_bool).ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "Choose on or off."))?;
    Ok(Json(app.store.set_user_active(&require_session(&app, &headers)?, &person_id, active)?))
}

async fn delete_user(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(person_id): Path<String>) -> ApiResult<Json<Value>> {
    limited_admin(&app, &headers, "admin-write", 30)?;
    Ok(Json(app.store.delete_user(&require_session(&app, &headers)?, &person_id)?))
}

async fn impersonate_user(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(person_id): Path<String>) -> ApiResult<Response> {
    limited_admin(&app, &headers, "admin-write", 30)?;
    let current = require_session(&app, &headers)?;
    let actor = session_of(&headers, "impersonator").unwrap_or(current);
    let mut body = app.store.impersonate(&actor, &person_id)?;
    let token = body.get("token").and_then(Value::as_str).unwrap_or("").to_string();
    if let Some(object) = body.as_object_mut() {
        object.remove("token");
    }
    let mut response = Json(body).into_response();
    response.headers_mut().append(header::SET_COOKIE, set_cookie(&app, &token));
    response.headers_mut().append(header::SET_COOKIE, named_cookie(&app, "impersonator", &actor, 14 * 24 * 3600));
    Ok(response)
}

async fn stop_impersonation(State(app): State<std::sync::Arc<App>>, headers: HeaderMap) -> ApiResult<Response> {
    limited_admin(&app, &headers, "admin-write", 30)?;
    let actor = session_of(&headers, "impersonator").ok_or_else(|| ApiError::new(StatusCode::UNAUTHORIZED, "Sign in first."))?;
    let current = session_of(&headers, &app.cookie).unwrap_or_default();
    let body = app.store.stop_impersonation(&actor, &current)?;
    let mut response = Json(body).into_response();
    response.headers_mut().append(header::SET_COOKIE, set_cookie(&app, &actor));
    response.headers_mut().append(header::SET_COOKIE, clear_named("impersonator"));
    Ok(response)
}

async fn admin_roles(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Query(query): Query<RoleListQuery>) -> ApiResult<Json<Value>> {
    limited_admin(&app, &headers, "admin-list", 600)?;
    Ok(Json(app.store.admin_roles(&require_session(&app, &headers)?, &query.q, &query.permission, &query.page, &query.page_size)?))
}

async fn create_role(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Body(body): Body) -> ApiResult<Json<Value>> {
    limited_admin(&app, &headers, "admin-write", 30)?;
    Ok(Json(app.store.create_role(&require_session(&app, &headers)?, &body)?))
}

async fn save_role(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(role): Path<String>, Body(body): Body) -> ApiResult<Json<Value>> {
    limited_admin(&app, &headers, "admin-write", 30)?;
    Ok(Json(app.store.save_role(&require_session(&app, &headers)?, &role, &body)?))
}

async fn delete_role(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(role): Path<String>) -> ApiResult<Json<Value>> {
    limited_admin(&app, &headers, "admin-write", 30)?;
    Ok(Json(app.store.delete_role(&require_session(&app, &headers)?, &role)?))
}

async fn admin_events(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Query(query): Query<CatalogListQuery>) -> ApiResult<Json<Value>> {
    limited_admin(&app, &headers, "admin-list", 600)?;
    Ok(Json(app.store.admin_events(&require_session(&app, &headers)?, &query.q, &query.status, &query.page, &query.page_size)?))
}

async fn save_admin_event(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(event_id): Path<String>, Body(body): Body) -> ApiResult<Json<Value>> {
    limited_admin(&app, &headers, "admin-write", 30)?;
    Ok(Json(app.store.admin_save_event(&require_session(&app, &headers)?, &event_id, &body)?))
}

async fn create_admin_event(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Body(body): Body) -> ApiResult<Json<Value>> {
    limited_admin(&app, &headers, "admin-write", 30)?;
    Ok(Json(app.store.admin_create_event(&require_session(&app, &headers)?, &body)?))
}

async fn delete_admin_event(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(event_id): Path<String>) -> ApiResult<Json<Value>> {
    limited_admin(&app, &headers, "admin-write", 30)?;
    Ok(Json(app.store.admin_delete_event(&require_session(&app, &headers)?, &event_id)?))
}

async fn admin_categories(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Query(query): Query<CatalogListQuery>) -> ApiResult<Json<Value>> {
    limited_admin(&app, &headers, "admin-list", 600)?;
    Ok(Json(app.store.admin_categories(&require_session(&app, &headers)?, &query.q, &query.event, &query.page, &query.page_size)?))
}

async fn create_admin_category(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Body(body): Body) -> ApiResult<Json<Value>> {
    limited_admin(&app, &headers, "admin-write", 30)?;
    Ok(Json(app.store.admin_create_category(&require_session(&app, &headers)?, &body)?))
}

async fn save_admin_category(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(category_id): Path<String>, Body(body): Body) -> ApiResult<Json<Value>> {
    limited_admin(&app, &headers, "admin-write", 30)?;
    Ok(Json(app.store.admin_save_category(&require_session(&app, &headers)?, &category_id, &body)?))
}

async fn delete_admin_category(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(category_id): Path<String>) -> ApiResult<Json<Value>> {
    limited_admin(&app, &headers, "admin-write", 30)?;
    Ok(Json(app.store.admin_delete_category(&require_session(&app, &headers)?, &category_id)?))
}

async fn admin_tickets(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Query(query): Query<CatalogListQuery>) -> ApiResult<Json<Value>> {
    limited_admin(&app, &headers, "admin-list", 600)?;
    Ok(Json(app.store.admin_tickets(&require_session(&app, &headers)?, &query.q, &query.event, &query.category, &query.state, &query.page, &query.page_size)?))
}

async fn admin_dashboard(State(app): State<std::sync::Arc<App>>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    limited_admin(&app, &headers, "admin-list", 600)?;
    Ok(Json(app.store.admin_dashboard(&require_session(&app, &headers)?)?))
}

async fn admin_transactions(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Query(query): Query<CatalogListQuery>) -> ApiResult<Json<Value>> {
    limited_admin(&app, &headers, "admin-list", 600)?;
    Ok(Json(app.store.admin_transactions(&require_session(&app, &headers)?, &query.q, &query.status, &query.mode, &query.page, &query.page_size)?))
}

async fn delete_admin_transaction(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(transaction_id): Path<String>) -> ApiResult<Json<Value>> {
    limited_admin(&app, &headers, "admin-write", 30)?;
    Ok(Json(app.store.admin_delete_transaction(&require_session(&app, &headers)?, &transaction_id)?))
}

async fn admin_payouts(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Query(query): Query<CatalogListQuery>) -> ApiResult<Json<Value>> {
    limited_admin(&app, &headers, "admin-list", 600)?;
    Ok(Json(app.store.admin_payouts(&require_session(&app, &headers)?, &query.q, &query.status, &query.page, &query.page_size)?))
}

async fn send_payout(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(payout_id): Path<String>, Body(body): Body) -> ApiResult<Json<Value>> {
    limited_admin(&app, &headers, "admin-write", 30)?;
    Ok(Json(app.store.send_payout(&require_session(&app, &headers)?, &payout_id, &body)?))
}

async fn create_admin_ticket(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Body(body): Body) -> ApiResult<Json<Value>> {
    limited_admin(&app, &headers, "admin-write", 30)?;
    Ok(Json(app.store.admin_create_ticket(&require_session(&app, &headers)?, &body)?))
}

async fn save_admin_ticket(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(ticket_id): Path<String>, Body(body): Body) -> ApiResult<Json<Value>> {
    limited_admin(&app, &headers, "admin-write", 30)?;
    Ok(Json(app.store.admin_save_ticket(&require_session(&app, &headers)?, &ticket_id, &body)?))
}

async fn delete_admin_ticket(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(ticket_id): Path<String>) -> ApiResult<Json<Value>> {
    limited_admin(&app, &headers, "admin-write", 30)?;
    Ok(Json(app.store.admin_delete_ticket(&require_session(&app, &headers)?, &ticket_id)?))
}

async fn resend_signup_code(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Body(body): Body) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "otp", "", 8, Duration::from_secs(600))?;
    let email = body.get("email").and_then(Value::as_str).unwrap_or("");
    limited(&app, &headers, "otp-email", email, 5, Duration::from_secs(600))?;
    Ok(Json(app.store.resend_signup_code(email)?))
}

async fn request_email_code(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Body(body): Body) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "otp", "", 8, Duration::from_secs(600))?;
    let email = body.get("email").and_then(Value::as_str).unwrap_or("");
    limited(&app, &headers, "otp-email", email, 5, Duration::from_secs(600))?;
    Ok(Json(app.store.request_email_code(email)?))
}

async fn verify_email(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Body(body): Body) -> ApiResult<Response> {
    limited(&app, &headers, "verify", "", 10, Duration::from_secs(600))?;
    refuse_if_signed_in(&app, &headers)?;
    let email = body.get("email").and_then(Value::as_str).unwrap_or("");
    let code = body.get("code").and_then(Value::as_str).unwrap_or("");
    Ok(auth_response(&app, app.store.verify_email(email, code)?, wants_remember(&body)))
}

async fn request_phone_code(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Body(body): Body) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "otp", "", 8, Duration::from_secs(600))?;
    let pending = session_of(&headers, "pending").unwrap_or_default();
    let phone = body.get("phone").and_then(Value::as_str).unwrap_or("");
    limited(&app, &headers, "otp-phone", &phone, 5, Duration::from_secs(600))?;
    Ok(Json(app.store.request_phone_code(&pending, phone)?))
}

async fn verify_phone(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Body(body): Body) -> ApiResult<Response> {
    limited(&app, &headers, "verify", "", 10, Duration::from_secs(600))?;
    refuse_if_signed_in(&app, &headers)?;
    let pending = session_of(&headers, "pending").unwrap_or_default();
    let phone = body.get("phone").and_then(Value::as_str).unwrap_or("");
    let code = body.get("code").and_then(Value::as_str).unwrap_or("");
    Ok(auth_response(&app, app.store.verify_phone(&pending, phone, code)?, wants_remember(&body)))
}

async fn pending(State(app): State<std::sync::Arc<App>>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "pending", "", 30, Duration::from_secs(600))?;
    let pending = session_of(&headers, "pending").unwrap_or_default();
    Ok(Json(app.store.pending(&pending)?))
}

fn active_google(app: &App) -> google::Config {
    app.store.google_from_db().ok().flatten().unwrap_or_else(|| app.google.clone())
}

async fn google_start(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, request: Request) -> Response {
    if signed_in(&app, &headers) {
        return redirect("/events");
    }
    if limited(&app, &headers, "google", "", 20, Duration::from_secs(600)).is_err() {
        return redirect("/login?error=google");
    }
    let config = active_google(&app);
    if !google::enabled(&config) {
        return redirect("/login?error=google");
    }
    let asked = query_value(request.uri().query().unwrap_or(""), "role");
    let role = if asked == "organizer" { "organizer" } else { "buyer" };
    let remember = if query_value(request.uri().query().unwrap_or(""), "remember") == "0" { "0" } else { "1" };
    let state = uuid::Uuid::new_v4().to_string();
    let url = google::authorize_url(&config, &state);
    let mut response = redirect(&url);
    response.headers_mut().append(header::SET_COOKIE, named_cookie(&app, "oauth", &state, 600));
    response.headers_mut().append(header::SET_COOKIE, named_cookie(&app, "signup", role, 600));
    response.headers_mut().append(header::SET_COOKIE, named_cookie(&app, "remember", remember, 600));
    response
}

async fn google_callback(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, request: Request) -> Response {
    if signed_in(&app, &headers) {
        return redirect("/events");
    }
    if limited(&app, &headers, "google", "", 20, Duration::from_secs(600)).is_err() {
        return redirect("/login?error=google");
    }
    let query = request.uri().query().unwrap_or("");
    let code = query_value(query, "code");
    let state = query_value(query, "state");
    if code.len() > 2048 || state.len() > 80 {
        return redirect("/login?error=google");
    }
    let expected = session_of(&headers, "oauth").unwrap_or_default();
    let config = active_google(&app);
    if code.is_empty() || state.is_empty() || state != expected || !google::enabled(&config) {
        return redirect("/login?error=google");
    }
    let profile = if tokio::runtime::Handle::try_current().is_ok() {
        tokio::task::block_in_place(|| google::profile(&config, &code))
    } else {
        google::profile(&config, &code)
    };
    let Ok(profile) = profile else { return redirect("/login?error=google"); };
    let role = session_of(&headers, "signup").unwrap_or_else(|| "buyer".into());
    let remember = session_of(&headers, "remember").as_deref() != Some("0");
    let Ok(done) = app.store.finish_google(&profile.sub, &profile.email, &profile.name, &role) else { return redirect("/login?error=google"); };
    match done {
        store::AuthFinish::Session(_, token) => {
            let dest = if app.store.has_permission(&token, "view-dashboard") { "/admin" } else { "/events" };
            let mut response = redirect(dest);
            response.headers_mut().append(header::SET_COOKIE, session_cookie(&app, &token, remember));
            response.headers_mut().append(header::SET_COOKIE, clear_named("oauth"));
            response.headers_mut().append(header::SET_COOKIE, clear_named("signup"));
            response.headers_mut().append(header::SET_COOKIE, clear_named("remember"));
            response.headers_mut().append(header::SET_COOKIE, clear_named("pending"));
            response
        }
        store::AuthFinish::Sent(_) => redirect("/login?error=google"),
        store::AuthFinish::NeedPhone(_, pending) => {
            let mut response = redirect("/verify-phone");
            response.headers_mut().append(header::SET_COOKIE, named_cookie(&app, "pending", &pending, 15 * 60));
            response.headers_mut().append(header::SET_COOKIE, clear_named("oauth"));
            response.headers_mut().append(header::SET_COOKIE, clear_named("signup"));
            response
        }
    }
}

fn auth_response(app: &App, done: store::AuthFinish, remember: bool) -> Response {
    match done {
        store::AuthFinish::Session(body, token) => {
            let mut response = Json(body).into_response();
            response.headers_mut().append(header::SET_COOKIE, session_cookie(app, &token, remember));
            response.headers_mut().append(header::SET_COOKIE, clear_named("pending"));
            response
        }
        store::AuthFinish::NeedPhone(body, pending) => {
            let mut response = Json(body).into_response();
            response.headers_mut().append(header::SET_COOKIE, named_cookie(app, "pending", &pending, 15 * 60));
            response
        }
        store::AuthFinish::Sent(body) => Json(body).into_response(),
    }
}

fn redirect(url: &str) -> Response {
    let mut response = StatusCode::FOUND.into_response();
    if let Ok(value) = HeaderValue::from_str(url) {
        response.headers_mut().insert(header::LOCATION, value);
    }
    response
}

fn query_value(query: &str, name: &str) -> String {
    for pair in query.split('&') {
        let Some((key, value)) = pair.split_once('=') else { continue };
        if key == name {
            return urlencoding_decode(value);
        }
    }
    String::new()
}

fn urlencoding_decode(value: &str) -> String {
    let mut out = Vec::new();
    let bytes = value.as_bytes();
    let mut index = 0;
    while index < bytes.len() {
        match bytes[index] {
            b'+' => out.push(b' '),
            b'%' if index + 2 < bytes.len() => {
                let hex = &value[index + 1..index + 3];
                if let Ok(byte) = u8::from_str_radix(hex, 16) {
                    out.push(byte);
                    index += 3;
                    continue;
                }
                out.push(bytes[index]);
            }
            byte => out.push(byte),
        }
        index += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

async fn logout(State(app): State<std::sync::Arc<App>>, headers: HeaderMap) -> ApiResult<Response> {
    limited(&app, &headers, "logout", "", 30, Duration::from_secs(600))?;
    let token = session_of(&headers, &app.cookie).unwrap_or_default();
    let actor = session_of(&headers, "impersonator").unwrap_or_default();
    let body = app.store.logout(&token)?;
    if !actor.is_empty() && actor != token {
        app.store.logout(&actor)?;
    }
    let mut response = Json(body).into_response();
    response.headers_mut().append(header::SET_COOKIE, clear_cookie(&app));
    response.headers_mut().append(header::SET_COOKIE, clear_named("impersonator"));
    Ok(response)
}

async fn me(State(app): State<std::sync::Arc<App>>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "read", "", 600, Duration::from_secs(600))?;
    Ok(Json(app.store.me(session_of(&headers, &app.cookie).as_deref(), session_of(&headers, "impersonator").as_deref())?))
}

async fn save_me(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Body(body): Body) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "profile", "", 20, Duration::from_secs(600))?;
    Ok(Json(app.store.save_profile(&require_session(&app, &headers)?, &body)?))
}

async fn step_up(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Body(body): Body) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "step-up", "", 30, Duration::from_secs(600))?;
    Ok(Json(app.store.step_up(&require_session(&app, &headers)?, &body)?))
}

async fn events(State(app): State<std::sync::Arc<App>>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "read", "", 600, Duration::from_secs(600))?;
    Ok(Json(app.store.events()?))
}

async fn event(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(event_id): Path<String>) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "read", "", 600, Duration::from_secs(600))?;
    Ok(Json(app.store.event(&event_id, session_of(&headers, &app.cookie).as_deref())?))
}

async fn event_image(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(event_id): Path<String>) -> Response {
    if limited(&app, &headers, "read", "", 600, Duration::from_secs(600)).is_err() {
        return ApiError::rate().into_response();
    }
    match app.store.cover_file(&event_id, session_of(&headers, &app.cookie).as_deref()) {
        Ok(file) => cover_response(&headers, file),
        Err(error) => error.into_response(),
    }
}

fn cover_response(headers: &HeaderMap, file: crate::store::CoverFile) -> Response {
    let etag = file_etag(&file.path);
    let cache = HeaderValue::from_static(if file.public { "public, max-age=300, must-revalidate" } else { "private, max-age=30" });
    if let Some(tag) = etag.as_deref() {
        if none_match(headers, tag) {
            let mut response = StatusCode::NOT_MODIFIED.into_response();
            response.headers_mut().insert(header::CACHE_CONTROL, cache);
            if let Ok(value) = HeaderValue::from_str(tag) {
                response.headers_mut().insert(header::ETAG, value);
            }
            return response;
        }
    }
    match std::fs::read(&file.path) {
        Ok(bytes) => {
            let mut response = (StatusCode::OK, bytes).into_response();
            if let Ok(value) = HeaderValue::from_str(file.mime) {
                response.headers_mut().insert(header::CONTENT_TYPE, value);
            }
            response.headers_mut().insert(header::CACHE_CONTROL, cache);
            if let Some(tag) = etag.as_deref() {
                if let Ok(value) = HeaderValue::from_str(tag) {
                    response.headers_mut().insert(header::ETAG, value);
                }
            }
            response
        }
        Err(_) => ApiError::new(StatusCode::NOT_FOUND, "This event has no image.").into_response(),
    }
}

fn file_etag(path: &std::path::Path) -> Option<String> {
    let meta = std::fs::metadata(path).ok()?;
    let stamp = meta.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_secs();
    Some(format!("\"{:x}-{:x}\"", meta.len(), stamp))
}

fn none_match(headers: &HeaderMap, etag: &str) -> bool {
    let Some(value) = headers.get(header::IF_NONE_MATCH).and_then(|item| item.to_str().ok()) else { return false };
    value.split(',').any(|part| {
        let part = part.trim();
        part == "*" || part == etag
    })
}

async fn organizer_event_image(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(event_id): Path<String>, bytes: Bytes) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "organizer-update", "", 20, Duration::from_secs(600))?;
    Ok(Json(app.store.save_event_image(&require_session(&app, &headers)?, &event_id, &bytes)?))
}

async fn admin_event_image(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(event_id): Path<String>, bytes: Bytes) -> ApiResult<Json<Value>> {
    limited_admin(&app, &headers, "admin-write", 30)?;
    Ok(Json(app.store.save_event_image(&require_session(&app, &headers)?, &event_id, &bytes)?))
}

async fn screen(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Body(body): Body) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "screen", "", 30, Duration::from_secs(600))?;
    Ok(Json(app.store.screen(&require_session(&app, &headers)?, &body)?))
}

async fn create_hold(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Body(body): Body) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "hold", "", 20, Duration::from_secs(600))?;
    Ok(Json(app.store.create_hold(&require_session(&app, &headers)?, &body)?))
}

async fn get_hold(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(hold_id): Path<String>) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "read", "", 600, Duration::from_secs(600))?;
    Ok(Json(app.store.get_hold(&require_session(&app, &headers)?, &hold_id)?))
}

async fn cancel_hold(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(hold_id): Path<String>) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "hold", "", 20, Duration::from_secs(600))?;
    Ok(Json(app.store.cancel_hold(&require_session(&app, &headers)?, &hold_id)?))
}

async fn prepare_payment(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(hold_id): Path<String>, Body(body): Body) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "checkout", "", 40, Duration::from_secs(600))?;
    Ok(Json(app.store.prepare_payment(&require_session(&app, &headers)?, &hold_id, &body)?))
}

async fn pay(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(hold_id): Path<String>, Body(body): Body) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "checkout", "", 40, Duration::from_secs(600))?;
    Ok(Json(app.store.pay(&require_session(&app, &headers)?, &hold_id, &body)?))
}

async fn start_gateway(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(hold_id): Path<String>, Body(body): Body) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "checkout", "", 40, Duration::from_secs(600))?;
    Ok(Json(app.store.start_gateway(&require_session(&app, &headers)?, &hold_id, &body)?))
}

async fn confirm_gateway(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(hold_id): Path<String>) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "confirm", "", 240, Duration::from_secs(600))?;
    Ok(Json(app.store.confirm_gateway(&require_session(&app, &headers)?, &hold_id)?))
}

async fn midtrans_notice(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, body: Bytes) -> Response {
    if limited(&app, &headers, "gateway", "", 60, Duration::from_secs(60)).is_err() {
        return StatusCode::TOO_MANY_REQUESTS.into_response();
    }
    match app.store.midtrans_notice(&body) {
        Ok(()) => StatusCode::OK.into_response(),
        Err(error) => error.into_response(),
    }
}

async fn paymenku_notice(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, body: Bytes) -> Response {
    if limited(&app, &headers, "gateway", "", 60, Duration::from_secs(60)).is_err() {
        return StatusCode::TOO_MANY_REQUESTS.into_response();
    }
    let timestamp = headers.get("x-paymenku-timestamp").and_then(|value| value.to_str().ok()).unwrap_or("");
    let signature = headers.get("x-paymenku-signature").and_then(|value| value.to_str().ok()).unwrap_or("");
    match app.store.paymenku_notice(&body, timestamp, signature) {
        Ok(()) => StatusCode::OK.into_response(),
        Err(error) => error.into_response(),
    }
}

async fn retry_hold(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(hold_id): Path<String>) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "checkout", "", 40, Duration::from_secs(600))?;
    Ok(Json(app.store.retry(&require_session(&app, &headers)?, &hold_id)?))
}

async fn wallet(State(app): State<std::sync::Arc<App>>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "read", "", 600, Duration::from_secs(600))?;
    Ok(Json(app.store.wallet(&require_session(&app, &headers)?)?))
}

async fn ticket(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(ticket_id): Path<String>) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "read", "", 600, Duration::from_secs(600))?;
    Ok(Json(app.store.ticket(&require_session(&app, &headers)?, &ticket_id)?))
}

async fn door_code(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(ticket_id): Path<String>) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "door-code", "", 60, Duration::from_secs(60))?;
    Ok(Json(app.store.door_code(&require_session(&app, &headers)?, &ticket_id)?))
}

async fn ticket_proof(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(ticket_id): Path<String>) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "read", "", 600, Duration::from_secs(600))?;
    Ok(Json(app.store.ticket_proof(&require_session(&app, &headers)?, &ticket_id)?))
}

async fn list_ticket(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(ticket_id): Path<String>, Body(body): Body) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "listing", "", 20, Duration::from_secs(600))?;
    Ok(Json(app.store.list_ticket(&require_session(&app, &headers)?, &ticket_id, &body)?))
}

async fn cancel_listing(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(ticket_id): Path<String>) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "listing", "", 20, Duration::from_secs(600))?;
    Ok(Json(app.store.cancel_listing(&require_session(&app, &headers)?, &ticket_id)?))
}

async fn payouts(State(app): State<std::sync::Arc<App>>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "read", "", 600, Duration::from_secs(600))?;
    Ok(Json(app.store.payouts(&require_session(&app, &headers)?)?))
}

async fn save_payout_account(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Body(body): Body) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "listing", "", 20, Duration::from_secs(600))?;
    Ok(Json(app.store.save_payout_account(&require_session(&app, &headers)?, &body)?))
}

async fn organizer_dashboard(State(app): State<std::sync::Arc<App>>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "read", "", 600, Duration::from_secs(600))?;
    Ok(Json(app.store.organizer_dashboard(&require_session(&app, &headers)?)?))
}

async fn organizer_events(State(app): State<std::sync::Arc<App>>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "read", "", 600, Duration::from_secs(600))?;
    Ok(Json(app.store.organizer_list(&require_session(&app, &headers)?)?))
}

async fn create_event(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Body(body): Body) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "organizer-create", "", 10, Duration::from_secs(3600))?;
    Ok(Json(app.store.create_event(&require_session(&app, &headers)?, &body)?))
}

async fn organizer_event(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(event_id): Path<String>) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "read", "", 600, Duration::from_secs(600))?;
    Ok(Json(app.store.organizer_event(&require_session(&app, &headers)?, &event_id)?))
}

async fn patch_event(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(event_id): Path<String>, Body(body): Body) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "organizer-update", "", 20, Duration::from_secs(600))?;
    Ok(Json(app.store.patch_event(&require_session(&app, &headers)?, &event_id, &body)?))
}

async fn publish(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(event_id): Path<String>) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "publish", "", 10, Duration::from_secs(600))?;
    Ok(Json(app.store.publish(&require_session(&app, &headers)?, &event_id)?))
}

async fn overview(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(event_id): Path<String>) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "read", "", 600, Duration::from_secs(600))?;
    Ok(Json(app.store.overview(&require_session(&app, &headers)?, &event_id)?))
}

async fn door_events(State(app): State<std::sync::Arc<App>>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "read", "", 600, Duration::from_secs(600))?;
    Ok(Json(app.store.door_events(&require_session(&app, &headers)?)?))
}

async fn reset_sim(State(app): State<std::sync::Arc<App>>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    if !app.allow_reset {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "Not found."));
    }
    limited(&app, &headers, "reset", "", 5, Duration::from_secs(600))?;
    Ok(Json(app.store.reset()?))
}

async fn open_doors(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(event_id): Path<String>) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "door-open", "", 30, Duration::from_secs(600))?;
    Ok(Json(app.store.open_doors(&require_session(&app, &headers)?, &event_id)?))
}

async fn scan(State(app): State<std::sync::Arc<App>>, headers: HeaderMap, Path(event_id): Path<String>, Body(body): Body) -> ApiResult<Json<Value>> {
    limited(&app, &headers, "scan", "", 60, Duration::from_secs(60))?;
    Ok(Json(app.store.scan(&require_session(&app, &headers)?, &event_id, &body)?))
}

fn load_env_file() {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(".env");
    let Ok(text) = std::fs::read_to_string(path) else { return };
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') { continue; }
        let Some((key, value)) = line.split_once('=') else { continue };
        if env::var(key).is_err() {
            env::set_var(key, value.trim());
        }
    }
}
