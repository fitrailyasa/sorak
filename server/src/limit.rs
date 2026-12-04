use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use axum::http::HeaderMap;

pub struct Limiter {
    hits: Mutex<HashMap<String, Vec<Instant>>>,
    redis: Option<Mutex<redis::Connection>>,
}

impl Limiter {
    pub fn new() -> Self {
        Self { hits: Mutex::new(HashMap::new()), redis: None }
    }

    pub fn shared(url: &str) -> Result<Self, String> {
        let client = redis::Client::open(url).map_err(|error| error.to_string())?;
        let connection = client.get_connection().map_err(|error| error.to_string())?;
        Ok(Self { hits: Mutex::new(HashMap::new()), redis: Some(Mutex::new(connection)) })
    }

    pub fn allow(&self, key: &str, max: usize, window: Duration) -> bool {
        if let Some(redis) = &self.redis {
            let Ok(mut connection) = redis.lock() else { return false };
            return allow_redis(&mut connection, key, max, window);
        }
        let mut hits = self.hits.lock().expect("limiter");
        let now = Instant::now();
        let recent = hits.entry(key.to_string()).or_default();
        recent.retain(|time| now.duration_since(*time) < window);
        if recent.len() >= max {
            return false;
        }
        recent.push(now);
        true
    }
}

fn allow_redis(connection: &mut redis::Connection, key: &str, max: usize, window: Duration) -> bool {
    let seconds = window.as_secs().max(1);
    let count: i64 = match redis::cmd("INCR").arg(key).query(connection) {
        Ok(count) => count,
        Err(_) => return false,
    };
    let ttl: i64 = redis::cmd("TTL").arg(key).query(connection).unwrap_or(-2);
    if ttl < 0 && count > max as i64 {
        let _: Result<String, _> = redis::cmd("SET").arg(key).arg(1_i64).arg("EX").arg(seconds).query(connection);
        return true;
    }
    if ttl < 0 {
        let _: Result<i64, _> = redis::cmd("EXPIRE").arg(key).arg(seconds).query(connection);
    }
    count > 0 && (count as usize) <= max
}

pub fn client_ip(headers: &HeaderMap) -> String {
    headers
        .get("x-forwarded-for")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.split(',').next())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("local")
        .chars()
        .take(80)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn memory_limiter_counts_until_the_cap() {
        let limiter = Limiter::new();
        assert!(limiter.allow("login:local", 2, Duration::from_secs(60)));
        assert!(limiter.allow("login:local", 2, Duration::from_secs(60)));
        assert!(!limiter.allow("login:local", 2, Duration::from_secs(60)));
        assert!(limiter.allow("login:other", 2, Duration::from_secs(60)));
    }

    #[test]
    fn client_ip_uses_the_first_forwarded_address() {
        let mut headers = HeaderMap::new();
        headers.insert("x-forwarded-for", "203.0.113.8, 10.0.0.1".parse().unwrap());
        assert_eq!(client_ip(&headers), "203.0.113.8");
        assert_eq!(client_ip(&HeaderMap::new()), "local");
    }
}
