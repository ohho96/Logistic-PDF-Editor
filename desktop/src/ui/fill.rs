//! Fill: one row per load; each row becomes a stamped copy of the form.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::mpsc::{Receiver, channel};
use std::time::{Duration, Instant};

use egui::{Align, Color32, FontFamily, FontId, Layout, Pos2, Rect, RichText, Sense, Stroke, StrokeKind, Ui};

use super::sheet::{SheetEnv, SheetState, Status};
use super::{Data, Nav, PageTextures, Settings, Toasts, theme};
use crate::fields::{SIGN_FONTS, generated_file_name};
use crate::fill::{
    FillColumn, apply_driver_prefill, apply_paste, build_fill_values, columns_for_script, create_row, row_error,
    sheet_for_script, upsert_sheet,
};
use crate::model::{FillRow, SlotKind, StoredScript};
use crate::pdf::StampInput;
use crate::workspace::Workspace;

enum JobMsg {
    Progress(usize, usize),
    Done { saved: Vec<PathBuf>, failed: Vec<(usize, String)>, merged: Option<PathBuf> },
}

pub struct FillState {
    script_id: Option<String>,
    rows: Vec<FillRow>,
    columns: Vec<FillColumn>,
    loaded_for: Option<String>,
    grid: SheetState,
    preview_page: usize,
    dirty_at: Option<Instant>,
    sign_font: String,
    merge: bool,
    job: Option<Receiver<JobMsg>>,
    progress: (usize, usize),
}

impl FillState {
    pub fn new(last_script_id: &str) -> FillState {
        FillState {
            script_id: if last_script_id.is_empty() { None } else { Some(last_script_id.to_string()) },
            rows: Vec::new(),
            columns: Vec::new(),
            loaded_for: None,
            grid: SheetState::default(),
            preview_page: 0,
            dirty_at: None,
            sign_font: crate::fields::DEFAULT_SIGN_FONT.to_string(),
            merge: false,
            job: None,
            progress: (0, 0),
        }
    }

    pub fn select(&mut self, script_id: &str) {
        self.script_id = Some(script_id.to_string());
    }

    pub fn selected_script(&self) -> Option<String> {
        self.script_id.clone()
    }

    fn touch(&mut self) {
        self.dirty_at = Some(Instant::now());
    }

    /// Writes the current sheet into Driver.ohho96.
    pub fn flush(&mut self, data: Option<&mut Data>) {
        let Some(data) = data else { return };
        if self.dirty_at.take().is_none() {
            return;
        }
        if let Some(id) = &self.loaded_for {
            upsert_sheet(&mut data.drivers.fills, id, &self.rows);
            data.drivers.fill_script_id = id.clone();
            if let Err(error) = data.save_drivers() {
                log::warn!("Could not save fill sheet: {error}");
            }
        }
    }

    fn load(&mut self, data: &mut Data, script: &StoredScript) {
        self.flush(Some(data));
        self.columns = columns_for_script(script);
        self.rows = sheet_for_script(&data.drivers.fills, &script.script_id, &self.columns);
        self.loaded_for = Some(script.script_id.clone());
        self.grid.reset();
        self.preview_page = 0;
    }
}

fn paste_text(state: &mut FillState, data: &Data, text: &str, start_row: usize, start_col: usize) -> usize {
    state.grid.snapshot(&state.rows);
    state.grid.select(crate::grid::Cell::new(start_row, start_col));
    state.rows = apply_paste(&state.columns, &state.rows, text, start_row, start_col, &data.drivers.drivers);
    state.touch();
    crate::fill::parse_spreadsheet_text(text).len()
}

fn grid_to_tsv(grid: &[Vec<String>]) -> String {
    grid.iter()
        .map(|row| row.iter().map(|c| c.replace(['\t', '\n'], " ")).collect::<Vec<_>>().join("\t"))
        .collect::<Vec<_>>()
        .join("\n")
}

fn is_blank(row: &FillRow) -> bool {
    row.values.values().all(|v| v.trim().is_empty() || crate::fields::today() == *v)
}

/// Rows the user actually filled (date-only rows don't count).
fn filled_rows(state: &FillState) -> Vec<usize> {
    state.rows.iter().enumerate().filter(|(_, row)| !is_blank(row)).map(|(i, _)| i).collect()
}

struct Prepared {
    bytes: Arc<Vec<u8>>,
    is_pdf: bool,
    script: StoredScript,
    root: PathBuf,
    columns: Vec<FillColumn>,
    drivers: Vec<crate::model::StoredDriver>,
}

fn prepare(data: &mut Data, script: &StoredScript) -> anyhow::Result<Prepared> {
    let bytes = data.template_bytes(&script.document_id)?;
    let is_pdf = data.template(&script.document_id).map(|t| t.is_pdf()).unwrap_or(true);
    Ok(Prepared {
        bytes,
        is_pdf,
        script: script.clone(),
        root: data.ws.root.clone(),
        columns: columns_for_script(script),
        drivers: data.drivers.drivers.clone(),
    })
}

/// Per-slot values for a row, with driver details looked up from Driver # / phone.
fn row_values(
    slots: &[crate::model::ScriptSlot],
    columns: &[FillColumn],
    drivers: &[crate::model::StoredDriver],
    row: &FillRow,
) -> BTreeMap<String, String> {
    build_fill_values(slots, &apply_driver_prefill(columns, &row.values, drivers))
}

fn stamp_row(prepared: &Prepared, row: &FillRow, font: &str) -> anyhow::Result<(String, Vec<u8>)> {
    let values = row_values(&prepared.script.slots, &prepared.columns, &prepared.drivers, row);
    let fonts: BTreeMap<String, String> =
        prepared.script.slots.iter().filter(|s| s.kind.is_sign()).map(|s| (s.id.clone(), font.to_string())).collect();
    let input = StampInput { slots: &prepared.script.slots, values: &values, fonts: &fonts };
    let (bytes, ext) = if prepared.is_pdf {
        (crate::pdf::stamp_pdf(&prepared.bytes, &input)?, "pdf")
    } else {
        (crate::pdf::stamp_image(&prepared.bytes, &input)?, "jpg")
    };
    Ok((generated_file_name(&prepared.script.name, &prepared.script.slots, &values, ext), bytes))
}

#[allow(clippy::too_many_arguments)]
pub fn show(
    ui: &mut Ui,
    state: &mut FillState,
    data: &mut Data,
    textures: &mut PageTextures,
    toasts: &mut Toasts,
    nav: &mut Option<Nav>,
    settings: &mut Settings,
) {
    let _ = settings;
    if data.scripts.is_empty() {
        theme::page_header(ui, "Fill", "");
        if theme::empty_state(
            ui,
            "✏",
            "No scripts yet",
            "Add a template, mark its fields once, then fill it for every load here.",
            Some("Go to Templates"),
        ) {
            *nav = Some(if data.catalog.items.is_empty() {
                Nav::NewScriptFor(String::new())
            } else {
                Nav::NewScriptFor(data.catalog.items[0].id.clone())
            });
        }
        return;
    }

    // Resolve the script and (re)load its sheet when it changes or is edited.
    let script_id = state.script_id.clone().filter(|id| data.script(id).is_some()).unwrap_or_else(|| {
        let preferred = data.drivers.fill_script_id.clone();
        if data.script(&preferred).is_some() { preferred } else { data.scripts[0].script_id.clone() }
    });
    state.script_id = Some(script_id.clone());
    let script = data.script(&script_id).cloned().expect("resolved above");
    if state.loaded_for.as_deref() != Some(&script_id) {
        state.load(data, &script);
    } else {
        let columns = columns_for_script(&script);
        if columns != state.columns {
            state.columns = columns;
        }
    }

    poll_job(ui, state, toasts);

    // Header.
    ui.horizontal(|ui| {
        ui.vertical(|ui| {
            theme::page_header(ui, "Fill", "One row per load. Paste from Excel, Google Sheets or your TMS export.")
        });
        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
            if ui.button("Edit fields").clicked() {
                *nav = Some(Nav::EditScript(script_id.clone()));
            }
            let current = script.name.clone();
            egui::ComboBox::from_id_salt("fill-script")
                .selected_text(RichText::new(current).strong())
                .width(260.0)
                .show_ui(ui, |ui| {
                    for candidate in &data.scripts {
                        if ui.selectable_label(candidate.script_id == script_id, &candidate.name).clicked() {
                            state.script_id = Some(candidate.script_id.clone());
                        }
                    }
                });
            ui.label("Script");
        });
    });

    if script.slots.is_empty() {
        if theme::empty_state(
            ui,
            "▣",
            "This script has no fields yet",
            "Mark where values go before filling.",
            Some("Mark fields"),
        ) {
            *nav = Some(Nav::EditScript(script_id));
        }
        return;
    }

    // Sheet on the left, live preview of the selected row on the right.
    let preview_width = (ui.available_width() * 0.32).clamp(300.0, 460.0);
    let (_, center, right, full) = theme::column_rects(ui, 0.0, preview_width, 16.0);
    theme::in_rect(ui, center, "fill-sheet", |ui| {
        toolbar(ui, state, data, toasts, &script);
        ui.add_space(4.0);
        sheet(ui, state, data, toasts, &script);
    });
    theme::in_rect(ui, right, "fill-preview", |ui| preview(ui, state, data, textures, &script));
    theme::finish_columns(ui, full);

    if state.dirty_at.is_some_and(|at| at.elapsed() > Duration::from_millis(800)) {
        state.flush(Some(data));
    }
    if state.dirty_at.is_some() || state.job.is_some() {
        ui.ctx().request_repaint_after(Duration::from_millis(200));
    }
}

fn toolbar(ui: &mut Ui, state: &mut FillState, data: &mut Data, toasts: &mut Toasts, script: &StoredScript) {
    ui.horizontal(|ui| {
        if ui.button("+ Add row").clicked() {
            state.grid.snapshot(&state.rows);
            state.rows.push(create_row(&state.columns));
            state.grid.select(crate::grid::Cell::new(state.rows.len() - 1, 0));
            state.touch();
        }
        if ui.button("📋 Paste rows").on_hover_text("Copy cells in Excel/Sheets (include the header row to match columns by name), then click here or press Ctrl+V.").clicked() {
            match arboard::Clipboard::new().and_then(|mut c| c.get_text()) {
                Ok(text) if !text.trim().is_empty() => {
                    let start = state.rows.iter().position(is_blank).unwrap_or(state.rows.len());
                    let count = paste_text(state, data, &text, start, 0);
                    toasts.success(format!("Pasted {count} line{}", if count == 1 { "" } else { "s" }));
                }
                _ => toasts.info("The clipboard is empty. Copy rows in Excel or Google Sheets first."),
            }
        }
        if ui.button("⬆ Import CSV/Excel…").on_hover_text("Rows from a TMS export. Columns are matched by their header names.").clicked()
            && let Some(path) = rfd::FileDialog::new().add_filter("Spreadsheet", &["csv", "tsv", "txt", "xlsx", "xls", "xlsm", "ods"]).pick_file() {
                match crate::drivers::grid_from_spreadsheet(&path) {
                    Ok(grid) => {
                        let matched = grid.first().and_then(|header| crate::fill::header_index_map(header, &state.columns));
                        let start = state.rows.iter().position(is_blank).unwrap_or(state.rows.len());
                        let count = paste_text(state, data, &grid_to_tsv(&grid), start, 0);
                        match matched {
                            Some(map) => {
                                let names: Vec<String> = map.iter().flatten().filter_map(|i| state.columns.get(*i)).map(|c| c.title.clone()).collect();
                                toasts.success(format!("Imported {} rows. Matched: {}", count.saturating_sub(1), names.join(", ")));
                            }
                            None => toasts.info(format!(
                                "Imported {count} rows by position. Tip: name columns to match the file's headers (Scripts → select a box → Column name)."
                            )),
                        }
                    }
                    Err(error) => toasts.error(error.to_string()),
                }
            }
        ui.menu_button("More", |ui| {
            if ui.button("Clear all rows").clicked() {
                state.grid.snapshot(&state.rows);
                state.rows = vec![create_row(&state.columns)];
                state.grid.select(crate::grid::Cell::default());
                state.touch();
                ui.close();
            }
            if ui.button("Remove empty rows").clicked() {
                state.grid.snapshot(&state.rows);
                state.rows.retain(|row| !is_blank(row));
                if state.rows.is_empty() {
                    state.rows.push(create_row(&state.columns));
                }
                state.grid.select(crate::grid::Cell::default());
                state.touch();
                ui.close();
            }
            if ui.button("Open out/ folder").clicked() {
                super::open_path(&data.ws.out_dir());
                ui.close();
            }
        });

        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
            let filled = filled_rows(state);
            let busy = state.job.is_some();
            let label = if busy { format!("Generating {}/{}…", state.progress.0, state.progress.1) } else { format!("Generate all ({})", filled.len()) };
            if theme::primary_enabled(ui, !busy && !filled.is_empty(), label).clicked() {
                generate_all(state, data, toasts, script, filled);
            }
            if busy {
                ui.spinner();
            }
        });
    });
}

/// Saves the rows as one generated copy each (in the foreground for one row).
fn generate_rows(state: &mut FillState, data: &mut Data, toasts: &mut Toasts, script: &StoredScript, rows: Vec<usize>) {
    if rows.len() != 1 {
        generate_all(state, data, toasts, script, rows);
        return;
    }
    let index = rows[0];
    let result = prepare(data, script).and_then(|prepared| {
        let (name, bytes) = stamp_row(&prepared, &state.rows[index], &state.sign_font)?;
        data.ws.save_output(&name, &bytes)
    });
    match result {
        Ok(path) => toasts.file(format!("Saved {}", path.file_name().and_then(|n| n.to_str()).unwrap_or("file")), path),
        Err(error) => toasts.error(format!("Row {}: {error}", index + 1)),
    }
}

fn sheet(ui: &mut Ui, state: &mut FillState, data: &mut Data, toasts: &mut Toasts, script: &StoredScript) {
    let p = theme::palette(ui);
    let columns = state.columns.clone();
    let drivers = data.drivers.drivers.clone();
    let status = |row: &FillRow| {
        let values = &row.values;
        if is_blank(row) {
            return Status { text: "Enter or paste values".into(), color: p.muted, ready: false };
        }
        if let Some(message) = row_error(Some(script), &columns, values) {
            return Status { text: message, color: p.muted, ready: false };
        }
        let matched: Vec<String> = (0..=2u8)
            .filter_map(|i| {
                let col = columns
                    .iter()
                    .find(|c| c.kind == SlotKind::DriverNumber && c.person == crate::model::Person::Driver(i))?;
                crate::fill::driver_matching_number(&drivers, values.get(&col.key)?).map(|d| d.name.clone())
            })
            .collect();
        let text = if matched.is_empty() { "✓ Ready".to_string() } else { format!("✓ {}", matched.join(", ")) };
        Status { text, color: theme::SUCCESS, ready: true }
    };
    let env = SheetEnv { columns: &columns, drivers: &drivers, busy: state.job.is_some(), status: &status };
    let output = super::sheet::show(ui, &mut state.grid, &mut state.rows, &env);
    if output.changed {
        state.touch();
    }
    if let Some(rows) = output.generate {
        generate_rows(state, data, toasts, script, rows);
    }
}

fn generate_all(state: &mut FillState, data: &mut Data, toasts: &mut Toasts, script: &StoredScript, rows: Vec<usize>) {
    let prepared = match prepare(data, script) {
        Ok(prepared) => prepared,
        Err(error) => {
            toasts.error(error.to_string());
            return;
        }
    };
    let jobs: Vec<(usize, FillRow)> = rows.into_iter().map(|i| (i, state.rows[i].clone())).collect();
    let font = state.sign_font.clone();
    let merge = state.merge && prepared.is_pdf;
    let (tx, rx) = channel();
    state.progress = (0, jobs.len());
    state.job = Some(rx);
    std::thread::spawn(move || {
        let ws = Workspace { root: prepared.root.clone() };
        let mut saved = Vec::new();
        let mut failed = Vec::new();
        let mut merged_parts = Vec::new();
        for (done, (index, row)) in jobs.iter().enumerate() {
            match stamp_row(&prepared, row, &font).and_then(|(name, bytes)| {
                let path = ws.save_output(&name, &bytes)?;
                if merge {
                    merged_parts.push(bytes);
                }
                Ok(path)
            }) {
                Ok(path) => saved.push(path),
                Err(error) => failed.push((*index, error.to_string())),
            }
            let _ = tx.send(JobMsg::Progress(done + 1, jobs.len()));
        }
        let merged = if merge && merged_parts.len() > 1 {
            let stamp = chrono::Local::now().format("%Y%m%d-%H%M");
            crate::pdf::merge_pdfs(&merged_parts)
                .and_then(|bytes| ws.save_output(&format!("{}-batch-{stamp}.pdf", prepared.script.name), &bytes))
                .ok()
        } else {
            None
        };
        let _ = tx.send(JobMsg::Done { saved, failed, merged });
    });
}

fn poll_job(ui: &Ui, state: &mut FillState, toasts: &mut Toasts) {
    let Some(rx) = &state.job else { return };
    let mut finished = false;
    while let Ok(message) = rx.try_recv() {
        match message {
            JobMsg::Progress(done, total) => state.progress = (done, total),
            JobMsg::Done { saved, failed, merged } => {
                finished = true;
                if let Some(path) = merged {
                    toasts.file(format!("Saved {} files and one merged PDF", saved.len()), path);
                } else if let Some(first) = saved.first() {
                    toasts.file(
                        format!("Saved {} file{} to out/", saved.len(), if saved.len() == 1 { "" } else { "s" }),
                        first.clone(),
                    );
                }
                for (row, error) in failed.iter().take(3) {
                    toasts.error(format!("Row {}: {error}", row + 1));
                }
            }
        }
    }
    if finished {
        state.job = None;
    }
    ui.ctx().request_repaint_after(Duration::from_millis(100));
}

fn preview(ui: &mut Ui, state: &mut FillState, data: &mut Data, textures: &mut PageTextures, script: &StoredScript) {
    let p = theme::palette(ui);
    let sizes = match data.page_sizes(&script.document_id) {
        Ok(sizes) => sizes,
        Err(error) => {
            ui.label(RichText::new(error.to_string()).color(theme::DANGER));
            return;
        }
    };
    state.preview_page = state.preview_page.min(sizes.len().saturating_sub(1));
    let row_index = state.grid.cursor.row.min(state.rows.len().saturating_sub(1));
    ui.horizontal(|ui| {
        ui.label(RichText::new(format!("Preview · row {}", row_index + 1)).strong());
        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
            if sizes.len() > 1 {
                if ui.add_enabled(state.preview_page + 1 < sizes.len(), egui::Button::new("▶").small()).clicked() {
                    state.preview_page += 1;
                }
                ui.label(RichText::new(format!("{}/{}", state.preview_page + 1, sizes.len())).small());
                if ui.add_enabled(state.preview_page > 0, egui::Button::new("◀").small()).clicked() {
                    state.preview_page -= 1;
                }
            }
        });
    });

    let (page_w, page_h) = sizes[state.preview_page];
    let width = ui.available_width();
    let scale = width / page_w;
    let max_h = (ui.available_height() - 170.0).max(220.0);
    let scale = scale.min(max_h / page_h);
    let (rect, _) = ui.allocate_exact_size(egui::vec2(page_w * scale, page_h * scale), Sense::hover());
    let painter = ui.painter().with_clip_rect(rect.intersect(ui.clip_rect()));
    painter.rect_filled(rect, 2, Color32::WHITE);
    if let Ok(texture) = textures.get(
        ui.ctx(),
        data,
        &script.document_id,
        state.preview_page,
        rect.width() * ui.ctx().pixels_per_point(),
    ) {
        painter.image(texture.id(), rect, Rect::from_min_max(Pos2::ZERO, egui::pos2(1.0, 1.0)), Color32::WHITE);
    }
    painter.rect_stroke(rect, 2, Stroke::new(1.0, p.border), StrokeKind::Outside);

    let values = state
        .rows
        .get(row_index)
        .map(|row| row_values(&script.slots, &state.columns, &data.drivers.drivers, row))
        .unwrap_or_default();
    let page_number = (state.preview_page + 1) as u32;
    for slot in script.slots.iter().filter(|s| s.page == page_number) {
        let r = Rect::from_min_size(
            rect.min + egui::vec2(slot.x as f32 * scale, slot.y as f32 * scale),
            egui::vec2(slot.width as f32 * scale, slot.height as f32 * scale),
        );
        let value = values.get(&slot.id).map(|v| v.trim()).unwrap_or("");
        if value.is_empty() {
            painter.rect_stroke(
                r,
                2,
                Stroke::new(1.0, theme::kind_color(&slot.kind).gamma_multiply(0.6)),
                StrokeKind::Inside,
            );
            continue;
        }
        let (family, size) = if slot.kind.is_sign() {
            (FontFamily::Name(theme::SIGN_FAMILY.into()), r.height() * 0.72)
        } else {
            (FontFamily::Proportional, (r.height() * 0.55).min(18.0 * scale))
        };
        let galley = painter.layout_no_wrap(
            value.to_string(),
            FontId::new(size.max(5.0), family),
            Color32::from_rgb(17, 17, 17),
        );
        let fit = (r.width() - 4.0) / galley.size().x.max(1.0);
        let galley = if fit < 1.0 {
            painter.layout_no_wrap(
                value.to_string(),
                FontId::new((size * fit).max(4.0), galley.job.sections[0].format.font_id.family.clone()),
                Color32::from_rgb(17, 17, 17),
            )
        } else {
            galley
        };
        let pos = if slot.kind.is_sign() {
            r.center() - galley.size() / 2.0
        } else {
            egui::pos2(r.left() + 2.0, r.center().y - galley.size().y / 2.0)
        };
        painter.galley(pos, galley, Color32::BLACK);
    }

    ui.add_space(10.0);
    theme::section_label(ui, "Output");
    ui.horizontal(|ui| {
        ui.label("Signature style");
        egui::ComboBox::from_id_salt("sign-font")
            .selected_text(SIGN_FONTS.iter().find(|f| f.0 == state.sign_font).map(|f| f.1).unwrap_or("Dancing Script"))
            .width(170.0)
            .show_ui(ui, |ui| {
                for (id, label) in SIGN_FONTS {
                    ui.selectable_value(&mut state.sign_font, id.to_string(), label);
                }
            });
    });
    ui.checkbox(&mut state.merge, "Generate all also makes one merged PDF")
        .on_hover_text("Handy for printing a whole batch.");
    ui.add_space(6.0);
    theme::section_label(ui, "Recent files in out/");
    let outputs = data.ws.list_outputs(6);
    if outputs.is_empty() {
        theme::muted(ui, "Generated copies show up here.");
    }
    for output in outputs {
        ui.horizontal(|ui| {
            if ui.link(RichText::new(&output.file_name).small()).on_hover_text("Open").clicked() {
                super::open_path(&output.path);
            }
        });
    }
}
