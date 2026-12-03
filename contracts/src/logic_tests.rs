use super::*;

fn class(quantity: u32, cap: u16) -> Class {
    Class {
        event_id: [1; 32],
        class_id: [2; 32],
        face_price: 500_000,
        quantity,
        issued: 0,
        resale_allowed: cap > 0,
        cap_percent: cap,
        bump: 1,
    }
}

fn blank_ticket() -> Ticket {
    Ticket {
        class: Pubkey::new_unique(),
        seat: 0,
        mint: Pubkey::new_unique(),
        escrow: Pubkey::new_unique(),
        token_account: Pubkey::new_unique(),
        state: ISSUED,
        holder: Pubkey::default(),
        held_for: Pubkey::default(),
        hold_id: [0; 16],
        settled_hold: [0; 16],
        hold_origin: ORIGIN_NONE,
        listing_price: 0,
        primary_done: false,
        history_len: 0,
        history: [HistoryEntry::default(); HISTORY_LEN],
        bump: 1,
    }
}

#[test]
fn issues_each_seat_once() {
    let mut class = class(2, 110);
    note_issued(&mut class, 0).unwrap();
    assert_eq!(class.issued, 1);
    assert_eq!(note_issued(&mut class, 0), Err(Rule::SeatTaken));
    note_issued(&mut class, 1).unwrap();
    assert_eq!(note_issued(&mut class, 2), Err(Rule::SeatTaken));
}

#[test]
fn primary_sale_is_once_and_retry_safe() {
    let mut ticket = blank_ticket();
    let mint = ticket.mint;
    let buyer = Pubkey::new_unique();
    let other = Pubkey::new_unique();
    let hold = [7; 16];
    let dest = Pubkey::new_unique();
    hold_primary(&mut ticket, buyer, hold).unwrap();
    complete_primary(&mut ticket, buyer, hold, dest, 10).unwrap();
    assert_eq!(ticket.state, OWNED);
    assert_eq!(ticket.holder, buyer);
    assert_eq!(ticket.token_account, dest);
    assert_eq!(ticket.mint, mint);
    complete_primary(&mut ticket, buyer, hold, dest, 11).unwrap();
    assert_eq!(complete_primary(&mut ticket, other, hold, dest, 12), Err(Rule::SoldToOther));
    assert_eq!(hold_primary(&mut ticket, other, [8; 16]), Err(Rule::BadState));
}

#[test]
fn resale_uses_the_stored_price_against_the_current_cap() {
    let mut ticket = blank_ticket();
    let mint = ticket.mint;
    let seller = Pubkey::new_unique();
    let buyer = Pubkey::new_unique();
    ticket.state = OWNED;
    ticket.holder = seller;
    ticket.primary_done = true;
    assert_eq!(list_ticket(&mut ticket, seller, 550_001, 500_000, true, 110, 21), Err(Rule::BadPrice));
    list_ticket(&mut ticket, seller, 550_000, 500_000, true, 110, 20).unwrap();
    let hold = [9; 16];
    hold_resale(&mut ticket, buyer, hold).unwrap();
    let mut tightened = class(2, 100);
    tightened.face_price = 500_000;
    assert_eq!(
        complete_resale(&mut ticket, buyer, hold, Pubkey::new_unique(), tightened.face_price, true, 100, 30),
        Err(Rule::BadPrice)
    );
    assert_eq!(ticket.state, HELD);
    complete_resale(&mut ticket, buyer, hold, Pubkey::new_unique(), 500_000, true, 110, 31).unwrap();
    assert_eq!(ticket.holder, buyer);
    assert_eq!(ticket.mint, mint);
    assert_eq!(ticket.state, OWNED);
}

#[test]
fn cap_can_tighten_and_resale_cannot_return() {
    let mut class = class(1, 110);
    tighten(&mut class, Some(100)).unwrap();
    assert_eq!(class.cap_percent, 100);
    assert_eq!(tighten(&mut class, Some(110)), Err(Rule::CapRaised));
    tighten(&mut class, None).unwrap();
    assert!(!class.resale_allowed);
    assert_eq!(tighten(&mut class, Some(100)), Err(Rule::ResaleOff));
}

#[test]
fn redeem_is_terminal() {
    let mut ticket = blank_ticket();
    ticket.state = OWNED;
    ticket.holder = Pubkey::new_unique();
    redeem(&mut ticket, 40).unwrap();
    assert_eq!(ticket.state, REDEEMED);
    assert_eq!(redeem(&mut ticket, 41), Err(Rule::BadState));
    let holder = ticket.holder;
    assert_eq!(list_ticket(&mut ticket, holder, 1, 500_000, true, 110, 42), Err(Rule::WrongHolder));
}

#[test]
fn release_restores_the_previous_state() {
    let mut ticket = blank_ticket();
    let hold = [3; 16];
    hold_primary(&mut ticket, Pubkey::new_unique(), hold).unwrap();
    release_hold(&mut ticket, hold).unwrap();
    assert_eq!(ticket.state, ISSUED);

    ticket.state = OWNED;
    ticket.holder = Pubkey::new_unique();
    let holder = ticket.holder;
    list_ticket(&mut ticket, holder, 100, 100, true, 100, 1).unwrap();
    let seller = ticket.holder;
    let resale = [4; 16];
    hold_resale(&mut ticket, Pubkey::new_unique(), resale).unwrap();
    release_hold(&mut ticket, resale).unwrap();
    assert_eq!(ticket.state, LISTED);
    assert_eq!(ticket.holder, seller);
    assert_eq!(ticket.listing_price, 100);
}

#[test]
fn configure_rejects_a_cap_under_face() {
    assert_eq!(configure_class(500_000, 10, true, 99), Err(Rule::BadCap));
    configure_class(500_000, 10, false, 0).unwrap();
}

#[test]
fn a_seller_cannot_hold_their_own_listing() {
    let mut ticket = blank_ticket();
    let seller = Pubkey::new_unique();
    ticket.state = OWNED;
    ticket.holder = seller;
    ticket.primary_done = true;
    list_ticket(&mut ticket, seller, 100, 100, true, 100, 1).unwrap();
    assert_eq!(hold_resale(&mut ticket, seller, [5; 16]), Err(Rule::BadState));
    assert_eq!(ticket.state, LISTED);
}

#[test]
fn reads_the_stored_ticket_state() {
    use anchor_lang::AccountSerialize;
    let mut ticket = blank_ticket();
    ticket.state = LISTED;
    ticket.hold_id = [9; 16];
    let mut data = Vec::new();
    ticket.try_serialize(&mut data).unwrap();
    assert_eq!(stored_ticket(&data), Some((LISTED, [9; 16])));
}
