//! Scripts: mark where each value goes on a template.

use std::time::{Duration, Instant};

use egui::{
    Align, Align2, Color32, CornerRadius, FontId, Key, Layout, Pos2, Rect, RichText, Sense, Stroke, StrokeKind, Ui,
    Vec2,
};

use super::{Data, Nav, PageTextures, Toasts, theme};
use crate::fields::{
    PARTY_PRESETS, TOOLBAR_KINDS, custom_label, default_person_for, kind_label, person_label, person_option_label,
    slot_display_label, slot_person,
};
use crate::model::{Person, ScriptSlot, SlotKind, StoredScript, new_id};
use crate::slots::{AlignOp, PASTE_STEP, Placement};

#[derive(Clone, Copy)]
enum Handle {
    TopLeft,
    TopRight,
    BottomLeft,
    BottomRight,
}

enum Drag {
    Create {
        start: Pos2,
    },
    /// `origin` holds the selected boxes as they were when the drag began.
    Move {
        start: Pos2,
        origin: Vec<ScriptSlot>,
    },
    Resize {
        id: String,
        anchor: Pos2,
    },
    /// Shift+drag on empty page: select every box the rectangle touches.
    Marquee {
        start: Pos2,
        base: Vec<String>,
    },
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
    /// New driver boxes skip the Drivers-list lookup.
    type_on_fill: bool,
    /// Text box for a custom party name in the "Filled by" pickers.
    custom_party: String,
    repeat: bool,
    fixed: String,
    /// Selected box ids; the first one is the reference for Align.
    selected: Vec<String>,
    drag: Option<Drag>,
    zoom: f32,
    new_script: Option<NewScript>,
    confirm_delete: bool,
    renaming: Option<String>,
    changed_at: Option<Instant>,
    undo: Vec<Vec<ScriptSlot>>,
    redo: Vec<Vec<ScriptSlot>>,
    saved_flash: Option<Instant>,
    /// Copied boxes, kept here too in case the system clipboard is unavailable.
    clipboard: Vec<ScriptSlot>,
    /// Pastes in place since the last copy, so each lands a step further.
    paste_count: usize,
    /// Where the page was right-clicked (points), for "Paste here".
    menu_at: Option<(f64, f64)>,
    page_size: (f64, f64),
}

impl Default for ScriptsState {
    fn default() -> Self {
        ScriptsState {
            current: None,
            working: None,
            page: 0,
            tool: SlotKind::Signature,
            person: Person::Driver(0),
            type_on_fill: false,
            custom_party: String::new(),
            repeat: true,
            fixed: String::new(),
            selected: Vec::new(),
            drag: None,
            zoom: 1.0,
            new_script: None,
            confirm_delete: false,
            renaming: None,
            changed_at: None,
            undo: Vec::new(),
            redo: Vec::new(),
            saved_flash: None,
            clipboard: Vec::new(),
            paste_count: 0,
            menu_at: None,
            page_size: (612.0, 792.0),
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
        self.selected.clear();
        self.undo.clear();
        self.redo.clear();
    }

    /// Undo point while `working` is checked out for editing.
    fn snapshot_slots(&mut self, script: &StoredScript) {
        self.push_undo(script.slots.clone());
    }

    fn push_undo(&mut self, slots: Vec<ScriptSlot>) {
        self.undo.push(slots);
        if self.undo.len() > 100 {
            self.undo.remove(0);
        }
        self.redo.clear();
    }

    fn is_selected(&self, id: &str) -> bool {
        self.selected.iter().any(|s| s == id)
    }

    fn select_only(&mut self, id: String) {
        self.selected = vec![id];
    }

    fn toggle(&mut self, id: String) {
        if let Some(i) = self.selected.iter().position(|s| *s == id) {
            self.selected.remove(i);
        } else {
            self.selected.push(id);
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
        state.selected.clear();
        state.undo.clear();
        state.redo.clear();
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
    state.selected.retain(|id| script.slots.iter().any(|s| &s.id == id));
    egui::ScrollArea::vertical().auto_shrink([false, false]).show(ui, |ui| match state.selected.len() {
        0 => help_card(ui, &p, script),
        1 => single_box(ui, state, script),
        _ => many_boxes(ui, state, script),
    });
}

fn help_card(ui: &mut Ui, p: &theme::Palette, script: &StoredScript) {
    theme::card(ui).show(ui, |ui| {
        ui.set_width(ui.available_width());
        ui.label(RichText::new("How to mark fields").strong());
        ui.add_space(4.0);
        for line in [
            "1. Pick a field type above the page.",
            "2. Drag on the page to draw a box, or click to drop one.",
            "3. Click a box to edit it here. Drag to move, corners to resize.",
        ] {
            ui.label(RichText::new(line).color(p.muted));
        }
        ui.add_space(6.0);
        ui.label(RichText::new("Shortcuts").strong());
        egui::Grid::new("script-keys").num_columns(2).spacing([10.0, 2.0]).show(ui, |ui| {
            for (keys, what) in [
                ("Ctrl+C / X / V", "Copy, cut, paste boxes"),
                ("Shift+click", "Select more boxes"),
                ("Shift+drag", "Select an area"),
                ("Ctrl+A", "Select all on page"),
                ("Ctrl+D", "Duplicate"),
                ("Arrows", "Nudge (Shift: 10 pt)"),
                ("Delete", "Remove"),
                ("Ctrl+Z / Y", "Undo / redo"),
                ("Ctrl+wheel", "Zoom"),
            ] {
                ui.label(RichText::new(keys).small().strong());
                ui.label(RichText::new(what).small().color(p.muted));
                ui.end_row();
            }
        });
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
}

fn single_box(ui: &mut Ui, state: &mut ScriptsState, script: &mut StoredScript) {
    let Some(index) = script.slots.iter().position(|s| s.id == state.selected[0]) else { return };
    let before = script.slots[index].clone();
    let mut slot = before.clone();
    theme::card(ui).show(ui, |ui| {
        ui.set_width(ui.available_width());
        ui.horizontal(|ui| {
            ui.label(RichText::new("Selected box").strong());
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if ui.small_button("×").on_hover_text("Deselect (Esc)").clicked() {
                    state.selected.clear();
                }
            });
        });
        theme::section_label(ui, "Field");
        egui::ComboBox::from_id_salt("slot-kind").selected_text(kind_label(&slot.kind).to_string()).width(210.0).show_ui(
            ui,
            |ui| {
                for kind in TOOLBAR_KINDS.iter().chain([SlotKind::PartnerNumber].iter()) {
                    ui.selectable_value(&mut slot.kind, kind.clone(), kind_label(kind));
                }
            },
        );
        theme::section_label(ui, "Filled by");
        let person = slot_person(&slot);
        let used = used_people(script);
        if let Some(picked) = person_picker(ui, "slot-person", Some(&person), &used, &mut state.custom_party, 210.0) {
            slot.driver_index = Some(picked);
        }
        let person = slot_person(&slot);
        if person.is_driver() && slot.kind != SlotKind::DriverNumber {
            ui.checkbox(&mut slot.type_on_fill, "Type on Fill").on_hover_text(
                "Leave this box empty for the dispatcher to type, instead of filling it from the Drivers list.",
            );
        }
        theme::muted(ui, filled_by_hint(&person, slot.type_on_fill));

        theme::section_label(ui, "Column name");
        let mut label = custom_label(&slot).unwrap_or_default();
        ui.add(
            egui::TextEdit::singleline(&mut label)
                .hint_text(slot_display_label(&ScriptSlot { label: None, ..slot.clone() }))
                .desired_width(f32::INFINITY),
        )
        .on_hover_text(
            "Name this column to match your TMS export header (e.g. “Container #”). Then paste the export with its header row on Fill.",
        );
        slot.label = if label.trim().is_empty() { None } else { Some(label.trim().to_string()) };

        theme::section_label(ui, "Fixed value");
        let mut fixed = slot.prefill.clone().unwrap_or_default();
        ui.add(
            egui::TextEdit::singleline(&mut fixed).hint_text("Stamped every time (optional)").desired_width(f32::INFINITY),
        );
        slot.prefill = if fixed.trim().is_empty() { None } else { Some(fixed) };

        let peers = script
            .slots
            .iter()
            .filter(|s| s.id != slot.id && crate::fields::slot_group_key(s) == crate::fields::slot_group_key(&slot))
            .count();
        let mut linked = slot.reference.is_none();
        if ui
            .checkbox(&mut linked, "Same value as other boxes of this field")
            .on_hover_text("Type the value once; it goes in every linked box.")
            .changed()
        {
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
        ui.horizontal_wrapped(|ui| {
            if ui.button("Copy").on_hover_text("Ctrl+C").clicked() {
                copy_selected(ui.ctx(), state, script);
            }
            if ui.button("Duplicate").on_hover_text("Ctrl+D").clicked() {
                duplicate_selected(state, script);
            }
            if theme::danger(ui, "Delete").on_hover_text("Delete").clicked() {
                delete_selected(state, script);
            }
        });
    });
    if slot != before && script.slots.iter().any(|s| s.id == before.id) {
        if state.changed_at.is_none() {
            state.push_undo(script.slots.clone());
        }
        // Linked boxes share one Fill column, so they share "Type on Fill" too.
        if slot.type_on_fill != before.type_on_fill {
            let key = crate::fields::slot_group_key(&before);
            for peer in script.slots.iter_mut().filter(|s| crate::fields::slot_group_key(s) == key) {
                peer.type_on_fill = slot.type_on_fill;
            }
        }
        if let Some(target) = script.slots.iter_mut().find(|s| s.id == before.id) {
            *target = slot;
        }
        state.touch();
    }
}

enum GroupChange {
    Kind(SlotKind),
    Person(Person),
    TypeOnFill(bool),
}

fn many_boxes(ui: &mut Ui, state: &mut ScriptsState, script: &mut StoredScript) {
    let p = theme::palette(ui);
    let ids = state.selected.clone();
    let chosen: Vec<ScriptSlot> = script.slots.iter().filter(|s| ids.contains(&s.id)).cloned().collect();
    let mut change = None;
    let mut align = None;
    theme::card(ui).show(ui, |ui| {
        ui.set_width(ui.available_width());
        ui.horizontal(|ui| {
            ui.label(RichText::new(format!("{} boxes selected", chosen.len())).strong());
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if ui.small_button("×").on_hover_text("Deselect (Esc)").clicked() {
                    state.selected.clear();
                }
            });
        });

        theme::section_label(ui, "Field");
        let same_kind = chosen.windows(2).all(|w| w[0].kind == w[1].kind);
        let kind_text = if same_kind { kind_label(&chosen[0].kind).to_string() } else { "Mixed".into() };
        egui::ComboBox::from_id_salt("many-kind").selected_text(kind_text).width(210.0).show_ui(ui, |ui| {
            for kind in TOOLBAR_KINDS.iter().chain([SlotKind::PartnerNumber].iter()) {
                if ui.selectable_label(same_kind && chosen[0].kind == *kind, kind_label(kind)).clicked() {
                    change = Some(GroupChange::Kind(kind.clone()));
                }
            }
        });
        theme::section_label(ui, "Filled by");
        let persons: Vec<Person> = chosen.iter().map(slot_person).collect();
        let same_person = persons.windows(2).all(|w| w[0] == w[1]);
        let used = used_people(script);
        let current = same_person.then(|| &persons[0]);
        if let Some(picked) = person_picker(ui, "many-person", current, &used, &mut state.custom_party, 210.0) {
            change = Some(GroupChange::Person(picked));
        }
        if persons.iter().any(Person::is_driver) {
            let all_typed = chosen.iter().filter(|s| slot_person(s).is_driver()).all(|s| s.type_on_fill);
            let mut typed = all_typed;
            if ui
                .checkbox(&mut typed, "Type on Fill (driver boxes)")
                .on_hover_text("Don't fill these from the Drivers list; type them on Fill.")
                .changed()
            {
                change = Some(GroupChange::TypeOnFill(typed));
            }
        }

        theme::section_label(ui, "Line up with the first selected box");
        ui.horizontal_wrapped(|ui| {
            for (label, hint, op) in [
                ("⇤ Left", "Same left edge", AlignOp::Left),
                ("⇥ Right", "Same right edge", AlignOp::Right),
                ("⤒ Top", "Same top edge", AlignOp::Top),
                ("⤓ Bottom", "Same bottom edge", AlignOp::Bottom),
                ("↔ Width", "Same width", AlignOp::SameWidth),
                ("↕ Height", "Same height", AlignOp::SameHeight),
            ] {
                if ui.button(label).on_hover_text(hint).clicked() {
                    align = Some(op);
                }
            }
        });
        ui.add_space(6.0);
        ui.horizontal_wrapped(|ui| {
            if ui.button("Copy").on_hover_text("Ctrl+C").clicked() {
                copy_selected(ui.ctx(), state, script);
            }
            if ui.button("Duplicate").on_hover_text("Ctrl+D").clicked() {
                duplicate_selected(state, script);
            }
            if theme::danger(ui, format!("Delete {}", chosen.len())).on_hover_text("Delete").clicked() {
                delete_selected(state, script);
            }
        });
        ui.add_space(4.0);
        ui.label(RichText::new("Drag any selected box to move them together.").small().color(p.muted));
    });
    if let Some(change) = change {
        state.snapshot_slots(script);
        for slot in script.slots.iter_mut().filter(|s| ids.contains(&s.id)) {
            match &change {
                GroupChange::Kind(kind) => slot.kind = kind.clone(),
                GroupChange::Person(person) => slot.driver_index = Some(person.clone()),
                GroupChange::TypeOnFill(on) => slot.type_on_fill = *on && slot_person(slot).is_driver(),
            }
        }
        state.touch();
    }
    if let Some(op) = align {
        state.snapshot_slots(script);
        crate::slots::align(&mut script.slots, &ids, op);
        state.touch();
    }
}

fn copy_selected(ctx: &egui::Context, state: &mut ScriptsState, script: &StoredScript) -> usize {
    let chosen: Vec<ScriptSlot> = script.slots.iter().filter(|s| state.is_selected(&s.id)).cloned().collect();
    if chosen.is_empty() {
        return 0;
    }
    ctx.copy_text(crate::slots::to_clipboard(&chosen));
    state.paste_count = 0;
    let count = chosen.len();
    state.clipboard = chosen;
    count
}

/// Pastes boxes onto the current page: at `at` (page points) when given,
/// otherwise in place. When the originals are still on this page, each paste
/// lands a step further down-right so copies don't hide each other.
fn paste_slots(state: &mut ScriptsState, script: &mut StoredScript, slots: Vec<ScriptSlot>, at: Option<(f64, f64)>) {
    if slots.is_empty() {
        return;
    }
    let page = state.page as u32 + 1;
    let originals_here = slots.iter().any(|c| script.slots.iter().any(|s| s.id == c.id && s.page == page));
    let placement = match at {
        Some((x, y)) => Placement::At(x, y),
        None if originals_here => {
            state.paste_count += 1;
            Placement::Offset(PASTE_STEP * state.paste_count as f64)
        }
        None => Placement::Offset(0.0),
    };
    let copies = crate::slots::pasted(&slots, page, placement, state.page_size);
    state.snapshot_slots(script);
    state.selected = copies.iter().map(|s| s.id.clone()).collect();
    script.slots.extend(copies);
    state.touch();
}

fn duplicate_selected(state: &mut ScriptsState, script: &mut StoredScript) {
    let chosen: Vec<ScriptSlot> = script.slots.iter().filter(|s| state.is_selected(&s.id)).cloned().collect();
    let Some((left, _, _, bottom)) = crate::slots::bounds(&chosen) else { return };
    // Directly below the originals, like the single-box duplicate always did.
    let page = chosen[0].page;
    let copies = crate::slots::pasted(&chosen, page, Placement::At(left, bottom + 6.0), state.page_size);
    state.snapshot_slots(script);
    state.selected = copies.iter().map(|s| s.id.clone()).collect();
    script.slots.extend(copies);
    state.touch();
}

fn delete_selected(state: &mut ScriptsState, script: &mut StoredScript) {
    if state.selected.is_empty() {
        return;
    }
    state.snapshot_slots(script);
    let ids = std::mem::take(&mut state.selected);
    script.slots.retain(|s| !ids.contains(&s.id));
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
            let used = used_people(script);
            let current = state.person.clone();
            if let Some(picked) =
                person_picker(ui, "tool-person", Some(&current), &used, &mut state.custom_party, 190.0)
            {
                state.person = picked;
            }
            if state.person.is_driver() && state.tool != SlotKind::DriverNumber {
                ui.checkbox(&mut state.type_on_fill, "Type on Fill")
                    .on_hover_text("New boxes are typed on Fill instead of filled from the Drivers list.");
            }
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
        let mut page = state.page;
        if ui.add_enabled(page > 0, egui::Button::new("◀")).clicked() {
            page -= 1;
        }
        ui.label(format!("Page {} of {}", page + 1, sizes.len()));
        if ui.add_enabled(page + 1 < sizes.len(), egui::Button::new("▶")).clicked() {
            page += 1;
        }
        if page != state.page {
            state.page = page;
            state.selected.clear();
        }
        ui.separator();
        if ui.button("−").on_hover_text("Zoom out (Ctrl+wheel)").clicked() {
            state.zoom = (state.zoom - 0.15).max(0.4);
        }
        ui.label(format!("{:.0}%", state.zoom * 100.0));
        if ui.button("+").on_hover_text("Zoom in (Ctrl+wheel)").clicked() {
            state.zoom = (state.zoom + 0.15).min(3.0);
        }
        if ui.button("Fit").clicked() {
            state.zoom = 1.0;
        }
        ui.separator();
        if ui.add_enabled(!state.undo.is_empty(), egui::Button::new("Undo")).on_hover_text("Ctrl+Z").clicked() {
            undo(state, script);
        }
        if ui.add_enabled(!state.redo.is_empty(), egui::Button::new("Redo")).on_hover_text("Ctrl+Y").clicked() {
            redo(state, script);
        }
        let on_page = script.slots.iter().filter(|s| s.page as usize == state.page + 1).count();
        let text = match state.selected.len() {
            0 => format!("{on_page} box{} on this page", if on_page == 1 { "" } else { "es" }),
            n => format!("{n} of {on_page} selected"),
        };
        theme::muted(ui, text);
    });

    let (page_w, page_h) = sizes[state.page];
    state.page_size = (page_w as f64, page_h as f64);
    let modifiers = ui.input(|i| i.modifiers);
    let extend = modifiers.shift || modifiers.command;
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
            let to_page = |pos: Pos2| (((pos.x - rect.min.x) / scale) as f64, ((pos.y - rect.min.y) / scale) as f64);
            let page_number = (state.page + 1) as u32;

            // Ctrl+mouse wheel zooms the page.
            if response.hovered() {
                let zoom = ui.input(|i| i.zoom_delta());
                if zoom != 1.0 {
                    state.zoom = (state.zoom * zoom).clamp(0.4, 3.0);
                }
            }

            // Draw boxes.
            let groups = crate::fields::group_slots(&script.slots);
            let single = state.selected.len() == 1;
            for slot in script.slots.iter().filter(|s| s.page == page_number) {
                let screen = to_screen(slot);
                let color = theme::kind_color(&slot.kind);
                let selected = state.is_selected(&slot.id);
                painter.rect_filled(screen, 3, color.gamma_multiply(if selected { 0.28 } else { 0.16 }));
                painter.rect_stroke(
                    screen,
                    3,
                    Stroke::new(if selected { 2.0 } else { 1.2 }, color),
                    StrokeKind::Inside,
                );
                if selected && !single {
                    painter.rect_stroke(screen.expand(2.5), 4, Stroke::new(1.0, theme::BRAND), StrokeKind::Outside);
                }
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
                if selected && single {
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
            let single_slot = if single {
                script.slots.iter().find(|s| s.id == state.selected[0] && s.page == page_number).cloned()
            } else {
                None
            };
            if let Some(pos) = response.hover_pos() {
                let on_handle = single_slot
                    .as_ref()
                    .is_some_and(|s| handle_rects(to_screen(s)).iter().any(|(_, r)| r.contains(pos)));
                let icon = if on_handle {
                    egui::CursorIcon::ResizeNwSe
                } else if matches!(state.drag, Some(Drag::Move { .. })) {
                    egui::CursorIcon::Grabbing
                } else if hit(&script.slots, pos).is_some() {
                    egui::CursorIcon::Grab
                } else {
                    egui::CursorIcon::Crosshair
                };
                ui.ctx().set_cursor_icon(icon);
            }

            let mut added_on_press = None;
            if response.drag_started() {
                // Where the button went down, not where the pointer is once the drag registers.
                if let Some(pos) = ui.input(|i| i.pointer.press_origin()).or_else(|| response.interact_pointer_pos()) {
                    let handle = single_slot.as_ref().and_then(|s| {
                        handle_rects(to_screen(s))
                            .into_iter()
                            .find(|(_, r)| r.contains(pos))
                            .map(|(h, _)| (s.id.clone(), opposite(to_screen(s), h)))
                    });
                    state.drag = Some(if let Some((id, anchor)) = handle {
                        state.snapshot_slots(script);
                        Drag::Resize { id, anchor }
                    } else if let Some(id) = hit(&script.slots, pos) {
                        if !state.is_selected(&id) {
                            if extend {
                                state.selected.push(id.clone());
                                added_on_press = Some(id);
                            } else {
                                state.select_only(id);
                            }
                        }
                        state.snapshot_slots(script);
                        let origin = script
                            .slots
                            .iter()
                            .filter(|s| state.is_selected(&s.id) && s.page == page_number)
                            .cloned()
                            .collect();
                        Drag::Move { start: pos, origin }
                    } else if modifiers.shift {
                        Drag::Marquee { start: pos, base: state.selected.clone() }
                    } else {
                        state.selected.clear();
                        state.snapshot_slots(script);
                        Drag::Create { start: pos }
                    });
                }
            }

            let mut marquee_selection = None;
            if let (Some(drag), Some(pos)) = (&state.drag, response.interact_pointer_pos()) {
                let pos = pos.clamp(rect.min, rect.max);
                match drag {
                    Drag::Create { start } => {
                        let preview = Rect::from_two_pos(*start, pos);
                        let color = theme::kind_color(&state.tool);
                        painter.rect_filled(preview, 3, color.gamma_multiply(0.2));
                        painter.rect_stroke(preview, 3, Stroke::new(1.5, color), StrokeKind::Inside);
                    }
                    Drag::Move { start, origin } => {
                        let delta = (pos - *start) / scale;
                        let ids: Vec<String> = origin.iter().map(|s| s.id.clone()).collect();
                        for before in origin {
                            if let Some(slot) = script.slots.iter_mut().find(|s| s.id == before.id) {
                                slot.x = before.x;
                                slot.y = before.y;
                            }
                        }
                        crate::slots::move_group(
                            &mut script.slots,
                            &ids,
                            delta.x as f64,
                            delta.y as f64,
                            state.page_size,
                        );
                    }
                    Drag::Resize { id, anchor, .. } => {
                        let r = Rect::from_two_pos(*anchor, pos);
                        let (x, y) = to_page(r.min);
                        if let Some(slot) = script.slots.iter_mut().find(|s| &s.id == id) {
                            slot.x = x;
                            slot.y = y;
                            slot.width = ((r.width() / scale) as f64).max(6.0);
                            slot.height = ((r.height() / scale) as f64).max(6.0);
                        }
                    }
                    Drag::Marquee { start, base } => {
                        let area = Rect::from_two_pos(*start, pos);
                        painter.rect_filled(area, 2, theme::BRAND.gamma_multiply(0.08));
                        painter.rect_stroke(area, 2, Stroke::new(1.0, theme::BRAND), StrokeKind::Inside);
                        let mut ids = base.clone();
                        for id in
                            crate::slots::in_area(&script.slots, page_number, to_page(area.min), to_page(area.max))
                        {
                            if !ids.contains(&id) {
                                ids.push(id);
                            }
                        }
                        marquee_selection = Some(ids);
                    }
                }
            }
            if let Some(ids) = marquee_selection {
                state.selected = ids;
            }

            if response.drag_stopped() {
                match state.drag.take() {
                    Some(Drag::Create { start }) => {
                        let end = response.interact_pointer_pos().unwrap_or(start).clamp(rect.min, rect.max);
                        let r = Rect::from_two_pos(start, end);
                        if r.width() > 6.0 && r.height() > 6.0 {
                            let (x, y) = to_page(r.min);
                            add_slot(
                                state,
                                script,
                                page_number,
                                x,
                                y,
                                (r.width() / scale) as f64,
                                (r.height() / scale) as f64,
                            );
                        } else {
                            state.undo.pop();
                        }
                    }
                    Some(Drag::Marquee { .. }) | None => {}
                    Some(Drag::Move { .. } | Drag::Resize { .. }) => {
                        // A click without movement also starts/stops a drag: only save real changes.
                        if state.undo.last().is_some_and(|before| *before == script.slots) {
                            state.undo.pop();
                        } else {
                            state.touch();
                        }
                    }
                }
            }

            if response.clicked()
                && let Some(pos) = response.interact_pointer_pos()
            {
                match hit(&script.slots, pos) {
                    Some(id) if extend => {
                        // Shift/Ctrl+click toggles (unless the press just added it).
                        if added_on_press.as_ref() != Some(&id) {
                            state.toggle(id);
                        }
                    }
                    Some(id) => state.select_only(id),
                    None if extend => {}
                    None if !state.selected.is_empty() => state.selected.clear(),
                    None => {
                        let (w, h) = default_box(&state.tool);
                        let (x, y) = to_page(pos);
                        state.snapshot_slots(script);
                        add_slot(state, script, page_number, (x - w / 2.0).max(0.0), (y - h / 2.0).max(0.0), w, h);
                    }
                }
            }

            if response.secondary_clicked()
                && let Some(pos) = response.interact_pointer_pos()
            {
                state.menu_at = Some(to_page(pos));
                if let Some(id) = hit(&script.slots, pos)
                    && !state.is_selected(&id)
                {
                    state.select_only(id);
                }
            }
            response.context_menu(|ui| page_menu(ui, state, script));
        });

    keyboard(ui, state, script, toasts);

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

/// Everyone already filling a box in this script (so custom parties stay pickable).
fn used_people(script: &StoredScript) -> Vec<Person> {
    let mut people: Vec<Person> = script.slots.iter().map(slot_person).collect();
    people.sort();
    people.dedup();
    people
}

fn filled_by_hint(person: &Person, type_on_fill: bool) -> &'static str {
    match person {
        Person::Driver(_) if type_on_fill => "Typed on Fill (not from the Drivers list).",
        Person::Driver(_) => "Filled from the Drivers list when Driver # is entered on Fill.",
        _ => "Typed on Fill.",
    }
}

/// "Filled by" picker: drivers (from the Drivers list), the office, other
/// parties typed on Fill, and a custom party name. `current: None` shows
/// "Mixed". Returns the person picked this frame.
fn person_picker(
    ui: &mut Ui,
    id: &str,
    current: Option<&Person>,
    used: &[Person],
    custom: &mut String,
    width: f32,
) -> Option<Person> {
    let text = current.map(person_label).unwrap_or_else(|| "Mixed".into());
    let mut parties: Vec<Person> = PARTY_PRESETS.iter().map(|name| Person::party(name)).collect();
    for person in used.iter().chain(current) {
        if matches!(person, Person::Party(_)) && !parties.contains(person) {
            parties.push(person.clone());
        }
    }
    let mut picked = None;
    egui::ComboBox::from_id_salt(id)
        .selected_text(text)
        .width(width)
        .height(460.0)
        .close_behavior(egui::PopupCloseBehavior::CloseOnClickOutside)
        .show_ui(ui, |ui| {
            ui.set_min_width(240.0);
            let mut entry = |ui: &mut Ui, person: Person| {
                let label = person_option_label(&person);
                if ui.selectable_label(current == Some(&person), label).clicked() {
                    picked = Some(person);
                }
            };
            ui.label(RichText::new("FROM THE DRIVERS LIST").small().weak());
            for person in Person::drivers() {
                entry(ui, person);
            }
            ui.separator();
            ui.label(RichText::new("TYPED ON FILL").small().weak());
            entry(ui, Person::Office);
            for person in parties {
                entry(ui, person);
            }
            ui.separator();
            ui.horizontal(|ui| {
                let edit = ui
                    .add(egui::TextEdit::singleline(custom).hint_text("Other name, e.g. Lumper").desired_width(150.0));
                let enter = edit.lost_focus() && ui.input(|i| i.key_pressed(Key::Enter));
                let valid = !custom.trim().is_empty();
                if (ui.add_enabled(valid, egui::Button::new("Add")).clicked() || enter) && valid {
                    picked = Some(Person::party(custom));
                    custom.clear();
                }
            });
            if picked.is_some() {
                ui.close();
            }
        });
    picked
}

fn add_slot(state: &mut ScriptsState, script: &mut StoredScript, page: u32, x: f64, y: f64, w: f64, h: f64) {
    let mut slot = ScriptSlot::new(state.tool.clone(), page, x, y, w, h, state.person.clone());
    slot.type_on_fill = state.type_on_fill && state.person.is_driver() && state.tool != SlotKind::DriverNumber;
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
    state.select_only(slot.id.clone());
    script.slots.push(slot);
    state.touch();
}

fn undo(state: &mut ScriptsState, script: &mut StoredScript) {
    if let Some(previous) = state.undo.pop() {
        state.redo.push(std::mem::replace(&mut script.slots, previous));
        state.selected.retain(|id| script.slots.iter().any(|s| &s.id == id));
        state.touch();
    }
}

fn redo(state: &mut ScriptsState, script: &mut StoredScript) {
    if let Some(next) = state.redo.pop() {
        state.undo.push(std::mem::replace(&mut script.slots, next));
        state.selected.retain(|id| script.slots.iter().any(|s| &s.id == id));
        state.touch();
    }
}

fn plural_boxes(n: usize) -> String {
    format!("{n} box{}", if n == 1 { "" } else { "es" })
}

/// Boxes on the clipboard: the system clipboard first (works across scripts
/// and windows), then the copy kept in the app.
fn clipboard_slots(state: &ScriptsState) -> Vec<ScriptSlot> {
    arboard::Clipboard::new()
        .and_then(|mut c| c.get_text())
        .ok()
        .and_then(|text| crate::slots::from_clipboard(&text))
        .unwrap_or_else(|| state.clipboard.clone())
}

fn page_menu(ui: &mut Ui, state: &mut ScriptsState, script: &mut StoredScript) {
    ui.set_min_width(200.0);
    let n = state.selected.len();
    if n > 0 {
        if ui.button(format!("Copy {}   Ctrl+C", plural_boxes(n))).clicked() {
            copy_selected(ui.ctx(), state, script);
            ui.close();
        }
        if ui.button("Cut   Ctrl+X").clicked() {
            copy_selected(ui.ctx(), state, script);
            delete_selected(state, script);
            ui.close();
        }
        if ui.button("Duplicate   Ctrl+D").clicked() {
            duplicate_selected(state, script);
            ui.close();
        }
        if ui.button("Bring to front").on_hover_text("Drawn on top and clicked first").clicked() {
            state.snapshot_slots(script);
            let (mut chosen, rest): (Vec<_>, Vec<_>) =
                script.slots.drain(..).partition(|s| state.selected.contains(&s.id));
            script.slots = rest;
            script.slots.append(&mut chosen);
            state.touch();
            ui.close();
        }
        if ui.button(RichText::new(format!("Delete {}", plural_boxes(n))).color(theme::DANGER)).clicked() {
            delete_selected(state, script);
            ui.close();
        }
        ui.separator();
    }
    let clip = clipboard_slots(state);
    let label =
        if clip.is_empty() { "Paste here".to_string() } else { format!("Paste {} here", plural_boxes(clip.len())) };
    if ui.add_enabled(!clip.is_empty(), egui::Button::new(label)).clicked() {
        paste_slots(state, script, clip, state.menu_at);
        ui.close();
    }
    if ui.button("Select all on this page   Ctrl+A").clicked() {
        select_page(state, script);
        ui.close();
    }
}

fn select_page(state: &mut ScriptsState, script: &StoredScript) {
    let page = state.page as u32 + 1;
    state.selected = script.slots.iter().filter(|s| s.page == page).map(|s| s.id.clone()).collect();
}

fn keyboard(ui: &mut Ui, state: &mut ScriptsState, script: &mut StoredScript, toasts: &mut Toasts) {
    // Text fields (rename, inspector) handle their own keys and clipboard.
    if ui.ctx().memory(|m| m.focused().is_some()) || state.drag.is_some() {
        return;
    }
    let events = ui.input(|i| i.events.clone());
    let pasted_event = events.iter().any(|e| matches!(e, egui::Event::Paste(_)));
    for event in &events {
        match event {
            egui::Event::Copy => {
                let n = copy_selected(ui.ctx(), state, script);
                if n > 0 {
                    toasts.info(format!("Copied {}. Ctrl+V pastes on any page or script.", plural_boxes(n)));
                }
            }
            egui::Event::Cut => {
                let n = copy_selected(ui.ctx(), state, script);
                delete_selected(state, script);
                if n > 0 {
                    toasts.info(format!("Cut {}. Ctrl+V pastes them back.", plural_boxes(n)));
                }
            }
            egui::Event::Paste(text) => match crate::slots::from_clipboard(text) {
                Some(slots) => paste_slots(state, script, slots, None),
                None if !state.clipboard.is_empty() => {
                    toasts.info("The clipboard holds text, not boxes. Copy boxes with Ctrl+C first.")
                }
                None => {}
            },
            egui::Event::Key { key, pressed: true, modifiers, .. } => {
                let cmd = modifiers.command;
                let step = if modifiers.shift { 10.0 } else { 1.0 };
                let nudge = match key {
                    Key::ArrowLeft => Some((-step, 0.0)),
                    Key::ArrowRight => Some((step, 0.0)),
                    Key::ArrowUp => Some((0.0, -step)),
                    Key::ArrowDown => Some((0.0, step)),
                    _ => None,
                };
                if let Some((dx, dy)) = nudge {
                    if !state.selected.is_empty() {
                        state.snapshot_slots(script);
                        crate::slots::move_group(&mut script.slots, &state.selected, dx, dy, state.page_size);
                        state.touch();
                    }
                    continue;
                }
                match key {
                    Key::Delete | Key::Backspace => delete_selected(state, script),
                    Key::Escape => state.selected.clear(),
                    Key::Z if cmd && modifiers.shift => redo(state, script),
                    Key::Z if cmd => undo(state, script),
                    Key::Y if cmd => redo(state, script),
                    Key::D if cmd => duplicate_selected(state, script),
                    Key::A if cmd => select_page(state, script),
                    // No system clipboard: paste the boxes kept in the app.
                    Key::V if cmd && !pasted_event && !state.clipboard.is_empty() => {
                        let slots = state.clipboard.clone();
                        paste_slots(state, script, slots, None);
                    }
                    _ => {}
                }
            }
            _ => {}
        }
    }
}
