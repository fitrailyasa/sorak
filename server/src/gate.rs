//! Door codes signed by the chain key. A ticket number is not enough to enter.

use std::str::FromStr;

use sha2::{Digest, Sha256};
use solana_sdk::pubkey::Pubkey;
use solana_sdk::signature::{Keypair, Signature, Signer};

pub const CLUSTER_NAME: &str = "memory";
const CODE_PREFIX: &str = "SRK2";

#[derive(Clone)]
pub struct Gate {
    secret: [u8; 64],
    public_bytes: [u8; 32],
    public: String,
    mac: [u8; 32],
}

pub struct Checked {
    pub event: String,
    pub ticket: String,
    pub slice: i64,
}

impl Gate {
    pub fn open() -> Self {
        let path = gate_path();
        if let Some(gate) = read_key(&path) {
            return gate;
        }
        let created = Self::ephemeral();
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let tmp = path.with_file_name(format!("gate.key.{}", std::process::id()));
        if write_key(&tmp, &created.secret).is_ok() {
            if std::fs::rename(&tmp, &path).is_ok() {
                return created;
            }
            let _ = std::fs::remove_file(&tmp);
            if let Some(existing) = read_key(&path) {
                return existing;
            }
        } else if let Some(existing) = read_key(&path) {
            return existing;
        }
        created
    }

    pub fn parse(secret: &str) -> Option<Self> {
        let bytes = decode_secret(secret)?;
        from_bytes(bytes)
    }

    pub fn public_key(&self) -> &str {
        &self.public
    }

    pub fn sign(&self, event: &str, ticket: &str, slice: i64) -> Option<String> {
        if slice < 0 || Pubkey::from_str(event).is_err() || Pubkey::from_str(ticket).is_err() {
            return None;
        }
        let mut scan = [0u8; 16];
        getrandom::getrandom(&mut scan).ok()?;
        self.sign_with(event, ticket, slice, &scan)
    }

    pub fn verify(&self, payload: &str) -> Option<Checked> {
        let parts: Vec<&str> = payload.split('.').collect();
        if parts.len() != 9 || parts[0] != CODE_PREFIX {
            return None;
        }
        if parts[1] != cluster_field() || parts[2] != program_field() {
            return None;
        }
        if Pubkey::from_str(parts[3]).is_err() || Pubkey::from_str(parts[4]).is_err() {
            return None;
        }
        let scan = bs58::decode(parts[5]).into_vec().ok()?;
        if scan.len() != 16 {
            return None;
        }
        let slice_bytes = bs58::decode(parts[6]).into_vec().ok()?;
        if slice_bytes.len() != 8 {
            return None;
        }
        let mut slice_raw = [0u8; 8];
        slice_raw.copy_from_slice(&slice_bytes);
        let slice = i64::from_le_bytes(slice_raw);
        let key = bs58::decode(parts[7]).into_vec().ok()?;
        if key.as_slice() != &self.public_bytes[..8] {
            return None;
        }
        let sig = bs58::decode(parts[8]).into_vec().ok()?;
        if sig.len() != 64 {
            return None;
        }
        let mut sig_bytes = [0u8; 64];
        sig_bytes.copy_from_slice(&sig);
        let signature = Signature::from(sig_bytes);
        let message = canonical(parts[1], parts[2], parts[3], parts[4], parts[5], parts[6], parts[7]);
        if !signature.verify(self.public_bytes.as_ref(), message.as_bytes()) {
            return None;
        }
        Some(Checked { event: parts[3].to_string(), ticket: parts[4].to_string(), slice })
    }

    pub fn fallback(&self, ticket_id: &str, slice: i64) -> String {
        let mac = hmac_sha256(&self.mac, format!("sorak-fallback-v1\n{ticket_id}:{slice}").as_bytes());
        let value = u32::from_le_bytes([mac[0], mac[1], mac[2], mac[3]]) % 1_000_000;
        format!("{value:06}")
    }

    fn ephemeral() -> Self {
        from_bytes(Keypair::new().to_bytes()).expect("generated key")
    }

    fn sign_with(&self, event: &str, ticket: &str, slice: i64, scan: &[u8; 16]) -> Option<String> {
        let cluster = cluster_field();
        let program = program_field();
        let scan_field = bs58::encode(scan).into_string();
        let slice_field = bs58::encode(slice.to_le_bytes()).into_string();
        let key_field = bs58::encode(&self.public_bytes[..8]).into_string();
        let message = canonical(&cluster, &program, event, ticket, &scan_field, &slice_field, &key_field);
        let keypair = Keypair::try_from(self.secret.as_slice()).ok()?;
        let signature = keypair.sign_message(message.as_bytes());
        let sig_field = bs58::encode(signature.as_ref()).into_string();
        Some(format!("{CODE_PREFIX}.{cluster}.{program}.{event}.{ticket}.{scan_field}.{slice_field}.{key_field}.{sig_field}"))
    }
}

pub fn slice_is_fresh(slice: i64, now_ms: i64) -> bool {
    let current = now_ms.div_euclid(30_000);
    if slice == current {
        return true;
    }
    slice == current - 1 && now_ms.rem_euclid(30_000) < 5_000
}

fn from_bytes(bytes: [u8; 64]) -> Option<Gate> {
    let keypair = Keypair::try_from(bytes.as_slice()).ok()?;
    let public_bytes = keypair.pubkey().to_bytes();
    Some(Gate {
        secret: bytes,
        public: bs58::encode(public_bytes).into_string(),
        public_bytes,
        mac: mac_key(&bytes),
    })
}

fn decode_secret(text: &str) -> Option<[u8; 64]> {
    let text = text.trim();
    if text.is_empty() || text.chars().count() > 400 {
        return None;
    }
    let bytes = if text.starts_with('[') {
        serde_json::from_str::<Vec<u8>>(text).ok()?
    } else {
        bs58::decode(text).into_vec().ok()?
    };
    if bytes.len() != 64 {
        return None;
    }
    let mut out = [0u8; 64];
    out.copy_from_slice(&bytes);
    Some(out)
}

fn cluster_field() -> String {
    bs58::encode(CLUSTER_NAME.as_bytes()).into_string()
}

fn program_field() -> String {
    sorak::ID.to_string()
}

fn canonical(cluster: &str, program: &str, event: &str, ticket: &str, scan: &str, slice: &str, key: &str) -> String {
    format!("sorak-gate-v1\ncluster:{cluster}\nprogram:{program}\nevent:{event}\nticket:{ticket}\nscan:{scan}\nslice:{slice}\nkey:{key}")
}

fn mac_key(secret: &[u8]) -> [u8; 32] {
    let digest = Sha256::digest([b"sorak-fallback-key-v1".as_slice(), secret].concat());
    let mut out = [0u8; 32];
    out.copy_from_slice(&digest);
    out
}

fn hmac_sha256(key: &[u8], message: &[u8]) -> [u8; 32] {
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
    inner.update(message);
    let mut outer = Sha256::new();
    outer.update(key_block.map(|item| item ^ 0x5c));
    outer.update(inner.finalize());
    let digest = outer.finalize();
    let mut out = [0u8; 32];
    out.copy_from_slice(&digest);
    out
}

fn gate_path() -> std::path::PathBuf {
    std::path::PathBuf::from(std::env::var("DATA_DIR").unwrap_or_else(|_| "data".into())).join("gate.key")
}

fn read_key(path: &std::path::Path) -> Option<Gate> {
    let bytes = std::fs::read(path).ok()?;
    if bytes.len() != 64 {
        return None;
    }
    let mut secret = [0u8; 64];
    secret.copy_from_slice(&bytes);
    from_bytes(secret)
}

fn write_key(path: &std::path::Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path)?;
    file.write_all(bytes)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use solana_sdk::signature::Signer;

    fn addresses() -> (String, String) {
        (Keypair::new().pubkey().to_string(), Keypair::new().pubkey().to_string())
    }

    #[test]
    fn a_signed_payload_verifies_and_a_forged_one_does_not() {
        let gate = Gate::ephemeral();
        let other = Gate::ephemeral();
        let (event, ticket) = addresses();
        let payload = gate.sign(&event, &ticket, 40).expect("sign");
        assert!(payload.starts_with("SRK2."));
        assert!(payload.len() > 80);
        let checked = gate.verify(&payload).expect("verify");
        assert_eq!(checked.event, event);
        assert_eq!(checked.ticket, ticket);
        assert_eq!(checked.slice, 40);
        assert!(other.verify(&payload).is_none());
        let mut tampered = payload.clone();
        let last = tampered.pop().unwrap();
        tampered.push(if last == '2' { '3' } else { '2' });
        assert!(gate.verify(&tampered).is_none());
        assert!(gate.verify(&format!("SRK.{ticket}.40")).is_none());
        let fallback = gate.fallback("ticket-1", 40);
        assert_eq!(fallback.len(), 6);
        assert_eq!(fallback, gate.fallback("ticket-1", 40));
        assert_ne!(fallback, other.fallback("ticket-1", 40));
    }

    #[test]
    fn only_the_current_slice_and_a_short_grace_are_fresh() {
        let current = 1_000_000i64;
        let start = current * 30_000;
        assert!(slice_is_fresh(current, start));
        assert!(slice_is_fresh(current, start + 29_999));
        assert!(slice_is_fresh(current - 1, start));
        assert!(slice_is_fresh(current - 1, start + 4_999));
        assert!(!slice_is_fresh(current - 1, start + 5_000));
        assert!(!slice_is_fresh(current - 2, start));
        assert!(!slice_is_fresh(current + 1, start));
    }
}
