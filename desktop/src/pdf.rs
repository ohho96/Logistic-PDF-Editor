//! PDF and image work: preview rendering, stamping filled values, building PDFs.
//!
//! Uses PDFium (the engine inside Chrome). The library ships next to the app
//! (`libpdfium.so` / `pdfium.dll` / `libpdfium.dylib`).

use std::collections::BTreeMap;
use std::io::Cursor;
use std::path::PathBuf;
use std::sync::OnceLock;

use ab_glyph::{Font, FontVec, PxScale, ScaleFont};
use anyhow::{Context, Result, anyhow, bail};
use image::{DynamicImage, GenericImageView, ImageFormat, Rgba, RgbaImage};
use pdfium_render::prelude::*;

use crate::model::ScriptSlot;
use crate::sign;

pub const LETTER: (f32, f32) = (612.0, 792.0);
const MARGIN: f32 = 36.0;
const INK: (u8, u8, u8) = (17, 17, 17);

// ---------------------------------------------------------------------------
// PDFium loading
// ---------------------------------------------------------------------------

fn library_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Ok(custom) = std::env::var("PDFIUM_DYNAMIC_LIB_PATH") {
        dirs.push(PathBuf::from(custom));
    }
    if let Ok(exe) = std::env::current_exe()
        && let Some(dir) = exe.parent()
    {
        dirs.push(dir.to_path_buf());
        // macOS .app bundle: Contents/MacOS/app -> Contents/Frameworks, Contents/Resources
        dirs.push(dir.join("../Frameworks"));
        dirs.push(dir.join("../Resources"));
        // Linux packages: /usr/bin/app -> /usr/lib/<app>
        dirs.push(dir.join("../lib/logistic-pdf-editor"));
    }
    dirs.push(PathBuf::from("."));
    dirs
}

/// Shared PDFium instance, or a readable error if the library is missing.
pub fn pdfium() -> Result<&'static Pdfium> {
    static PDFIUM: OnceLock<std::result::Result<Pdfium, String>> = OnceLock::new();
    PDFIUM
        .get_or_init(|| {
            for dir in library_dirs() {
                let path = Pdfium::pdfium_platform_library_name_at_path(&dir);
                if path.exists()
                    && let Ok(bindings) = Pdfium::bind_to_library(&path)
                {
                    return Ok(Pdfium::new(bindings));
                }
            }
            Pdfium::bind_to_system_library()
                .map(Pdfium::new)
                .map_err(|_| "The PDF engine (PDFium) is missing. Reinstall the app.".to_string())
        })
        .as_ref()
        .map_err(|message| anyhow!(message.clone()))
}

fn load<'a>(pdfium: &'a Pdfium, bytes: &'a [u8]) -> Result<PdfDocument<'a>> {
    pdfium.load_pdf_from_byte_slice(bytes, None).map_err(|error| match error {
        PdfiumError::PdfiumLibraryInternalError(PdfiumInternalError::PasswordError) => {
            anyhow!("This PDF is password-protected. Open it, print to PDF, and use that copy.")
        }
        other => anyhow!("Could not open this PDF ({other:?})"),
    })
}

// ---------------------------------------------------------------------------
// Page geometry
// ---------------------------------------------------------------------------

/// How a page is shown (rotation applied) vs how PDF objects are placed.
#[derive(Debug, Clone, Copy)]
pub struct PageGeometry {
    /// Displayed size in points (what the user sees and what slots use).
    pub width: f32,
    pub height: f32,
    rotation: u16,
    crop_left: f32,
    crop_bottom: f32,
    raw_width: f32,
    raw_height: f32,
}

impl PageGeometry {
    fn of(page: &PdfPage) -> PageGeometry {
        let rotation = match page.rotation().unwrap_or(PdfPageRenderRotation::None) {
            PdfPageRenderRotation::None => 0,
            PdfPageRenderRotation::Degrees90 => 90,
            PdfPageRenderRotation::Degrees180 => 180,
            PdfPageRenderRotation::Degrees270 => 270,
        };
        let crop = page.boundaries().crop().or_else(|_| page.boundaries().media()).map(|b| b.bounds).ok();
        let (crop_left, crop_bottom, raw_width, raw_height) = match crop {
            Some(rect) => (rect.left().value, rect.bottom().value, rect.width().value, rect.height().value),
            None => {
                let (w, h) = (page.width().value, page.height().value);
                if rotation % 180 == 0 { (0.0, 0.0, w, h) } else { (0.0, 0.0, h, w) }
            }
        };
        let (width, height) = if rotation % 180 == 0 { (raw_width, raw_height) } else { (raw_height, raw_width) };
        PageGeometry { width, height, rotation, crop_left, crop_bottom, raw_width, raw_height }
    }

    /// Display point (origin top-left, y down) -> PDF user space.
    fn to_user(self, x: f32, y: f32) -> (f32, f32) {
        let (cx, cy, w0, h0) = (self.crop_left, self.crop_bottom, self.raw_width, self.raw_height);
        match self.rotation {
            90 => (cx + y, cy + x),
            180 => (cx + w0 - x, cy + y),
            270 => (cx + w0 - y, cy + h0 - x),
            _ => (cx + x, cy + h0 - y),
        }
    }
}

pub fn page_count(bytes: &[u8]) -> Result<usize> {
    let pdfium = pdfium()?;
    Ok(load(pdfium, bytes)?.pages().len() as usize)
}

/// Displayed size of every page, in points.
pub fn page_sizes(bytes: &[u8]) -> Result<Vec<(f32, f32)>> {
    let pdfium = pdfium()?;
    let document = load(pdfium, bytes)?;
    Ok(document
        .pages()
        .iter()
        .map(|page| {
            let geometry = PageGeometry::of(&page);
            (geometry.width, geometry.height)
        })
        .collect())
}

/// Renders one page (0-based) at `target_width` pixels wide.
pub fn render_page(bytes: &[u8], page_index: usize, target_width: u32) -> Result<RgbaImage> {
    let pdfium = pdfium()?;
    let document = load(pdfium, bytes)?;
    let page = document.pages().get(page_index as i32).map_err(|_| anyhow!("Page {} is missing", page_index + 1))?;
    let config = PdfRenderConfig::new().set_target_width(target_width.max(1) as Pixels).render_form_data(true);
    let bitmap = page.render_with_config(&config).map_err(|e| anyhow!("Could not draw this page ({e:?})"))?;
    let image = bitmap.as_image().map_err(|e| anyhow!("Could not draw this page ({e:?})"))?;
    Ok(image.to_rgba8())
}

// ---------------------------------------------------------------------------
// Text metrics (Arimo is metric-compatible with Helvetica/Arial)
// ---------------------------------------------------------------------------

fn text_font() -> &'static FontVec {
    sign::font_for("arial")
}

/// Width of `text` in points at `size` (Helvetica metrics).
pub fn text_width(text: &str, size: f32) -> f32 {
    let font = text_font()
        .as_scaled(PxScale::from(size * text_font().height_unscaled() / text_font().units_per_em().unwrap_or(1000.0)));
    let mut width = 0.0;
    let mut previous = None;
    for ch in text.chars() {
        let id = font.glyph_id(ch);
        if let Some(prev) = previous {
            width += font.kern(prev, id);
        }
        width += font.h_advance(id);
        previous = Some(id);
    }
    width
}

/// Same rule as the web app: up to 55% of box height (max 18pt), shrunk to fit width.
pub fn fit_text_size(text: &str, box_w: f32, box_h: f32) -> f32 {
    let mut size = (box_h * 0.55).min(18.0);
    let max_w = (box_w - 4.0).max(8.0);
    let width = text_width(text, size);
    if width > max_w && width > 0.0 {
        size *= max_w / width;
    }
    size.max(6.0)
}

/// Characters the standard Helvetica font can draw (WinAnsi encoding).
/// Anything else (accents outside Latin-1, CJK, emoji…) is drawn as an image.
fn helvetica_safe(text: &str) -> bool {
    const WIN_ANSI_EXTRAS: &str = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";
    text.chars().all(|ch| ((ch as u32) < 0x100 && !ch.is_control()) || WIN_ANSI_EXTRAS.contains(ch))
}

// ---------------------------------------------------------------------------
// Stamping
// ---------------------------------------------------------------------------

pub struct StampInput<'a> {
    pub slots: &'a [ScriptSlot],
    /// slot id -> value
    pub values: &'a BTreeMap<String, String>,
    /// slot id -> signature font id
    pub fonts: &'a BTreeMap<String, String>,
}

impl StampInput<'_> {
    fn font_for(&self, slot: &ScriptSlot) -> &str {
        self.fonts.get(&slot.id).map(String::as_str).unwrap_or(crate::fields::DEFAULT_SIGN_FONT)
    }
}

fn sign_image(slot: &ScriptSlot, value: &str, font: &str) -> Option<DynamicImage> {
    let (w, h) = sign::render_size(slot.width, slot.height);
    sign::render(value, w, h, slot.kind == crate::model::SlotKind::Initials, font).map(DynamicImage::ImageRgba8)
}

fn place_object(object: &mut PdfPageObject, geometry: &PageGeometry, x: f32, y_bottom: f32) -> Result<()> {
    let (ux, uy) = geometry.to_user(x, y_bottom);
    if geometry.rotation != 0 {
        object
            .rotate_counter_clockwise_degrees(geometry.rotation as f32)
            .map_err(|e| anyhow!("Could not rotate a field ({e:?})"))?;
    }
    object.translate(PdfPoints::new(ux), PdfPoints::new(uy)).map_err(|e| anyhow!("Could not place a field ({e:?})"))?;
    Ok(())
}

/// Stamps values onto a PDF template and returns the new PDF bytes.
pub fn stamp_pdf(template: &[u8], input: &StampInput) -> Result<Vec<u8>> {
    let pdfium = pdfium()?;
    let mut document = load(pdfium, template)?;
    let page_count = document.pages().len() as u32;
    let helvetica = document.fonts_mut().helvetica();

    for slot in input.slots {
        let Some(value) = input.values.get(&slot.id).map(|v| v.trim()).filter(|v| !v.is_empty()) else { continue };
        if slot.page < 1 || slot.page > page_count {
            bail!("A field is on page {}, but this PDF has {} page(s)", slot.page, page_count);
        }
        let mut page = document.pages().get((slot.page - 1) as i32).map_err(|e| anyhow!("{e:?}"))?;
        let geometry = PageGeometry::of(&page);
        let (x, y, w, h) = (slot.x as f32, slot.y as f32, slot.width as f32, slot.height as f32);

        let image = if slot.kind.is_sign() {
            sign_image(slot, value, input.font_for(slot))
        } else if !helvetica_safe(value) {
            let (pw, ph) = sign::render_size(slot.width, slot.height);
            render_plain_text(value, pw, ph).map(DynamicImage::ImageRgba8)
        } else {
            None
        };

        if let Some(image) = image {
            let mut object = page
                .objects_mut()
                .create_image_object(
                    PdfPoints::ZERO,
                    PdfPoints::ZERO,
                    &image,
                    Some(PdfPoints::new(w)),
                    Some(PdfPoints::new(h)),
                )
                .map_err(|e| anyhow!("Could not add a signature ({e:?})"))?;
            place_object(&mut object, &geometry, x, y + h)?;
            continue;
        }
        if slot.kind.is_sign() {
            continue;
        }

        let size = fit_text_size(value, w, h);
        let mut text = value.to_string();
        let max_w = (w - 4.0).max(8.0);
        while text.chars().count() > 1 && text_width(&text, size) > max_w * 1.02 {
            text.pop();
        }
        let mut object = page
            .objects_mut()
            .create_text_object(PdfPoints::ZERO, PdfPoints::ZERO, &text, helvetica, PdfPoints::new(size))
            .map_err(|e| anyhow!("Could not add text ({e:?})"))?;
        object.set_fill_color(PdfColor::new(INK.0, INK.1, INK.2, 255)).ok();
        place_object(&mut object, &geometry, x + 2.0, y + h - h * 0.22)?;
    }

    document.save_to_bytes().map_err(|e| anyhow!("Could not save the PDF ({e:?})"))
}

/// Stamps values onto a JPG/PNG template (slot coordinates are pixels).
pub fn stamp_image(template: &[u8], input: &StampInput) -> Result<Vec<u8>> {
    let mut canvas = image::load_from_memory(template).context("Could not read this image")?.to_rgba8();
    for slot in input.slots {
        let Some(value) = input.values.get(&slot.id).map(|v| v.trim()).filter(|v| !v.is_empty()) else { continue };
        let (w, h) = ((slot.width.round() as u32).max(1), (slot.height.round() as u32).max(1));
        let overlay = if slot.kind.is_sign() {
            sign::render(value, w, h, slot.kind == crate::model::SlotKind::Initials, input.font_for(slot))
        } else {
            render_plain_text(value, w, h)
        };
        if let Some(overlay) = overlay {
            image::imageops::overlay(&mut canvas, &overlay, slot.x.round() as i64, slot.y.round() as i64);
        }
    }
    let mut out = Vec::new();
    DynamicImage::ImageRgba8(canvas).to_rgb8().write_to(&mut Cursor::new(&mut out), ImageFormat::Jpeg)?;
    Ok(out)
}

/// Left-aligned dark text, vertically centered (used on JPG templates).
fn render_plain_text(text: &str, width: u32, height: u32) -> Option<RgbaImage> {
    let font = text_font();
    let size = (height as f32 * 0.55).max(6.0);
    let scaled = font.as_scaled(PxScale::from(size));
    let mut image = RgbaImage::from_pixel(width, height, Rgba([0, 0, 0, 0]));
    let mut caret = 4.0f32;
    let baseline = height as f32 / 2.0 + (scaled.ascent() + scaled.descent()) / 2.0;
    for ch in text.chars() {
        let id = scaled.glyph_id(ch);
        let glyph = id.with_scale_and_position(size, ab_glyph::point(caret, baseline));
        caret += scaled.h_advance(id);
        if caret > width as f32 - 4.0 {
            break;
        }
        if let Some(outlined) = font.outline_glyph(glyph) {
            let rect = outlined.px_bounds();
            outlined.draw(|gx, gy, coverage| {
                let x = rect.min.x as i32 + gx as i32;
                let y = rect.min.y as i32 + gy as i32;
                if x >= 0 && y >= 0 && (x as u32) < width && (y as u32) < height {
                    let alpha = (coverage.clamp(0.0, 1.0) * 255.0) as u8;
                    let pixel = image.get_pixel_mut(x as u32, y as u32);
                    pixel.0 = [INK.0, INK.1, INK.2, pixel.0[3].max(alpha)];
                }
            });
        }
    }
    Some(image)
}

// ---------------------------------------------------------------------------
// Building PDFs
// ---------------------------------------------------------------------------

/// One image centered on a Letter page (never upscaled), like the web app.
pub fn image_to_pdf(bytes: &[u8]) -> Result<Vec<u8>> {
    let image = image::load_from_memory(bytes).context("Could not read that image")?;
    let pdfium = pdfium()?;
    let mut document = pdfium.create_new_pdf().map_err(|e| anyhow!("{e:?}"))?;
    let (iw, ih) = image.dimensions();
    let landscape = iw > ih;
    let (pw, ph) = if landscape { (LETTER.1, LETTER.0) } else { LETTER };
    let scale = ((pw - MARGIN * 2.0) / iw as f32).min((ph - MARGIN * 2.0) / ih as f32).min(1.0);
    let (w, h) = (iw as f32 * scale, ih as f32 * scale);
    let mut page = document
        .pages_mut()
        .create_page_at_end(PdfPagePaperSize::new_custom(PdfPoints::new(pw), PdfPoints::new(ph)))
        .map_err(|e| anyhow!("{e:?}"))?;
    page.objects_mut()
        .create_image_object(
            PdfPoints::new((pw - w) / 2.0),
            PdfPoints::new((ph - h) / 2.0),
            &image,
            Some(PdfPoints::new(w)),
            Some(PdfPoints::new(h)),
        )
        .map_err(|e| anyhow!("Could not add the image ({e:?})"))?;
    document.save_to_bytes().map_err(|e| anyhow!("{e:?}"))
}

/// Joins PDFs in order.
pub fn merge_pdfs(parts: &[Vec<u8>]) -> Result<Vec<u8>> {
    let pdfium = pdfium()?;
    let mut merged = pdfium.create_new_pdf().map_err(|e| anyhow!("{e:?}"))?;
    for part in parts {
        let source = load(pdfium, part)?;
        merged.pages_mut().append(&source).map_err(|e| anyhow!("Could not merge ({e:?})"))?;
    }
    merged.save_to_bytes().map_err(|e| anyhow!("{e:?}"))
}

/// A simple text block for document conversion.
pub enum Block {
    Heading(String),
    Paragraph(String),
    /// A table row; the first row of a table is treated as its header.
    Row {
        cells: Vec<String>,
        header: bool,
    },
    PageBreak,
}

fn wrap(text: &str, size: f32, max_width: f32) -> Vec<String> {
    let mut lines = Vec::new();
    for raw_line in text.split('\n') {
        let mut current = String::new();
        for word in raw_line.split_whitespace() {
            let candidate = if current.is_empty() { word.to_string() } else { format!("{current} {word}") };
            if text_width(&candidate, size) <= max_width || current.is_empty() {
                current = candidate;
            } else {
                lines.push(std::mem::take(&mut current));
                current = word.to_string();
            }
        }
        lines.push(current);
    }
    lines
}

fn latin1(text: &str) -> String {
    text.chars()
        .map(|ch| {
            if (ch as u32) < 0x100 && !ch.is_control() {
                ch
            } else if ch == '\t' {
                ' '
            } else {
                '?'
            }
        })
        .collect()
}

/// Lays out headings, paragraphs and table rows on Letter pages.
pub fn blocks_to_pdf(blocks: &[Block]) -> Result<Vec<u8>> {
    let pdfium = pdfium()?;
    let mut document = pdfium.create_new_pdf().map_err(|e| anyhow!("{e:?}"))?;
    let regular = document.fonts_mut().helvetica();
    let bold = document.fonts_mut().helvetica_bold();
    let (pw, ph) = LETTER;
    let content_w = pw - MARGIN * 2.0;

    struct Line {
        text: String,
        x: f32,
        size: f32,
        bold: bool,
        advance: f32,
        rule: bool,
    }
    let mut lines: Vec<Option<Line>> = Vec::new(); // None = page break
    for block in blocks {
        match block {
            Block::PageBreak => lines.push(None),
            Block::Heading(text) => {
                for line in wrap(&latin1(text), 14.0, content_w) {
                    lines.push(Some(Line {
                        text: line,
                        x: MARGIN,
                        size: 14.0,
                        bold: true,
                        advance: 20.0,
                        rule: false,
                    }));
                }
            }
            Block::Paragraph(text) => {
                for line in wrap(&latin1(text), 10.5, content_w) {
                    lines.push(Some(Line {
                        text: line,
                        x: MARGIN,
                        size: 10.5,
                        bold: false,
                        advance: 14.0,
                        rule: false,
                    }));
                }
                lines.push(Some(Line {
                    text: String::new(),
                    x: MARGIN,
                    size: 10.5,
                    bold: false,
                    advance: 6.0,
                    rule: false,
                }));
            }
            Block::Row { cells, header } => {
                let count = cells.len().max(1) as f32;
                let col_w = content_w / count;
                let size = if count > 8.0 { 7.0 } else { 9.0 };
                let mut row_lines: Vec<Vec<String>> =
                    cells.iter().map(|cell| wrap(&latin1(cell), size, col_w - 6.0)).collect();
                let height = row_lines.iter().map(Vec::len).max().unwrap_or(1).max(1);
                for line_index in 0..height {
                    for (column, cell_lines) in row_lines.iter_mut().enumerate() {
                        let text = cell_lines.get(line_index).cloned().unwrap_or_default();
                        let last = column + 1 == cells.len();
                        lines.push(Some(Line {
                            text,
                            x: MARGIN + column as f32 * col_w + 3.0,
                            size,
                            bold: *header,
                            advance: if last { size + 3.0 } else { 0.0 },
                            rule: false,
                        }));
                    }
                }
                lines.push(Some(Line { text: String::new(), x: MARGIN, size, bold: false, advance: 3.0, rule: true }));
            }
        }
    }

    let mut page: Option<PdfPage> = None;
    let mut y = ph - MARGIN;
    let new_page = |document: &mut PdfDocument<'static>| -> Result<PdfPage<'static>> {
        document
            .pages_mut()
            .create_page_at_end(PdfPagePaperSize::new_custom(PdfPoints::new(pw), PdfPoints::new(ph)))
            .map_err(|e| anyhow!("{e:?}"))
    };
    for entry in &lines {
        let Some(line) = entry else {
            page = None;
            continue;
        };
        if page.is_none() || y - line.size < MARGIN {
            page = Some(new_page(&mut document)?);
            y = ph - MARGIN;
        }
        let current = page.as_mut().expect("page exists");
        if line.rule {
            current
                .objects_mut()
                .create_path_object_rect(
                    PdfRect::new_from_values(y - 1.0, MARGIN, y - 0.5, pw - MARGIN),
                    None,
                    None,
                    Some(PdfColor::new(210, 214, 220, 255)),
                )
                .ok();
        } else if !line.text.is_empty() {
            current
                .objects_mut()
                .create_text_object(
                    PdfPoints::new(line.x),
                    PdfPoints::new(y - line.size),
                    &line.text,
                    if line.bold { bold } else { regular },
                    PdfPoints::new(line.size),
                )
                .map_err(|e| anyhow!("Could not write text ({e:?})"))?;
        }
        y -= line.advance;
    }
    if document.pages().is_empty() {
        new_page(&mut document)?;
    }
    document.save_to_bytes().map_err(|e| anyhow!("{e:?}"))
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::model::{Person, SlotKind};

    pub fn engine_available() -> bool {
        pdfium().is_ok()
    }

    fn blank_pdf(rotation: PdfPageRenderRotation) -> Vec<u8> {
        let pdfium = pdfium().unwrap();
        let mut document = pdfium.create_new_pdf().unwrap();
        let mut page = document
            .pages_mut()
            .create_page_at_end(PdfPagePaperSize::new_custom(PdfPoints::new(612.0), PdfPoints::new(792.0)))
            .unwrap();
        page.set_rotation(rotation);
        document.save_to_bytes().unwrap()
    }

    fn ink_center(image: &RgbaImage) -> Option<(f32, f32)> {
        let (mut sx, mut sy, mut n) = (0.0, 0.0, 0.0);
        for (x, y, pixel) in image.enumerate_pixels() {
            if pixel.0[0] < 128 {
                sx += x as f32;
                sy += y as f32;
                n += 1.0;
            }
        }
        (n > 0.0).then(|| (sx / n, sy / n))
    }

    /// Stamps a signature into the top-left area and checks it shows up there,
    /// on normal and rotated pages.
    #[test]
    fn stamps_land_where_the_box_is_on_every_rotation() {
        if !engine_available() {
            eprintln!("PDFium not found; skipping");
            return;
        }
        for rotation in [
            PdfPageRenderRotation::None,
            PdfPageRenderRotation::Degrees90,
            PdfPageRenderRotation::Degrees180,
            PdfPageRenderRotation::Degrees270,
        ] {
            let template = blank_pdf(rotation);
            let (w, h) = page_sizes(&template).unwrap()[0];
            let mut slot = ScriptSlot::new(SlotKind::Signature, 1, 40.0, 40.0, 200.0, 50.0, Person::Driver(0));
            slot.id = "sig".into();
            let mut text_slot =
                ScriptSlot::new(SlotKind::Reference, 1, w as f64 - 240.0, h as f64 - 80.0, 200.0, 30.0, Person::Office);
            text_slot.id = "ref".into();
            let values = BTreeMap::from([
                ("sig".to_string(), "Ann Driver".to_string()),
                ("ref".to_string(), "MSCU1234567".to_string()),
            ]);
            let slots = vec![slot, text_slot];
            let out =
                stamp_pdf(&template, &StampInput { slots: &slots, values: &values, fonts: &BTreeMap::new() }).unwrap();
            let image = render_page(&out, 0, w as u32).unwrap();
            let px = image.width() as f32 / w;

            let mut top_left = image.clone();
            let mut bottom_right = image.clone();
            for (x, y, pixel) in top_left.enumerate_pixels_mut() {
                if x as f32 > 260.0 * px || y as f32 > 110.0 * px {
                    *pixel = Rgba([255, 255, 255, 255]);
                }
            }
            for (x, y, pixel) in bottom_right.enumerate_pixels_mut() {
                if (x as f32) < (w - 260.0) * px || (y as f32) < (h - 100.0) * px {
                    *pixel = Rgba([255, 255, 255, 255]);
                }
            }
            let sig = ink_center(&top_left).unwrap_or_else(|| panic!("no signature ink for {rotation:?}"));
            assert!((sig.0 / px - 140.0).abs() < 40.0, "{rotation:?} sig x {:?}", sig);
            assert!((sig.1 / px - 65.0).abs() < 25.0, "{rotation:?} sig y {:?}", sig);
            assert!(ink_center(&bottom_right).is_some(), "no reference text for {rotation:?}");
            // The rest of the page stays blank.
            let total = image.pixels().filter(|p| p.0[0] < 128).count();
            let placed = top_left.pixels().filter(|p| p.0[0] < 128).count()
                + bottom_right.pixels().filter(|p| p.0[0] < 128).count();
            assert_eq!(total, placed, "stray ink for {rotation:?}");
        }
    }

    #[test]
    fn builds_and_merges_documents() {
        if !engine_available() {
            return;
        }
        let mut jpeg = Vec::new();
        DynamicImage::ImageRgb8(image::RgbImage::from_pixel(400, 300, image::Rgb([10, 10, 10])))
            .write_to(&mut Cursor::new(&mut jpeg), ImageFormat::Jpeg)
            .unwrap();
        let from_image = image_to_pdf(&jpeg).unwrap();
        assert_eq!(page_sizes(&from_image).unwrap()[0], (792.0, 612.0));

        let blocks = vec![
            Block::Heading("Rate confirmation".into()),
            Block::Paragraph("Pickup at Long Beach. ".repeat(80)),
            Block::Row { cells: vec!["Container".into(), "Size".into()], header: true },
            Block::Row { cells: vec!["MSCU1234567".into(), "40HC".into()], header: false },
        ];
        let doc = blocks_to_pdf(&blocks).unwrap();
        let merged = merge_pdfs(&[from_image, doc.clone()]).unwrap();
        assert_eq!(page_count(&merged).unwrap(), 1 + page_count(&doc).unwrap());
    }

    #[test]
    fn stamps_jpeg_templates() {
        let mut jpeg = Vec::new();
        DynamicImage::ImageRgb8(image::RgbImage::from_pixel(800, 600, image::Rgb([255, 255, 255])))
            .write_to(&mut Cursor::new(&mut jpeg), ImageFormat::Jpeg)
            .unwrap();
        let mut slot = ScriptSlot::new(SlotKind::Reference, 1, 100.0, 100.0, 300.0, 40.0, Person::Office);
        slot.id = "r".into();
        let values = BTreeMap::from([("r".to_string(), "LOAD-9".to_string())]);
        let out = stamp_image(&jpeg, &StampInput { slots: &[slot], values: &values, fonts: &BTreeMap::new() }).unwrap();
        let image = image::load_from_memory(&out).unwrap().to_rgba8();
        let center = ink_center(&image).unwrap();
        assert!(center.0 > 100.0 && center.0 < 400.0 && center.1 > 100.0 && center.1 < 140.0, "{center:?}");
    }

    #[test]
    fn win_ansi_punctuation_is_vector_text() {
        assert!(helvetica_safe("Ontario DC — Dock 4 “A” • 5’"));
        assert!(!helvetica_safe("東京"));
    }

    #[test]
    fn text_fits_box() {
        // Helvetica: H=722 e=556 l=222 l=222 o=556 per 1000 em -> 22.78pt at 10pt.
        assert!((text_width("Hello", 10.0) - 22.78).abs() < 0.5, "{}", text_width("Hello", 10.0));
        let size = fit_text_size("MSCU1234567 / BK 99887766", 100.0, 30.0);
        assert!(size < 16.5 && text_width("MSCU1234567 / BK 99887766", size) <= 96.5);
        assert_eq!(fit_text_size("X", 200.0, 100.0), 18.0);
        // Never below 6pt; stamp_pdf trims the text instead.
        assert_eq!(fit_text_size(&"W".repeat(200), 50.0, 30.0), 6.0);
    }
}
