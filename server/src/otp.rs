use std::sync::Arc;
use std::time::Duration;

use sha2::{Digest, Sha256};

pub trait OtpSender: Send + Sync {
    fn send(&self, phone: &str, code: &str) -> Result<(), String>;

    fn send_email(&self, email: &str, code: &str) -> Result<(), String> {
        note_code("email", email, code);
        Ok(())
    }
}

pub struct LogSender;

impl OtpSender for LogSender {
    fn send(&self, phone: &str, code: &str) -> Result<(), String> {
        note_code("phone", phone, code);
        Ok(())
    }
}

struct TwilioSender {
    client: reqwest::blocking::Client,
    sid: String,
    token: String,
    from: String,
}

pub fn send_twilio(sid: &str, token: &str, from: &str, phone: &str, code: &str) -> Result<(), String> {
    TwilioSender { client: client()?, sid: sid.to_string(), token: token.to_string(), from: from.to_string() }.send(phone, code)
}

pub struct SmtpMail {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub password: String,
    pub from: String,
    pub encryption: String,
}

pub fn send_smtp(mail: &SmtpMail, to: &str, code: &str) -> Result<(), String> {
    use lettre::message::header::ContentType;
    use lettre::message::Mailbox;
    use lettre::transport::smtp::authentication::Credentials;
    use lettre::{Message, SmtpTransport, Transport};

    let from: Mailbox = mail.from.parse().map_err(|_| "smtp sender is not valid".to_string())?;
    let to: Mailbox = to.parse().map_err(|_| "email is not valid".to_string())?;
    let body = format!("Your sorak code is {code}. It is valid for 5 minutes.");
    let message = Message::builder()
        .from(from)
        .to(to)
        .subject("Your sorak code")
        .header(ContentType::TEXT_PLAIN)
        .body(body)
        .map_err(|error| error.to_string())?;
    // Port 587 speaks plain SMTP and then upgrades. Implicit TLS is for 465.
    let implicit = mail.encryption == "tls" && mail.port != 587;
    let builder = if mail.encryption == "none" {
        SmtpTransport::builder_dangerous(&mail.host)
    } else if implicit {
        SmtpTransport::relay(&mail.host).map_err(|error| error.to_string())?
    } else {
        SmtpTransport::starttls_relay(&mail.host).map_err(|error| error.to_string())?
    };
    let builder = builder.port(mail.port).timeout(Some(Duration::from_secs(20)));
    let builder = if mail.username.is_empty() {
        builder
    } else {
        builder.credentials(Credentials::new(mail.username.clone(), mail.password.clone()))
    };
    builder.build().send(&message).map(|_| ()).map_err(|error| {
        let text = error.to_string();
        if mail.password.is_empty() { text } else { text.replace(&mail.password, "****") }
    })
}

impl OtpSender for TwilioSender {
    fn send(&self, phone: &str, code: &str) -> Result<(), String> {
        let url = format!("https://api.twilio.com/2010-04-01/Accounts/{}/Messages.json", self.sid);
        let to = e164(phone);
        let body = message(code);
        let response = self
            .client
            .post(url)
            .basic_auth(&self.sid, Some(&self.token))
            .header("content-type", "application/x-www-form-urlencoded")
            .body(form_encode(&[("To", to.as_str()), ("From", self.from.as_str()), ("Body", body.as_str())]))
            .send()
            .map_err(|error| error.to_string())?;
        if response.status().is_success() {
            Ok(())
        } else {
            Err(format!("sms status {}", response.status()))
        }
    }
}

pub fn from_env() -> Result<Arc<dyn OtpSender>, String> {
    println!("otp codes are printed in this log unless Twilio is saved in site settings");
    Ok(Arc::new(LogSender))
}

pub fn hash_password(password: &str) -> String {
    let mut salt = [0u8; 16];
    let _ = getrandom::getrandom(&mut salt);
    let salt_hex = hex_encode(&salt);
    format!("{salt_hex}${}", password_digest(&salt_hex, password))
}

pub fn password_matches(stored: &str, password: &str) -> bool {
    let Some((salt, hash)) = stored.split_once('$') else { return false };
    same_hash(&password_digest(salt, password), hash)
}

fn password_digest(salt: &str, password: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(salt.as_bytes());
    hasher.update([0xff]);
    hasher.update(password.as_bytes());
    hex_encode(&hasher.finalize())
}

fn hex_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push(char::from(b"0123456789abcdef"[(byte >> 4) as usize]));
        out.push(char::from(b"0123456789abcdef"[(byte & 0x0f) as usize]));
    }
    out
}

pub fn random_code() -> String {
    loop {
        let mut bytes = [0u8; 4];
        if getrandom::getrandom(&mut bytes).is_err() {
            continue;
        }
        let value = u32::from_le_bytes(bytes);
        if value < 4_294_000_000 {
            return format!("{:06}", value % 1_000_000);
        }
    }
}

pub fn code_hash(phone: &str, code: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(phone.as_bytes());
    hasher.update([0xff]);
    hasher.update(code.as_bytes());
    let digest = hasher.finalize();
    let mut out = String::with_capacity(digest.len() * 2);
    for byte in digest {
        out.push(char::from(b"0123456789abcdef"[(byte >> 4) as usize]));
        out.push(char::from(b"0123456789abcdef"[(byte & 0x0f) as usize]));
    }
    out
}

pub fn same_hash(left: &str, right: &str) -> bool {
    if left.len() != right.len() {
        return false;
    }
    let mut diff = 0u8;
    for (left, right) in left.bytes().zip(right.bytes()) {
        diff |= left ^ right;
    }
    diff == 0
}

fn client() -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|error| error.to_string())
}

fn note_code(channel: &str, target: &str, code: &str) {
    let label = if channel == "email" { "email code" } else { "login code" };
    println!("{label} for {target} is {code}");
    let dir = std::env::var("DATA_DIR").unwrap_or_else(|_| "data".into());
    let _ = std::fs::create_dir_all(&dir);
    let path = std::path::Path::new(&dir).join("otp-outbox.log");
    if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        use std::io::Write;
        let _ = writeln!(file, "{channel}\t{target}\t{code}");
    }
}

fn message(code: &str) -> String {
    format!("Your sign-in code is {code}. It is valid for 5 minutes. Do not share it.")
}

fn form_encode(pairs: &[(&str, &str)]) -> String {
    pairs.iter().map(|(key, value)| format!("{}={}", url_encode(key), url_encode(value))).collect::<Vec<_>>().join("&")
}

fn url_encode(value: &str) -> String {
    let mut out = String::new();
    for byte in value.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(byte as char),
            b' ' => out.push('+'),
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

fn e164(phone: &str) -> String {
    if let Some(rest) = phone.strip_prefix('0') {
        format!("+62{rest}")
    } else {
        format!("+{phone}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn code_is_six_digits_and_hash_hides_it() {
        let code = random_code();
        assert_eq!(code.len(), 6);
        assert!(code.chars().all(|item| item.is_ascii_digit()));
        let hash = code_hash("081111111111", &code);
        assert_ne!(hash, code);
        assert!(same_hash(&hash, &code_hash("081111111111", &code)));
        assert!(!same_hash(&hash, &code_hash("081111111111", "000000")));
        assert_eq!(e164("081111111111"), "+6281111111111");
    }
}
