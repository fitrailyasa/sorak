use chrono::{Duration, SecondsFormat, Utc};
use crate::db::{params, Connection, OptionalExtension};
use sorak::state::{self, escrow_pda, token_pda};

use crate::chain::{self, person_key};

#[derive(Clone)]
struct Special {
    state: &'static str,
    holder: Option<&'static str>,
    held_for: Option<&'static str>,
    listing_price: Option<i64>,
    hold_id: Option<&'static str>,
}

fn at(hours: i64) -> String {
    (Utc::now() + Duration::hours(hours)).to_rfc3339_opts(SecondsFormat::Millis, true)
}

fn addresses(event_id: &str, class_id: &str, seat: u32, holder: Option<&str>) -> (String, String, String) {
    let class = state::class_pda(&chain::id_seed("event", event_id), &chain::id_seed("class", class_id)).0;
    let mint = state::mint_pda(&class, seat).0;
    let escrow = escrow_pda(&mint).0;
    let token = match holder {
        Some(id) => token_pda(&person_key(id), &mint).0,
        None => escrow,
    };
    (mint.to_string(), escrow.to_string(), token.to_string())
}

pub fn apply(conn: &Connection) -> crate::db::Result<()> {
    let yesterday = at(-30);
    let tx = conn.unchecked_transaction()?;
    people(&tx)?;
    events(&tx)?;
    classes(&tx)?;
    tickets(&tx, &yesterday)?;
    tx.execute(
        "INSERT INTO holds (id, person_id, class_id, amount, status, kind, expires_at, ticket_ids) VALUES (?1,?2,?3,?4,'confirming','primary',?5,?6)",
        params!["hold-confirm-sari", "p-sari", "cls-konser-reguler", 500_000_i64, at(24), "[\"SRK-1007\"]"],
    )?;
    tx.execute(
        "INSERT INTO payments (id, hold_id, amount, status, created_at) VALUES ('pay-confirm-sari','hold-confirm-sari',500000,'confirming',?1)",
        params![yesterday],
    )?;
    for (id, class_id, outcome, requested, allowed, group) in [
        ("a1", "cls-konser-reguler", "step-up", 2_i64, 2_i64, Some("g-step")),
        ("a2", "cls-konser-reguler", "step-up", 2, 2, Some("g-step")),
        ("a3", "cls-konser-vip", "step-up", 1, 1, Some("g-step")),
        ("a4", "cls-konser-reguler", "limit", 4, 1, Some("g-cap")),
        ("a5", "cls-konser-reguler", "allow", 1, 1, None),
        ("a6", "cls-konser-reguler", "allow", 2, 2, None),
    ] {
        tx.execute(
            "INSERT INTO attempts (id, person_id, class_id, requested_quantity, outcome, allowed_quantity, group_id, time) VALUES (?1,'p-wira',?2,?3,?4,?5,?6,?7)",
            params![id, class_id, requested, outcome, allowed, group, yesterday],
        )?;
    }
    logins(&tx)?;
    tx.commit()?;
    Ok(())
}

pub fn logins(conn: &Connection) -> crate::db::Result<()> {
    for (id, email, phone, name, role) in [
        ("p-login-admin", "admin@admin.com", "081900000001", "Admin", "admin"),
        ("p-studio", "organizer@admin.com", "081222222222", "Studio Laut", "organizer"),
        ("p-raka", "door@admin.com", "081333333333", "Raka", "door"),
        ("p-login-user", "user@user.com", "081900000004", "Buyer", "buyer"),
    ] {
        let existing_email: i64 = conn.query_row("SELECT COUNT(*) FROM people WHERE email = ?1", params![email], |row| row.get(0))?;
        if existing_email > 0 {
            continue;
        }
        let hash = crate::otp::hash_password("password");
        let by_phone: Option<String> = conn.query_row("SELECT id FROM people WHERE phone = ?1", params![phone], |row| row.get(0)).optional()?;
        if let Some(existing_id) = by_phone {
            conn.execute(
                "UPDATE people SET email = ?1, email_verified = 1, phone_verified = 1, password_hash = IF(password_hash IS NULL OR password_hash = '', ?2, password_hash) WHERE id = ?3",
                params![email, hash, existing_id],
            )?;
            continue;
        }
        conn.execute(
            "INSERT INTO people (id, phone, display_name, identity_verified, step_up, roles, email, email_verified, phone_verified, password_hash) VALUES (?1,?2,?3,1,0,?4,?5,1,1,?6)",
            params![id, phone, name, role, email, hash],
        )?;
    }
    Ok(())
}

fn people(conn: &Connection) -> crate::db::Result<()> {
    for (id, phone, name, roles, identity) in [
        ("p-sari", "081111111111", "Sari Melati", "buyer", 1),
        ("p-studio", "081222222222", "Studio Laut", "organizer", 1),
        ("p-raka", "081333333333", "Raka", "door", 1),
        ("p-dewi", "081444444444", "Dewi", "buyer", 1),
        ("p-tamu", "081555555555", "Guest", "buyer", 0),
        ("p-wira", "081666666699", "Wira", "buyer", 1),
        ("p-andi", "081777777777", "Andi", "buyer", 1),
        ("p-lain", "080000000000", "Another buyer", "buyer", 1),
    ] {
        conn.execute(
            "INSERT INTO people (id, phone, display_name, identity_verified, step_up, roles) VALUES (?1,?2,?3,?4,0,?5)",
            params![id, phone, name, identity, roles],
        )?;
    }
    Ok(())
}

fn events(conn: &Connection) -> crate::db::Result<()> {
    for (id, name, description, venue, start, end, door, artwork, sale_open, sale_close) in [
        ("konser-utara", "Konser Utara", "On sale. Regular and VIP categories, plus one resale listing.", "Gelora Utara", at(24 * 20), at(24 * 20 + 3), at(24 * 20 - 1), "Black and white poster", at(-24 * 10), at(24 * 18)),
        ("seminar-pagi", "Seminar Pagi", "Sale has not opened.", "Aula Kampus", at(24 * 14), at(24 * 14 + 3), at(24 * 14 - 1), "", at(24 * 7), at(24 * 13)),
        ("festival-selatan", "Festival Selatan", "The main allotment is gone. One ticket is still listed under the cap.", "Lapangan Selatan", at(24 * 4), at(24 * 4 + 6), at(24 * 4 - 1), "", at(-24 * 20), at(-24 * 2)),
        ("turnamen-kampus", "Turnamen Kampus", "Doors are open. Sari's ticket code can be scanned.", "Gor Kampus", at(-1), at(4), at(-2), "", at(-24 * 5), at(-3)),
        ("pameran-lama", "Pameran Lama", "This event has ended.", "Galeri Kota", at(-48), at(-40), at(-49), "", at(-24 * 20), at(-24 * 4)),
    ] {
        conn.execute(
            "INSERT INTO events (id, organizer_id, name, description, venue, start_at, end_at, door_time, artwork, sale_open, sale_close, status) VALUES (?1,'p-studio',?2,?3,?4,?5,?6,?7,?8,?9,?10,'published')",
            params![id, name, description, venue, start, end, door, artwork, sale_open, sale_close],
        )?;
    }
    Ok(())
}

fn classes(conn: &Connection) -> crate::db::Result<()> {
    for (id, event_id, name, quantity, face, limit, resale, cap) in [
        ("cls-konser-reguler", "konser-utara", "Regular", 100_i64, 500_000_i64, 4_i64, 1_i64, Some(110_i64)),
        ("cls-konser-vip", "konser-utara", "VIP", 20, 1_000_000, 2, 1, Some(110)),
        ("cls-seminar", "seminar-pagi", "General", 40, 150_000, 2, 1, Some(110)),
        ("cls-festival", "festival-selatan", "Festival", 20, 350_000, 2, 1, Some(110)),
        ("cls-turnamen", "turnamen-kampus", "Student", 30, 100_000, 2, 0, None),
        ("cls-pameran", "pameran-lama", "Entry", 10, 75_000, 4, 1, Some(110)),
    ] {
        conn.execute(
            "INSERT INTO classes (id, event_id, name, quantity, face_price, per_person_limit, resale_allowed, cap_percent, issued_count) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?4)",
            params![id, event_id, name, quantity, face, limit, resale, cap],
        )?;
    }
    Ok(())
}

fn tickets(conn: &Connection, yesterday: &str) -> crate::db::Result<()> {
    let mut konser = vec![Special { state: "issued", holder: None, held_for: None, listing_price: None, hold_id: None }; 100];
    for seat in 0..4 {
        konser[seat] = owned("p-dewi");
    }
    konser[4] = owned("p-sari");
    konser[5] = listed("p-sari", 550_000);
    konser[6] = Special { state: "held", holder: None, held_for: Some("p-sari"), listing_price: None, hold_id: Some("hold-confirm-sari") };
    for seat in 7..20 {
        konser[seat] = owned("p-lain");
    }
    issue(conn, "konser-utara", "cls-konser-reguler", "SRK-1", &konser, yesterday)?;

    issue(conn, "konser-utara", "cls-konser-vip", "SRK-2", &vec![issued(); 20], yesterday)?;
    issue(conn, "seminar-pagi", "cls-seminar", "SRK-3", &vec![issued(); 40], yesterday)?;

    let mut festival = vec![owned("p-lain"); 20];
    festival[0] = listed("p-andi", 360_000);
    issue(conn, "festival-selatan", "cls-festival", "SRK-4", &festival, yesterday)?;

    let mut turnamen = vec![issued(); 30];
    turnamen[0] = owned("p-sari");
    issue(conn, "turnamen-kampus", "cls-turnamen", "SRK-5", &turnamen, yesterday)?;

    let mut pameran = vec![redeemed("p-lain"); 10];
    pameran[0] = redeemed("p-sari");
    issue(conn, "pameran-lama", "cls-pameran", "SRK-6", &pameran, yesterday)?;
    Ok(())
}

fn issued() -> Special {
    Special { state: "issued", holder: None, held_for: None, listing_price: None, hold_id: None }
}

fn owned(holder: &'static str) -> Special {
    Special { state: "owned", holder: Some(holder), held_for: None, listing_price: None, hold_id: None }
}

fn listed(holder: &'static str, price: i64) -> Special {
    Special { state: "listed", holder: Some(holder), held_for: None, listing_price: Some(price), hold_id: None }
}

fn redeemed(holder: &'static str) -> Special {
    Special { state: "redeemed", holder: Some(holder), held_for: None, listing_price: None, hold_id: None }
}

fn issue(conn: &Connection, event_id: &str, class_id: &str, prefix: &str, seats: &[Special], yesterday: &str) -> crate::db::Result<()> {
    for (index, special) in seats.iter().enumerate() {
        let number = format!("{prefix}{:03}", index + 1);
        let seat = index as u32;
        let token_holder = if matches!(special.state, "owned" | "listed" | "redeemed") { special.holder } else { None };
        let (mint, escrow, token) = addresses(event_id, class_id, seat, token_holder);
        let class_key = state::class_pda(&chain::id_seed("event", event_id), &chain::id_seed("class", class_id)).0;
        let chain_address = state::ticket_pda(&class_key, seat).0.to_string();
        let origin: i64 = if special.state == "held" { 1 } else { 0 };
        let primary_done: i64 = if matches!(special.state, "owned" | "listed" | "redeemed") { 1 } else { 0 };
        conn.execute(
            "INSERT INTO tickets (id, ticket_number, class_id, event_id, seat, state, holder_id, held_for_id, mint_address, escrow_address, token_account, listing_price, hold_id, hold_origin, primary_done, chain_address) VALUES (?1,?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15)",
            params![number, class_id, event_id, seat, special.state, special.holder, special.held_for, mint, escrow, token, special.listing_price, special.hold_id, origin, primary_done, chain_address],
        )?;
        history(conn, &number, "issued", yesterday, "Issued when the event was published.")?;
        if matches!(special.state, "owned" | "listed" | "redeemed") {
            history(conn, &number, "purchased", yesterday, "The first purchase is recorded.")?;
        }
        if special.state == "listed" {
            history(conn, &number, "listed", yesterday, &format!("Listed for resale at {}.", special.listing_price.unwrap_or(0)))?;
        }
        if special.state == "redeemed" {
            history(conn, &number, "redeemed", yesterday, "The ticket was used to enter.")?;
        }
        if special.state == "held" {
            history(conn, &number, "purchased", yesterday, "Payment was received. Ownership is still being recorded.")?;
        }
    }
    Ok(())
}

fn history(conn: &Connection, ticket_id: &str, kind: &str, time: &str, summary: &str) -> crate::db::Result<()> {
    conn.execute(
        "INSERT INTO history (id, ticket_id, type, time, summary) VALUES (?1,?2,?3,?4,?5)",
        params![format!("{ticket_id}-{kind}"), ticket_id, kind, time, summary],
    )?;
    Ok(())
}
