//! The desktop app: navigation, shared data, notifications.

mod convert;
mod drivers;
mod fill;
mod scripts;
mod settings;
mod setup;
mod sheet;
mod templates;
pub mod theme;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use anyhow::{Result, anyhow};
use egui::{
    Align, Align2, Color32, ColorImage, CornerRadius, Frame, Layout, Margin, RichText, TextureHandle, TextureOptions,
    Ui,
};
use serde::{Deserialize, Serialize};

use crate::model::{DocCatalog, DriverFile, StoredDocument, StoredScript};
use crate::updater::{UpdateState, Updater};
use crate::workspace::Workspace;

// ---------------------------------------------------------------------------
// Settings (remembered between launches)
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
pub enum ThemeChoice {
    #[default]
    System,
    Light,
    Dark,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub root: Option<PathBuf>,
    pub theme: ThemeChoice,
    pub auto_check_updates: bool,
    pub last_script_id: String,
    pub zoom: f32,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            root: None,
            theme: ThemeChoice::System,
            auto_check_updates: true,
            last_script_id: String::new(),
            zoom: 1.0,
        }
    }
}

const SETTINGS_KEY: &str = "logistic-pdf-editor/settings";

// ---------------------------------------------------------------------------
// Shared data
// ---------------------------------------------------------------------------

pub struct Data {
    pub ws: Workspace,
    pub catalog: DocCatalog,
    pub scripts: Vec<StoredScript>,
    pub drivers: DriverFile,
    bytes: HashMap<String, Arc<Vec<u8>>>,
    sizes: HashMap<String, Vec<(f32, f32)>>,
}

impl Data {
    pub fn open(root: PathBuf) -> Result<Data> {
        let ws = Workspace::open(root)?;
        let mut data = Data {
            catalog: ws.load_catalog(),
            scripts: ws.load_scripts(),
            drivers: ws.load_drivers(),
            ws,
            bytes: HashMap::new(),
            sizes: HashMap::new(),
        };
        data.drivers.drivers = crate::drivers::collapse_duplicates(&data.drivers.drivers);
        Ok(data)
    }

    pub fn reload(&mut self) {
        self.catalog = self.ws.load_catalog();
        self.scripts = self.ws.load_scripts();
        self.drivers = self.ws.load_drivers();
        self.bytes.clear();
        self.sizes.clear();
    }

    pub fn template(&self, id: &str) -> Option<&StoredDocument> {
        self.catalog.items.iter().find(|item| item.id == id)
    }

    pub fn script(&self, id: &str) -> Option<&StoredScript> {
        self.scripts.iter().find(|script| script.script_id == id)
    }

    pub fn template_bytes(&mut self, id: &str) -> Result<Arc<Vec<u8>>> {
        if let Some(bytes) = self.bytes.get(id) {
            return Ok(bytes.clone());
        }
        let item = self.template(id).ok_or_else(|| anyhow!("Template not found in Templates"))?;
        let path = self.ws.template_path(item);
        let bytes = Arc::new(std::fs::read(&path).map_err(|_| anyhow!("Missing file in doc/: {}", item.file_name))?);
        self.bytes.insert(id.to_string(), bytes.clone());
        Ok(bytes)
    }

    /// Displayed page sizes (points for PDF, pixels for images).
    pub fn page_sizes(&mut self, id: &str) -> Result<Vec<(f32, f32)>> {
        if let Some(sizes) = self.sizes.get(id) {
            return Ok(sizes.clone());
        }
        let is_pdf = self.template(id).map(StoredDocument::is_pdf).unwrap_or(false);
        let bytes = self.template_bytes(id)?;
        let sizes = if is_pdf {
            crate::pdf::page_sizes(&bytes)?
        } else {
            let (w, h) = image::ImageReader::new(std::io::Cursor::new(bytes.as_slice()))
                .with_guessed_format()?
                .into_dimensions()?;
            vec![(w as f32, h as f32)]
        };
        self.sizes.insert(id.to_string(), sizes.clone());
        Ok(sizes)
    }

    pub fn forget_template(&mut self, id: &str) {
        self.bytes.remove(id);
        self.sizes.remove(id);
    }

    pub fn save_drivers(&mut self) -> Result<()> {
        self.ws.save_drivers(&self.drivers)
    }

    pub fn upsert_script(&mut self, script: StoredScript) -> Result<()> {
        self.ws.save_script(&script)?;
        match self.scripts.iter_mut().find(|s| s.script_id == script.script_id) {
            Some(existing) => *existing = script,
            None => self.scripts.insert(0, script),
        }
        Ok(())
    }
}

// ---------------------------------------------------------------------------
// Rendered page cache
// ---------------------------------------------------------------------------

#[derive(Default)]
pub struct PageTextures {
    map: HashMap<(String, usize, u32), TextureHandle>,
    failed: HashMap<(String, usize, u32), String>,
}

impl PageTextures {
    /// Texture of a template page rendered `width` pixels wide (rounded to limit cache churn).
    pub fn get(
        &mut self,
        ctx: &egui::Context,
        data: &mut Data,
        doc_id: &str,
        page: usize,
        width: f32,
    ) -> Result<TextureHandle, String> {
        let bucket = ((width.max(64.0) / 128.0).ceil() * 128.0).min(3200.0) as u32;
        let key = (doc_id.to_string(), page, bucket);
        if let Some(texture) = self.map.get(&key) {
            return Ok(texture.clone());
        }
        if let Some(error) = self.failed.get(&key) {
            return Err(error.clone());
        }
        let result = (|| -> Result<image::RgbaImage> {
            let is_pdf = data.template(doc_id).map(StoredDocument::is_pdf).unwrap_or(false);
            let bytes = data.template_bytes(doc_id)?;
            if is_pdf {
                crate::pdf::render_page(&bytes, page, bucket)
            } else {
                let image = image::load_from_memory(&bytes)?;
                let height = (image.height() as f32 * bucket as f32 / image.width().max(1) as f32).round() as u32;
                Ok(image.resize_exact(bucket, height.max(1), image::imageops::FilterType::Triangle).to_rgba8())
            }
        })();
        match result {
            Ok(image) => {
                let size = [image.width() as usize, image.height() as usize];
                let color = ColorImage::from_rgba_unmultiplied(size, image.as_raw());
                let texture = ctx.load_texture(format!("page-{doc_id}-{page}-{bucket}"), color, TextureOptions::LINEAR);
                self.map.insert(key, texture.clone());
                Ok(texture)
            }
            Err(error) => {
                let message = error.to_string();
                self.failed.insert(key, message.clone());
                Err(message)
            }
        }
    }

    pub fn forget(&mut self, doc_id: &str) {
        self.map.retain(|key, _| key.0 != doc_id);
        self.failed.retain(|key, _| key.0 != doc_id);
    }

    pub fn clear(&mut self) {
        self.map.clear();
        self.failed.clear();
    }
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, PartialEq)]
pub enum ToastKind {
    Success,
    Info,
    Error,
}

pub struct Toast {
    text: String,
    kind: ToastKind,
    at: Instant,
    open: Option<PathBuf>,
}

#[derive(Default)]
pub struct Toasts(Vec<Toast>);

impl Toasts {
    pub fn success(&mut self, text: impl Into<String>) {
        self.push(text.into(), ToastKind::Success, None);
    }
    pub fn info(&mut self, text: impl Into<String>) {
        self.push(text.into(), ToastKind::Info, None);
    }
    pub fn error(&mut self, text: impl Into<String>) {
        self.push(text.into(), ToastKind::Error, None);
    }
    pub fn file(&mut self, text: impl Into<String>, path: PathBuf) {
        self.push(text.into(), ToastKind::Success, Some(path));
    }
    fn push(&mut self, text: String, kind: ToastKind, open: Option<PathBuf>) {
        if kind == ToastKind::Error {
            log::warn!("{text}");
        }
        self.0.push(Toast { text, kind, at: Instant::now(), open });
        if self.0.len() > 4 {
            self.0.remove(0);
        }
    }

    fn show(&mut self, ctx: &egui::Context) {
        self.0.retain(|toast| {
            toast.at.elapsed() < Duration::from_secs(if toast.kind == ToastKind::Error { 9 } else { 5 })
        });
        if self.0.is_empty() {
            return;
        }
        ctx.request_repaint_after(Duration::from_millis(250));
        let mut dismiss = None;
        egui::Area::new(egui::Id::unique("toasts"))
            .anchor(Align2::RIGHT_BOTTOM, [-16.0, -16.0])
            .order(egui::Order::Foreground)
            .show(ctx, |ui| {
                ui.set_max_width(400.0);
                for (index, toast) in self.0.iter().enumerate() {
                    let accent = match toast.kind {
                        ToastKind::Success => theme::SUCCESS,
                        ToastKind::Info => theme::BRAND,
                        ToastKind::Error => theme::DANGER,
                    };
                    let p = theme::palette(ui);
                    Frame::new()
                        .fill(p.surface)
                        .stroke(egui::Stroke::new(1.0, p.border))
                        .corner_radius(CornerRadius::same(10))
                        .shadow(ui.visuals().popup_shadow)
                        .inner_margin(Margin::symmetric(14, 10))
                        .show(ui, |ui| {
                            ui.set_width(360.0);
                            ui.horizontal_top(|ui| {
                                let (rect, _) = ui.allocate_exact_size(egui::vec2(4.0, 18.0), egui::Sense::hover());
                                ui.painter().rect_filled(rect, CornerRadius::same(2), accent);
                                ui.vertical(|ui| {
                                    ui.set_width(300.0);
                                    ui.add(egui::Label::new(&toast.text).wrap());
                                    if let Some(path) = &toast.open {
                                        ui.horizontal(|ui| {
                                            if ui.link("Open").clicked() {
                                                open_path(path);
                                            }
                                            if ui.link("Show in folder").clicked() {
                                                reveal_path(path);
                                            }
                                        });
                                    }
                                });
                                if ui.small_button("×").clicked() {
                                    dismiss = Some(index);
                                }
                            });
                        });
                    ui.add_space(6.0);
                }
            });
        if let Some(index) = dismiss {
            self.0.remove(index);
        }
    }
}

pub fn open_path(path: &std::path::Path) {
    if let Err(error) = open::that_detached(path) {
        log::warn!("Could not open {}: {error}", path.display());
    }
}

/// Opens the folder containing `path` (or the folder itself).
pub fn reveal_path(path: &std::path::Path) {
    let folder = if path.is_dir() { path.to_path_buf() } else { path.parent().map(PathBuf::from).unwrap_or_default() };
    open_path(&folder);
}

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Page {
    Fill,
    Scripts,
    Templates,
    Drivers,
    Convert,
}

impl Page {
    const ALL: [(Page, &'static str, &'static str); 5] = [
        (Page::Fill, "✏", "Fill"),
        (Page::Scripts, "▣", "Scripts"),
        (Page::Templates, "🗋", "Templates"),
        (Page::Drivers, "🚚", "Drivers"),
        (Page::Convert, "⟳", "Convert"),
    ];
}

/// Cross-page requests (e.g. "make a script from this template").
pub enum Nav {
    NewScriptFor(String),
    EditScript(String),
    FillScript(String),
}

pub struct App {
    pub settings: Settings,
    pub data: Option<Data>,
    pub page: Page,
    pub textures: PageTextures,
    pub toasts: Toasts,
    pub updater: Updater,
    setup: setup::SetupState,
    fill: fill::FillState,
    scripts: scripts::ScriptsState,
    templates: templates::TemplatesState,
    drivers: drivers::DriversState,
    convert: convert::ConvertState,
    settings_open: bool,
    /// Set by "Restart now": close gracefully (saving everything), then relaunch.
    relaunch: bool,
    nav: Option<Nav>,
}

impl App {
    pub fn new(cc: &eframe::CreationContext<'_>) -> App {
        theme::install(&cc.egui_ctx);
        let mut settings: Settings =
            cc.storage.and_then(|storage| eframe::get_value(storage, SETTINGS_KEY)).unwrap_or_default();
        // `--folder <path>` opens a specific ohho96 folder (handy for shortcuts).
        let args: Vec<String> = std::env::args().collect();
        if let Some(folder) = args.iter().position(|a| a == "--folder").and_then(|i| args.get(i + 1)) {
            settings.root = Some(crate::workspace::resolve_root(std::path::Path::new(folder)));
        }
        apply_theme(&cc.egui_ctx, settings.theme);
        cc.egui_ctx.set_zoom_factor(settings.zoom.clamp(0.75, 1.6));

        let mut toasts = Toasts::default();
        let data =
            settings.root.as_ref().filter(|root| root.exists()).and_then(|root| match Data::open(root.clone()) {
                Ok(data) => Some(data),
                Err(error) => {
                    toasts.error(format!("Could not open your folder: {error}"));
                    None
                }
            });
        let mut updater = Updater::new(cc.egui_ctx.clone());
        if settings.auto_check_updates {
            updater.check(false);
        }
        let mut app = App {
            fill: fill::FillState::new(&settings.last_script_id),
            settings,
            data,
            page: Page::Fill,
            textures: PageTextures::default(),
            toasts,
            updater,
            setup: setup::SetupState::default(),
            scripts: scripts::ScriptsState::default(),
            templates: templates::TemplatesState::default(),
            drivers: drivers::DriversState::default(),
            convert: convert::ConvertState::default(),
            settings_open: false,
            relaunch: false,
            nav: None,
        };
        if app.data.as_ref().is_some_and(|data| data.scripts.is_empty()) {
            app.page = if app.data.as_ref().is_some_and(|d| d.catalog.items.is_empty()) {
                Page::Templates
            } else {
                Page::Scripts
            };
        }
        app
    }

    pub fn connect(&mut self, root: PathBuf) {
        match Data::open(root.clone()) {
            Ok(data) => {
                let empty = data.catalog.items.is_empty();
                self.settings.root = Some(data.ws.root.clone());
                self.data = Some(data);
                self.textures.clear();
                self.fill = fill::FillState::new("");
                self.scripts = scripts::ScriptsState::default();
                self.page = if empty { Page::Templates } else { Page::Fill };
                self.toasts.success(format!("Using {}", root.display()));
            }
            Err(error) => self.toasts.error(format!("Could not use that folder: {error}")),
        }
    }

    fn sidebar(&mut self, ui: &mut Ui) {
        let p = theme::palette(ui);
        ui.add_space(14.0);
        ui.horizontal(|ui| {
            ui.add_space(6.0);
            let (rect, _) = ui.allocate_exact_size(egui::vec2(30.0, 30.0), egui::Sense::hover());
            ui.painter().rect_filled(rect, CornerRadius::same(8), theme::BRAND);
            ui.painter().text(
                rect.center(),
                Align2::CENTER_CENTER,
                "L",
                egui::FontId::proportional(17.0),
                Color32::WHITE,
            );
            ui.vertical(|ui| {
                ui.spacing_mut().item_spacing.y = 0.0;
                ui.label(RichText::new("Logistic PDF").strong().size(14.5));
                ui.label(RichText::new("Paperwork editor").small().color(p.muted));
            });
        });
        ui.add_space(18.0);

        for (page, icon, label) in Page::ALL {
            let selected = self.page == page;
            let fill = if selected { p.brand_soft } else { Color32::TRANSPARENT };
            let color = if selected { theme::BRAND } else { p.text };
            let response = ui.add_sized(
                [ui.available_width(), 36.0],
                egui::Button::new(RichText::new(format!("{icon}   {label}")).color(color).strong().size(14.0))
                    .fill(fill)
                    .stroke(egui::Stroke::NONE)
                    .corner_radius(CornerRadius::same(8)),
            );
            if response.clicked() {
                self.page = page;
            }
        }

        ui.with_layout(Layout::bottom_up(Align::Min), |ui| {
            ui.add_space(12.0);
            ui.horizontal(|ui| {
                ui.label(RichText::new(format!("v{}", env!("CARGO_PKG_VERSION"))).small().color(p.muted));
                match self.updater.state() {
                    UpdateState::Available { version, .. } => {
                        if ui
                            .add(
                                egui::Button::new(
                                    RichText::new(format!("Update to {version}")).small().color(Color32::WHITE),
                                )
                                .fill(theme::SUCCESS),
                            )
                            .clicked()
                        {
                            self.settings_open = true;
                        }
                    }
                    UpdateState::Checking => {
                        ui.spinner();
                    }
                    _ => {}
                }
            });
            if ui.add_sized([ui.available_width(), 30.0], egui::Button::new("⚙  Settings")).clicked() {
                self.settings_open = true;
            }
            if let Some(data) = &self.data {
                let root = data.ws.root.clone();
                if ui
                    .add_sized([ui.available_width(), 30.0], egui::Button::new("📂  Open folder"))
                    .on_hover_text(root.display().to_string())
                    .clicked()
                {
                    open_path(&root);
                }
            }
        });
    }

    fn update_banner(&mut self, ui: &mut Ui) {
        if let UpdateState::Available { version, .. } = self.updater.state() {
            if self.updater.banner_dismissed {
                return;
            }
            Frame::new()
                .fill(theme::SUCCESS.gamma_multiply(0.12))
                .corner_radius(CornerRadius::same(10))
                .inner_margin(Margin::symmetric(14, 8))
                .show(ui, |ui| {
                    ui.horizontal(|ui| {
                        ui.label(RichText::new(format!("Version {version} is ready.")).strong().color(theme::SUCCESS));
                        ui.label("Your forms and drivers are not touched by updates.");
                        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                            if ui.small_button("Later").clicked() {
                                self.updater.banner_dismissed = true;
                            }
                            if ui.small_button("What's new / Install").clicked() {
                                self.settings_open = true;
                            }
                        });
                    });
                });
            ui.add_space(8.0);
        }
    }
}

impl App {
    /// Writes settings and the current fill sheet to disk right away.
    fn persist_now(&mut self, frame: &mut eframe::Frame) {
        self.settings.last_script_id = self.fill.selected_script().unwrap_or_default();
        self.fill.flush(self.data.as_mut());
        if let Some(storage) = frame.storage_mut() {
            eframe::set_value(storage, SETTINGS_KEY, &self.settings);
            storage.flush();
        }
    }
}

pub fn apply_theme(ctx: &egui::Context, choice: ThemeChoice) {
    ctx.set_theme(match choice {
        ThemeChoice::System => egui::ThemePreference::System,
        ThemeChoice::Light => egui::ThemePreference::Light,
        ThemeChoice::Dark => egui::ThemePreference::Dark,
    });
}

impl eframe::App for App {
    fn ui(&mut self, ui: &mut Ui, frame: &mut eframe::Frame) {
        let ctx = ui.ctx().clone();
        let p = theme::palette(ui);

        if self.data.is_none() {
            egui::CentralPanel::default().frame(Frame::new().fill(p.bg)).show(ui, |ui| {
                if let Some(root) = setup::show(ui, &mut self.setup) {
                    self.connect(root);
                }
            });
            self.toasts.show(&ctx);
            return;
        }

        if let Some(nav) = self.nav.take() {
            match nav {
                Nav::NewScriptFor(doc_id) => {
                    self.page = Page::Scripts;
                    self.scripts.start_new(&doc_id);
                }
                Nav::EditScript(script_id) => {
                    self.page = Page::Scripts;
                    self.scripts.open(&script_id);
                }
                Nav::FillScript(script_id) => {
                    self.page = Page::Fill;
                    self.fill.select(&script_id);
                }
            }
        }

        egui::Panel::left("nav")
            .resizable(false)
            .exact_size(196.0)
            .frame(
                Frame::new()
                    .fill(p.surface)
                    .inner_margin(Margin::symmetric(10, 0))
                    .stroke(egui::Stroke::new(1.0, p.border)),
            )
            .show(ui, |ui| self.sidebar(ui));

        egui::CentralPanel::default().frame(Frame::new().fill(p.bg).inner_margin(Margin::symmetric(22, 16))).show(
            ui,
            |ui| {
                self.update_banner(ui);
                let data = self.data.as_mut().expect("checked above");
                match self.page {
                    Page::Fill => fill::show(
                        ui,
                        &mut self.fill,
                        data,
                        &mut self.textures,
                        &mut self.toasts,
                        &mut self.nav,
                        &mut self.settings,
                    ),
                    Page::Scripts => {
                        scripts::show(ui, &mut self.scripts, data, &mut self.textures, &mut self.toasts, &mut self.nav)
                    }
                    Page::Templates => templates::show(
                        ui,
                        &mut self.templates,
                        data,
                        &mut self.textures,
                        &mut self.toasts,
                        &mut self.nav,
                    ),
                    Page::Drivers => drivers::show(ui, &mut self.drivers, data, &mut self.toasts),
                    Page::Convert => convert::show(ui, &mut self.convert, data, &mut self.toasts),
                }
            },
        );

        if self.settings_open {
            let root = self.data.as_ref().map(|d| d.ws.root.clone());
            match settings::show(
                &ctx,
                &mut self.settings_open,
                &mut self.settings,
                &mut self.updater,
                root,
                &mut self.toasts,
            ) {
                settings::Action::None => {}
                settings::Action::ChangeFolder(root) => {
                    self.fill.flush(self.data.as_mut());
                    self.connect(root);
                }
                settings::Action::Install => {
                    self.persist_now(frame);
                    self.updater.install();
                }
                settings::Action::Restart => {
                    // eframe calls save() and on_exit() on the way out; on_exit relaunches.
                    self.relaunch = true;
                    self.fill.flush(self.data.as_mut());
                    ctx.send_viewport_cmd(egui::ViewportCommand::Close);
                }
            }
        }

        // Keep fill sheets saved even if the user closes the app mid-edit.
        if ctx.input(|i| i.viewport().close_requested()) {
            self.fill.flush(self.data.as_mut());
        }
        self.toasts.show(&ctx);
    }

    fn save(&mut self, storage: &mut dyn eframe::Storage) {
        self.settings.last_script_id = self.fill.selected_script().unwrap_or_default();
        self.fill.flush(self.data.as_mut());
        eframe::set_value(storage, SETTINGS_KEY, &self.settings);
    }

    fn on_exit(&mut self, _gl: Option<&eframe::glow::Context>) {
        if self.relaunch {
            crate::updater::relaunch();
        }
    }
}
