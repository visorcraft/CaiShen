use caishen_remote::{Certificate, Client, RemoteError, SecretString};

/// Connection parameters gathered by the mobile URL-and-token onboarding screen.
#[derive(Debug, Clone)]
pub struct MobileEndpointConfig {
    pub endpoint_url: String,
    pub bearer_token: SecretString,
    pub trusted_certificate: Certificate,
}

/// Connects a phone session to a remote `caishen host` endpoint.
///
/// Phone builds never embed the database engine and cannot create or open local books.
pub fn connect_remote_endpoint(config: MobileEndpointConfig) -> Result<Client, RemoteError> {
    Client::connect(
        &config.endpoint_url,
        config.bearer_token,
        &config.trusted_certificate,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mobile_stub_routes_through_remote_client() {
        let cfg = MobileEndpointConfig {
            endpoint_url: "https://host.invalid".to_string(),
            bearer_token: SecretString::new("qa-verify-mobile-token"),
            trusted_certificate: Certificate(vec![0x30, 0x82]),
        };
        assert_eq!(
            connect_remote_endpoint(cfg).err(),
            Some(RemoteError::NotImplemented)
        );
    }
}
