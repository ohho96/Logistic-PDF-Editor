//! First launch: choose where forms, scripts and drivers live.

use std::path::PathBuf;

use egui::{Align, Layout, RichText, Ui};

use super::theme;
use crate::model::{DOC_CATALOG_FILENAME, DRIVERS_FILENAME};
use crate::workspace::{default_root, resolve_root};

#[derive(Default)]
pub struct SetupState {
    picked: Option<PathBuf>,
}

fn describe(root: &std::path::Path) -> String {
    if !root.exists() {
        return "New folder. It will be created.".into();
    }
    let has_drivers = root.join(DRIVERS_FILENAME).exists();
    let has_templates = root.join(DOC_CATALOG_FILENAME).exists();
    match (has_drivers, has_templates) {
        (true, true) => "Found your existing templates, scripts and drivers.".into(),
        (true, false) => "Found your existing drivers.".into(),
        (false, true) => "Found your existing templates and scripts.".into(),
        _ => "Folder exists. App files will be added to it.".into(),
    }
}

/// Returns the folder to use once the user confirms.
pub fn show(ui: &mut Ui, state: &mut SetupState) -> Option<PathBuf> {
    let mut chosen = None;
    let default = default_root();
    let target = state.picked.clone().unwrap_or_else(|| default.clone());
    ui.with_layout(Layout::top_down(Align::Center), |ui| {
        ui.add_space((ui.available_height() * 0.16).max(24.0));
        theme::card(ui).show(ui, |ui| {
            ui.set_width(520.0);
            ui.vertical_centered(|ui| {
                ui.label(RichText::new("📄").size(40.0));
                ui.label(RichText::new("Welcome to Logistic PDF Editor").size(22.0).strong());
                theme::muted(ui, "Fill your BOLs, PODs and rate confirmations in seconds.");
            });
            ui.add_space(16.0);
            theme::section_label(ui, "Where should your paperwork live?");
            theme::soft_card(ui).show(ui, |ui| {
                ui.set_width(ui.available_width());
                ui.label(RichText::new(target.display().to_string()).monospace());
                theme::muted(ui, describe(&target));
            });
            ui.add_space(4.0);
            theme::muted(
                ui,
                "Everything stays on this computer: templates in doc/, field layouts in scripts/, \
                 finished copies in out/, and drivers in Driver.ohho96. If you used the web version, \
                 pick the same ohho96 folder and everything carries over.",
            );
            ui.add_space(14.0);
            ui.horizontal(|ui| {
                if theme::primary(ui, "Use this folder").clicked() {
                    chosen = Some(target.clone());
                }
                if ui.button("Choose another folder…").clicked()
                    && let Some(folder) = rfd::FileDialog::new().set_title("Choose your ohho96 folder").pick_folder()
                {
                    state.picked = Some(resolve_root(&folder));
                }
                if state.picked.is_some() && theme::ghost(ui, "Reset").clicked() {
                    state.picked = None;
                }
            });
        });
    });
    chosen
}
