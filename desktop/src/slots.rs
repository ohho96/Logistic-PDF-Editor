//! Editing operations on script boxes ("slots"), independent of the UI:
//! clipboard format, paste placement, moving, nudging and aligning a group.

use serde::{Deserialize, Serialize};

use crate::model::{ScriptSlot, new_id};

const CLIPBOARD_KIND: &str = "logistic-pdf-editor/slots";
/// How far each repeated paste in place moves, in points.
pub const PASTE_STEP: f64 = 12.0;

#[derive(Serialize, Deserialize)]
struct Clipboard {
    kind: String,
    version: u32,
    slots: Vec<ScriptSlot>,
}

/// Text put on the system clipboard for copied boxes (JSON, so it also
/// survives a paste into another script or another app window).
pub fn to_clipboard(slots: &[ScriptSlot]) -> String {
    let clip = Clipboard { kind: CLIPBOARD_KIND.into(), version: 1, slots: slots.to_vec() };
    serde_json::to_string(&clip).unwrap_or_default()
}

/// Boxes from clipboard text, or `None` if it isn't copied boxes.
pub fn from_clipboard(text: &str) -> Option<Vec<ScriptSlot>> {
    let clip: Clipboard = serde_json::from_str(text.trim()).ok()?;
    (clip.kind == CLIPBOARD_KIND && !clip.slots.is_empty()).then_some(clip.slots)
}

/// Smallest rectangle (x, y, right, bottom) holding every box.
pub fn bounds(slots: &[ScriptSlot]) -> Option<(f64, f64, f64, f64)> {
    slots.iter().fold(None, |acc, s| {
        let (r, b) = (s.x + s.width, s.y + s.height);
        Some(match acc {
            None => (s.x, s.y, r, b),
            Some((x, y, rr, bb)) => (x.min(s.x), y.min(s.y), rr.max(r), bb.max(b)),
        })
    })
}

pub enum Placement {
    /// Top-left of the group goes here (page points).
    At(f64, f64),
    /// Same place, shifted by this much.
    Offset(f64),
}

/// Copies of `slots` with new ids on `page`, placed and kept inside the page.
/// Boxes keep their field, person and link, so a pasted signature box gets the
/// same value as the one it was copied from.
pub fn pasted(slots: &[ScriptSlot], page: u32, placement: Placement, page_size: (f64, f64)) -> Vec<ScriptSlot> {
    let Some((left, top, right, bottom)) = bounds(slots) else { return Vec::new() };
    let (tx, ty) = match placement {
        Placement::At(x, y) => (x, y),
        Placement::Offset(d) => (left + d, top + d),
    };
    let (w, h) = (right - left, bottom - top);
    let tx = tx.clamp(0.0, (page_size.0 - w).max(0.0));
    let ty = ty.clamp(0.0, (page_size.1 - h).max(0.0));
    slots
        .iter()
        .map(|s| ScriptSlot { id: new_id(), page, x: s.x - left + tx, y: s.y - top + ty, ..s.clone() })
        .collect()
}

/// Moves the boxes with these ids by (dx, dy), keeping the whole group on the page.
pub fn move_group(slots: &mut [ScriptSlot], ids: &[String], dx: f64, dy: f64, page_size: (f64, f64)) {
    let chosen: Vec<ScriptSlot> = slots.iter().filter(|s| ids.contains(&s.id)).cloned().collect();
    let Some((left, top, right, bottom)) = bounds(&chosen) else { return };
    let dx = dx.clamp(-left, (page_size.0 - right).max(-left));
    let dy = dy.clamp(-top, (page_size.1 - bottom).max(-top));
    for slot in slots.iter_mut().filter(|s| ids.contains(&s.id)) {
        slot.x += dx;
        slot.y += dy;
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum AlignOp {
    Left,
    Top,
    Right,
    Bottom,
    SameWidth,
    SameHeight,
}

/// Lines boxes up with the first id in `ids` (the reference box).
pub fn align(slots: &mut [ScriptSlot], ids: &[String], op: AlignOp) {
    let Some(reference) = ids.first().and_then(|id| slots.iter().find(|s| &s.id == id)).cloned() else {
        return;
    };
    for slot in slots.iter_mut().filter(|s| ids.contains(&s.id) && s.id != reference.id) {
        match op {
            AlignOp::Left => slot.x = reference.x,
            AlignOp::Top => slot.y = reference.y,
            AlignOp::Right => slot.x = reference.x + reference.width - slot.width,
            AlignOp::Bottom => slot.y = reference.y + reference.height - slot.height,
            AlignOp::SameWidth => slot.width = reference.width,
            AlignOp::SameHeight => slot.height = reference.height,
        }
        slot.x = slot.x.max(0.0);
        slot.y = slot.y.max(0.0);
    }
}

/// Ids of boxes on `page` that overlap the rectangle (x0, y0)–(x1, y1).
pub fn in_area(slots: &[ScriptSlot], page: u32, a: (f64, f64), b: (f64, f64)) -> Vec<String> {
    let (x0, x1) = (a.0.min(b.0), a.0.max(b.0));
    let (y0, y1) = (a.1.min(b.1), a.1.max(b.1));
    slots
        .iter()
        .filter(|s| s.page == page && s.x < x1 && s.x + s.width > x0 && s.y < y1 && s.y + s.height > y0)
        .map(|s| s.id.clone())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Person, SlotKind};

    fn slot(id: &str, x: f64, y: f64, w: f64, h: f64) -> ScriptSlot {
        let mut s = ScriptSlot::new(SlotKind::Name, 1, x, y, w, h, Person::Driver(0));
        s.id = id.into();
        s
    }

    #[test]
    fn clipboard_round_trip_and_rejects_other_text() {
        let mut a = slot("a", 10.0, 20.0, 50.0, 12.0);
        a.label = Some("Container #".into());
        a.reference = Some("r1".into());
        let text = to_clipboard(&[a.clone()]);
        assert_eq!(from_clipboard(&text), Some(vec![a]));
        assert_eq!(from_clipboard("LOAD-9\tLOAD-10"), None);
        assert_eq!(from_clipboard(r#"{"kind":"other","version":1,"slots":[]}"#), None);
    }

    #[test]
    fn paste_keeps_layout_gets_new_ids_and_stays_on_page() {
        let group = [slot("a", 10.0, 20.0, 50.0, 10.0), slot("b", 100.0, 40.0, 20.0, 10.0)];
        let out = pasted(&group, 3, Placement::Offset(PASTE_STEP), (612.0, 792.0));
        assert_eq!((out[0].x, out[0].y, out[1].x, out[1].y), (22.0, 32.0, 112.0, 52.0));
        assert!(out.iter().all(|s| s.page == 3 && s.id != "a" && s.id != "b"));
        assert_eq!(out[0].reference, group[0].reference);

        // Dropped near the bottom-right corner: pulled back inside the page.
        let out = pasted(&group, 1, Placement::At(600.0, 790.0), (612.0, 792.0));
        assert_eq!((out[0].x, out[0].y), (612.0 - 110.0, 792.0 - 30.0));
    }

    #[test]
    fn group_moves_together_and_stops_at_edges() {
        let mut slots =
            vec![slot("a", 10.0, 20.0, 50.0, 10.0), slot("b", 100.0, 40.0, 20.0, 10.0), slot("c", 5.0, 5.0, 5.0, 5.0)];
        let ids = vec!["a".to_string(), "b".to_string()];
        move_group(&mut slots, &ids, -30.0, 5.0, (612.0, 792.0));
        assert_eq!((slots[0].x, slots[0].y, slots[1].x), (0.0, 25.0, 90.0));
        assert_eq!(slots[2].x, 5.0);
    }

    #[test]
    fn align_to_first_box_and_area_select() {
        let mut slots = vec![slot("a", 10.0, 20.0, 50.0, 10.0), slot("b", 100.0, 40.0, 20.0, 14.0)];
        let ids = vec!["a".to_string(), "b".to_string()];
        align(&mut slots, &ids, AlignOp::Left);
        align(&mut slots, &ids, AlignOp::SameWidth);
        assert_eq!((slots[1].x, slots[1].width), (10.0, 50.0));
        align(&mut slots, &ids, AlignOp::Bottom);
        assert_eq!(slots[1].y, 30.0 - 14.0);
        assert_eq!(in_area(&slots, 1, (0.0, 0.0), (12.0, 22.0)), vec!["a".to_string(), "b".to_string()]);
        assert!(in_area(&slots, 2, (0.0, 0.0), (500.0, 500.0)).is_empty());
    }
}
