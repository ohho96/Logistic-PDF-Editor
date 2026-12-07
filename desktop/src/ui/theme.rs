//! Look and feel: fonts, light/dark palettes, and small reusable widgets.

use std::sync::Arc;

use egui::{
    Color32, CornerRadius, FontData, FontDefinitions, FontFamily, FontId, Frame, Margin, Response, RichText, Shadow,
    Stroke, TextStyle, Theme, Ui, Vec2, Visuals,
};

use crate::model::SlotKind;

pub static INTER: &[u8] = include_bytes!("../../assets/fonts/Inter.ttf");
pub const SIGN_FAMILY: &str = "sign";

pub const BRAND: Color32 = Color32::from_rgb(37, 99, 235);
pub const BRAND_DARK: Color32 = Color32::from_rgb(29, 78, 216);
pub const SUCCESS: Color32 = Color32::from_rgb(22, 163, 74);
pub const WARNING: Color32 = Color32::from_rgb(217, 119, 6);
pub const DANGER: Color32 = Color32::from_rgb(220, 38, 38);

/// Semantic colors resolved for the current theme.
#[derive(Clone, Copy)]
pub struct Palette {
    pub bg: Color32,
    pub surface: Color32,
    pub surface_alt: Color32,
    pub border: Color32,
    pub text: Color32,
    pub muted: Color32,
    pub brand_soft: Color32,
    pub canvas: Color32,
}

pub fn palette(ui: &Ui) -> Palette {
    if ui.visuals().dark_mode {
        Palette {
            bg: Color32::from_rgb(17, 19, 24),
            surface: Color32::from_rgb(26, 29, 36),
            surface_alt: Color32::from_rgb(33, 37, 46),
            border: Color32::from_rgb(48, 53, 64),
            text: Color32::from_rgb(229, 231, 235),
            muted: Color32::from_rgb(148, 155, 168),
            brand_soft: Color32::from_rgb(30, 41, 74),
            canvas: Color32::from_rgb(12, 14, 18),
        }
    } else {
        Palette {
            bg: Color32::from_rgb(246, 247, 249),
            surface: Color32::WHITE,
            surface_alt: Color32::from_rgb(243, 244, 246),
            border: Color32::from_rgb(226, 229, 234),
            text: Color32::from_rgb(17, 24, 39),
            muted: Color32::from_rgb(107, 114, 128),
            brand_soft: Color32::from_rgb(232, 240, 254),
            canvas: Color32::from_rgb(229, 231, 235),
        }
    }
}

pub fn install(ctx: &egui::Context) {
    let mut fonts = FontDefinitions::default();
    fonts.font_data.insert("inter".into(), Arc::new(FontData::from_static(INTER)));
    fonts.font_data.insert(SIGN_FAMILY.into(), Arc::new(FontData::from_static(crate::sign::DANCING_SCRIPT)));
    fonts.families.entry(FontFamily::Proportional).or_default().insert(0, "inter".into());
    fonts.families.insert(FontFamily::Name(SIGN_FAMILY.into()), vec![SIGN_FAMILY.into(), "inter".into()]);
    ctx.set_fonts(fonts);

    for theme in [Theme::Light, Theme::Dark] {
        ctx.style_mut_of(theme, |style| {
            style.text_styles = [
                (TextStyle::Small, FontId::proportional(11.5)),
                (TextStyle::Body, FontId::proportional(13.5)),
                (TextStyle::Button, FontId::proportional(13.5)),
                (TextStyle::Heading, FontId::proportional(22.0)),
                (TextStyle::Monospace, FontId::monospace(12.5)),
            ]
            .into();
            style.spacing.item_spacing = Vec2::new(8.0, 8.0);
            style.spacing.button_padding = Vec2::new(12.0, 6.0);
            style.spacing.interact_size.y = 30.0;
            style.spacing.combo_width = 220.0;
        });
    }
    ctx.set_visuals_of(Theme::Light, visuals(false));
    ctx.set_visuals_of(Theme::Dark, visuals(true));
}

fn visuals(dark: bool) -> Visuals {
    let mut v = if dark { Visuals::dark() } else { Visuals::light() };
    let radius = CornerRadius::same(8);
    v.selection.bg_fill = if dark { Color32::from_rgb(37, 64, 140) } else { Color32::from_rgb(191, 213, 253) };
    v.selection.stroke = Stroke::new(1.0, BRAND);
    v.hyperlink_color = BRAND;
    v.panel_fill = if dark { Color32::from_rgb(17, 19, 24) } else { Color32::from_rgb(246, 247, 249) };
    v.window_fill = if dark { Color32::from_rgb(26, 29, 36) } else { Color32::WHITE };
    v.extreme_bg_color = if dark { Color32::from_rgb(20, 22, 28) } else { Color32::WHITE };
    v.faint_bg_color = if dark { Color32::from_rgb(30, 33, 41) } else { Color32::from_rgb(249, 250, 251) };
    v.window_corner_radius = CornerRadius::same(12);
    v.menu_corner_radius = CornerRadius::same(8);
    v.window_shadow =
        Shadow { offset: [0, 8], blur: 28, spread: 0, color: Color32::from_black_alpha(if dark { 120 } else { 40 }) };
    v.popup_shadow =
        Shadow { offset: [0, 4], blur: 16, spread: 0, color: Color32::from_black_alpha(if dark { 110 } else { 30 }) };
    v.window_stroke =
        Stroke::new(1.0, if dark { Color32::from_rgb(48, 53, 64) } else { Color32::from_rgb(226, 229, 234) });
    for widget in [
        &mut v.widgets.inactive,
        &mut v.widgets.hovered,
        &mut v.widgets.active,
        &mut v.widgets.open,
        &mut v.widgets.noninteractive,
    ] {
        widget.corner_radius = radius;
    }
    v.widgets.inactive.weak_bg_fill =
        if dark { Color32::from_rgb(38, 42, 52) } else { Color32::from_rgb(243, 244, 246) };
    v.widgets.inactive.bg_fill = v.widgets.inactive.weak_bg_fill;
    v.widgets.hovered.weak_bg_fill =
        if dark { Color32::from_rgb(48, 53, 66) } else { Color32::from_rgb(229, 231, 235) };
    v.widgets.hovered.bg_stroke =
        Stroke::new(1.0, if dark { Color32::from_rgb(70, 78, 94) } else { Color32::from_rgb(209, 213, 219) });
    v.widgets.noninteractive.bg_stroke =
        Stroke::new(1.0, if dark { Color32::from_rgb(48, 53, 64) } else { Color32::from_rgb(226, 229, 234) });
    v
}

// ---------------------------------------------------------------------------
// Field colors (match the web app's chips)
// ---------------------------------------------------------------------------

pub fn kind_color(kind: &SlotKind) -> Color32 {
    match kind {
        SlotKind::Signature => Color32::from_rgb(37, 99, 235),
        SlotKind::Initials => Color32::from_rgb(217, 119, 6),
        SlotKind::Name => Color32::from_rgb(5, 150, 105),
        SlotKind::FirstName => Color32::from_rgb(101, 163, 13),
        SlotKind::LastName => Color32::from_rgb(21, 128, 61),
        SlotKind::Date => Color32::from_rgb(124, 58, 237),
        SlotKind::Reference => Color32::from_rgb(79, 70, 229),
        SlotKind::Location => Color32::from_rgb(13, 148, 136),
        SlotKind::Phone => Color32::from_rgb(8, 145, 178),
        SlotKind::DriverNumber => Color32::from_rgb(2, 132, 199),
        SlotKind::TruckNumber => Color32::from_rgb(234, 88, 12),
        SlotKind::TruckPlate => Color32::from_rgb(225, 29, 72),
        SlotKind::PartnerNumber => Color32::from_rgb(192, 38, 211),
        SlotKind::Text => Color32::from_rgb(75, 85, 99),
        SlotKind::Prefill => Color32::from_rgb(51, 65, 85),
        SlotKind::Unknown(_) => Color32::from_rgb(107, 114, 128),
    }
}

// ---------------------------------------------------------------------------
// Widgets
// ---------------------------------------------------------------------------

pub fn card(ui: &Ui) -> Frame {
    let p = palette(ui);
    Frame::new()
        .fill(p.surface)
        .stroke(Stroke::new(1.0, p.border))
        .corner_radius(CornerRadius::same(12))
        .inner_margin(Margin::same(16))
}

pub fn soft_card(ui: &Ui) -> Frame {
    let p = palette(ui);
    Frame::new().fill(p.surface_alt).corner_radius(CornerRadius::same(10)).inner_margin(Margin::same(12))
}

pub fn primary(ui: &mut Ui, text: impl Into<String>) -> Response {
    ui.add(egui::Button::new(RichText::new(text.into()).color(Color32::WHITE).strong()).fill(BRAND).corner_radius(8))
}

pub fn primary_enabled(ui: &mut Ui, enabled: bool, text: impl Into<String>) -> Response {
    ui.add_enabled(
        enabled,
        egui::Button::new(RichText::new(text.into()).color(Color32::WHITE).strong()).fill(BRAND).corner_radius(8),
    )
}

pub fn danger(ui: &mut Ui, text: impl Into<String>) -> Response {
    ui.add(egui::Button::new(RichText::new(text.into()).color(Color32::WHITE)).fill(DANGER).corner_radius(8))
}

pub fn ghost(ui: &mut Ui, text: impl Into<String>) -> Response {
    ui.add(egui::Button::new(text.into()).frame(false))
}

pub fn page_header(ui: &mut Ui, title: &str, subtitle: &str) {
    ui.add_space(4.0);
    ui.label(RichText::new(title).heading().strong());
    if !subtitle.is_empty() {
        ui.label(RichText::new(subtitle).color(palette(ui).muted));
    }
    ui.add_space(6.0);
}

pub fn section_label(ui: &mut Ui, text: &str) {
    ui.label(RichText::new(text.to_uppercase()).small().strong().color(palette(ui).muted));
}

pub fn muted(ui: &mut Ui, text: impl Into<String>) -> Response {
    let color = palette(ui).muted;
    ui.label(RichText::new(text.into()).color(color))
}

pub fn badge(ui: &mut Ui, text: &str, color: Color32) -> Response {
    Frame::new()
        .fill(color.gamma_multiply(0.14))
        .corner_radius(CornerRadius::same(255))
        .inner_margin(Margin::symmetric(8, 2))
        .show(ui, |ui| ui.label(RichText::new(text).small().strong().color(color)))
        .response
}

/// A big friendly message for empty pages, with an optional action.
pub fn empty_state(ui: &mut Ui, icon: &str, title: &str, body: &str, action: Option<&str>) -> bool {
    let mut clicked = false;
    ui.add_space(40.0);
    ui.vertical_centered(|ui| {
        ui.label(RichText::new(icon).size(44.0));
        ui.add_space(6.0);
        ui.label(RichText::new(title).size(18.0).strong());
        ui.add_space(2.0);
        ui.label(RichText::new(body).color(palette(ui).muted));
        if let Some(action) = action {
            ui.add_space(10.0);
            clicked = primary(ui, action).clicked();
        }
    });
    clicked
}

pub fn kind_chip(ui: &mut Ui, kind: &SlotKind, label: &str, selected: bool) -> Response {
    let color = kind_color(kind);
    let (fill, text) = if selected { (color, Color32::WHITE) } else { (color.gamma_multiply(0.12), color) };
    ui.add(
        egui::Button::new(RichText::new(label).color(text).strong().size(12.5))
            .fill(fill)
            .stroke(Stroke::NONE)
            .corner_radius(CornerRadius::same(255)),
    )
}

/// Splits the remaining space into fixed left | center | right rectangles.
/// Deterministic every frame, unlike nested side panels. Fill each with [`in_rect`],
/// then call [`finish_columns`] with the returned full rect.
pub fn column_rects(
    ui: &Ui,
    left_width: f32,
    right_width: f32,
    gap: f32,
) -> (egui::Rect, egui::Rect, egui::Rect, egui::Rect) {
    let full = ui.available_rect_before_wrap();
    let left = egui::Rect::from_min_size(full.min, egui::vec2(left_width, full.height()));
    let right = egui::Rect::from_min_max(egui::pos2(full.max.x - right_width, full.min.y), full.max);
    let min_x = if left_width > 0.0 { left.max.x + gap } else { full.min.x };
    let max_x = if right_width > 0.0 { right.min.x - gap } else { full.max.x };
    let center =
        egui::Rect::from_min_max(egui::pos2(min_x, full.min.y), egui::pos2(max_x.max(min_x + 50.0), full.max.y));
    (left, center, right, full)
}

/// Runs `add` in a child Ui confined (and clipped) to `rect`.
pub fn in_rect<R>(ui: &mut Ui, rect: egui::Rect, salt: &str, add: impl FnOnce(&mut Ui) -> R) -> R {
    ui.scope_builder(
        egui::UiBuilder::new().max_rect(rect).id_salt(salt).layout(egui::Layout::top_down(egui::Align::Min)),
        |ui| {
            ui.set_clip_rect(rect.intersect(ui.clip_rect()));
            add(ui)
        },
    )
    .inner
}

pub fn finish_columns(ui: &mut Ui, full: egui::Rect) {
    ui.allocate_rect(full, egui::Sense::hover());
}
