//! Drivers: names, phones, truck info, initials and signatures (Driver.ohho96).

use std::io::Cursor;

use egui::{Align, Color32, Layout, Pos2, RichText, Sense, Stroke, Ui};
use egui_extras::{Column, TableBuilder};

use super::{Data, Toasts, theme};
use crate::drivers::{
    drivers_to_csv, grid_from_spreadsheet, import_template_csv, merge_import_rows, merge_shared, parse_import_grid,
    parse_shared_driver_file, serialize_driver_share,
};
use crate::model::{StoredAsset, StoredDriver, new_id, now_iso};
use crate::names::{format_phone, normalize_phone_number};

#[derive(Default)]
pub struct DriversState {
    search: String,
    editing: Option<Editor>,
    confirm_delete: Option<String>,
}

struct Editor {
    /// None for a new driver.
    original_phone: Option<String>,
    driver: StoredDriver,
    phone_input: String,
    initials: String,
    strokes: Vec<Vec<Pos2>>,
    error: Option<String>,
}

impl Editor {
    fn new(driver: Option<&StoredDriver>) -> Editor {
        let driver = driver.cloned().unwrap_or_else(|| StoredDriver {
            user_id: new_id(),
            created_at: now_iso(),
            created_by: "local".into(),
            ..Default::default()
        });
        Editor {
            original_phone: if driver.phone_number.is_empty() { None } else { Some(driver.phone_number.clone()) },
            phone_input: format_phone(&driver.phone_number),
            initials: driver.initials_value().unwrap_or_default(),
            driver,
            strokes: Vec::new(),
            error: None,
        }
    }
}

fn opt(value: &mut Option<String>) -> &mut String {
    value.get_or_insert_with(String::new)
}

fn clean(value: &mut Option<String>) {
    if value.as_deref().is_some_and(|v| v.trim().is_empty()) {
        *value = None;
    } else if let Some(v) = value {
        *v = v.trim().to_string();
    }
}

/// Signature strokes -> transparent PNG data URL (same format the web app stores).
fn strokes_to_data_url(strokes: &[Vec<Pos2>], size: egui::Vec2) -> Option<String> {
    if strokes.iter().all(|s| s.len() < 2) {
        return None;
    }
    let scale = 2.0;
    let (w, h) = ((size.x * scale) as u32, (size.y * scale) as u32);
    let mut image = image::RgbaImage::from_pixel(w, h, image::Rgba([0, 0, 0, 0]));
    let radius = 2.2 * scale;
    for stroke in strokes {
        for pair in stroke.windows(2) {
            let (a, b) = (pair[0] * scale, pair[1] * scale);
            let steps = ((b - a).length() / 0.7).ceil().max(1.0) as i32;
            for step in 0..=steps {
                let point = a + (b - a) * (step as f32 / steps as f32);
                let (cx, cy) = (point.x as i32, point.y as i32);
                let r = radius.ceil() as i32;
                for dy in -r..=r {
                    for dx in -r..=r {
                        let d = ((dx * dx + dy * dy) as f32).sqrt();
                        if d > radius {
                            continue;
                        }
                        let (x, y) = (cx + dx, cy + dy);
                        if x >= 0 && y >= 0 && (x as u32) < w && (y as u32) < h {
                            let alpha = ((radius - d).clamp(0.0, 1.0) * 255.0) as u8;
                            let pixel = image.get_pixel_mut(x as u32, y as u32);
                            pixel.0 = [0, 0, 0, pixel.0[3].max(alpha)];
                        }
                    }
                }
            }
        }
    }
    let mut png = Vec::new();
    image::DynamicImage::ImageRgba8(image).write_to(&mut Cursor::new(&mut png), image::ImageFormat::Png).ok()?;
    Some(crate::share::to_data_url("image/png", &png))
}

fn signature_texture(ui: &Ui, data_url: &str, key: &str) -> Option<egui::TextureHandle> {
    let id = egui::Id::unique(("sig", key));
    if let Some(texture) = ui.ctx().data(|d| d.get_temp::<egui::TextureHandle>(id)) {
        return Some(texture);
    }
    let bytes = crate::share::decode_data_url(data_url).ok()?;
    let image = image::load_from_memory(&bytes).ok()?.to_rgba8();
    let color =
        egui::ColorImage::from_rgba_unmultiplied([image.width() as usize, image.height() as usize], image.as_raw());
    let texture = ui.ctx().load_texture(format!("sig-{key}"), color, egui::TextureOptions::LINEAR);
    ui.ctx().data_mut(|d| d.insert_temp(id, texture.clone()));
    Some(texture)
}

pub fn show(ui: &mut Ui, state: &mut DriversState, data: &mut Data, toasts: &mut Toasts) {
    let p = theme::palette(ui);
    ui.horizontal(|ui| {
        ui.vertical(|ui| {
            theme::page_header(ui, "Drivers", "Saved in Driver.ohho96. Fill looks drivers up by Driver # or phone.")
        });
        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
            if theme::primary(ui, "+ Add driver").clicked() {
                state.editing = Some(Editor::new(None));
            }
            ui.menu_button("Import / export", |ui| {
                if ui.button("Import Excel or CSV…").clicked() {
                    ui.close();
                    if let Some(path) = rfd::FileDialog::new()
                        .add_filter("Spreadsheet", &["csv", "tsv", "txt", "xlsx", "xls", "xlsm", "ods"])
                        .pick_file()
                    {
                        let result = grid_from_spreadsheet(&path).and_then(|grid| parse_import_grid(&grid));
                        match result {
                            Ok((rows, skipped)) => {
                                let (drivers, mut summary) = merge_import_rows(&data.drivers.drivers, &rows);
                                summary.skipped = skipped;
                                data.drivers.drivers = drivers;
                                match data.save_drivers() {
                                    Ok(()) => toasts.success(summary.message()),
                                    Err(error) => toasts.error(error.to_string()),
                                }
                            }
                            Err(error) => toasts.error(error.to_string()),
                        }
                    }
                }
                if ui.button("Save import template (CSV)…").clicked() {
                    ui.close();
                    if let Some(path) = rfd::FileDialog::new().set_file_name("drivers-import-template.csv").save_file()
                    {
                        match std::fs::write(&path, import_template_csv()) {
                            Ok(()) => toasts.file("Template saved. Fill it in Excel, then import it.", path),
                            Err(error) => toasts.error(error.to_string()),
                        }
                    }
                }
                if ui.button("Export CSV…").clicked() {
                    ui.close();
                    if let Some(path) = rfd::FileDialog::new().set_file_name("drivers.csv").save_file() {
                        match std::fs::write(&path, drivers_to_csv(&data.drivers.drivers)) {
                            Ok(()) => toasts.file("Exported drivers", path),
                            Err(error) => toasts.error(error.to_string()),
                        }
                    }
                }
                ui.separator();
                if ui
                    .button("Share drivers with a colleague…")
                    .on_hover_text("Includes saved signatures and initials")
                    .clicked()
                {
                    ui.close();
                    if let Some(path) = rfd::FileDialog::new().set_file_name("drivers-share.ohho96").save_file() {
                        match std::fs::write(&path, serialize_driver_share(&data.drivers.drivers)) {
                            Ok(()) => toasts.file("Saved. Your colleague imports it on Drivers.", path),
                            Err(error) => toasts.error(error.to_string()),
                        }
                    }
                }
                if ui.button("Import shared drivers (.ohho96)…").clicked() {
                    ui.close();
                    if let Some(path) =
                        rfd::FileDialog::new().add_filter("Driver file", &["ohho96", "ohho", "json"]).pick_file()
                    {
                        let result = std::fs::read_to_string(&path)
                            .map_err(anyhow::Error::from)
                            .and_then(|raw| parse_shared_driver_file(&raw));
                        match result {
                            Ok(incoming) => {
                                let (drivers, summary) = merge_shared(&data.drivers.drivers, &incoming);
                                data.drivers.drivers = drivers;
                                match data.save_drivers() {
                                    Ok(()) => toasts.success(summary.message()),
                                    Err(error) => toasts.error(error.to_string()),
                                }
                            }
                            Err(error) => toasts.error(error.to_string()),
                        }
                    }
                }
            });
        });
    });

    if data.drivers.drivers.is_empty() {
        if theme::empty_state(
            ui,
            "🚚",
            "No drivers yet",
            "Add drivers one by one, or import your roster from Excel or your TMS.",
            Some("Add driver"),
        ) {
            state.editing = Some(Editor::new(None));
        }
    } else {
        ui.add(
            egui::TextEdit::singleline(&mut state.search)
                .hint_text("🔍  Search name, driver #, phone, truck…")
                .desired_width(360.0),
        );
        ui.add_space(4.0);
        let query = state.search.trim().to_lowercase();
        let mut drivers: Vec<StoredDriver> = data
            .drivers
            .drivers
            .iter()
            .filter(|d| {
                query.is_empty()
                    || [
                        Some(d.name.clone()),
                        d.driver_number.clone(),
                        Some(d.phone_number.clone()),
                        d.truck_number.clone(),
                        d.truck_plate.clone(),
                    ]
                    .iter()
                    .flatten()
                    .any(|v| v.to_lowercase().contains(&query))
            })
            .cloned()
            .collect();
        drivers.sort_by_key(|d| d.name.to_lowercase());

        theme::card(ui).inner_margin(egui::Margin::same(6)).show(ui, |ui| {
            ui.set_width(ui.available_width());
            TableBuilder::new(ui)
                .striped(true)
                .resizable(true)
                .sense(Sense::click())
                .auto_shrink([false, false])
                .cell_layout(Layout::left_to_right(Align::Center))
                .column(Column::initial(80.0))
                .column(Column::initial(200.0).at_least(120.0))
                .column(Column::initial(130.0))
                .column(Column::initial(80.0))
                .column(Column::initial(90.0))
                .column(Column::initial(70.0))
                .column(Column::remainder().at_least(120.0))
                .header(28.0, |mut header| {
                    for title in ["Driver #", "Name", "Phone", "Truck #", "Plate", "Initials", "Signature"] {
                        header.col(|ui| {
                            ui.label(RichText::new(title).strong().size(12.5));
                        });
                    }
                })
                .body(|mut body| {
                    for driver in &drivers {
                        body.row(40.0, |mut row| {
                            row.col(|ui| {
                                ui.label(driver.driver_number.clone().unwrap_or_default());
                            });
                            row.col(|ui| {
                                ui.label(RichText::new(&driver.name).strong());
                            });
                            row.col(|ui| {
                                ui.label(format_phone(&driver.phone_number));
                            });
                            row.col(|ui| {
                                ui.label(driver.truck_number.clone().unwrap_or_default());
                            });
                            row.col(|ui| {
                                ui.label(driver.truck_plate.clone().unwrap_or_default());
                            });
                            row.col(|ui| {
                                ui.label(driver.initials_value().unwrap_or_else(|| "—".into()));
                            });
                            row.col(|ui| match driver.signature_data_url() {
                                Some(url) => {
                                    let key = driver
                                        .assets
                                        .iter()
                                        .find(|a| a.is_signature())
                                        .map(|a| a.id.clone())
                                        .unwrap_or_default();
                                    if let Some(texture) = signature_texture(ui, url, &key) {
                                        let size = texture.resolution_vec2();
                                        let h = 30.0;
                                        ui.add(egui::Image::new((
                                            texture.id(),
                                            egui::vec2(size.x * h / size.y.max(1.0), h),
                                        )));
                                    }
                                }
                                None => {
                                    ui.label(RichText::new("Typed").small().color(p.muted));
                                }
                            });
                            if row.response().clicked() {
                                state.editing = Some(Editor::new(Some(driver)));
                            }
                        });
                    }
                });
        });
    }

    edit_modal(ui, state, data, toasts);
}

fn edit_modal(ui: &mut Ui, state: &mut DriversState, data: &mut Data, toasts: &mut Toasts) {
    let Some(editor) = &mut state.editing else { return };
    let mut close = false;
    let modal = egui::Modal::new(egui::Id::unique("driver-editor")).show(ui.ctx(), |ui| {
        ui.set_width(520.0);
        let p = theme::palette(ui);
        ui.label(
            RichText::new(if editor.original_phone.is_some() { "Edit driver" } else { "Add driver" })
                .strong()
                .size(17.0),
        );
        ui.add_space(4.0);
        egui::Grid::new("driver-form").num_columns(4).spacing([10.0, 8.0]).show(ui, |ui| {
            ui.label("First name");
            ui.add(egui::TextEdit::singleline(opt(&mut editor.driver.first_name)).desired_width(150.0));
            ui.label("Last name");
            ui.add(egui::TextEdit::singleline(opt(&mut editor.driver.last_name)).desired_width(150.0));
            ui.end_row();
            ui.label("Phone *");
            ui.add(
                egui::TextEdit::singleline(&mut editor.phone_input).hint_text("(555) 555-0100").desired_width(150.0),
            );
            ui.label("Driver # *");
            ui.add(egui::TextEdit::singleline(opt(&mut editor.driver.driver_number)).desired_width(150.0));
            ui.end_row();
            ui.label("Truck #");
            ui.add(egui::TextEdit::singleline(opt(&mut editor.driver.truck_number)).desired_width(150.0));
            ui.label("Plate");
            ui.add(egui::TextEdit::singleline(opt(&mut editor.driver.truck_plate)).desired_width(150.0));
            ui.end_row();
            ui.label("Partner #");
            ui.add(egui::TextEdit::singleline(opt(&mut editor.driver.partner_number)).desired_width(150.0));
            ui.label("Initials");
            ui.add(egui::TextEdit::singleline(&mut editor.initials).hint_text("Auto").desired_width(150.0));
            ui.end_row();
        });

        ui.add_space(8.0);
        theme::section_label(ui, "Signature");
        let existing = editor.driver.signature_data_url().map(str::to_string);
        ui.horizontal(|ui| {
            theme::muted(ui, "Draw with a mouse, trackpad or pen. Leave blank to use a typed cursive signature.");
        });
        let pad_size = egui::vec2(ui.available_width(), 120.0);
        let (rect, response) = ui.allocate_exact_size(pad_size, Sense::drag());
        ui.painter().rect_filled(rect, 8, Color32::WHITE);
        ui.painter().rect_stroke(rect, 8, Stroke::new(1.0, p.border), egui::StrokeKind::Inside);
        ui.painter().line_segment(
            [
                egui::pos2(rect.left() + 20.0, rect.bottom() - 28.0),
                egui::pos2(rect.right() - 20.0, rect.bottom() - 28.0),
            ],
            Stroke::new(1.0, Color32::from_gray(210)),
        );
        if editor.strokes.is_empty()
            && let Some(url) = &existing
            && let Some(texture) = signature_texture(ui, url, "editing")
        {
            let size = texture.resolution_vec2();
            let scale = (rect.width() / size.x).min(rect.height() / size.y) * 0.9;
            ui.painter().image(
                texture.id(),
                egui::Rect::from_center_size(rect.center(), size * scale),
                egui::Rect::from_min_max(Pos2::ZERO, egui::pos2(1.0, 1.0)),
                Color32::WHITE,
            );
        }
        if response.drag_started() {
            editor.strokes.push(Vec::new());
        }
        if response.dragged()
            && let (Some(pos), Some(stroke)) = (response.interact_pointer_pos(), editor.strokes.last_mut())
        {
            stroke.push((pos - rect.min).to_pos2());
        }
        for stroke in &editor.strokes {
            let points: Vec<Pos2> = stroke.iter().map(|p| rect.min + p.to_vec2()).collect();
            ui.painter().add(egui::Shape::line(points, Stroke::new(2.4, Color32::BLACK)));
        }
        ui.horizontal(|ui| {
            if ui.small_button("Clear drawing").clicked() {
                editor.strokes.clear();
            }
            if existing.is_some() && ui.small_button("Remove saved signature").clicked() {
                editor.driver.assets.retain(|a| a.kind != "signature");
                ui.ctx().data_mut(|d| d.remove::<egui::TextureHandle>(egui::Id::unique(("sig", "editing"))));
            }
        });

        if let Some(error) = &editor.error {
            ui.label(RichText::new(error).color(theme::DANGER));
        }
        ui.add_space(8.0);
        ui.horizontal(|ui| {
            if theme::primary(ui, "Save driver").clicked() {
                match save_editor(editor, data, rect.size()) {
                    Ok(name) => {
                        toasts.success(format!("Saved {name}"));
                        close = true;
                    }
                    Err(error) => editor.error = Some(error),
                }
            }
            if ui.button("Cancel").clicked() {
                close = true;
            }
            if let Some(phone) = editor.original_phone.clone() {
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    if ui
                        .add(egui::Button::new(RichText::new("Delete driver").color(theme::DANGER)).frame(false))
                        .clicked()
                    {
                        state.confirm_delete = Some(phone);
                    }
                });
            }
        });
    });
    if modal.should_close() {
        close = true;
    }
    if close {
        state.editing = None;
        ui.ctx().data_mut(|d| d.remove::<egui::TextureHandle>(egui::Id::unique(("sig", "editing"))));
    }

    if let Some(phone) = state.confirm_delete.clone() {
        let modal = egui::Modal::new(egui::Id::unique("delete-driver")).show(ui.ctx(), |ui| {
            ui.label(RichText::new("Delete this driver and their saved signature?").strong());
            ui.horizontal(|ui| {
                if theme::danger(ui, "Delete").clicked() {
                    data.drivers.drivers.retain(|d| d.phone_number != phone);
                    match data.save_drivers() {
                        Ok(()) => toasts.success("Driver deleted"),
                        Err(error) => toasts.error(error.to_string()),
                    }
                    state.confirm_delete = None;
                    state.editing = None;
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

fn save_editor(editor: &mut Editor, data: &mut Data, pad: egui::Vec2) -> Result<String, String> {
    let phone = normalize_phone_number(&editor.phone_input)?;
    let mut driver = editor.driver.clone();
    for field in [
        &mut driver.first_name,
        &mut driver.last_name,
        &mut driver.driver_number,
        &mut driver.truck_number,
        &mut driver.truck_plate,
        &mut driver.partner_number,
    ] {
        clean(field);
    }
    if driver.driver_number.is_none() {
        return Err("Driver # is required (Fill uses it to look drivers up).".into());
    }
    driver.name = crate::names::join_driver_name(
        driver.first_name.as_deref().unwrap_or(""),
        driver.last_name.as_deref().unwrap_or(""),
        &driver.name,
    );
    if driver.name.trim().is_empty() {
        return Err("Enter a first or last name.".into());
    }
    driver.phone_number = phone.clone();

    let initials = editor.initials.trim().to_uppercase();
    driver.assets.retain(|a| a.kind != "initials");
    if !initials.is_empty() {
        driver.assets.push(StoredAsset::initials(&initials));
    }
    if let Some(url) = strokes_to_data_url(&editor.strokes, pad) {
        driver.assets.retain(|a| a.kind != "signature");
        driver.assets.push(StoredAsset::signature(url));
    }

    let others: Vec<&StoredDriver> =
        data.drivers.drivers.iter().filter(|d| Some(&d.phone_number) != editor.original_phone.as_ref()).collect();
    if others.iter().any(|d| crate::names::phones_look_equal(&d.phone_number, &phone)) {
        return Err("Another driver already has this phone number.".into());
    }
    match &editor.original_phone {
        Some(original) => {
            if let Some(slot) = data.drivers.drivers.iter_mut().find(|d| &d.phone_number == original) {
                *slot = driver.clone();
            }
        }
        None => data.drivers.drivers.push(driver.clone()),
    }
    data.save_drivers().map_err(|e| e.to_string())?;
    Ok(driver.name)
}
