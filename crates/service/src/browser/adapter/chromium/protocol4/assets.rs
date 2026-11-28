//! The protocol-4 page assets: one source, hashed once, shipped in every `hello_accepted`.
//!
//! `browser/page-runtime/dist/world.bundle.js` is the esbuild-bundled body of the function the
//! extension runs in the `ghostlight` isolated world. The asset id is the lowercase hex SHA-256
//! of that source with every line ending written as LF. A checkout that converts text files to
//! CRLF therefore ships the same source and the same id as a clean one.

use std::sync::{Arc, OnceLock};

use crate::install::icons::sha256_hex;

use super::wire::Assets;

/// The bundled page runtime source.
const BUNDLE: &str = include_str!("../../../../../../../browser/page-runtime/dist/world.bundle.js");

/// The page assets every protocol-4 connection receives, built once per process.
#[must_use]
pub fn page_assets() -> Arc<Assets> {
    static ASSETS: OnceLock<Arc<Assets>> = OnceLock::new();
    Arc::clone(ASSETS.get_or_init(|| {
        let source = BUNDLE.replace("\r\n", "\n");
        Arc::new(Assets {
            id: sha256_hex(source.as_bytes()),
            source,
        })
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::browser::adapter::chromium::protocol4::wire::{
        Outbound, RuntimeControlState, DIRECT_FRAME_BYTES,
    };

    /// The pinned asset id both test suites compare against.
    const PINNED_ID: &str = include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../tests/golden/protocol4/assets.sha256"
    ));

    /// The service ships the page source whose hash the page-asset tests pin, with LF line
    /// endings and no legacy include markers, so a checkout's line-ending conversion cannot change
    /// the id (commit 95faf5ee).
    #[test]
    fn the_asset_id_is_the_pinned_hash_of_the_expanded_source() {
        let assets = page_assets();
        assert_eq!(assets.id, PINNED_ID.trim());
        assert_eq!(assets.id, sha256_hex(assets.source.as_bytes()));
        assert!(!assets.source.contains("/*@include"));
        assert!(!assets.source.contains('\r'));
    }

    /// The page assets travel whole in `hello_accepted`, which is never chunked, so they must fit
    /// one native message the extension can receive.
    #[test]
    fn the_hello_accepted_frame_fits_one_native_message() {
        let frame = serde_json::to_vec(&Outbound::HelloAccepted {
            service_epoch: format!("service_{}", "0".repeat(32)),
            service_version: env!("CARGO_PKG_VERSION").into(),
            control_state: RuntimeControlState::Active,
            assets: (*page_assets()).clone(),
        })
        .expect("hello_accepted serializes");
        assert!(frame.len() < DIRECT_FRAME_BYTES, "{}", frame.len());
    }
}
