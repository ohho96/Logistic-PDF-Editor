// Hide the console window on Windows release builds.
#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

fn app_icon() -> egui::IconData {
    let image = image::load_from_memory(include_bytes!("../assets/icon.png")).expect("bundled icon").to_rgba8();
    egui::IconData { width: image.width(), height: image.height(), rgba: image.into_raw() }
}

fn main() -> eframe::Result {
    env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("warn")).init();
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_title("Logistic PDF Editor")
            .with_app_id("com.ohho96.logistic-pdf-editor")
            .with_inner_size([1320.0, 840.0])
            .with_min_inner_size([900.0, 600.0])
            .with_icon(app_icon())
            .with_drag_and_drop(true),
        persist_window: true,
        ..Default::default()
    };
    eframe::run_native(
        "Logistic PDF Editor",
        options,
        Box::new(|cc| Ok(Box::new(logistic_pdf_editor::ui::App::new(cc)))),
    )
}
