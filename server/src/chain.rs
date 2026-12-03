use axum::http::StatusCode;
use sha2::{Digest, Sha256};
use sorak::state::{
    self, configure_class, holder_pda, max_resale, Class, Ticket, HISTORY_LEN, ISSUED, ORIGIN_NONE,
};
use sorak::Pubkey;

use crate::error::ApiError;

pub fn id_seed(prefix: &str, id: &str) -> [u8; 32] {
    let digest = Sha256::digest(format!("{prefix}:{id}").as_bytes());
    let mut out = [0; 32];
    out.copy_from_slice(&digest);
    out
}

pub fn hold_seed(id: &str) -> [u8; 16] {
    let digest = Sha256::digest(id.as_bytes());
    let mut out = [0; 16];
    out.copy_from_slice(&digest[..16]);
    out
}

pub fn person_key(person_id: &str) -> Pubkey {
    holder_pda(&id_seed("person", person_id)).0
}

pub fn map_rule(rule: state::Rule) -> ApiError {
    let message = match rule {
        state::Rule::BadQuantity => "Ticket quantity must be 1 to 5000.",
        state::Rule::BadFace => "The price is not valid.",
        state::Rule::BadCap => "The resale cap is required, from 100% to 1000% of the face price.",
        state::Rule::SeatTaken => "Tickets for this category are already issued.",
        state::Rule::BadState => "This ticket cannot be changed.",
        state::Rule::WrongHold => "This checkout is no longer valid.",
        state::Rule::WrongHolder => "This ticket is not yours.",
        state::Rule::SoldToOther => "Someone else already holds this ticket.",
        state::Rule::BadPrice => "The price is above the resale cap.",
        state::Rule::ResaleOff => "This category does not allow resale.",
        state::Rule::CapRaised => "The resale cap cannot be raised.",
        state::Rule::Overflow => "The price is not valid.",
    };
    ApiError::new(StatusCode::CONFLICT, message)
}

pub fn check_class(face_price: u64, quantity: u32, resale_allowed: bool, cap_percent: u16) -> Result<(), ApiError> {
    configure_class(face_price, quantity, resale_allowed, cap_percent).map_err(map_rule)
}

pub fn blank_ticket(class: Pubkey, seat: u32, mint: Pubkey, escrow: Pubkey) -> Ticket {
    Ticket {
        class,
        seat,
        mint,
        escrow,
        token_account: escrow,
        state: ISSUED,
        holder: Pubkey::default(),
        held_for: Pubkey::default(),
        hold_id: [0; 16],
        settled_hold: [0; 16],
        hold_origin: ORIGIN_NONE,
        listing_price: 0,
        primary_done: false,
        history_len: 0,
        history: [state::HistoryEntry::default(); HISTORY_LEN],
        bump: 0,
    }
}

pub fn class_account(event_id: &str, class_id: &str, face_price: u64, quantity: u32, issued: u32, resale_allowed: bool, cap_percent: u16) -> Class {
    Class {
        event_id: id_seed("event", event_id),
        class_id: id_seed("class", class_id),
        face_price,
        quantity,
        issued,
        resale_allowed,
        cap_percent,
        bump: 0,
    }
}

pub fn ceiling(face_price: u64, cap_percent: u16) -> Result<u64, ApiError> {
    max_resale(face_price, cap_percent).map_err(map_rule)
}
