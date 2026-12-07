//! Templates: the blank PDF/JPG forms you reuse.

use std::path::PathBuf;

use egui::{Align, Layout, RichText, Sense, Ui};

use super::{Data, Nav, PageTextures, Toasts, theme};
use crate::model::extension_of;

#[derive(Default)]
pub struct TemplatesState {
    confirm_delete: Option<String>,
    rename: Option<(String, String)>,
}

fn add_files(paths: Vec<PathBuf>, data: &mut Data, toasts: &mut Toasts) {
    let mut added = 0;
    for path in paths {
        let file_name = path.file_name().and_then(|n| n.to_str()).unwrap_or("file").to_string();
        let ext = extension_of(&file_name);
        if matches!(ext.as_str(), "png" | "docx" | "xlsx" | "xls" | "csv") {
            toasts.info(format!("{file_name}: convert it to PDF first on the Convert page."));
            continue;
        }
        let name = file_name.rsplit_once('.').map(|(base, _)| base.to_string()).unwrap_or(file_name.clone());
        match std::fs::read(&path).map_err(anyhow::Error::from).and_then(|bytes| {
            if ext == "pdf" {
                crate::pdf::page_count(&bytes)?;
            }
            data.ws.add_template(&mut data.catalog, &name, &file_name, &bytes)
        }) {
            Ok(_) => added += 1,
            Err(error) => toasts.error(format!("{file_name}: {error}")),
        }
    }
    if added > 0 {
        toasts.success(format!("Added {added} template{}", if added == 1 { "" } else { "s" }));
    }
}

pub fn show(
    ui: &mut Ui,
    state: &mut TemplatesState,
    data: &mut Data,
    textures: &mut PageTextures,
    toasts: &mut Toasts,
    nav: &mut Option<Nav>,
) {
    let dropped: Vec<PathBuf> =
        ui.ctx().input(|i| i.raw.dropped_files.iter().map(|f| f.path().to_path_buf()).collect());
    if !dropped.is_empty() {
        add_files(dropped, data, toasts);
    }

    ui.horizontal(|ui| {
        ui.vertical(|ui| {
            theme::page_header(ui, "Templates", "Blank forms you fill again and again. Drop PDF or JPG files here.")
        });
        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
            if theme::primary(ui, "+  Add templates…").clicked()
                && let Some(paths) = rfd::FileDialog::new()
                    .add_filter("PDF or JPG", &["pdf", "jpg", "jpeg"])
                    .set_title("Add templates")
                    .pick_files()
            {
                add_files(paths, data, toasts);
            }
        });
    });

    if data.catalog.items.is_empty() {
        if theme::empty_state(
            ui,
            "🗋",
            "No templates yet",
            "Add the blank BOL, POD or rate confirmation you fill every load.",
            Some("Add templates…"),
        ) && let Some(paths) = rfd::FileDialog::new().add_filter("PDF or JPG", &["pdf", "jpg", "jpeg"]).pick_files()
        {
            add_files(paths, data, toasts);
        }
        return;
    }

    let items = data.catalog.items.clone();
    let card_w = 216.0;
    egui::ScrollArea::vertical().auto_shrink([false, false]).show(ui, |ui| {
        ui.horizontal_wrapped(|ui| {
            ui.spacing_mut().item_spacing = egui::vec2(14.0, 14.0);
            for item in &items {
                let scripts: Vec<(String, String)> = data
                    .scripts
                    .iter()
                    .filter(|s| s.document_id == item.id)
                    .map(|s| (s.script_id.clone(), s.name.clone()))
                    .collect();
                theme::card(ui).inner_margin(egui::Margin::same(10)).show(ui, |ui| {
                    ui.vertical(|ui| {
                        ui.set_width(card_w);
                        let thumb_w = card_w;
                        let (rect, response) =
                            ui.allocate_exact_size(egui::vec2(thumb_w, thumb_w * 1.25), Sense::click());
                        let p = theme::palette(ui);
                        ui.painter().rect_filled(rect, 6, p.canvas);
                        match textures.get(ui.ctx(), data, &item.id, 0, thumb_w * 2.0) {
                            Ok(texture) => {
                                let size = texture.resolution_vec2();
                                let scale = (rect.width() / size.x).min(rect.height() / size.y);
                                let image_rect = egui::Rect::from_center_size(rect.center(), size * scale);
                                ui.painter().image(
                                    texture.id(),
                                    image_rect,
                                    egui::Rect::from_min_max(egui::pos2(0.0, 0.0), egui::pos2(1.0, 1.0)),
                                    egui::Color32::WHITE,
                                );
                            }
                            Err(error) => {
                                ui.painter().text(
                                    rect.center(),
                                    egui::Align2::CENTER_CENTER,
                                    "⚠",
                                    egui::FontId::proportional(28.0),
                                    theme::WARNING,
                                );
                                response.clone().on_hover_text(error);
                            }
                        }
                        if response.double_clicked() {
                            super::open_path(&data.ws.template_path(item));
                        }
                        ui.add_space(4.0);
                        ui.horizontal(|ui| {
                            ui.add(egui::Label::new(RichText::new(&item.name).strong()).truncate());
                            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                                theme::badge(
                                    ui,
                                    if item.is_pdf() { "PDF" } else { "JPG" },
                                    if item.is_pdf() { theme::DANGER } else { theme::WARNING },
                                );
                            });
                        });
                        if scripts.is_empty() {
                            theme::muted(ui, "No script yet");
                        } else {
                            theme::muted(
                                ui,
                                format!("{} script{}", scripts.len(), if scripts.len() == 1 { "" } else { "s" }),
                            );
                        }
                        ui.horizontal(|ui| {
                            if scripts.is_empty() {
                                if theme::primary(ui, "Mark fields").clicked() {
                                    *nav = Some(Nav::NewScriptFor(item.id.clone()));
                                }
                            } else if theme::primary(ui, "Fill").clicked() {
                                *nav = Some(Nav::FillScript(scripts[0].0.clone()));
                            }
                            ui.menu_button("•••", |ui| {
                                if ui.button("New script from this template").clicked() {
                                    *nav = Some(Nav::NewScriptFor(item.id.clone()));
                                    ui.close();
                                }
                                for (id, name) in &scripts {
                                    if ui.button(format!("Edit script “{name}”")).clicked() {
                                        *nav = Some(Nav::EditScript(id.clone()));
                                        ui.close();
                                    }
                                }
                                if ui.button("Rename").clicked() {
                                    state.rename = Some((item.id.clone(), item.name.clone()));
                                    ui.close();
                                }
                                if ui.button("Open file").clicked() {
                                    super::open_path(&data.ws.template_path(item));
                                    ui.close();
                                }
                                ui.separator();
                                if ui.button(RichText::new("Delete…").color(theme::DANGER)).clicked() {
                                    state.confirm_delete = Some(item.id.clone());
                                    ui.close();
                                }
                            });
                        });
                    })
                });
            }
        });
    });

    if let Some((id, mut name)) = state.rename.take() {
        let mut keep = true;
        let modal = egui::Modal::new(egui::Id::unique("rename-template")).show(ui.ctx(), |ui| {
            ui.set_width(360.0);
            ui.label(RichText::new("Rename template").strong().size(16.0));
            let edit = ui.add(egui::TextEdit::singleline(&mut name).desired_width(f32::INFINITY));
            edit.request_focus();
            ui.horizontal(|ui| {
                let enter = edit.lost_focus() && ui.input(|i| i.key_pressed(egui::Key::Enter));
                if theme::primary(ui, "Save").clicked() || enter {
                    if let Some(item) = data.catalog.items.iter_mut().find(|item| item.id == id) {
                        item.name = name.trim().to_string();
                    }
                    if let Err(error) = data.ws.save_catalog(&data.catalog) {
                        toasts.error(error.to_string());
                    }
                    keep = false;
                }
                if ui.button("Cancel").clicked() {
                    keep = false;
                }
            });
        });
        if modal.should_close() {
            keep = false;
        }
        if keep {
            state.rename = Some((id, name));
        }
    }

    if let Some(id) = state.confirm_delete.clone() {
        let used: Vec<String> = data.scripts.iter().filter(|s| s.document_id == id).map(|s| s.name.clone()).collect();
        let name = data.template(&id).map(|t| t.name.clone()).unwrap_or_default();
        let modal = egui::Modal::new(egui::Id::unique("delete-template")).show(ui.ctx(), |ui| {
            ui.set_width(380.0);
            ui.label(RichText::new(format!("Delete “{name}”?")).strong().size(16.0));
            if used.is_empty() {
                theme::muted(ui, "The file is removed from doc/. Filled copies in out/ are kept.");
            } else {
                ui.label(
                    RichText::new(format!("These scripts use it and will stop working: {}", used.join(", ")))
                        .color(theme::WARNING),
                );
            }
            ui.horizontal(|ui| {
                if theme::danger(ui, "Delete").clicked() {
                    match data.ws.remove_template(&mut data.catalog, &id) {
                        Ok(()) => {
                            data.forget_template(&id);
                            textures.forget(&id);
                            toasts.success(format!("Deleted {name}"));
                        }
                        Err(error) => toasts.error(error.to_string()),
                    }
                    state.confirm_delete = None;
                }
                if ui.button("Cancel").clicked() {
                    state.confirm_delete = None;
                }
            });
        });
        if modal.should_close() {
            state.confirm_delete = None;
        }
    }
}
