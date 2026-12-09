//! Starts the public devnet copy and stores its signature.
//!
//! The Token-2022 instructions are built in `sorak::devnet`. This module only
//! runs that call and writes the result onto the ticket row.

use std::collections::HashSet;
use std::sync::Mutex;

use serde_json::Value;

pub use sorak::devnet::{enabled, funding_note, payer_public, prepare};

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
        let result = sorak::devnet::publish(&ticket_id, &number, &state, previous.as_ref());
        if let Err(error) = &result {
            eprintln!("devnet: {error}");
        }
        if let Ok(value) = &result {
            if !value.is_null() {
                if let Ok(conn) = crate::db::open(&database) {
                    let saved = value.to_string();
                    let _ = conn.execute("UPDATE tickets SET devnet_json = ?1 WHERE id = ?2", crate::db::params![saved, ticket_id]);
                }
            }
        }
        if let Ok(mut guard) = INFLIGHT.lock() {
            if let Some(inflight) = guard.as_mut() {
                inflight.remove(&ticket_id);
            }
        }
    }).ok();
}
