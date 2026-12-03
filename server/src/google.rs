use serde_json::Value;

#[derive(Clone)]
pub struct Config {
    pub client_id: String,
    pub client_secret: String,
    pub redirect_uri: String,
}

pub struct Profile {
    pub sub: String,
    pub email: String,
    pub name: String,
}

pub fn from_env() -> Result<Config, String> {
    Ok(Config {
        client_id: String::new(),
        client_secret: String::new(),
        redirect_uri: "http://localhost:3000/api/auth/google/callback".into(),
    })
}

pub fn enabled(config: &Config) -> bool {
    !config.client_id.is_empty() && !config.client_secret.is_empty()
}

pub fn authorize_url(config: &Config, state: &str) -> String {
    format!(
        "https://accounts.google.com/o/oauth2/v2/auth?client_id={}&redirect_uri={}&response_type=code&scope={}&state={}&prompt=select_account",
        url_encode(&config.client_id),
        url_encode(&config.redirect_uri),
        url_encode("openid email profile"),
        url_encode(state),
    )
}

pub fn profile(config: &Config, code: &str) -> Result<Profile, String> {
    let client = reqwest::blocking::Client::builder().timeout(std::time::Duration::from_secs(10)).build().map_err(|error| error.to_string())?;
    let body = form(&[
        ("code", code),
        ("client_id", config.client_id.as_str()),
        ("client_secret", config.client_secret.as_str()),
        ("redirect_uri", config.redirect_uri.as_str()),
        ("grant_type", "authorization_code"),
    ]);
    let token: Value = client
        .post("https://oauth2.googleapis.com/token")
        .header("content-type", "application/x-www-form-urlencoded")
        .body(body)
        .send()
        .map_err(|error| error.to_string())?
        .json()
        .map_err(|error| error.to_string())?;
    let access = token.get("access_token").and_then(Value::as_str).ok_or_else(|| "Google did not return a token.".to_string())?;
    let user: Value = client
        .get("https://www.googleapis.com/oauth2/v3/userinfo")
        .bearer_auth(access)
        .send()
        .map_err(|error| error.to_string())?
        .json()
        .map_err(|error| error.to_string())?;
    if user.get("email_verified").and_then(Value::as_bool) != Some(true) {
        return Err("The Google email is not verified.".into());
    }
    let email = user.get("email").and_then(Value::as_str).unwrap_or("").trim().to_lowercase();
    let sub = user.get("sub").and_then(Value::as_str).unwrap_or("").trim().to_string();
    if email.is_empty() || sub.is_empty() {
        return Err("The Google profile is incomplete.".into());
    }
    let name = user.get("name").and_then(Value::as_str).unwrap_or("").trim().to_string();
    Ok(Profile { sub, email, name })
}

fn form(pairs: &[(&str, &str)]) -> String {
    pairs.iter().map(|(key, value)| format!("{}={}", url_encode(key), url_encode(value))).collect::<Vec<_>>().join("&")
}

fn url_encode(value: &str) -> String {
    let mut out = String::new();
    for byte in value.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(byte as char),
            b' ' => out.push_str("%20"),
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}
