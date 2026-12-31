# Vendored `tinyasr`

Source: <https://github.com/dkaraush/tinyasr>
Commit: `c2e03f26442ab2e4b9e14c3919a85eede2f86d84`
License: Apache License 2.0 (see [LICENSE](LICENSE))

Only the zero-dependency Rust library sources (`src/`, `include/`, `Cargo.toml`, `README.md`, `LICENSE`) are vendored here (~789 KB). Pre-trained model packs are not stored in this repository; they are downloaded on demand with SHA-256 verification from <https://huggingface.co/TelegramMessenger/TinyASR> into the user's app data directory.

Vendoring avoids downloading the ~2 GB upstream git repository (which commits model bundles into git history) during builds and CI.

Local adjustments relative to upstream:
- Added `#![allow(clippy::all, dead_code)]` to `src/lib.rs` so workspace `cargo clippy -- -D warnings` does not fail on upstream style lints.
- Removed `[profile.release]` from `Cargo.toml` because Cargo ignores non-root package profiles in a workspace.
