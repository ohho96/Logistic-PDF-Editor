//! Settings: folder, appearance and updates.

use std::path::PathBuf;

use egui::{RichText, Ui};

use super::{Settings, ThemeChoice, Toasts, apply_theme, theme};
use crate::updater::{UpdateState, Updater};

/// What the app should do after the settings window closes or a button is pressed.
pub enum Action {
    None,
    ChangeFolder(PathBuf),
    /// Save everything first: on Windows the installer takes over and the app exits at once.
    Install,
    Restart,
}

pub fn show(
    ctx: &egui::Context,
    open: &mut bool,
    settings: &mut Settings,
    updater: &mut Updater,
    root: Option<PathBuf>,
    toasts: &mut Toasts,
) -> Action {
    let mut action = Action::None;
    let modal = egui::Modal::new(egui::Id::unique("settings")).show(ctx, |ui: &mut Ui| {
        ui.set_width(480.0);
        ui.horizontal(|ui| {
            ui.label(RichText::new("Settings").strong().size(18.0));
            ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                if ui.small_button("×").clicked() {
                    *open = false;
                }
            });
        });
        ui.add_space(6.0);

        theme::section_label(ui, "Your folder");
        theme::soft_card(ui).show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.label(RichText::new(root.as_ref().map(|r| r.display().to_string()).unwrap_or_default()).monospace());
            ui.horizontal(|ui| {
                if ui.button("Open").clicked()
                    && let Some(root) = &root {
                        super::open_path(root);
                    }
                if ui.button("Use a different folder…").clicked()
                    && let Some(folder) = rfd::FileDialog::new().set_title("Choose your ohho96 folder").pick_folder() {
                        action = Action::ChangeFolder(crate::workspace::resolve_root(&folder));
                        *open = false;
                    }
            });
        });

        ui.add_space(6.0);
        theme::section_label(ui, "Appearance");
        ui.horizontal(|ui| {
            for (choice, label) in [(ThemeChoice::System, "Match system"), (ThemeChoice::Light, "Light"), (ThemeChoice::Dark, "Dark")] {
                if ui.selectable_label(settings.theme == choice, label).clicked() {
                    settings.theme = choice;
                    apply_theme(ui.ctx(), choice);
                }
            }
        });
        ui.horizontal(|ui| {
            ui.label("Text size");
            if ui.add(egui::Slider::new(&mut settings.zoom, 0.8..=1.5).step_by(0.05).show_value(false)).changed() {
                ui.ctx().set_zoom_factor(settings.zoom);
            }
            if ui.small_button("Reset").clicked() {
                settings.zoom = 1.0;
                ui.ctx().set_zoom_factor(1.0);
            }
        });

        ui.add_space(6.0);
        theme::section_label(ui, "Updates");
        theme::soft_card(ui).show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.label(format!("You have version {}.", env!("CARGO_PKG_VERSION")));
            match updater.state() {
                UpdateState::Idle => {}
                UpdateState::NotConfigured => {
                    theme::muted(ui, "This copy was built without update signing, so it can't update itself. Download new versions from the Releases page.");
                }
                UpdateState::Checking => {
                    ui.horizontal(|ui| {
                        ui.spinner();
                        ui.label("Checking for updates…");
                    });
                }
                UpdateState::UpToDate => {
                    ui.label(RichText::new("✓ You're up to date.").color(theme::SUCCESS));
                }
                UpdateState::Available { version, notes } => {
                    ui.label(RichText::new(format!("Version {version} is available.")).strong().color(theme::SUCCESS));
                    if !notes.trim().is_empty() {
                        egui::ScrollArea::vertical().max_height(140.0).show(ui, |ui| {
                            ui.label(notes);
                        });
                    }
                    theme::muted(ui, "Your templates, scripts and drivers stay as they are.");
                    if theme::primary(ui, "Download and install").clicked() {
                        action = Action::Install;
                    }
                }
                UpdateState::Downloading => {
                    ui.horizontal(|ui| {
                        ui.spinner();
                        ui.label("Downloading and checking the signature…");
                    });
                }
                UpdateState::Installed => {
                    ui.label(RichText::new("Update installed.").strong().color(theme::SUCCESS));
                    if theme::primary(ui, "Restart now").clicked() {
                        action = Action::Restart;
                    }
                }
                UpdateState::Failed(error) => {
                    ui.label(RichText::new(error).color(theme::DANGER));
                }
            }
            ui.horizontal(|ui| {
                if ui.button("Check now").clicked() {
                    updater.check(true);
                }
                ui.checkbox(&mut settings.auto_check_updates, "Check when the app starts");
            });
            if ui.link("Release notes and downloads").clicked() {
                let _ = open::that_detached("https://github.com/ohho96/Logistic-PDF-Editor/releases");
            }
        });
        let _ = &toasts;
    });
    if modal.should_close() {
        *open = false;
    }
    action
}
