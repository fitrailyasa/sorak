use std::collections::HashMap;
use std::str::FromStr;
use std::sync::Arc;

use axum::http::StatusCode;
use chrono::{DateTime, Datelike, SecondsFormat, Utc};
use crate::db::{self, params, Connection, OptionalExtension, Row};
use serde_json::{json, Value};
use sorak::state::{self, escrow_pda, token_pda};
use sorak::Pubkey;
use uuid::Uuid;

use crate::chain::{self, person_key};
use crate::error::{ApiError, ApiResult};
use crate::otp::{self, OtpSender};

pub struct CoverFile {
    pub path: std::path::PathBuf,
    pub mime: &'static str,
    pub public: bool,
}

pub struct Store {
    conn: std::sync::Mutex<Connection>,
    database: String,
    otp: Arc<dyn OtpSender>,
    organizers: Vec<String>,
    doors: Vec<String>,
    ledger: Option<std::sync::Arc<sorak::svm::Ledger>>,
    gate: crate::gate::Gate,
}

#[derive(Clone)]
struct Person {
    id: String,
    phone: String,
    email: String,
    display_name: String,
    identity_verified: bool,
    step_up: bool,
    email_verified: bool,
    phone_verified: bool,
    google_sub: String,
    roles: Vec<String>,
}

#[derive(Clone)]
struct EventRow {
    id: String,
    organizer_id: String,
    name: String,
    description: String,
    venue: String,
    start: String,
    end: String,
    door_time: String,
    artwork: String,
    sale_open: String,
    sale_close: String,
    status: String,
}

#[derive(Clone)]
struct ClassRow {
    id: String,
    event_id: String,
    name: String,
    quantity: i64,
    face_price: i64,
    per_person_limit: i64,
    resale_allowed: bool,
    cap_percent: Option<i64>,
    issued_count: i64,
}

#[derive(Clone)]
struct TicketRow {
    id: String,
    ticket_number: String,
    class_id: String,
    event_id: String,
    seat: u32,
    state: String,
    holder_id: Option<String>,
    held_for_id: Option<String>,
    mint_address: String,
    escrow_address: String,
    token_account: String,
    listing_price: Option<i64>,
    hold_id: Option<String>,
    settled_hold: Option<String>,
    hold_origin: u8,
    primary_done: bool,
}

#[derive(Clone)]
struct HoldRow {
    id: String,
    person_id: String,
    class_id: String,
    amount: i64,
    status: String,
    kind: String,
    expires_at: String,
    ticket_ids: Vec<String>,
    mode: String,
    platform_fee: i64,
}

pub enum AuthFinish {
    Session(Value, String),
    NeedPhone(Value, String),
    Sent(Value),
}

impl Store {
    pub fn new(database: impl Into<String>, conn: Connection, organizers: Vec<String>, doors: Vec<String>, otp: Arc<dyn OtpSender>) -> Self {
        Self { conn: std::sync::Mutex::new(conn), database: database.into(), otp, organizers, doors, ledger: None, gate: crate::gate::Gate::open() }
    }

    pub fn chain_account(&self, address: &str) -> Result<Option<sorak::svm::ChainAccount>, String> {
        let ledger = self.ledger.clone().ok_or_else(|| "Mint ledger is not running.".to_string())?;
        let key = address.parse::<Pubkey>().map_err(|_| "Address is not a public key.".to_string())?;
        let read = || ledger.account(key);
        if tokio::runtime::Handle::try_current().is_ok() {
            tokio::task::block_in_place(read)
        } else {
            read()
        }
    }

    pub fn chain_blockhash(&self) -> Result<String, String> {
        let ledger = self.ledger.clone().ok_or_else(|| "Mint ledger is not running.".to_string())?;
        let read = || ledger.latest_blockhash();
        if tokio::runtime::Handle::try_current().is_ok() {
            tokio::task::block_in_place(read)
        } else {
            read()
        }
    }

    pub fn set_ledger(&mut self, ledger: std::sync::Arc<sorak::svm::Ledger>) {
        self.ledger = Some(ledger);
    }

    pub fn mint_saved(&self) -> ApiResult<()> {
        let Some(ledger) = self.ledger.clone() else { return Ok(()) };
        let jobs = self.with(|conn| {
            let stmt = conn.prepare("SELECT id, event_id, face_price, quantity, resale_allowed, cap_percent, issued_count FROM classes WHERE issued_count > 0").map_err(db_err)?;
            let rows = stmt.query_map(params![], |row| {
                Ok((
                    row.get::<String>(0)?,
                    row.get::<String>(1)?,
                    row.get::<i64>(2)?,
                    row.get::<i64>(3)?,
                    row.get::<i64>(4)? == 1,
                    row.get::<Option<i64>>(5)?,
                    row.get::<i64>(6)?,
                ))
            }).map_err(db_err)?.collect::<Result<Vec<_>, _>>().map_err(db_err)?;
            Ok(rows)
        })?;
        for (id, event_id, face, quantity, resale, cap, issued) in jobs {
            println!("minting {issued} tickets for {id}");
            let class = ClassRow {
                id, event_id, name: String::new(), quantity, face_price: face, per_person_limit: 1,
                resale_allowed: resale, cap_percent: cap, issued_count: issued,
            };
            ledger.issue(&mint_job(&class.event_id, &class, issued as u32)).map_err(|error| ApiError::new(StatusCode::BAD_GATEWAY, format!("The ticket could not be minted: {error}")))?;
        }
        Ok(())
    }

    pub fn sync_saved(&self) -> ApiResult<()> {
        let Some(ledger) = self.ledger.clone() else { return Ok(()) };
        let tickets = self.with(|conn| {
            let stmt = conn.prepare("SELECT id, ticket_number, class_id, event_id, seat, state, holder_id, held_for_id, mint_address, escrow_address, token_account, listing_price, hold_id, settled_hold, hold_origin, primary_done FROM tickets WHERE state != 'issued'").map_err(db_err)?;
            let rows = stmt.query_map(params![], read_ticket).map_err(db_err)?;
            rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
        })?;
        for ticket in tickets {
            println!("recording {} as {}", ticket.ticket_number, ticket.state);
            catch_up(&ledger, &ticket)?;
        }
        Ok(())
    }

    pub fn seed_if_empty(&self) -> ApiResult<()> {
        self.with(|conn| {
            let events: i64 = conn.query_row("SELECT COUNT(*) FROM events", params![], |row| row.get(0)).map_err(db_err)?;
            let people: i64 = conn.query_row("SELECT COUNT(*) FROM people", params![], |row| row.get(0)).map_err(db_err)?;
            if events == 0 && people == 0 {
                crate::seed::apply(conn).map_err(db_err)?;
            } else {
                crate::seed::logins(conn).map_err(db_err)?;
            }
            backfill_transactions(conn)?;
            Ok(())
        })
    }

    pub fn reset(&self) -> ApiResult<Value> {
        self.with(|conn| {
            conn.execute_batch(
                "DELETE FROM payouts; DELETE FROM payout_accounts; DELETE FROM transaction_history; DELETE FROM payments; DELETE FROM attempts; DELETE FROM history; DELETE FROM holds; DELETE FROM tickets; DELETE FROM classes; DELETE FROM events; DELETE FROM otps; DELETE FROM pending; DELETE FROM sessions; DELETE FROM people;",
            ).map_err(db_err)?;
            crate::seed::apply(conn).map_err(db_err)?;
            Ok(json!({ "reset": true }))
        })
    }

    fn with<T>(&self, f: impl FnOnce(&mut Connection) -> ApiResult<T>) -> ApiResult<T> {
        let mut conn = self.conn.lock().expect("database");
        if conn.ping().is_err() {
            *conn = db::open(&self.database).map_err(db_err)?;
        }
        f(&mut conn)
    }

    pub fn register(&self, body: &Value) -> ApiResult<AuthFinish> {
        let name = require_name(body.get("displayName"))?;
        let email = clean_email(body.get("email").and_then(Value::as_str).unwrap_or(""))?;
        let phone = clean_phone(body.get("phone").and_then(Value::as_str).unwrap_or(""))?;
        let password = clean_password(body.get("password").and_then(Value::as_str).unwrap_or(""))?;
        let role = signup_role(body.get("role"))?;
        let hash = otp::hash_password(&password);
        self.with(|conn| {
            save_person(conn, &name, &email, &phone, &hash, role, &self.organizers, &self.doors)
        })?;
        self.send_code("email", &email)?;
        Ok(AuthFinish::Sent(json!({ "sent": true })))
    }

    pub fn login(&self, email: &str, password: &str) -> ApiResult<AuthFinish> {
        let email = clean_email(email)?;
        let password = clean_password(password)?;
        self.with(|conn| {
            let person = load_person_email(conn, &email)?.ok_or_else(|| ApiError::new(StatusCode::UNAUTHORIZED, "Email or password is wrong."))?;
            let stored: Option<String> = conn.query_row("SELECT password_hash FROM people WHERE id = ?1", params![person.id], |row| row.get(0)).map_err(db_err)?;
            if !otp::password_matches(stored.as_deref().unwrap_or(""), &password) {
                return Err(ApiError::new(StatusCode::UNAUTHORIZED, "Email or password is wrong."));
            }
            if !row_on(conn, "people", &person.id)? {
                return Err(ApiError::new(StatusCode::FORBIDDEN, "This account is disabled."));
            }
            if !person.email_verified {
                return Err(ApiError::code(StatusCode::CONFLICT, "Verify the email first.", "verify-email"));
            }
            let session = issue_session(conn, &person.id)?;
            Ok(AuthFinish::Session(json!({ "person": person_view(&person), "needPhone": false }), session))
        })
    }

    pub fn resend_signup_code(&self, email: &str) -> ApiResult<Value> {
        let email = clean_email(email)?;
        self.with(|conn| {
            let person = load_person_email(conn, &email)?.ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "Register first."))?;
            if person.email_verified {
                return Err(ApiError::new(StatusCode::CONFLICT, "This email is already verified. Sign in."));
            }
            Ok(())
        })?;
        self.send_code("email", &email)?;
        Ok(json!({ "sent": true }))
    }

    pub fn request_email_code(&self, email: &str) -> ApiResult<Value> {
        let email = clean_email(email)?;
        self.with(|conn| {
            let person = load_person_email(conn, &email)?.ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "Register first."))?;
            if !person.email_verified {
                return Err(ApiError::new(StatusCode::CONFLICT, "Verify the email first."));
            }
            Ok(())
        })?;
        self.send_code("email", &email)?;
        Ok(json!({ "sent": true }))
    }

    pub fn verify_email(&self, email: &str, code: &str) -> ApiResult<AuthFinish> {
        let email = clean_email(email)?;
        self.with(|conn| {
            with_otp(conn, "email", &email, code, |tx| {
                tx.execute("UPDATE people SET email_verified = 1 WHERE email = ?1", params![email]).map_err(db_err)?;
                let person = load_person_email(tx, &email)?.ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "Account not found."))?;
                finish_auth(tx, &person)
            })
        })
    }

    pub fn request_phone_code(&self, pending_id: &str, phone: &str) -> ApiResult<Value> {
        let phone = clean_phone(phone)?;
        let target = self.with(|conn| {
            let person = pending_person(conn, pending_id)?;
            if !person.email_verified {
                return Err(ApiError::new(StatusCode::CONFLICT, "Verify the email first."));
            }
            if let Some(owner) = load_person_phone(conn, &phone)? {
                if owner.id != person.id {
                    return Err(ApiError::new(StatusCode::CONFLICT, "This phone number is already in use."));
                }
            }
            if person.phone != phone {
                let roles = merge_phone_roles(&person.roles, &phone, &self.organizers, &self.doors);
                conn.execute("UPDATE people SET phone = ?1, roles = ?2 WHERE id = ?3", params![phone, roles.join(","), person.id]).map_err(db_err)?;
            }
            Ok(phone)
        })?;
        self.send_code("phone", &target)?;
        Ok(json!({ "sent": true }))
    }

    pub fn verify_phone(&self, pending_id: &str, phone: &str, code: &str) -> ApiResult<AuthFinish> {
        let phone = clean_phone(phone)?;
        self.with(|conn| {
            let person = pending_person(conn, pending_id)?;
            if person.phone != phone {
                return Err(ApiError::new(StatusCode::BAD_REQUEST, "This phone number does not match the one the code was sent to."));
            }
            with_otp(conn, "phone", &phone, code, |tx| {
                let roles = merge_phone_roles(&person.roles, &phone, &self.organizers, &self.doors);
                tx.execute("UPDATE people SET phone_verified = 1, roles = ?1 WHERE id = ?2", params![roles.join(","), person.id]).map_err(db_err)?;
                tx.execute("DELETE FROM pending WHERE id = ?1", params![pending_id]).map_err(db_err)?;
                let person = load_person(tx, &person.id)?.ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "Account not found."))?;
                let session = issue_session(tx, &person.id)?;
                Ok(AuthFinish::Session(json!({ "person": person_view(&person) }), session))
            })
        })
    }

    pub fn pending(&self, pending_id: &str) -> ApiResult<Value> {
        self.with(|conn| {
            let person = pending_person(conn, pending_id)?;
            Ok(json!({
                "email": person.email,
                "phone": person.phone,
                "displayName": person.display_name,
                "emailVerified": person.email_verified,
                "phoneVerified": person.phone_verified
            }))
        })
    }

    pub fn finish_google(&self, sub: &str, email: &str, name: &str, role: &str) -> ApiResult<AuthFinish> {
        let email = clean_email(email)?;
        let sub = sub.trim();
        if sub.is_empty() || sub.len() > 255 {
            return Err(ApiError::new(StatusCode::BAD_REQUEST, "The Google account is not valid."));
        }
        self.with(|conn| {
            let tx = conn.unchecked_transaction().map_err(db_err)?;
            let by_sub = load_person_google(&tx, sub)?;
            let by_email = load_person_email(&tx, &email)?;
            let person = if let Some(person) = by_sub {
                if !person.email.is_empty() && person.email != email {
                    tx.execute("UPDATE people SET email = ?1, email_verified = 1 WHERE id = ?2", params![email, person.id]).map_err(db_err)?;
                } else {
                    tx.execute("UPDATE people SET email_verified = 1 WHERE id = ?1", params![person.id]).map_err(db_err)?;
                }
                load_person(&tx, &person.id)?.unwrap()
            } else if let Some(person) = by_email {
                if !person.google_sub.is_empty() && person.google_sub != sub {
                    return Err(ApiError::new(StatusCode::CONFLICT, "This email is already linked to another Google account."));
                }
                tx.execute("UPDATE people SET google_sub = ?1, email_verified = 1 WHERE id = ?2", params![sub, person.id]).map_err(db_err)?;
                load_person(&tx, &person.id)?.unwrap()
            } else {
                let id = Uuid::new_v4().to_string();
                let display = if (2..=80).contains(&name.chars().count()) { name.to_string() } else { String::new() };
                let choice = if role == "organizer" { "organizer" } else { "buyer" };
                let roles = signup_roles(&tx, "", choice, &self.organizers, &self.doors)?.join(",");
                tx.execute(
                    "INSERT INTO people (id, phone, display_name, identity_verified, step_up, roles, email, email_verified, phone_verified, google_sub) VALUES (?1,NULL,?2,0,0,?3,?4,1,0,?5)",
                    params![id, display, roles, email, sub],
                ).map_err(db_err)?;
                load_person(&tx, &id)?.unwrap()
            };
            let done = finish_auth(&tx, &person)?;
            tx.commit().map_err(db_err)?;
            Ok(done)
        })
    }

    fn send_code(&self, channel: &str, target: &str) -> ApiResult<()> {
        let code = otp::random_code();
        let hash = otp::code_hash(target, &code);
        self.with(|conn| {
            let expires = (Utc::now() + chrono::Duration::minutes(5)).to_rfc3339();
            conn.execute(
                "INSERT INTO otps (channel, target, code_hash, expires_at, attempts) VALUES (?1, ?2, ?3, ?4, 0) ON DUPLICATE KEY UPDATE code_hash = VALUES(code_hash), expires_at = VALUES(expires_at), attempts = 0",
                params![channel, target, hash, expires],
            ).map_err(db_err)?;
            Ok(())
        })?;
        let smtp = if channel == "email" { self.smtp_creds().ok().flatten() } else { None };
        let twilio = if channel == "phone" { self.twilio_creds().ok().flatten() } else { None };
        let local = || {
            if tokio::runtime::Handle::try_current().is_ok() {
                tokio::task::block_in_place(|| deliver(self.otp.as_ref(), channel, target, &code))
            } else {
                deliver(self.otp.as_ref(), channel, target, &code)
            }
        };
        let sent = if let Some(mail) = smtp {
            let send = || otp::send_smtp(&mail, target, &code);
            let mailed = if tokio::runtime::Handle::try_current().is_ok() { tokio::task::block_in_place(send) } else { send() };
            match mailed {
                Ok(()) => Ok(()),
                Err(error) => {
                    eprintln!("otp smtp failed, code kept locally: {error}");
                    local()
                }
            }
        } else if let Some((sid, token, from)) = twilio {
            let send = || otp::send_twilio(&sid, &token, &from, target, &code);
            if tokio::runtime::Handle::try_current().is_ok() { tokio::task::block_in_place(send) } else { send() }
        } else {
            local()
        };
        if let Err(error) = sent {
            let _ = self.with(|conn| {
                conn.execute("DELETE FROM otps WHERE channel = ?1 AND target = ?2 AND code_hash = ?3", params![channel, target, hash]).map_err(db_err)?;
                Ok(())
            });
            eprintln!("otp send failed: {error}");
            return Err(ApiError::new(StatusCode::BAD_GATEWAY, "The code could not be sent. Try again."));
        }
        Ok(())
    }

    pub fn public_settings(&self) -> ApiResult<Value> {
        self.with(|conn| {
            let site = ensure_site(conn)?;
            let (has_logo, has_favicon) = brand_flags();
            Ok(json!({
                "title": site.title,
                "description": site.description,
                "otpEnabled": site.otp_enabled,
                "googleEnabled": !site.google["clientId"].as_str().unwrap_or("").trim().is_empty() && !site.google["clientSecret"].as_str().unwrap_or("").trim().is_empty(),
                "paymentProvider": crate::payments::active(&site.payment),
                "paymentReady": crate::payments::ready(&site.payment),
                "hasLogo": has_logo,
                "hasFavicon": has_favicon,
                "logoVersion": brand_version("logo.webp"),
                "faviconVersion": brand_version("favicon.ico"),
                "downloadUrl": site.download_url,
                "social": site.social
            }))
        })
    }

    pub fn google_from_db(&self) -> ApiResult<Option<crate::google::Config>> {
        self.with(|conn| {
            let site = ensure_site(conn)?;
            let id = site.google["clientId"].as_str().unwrap_or("").trim().to_string();
            let secret = site.google["clientSecret"].as_str().unwrap_or("").trim().to_string();
            let redirect = site.google["redirectUri"].as_str().unwrap_or("").trim().to_string();
            if id.is_empty() || secret.is_empty() {
                return Ok(None);
            }
            let redirect = if redirect.is_empty() { "http://localhost:3000/api/auth/google/callback".into() } else { redirect };
            Ok(Some(crate::google::Config { client_id: id, client_secret: secret, redirect_uri: redirect }))
        })
    }

    pub fn admin_settings(&self, session: &str) -> ApiResult<Value> {
        let fallback = self.gate.clone();
        self.with(|conn| {
            require_any(conn, session, SETTINGS_ACTIONS)?;
            let site = ensure_site(conn)?;
            Ok(settings_view(&site, &fallback))
        })
    }

    pub fn save_logo(&self, session: &str, bytes: &[u8]) -> ApiResult<Value> {
        self.with(|conn| {
            require_any(conn, session, &["edit-settings"])?;
            Ok(())
        })?;
        let webp = encode_logo(bytes)?;
        write_brand("logo.webp", &webp)?;
        Ok(json!({ "hasLogo": true }))
    }

    pub fn save_favicon(&self, session: &str, bytes: &[u8]) -> ApiResult<Value> {
        self.with(|conn| {
            require_any(conn, session, &["edit-settings"])?;
            Ok(())
        })?;
        let icon = encode_favicon(bytes)?;
        write_brand("favicon.ico", &icon)?;
        Ok(json!({ "hasFavicon": true }))
    }

    pub fn brand_bytes(&self, name: &str) -> ApiResult<Vec<u8>> {
        let file = match name {
            "logo" => "logo.webp",
            "favicon" => "favicon.ico",
            _ => return Err(ApiError::new(StatusCode::NOT_FOUND, "No image yet.")),
        };
        std::fs::read(brand_dir().join(file)).map_err(|_| ApiError::new(StatusCode::NOT_FOUND, "No image yet."))
    }

    pub fn save_settings(&self, session: &str, body: &Value) -> ApiResult<Value> {
        let title = admin_text(body.get("title"), "Title is required.", 80)?;
        let description = admin_text(body.get("description"), "Description is required.", 400)?;
        let download_url = download_link(body.get("downloadUrl"))?;
        let social = social_links(body.get("social"))?;
        let otp_on = body.get("otpEnabled").and_then(Value::as_bool).unwrap_or(false);
        let google = object_text(body.get("google"), &["clientId", "clientSecret", "redirectUri"])?;
        let twilio = object_text(body.get("twilio"), &["accountSid", "authToken", "from"])?;
        let smtp = smtp_settings(body.get("smtp"))?;
        let payment = crate::payments::normalize(body.get("payment"))?;
        let chain_body = body.get("chain").cloned();
        let fallback = self.gate.clone();
        let redirect = google.get("redirectUri").and_then(Value::as_str).unwrap_or("");
        if !redirect.is_empty() && (!redirect.starts_with("https://") && !redirect.starts_with("http://") || redirect.contains(' ')) {
            return Err(ApiError::new(StatusCode::BAD_REQUEST, "Redirect URL is not valid."));
        }
        self.with(|conn| {
            require_any(conn, session, &["edit-settings"])?;
            let previous = ensure_site(conn)?;
            let chain = chain_settings(chain_body.as_ref(), &previous.chain)?;
            conn.execute(
                "UPDATE settings SET title = ?1, description = ?2, google_json = ?3, twilio_json = ?4, otp_enabled = ?5, payment_json = ?6, download_url = ?7, social_json = ?8, smtp_json = ?9, chain_json = ?10, updated_at = ?11 WHERE id = 'site'",
                params![title, description, google.to_string(), twilio.to_string(), i64::from(otp_on), payment.to_string(), download_url, social.to_string(), smtp.to_string(), chain.to_string(), now_stamp()],
            ).map_err(db_err)?;
            let site = ensure_site(conn)?;
            Ok(settings_view(&site, &fallback))
        })
    }

    pub fn admin_users(&self, session: &str, q: &str, role: &str, page: &str, page_size: &str) -> ApiResult<Value> {
        let (q, page, page_size) = list_page(q, page, page_size)?;
        self.with(|conn| {
            require_any(conn, session, USER_ACTIONS)?;
            let roles = selected_roles(conn, role)?;
            let (limit, offset) = page_window(page, page_size)?;
            let pattern = like_contains(&q);
            let match_sql = role_match_sql(roles.len());
            let where_sql = format!("(LOWER(display_name) LIKE ?1 OR LOWER(IFNULL(email, '')) LIKE ?1 OR LOWER(IFNULL(phone, '')) LIKE ?1) AND {match_sql}");
            let total: i64 = conn.query_row(
                &format!("SELECT COUNT(*) FROM people WHERE {where_sql}"),
                people_params(&pattern, &roles),
                |row| row.get(0),
            ).map_err(db_err)?;
            let stmt = conn.prepare(&format!(
                "SELECT {PERSON_COLUMNS} FROM people WHERE {where_sql} ORDER BY display_name, id LIMIT {limit} OFFSET {offset}"
            )).map_err(db_err)?;
            let people = stmt.query_map(people_params(&pattern, &roles), read_person).map_err(db_err)?.collect::<Result<Vec<_>, _>>().map_err(db_err)?;
            let mut users = Vec::new();
            for person in &people {
                let mut view = person_view(person);
                view["enabled"] = json!(row_on(conn, "people", &person.id)?);
                users.push(view);
            }
            Ok(json!({ "users": users, "page": page, "pageSize": page_size, "total": total }))
        })
    }

    pub fn impersonate(&self, actor: &str, person_id: &str) -> ApiResult<Value> {
        admin_id(person_id)?;
        self.with(|conn| {
            require_any(conn, actor, &["impersonate-user"])?;
            let person = load_person(conn, person_id)?.ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "User not found."))?;
            let token = issue_session(conn, &person.id)?;
            Ok(json!({ "person": person_view(&person), "impersonating": true, "token": token }))
        })
    }

    pub fn stop_impersonation(&self, actor: &str, current: &str) -> ApiResult<Value> {
        self.with(|conn| {
            let admin = require_any(conn, actor, &["impersonate-user", "admin.users"])?;
            if !current.is_empty() && current != actor {
                conn.execute("DELETE FROM sessions WHERE id = ?1", params![current]).map_err(db_err)?;
            }
            Ok(json!({ "person": person_view(&admin), "impersonating": false }))
        })
    }

    pub fn create_user(&self, session: &str, body: &Value) -> ApiResult<Value> {
        let name = admin_text(body.get("displayName"), "Name is required.", 80)?;
        let email = admin_email(body.get("email").and_then(Value::as_str).unwrap_or(""))?;
        let phone = admin_phone(body.get("phone").and_then(Value::as_str).unwrap_or(""))?;
        let password = admin_password(body.get("password").and_then(Value::as_str).unwrap_or(""))?;
        self.with(|conn| {
            require_any(conn, session, &["create-user"])?;
            let roles = user_roles(conn, body.get("roles"))?;
            if load_person_email(conn, &email)?.is_some() {
                return Err(ApiError::new(StatusCode::CONFLICT, "Email is already in use."));
            }
            if load_person_phone(conn, &phone)?.is_some() {
                return Err(ApiError::new(StatusCode::CONFLICT, "Phone is already in use."));
            }
            let id = Uuid::new_v4().to_string();
            let hash = otp::hash_password(&password);
            conn.execute(
                "INSERT INTO people (id, phone, display_name, identity_verified, step_up, roles, email, email_verified, phone_verified, password_hash) VALUES (?1,?2,?3,0,0,?4,?5,1,1,?6)",
                params![id, phone, name, roles.join(","), email, hash],
            ).map_err(db_err)?;
            let person = load_person(conn, &id)?.ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "User not found."))?;
            Ok(json!({ "person": person_view(&person) }))
        })
    }

    pub fn save_user(&self, session: &str, person_id: &str, body: &Value) -> ApiResult<Value> {
        admin_id(person_id)?;
        let name = admin_text(body.get("displayName"), "Name is required.", 80)?;
        let email = admin_email(body.get("email").and_then(Value::as_str).unwrap_or(""))?;
        let phone = admin_phone(body.get("phone").and_then(Value::as_str).unwrap_or(""))?;
        let password = body.get("password").and_then(Value::as_str).unwrap_or("").trim().to_string();
        if !password.is_empty() {
            admin_password(&password)?;
        }
        self.with(|conn| {
            require_any(conn, session, &["edit-user"])?;
            let current = load_person(conn, person_id)?.ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "User not found."))?;
            let roles = user_roles(conn, body.get("roles"))?;
            if current.roles.iter().any(|role| role == "admin") && !roles.iter().any(|role| role == "admin") && admin_count(conn)? <= 1 {
                return Err(ApiError::new(StatusCode::CONFLICT, "Keep at least one admin."));
            }
            if load_person_email(conn, &email)?.is_some_and(|other| other.id != current.id) {
                return Err(ApiError::new(StatusCode::CONFLICT, "Email is already in use."));
            }
            if load_person_phone(conn, &phone)?.is_some_and(|other| other.id != current.id) {
                return Err(ApiError::new(StatusCode::CONFLICT, "Phone is already in use."));
            }
            let joined = roles.join(",");
            if password.is_empty() {
                conn.execute("UPDATE people SET display_name = ?1, email = ?2, phone = ?3, roles = ?4 WHERE id = ?5", params![name, email, phone, joined, person_id]).map_err(db_err)?;
            } else {
                let hash = otp::hash_password(&password);
                conn.execute("UPDATE people SET display_name = ?1, email = ?2, phone = ?3, roles = ?4, password_hash = ?5 WHERE id = ?6", params![name, email, phone, joined, hash, person_id]).map_err(db_err)?;
            }
            let person = load_person(conn, person_id)?.unwrap_or(current);
            Ok(json!({ "person": person_view(&person) }))
        })
    }

    pub fn set_user_active(&self, session: &str, person_id: &str, active: bool) -> ApiResult<Value> {
        admin_id(person_id)?;
        self.with(|conn| {
            let actor = require_any(conn, session, &["edit-user"])?;
            let person = load_person(conn, person_id)?.ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "User not found."))?;
            if !active && actor.id == person.id {
                return Err(ApiError::new(StatusCode::CONFLICT, "You cannot deactivate your own account."));
            }
            let flag = i64::from(active);
            conn.execute("UPDATE people SET email_verified = ?1, phone_verified = CASE WHEN ?1 = 1 THEN 1 ELSE phone_verified END WHERE id = ?2", params![flag, person.id]).map_err(db_err)?;
            if !active {
                conn.execute("DELETE FROM sessions WHERE person_id = ?1", params![person.id]).map_err(db_err)?;
            }
            let person = load_person(conn, &person.id)?.unwrap_or(person);
            Ok(json!({ "person": person_view(&person) }))
        })
    }

    pub fn save_profile(&self, session: &str, body: &Value) -> ApiResult<Value> {
        let name = admin_text(body.get("displayName"), "Name is required.", 80)?;
        let email = admin_email(body.get("email").and_then(Value::as_str).unwrap_or(""))?;
        let phone = admin_phone(body.get("phone").and_then(Value::as_str).unwrap_or(""))?;
        let password = body.get("password").and_then(Value::as_str).unwrap_or("").trim().to_string();
        if !password.is_empty() {
            admin_password(&password)?;
        }
        self.with(|conn| {
            let current = person_by_session(conn, session)?.ok_or_else(|| ApiError::new(StatusCode::UNAUTHORIZED, "Sign in first."))?;
            if load_person_email(conn, &email)?.is_some_and(|other| other.id != current.id) {
                return Err(ApiError::new(StatusCode::CONFLICT, "Email is already in use."));
            }
            if load_person_phone(conn, &phone)?.is_some_and(|other| other.id != current.id) {
                return Err(ApiError::new(StatusCode::CONFLICT, "Phone is already in use."));
            }
            if password.is_empty() {
                conn.execute("UPDATE people SET display_name = ?1, email = ?2, phone = ?3 WHERE id = ?4", params![name, email, phone, current.id]).map_err(db_err)?;
            } else {
                let hash = otp::hash_password(&password);
                conn.execute("UPDATE people SET display_name = ?1, email = ?2, phone = ?3, password_hash = ?4 WHERE id = ?5", params![name, email, phone, hash, current.id]).map_err(db_err)?;
            }
            let person = load_person(conn, &current.id)?.unwrap_or(current);
            Ok(json!({ "person": person_view(&person) }))
        })
    }

    pub fn delete_user(&self, session: &str, person_id: &str) -> ApiResult<Value> {
        admin_id(person_id)?;
        self.with(|conn| {
            require_any(conn, session, &["delete-user"])?;
            remove_user(conn, person_id)?;
            Ok(json!({ "deleted": true }))
        })
    }

    pub fn admin_roles(&self, session: &str, q: &str, permission: &str, page: &str, page_size: &str) -> ApiResult<Value> {
        let (q, page, page_size) = list_page(q, page, page_size)?;
        let permission = permission.trim().to_string();
        if !permission.is_empty() {
            known_permission(&permission)?;
        }
        self.with(|conn| {
            require_any(conn, session, &["view-role", "create-role", "edit-role", "delete-role", "create-user", "edit-user"])?;
            let (limit, offset) = page_window(page, page_size)?;
            let pattern = like_contains(&q);
            let total: i64 = conn.query_row(
                "SELECT COUNT(*) FROM (SELECT role_name FROM permissions WHERE LOWER(role_name) LIKE ?1 GROUP BY role_name HAVING (?2 = '' OR SUM(CASE WHEN permission = ?2 THEN 1 ELSE 0 END) > 0)) roles",
                params![pattern, permission],
                |row| row.get(0),
            ).map_err(db_err)?;
            let stmt = conn.prepare(&format!(
                "SELECT role_name FROM permissions WHERE LOWER(role_name) LIKE ?1 GROUP BY role_name HAVING (?2 = '' OR SUM(CASE WHEN permission = ?2 THEN 1 ELSE 0 END) > 0) ORDER BY role_name LIMIT {limit} OFFSET {offset}"
            )).map_err(db_err)?;
            let names = stmt.query_map(params![pattern, permission], |row| row.get(0)).map_err(db_err)?.collect::<Result<Vec<String>, _>>().map_err(db_err)?;
            let mut roles = Vec::new();
            for name in names {
                roles.push(role_view(conn, &name)?);
            }
            Ok(json!({ "roles": roles, "page": page, "pageSize": page_size, "total": total }))
        })
    }

    pub fn create_role(&self, session: &str, body: &Value) -> ApiResult<Value> {
        let role = role_key(body.get("role").and_then(Value::as_str).unwrap_or(""))?;
        let permissions = permission_set(body.get("permissions"))?;
        guard_admin_permissions(&role, &permissions)?;
        self.with(|conn| {
            require_any(conn, session, &["create-role"])?;
            if role_exists(conn, &role)? {
                return Err(ApiError::new(StatusCode::CONFLICT, "Role already exists."));
            }
            let tx = conn.unchecked_transaction().map_err(db_err)?;
            for permission in &permissions {
                tx.execute("INSERT INTO permissions (role_name, permission, surface) VALUES (?1, ?2, ?3)", params![role, permission, permission_surface(permission)]).map_err(db_err)?;
            }
            tx.execute("INSERT INTO permissions (role_name, permission, surface) VALUES (?1, 'seeded-actions', 'admin')", params![role]).map_err(db_err)?;
            tx.commit().map_err(db_err)?;
            Ok(json!({ "role": role_view(conn, &role)? }))
        })
    }

    pub fn save_role(&self, session: &str, role: &str, body: &Value) -> ApiResult<Value> {
        let role = role_key(role)?;
        let permissions = permission_set(body.get("permissions"))?;
        guard_admin_permissions(&role, &permissions)?;
        self.with(|conn| {
            require_any(conn, session, &["edit-role"])?;
            if !role_exists(conn, &role)? {
                return Err(ApiError::new(StatusCode::NOT_FOUND, "Role not found."));
            }
            let tx = conn.unchecked_transaction().map_err(db_err)?;
            tx.execute("DELETE FROM permissions WHERE role_name = ?1", params![role]).map_err(db_err)?;
            for permission in &permissions {
                tx.execute("INSERT INTO permissions (role_name, permission, surface) VALUES (?1, ?2, ?3)", params![role, permission, permission_surface(permission)]).map_err(db_err)?;
            }
            tx.execute("INSERT INTO permissions (role_name, permission, surface) VALUES (?1, 'seeded-actions', 'admin')", params![role]).map_err(db_err)?;
            tx.commit().map_err(db_err)?;
            Ok(json!({ "role": role_view(conn, &role)? }))
        })
    }

    pub fn delete_role(&self, session: &str, role: &str) -> ApiResult<Value> {
        let role = role_key(role)?;
        self.with(|conn| {
            require_any(conn, session, &["delete-role"])?;
            delete_role_row(conn, &role)?;
            Ok(json!({ "deleted": true }))
        })
    }

    fn smtp_creds(&self) -> ApiResult<Option<otp::SmtpMail>> {
        self.with(|conn| {
            let site = ensure_site(conn)?;
            let host = text_field(&site.smtp, "host");
            let from = text_field(&site.smtp, "from");
            if host.is_empty() || from.is_empty() {
                return Ok(None);
            }
            let encryption = text_field(&site.smtp, "encryption");
            let encryption = if encryption.is_empty() { "starttls".to_string() } else { encryption };
            let parsed: u16 = text_field(&site.smtp, "port").parse().unwrap_or(0);
            let port = if parsed == 0 { if encryption == "tls" { 465 } else { 587 } } else { parsed };
            Ok(Some(otp::SmtpMail {
                host,
                port,
                username: text_field(&site.smtp, "username"),
                password: compact_secret(&text_field(&site.smtp, "password")),
                from,
                encryption,
            }))
        })
    }

    fn twilio_creds(&self) -> ApiResult<Option<(String, String, String)>> {
        self.with(|conn| {
            let site = ensure_site(conn)?;
            let sid = text_field(&site.twilio, "accountSid");
            let token = text_field(&site.twilio, "authToken");
            let from = text_field(&site.twilio, "from");
            if sid.is_empty() || token.is_empty() || from.is_empty() {
                return Ok(None);
            }
            Ok(Some((sid, token, from)))
        })
    }

    pub fn logout(&self, session: &str) -> ApiResult<Value> {
        self.with(|conn| {
            conn.execute("DELETE FROM sessions WHERE id = ?1", params![session]).map_err(db_err)?;
            Ok(json!({ "loggedOut": true }))
        })
    }

    pub fn active_session(&self, session: &str) -> ApiResult<bool> {
        self.with(|conn| Ok(person_by_session(conn, session)?.is_some()))
    }

    pub fn me(&self, session: Option<&str>, actor: Option<&str>) -> ApiResult<Value> {
        self.with(|conn| {
            seed_permissions(conn)?;
            let person = session.and_then(|token| person_by_session(conn, token).ok()).flatten();
            let impersonating = match actor {
                Some(token) => match person_by_session(conn, token)? {
                    Some(admin) => allows(conn, &admin.roles, "impersonate-user")? || allows(conn, &admin.roles, "admin.users")?,
                    None => false,
                },
                None => false,
            };
            let permissions = match &person {
                Some(item) => person_permissions(conn, &item.roles)?,
                None => Vec::new(),
            };
            Ok(json!({ "person": person.map(|item| person_view(&item)), "permissions": permissions, "impersonating": impersonating }))
        })
    }

    pub fn step_up(&self, session: &str, body: &Value) -> ApiResult<Value> {
        self.with(|conn| {
            let person = require_buyer(conn, session)?;
            let pass = body.get("pass").and_then(Value::as_bool).ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "Choose a check."))?;
            if pass {
                conn.execute("UPDATE people SET step_up = 1 WHERE id = ?1", params![person.id]).map_err(db_err)?;
            }
            Ok(json!({ "passed": pass }))
        })
    }

    pub fn events(&self) -> ApiResult<Value> {
        let chain = self.ledger.clone();
        self.with(|conn| {
            expire_holds(conn, chain.as_deref())?;
            Ok(json!({ "events": catalog_cards(conn, "e.start_at", true)? }))
        })
    }

    pub fn event(&self, event_id: &str, session: Option<&str>) -> ApiResult<Value> {
        valid_id(event_id)?;
        let chain = self.ledger.clone();
        self.with(|conn| {
            expire_holds(conn, chain.as_deref())?;
            let event = published_event(conn, event_id)?;
            let viewer = session.and_then(|token| person_by_session(conn, token).ok()).flatten();
            Ok(public_event(conn, &event, viewer.as_ref())?)
        })
    }

    pub fn screen(&self, session: &str, body: &Value) -> ApiResult<Value> {
        let chain = self.ledger.clone();
        self.with(|conn| {
            expire_holds(conn, chain.as_deref())?;
            let person = require_buyer(conn, session)?;
            screen(conn, &person, body)
        })
    }

    pub fn create_hold(&self, session: &str, body: &Value) -> ApiResult<Value> {
        let chain = self.ledger.clone();
        self.with(|conn| {
            let tx = conn.unchecked_transaction().map_err(db_err)?;
            expire_holds(&tx, chain.as_deref())?;
            let person = require_buyer(&tx, session)?;
            if person.phone.ends_with("99") && !person.step_up {
                return Err(ApiError::code(StatusCode::CONFLICT, "The extra check is not finished.", "step-up"));
            }
            let hold = open_hold(&tx, &person, body, chain.as_deref())?;
            tx.commit().map_err(db_err)?;
            Ok(json!({ "hold": hold_view(conn, &hold)? }))
        })
    }

    pub fn get_hold(&self, session: &str, hold_id: &str) -> ApiResult<Value> {
        valid_id(hold_id)?;
        let chain = self.ledger.clone();
        self.with(|conn| {
            expire_holds(conn, chain.as_deref())?;
            let person = require_buyer(conn, session)?;
            let hold = own_hold(conn, &person.id, hold_id)?;
            Ok(json!({ "hold": hold_view(conn, &hold)? }))
        })
    }

    pub fn cancel_hold(&self, session: &str, hold_id: &str) -> ApiResult<Value> {
        valid_id(hold_id)?;
        let chain = self.ledger.clone();
        self.with(|conn| {
            let tx = conn.unchecked_transaction().map_err(db_err)?;
            let person = require_buyer(&tx, session)?;
            let hold = own_hold(&tx, &person.id, hold_id)?;
            if hold.status != "open" {
                return Err(ApiError::new(StatusCode::CONFLICT, "This checkout is already finished."));
            }
            release_hold(&tx, &hold, chain.as_deref())?;
            tx.execute("UPDATE holds SET status = 'cancelled' WHERE id = ?1", params![hold.id]).map_err(db_err)?;
            add_transaction(&tx, &hold, "cancelled", transaction_summary("cancelled"))?;
            tx.commit().map_err(db_err)?;
            Ok(json!({ "cancelled": true }))
        })
    }

    pub fn prepare_payment(&self, _session: &str, hold_id: &str, _body: &Value) -> ApiResult<Value> {
        valid_id(hold_id)?;
        Err(ApiError::new(StatusCode::BAD_REQUEST, "Payment is in rupiah."))
    }

    pub fn pay(&self, session: &str, hold_id: &str, body: &Value) -> ApiResult<Value> {
        valid_id(hold_id)?;
        let chain = self.ledger.clone();
        self.with(|conn| {
            let tx = conn.unchecked_transaction().map_err(db_err)?;
            let person = require_buyer(&tx, session)?;
            let mut hold = own_hold(&tx, &person.id, hold_id)?;
            let result = body.get("result").and_then(Value::as_str).unwrap_or("");
            if hold.status == "paid" && result == "success" {
                let view = hold_view(&tx, &hold)?;
                tx.commit().map_err(db_err)?;
                return Ok(json!({ "hold": view }));
            }
            if hold.status != "open" {
                return Err(ApiError::new(StatusCode::CONFLICT, "This payment cannot continue."));
            }
            if body.get("transaction").and_then(Value::as_str).is_some() || body.get("publicKey").and_then(Value::as_str).is_some() {
                return Err(ApiError::new(StatusCode::BAD_REQUEST, "Payment is in rupiah."));
            } else if result == "fail" {
                release_hold(&tx, &hold, chain.as_deref())?;
                tx.execute("UPDATE holds SET status = 'failed' WHERE id = ?1", params![hold.id]).map_err(db_err)?;
                add_transaction(&tx, &hold, "failed", transaction_summary("failed"))?;
                hold.status = "failed".into();
            } else if result == "confirming" {
                record_payment(&tx, &hold, "confirming")?;
                tx.execute("UPDATE holds SET status = 'confirming' WHERE id = ?1", params![hold.id]).map_err(db_err)?;
                hold.status = "confirming".into();
            } else if result == "success" {
                record_payment(&tx, &hold, "paid")?;
                settle_hold(&tx, &hold, chain.as_deref())?;
                hold.status = "paid".into();
            } else {
                return Err(ApiError::new(StatusCode::BAD_REQUEST, "Unknown payment result."));
            }
            let view = hold_view(&tx, &hold)?;
            tx.commit().map_err(db_err)?;
            Ok(json!({ "hold": view }))
        })
    }

    pub fn start_gateway(&self, session: &str, hold_id: &str, body: &Value) -> ApiResult<Value> {
        valid_id(hold_id)?;
        let origin = site_origin(body.get("origin").and_then(Value::as_str).unwrap_or(""))?;
        self.with(|conn| {
            let person = require_buyer(conn, session)?;
            let hold = own_hold(conn, &person.id, hold_id)?;
            if hold.status != "open" {
                return Err(ApiError::new(StatusCode::CONFLICT, "This payment cannot continue."));
            }
            let site = ensure_site(conn)?;
            let buyer = crate::payments::Buyer { name: person.display_name.clone(), email: person.email.clone(), phone: person.phone.clone() };
            let started = crate::payments::start(&site.payment, &hold.id, charge(&hold), &buyer, &origin)?;
            let reference = started.get("reference").and_then(Value::as_str).unwrap_or("").trim();
            if !reference.is_empty() {
                remember_gateway(conn, &hold, reference)?;
                add_transaction(conn, &hold, "open", "Payment page opened.")?;
            }
            Ok(started)
        })
    }

    pub fn confirm_gateway(&self, session: &str, hold_id: &str) -> ApiResult<Value> {
        valid_id(hold_id)?;
        let chain = self.ledger.clone();
        let pending = self.with(|conn| {
            let person = require_buyer(conn, session)?;
            let hold = own_hold(conn, &person.id, hold_id)?;
            if hold.status == "paid" {
                return Ok(None);
            }
            if hold.status != "open" && hold.status != "confirming" {
                return Err(ApiError::new(StatusCode::CONFLICT, "This payment cannot continue."));
            }
            let site = ensure_site(conn)?;
            let reference = gateway_ref(conn, &hold.id)?;
            Ok(Some((site.payment, charge(&hold), reference)))
        })?;
        let Some((payment, amount, reference)) = pending else {
            return self.with(|conn| {
                let person = require_buyer(conn, session)?;
                let hold = own_hold(conn, &person.id, hold_id)?;
                Ok(json!({ "hold": hold_view(conn, &hold)?, "paid": true }))
            });
        };
        if !crate::payments::confirmed(&payment, hold_id, amount, &reference)? {
            return self.with(|conn| {
                let person = require_buyer(conn, session)?;
                let hold = own_hold(conn, &person.id, hold_id)?;
                Ok(json!({ "hold": hold_view(conn, &hold)?, "paid": false }))
            });
        }
        self.with(|conn| {
            let tx = conn.unchecked_transaction().map_err(db_err)?;
            let person = require_buyer(&tx, session)?;
            let mut hold = own_hold(&tx, &person.id, hold_id)?;
            if hold.status == "paid" {
                return Ok(json!({ "hold": hold_view(&tx, &hold)?, "paid": true }));
            }
            if hold.status != "open" && hold.status != "confirming" {
                return Err(ApiError::new(StatusCode::CONFLICT, "This payment cannot continue."));
            }
            record_payment(&tx, &hold, "paid")?;
            settle_hold(&tx, &hold, chain.as_deref())?;
            hold.status = "paid".into();
            let view = hold_view(&tx, &hold)?;
            tx.commit().map_err(db_err)?;
            Ok(json!({ "hold": view, "paid": true }))
        })
    }

    pub fn midtrans_notice(&self, raw: &[u8]) -> ApiResult<()> {
        let chain = self.ledger.clone();
        self.with(|conn| apply_gateway_notice(conn, chain.as_deref(), raw, true, "", ""))
    }

    pub fn paymenku_notice(&self, raw: &[u8], timestamp: &str, signature: &str) -> ApiResult<()> {
        let chain = self.ledger.clone();
        self.with(|conn| apply_gateway_notice(conn, chain.as_deref(), raw, false, timestamp, signature))
    }

    pub fn retry(&self, session: &str, hold_id: &str) -> ApiResult<Value> {
        valid_id(hold_id)?;
        let chain = self.ledger.clone();
        self.with(|conn| {
            let tx = conn.unchecked_transaction().map_err(db_err)?;
            let person = require_buyer(&tx, session)?;
            let mut hold = own_hold(&tx, &person.id, hold_id)?;
            if hold.status == "paid" {
                let view = hold_view(&tx, &hold)?;
                return Ok(json!({ "hold": view }));
            }
            if hold.status != "confirming" {
                return Err(ApiError::new(StatusCode::CONFLICT, "There is no pending record."));
            }
            settle_hold(&tx, &hold, chain.as_deref())?;
            tx.execute("UPDATE holds SET status = 'paid' WHERE id = ?1", params![hold.id]).map_err(db_err)?;
            tx.execute("UPDATE payments SET status = 'paid' WHERE hold_id = ?1", params![hold.id]).map_err(db_err)?;
            add_transaction(&tx, &hold, "paid", transaction_summary("paid"))?;
            hold.status = "paid".into();
            let view = hold_view(&tx, &hold)?;
            tx.commit().map_err(db_err)?;
            Ok(json!({ "hold": view }))
        })
    }

    pub fn wallet(&self, session: &str) -> ApiResult<Value> {
        let chain = self.ledger.clone();
        let fallback = self.gate.clone();
        self.with(|conn| {
            expire_holds(conn, chain.as_deref())?;
            let person = require_buyer(conn, session)?;
            let tickets = wallet_tickets(conn, &person.id)?;
            let gate = gate_for(conn, &fallback)?;
            let now = now_ms();
            let mut upcoming = Vec::new();
            let mut past = Vec::new();
            let mut seen = Seen::default();
            for ticket in tickets {
                let view = ticket_view(conn, &ticket, &gate, Some(&person.id), &mut seen)?;
                let ended = parse_time(view.get("eventEnd").and_then(Value::as_str).unwrap_or(""))? < now;
                let redeemed = ticket.state == "redeemed";
                let sold = view.get("sold").and_then(Value::as_bool).unwrap_or(false);
                if !redeemed && !ended && !sold { upcoming.push(view); } else { past.push(view); }
            }
            Ok(json!({ "upcoming": upcoming, "past": past }))
        })
    }

    pub fn ticket(&self, session: &str, ticket_id: &str) -> ApiResult<Value> {
        valid_id(ticket_id)?;
        let fallback = self.gate.clone();
        self.with(|conn| {
            let person = require_buyer(conn, session)?;
            let ticket = load_ticket(conn, ticket_id)?;
            if !in_wallet(conn, &ticket, &person.id)? {
                return Err(ApiError::new(StatusCode::FORBIDDEN, "This ticket is not yours."));
            }
            let gate = gate_for(conn, &fallback)?;
            let mut seen = Seen::default();
            let mut view = ticket_view(conn, &ticket, &gate, Some(&person.id), &mut seen)?;
            view["authenticity"] = json!("This ticket is unique. Ownership is recorded.");
            view["history"] = json!(history_of(conn, ticket_id)?);
            Ok(view)
        })
    }

    pub fn door_code(&self, session: &str, ticket_id: &str) -> ApiResult<Value> {
        valid_id(ticket_id)?;
        let fallback = self.gate.clone();
        self.with(|conn| {
            let person = require_buyer(conn, session)?;
            let ticket = load_ticket(conn, ticket_id)?;
            if ticket.holder_id.as_deref() != Some(person.id.as_str()) {
                return Err(ApiError::new(StatusCode::FORBIDDEN, "This ticket is not yours."));
            }
            let event = load_event(conn, &ticket.event_id)?;
            let now = now_ms();
            if ticket.state == "redeemed" {
                return Err(ApiError::code(StatusCode::CONFLICT, "This ticket has already been used.", "redeemed"));
            }
            if ticket.state != "owned" {
                return Err(ApiError::code(StatusCode::CONFLICT, "The code is hidden while the ticket is listed or held.", "hidden"));
            }
            if now < parse_time(&event.door_time)? {
                return Err(ApiError::code(StatusCode::CONFLICT, "The code appears at door time.", "early"));
            }
            if now > parse_time(&event.end)? {
                return Err(ApiError::code(StatusCode::CONFLICT, "The entry window has passed.", "past"));
            }
            let gate = gate_for(conn, &fallback)?;
            let slice = now / 30_000;
            let payload = gate.sign(&event_address(&ticket.event_id), &ticket_address(&ticket), slice)
                .ok_or_else(|| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "The code could not be signed."))?;
            Ok(json!({
                "payload": payload,
                "fallback": gate.fallback(&ticket.id, slice),
                "signer": gate.public_key(),
                "expiresAt": DateTime::<Utc>::from_timestamp_millis((slice + 1) * 30_000).unwrap_or_else(Utc::now).to_rfc3339()
            }))
        })
    }

    pub fn ticket_proof(&self, session: &str, ticket_id: &str) -> ApiResult<Value> {
        valid_id(ticket_id)?;
        let fallback = self.gate.clone();
        let (address, mint, record, signer, number, saved_devnet) = self.with(|conn| {
            let person = require_buyer(conn, session)?;
            let ticket = load_ticket(conn, ticket_id)?;
            if !in_wallet(conn, &ticket, &person.id)? {
                return Err(ApiError::new(StatusCode::FORBIDDEN, "This ticket is not yours."));
            }
            let gate = gate_for(conn, &fallback)?;
            let saved: Option<String> = conn.query_row("SELECT devnet_json FROM tickets WHERE id = ?1", params![ticket_id], |row| row.get(0)).unwrap_or(None);
            Ok((ticket_address(&ticket), ticket.mint_address, ticket.state, gate.public_key().to_string(), ticket.ticket_number, saved))
        })?;
        let mut chain_state: Option<&'static str> = None;
        if let Ok(Some(account)) = self.chain_account(&address) {
            if account.owner == sorak::ID {
                if let Some((byte, _)) = state::stored_ticket(&account.data) {
                    chain_state = Some(chain_state_name(byte));
                }
            }
        }
        let matches = chain_state == Some(record.as_str());
        let previous = saved_devnet.as_deref().and_then(|text| serde_json::from_str::<Value>(text).ok());
        let ready = sorak::devnet::fresh(previous.as_ref(), record.as_str());
        let devnet_on = crate::devnet::enabled();
        let devnet_payer = if devnet_on { crate::devnet::payer_public().unwrap_or_default() } else { String::new() };
        let devnet_status = if !devnet_on {
            "off"
        } else if ready {
            "ready"
        } else {
            crate::devnet::spawn(self.database.clone(), ticket_id.to_string(), number, record.clone(), previous.clone());
            if crate::devnet::funding_note().contains("test SOL") { "unfunded" } else { "pending" }
        };
        Ok(json!({
            "programId": sorak::ID.to_string(),
            "cluster": crate::gate::CLUSTER_NAME,
            "ticketAccount": address,
            "mint": mint,
            "chainState": chain_state,
            "recordState": record,
            "matches": matches,
            "signer": signer,
            "devnet": if ready { previous.unwrap_or(Value::Null) } else { Value::Null },
            "devnetStatus": devnet_status,
            "devnetPayer": if devnet_payer.is_empty() { Value::Null } else { json!(devnet_payer) }
        }))
    }

    #[cfg(test)]
    fn payload_at(&self, ticket_id: &str, slice: i64) -> ApiResult<String> {
        let fallback = self.gate.clone();
        self.with(|conn| {
            let gate = gate_for(conn, &fallback)?;
            let ticket = load_ticket(conn, ticket_id)?;
            gate.sign(&event_address(&ticket.event_id), &ticket_address(&ticket), slice)
                .ok_or_else(|| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "The code could not be signed."))
        })
    }

    pub fn list_ticket(&self, session: &str, ticket_id: &str, body: &Value) -> ApiResult<Value> {
        valid_id(ticket_id)?;
        let chain = self.ledger.clone();
        let fallback = self.gate.clone();
        self.with(|conn| {
            let tx = conn.unchecked_transaction().map_err(db_err)?;
            let person = require_buyer(&tx, session)?;
            let mut ticket = load_ticket(&tx, ticket_id)?;
            if ticket.holder_id.as_deref() != Some(person.id.as_str()) || ticket.state != "owned" {
                return Err(ApiError::new(StatusCode::CONFLICT, "This ticket cannot be sold."));
            }
            let class = load_class(&tx, &ticket.class_id)?;
            let event = load_event(&tx, &ticket.event_id)?;
            if now_ms() > parse_time(&event.end)? {
                return Err(ApiError::new(StatusCode::CONFLICT, "This event has ended."));
            }
            let (allowed, cap) = resale_cap(&class)?;
            let price = require_i64(body.get("price"), "The price is not valid.", 1, 100_000_000)?;
            let ceiling = chain::ceiling(class.face_price as u64, cap).map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, format!("The price is above the cap of {}.", idr(chain::ceiling(class.face_price as u64, cap).unwrap_or(0) as i64))))?;
            if price as u64 > ceiling {
                return Err(ApiError::new(StatusCode::BAD_REQUEST, format!("The price is above the cap of {}.", idr(ceiling as i64))));
            }
            let mut chain_ticket = to_chain(&ticket)?;
            state::list_ticket(&mut chain_ticket, person_key(&person.id), price as u64, class.face_price as u64, allowed, cap, now_ms() / 1000).map_err(chain::map_rule)?;
            if let Some(ledger) = chain.as_deref() {
                ledger.list(ticket_key(&ticket), load_class_key(&ticket.event_id, &ticket.class_id), person_seed(&person.id), price as u64).map_err(chain_err)?;
            }
            ticket.state = "listed".into();
            ticket.listing_price = Some(price);
            save_ticket(&tx, &ticket)?;
            add_history(&tx, &ticket.id, "listed", &format!("Listed for resale at {price}."))?;
            let gate = gate_for(&tx, &fallback)?;
            let mut seen = Seen::default();
            let view = ticket_view(&tx, &ticket, &gate, Some(&person.id), &mut seen)?;
            tx.commit().map_err(db_err)?;
            Ok(view)
        })
    }

    pub fn cancel_listing(&self, session: &str, ticket_id: &str) -> ApiResult<Value> {
        valid_id(ticket_id)?;
        let chain = self.ledger.clone();
        let fallback = self.gate.clone();
        self.with(|conn| {
            let tx = conn.unchecked_transaction().map_err(db_err)?;
            let person = require_buyer(&tx, session)?;
            let mut ticket = load_ticket(&tx, ticket_id)?;
            if ticket.holder_id.as_deref() != Some(person.id.as_str()) {
                return Err(ApiError::new(StatusCode::FORBIDDEN, "This ticket is not yours."));
            }
            if ticket.state == "held" {
                return Err(ApiError::new(StatusCode::CONFLICT, "Listing sedang di checkout."));
            }
            let mut chain_ticket = to_chain(&ticket)?;
            state::cancel_listing(&mut chain_ticket, person_key(&person.id)).map_err(chain::map_rule)?;
            if let Some(ledger) = chain.as_deref() {
                ledger.cancel_listing(ticket_key(&ticket), person_seed(&person.id)).map_err(chain_err)?;
            }
            ticket.state = "owned".into();
            ticket.listing_price = None;
            save_ticket(&tx, &ticket)?;
            let gate = gate_for(&tx, &fallback)?;
            let mut seen = Seen::default();
            let view = ticket_view(&tx, &ticket, &gate, Some(&person.id), &mut seen)?;
            tx.commit().map_err(db_err)?;
            Ok(view)
        })
    }

    pub fn organizer_list(&self, session: &str) -> ApiResult<Value> {
        self.with(|conn| {
            let person = require_organizer(conn, session)?;
            let stmt = conn.prepare("SELECT id, organizer_id, name, description, venue, start_at, end_at, door_time, artwork, sale_open, sale_close, status FROM events WHERE organizer_id = ?1 ORDER BY start_at").map_err(db_err)?;
            let events = stmt.query_map(params![person.id], read_event_row).map_err(db_err)?.collect::<Result<Vec<_>, _>>().map_err(db_err)?;
            drop(stmt);
            let cards: Vec<_> = events.into_iter().map(|event| json!({
                "id": event.id, "name": event.name, "status": event.status, "start": event.start, "venue": event.venue,
                "hasImage": is_event_image(&event.artwork)
            })).collect();
            Ok(json!({ "events": cards }))
        })
    }

    pub fn organizer_dashboard(&self, session: &str) -> ApiResult<Value> {
        self.with(|conn| {
            let person = require_organizer(conn, session)?;
            let events = event_status_counts(conn, Some(&person.id))?;
            let tickets = ticket_state_counts(conn, Some(&person.id))?;
            let risk = risk_totals(conn, Some(&person.id))?;
            Ok(json!({
                "events": events,
                "tickets": tickets,
                "risk": risk,
                "revenue": paid_revenue(conn, Some(&person.id))?,
                "nextDoor": next_door(conn, &person.id)?
            }))
        })
    }

    pub fn create_event(&self, session: &str, body: &Value) -> ApiResult<Value> {
        self.with(|conn| {
            let person = require_organizer(conn, session)?;
            let input = read_event(body)?;
            let tx = conn.unchecked_transaction().map_err(db_err)?;
            let id = Uuid::new_v4().to_string();
            insert_event(&tx, &id, &person.id, &input)?;
            tx.commit().map_err(db_err)?;
            organizer_event(conn, &id)
        })
    }

    pub fn organizer_event(&self, session: &str, event_id: &str) -> ApiResult<Value> {
        valid_id(event_id)?;
        self.with(|conn| {
            let person = require_organizer(conn, session)?;
            let event = load_event(conn, event_id)?;
            if event.organizer_id != person.id {
                return Err(ApiError::new(StatusCode::FORBIDDEN, "This event belongs to another organizer."));
            }
            organizer_event(conn, event_id)
        })
    }

    pub fn patch_event(&self, session: &str, event_id: &str, body: &Value) -> ApiResult<Value> {
        valid_id(event_id)?;
        self.with(|conn| {
            let person = require_organizer(conn, session)?;
            let event = load_event(conn, event_id)?;
            if event.organizer_id != person.id {
                return Err(ApiError::new(StatusCode::FORBIDDEN, "This event belongs to another organizer."));
            }
            let tx = conn.unchecked_transaction().map_err(db_err)?;
            if event.status == "draft" {
                let input = read_event(body)?;
                tx.execute("DELETE FROM classes WHERE event_id = ?1", params![event.id]).map_err(db_err)?;
                tx.execute("UPDATE events SET name=?1, description=?2, venue=?3, start_at=?4, end_at=?5, door_time=?6, artwork=?7, sale_open=?8, sale_close=?9 WHERE id=?10", params![input.name, input.description, input.venue, input.start, input.end, input.door_time, input.artwork, input.sale_open, input.sale_close, event.id]).map_err(db_err)?;
                insert_classes(&tx, &event.id, &input.classes)?;
            } else {
                let description = if body.get("description").is_some() { optional_text(body.get("description"), 2000)? } else { event.description.clone() };
                let artwork = if body.get("artwork").is_some() { optional_text(body.get("artwork"), 200)? } else { event.artwork.clone() };
                let rows = body.get("classes").and_then(Value::as_array).cloned().unwrap_or_default();
                let mut changes = Vec::new();
                for row in rows {
                    let Some(id) = row.get("id").and_then(Value::as_str) else { continue };
                    let Ok(class) = load_class(&tx, id) else { continue };
                    if class.event_id != event.id { continue };
                    if row.get("resaleAllowed").and_then(Value::as_bool) == Some(true) && !class.resale_allowed {
                        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Resale that is off stays off."));
                    }
                    let mut next_cap = None;
                    if let Some(value) = row.get("capPercent").filter(|item| !item.is_null()) {
                        if let Some(current) = class.cap_percent {
                            let next = require_i64(Some(value), "The resale cap is not valid.", 100, 1000)?;
                            if next > current {
                                return Err(ApiError::new(StatusCode::BAD_REQUEST, "The resale cap cannot be raised."));
                            }
                            next_cap = Some(next);
                        }
                    }
                    changes.push((class, row.get("resaleAllowed").and_then(Value::as_bool) == Some(false), next_cap));
                }
                let start = if body.get("start").is_some() { require_date(body.get("start"), "The start time is not valid.")? } else { event.start.clone() };
                let end = if body.get("end").is_some() { require_date(body.get("end"), "The end time is not valid.")? } else { event.end.clone() };
                let door_time = if body.get("doorTime").is_some() { require_date(body.get("doorTime"), "The door time is not valid.")? } else { event.door_time.clone() };
                let sale_open = if body.get("saleOpen").is_some() { require_date(body.get("saleOpen"), "The sale opening time is not valid.")? } else { event.sale_open.clone() };
                let sale_close = if body.get("saleClose").is_some() { require_date(body.get("saleClose"), "The sale closing time is not valid.")? } else { event.sale_close.clone() };
                check_window(&EventInput {
                    name: event.name.clone(),
                    description: description.clone(),
                    venue: event.venue.clone(),
                    start: start.clone(),
                    end: end.clone(),
                    door_time: door_time.clone(),
                    artwork: artwork.clone(),
                    sale_open: sale_open.clone(),
                    sale_close: sale_close.clone(),
                    classes: Vec::new(),
                })?;
                tx.execute(
                    "UPDATE events SET description = ?1, artwork = ?2, start_at = ?3, end_at = ?4, door_time = ?5, sale_open = ?6, sale_close = ?7 WHERE id = ?8",
                    params![description, artwork, start, end, door_time, sale_open, sale_close, event.id],
                ).map_err(db_err)?;
                for (mut class, off, next_cap) in changes {
                    let mut account = chain::class_account(&event.id, &class.id, class.face_price as u64, class.quantity as u32, class.issued_count as u32, class.resale_allowed, class.cap_percent.unwrap_or(0) as u16);
                    if off {
                        state::tighten(&mut account, None).map_err(chain::map_rule)?;
                        class.resale_allowed = false;
                    }
                    if let Some(next) = next_cap {
                        state::tighten(&mut account, Some(next as u16)).map_err(chain::map_rule)?;
                        class.cap_percent = Some(next);
                    }
                    tx.execute("UPDATE classes SET resale_allowed = ?1, cap_percent = ?2 WHERE id = ?3", params![class.resale_allowed as i64, class.cap_percent, class.id]).map_err(db_err)?;
                }
            }
            tx.commit().map_err(db_err)?;
            let saved = load_event(conn, event_id)?;
            release_event_image(event_id, &saved.artwork);
            organizer_event(conn, event_id)
        })
    }

    pub fn save_event_image(&self, session: &str, event_id: &str, bytes: &[u8]) -> ApiResult<Value> {
        valid_id(event_id)?;
        let kind = image_kind(bytes)?;
        self.with(|conn| {
            let event = load_event(conn, event_id)?;
            let person = person_by_session(conn, session)?.ok_or_else(|| ApiError::new(StatusCode::UNAUTHORIZED, "Sign in first."))?;
            let owner = event.organizer_id == person.id && allows(conn, &person.roles, "events.manage")?;
            let editor = allows(conn, &person.roles, "edit-event")?;
            if !owner && !editor {
                return Err(ApiError::new(StatusCode::FORBIDDEN, "This event belongs to another organizer."));
            }
            Ok(())
        })?;
        let (stored, marker) = if kind == "image/gif" {
            (bytes.to_vec(), "image/gif")
        } else {
            (encode_cover(bytes)?, "image/webp")
        };
        write_event_image(event_id, &stored)?;
        self.with(|conn| {
            conn.execute("UPDATE events SET artwork = ?1 WHERE id = ?2", params![marker, event_id]).map_err(db_err)?;
            Ok(json!({ "artwork": marker, "hasImage": true }))
        })
    }

    /// JPEG and PNG covers already on disk become WebP. A WebP that is already small is left as it is.
    pub fn compress_covers(&self) {
        let rows = match self.with(|conn| {
            let stmt = conn.prepare("SELECT id, artwork FROM events WHERE artwork IN ('image/jpeg', 'image/png', 'image/webp')").map_err(db_err)?;
            stmt.query_map(params![], |row| Ok((row.get::<String>(0)?, row.get::<String>(1)?))).map_err(db_err)?.collect::<Result<Vec<_>, _>>().map_err(db_err)
        }) {
            Ok(rows) => rows,
            Err(error) => {
                eprintln!("cover compress: {}", error.message);
                return;
            }
        };
        let mut converted = 0u32;
        let mut before = 0usize;
        let mut after = 0usize;
        for (id, artwork) in rows {
            let path = artwork_path(&id);
            let Ok(bytes) = std::fs::read(&path) else { continue };
            if artwork == "image/webp" {
                let Ok(image) = image::load_from_memory(&bytes) else { continue };
                if image.width() <= COVER_EDGE && image.height() <= COVER_EDGE && bytes.len() <= 180_000 {
                    continue;
                }
            }
            let Ok(webp) = encode_cover(&bytes) else {
                eprintln!("cover compress skipped {id}");
                continue;
            };
            if artwork == "image/webp" && webp.len() >= bytes.len() {
                continue;
            }
            if write_event_image(&id, &webp).is_err() {
                continue;
            }
            if self.with(|conn| {
                conn.execute("UPDATE events SET artwork = 'image/webp' WHERE id = ?1 AND artwork = ?2", params![id, artwork]).map_err(db_err)?;
                Ok(())
            }).is_err() {
                continue;
            }
            converted += 1;
            before += bytes.len();
            after += webp.len();
        }
        if converted > 0 {
            eprintln!("cover compress: {converted} images, {before} bytes to {after}");
        }
    }

    pub fn index_chain_addresses(&self) {
        let indexed = self.with(|conn| {
            let stmt = conn.prepare("SELECT id, event_id, class_id, seat FROM tickets WHERE chain_address IS NULL OR chain_address = ''").map_err(db_err)?;
            let rows = stmt.query_map(params![], |row| Ok((row.get::<String>(0)?, row.get::<String>(1)?, row.get::<String>(2)?, row.get::<i64>(3)?))).map_err(db_err)?;
            let mut count = 0i64;
            for row in rows {
                let (id, event_id, class_id, seat) = row.map_err(db_err)?;
                let address = chain_address_of(&event_id, &class_id, seat as u32);
                conn.execute("UPDATE tickets SET chain_address = ?1 WHERE id = ?2", params![address, id]).map_err(db_err)?;
                count += 1;
            }
            Ok(count)
        });
        match indexed {
            Ok(count) if count > 0 => eprintln!("chain address: {count} tickets"),
            Ok(_) => {}
            Err(error) => eprintln!("chain address: {}", error.message),
        }
    }

    pub fn has_permission(&self, session: &str, permission: &str) -> bool {
        self.with(|conn| {
            let Some(person) = person_by_session(conn, session)? else { return Ok(false) };
            allows(conn, &person.roles, permission)
        }).unwrap_or(false)
    }

    pub fn cover_file(&self, event_id: &str, session: Option<&str>) -> ApiResult<CoverFile> {
        valid_id(event_id)?;
        let (kind, allowed, public) = self.with(|conn| {
            let event = load_event(conn, event_id)?;
            if !is_event_image(&event.artwork) {
                return Err(ApiError::new(StatusCode::NOT_FOUND, "This event has no image."));
            }
            let public = event.status == "published" && row_on(conn, "events", &event.id)?;
            if public {
                return Ok((event.artwork, true, true));
            }
            let person = session.and_then(|token| person_by_session(conn, token).ok()).flatten();
            let allowed = person.as_ref().is_some_and(|person| {
                (person.id == event.organizer_id && allows(conn, &person.roles, "events.manage").unwrap_or(false))
                    || allows(conn, &person.roles, "edit-event").unwrap_or(false)
            });
            Ok((event.artwork, allowed, false))
        })?;
        if !allowed {
            return Err(ApiError::new(StatusCode::NOT_FOUND, "This event has no image."));
        }
        let mime = match kind.as_str() {
            "image/jpeg" => "image/jpeg",
            "image/png" => "image/png",
            "image/webp" => "image/webp",
            "image/gif" => "image/gif",
            _ => return Err(ApiError::new(StatusCode::NOT_FOUND, "This event has no image.")),
        };
        let path = artwork_path(event_id);
        if !path.is_file() {
            return Err(ApiError::new(StatusCode::NOT_FOUND, "This event has no image."));
        }
        Ok(CoverFile { path, mime, public })
    }

    pub fn event_image(&self, event_id: &str, session: Option<&str>) -> ApiResult<(Vec<u8>, &'static str)> {
        let file = self.cover_file(event_id, session)?;
        let bytes = std::fs::read(&file.path).map_err(|_| ApiError::new(StatusCode::NOT_FOUND, "This event has no image."))?;
        Ok((bytes, file.mime))
    }

    pub fn publish(&self, session: &str, event_id: &str) -> ApiResult<Value> {
        valid_id(event_id)?;
        let ledger = self.ledger.clone();
        self.with(|conn| {
            let person = require_organizer(conn, session)?;
            let event = load_event(conn, event_id)?;
            if event.organizer_id != person.id {
                return Err(ApiError::new(StatusCode::FORBIDDEN, "This event belongs to another organizer."));
            }
            let classes = load_classes(conn, event_id)?;
            validate_saved(&event, &classes)?;
            if let Some(ledger) = &ledger {
                for class in classes.iter().filter(|class| class.issued_count == 0) {
                    ledger.issue(&mint_job(&event.id, class, class.quantity as u32)).map_err(|error| ApiError::new(StatusCode::BAD_GATEWAY, format!("The ticket could not be minted: {error}")))?;
                }
            }
            let tx = conn.unchecked_transaction().map_err(db_err)?;
            for class in &classes {
                if class.issued_count > 0 { continue; }
                chain::check_class(class.face_price as u64, class.quantity as u32, class.resale_allowed, class.cap_percent.unwrap_or(0) as u16)?;
                let mut account = chain::class_account(&event.id, &class.id, class.face_price as u64, class.quantity as u32, 0, class.resale_allowed, class.cap_percent.unwrap_or(0) as u16);
                for seat in 0..class.quantity as u32 {
                    state::note_issued(&mut account, seat).map_err(chain::map_rule)?;
                    let class_key = state::class_pda(&account.event_id, &account.class_id).0;
                    let mint = state::mint_pda(&class_key, seat).0;
                    let escrow = escrow_pda(&mint).0;
                    let number = format!("SRK-{}-{:03}", &class.id[..8].to_uppercase(), seat + 1);
                    let id = Uuid::new_v4().to_string();
                    let chain_address = state::ticket_pda(&class_key, seat).0.to_string();
                    tx.execute(
                        "INSERT INTO tickets (id, ticket_number, class_id, event_id, seat, state, mint_address, escrow_address, token_account, chain_address) VALUES (?1,?2,?3,?4,?5,'issued',?6,?7,?8,?9)",
                        params![id, number, class.id, event.id, seat, mint.to_string(), escrow.to_string(), escrow.to_string(), chain_address],
                    ).map_err(db_err)?;
                    add_history(&tx, &id, "issued", "Issued when the event was published.")?;
                }
                tx.execute("UPDATE classes SET issued_count = ?1 WHERE id = ?2", params![class.quantity, class.id]).map_err(db_err)?;
            }
            tx.execute("UPDATE events SET status = 'published' WHERE id = ?1", params![event.id]).map_err(db_err)?;
            tx.commit().map_err(db_err)?;
            organizer_event(conn, event_id)
        })
    }

    pub fn overview(&self, session: &str, event_id: &str) -> ApiResult<Value> {
        valid_id(event_id)?;
        self.with(|conn| {
            let person = require_organizer(conn, session)?;
            let event = load_event(conn, event_id)?;
            if event.organizer_id != person.id {
                return Err(ApiError::new(StatusCode::FORBIDDEN, "This event belongs to another organizer."));
            }
            let classes = load_classes(conn, event_id)?;
            let class_views = class_views(conn, &event, &classes, None)?;
            let mut allowed: i64 = 0;
            let mut stepped: i64 = 0;
            let mut limited: i64 = 0;
            let mut groups = std::collections::HashSet::new();
            let stmt = conn.prepare("SELECT a.outcome, a.group_id FROM attempts a INNER JOIN classes c ON c.id = a.class_id WHERE c.event_id = ?1").map_err(db_err)?;
            let rows = stmt.query_map(params![event_id], |row| Ok((row.get::<String>(0)?, row.get::<Option<String>>(1)?))).map_err(db_err)?;
            for row in rows {
                let (outcome, group) = row.map_err(db_err)?;
                match outcome.as_str() {
                    "allow" => allowed += 1,
                    "step-up" => stepped += 1,
                    "limit" => limited += 1,
                    _ => {}
                }
                if outcome != "allow" {
                    if let Some(group) = group { groups.insert(group); }
                }
            }
            Ok(json!({
                "event": event_json(&event),
                "classes": class_views,
                "risk": risk_view(allowed, stepped, limited, groups.len() as i64)
            }))
        })
    }

    pub fn door_events(&self, session: &str) -> ApiResult<Value> {
        let chain = self.ledger.clone();
        self.with(|conn| {
            require_door(conn, session)?;
            expire_holds(conn, chain.as_deref())?;
            Ok(json!({ "events": catalog_cards(conn, "e.door_time", false)? }))
        })
    }

    pub fn open_doors(&self, session: &str, event_id: &str) -> ApiResult<Value> {
        valid_id(event_id)?;
        self.with(|conn| {
            require_door_staff(conn, session)?;
            let event = published_event(conn, event_id)?;
            let now = now_ms();
            if now > parse_time(&event.end)? {
                return Err(ApiError::new(StatusCode::CONFLICT, "This event has ended."));
            }
            if now >= parse_time(&event.door_time)? {
                return Ok(json!({ "doorTime": event.door_time, "opened": false }));
            }
            let stamp = now_stamp();
            conn.execute("UPDATE events SET door_time = ?1 WHERE id = ?2", params![stamp, event.id]).map_err(db_err)?;
            Ok(json!({ "doorTime": stamp, "opened": true }))
        })
    }

    pub fn scan(&self, session: &str, event_id: &str, body: &Value) -> ApiResult<Value> {
        let chain = self.ledger.clone();
        self.scan_with(session, event_id, body, chain)
    }

    fn scan_with(&self, session: &str, event_id: &str, body: &Value, chain: Option<std::sync::Arc<sorak::svm::Ledger>>) -> ApiResult<Value> {
        valid_id(event_id)?;
        let fallback = self.gate.clone();
        self.with(|conn| {
            require_door(conn, session)?;
            let gate = gate_for(conn, &fallback)?;
            let mut event = published_event(conn, event_id)?;
            let code = body.get("code").and_then(Value::as_str).unwrap_or("").trim();
            if !(6..=DOOR_CODE_MAX).contains(&code.len()) {
                return Err(ApiError::new(StatusCode::BAD_REQUEST, "The code is not valid."));
            }
            let now = now_ms();
            let current = now / 30_000;
            let mut ticket: Option<TicketRow> = None;
            let mut slice: Option<i64> = None;
            if let Some(checked) = gate.verify(code) {
                if let Some(found) = find_ticket_address(conn, &checked.ticket)? {
                    if event_address(&found.event_id) == checked.event {
                        ticket = Some(found);
                        slice = Some(checked.slice);
                    }
                }
            } else if code.len() == 6 && code.bytes().all(|byte| byte.is_ascii_digit()) {
                if let Some(found) = find_fallback(conn, &gate, code, current)? {
                    ticket = Some(found);
                    slice = Some(current);
                } else if now.rem_euclid(30_000) < 5_000 {
                    if let Some(found) = find_fallback(conn, &gate, code, current.saturating_sub(1))? {
                        ticket = Some(found);
                        slice = Some(current.saturating_sub(1));
                    }
                }
            }
            let Some(ticket) = ticket else {
                return Ok(scan_json("not_valid", None, None, None));
            };
            let Some(slice) = slice else {
                return Ok(scan_json("not_valid", None, None, None));
            };
            if ticket.event_id != event.id {
                event = match published_event(conn, &ticket.event_id) {
                    Ok(found) => found,
                    Err(_) => return Ok(scan_json("not_valid", None, None, Some(&ticket.ticket_number))),
                };
            }
            if !row_on(conn, "tickets", &ticket.id)? || !row_on(conn, "classes", &ticket.class_id)? {
                return Ok(scan_json("not_valid", None, None, Some(&ticket.ticket_number)));
            }
            if !crate::gate::slice_is_fresh(slice, now) {
                if slice < current {
                    return Ok(scan_json("expired", None, None, Some(&ticket.ticket_number)));
                }
                return Ok(scan_json("not_valid", None, None, Some(&ticket.ticket_number)));
            }
            let class = load_class(conn, &ticket.class_id)?;
            if ticket.state == "redeemed" {
                let name = ticket.holder_id.as_ref().and_then(|id| display_name(conn, id).ok()).flatten();
                return Ok(scan_json("already_used", name.as_deref(), Some(&class.name), Some(&ticket.ticket_number)));
            }
            if ticket.state != "owned" || now < parse_time(&event.door_time)? || now > parse_time(&event.end)? {
                return Ok(scan_json("not_valid", None, None, Some(&ticket.ticket_number)));
            }
            let tx = conn.unchecked_transaction().map_err(db_err)?;
            let mut chain_ticket = to_chain(&ticket)?;
            state::redeem(&mut chain_ticket, now / 1000).map_err(chain::map_rule)?;
            tx.execute("UPDATE tickets SET state = 'redeemed' WHERE id = ?1", params![ticket.id]).map_err(db_err)?;
            add_history(&tx, &ticket.id, "redeemed", "Admitted at the door.")?;
            tx.commit().map_err(db_err)?;
            let name = ticket.holder_id.as_ref().and_then(|id| display_name(conn, id).ok()).flatten();
            if let Some(ledger) = chain {
                let saved = ticket.clone();
                std::thread::Builder::new().name("sorak-redeem".into()).spawn(move || record_entry(&ledger, &saved)).ok();
            }
            let mut admitted = scan_json("admit", name.as_deref(), Some(&class.name), Some(&ticket.ticket_number));
            admitted["eventName"] = json!(event.name);
            Ok(admitted)
        })
    }

    pub fn admin_events(&self, session: &str, q: &str, status: &str, page: &str, page_size: &str) -> ApiResult<Value> {
        let (q, page, page_size) = list_page(q, page, page_size)?;
        let status = catalog_status(status)?;
        self.with(|conn| {
            require_any(conn, session, CATALOG_ACTIONS)?;
            let (limit, offset) = page_window(page, page_size)?;
            let pattern = like_contains(&q);
            let total: i64 = conn.query_row(
                "SELECT COUNT(*) FROM events WHERE (LOWER(name) LIKE ?1 OR LOWER(venue) LIKE ?1) AND (?2 = '' OR status = ?2)",
                params![pattern, status],
                |row| row.get(0),
            ).map_err(db_err)?;
            let stmt = conn.prepare(&format!(
                "SELECT e.id, e.name, e.venue, e.status, e.start_at, e.end_at, e.door_time, e.sale_open, e.sale_close, e.description, e.artwork, IFNULL(p.display_name, ''), (SELECT COUNT(*) FROM classes c WHERE c.event_id = e.id), (SELECT COUNT(*) FROM tickets t WHERE t.event_id = e.id), e.enabled FROM events e LEFT JOIN people p ON p.id = e.organizer_id WHERE (LOWER(e.name) LIKE ?1 OR LOWER(e.venue) LIKE ?1) AND (?2 = '' OR e.status = ?2) ORDER BY e.name, e.id LIMIT {limit} OFFSET {offset}"
            )).map_err(db_err)?;
            let events = stmt.query_map(params![pattern, status], read_admin_event).map_err(db_err)?.collect::<Result<Vec<_>, _>>().map_err(db_err)?;
            Ok(json!({ "events": events, "organizers": organizer_options(conn)?, "page": page, "pageSize": page_size, "total": total }))
        })
    }

    pub fn admin_save_event(&self, session: &str, event_id: &str, body: &Value) -> ApiResult<Value> {
        admin_id(event_id)?;
        let name = admin_text(body.get("name"), "Name is required.", 120)?;
        let description = admin_optional(body.get("description"), 2000)?;
        let venue = admin_text(body.get("venue"), "Venue is required.", 160)?;
        let artwork = admin_optional(body.get("artwork"), 200)?;
        self.with(|conn| {
            require_any(conn, session, &["edit-event"])?;
            admin_event(conn, event_id)?;
            let start = require_date(body.get("start"), "Start time is not valid.")?;
            let end = require_date(body.get("end"), "End time is not valid.")?;
            let door = require_date(body.get("doorTime"), "Door time is not valid.")?;
            let sale_open = require_date(body.get("saleOpen"), "Sale open is not valid.")?;
            let sale_close = require_date(body.get("saleClose"), "Sale close is not valid.")?;
            admin_window(&start, &end, &door, &sale_open, &sale_close)?;
            conn.execute(
                "UPDATE events SET name=?1, description=?2, venue=?3, artwork=?4, start_at=?5, end_at=?6, door_time=?7, sale_open=?8, sale_close=?9 WHERE id=?10",
                params![name, description, venue, artwork, start, end, door, sale_open, sale_close, event_id],
            ).map_err(db_err)?;
            release_event_image(event_id, &artwork);
            let saved = admin_event(conn, event_id)?;
            Ok(admin_event_one(conn, &saved)?)
        })
    }

    pub fn admin_create_event(&self, session: &str, body: &Value) -> ApiResult<Value> {
        let name = admin_text(body.get("name"), "Name is required.", 120)?;
        let description = admin_optional(body.get("description"), 2000)?;
        let venue = admin_text(body.get("venue"), "Venue is required.", 160)?;
        let artwork = admin_optional(body.get("artwork"), 200)?;
        let start = require_date(body.get("start"), "Start time is not valid.")?;
        let end = require_date(body.get("end"), "End time is not valid.")?;
        let door = require_date(body.get("doorTime"), "Door time is not valid.")?;
        let sale_open = require_date(body.get("saleOpen"), "Sale open is not valid.")?;
        let sale_close = require_date(body.get("saleClose"), "Sale close is not valid.")?;
        admin_window(&start, &end, &door, &sale_open, &sale_close)?;
        let organizer_id = body.get("organizerId").and_then(Value::as_str).unwrap_or("").trim().to_string();
        if organizer_id.is_empty() {
            return Err(ApiError::new(StatusCode::BAD_REQUEST, "Choose an organizer."));
        }
        admin_id(&organizer_id)?;
        self.with(|conn| {
            require_any(conn, session, &["create-event"])?;
            let organizer = load_person(conn, &organizer_id)?.ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "Choose an organizer."))?;
            if !organizer.roles.iter().any(|role| role == "organizer") {
                return Err(ApiError::new(StatusCode::BAD_REQUEST, "Choose an organizer."));
            }
            let id = Uuid::new_v4().to_string();
            conn.execute(
                "INSERT INTO events (id, organizer_id, name, description, venue, start_at, end_at, door_time, artwork, sale_open, sale_close, status) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,'draft')",
                params![id, organizer_id, name, description, venue, start, end, door, artwork, sale_open, sale_close],
            ).map_err(db_err)?;
            let saved = admin_event(conn, &id)?;
            admin_event_one(conn, &saved)
        })
    }

    pub fn admin_delete_event(&self, session: &str, event_id: &str) -> ApiResult<Value> {
        admin_id(event_id)?;
        self.with(|conn| {
            require_any(conn, session, &["delete-event"])?;
            delete_event_row(conn, event_id)?;
            Ok(json!({ "deleted": true }))
        })
    }

    pub fn admin_categories(&self, session: &str, q: &str, event_id: &str, page: &str, page_size: &str) -> ApiResult<Value> {
        let (q, page, page_size) = list_page(q, page, page_size)?;
        let event_id = filter_id(event_id)?;
        self.with(|conn| {
            require_any(conn, session, CATALOG_ACTIONS)?;
            if !event_id.is_empty() {
                admin_event(conn, &event_id)?;
            }
            let (limit, offset) = page_window(page, page_size)?;
            let pattern = like_contains(&q);
            let total: i64 = conn.query_row(
                "SELECT COUNT(*) FROM classes c WHERE LOWER(c.name) LIKE ?1 AND (?2 = '' OR c.event_id = ?2)",
                params![pattern, event_id],
                |row| row.get(0),
            ).map_err(db_err)?;
            let stmt = conn.prepare(&format!(
                "SELECT c.id, c.event_id, e.name, c.name, c.quantity, c.face_price, c.per_person_limit, c.resale_allowed, c.cap_percent, c.issued_count, e.status, c.enabled FROM classes c JOIN events e ON e.id = c.event_id WHERE LOWER(c.name) LIKE ?1 AND (?2 = '' OR c.event_id = ?2) ORDER BY e.name, c.name, c.id LIMIT {limit} OFFSET {offset}"
            )).map_err(db_err)?;
            let categories = stmt.query_map(params![pattern, event_id], read_admin_category).map_err(db_err)?.collect::<Result<Vec<_>, _>>().map_err(db_err)?;
            Ok(json!({ "categories": categories, "page": page, "pageSize": page_size, "total": total }))
        })
    }

    pub fn admin_create_category(&self, session: &str, body: &Value) -> ApiResult<Value> {
        let event_id = filter_id(body.get("eventId").and_then(Value::as_str).unwrap_or(""))?;
        if event_id.is_empty() {
            return Err(ApiError::new(StatusCode::BAD_REQUEST, "Choose an event."));
        }
        let input = admin_class_input(body)?;
        self.with(|conn| {
            require_any(conn, session, &["create-category"])?;
            let event = admin_event(conn, &event_id)?;
            if event.status != "draft" {
                return Err(ApiError::new(StatusCode::CONFLICT, "Add a category only while the event is a draft."));
            }
            let count: i64 = conn.query_row("SELECT COUNT(*) FROM classes WHERE event_id = ?1", params![event_id], |row| row.get(0)).map_err(db_err)?;
            if count >= 8 {
                return Err(ApiError::new(StatusCode::CONFLICT, "An event can have at most 8 categories."));
            }
            let id = Uuid::new_v4().to_string();
            conn.execute(
                "INSERT INTO classes (id, event_id, name, quantity, face_price, per_person_limit, resale_allowed, cap_percent, issued_count) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,0)",
                params![id, event_id, input.name, input.quantity, input.face_price, input.per_person_limit, input.resale_allowed as i64, input.cap_percent],
            ).map_err(db_err)?;
            category_view(conn, &id)
        })
    }

    pub fn admin_save_category(&self, session: &str, category_id: &str, body: &Value) -> ApiResult<Value> {
        admin_id(category_id)?;
        self.with(|conn| {
            require_any(conn, session, &["edit-category"])?;
            let class = admin_class(conn, category_id)?;
            if class.issued_count == 0 {
                let input = admin_class_input(body)?;
                conn.execute(
                    "UPDATE classes SET name=?1, quantity=?2, face_price=?3, per_person_limit=?4, resale_allowed=?5, cap_percent=?6 WHERE id=?7",
                    params![input.name, input.quantity, input.face_price, input.per_person_limit, input.resale_allowed as i64, input.cap_percent, category_id],
                ).map_err(db_err)?;
            } else {
                refuse_changed(body, "quantity", class.quantity, "Quantity stays fixed after tickets are issued.")?;
                refuse_changed(body, "facePrice", class.face_price, "Face price stays fixed after tickets are issued.")?;
                refuse_changed(body, "perPersonLimit", class.per_person_limit, "The per-person limit stays fixed after tickets are issued.")?;
                let turn_on = body.get("resaleAllowed").and_then(Value::as_bool) == Some(true);
                let turn_off = body.get("resaleAllowed").and_then(Value::as_bool) == Some(false);
                if turn_on && !class.resale_allowed {
                    return Err(ApiError::new(StatusCode::BAD_REQUEST, "Resale that is off stays off."));
                }
                let mut next_cap = None;
                if let Some(value) = body.get("capPercent").filter(|item| !item.is_null()) {
                    if class.cap_percent.is_some() {
                        let next = require_i64(Some(value), "The resale cap must be 100 to 1000.", 100, 1000)?;
                        if class.cap_percent.is_some_and(|current| next > current) {
                            return Err(ApiError::new(StatusCode::BAD_REQUEST, "The resale cap cannot be raised."));
                        }
                        next_cap = Some(next);
                    }
                }
                let mut saved = class.clone();
                saved.name = admin_text(body.get("name"), "Name is required.", 80)?;
                let event = admin_event(conn, &class.event_id)?;
                let mut account = chain::class_account(&event.id, &class.id, class.face_price as u64, class.quantity as u32, class.issued_count as u32, class.resale_allowed, class.cap_percent.unwrap_or(0) as u16);
                if turn_off && class.resale_allowed {
                    state::tighten(&mut account, None).map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "Resale that is off stays off."))?;
                    saved.resale_allowed = false;
                }
                if let Some(next) = next_cap {
                    state::tighten(&mut account, Some(next as u16)).map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "The resale cap cannot be raised."))?;
                    saved.cap_percent = Some(next);
                }
                conn.execute(
                    "UPDATE classes SET name=?1, resale_allowed=?2, cap_percent=?3 WHERE id=?4",
                    params![saved.name, saved.resale_allowed as i64, saved.cap_percent, category_id],
                ).map_err(db_err)?;
            }
            category_view(conn, category_id)
        })
    }

    pub fn admin_delete_category(&self, session: &str, category_id: &str) -> ApiResult<Value> {
        admin_id(category_id)?;
        self.with(|conn| {
            require_any(conn, session, &["delete-category"])?;
            delete_category_row(conn, category_id)?;
            Ok(json!({ "deleted": true }))
        })
    }

    pub fn admin_tickets(&self, session: &str, q: &str, event_id: &str, category_id: &str, state: &str, page: &str, page_size: &str) -> ApiResult<Value> {
        let (q, page, page_size) = list_page(q, page, page_size)?;
        let event_id = filter_id(event_id)?;
        let category_id = filter_id(category_id)?;
        let state = ticket_state_filter(state)?;
        self.with(|conn| {
            require_any(conn, session, CATALOG_ACTIONS)?;
            if !event_id.is_empty() {
                admin_event(conn, &event_id)?;
            }
            if !category_id.is_empty() {
                admin_class(conn, &category_id)?;
            }
            let (limit, offset) = page_window(page, page_size)?;
            let pattern = like_contains(&q);
            let where_sql = "LOWER(t.ticket_number) LIKE ?1 AND (?2 = '' OR t.event_id = ?2) AND (?3 = '' OR t.class_id = ?3) AND (?4 = '' OR t.state = ?4)";
            let total: i64 = conn.query_row(
                &format!("SELECT COUNT(*) FROM tickets t WHERE {where_sql}"),
                params![pattern, event_id, category_id, state],
                |row| row.get(0),
            ).map_err(db_err)?;
            let stmt = conn.prepare(&format!(
                "SELECT t.ticket_number, t.seat, t.state, t.listing_price, e.id, e.name, c.id, c.name, IFNULL(p.display_name, ''), t.id, IFNULL(t.holder_id, ''), t.enabled FROM tickets t JOIN events e ON e.id = t.event_id JOIN classes c ON c.id = t.class_id LEFT JOIN people p ON p.id = t.holder_id WHERE {where_sql} ORDER BY t.ticket_number LIMIT {limit} OFFSET {offset}"
            )).map_err(db_err)?;
            let tickets = stmt.query_map(params![pattern, event_id, category_id, state], read_admin_ticket).map_err(db_err)?.collect::<Result<Vec<_>, _>>().map_err(db_err)?;
            let holders = holder_options(conn)?;
            Ok(json!({ "tickets": tickets, "holders": holders, "page": page, "pageSize": page_size, "total": total }))
        })
    }

    pub fn admin_transactions(&self, session: &str, q: &str, status: &str, mode: &str, page: &str, page_size: &str) -> ApiResult<Value> {
        let (q, page, page_size) = list_page(q, page, page_size)?;
        let status = transaction_status_filter(status)?;
        let requested = transaction_mode_filter(mode)?;
        self.with(|conn| {
            require_any(conn, session, &["view-dashboard"])?;
            let mode = if requested.is_empty() { crate::payments::mode(&ensure_site(conn)?.payment) } else { requested.clone() };
            let (limit, offset) = page_window(page, page_size)?;
            let pattern = like_contains(&q);
            let shared = "(LOWER(IFNULL(p.display_name, '')) LIKE ?1 OR LOWER(IFNULL(p.email, '')) LIKE ?1 OR LOWER(IFNULL(e.name, '')) LIKE ?1 OR LOWER(IFNULL(c.name, '')) LIKE ?1 OR LOWER(th.hold_id) LIKE ?1 OR LOWER(th.summary) LIKE ?1) AND (?2 = '' OR th.status = ?2)";
            let from_sql = format!("FROM transaction_history th LEFT JOIN holds h ON h.id = th.hold_id LEFT JOIN classes c ON c.id = h.class_id LEFT JOIN events e ON e.id = c.event_id LEFT JOIN people p ON p.id = th.person_id WHERE {shared}");
            let sandbox: i64 = conn.query_row(&format!("SELECT COUNT(*) {from_sql} AND th.mode = ?3"), params![pattern, status, "sandbox"], |row| row.get(0)).map_err(db_err)?;
            let production: i64 = conn.query_row(&format!("SELECT COUNT(*) {from_sql} AND th.mode = ?3"), params![pattern, status, "production"], |row| row.get(0)).map_err(db_err)?;
            let total = if mode == "production" { production } else { sandbox };
            let stmt = conn.prepare(&format!(
                "SELECT th.id, th.time, th.status, th.kind, th.amount, th.summary, th.hold_id, IFNULL(p.display_name, ''), IFNULL(p.email, ''), IFNULL(e.name, ''), IFNULL(c.name, ''), IFNULL(th.provider_ref, ''), th.mode {from_sql} AND th.mode = ?3 ORDER BY th.time DESC, th.id DESC LIMIT {limit} OFFSET {offset}"
            )).map_err(db_err)?;
            let transactions = stmt.query_map(params![pattern, status, mode], read_transaction).map_err(db_err)?.collect::<Result<Vec<_>, _>>().map_err(db_err)?;
            Ok(json!({ "transactions": transactions, "page": page, "pageSize": page_size, "total": total, "mode": mode, "sandbox": sandbox, "production": production }))
        })
    }

    pub fn payouts(&self, session: &str) -> ApiResult<Value> {
        self.with(|conn| {
            let person = require_buyer(conn, session)?;
            seller_payouts(conn, &person.id)
        })
    }

    pub fn save_payout_account(&self, session: &str, body: &Value) -> ApiResult<Value> {
        let bank = payout_bank(body.get("bank"))?;
        let account_name = require_name(body.get("accountName"))?;
        let account_number = payout_account_number(body.get("accountNumber"))?;
        self.with(|conn| {
            let person = require_buyer(conn, session)?;
            conn.execute(
                "INSERT INTO payout_accounts (person_id, bank, account_name, account_number) VALUES (?1, ?2, ?3, ?4) ON DUPLICATE KEY UPDATE bank = VALUES(bank), account_name = VALUES(account_name), account_number = VALUES(account_number)",
                params![person.id, bank, account_name, account_number],
            ).map_err(db_err)?;
            seller_payouts(conn, &person.id)
        })
    }

    pub fn admin_payouts(&self, session: &str, q: &str, status: &str, page: &str, page_size: &str) -> ApiResult<Value> {
        let (q, page, page_size) = list_page(q, page, page_size)?;
        let status = payout_status_filter(status)?;
        self.with(|conn| {
            require_any(conn, session, &["view-dashboard"])?;
            let mode = active_payment_mode(conn)?;
            let (limit, offset) = page_window(page, page_size)?;
            let pattern = like_contains(&q);
            let shared = "py.mode = ?1 AND (?2 = '' OR py.status = ?2) AND (LOWER(IFNULL(p.display_name, '')) LIKE ?3 OR LOWER(IFNULL(p.email, '')) LIKE ?3 OR LOWER(IFNULL(e.name, '')) LIKE ?3 OR LOWER(IFNULL(t.ticket_number, '')) LIKE ?3 OR LOWER(IFNULL(a.bank, '')) LIKE ?3 OR LOWER(IFNULL(py.reference, '')) LIKE ?3)";
            let from_sql = format!("FROM payouts py LEFT JOIN people p ON p.id = py.person_id LEFT JOIN tickets t ON t.id = py.ticket_id LEFT JOIN events e ON e.id = t.event_id LEFT JOIN payout_accounts a ON a.person_id = py.person_id WHERE {shared}");
            let (owed, sent): (i64, i64) = conn.query_row(
                "SELECT COALESCE(SUM(CASE WHEN status = 'owed' THEN amount ELSE 0 END), 0), COALESCE(SUM(CASE WHEN status = 'sent' THEN amount ELSE 0 END), 0) FROM payouts WHERE mode = ?1",
                params![mode],
                |row| Ok((row.get(0)?, row.get(1)?)),
            ).map_err(db_err)?;
            let total: i64 = conn.query_row(&format!("SELECT COUNT(*) {from_sql}"), params![mode, status, pattern], |row| row.get(0)).map_err(db_err)?;
            let stmt = conn.prepare(&format!(
                "SELECT py.id, py.time, py.status, py.amount, IFNULL(p.display_name, ''), IFNULL(p.email, ''), IFNULL(e.name, ''), IFNULL(t.ticket_number, ''), IFNULL(a.bank, ''), IFNULL(a.account_name, ''), IFNULL(a.account_number, ''), IFNULL(py.reference, ''), IFNULL(py.sent_at, ''), py.mode {from_sql} ORDER BY py.time DESC, py.id DESC LIMIT {limit} OFFSET {offset}"
            )).map_err(db_err)?;
            let payouts = stmt.query_map(params![mode, status, pattern], read_admin_payout).map_err(db_err)?.collect::<Result<Vec<_>, _>>().map_err(db_err)?;
            Ok(json!({ "payouts": payouts, "page": page, "pageSize": page_size, "total": total, "mode": mode, "owed": owed, "sent": sent }))
        })
    }

    pub fn send_payout(&self, session: &str, id: &str, body: &Value) -> ApiResult<Value> {
        admin_id(id)?;
        let reference = clip(body.get("reference"));
        if reference.is_empty() {
            return Err(ApiError::new(StatusCode::BAD_REQUEST, "Enter the transfer reference."));
        }
        if reference.chars().count() > 80 {
            return Err(ApiError::new(StatusCode::BAD_REQUEST, "Text is too long."));
        }
        self.with(|conn| {
            require_any(conn, session, &["view-dashboard"])?;
            let mode = active_payment_mode(conn)?;
            let found: Option<(String, String, String)> = conn.query_row(
                "SELECT py.status, py.mode, IFNULL(a.person_id, '') FROM payouts py LEFT JOIN payout_accounts a ON a.person_id = py.person_id WHERE py.id = ?1",
                params![id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            ).optional().map_err(db_err)?;
            let Some((status, row_mode, account)) = found else {
                return Err(ApiError::new(StatusCode::NOT_FOUND, "Payout not found."));
            };
            if status == "sent" {
                return Err(ApiError::new(StatusCode::CONFLICT, "This payout is already sent."));
            }
            if row_mode != mode {
                return Err(ApiError::new(StatusCode::CONFLICT, "This payout is in another payment mode."));
            }
            if account.is_empty() {
                return Err(ApiError::new(StatusCode::CONFLICT, "The seller has no bank account."));
            }
            let changed = conn.execute(
                "UPDATE payouts SET status = 'sent', reference = ?1, sent_at = ?2 WHERE id = ?3 AND status = 'owed' AND mode = ?4",
                params![reference, now_stamp(), id, mode],
            ).map_err(db_err)?;
            if changed == 0 {
                return Err(ApiError::new(StatusCode::CONFLICT, "This payout is already sent."));
            }
            Ok(json!({ "sent": true }))
        })
    }

    pub fn admin_dashboard(&self, session: &str) -> ApiResult<Value> {
        self.with(|conn| {
            let person = require_any(conn, session, &["view-dashboard"])?;
            let mut body = serde_json::Map::new();
            let events = allows_any(conn, &person.roles, &["view-event", "create-event", "edit-event", "delete-event", "open-event", "admin.catalog"])?;
            let categories = allows_any(conn, &person.roles, &["view-category", "create-category", "edit-category", "delete-category", "admin.catalog"])?;
            let tickets = allows_any(conn, &person.roles, &["view-ticket", "create-ticket", "edit-ticket", "delete-ticket", "admin.catalog"])?;
            if events {
                body.insert("events".into(), event_status_counts(conn, None)?);
            }
            if categories {
                let total: i64 = conn.query_row("SELECT COUNT(*) FROM classes", params![], |row| row.get(0)).map_err(db_err)?;
                body.insert("categories".into(), json!(total));
            }
            if tickets {
                body.insert("tickets".into(), ticket_state_counts(conn, None)?);
            }
            if events || tickets {
                body.insert("risk".into(), risk_totals(conn, None)?);
            }
            body.insert("payments".into(), payment_counts(conn)?);
            body.insert("revenue".into(), paid_revenue(conn, None)?);
            body.insert("profit".into(), platform_profit(conn)?);
            if allows_any(conn, &person.roles, &["view-user", "create-user", "edit-user", "delete-user", "impersonate-user", "admin.users"])? {
                let total: i64 = conn.query_row("SELECT COUNT(*) FROM people", params![], |row| row.get(0)).map_err(db_err)?;
                let unverified: i64 = conn.query_row("SELECT COUNT(*) FROM people WHERE email_verified = 0", params![], |row| row.get(0)).map_err(db_err)?;
                body.insert("accounts".into(), json!({ "total": total, "unverified": unverified }));
            }
            Ok(Value::Object(body))
        })
    }

    pub fn admin_delete_transaction(&self, session: &str, id: &str) -> ApiResult<Value> {
        admin_id(id)?;
        self.with(|conn| {
            require_any(conn, session, &["view-dashboard"])?;
            let found: Option<(String, String)> = conn.query_row(
                "SELECT hold_id, mode FROM transaction_history WHERE id = ?1",
                params![id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            ).optional().map_err(db_err)?;
            let Some((hold_id, mode)) = found else {
                return Err(ApiError::new(StatusCode::NOT_FOUND, "Transaction not found."));
            };
            if mode != "sandbox" {
                return Err(ApiError::new(StatusCode::CONFLICT, "A production transaction stays."));
            }
            conn.execute("DELETE FROM transaction_history WHERE id = ?1", params![id]).map_err(db_err)?;
            let left: i64 = conn.query_row("SELECT COUNT(*) FROM transaction_history WHERE hold_id = ?1", params![hold_id], |row| row.get(0)).map_err(db_err)?;
            if left == 0 {
                let hold = conn.query_row(
                    "SELECT id, person_id, class_id, amount, status, kind, expires_at, ticket_ids, mode, platform_fee FROM holds WHERE id = ?1",
                    params![hold_id],
                    read_hold,
                ).optional().map_err(db_err)?;
                if let Some(hold) = hold.filter(|hold| hold.mode == "sandbox") {
                    let _ = release_hold(conn, &hold, None);
                    conn.execute(
                        "UPDATE tickets SET state = IF(hold_origin = 2, 'listed', 'issued'), holder_id = IF(hold_origin = 2, holder_id, NULL), held_for_id = NULL, hold_id = NULL, hold_origin = 0 WHERE hold_id = ?1 AND state = 'held'",
                        params![hold.id],
                    ).map_err(db_err)?;
                    conn.execute("DELETE FROM payments WHERE hold_id = ?1", params![hold.id]).map_err(db_err)?;
                    conn.execute("DELETE FROM holds WHERE id = ?1", params![hold.id]).map_err(db_err)?;
                }
            }
            Ok(json!({ "deleted": true }))
        })
    }

    pub fn admin_create_ticket(&self, session: &str, body: &Value) -> ApiResult<Value> {
        let category_id = body.get("categoryId").and_then(Value::as_str).unwrap_or("").trim().to_string();
        if category_id.is_empty() {
            return Err(ApiError::new(StatusCode::BAD_REQUEST, "Choose a category."));
        }
        admin_id(&category_id)?;
        self.with(|conn| {
            require_any(conn, session, &["create-ticket"])?;
            let class = admin_class(conn, &category_id)?;
            let event = admin_event(conn, &class.event_id)?;
            if event.status != "published" {
                return Err(ApiError::new(StatusCode::CONFLICT, "Publish the event before adding a ticket."));
            }
            let tx = conn.unchecked_transaction().map_err(db_err)?;
            let seat: i64 = tx.query_row("SELECT COALESCE(MAX(seat), -1) + 1 FROM tickets WHERE class_id = ?1", params![class.id], |row| row.get(0)).map_err(db_err)?;
            if seat >= 5000 {
                return Err(ApiError::new(StatusCode::CONFLICT, "A category can have at most 5000 tickets."));
            }
            let write = admin_ticket_write(&tx, body, &class, seat, false)?;
            if seat >= class.quantity {
                tx.execute("UPDATE classes SET quantity = ?1 WHERE id = ?2", params![seat + 1, class.id]).map_err(db_err)?;
            }
            let number = admin_ticket_number(&tx, &class.id, seat)?;
            let id = Uuid::new_v4().to_string();
            let class_key = state::class_pda(&chain::id_seed("event", &class.event_id), &chain::id_seed("class", &class.id)).0;
            let mint = state::mint_pda(&class_key, seat as u32).0;
            let escrow = escrow_pda(&mint).0;
            let chain_address = state::ticket_pda(&class_key, seat as u32).0.to_string();
            tx.execute(
                "INSERT INTO tickets (id, ticket_number, class_id, event_id, seat, state, holder_id, held_for_id, mint_address, escrow_address, token_account, listing_price, hold_origin, primary_done, chain_address) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,0,?13,?14)",
                params![id, number, class.id, class.event_id, seat, write.state, write.holder_id, write.held_for_id, mint.to_string(), escrow.to_string(), escrow.to_string(), write.listing_price, write.primary_done, chain_address],
            ).map_err(db_err)?;
            add_history(&tx, &id, "issued", "Added from the admin catalog.")?;
            tx.commit().map_err(db_err)?;
            admin_ticket_one(conn, &id)
        })
    }

    pub fn admin_save_ticket(&self, session: &str, ticket_id: &str, body: &Value) -> ApiResult<Value> {
        admin_id(ticket_id)?;
        self.with(|conn| {
            require_any(conn, session, &["edit-ticket"])?;
            let ticket = load_ticket(conn, ticket_id)?;
            ticket_in_checkout(conn, &ticket)?;
            let class = admin_class(conn, &ticket.class_id)?;
            let write = admin_ticket_write(conn, body, &class, ticket.seat as i64, ticket.primary_done || ticket.settled_hold.is_some())?;
            conn.execute(
                "UPDATE tickets SET state = ?1, holder_id = ?2, held_for_id = ?3, listing_price = ?4, primary_done = ?5 WHERE id = ?6",
                params![write.state, write.holder_id, write.held_for_id, write.listing_price, write.primary_done, ticket.id],
            ).map_err(db_err)?;
            add_history(conn, &ticket.id, "adjusted", "Updated from the admin catalog.")?;
            admin_ticket_one(conn, &ticket.id)
        })
    }

    pub fn admin_delete_ticket(&self, session: &str, ticket_id: &str) -> ApiResult<Value> {
        admin_id(ticket_id)?;
        self.with(|conn| {
            require_any(conn, session, &["delete-ticket"])?;
            delete_ticket_row(conn, ticket_id)?;
            Ok(json!({ "deleted": true }))
        })
    }

    pub fn admin_bulk(&self, session: &str, resource: &str, body: &Value) -> ApiResult<Value> {
        let action = bulk_action(body)?;
        let ids = bulk_ids(body, resource == "roles")?;
        self.with(|conn| {
            let actor = match (resource, action.as_str()) {
                ("users", "delete") => require_any(conn, session, &["delete-user"])?,
                ("users", "enable" | "disable") => require_any(conn, session, &["edit-user"])?,
                ("roles", "delete") => require_any(conn, session, &["delete-role"])?,
                ("roles", "enable" | "disable") => require_any(conn, session, &["edit-role"])?,
                ("events", "delete") => require_any(conn, session, &["delete-event"])?,
                ("events", "enable" | "disable") => require_any(conn, session, &["edit-event"])?,
                ("categories", "delete") => require_any(conn, session, &["delete-category"])?,
                ("categories", "enable" | "disable") => require_any(conn, session, &["edit-category"])?,
                ("tickets", "delete") => require_any(conn, session, &["delete-ticket"])?,
                ("tickets", "enable" | "disable") => require_any(conn, session, &["edit-ticket"])?,
                _ => return Err(ApiError::new(StatusCode::BAD_REQUEST, "Choose a bulk action.")),
            };
            let mut done = 0_i64;
            let mut skipped = Vec::new();
            for id in &ids {
                match apply_bulk(conn, resource, &action, id, &actor.id) {
                    Ok(()) => done += 1,
                    Err(error) => skipped.push(json!({ "id": id, "error": error.message })),
                }
            }
            Ok(json!({ "done": done, "skipped": skipped }))
        })
    }
}

struct EventInput {
    name: String,
    description: String,
    venue: String,
    start: String,
    end: String,
    door_time: String,
    artwork: String,
    sale_open: String,
    sale_close: String,
    classes: Vec<ClassInput>,
}

struct ClassInput {
    name: String,
    quantity: i64,
    face_price: i64,
    per_person_limit: i64,
    resale_allowed: bool,
    cap_percent: Option<i64>,
}

fn read_event(body: &Value) -> ApiResult<EventInput> {
    let classes = body.get("classes").and_then(Value::as_array).ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "A class count must be 1 to 8."))?;
    if !(1..=8).contains(&classes.len()) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "A class count must be 1 to 8."));
    }
    let mut parsed = Vec::new();
    for class in classes {
        let name = require_text(class.get("name"), "The category name is required.", 80)?;
        let quantity = require_i64(class.get("quantity"), "Ticket quantity must be 1 to 5000.", 1, 5000)?;
        let face_price = require_i64(class.get("facePrice"), "The price is not valid.", 1, 100_000_000)?;
        let per_person_limit = require_i64(class.get("perPersonLimit"), "The per-person limit must be 1 to 20.", 1, 20)?;
        let resale_allowed = class.get("resaleAllowed").and_then(Value::as_bool).unwrap_or(false);
        let cap_percent = if resale_allowed {
            Some(require_i64(class.get("capPercent"), "The resale cap is required, from 100% to 1000% of the face price.", 100, 1000)?)
        } else {
            None
        };
        chain::check_class(face_price as u64, quantity as u32, resale_allowed, cap_percent.unwrap_or(0) as u16)?;
        parsed.push(ClassInput { name, quantity, face_price, per_person_limit, resale_allowed, cap_percent });
    }
    let input = EventInput {
        name: require_text(body.get("name"), "The event name is required.", 120)?,
        description: optional_text(body.get("description"), 2000)?,
        venue: require_text(body.get("venue"), "The venue is required.", 160)?,
        start: require_date(body.get("start"), "The start time is not valid.")?,
        end: require_date(body.get("end"), "The end time is not valid.")?,
        door_time: require_date(body.get("doorTime"), "The door time is not valid.")?,
        artwork: optional_text(body.get("artwork"), 200)?,
        sale_open: require_date(body.get("saleOpen"), "The sale opening time is not valid.")?,
        sale_close: require_date(body.get("saleClose"), "The sale closing time is not valid.")?,
        classes: parsed,
    };
    check_window(&input)?;
    Ok(input)
}

fn validate_saved(event: &EventRow, classes: &[ClassRow]) -> ApiResult<()> {
    if classes.is_empty() || classes.len() > 8 {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "A class count must be 1 to 8."));
    }
    for class in classes {
        chain::check_class(class.face_price as u64, class.quantity as u32, class.resale_allowed, class.cap_percent.unwrap_or(0) as u16)?;
    }
    let input = EventInput {
        name: event.name.clone(),
        description: event.description.clone(),
        venue: event.venue.clone(),
        start: event.start.clone(),
        end: event.end.clone(),
        door_time: event.door_time.clone(),
        artwork: event.artwork.clone(),
        sale_open: event.sale_open.clone(),
        sale_close: event.sale_close.clone(),
        classes: Vec::new(),
    };
    check_window(&input)
}

fn check_window(input: &EventInput) -> ApiResult<()> {
    if parse_time(&input.end)? <= parse_time(&input.start)? {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "The end time must be after the start time."));
    }
    if parse_time(&input.door_time)? > parse_time(&input.end)? {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Door time cannot be after the event ends."));
    }
    if parse_time(&input.sale_close)? <= parse_time(&input.sale_open)? {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "The sale must close after it opens."));
    }
    Ok(())
}

fn insert_event(conn: &Connection, id: &str, organizer: &str, input: &EventInput) -> ApiResult<()> {
    conn.execute("INSERT INTO events (id, organizer_id, name, description, venue, start_at, end_at, door_time, artwork, sale_open, sale_close, status) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,'draft')", params![id, organizer, input.name, input.description, input.venue, input.start, input.end, input.door_time, input.artwork, input.sale_open, input.sale_close]).map_err(db_err)?;
    insert_classes(conn, id, &input.classes)
}

fn insert_classes(conn: &Connection, event_id: &str, classes: &[ClassInput]) -> ApiResult<()> {
    for class in classes {
        conn.execute("INSERT INTO classes (id, event_id, name, quantity, face_price, per_person_limit, resale_allowed, cap_percent, issued_count) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,0)", params![Uuid::new_v4().to_string(), event_id, class.name, class.quantity, class.face_price, class.per_person_limit, class.resale_allowed as i64, class.cap_percent]).map_err(db_err)?;
    }
    Ok(())
}

fn screen(conn: &Connection, person: &Person, body: &Value) -> ApiResult<Value> {
    if let Some(ticket_id) = body.get("ticketId").and_then(Value::as_str) {
        valid_id(ticket_id)?;
        let ticket = load_ticket(conn, ticket_id)?;
        if !row_on(conn, "tickets", ticket_id)? || !row_on(conn, "classes", &ticket.class_id)? || !row_on(conn, "events", &ticket.event_id)? {
            return Err(ApiError::new(StatusCode::CONFLICT, "This listing is not available."));
        }
        if ticket.holder_id.as_deref() == Some(person.id.as_str()) && ticket.state == "listed" {
            return Err(ApiError::new(StatusCode::BAD_REQUEST, "You cannot buy your own listing."));
        }
        let class = load_class(conn, &ticket.class_id)?;
        if !listing_open(&ticket, &class)? {
            return Err(ApiError::new(StatusCode::CONFLICT, "This listing is not available."));
        }
        let event = load_event(conn, &ticket.event_id)?;
        if now_ms() > parse_time(&event.end)? {
            return Err(ApiError::new(StatusCode::CONFLICT, "This event has ended."));
        }
        let allowance = class.per_person_limit - cap_count(conn, &person.id, &class.id)?;
        if allowance <= 0 {
            return record_screen(conn, person, &class.id, 1, "limit", 0);
        }
        if person.phone.ends_with("99") && !person.step_up {
            return record_screen(conn, person, &class.id, 1, "step-up", 1);
        }
        return record_screen(conn, person, &class.id, 1, "allow", 1);
    }
    let class_id = body.get("classId").and_then(Value::as_str).unwrap_or("");
    valid_id(class_id)?;
    let class = load_class(conn, class_id)?;
    if !row_on(conn, "classes", &class.id)? {
        return Err(ApiError::new(StatusCode::CONFLICT, "This category is disabled."));
    }
    let event = published_event(conn, &class.event_id)?;
    let quantity = require_i64(body.get("quantity"), "Quantity must be 1 to 20.", 1, 20)?;
    let now = now_ms();
    if now < parse_time(&event.sale_open)? {
        return Err(ApiError::new(StatusCode::CONFLICT, "The sale has not opened."));
    }
    if now > parse_time(&event.sale_close)? {
        return Err(ApiError::new(StatusCode::CONFLICT, "The sale has closed."));
    }
    let remaining = count_state(conn, &class.id, "issued")?;
    if remaining < 1 {
        return Err(ApiError::new(StatusCode::CONFLICT, "This category is sold out."));
    }
    let allowance = class.per_person_limit - cap_count(conn, &person.id, &class.id)?;
    if allowance <= 0 {
        return record_screen(conn, person, &class.id, quantity, "limit", 0);
    }
    if quantity > allowance || quantity > remaining {
        return record_screen(conn, person, &class.id, quantity, "limit", allowance.min(remaining));
    }
    if person.phone.ends_with("99") && !person.step_up {
        return record_screen(conn, person, &class.id, quantity, "step-up", quantity);
    }
    record_screen(conn, person, &class.id, quantity, "allow", quantity)
}

fn record_screen(conn: &Connection, person: &Person, class_id: &str, requested: i64, outcome: &str, allowed: i64) -> ApiResult<Value> {
    let id = Uuid::new_v4().to_string();
    let group = if outcome == "allow" { None } else if outcome == "step-up" { Some("g-step") } else { Some("g-cap") };
    conn.execute("INSERT INTO attempts (id, person_id, class_id, requested_quantity, outcome, allowed_quantity, group_id, time) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)", params![id, person.id, class_id, requested, outcome, allowed, group, now_stamp()]).map_err(db_err)?;
    let message = if outcome == "step-up" {
        "We need a short check before payment."
    } else if outcome == "limit" && allowed > 0 {
        return Ok(json!({ "outcome": outcome, "allowedQuantity": allowed, "message": format!("This account can buy {allowed} tickets in this category."), "attemptId": id }));
    } else if outcome == "limit" {
        "This identity is already at the ticket limit."
    } else {
        ""
    };
    Ok(json!({ "outcome": outcome, "allowedQuantity": allowed, "message": message, "attemptId": id }))
}

fn open_hold(conn: &Connection, person: &Person, body: &Value, chain: Option<&sorak::svm::Ledger>) -> ApiResult<HoldRow> {
    let hold_id = Uuid::new_v4().to_string();
    let mut chosen = Vec::new();
    let amount;
    let mut kind = "primary".to_string();
    let class_id;
    if let Some(ticket_id) = body.get("ticketId").and_then(Value::as_str) {
        valid_id(ticket_id)?;
        let ticket = lock_ticket(conn, ticket_id)?;
        if !row_on(conn, "tickets", ticket_id)? || !row_on(conn, "classes", &ticket.class_id)? || !row_on(conn, "events", &ticket.event_id)? {
            return Err(ApiError::new(StatusCode::CONFLICT, "This listing is not available."));
        }
        let event = load_event(conn, &ticket.event_id)?;
        let class = load_class(conn, &ticket.class_id)?;
        if ticket.holder_id.as_deref() == Some(person.id.as_str()) && ticket.state == "listed" {
            return Err(ApiError::new(StatusCode::BAD_REQUEST, "You cannot buy your own listing."));
        }
        if !listing_open(&ticket, &class)? {
            return Err(ApiError::new(StatusCode::CONFLICT, "This listing is not available."));
        }
        if now_ms() > parse_time(&event.end)? {
            return Err(ApiError::new(StatusCode::CONFLICT, "This event has ended."));
        }
        if cap_count(conn, &person.id, &class.id)? >= class.per_person_limit {
            return Err(ApiError::new(StatusCode::CONFLICT, "This identity is already at the ticket limit."));
        }
        amount = ticket.listing_price.unwrap_or(0);
        kind = "resale".into();
        class_id = class.id.clone();
        hold_one(conn, &ticket, person, true, &hold_id, chain)?;
        chosen.push(ticket.id);
    } else {
        let id = body.get("classId").and_then(Value::as_str).unwrap_or("");
        valid_id(id)?;
        let class = load_class(conn, id)?;
        if !row_on(conn, "classes", &class.id)? {
            return Err(ApiError::new(StatusCode::CONFLICT, "This category is disabled."));
        }
        let event = load_event(conn, &class.event_id)?;
        if !row_on(conn, "events", &event.id)? {
            return Err(ApiError::new(StatusCode::NOT_FOUND, "Event not found."));
        }
        let quantity = require_i64(body.get("quantity"), "Quantity must be 1 to 20.", 1, 20)?;
        let now = now_ms();
        if now < parse_time(&event.sale_open)? {
            return Err(ApiError::new(StatusCode::CONFLICT, "The sale has not opened."));
        }
        if now > parse_time(&event.sale_close)? {
            return Err(ApiError::new(StatusCode::CONFLICT, "The sale has closed."));
        }
        let allowance = class.per_person_limit - cap_count(conn, &person.id, &class.id)?;
        if quantity > allowance {
            let message = if allowance > 0 { format!("This account can buy {allowance} tickets in this category.") } else { "This identity is already at the ticket limit.".into() };
            return Err(ApiError::new(StatusCode::CONFLICT, message));
        }
        let available = issued_tickets(conn, &class.id, quantity)?;
        if available.len() < quantity as usize {
            return Err(ApiError::new(StatusCode::CONFLICT, "This category is sold out."));
        }
        amount = class.face_price * quantity;
        class_id = class.id.clone();
        for ticket in &available {
            hold_one(conn, ticket, person, false, &hold_id, chain)?;
            chosen.push(ticket.id.clone());
        }
    }
    let site = ensure_site(conn)?;
    let platform_fee = crate::payments::fee_of(amount, crate::payments::fee_bps(&site.payment));
    let hold = HoldRow {
        id: hold_id,
        person_id: person.id.clone(),
        class_id,
        amount,
        status: "open".into(),
        kind,
        expires_at: (Utc::now() + chrono::Duration::minutes(10)).to_rfc3339(),
        ticket_ids: chosen,
        mode: crate::payments::mode(&site.payment),
        platform_fee,
    };
    conn.execute("INSERT INTO holds (id, person_id, class_id, amount, status, kind, expires_at, ticket_ids, mode, platform_fee) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)", params![hold.id, hold.person_id, hold.class_id, hold.amount, hold.status, hold.kind, hold.expires_at, serde_json::to_string(&hold.ticket_ids).unwrap_or_else(|_| "[]".into()), hold.mode, hold.platform_fee]).map_err(db_err)?;
    for ticket_id in &hold.ticket_ids {
        conn.execute("UPDATE tickets SET hold_id = ?1 WHERE id = ?2", params![hold.id, ticket_id]).map_err(db_err)?;
    }
    add_transaction(conn, &hold, "open", transaction_summary("open"))?;
    Ok(hold)
}

fn hold_one(conn: &Connection, ticket: &TicketRow, person: &Person, resale: bool, hold_id: &str, chain: Option<&sorak::svm::Ledger>) -> ApiResult<()> {
    let mut chain_ticket = to_chain(ticket)?;
    let buyer = person_key(&person.id);
    let hold_bytes = chain::hold_seed(hold_id);
    if resale {
        state::hold_resale(&mut chain_ticket, buyer, hold_bytes).map_err(chain::map_rule)?;
    } else {
        state::hold_primary(&mut chain_ticket, buyer, hold_bytes).map_err(chain::map_rule)?;
    }
    let expected = if resale { "listed" } else { "issued" };
    let changed = conn.execute(
        "UPDATE tickets SET state = 'held', held_for_id = ?1, hold_origin = ?2 WHERE id = ?3 AND state = ?4",
        params![person.id, if resale { 2 } else { 1 }, ticket.id, expected],
    ).map_err(db_err)?;
    if changed != 1 {
        return Err(ApiError::new(StatusCode::CONFLICT, if resale { "This listing is not available." } else { "This category is sold out." }));
    }
    if let Some(ledger) = chain {
        let key = ticket_key(ticket);
        prepare_ledger(ledger, ticket, key, resale)?;
        ledger.hold(key, person_seed(&person.id), hold_bytes, resale).map_err(chain_err)?;
    }
    Ok(())
}

fn owe_payout(conn: &Connection, person_id: &str, hold_id: &str, ticket_id: &str, amount: i64, mode: &str) -> ApiResult<()> {
    let mode = if mode == "production" { "production" } else { "sandbox" };
    let existing: Option<String> = conn.query_row(
        "SELECT id FROM payouts WHERE ticket_id = ?1 AND hold_id = ?2",
        params![ticket_id, hold_id],
        |row| row.get(0),
    ).optional().map_err(db_err)?;
    if existing.is_some() {
        return Ok(());
    }
    conn.execute(
        "INSERT IGNORE INTO payouts (id, person_id, hold_id, ticket_id, amount, mode, status, reference, time, sent_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'owed', NULL, ?7, NULL)",
        params![Uuid::new_v4().to_string(), person_id, hold_id, ticket_id, amount, mode, now_stamp()],
    ).map_err(db_err)?;
    Ok(())
}

fn settle_hold(conn: &Connection, hold: &HoldRow, chain: Option<&sorak::svm::Ledger>) -> ApiResult<()> {
    let buyer = person_key(&hold.person_id);
    let seed = person_seed(&hold.person_id);
    let hold_bytes = chain::hold_seed(&hold.id);
    let ledger = chain.cloned();
    let mut follow: Vec<Box<dyn FnOnce(&sorak::svm::Ledger) -> Result<(), String> + Send>> = Vec::new();
    for ticket_id in &hold.ticket_ids {
        let mut ticket = load_ticket(conn, ticket_id)?;
        let class = load_class(conn, &ticket.class_id)?;
        let mint = ticket.mint_address.parse::<Pubkey>().map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "This ticket has no mint."))?;
        let destination = token_pda(&buyer, &mint).0;
        let mut chain_ticket = to_chain(&ticket)?;
        chain_ticket.hold_id = hold_bytes;
        if hold.kind == "resale" {
            let cap = class.cap_percent.unwrap_or(0) as u16;
            state::complete_resale(&mut chain_ticket, buyer, hold_bytes, destination, class.face_price as u64, class.resale_allowed, cap, now_ms() / 1000).map_err(chain::map_rule)?;
            if ledger.is_some() {
                let key = ticket_key(&ticket);
                let class_key = load_class_key(&ticket.event_id, &ticket.class_id);
                let mint = parse_key(&ticket.mint_address)?;
                let source = parse_key(&ticket.token_account)?;
                follow.push(Box::new(move |ledger| ledger.complete_resale(key, class_key, seed, hold_bytes, mint, source)));
            }
            let previous = ticket.holder_id.clone();
            let owed_amount = ticket.listing_price.filter(|price| *price > 0).unwrap_or(hold.amount);
            ticket.holder_id = Some(hold.person_id.clone());
            ticket.state = "owned".into();
            ticket.held_for_id = None;
            ticket.listing_price = None;
            ticket.token_account = destination.to_string();
            ticket.settled_hold = Some(hold.id.clone());
            ticket.hold_id = None;
            ticket.hold_origin = 0;
            ticket.primary_done = true;
            save_ticket(conn, &ticket)?;
            if let Some(seller_id) = previous.as_ref().filter(|id| !id.is_empty() && *id != &hold.person_id) {
                if owed_amount > 0 {
                    owe_payout(conn, seller_id, &hold.id, &ticket.id, owed_amount, &hold.mode)?;
                }
            }
            let seller = previous.as_ref().and_then(|id| display_name(conn, id).ok()).flatten().unwrap_or_else(|| "the seller".into());
            add_history(conn, &ticket.id, "resale", &format!("Bought from {seller}."))?;
            if owed_amount > 0 {
                add_history(conn, &ticket.id, "resale", &format!("Sold at {}. That price is owed to the previous holder.", idr(owed_amount)))?;
            }
        } else {
            state::complete_primary(&mut chain_ticket, buyer, hold_bytes, destination, now_ms() / 1000).map_err(chain::map_rule)?;
            if ledger.is_some() {
                let key = ticket_key(&ticket);
                let mint = parse_key(&ticket.mint_address)?;
                let escrow = parse_key(&ticket.escrow_address)?;
                follow.push(Box::new(move |ledger| ledger.complete_primary(key, seed, hold_bytes, mint, escrow)));
            }
            ticket.holder_id = Some(hold.person_id.clone());
            ticket.state = "owned".into();
            ticket.held_for_id = None;
            ticket.token_account = destination.to_string();
            ticket.settled_hold = Some(hold.id.clone());
            ticket.hold_id = None;
            ticket.hold_origin = 0;
            ticket.primary_done = true;
            save_ticket(conn, &ticket)?;
            add_history(conn, &ticket.id, "purchased", "Bought at face price.")?;
        }
    }
    conn.execute("UPDATE holds SET status = 'paid' WHERE id = ?1", params![hold.id]).map_err(db_err)?;
    if let Some(ledger) = ledger {
        if !follow.is_empty() {
            std::thread::Builder::new().name("sorak-settle".into()).spawn(move || {
                for job in follow {
                    if let Err(error) = job(&ledger) {
                        eprintln!("ledger settle: {error}");
                    }
                }
            }).ok();
        }
    }
    Ok(())
}

fn release_hold(conn: &Connection, hold: &HoldRow, chain: Option<&sorak::svm::Ledger>) -> ApiResult<()> {
    let hold_bytes = chain::hold_seed(&hold.id);
    for ticket_id in &hold.ticket_ids {
        let mut ticket = load_ticket(conn, ticket_id)?;
        if ticket.state != "held" { continue; }
        let mut chain_ticket = to_chain(&ticket)?;
        chain_ticket.hold_id = hold_bytes;
        state::release_hold(&mut chain_ticket, hold_bytes).map_err(chain::map_rule)?;
        if let Some(ledger) = chain {
            let key = ticket_key(&ticket);
            let released = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| ledger.release(key, hold_bytes)));
            match released {
                Ok(Ok(())) => {}
                Ok(Err(error)) => eprintln!("ledger release: {error}"),
                Err(_) => eprintln!("ledger release panicked"),
            }
        }
        if hold.kind == "resale" {
            ticket.state = "listed".into();
        } else {
            ticket.state = "issued".into();
            ticket.holder_id = None;
        }
        ticket.held_for_id = None;
        ticket.hold_id = None;
        ticket.hold_origin = 0;
        save_ticket(conn, &ticket)?;
    }
    Ok(())
}

fn expire_holds(conn: &Connection, chain: Option<&sorak::svm::Ledger>) -> ApiResult<()> {
    let now = now_stamp();
    let stmt = conn.prepare("SELECT id, person_id, class_id, amount, status, kind, expires_at, ticket_ids, mode, platform_fee FROM holds WHERE status = 'open' AND expires_at < ?1").map_err(db_err)?;
    let holds = stmt.query_map(params![now], read_hold).map_err(db_err)?.collect::<Result<Vec<_>, _>>().map_err(db_err)?;
    drop(stmt);
    for hold in holds {
        if let Err(error) = release_hold(conn, &hold, chain) {
            eprintln!("expire hold {}: {}", hold.id, error.message);
            continue;
        }
        conn.execute("UPDATE holds SET status = 'expired' WHERE id = ?1", params![hold.id]).map_err(db_err)?;
        add_transaction(conn, &hold, "expired", transaction_summary("expired"))?;
    }
    Ok(())
}

fn catch_up(ledger: &sorak::svm::Ledger, ticket: &TicketRow) -> ApiResult<()> {
    let key = ticket_key(ticket);
    let mint = parse_key(&ticket.mint_address)?;
    let escrow = parse_key(&ticket.escrow_address)?;
    if ticket.state == "held" {
        let person = ticket.held_for_id.as_deref().ok_or_else(|| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "A held ticket has no buyer."))?;
        let hold = ticket.hold_id.as_deref().ok_or_else(|| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "A held ticket has no checkout."))?;
        ledger.hold(key, person_seed(person), chain::hold_seed(hold), ticket.hold_origin == 2).map_err(chain_err)?;
        return Ok(());
    }
    let person = ticket.holder_id.as_deref().ok_or_else(|| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "This ticket has no holder."))?;
    let seed = person_seed(person);
    let hold = chain::hold_seed(&format!("seed:{}", ticket.id));
    ledger.hold(key, seed, hold, false).map_err(chain_err)?;
    ledger.complete_primary(key, seed, hold, mint, escrow).map_err(chain_err)?;
    if ticket.state == "listed" {
        ledger.list(key, load_class_key(&ticket.event_id, &ticket.class_id), seed, ticket.listing_price.unwrap_or(0) as u64).map_err(chain_err)?;
    }
    if ticket.state == "redeemed" {
        ledger.redeem(key).map_err(chain_err)?;
    }
    Ok(())
}

fn chain_err(error: String) -> ApiError {
    ApiError::new(StatusCode::CONFLICT, format!("The ticket could not be recorded: {error}"))
}

fn ticket_chain_state(data: &[u8]) -> Option<(u8, [u8; 16])> {
    state::stored_ticket(data)
}

fn prepare_ledger(ledger: &sorak::svm::Ledger, ticket: &TicketRow, key: Pubkey, resale: bool) -> ApiResult<()> {
    let Some(account) = ledger.account(key).map_err(chain_err)? else {
        return Err(ApiError::new(StatusCode::CONFLICT, "This ticket is not ready yet. Try again."));
    };
    let Some((state, _)) = ticket_chain_state(&account.data) else {
        return Err(ApiError::new(StatusCode::CONFLICT, "This ticket is not ready yet. Try again."));
    };
    if resale {
        align_listed(ledger, ticket, key, state)?;
    } else if state != state::ISSUED {
        return Err(ApiError::new(StatusCode::CONFLICT, "This ticket is no longer available."));
    }
    Ok(())
}

fn align_listed(ledger: &sorak::svm::Ledger, ticket: &TicketRow, key: Pubkey, state: u8) -> ApiResult<()> {
    match state {
        state::LISTED => Ok(()),
        state::OWNED => {
            let seller = ticket.holder_id.as_deref().ok_or_else(|| ApiError::new(StatusCode::CONFLICT, "This listing is not available."))?;
            ledger.list(key, load_class_key(&ticket.event_id, &ticket.class_id), person_seed(seller), ticket.listing_price.unwrap_or(0) as u64).map_err(chain_err)
        }
        state::ISSUED => catch_up(ledger, ticket),
        _ => Err(ApiError::new(StatusCode::CONFLICT, "This listing is not available.")),
    }
}

fn person_seed(id: &str) -> [u8; 32] {
    chain::id_seed("person", id)
}

fn chain_address_of(event_id: &str, class_id: &str, seat: u32) -> String {
    state::ticket_pda(&load_class_key(event_id, class_id), seat).0.to_string()
}

fn seen_event(conn: &Connection, seen: &mut Seen, id: &str) -> ApiResult<EventRow> {
    if let Some(found) = seen.events.get(id) {
        return Ok(found.clone());
    }
    let event = load_event(conn, id)?;
    seen.events.insert(id.to_string(), event.clone());
    Ok(event)
}

fn seen_class(conn: &Connection, seen: &mut Seen, id: &str) -> ApiResult<ClassRow> {
    if let Some(found) = seen.classes.get(id) {
        return Ok(found.clone());
    }
    let class = load_class(conn, id)?;
    seen.classes.insert(id.to_string(), class.clone());
    Ok(class)
}

fn catalog_cards(conn: &Connection, order_by: &str, include_price: bool) -> ApiResult<Vec<Value>> {
    let sql = format!(
        "SELECT e.id, e.name, e.venue, e.start_at, e.end_at, e.door_time, ANY_VALUE(e.artwork), e.sale_open, e.sale_close, e.status, CAST(COALESCE(MIN(c.face_price), 0) AS SIGNED), CAST(COALESCE(SUM(CASE WHEN t.state = 'issued' AND t.enabled = 1 THEN 1 ELSE 0 END), 0) AS SIGNED) FROM events e LEFT JOIN classes c ON c.event_id = e.id AND c.enabled = 1 LEFT JOIN tickets t ON t.class_id = c.id WHERE e.status = 'published' AND e.enabled = 1 GROUP BY e.id, e.name, e.venue, e.start_at, e.end_at, e.door_time, e.sale_open, e.sale_close, e.status ORDER BY {order_by}"
    );
    let stmt = conn.prepare(&sql).map_err(db_err)?;
    let rows = stmt.query_map(params![], |row| {
        Ok((
            EventRow {
                id: row.get(0)?,
                organizer_id: String::new(),
                name: row.get(1)?,
                description: String::new(),
                venue: row.get(2)?,
                start: row.get(3)?,
                end: row.get(4)?,
                door_time: row.get(5)?,
                artwork: row.get(6)?,
                sale_open: row.get(7)?,
                sale_close: row.get(8)?,
                status: row.get(9)?,
            },
            row.get::<i64>(10)?,
            row.get::<i64>(11)?,
        ))
    }).map_err(db_err)?;
    let now = now_ms();
    let mut cards = Vec::new();
    for row in rows {
        let (event, lowest, remaining) = row.map_err(db_err)?;
        let sale_phase = phase(now, &event, remaining);
        let mut card = json!({
            "id": event.id, "name": event.name, "venue": event.venue, "start": event.start,
            "soldOut": remaining == 0, "hasImage": is_event_image(&event.artwork),
            "phase": if remaining == 0 && sale_phase == "open" { "soldout" } else { sale_phase }
        });
        if include_price {
            card["lowestFacePrice"] = json!(lowest);
        } else {
            card["end"] = json!(event.end);
            card["doorTime"] = json!(event.door_time);
        }
        cards.push(card);
    }
    Ok(cards)
}

fn ticket_key(ticket: &TicketRow) -> Pubkey {
    state::ticket_pda(&load_class_key(&ticket.event_id, &ticket.class_id), ticket.seat).0
}

fn ticket_address(ticket: &TicketRow) -> String {
    ticket_key(ticket).to_string()
}

fn event_address(event_id: &str) -> String {
    state::vault_pda(&chain::id_seed("event", event_id)).0.to_string()
}

fn gate_for(conn: &Connection, fallback: &crate::gate::Gate) -> ApiResult<crate::gate::Gate> {
    let site = ensure_site(conn)?;
    let secret = text_field(&site.chain, "secretKey");
    if secret.is_empty() {
        return Ok(fallback.clone());
    }
    crate::gate::Gate::parse(&secret).ok_or_else(|| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "The chain key is not valid."))
}

fn chain_state_name(byte: u8) -> &'static str {
    match byte {
        state::ISSUED => "issued",
        state::HELD => "held",
        state::OWNED => "owned",
        state::LISTED => "listed",
        state::REDEEMED => "redeemed",
        _ => "unknown",
    }
}

fn to_chain(ticket: &TicketRow) -> ApiResult<state::Ticket> {
    let class = load_class_key(&ticket.event_id, &ticket.class_id);
    let mint = parse_key(&ticket.mint_address)?;
    let escrow = parse_key(&ticket.escrow_address)?;
    let mut chain_ticket = chain::blank_ticket(class, ticket.seat, mint, escrow);
    chain_ticket.token_account = parse_key(&ticket.token_account)?;
    chain_ticket.state = match ticket.state.as_str() {
        "held" => state::HELD,
        "owned" => state::OWNED,
        "listed" => state::LISTED,
        "redeemed" => state::REDEEMED,
        _ => state::ISSUED,
    };
    chain_ticket.holder = ticket.holder_id.as_deref().map(person_key).unwrap_or_default();
    chain_ticket.held_for = ticket.held_for_id.as_deref().map(person_key).unwrap_or_default();
    chain_ticket.hold_id = ticket.hold_id.as_deref().map(chain::hold_seed).unwrap_or([0; 16]);
    chain_ticket.settled_hold = ticket.settled_hold.as_deref().map(chain::hold_seed).unwrap_or([0; 16]);
    chain_ticket.hold_origin = ticket.hold_origin;
    chain_ticket.listing_price = ticket.listing_price.unwrap_or(0) as u64;
    chain_ticket.primary_done = ticket.primary_done;
    Ok(chain_ticket)
}

fn load_class_key(event_id: &str, class_id: &str) -> Pubkey {
    state::class_pda(&chain::id_seed("event", event_id), &chain::id_seed("class", class_id)).0
}

fn save_ticket(conn: &Connection, ticket: &TicketRow) -> ApiResult<()> {
    conn.execute(
        "UPDATE tickets SET state=?1, holder_id=?2, held_for_id=?3, token_account=?4, listing_price=?5, hold_id=?6, settled_hold=?7, hold_origin=?8, primary_done=?9 WHERE id=?10",
        params![ticket.state, ticket.holder_id, ticket.held_for_id, ticket.token_account, ticket.listing_price, ticket.hold_id, ticket.settled_hold, ticket.hold_origin, ticket.primary_done as i64, ticket.id],
    ).map_err(db_err)?;
    Ok(())
}

fn transaction_summary(status: &str) -> &'static str {
    match status {
        "confirming" => "Payment is confirming.",
        "paid" => "Payment received.",
        "failed" => "Payment failed.",
        "cancelled" => "Checkout cancelled.",
        "expired" => "Checkout expired.",
        _ => "Checkout started.",
    }
}

fn add_transaction(conn: &Connection, hold: &HoldRow, status: &str, summary: &str) -> ApiResult<()> {
    add_transaction_at(conn, hold, status, summary, &now_stamp())
}

fn add_transaction_at(conn: &Connection, hold: &HoldRow, status: &str, summary: &str, time: &str) -> ApiResult<()> {
    let latest: Option<(String, String)> = conn.query_row(
        "SELECT status, summary FROM transaction_history WHERE hold_id = ?1 ORDER BY time DESC, id DESC LIMIT 1",
        params![hold.id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    ).optional().map_err(db_err)?;
    if latest.as_ref().is_some_and(|(found, text)| found == status && text == summary) {
        return Ok(());
    }
    let provider = gateway_ref(conn, &hold.id)?;
    let provider = if provider.is_empty() { None } else { Some(provider) };
    conn.execute(
        "INSERT INTO transaction_history (id, hold_id, person_id, amount, status, kind, provider_ref, time, summary, mode) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
        params![Uuid::new_v4().to_string(), hold.id, hold.person_id, hold.amount, status, hold.kind, provider, time, summary, hold.mode],
    ).map_err(db_err)?;
    Ok(())
}

fn backfill_transactions(conn: &Connection) -> ApiResult<()> {
    let stmt = conn.prepare("SELECT id, person_id, class_id, amount, status, kind, expires_at, ticket_ids, mode, platform_fee FROM holds h WHERE NOT EXISTS (SELECT 1 FROM transaction_history th WHERE th.hold_id = h.id)").map_err(db_err)?;
    let holds = stmt.query_map(params![], read_hold).map_err(db_err)?.collect::<Result<Vec<_>, _>>().map_err(db_err)?;
    drop(stmt);
    for hold in holds {
        let time: Option<String> = conn.query_row("SELECT created_at FROM payments WHERE hold_id = ?1", params![hold.id], |row| row.get(0)).optional().map_err(db_err)?;
        let time = time.unwrap_or_else(|| hold.expires_at.clone());
        add_transaction_at(conn, &hold, &hold.status, transaction_summary(&hold.status), &time)?;
    }
    Ok(())
}

fn record_payment(conn: &Connection, hold: &HoldRow, status: &str) -> ApiResult<()> {
    conn.execute(
        "INSERT INTO payments (id, hold_id, amount, status, created_at, mode) VALUES (?1,?2,?3,?4,?5,?6) ON DUPLICATE KEY UPDATE status = ?4",
        params![Uuid::new_v4().to_string(), hold.id, hold.amount, status, now_stamp(), hold.mode],
    ).map_err(db_err)?;
    add_transaction(conn, hold, status, transaction_summary(status))
}

fn remember_gateway(conn: &Connection, hold: &HoldRow, reference: &str) -> ApiResult<()> {
    conn.execute(
        "INSERT INTO payments (id, hold_id, amount, status, created_at, provider_ref, mode) VALUES (?1,?2,?3,'open',?4,?5,?6) ON DUPLICATE KEY UPDATE provider_ref = ?5",
        params![Uuid::new_v4().to_string(), hold.id, hold.amount, now_stamp(), reference, hold.mode],
    ).map_err(db_err)?;
    Ok(())
}

fn gateway_ref(conn: &Connection, hold_id: &str) -> ApiResult<String> {
    let found: Option<Option<String>> = conn.query_row("SELECT provider_ref FROM payments WHERE hold_id = ?1", params![hold_id], |row| row.get(0)).optional().map_err(db_err)?;
    Ok(found.flatten().unwrap_or_default())
}

fn listing_open(ticket: &TicketRow, class: &ClassRow) -> ApiResult<bool> {
    if ticket.state != "listed" || ticket.listing_price.is_none() || !class.resale_allowed {
        return Ok(false);
    }
    let Some(cap) = class.cap_percent else { return Ok(false) };
    let ceiling = chain::ceiling(class.face_price as u64, cap as u16)?;
    Ok(ticket.listing_price.unwrap_or(0) as u64 <= ceiling)
}

fn resale_cap(class: &ClassRow) -> ApiResult<(bool, u16)> {
    if !class.resale_allowed || class.cap_percent.is_none() {
        return Err(ApiError::new(StatusCode::CONFLICT, "This category does not allow resale."));
    }
    Ok((true, class.cap_percent.unwrap_or(0) as u16))
}

fn cap_count(conn: &Connection, person_id: &str, class_id: &str) -> ApiResult<i64> {
    conn.query_row(
        "SELECT COUNT(*) FROM tickets WHERE class_id = ?1 AND ((holder_id = ?2 AND state IN ('owned','listed','redeemed','held')) OR (held_for_id = ?2 AND state = 'held'))",
        params![class_id, person_id],
        |row| row.get(0),
    ).map_err(db_err)
}

fn allows_any(conn: &Connection, roles: &[String], keys: &[&str]) -> ApiResult<bool> {
    for key in keys {
        if allows(conn, roles, key)? {
            return Ok(true);
        }
    }
    Ok(false)
}

fn event_status_counts(conn: &Connection, organizer_id: Option<&str>) -> ApiResult<Value> {
    let sql = match organizer_id {
        Some(_) => "SELECT status, COUNT(*) FROM events WHERE organizer_id = ?1 GROUP BY status",
        None => "SELECT status, COUNT(*) FROM events GROUP BY status",
    };
    let stmt = conn.prepare(sql).map_err(db_err)?;
    let rows = match organizer_id {
        Some(id) => stmt.query_map(params![id], |row| Ok((row.get::<String>(0)?, row.get::<i64>(1)?))),
        None => stmt.query_map(params![], |row| Ok((row.get::<String>(0)?, row.get::<i64>(1)?))),
    }
    .map_err(db_err)?;
    let mut draft = 0i64;
    let mut published = 0i64;
    for row in rows {
        let (status, count) = row.map_err(db_err)?;
        match status.as_str() {
            "draft" => draft = count,
            "published" => published = count,
            _ => {}
        }
    }
    Ok(json!({ "draft": draft, "published": published }))
}

fn ticket_state_counts(conn: &Connection, organizer_id: Option<&str>) -> ApiResult<Value> {
    let sql = match organizer_id {
        Some(_) => "SELECT t.state, t.enabled, COUNT(*) FROM tickets t INNER JOIN events e ON e.id = t.event_id WHERE e.organizer_id = ?1 GROUP BY t.state, t.enabled",
        None => "SELECT state, enabled, COUNT(*) FROM tickets GROUP BY state, enabled",
    };
    let stmt = conn.prepare(sql).map_err(db_err)?;
    let rows = match organizer_id {
        Some(id) => stmt.query_map(params![id], |row| Ok((row.get::<String>(0)?, row.get::<i64>(1)?, row.get::<i64>(2)?))),
        None => stmt.query_map(params![], |row| Ok((row.get::<String>(0)?, row.get::<i64>(1)?, row.get::<i64>(2)?))),
    }
    .map_err(db_err)?;
    let mut issued = 0i64;
    let mut held = 0i64;
    let mut owned = 0i64;
    let mut listed = 0i64;
    let mut redeemed = 0i64;
    for row in rows {
        let (state, enabled, count) = row.map_err(db_err)?;
        if state == "issued" {
            if enabled == 1 {
                issued += count;
            }
            continue;
        }
        match state.as_str() {
            "held" => held += count,
            "owned" => owned += count,
            "listed" => listed += count,
            "redeemed" => redeemed += count,
            _ => {}
        }
    }
    Ok(json!({ "issued": issued, "held": held, "owned": owned, "listed": listed, "redeemed": redeemed }))
}

fn risk_view(allowed: i64, stepped: i64, limited: i64, groups: i64) -> Value {
    let suspicious = stepped + limited;
    let sentence = if suspicious > 0 {
        format!("{suspicious} suspicious purchase attempts from {groups} groups.")
    } else {
        "No suspicious attempts yet.".to_string()
    };
    json!({
        "allowed": allowed,
        "steppedUp": stepped,
        "limited": limited,
        "suspiciousAttempts": suspicious,
        "groups": groups,
        "sentence": sentence
    })
}

fn risk_totals(conn: &Connection, organizer_id: Option<&str>) -> ApiResult<Value> {
    let scoped = organizer_id.is_some();
    let counts_sql = if scoped {
        "SELECT COUNT(CASE WHEN a.outcome = 'allow' THEN 1 END), COUNT(CASE WHEN a.outcome = 'step-up' THEN 1 END), COUNT(CASE WHEN a.outcome = 'limit' THEN 1 END) FROM attempts a INNER JOIN classes c ON c.id = a.class_id INNER JOIN events e ON e.id = c.event_id WHERE e.organizer_id = ?1"
    } else {
        "SELECT COUNT(CASE WHEN a.outcome = 'allow' THEN 1 END), COUNT(CASE WHEN a.outcome = 'step-up' THEN 1 END), COUNT(CASE WHEN a.outcome = 'limit' THEN 1 END) FROM attempts a INNER JOIN classes c ON c.id = a.class_id INNER JOIN events e ON e.id = c.event_id"
    };
    let groups_sql = if scoped {
        "SELECT COUNT(DISTINCT a.group_id) FROM attempts a INNER JOIN classes c ON c.id = a.class_id INNER JOIN events e ON e.id = c.event_id WHERE e.organizer_id = ?1 AND a.outcome IN ('step-up', 'limit') AND a.group_id IS NOT NULL AND a.group_id <> ''"
    } else {
        "SELECT COUNT(DISTINCT a.group_id) FROM attempts a INNER JOIN classes c ON c.id = a.class_id INNER JOIN events e ON e.id = c.event_id WHERE a.outcome IN ('step-up', 'limit') AND a.group_id IS NOT NULL AND a.group_id <> ''"
    };
    let (allowed, stepped, limited): (i64, i64, i64) = match organizer_id {
        Some(id) => conn.query_row(counts_sql, params![id], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?))),
        None => conn.query_row(counts_sql, params![], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?))),
    }
    .map_err(db_err)?;
    let groups: i64 = match organizer_id {
        Some(id) => conn.query_row(groups_sql, params![id], |row| row.get(0)),
        None => conn.query_row(groups_sql, params![], |row| row.get(0)),
    }
    .map_err(db_err)?;
    Ok(risk_view(allowed, stepped, limited, groups))
}

fn next_door(conn: &Connection, organizer_id: &str) -> ApiResult<Option<Value>> {
    let now = now_ms();
    let mut stmt = conn.prepare("SELECT id, name, end_at, door_time FROM events WHERE organizer_id = ?1 AND status = 'published' ORDER BY door_time").map_err(db_err)?;
    let rows = stmt.query_map(params![organizer_id], |row| Ok((row.get::<String>(0)?, row.get::<String>(1)?, row.get::<String>(2)?, row.get::<String>(3)?))).map_err(db_err)?;
    let mut best: Option<(i64, String, String, String)> = None;
    for row in rows {
        let (id, name, end_at, door_time) = row.map_err(db_err)?;
        if parse_time(&end_at)? <= now {
            continue;
        }
        let door_ms = parse_time(&door_time)?;
        if best.as_ref().map(|(at, _, _, _)| door_ms < *at).unwrap_or(true) {
            best = Some((door_ms, id, name, door_time));
        }
    }
    Ok(best.map(|(_, id, name, door_time)| json!({ "id": id, "name": name, "doorTime": door_time })))
}

fn paid_revenue(conn: &Connection, organizer_id: Option<&str>) -> ApiResult<Value> {
    let scoped = "SELECT paid.mode, COALESCE(SUM(paid.amount), 0) FROM (SELECT th.mode AS mode, MAX(th.amount) AS amount FROM transaction_history th JOIN holds h ON h.id = th.hold_id JOIN classes c ON c.id = h.class_id JOIN events e ON e.id = c.event_id WHERE th.status = 'paid' AND e.organizer_id = ?1 GROUP BY th.mode, th.hold_id) paid GROUP BY paid.mode";
    let whole = "SELECT paid.mode, COALESCE(SUM(paid.amount), 0) FROM (SELECT mode, MAX(amount) AS amount FROM transaction_history WHERE status = 'paid' GROUP BY mode, hold_id) paid GROUP BY paid.mode";
    let site = ensure_site(conn)?;
    let stmt = conn.prepare(if organizer_id.is_some() { scoped } else { whole }).map_err(db_err)?;
    let rows = if let Some(owner) = organizer_id {
        stmt.query_map(params![owner], |row| Ok((row.get::<String>(0)?, row.get::<i64>(1)?)))
    } else {
        stmt.query_map(params![], |row| Ok((row.get::<String>(0)?, row.get::<i64>(1)?)))
    }.map_err(db_err)?;
    let mut sandbox = 0i64;
    let mut production = 0i64;
    for row in rows {
        let (mode, amount) = row.map_err(db_err)?;
        if mode == "production" {
            production = amount;
        } else if mode == "sandbox" {
            sandbox = amount;
        }
    }
    Ok(json!({ "sandbox": sandbox, "production": production, "activeMode": crate::payments::mode(&site.payment) }))
}

fn platform_profit(conn: &Connection) -> ApiResult<Value> {
    let site = ensure_site(conn)?;
    let stmt = conn.prepare("SELECT mode, COALESCE(SUM(platform_fee), 0) FROM holds WHERE status = 'paid' GROUP BY mode").map_err(db_err)?;
    let rows = stmt.query_map(params![], |row| Ok((row.get::<String>(0)?, row.get::<i64>(1)?))).map_err(db_err)?;
    let mut sandbox = 0i64;
    let mut production = 0i64;
    for row in rows {
        let (mode, amount) = row.map_err(db_err)?;
        if mode == "production" {
            production = amount;
        } else if mode == "sandbox" {
            sandbox = amount;
        }
    }
    Ok(json!({
        "sandbox": sandbox,
        "production": production,
        "activeMode": crate::payments::mode(&site.payment),
        "feeBps": crate::payments::fee_bps(&site.payment)
    }))
}

fn charge(hold: &HoldRow) -> i64 {
    hold.amount.saturating_add(hold.platform_fee)
}

fn payment_counts(conn: &Connection) -> ApiResult<Value> {
    let site = ensure_site(conn)?;
    let mut sandbox = serde_json::Map::new();
    let mut production = serde_json::Map::new();
    for status in ["open", "confirming", "paid", "failed", "cancelled", "expired"] {
        sandbox.insert(status.into(), json!(0));
        production.insert(status.into(), json!(0));
    }
    let mut stmt = conn.prepare("SELECT mode, status, COUNT(*) FROM transaction_history GROUP BY mode, status").map_err(db_err)?;
    let rows = stmt.query_map(params![], |row| Ok((row.get::<String>(0)?, row.get::<String>(1)?, row.get::<i64>(2)?))).map_err(db_err)?;
    for row in rows {
        let (mode, status, count) = row.map_err(db_err)?;
        let bucket = if mode == "production" { &mut production } else { &mut sandbox };
        if bucket.contains_key(&status) {
            bucket.insert(status, json!(count));
        }
    }
    Ok(json!({
        "sandbox": Value::Object(sandbox),
        "production": Value::Object(production),
        "activeMode": crate::payments::mode(&site.payment)
    }))
}

fn count_state(conn: &Connection, class_id: &str, state: &str) -> ApiResult<i64> {
    let sql = if state == "issued" {
        "SELECT COUNT(*) FROM tickets WHERE class_id = ?1 AND state = ?2 AND enabled = 1"
    } else {
        "SELECT COUNT(*) FROM tickets WHERE class_id = ?1 AND state = ?2"
    };
    conn.query_row(sql, params![class_id, state], |row| row.get(0)).map_err(db_err)
}

fn seller_receipt(conn: &Connection, ticket_id: &str, person_id: &str) -> ApiResult<Option<(String, i64)>> {
    conn.query_row(
        "SELECT status, amount FROM payouts WHERE ticket_id = ?1 AND person_id = ?2 ORDER BY time DESC, id DESC LIMIT 1",
        params![ticket_id, person_id],
        |row| Ok((row.get::<String>(0)?, row.get::<i64>(1)?)),
    ).optional().map_err(db_err)
}

fn in_wallet(conn: &Connection, ticket: &TicketRow, person_id: &str) -> ApiResult<bool> {
    if ticket.holder_id.as_deref() == Some(person_id) && matches!(ticket.state.as_str(), "owned" | "listed" | "redeemed") {
        return Ok(true);
    }
    if ticket.held_for_id.as_deref() == Some(person_id) && ticket.state == "held" {
        if let Some(hold_id) = &ticket.hold_id {
            let status: Option<String> = conn.query_row("SELECT status FROM holds WHERE id = ?1", params![hold_id], |row| row.get(0)).optional().map_err(db_err)?;
            return Ok(status.as_deref() == Some("confirming"));
        }
    }
    if ticket.holder_id.as_deref() != Some(person_id) && seller_receipt(conn, &ticket.id, person_id)?.is_some() {
        return Ok(true);
    }
    Ok(false)
}

fn wallet_tickets(conn: &Connection, person_id: &str) -> ApiResult<Vec<TicketRow>> {
    let sql = "SELECT id, ticket_number, class_id, event_id, seat, state, holder_id, held_for_id, mint_address, escrow_address, token_account, listing_price, hold_id, settled_hold, hold_origin, primary_done FROM tickets WHERE holder_id = ?1 OR held_for_id = ?1 UNION SELECT t.id, t.ticket_number, t.class_id, t.event_id, t.seat, t.state, t.holder_id, t.held_for_id, t.mint_address, t.escrow_address, t.token_account, t.listing_price, t.hold_id, t.settled_hold, t.hold_origin, t.primary_done FROM tickets t INNER JOIN payouts p ON p.ticket_id = t.id WHERE p.person_id = ?1";
    let stmt = conn.prepare(sql).map_err(db_err)?;
    let rows = stmt.query_map(params![person_id], read_ticket).map_err(db_err)?;
    let mut tickets = Vec::new();
    for row in rows {
        let ticket = row.map_err(db_err)?;
        if in_wallet(conn, &ticket, person_id)? {
            tickets.push(ticket);
        }
    }
    Ok(tickets)
}

#[derive(Default)]
struct Seen {
    events: HashMap<String, EventRow>,
    classes: HashMap<String, ClassRow>,
}

fn ticket_view(conn: &Connection, ticket: &TicketRow, gate: &crate::gate::Gate, viewer: Option<&str>, seen: &mut Seen) -> ApiResult<Value> {
    let event = seen_event(conn, seen, &ticket.event_id)?;
    let class = seen_class(conn, seen, &ticket.class_id)?;
    let holder_name = ticket.holder_id.as_ref().and_then(|id| display_name(conn, id).ok()).flatten().unwrap_or_default();
    let max_price = class.cap_percent.and_then(|cap| chain::ceiling(class.face_price as u64, cap as u16).ok()).map(|value| value as i64);
    let confirming = ticket.state == "held" && ticket.hold_id.as_ref().and_then(|id| hold_status(conn, id).ok()).flatten().as_deref() == Some("confirming");
    let now = now_ms();
    let code_state = if ticket.state == "redeemed" {
        "redeemed"
    } else if ticket.state != "owned" {
        "hidden"
    } else if now < parse_time(&event.door_time).unwrap_or(0) {
        "early"
    } else if now > parse_time(&event.end).unwrap_or(0) {
        "past"
    } else {
        "live"
    };
    let slice = now / 30_000;
    let code_payload = if code_state == "live" {
        Some(gate.sign(&event_address(&ticket.event_id), &ticket_address(ticket), slice).ok_or_else(|| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "The code could not be signed."))?)
    } else {
        None
    };
    let code_expires_at = (code_state == "live").then(|| {
        DateTime::<Utc>::from_timestamp_millis((slice + 1) * 30_000).unwrap_or_else(Utc::now).to_rfc3339()
    });
    let mut view = json!({
        "id": ticket.id, "ticketNumber": ticket.ticket_number, "state": ticket.state, "confirming": confirming,
        "eventId": event.id, "eventName": event.name, "classId": class.id, "className": class.name,
        "facePrice": class.face_price, "holderName": holder_name, "listingPrice": ticket.listing_price,
        "maxResalePrice": if class.resale_allowed { max_price } else { None::<i64> }, "resaleAllowed": class.resale_allowed,
        "doorTime": event.door_time, "eventStart": event.start, "eventEnd": event.end,
        "mintAddress": ticket.mint_address, "holdId": ticket.hold_id, "codeState": code_state,
        "codePayload": code_payload, "codeExpiresAt": code_expires_at,
        "sold": false, "payoutStatus": Value::Null, "payoutAmount": Value::Null
    });
    if let Some(viewer) = viewer {
        if ticket.holder_id.as_deref() != Some(viewer) {
            if let Some((status, amount)) = seller_receipt(conn, &ticket.id, viewer)? {
                view["state"] = json!("sold");
                view["sold"] = json!(true);
                view["payoutStatus"] = json!(status);
                view["payoutAmount"] = json!(amount);
                view["codeState"] = json!("hidden");
                view["codePayload"] = Value::Null;
                view["codeExpiresAt"] = Value::Null;
                view["listingPrice"] = Value::Null;
                view["resaleAllowed"] = json!(false);
            }
        }
    }
    Ok(view)
}

#[derive(Clone, Copy, Default)]
struct Tally {
    issued: i64,
    owned: i64,
    held: i64,
    listed: i64,
    redeemed: i64,
}

fn class_tallies(conn: &Connection, event_id: &str) -> ApiResult<HashMap<String, Tally>> {
    let stmt = conn.prepare("SELECT class_id, state, enabled, COUNT(*) FROM tickets WHERE event_id = ?1 GROUP BY class_id, state, enabled").map_err(db_err)?;
    let rows = stmt.query_map(params![event_id], |row| Ok((row.get::<String>(0)?, row.get::<String>(1)?, row.get::<i64>(2)?, row.get::<i64>(3)?))).map_err(db_err)?;
    let mut tallies: HashMap<String, Tally> = HashMap::new();
    for row in rows {
        let (class_id, state, enabled, count) = row.map_err(db_err)?;
        let tally = tallies.entry(class_id).or_default();
        if state == "issued" {
            if enabled == 1 {
                tally.issued += count;
            }
            continue;
        }
        match state.as_str() {
            "owned" => tally.owned += count,
            "held" => tally.held += count,
            "listed" => tally.listed += count,
            "redeemed" => tally.redeemed += count,
            _ => {}
        }
    }
    Ok(tallies)
}

fn viewer_caps(conn: &Connection, event_id: &str, person_id: &str) -> ApiResult<HashMap<String, i64>> {
    let stmt = conn.prepare("SELECT class_id, COUNT(*) FROM tickets WHERE event_id = ?1 AND ((holder_id = ?2 AND state IN ('owned','listed','redeemed','held')) OR (held_for_id = ?2 AND state = 'held')) GROUP BY class_id").map_err(db_err)?;
    let rows = stmt.query_map(params![event_id, person_id], |row| Ok((row.get::<String>(0)?, row.get::<i64>(1)?))).map_err(db_err)?;
    let mut caps = HashMap::new();
    for row in rows {
        let (class_id, count) = row.map_err(db_err)?;
        caps.insert(class_id, count);
    }
    Ok(caps)
}

fn class_views(conn: &Connection, event: &EventRow, classes: &[ClassRow], viewer: Option<&str>) -> ApiResult<Vec<Value>> {
    let tallies = class_tallies(conn, &event.id)?;
    let caps = match viewer {
        Some(id) => viewer_caps(conn, &event.id, id)?,
        None => HashMap::new(),
    };
    let mut views = Vec::new();
    for class in classes {
        let tally = tallies.get(&class.id).copied().unwrap_or_default();
        let owned = viewer.map(|_| caps.get(&class.id).copied().unwrap_or(0));
        views.push(class_card(class, event, tally, owned));
    }
    Ok(views)
}

fn class_card(class: &ClassRow, event: &EventRow, tally: Tally, owned: Option<i64>) -> Value {
    let remaining = tally.issued;
    let max_price = class.cap_percent.and_then(|cap| chain::ceiling(class.face_price as u64, cap as u16).ok()).map(|value| value as i64);
    json!({
        "id": class.id, "name": class.name, "facePrice": class.face_price, "perPersonLimit": class.per_person_limit,
        "resaleAllowed": class.resale_allowed, "capPercent": class.cap_percent,
        "maxResalePrice": if class.resale_allowed { max_price } else { None::<i64> },
        "quantity": class.quantity, "issuedCount": class.issued_count, "remaining": remaining,
        "sold": tally.owned, "held": tally.held, "listed": tally.listed, "redeemed": tally.redeemed,
        "phase": phase(now_ms(), event, remaining),
        "ownedByViewer": owned
    })
}

fn public_event(conn: &Connection, event: &EventRow, viewer: Option<&Person>) -> ApiResult<Value> {
    let classes = enabled_classes(conn, &event.id)?;
    let class_views = class_views(conn, event, &classes, viewer.map(|person| person.id.as_str()))?;
    let mut class_by_id = HashMap::new();
    for class in &classes {
        class_by_id.insert(class.id.as_str(), class);
    }
    let mut listings = Vec::new();
    for ticket in listed_tickets(conn, &event.id)? {
        let Some(class) = class_by_id.get(ticket.class_id.as_str()) else { continue };
        if listing_open(&ticket, class)? {
            let seller = ticket.holder_id.as_ref().and_then(|id| display_name(conn, id).ok()).flatten().unwrap_or_default();
            listings.push(json!({
                "ticketId": ticket.id, "ticketNumber": ticket.ticket_number, "classId": class.id, "className": class.name,
                "price": ticket.listing_price.unwrap_or(0), "sellerName": seller,
                "mine": viewer.map(|person| ticket.holder_id.as_deref() == Some(person.id.as_str())).unwrap_or(false)
            }));
        }
    }
    Ok(json!({
        "id": event.id, "name": event.name, "description": event.description, "venue": event.venue,
        "artwork": event.artwork, "start": event.start, "end": event.end, "doorTime": event.door_time,
        "saleOpen": event.sale_open, "saleClose": event.sale_close, "classes": class_views, "listings": listings
    }))
}

fn organizer_event(conn: &Connection, event_id: &str) -> ApiResult<Value> {
    let event = load_event(conn, event_id)?;
    let classes = load_classes(conn, event_id)?;
    let mut body = event_json(&event);
    body["classes"] = json!(classes.iter().map(class_json).collect::<Vec<_>>());
    Ok(body)
}

fn event_json(event: &EventRow) -> Value {
    json!({
        "id": event.id, "organizerId": event.organizer_id, "name": event.name, "description": event.description,
        "venue": event.venue, "start": event.start, "end": event.end, "doorTime": event.door_time,
        "artwork": event.artwork, "saleOpen": event.sale_open, "saleClose": event.sale_close, "status": event.status
    })
}

fn class_json(class: &ClassRow) -> Value {
    json!({
        "id": class.id, "eventId": class.event_id, "name": class.name, "quantity": class.quantity,
        "facePrice": class.face_price, "perPersonLimit": class.per_person_limit, "resaleAllowed": class.resale_allowed,
        "capPercent": class.cap_percent, "issuedCount": class.issued_count
    })
}

fn hold_view(conn: &Connection, hold: &HoldRow) -> ApiResult<Value> {
    let class = load_class(conn, &hold.class_id)?;
    let event = load_event(conn, &class.event_id)?;
    let mut numbers = Vec::new();
    for id in &hold.ticket_ids {
        if let Ok(ticket) = load_ticket(conn, id) {
            numbers.push(ticket.ticket_number);
        }
    }
    Ok(json!({
        "id": hold.id, "status": hold.status, "kind": hold.kind, "amount": hold.amount,
        "platformFee": hold.platform_fee, "total": charge(hold),
        "quantity": hold.ticket_ids.len(), "className": class.name, "eventName": event.name,
        "eventId": event.id, "expiresAt": hold.expires_at, "ticketNumbers": numbers
    }))
}

fn history_of(conn: &Connection, ticket_id: &str) -> ApiResult<Vec<Value>> {
    let stmt = conn.prepare("SELECT type, time, summary FROM history WHERE ticket_id = ?1 ORDER BY time").map_err(db_err)?;
    let rows = stmt.query_map(params![ticket_id], |row| Ok(json!({ "type": row.get::<String>(0)?, "time": row.get::<String>(1)?, "summary": row.get::<String>(2)? }))).map_err(db_err)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
}

fn add_history(conn: &Connection, ticket_id: &str, kind: &str, summary: &str) -> ApiResult<()> {
    conn.execute("INSERT INTO history (id, ticket_id, type, time, summary) VALUES (?1,?2,?3,?4,?5)", params![Uuid::new_v4().to_string(), ticket_id, kind, now_stamp(), summary]).map_err(db_err)?;
    Ok(())
}

fn record_entry(ledger: &sorak::svm::Ledger, ticket: &TicketRow) {
    let key = ticket_key(ticket);
    if ledger.redeem(key).is_ok() {
        return;
    }
    let _ = catch_up(ledger, ticket);
    if let Err(error) = ledger.redeem(key) {
        eprintln!("ledger redeem: {error}");
    }
}

fn scan_json(result: &str, holder: Option<&str>, class_name: Option<&str>, number: Option<&str>) -> Value {
    json!({ "result": result, "holderName": holder, "className": class_name, "ticketNumber": number })
}

fn phase(now: i64, event: &EventRow, remaining: i64) -> &'static str {
    let open = parse_time(&event.sale_open).unwrap_or(0);
    let close = parse_time(&event.sale_close).unwrap_or(0);
    if now < open { "upcoming" } else if now > close { "closed" } else if remaining <= 0 { "soldout" } else { "open" }
}

#[cfg(test)]
fn ensure_person(conn: &Connection, phone: &str, organizers: &[String], doors: &[String]) -> ApiResult<Person> {
    if let Some(person) = load_person_phone(conn, phone)? {
        return Ok(person);
    }
    let mut roles = Vec::new();
    if organizers.iter().any(|item| item == phone) { roles.push("organizer".into()); }
    if doors.iter().any(|item| item == phone) { roles.push("door".into()); }
    if roles.is_empty() { roles.push("buyer".into()); }
    let person = Person {
        id: Uuid::new_v4().to_string(), phone: phone.into(), email: String::new(), display_name: String::new(),
        identity_verified: false, step_up: false, email_verified: true, phone_verified: true, google_sub: String::new(), roles: roles.clone(),
    };
    conn.execute("INSERT INTO people (id, phone, display_name, identity_verified, step_up, roles) VALUES (?1,?2,'',0,0,?3)", params![person.id, person.phone, roles.join(",")]).map_err(db_err)?;
    Ok(person)
}

fn person_by_session(conn: &Connection, session: &str) -> ApiResult<Option<Person>> {
    let found: Option<(String, String)> = conn.query_row("SELECT person_id, expires_at FROM sessions WHERE id = ?1", params![session], |row| Ok((row.get(0)?, row.get(1)?))).optional().map_err(db_err)?;
    let Some((person_id, expires)) = found else { return Ok(None) };
    if parse_time(&expires)? < now_ms() {
        conn.execute("DELETE FROM sessions WHERE id = ?1", params![session]).map_err(db_err)?;
        return Ok(None);
    }
    let person = load_person(conn, &person_id)?;
    if person.is_some() && !row_on(conn, "people", &person_id)? {
        conn.execute("DELETE FROM sessions WHERE person_id = ?1", params![person_id]).map_err(db_err)?;
        return Ok(None);
    }
    Ok(person)
}

fn require_buyer(conn: &Connection, session: &str) -> ApiResult<Person> {
    require_permission(conn, session, "tickets.buy")
}

fn require_organizer(conn: &Connection, session: &str) -> ApiResult<Person> {
    require_permission(conn, session, "events.manage")
}

fn require_door(conn: &Connection, session: &str) -> ApiResult<Person> {
    require_permission(conn, session, "door.scan")
}

fn require_door_staff(conn: &Connection, session: &str) -> ApiResult<Person> {
    let person = person_by_session(conn, session)?.ok_or_else(|| ApiError::new(StatusCode::UNAUTHORIZED, "Sign in first."))?;
    ensure_site(conn)?;
    if allows(conn, &person.roles, "door.scan")? || allows(conn, &person.roles, "open-event")? || allows(conn, &person.roles, "admin.catalog")? {
        return Ok(person);
    }
    Err(ApiError::new(StatusCode::FORBIDDEN, "You do not have permission."))
}

fn require_permission(conn: &Connection, session: &str, permission: &str) -> ApiResult<Person> {
    let person = person_by_session(conn, session)?.ok_or_else(|| ApiError::new(StatusCode::UNAUTHORIZED, "Sign in first."))?;
    ensure_site(conn)?;
    if !allows(conn, &person.roles, permission)? {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "You do not have permission."));
    }
    Ok(person)
}

fn require_any(conn: &Connection, session: &str, permissions: &[&str]) -> ApiResult<Person> {
    let person = person_by_session(conn, session)?.ok_or_else(|| ApiError::new(StatusCode::UNAUTHORIZED, "Sign in first."))?;
    ensure_site(conn)?;
    for permission in permissions {
        if allows(conn, &person.roles, permission)? {
            return Ok(person);
        }
    }
    Err(ApiError::new(StatusCode::FORBIDDEN, "You do not have permission."))
}

const PERSON_COLUMNS: &str = "id, phone, display_name, identity_verified, step_up, roles, email, email_verified, phone_verified, google_sub";

fn load_person(conn: &Connection, id: &str) -> ApiResult<Option<Person>> {
    conn.query_row(&format!("SELECT {PERSON_COLUMNS} FROM people WHERE id = ?1"), params![id], read_person).optional().map_err(db_err)
}

fn load_person_phone(conn: &Connection, phone: &str) -> ApiResult<Option<Person>> {
    conn.query_row(&format!("SELECT {PERSON_COLUMNS} FROM people WHERE phone = ?1"), params![phone], read_person).optional().map_err(db_err)
}

fn load_person_email(conn: &Connection, email: &str) -> ApiResult<Option<Person>> {
    conn.query_row(&format!("SELECT {PERSON_COLUMNS} FROM people WHERE email = ?1"), params![email], read_person).optional().map_err(db_err)
}

fn load_person_google(conn: &Connection, sub: &str) -> ApiResult<Option<Person>> {
    conn.query_row(&format!("SELECT {PERSON_COLUMNS} FROM people WHERE google_sub = ?1"), params![sub], read_person).optional().map_err(db_err)
}

fn read_person(row: &Row) -> db::Result<Person> {
    let roles: String = row.get(5)?;
    Ok(Person {
        id: row.get(0)?,
        phone: row.get::<Option<String>>(1)?.unwrap_or_default(),
        display_name: row.get(2)?,
        identity_verified: row.get::<i64>(3)? == 1,
        step_up: row.get::<i64>(4)? == 1,
        roles: roles.split(',').filter(|item| !item.is_empty()).map(str::to_string).collect(),
        email: row.get::<Option<String>>(6)?.unwrap_or_default(),
        email_verified: row.get::<i64>(7)? == 1,
        phone_verified: row.get::<i64>(8)? == 1,
        google_sub: row.get::<Option<String>>(9)?.unwrap_or_default(),
    })
}

fn person_view(person: &Person) -> Value {
    json!({
        "id": person.id, "phone": person.phone, "email": person.email, "displayName": person.display_name,
        "phoneVerified": person.phone_verified, "emailVerified": person.email_verified,
        "identityVerified": person.identity_verified, "roles": person.roles
    })
}

struct Site {
    title: String,
    description: String,
    google: Value,
    twilio: Value,
    smtp: Value,
    payment: Value,
    otp_enabled: bool,
    download_url: String,
    social: Value,
    chain: Value,
}

fn ensure_site(conn: &Connection) -> ApiResult<Site> {
    let found: Option<(String, String, String, String, i64, Option<String>, String, Option<String>, Option<String>, Option<String>)> = conn.query_row(
        "SELECT title, description, google_json, twilio_json, otp_enabled, payment_json, download_url, social_json, smtp_json, chain_json FROM settings WHERE id = 'site'",
        params![],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?, row.get(5)?, row.get(6)?, row.get(7)?, row.get(8)?, row.get(9)?)),
    ).optional().map_err(db_err)?;
    let Some((title, description, google_json, twilio_json, otp_flag, payment_json, download_url, social_json, smtp_json, chain_json)) = found else {
        let title = "sorak".to_string();
        let description = "Tickets for the audience, not for scalpers.".to_string();
        let google = json!({"clientId": "", "clientSecret": "", "redirectUri": "http://localhost:3000/api/auth/google/callback"});
        let twilio = json!({"accountSid": "", "authToken": "", "from": ""});
        let smtp = empty_smtp();
        let payment = crate::payments::default_payment();
        conn.execute(
            "INSERT INTO settings (id, title, description, google_json, twilio_json, otp_enabled, payment_json, smtp_json, updated_at) VALUES ('site', ?1, ?2, ?3, ?4, 0, ?5, ?6, ?7)",
            params![title, description, google.to_string(), twilio.to_string(), payment.to_string(), smtp.to_string(), now_stamp()],
        ).map_err(db_err)?;
        seed_permissions(conn)?;
        return Ok(Site { title, description, google, twilio, smtp, payment, otp_enabled: false, download_url: String::new(), social: empty_social(), chain: stored_chain(None) });
    };
    seed_permissions(conn)?;
    Ok(Site {
        title,
        description,
        google: serde_json::from_str(&google_json).unwrap_or_else(|_| json!({})),
        twilio: serde_json::from_str(&twilio_json).unwrap_or_else(|_| json!({})),
        smtp: stored_smtp(smtp_json.as_deref()),
        payment: crate::payments::coerce(payment_json.as_deref().unwrap_or("")),
        otp_enabled: otp_flag == 1,
        download_url,
        social: stored_social(social_json.as_deref().unwrap_or("")),
        chain: stored_chain(chain_json.as_deref()),
    })
}

fn otp_enabled(conn: &Connection) -> ApiResult<bool> {
    Ok(ensure_site(conn)?.otp_enabled)
}

fn settings_view(site: &Site, fallback: &crate::gate::Gate) -> Value {
    let (has_logo, has_favicon) = brand_flags();
    let mut chain = site.chain.clone();
    if text_field(&chain, "publicKey").is_empty() {
        chain["publicKey"] = json!(fallback.public_key());
        chain["source"] = json!("local");
    } else {
        chain["source"] = json!("settings");
    }
    json!({
        "title": site.title,
        "description": site.description,
        "otpEnabled": site.otp_enabled,
        "downloadUrl": site.download_url,
        "social": site.social,
        "hasLogo": has_logo,
        "hasFavicon": has_favicon,
        "logoVersion": brand_version("logo.webp"),
        "faviconVersion": brand_version("favicon.ico"),
        "google": site.google,
        "twilio": site.twilio,
        "smtp": site.smtp,
        "payment": site.payment,
        "chain": chain
    })
}

const BRAND_MAX: usize = 2 * 1024 * 1024;

fn brand_dir() -> std::path::PathBuf {
    std::path::PathBuf::from(std::env::var("DATA_DIR").unwrap_or_else(|_| "data".into())).join("brand")
}

fn brand_flags() -> (bool, bool) {
    let dir = brand_dir();
    (dir.join("logo.webp").is_file(), dir.join("favicon.ico").is_file())
}

fn brand_version(name: &str) -> u64 {
    std::fs::metadata(brand_dir().join(name))
        .and_then(|meta| meta.modified())
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|time| time.as_secs())
        .unwrap_or(0)
}

fn brand_source(bytes: &[u8]) -> ApiResult<image::DynamicImage> {
    if !(12..=BRAND_MAX).contains(&bytes.len()) || !(bytes.starts_with(&[0xFF, 0xD8, 0xFF]) || bytes.starts_with(&[0x89, 0x50, 0x4E, 0x47])) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Use a JPEG or PNG under 2 MB."));
    }
    let image = image::load_from_memory(bytes).map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "Use a JPEG or PNG under 2 MB."))?;
    if image.width() > 8_000 || image.height() > 8_000 {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Use a JPEG or PNG under 2 MB."));
    }
    Ok(image)
}

fn encode_logo(bytes: &[u8]) -> ApiResult<Vec<u8>> {
    let source = brand_source(bytes)?;
    let fitted = if source.width() > 512 || source.height() > 512 { source.thumbnail(512, 512) } else { source };
    let mut output = Vec::new();
    fitted.write_with_encoder(image::codecs::webp::WebPEncoder::new_lossless(&mut output)).map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "The image could not be saved."))?;
    Ok(output)
}

fn encode_favicon(bytes: &[u8]) -> ApiResult<Vec<u8>> {
    let image = brand_source(bytes)?;
    let mut icon = ico::IconDir::new(ico::ResourceType::Icon);
    for size in [16_u32, 32, 48] {
        let square = image.resize_to_fill(size, size, image::imageops::FilterType::Lanczos3).to_rgba8();
        let entry = ico::IconImage::from_rgba_data(size, size, square.into_raw());
        icon.add_entry(ico::IconDirEntry::encode(&entry).map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "The image could not be saved."))?);
    }
    let mut output = Vec::new();
    icon.write(&mut output).map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "The image could not be saved."))?;
    Ok(output)
}

fn write_brand(name: &str, bytes: &[u8]) -> ApiResult<()> {
    let dir = brand_dir();
    std::fs::create_dir_all(&dir).map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "The image could not be saved."))?;
    let path = dir.join(name);
    let tmp = dir.join(format!("{name}.tmp"));
    std::fs::write(&tmp, bytes).map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "The image could not be saved."))?;
    std::fs::rename(&tmp, &path).map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "The image could not be saved."))?;
    Ok(())
}

fn seed_permissions(conn: &Connection) -> ApiResult<()> {
    let count: i64 = conn.query_row("SELECT COUNT(*) FROM permissions", params![], |row| row.get(0)).map_err(db_err)?;
    if count == 0 {
        for (role, permission) in [
            ("admin", "admin.users"),
            ("admin", "admin.settings"),
            ("admin", "admin.roles"),
            ("admin", "admin.catalog"),
            ("organizer", "events.manage"),
            ("door", "door.scan"),
            ("buyer", "tickets.buy"),
        ] {
            conn.execute("INSERT INTO permissions (role_name, permission, surface) VALUES (?1, ?2, ?3)", params![role, permission, permission_surface(permission)]).map_err(db_err)?;
        }
    }
    grant_permission(conn, "admin", "admin.catalog")?;
    backfill_actions(conn)
}

const CATALOG_ACTIONS: &[&str] = &[
    "view-event", "create-event", "edit-event", "delete-event", "open-event",
    "view-category", "create-category", "edit-category", "delete-category",
    "view-ticket", "create-ticket", "edit-ticket", "delete-ticket",
];
const USER_ACTIONS: &[&str] = &["view-user", "create-user", "edit-user", "delete-user", "impersonate-user"];
const ROLE_ACTIONS: &[&str] = &["view-role", "create-role", "edit-role", "delete-role"];
const SETTINGS_ACTIONS: &[&str] = &["view-settings", "edit-settings"];

fn backfill_actions(conn: &Connection) -> ApiResult<()> {
    let roles = role_keys(conn)?;
    for role in roles {
        let have = permission_keys(conn, &role)?;
        if have.iter().any(|item| item == "seeded-actions") {
            continue;
        }
        let has = |key: &str| have.iter().any(|item| item == key);
        if has("admin.catalog") {
            for key in CATALOG_ACTIONS {
                grant_permission(conn, &role, key)?;
            }
        }
        if has("admin.users") {
            for key in USER_ACTIONS {
                grant_permission(conn, &role, key)?;
            }
        }
        if has("admin.roles") {
            for key in ROLE_ACTIONS {
                grant_permission(conn, &role, key)?;
            }
        }
        if has("admin.settings") {
            for key in SETTINGS_ACTIONS {
                grant_permission(conn, &role, key)?;
            }
        }
        if has("admin.users") || has("admin.settings") || has("admin.roles") || has("admin.catalog") {
            grant_permission(conn, &role, "view-dashboard")?;
        }
        grant_permission(conn, &role, "seeded-actions")?;
    }
    Ok(())
}

fn permission_keys(conn: &Connection, role: &str) -> ApiResult<Vec<String>> {
    let stmt = conn.prepare("SELECT permission FROM permissions WHERE role_name = ?1").map_err(db_err)?;
    stmt.query_map(params![role], |row| row.get(0)).map_err(db_err)?.collect::<Result<Vec<String>, _>>().map_err(db_err)
}

fn grant_permission(conn: &Connection, role: &str, permission: &str) -> ApiResult<()> {
    let count: i64 = conn.query_row("SELECT COUNT(*) FROM permissions WHERE role_name = ?1 AND permission = ?2", params![role, permission], |row| row.get(0)).map_err(db_err)?;
    if count == 0 {
        conn.execute("INSERT INTO permissions (role_name, permission, surface) VALUES (?1, ?2, ?3)", params![role, permission, permission_surface(permission)]).map_err(db_err)?;
    }
    Ok(())
}

fn catalog_status(status: &str) -> ApiResult<String> {
    match status.trim() {
        "" | "draft" | "published" => Ok(status.trim().to_string()),
        _ => Err(ApiError::new(StatusCode::BAD_REQUEST, "Unknown status.")),
    }
}

fn ticket_state_filter(state: &str) -> ApiResult<String> {
    match state.trim() {
        "" | "issued" | "held" | "owned" | "listed" | "redeemed" => Ok(state.trim().to_string()),
        _ => Err(ApiError::new(StatusCode::BAD_REQUEST, "Unknown state.")),
    }
}

fn transaction_status_filter(status: &str) -> ApiResult<String> {
    match status.trim() {
        "" | "open" | "confirming" | "paid" | "failed" | "cancelled" | "expired" => Ok(status.trim().to_string()),
        _ => Err(ApiError::new(StatusCode::BAD_REQUEST, "Unknown status.")),
    }
}

fn transaction_mode_filter(mode: &str) -> ApiResult<String> {
    match mode.trim() {
        "" | "sandbox" | "production" => Ok(mode.trim().to_string()),
        _ => Err(ApiError::new(StatusCode::BAD_REQUEST, "Unknown environment.")),
    }
}

fn payout_status_filter(status: &str) -> ApiResult<String> {
    match status.trim() {
        "" | "owed" | "sent" => Ok(status.trim().to_string()),
        _ => Err(ApiError::new(StatusCode::BAD_REQUEST, "Unknown status.")),
    }
}

fn active_payment_mode(conn: &Connection) -> ApiResult<String> {
    let mode = crate::payments::mode(&ensure_site(conn)?.payment);
    Ok(if mode == "production" { "production".into() } else { "sandbox".into() })
}

fn payout_bank(value: Option<&Value>) -> ApiResult<String> {
    let text = clip(value);
    let len = text.chars().count();
    if (2..=40).contains(&len) { Ok(text) } else { Err(ApiError::new(StatusCode::BAD_REQUEST, "The bank name must be 2–40 characters.")) }
}

fn payout_account_number(value: Option<&Value>) -> ApiResult<String> {
    let text = clip(value);
    if text.chars().any(|item| !item.is_ascii_digit() && !item.is_whitespace()) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "The account number must be 6–20 digits."));
    }
    let digits: String = text.chars().filter(|item| item.is_ascii_digit()).collect();
    if (6..=20).contains(&digits.len()) { Ok(digits) } else { Err(ApiError::new(StatusCode::BAD_REQUEST, "The account number must be 6–20 digits.")) }
}

fn text_or_null(value: String) -> Value {
    if value.is_empty() { Value::Null } else { Value::String(value) }
}

fn seller_payouts(conn: &Connection, person_id: &str) -> ApiResult<Value> {
    let mode = active_payment_mode(conn)?;
    let account: Option<(String, String, String)> = conn.query_row(
        "SELECT bank, account_name, account_number FROM payout_accounts WHERE person_id = ?1",
        params![person_id],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    ).optional().map_err(db_err)?;
    let (owed, sent): (i64, i64) = conn.query_row(
        "SELECT COALESCE(SUM(CASE WHEN status = 'owed' THEN amount ELSE 0 END), 0), COALESCE(SUM(CASE WHEN status = 'sent' THEN amount ELSE 0 END), 0) FROM payouts WHERE person_id = ?1 AND mode = ?2",
        params![person_id, mode],
        |row| Ok((row.get(0)?, row.get(1)?)),
    ).map_err(db_err)?;
    let stmt = conn.prepare(
        "SELECT py.id, py.amount, py.status, py.time, IFNULL(t.ticket_number, ''), IFNULL(py.sent_at, ''), IFNULL(py.reference, ''), IFNULL(e.name, '') FROM payouts py LEFT JOIN tickets t ON t.id = py.ticket_id LEFT JOIN events e ON e.id = t.event_id WHERE py.person_id = ?1 AND py.mode = ?2 ORDER BY py.time DESC, py.id DESC",
    ).map_err(db_err)?;
    let rows = stmt.query_map(params![person_id, mode], |row| {
        Ok(json!({
            "id": row.get::<String>(0)?,
            "amount": row.get::<i64>(1)?,
            "status": row.get::<String>(2)?,
            "time": row.get::<String>(3)?,
            "ticketNumber": row.get::<String>(4)?,
            "sentAt": text_or_null(row.get(5)?),
            "reference": text_or_null(row.get(6)?),
            "eventName": text_or_null(row.get(7)?),
        }))
    }).map_err(db_err)?.collect::<Result<Vec<_>, _>>().map_err(db_err)?;
    let account = account.map(|(bank, name, number)| json!({ "bank": bank, "accountName": name, "accountNumber": number }));
    Ok(json!({ "mode": mode, "owed": owed, "sent": sent, "account": account.unwrap_or(Value::Null), "rows": rows }))
}

fn filter_id(raw: &str) -> ApiResult<String> {
    let raw = raw.trim();
    if raw.is_empty() {
        return Ok(String::new());
    }
    admin_id(raw)?;
    Ok(raw.to_string())
}

fn admin_optional(value: Option<&Value>, max: usize) -> ApiResult<String> {
    let text = clip(value);
    if text.chars().count() > max {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Text is too long."));
    }
    Ok(text)
}

fn admin_window(start: &str, end: &str, door: &str, open: &str, close: &str) -> ApiResult<()> {
    let start = parse_time(start).map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "Start time is not valid."))?;
    let end = parse_time(end).map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "End time is not valid."))?;
    let door = parse_time(door).map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "Door time is not valid."))?;
    let open = parse_time(open).map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "Sale open is not valid."))?;
    let close = parse_time(close).map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "Sale close is not valid."))?;
    if end <= start {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "End must be after the start."));
    }
    if door > end {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Door time cannot be after the event ends."));
    }
    if close <= open {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Sale must close after it opens."));
    }
    Ok(())
}

fn admin_class_input(body: &Value) -> ApiResult<ClassInput> {
    let name = admin_text(body.get("name"), "Name is required.", 80)?;
    let quantity = require_i64(body.get("quantity"), "Quantity must be 1 to 5000.", 1, 5000)?;
    let face_price = require_i64(body.get("facePrice"), "Face price is not valid.", 1, 100_000_000)?;
    let per_person_limit = require_i64(body.get("perPersonLimit"), "The per-person limit must be 1 to 20.", 1, 20)?;
    let resale_allowed = body.get("resaleAllowed").and_then(Value::as_bool).unwrap_or(false);
    let cap_percent = if resale_allowed {
        Some(require_i64(body.get("capPercent"), "The resale cap must be 100 to 1000.", 100, 1000)?)
    } else {
        None
    };
    chain::check_class(face_price as u64, quantity as u32, resale_allowed, cap_percent.unwrap_or(0) as u16)
        .map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "Category is not valid."))?;
    Ok(ClassInput { name, quantity, face_price, per_person_limit, resale_allowed, cap_percent })
}

fn refuse_changed(body: &Value, key: &str, current: i64, message: &str) -> ApiResult<()> {
    let Some(value) = body.get(key) else { return Ok(()) };
    let next = value.as_i64().or_else(|| value.as_u64().and_then(|item| i64::try_from(item).ok()));
    if next != Some(current) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, message));
    }
    Ok(())
}

fn organizer_options(conn: &Connection) -> ApiResult<Vec<Value>> {
    let stmt = conn.prepare("SELECT id, display_name FROM people WHERE CONCAT(',', roles, ',') LIKE '%,organizer,%' ORDER BY display_name, id").map_err(db_err)?;
    stmt.query_map(params![], |row| Ok(json!({ "id": row.get::<String>(0)?, "name": row.get::<String>(1)? }))).map_err(db_err)?.collect::<Result<Vec<_>, _>>().map_err(db_err)
}

fn admin_event(conn: &Connection, id: &str) -> ApiResult<EventRow> {
    match load_event(conn, id) {
        Ok(event) => Ok(event),
        Err(error) if error.status == StatusCode::NOT_FOUND => Err(ApiError::new(StatusCode::NOT_FOUND, "Unknown event.")),
        Err(error) => Err(error),
    }
}

fn admin_class(conn: &Connection, id: &str) -> ApiResult<ClassRow> {
    match load_class(conn, id) {
        Ok(class) => Ok(class),
        Err(error) if error.status == StatusCode::NOT_FOUND => Err(ApiError::new(StatusCode::NOT_FOUND, "Unknown category.")),
        Err(error) => Err(error),
    }
}

fn admin_event_one(conn: &Connection, event: &EventRow) -> ApiResult<Value> {
    let organizer = display_name(conn, &event.organizer_id)?.unwrap_or_default();
    let categories: i64 = conn.query_row("SELECT COUNT(*) FROM classes WHERE event_id = ?1", params![event.id], |row| row.get(0)).map_err(db_err)?;
    let tickets: i64 = conn.query_row("SELECT COUNT(*) FROM tickets WHERE event_id = ?1", params![event.id], |row| row.get(0)).map_err(db_err)?;
    Ok(json!({
        "id": event.id, "name": event.name, "venue": event.venue, "status": event.status,
        "start": event.start, "end": event.end, "doorTime": event.door_time,
        "saleOpen": event.sale_open, "saleClose": event.sale_close,
        "description": event.description, "artwork": event.artwork,
        "organizerName": organizer, "categoryCount": categories, "ticketCount": tickets,
        "enabled": row_on(conn, "events", &event.id)?
    }))
}

fn read_admin_event(row: &Row) -> db::Result<Value> {
    Ok(json!({
        "id": row.get::<String>(0)?, "name": row.get::<String>(1)?, "venue": row.get::<String>(2)?, "status": row.get::<String>(3)?,
        "start": row.get::<String>(4)?, "end": row.get::<String>(5)?, "doorTime": row.get::<String>(6)?,
        "saleOpen": row.get::<String>(7)?, "saleClose": row.get::<String>(8)?,
        "description": row.get::<String>(9)?, "artwork": row.get::<String>(10)?,
        "organizerName": row.get::<String>(11)?, "categoryCount": row.get::<i64>(12)?, "ticketCount": row.get::<i64>(13)?,
        "enabled": row.get::<i64>(14)? == 1
    }))
}

fn read_admin_category(row: &Row) -> db::Result<Value> {
    Ok(json!({
        "id": row.get::<String>(0)?, "eventId": row.get::<String>(1)?, "eventName": row.get::<String>(2)?, "name": row.get::<String>(3)?,
        "quantity": row.get::<i64>(4)?, "facePrice": row.get::<i64>(5)?, "perPersonLimit": row.get::<i64>(6)?,
        "resaleAllowed": row.get::<i64>(7)? == 1, "capPercent": row.get::<Option<i64>>(8)?, "issuedCount": row.get::<i64>(9)?,
        "eventStatus": row.get::<String>(10)?, "enabled": row.get::<i64>(11)? == 1
    }))
}

fn read_transaction(row: &Row) -> db::Result<Value> {
    let buyer: String = row.get(7)?;
    let email: String = row.get(8)?;
    let event: String = row.get(9)?;
    let category: String = row.get(10)?;
    let reference: String = row.get(11)?;
    Ok(json!({
        "id": row.get::<String>(0)?,
        "time": row.get::<String>(1)?,
        "status": row.get::<String>(2)?,
        "kind": row.get::<String>(3)?,
        "amount": row.get::<i64>(4)?,
        "summary": row.get::<String>(5)?,
        "holdId": row.get::<String>(6)?,
        "buyerName": if buyer.is_empty() { Value::Null } else { Value::String(buyer) },
        "buyerEmail": if email.is_empty() { Value::Null } else { Value::String(email) },
        "eventName": if event.is_empty() { Value::Null } else { Value::String(event) },
        "categoryName": if category.is_empty() { Value::Null } else { Value::String(category) },
        "reference": if reference.is_empty() { Value::Null } else { Value::String(reference) },
        "mode": row.get::<String>(12)?
    }))
}

fn read_admin_payout(row: &Row) -> db::Result<Value> {
    Ok(json!({
        "id": row.get::<String>(0)?,
        "time": row.get::<String>(1)?,
        "status": row.get::<String>(2)?,
        "amount": row.get::<i64>(3)?,
        "sellerName": text_or_null(row.get(4)?),
        "sellerEmail": text_or_null(row.get(5)?),
        "eventName": text_or_null(row.get(6)?),
        "ticketNumber": row.get::<String>(7)?,
        "bank": text_or_null(row.get(8)?),
        "accountName": text_or_null(row.get(9)?),
        "accountNumber": text_or_null(row.get(10)?),
        "reference": text_or_null(row.get(11)?),
        "sentAt": text_or_null(row.get(12)?),
        "mode": row.get::<String>(13)?
    }))
}

fn read_admin_ticket(row: &Row) -> db::Result<Value> {
    let holder: String = row.get(8)?;
    let holder_id: String = row.get(10)?;
    Ok(json!({
        "id": row.get::<String>(9)?,
        "ticketNumber": row.get::<String>(0)?, "seat": row.get::<i64>(1)?, "state": row.get::<String>(2)?,
        "listingPrice": row.get::<Option<i64>>(3)?, "eventId": row.get::<String>(4)?, "eventName": row.get::<String>(5)?,
        "categoryId": row.get::<String>(6)?, "categoryName": row.get::<String>(7)?,
        "holderName": if holder.is_empty() { Value::Null } else { Value::String(holder) },
        "holderId": if holder_id.is_empty() { Value::Null } else { Value::String(holder_id) },
        "enabled": row.get::<i64>(11)? == 1
    }))
}

struct TicketWrite {
    state: String,
    holder_id: Option<String>,
    held_for_id: Option<String>,
    listing_price: Option<i64>,
    primary_done: i64,
}

fn holder_options(conn: &Connection) -> ApiResult<Vec<Value>> {
    let stmt = conn.prepare("SELECT id, display_name, IFNULL(email, '') FROM people ORDER BY display_name, id LIMIT 200").map_err(db_err)?;
    stmt.query_map(params![], |row| Ok(json!({ "id": row.get::<String>(0)?, "name": row.get::<String>(1)?, "email": row.get::<String>(2)? }))).map_err(db_err)?.collect::<Result<Vec<_>, _>>().map_err(db_err)
}

fn admin_ticket_one(conn: &Connection, id: &str) -> ApiResult<Value> {
    conn.query_row(
        "SELECT t.ticket_number, t.seat, t.state, t.listing_price, e.id, e.name, c.id, c.name, IFNULL(p.display_name, ''), t.id, IFNULL(t.holder_id, ''), t.enabled FROM tickets t JOIN events e ON e.id = t.event_id JOIN classes c ON c.id = t.class_id LEFT JOIN people p ON p.id = t.holder_id WHERE t.id = ?1",
        params![id],
        read_admin_ticket,
    ).map_err(db_err)
}

fn admin_ticket_number(conn: &Connection, class_id: &str, seat: i64) -> ApiResult<String> {
    let prefix = if class_id.len() >= 8 { &class_id[..8] } else { class_id };
    let candidate = format!("SRK-{}-{:03}", prefix.to_uppercase(), seat + 1);
    let taken: i64 = conn.query_row("SELECT COUNT(*) FROM tickets WHERE ticket_number = ?1", params![candidate], |row| row.get(0)).map_err(db_err)?;
    if taken == 0 && candidate.chars().count() <= 40 {
        return Ok(candidate);
    }
    let compact = Uuid::new_v4().simple().to_string();
    Ok(format!("SRK-ADM-{}", &compact[..8].to_uppercase()))
}

fn admin_ticket_write(conn: &Connection, body: &Value, class: &ClassRow, seat: i64, sold: bool) -> ApiResult<TicketWrite> {
    let state = ticket_state_filter(body.get("state").and_then(Value::as_str).unwrap_or("owned"))?;
    if state.is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Choose a state."));
    }
    if state == "issued" && seat >= class.issued_count {
        return Err(ApiError::new(StatusCode::CONFLICT, "This ticket is not on the ledger. Choose a holder instead of issued."));
    }
    if state == "issued" && sold {
        return Err(ApiError::new(StatusCode::CONFLICT, "This ticket was already sold."));
    }
    let holder_raw = body.get("holderId").and_then(Value::as_str).unwrap_or("").trim();
    let holder = if holder_raw.is_empty() || state == "issued" {
        None
    } else {
        admin_id(holder_raw)?;
        let person = load_person(conn, holder_raw)?.ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "Choose a holder."))?;
        Some(person.id)
    };
    if matches!(state.as_str(), "owned" | "listed" | "held" | "redeemed") && holder.is_none() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Choose a holder."));
    }
    if state == "listed" && !class.resale_allowed {
        return Err(ApiError::new(StatusCode::CONFLICT, "This category does not allow resale."));
    }
    let listing = if state == "listed" {
        let price = require_i64(body.get("listingPrice"), "Listing price is not valid.", 1, 100_000_000)?;
        if let Some(cap) = class.cap_percent {
            let ceiling = chain::ceiling(class.face_price as u64, cap as u16).map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "Listing price is not valid."))?;
            if price as u64 > ceiling {
                return Err(ApiError::new(StatusCode::BAD_REQUEST, "Listing price is above the cap."));
            }
        }
        Some(price)
    } else {
        None
    };
    Ok(TicketWrite {
        state: state.clone(),
        holder_id: holder.clone(),
        held_for_id: if state == "held" { holder } else { None },
        listing_price: listing,
        primary_done: i64::from(matches!(state.as_str(), "owned" | "listed" | "redeemed")),
    })
}

fn ticket_in_checkout(conn: &Connection, ticket: &TicketRow) -> ApiResult<()> {
    if let Some(hold_id) = ticket.hold_id.as_deref() {
        let hold = conn.query_row(
            "SELECT id, person_id, class_id, amount, status, kind, expires_at, ticket_ids, mode, platform_fee FROM holds WHERE id = ?1",
            params![hold_id],
            read_hold,
        ).optional().map_err(db_err)?;
        if let Some(hold) = hold {
            if matches!(hold.status.as_str(), "open" | "confirming") {
                let _ = release_hold(conn, &hold, None);
                release_stale_hold(conn, &ticket.id)?;
                let expired = parse_time(&hold.expires_at)? <= now_ms();
                let (status, summary) = if expired { ("expired", transaction_summary("expired")) } else { ("cancelled", transaction_summary("cancelled")) };
                conn.execute(
                    "UPDATE holds SET status = ?1 WHERE id = ?2 AND status IN ('open', 'confirming')",
                    params![status, hold.id],
                ).map_err(db_err)?;
                add_transaction(conn, &hold, status, summary)?;
                return Ok(());
            }
            if matches!(hold.status.as_str(), "failed" | "cancelled" | "expired") && ticket.state == "held" {
                release_stale_hold(conn, &ticket.id)?;
            }
            return Ok(());
        }
    }
    if ticket.state == "held" {
        release_stale_hold(conn, &ticket.id)?;
    }
    Ok(())
}

fn release_stale_hold(conn: &Connection, ticket_id: &str) -> ApiResult<()> {
    conn.execute(
        "UPDATE tickets SET state = IF(hold_origin = 2, 'listed', 'issued'), holder_id = IF(hold_origin = 2, holder_id, NULL), held_for_id = NULL, hold_id = NULL, hold_origin = 0 WHERE id = ?1 AND state = 'held'",
        params![ticket_id],
    ).map_err(db_err)?;
    Ok(())
}

fn category_view(conn: &Connection, id: &str) -> ApiResult<Value> {
    let class = admin_class(conn, id)?;
    let event = admin_event(conn, &class.event_id)?;
    Ok(json!({
        "id": class.id, "eventId": class.event_id, "eventName": event.name, "eventStatus": event.status,
        "name": class.name, "quantity": class.quantity, "facePrice": class.face_price,
        "perPersonLimit": class.per_person_limit, "resaleAllowed": class.resale_allowed,
        "capPercent": class.cap_percent, "issuedCount": class.issued_count,
        "enabled": row_on(conn, "classes", &class.id)?
    }))
}

fn enabled_classes(conn: &Connection, event_id: &str) -> ApiResult<Vec<ClassRow>> {
    let stmt = conn.prepare("SELECT id, event_id, name, quantity, face_price, per_person_limit, resale_allowed, cap_percent, issued_count FROM classes WHERE event_id = ?1 AND enabled = 1").map_err(db_err)?;
    let rows = stmt.query_map(params![event_id], read_class).map_err(db_err)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
}

fn row_on(conn: &Connection, table: &str, id: &str) -> ApiResult<bool> {
    let sql = match table {
        "people" => "SELECT enabled FROM people WHERE id = ?1",
        "events" => "SELECT enabled FROM events WHERE id = ?1",
        "classes" => "SELECT enabled FROM classes WHERE id = ?1",
        "tickets" => "SELECT enabled FROM tickets WHERE id = ?1",
        _ => return Ok(true),
    };
    let flag: Option<i64> = conn.query_row(sql, params![id], |row| row.get(0)).optional().map_err(db_err)?;
    Ok(flag.unwrap_or(1) == 1)
}

fn role_on(conn: &Connection, role: &str) -> ApiResult<bool> {
    let flag: Option<i64> = conn.query_row("SELECT enabled FROM role_flags WHERE role_name = ?1", params![role], |row| row.get(0)).optional().map_err(db_err)?;
    Ok(flag.unwrap_or(1) == 1)
}

fn set_row_enabled(conn: &Connection, table: &str, id: &str, on: bool) -> ApiResult<()> {
    let sql = match table {
        "events" => "UPDATE events SET enabled = ?1 WHERE id = ?2",
        "classes" => "UPDATE classes SET enabled = ?1 WHERE id = ?2",
        "tickets" => "UPDATE tickets SET enabled = ?1 WHERE id = ?2",
        _ => return Err(ApiError::new(StatusCode::BAD_REQUEST, "Choose a bulk action.")),
    };
    conn.execute(sql, params![i64::from(on), id]).map_err(db_err)?;
    Ok(())
}

fn bulk_action(body: &Value) -> ApiResult<String> {
    match body.get("action").and_then(Value::as_str).unwrap_or("") {
        "delete" => Ok("delete".into()),
        "enable" => Ok("enable".into()),
        "disable" => Ok("disable".into()),
        _ => Err(ApiError::new(StatusCode::BAD_REQUEST, "Choose a bulk action.")),
    }
}

fn bulk_ids(body: &Value, roles: bool) -> ApiResult<Vec<String>> {
    let Some(items) = body.get("ids").and_then(Value::as_array) else {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Choose a row."));
    };
    if items.is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Choose a row."));
    }
    if items.len() > 100 {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Choose at most 100 rows."));
    }
    let mut ids = Vec::new();
    for item in items {
        let raw = item.as_str().unwrap_or("").trim();
        let id = if roles {
            role_key(raw)?
        } else {
            admin_id(raw)?;
            raw.to_string()
        };
        if !ids.iter().any(|seen| seen == &id) {
            ids.push(id);
        }
    }
    Ok(ids)
}

fn apply_bulk(conn: &Connection, resource: &str, action: &str, id: &str, actor: &str) -> ApiResult<()> {
    let on = action == "enable";
    match (resource, action) {
        ("users", "delete") => remove_user(conn, id),
        ("users", "enable" | "disable") => set_person_enabled(conn, id, on, actor),
        ("roles", "delete") => delete_role_row(conn, id),
        ("roles", "enable" | "disable") => set_role_enabled(conn, id, on),
        ("events", "delete") => delete_event_row(conn, id),
        ("events", "enable" | "disable") => {
            admin_event(conn, id)?;
            set_row_enabled(conn, "events", id, on)
        }
        ("categories", "delete") => delete_category_row(conn, id),
        ("categories", "enable" | "disable") => {
            admin_class(conn, id)?;
            set_row_enabled(conn, "classes", id, on)
        }
        ("tickets", "delete") => delete_ticket_row(conn, id),
        ("tickets", "enable" | "disable") => set_ticket_enabled(conn, id, on),
        _ => Err(ApiError::new(StatusCode::BAD_REQUEST, "Choose a bulk action.")),
    }
}

fn set_person_enabled(conn: &Connection, id: &str, on: bool, actor: &str) -> ApiResult<()> {
    let person = load_person(conn, id)?.ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "User not found."))?;
    if !on && person.id == actor {
        return Err(ApiError::new(StatusCode::CONFLICT, "You cannot disable your own account."));
    }
    let currently = row_on(conn, "people", id)?;
    if !on && currently && person.roles.iter().any(|role| role == "admin") {
        let left: i64 = conn.query_row(
            "SELECT COUNT(*) FROM people WHERE enabled = 1 AND id <> ?1 AND (roles = 'admin' OR roles LIKE 'admin,%' OR roles LIKE '%,admin' OR roles LIKE '%,admin,%')",
            params![id],
            |row| row.get(0),
        ).map_err(db_err)?;
        if left < 1 {
            return Err(ApiError::new(StatusCode::CONFLICT, "Keep at least one admin."));
        }
    }
    conn.execute("UPDATE people SET enabled = ?1 WHERE id = ?2", params![i64::from(on), id]).map_err(db_err)?;
    if !on {
        conn.execute("DELETE FROM sessions WHERE person_id = ?1", params![id]).map_err(db_err)?;
    }
    Ok(())
}

fn set_role_enabled(conn: &Connection, role: &str, on: bool) -> ApiResult<()> {
    if !role_exists(conn, role)? {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "Role not found."));
    }
    if role == "admin" && !on {
        return Err(ApiError::new(StatusCode::CONFLICT, "The admin role stays enabled."));
    }
    conn.execute(
        "INSERT INTO role_flags (role_name, enabled) VALUES (?1, ?2) ON DUPLICATE KEY UPDATE enabled = ?2",
        params![role, i64::from(on)],
    ).map_err(db_err)?;
    Ok(())
}

fn set_ticket_enabled(conn: &Connection, id: &str, on: bool) -> ApiResult<()> {
    let ticket = load_ticket(conn, id)?;
    if !on {
        ticket_in_checkout(conn, &ticket)?;
    }
    set_row_enabled(conn, "tickets", id, on)
}

fn remove_user(conn: &Connection, person_id: &str) -> ApiResult<()> {
    let current = load_person(conn, person_id)?.ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "User not found."))?;
    if current.roles.iter().any(|role| role == "admin") && admin_count(conn)? <= 1 {
        return Err(ApiError::new(StatusCode::CONFLICT, "Keep at least one admin."));
    }
    if account_in_use(conn, person_id)? {
        return Err(ApiError::new(StatusCode::CONFLICT, "This account still has a ticket, an open checkout, or an event."));
    }
    let tx = conn.unchecked_transaction().map_err(db_err)?;
    tx.execute("DELETE FROM sessions WHERE person_id = ?1", params![person_id]).map_err(db_err)?;
    tx.execute("DELETE FROM pending WHERE person_id = ?1", params![person_id]).map_err(db_err)?;
    tx.execute("DELETE FROM attempts WHERE person_id = ?1", params![person_id]).map_err(db_err)?;
    tx.execute("DELETE payments FROM payments INNER JOIN holds ON holds.id = payments.hold_id WHERE holds.person_id = ?1", params![person_id]).map_err(db_err)?;
    tx.execute("DELETE FROM transaction_history WHERE person_id = ?1", params![person_id]).map_err(db_err)?;
    tx.execute("DELETE FROM holds WHERE person_id = ?1", params![person_id]).map_err(db_err)?;
    tx.execute("DELETE FROM people WHERE id = ?1", params![person_id]).map_err(db_err)?;
    tx.commit().map_err(db_err)?;
    Ok(())
}

fn delete_role_row(conn: &Connection, role: &str) -> ApiResult<()> {
    if !role_exists(conn, role)? {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "Role not found."));
    }
    if role == "admin" {
        return Err(ApiError::new(StatusCode::CONFLICT, "The admin role cannot be deleted."));
    }
    if user_count(conn, role)? > 0 {
        return Err(ApiError::new(StatusCode::CONFLICT, "This role is still assigned."));
    }
    conn.execute("DELETE FROM permissions WHERE role_name = ?1", params![role]).map_err(db_err)?;
    conn.execute("DELETE FROM role_flags WHERE role_name = ?1", params![role]).map_err(db_err)?;
    Ok(())
}

fn delete_event_row(conn: &Connection, event_id: &str) -> ApiResult<()> {
    let event = admin_event(conn, event_id)?;
    let busy: i64 = conn.query_row(
        "SELECT COUNT(*) FROM tickets WHERE event_id = ?1 AND state <> 'issued'",
        params![event.id],
        |row| row.get(0),
    ).map_err(db_err)?;
    let live: i64 = conn.query_row(
        "SELECT COUNT(*) FROM holds INNER JOIN classes ON classes.id = holds.class_id WHERE classes.event_id = ?1 AND holds.status IN ('open', 'confirming', 'paid')",
        params![event.id],
        |row| row.get(0),
    ).map_err(db_err)?;
    if busy > 0 || live > 0 {
        return Err(ApiError::new(StatusCode::CONFLICT, "This event still has a sold or held ticket."));
    }
    let tx = conn.unchecked_transaction().map_err(db_err)?;
    tx.execute("DELETE payments FROM payments INNER JOIN holds ON holds.id = payments.hold_id INNER JOIN classes ON classes.id = holds.class_id WHERE classes.event_id = ?1", params![event.id]).map_err(db_err)?;
    tx.execute("DELETE holds FROM holds INNER JOIN classes ON classes.id = holds.class_id WHERE classes.event_id = ?1", params![event.id]).map_err(db_err)?;
    tx.execute("DELETE attempts FROM attempts INNER JOIN classes ON classes.id = attempts.class_id WHERE classes.event_id = ?1", params![event.id]).map_err(db_err)?;
    tx.execute("DELETE history FROM history INNER JOIN tickets ON tickets.id = history.ticket_id WHERE tickets.event_id = ?1", params![event.id]).map_err(db_err)?;
    tx.execute("DELETE FROM tickets WHERE event_id = ?1", params![event.id]).map_err(db_err)?;
    tx.execute("DELETE FROM classes WHERE event_id = ?1", params![event.id]).map_err(db_err)?;
    tx.execute("DELETE FROM events WHERE id = ?1", params![event.id]).map_err(db_err)?;
    tx.commit().map_err(db_err)?;
    release_event_image(&event.id, "");
    Ok(())
}

fn delete_category_row(conn: &Connection, category_id: &str) -> ApiResult<()> {
    let class = admin_class(conn, category_id)?;
    let event = admin_event(conn, &class.event_id)?;
    if event.status != "draft" || class.issued_count > 0 {
        return Err(ApiError::new(StatusCode::CONFLICT, "Delete a category only while the event is a draft and it has no tickets."));
    }
    let tickets: i64 = conn.query_row("SELECT COUNT(*) FROM tickets WHERE class_id = ?1", params![category_id], |row| row.get(0)).map_err(db_err)?;
    let holds: i64 = conn.query_row("SELECT COUNT(*) FROM holds WHERE class_id = ?1", params![category_id], |row| row.get(0)).map_err(db_err)?;
    if tickets > 0 || holds > 0 {
        return Err(ApiError::new(StatusCode::CONFLICT, "Delete a category only while the event is a draft and it has no tickets."));
    }
    conn.execute("DELETE FROM classes WHERE id = ?1", params![category_id]).map_err(db_err)?;
    Ok(())
}

fn delete_ticket_row(conn: &Connection, ticket_id: &str) -> ApiResult<()> {
    let ticket = load_ticket(conn, ticket_id)?;
    ticket_in_checkout(conn, &ticket)?;
    let class = admin_class(conn, &ticket.class_id)?;
    let tx = conn.unchecked_transaction().map_err(db_err)?;
    tx.execute("DELETE FROM history WHERE ticket_id = ?1", params![ticket.id]).map_err(db_err)?;
    tx.execute("DELETE FROM tickets WHERE id = ?1", params![ticket.id]).map_err(db_err)?;
    let count: i64 = tx.query_row("SELECT COUNT(*) FROM tickets WHERE class_id = ?1", params![class.id], |row| row.get(0)).map_err(db_err)?;
    let quantity = class.issued_count.max(count);
    if quantity > 0 {
        tx.execute("UPDATE classes SET quantity = ?1 WHERE id = ?2", params![quantity, class.id]).map_err(db_err)?;
    }
    tx.commit().map_err(db_err)?;
    Ok(())
}

fn allows(conn: &Connection, roles: &[String], permission: &str) -> ApiResult<bool> {
    for role in roles {
        if !role_on(conn, role)? {
            continue;
        }
        let count: i64 = conn.query_row("SELECT COUNT(*) FROM permissions WHERE role_name = ?1 AND permission = ?2", params![role, permission], |row| row.get(0)).map_err(db_err)?;
        if count > 0 {
            return Ok(true);
        }
    }
    Ok(false)
}

fn list_page(q: &str, page: &str, page_size: &str) -> ApiResult<(String, i64, i64)> {
    let q = q.trim();
    if q.chars().count() > 80 {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Search is too long."));
    }
    let page = match page.trim() {
        "" => 1,
        text => text.parse::<i64>().ok().filter(|value| *value >= 1).ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "Page must be at least 1."))?,
    };
    let page_size = match page_size.trim() {
        "" => 10,
        text => match text.parse::<i64>() {
            Ok(size @ (10 | 50 | 100)) => size,
            _ => return Err(ApiError::new(StatusCode::BAD_REQUEST, "Page size must be 10, 50, or 100.")),
        },
    };
    page_window(page, page_size)?;
    Ok((q.to_string(), page, page_size))
}

fn page_window(page: i64, page_size: i64) -> ApiResult<(i64, i64)> {
    let offset = page.checked_sub(1).and_then(|value| value.checked_mul(page_size)).filter(|offset| *offset <= 1_000_000);
    offset.map(|offset| (page_size, offset)).ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "Page is too large."))
}

fn like_contains(value: &str) -> String {
    let mut out = String::from('%');
    for ch in value.to_lowercase().chars() {
        if matches!(ch, '%' | '_' | '\\') {
            out.push('\\');
        }
        out.push(ch);
    }
    out.push('%');
    out
}

fn admin_id(id: &str) -> ApiResult<()> {
    if (1..=80).contains(&id.len()) && id.chars().all(|item| item.is_ascii_alphanumeric() || item == '-') {
        Ok(())
    } else {
        Err(ApiError::new(StatusCode::BAD_REQUEST, "Invalid id."))
    }
}

fn download_link(value: Option<&Value>) -> ApiResult<String> {
    optional_http(value, "Download link is not valid.")
}

const SOCIAL_KEYS: [&str; 6] = ["instagram", "tiktok", "youtube", "github", "x", "facebook"];
const SMTP_KEYS: [&str; 6] = ["host", "port", "username", "password", "from", "encryption"];
const SMTP_ENCRYPTIONS: [&str; 3] = ["none", "starttls", "tls"];

fn stored_chain(raw: Option<&str>) -> Value {
    let parsed = raw.and_then(|text| serde_json::from_str::<Value>(text).ok()).unwrap_or_else(|| json!({}));
    let secret = parsed.get("secretKey").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let public = crate::gate::Gate::parse(&secret).map(|gate| gate.public_key().to_string()).unwrap_or_default();
    json!({
        "cluster": crate::gate::CLUSTER_NAME,
        "programId": sorak::ID.to_string(),
        "publicKey": public,
        "secretKey": secret
    })
}

fn chain_settings(value: Option<&Value>, previous: &Value) -> ApiResult<Value> {
    let incoming = value.and_then(|item| item.get("secretKey")).and_then(Value::as_str).unwrap_or("").trim();
    if incoming.chars().count() > 400 || incoming.chars().any(|item| item.is_control()) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "The chain key is not valid."));
    }
    let secret = if value.is_none() || incoming.is_empty() {
        text_field(previous, "secretKey")
    } else {
        incoming.to_string()
    };
    if !secret.is_empty() && crate::gate::Gate::parse(&secret).is_none() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "The chain key is not a Solana key."));
    }
    let mut saved = stored_chain(None);
    saved["secretKey"] = json!(secret);
    if !secret.is_empty() {
        saved["publicKey"] = json!(crate::gate::Gate::parse(&secret).map(|gate| gate.public_key().to_string()).unwrap_or_default());
    }
    Ok(saved)
}

fn empty_smtp() -> Value {
    json!({ "host": "", "port": "587", "username": "", "password": "", "from": "", "encryption": "starttls" })
}

fn stored_smtp(raw: Option<&str>) -> Value {
    let parsed = raw.and_then(|text| serde_json::from_str::<Value>(text).ok()).unwrap_or_else(|| json!({}));
    let defaults = empty_smtp();
    let mut out = serde_json::Map::new();
    for key in SMTP_KEYS {
        let fallback = defaults.get(key).and_then(Value::as_str).unwrap_or("");
        let text = parsed.get(key).and_then(Value::as_str).unwrap_or(fallback).trim().to_string();
        out.insert(key.to_string(), json!(text));
    }
    let encryption = out.get("encryption").and_then(Value::as_str).unwrap_or("starttls").to_string();
    if !SMTP_ENCRYPTIONS.contains(&encryption.as_str()) {
        out.insert("encryption".to_string(), json!("starttls"));
    }
    Value::Object(out)
}

fn smtp_settings(value: Option<&Value>) -> ApiResult<Value> {
    let mut smtp = object_text(value, &SMTP_KEYS)?;
    let port = text_field(&smtp, "port");
    let port = if port.is_empty() { "587".to_string() } else { port };
    if port.parse::<u16>().map(|item| item == 0).unwrap_or(true) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "SMTP port is not valid."));
    }
    let encryption = text_field(&smtp, "encryption");
    let encryption = if encryption.is_empty() { "starttls".to_string() } else { encryption };
    if !SMTP_ENCRYPTIONS.contains(&encryption.as_str()) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "SMTP encryption is not valid."));
    }
    let from = text_field(&smtp, "from");
    if !from.is_empty() && (!from.contains('@') || from.contains(' ')) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "SMTP sender email is not valid."));
    }
    smtp["port"] = json!(port);
    smtp["encryption"] = json!(encryption);
    smtp["password"] = json!(compact_secret(&text_field(&smtp, "password")));
    Ok(smtp)
}

fn empty_social() -> Value {
    let mut out = serde_json::Map::new();
    for key in SOCIAL_KEYS {
        out.insert(key.to_string(), json!(""));
    }
    Value::Object(out)
}

fn stored_social(raw: &str) -> Value {
    let parsed = serde_json::from_str::<Value>(raw).unwrap_or_else(|_| json!({}));
    let mut out = serde_json::Map::new();
    for key in SOCIAL_KEYS {
        let text = parsed.get(key).and_then(Value::as_str).unwrap_or("").trim().to_string();
        out.insert(key.to_string(), json!(text));
    }
    Value::Object(out)
}

fn social_links(value: Option<&Value>) -> ApiResult<Value> {
    let mut out = serde_json::Map::new();
    for key in SOCIAL_KEYS {
        let link = optional_http(value.and_then(|item| item.get(key)), "Social link is not valid.")?;
        out.insert(key.to_string(), json!(link));
    }
    Ok(Value::Object(out))
}

fn optional_http(value: Option<&Value>, invalid: &str) -> ApiResult<String> {
    let text = clip(value);
    if text.chars().count() > 300 || text.contains(' ') || (!text.is_empty() && !text.starts_with("https://") && !text.starts_with("http://")) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, invalid));
    }
    Ok(text)
}

fn admin_text(value: Option<&Value>, empty: &str, max: usize) -> ApiResult<String> {
    let text = clip(value);
    if text.is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, empty));
    }
    if text.chars().count() > max {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Text is too long."));
    }
    Ok(text)
}

fn admin_email(value: &str) -> ApiResult<String> {
    clean_email(value).map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "Email is not valid."))
}

fn admin_phone(value: &str) -> ApiResult<String> {
    let digits: String = value.chars().filter(|item| item.is_ascii_digit()).collect();
    if (10..=15).contains(&digits.len()) {
        Ok(digits)
    } else {
        Err(ApiError::new(StatusCode::BAD_REQUEST, "Phone number is not valid."))
    }
}

fn admin_password(value: &str) -> ApiResult<String> {
    clean_password(value).map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "Password must be 8–80 characters."))
}

fn role_key(value: &str) -> ApiResult<String> {
    let key = value.trim().to_lowercase();
    if (1..=40).contains(&key.len()) && key.chars().all(|item| item.is_ascii_alphanumeric() || item == '-') {
        Ok(key)
    } else {
        Err(ApiError::new(StatusCode::BAD_REQUEST, "Role key must be letters, digits, or hyphens."))
    }
}

fn selected_roles(conn: &Connection, raw: &str) -> ApiResult<Vec<String>> {
    let mut roles = Vec::new();
    for part in raw.split(',') {
        let key = part.trim();
        if key.is_empty() {
            continue;
        }
        if !role_exists(conn, key)? {
            return Err(ApiError::new(StatusCode::BAD_REQUEST, "Unknown role."));
        }
        if !roles.iter().any(|saved| saved == key) {
            roles.push(key.to_string());
        }
    }
    if roles.len() > 20 {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Too many roles."));
    }
    Ok(roles)
}

fn role_match_sql(count: usize) -> String {
    if count == 0 {
        return "1 = 1".into();
    }
    let parts: Vec<String> = (0..count).map(|index| format!("FIND_IN_SET(?{}, roles) > 0", index + 2)).collect();
    format!("({})", parts.join(" OR "))
}

fn people_params(pattern: &str, roles: &[String]) -> db::SqlParams {
    let mut items = db::SqlParams::new();
    items.push(&pattern);
    for role in roles {
        items.push(role);
    }
    items
}

fn role_exists(conn: &Connection, role: &str) -> ApiResult<bool> {
    let count: i64 = conn.query_row("SELECT COUNT(*) FROM permissions WHERE role_name = ?1", params![role], |row| row.get(0)).map_err(db_err)?;
    Ok(count > 0)
}

fn role_keys(conn: &Connection) -> ApiResult<Vec<String>> {
    let stmt = conn.prepare("SELECT DISTINCT role_name FROM permissions ORDER BY role_name").map_err(db_err)?;
    stmt.query_map(params![], |row| row.get(0)).map_err(db_err)?.collect::<Result<Vec<String>, _>>().map_err(db_err)
}

fn user_roles(conn: &Connection, value: Option<&Value>) -> ApiResult<Vec<String>> {
    let Some(items) = value.and_then(Value::as_array) else {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Choose a role."));
    };
    let known = role_keys(conn)?;
    let mut roles = Vec::new();
    for item in items {
        let role = item.as_str().unwrap_or("").trim();
        if !known.iter().any(|saved| saved == role) {
            return Err(ApiError::new(StatusCode::BAD_REQUEST, "Unknown role."));
        }
        if !roles.iter().any(|saved| saved == role) {
            roles.push(role.to_string());
        }
    }
    if roles.is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Choose a role."));
    }
    if roles.join(",").len() > 200 {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Too many roles."));
    }
    Ok(roles)
}

fn permission_set(value: Option<&Value>) -> ApiResult<Vec<String>> {
    let Some(items) = value.and_then(Value::as_array) else {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Choose a permission."));
    };
    let mut permissions = Vec::new();
    for item in items {
        let permission = known_permission(item.as_str().unwrap_or(""))?.to_string();
        if !permissions.iter().any(|saved| saved == &permission) {
            permissions.push(permission);
        }
    }
    if permissions.is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Choose a permission."));
    }
    Ok(permissions)
}

fn guard_admin_permissions(role: &str, permissions: &[String]) -> ApiResult<()> {
    const LOCKED: [&str; 4] = ["admin.users", "admin.settings", "admin.roles", "admin.catalog"];
    if role == "admin" && LOCKED.iter().any(|item| !permissions.iter().any(|saved| saved == item)) {
        return Err(ApiError::new(StatusCode::CONFLICT, "The admin role must keep admin.users, admin.settings, admin.roles, and admin.catalog."));
    }
    Ok(())
}

fn user_count(conn: &Connection, role: &str) -> ApiResult<i64> {
    conn.query_row("SELECT COUNT(*) FROM people WHERE FIND_IN_SET(?1, roles) > 0", params![role], |row| row.get(0)).map_err(db_err)
}

fn permission_surface(permission: &str) -> &'static str {
    match permission {
        "events.manage" | "door.scan" | "tickets.buy" => "client",
        _ => "admin",
    }
}

fn role_permissions(conn: &Connection, role: &str) -> ApiResult<Vec<Value>> {
    let stmt = conn.prepare("SELECT permission, surface FROM permissions WHERE role_name = ?1 AND permission <> 'seeded-actions' ORDER BY permission").map_err(db_err)?;
    stmt.query_map(params![role], |row| Ok(json!({ "key": row.get::<String>(0)?, "surface": row.get::<String>(1)? }))).map_err(db_err)?.collect::<Result<Vec<_>, _>>().map_err(db_err)
}

fn person_permissions(conn: &Connection, roles: &[String]) -> ApiResult<Vec<Value>> {
    let mut grants = Vec::new();
    for role in roles {
        for grant in role_permissions(conn, role)? {
            let key = grant.get("key").and_then(Value::as_str).unwrap_or("");
            if !grants.iter().any(|item: &Value| item.get("key").and_then(Value::as_str) == Some(key)) {
                grants.push(grant);
            }
        }
    }
    Ok(grants)
}

fn role_view(conn: &Connection, role: &str) -> ApiResult<Value> {
    Ok(json!({
        "role": role,
        "permissions": role_permissions(conn, role)?,
        "userCount": user_count(conn, role)?,
        "enabled": role_on(conn, role)?,
    }))
}

fn account_in_use(conn: &Connection, id: &str) -> ApiResult<bool> {
    let tickets: i64 = conn.query_row("SELECT COUNT(*) FROM tickets WHERE holder_id = ?1 OR held_for_id = ?1", params![id], |row| row.get(0)).map_err(db_err)?;
    if tickets > 0 {
        return Ok(true);
    }
    let holds: i64 = conn.query_row("SELECT COUNT(*) FROM holds WHERE person_id = ?1 AND status IN ('open', 'confirming')", params![id], |row| row.get(0)).map_err(db_err)?;
    if holds > 0 {
        return Ok(true);
    }
    let events: i64 = conn.query_row("SELECT COUNT(*) FROM events WHERE organizer_id = ?1", params![id], |row| row.get(0)).map_err(db_err)?;
    Ok(events > 0)
}

fn save_person(conn: &Connection, name: &str, email: &str, phone: &str, password_hash: &str, role: &str, organizers: &[String], doors: &[String]) -> ApiResult<()> {
    let roles = signup_roles(conn, phone, role, organizers, doors)?;
    if let Some(existing) = load_person_email(conn, email)? {
        if existing.email_verified && existing.phone_verified {
            return Err(ApiError::new(StatusCode::CONFLICT, "This email is already registered. Sign in with email or Google."));
        }
        if let Some(owner) = load_person_phone(conn, phone)? {
            if owner.id != existing.id {
                return Err(ApiError::new(StatusCode::CONFLICT, "This phone number is already in use."));
            }
        }
        conn.execute("UPDATE people SET display_name = ?1, phone = ?2, roles = ?3, password_hash = ?4 WHERE id = ?5", params![name, phone, roles.join(","), password_hash, existing.id]).map_err(db_err)?;
        return Ok(());
    }
    if load_person_phone(conn, phone)?.is_some() {
        return Err(ApiError::new(StatusCode::CONFLICT, "This phone number is already in use."));
    }
    let id = Uuid::new_v4().to_string();
    conn.execute(
        "INSERT INTO people (id, phone, display_name, identity_verified, step_up, roles, email, email_verified, phone_verified, password_hash) VALUES (?1,?2,?3,0,0,?4,?5,0,0,?6)",
        params![id, phone, name, roles.join(","), email, password_hash],
    ).map_err(db_err)?;
    Ok(())
}

fn signup_role(value: Option<&Value>) -> ApiResult<&'static str> {
    match value.and_then(Value::as_str).unwrap_or("").trim() {
        "buyer" => Ok("buyer"),
        "organizer" => Ok("organizer"),
        _ => Err(ApiError::new(StatusCode::BAD_REQUEST, "Choose buyer or organizer.")),
    }
}

fn signup_roles(conn: &Connection, phone: &str, role: &str, organizers: &[String], doors: &[String]) -> ApiResult<Vec<String>> {
    let mut roles = vec![role.to_string()];
    if role != "organizer" && organizers.iter().any(|item| item == phone) {
        roles.push("organizer".into());
    }
    if doors.iter().any(|item| item == phone) {
        roles.push("door".into());
    }
    if admin_count(conn)? == 0 {
        roles.push("admin".into());
    }
    Ok(roles)
}

fn merge_phone_roles(existing: &[String], phone: &str, organizers: &[String], doors: &[String]) -> Vec<String> {
    let mut roles = existing.to_vec();
    if organizers.iter().any(|item| item == phone) && !roles.iter().any(|role| role == "organizer") {
        roles.push("organizer".into());
    }
    if doors.iter().any(|item| item == phone) && !roles.iter().any(|role| role == "door") {
        roles.push("door".into());
    }
    if roles.is_empty() {
        roles.push("buyer".into());
    }
    roles
}

fn admin_count(conn: &Connection) -> ApiResult<i64> {
    conn.query_row(
        "SELECT COUNT(*) FROM people WHERE roles = 'admin' OR roles LIKE 'admin,%' OR roles LIKE '%,admin' OR roles LIKE '%,admin,%'",
        params![],
        |row| row.get(0),
    ).map_err(db_err)
}

fn text_field(value: &Value, key: &str) -> String {
    value.get(key).and_then(Value::as_str).unwrap_or("").trim().to_string()
}

fn compact_secret(value: &str) -> String {
    value.chars().filter(|item| !item.is_whitespace()).collect()
}

fn object_text(value: Option<&Value>, keys: &[&str]) -> ApiResult<Value> {
    let mut out = serde_json::Map::new();
    for key in keys {
        let text = value.and_then(|item| item.get(*key)).and_then(Value::as_str).unwrap_or("").trim();
        if text.chars().count() > 300 || text.chars().any(|item| item.is_control()) {
            return Err(ApiError::new(StatusCode::BAD_REQUEST, "Text is too long."));
        }
        out.insert((*key).to_string(), Value::String(text.to_string()));
    }
    Ok(Value::Object(out))
}

fn known_permission(value: &str) -> ApiResult<&str> {
    const KNOWN: &[&str] = &[
        "admin.users", "admin.settings", "admin.roles", "admin.catalog",
        "events.manage", "door.scan", "tickets.buy",
        "view-dashboard",
        "view-event", "create-event", "edit-event", "delete-event", "open-event",
        "view-category", "create-category", "edit-category", "delete-category",
        "view-ticket", "create-ticket", "edit-ticket", "delete-ticket",
        "view-user", "create-user", "edit-user", "delete-user", "impersonate-user",
        "view-role", "create-role", "edit-role", "delete-role",
        "view-settings", "edit-settings",
    ];
    KNOWN.iter().copied().find(|item| *item == value).ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "Unknown permission."))
}

fn deliver(sender: &dyn OtpSender, channel: &str, target: &str, code: &str) -> std::result::Result<(), String> {
    if channel == "email" { sender.send_email(target, code) } else { sender.send(target, code) }
}

fn with_otp<T>(conn: &Connection, channel: &str, target: &str, code: &str, then: impl FnOnce(&Connection) -> ApiResult<T>) -> ApiResult<T> {
    if code.len() != 6 || !code.chars().all(|item| item.is_ascii_digit()) {
        return Err(ApiError::new(StatusCode::UNAUTHORIZED, "The code is wrong."));
    }
    let tx = conn.unchecked_transaction().map_err(db_err)?;
    let otp: Option<(String, String, i64)> = tx.query_row(
        "SELECT code_hash, expires_at, attempts FROM otps WHERE channel = ?1 AND target = ?2",
        params![channel, target],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    ).optional().map_err(db_err)?;
    let Some((hash, expires, attempts)) = otp else {
        return Err(ApiError::new(StatusCode::UNAUTHORIZED, "Request a code first."));
    };
    if attempts >= 5 {
        tx.execute("DELETE FROM otps WHERE channel = ?1 AND target = ?2", params![channel, target]).map_err(db_err)?;
        tx.commit().map_err(db_err)?;
        return Err(ApiError::locked("Too many attempts. Request a new code."));
    }
    if parse_time(&expires)? < now_ms() {
        return Err(ApiError::new(StatusCode::UNAUTHORIZED, "Request a code first."));
    }
    if !otp::same_hash(&otp::code_hash(target, code), &hash) {
        tx.execute("UPDATE otps SET attempts = attempts + 1 WHERE channel = ?1 AND target = ?2", params![channel, target]).map_err(db_err)?;
        tx.commit().map_err(db_err)?;
        return Err(ApiError::new(StatusCode::UNAUTHORIZED, "The code is wrong."));
    }
    tx.execute("DELETE FROM otps WHERE channel = ?1 AND target = ?2", params![channel, target]).map_err(db_err)?;
    let value = then(&tx)?;
    tx.commit().map_err(db_err)?;
    Ok(value)
}

fn finish_auth(conn: &Connection, person: &Person) -> ApiResult<AuthFinish> {
    let otp_on = otp_enabled(conn)?;
    if !otp_on {
        conn.execute("UPDATE people SET email_verified = 1, phone_verified = 1 WHERE id = ?1", params![person.id]).map_err(db_err)?;
        let person = load_person(conn, &person.id)?.unwrap_or_else(|| person.clone());
        let session = issue_session(conn, &person.id)?;
        return Ok(AuthFinish::Session(json!({ "person": person_view(&person), "needPhone": false }), session));
    }
    let admin = person.roles.iter().any(|role| role == "admin");
    if admin || (person.phone_verified && !person.phone.is_empty()) {
        let session = issue_session(conn, &person.id)?;
        return Ok(AuthFinish::Session(json!({ "person": person_view(person), "needPhone": false }), session));
    }
    let pending = Uuid::new_v4().to_string();
    let expires = (Utc::now() + chrono::Duration::minutes(15)).to_rfc3339();
    conn.execute("INSERT INTO pending (id, person_id, expires_at) VALUES (?1, ?2, ?3)", params![pending, person.id, expires]).map_err(db_err)?;
    Ok(AuthFinish::NeedPhone(json!({ "person": person_view(person), "needPhone": true }), pending))
}

fn issue_session(conn: &Connection, person_id: &str) -> ApiResult<String> {
    if !row_on(conn, "people", person_id)? {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "This account is disabled."));
    }
    let session = Uuid::new_v4().to_string();
    let expires = (Utc::now() + chrono::Duration::days(14)).to_rfc3339();
    conn.execute("INSERT INTO sessions (id, person_id, expires_at) VALUES (?1, ?2, ?3)", params![session, person_id, expires]).map_err(db_err)?;
    Ok(session)
}

fn pending_person(conn: &Connection, pending_id: &str) -> ApiResult<Person> {
    let found: Option<(String, String)> = conn.query_row("SELECT person_id, expires_at FROM pending WHERE id = ?1", params![pending_id], |row| Ok((row.get(0)?, row.get(1)?))).optional().map_err(db_err)?;
    let Some((person_id, expires)) = found else {
        return Err(ApiError::new(StatusCode::UNAUTHORIZED, "The registration session expired. Register again."));
    };
    if parse_time(&expires)? < now_ms() {
        conn.execute("DELETE FROM pending WHERE id = ?1", params![pending_id]).map_err(db_err)?;
        return Err(ApiError::new(StatusCode::UNAUTHORIZED, "The registration session expired. Register again."));
    }
    load_person(conn, &person_id)?.ok_or_else(|| ApiError::new(StatusCode::UNAUTHORIZED, "The registration session expired. Register again."))
}

fn is_event_image(value: &str) -> bool {
    matches!(value, "image/jpeg" | "image/png" | "image/webp" | "image/gif")
}

fn image_kind(bytes: &[u8]) -> ApiResult<&'static str> {
    if !(12..=1_500_000).contains(&bytes.len()) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Use a JPEG, PNG, WEBP, or GIF under 1.5 MB."));
    }
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return Ok("image/jpeg");
    }
    if bytes.starts_with(&[0x89, 0x50, 0x4E, 0x47]) {
        return Ok("image/png");
    }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return Ok("image/gif");
    }
    if bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        return Ok("image/webp");
    }
    Err(ApiError::new(StatusCode::BAD_REQUEST, "Use a JPEG, PNG, WEBP, or GIF under 1.5 MB."))
}

const COVER_EDGE: u32 = 1_600;

fn artwork_path(event_id: &str) -> std::path::PathBuf {
    let dir = std::env::var("DATA_DIR").unwrap_or_else(|_| "data".into());
    std::path::PathBuf::from(dir).join("artwork").join(event_id)
}

fn encode_cover(bytes: &[u8]) -> ApiResult<Vec<u8>> {
    let source = image::load_from_memory(bytes).map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "Use a JPEG, PNG, WEBP, or GIF under 1.5 MB."))?;
    if source.width() == 0 || source.height() == 0 || source.width() > 8_000 || source.height() > 8_000 {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Use a JPEG, PNG, WEBP, or GIF under 1.5 MB."));
    }
    let fitted = if source.width() > COVER_EDGE || source.height() > COVER_EDGE { source.thumbnail(COVER_EDGE, COVER_EDGE) } else { source };
    let rgba = fitted.to_rgba8();
    let encoded = webp::Encoder::from_rgba(rgba.as_raw(), rgba.width(), rgba.height()).encode(75.0);
    let output = encoded.to_vec();
    if output.len() < 12 || !output.starts_with(b"RIFF") {
        return Err(ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "The image could not be saved."));
    }
    Ok(output)
}

fn write_event_image(event_id: &str, bytes: &[u8]) -> ApiResult<()> {
    let path = artwork_path(event_id);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "The image could not be saved."))?;
    }
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, bytes).map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "The image could not be saved."))?;
    std::fs::rename(&tmp, &path).map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "The image could not be saved."))
}

fn release_event_image(event_id: &str, artwork: &str) {
    if !is_event_image(artwork) {
        let _ = std::fs::remove_file(artwork_path(event_id));
    }
}

fn clean_email(value: &str) -> ApiResult<String> {
    let email = value.trim().to_lowercase();
    let Some((name, host)) = email.split_once('@') else {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "The email is not valid."));
    };
    if name.is_empty() || host.len() < 3 || !host.contains('.') || email.contains(' ') || email.chars().count() > 120 {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "The email is not valid."));
    }
    Ok(email)
}

fn display_name(conn: &Connection, id: &str) -> ApiResult<Option<String>> {
    let name: Option<String> = conn.query_row("SELECT display_name FROM people WHERE id = ?1", params![id], |row| row.get(0)).optional().map_err(db_err)?;
    Ok(name.filter(|item| !item.is_empty()))
}

fn load_event(conn: &Connection, id: &str) -> ApiResult<EventRow> {
    conn.query_row("SELECT id, organizer_id, name, description, venue, start_at, end_at, door_time, artwork, sale_open, sale_close, status FROM events WHERE id = ?1", params![id], read_event_row).optional().map_err(db_err)?.ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "Event not found."))
}

fn published_event(conn: &Connection, id: &str) -> ApiResult<EventRow> {
    let event = load_event(conn, id)?;
    if event.status != "published" || !row_on(conn, "events", &event.id)? {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "Event not found."));
    }
    Ok(event)
}

fn read_event_row(row: &Row) -> db::Result<EventRow> {
    Ok(EventRow { id: row.get(0)?, organizer_id: row.get(1)?, name: row.get(2)?, description: row.get(3)?, venue: row.get(4)?, start: row.get(5)?, end: row.get(6)?, door_time: row.get(7)?, artwork: row.get(8)?, sale_open: row.get(9)?, sale_close: row.get(10)?, status: row.get(11)? })
}

fn load_class(conn: &Connection, id: &str) -> ApiResult<ClassRow> {
    conn.query_row("SELECT id, event_id, name, quantity, face_price, per_person_limit, resale_allowed, cap_percent, issued_count FROM classes WHERE id = ?1", params![id], read_class).optional().map_err(db_err)?.ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "Category not found."))
}

fn load_classes(conn: &Connection, event_id: &str) -> ApiResult<Vec<ClassRow>> {
    let stmt = conn.prepare("SELECT id, event_id, name, quantity, face_price, per_person_limit, resale_allowed, cap_percent, issued_count FROM classes WHERE event_id = ?1").map_err(db_err)?;
    let rows = stmt.query_map(params![event_id], read_class).map_err(db_err)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
}

fn read_class(row: &Row) -> db::Result<ClassRow> {
    Ok(ClassRow {
        id: row.get(0)?, event_id: row.get(1)?, name: row.get(2)?, quantity: row.get(3)?, face_price: row.get(4)?,
        per_person_limit: row.get(5)?, resale_allowed: row.get::<i64>(6)? == 1, cap_percent: row.get(7)?, issued_count: row.get(8)?,
    })
}

fn load_ticket(conn: &Connection, id: &str) -> ApiResult<TicketRow> {
    conn.query_row("SELECT id, ticket_number, class_id, event_id, seat, state, holder_id, held_for_id, mint_address, escrow_address, token_account, listing_price, hold_id, settled_hold, hold_origin, primary_done FROM tickets WHERE id = ?1", params![id], read_ticket).optional().map_err(db_err)?.ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "Ticket not found."))
}

fn lock_ticket(conn: &Connection, id: &str) -> ApiResult<TicketRow> {
    conn.query_row("SELECT id, ticket_number, class_id, event_id, seat, state, holder_id, held_for_id, mint_address, escrow_address, token_account, listing_price, hold_id, settled_hold, hold_origin, primary_done FROM tickets WHERE id = ?1 FOR UPDATE", params![id], read_ticket).optional().map_err(db_err)?.ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "Ticket not found."))
}

fn find_ticket_number(conn: &Connection, number: &str) -> ApiResult<Option<TicketRow>> {
    conn.query_row("SELECT id, ticket_number, class_id, event_id, seat, state, holder_id, held_for_id, mint_address, escrow_address, token_account, listing_price, hold_id, settled_hold, hold_origin, primary_done FROM tickets WHERE ticket_number = ?1", params![number], read_ticket).optional().map_err(db_err)
}

fn find_ticket_address(conn: &Connection, address: &str) -> ApiResult<Option<TicketRow>> {
    let found = conn.query_row(
        "SELECT id, ticket_number, class_id, event_id, seat, state, holder_id, held_for_id, mint_address, escrow_address, token_account, listing_price, hold_id, settled_hold, hold_origin, primary_done FROM tickets WHERE chain_address = ?1",
        params![address],
        read_ticket,
    ).optional().map_err(db_err)?;
    if found.is_some() {
        return Ok(found);
    }
    let missing: i64 = conn.query_row("SELECT COUNT(*) FROM tickets WHERE chain_address IS NULL OR chain_address = ''", params![], |row| row.get(0)).map_err(db_err)?;
    if missing == 0 {
        return Ok(None);
    }
    let stmt = conn.prepare("SELECT id, ticket_number, class_id, event_id, seat, state, holder_id, held_for_id, mint_address, escrow_address, token_account, listing_price, hold_id, settled_hold, hold_origin, primary_done FROM tickets WHERE chain_address IS NULL OR chain_address = ''").map_err(db_err)?;
    let rows = stmt.query_map(params![], read_ticket).map_err(db_err)?;
    for row in rows {
        let ticket = row.map_err(db_err)?;
        if ticket_address(&ticket) == address {
            return Ok(Some(ticket));
        }
    }
    Ok(None)
}

fn find_fallback(conn: &Connection, gate: &crate::gate::Gate, code: &str, slice: i64) -> ApiResult<Option<TicketRow>> {
    let stmt = conn.prepare("SELECT id, ticket_number, class_id, event_id, seat, state, holder_id, held_for_id, mint_address, escrow_address, token_account, listing_price, hold_id, settled_hold, hold_origin, primary_done FROM tickets WHERE state IN ('owned', 'redeemed') AND enabled = 1").map_err(db_err)?;
    let rows = stmt.query_map(params![], read_ticket).map_err(db_err)?;
    let mut found = None;
    for row in rows {
        let ticket = row.map_err(db_err)?;
        if gate.fallback(&ticket.id, slice) == code {
            if found.is_some() {
                return Ok(None);
            }
            found = Some(ticket);
        }
    }
    Ok(found)
}

fn listed_tickets(conn: &Connection, event_id: &str) -> ApiResult<Vec<TicketRow>> {
    let stmt = conn.prepare("SELECT id, ticket_number, class_id, event_id, seat, state, holder_id, held_for_id, mint_address, escrow_address, token_account, listing_price, hold_id, settled_hold, hold_origin, primary_done FROM tickets WHERE event_id = ?1 AND state = 'listed' AND enabled = 1").map_err(db_err)?;
    let rows = stmt.query_map(params![event_id], read_ticket).map_err(db_err)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
}

fn issued_tickets(conn: &Connection, class_id: &str, limit: i64) -> ApiResult<Vec<TicketRow>> {
    let stmt = conn.prepare("SELECT id, ticket_number, class_id, event_id, seat, state, holder_id, held_for_id, mint_address, escrow_address, token_account, listing_price, hold_id, settled_hold, hold_origin, primary_done FROM tickets WHERE class_id = ?1 AND state = 'issued' AND enabled = 1 ORDER BY seat LIMIT ?2 FOR UPDATE").map_err(db_err)?;
    let rows = stmt.query_map(params![class_id, limit], read_ticket).map_err(db_err)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
}

fn read_ticket(row: &Row) -> db::Result<TicketRow> {
    Ok(TicketRow {
        id: row.get(0)?, ticket_number: row.get(1)?, class_id: row.get(2)?, event_id: row.get(3)?, seat: row.get::<i64>(4)? as u32,
        state: row.get(5)?, holder_id: row.get(6)?, held_for_id: row.get(7)?, mint_address: row.get(8)?, escrow_address: row.get(9)?,
        token_account: row.get(10)?, listing_price: row.get(11)?, hold_id: row.get(12)?, settled_hold: row.get(13)?,
        hold_origin: row.get::<i64>(14)? as u8, primary_done: row.get::<i64>(15)? == 1,
    })
}

fn site_origin(value: &str) -> ApiResult<String> {
    let text = value.trim().trim_end_matches('/');
    let scheme = if let Some(rest) = text.strip_prefix("https://") {
        rest
    } else if let Some(rest) = text.strip_prefix("http://") {
        rest
    } else {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "The return address is not valid."));
    };
    if text.len() > 200 || text.contains(' ') || scheme.is_empty() || scheme.contains('/') || scheme.contains('?') || scheme.contains('#') {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "The return address is not valid."));
    }
    Ok(text.to_string())
}

fn apply_gateway_notice(conn: &Connection, chain: Option<&sorak::svm::Ledger>, raw: &[u8], midtrans: bool, timestamp: &str, signature: &str) -> ApiResult<()> {
    let site = ensure_site(conn)?;
    let notice = if midtrans {
        crate::payments::midtrans_notice(&site.payment, raw)?
    } else {
        crate::payments::paymenku_notice(&site.payment, raw, timestamp, signature)?
    };
    valid_id(&notice.hold_id)?;
    let hold = conn.query_row("SELECT id, person_id, class_id, amount, status, kind, expires_at, ticket_ids, mode, platform_fee FROM holds WHERE id = ?1", params![notice.hold_id], read_hold).optional().map_err(db_err)?;
    let Some(hold) = hold else {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "Checkout not found."));
    };
    if hold.status == "paid" || (hold.status != "open" && hold.status != "confirming") {
        return Ok(());
    }
    let paid = if midtrans {
        notice.paid && notice.amount == charge(&hold)
    } else if notice.paid {
        let reference = gateway_ref(conn, &hold.id)?;
        crate::payments::paymenku_settled(&site.payment, &hold.id, charge(&hold), &reference)?
    } else {
        false
    };
    if !paid {
        return Ok(());
    }
    let tx = conn.unchecked_transaction().map_err(db_err)?;
    record_payment(&tx, &hold, "paid")?;
    settle_hold(&tx, &hold, chain)?;
    tx.commit().map_err(db_err)?;
    Ok(())
}

fn own_hold(conn: &Connection, person_id: &str, hold_id: &str) -> ApiResult<HoldRow> {
    let hold = conn.query_row("SELECT id, person_id, class_id, amount, status, kind, expires_at, ticket_ids, mode, platform_fee FROM holds WHERE id = ?1", params![hold_id], read_hold).optional().map_err(db_err)?;
    match hold {
        Some(hold) if hold.person_id == person_id => Ok(hold),
        _ => Err(ApiError::new(StatusCode::NOT_FOUND, "Checkout not found.")),
    }
}

fn read_hold(row: &Row) -> db::Result<HoldRow> {
    let raw: String = row.get(7)?;
    let ticket_ids = serde_json::from_str(&raw).unwrap_or_default();
    Ok(HoldRow { id: row.get(0)?, person_id: row.get(1)?, class_id: row.get(2)?, amount: row.get(3)?, status: row.get(4)?, kind: row.get(5)?, expires_at: row.get(6)?, ticket_ids, mode: row.get(8)?, platform_fee: row.get(9)? })
}

fn hold_status(conn: &Connection, id: &str) -> ApiResult<Option<String>> {
    conn.query_row("SELECT status FROM holds WHERE id = ?1", params![id], |row| row.get(0)).optional().map_err(db_err)
}

fn parse_key(value: &str) -> ApiResult<Pubkey> {
    Pubkey::from_str(value).map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "The ticket address is not valid."))
}

fn valid_id(id: &str) -> ApiResult<()> {
    if (1..=80).contains(&id.len()) && id.chars().all(|item| item.is_ascii_alphanumeric() || item == '-') {
        Ok(())
    } else {
        Err(ApiError::new(StatusCode::BAD_REQUEST, "The id is not valid."))
    }
}

fn clean_phone(value: &str) -> ApiResult<String> {
    let digits: String = value.chars().filter(|item| item.is_ascii_digit()).collect();
    if (10..=15).contains(&digits.len()) { Ok(digits) } else { Err(ApiError::new(StatusCode::BAD_REQUEST, "The phone number is not valid.")) }
}

fn clean_password(value: &str) -> ApiResult<String> {
    let text = value.trim();
    if text.chars().any(|item| item.is_control()) || !(8..=80).contains(&text.chars().count()) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Password must be 8–80 characters."));
    }
    Ok(text.to_string())
}

fn clip(value: Option<&Value>) -> String {
    value.and_then(Value::as_str).unwrap_or("").chars().filter(|item| !item.is_control()).collect::<String>().trim().to_string()
}

fn require_text(value: Option<&Value>, message: &str, max: usize) -> ApiResult<String> {
    let text = clip(value);
    if text.is_empty() { return Err(ApiError::new(StatusCode::BAD_REQUEST, message)); }
    if text.chars().count() > max { return Err(ApiError::new(StatusCode::BAD_REQUEST, "Text is too long.")); }
    Ok(text)
}

fn optional_text(value: Option<&Value>, max: usize) -> ApiResult<String> {
    let text = clip(value);
    if text.chars().count() > max { return Err(ApiError::new(StatusCode::BAD_REQUEST, "Text is too long.")); }
    Ok(text)
}

fn require_name(value: Option<&Value>) -> ApiResult<String> {
    let text = clip(value);
    let len = text.chars().count();
    if (2..=80).contains(&len) { Ok(text) } else { Err(ApiError::new(StatusCode::BAD_REQUEST, "The name must be 2–80 characters.")) }
}

fn require_i64(value: Option<&Value>, message: &str, min: i64, max: i64) -> ApiResult<i64> {
    let number = value.and_then(Value::as_i64).or_else(|| value.and_then(Value::as_u64).and_then(|item| i64::try_from(item).ok()));
    match number {
        Some(number) if (min..=max).contains(&number) => Ok(number),
        _ => Err(ApiError::new(StatusCode::BAD_REQUEST, message)),
    }
}

fn require_date(value: Option<&Value>, message: &str) -> ApiResult<String> {
    let text = clip(value);
    let time = DateTime::parse_from_rfc3339(&text).map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, message))?;
    let year = time.year();
    if !(2024..=2035).contains(&year) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, message));
    }
    Ok(time.to_rfc3339_opts(SecondsFormat::Millis, true))
}

fn parse_time(value: &str) -> ApiResult<i64> {
    DateTime::parse_from_rfc3339(value).map(|time| time.timestamp_millis()).map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "The date is not valid."))
}

const DOOR_CODE_MAX: usize = 600;

fn now_ms() -> i64 { Utc::now().timestamp_millis() }
fn now_stamp() -> String { Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true) }

fn idr(amount: i64) -> String {
    let digits = amount.abs().to_string();
    let mut out = String::new();
    for (index, char) in digits.chars().rev().enumerate() {
        if index > 0 && index % 3 == 0 { out.push('.'); }
        out.push(char);
    }
    format!("Rp{}", out.chars().rev().collect::<String>())
}

fn mint_job(event_id: &str, class: &ClassRow, seats: u32) -> sorak::svm::MintJob {
    sorak::svm::MintJob {
        event_id: chain::id_seed("event", event_id),
        class_id: chain::id_seed("class", &class.id),
        face_price: class.face_price as u64,
        quantity: class.quantity as u32,
        resale_allowed: class.resale_allowed,
        cap_percent: if class.resale_allowed { class.cap_percent.unwrap_or(0) as u16 } else { 0 },
        seats: (0..seats).collect(),
    }
}

fn db_err(error: db::Error) -> ApiError {
    let text = error.to_string();
    eprintln!("database: {text}");
    let lost = text.contains("Broken pipe") || text.contains("gone away") || text.contains("Connection refused") || text.contains("os error");
    ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, if lost { "The database connection was lost. Try again." } else { "The save failed. Try again." })
}

#[cfg(test)]
mod tests {
    use super::*;
    use solana_sdk::signature::Signer;

    struct Inbox(std::sync::Mutex<std::collections::HashMap<String, String>>);

    impl OtpSender for Inbox {
        fn send(&self, phone: &str, code: &str) -> Result<(), String> {
            self.0.lock().expect("inbox").insert(phone.to_string(), code.to_string());
            Ok(())
        }

        fn send_email(&self, email: &str, code: &str) -> Result<(), String> {
            self.0.lock().expect("inbox").insert(email.to_string(), code.to_string());
            Ok(())
        }
    }

    struct DbGuard(String);

    impl Drop for DbGuard {
        fn drop(&mut self) {
            let url = db::database_url("sorak");
            let _ = db::drop_database(&url, &self.0);
        }
    }

    fn store_named(name: &str, inbox: Arc<Inbox>) -> Store {
        let url = db::database_url(name);
        let conn = db::open(&url).expect("database");
        Store::new(url, conn, Vec::new(), Vec::new(), inbox)
    }

    fn store_at() -> (Store, Arc<Inbox>, DbGuard) {
        let name = format!("tmp_{}", Uuid::new_v4().simple());
        let url = db::database_url(&name);
        let inbox = Arc::new(Inbox(std::sync::Mutex::new(std::collections::HashMap::new())));
        let store = Store::new(
            url.clone(),
            db::open(&url).expect("database"),
            vec!["081222222222".into()],
            vec!["081333333333".into()],
            inbox.clone(),
        );
        (store, inbox, DbGuard(name))
    }

    fn enable_otp(store: &Store) {
        store.with(|conn| {
            ensure_site(conn)?;
            conn.execute("UPDATE settings SET otp_enabled = 1 WHERE id = 'site'", params![]).map_err(db_err)?;
            Ok(())
        }).expect("otp on");
    }

    fn admin_session(store: &Store) -> String {
        store.with(|conn| {
            ensure_site(conn)?;
            let id = Uuid::new_v4().to_string();
            conn.execute(
                "INSERT INTO people (id, phone, display_name, identity_verified, step_up, roles, email, email_verified, phone_verified) VALUES (?1, ?2, ?3, 0, 0, 'admin', ?4, 1, 1)",
                params![id, "081200000077", "Pay Admin", "pay-admin@example.com"],
            ).map_err(db_err)?;
            issue_session(conn, &id)
        }).expect("admin session")
    }

    fn set_payment_production(store: &Store, production: bool) {
        store.with(|conn| {
            let mut payment = crate::payments::default_payment();
            payment["midtrans"]["isProduction"] = json!(production);
            conn.execute("UPDATE settings SET payment_json = ?1 WHERE id = 'site'", params![payment.to_string()]).map_err(db_err)?;
            Ok(())
        }).expect("payment mode")
    }

    fn login(store: &Store, phone: &str) -> String {
        store.with(|conn| {
            let person = if let Some(person) = load_person_phone(conn, phone)? {
                person
            } else {
                ensure_person(conn, phone, &store.organizers, &store.doors)?
            };
            issue_session(conn, &person.id)
        }).expect("session")
    }

    #[test]
    fn otp_code_works_once() {
        let (store, inbox, _guard) = store_at();
        enable_otp(&store);
        store.register(&json!({ "displayName": "Admin", "email": "admin-otp@example.com", "phone": "081200000099", "password": "password", "role": "buyer" })).unwrap();
        let admin_code = inbox.0.lock().unwrap().get("admin-otp@example.com").unwrap().clone();
        match store.verify_email("admin-otp@example.com", &admin_code).unwrap() {
            AuthFinish::Session(body, _) => {
                assert_eq!(body["needPhone"], false);
                assert!(body["person"]["roles"].as_array().unwrap().iter().any(|role| role == "admin"));
            }
            AuthFinish::NeedPhone(_, _) | AuthFinish::Sent(_) => panic!("an admin skips the phone code"),
        }
        store.register(&json!({ "displayName": "Ayu", "email": "ayu@example.com", "phone": "081234567890", "password": "password", "role": "buyer" })).unwrap();
        let email_code = inbox.0.lock().unwrap().get("ayu@example.com").unwrap().clone();
        let wrong = if email_code == "000000" { "000001" } else { "000000" };
        assert!(store.verify_email("ayu@example.com", wrong).is_err());
        let pending = match store.verify_email("ayu@example.com", &email_code).unwrap() {
            AuthFinish::NeedPhone(_, token) => token,
            AuthFinish::Session(_, _) | AuthFinish::Sent(_) => panic!("phone still needs a code"),
        };
        assert!(store.verify_email("ayu@example.com", &email_code).is_err());
        store.request_phone_code(&pending, "081234567890").unwrap();
        let phone_code = inbox.0.lock().unwrap().get("081234567890").unwrap().clone();
        match store.verify_phone(&pending, "081234567890", &phone_code).unwrap() {
            AuthFinish::Session(body, _) => assert_eq!(body["person"]["emailVerified"], true),
            AuthFinish::NeedPhone(_, _) | AuthFinish::Sent(_) => panic!("phone should be verified"),
        }
    }

    #[test]
    fn google_signup_only_asks_for_a_phone_code() {
        let (store, inbox, _guard) = store_at();
        enable_otp(&store);
        let _admin = register_as(&store, inbox.as_ref(), "Admin", "otp-admin@example.com", "081200000098", "buyer");
        match store.finish_google("admin-sub", "otp-admin@example.com", "Admin", "buyer").unwrap() {
            AuthFinish::Session(body, _) => assert_eq!(body["needPhone"], false),
            AuthFinish::NeedPhone(_, _) | AuthFinish::Sent(_) => panic!("an admin skips the phone code"),
        }
        let pending = match store.finish_google("google-sub", "gita@example.com", "Gita", "buyer").unwrap() {
            AuthFinish::NeedPhone(_, token) => token,
            AuthFinish::Session(_, _) | AuthFinish::Sent(_) => panic!("Google still needs a phone number"),
        };
        store.request_phone_code(&pending, "081200000001").unwrap();
        let code = inbox.0.lock().unwrap().get("081200000001").unwrap().clone();
        match store.verify_phone(&pending, "081200000001", &code).unwrap() {
            AuthFinish::Session(body, _) => {
                assert_eq!(body["person"]["emailVerified"], true);
                assert_eq!(body["person"]["phoneVerified"], true);
            }
            AuthFinish::NeedPhone(_, _) | AuthFinish::Sent(_) => panic!("the phone number must be finished"),
        }
    }

    #[test]
    fn sale_resale_and_door_follow_the_ticket_rules() {
        let (store, _inbox, _guard) = store_at();
        let organizer = login(&store, "081222222222");
        let buyer = login(&store, "081111111111");
        let second = login(&store, "081444444444");
        let door = login(&store, "081333333333");

        let created = store.create_event(&organizer, &json!({
            "name": "Konser Utara",
            "description": "Tonight",
            "venue": "Field",
            "start": "2026-12-02T10:00:00.000Z",
            "end": "2026-12-31T18:00:00.000Z",
            "doorTime": "2026-12-01T00:00:00.000Z",
            "artwork": "",
            "saleOpen": "2026-11-01T00:00:00.000Z",
            "saleClose": "2026-12-20T00:00:00.000Z",
            "classes": [{
                "name": "General",
                "quantity": 2,
                "facePrice": 500_000,
                "perPersonLimit": 1,
                "resaleAllowed": true,
                "capPercent": 110
            }]
        })).expect("draft");
        let event_id = created["id"].as_str().unwrap().to_string();
        let class_id = created["classes"][0]["id"].as_str().unwrap().to_string();
        assert_eq!(created["status"], "draft");
        assert!(store.screen(&organizer, &json!({ "classId": class_id, "quantity": 1 })).is_err());

        store.publish(&organizer, &event_id).expect("publish");
        let again = store.publish(&organizer, &event_id).expect("second publish");
        assert_eq!(again["classes"][0]["issuedCount"], 2);
        assert_eq!(store.events().unwrap()["events"][0]["name"], "Konser Utara");

        assert_eq!(store.screen(&buyer, &json!({ "classId": class_id, "quantity": 1 })).unwrap()["outcome"], "allow");
        let hold = store.create_hold(&buyer, &json!({ "classId": class_id, "quantity": 1 })).unwrap();
        let hold_id = hold["hold"]["id"].as_str().unwrap().to_string();
        assert_eq!(store.pay(&buyer, &hold_id, &json!({ "result": "success" })).unwrap()["hold"]["status"], "paid");

        let owned = &store.wallet(&buyer).unwrap()["upcoming"][0];
        assert_eq!(owned["state"], "owned");
        let ticket_id = owned["id"].as_str().unwrap().to_string();
        assert!(owned["mintAddress"].as_str().unwrap().len() > 30);
        assert!(store.list_ticket(&buyer, &ticket_id, &json!({ "price": 550_001 })).is_err());
        assert_eq!(store.list_ticket(&buyer, &ticket_id, &json!({ "price": 550_000 })).unwrap()["state"], "listed");

        let listing = &store.event(&event_id, Some(&second)).unwrap()["listings"][0];
        assert_eq!(listing["price"], 550_000);
        let listed_id = listing["ticketId"].as_str().unwrap();
        assert_eq!(store.screen(&second, &json!({ "ticketId": listed_id })).unwrap()["outcome"], "allow");
        let resale = store.create_hold(&second, &json!({ "ticketId": listed_id })).unwrap();
        let resale_id = resale["hold"]["id"].as_str().unwrap().to_string();
        store.pay(&second, &resale_id, &json!({ "result": "success" })).unwrap();
        let owed = store.payouts(&buyer).unwrap();
        assert_eq!(owed["mode"], "sandbox");
        assert_eq!(owed["owed"], 550_000);
        assert_eq!(owed["sent"], 0);
        assert!(owed["account"].is_null());
        assert_eq!(owed["rows"].as_array().unwrap().len(), 1);
        assert_eq!(owed["rows"][0]["status"], "owed");
        assert_eq!(owed["rows"][0]["amount"], 550_000);
        let sold = store.wallet(&buyer).unwrap();
        assert!(sold["upcoming"].as_array().unwrap().is_empty());
        assert_eq!(sold["past"][0]["state"], "sold");
        assert_eq!(sold["past"][0]["payoutStatus"], "owed");
        assert_eq!(sold["past"][0]["payoutAmount"], 550_000);
        assert!(sold["past"][0]["codePayload"].is_null());
        assert_eq!(store.ticket(&buyer, &ticket_id).unwrap()["state"], "sold");
        assert!(store.door_code(&buyer, &ticket_id).is_err());
        let payout_id = owed["rows"][0]["id"].as_str().unwrap().to_string();
        assert!(store.save_payout_account(&buyer, &json!({ "bank": "B", "accountName": "Sari", "accountNumber": "12345" })).is_err());
        let saved = store.save_payout_account(&buyer, &json!({ "bank": "BCA", "accountName": "Sari", "accountNumber": "1234 567890" })).unwrap();
        assert_eq!(saved["account"]["accountNumber"], "1234567890");
        assert_eq!(store.send_payout(&buyer, &payout_id, &json!({ "reference": "TRF-1" })).unwrap_err().status, StatusCode::FORBIDDEN);
        let admin = admin_session(&store);
        assert_eq!(store.send_payout(&admin, &payout_id, &json!({})).unwrap_err().message, "Enter the transfer reference.");
        set_payment_production(&store, true);
        let hidden = store.payouts(&buyer).unwrap();
        assert_eq!(hidden["mode"], "production");
        assert_eq!(hidden["rows"].as_array().unwrap().len(), 0);
        assert_eq!(hidden["owed"], 0);
        assert_eq!(store.admin_payouts(&admin, "", "", "1", "10").unwrap()["total"], 0);
        assert_eq!(store.send_payout(&admin, &payout_id, &json!({ "reference": "TRF-1" })).unwrap_err().message, "This payout is in another payment mode.");
        set_payment_production(&store, false);
        let listed = store.admin_payouts(&admin, "konser", "owed", "1", "10").unwrap();
        assert_eq!(listed["mode"], "sandbox");
        assert_eq!(listed["owed"], 550_000);
        assert_eq!(listed["payouts"][0]["accountNumber"], "1234567890");
        store.send_payout(&admin, &payout_id, &json!({ "reference": "TRF-1" })).unwrap();
        assert_eq!(store.send_payout(&admin, &payout_id, &json!({ "reference": "TRF-2" })).unwrap_err().message, "This payout is already sent.");
        let done = store.payouts(&buyer).unwrap();
        assert_eq!(done["owed"], 0);
        assert_eq!(done["sent"], 550_000);
        assert_eq!(done["rows"][0]["status"], "sent");
        assert_eq!(done["rows"][0]["reference"], "TRF-1");
        store.pay(&second, &resale_id, &json!({ "result": "success" })).unwrap();
        assert_eq!(store.payouts(&buyer).unwrap()["rows"].as_array().unwrap().len(), 1);
        let after = store.wallet(&buyer).unwrap();
        assert!(after["upcoming"].as_array().unwrap().is_empty());
        assert_eq!(after["past"][0]["payoutStatus"], "sent");
        assert_eq!(store.wallet(&second).unwrap()["upcoming"][0]["state"], "owned");

        let code = store.door_code(&second, &ticket_id).unwrap();
        let payload = code["payload"].as_str().unwrap().to_string();
        let fallback = code["fallback"].as_str().unwrap().to_string();
        assert!(payload.starts_with("SRK2."));
        assert!(payload.len() > 80 && payload.len() <= 600);
        assert_eq!(fallback.len(), 6);
        assert!(code["signer"].as_str().unwrap().len() > 30);
        let number = store.ticket(&second, &ticket_id).unwrap()["ticketNumber"].as_str().unwrap().to_string();
        let forged = format!("SRK.{number}.{}", now_ms() / 30_000);
        assert_eq!(store.scan(&door, &event_id, &json!({ "code": forged })).unwrap()["result"], "not_valid");
        let wrong = if fallback == "000000" { "000001" } else { "000000" };
        assert_eq!(store.scan(&door, &event_id, &json!({ "code": wrong })).unwrap()["result"], "not_valid");
        assert_eq!(store.scan(&door, &event_id, &json!({ "code": fallback })).unwrap()["result"], "admit");
        assert_eq!(store.scan(&door, &event_id, &json!({ "code": payload })).unwrap()["result"], "already_used");
        assert!(store.scan(&buyer, &event_id, &json!({ "code": payload })).is_err());
    }

    #[test]
    fn seeded_demo_matches_the_route_map() {
        let (store, _inbox, _guard) = store_at();
        store.seed_if_empty().unwrap();
        let cards = store.events().unwrap();
        let names: Vec<_> = cards["events"].as_array().unwrap().iter().map(|item| item["name"].as_str().unwrap()).collect();
        assert!(names.contains(&"Konser Utara"));
        assert!(names.contains(&"Seminar Pagi"));
        assert_eq!(store.event("seminar-pagi", None).unwrap()["classes"][0]["phase"], "upcoming");
        assert!(store.event("festival-selatan", None).unwrap()["listings"].as_array().unwrap().len() == 1);
        let organizer = login(&store, "081222222222");
        let overview = store.overview(&organizer, "konser-utara").unwrap();
        assert_eq!(overview["risk"]["suspiciousAttempts"], 4);
        assert_eq!(overview["risk"]["groups"], 2);
        assert!(!overview.to_string().contains("081"));

        let sari = login(&store, "081111111111");
        let dewi = login(&store, "081444444444");
        let wira = login(&store, "081666666699");
        let tamu = login(&store, "081555555555");
        let door = login(&store, "081333333333");
        assert_eq!(store.screen(&tamu, &json!({ "classId": "cls-konser-reguler", "quantity": 1 })).unwrap()["outcome"], "allow");
        assert_eq!(store.screen(&wira, &json!({ "classId": "cls-konser-vip", "quantity": 1 })).unwrap()["outcome"], "step-up");
        assert_eq!(store.screen(&dewi, &json!({ "classId": "cls-konser-reguler", "quantity": 1 })).unwrap()["allowedQuantity"], 0);
        assert_eq!(store.screen(&sari, &json!({ "classId": "cls-konser-reguler", "quantity": 4 })).unwrap()["allowedQuantity"], 1);
        let wallet = store.wallet(&sari).unwrap();
        let numbers: Vec<_> = wallet["upcoming"].as_array().unwrap().iter().chain(wallet["past"].as_array().unwrap()).map(|item| item["ticketNumber"].as_str().unwrap().to_string()).collect();
        assert!(numbers.iter().any(|item| item == "SRK-1007"));
        assert!(numbers.iter().any(|item| item == "SRK-5001"));
        assert!(numbers.iter().any(|item| item == "SRK-6001"));
        let code = store.door_code(&sari, "SRK-5001").unwrap();
        assert_eq!(store.scan(&door, "turnamen-kampus", &json!({ "code": code["payload"].as_str().unwrap() })).unwrap()["result"], "admit");
        assert_eq!(store.retry(&sari, "hold-confirm-sari").unwrap()["hold"]["status"], "paid");
        assert!(store.reset().unwrap()["reset"].as_bool().unwrap());
        assert_eq!(store.wallet(&sari).unwrap_err().status.as_u16(), 401);
    }

    #[test]
    fn publish_mints_a_frozen_nft() {
        let (mut store, _inbox, _guard) = store_at();
        let ledger = std::sync::Arc::new(sorak::svm::Ledger::start().expect("ledger"));
        store.set_ledger(ledger.clone());
        let organizer = login(&store, "081222222222");
        let created = store.create_event(&organizer, &json!({
            "name": "Print",
            "description": "One ticket",
            "venue": "Studio",
            "start": "2026-12-20T10:00:00.000Z",
            "end": "2026-12-20T12:00:00.000Z",
            "doorTime": "2026-12-20T09:00:00.000Z",
            "artwork": "",
            "saleOpen": "2026-12-01T00:00:00.000Z",
            "saleClose": "2026-12-19T00:00:00.000Z",
            "classes": [{
                "name": "General",
                "quantity": 1,
                "facePrice": 500000,
                "perPersonLimit": 1,
                "resaleAllowed": true,
                "capPercent": 110
            }]
        })).expect("draft");
        let event_id = created["id"].as_str().unwrap();
        let class_id = created["classes"][0]["id"].as_str().unwrap();
        store.publish(&organizer, event_id).expect("publish");
        let class_key = sorak::state::class_pda(&crate::chain::id_seed("event", event_id), &crate::chain::id_seed("class", class_id)).0;
        let mint = sorak::state::mint_pda(&class_key, 0).0;
        let nft = ledger.inspect(mint).expect("mint account");
        assert_eq!(nft.supply, 1);
        assert_eq!(nft.decimals, 0);
        assert!(nft.mint_authority_revoked);
        assert_eq!(nft.amount, 1);
        assert!(nft.frozen);

        let buyer = login(&store, "081111111111");
        let hold = store.create_hold(&buyer, &json!({ "classId": class_id, "quantity": 1 })).unwrap();
        assert_eq!(hold["hold"]["amount"], 500_000);
        assert_eq!(hold["hold"]["platformFee"], 12_500);
        assert_eq!(hold["hold"]["total"], 512_500);
        let hold_id = hold["hold"]["id"].as_str().unwrap();
        assert_eq!(pay_hold(&store, &buyer, hold_id)["hold"]["status"], "paid");
        assert_eq!(ledger.inspect(mint).unwrap().amount, 0);
        let seller_token = token_account_of(&store);
        let seller_holding = ledger.holding(seller_token.parse().unwrap()).unwrap();
        assert_eq!(seller_holding.amount, 1);
        assert!(seller_holding.frozen);

        let ticket_id = store.wallet(&buyer).unwrap()["upcoming"][0]["id"].as_str().unwrap().to_string();
        assert_eq!(store.list_ticket(&buyer, &ticket_id, &json!({ "price": 550_000 })).unwrap()["state"], "listed");
        assert_eq!(ledger.holding(seller_token.parse().unwrap()).unwrap().amount, 1);

        let next = login(&store, "081888888888");
        let resale = store.create_hold(&next, &json!({ "ticketId": ticket_id })).unwrap();
        assert_eq!(resale["hold"]["amount"], 550_000);
        assert_eq!(resale["hold"]["platformFee"], 13_750);
        assert_eq!(resale["hold"]["total"], 563_750);
        let resale_id = resale["hold"]["id"].as_str().unwrap();
        pay_hold(&store, &next, resale_id);
        let profit = store.admin_dashboard(&admin_session(&store)).unwrap();
        assert_eq!(profit["profit"]["feeBps"], 250);
        assert_eq!(profit["profit"]["sandbox"], 12_500 + 13_750);
        assert_eq!(profit["profit"]["production"], 0);
        assert_eq!(ledger.holding(seller_token.parse().unwrap()).unwrap().amount, 0);
        let buyer_token = token_account_of(&store);
        let buyer_holding = ledger.holding(buyer_token.parse().unwrap()).unwrap();
        assert_eq!(buyer_holding.amount, 1);
        assert!(buyer_holding.frozen);
        assert_ne!(seller_token, buyer_token);
    }

    fn pay_hold(store: &Store, session: &str, hold_id: &str) -> Value {
        store.pay(session, hold_id, &json!({ "result": "success" })).expect("pay")
    }

    fn token_account_of(store: &Store) -> String {
        store.with(|conn| {
            let value: String = conn.query_row("SELECT token_account FROM tickets", params![], |row| row.get(0)).map_err(db_err)?;
            Ok(value)
        }).expect("token account")
    }

    fn session_of(finish: AuthFinish) -> String {
        match finish {
            AuthFinish::Session(_, token) => token,
            AuthFinish::NeedPhone(_, _) | AuthFinish::Sent(_) => panic!("expected a session"),
        }
    }

    fn register_as(store: &Store, inbox: &Inbox, name: &str, email: &str, phone: &str, role: &str) -> String {
        match store.register(&json!({
            "displayName": name, "email": email, "phone": phone, "password": "password", "role": role
        })).expect("register") {
            AuthFinish::Sent(_) => {}
            AuthFinish::Session(_, _) | AuthFinish::NeedPhone(_, _) => panic!("manual registration sends an email code"),
        }
        let code = inbox.0.lock().unwrap().get(email).cloned().expect("email code");
        session_of(store.verify_email(email, &code).expect("verify email"))
    }

    fn event_body(name: &str, quantity: i64, limit: i64, door: &str, end: &str, sale_close: &str, resale: bool, cap: Option<i64>) -> Value {
        let mut class = json!({
            "name": "General", "quantity": quantity, "facePrice": 500_000, "perPersonLimit": limit, "resaleAllowed": resale
        });
        if let Some(cap) = cap {
            class["capPercent"] = json!(cap);
        }
        json!({
            "name": name, "description": "Tonight", "venue": "Field",
            "start": "2027-01-02T10:00:00.000Z", "end": end, "doorTime": door, "artwork": "",
            "saleOpen": "2026-11-01T00:00:00.000Z", "saleClose": sale_close, "classes": [class]
        })
    }

    fn payment_rows(store: &Store, hold_id: &str) -> i64 {
        store.with(|conn| {
            let count: i64 = conn.query_row("SELECT COUNT(*) FROM payments WHERE hold_id = ?1", params![hold_id], |row| row.get(0)).map_err(db_err)?;
            Ok(count)
        }).expect("payments")
    }

    fn transaction_count(store: &Store, hold_id: &str, status: &str) -> i64 {
        store.with(|conn| {
            let count: i64 = conn.query_row("SELECT COUNT(*) FROM transaction_history WHERE hold_id = ?1 AND status = ?2", params![hold_id, status], |row| row.get(0)).map_err(db_err)?;
            Ok(count)
        }).expect("transaction history")
    }

    #[test]
    fn list_bounds_escape_wildcards_and_reject_a_huge_page() {
        assert_eq!(like_contains("%"), "%\\%%");
        assert_eq!(like_contains("a_b"), "%a\\_b%");
        assert_eq!(page_window(1, 10).unwrap(), (10, 0));
        assert_eq!(page_window(100_001, 10).unwrap().1, 1_000_000);
        assert_eq!(page_window(100_002, 10).unwrap_err().message, "Page is too large.");
        assert_eq!(list_page("q", "0", "10").unwrap_err().message, "Page must be at least 1.");
        assert_eq!(list_page("q", "1", "25").unwrap_err().message, "Page size must be 10, 50, or 100.");
        assert!(catalog_status("draft").is_ok());
        assert_eq!(catalog_status("hidden").unwrap_err().message, "Unknown status.");
        assert_eq!(ticket_state_filter("owned").unwrap(), "owned");
        assert_eq!(ticket_state_filter("lost").unwrap_err().message, "Unknown state.");
    }

    #[test]
    fn register_and_login_follow_the_password_rules() {
        let (store, inbox, _guard) = store_at();
        assert!(store.register(&json!({
            "displayName": "Ayu", "email": "ayu@example.com", "phone": "081200000010", "password": "short", "role": "buyer"
        })).is_err());
        match store.register(&json!({
            "displayName": "Ayu", "email": "ayu@example.com", "phone": "081200000010", "password": "password", "role": "admin"
        })) {
            Err(error) => assert_eq!(error.message, "Choose buyer or organizer."),
            Ok(_) => panic!("admin is not a signup role"),
        }
        match store.register(&json!({
            "displayName": "Ayu", "email": "ayu@example.com", "phone": "081200000010", "password": "password", "role": "buyer"
        })).unwrap() {
            AuthFinish::Sent(_) => {}
            AuthFinish::Session(_, _) | AuthFinish::NeedPhone(_, _) => panic!("manual registration sends an email code"),
        }
        match store.login("ayu@example.com", "password") {
            Err(error) => {
                assert_eq!(error.message, "Verify the email first.");
                assert_eq!(error.code, Some("verify-email"));
            }
            Ok(_) => panic!("an unverified email signed in"),
        }
        let code = inbox.0.lock().unwrap().get("ayu@example.com").cloned().expect("email code");
        let (body, session) = match store.verify_email("ayu@example.com", &code).unwrap() {
            AuthFinish::Session(body, token) => (body, token),
            AuthFinish::NeedPhone(_, _) | AuthFinish::Sent(_) => panic!("email verification opens a session when phone codes are off"),
        };
        assert!(!body.to_string().contains("password"));
        assert_eq!(body["person"]["emailVerified"], true);
        assert!(body["person"]["roles"].as_array().unwrap().iter().any(|role| role == "admin"));
        match store.login("ayu@example.com", "wrong-password") {
            Err(error) => {
                assert_eq!(error.status, StatusCode::UNAUTHORIZED);
                assert_eq!(error.message, "Email or password is wrong.");
            }
            Ok(_) => panic!("the wrong password must be refused"),
        }
        assert!(store.login("ayu@example.com", "password").is_ok());
        assert!(store.active_session(&session).unwrap());
        store.logout(&session).unwrap();
        assert!(!store.active_session(&session).unwrap());
        let public = store.public_settings().unwrap();
        assert!(public.get("title").is_some());
        assert!(public.get("clientSecret").is_none());
        assert!(public.get("authToken").is_none());
        assert!(store.wallet(&session).is_err());
    }

    #[test]
    fn admin_activates_a_manual_registration() {
        let (store, inbox, _guard) = store_at();
        let admin = register_as(&store, inbox.as_ref(), "Admin", "active-admin@example.com", "081200000081", "buyer");
        match store.register(&json!({
            "displayName": "Wait", "email": "waiting@example.com", "phone": "081200000082", "password": "password", "role": "buyer"
        })).unwrap() {
            AuthFinish::Sent(_) => {}
            AuthFinish::Session(_, _) | AuthFinish::NeedPhone(_, _) => panic!("manual registration sends an email code"),
        }
        match store.login("waiting@example.com", "password") {
            Err(error) => assert_eq!(error.message, "Verify the email first."),
            Ok(_) => panic!("an unverified email signed in"),
        }
        let listed = store.admin_users(&admin, "waiting@example.com", "", "1", "10").unwrap();
        assert_eq!(listed["users"][0]["emailVerified"], false);
        let id = listed["users"][0]["id"].as_str().unwrap();
        let turned = store.set_user_active(&admin, id, true).unwrap();
        assert_eq!(turned["person"]["emailVerified"], true);
        assert!(store.login("waiting@example.com", "password").is_ok());
        store.set_user_active(&admin, id, false).unwrap();
        match store.login("waiting@example.com", "password") {
            Err(error) => assert_eq!(error.message, "Verify the email first."),
            Ok(_) => panic!("a deactivated account signed in"),
        }
        assert_eq!(store.set_user_active(&admin, &admin_person(&store, &admin), false).unwrap_err().message, "You cannot deactivate your own account.");
    }

    fn admin_person(store: &Store, session: &str) -> String {
        store.me(Some(session), None).unwrap()["person"]["id"].as_str().unwrap().to_string()
    }

    #[test]
    fn permissions_follow_the_surface() {
        let (store, inbox, _guard) = store_at();
        let _admin = register_as(&store, inbox.as_ref(), "Admin", "admin-test@example.com", "081200000011", "buyer");
        let organizer = register_as(&store, inbox.as_ref(), "Organizer", "org@example.com", "081200000012", "organizer");
        let buyer = register_as(&store, inbox.as_ref(), "Buyer", "buyer@example.com", "081200000013", "buyer");
        let door = login(&store, "081333333333");
        assert_eq!(store.wallet("").unwrap_err().status, StatusCode::UNAUTHORIZED);
        assert_eq!(store.publish(&buyer, "missing-event").unwrap_err().status, StatusCode::FORBIDDEN);
        assert_eq!(store.publish(&door, "missing-event").unwrap_err().status, StatusCode::FORBIDDEN);
        assert_eq!(store.scan(&organizer, "missing-event", &json!({ "code": "SRK.NO.1" })).unwrap_err().status, StatusCode::FORBIDDEN);
        let me = store.me(Some(&buyer), None).unwrap();
        let permissions = me["permissions"].as_array().unwrap();
        assert!(permissions.iter().any(|item| item["key"] == "tickets.buy" && item["surface"] == "client"));
        assert!(!permissions.iter().any(|item| item["surface"] == "admin"));
    }

    #[test]
    fn publish_keeps_the_cap_and_the_owner() {
        let (store, inbox, _guard) = store_at();
        let owner = register_as(&store, inbox.as_ref(), "Owner", "owner@example.com", "081200000021", "organizer");
        let other = register_as(&store, inbox.as_ref(), "Other", "other@example.com", "081200000022", "organizer");
        assert!(store.events().unwrap()["events"].as_array().unwrap().is_empty());
        assert_eq!(
            store.create_event(&owner, &event_body("Bad", 1, 1, "2027-01-02T09:00:00.000Z", "2027-01-02T18:00:00.000Z", "2026-10-01T00:00:00.000Z", true, Some(110))).unwrap_err().message,
            "The sale must close after it opens."
        );
        assert!(store.create_event(&owner, &event_body("No cap", 1, 1, "2027-01-02T09:00:00.000Z", "2027-01-02T18:00:00.000Z", "2027-01-01T00:00:00.000Z", true, None)).is_err());
        assert_eq!(
            store.create_event(&owner, &event_body("Late door", 1, 1, "2027-01-03T09:00:00.000Z", "2027-01-02T18:00:00.000Z", "2027-01-01T00:00:00.000Z", false, None)).unwrap_err().message,
            "Door time cannot be after the event ends."
        );
        let created = store.create_event(&owner, &event_body("Panggung", 1, 1, "2027-01-02T09:00:00.000Z", "2027-01-02T18:00:00.000Z", "2027-01-01T00:00:00.000Z", true, Some(110))).unwrap();
        let event_id = created["id"].as_str().unwrap();
        let class_id = created["classes"][0]["id"].as_str().unwrap();
        assert!(store.events().unwrap()["events"].as_array().unwrap().is_empty());
        assert!(store.publish(&other, event_id).is_err());
        store.publish(&owner, event_id).unwrap();
        let again = store.publish(&owner, event_id).unwrap();
        assert_eq!(again["classes"][0]["issuedCount"], 1);
        assert!(store.patch_event(&owner, event_id, &json!({ "classes": [{ "id": class_id, "capPercent": 120 }] })).is_err());
        assert_eq!(store.patch_event(&owner, event_id, &json!({ "classes": [{ "id": class_id, "capPercent": 100 }] })).unwrap()["classes"][0]["capPercent"], 100);
        store.patch_event(&owner, event_id, &json!({ "classes": [{ "id": class_id, "resaleAllowed": false }] })).unwrap();
        assert_eq!(
            store.patch_event(&owner, event_id, &json!({ "classes": [{ "id": class_id, "resaleAllowed": true }] })).unwrap_err().message,
            "Resale that is off stays off."
        );
    }

    fn issued_count(store: &Store, class_id: &str) -> i64 {
        store.with(|conn| {
            let count: i64 = conn.query_row("SELECT COUNT(*) FROM tickets WHERE class_id = ?1 AND state = 'issued'", params![class_id], |row| row.get(0)).map_err(db_err)?;
            Ok(count)
        }).expect("issued")
    }

    #[test]
    fn a_drop_returns_stock_and_a_second_payment_is_the_same_ticket() {
        let (store, inbox, _guard) = store_at();
        let organizer = register_as(&store, inbox.as_ref(), "Owner", "drop@example.com", "081200000041", "organizer");
        let buyer = register_as(&store, inbox.as_ref(), "Fan", "dropfan@example.com", "081200000042", "buyer");
        let created = store.create_event(&organizer, &event_body("Drop", 2, 2, "2027-01-02T09:00:00.000Z", "2027-01-02T18:00:00.000Z", "2027-01-01T00:00:00.000Z", true, Some(110))).unwrap();
        let event_id = created["id"].as_str().unwrap().to_string();
        let class_id = created["classes"][0]["id"].as_str().unwrap().to_string();
        store.publish(&organizer, &event_id).unwrap();
        let page = store.event(&event_id, None).unwrap();
        assert_eq!(page["classes"][0]["remaining"], 2);
        assert!(page["classes"][0].get("queuePosition").is_none());
        assert!(page.get("waitlist").is_none());

        let held = store.create_hold(&buyer, &json!({ "classId": class_id, "quantity": 1 })).unwrap();
        let hold_id = held["hold"]["id"].as_str().unwrap().to_string();
        let expires = DateTime::parse_from_rfc3339(held["hold"]["expiresAt"].as_str().unwrap()).unwrap();
        let minutes = (expires.timestamp() - Utc::now().timestamp()) / 60;
        assert!((8..=10).contains(&minutes));
        assert_eq!(store.event(&event_id, None).unwrap()["classes"][0]["remaining"], 1);
        store.with(|conn| {
            conn.execute("UPDATE holds SET expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?1", params![hold_id]).map_err(db_err)?;
            Ok(())
        }).unwrap();
        assert_eq!(store.event(&event_id, None).unwrap()["classes"][0]["remaining"], 2);
        assert_eq!(issued_count(&store, &class_id), 2);

        let failed = store.create_hold(&buyer, &json!({ "classId": class_id, "quantity": 1 })).unwrap();
        store.pay(&buyer, failed["hold"]["id"].as_str().unwrap(), &json!({ "result": "fail" })).unwrap();
        assert_eq!(issued_count(&store, &class_id), 2);
        assert_eq!(payment_rows(&store, failed["hold"]["id"].as_str().unwrap()), 0);

        let paid = store.create_hold(&buyer, &json!({ "classId": class_id, "quantity": 1 })).unwrap();
        let paid_id = paid["hold"]["id"].as_str().unwrap().to_string();
        assert_eq!(store.pay(&buyer, &paid_id, &json!({ "result": "success" })).unwrap()["hold"]["status"], "paid");
        assert_eq!(store.pay(&buyer, &paid_id, &json!({ "result": "success" })).unwrap()["hold"]["status"], "paid");
        assert_eq!(payment_rows(&store, &paid_id), 1);
        assert_eq!(transaction_count(&store, &hold_id, "open"), 1);
        assert_eq!(transaction_count(&store, &hold_id, "expired"), 1);
        assert_eq!(transaction_count(&store, failed["hold"]["id"].as_str().unwrap(), "failed"), 1);
        assert_eq!(transaction_count(&store, &paid_id, "open"), 1);
        assert_eq!(transaction_count(&store, &paid_id, "paid"), 1);
        assert_eq!(store.event(&event_id, None).unwrap()["classes"][0]["remaining"], 1);
        assert_eq!(store.wallet(&buyer).unwrap()["upcoming"].as_array().unwrap().len(), 1);
        let ticket_id = store.wallet(&buyer).unwrap()["upcoming"][0]["id"].as_str().unwrap().to_string();
        let purchases = store.with(|conn| {
            let count: i64 = conn.query_row("SELECT COUNT(*) FROM history WHERE ticket_id = ?1 AND type = 'purchased'", params![ticket_id], |row| row.get(0)).map_err(db_err)?;
            Ok(count)
        }).unwrap();
        assert_eq!(purchases, 1);
    }

    #[test]
    fn two_buyers_cannot_hold_the_last_ticket() {
        let (store, inbox, _guard) = store_at();
        let organizer = register_as(&store, inbox.as_ref(), "Owner", "race@example.com", "081200000051", "organizer");
        let buyer = register_as(&store, inbox.as_ref(), "Fan", "racefan@example.com", "081200000052", "buyer");
        let second = register_as(&store, inbox.as_ref(), "Other", "raceother@example.com", "081200000053", "buyer");
        let created = store.create_event(&organizer, &event_body("Race", 1, 1, "2027-01-02T09:00:00.000Z", "2027-01-02T18:00:00.000Z", "2027-01-01T00:00:00.000Z", true, Some(110))).unwrap();
        let event_id = created["id"].as_str().unwrap().to_string();
        let class_id = created["classes"][0]["id"].as_str().unwrap().to_string();
        store.publish(&organizer, &event_id).unwrap();
        let name: String = store.with(|conn| conn.query_row("SELECT DATABASE()", params![], |row| row.get(0)).map_err(db_err)).unwrap();
        let other = store_named(&name, inbox.clone());
        let checker = store_named(&name, inbox);
        let body = json!({ "classId": class_id, "quantity": 1 });
        let barrier = std::sync::Arc::new(std::sync::Barrier::new(2));
        let left_gate = barrier.clone();
        let right_gate = barrier;
        let left_body = body.clone();
        let left = std::thread::spawn(move || {
            left_gate.wait();
            store.create_hold(&buyer, &left_body)
        });
        let right = std::thread::spawn(move || {
            right_gate.wait();
            other.create_hold(&second, &body)
        });
        let left = left.join().expect("first buyer");
        let right = right.join().expect("second buyer");
        let wins = [&left, &right].into_iter().filter(|item| item.is_ok()).count();
        assert_eq!(wins, 1);
        let lost = if left.is_err() { left.unwrap_err() } else { right.unwrap_err() };
        assert_eq!(lost.message, "This category is sold out.");
        assert_eq!(checker.event(&event_id, None).unwrap()["classes"][0]["remaining"], 0);
        assert_eq!(issued_count(&checker, &class_id), 0);
        let open_holds = checker.with(|conn| {
            let count: i64 = conn.query_row("SELECT COUNT(*) FROM holds WHERE class_id = ?1 AND status = 'open'", params![class_id], |row| row.get(0)).map_err(db_err)?;
            Ok(count)
        }).unwrap();
        assert_eq!(open_holds, 1);
    }

    #[test]
    fn holds_resale_and_the_door_follow_each_refusal() {
        let (store, inbox, _guard) = store_at();
        let organizer = register_as(&store, inbox.as_ref(), "Owner", "stage@example.com", "081200000031", "organizer");
        let buyer = register_as(&store, inbox.as_ref(), "Buyer", "fan@example.com", "081200000032", "buyer");
        let second = register_as(&store, inbox.as_ref(), "Second", "fan2@example.com", "081200000033", "buyer");
        let stepped = register_as(&store, inbox.as_ref(), "Wira", "wira@example.com", "081200000099", "buyer");
        let door = login(&store, "081333333333");
        let created = store.create_event(&organizer, &event_body("Pintu", 2, 2, "2027-01-02T09:00:00.000Z", "2027-01-02T18:00:00.000Z", "2027-01-01T00:00:00.000Z", true, Some(110))).unwrap();
        let event_id = created["id"].as_str().unwrap().to_string();
        let class_id = created["classes"][0]["id"].as_str().unwrap().to_string();
        store.publish(&organizer, &event_id).unwrap();
        assert_eq!(store.screen(&stepped, &json!({ "classId": class_id, "quantity": 1 })).unwrap()["outcome"], "step-up");
        assert_eq!(store.create_hold(&stepped, &json!({ "classId": class_id, "quantity": 1 })).unwrap_err().code.as_deref(), Some("step-up"));
        assert_eq!(store.step_up(&stepped, &json!({ "pass": false })).unwrap()["passed"], false);
        assert!(store.create_hold(&stepped, &json!({ "classId": class_id, "quantity": 1 })).is_err());
        store.step_up(&stepped, &json!({ "pass": true })).unwrap();

        let held = store.create_hold(&buyer, &json!({ "classId": class_id, "quantity": 1 })).unwrap();
        let hold_id = held["hold"]["id"].as_str().unwrap().to_string();
        let expires = DateTime::parse_from_rfc3339(held["hold"]["expiresAt"].as_str().unwrap()).unwrap();
        let minutes = (expires.timestamp() - Utc::now().timestamp()) / 60;
        assert!((8..=10).contains(&minutes));
        store.cancel_hold(&buyer, &hold_id).unwrap();
        assert_eq!(store.event(&event_id, None).unwrap()["classes"][0]["remaining"], 2);

        let crypto = store.create_hold(&buyer, &json!({ "classId": class_id, "quantity": 1 })).unwrap();
        assert_eq!(store.pay(&buyer, crypto["hold"]["id"].as_str().unwrap(), &json!({ "publicKey": "x" })).unwrap_err().message, "Payment is in rupiah.");
        store.cancel_hold(&buyer, crypto["hold"]["id"].as_str().unwrap()).unwrap();

        let failed = store.create_hold(&buyer, &json!({ "classId": class_id, "quantity": 1 })).unwrap();
        let failed_id = failed["hold"]["id"].as_str().unwrap().to_string();
        assert_eq!(store.pay(&buyer, &failed_id, &json!({ "result": "fail" })).unwrap()["hold"]["status"], "failed");
        assert!(store.wallet(&buyer).unwrap()["upcoming"].as_array().unwrap().is_empty());

        let pending = store.create_hold(&buyer, &json!({ "classId": class_id, "quantity": 1 })).unwrap();
        let pending_id = pending["hold"]["id"].as_str().unwrap().to_string();
        assert_eq!(store.pay(&buyer, &pending_id, &json!({ "result": "confirming" })).unwrap()["hold"]["status"], "confirming");
        assert_eq!(payment_rows(&store, &pending_id), 1);
        assert!(store.wallet(&buyer).unwrap()["upcoming"][0]["confirming"].as_bool().unwrap());
        assert_eq!(store.retry(&buyer, &pending_id).unwrap()["hold"]["status"], "paid");
        assert_eq!(payment_rows(&store, &pending_id), 1);
        assert_eq!(store.pay(&buyer, &pending_id, &json!({ "result": "success" })).unwrap()["hold"]["status"], "paid");
        assert_eq!(payment_rows(&store, &pending_id), 1);

        let owned = store.wallet(&buyer).unwrap()["upcoming"][0].clone();
        let ticket_id = owned["id"].as_str().unwrap().to_string();
        assert!(store.door_code(&buyer, &ticket_id).unwrap_err().code.as_deref() == Some("early"));
        assert!(store.list_ticket(&buyer, &ticket_id, &json!({ "price": 550_001 })).is_err());
        assert_eq!(store.list_ticket(&buyer, &ticket_id, &json!({ "price": 550_000 })).unwrap()["state"], "listed");
        assert!(store.door_code(&buyer, &ticket_id).is_err());
        assert!(store.create_hold(&buyer, &json!({ "ticketId": ticket_id })).is_err());
        let resale = store.create_hold(&second, &json!({ "ticketId": ticket_id })).unwrap();
        let resale_id = resale["hold"]["id"].as_str().unwrap().to_string();
        store.pay(&second, &resale_id, &json!({ "result": "fail" })).unwrap();
        assert_eq!(store.wallet(&buyer).unwrap()["upcoming"][0]["state"], "listed");
        store.cancel_listing(&buyer, &ticket_id).unwrap();
        assert_eq!(store.ticket(&buyer, &ticket_id).unwrap()["state"], "owned");

        let last = store.create_event(&organizer, &event_body("Last", 1, 1, "2026-12-01T00:00:00.000Z", "2027-01-02T18:00:00.000Z", "2027-01-01T00:00:00.000Z", false, None)).unwrap();
        let last_id = last["id"].as_str().unwrap();
        let last_class = last["classes"][0]["id"].as_str().unwrap();
        store.publish(&organizer, last_id).unwrap();
        let first = store.create_hold(&buyer, &json!({ "classId": last_class, "quantity": 1 })).unwrap();
        assert!(store.create_hold(&second, &json!({ "classId": last_class, "quantity": 1 })).is_err());
        store.cancel_hold(&buyer, first["hold"]["id"].as_str().unwrap()).unwrap();

        assert_eq!(store.open_doors(&door, &event_id).unwrap()["opened"], true);
        assert_eq!(store.open_doors(&door, &event_id).unwrap()["opened"], false);
        let code = store.door_code(&buyer, &ticket_id).unwrap();
        let payload = code["payload"].as_str().unwrap().to_string();
        assert!(payload.starts_with("SRK2."));
        let proof = store.ticket_proof(&buyer, &ticket_id).unwrap();
        assert_eq!(proof["cluster"], "memory");
        assert_eq!(proof["recordState"], "owned");
        assert_eq!(proof["matches"], false);
        assert_eq!(proof["devnetStatus"], "off");
        assert!(proof["devnet"].is_null());
        assert!(payload.contains(proof["programId"].as_str().unwrap()));
        assert!(payload.contains(proof["ticketAccount"].as_str().unwrap()));
        assert_eq!(store.ticket_proof(&second, &ticket_id).unwrap_err().status, StatusCode::FORBIDDEN);
        let forged = format!("SRK.{}.{}", owned["ticketNumber"].as_str().unwrap(), now_ms() / 30_000);
        assert_eq!(store.scan(&door, &event_id, &json!({ "code": forged })).unwrap()["result"], "not_valid");
        let stale = store.payload_at(&ticket_id, now_ms() / 30_000 - 2).unwrap();
        assert_eq!(store.scan(&door, &event_id, &json!({ "code": stale })).unwrap()["result"], "expired");
        let mut tampered = payload.clone();
        let last = tampered.pop().unwrap();
        tampered.push(if last == '2' { '3' } else { '2' });
        assert_eq!(store.scan(&door, &event_id, &json!({ "code": tampered })).unwrap()["result"], "not_valid");
        assert_eq!(store.scan(&door, &event_id, &json!({ "code": "SRK.NOPE.1" })).unwrap()["result"], "not_valid");
        let admitted = store.scan(&door, last_id, &json!({ "code": payload })).unwrap();
        assert_eq!(admitted["result"], "admit");
        assert_eq!(admitted["eventName"], "Pintu");
        assert_eq!(store.scan(&door, &event_id, &json!({ "code": payload })).unwrap()["result"], "already_used");
        assert_eq!(store.scan(&buyer, &event_id, &json!({ "code": payload })).unwrap_err().status, StatusCode::FORBIDDEN);
        let overview = store.overview(&organizer, &event_id).unwrap();
        assert!(overview["risk"]["sentence"].is_string());
        assert!(!overview.to_string().contains("0812"));
    }

    #[test]
    fn admin_lists_roles_settings_and_impersonation() {
        let (store, _inbox, _guard) = store_at();
        store.seed_if_empty().unwrap();
        let admin = session_of(store.login("admin@admin.com", "password").unwrap());
        assert_eq!(store.admin_users(&admin, "%", "", "1", "10").unwrap()["total"], 0);
        let either = store.admin_users(&admin, "", "buyer,door", "1", "10").unwrap();
        assert!(either["total"].as_i64().unwrap() >= 2);
        assert_eq!(store.admin_users(&admin, "", "nope", "1", "10").unwrap_err().message, "Unknown role.");
        assert!(store.admin_users(&admin, "", "", "1", "25").is_err());
        assert!(store.admin_users(&admin, "", "", "0", "10").is_err());
        assert_eq!(store.admin_users(&admin, "", "", "100002", "10").unwrap_err().message, "Page is too large.");
        let past = store.admin_users(&admin, "", "", "50", "10").unwrap();
        assert!(past["users"].as_array().unwrap().is_empty());
        assert!(past["total"].as_i64().unwrap() > 0);
        assert!(store.create_user(&admin, &json!({
            "displayName": "Baru", "email": "baru@example.com", "phone": "081200000077", "password": "", "roles": ["buyer"]
        })).is_err());
        let created = store.create_user(&admin, &json!({
            "displayName": "Baru", "email": "baru@example.com", "phone": "081200000077", "password": "password", "roles": ["buyer"]
        })).unwrap();
        let fresh_id = created["person"]["id"].as_str().unwrap();
        store.save_user(&admin, fresh_id, &json!({
            "displayName": "Baru", "email": "baru@example.com", "phone": "081200000077", "password": "", "roles": ["buyer"]
        })).unwrap();
        assert!(store.login("baru@example.com", "password").is_ok());
        assert!(store.delete_user(&admin, "p-login-admin").is_err());
        assert_eq!(store.delete_user(&admin, "p-sari").unwrap_err().message, "This account still has a ticket, an open checkout, or an event.");
        store.with(|conn| {
            conn.execute(
                "INSERT INTO holds (id, person_id, class_id, amount, status, kind, expires_at, ticket_ids) VALUES ('hold-baru', ?1, 'cls-konser-reguler', 1, 'paid', 'primary', '2000-01-01T00:00:00.000Z', '[]')",
                params![fresh_id],
            ).map_err(db_err)?;
            conn.execute(
                "INSERT INTO payments (id, hold_id, amount, status, created_at) VALUES ('pay-baru', 'hold-baru', 1, 'paid', '2000-01-01T00:00:00.000Z')",
                params![],
            ).map_err(db_err)?;
            Ok(())
        }).unwrap();
        assert!(store.delete_user(&admin, fresh_id).unwrap()["deleted"].as_bool().unwrap());
        store.with(|conn| {
            let holds: i64 = conn.query_row("SELECT COUNT(*) FROM holds WHERE id = 'hold-baru'", params![], |row| row.get(0)).map_err(db_err)?;
            let payments: i64 = conn.query_row("SELECT COUNT(*) FROM payments WHERE hold_id = 'hold-baru'", params![], |row| row.get(0)).map_err(db_err)?;
            assert_eq!(holds, 0);
            assert_eq!(payments, 0);
            Ok(())
        }).unwrap();
        assert!(store.create_role(&admin, &json!({ "role": "usher", "permissions": [] })).is_err());
        assert_eq!(store.create_role(&admin, &json!({ "role": "usher", "permissions": ["not.real"] })).unwrap_err().message, "Unknown permission.");
        let role = store.create_role(&admin, &json!({ "role": "usher", "permissions": ["door.scan"] })).unwrap();
        assert_eq!(role["role"]["permissions"][0]["surface"], "client");
        assert!(store.delete_role(&admin, "admin").is_err());
        assert!(store.delete_role(&admin, "usher").unwrap()["deleted"].as_bool().unwrap());
        let saved = store.save_settings(&admin, &json!({
            "title": "sorak",
            "description": "Tickets for the audience, not for scalpers.",
            "otpEnabled": false,
            "google": { "clientId": "client", "clientSecret": "super-secret-value", "redirectUri": "" },
            "twilio": { "accountSid": "", "authToken": "", "from": "" },
            "payment": { "active": "midtrans", "midtrans": { "serverKey": "", "clientKey": "", "isProduction": false } }
        })).unwrap();
        assert!(saved.to_string().contains("super-secret-value"));
        assert!(!store.public_settings().unwrap().to_string().contains("super-secret-value"));
        assert_eq!(store.public_settings().unwrap()["downloadUrl"], "");
        assert_eq!(store.public_settings().unwrap()["social"]["instagram"], "");
        let mut with_link = saved.clone();
        with_link["downloadUrl"] = json!("https://example.com/app");
        assert_eq!(store.save_settings(&admin, &with_link).unwrap()["downloadUrl"], "https://example.com/app");
        with_link["downloadUrl"] = json!("javascript:alert(1)");
        assert!(store.save_settings(&admin, &with_link).is_err());
        with_link["downloadUrl"] = json!("https://example.com/app");
        with_link["social"] = json!({"instagram": "https://instagram.com/sorak", "youtube": "notaurl"});
        assert_eq!(store.save_settings(&admin, &with_link).unwrap_err().message, "Social link is not valid.");
        with_link["social"] = json!({"instagram": "https://instagram.com/sorak"});
        assert_eq!(store.save_settings(&admin, &with_link).unwrap()["social"]["github"], "");
        assert_eq!(store.public_settings().unwrap()["social"]["instagram"], "https://instagram.com/sorak");
        let mut bad_chain = saved.clone();
        bad_chain["chain"] = json!({ "secretKey": "not-a-solana-key" });
        assert_eq!(store.save_settings(&admin, &bad_chain).unwrap_err().message, "The chain key is not a Solana key.");
        let key = solana_sdk::signature::Keypair::new();
        let secret = bs58::encode(key.to_bytes()).into_string();
        let mut with_chain = saved.clone();
        with_chain["chain"] = json!({ "secretKey": secret });
        let chained = store.save_settings(&admin, &with_chain).unwrap();
        assert_eq!(chained["chain"]["publicKey"].as_str().unwrap(), key.pubkey().to_string());
        assert_eq!(chained["chain"]["cluster"], "memory");
        assert_eq!(chained["chain"]["programId"].as_str().unwrap(), sorak::ID.to_string());
        assert!(!store.public_settings().unwrap().to_string().contains(&secret));
        let mut keep_chain = chained.clone();
        keep_chain["chain"] = json!({ "secretKey": "" });
        assert_eq!(store.save_settings(&admin, &keep_chain).unwrap()["chain"]["publicKey"].as_str().unwrap(), key.pubkey().to_string());
        store.save_settings(&admin, &saved).unwrap();
        let events = store.admin_events(&admin, "Konser", "published", "1", "10").unwrap();
        assert!(events["events"].as_array().unwrap().iter().any(|item| item["name"] == "Konser Utara"));
        let categories = store.admin_categories(&admin, "Regular", "konser-utara", "1", "10").unwrap();
        assert!(!categories["categories"].as_array().unwrap().is_empty());
        assert!(store.admin_save_category(&admin, "cls-konser-reguler", &json!({
            "name": "Regular", "quantity": 99, "facePrice": 500_000, "perPersonLimit": 4, "resaleAllowed": true, "capPercent": 110
        })).is_err());
        let tickets = store.admin_tickets(&admin, "SRK-1006", "", "", "listed", "1", "10").unwrap();
        assert_eq!(tickets["tickets"].as_array().unwrap().len(), 1);
        assert!(store.admin_tickets(&admin, "", "", "", "lost", "1", "10").is_err());
        let started = store.impersonate(&admin, "p-sari").unwrap();
        let temporary = started["token"].as_str().unwrap();
        assert!(store.me(Some(temporary), Some(&admin)).unwrap()["impersonating"].as_bool().unwrap());
        let again = store.impersonate(&admin, "p-login-user").unwrap();
        assert_ne!(again["token"].as_str().unwrap(), temporary);
        assert_eq!(store.stop_impersonation(&admin, temporary).unwrap()["person"]["id"], "p-login-admin");
        assert!(store.wallet(temporary).is_err());
        store.logout(&admin).unwrap();
        store.logout(again["token"].as_str().unwrap()).unwrap();
    }

    #[test]
    fn admin_creates_edits_times_and_deletes_an_event() {
        let (store, _inbox, _guard) = store_at();
        store.seed_if_empty().unwrap();
        let admin = session_of(store.login("admin@admin.com", "password").unwrap());
        let created = store.admin_create_event(&admin, &json!({
            "name": "Uji Coba",
            "description": "A draft.",
            "venue": "Hall",
            "artwork": "",
            "organizerId": "p-studio",
            "start": "2026-12-20T10:00:00.000Z",
            "end": "2026-12-20T13:00:00.000Z",
            "doorTime": "2026-12-20T09:00:00.000Z",
            "saleOpen": "2026-12-01T00:00:00.000Z",
            "saleClose": "2026-12-19T00:00:00.000Z"
        })).unwrap();
        assert_eq!(created["status"], "draft");
        let id = created["id"].as_str().unwrap().to_string();
        let saved = store.admin_save_event(&admin, "konser-utara", &json!({
            "name": "Konser Utara",
            "description": "On sale. Regular and VIP categories, plus one resale listing.",
            "venue": "Gelora Utara",
            "artwork": "Black and white poster",
            "start": "2026-12-21T10:00:00.000Z",
            "end": "2026-12-21T13:00:00.000Z",
            "doorTime": "2026-12-21T09:00:00.000Z",
            "saleOpen": "2026-12-01T00:00:00.000Z",
            "saleClose": "2026-12-20T00:00:00.000Z"
        })).unwrap();
        assert!(saved["start"].as_str().unwrap().starts_with("2026-12-21T10:00:00"));
        assert!(store.admin_delete_event(&admin, "konser-utara").is_err());
        assert!(store.admin_delete_event(&admin, &id).unwrap()["deleted"].as_bool().unwrap());
        assert!(store.admin_events(&admin, "Uji Coba", "", "1", "10").unwrap()["events"].as_array().unwrap().is_empty());
    }

    #[test]
    fn admin_creates_edits_and_deletes_a_ticket() {
        let (store, _inbox, _guard) = store_at();
        store.seed_if_empty().unwrap();
        let admin = session_of(store.login("admin@admin.com", "password").unwrap());
        let draft = store.admin_create_event(&admin, &json!({
            "name": "Draft Tiket",
            "description": "A draft.",
            "venue": "Hall",
            "artwork": "",
            "organizerId": "p-studio",
            "start": "2026-12-20T10:00:00.000Z",
            "end": "2026-12-20T13:00:00.000Z",
            "doorTime": "2026-12-20T09:00:00.000Z",
            "saleOpen": "2026-12-01T00:00:00.000Z",
            "saleClose": "2026-12-19T00:00:00.000Z"
        })).unwrap();
        let category = store.admin_create_category(&admin, &json!({
            "eventId": draft["id"].as_str().unwrap(),
            "name": "Draft class",
            "quantity": 4,
            "facePrice": 1000,
            "perPersonLimit": 2,
            "resaleAllowed": false
        })).unwrap();
        assert_eq!(
            store.admin_create_ticket(&admin, &json!({ "categoryId": category["id"].as_str().unwrap(), "state": "owned", "holderId": "p-login-user" })).unwrap_err().message,
            "Publish the event before adding a ticket."
        );
        assert_eq!(
            store.admin_create_ticket(&admin, &json!({ "categoryId": "cls-konser-reguler", "state": "issued" })).unwrap_err().message,
            "This ticket is not on the ledger. Choose a holder instead of issued."
        );
        let created = store.admin_create_ticket(&admin, &json!({
            "categoryId": "cls-konser-reguler",
            "state": "owned",
            "holderId": "p-login-user"
        })).unwrap();
        assert_eq!(created["state"], "owned");
        assert_eq!(created["holderId"], "p-login-user");
        let id = created["id"].as_str().unwrap();
        let listed = store.admin_tickets(&admin, created["ticketNumber"].as_str().unwrap(), "", "", "owned", "1", "10").unwrap();
        assert_eq!(listed["tickets"][0]["id"], id);
        let saved = store.admin_save_ticket(&admin, id, &json!({
            "state": "listed",
            "holderId": "p-login-user",
            "listingPrice": 1000
        })).unwrap();
        assert_eq!(saved["state"], "listed");
        assert_eq!(saved["listingPrice"], 1000);
        assert!(store.admin_save_ticket(&admin, id, &json!({ "state": "issued" })).is_err());
        assert!(store.admin_delete_ticket(&admin, id).unwrap()["deleted"].as_bool().unwrap());
        assert!(store.admin_tickets(&admin, created["ticketNumber"].as_str().unwrap(), "", "", "", "1", "10").unwrap()["tickets"].as_array().unwrap().is_empty());
    }

    #[test]
    fn action_permissions_gate_each_write() {
        let (store, _inbox, _guard) = store_at();
        store.seed_if_empty().unwrap();
        let admin = session_of(store.login("admin@admin.com", "password").unwrap());
        let me = store.me(Some(&admin), None).unwrap();
        let keys: Vec<&str> = me["permissions"].as_array().unwrap().iter().filter_map(|item| item["key"].as_str()).collect();
        for key in ["create-event", "edit-event", "delete-event", "create-ticket", "edit-ticket", "delete-ticket", "create-user", "impersonate-user", "edit-settings"] {
            assert!(keys.contains(&key), "{key}");
        }
        store.create_role(&admin, &json!({ "role": "clerk", "permissions": ["view-event", "create-event"] })).unwrap();
        store.create_user(&admin, &json!({
            "displayName": "Clerk", "email": "clerk@example.com", "phone": "081200000088", "password": "password", "roles": ["clerk"]
        })).unwrap();
        let clerk = session_of(store.login("clerk@example.com", "password").unwrap());
        assert!(store.admin_events(&clerk, "", "", "1", "10").is_ok());
        assert_eq!(store.admin_delete_event(&clerk, "konser-utara").unwrap_err().status, StatusCode::FORBIDDEN);
        assert_eq!(store.admin_create_ticket(&clerk, &json!({ "categoryId": "cls-konser-reguler", "state": "owned", "holderId": "p-login-user" })).unwrap_err().status, StatusCode::FORBIDDEN);
        let created = store.admin_create_event(&clerk, &json!({
            "name": "Clerk Night",
            "description": "A draft.",
            "venue": "Hall",
            "artwork": "",
            "organizerId": "p-studio",
            "start": "2026-12-20T10:00:00.000Z",
            "end": "2026-12-20T13:00:00.000Z",
            "doorTime": "2026-12-20T09:00:00.000Z",
            "saleOpen": "2026-12-01T00:00:00.000Z",
            "saleClose": "2026-12-19T00:00:00.000Z"
        })).unwrap();
        assert_eq!(created["status"], "draft");
        assert_eq!(store.admin_save_event(&clerk, created["id"].as_str().unwrap(), &json!({
            "name": "Clerk Night",
            "description": "A draft.",
            "venue": "Hall",
            "artwork": "",
            "start": "2026-12-20T11:00:00.000Z",
            "end": "2026-12-20T13:00:00.000Z",
            "doorTime": "2026-12-20T09:00:00.000Z",
            "saleOpen": "2026-12-01T00:00:00.000Z",
            "saleClose": "2026-12-19T00:00:00.000Z"
        })).unwrap_err().status, StatusCode::FORBIDDEN);
        let trimmed = store.save_role(&admin, "admin", &json!({
            "permissions": ["admin.users", "admin.settings", "admin.roles", "admin.catalog", "view-dashboard", "view-event"]
        })).unwrap();
        let left: Vec<&str> = trimmed["role"]["permissions"].as_array().unwrap().iter().filter_map(|item| item["key"].as_str()).collect();
        assert!(!left.contains(&"create-event"));
        assert!(left.contains(&"view-event"));
        assert_eq!(store.admin_create_event(&admin, &json!({
            "name": "No Create",
            "description": "",
            "venue": "Hall",
            "artwork": "",
            "organizerId": "p-studio",
            "start": "2026-12-20T10:00:00.000Z",
            "end": "2026-12-20T13:00:00.000Z",
            "doorTime": "2026-12-20T09:00:00.000Z",
            "saleOpen": "2026-12-01T00:00:00.000Z",
            "saleClose": "2026-12-19T00:00:00.000Z"
        })).unwrap_err().status, StatusCode::FORBIDDEN);
    }

    #[test]
    fn bulk_select_enables_disables_and_deletes() {
        let (store, _inbox, _guard) = store_at();
        store.seed_if_empty().unwrap();
        let admin = session_of(store.login("admin@admin.com", "password").unwrap());
        let me = store.me(Some(&admin), None).unwrap();
        let self_id = me["person"]["id"].as_str().unwrap();
        let own = store.admin_bulk(&admin, "users", &json!({ "action": "disable", "ids": [self_id] })).unwrap();
        assert_eq!(own["done"], 0);
        assert!(own["skipped"][0]["error"].as_str().unwrap().contains("own account"));
        let kept = store.admin_bulk(&admin, "roles", &json!({ "action": "disable", "ids": ["admin"] })).unwrap();
        assert_eq!(kept["done"], 0);
        assert!(kept["skipped"][0]["error"].as_str().unwrap().contains("admin role"));
        let created = store.create_user(&admin, &json!({
            "displayName": "Bulk", "email": "bulk@example.com", "phone": "081200000077", "password": "password", "roles": ["buyer"]
        })).unwrap();
        let id = created["person"]["id"].as_str().unwrap();
        assert_eq!(store.admin_bulk(&admin, "users", &json!({ "action": "disable", "ids": [id] })).unwrap()["done"], 1);
        match store.login("bulk@example.com", "password") {
            Err(error) => assert!(error.message.contains("disabled"), "{}", error.message),
            Ok(_) => panic!("disabled account signed in"),
        }
        assert_eq!(store.admin_bulk(&admin, "users", &json!({ "action": "enable", "ids": [id] })).unwrap()["done"], 1);
        assert!(store.login("bulk@example.com", "password").is_ok());
        assert_eq!(store.admin_bulk(&admin, "users", &json!({ "action": "delete", "ids": [id] })).unwrap()["done"], 1);
        assert!(store.events().unwrap()["events"].as_array().unwrap().iter().any(|item| item["id"] == "konser-utara"));
        assert_eq!(store.admin_bulk(&admin, "events", &json!({ "action": "disable", "ids": ["konser-utara"] })).unwrap()["done"], 1);
        assert!(store.events().unwrap()["events"].as_array().unwrap().iter().all(|item| item["id"] != "konser-utara"));
        assert_eq!(store.admin_bulk(&admin, "events", &json!({ "action": "enable", "ids": ["konser-utara"] })).unwrap()["done"], 1);
        assert_eq!(store.admin_bulk(&admin, "categories", &json!({ "action": "disable", "ids": ["cls-konser-reguler"] })).unwrap()["done"], 1);
        let hidden = store.event("konser-utara", None).unwrap();
        assert!(hidden["classes"].as_array().unwrap().iter().all(|item| item["id"] != "cls-konser-reguler"));
        assert_eq!(store.admin_bulk(&admin, "categories", &json!({ "action": "enable", "ids": ["cls-konser-reguler"] })).unwrap()["done"], 1);
        let held = store.admin_bulk(&admin, "tickets", &json!({ "action": "disable", "ids": ["SRK-1007"] })).unwrap();
        assert_eq!(held["done"], 1);
        assert_eq!(store.admin_bulk(&admin, "users", &json!({ "action": "nope", "ids": ["x"] })).unwrap_err().status, StatusCode::BAD_REQUEST);
    }

    #[test]
    fn held_checkout_is_cancelled_when_admin_edits_or_deletes() {
        let (store, _inbox, _guard) = store_at();
        store.seed_if_empty().unwrap();
        let admin = session_of(store.login("admin@admin.com", "password").unwrap());
        let saved = store.admin_save_ticket(&admin, "SRK-1007", &json!({ "state": "owned", "holderId": "p-sari" })).unwrap();
        assert_eq!(saved["state"], "owned");
        assert_eq!(saved["holderId"], "p-sari");
        store.with(|conn| {
            let status: String = conn.query_row("SELECT status FROM holds WHERE id = 'hold-confirm-sari'", params![], |row| row.get(0)).map_err(db_err)?;
            assert_eq!(status, "cancelled");
            let held: i64 = conn.query_row("SELECT COUNT(*) FROM tickets WHERE id = 'SRK-1007' AND state = 'held'", params![], |row| row.get(0)).map_err(db_err)?;
            assert_eq!(held, 0);
            Ok(())
        }).unwrap();
        assert!(store.admin_delete_ticket(&admin, "SRK-1007").unwrap()["deleted"].as_bool().unwrap());
    }

    #[test]
    fn held_ticket_without_checkout_can_be_edited_and_deleted() {
        let (store, _inbox, _guard) = store_at();
        store.seed_if_empty().unwrap();
        let admin = session_of(store.login("admin@admin.com", "password").unwrap());
        store.admin_save_ticket(&admin, "SRK-1007", &json!({ "state": "owned", "holderId": "p-sari" })).unwrap();
        let held = store.admin_save_ticket(&admin, "SRK-1007", &json!({ "state": "held", "holderId": "p-login-user" })).unwrap();
        assert_eq!(held["state"], "held");
        store.with(|conn| {
            let hold_id: Option<String> = conn.query_row("SELECT hold_id FROM tickets WHERE id = 'SRK-1007'", params![], |row| row.get(0)).map_err(db_err)?;
            assert!(hold_id.is_none());
            Ok(())
        }).unwrap();
        let edited = store.admin_save_ticket(&admin, "SRK-1007", &json!({ "state": "owned", "holderId": "p-login-user" })).unwrap();
        assert_eq!(edited["state"], "owned");
        assert!(store.admin_delete_ticket(&admin, "SRK-1007").unwrap()["deleted"].as_bool().unwrap());
    }

    #[test]
    fn transaction_counts_stay_in_their_environment() {
        let (store, _inbox, _guard) = store_at();
        store.seed_if_empty().unwrap();
        let admin = session_of(store.login("admin@admin.com", "password").unwrap());
        store.with(|conn| {
            conn.execute(
                "INSERT INTO transaction_history (id, hold_id, person_id, amount, status, kind, time, summary, mode) VALUES ('tx-sand', 'hold-sand', 'p-sari', 1000, 'paid', 'primary', '2026-01-01T00:00:00.000Z', 'Payment received.', 'sandbox')",
                params![],
            ).map_err(db_err)?;
            conn.execute(
                "INSERT INTO transaction_history (id, hold_id, person_id, amount, status, kind, time, summary, mode) VALUES ('tx-live', 'hold-live', 'p-sari', 2000, 'paid', 'primary', '2026-01-02T00:00:00.000Z', 'Payment received.', 'production')",
                params![],
            ).map_err(db_err)?;
            Ok(())
        }).unwrap();
        let sandbox = store.admin_transactions(&admin, "", "", "", "1", "10").unwrap();
        assert_eq!(sandbox["mode"], "sandbox");
        assert!(sandbox["sandbox"].as_i64().unwrap() >= 1);
        assert_eq!(sandbox["production"], 1);
        assert_eq!(sandbox["total"], sandbox["sandbox"]);
        assert!(sandbox["transactions"].as_array().unwrap().iter().all(|row| row["mode"] == "sandbox"));
        let before = store.admin_dashboard(&admin).unwrap();
        assert_eq!(before["revenue"]["production"], 2000);
        assert!(before["revenue"]["sandbox"].as_i64().unwrap() >= 1000);
        store.with(|conn| {
            conn.execute(
                "INSERT INTO transaction_history (id, hold_id, person_id, amount, status, kind, time, summary, mode) VALUES ('tx-sand-again', 'hold-sand', 'p-sari', 1000, 'paid', 'primary', '2026-01-03T00:00:00.000Z', 'Payment received again.', 'sandbox')",
                params![],
            ).map_err(db_err)?;
            Ok(())
        }).unwrap();
        let after = store.admin_dashboard(&admin).unwrap();
        assert_eq!(after["revenue"]["sandbox"], before["revenue"]["sandbox"]);
        assert_eq!(after["revenue"]["production"], before["revenue"]["production"]);
        let organizer = session_of(store.login("organizer@admin.com", "password").unwrap());
        let home = store.organizer_dashboard(&organizer).unwrap();
        assert_eq!(home["revenue"]["production"], 0);
        let production = store.admin_transactions(&admin, "", "", "production", "1", "10").unwrap();
        assert_eq!(production["mode"], "production");
        assert_eq!(production["total"], 1);
        assert_eq!(production["transactions"][0]["mode"], "production");
        assert_eq!(production["transactions"][0]["amount"], 2000);
        assert_eq!(store.admin_transactions(&admin, "", "", "staging", "1", "10").unwrap_err().message, "Unknown environment.");
        assert_eq!(store.admin_delete_transaction(&admin, "tx-live").unwrap_err().message, "A production transaction stays.");
        assert!(store.admin_delete_transaction(&admin, "tx-sand").unwrap()["deleted"].as_bool().unwrap());
        let after = store.admin_transactions(&admin, "", "", "sandbox", "1", "100").unwrap();
        assert!(after["transactions"].as_array().unwrap().iter().all(|row| row["id"] != "tx-sand"));
        assert_eq!(store.admin_transactions(&admin, "", "", "production", "1", "10").unwrap()["total"], 1);
    }

    #[test]
    fn seed_leaves_a_used_database_empty_of_events() {
        let (store, _inbox, _guard) = store_at();
        store.with(|conn| {
            conn.execute(
                "INSERT INTO people (id, phone, display_name, identity_verified, step_up, roles) VALUES ('p-keep', '081299900099', 'Keep', 1, 0, 'buyer')",
                params![],
            ).map_err(db_err)?;
            Ok(())
        }).unwrap();
        store.seed_if_empty().unwrap();
        store.with(|conn| {
            let events: i64 = conn.query_row("SELECT COUNT(*) FROM events", params![], |row| row.get(0)).map_err(db_err)?;
            let tickets: i64 = conn.query_row("SELECT COUNT(*) FROM tickets", params![], |row| row.get(0)).map_err(db_err)?;
            let kept: i64 = conn.query_row("SELECT COUNT(*) FROM people WHERE id = 'p-keep'", params![], |row| row.get(0)).map_err(db_err)?;
            assert_eq!(events, 0);
            assert_eq!(tickets, 0);
            assert_eq!(kept, 1);
            Ok(())
        }).unwrap();
    }

    #[test]
    fn cover_image_follows_the_event() {
        let (store, inbox, _guard) = store_at();
        let session = register_as(&store, &inbox, "Cover", "cover@example.com", "081200000099", "organizer");
        let created = store.create_event(&session, &event_body("Cover night", 10, 4, "2027-01-02T09:00:00.000Z", "2027-01-02T18:00:00.000Z", "2027-01-02T08:00:00.000Z", true, Some(110))).unwrap();
        let id = created["id"].as_str().unwrap().to_string();
        assert!(store.save_event_image(&session, &id, b"not-an-image-file").is_err());
        let png = [0x89, 0x50, 0x4E, 0x47, 0, 0, 0, 0, 0, 0, 0, 0];
        assert!(store.save_event_image(&session, &id, &png).is_err());
        let mut wide = image::RgbaImage::new(1800, 30);
        for pixel in wide.pixels_mut() {
            *pixel = image::Rgba([30, 80, 200, 255]);
        }
        let mut real = Vec::new();
        wide.write_with_encoder(image::codecs::png::PngEncoder::new(&mut real)).unwrap();
        let saved = store.save_event_image(&session, &id, &real).unwrap();
        assert_eq!(saved["artwork"], "image/webp");
        assert!(store.event_image(&id, None).is_err());
        let (bytes, mime) = store.event_image(&id, Some(&session)).unwrap();
        assert_eq!(mime, "image/webp");
        assert!(bytes.starts_with(b"RIFF") && bytes.windows(4).any(|item| item == b"WEBP"));
        let decoded = image::load_from_memory(&bytes).unwrap();
        assert!(decoded.width() <= 1600 && decoded.height() <= 1600);
        let mut jpeg = Vec::new();
        image::DynamicImage::ImageRgba8(image::RgbaImage::new(24, 16)).into_rgb8().write_with_encoder(image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 90)).unwrap();
        std::fs::write(artwork_path(&id), &jpeg).unwrap();
        store.with(|conn| {
            conn.execute("UPDATE events SET artwork = 'image/jpeg' WHERE id = ?1", params![id]).map_err(db_err)?;
            Ok(())
        }).unwrap();
        store.compress_covers();
        assert_eq!(store.event_image(&id, Some(&session)).unwrap().1, "image/webp");
        store.publish(&session, &id).unwrap();
        let cards = store.events().unwrap();
        let card = cards["events"].as_array().unwrap().iter().find(|item| item["id"] == id).unwrap();
        assert_eq!(card["hasImage"], true);
        assert_eq!(store.event_image(&id, None).unwrap().1, "image/webp");
        let mut cleared = event_body("Cover night", 10, 4, "2027-01-02T09:00:00.000Z", "2027-01-02T18:00:00.000Z", "2027-01-02T08:00:00.000Z", true, Some(110));
        cleared["artwork"] = json!("");
        store.patch_event(&session, &id, &cleared).unwrap();
        assert!(store.event_image(&id, None).is_err());
        assert!(!artwork_path(&id).exists());
        let mut gif = b"GIF89a".to_vec();
        gif.extend_from_slice(&[0; 8]);
        let saved_gif = store.save_event_image(&session, &id, &gif).unwrap();
        assert_eq!(saved_gif["artwork"], "image/gif");
        let (gif_bytes, gif_mime) = store.event_image(&id, Some(&session)).unwrap();
        assert_eq!(gif_mime, "image/gif");
        assert_eq!(gif_bytes, gif);
    }

    #[test]
    fn logo_and_favicon_are_compressed() {
        let mut image = image::RgbaImage::new(64, 48);
        for pixel in image.pixels_mut() {
            *pixel = image::Rgba([30, 80, 200, 255]);
        }
        let mut png = Vec::new();
        image.write_with_encoder(image::codecs::png::PngEncoder::new(&mut png)).unwrap();
        let webp = encode_logo(&png).unwrap();
        let icon = encode_favicon(&png).unwrap();
        let decoded = image::load_from_memory(&webp).unwrap();
        assert_eq!((decoded.width(), decoded.height()), (64, 48));
        assert!(webp.starts_with(b"RIFF") && webp.windows(4).any(|item| item == b"WEBP"));
        assert!(icon.starts_with(&[0, 0, 1, 0]));
        assert!(webp.len() < 20_000 && icon.len() < 20_000);
        let mut wide = image::RgbaImage::new(900, 40);
        for pixel in wide.pixels_mut() {
            *pixel = image::Rgba([20, 20, 20, 255]);
        }
        let mut wide_png = Vec::new();
        wide.write_with_encoder(image::codecs::png::PngEncoder::new(&mut wide_png)).unwrap();
        let fitted = image::load_from_memory(&encode_logo(&wide_png).unwrap()).unwrap();
        assert!(fitted.width() <= 512 && fitted.height() <= 512);
        assert!(encode_logo(b"not-an-image-file!!").is_err());
    }
}
