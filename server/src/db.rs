use std::cell::{Cell, RefCell};
use std::ops::Deref;

use mysql::prelude::Queryable;
use mysql::{Params, Value};

#[derive(Debug)]
pub enum Error {
    Message(String),
    Missing,
}

impl std::fmt::Display for Error {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Error::Message(text) => formatter.write_str(text),
            Error::Missing => formatter.write_str("no rows"),
        }
    }
}

pub type Result<T> = std::result::Result<T, Error>;

pub trait OptionalExtension<T> {
    fn optional(self) -> Result<Option<T>>;
}

impl<T> OptionalExtension<T> for Result<T> {
    fn optional(self) -> Result<Option<T>> {
        match self {
            Ok(value) => Ok(Some(value)),
            Err(Error::Missing) => Ok(None),
            Err(error) => Err(error),
        }
    }
}

pub struct SqlParams(pub Vec<Value>);

impl SqlParams {
    pub fn new() -> Self {
        Self(Vec::new())
    }

    pub fn push(&mut self, value: &impl IntoSql) {
        self.0.push(value.into_sql());
    }
}

pub trait IntoSql {
    fn into_sql(&self) -> Value;
}

impl IntoSql for String {
    fn into_sql(&self) -> Value {
        Value::Bytes(self.as_bytes().to_vec())
    }
}

impl IntoSql for str {
    fn into_sql(&self) -> Value {
        Value::Bytes(self.as_bytes().to_vec())
    }
}

impl IntoSql for i64 {
    fn into_sql(&self) -> Value {
        Value::Int(*self)
    }
}

impl IntoSql for i32 {
    fn into_sql(&self) -> Value {
        Value::Int(i64::from(*self))
    }
}

impl IntoSql for u32 {
    fn into_sql(&self) -> Value {
        Value::Int(i64::from(*self))
    }
}

impl IntoSql for u8 {
    fn into_sql(&self) -> Value {
        Value::Int(i64::from(*self))
    }
}

impl IntoSql for Option<i64> {
    fn into_sql(&self) -> Value {
        match self {
            Some(value) => Value::Int(*value),
            None => Value::NULL,
        }
    }
}

impl IntoSql for Option<String> {
    fn into_sql(&self) -> Value {
        match self {
            Some(value) => Value::Bytes(value.as_bytes().to_vec()),
            None => Value::NULL,
        }
    }
}

impl IntoSql for Option<&str> {
    fn into_sql(&self) -> Value {
        match self {
            Some(value) => Value::Bytes(value.as_bytes().to_vec()),
            None => Value::NULL,
        }
    }
}

impl<T: IntoSql + ?Sized> IntoSql for &T {
    fn into_sql(&self) -> Value {
        (*self).into_sql()
    }
}

#[macro_export]
macro_rules! params {
    () => {
        $crate::db::SqlParams::new()
    };
    ($($value:expr),+ $(,)?) => {{
        let mut items = $crate::db::SqlParams::new();
        $(items.push(&$value);)+
        items
    }};
}

pub use crate::params;

pub struct Row {
    values: Vec<Value>,
}

impl Row {
    pub fn get<T: FromSql>(&self, index: usize) -> Result<T> {
        let value = self.values.get(index).cloned().unwrap_or(Value::NULL);
        T::from_sql(value)
    }
}

pub trait FromSql: Sized {
    fn from_sql(value: Value) -> Result<Self>;
}

impl FromSql for String {
    fn from_sql(value: Value) -> Result<Self> {
        match value {
            Value::Bytes(bytes) => String::from_utf8(bytes).map_err(|error| Error::Message(error.to_string())),
            Value::NULL => Ok(String::new()),
            Value::Int(number) => Ok(number.to_string()),
            Value::UInt(number) => Ok(number.to_string()),
            other => Err(Error::Message(format!("kolom bukan teks: {other:?}"))),
        }
    }
}

impl FromSql for i64 {
    fn from_sql(value: Value) -> Result<Self> {
        match value {
            Value::Int(number) => Ok(number),
            Value::UInt(number) => Ok(number as i64),
            Value::Bytes(bytes) => String::from_utf8_lossy(&bytes).parse().map_err(|_| Error::Message("kolom bukan angka".into())),
            other => Err(Error::Message(format!("kolom bukan angka: {other:?}"))),
        }
    }
}

impl FromSql for Option<String> {
    fn from_sql(value: Value) -> Result<Self> {
        match value {
            Value::NULL => Ok(None),
            other => String::from_sql(other).map(|text| if text.is_empty() { None } else { Some(text) }),
        }
    }
}

impl FromSql for Option<i64> {
    fn from_sql(value: Value) -> Result<Self> {
        match value {
            Value::NULL => Ok(None),
            other => i64::from_sql(other).map(Some),
        }
    }
}

pub struct Connection {
    conn: RefCell<mysql::Conn>,
}

pub struct Statement<'a> {
    conn: &'a Connection,
    sql: String,
}

pub struct MappedRows<T> {
    items: std::vec::IntoIter<Result<T>>,
}

impl<T> Iterator for MappedRows<T> {
    type Item = Result<T>;

    fn next(&mut self) -> Option<Self::Item> {
        self.items.next()
    }
}

pub struct Transaction<'a> {
    conn: &'a Connection,
    open: Cell<bool>,
}

impl Deref for Transaction<'_> {
    type Target = Connection;

    fn deref(&self) -> &Self::Target {
        self.conn
    }
}

impl Drop for Transaction<'_> {
    fn drop(&mut self) {
        if self.open.get() {
            let _ = self.conn.conn.borrow_mut().query_drop("ROLLBACK");
            self.open.set(false);
        }
    }
}

impl Transaction<'_> {
    pub fn commit(self) -> Result<()> {
        self.conn.conn.borrow_mut().query_drop("COMMIT").map_err(mysql_err)?;
        self.open.set(false);
        Ok(())
    }
}

impl Connection {
    pub fn execute(&self, sql: &str, params: SqlParams) -> Result<usize> {
        let (sql, params) = bind(sql, params)?;
        let mut conn = self.conn.borrow_mut();
        conn.exec_drop(sql, Params::Positional(params)).map_err(mysql_err)?;
        Ok(conn.affected_rows() as usize)
    }

    pub fn query_row<T, F>(&self, sql: &str, params: SqlParams, map: F) -> Result<T>
    where
        F: FnOnce(&Row) -> Result<T>,
    {
        let rows = self.fetch(sql, params)?;
        if rows.len() != 1 {
            return Err(if rows.is_empty() { Error::Missing } else { Error::Message("The query returned more than one row.".into()) });
        }
        map(&rows[0])
    }

    pub fn prepare(&self, sql: &str) -> Result<Statement<'_>> {
        Ok(Statement { conn: self, sql: sql.to_string() })
    }

    pub fn unchecked_transaction(&self) -> Result<Transaction<'_>> {
        self.conn.borrow_mut().query_drop("START TRANSACTION").map_err(mysql_err)?;
        Ok(Transaction { conn: self, open: Cell::new(true) })
    }

    pub fn ping(&self) -> Result<()> {
        self.conn.borrow_mut().ping().map_err(mysql_err)
    }

    pub fn execute_batch(&self, sql: &str) -> Result<()> {
        for statement in sql.split(';') {
            let statement = statement.trim();
            if statement.is_empty() {
                continue;
            }
            self.conn.borrow_mut().query_drop(statement).map_err(mysql_err)?;
        }
        Ok(())
    }

    fn fetch(&self, sql: &str, params: SqlParams) -> Result<Vec<Row>> {
        let (sql, params) = bind(sql, params)?;
        let mut conn = self.conn.borrow_mut();
        let rows: Vec<mysql::Row> = conn.exec(sql, Params::Positional(params)).map_err(mysql_err)?;
        Ok(rows
            .into_iter()
            .map(|row| Row {
                values: (0..row.len()).map(|index| {
                    let value: Option<Value> = row.get(index);
                    value.unwrap_or(Value::NULL)
                }).collect(),
            })
            .collect())
    }
}

impl Statement<'_> {
    pub fn query_map<T, F>(&self, params: SqlParams, mut map: F) -> Result<MappedRows<T>>
    where
        F: FnMut(&Row) -> Result<T>,
    {
        let rows = self.conn.fetch(&self.sql, params)?;
        let items = rows.into_iter().map(|row| map(&row)).collect::<Vec<_>>();
        Ok(MappedRows { items: items.into_iter() })
    }
}

fn ignore_duplicate(result: std::result::Result<(), mysql::Error>) -> Result<()> {
    if let Err(error) = result {
        let text = error.to_string();
        if !text.contains("1060") && !text.to_lowercase().contains("duplicate") {
            return Err(mysql_err(error));
        }
    }
    Ok(())
}

pub fn open(url: &str) -> Result<Connection> {
    let (server, name) = split_database(url)?;
    let mut bootstrap = mysql::Conn::new(mysql::Opts::from_url(&server).map_err(mysql_err)?).map_err(mysql_err)?;
    bootstrap.query_drop(format!("CREATE DATABASE IF NOT EXISTS `{name}` CHARACTER SET utf8mb4")).map_err(mysql_err)?;
    let mut conn = mysql::Conn::new(mysql::Opts::from_url(url).map_err(mysql_err)?).map_err(mysql_err)?;
    for statement in SCHEMA.split(';') {
        let statement = statement.trim();
        if !statement.is_empty() {
            conn.query_drop(statement).map_err(mysql_err)?;
        }
    }
    ignore_duplicate(conn.query_drop("ALTER TABLE people ADD COLUMN password_hash VARCHAR(128) NULL"))?;
    ignore_duplicate(conn.query_drop("ALTER TABLE permissions ADD COLUMN surface VARCHAR(16) NOT NULL DEFAULT 'client'"))?;
    ignore_duplicate(conn.query_drop("ALTER TABLE settings ADD COLUMN payment_json TEXT NULL"))?;
    ignore_duplicate(conn.query_drop("ALTER TABLE settings ADD COLUMN download_url VARCHAR(300) NOT NULL DEFAULT ''"))?;
    ignore_duplicate(conn.query_drop("ALTER TABLE settings ADD COLUMN social_json TEXT NULL"))?;
    ignore_duplicate(conn.query_drop("ALTER TABLE settings ADD COLUMN smtp_json TEXT NULL"))?;
    ignore_duplicate(conn.query_drop("ALTER TABLE settings ADD COLUMN chain_json TEXT NULL"))?;
    ignore_duplicate(conn.query_drop("ALTER TABLE payments ADD COLUMN provider_ref VARCHAR(120) NULL"))?;
    ignore_duplicate(conn.query_drop("ALTER TABLE holds ADD COLUMN mode VARCHAR(20) NOT NULL DEFAULT 'sandbox'"))?;
    ignore_duplicate(conn.query_drop("ALTER TABLE holds ADD COLUMN platform_fee BIGINT NOT NULL DEFAULT 0"))?;
    ignore_duplicate(conn.query_drop("ALTER TABLE tickets ADD COLUMN chain_address VARCHAR(64) NULL"))?;
    ignore_duplicate(conn.query_drop("ALTER TABLE events ADD INDEX events_catalog (status, enabled, start_at)"))?;
    ignore_duplicate(conn.query_drop("ALTER TABLE events ADD INDEX events_door (status, enabled, door_time)"))?;
    ignore_duplicate(conn.query_drop("ALTER TABLE classes ADD INDEX classes_event (event_id, enabled)"))?;
    ignore_duplicate(conn.query_drop("ALTER TABLE tickets ADD INDEX tickets_class_state (class_id, state, enabled)"))?;
    ignore_duplicate(conn.query_drop("ALTER TABLE tickets ADD INDEX tickets_event_state (event_id, state)"))?;
    ignore_duplicate(conn.query_drop("ALTER TABLE tickets ADD INDEX tickets_holder (holder_id)"))?;
    ignore_duplicate(conn.query_drop("ALTER TABLE tickets ADD INDEX tickets_held_for (held_for_id)"))?;
    ignore_duplicate(conn.query_drop("ALTER TABLE tickets ADD INDEX tickets_chain (chain_address)"))?;
    ignore_duplicate(conn.query_drop("ALTER TABLE holds ADD INDEX holds_open_expiry (status, expires_at)"))?;
    ignore_duplicate(conn.query_drop("ALTER TABLE history ADD INDEX history_ticket (ticket_id)"))?;
    ignore_duplicate(conn.query_drop("ALTER TABLE attempts ADD INDEX attempts_class (class_id)"))?;
    ignore_duplicate(conn.query_drop("ALTER TABLE sessions ADD INDEX sessions_person (person_id)"))?;
    ignore_duplicate(conn.query_drop("ALTER TABLE payments ADD COLUMN mode VARCHAR(20) NOT NULL DEFAULT 'sandbox'"))?;
    ignore_duplicate(conn.query_drop("ALTER TABLE transaction_history ADD COLUMN mode VARCHAR(20) NOT NULL DEFAULT 'sandbox'"))?;
    ignore_duplicate(conn.query_drop("ALTER TABLE transaction_history ADD INDEX transaction_history_mode (mode)"))?;
    ignore_duplicate(conn.query_drop("ALTER TABLE people ADD COLUMN enabled TINYINT NOT NULL DEFAULT 1"))?;
    ignore_duplicate(conn.query_drop("ALTER TABLE events ADD COLUMN enabled TINYINT NOT NULL DEFAULT 1"))?;
    ignore_duplicate(conn.query_drop("ALTER TABLE classes ADD COLUMN enabled TINYINT NOT NULL DEFAULT 1"))?;
    ignore_duplicate(conn.query_drop("ALTER TABLE tickets ADD COLUMN enabled TINYINT NOT NULL DEFAULT 1"))?;
    ignore_duplicate(conn.query_drop("ALTER TABLE tickets ADD COLUMN devnet_json TEXT NULL"))?;
    conn.query_drop("UPDATE permissions SET surface = 'admin' WHERE permission LIKE 'admin.%'").map_err(mysql_err)?;
    conn.query_drop("ALTER TABLE events MODIFY venue VARCHAR(160) NOT NULL").map_err(mysql_err)?;
    Ok(Connection { conn: RefCell::new(conn) })
}

#[cfg(test)]
pub fn drop_database(url: &str, name: &str) -> Result<()> {
    if !name.chars().all(|item| item.is_ascii_alphanumeric() || item == '_') {
        return Err(Error::Message("database name is not valid".into()));
    }
    let (server, _) = split_database(url)?;
    let mut conn = mysql::Conn::new(mysql::Opts::from_url(&server).map_err(mysql_err)?).map_err(mysql_err)?;
    conn.query_drop(format!("DROP DATABASE IF EXISTS `{name}`")).map_err(mysql_err)?;
    Ok(())
}

#[cfg(test)]
pub fn database_url(name: &str) -> String {
    let base = std::env::var("DATABASE_URL").unwrap_or_else(|_| "mysql://root@127.0.0.1:3306/sorak".into());
    let (server, _) = split_database(&base).unwrap_or(("mysql://root@127.0.0.1:3306/mysql".into(), "sorak".into()));
    let root = server.trim_end_matches("/mysql");
    format!("{root}/{name}")
}

fn split_database(url: &str) -> Result<(String, String)> {
    let Some(pos) = url.rfind('/') else {
        return Err(Error::Message("DATABASE_URL has no database name".into()));
    };
    if pos < "mysql://".len() {
        return Err(Error::Message("DATABASE_URL is not valid".into()));
    }
    let name = &url[pos + 1..];
    if name.is_empty() || !name.chars().all(|item| item.is_ascii_alphanumeric() || item == '_') {
        return Err(Error::Message("database name is not valid".into()));
    }
    Ok((format!("{}/mysql", &url[..pos]), name.to_string()))
}

fn bind(sql: &str, params: SqlParams) -> Result<(String, Vec<Value>)> {
    let mut text = String::new();
    let mut bound = Vec::new();
    let bytes = sql.as_bytes();
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'?' {
            index += 1;
            let start = index;
            while index < bytes.len() && bytes[index].is_ascii_digit() {
                index += 1;
            }
            if start == index {
                return Err(Error::Message("SQL placeholder must be numbered".into()));
            }
            let number: usize = sql[start..index].parse().map_err(|_| Error::Message("SQL placeholder is not valid".into()))?;
            let value = params.0.get(number - 1).cloned().ok_or_else(|| Error::Message("A SQL parameter is missing.".into()))?;
            bound.push(value);
            text.push('?');
        } else {
            text.push(bytes[index] as char);
            index += 1;
        }
    }
    Ok((text, bound))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbered_placeholders_bind_in_order() {
        let mut params = SqlParams::new();
        params.push(&"a");
        params.push(&2_i64);
        let (text, bound) = bind("SELECT ?2, ?1", params).unwrap();
        assert_eq!(text, "SELECT ?, ?");
        assert_eq!(bound.len(), 2);
        assert!(bind("SELECT ?", SqlParams::new()).is_err());
    }
}

fn mysql_err(error: impl std::fmt::Display) -> Error {
    Error::Message(error.to_string())
}

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS people (
    id VARCHAR(80) PRIMARY KEY,
    phone VARCHAR(20) NULL,
    display_name VARCHAR(80) NOT NULL DEFAULT '',
    identity_verified TINYINT NOT NULL DEFAULT 0,
    step_up TINYINT NOT NULL DEFAULT 0,
    roles VARCHAR(200) NOT NULL,
    email VARCHAR(120) NULL,
    email_verified TINYINT NOT NULL DEFAULT 0,
    phone_verified TINYINT NOT NULL DEFAULT 0,
    google_sub VARCHAR(255) NULL,
    password_hash VARCHAR(128) NULL,
    enabled TINYINT NOT NULL DEFAULT 1,
    UNIQUE KEY people_phone (phone),
    UNIQUE KEY people_email (email),
    UNIQUE KEY people_google (google_sub)
);
CREATE TABLE IF NOT EXISTS sessions (
    id VARCHAR(80) PRIMARY KEY,
    person_id VARCHAR(80) NOT NULL,
    expires_at VARCHAR(40) NOT NULL
);
CREATE TABLE IF NOT EXISTS pending (
    id VARCHAR(80) PRIMARY KEY,
    person_id VARCHAR(80) NOT NULL,
    expires_at VARCHAR(40) NOT NULL
);
CREATE TABLE IF NOT EXISTS otps (
    channel VARCHAR(16) NOT NULL,
    target VARCHAR(120) NOT NULL,
    code_hash VARCHAR(64) NOT NULL,
    expires_at VARCHAR(40) NOT NULL,
    attempts INT NOT NULL,
    PRIMARY KEY (channel, target)
);
CREATE TABLE IF NOT EXISTS events (
    id VARCHAR(80) PRIMARY KEY,
    organizer_id VARCHAR(80) NOT NULL,
    name VARCHAR(120) NOT NULL,
    description TEXT NOT NULL,
    venue VARCHAR(160) NOT NULL,
    start_at VARCHAR(40) NOT NULL,
    end_at VARCHAR(40) NOT NULL,
    door_time VARCHAR(40) NOT NULL,
    artwork TEXT NOT NULL,
    sale_open VARCHAR(40) NOT NULL,
    sale_close VARCHAR(40) NOT NULL,
    status VARCHAR(20) NOT NULL,
    enabled TINYINT NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS classes (
    id VARCHAR(80) PRIMARY KEY,
    event_id VARCHAR(80) NOT NULL,
    name VARCHAR(80) NOT NULL,
    quantity BIGINT NOT NULL,
    face_price BIGINT NOT NULL,
    per_person_limit BIGINT NOT NULL,
    resale_allowed TINYINT NOT NULL,
    cap_percent BIGINT NULL,
    issued_count BIGINT NOT NULL DEFAULT 0,
    enabled TINYINT NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS tickets (
    id VARCHAR(80) PRIMARY KEY,
    ticket_number VARCHAR(40) NOT NULL,
    class_id VARCHAR(80) NOT NULL,
    event_id VARCHAR(80) NOT NULL,
    seat BIGINT NOT NULL,
    state VARCHAR(20) NOT NULL,
    holder_id VARCHAR(80) NULL,
    held_for_id VARCHAR(80) NULL,
    mint_address VARCHAR(64) NOT NULL,
    escrow_address VARCHAR(64) NOT NULL,
    token_account VARCHAR(64) NOT NULL,
    listing_price BIGINT NULL,
    hold_id VARCHAR(80) NULL,
    settled_hold VARCHAR(80) NULL,
    hold_origin BIGINT NOT NULL DEFAULT 0,
    primary_done TINYINT NOT NULL DEFAULT 0,
    enabled TINYINT NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS holds (
    id VARCHAR(80) PRIMARY KEY,
    person_id VARCHAR(80) NOT NULL,
    class_id VARCHAR(80) NOT NULL,
    amount BIGINT NOT NULL,
    status VARCHAR(20) NOT NULL,
    kind VARCHAR(20) NOT NULL,
    expires_at VARCHAR(40) NOT NULL,
    ticket_ids TEXT NOT NULL,
    mode VARCHAR(20) NOT NULL DEFAULT 'sandbox',
    platform_fee BIGINT NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS history (
    id VARCHAR(80) PRIMARY KEY,
    ticket_id VARCHAR(80) NOT NULL,
    type VARCHAR(20) NOT NULL,
    time VARCHAR(40) NOT NULL,
    summary VARCHAR(200) NOT NULL
);
CREATE TABLE IF NOT EXISTS attempts (
    id VARCHAR(80) PRIMARY KEY,
    person_id VARCHAR(80) NOT NULL,
    class_id VARCHAR(80) NOT NULL,
    requested_quantity BIGINT NOT NULL,
    outcome VARCHAR(20) NOT NULL,
    allowed_quantity BIGINT NOT NULL,
    group_id VARCHAR(80) NULL,
    time VARCHAR(40) NOT NULL
);
CREATE TABLE IF NOT EXISTS payments (
    id VARCHAR(80) PRIMARY KEY,
    hold_id VARCHAR(80) NOT NULL,
    amount BIGINT NOT NULL,
    status VARCHAR(20) NOT NULL,
    created_at VARCHAR(40) NOT NULL,
    provider_ref VARCHAR(120) NULL,
    mode VARCHAR(20) NOT NULL DEFAULT 'sandbox',
    UNIQUE KEY payments_hold (hold_id)
);
CREATE TABLE IF NOT EXISTS transaction_history (
    id VARCHAR(80) PRIMARY KEY,
    hold_id VARCHAR(80) NOT NULL,
    person_id VARCHAR(80) NOT NULL,
    amount BIGINT NOT NULL,
    status VARCHAR(20) NOT NULL,
    kind VARCHAR(20) NOT NULL,
    provider_ref VARCHAR(120) NULL,
    time VARCHAR(40) NOT NULL,
    summary VARCHAR(200) NOT NULL,
    mode VARCHAR(20) NOT NULL DEFAULT 'sandbox',
    INDEX transaction_history_hold (hold_id),
    INDEX transaction_history_time (time),
    INDEX transaction_history_mode (mode)
);
CREATE TABLE IF NOT EXISTS payout_accounts (
    person_id VARCHAR(80) PRIMARY KEY,
    bank VARCHAR(40) NOT NULL,
    account_name VARCHAR(80) NOT NULL,
    account_number VARCHAR(20) NOT NULL
);
CREATE TABLE IF NOT EXISTS payouts (
    id VARCHAR(80) PRIMARY KEY,
    person_id VARCHAR(80) NOT NULL,
    hold_id VARCHAR(80) NOT NULL,
    ticket_id VARCHAR(80) NOT NULL,
    amount BIGINT NOT NULL,
    mode VARCHAR(20) NOT NULL,
    status VARCHAR(20) NOT NULL,
    reference VARCHAR(80) NULL,
    time VARCHAR(40) NOT NULL,
    sent_at VARCHAR(40) NULL,
    UNIQUE KEY payouts_ticket_hold (ticket_id, hold_id),
    INDEX payouts_person_mode (person_id, mode),
    INDEX payouts_mode_status (mode, status)
);
CREATE TABLE IF NOT EXISTS settings (
    id VARCHAR(40) PRIMARY KEY,
    title VARCHAR(80) NOT NULL,
    description VARCHAR(400) NOT NULL,
    google_json TEXT NOT NULL,
    twilio_json TEXT NOT NULL,
    otp_enabled TINYINT NOT NULL DEFAULT 0,
    payment_json TEXT NULL,
    download_url VARCHAR(300) NOT NULL DEFAULT '',
    social_json TEXT NULL,
    smtp_json TEXT NULL,
    chain_json TEXT NULL,
    updated_at VARCHAR(40) NOT NULL
);
CREATE TABLE IF NOT EXISTS permissions (
    role_name VARCHAR(40) NOT NULL,
    permission VARCHAR(64) NOT NULL,
    surface VARCHAR(16) NOT NULL DEFAULT 'client',
    PRIMARY KEY (role_name, permission)
);
CREATE TABLE IF NOT EXISTS role_flags (
    role_name VARCHAR(40) PRIMARY KEY,
    enabled TINYINT NOT NULL DEFAULT 1
);
";
