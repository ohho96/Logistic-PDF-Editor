//! Scripts: mark where each value goes on a template.

use std::time::{Duration, Instant};

use egui::{
    Align, Align2, Color32, CornerRadius, FontId, Key, Layout, Pos2, Rect, RichText, Sense, Stroke, StrokeKind, Ui,
    Vec2,
};

use super::{Data, Nav, PageTextures, Toasts, theme};
use crate::fields::{
    TOOLBAR_KINDS, custom_label, default_person_for, kind_label, person_option_label, slot_display_label, slot_person,
};
use crate::model::{Person, ScriptSlot, SlotKind, StoredScript, new_id};

#[derive(Clone, Copy)]
enum Handle {
    TopLeft,
    TopRight,
    BottomLeft,
    BottomRight,
}

enum Drag {
    Create { start: Pos2 },
    Move { id: String, grab: Vec2 },
    Resize { id: String, anchor: Pos2 },
}

struct NewScript {
    doc_id: String,
    name: String,
}

pub struct ScriptsState {
    current: Option<String>,
    working: Option<StoredScript>,
    page: usize,
    tool: SlotKind,
    person: Person,
    repeat: bool,
    fixed: String,
    selected: Option<String>,
    drag: Option<Drag>,
    zoom: f32,
    new_script: Option<NewScript>,
    confirm_delete: bool,
    renaming: Option<String>,
    changed_at: Option<Instant>,
    undo: Vec<Vec<ScriptSlot>>,
    saved_flash: Option<Instant>,
}

impl Default for ScriptsState {
    fn default() -> Self {
        ScriptsState {
            current: None,
            working: None,
            page: 0,
            tool: SlotKind::Signature,
            person: Person::Driver(0),
            repeat: true,
            fixed: String::new(),
            selected: None,
            drag: None,
            zoom: 1.0,
            new_script: None,
            confirm_delete: false,
            renaming: None,
            changed_at: None,
            undo: Vec::new(),
            saved_flash: None,
        }
    }
}

impl ScriptsState {
    pub fn start_new(&mut self, doc_id: &str) {
        self.new_script = Some(NewScript { doc_id: doc_id.to_string(), name: String::new() });
    }

    pub fn open(&mut self, script_id: &str) {
        self.current = Some(script_id.to_string());
        self.working = None;
        self.page = 0;
        self.selected = None;
        self.undo.clear();
    }

    fn snapshot(&mut self) {
        if let Some(script) = &self.working {
            self.undo.push(script.slots.clone());
            if self.undo.len() > 100 {
                self.undo.remove(0);
            }
        }
    }

    fn touch(&mut self) {
        self.changed_at = Some(Instant::now());
    }

    fn flush(&mut self, data: &mut Data, toasts: &mut Toasts) {
        if self.changed_at.take().is_none() {
            return;
        }
        if let Some(script) = self.working.clone() {
            match data.upsert_script(script) {
                Ok(()) => self.saved_flash = Some(Instant::now()),
                Err(error) => toasts.error(format!("Could not save the script: {error}")),
            }
        }
    }
}

fn default_box(kind: &SlotKind) -> (f64, f64) {
    match kind {
        SlotKind::Signature => (170.0, 36.0),
        SlotKind::Initials => (56.0, 30.0),
        SlotKind::Date => (90.0, 20.0),
        _ => (150.0, 20.0),
    }
}

pub fn show(
    ui: &mut Ui,
    state: &mut ScriptsState,
    data: &mut Data,
    textures: &mut PageTextures,
    toasts: &mut Toasts,
    nav: &mut Option<Nav>,
) {
    // Keep the working copy in sync with the selected script.
    if state.current.is_none() {
        state.current = data.scripts.first().map(|s| s.script_id.clone());
    }
    if state.working.as_ref().map(|w| &w.script_id) != state.current.as_ref() {
        state.flush(data, toasts);
        state.working = state.current.as_deref().and_then(|id| data.script(id)).cloned();
        state.selected = None;
        state.undo.clear();
        state.page = 0;
    }

    if let Some(new) = &mut state.new_script {
        let mut create = None;
        let mut cancel = false;
        let modal = egui::Modal::new(egui::Id::unique("new-script")).show(ui.ctx(), |ui| {
            ui.set_width(420.0);
            ui.label(RichText::new("New script").strong().size(17.0));
            theme::muted(ui, "A script remembers where each value goes on one template.");
            ui.add_space(6.0);
            theme::section_label(ui, "Template");
            let current =
                data.template(&new.doc_id).map(|t| t.name.clone()).unwrap_or_else(|| "Choose a template".into());
            egui::ComboBox::from_id_salt("new-script-template").selected_text(current).width(380.0).show_ui(ui, |ui| {
                for item in &data.catalog.items {
                    ui.selectable_value(&mut new.doc_id, item.id.clone(), &item.name);
                }
            });
            theme::section_label(ui, "Name");
            let edit = ui
                .add(egui::TextEdit::singleline(&mut new.name).hint_text("e.g. BOL — Long Beach").desired_width(380.0));
            if new.name.is_empty() {
                edit.request_focus();
            }
            ui.add_space(6.0);
            ui.horizontal(|ui| {
                let valid = !new.doc_id.is_empty() && data.template(&new.doc_id).is_some();
                let enter = edit.lost_focus() && ui.input(|i| i.key_pressed(Key::Enter));
                if theme::primary_enabled(ui, valid, "Create and mark fields").clicked() || (enter && valid) {
                    let name = if new.name.trim().is_empty() {
                        data.template(&new.doc_id).map(|t| t.name.clone()).unwrap_or_default()
                    } else {
                        new.name.clone()
                    };
                    create = Some((name, new.doc_id.clone()));
                }
                if ui.button("Cancel").clicked() {
                    cancel = true;
                }
            });
        });
        if modal.should_close() {
            cancel = true;
        }
        if let Some((name, doc_id)) = create {
            match data.ws.create_script(&name, &doc_id, Vec::new()) {
                Ok(script) => {
                    let id = script.script_id.clone();
                    data.scripts.insert(0, script);
                    state.open(&id);
                    state.new_script = None;
                    toasts.info("Pick a field type, then drag on the page to draw a box.");
                }
                Err(error) => toasts.error(error.to_string()),
            }
        } else if cancel {
            state.new_script = None;
        }
    }

    let Some(mut script) = state.working.take() else {
        script_list(ui, state, data, toasts, nav);
        if data.catalog.items.is_empty() {
            theme::empty_state(
                ui,
                "▣",
                "Add a template first",
                "Scripts are built on top of a blank form from Templates.",
                None,
            );
        } else if theme::empty_state(
            ui,
            "▣",
            "No scripts yet",
            "Create one to mark where names, dates and signatures go.",
            Some("New script…"),
        ) {
            state.start_new(&data.catalog.items[0].id.clone());
        }
        return;
    };

    // Three fixed columns: script list | page editor | box inspector.
    let (left, center, right, full) = theme::column_rects(ui, 230.0, 250.0, 16.0);
    theme::in_rect(ui, left, "script-list", |ui| script_list(ui, state, data, toasts, nav));
    theme::in_rect(ui, center, "script-editor", |ui| editor(ui, state, &mut script, data, textures, toasts, nav));
    theme::in_rect(ui, right, "script-inspector", |ui| inspector(ui, state, &mut script));
    theme::finish_columns(ui, full);
    state.working = Some(script);

    // Auto-save shortly after the last change (not mid-drag).
    if state.drag.is_none() && state.changed_at.is_some_and(|at| at.elapsed() > Duration::from_millis(500)) {
        state.flush(data, toasts);
    }
    if state.changed_at.is_some() {
        ui.ctx().request_repaint_after(Duration::from_millis(250));
    }
}

fn script_list(ui: &mut Ui, state: &mut ScriptsState, data: &mut Data, toasts: &mut Toasts, nav: &mut Option<Nav>) {
    let p = theme::palette(ui);
    {
        {
            theme::page_header(ui, "Scripts", "Where each value goes on a form.");
            ui.horizontal(|ui| {
                if theme::primary_enabled(ui, !data.catalog.items.is_empty(), "+ New").clicked() {
                    state.start_new(&data.catalog.items[0].id.clone());
                }
                if ui.button("Import…").on_hover_text("Import a .script.ohho96 someone shared with you").clicked() {
                    import_share(state, data, toasts);
                }
            });
            ui.add_space(6.0);
            egui::ScrollArea::vertical().auto_shrink([false, false]).show(ui, |ui| {
                for script in data.scripts.clone() {
                    let selected = state.current.as_deref() == Some(&script.script_id);
                    let template = data
                        .template(&script.document_id)
                        .map(|t| t.name.clone())
                        .unwrap_or_else(|| "Missing template".into());
                    let frame = egui::Frame::new()
                        .fill(if selected { p.brand_soft } else { p.surface })
                        .stroke(Stroke::new(1.0, if selected { theme::BRAND } else { p.border }))
                        .corner_radius(CornerRadius::same(10))
                        .inner_margin(egui::Margin::symmetric(12, 8));
                    let response = frame
                        .show(ui, |ui| {
                            ui.set_width(ui.available_width());
                            ui.label(RichText::new(&script.name).strong());
                            ui.label(
                                RichText::new(format!("{template} · {} fields", script.slots.len()))
                                    .small()
                                    .color(p.muted),
                            );
                        })
                        .response
                        .interact(Sense::click());
                    if response.clicked() {
                        state.flush(data, toasts);
                        state.open(&script.script_id);
                    }
                    if response.double_clicked() {
                        *nav = Some(Nav::FillScript(script.script_id.clone()));
                    }
                    ui.add_space(2.0);
                }
            });
        }
    }
}

fn import_share(state: &mut ScriptsState, data: &mut Data, toasts: &mut Toasts) {
    let Some(path) = rfd::FileDialog::new()
        .add_filter("Shared script", &["ohho96", "json"])
        .set_title("Import a shared script")
        .pick_file()
    else {
        return;
    };
    let result = (|| -> anyhow::Result<StoredScript> {
        let raw = std::fs::read_to_string(&path)?;
        let pack = crate::share::parse(&raw)?;
        let bytes = crate::share::decode_data_url(&pack.template.data_url)?;
        let doc = data.ws.add_template(&mut data.catalog, &pack.template.name, &pack.template.file_name, &bytes)?;
        let script = data.ws.create_script(&pack.name, &doc.id, pack.slots)?;
        data.scripts.insert(0, script.clone());
        Ok(script)
    })();
    match result {
        Ok(script) => {
            toasts.success(format!("Imported “{}” with its template", script.name));
            state.open(&script.script_id);
        }
        Err(error) => toasts.error(error.to_string()),
    }
}

fn export_share(script: &StoredScript, data: &mut Data, toasts: &mut Toasts) {
    let result = (|| -> anyhow::Result<Option<std::path::PathBuf>> {
        let template = data
            .template(&script.document_id)
            .cloned()
            .ok_or_else(|| anyhow::anyhow!("Template not found. Add it on Templates before sharing."))?;
        let bytes = data.template_bytes(&script.document_id)?;
        let raw = crate::share::build(
            &script.name,
            &script.slots,
            &template.name,
            &template.file_name,
            &template.content_type,
            &bytes,
        )?;
        let Some(path) = rfd::FileDialog::new()
            .set_file_name(crate::share::share_file_name(&script.name))
            .set_title("Share script")
            .save_file()
        else {
            return Ok(None);
        };
        std::fs::write(&path, raw)?;
        Ok(Some(path))
    })();
    match result {
        Ok(Some(path)) => toasts.file("Saved. Send this file to a colleague; they import it on Scripts.", path),
        Ok(None) => {}
        Err(error) => toasts.error(error.to_string()),
    }
}

fn inspector(ui: &mut Ui, state: &mut ScriptsState, script: &mut StoredScript) {
    let p = theme::palette(ui);
    {
        {
            egui::ScrollArea::vertical().auto_shrink([false, false]).show(ui, |ui| {
                let selected = state.selected.clone().and_then(|id| script.slots.iter().position(|s| s.id == id));
                let Some(index) = selected else {
                    theme::card(ui).show(ui, |ui| {
                        ui.set_width(ui.available_width());
                        ui.label(RichText::new("How to mark fields").strong());
                        ui.add_space(4.0);
                        for line in [
                            "1. Pick a field type above the page.",
                            "2. Drag on the page to draw a box, or click to drop one.",
                            "3. Click a box to edit it here. Drag to move, corners to resize.",
                            "Delete removes a box · arrows nudge · Ctrl+Z undoes.",
                        ] {
                            ui.label(RichText::new(line).color(p.muted));
                        }
                    });
                    ui.add_space(8.0);
                    theme::section_label(ui, "Fields on this script");
                    let groups = crate::fields::group_slots(&script.slots);
                    if groups.is_empty() {
                        theme::muted(ui, "None yet.");
                    }
                    for group in &groups {
                        ui.horizontal(|ui| {
                            let (rect, _) = ui.allocate_exact_size(egui::vec2(10.0, 10.0), Sense::hover());
                            ui.painter().circle_filled(rect.center(), 4.5, theme::kind_color(&group.kind));
                            let name = crate::fields::group_display_name(group, &groups);
                            let suffix = if group.slots.len() > 1 { format!(" ×{}", group.slots.len()) } else { String::new() };
                            ui.label(format!("{name}{suffix}"));
                            if group.is_prefill() {
                                theme::badge(ui, "fixed", p.muted);
                            }
                        });
                    }
                    return;
                };

                let before = script.slots[index].clone();
                let mut slot = before.clone();
                theme::card(ui).show(ui, |ui| {
                    ui.set_width(ui.available_width());
                    ui.horizontal(|ui| {
                        ui.label(RichText::new("Selected box").strong());
                        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                            if ui.small_button("×").on_hover_text("Deselect (Esc)").clicked() {
                                state.selected = None;
                            }
                        });
                    });
                    theme::section_label(ui, "Field");
                    egui::ComboBox::from_id_salt("slot-kind").selected_text(kind_label(&slot.kind).to_string()).width(210.0).show_ui(ui, |ui| {
                        for kind in TOOLBAR_KINDS.iter().chain([SlotKind::PartnerNumber].iter()) {
                            ui.selectable_value(&mut slot.kind, kind.clone(), kind_label(kind));
                        }
                    });
                    theme::section_label(ui, "Filled by");
                    let mut person = slot_person(&slot);
                    egui::ComboBox::from_id_salt("slot-person").selected_text(person_option_label(person)).width(210.0).show_ui(ui, |ui| {
                        for option in Person::ALL {
                            ui.selectable_value(&mut person, option, person_option_label(option));
                        }
                    });
                    slot.driver_index = Some(person);

                    theme::section_label(ui, "Column name");
                    let mut label = custom_label(&slot).unwrap_or_default();
                    ui.add(egui::TextEdit::singleline(&mut label).hint_text(slot_display_label(&ScriptSlot { label: None, ..slot.clone() })).desired_width(f32::INFINITY))
                        .on_hover_text("Name this column to match your TMS export header (e.g. “Container #”). Then paste the export with its header row on Fill.");
                    slot.label = if label.trim().is_empty() { None } else { Some(label.trim().to_string()) };

                    theme::section_label(ui, "Fixed value");
                    let mut fixed = slot.prefill.clone().unwrap_or_default();
                    ui.add(egui::TextEdit::singleline(&mut fixed).hint_text("Stamped every time (optional)").desired_width(f32::INFINITY));
                    slot.prefill = if fixed.trim().is_empty() { None } else { Some(fixed) };

                    let peers = script.slots.iter().filter(|s| s.id != slot.id && crate::fields::slot_group_key(s) == crate::fields::slot_group_key(&slot)).count();
                    let mut linked = slot.reference.is_none();
                    if ui.checkbox(&mut linked, "Same value as other boxes of this field").on_hover_text("Type the value once; it goes in every linked box.").changed() {
                        slot.reference = if linked { None } else { Some(new_id()) };
                    }
                    if linked && peers > 0 {
                        theme::muted(ui, format!("Linked with {peers} other box{}", if peers == 1 { "" } else { "es" }));
                    }

                    theme::section_label(ui, "Position (pt)");
                    egui::Grid::new("slot-geom").num_columns(4).spacing([6.0, 4.0]).show(ui, |ui| {
                        ui.label("X");
                        ui.add(egui::DragValue::new(&mut slot.x).speed(0.5).max_decimals(1).range(0.0..=5000.0));
                        ui.label("Y");
                        ui.add(egui::DragValue::new(&mut slot.y).speed(0.5).max_decimals(1).range(0.0..=5000.0));
                        ui.end_row();
                        ui.label("W");
                        ui.add(egui::DragValue::new(&mut slot.width).speed(0.5).max_decimals(1).range(4.0..=5000.0));
                        ui.label("H");
                        ui.add(egui::DragValue::new(&mut slot.height).speed(0.5).max_decimals(1).range(4.0..=5000.0));
                        ui.end_row();
                    });
                    ui.add_space(6.0);
                    ui.horizontal(|ui| {
                        if ui.button("Duplicate").on_hover_text("Ctrl+D").clicked() {
                            duplicate_selected(state, script);
                        }
                        if theme::danger(ui, "Delete").clicked() {
                            state.snapshot();
                            script.slots.retain(|s| s.id != slot.id);
                            state.selected = None;
                            state.touch();
                        }
                    });
                });
                if slot != before && script.slots.iter().any(|s| s.id == before.id) {
                    if state.changed_at.is_none() {
                        state.undo.push(script.slots.clone());
                    }
                    if let Some(target) = script.slots.iter_mut().find(|s| s.id == before.id) {
                        *target = slot;
                    }
                    state.touch();
                }
            });
        }
    }
}

fn duplicate_selected(state: &mut ScriptsState, script: &mut StoredScript) {
    let Some(slot) = state.selected.as_ref().and_then(|id| script.slots.iter().find(|s| &s.id == id)).cloned() else {
        return;
    };
    state.snapshot();
    let mut copy = slot;
    copy.id = new_id();
    copy.y += copy.height + 6.0;
    state.selected = Some(copy.id.clone());
    script.slots.push(copy);
    state.touch();
}

fn handle_rects(rect: Rect) -> [(Handle, Rect); 4] {
    let s = Vec2::splat(10.0);
    [
        (Handle::TopLeft, Rect::from_center_size(rect.left_top(), s)),
        (Handle::TopRight, Rect::from_center_size(rect.right_top(), s)),
        (Handle::BottomLeft, Rect::from_center_size(rect.left_bottom(), s)),
        (Handle::BottomRight, Rect::from_center_size(rect.right_bottom(), s)),
    ]
}

fn opposite(rect: Rect, handle: Handle) -> Pos2 {
    match handle {
        Handle::TopLeft => rect.right_bottom(),
        Handle::TopRight => rect.left_bottom(),
        Handle::BottomLeft => rect.right_top(),
        Handle::BottomRight => rect.left_top(),
    }
}

#[allow(clippy::too_many_arguments)]
fn editor(
    ui: &mut Ui,
    state: &mut ScriptsState,
    script: &mut StoredScript,
    data: &mut Data,
    textures: &mut PageTextures,
    toasts: &mut Toasts,
    nav: &mut Option<Nav>,
) {
    let p = theme::palette(ui);

    // Header: name, save status, actions.
    ui.horizontal(|ui| {
        if let Some(name) = &mut state.renaming {
            let edit = ui.add(egui::TextEdit::singleline(name).font(egui::TextStyle::Heading).desired_width(320.0));
            edit.request_focus();
            if edit.lost_focus() {
                if !name.trim().is_empty() {
                    script.name = name.trim().to_string();
                    state.touch();
                }
                state.renaming = None;
            }
        } else {
            let title = ui.add(egui::Label::new(RichText::new(&script.name).heading().strong()).sense(Sense::click()));
            if title.on_hover_text("Click to rename").clicked() {
                state.renaming = Some(script.name.clone());
            }
        }
        let status = if state.changed_at.is_some() {
            RichText::new("Saving…").color(p.muted)
        } else if state.saved_flash.is_some_and(|t| t.elapsed() < Duration::from_secs(2)) {
            RichText::new("✓ Saved").color(theme::SUCCESS)
        } else {
            RichText::new("All changes saved").color(p.muted)
        };
        ui.label(status.small());
        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
            if theme::primary(ui, "Fill this →").clicked() {
                state.flush(data, toasts);
                *nav = Some(Nav::FillScript(script.script_id.clone()));
            }
            ui.menu_button("•••", |ui| {
                if ui.button("Share with a colleague…").clicked() {
                    state.flush(data, toasts);
                    export_share(script, data, toasts);
                    ui.close();
                }
                if ui.button("Duplicate script").clicked() {
                    match data.ws.create_script(
                        &format!("{} copy", script.name),
                        &script.document_id,
                        script.slots.clone(),
                    ) {
                        Ok(copy) => {
                            let id = copy.script_id.clone();
                            data.scripts.insert(0, copy);
                            state.flush(data, toasts);
                            state.open(&id);
                        }
                        Err(error) => toasts.error(error.to_string()),
                    }
                    ui.close();
                }
                if ui.button("Rename").clicked() {
                    state.renaming = Some(script.name.clone());
                    ui.close();
                }
                ui.separator();
                if ui.button(RichText::new("Delete script…").color(theme::DANGER)).clicked() {
                    state.confirm_delete = true;
                    ui.close();
                }
            });
        });
    });

    // Tool bar: field kinds, person, repeat, fixed value.
    theme::card(ui).inner_margin(egui::Margin::symmetric(12, 10)).show(ui, |ui| {
        ui.set_width(ui.available_width());
        ui.horizontal_wrapped(|ui| {
            ui.spacing_mut().item_spacing = egui::vec2(6.0, 6.0);
            for kind in TOOLBAR_KINDS.iter() {
                if theme::kind_chip(ui, kind, kind_label(kind), state.tool == *kind).clicked() {
                    state.tool = kind.clone();
                    state.person = default_person_for(kind);
                }
            }
        });
        ui.horizontal(|ui| {
            ui.label("For");
            egui::ComboBox::from_id_salt("tool-person")
                .selected_text(person_option_label(state.person))
                .width(190.0)
                .show_ui(ui, |ui| {
                    for option in Person::ALL {
                        ui.selectable_value(&mut state.person, option, person_option_label(option));
                    }
                });
            ui.checkbox(&mut state.repeat, "Same value in every box")
                .on_hover_text("Linked boxes get one column on Fill.");
            ui.add(
                egui::TextEdit::singleline(&mut state.fixed).hint_text("Fixed value (optional)").desired_width(170.0),
            )
            .on_hover_text("Stamped every time; no column on Fill.");
        });
    });

    // Page navigation + zoom.
    let sizes = match data.page_sizes(&script.document_id) {
        Ok(sizes) => sizes,
        Err(error) => {
            theme::empty_state(
                ui,
                "⚠",
                "Template missing",
                &format!("{error}. Re-add the template, or delete this script."),
                None,
            );
            return;
        }
    };
    state.page = state.page.min(sizes.len().saturating_sub(1));
    ui.horizontal(|ui| {
        if ui.add_enabled(state.page > 0, egui::Button::new("◀")).clicked() {
            state.page -= 1;
        }
        ui.label(format!("Page {} of {}", state.page + 1, sizes.len()));
        if ui.add_enabled(state.page + 1 < sizes.len(), egui::Button::new("▶")).clicked() {
            state.page += 1;
        }
        ui.separator();
        if ui.button("−").clicked() {
            state.zoom = (state.zoom - 0.15).max(0.4);
        }
        ui.label(format!("{:.0}%", state.zoom * 100.0));
        if ui.button("+").clicked() {
            state.zoom = (state.zoom + 0.15).min(3.0);
        }
        if ui.button("Fit").clicked() {
            state.zoom = 1.0;
        }
        let on_page = script.slots.iter().filter(|s| s.page as usize == state.page + 1).count();
        theme::muted(ui, format!("{on_page} box{} on this page", if on_page == 1 { "" } else { "es" }));
    });

    let (page_w, page_h) = sizes[state.page];
    // Measure before the scroll area: inside a horizontal scroll area the
    // available width follows last frame's content and would drift.
    let fit = (ui.available_width() - 16.0).max(200.0);
    egui::ScrollArea::both()
        .auto_shrink([false, false])
        .scroll_source(egui::scroll_area::ScrollSource {
            drag: egui::scroll_area::DragScroll::Never,
            ..Default::default()
        })
        .show(ui, |ui| {
            let scale = fit * state.zoom / page_w;
            let size = egui::vec2(page_w * scale, page_h * scale);
            let (rect, response) = ui.allocate_exact_size(size, Sense::click_and_drag());
            let painter = ui.painter().with_clip_rect(rect.expand(6.0).intersect(ui.clip_rect()));
            painter.rect_filled(rect.translate(egui::vec2(0.0, 3.0)), 2, Color32::from_black_alpha(30));
            match textures.get(ui.ctx(), data, &script.document_id, state.page, size.x * ui.ctx().pixels_per_point()) {
                Ok(texture) => {
                    painter.image(
                        texture.id(),
                        rect,
                        Rect::from_min_max(Pos2::ZERO, egui::pos2(1.0, 1.0)),
                        Color32::WHITE,
                    );
                }
                Err(error) => {
                    painter.rect_filled(rect, 2, Color32::WHITE);
                    painter.text(
                        rect.center(),
                        Align2::CENTER_CENTER,
                        error,
                        FontId::proportional(14.0),
                        theme::DANGER,
                    );
                }
            }

            let to_screen = |slot: &ScriptSlot| {
                Rect::from_min_size(
                    rect.min + egui::vec2(slot.x as f32 * scale, slot.y as f32 * scale),
                    egui::vec2(slot.width as f32 * scale, slot.height as f32 * scale),
                )
            };
            let to_page = |pos: Pos2| ((pos.x - rect.min.x) / scale, (pos.y - rect.min.y) / scale);
            let page_number = (state.page + 1) as u32;

            // Draw boxes.
            let groups = crate::fields::group_slots(&script.slots);
            for slot in script.slots.iter().filter(|s| s.page == page_number) {
                let screen = to_screen(slot);
                let color = theme::kind_color(&slot.kind);
                let selected = state.selected.as_deref() == Some(&slot.id);
                painter.rect_filled(screen, 3, color.gamma_multiply(if selected { 0.28 } else { 0.16 }));
                painter.rect_stroke(
                    screen,
                    3,
                    Stroke::new(if selected { 2.0 } else { 1.2 }, color),
                    StrokeKind::Inside,
                );
                let label =
                    slot.prefill.as_deref().filter(|v| !v.trim().is_empty()).map(|v| format!("“{v}”")).unwrap_or_else(
                        || {
                            let group = groups.iter().find(|g| g.slots.iter().any(|s| s.id == slot.id));
                            group
                                .map(|g| crate::fields::group_display_name(g, &groups))
                                .unwrap_or_else(|| slot_display_label(slot))
                        },
                    );
                let font = FontId::proportional((screen.height() * 0.42).clamp(9.0, 13.0));
                let galley = painter.layout_no_wrap(label, font, color);
                let text_pos = screen.left_center() + egui::vec2(4.0, -galley.size().y / 2.0);
                painter.with_clip_rect(screen.intersect(rect)).galley(text_pos, galley, color);
                if selected {
                    for (_, handle) in handle_rects(screen) {
                        painter.rect_filled(handle, 2, Color32::WHITE);
                        painter.rect_stroke(handle, 2, Stroke::new(1.5, color), StrokeKind::Inside);
                    }
                }
            }

            // Interaction.
            let hit = |slots: &[ScriptSlot], pos: Pos2| {
                slots
                    .iter()
                    .rev()
                    .find(|s| s.page == page_number && to_screen(s).expand(2.0).contains(pos))
                    .map(|s| s.id.clone())
            };
            if let Some(pos) = response.hover_pos() {
                let on_handle = state
                    .selected
                    .as_ref()
                    .and_then(|id| script.slots.iter().find(|s| &s.id == id && s.page == page_number))
                    .is_some_and(|s| handle_rects(to_screen(s)).iter().any(|(_, r)| r.contains(pos)));
                let icon = if on_handle {
                    egui::CursorIcon::ResizeNwSe
                } else if hit(&script.slots, pos).is_some() {
                    egui::CursorIcon::Grab
                } else {
                    egui::CursorIcon::Crosshair
                };
                ui.ctx().set_cursor_icon(icon);
            }

            if response.drag_started() {
                // Where the button went down, not where the pointer is once the drag registers.
                if let Some(pos) = ui.input(|i| i.pointer.press_origin()).or_else(|| response.interact_pointer_pos()) {
                    let selected_slot = state
                        .selected
                        .as_ref()
                        .and_then(|id| script.slots.iter().find(|s| &s.id == id && s.page == page_number))
                        .cloned();
                    let handle = selected_slot.as_ref().and_then(|s| {
                        handle_rects(to_screen(s))
                            .into_iter()
                            .find(|(_, r)| r.contains(pos))
                            .map(|(h, _)| (s.id.clone(), opposite(to_screen(s), h)))
                    });
                    state.snapshot();
                    state.drag = Some(if let Some((id, anchor)) = handle {
                        Drag::Resize { id, anchor }
                    } else if let Some(id) = hit(&script.slots, pos) {
                        let slot = script.slots.iter().find(|s| s.id == id).expect("hit slot exists");
                        state.selected = Some(id.clone());
                        Drag::Move { grab: pos - to_screen(slot).min, id }
                    } else {
                        state.selected = None;
                        Drag::Create { start: pos }
                    });
                }
            }

            if let (Some(drag), Some(pos)) = (&state.drag, response.interact_pointer_pos()) {
                let pos = pos.clamp(rect.min, rect.max);
                match drag {
                    Drag::Create { start } => {
                        let preview = Rect::from_two_pos(*start, pos);
                        let color = theme::kind_color(&state.tool);
                        painter.rect_filled(preview, 3, color.gamma_multiply(0.2));
                        painter.rect_stroke(preview, 3, Stroke::new(1.5, color), StrokeKind::Inside);
                    }
                    Drag::Move { id, grab } => {
                        let (x, y) = to_page(pos - *grab);
                        if let Some(slot) = script.slots.iter_mut().find(|s| &s.id == id) {
                            slot.x = (x as f64).clamp(0.0, (page_w as f64 - slot.width).max(0.0));
                            slot.y = (y as f64).clamp(0.0, (page_h as f64 - slot.height).max(0.0));
                        }
                    }
                    Drag::Resize { id, anchor, .. } => {
                        let r = Rect::from_two_pos(*anchor, pos);
                        let (x, y) = to_page(r.min);
                        if let Some(slot) = script.slots.iter_mut().find(|s| &s.id == id) {
                            slot.x = x as f64;
                            slot.y = y as f64;
                            slot.width = ((r.width() / scale) as f64).max(6.0);
                            slot.height = ((r.height() / scale) as f64).max(6.0);
                        }
                    }
                }
            }

            if response.drag_stopped() {
                if let Some(Drag::Create { start }) = state.drag.take() {
                    let end = response.interact_pointer_pos().unwrap_or(start).clamp(rect.min, rect.max);
                    let r = Rect::from_two_pos(start, end);
                    if r.width() > 6.0 && r.height() > 6.0 {
                        let (x, y) = to_page(r.min);
                        add_slot(
                            state,
                            script,
                            page_number,
                            x as f64,
                            y as f64,
                            (r.width() / scale) as f64,
                            (r.height() / scale) as f64,
                        );
                    } else {
                        state.undo.pop();
                    }
                } else {
                    state.drag = None;
                    // A click without movement also starts/stops a drag: only save real changes.
                    if state.undo.last().is_some_and(|before| *before == script.slots) {
                        state.undo.pop();
                    } else {
                        state.touch();
                    }
                }
            }

            if response.clicked()
                && let Some(pos) = response.interact_pointer_pos()
            {
                match hit(&script.slots, pos) {
                    Some(id) => state.selected = Some(id),
                    None if state.selected.is_some() => state.selected = None,
                    None => {
                        let (w, h) = default_box(&state.tool);
                        let (x, y) = to_page(pos);
                        state.snapshot();
                        add_slot(
                            state,
                            script,
                            page_number,
                            (x as f64 - w / 2.0).max(0.0),
                            (y as f64 - h / 2.0).max(0.0),
                            w,
                            h,
                        );
                    }
                }
            }
        });

    keyboard(ui, state, script);

    if state.confirm_delete {
        let modal = egui::Modal::new(egui::Id::unique("delete-script")).show(ui.ctx(), |ui| {
            ui.set_width(360.0);
            ui.label(RichText::new(format!("Delete “{}”?", script.name)).strong().size(16.0));
            theme::muted(ui, "The template stays in Templates. Filled copies in out/ are kept.");
            ui.horizontal(|ui| {
                if theme::danger(ui, "Delete").clicked() {
                    match data.ws.delete_script(&script.script_id) {
                        Ok(()) => {
                            data.scripts.retain(|s| s.script_id != script.script_id);
                            state.changed_at = None;
                            state.current = data.scripts.first().map(|s| s.script_id.clone());
                            toasts.success("Script deleted");
                        }
                        Err(error) => toasts.error(error.to_string()),
                    }
                    state.confirm_delete = false;
                }
                if ui.button("Cancel").clicked() {
                    state.confirm_delete = false;
                }
            });
        });
        if modal.should_close() {
            state.confirm_delete = false;
        }
    }
}

fn add_slot(state: &mut ScriptsState, script: &mut StoredScript, page: u32, x: f64, y: f64, w: f64, h: f64) {
    let mut slot = ScriptSlot::new(state.tool.clone(), page, x, y, w, h, state.person);
    let fixed = state.fixed.trim();
    if !fixed.is_empty() {
        slot.prefill = Some(fixed.to_string());
    }
    if !state.repeat {
        slot.reference = Some(new_id());
    } else if fixed.is_empty() {
        // Join an existing linked group's fixed value, like the web app.
        let key = crate::fields::slot_group_key(&slot);
        if let Some(peer) = script.slots.iter().find(|s| crate::fields::slot_group_key(s) == key) {
            slot.prefill = peer.prefill.clone();
        }
    }
    state.selected = Some(slot.id.clone());
    script.slots.push(slot);
    state.touch();
}

fn keyboard(ui: &mut Ui, state: &mut ScriptsState, script: &mut StoredScript) {
    if ui.ctx().memory(|m| m.focused().is_some()) {
        return;
    }
    let (delete, escape, undo, dup, dx, dy) = ui.input(|i| {
        let step = if i.modifiers.shift { 10.0 } else { 1.0 };
        let mut dx = 0.0;
        let mut dy = 0.0;
        if i.key_pressed(Key::ArrowLeft) {
            dx -= step;
        }
        if i.key_pressed(Key::ArrowRight) {
            dx += step;
        }
        if i.key_pressed(Key::ArrowUp) {
            dy -= step;
        }
        if i.key_pressed(Key::ArrowDown) {
            dy += step;
        }
        (
            i.key_pressed(Key::Delete) || i.key_pressed(Key::Backspace),
            i.key_pressed(Key::Escape),
            i.modifiers.command && i.key_pressed(Key::Z),
            i.modifiers.command && i.key_pressed(Key::D),
            dx,
            dy,
        )
    });
    if undo && let Some(slots) = state.undo.pop() {
        script.slots = slots;
        state.selected = None;
        state.touch();
    }
    if escape {
        state.selected = None;
    }
    if dup {
        duplicate_selected(state, script);
    }
    let Some(id) = state.selected.clone() else { return };
    if delete {
        state.snapshot();
        script.slots.retain(|s| s.id != id);
        state.selected = None;
        state.touch();
    } else if dx != 0.0 || dy != 0.0 {
        state.snapshot();
        if let Some(slot) = script.slots.iter_mut().find(|s| s.id == id) {
            slot.x = (slot.x + dx).max(0.0);
            slot.y = (slot.y + dy).max(0.0);
        }
        state.touch();
    }
}
