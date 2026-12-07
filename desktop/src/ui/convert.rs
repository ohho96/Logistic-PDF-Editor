//! Convert: Word, Excel, CSV, JPG and PNG files -> PDF.

use std::path::PathBuf;
use std::sync::mpsc::{Receiver, channel};
use std::time::Duration;

use egui::{Align, Layout, RichText, Sense, Stroke, Ui};

use super::{Data, Toasts, theme};
use crate::convert::{CONVERT_EXTENSIONS, convert_file, pdf_name_for};

#[derive(Clone)]
enum Status {
    Waiting,
    Working,
    Done { pdf: Vec<u8>, saved: Option<PathBuf> },
    Failed(String),
}

/// (file index, converted PDF or error message)
type ConvertResult = (usize, Result<Vec<u8>, String>);

struct Job {
    path: PathBuf,
    status: Status,
}

#[derive(Default)]
pub struct ConvertState {
    jobs: Vec<Job>,
    rx: Option<Receiver<ConvertResult>>,
}

impl ConvertState {
    fn add(&mut self, paths: Vec<PathBuf>) {
        for path in paths {
            if !self.jobs.iter().any(|j| j.path == path) {
                self.jobs.push(Job { path, status: Status::Waiting });
            }
        }
    }

    fn pump(&mut self, ui: &Ui, data: &Data) {
        if let Some(rx) = &self.rx {
            match rx.try_recv() {
                Ok((index, result)) => {
                    if let Some(job) = self.jobs.get_mut(index) {
                        job.status = match result {
                            Ok(pdf) => {
                                let name =
                                    pdf_name_for(job.path.file_name().and_then(|n| n.to_str()).unwrap_or("document"));
                                let saved = data.ws.save_output(&name, &pdf).ok();
                                Status::Done { pdf, saved }
                            }
                            Err(error) => Status::Failed(error),
                        };
                    }
                    self.rx = None;
                }
                Err(std::sync::mpsc::TryRecvError::Empty) => {
                    ui.ctx().request_repaint_after(Duration::from_millis(80));
                    return;
                }
                Err(_) => self.rx = None,
            }
        }
        if let Some(index) = self.jobs.iter().position(|j| matches!(j.status, Status::Waiting)) {
            self.jobs[index].status = Status::Working;
            let path = self.jobs[index].path.clone();
            let (tx, rx) = channel();
            self.rx = Some(rx);
            std::thread::spawn(move || {
                let _ = tx.send((index, convert_file(&path).map_err(|e| e.to_string())));
            });
            ui.ctx().request_repaint_after(Duration::from_millis(80));
        }
    }
}

pub fn show(ui: &mut Ui, state: &mut ConvertState, data: &mut Data, toasts: &mut Toasts) {
    let dropped: Vec<PathBuf> =
        ui.ctx().input(|i| i.raw.dropped_files.iter().map(|f| f.path().to_path_buf()).collect());
    state.add(dropped);
    state.pump(ui, data);
    let p = theme::palette(ui);

    theme::page_header(ui, "Convert", "Word, Excel, CSV, JPG and PNG become PDFs. Copies go to out/.");

    let hovering = ui.ctx().input(|i| !i.raw.hovered_files.is_empty());
    let frame = egui::Frame::new()
        .fill(if hovering { p.brand_soft } else { p.surface })
        .stroke(Stroke::new(if hovering { 2.0 } else { 1.0 }, if hovering { theme::BRAND } else { p.border }))
        .corner_radius(14)
        .inner_margin(egui::Margin::same(24));
    let drop = frame
        .show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.vertical_centered(|ui| {
                ui.label(RichText::new("⬇").size(30.0).color(theme::BRAND));
                ui.label(RichText::new("Drop files here").strong().size(16.0));
                theme::muted(ui, "or click to choose · .docx, .xlsx, .xls, .csv, .jpg, .png, .pdf");
                theme::muted(ui, "Old .doc files: open in Word and save as .docx first.");
            });
        })
        .response
        .interact(Sense::click());
    if drop.clicked()
        && let Some(paths) = rfd::FileDialog::new().add_filter("Documents", &CONVERT_EXTENSIONS).pick_files()
    {
        state.add(paths);
    }

    if state.jobs.is_empty() {
        return;
    }
    ui.add_space(8.0);
    let done: Vec<Vec<u8>> = state
        .jobs
        .iter()
        .filter_map(|j| if let Status::Done { pdf, .. } = &j.status { Some(pdf.clone()) } else { None })
        .collect();
    ui.horizontal(|ui| {
        ui.label(
            RichText::new(format!("{} file{}", state.jobs.len(), if state.jobs.len() == 1 { "" } else { "s" }))
                .strong(),
        );
        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
            if ui.button("Clear list").clicked() {
                state.jobs.clear();
            }
            if ui.add_enabled(done.len() > 1, egui::Button::new("Save as one merged PDF…")).clicked()
                && let Some(path) = rfd::FileDialog::new().set_file_name("merged.pdf").save_file()
            {
                match crate::pdf::merge_pdfs(&done).and_then(|bytes| Ok(std::fs::write(&path, bytes)?)) {
                    Ok(()) => toasts.file("Merged PDF saved", path),
                    Err(error) => toasts.error(error.to_string()),
                }
            }
            if theme::primary_enabled(ui, !done.is_empty(), "Save all to folder…").clicked()
                && let Some(folder) = rfd::FileDialog::new().pick_folder()
            {
                let mut count = 0;
                for job in &state.jobs {
                    if let Status::Done { pdf, .. } = &job.status {
                        let name = pdf_name_for(job.path.file_name().and_then(|n| n.to_str()).unwrap_or("document"));
                        if std::fs::write(folder.join(name), pdf).is_ok() {
                            count += 1;
                        }
                    }
                }
                toasts.file(format!("Saved {count} PDF{}", if count == 1 { "" } else { "s" }), folder);
            }
        });
    });

    let mut remove = None;
    egui::ScrollArea::vertical().auto_shrink([false, false]).show(ui, |ui| {
        for (index, job) in state.jobs.iter().enumerate() {
            theme::card(ui).inner_margin(egui::Margin::symmetric(14, 10)).show(ui, |ui| {
                ui.set_width(ui.available_width());
                ui.horizontal(|ui| {
                    let name = job.path.file_name().and_then(|n| n.to_str()).unwrap_or("file");
                    ui.label(RichText::new(name).strong());
                    match &job.status {
                        Status::Waiting => {
                            theme::badge(ui, "Waiting", p.muted);
                        }
                        Status::Working => {
                            ui.spinner();
                            theme::muted(ui, "Converting…");
                        }
                        Status::Done { saved, .. } => {
                            theme::badge(ui, "Ready", theme::SUCCESS);
                            if let Some(path) = saved
                                && ui.link(path.file_name().and_then(|n| n.to_str()).unwrap_or("")).clicked()
                            {
                                super::open_path(path);
                            }
                        }
                        Status::Failed(error) => {
                            theme::badge(ui, "Failed", theme::DANGER);
                            ui.label(RichText::new(error).small().color(theme::DANGER));
                        }
                    }
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        if !matches!(job.status, Status::Working) && ui.small_button("×").clicked() {
                            remove = Some(index);
                        }
                    });
                });
            });
            ui.add_space(4.0);
        }
    });
    if let Some(index) = remove
        && state.rx.is_none()
    {
        state.jobs.remove(index);
    }
}
