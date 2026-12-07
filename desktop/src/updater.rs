//! In-app updates from GitHub Releases (signed with the project's updater key).
//!
//! Build-time settings (set by the release workflow):
//! - `LPE_UPDATER_PUBKEY`: public key that release signatures are checked against.
//!   Without it, the update check is turned off in that build.
//! - `LPE_UPDATE_ENDPOINT`: where `latest.json` lives. Defaults to this repo's
//!   latest GitHub release, so a fork only needs to change this.

use std::sync::{Arc, Mutex};

use cargo_packager_updater::{Config, Update, semver::Version};

pub const DEFAULT_ENDPOINT: &str = "https://github.com/ohho96/Logistic-PDF-Editor/releases/latest/download/latest.json";

pub fn pubkey() -> Option<&'static str> {
    option_env!("LPE_UPDATER_PUBKEY").filter(|key| !key.trim().is_empty())
}

pub fn endpoint() -> &'static str {
    option_env!("LPE_UPDATE_ENDPOINT").filter(|url| !url.trim().is_empty()).unwrap_or(DEFAULT_ENDPOINT)
}

#[derive(Clone, PartialEq)]
pub enum UpdateState {
    Idle,
    NotConfigured,
    Checking,
    UpToDate,
    Available {
        version: String,
        notes: String,
    },
    Downloading,
    /// Installed; the app needs a restart to use it.
    Installed,
    Failed(String),
}

pub struct Updater {
    ctx: egui::Context,
    state: Arc<Mutex<UpdateState>>,
    update: Arc<Mutex<Option<Update>>>,
    pub banner_dismissed: bool,
}

impl Updater {
    pub fn new(ctx: egui::Context) -> Updater {
        Updater {
            ctx,
            state: Arc::new(Mutex::new(UpdateState::Idle)),
            update: Arc::new(Mutex::new(None)),
            banner_dismissed: false,
        }
    }

    pub fn state(&self) -> UpdateState {
        self.state.lock().map(|s| s.clone()).unwrap_or(UpdateState::Idle)
    }

    fn set(state: &Arc<Mutex<UpdateState>>, ctx: &egui::Context, value: UpdateState) {
        if let Ok(mut guard) = state.lock() {
            *guard = value;
        }
        ctx.request_repaint();
    }

    /// Looks for a newer release in the background.
    pub fn check(&mut self, manual: bool) {
        let Some(pubkey) = pubkey() else {
            Self::set(&self.state, &self.ctx, if manual { UpdateState::NotConfigured } else { UpdateState::Idle });
            return;
        };
        if matches!(self.state(), UpdateState::Checking | UpdateState::Downloading) {
            return;
        }
        Self::set(&self.state, &self.ctx, UpdateState::Checking);
        let (state, slot, ctx) = (self.state.clone(), self.update.clone(), self.ctx.clone());
        std::thread::spawn(move || {
            let result = (|| -> anyhow::Result<Option<Update>> {
                let config =
                    Config { endpoints: vec![endpoint().parse()?], pubkey: pubkey.to_string(), ..Default::default() };
                let current: Version = env!("CARGO_PKG_VERSION").parse()?;
                Ok(cargo_packager_updater::UpdaterBuilder::new(current, config)
                    .timeout(std::time::Duration::from_secs(20))
                    .build()?
                    .check()?)
            })();
            let next = match result {
                Ok(Some(update)) => {
                    let next = UpdateState::Available {
                        version: update.version.clone(),
                        notes: update.body.clone().unwrap_or_default(),
                    };
                    if let Ok(mut guard) = slot.lock() {
                        *guard = Some(update);
                    }
                    next
                }
                Ok(None) => UpdateState::UpToDate,
                Err(error) => {
                    log::warn!("update check failed: {error}");
                    if manual { UpdateState::Failed(friendly(&error.to_string())) } else { UpdateState::Idle }
                }
            };
            Self::set(&state, &ctx, next);
        });
    }

    /// Downloads, verifies the signature and installs the update.
    pub fn install(&mut self) {
        let Some(update) = self.update.lock().ok().and_then(|mut g| g.take()) else { return };
        Self::set(&self.state, &self.ctx, UpdateState::Downloading);
        let (state, ctx) = (self.state.clone(), self.ctx.clone());
        std::thread::spawn(move || {
            let next = match update.download_and_install() {
                Ok(()) => UpdateState::Installed,
                Err(error) => UpdateState::Failed(friendly(&error.to_string())),
            };
            Self::set(&state, &ctx, next);
        });
    }
}

fn friendly(error: &str) -> String {
    if error.contains("dns") || error.contains("connect") || error.contains("timed out") {
        "Couldn't reach GitHub. Check the internet connection and try again.".into()
    } else if error.to_lowercase().contains("signature") {
        "The download's signature didn't match, so it was not installed.".into()
    } else {
        error.to_string()
    }
}

/// Starts the (updated) app. Call while this one is shutting down, after its
/// state has been saved.
pub fn relaunch() {
    // Inside an AppImage the running file is $APPIMAGE (current_exe points into the mount).
    let exe = std::env::var_os("APPIMAGE").map(std::path::PathBuf::from).or_else(|| std::env::current_exe().ok());
    if let Some(exe) = exe
        && let Err(error) = std::process::Command::new(&exe).spawn()
    {
        log::warn!("Could not restart {}: {error}", exe.display());
    }
}
