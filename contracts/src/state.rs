use anchor_lang::prelude::*;

pub const ISSUED: u8 = 0;
pub const HELD: u8 = 1;
pub const OWNED: u8 = 2;
pub const LISTED: u8 = 3;
pub const REDEEMED: u8 = 4;

pub const ORIGIN_NONE: u8 = 0;
pub const ORIGIN_PRIMARY: u8 = 1;
pub const ORIGIN_RESALE: u8 = 2;

pub const HISTORY_ISSUED: u8 = 1;
pub const HISTORY_PURCHASED: u8 = 2;
pub const HISTORY_LISTED: u8 = 3;
pub const HISTORY_RESALE: u8 = 4;
pub const HISTORY_REDEEMED: u8 = 5;
pub const HISTORY_LEN: usize = 12;

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    pub hot_key: Pubkey,
    pub delegate_bump: u8,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Class {
    pub event_id: [u8; 32],
    pub class_id: [u8; 32],
    pub face_price: u64,
    pub quantity: u32,
    pub issued: u32,
    pub resale_allowed: bool,
    pub cap_percent: u16,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, InitSpace, Default)]
pub struct HistoryEntry {
    pub kind: u8,
    pub actor: Pubkey,
    pub price: u64,
    pub time: i64,
}

#[account]
#[derive(InitSpace)]
pub struct Ticket {
    pub class: Pubkey,
    pub seat: u32,
    pub mint: Pubkey,
    pub escrow: Pubkey,
    pub token_account: Pubkey,
    pub state: u8,
    pub holder: Pubkey,
    pub held_for: Pubkey,
    pub hold_id: [u8; 16],
    pub settled_hold: [u8; 16],
    pub hold_origin: u8,
    pub listing_price: u64,
    pub primary_done: bool,
    pub history_len: u8,
    pub history: [HistoryEntry; HISTORY_LEN],
    pub bump: u8,
}

pub fn stored_ticket(data: &[u8]) -> Option<(u8, [u8; 16])> {
    const STATE: usize = 8 + 32 + 4 + 32 + 32 + 32;
    const HOLD: usize = STATE + 1 + 32 + 32;
    if data.len() < HOLD + 16 {
        return None;
    }
    let mut hold_id = [0; 16];
    hold_id.copy_from_slice(&data[HOLD..HOLD + 16]);
    Some((data[STATE], hold_id))
}

#[error_code]
pub enum SorakError {
    #[msg("Quantity must be from 1 to 5000.")]
    BadQuantity,
    #[msg("Face price must be from 1 to 100000000.")]
    BadFace,
    #[msg("Resale cap must be from 100 to 1000 percent, or resale must be off.")]
    BadCap,
    #[msg("This seat was already issued.")]
    SeatTaken,
    #[msg("The ticket is not in the required state.")]
    BadState,
    #[msg("This hold does not match the ticket.")]
    WrongHold,
    #[msg("The holder does not match.")]
    WrongHolder,
    #[msg("Another holder already owns this ticket.")]
    SoldToOther,
    #[msg("The listing price is above the current cap.")]
    BadPrice,
    #[msg("Resale is off for this class and cannot be turned back on.")]
    ResaleOff,
    #[msg("The resale cap cannot be loosened.")]
    CapRaised,
    #[msg("Arithmetic overflow.")]
    Overflow,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Rule {
    BadQuantity,
    BadFace,
    BadCap,
    SeatTaken,
    BadState,
    WrongHold,
    WrongHolder,
    SoldToOther,
    BadPrice,
    ResaleOff,
    CapRaised,
    Overflow,
}

impl From<Rule> for SorakError {
    fn from(rule: Rule) -> Self {
        match rule {
            Rule::BadQuantity => SorakError::BadQuantity,
            Rule::BadFace => SorakError::BadFace,
            Rule::BadCap => SorakError::BadCap,
            Rule::SeatTaken => SorakError::SeatTaken,
            Rule::BadState => SorakError::BadState,
            Rule::WrongHold => SorakError::WrongHold,
            Rule::WrongHolder => SorakError::WrongHolder,
            Rule::SoldToOther => SorakError::SoldToOther,
            Rule::BadPrice => SorakError::BadPrice,
            Rule::ResaleOff => SorakError::ResaleOff,
            Rule::CapRaised => SorakError::CapRaised,
            Rule::Overflow => SorakError::Overflow,
        }
    }
}

impl From<Rule> for Error {
    fn from(rule: Rule) -> Self {
        SorakError::from(rule).into()
    }
}

pub fn max_resale(face_price: u64, cap_percent: u16) -> std::result::Result<u64, Rule> {
    face_price
        .checked_mul(u64::from(cap_percent))
        .map(|product| product / 100)
        .ok_or(Rule::Overflow)
}

pub fn configure_class(face_price: u64, quantity: u32, resale_allowed: bool, cap_percent: u16) -> std::result::Result<(), Rule> {
    if !(1..=5_000).contains(&quantity) {
        return Err(Rule::BadQuantity);
    }
    if !(1..=100_000_000).contains(&face_price) {
        return Err(Rule::BadFace);
    }
    if resale_allowed {
        if !(100..=1_000).contains(&cap_percent) {
            return Err(Rule::BadCap);
        }
    } else if cap_percent != 0 {
        return Err(Rule::BadCap);
    }
    Ok(())
}

pub fn note_issued(class: &mut Class, seat: u32) -> std::result::Result<(), Rule> {
    if seat != class.issued || class.issued >= class.quantity {
        return Err(Rule::SeatTaken);
    }
    class.issued += 1;
    Ok(())
}

pub fn tighten(class: &mut Class, next: Option<u16>) -> std::result::Result<(), Rule> {
    if !class.resale_allowed {
        return Err(Rule::ResaleOff);
    }
    match next {
        None => class.resale_allowed = false,
        Some(percent) => {
            if percent < 100 || percent > class.cap_percent {
                return Err(Rule::CapRaised);
            }
            class.cap_percent = percent;
        }
    }
    Ok(())
}

pub fn remember(ticket: &mut Ticket, kind: u8, actor: Pubkey, price: u64, time: i64) {
    let entry = HistoryEntry { kind, actor, price, time };
    if (ticket.history_len as usize) < HISTORY_LEN {
        ticket.history[ticket.history_len as usize] = entry;
        ticket.history_len += 1;
        return;
    }
    ticket.history.copy_within(1.., 0);
    ticket.history[HISTORY_LEN - 1] = entry;
}

pub fn hold_primary(ticket: &mut Ticket, buyer: Pubkey, hold_id: [u8; 16]) -> std::result::Result<(), Rule> {
    if ticket.state != ISSUED {
        return Err(Rule::BadState);
    }
    ticket.state = HELD;
    ticket.hold_origin = ORIGIN_PRIMARY;
    ticket.held_for = buyer;
    ticket.hold_id = hold_id;
    Ok(())
}

pub fn hold_resale(ticket: &mut Ticket, buyer: Pubkey, hold_id: [u8; 16]) -> std::result::Result<(), Rule> {
    if ticket.state != LISTED || ticket.holder == buyer {
        return Err(Rule::BadState);
    }
    ticket.state = HELD;
    ticket.hold_origin = ORIGIN_RESALE;
    ticket.held_for = buyer;
    ticket.hold_id = hold_id;
    Ok(())
}

pub fn release_hold(ticket: &mut Ticket, hold_id: [u8; 16]) -> std::result::Result<(), Rule> {
    if ticket.state != HELD || ticket.hold_id != hold_id {
        return Err(Rule::WrongHold);
    }
    match ticket.hold_origin {
        ORIGIN_PRIMARY => {
            ticket.state = ISSUED;
            ticket.held_for = Pubkey::default();
            ticket.hold_origin = ORIGIN_NONE;
            ticket.hold_id = [0; 16];
        }
        ORIGIN_RESALE => {
            ticket.state = LISTED;
            ticket.held_for = Pubkey::default();
            ticket.hold_origin = ORIGIN_NONE;
            ticket.hold_id = [0; 16];
        }
        _ => return Err(Rule::BadState),
    }
    Ok(())
}

pub fn complete_primary(ticket: &mut Ticket, buyer: Pubkey, hold_id: [u8; 16], destination: Pubkey, time: i64) -> std::result::Result<(), Rule> {
    if ticket.state == OWNED && ticket.holder == buyer && ticket.settled_hold == hold_id {
        return Ok(());
    }
    if ticket.primary_done {
        return Err(Rule::SoldToOther);
    }
    if ticket.state != HELD || ticket.hold_origin != ORIGIN_PRIMARY || ticket.held_for != buyer || ticket.hold_id != hold_id {
        return Err(Rule::WrongHold);
    }
    ticket.state = OWNED;
    ticket.holder = buyer;
    ticket.held_for = Pubkey::default();
    ticket.hold_origin = ORIGIN_NONE;
    ticket.primary_done = true;
    ticket.settled_hold = hold_id;
    ticket.token_account = destination;
    remember(ticket, HISTORY_PURCHASED, buyer, 0, time);
    Ok(())
}

pub fn list_ticket(ticket: &mut Ticket, seller: Pubkey, price: u64, face_price: u64, resale_allowed: bool, cap_percent: u16, time: i64) -> std::result::Result<(), Rule> {
    if ticket.state != OWNED || ticket.holder != seller {
        return Err(Rule::WrongHolder);
    }
    if !resale_allowed {
        return Err(Rule::ResaleOff);
    }
    let ceiling = max_resale(face_price, cap_percent)?;
    if price < 1 || price > ceiling {
        return Err(Rule::BadPrice);
    }
    ticket.state = LISTED;
    ticket.listing_price = price;
    remember(ticket, HISTORY_LISTED, seller, price, time);
    Ok(())
}

pub fn cancel_listing(ticket: &mut Ticket, seller: Pubkey) -> std::result::Result<(), Rule> {
    if ticket.holder != seller {
        return Err(Rule::WrongHolder);
    }
    if ticket.state != LISTED {
        return Err(Rule::BadState);
    }
    ticket.state = OWNED;
    ticket.listing_price = 0;
    Ok(())
}

pub fn complete_resale(
    ticket: &mut Ticket,
    buyer: Pubkey,
    hold_id: [u8; 16],
    destination: Pubkey,
    face_price: u64,
    resale_allowed: bool,
    cap_percent: u16,
    time: i64,
) -> std::result::Result<(), Rule> {
    if ticket.state == OWNED && ticket.holder == buyer && ticket.settled_hold == hold_id {
        return Ok(());
    }
    if ticket.state == OWNED && ticket.settled_hold == hold_id {
        return Err(Rule::SoldToOther);
    }
    if ticket.state != HELD || ticket.hold_origin != ORIGIN_RESALE || ticket.held_for != buyer || ticket.hold_id != hold_id {
        return Err(Rule::WrongHold);
    }
    if !resale_allowed {
        return Err(Rule::ResaleOff);
    }
    let ceiling = max_resale(face_price, cap_percent)?;
    if ticket.listing_price > ceiling {
        return Err(Rule::BadPrice);
    }
    let price = ticket.listing_price;
    ticket.state = OWNED;
    ticket.holder = buyer;
    ticket.held_for = Pubkey::default();
    ticket.hold_origin = ORIGIN_NONE;
    ticket.settled_hold = hold_id;
    ticket.listing_price = 0;
    ticket.token_account = destination;
    remember(ticket, HISTORY_RESALE, buyer, price, time);
    Ok(())
}

pub fn redeem(ticket: &mut Ticket, time: i64) -> std::result::Result<(), Rule> {
    if ticket.state != OWNED {
        return Err(Rule::BadState);
    }
    let holder = ticket.holder;
    ticket.state = REDEEMED;
    remember(ticket, HISTORY_REDEEMED, holder, 0, time);
    Ok(())
}

pub fn config_pda() -> (Pubkey, u8) {
    Pubkey::find_program_address(&[b"config"], &crate::ID)
}

pub fn delegate_pda() -> (Pubkey, u8) {
    Pubkey::find_program_address(&[b"delegate"], &crate::ID)
}

pub fn class_pda(event_id: &[u8; 32], class_id: &[u8; 32]) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[b"class", event_id, class_id], &crate::ID)
}

pub fn ticket_pda(class: &Pubkey, seat: u32) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[b"ticket", class.as_ref(), &seat.to_le_bytes()], &crate::ID)
}

pub fn mint_pda(class: &Pubkey, seat: u32) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[b"mint", class.as_ref(), &seat.to_le_bytes()], &crate::ID)
}

pub fn escrow_pda(mint: &Pubkey) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[b"escrow", mint.as_ref()], &crate::ID)
}

pub fn holder_pda(person: &[u8; 32]) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[b"holder", person], &crate::ID)
}

pub fn token_pda(holder: &Pubkey, mint: &Pubkey) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[b"token", holder.as_ref(), mint.as_ref()], &crate::ID)
}

pub fn vault_pda(event_id: &[u8; 32]) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[b"vault", event_id], &crate::ID)
}

#[cfg(test)]
#[path = "logic_tests.rs"]
mod logic_tests;
