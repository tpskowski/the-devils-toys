//! System and theme transport. Never give a redirect or an archive more
//! authority than the first request. The GitHub credential lives only here.
use anyhow::{Context, Result, bail, ensure};
use reqwest::{
    Client,
    header::{ACCEPT, LOCATION},
    redirect::Policy,
};
use serde::Deserialize;
use std::{env, time::Duration};
use url::Url;

const MAX_REDIRECTS: usize = 5;
const TOO_BIG: &str = "That download is larger than this server accepts.";

#[derive(Deserialize)]
pub struct Download {
    pub target: String,
    pub accept: String,
    pub limit: u64,
    pub theme: bool,
}
pub struct Transport {
    client: Client,
    system_hosts: Vec<String>,
    theme_hosts: Vec<String>,
    token: Option<String>,
}
fn hosts(key: &str, default: &str) -> Vec<String> {
    env::var(key)
        .unwrap_or_else(|_| default.to_owned())
        .split(',')
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty())
        .collect()
}
fn check(url: &Url, allowed: &[String], theme: bool) -> Result<()> {
    let host = url.host_str().unwrap_or_default();
    let ok = url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && allowed.iter().any(|s| s == host);
    if theme {
        ensure!(
            ok && url.port().is_none(),
            "Use an HTTPS theme URL on an allowed host: {}",
            allowed.join(", ")
        );
    } else {
        ensure!(
            url.scheme() == "https",
            "Systems are fetched over HTTPS only, and that is {}://.",
            url.scheme()
        );
        ensure!(
            ok,
            "This server does not fetch systems from {host}. Allowed hosts: {}.",
            allowed.join(", ")
        );
    }
    Ok(())
}
fn may_authorize(url: &Url, theme: bool) -> bool {
    !theme
        && url.host_str() == Some("api.github.com")
        && url.port().is_none()
        && url.scheme() == "https"
}
impl Transport {
    pub fn new() -> Result<Self> {
        let client = Client::builder()
            .timeout(Duration::from_secs(20))
            .redirect(Policy::none())
            .user_agent("devils-toys")
            .build()?;
        Ok(Self {
            client,
            system_hosts: hosts(
                "DEVILS_TOYS_SYSTEM_HOSTS",
                "codeload.github.com,raw.githubusercontent.com,api.github.com,objects.githubusercontent.com",
            ),
            theme_hosts: hosts("DEVILS_TOYS_THEME_HOSTS", "raw.githubusercontent.com"),
            token: env::var("DEVILS_TOYS_GITHUB_TOKEN")
                .ok()
                .filter(|v| !v.is_empty()),
        })
    }
    pub async fn get(&self, download: Download) -> Result<Vec<u8>> {
        let Download {
            target,
            accept,
            theme,
            limit,
        } = download;
        let mut url = Url::parse(&target).context("Invalid download URL.")?;
        for _ in 0..=MAX_REDIRECTS {
            let hosts = if theme {
                &self.theme_hosts
            } else {
                &self.system_hosts
            };
            check(&url, hosts, theme)?;
            let host = url.host_str().context("Missing host.")?;
            let mut request = self.client.get(url.clone()).header(ACCEPT, &accept);
            if may_authorize(&url, theme)
                && let Some(token) = &self.token
            {
                request = request.bearer_auth(token);
            }
            // reqwest errors can otherwise contain query strings and signed URLs.
            let mut response = request.send().await.map_err(|err| {
                anyhow::anyhow!("Download from {host} failed: {}", err.without_url())
            })?;
            let status = response.status();
            if status.is_redirection() {
                let location = response
                    .headers()
                    .get(LOCATION)
                    .and_then(|v| v.to_str().ok())
                    .with_context(|| format!("{host} redirected without saying where."))?;
                url = url.join(location).context("Invalid redirect.")?;
                continue;
            }
            ensure!(
                status.is_success(),
                "{host} answered {} for that {}.",
                status.as_u16(),
                if theme { "theme" } else { "system" }
            );
            ensure!(
                response.content_length().is_none_or(|size| size <= limit),
                TOO_BIG
            );
            let mut data = Vec::new();
            while let Some(chunk) = response
                .chunk()
                .await
                .context("The download stream failed.")?
            {
                ensure!(
                    (data.len() as u64).saturating_add(chunk.len() as u64) <= limit,
                    TOO_BIG
                );
                data.extend_from_slice(&chunk);
            }
            return Ok(data);
        }
        bail!("That download redirected too many times.")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn redirect_targets_are_independently_checked() {
        let allowed = vec!["raw.githubusercontent.com".into(), "api.github.com".into()];
        let url = Url::parse("https://api.github.com/repos/a/b").unwrap();
        check(&url, &allowed, false).unwrap();
        assert!(may_authorize(&url, false));
        assert!(!may_authorize(&url, true));
        for target in [
            "http://api.github.com/test",
            "https://github.com/test",
            "//api.github.com.example.net/test",
            "https://u:p@api.github.com/test",
        ] {
            assert!(check(&url.join(target).unwrap(), &allowed, false).is_err());
        }
        let port = url.join("https://api.github.com:9443/test").unwrap();
        assert!(!may_authorize(&port, false));
        assert!(check(&port, &allowed, true).is_err());
        let raw = url.join("//raw.githubusercontent.com/a/b").unwrap();
        check(&raw, &allowed, true).unwrap();
        assert!(!may_authorize(&raw, false));
    }
}
