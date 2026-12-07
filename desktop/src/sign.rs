//! Renders typed signatures/initials in a cursive font to a transparent PNG.

use std::sync::OnceLock;

use ab_glyph::{Font, FontVec, Glyph, PxScale, Rect, ScaleFont, VariableFont, point};
use image::{Rgba, RgbaImage};

pub static DANCING_SCRIPT: &[u8] = include_bytes!("../assets/fonts/DancingScript.ttf");
pub static GREAT_VIBES: &[u8] = include_bytes!("../assets/fonts/GreatVibes-Regular.ttf");
pub static ALLURA: &[u8] = include_bytes!("../assets/fonts/Allura-Regular.ttf");
pub static PACIFICO: &[u8] = include_bytes!("../assets/fonts/Pacifico-Regular.ttf");
pub static GELASIO: &[u8] = include_bytes!("../assets/fonts/Gelasio.ttf");
pub static TINOS: &[u8] = include_bytes!("../assets/fonts/Tinos-Regular.ttf");
pub static ARIMO: &[u8] = include_bytes!("../assets/fonts/Arimo.ttf");

fn load(bytes: &'static [u8], weight: Option<f32>) -> FontVec {
    let mut font = FontVec::try_from_vec(bytes.to_vec()).expect("bundled font is valid");
    if let Some(weight) = weight {
        font.set_variation(b"wght", weight);
    }
    font
}

/// Font for a signature font id (ids match the web app). Unknown ids fall back
/// to Dancing Script.
pub fn font_for(id: &str) -> &'static FontVec {
    static FONTS: OnceLock<Vec<(&'static str, FontVec)>> = OnceLock::new();
    let fonts = FONTS.get_or_init(|| {
        vec![
            ("dancing-script", load(DANCING_SCRIPT, Some(700.0))),
            ("great-vibes", load(GREAT_VIBES, None)),
            ("allura", load(ALLURA, None)),
            ("pacifico", load(PACIFICO, None)),
            ("georgia", load(GELASIO, Some(400.0))),
            ("times", load(TINOS, None)),
            ("arial", load(ARIMO, Some(400.0))),
        ]
    });
    fonts.iter().find(|(key, _)| *key == id).map(|(_, font)| font).unwrap_or(&fonts[0].1)
}

fn layout(font: &FontVec, text: &str, size: f32) -> Vec<Glyph> {
    let scaled = font.as_scaled(PxScale::from(size));
    let mut caret = 0.0f32;
    let mut previous = None;
    let mut glyphs = Vec::new();
    for ch in text.chars() {
        let id = scaled.glyph_id(ch);
        if let Some(prev) = previous {
            caret += scaled.kern(prev, id);
        }
        glyphs.push(id.with_scale_and_position(size, point(caret, 0.0)));
        caret += scaled.h_advance(id);
        previous = Some(id);
    }
    glyphs
}

fn ink_bounds(font: &FontVec, glyphs: &[Glyph]) -> Option<Rect> {
    let mut bounds: Option<Rect> = None;
    for glyph in glyphs {
        if let Some(outlined) = font.outline_glyph(glyph.clone()) {
            let rect = outlined.px_bounds();
            bounds = Some(match bounds {
                None => rect,
                Some(current) => Rect {
                    min: point(current.min.x.min(rect.min.x), current.min.y.min(rect.min.y)),
                    max: point(current.max.x.max(rect.max.x), current.max.y.max(rect.max.y)),
                },
            });
        }
    }
    bounds
}

/// Draws `text` centered and fitted inside a `width`×`height` transparent image.
pub fn render(text: &str, width: u32, height: u32, initials: bool, font_id: &str) -> Option<RgbaImage> {
    let text = text.trim();
    if text.is_empty() || width == 0 || height == 0 {
        return None;
    }
    let font = font_for(font_id);
    let pad_x = ((width as f32) * 0.04).round().max(1.0);
    let pad_y = ((height as f32) * 0.08).round().max(1.0);
    let max_w = (width as f32 - pad_x * 2.0).max(1.0);
    let max_h = (height as f32 - pad_y * 2.0).max(1.0);
    let chars = text.chars().count() as f32;
    let mut size = if initials {
        max_h.min(max_w / (chars * 0.55).max(1.0))
    } else {
        (max_h * 0.9).min(max_w / (chars * 0.42).max(1.0))
    }
    .max(4.0);

    for _ in 0..12 {
        let Some(bounds) = ink_bounds(font, &layout(font, text, size)) else { break };
        let (w, h) = (bounds.width(), bounds.height());
        if w <= max_w && h <= max_h {
            break;
        }
        let scale = (max_w / w.max(0.01)).min(max_h / h.max(0.01)) * 0.98;
        let next = (size * scale).max(4.0);
        if next >= size {
            size = (size * 0.9).max(4.0);
            break;
        }
        size = next;
    }

    let glyphs = layout(font, text, size);
    let bounds = ink_bounds(font, &glyphs)?;
    let offset_x = pad_x + (max_w - bounds.width()) / 2.0 - bounds.min.x;
    let offset_y = pad_y + (max_h - bounds.height()) / 2.0 - bounds.min.y;

    let mut image = RgbaImage::from_pixel(width, height, Rgba([0, 0, 0, 0]));
    for glyph in glyphs {
        let mut glyph = glyph;
        glyph.position = point(glyph.position.x + offset_x, glyph.position.y + offset_y);
        if let Some(outlined) = font.outline_glyph(glyph) {
            let rect = outlined.px_bounds();
            outlined.draw(|gx, gy, coverage| {
                let x = rect.min.x as i32 + gx as i32;
                let y = rect.min.y as i32 + gy as i32;
                if x < 0 || y < 0 || x >= width as i32 || y >= height as i32 {
                    return;
                }
                let pixel = image.get_pixel_mut(x as u32, y as u32);
                let alpha = (coverage.clamp(0.0, 1.0) * 255.0) as u8;
                pixel.0 = [0, 0, 0, pixel.0[3].max(alpha)];
            });
        }
    }
    Some(image)
}

/// Pixel size to render a box at, so it stays crisp when printed.
pub fn render_size(box_w: f64, box_h: f64) -> (u32, u32) {
    let scale = 3.0f64.max(200.0 / box_w.max(1.0)).max(64.0 / box_h.max(1.0));
    (((box_w * scale).round() as u32).max(1), ((box_h * scale).round() as u32).max(1))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renders_ink_inside_the_box() {
        for id in ["dancing-script", "great-vibes", "allura", "pacifico", "georgia", "times", "arial", "unknown"] {
            let image = render("Ann Driver", 600, 120, false, id).unwrap();
            let inked = image.pixels().filter(|p| p.0[3] > 0).count();
            assert!(inked > 500, "{id} drew {inked} pixels");
            // Nothing touches the outer edge (padding is respected).
            for x in 0..600 {
                assert_eq!(image.get_pixel(x, 0).0[3], 0, "{id}");
            }
        }
        assert!(render("   ", 10, 10, false, "arial").is_none());
    }

    #[test]
    fn long_names_shrink_to_fit() {
        let image = render("Maria Elena Garcia Lopez de la Cruz", 200, 40, false, "great-vibes").unwrap();
        assert!(image.pixels().any(|p| p.0[3] > 0));
    }
}
