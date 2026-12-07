//! The Fill sheet as a spreadsheet: a painted, virtualized grid with an active
//! cell, range selection, in-cell editing, copy/paste, fill handle, undo, column
//! resize, sorting and row menus. Behavior follows desktop spreadsheets and
//! GridCraft (<https://github.com/storytold/gridcraft>); the pure logic lives in
//! `crate::grid` and `crate::fill`.

use std::collections::HashMap;

use egui::text::{CCursor, CCursorRange};
use egui::{
    Align2, Color32, CursorIcon, Event, EventFilter, FontId, Id, Key, Modifiers, Pos2, Rect, Sense, Stroke, StrokeKind,
    Ui, Vec2,
};

use super::theme;
use crate::fill::{
    FillColumn, apply_driver_prefill, apply_paste, cell_value, create_row, delete_rows, duplicate_rows,
    fill_down_range, fill_range, header_index_map, insert_rows, parse_spreadsheet_text, set_cells, sort_rows,
};
use crate::grid::{self, Cell, Range};
use crate::model::{FillRow, SlotKind, StoredDriver};

const ROW_H: f32 = 30.0;
const HEADER_H: f32 = 32.0;
const ROWNUM_W: f32 = 46.0;
const STATUS_W: f32 = 190.0;
const MIN_W: f32 = 56.0;
const HANDLE: f32 = 7.0;
const UNDO_LIMIT: usize = 100;

struct Editor {
    cell: Cell,
    text: String,
    /// Started by typing: Up/Down commit and move, like a spreadsheet.
    fresh: bool,
    place_cursor: bool,
}

#[derive(Clone, Copy)]
enum Drag {
    Select,
    Rows(usize),
    Cols(usize),
    Fill(Range),
    Resize { col: usize, start_x: f32, start_w: f32 },
}

#[derive(Clone, Copy, PartialEq)]
enum Hit {
    Corner,
    ColHeader(usize),
    ColBorder(usize),
    RowHeader(usize),
    Cell(Cell),
    Handle,
    Generate(usize),
    Status(usize),
}

#[derive(Clone, Copy)]
enum Menu {
    Cells,
    Rows,
    Col(usize),
}

pub struct SheetState {
    pub cursor: Cell,
    pub anchor: Cell,
    editor: Option<Editor>,
    drag: Option<Drag>,
    fill_to: Option<Range>,
    widths: HashMap<String, f32>,
    undo: Vec<Vec<FillRow>>,
    redo: Vec<Vec<FillRow>>,
    reveal: bool,
    focused: bool,
    menu: Option<Menu>,
    page_rows: usize,
}

impl Default for SheetState {
    fn default() -> Self {
        SheetState {
            cursor: Cell::default(),
            anchor: Cell::default(),
            editor: None,
            drag: None,
            fill_to: None,
            widths: HashMap::new(),
            undo: Vec::new(),
            redo: Vec::new(),
            reveal: false,
            focused: false,
            menu: None,
            page_rows: 10,
        }
    }
}

impl SheetState {
    /// New sheet loaded: forget the selection and history, keep column widths.
    pub fn reset(&mut self) {
        let widths = std::mem::take(&mut self.widths);
        *self = SheetState { widths, ..SheetState::default() };
    }

    pub fn selection(&self) -> Range {
        Range::new(self.anchor, self.cursor)
    }

    pub fn select(&mut self, cell: Cell) {
        self.cursor = cell;
        self.anchor = cell;
        self.reveal = true;
    }

    /// Call before changing rows from outside the grid, so Ctrl+Z can undo it.
    pub fn snapshot(&mut self, rows: &[FillRow]) {
        self.undo.push(rows.to_vec());
        if self.undo.len() > UNDO_LIMIT {
            self.undo.remove(0);
        }
        self.redo.clear();
    }

    pub fn is_editing(&self) -> bool {
        self.editor.is_some()
    }
}

/// What a row's status cell shows.
pub struct Status {
    pub text: String,
    pub color: Color32,
    pub ready: bool,
}

pub struct SheetOutput {
    pub changed: bool,
    pub generate: Option<Vec<usize>>,
}

/// Values the sheet needs besides the rows themselves.
pub struct SheetEnv<'a> {
    pub columns: &'a [FillColumn],
    pub drivers: &'a [StoredDriver],
    pub busy: bool,
    pub status: &'a dyn Fn(&FillRow) -> Status,
}

fn default_width(kind: &SlotKind) -> f32 {
    match kind {
        SlotKind::Date | SlotKind::DriverNumber | SlotKind::Initials => 104.0,
        SlotKind::Phone | SlotKind::TruckNumber | SlotKind::TruckPlate => 132.0,
        _ => 160.0,
    }
}

struct Layout {
    /// Left edge of each column in content coordinates (after the row numbers).
    xs: Vec<f32>,
    ws: Vec<f32>,
    total: Vec2,
}

impl Layout {
    fn new(state: &SheetState, columns: &[FillColumn], rows: usize) -> Layout {
        let mut xs = Vec::with_capacity(columns.len() + 1);
        let mut ws = Vec::with_capacity(columns.len() + 1);
        let mut x = ROWNUM_W;
        for column in columns {
            let w = state.widths.get(&column.key).copied().unwrap_or_else(|| default_width(&column.kind));
            xs.push(x);
            ws.push(w);
            x += w;
        }
        // Status column (read-only).
        xs.push(x);
        ws.push(STATUS_W);
        x += STATUS_W;
        Layout { xs, ws, total: Vec2::new(x, HEADER_H + rows as f32 * ROW_H + 8.0) }
    }

    fn col_at(&self, x: f32) -> usize {
        self.xs.iter().rposition(|left| x >= *left).unwrap_or(0)
    }
}

pub fn show(ui: &mut Ui, state: &mut SheetState, rows: &mut Vec<FillRow>, env: &SheetEnv) -> SheetOutput {
    let columns = env.columns;
    let mut out = SheetOutput { changed: false, generate: None };
    if columns.is_empty() {
        return out;
    }
    if rows.is_empty() {
        rows.push(create_row(columns));
    }
    let n_rows = rows.len();
    let n_cols = columns.len();
    let clamp = |c: Cell| Cell::new(c.row.min(n_rows - 1), c.col.min(n_cols - 1));
    state.cursor = clamp(state.cursor);
    state.anchor = clamp(state.anchor);
    if state.editor.as_ref().is_some_and(|e| e.cell.row >= n_rows || e.cell.col >= n_cols) {
        state.editor = None;
    }

    let grid_id = ui.scope_id().with("fill-grid");
    let editor_id = grid_id.with("editor");

    // Focus bookkeeping: the grid "has focus" until something else takes it.
    let focus_now = ui.memory(|m| m.focused());
    if state.focused && focus_now.is_some_and(|f| f != grid_id && f != editor_id) {
        state.focused = false;
        commit(state, rows, env, &mut out);
    }

    if state.focused {
        keyboard(ui, state, rows, env, &mut out);
    } else {
        // Ctrl+V of several cells with nothing focused still lands in the grid.
        let paste = ui.input(|i| {
            i.events.iter().find_map(|e| match e {
                Event::Paste(text) if text.contains('\t') || text.trim_end().contains('\n') => Some(text.clone()),
                _ => None,
            })
        });
        if let Some(text) = paste
            && focus_now.is_none()
        {
            let start = rows.iter().position(|r| r.values.values().all(|v| v.trim().is_empty())).unwrap_or(rows.len());
            state.select(Cell::new(start, 0));
            paste_text(state, rows, env, &text, &mut out);
        }
    }

    let layout = Layout::new(state, columns, rows.len());
    let p = theme::palette(ui);
    let footer_h = 30.0;
    let height = (ui.available_height() - footer_h).max(160.0);

    let frame = egui::Frame::new()
        .fill(p.surface)
        .stroke(Stroke::new(1.0, if state.focused { theme::BRAND.gamma_multiply(0.55) } else { p.border }))
        .corner_radius(8)
        .inner_margin(egui::Margin::same(1));
    frame.show(ui, |ui| {
        ui.set_height(height);
        ui.set_width(ui.available_width());
        egui::ScrollArea::both()
            .id_salt("fill-grid-scroll")
            .auto_shrink([false, false])
            .scroll_source(egui::scroll_area::ScrollSource {
                drag: egui::scroll_area::DragScroll::Never,
                ..Default::default()
            })
            .show_viewport(ui, |ui, viewport| {
                grid_body(ui, state, rows, env, &layout, viewport, grid_id, editor_id, &mut out);
            });
    });
    let hint = if state.is_editing() {
        "Enter saves and moves down · Tab saves and moves right · Esc cancels"
    } else {
        "Type to edit · F2 or double-click edits · drag the corner square to fill (Ctrl counts up) · right-click for more"
    };
    ui.add_space(4.0);
    ui.label(egui::RichText::new(hint).small().color(p.muted));
    out
}

#[allow(clippy::too_many_arguments)]
fn grid_body(
    ui: &mut Ui,
    state: &mut SheetState,
    rows: &mut Vec<FillRow>,
    env: &SheetEnv,
    layout: &Layout,
    viewport: Rect,
    grid_id: Id,
    editor_id: Id,
    out: &mut SheetOutput,
) {
    let columns = env.columns;
    let p = theme::palette(ui);
    let origin = ui.max_rect().min;
    let _ = ui.allocate_rect(Rect::from_min_size(origin, layout.total), Sense::hover());
    let vis = viewport.translate(origin.to_vec2());
    let body_clip = Rect::from_min_max(Pos2::new(vis.left() + ROWNUM_W, vis.top() + HEADER_H), vis.max);
    state.page_rows = ((vis.height() - HEADER_H) / ROW_H).floor().max(1.0) as usize;

    let n_rows = rows.len();
    let n_cols = columns.len();
    let cell_rect = |c: Cell| {
        Rect::from_min_size(
            Pos2::new(origin.x + layout.xs[c.col], origin.y + HEADER_H + c.row as f32 * ROW_H),
            Vec2::new(layout.ws[c.col], ROW_H),
        )
    };
    let range_rect = |r: Range| cell_rect(r.start).union(cell_rect(r.end));
    let row_at = |y: f32| (((y - origin.y - HEADER_H) / ROW_H).floor().max(0.0) as usize).min(n_rows - 1);
    let col_at = |x: f32| layout.col_at(x - origin.x).min(n_cols - 1);
    let cell_at = |pos: Pos2| Cell::new(row_at(pos.y), col_at(pos.x));

    let selection = state.selection();
    let handle_rect = Rect::from_center_size(range_rect(selection).right_bottom(), Vec2::splat(HANDLE + 4.0));

    let editing = state.editor.is_some();
    let hit_test = |pos: Pos2| -> Option<Hit> {
        if !vis.contains(pos) {
            return None;
        }
        let x = pos.x - origin.x;
        if pos.y < vis.top() + HEADER_H {
            if pos.x < vis.left() + ROWNUM_W {
                return Some(Hit::Corner);
            }
            for c in 0..n_cols {
                if (x - (layout.xs[c] + layout.ws[c])).abs() <= 4.0 {
                    return Some(Hit::ColBorder(c));
                }
            }
            let c = layout.col_at(x);
            return (c < n_cols).then_some(Hit::ColHeader(c));
        }
        if pos.y > origin.y + HEADER_H + n_rows as f32 * ROW_H {
            return None;
        }
        let row = row_at(pos.y);
        if pos.x < vis.left() + ROWNUM_W {
            return Some(Hit::RowHeader(row));
        }
        if handle_rect.contains(pos) && !editing {
            return Some(Hit::Handle);
        }
        let c = layout.col_at(x);
        if c >= n_cols {
            let status = Rect::from_min_size(
                Pos2::new(origin.x + layout.xs[c], origin.y + HEADER_H + row as f32 * ROW_H),
                Vec2::new(STATUS_W, ROW_H),
            );
            let button = Rect::from_center_size(status.right_center() - Vec2::new(18.0, 0.0), Vec2::splat(22.0));
            return Some(if button.contains(pos) { Hit::Generate(row) } else { Hit::Status(row) });
        }
        Some(Hit::Cell(Cell::new(row, c)))
    };

    // ---- Pointer ----
    let response = ui.interact(vis, grid_id, Sense::click_and_drag());
    let (pointer, pressed, released, down, double, modifiers) = ui.input(|i| {
        (
            i.pointer.interact_pos().or(i.pointer.hover_pos()),
            i.pointer.primary_pressed(),
            i.pointer.primary_released(),
            i.pointer.primary_down(),
            i.pointer.button_double_clicked(egui::PointerButton::Primary),
            i.modifiers,
        )
    });
    let hovered = response.hovered() || response.is_pointer_button_down_on();
    let hover_hit = if hovered { pointer.and_then(hit_test) } else { None };

    match hover_hit {
        Some(Hit::ColBorder(_)) => ui.ctx().set_cursor_icon(CursorIcon::ResizeHorizontal),
        Some(Hit::Handle) => ui.ctx().set_cursor_icon(CursorIcon::Crosshair),
        Some(Hit::Generate(_)) => ui.ctx().set_cursor_icon(CursorIcon::PointingHand),
        Some(Hit::Cell(_)) => ui.ctx().set_cursor_icon(CursorIcon::Cell),
        _ => {}
    }
    if matches!(state.drag, Some(Drag::Resize { .. })) {
        ui.ctx().set_cursor_icon(CursorIcon::ResizeHorizontal);
    }

    // A press on the editor itself belongs to the text field.
    let on_editor = state.editor.as_ref().is_some_and(|e| pointer.is_some_and(|pos| cell_rect(e.cell).contains(pos)));

    if pressed
        && hovered
        && !on_editor
        && let Some(hit) = hover_hit
    {
        state.focused = true;
        commit(state, rows, env, out);
        let last_col = n_cols - 1;
        match hit {
            Hit::Cell(cell) => {
                if modifiers.shift {
                    state.cursor = cell;
                } else {
                    state.select(cell);
                }
                state.drag = Some(Drag::Select);
            }
            Hit::RowHeader(row) => {
                let from = if modifiers.shift { state.anchor.row } else { row };
                state.anchor = Cell::new(from, 0);
                state.cursor = Cell::new(row, last_col);
                state.drag = Some(Drag::Rows(from));
            }
            Hit::ColHeader(col) => {
                let from = if modifiers.shift { state.anchor.col } else { col };
                state.anchor = Cell::new(0, from);
                state.cursor = Cell::new(n_rows - 1, col);
                state.drag = Some(Drag::Cols(from));
            }
            Hit::Corner => {
                state.anchor = Cell::new(0, 0);
                state.cursor = Cell::new(n_rows - 1, last_col);
            }
            Hit::ColBorder(col) => {
                if let Some(pos) = pointer {
                    state.drag = Some(Drag::Resize { col, start_x: pos.x, start_w: layout.ws[col] });
                }
            }
            Hit::Handle => {
                state.drag = Some(Drag::Fill(selection));
                state.fill_to = Some(selection);
            }
            Hit::Generate(row) => {
                if !env.busy && (env.status)(&rows[row]).ready {
                    out.generate = Some(vec![row]);
                }
                state.select(Cell::new(row, state.cursor.col));
            }
            Hit::Status(row) => state.select(Cell::new(row, state.cursor.col)),
        }
    }

    if double && hovered {
        match hover_hit {
            Some(Hit::Cell(cell)) if state.editor.is_none() => {
                state.select(cell);
                start_edit(state, rows, columns, None);
            }
            Some(Hit::ColBorder(col)) => {
                autofit(ui, state, rows, &columns[col]);
                state.drag = None;
            }
            _ => {}
        }
    }

    if let (Some(drag), Some(pos)) = (state.drag, pointer)
        && down
    {
        match drag {
            Drag::Select => state.cursor = cell_at(pos),
            Drag::Rows(from) => {
                state.anchor = Cell::new(from, 0);
                state.cursor = Cell::new(row_at(pos.y), n_cols - 1);
            }
            Drag::Cols(from) => {
                state.anchor = Cell::new(0, from);
                state.cursor = Cell::new(n_rows - 1, col_at(pos.x));
            }
            Drag::Fill(src) => state.fill_to = Some(grid::fill_target(src, cell_at(pos))),
            Drag::Resize { col, start_x, start_w } => {
                state.widths.insert(columns[col].key.clone(), (start_w + pos.x - start_x).max(MIN_W));
            }
        }
        // Scroll while dragging past the edge.
        if !matches!(drag, Drag::Resize { .. }) && !body_clip.contains(pos) {
            let target = cell_rect(cell_at(pos)).expand2(Vec2::new(ROWNUM_W, HEADER_H));
            ui.scroll_to_rect(target, None);
        }
    }
    if state.drag.is_some() && (released || !down) {
        if let Some(Drag::Fill(src)) = state.drag
            && let Some(target) = state.fill_to.take()
            && target != src
        {
            state.snapshot(rows);
            let values = grid::fill_values(src, target, |c| cell_value(columns, rows, c), modifiers.command);
            set_cells(columns, rows, &values, env.drivers);
            state.anchor = target.start;
            state.cursor = target.end;
            out.changed = true;
        }
        state.fill_to = None;
        state.drag = None;
    }

    if response.secondary_clicked()
        && let Some(hit) = pointer.and_then(hit_test)
    {
        state.focused = true;
        commit(state, rows, env, out);
        let sel = state.selection();
        state.menu = match hit {
            Hit::Cell(cell) => {
                if !sel.contains(cell) {
                    state.select(cell);
                }
                Some(Menu::Cells)
            }
            Hit::RowHeader(row) | Hit::Status(row) | Hit::Generate(row) => {
                if !sel.rows().contains(&row) {
                    state.anchor = Cell::new(row, 0);
                    state.cursor = Cell::new(row, n_cols - 1);
                }
                Some(Menu::Rows)
            }
            Hit::ColHeader(col) | Hit::ColBorder(col) => Some(Menu::Col(col)),
            _ => None,
        };
    }
    response.context_menu(|ui| context_menu(ui, state, rows, env, out));

    if state.focused && state.editor.is_none() {
        ui.memory_mut(|m| {
            m.request_focus(grid_id);
            m.set_focus_lock_filter(
                grid_id,
                EventFilter { tab: true, horizontal_arrows: true, vertical_arrows: true, escape: true },
            );
        });
    }
    if state.reveal {
        state.reveal = false;
        // Grow by the frozen header/row numbers so the cell isn't hidden under them.
        let r = cell_rect(state.cursor);
        let r = Rect::from_min_max(r.min - Vec2::new(ROWNUM_W, HEADER_H), r.max);
        ui.scroll_to_rect(r, None);
    }

    // ---- Paint ----
    let painter = ui.painter().with_clip_rect(vis);
    let body = painter.with_clip_rect(body_clip);
    let selection = state.selection();
    let first = (viewport.min.y / ROW_H).floor().max(0.0) as usize;
    let last = (((viewport.max.y - HEADER_H) / ROW_H).ceil() as usize + 1).min(n_rows);
    let font = FontId::proportional(13.0);
    let grid_line = Stroke::new(1.0, p.border.gamma_multiply(0.7));
    let sel_fill = theme::BRAND.gamma_multiply(0.12);
    let multi = !selection.is_single();

    for (row, row_data) in rows.iter().enumerate().take(last).skip(first) {
        let y = origin.y + HEADER_H + row as f32 * ROW_H;
        let row_rect = Rect::from_min_size(Pos2::new(origin.x, y), Vec2::new(layout.total.x, ROW_H));
        if row % 2 == 1 {
            body.rect_filled(row_rect, 0, p.surface_alt.gamma_multiply(0.5));
        }
        let prefilled = apply_driver_prefill(columns, &row_data.values, env.drivers);
        for (col, column) in columns.iter().enumerate() {
            let cell = Cell::new(row, col);
            let rect = cell_rect(cell);
            if rect.right() < vis.left() || rect.left() > vis.right() {
                continue;
            }
            if multi && selection.contains(cell) {
                body.rect_filled(rect, 0, sel_fill);
            }
            let value = row_data.values.get(&column.key).map(String::as_str).unwrap_or("");
            let clip = body.with_clip_rect(rect.shrink(2.0).intersect(body_clip));
            let looked_up = if value.is_empty() { prefilled.get(&column.key).map(String::as_str) } else { None };
            if let Some(ghost) = looked_up.filter(|v| !v.trim().is_empty()) {
                // Filled from the driver list when the copy is generated.
                clip.text(rect.left_center() + Vec2::new(8.0, 0.0), Align2::LEFT_CENTER, ghost, font.clone(), p.muted);
            } else if value.is_empty() {
                if cell == state.cursor && column.kind == SlotKind::DriverNumber {
                    clip.text(
                        rect.left_center() + Vec2::new(8.0, 0.0),
                        Align2::LEFT_CENTER,
                        "Driver #",
                        font.clone(),
                        p.muted,
                    );
                }
            } else {
                clip.text(rect.left_center() + Vec2::new(8.0, 0.0), Align2::LEFT_CENTER, value, font.clone(), p.text);
            }
            body.vline(rect.right(), rect.y_range(), grid_line);
        }
        // Status column.
        let status_rect = Rect::from_min_size(Pos2::new(origin.x + layout.xs[n_cols], y), Vec2::new(STATUS_W, ROW_H));
        let status = (env.status)(row_data);
        let clip = body.with_clip_rect(status_rect.shrink(2.0).intersect(body_clip));
        clip.text(
            status_rect.left_center() + Vec2::new(8.0, 0.0),
            Align2::LEFT_CENTER,
            &status.text,
            FontId::proportional(12.0),
            status.color,
        );
        if status.ready {
            let button = Rect::from_center_size(status_rect.right_center() - Vec2::new(18.0, 0.0), Vec2::splat(22.0));
            let hot = hover_hit == Some(Hit::Generate(row));
            let fill = if env.busy {
                p.surface_alt
            } else if hot {
                theme::BRAND
            } else {
                theme::BRAND.gamma_multiply(0.15)
            };
            body.rect_filled(button, 5, fill);
            body.text(
                button.center(),
                Align2::CENTER_CENTER,
                "⬇",
                FontId::proportional(12.0),
                if hot && !env.busy { Color32::WHITE } else { theme::BRAND },
            );
        }
        body.hline(row_rect.x_range(), row_rect.bottom(), grid_line);
    }
    if hover_hit.is_some_and(|h| matches!(h, Hit::Generate(_))) {
        response.clone().on_hover_text(if env.busy { "Wait for the current batch" } else { "Generate this row" });
    }

    // Selection outline, active cell, fill handle.
    let sel_rect = range_rect(selection);
    body.rect_stroke(sel_rect, 0, Stroke::new(1.5, theme::BRAND), StrokeKind::Inside);
    if multi {
        body.rect_stroke(cell_rect(state.cursor).shrink(1.0), 0, Stroke::new(1.0, theme::BRAND), StrokeKind::Inside);
    } else {
        body.rect_stroke(sel_rect, 0, Stroke::new(2.0, theme::BRAND), StrokeKind::Inside);
    }
    if let Some(target) = state.fill_to
        && target != selection
    {
        let r = range_rect(target);
        body.extend(egui::Shape::dashed_line(
            &[r.left_top(), r.right_top(), r.right_bottom(), r.left_bottom(), r.left_top()],
            Stroke::new(1.5, theme::BRAND),
            5.0,
            3.0,
        ));
    }
    if state.editor.is_none() {
        let h = Rect::from_center_size(sel_rect.right_bottom() - Vec2::splat(1.0), Vec2::splat(HANDLE));
        body.rect_filled(h.expand(1.5), 1, p.surface);
        body.rect_filled(h, 1, theme::BRAND);
    }

    // Frozen row numbers.
    let num_rect =
        Rect::from_min_max(Pos2::new(vis.left(), vis.top() + HEADER_H), Pos2::new(vis.left() + ROWNUM_W, vis.bottom()));
    let nums = painter.with_clip_rect(num_rect);
    nums.rect_filled(num_rect, 0, p.surface_alt);
    for row in first..last {
        let y = origin.y + HEADER_H + row as f32 * ROW_H;
        let r = Rect::from_min_size(Pos2::new(vis.left(), y), Vec2::new(ROWNUM_W, ROW_H));
        let active = selection.rows().contains(&row);
        if active {
            nums.rect_filled(r, 0, theme::BRAND.gamma_multiply(0.18));
        }
        nums.text(
            r.center(),
            Align2::CENTER_CENTER,
            (row + 1).to_string(),
            FontId::proportional(12.0),
            if active { theme::BRAND } else { p.muted },
        );
        nums.hline(r.x_range(), r.bottom(), grid_line);
    }
    nums.vline(num_rect.right(), num_rect.y_range(), Stroke::new(1.0, p.border));

    // Frozen header.
    let head_rect = Rect::from_min_size(vis.min, Vec2::new(vis.width(), HEADER_H));
    let head = painter.with_clip_rect(head_rect);
    head.rect_filled(head_rect, 0, p.surface_alt);
    for (col, column) in columns.iter().enumerate().chain(std::iter::once((n_cols, &columns[0]))) {
        let x = origin.x + layout.xs[col];
        let r = Rect::from_min_size(Pos2::new(x, vis.top()), Vec2::new(layout.ws[col], HEADER_H));
        if r.right() < vis.left() + ROWNUM_W || r.left() > vis.right() {
            continue;
        }
        let clip = head.with_clip_rect(
            r.intersect(Rect::from_min_max(Pos2::new(vis.left() + ROWNUM_W, vis.top()), head_rect.max)),
        );
        if col == n_cols {
            clip.text(
                r.left_center() + Vec2::new(8.0, 0.0),
                Align2::LEFT_CENTER,
                "Status",
                FontId::proportional(12.0),
                p.muted,
            );
            continue;
        }
        let active = selection.cols().contains(&col);
        if active {
            clip.rect_filled(r, 0, theme::BRAND.gamma_multiply(0.18));
        }
        clip.circle_filled(r.left_center() + Vec2::new(10.0, 0.0), 3.5, theme::kind_color(&column.kind));
        clip.text(
            r.left_center() + Vec2::new(19.0, 0.0),
            Align2::LEFT_CENTER,
            &column.title,
            FontId::proportional(12.5),
            if active { theme::BRAND } else { p.text },
        );
        let border = if hover_hit == Some(Hit::ColBorder(col)) { Stroke::new(2.0, theme::BRAND) } else { grid_line };
        clip.vline(r.right(), r.y_range(), border);
    }
    head.hline(head_rect.x_range(), head_rect.bottom(), Stroke::new(1.0, p.border));
    // Corner.
    let corner = Rect::from_min_size(vis.min, Vec2::new(ROWNUM_W, HEADER_H));
    painter.rect_filled(corner, 0, p.surface_alt);
    painter.vline(corner.right(), corner.y_range(), Stroke::new(1.0, p.border));
    painter.hline(corner.x_range(), corner.bottom(), Stroke::new(1.0, p.border));
    if let Some(Hit::ColHeader(col)) = hover_hit {
        response.clone().on_hover_text(format!(
            "{}\nClick to select the column · drag the edge to resize · right-click to sort",
            crate::fields::kind_hint(&columns[col].kind)
        ));
    }

    // ---- In-cell editor ----
    if let Some(editor) = &mut state.editor {
        let rect = cell_rect(editor.cell);
        ui.painter().with_clip_rect(body_clip).rect_filled(rect, 0, p.surface);
        let edit = egui::TextEdit::singleline(&mut editor.text)
            .id(editor_id)
            .frame(egui::Frame::NONE.inner_margin(egui::Margin { left: 8, right: 8, top: 7, bottom: 1 }))
            .font(font)
            .desired_width(rect.width() - 16.0)
            .event_filter(EventFilter { tab: true, horizontal_arrows: true, vertical_arrows: true, escape: true });
        let output = ui.scope_builder(
            egui::UiBuilder::new().max_rect(rect).layout(egui::Layout::left_to_right(egui::Align::Center)),
            |ui| {
                ui.set_clip_rect(body_clip);
                edit.show(ui)
            },
        );
        let output = output.inner;
        ui.painter().with_clip_rect(body_clip).rect_stroke(rect, 0, Stroke::new(2.0, theme::BRAND), StrokeKind::Inside);
        if !output.response.has_focus() {
            ui.memory_mut(|m| m.request_focus(editor_id));
        }
        if editor.place_cursor {
            editor.place_cursor = false;
            let mut text_state = output.state;
            let end = CCursor::new(editor.text.chars().count());
            text_state.cursor.set_char_range(Some(CCursorRange::one(end)));
            text_state.store(ui.ctx(), editor_id);
        }
    }
}

fn start_edit(state: &mut SheetState, rows: &[FillRow], columns: &[FillColumn], typed: Option<String>) {
    let cell = state.cursor;
    state.anchor = cell;
    let fresh = typed.is_some();
    let text = typed.unwrap_or_else(|| cell_value(columns, rows, cell));
    state.editor = Some(Editor { cell, text, fresh, place_cursor: true });
    state.reveal = true;
}

/// Saves the open editor (if any) into the rows.
fn commit(state: &mut SheetState, rows: &mut Vec<FillRow>, env: &SheetEnv, out: &mut SheetOutput) {
    let Some(editor) = state.editor.take() else { return };
    if cell_value(env.columns, rows, editor.cell) == editor.text {
        return;
    }
    state.snapshot(rows);
    set_cells(env.columns, rows, &[(editor.cell, editor.text)], env.drivers);
    out.changed = true;
}

fn move_cursor(state: &mut SheetState, to: Cell, extend: bool) {
    state.cursor = to;
    if !extend {
        state.anchor = to;
    }
    state.reveal = true;
}

fn key_pressed(event: &Event) -> Option<(Key, Modifiers)> {
    match event {
        Event::Key { key, pressed: true, modifiers, .. } => Some((*key, *modifiers)),
        _ => None,
    }
}

fn keyboard(ui: &mut Ui, state: &mut SheetState, rows: &mut Vec<FillRow>, env: &SheetEnv, out: &mut SheetOutput) {
    let columns = env.columns;
    let n_cols = columns.len();

    if state.editor.is_some() {
        // Keys that leave the editor are taken before the text field sees them.
        let mut action = None;
        ui.input_mut(|i| {
            let fresh = state.editor.as_ref().is_some_and(|e| e.fresh);
            i.events.retain(|event| {
                let Some((key, mods)) = key_pressed(event) else { return true };
                let take = match key {
                    Key::Enter | Key::Tab | Key::Escape => true,
                    Key::ArrowUp | Key::ArrowDown => fresh,
                    _ => false,
                };
                if take && action.is_none() {
                    action = Some((key, mods));
                }
                !take
            });
        });
        let paste = ui.input(|i| {
            i.events.iter().find_map(|e| match e {
                Event::Paste(text) if text.contains('\t') || text.trim_end().contains('\n') => Some(text.clone()),
                _ => None,
            })
        });
        if let Some(text) = paste {
            ui.input_mut(|i| i.events.retain(|e| !matches!(e, Event::Paste(_))));
            state.editor = None;
            paste_text(state, rows, env, &text, out);
            return;
        }
        let Some((key, mods)) = action else { return };
        if key == Key::Escape {
            state.editor = None;
            return;
        }
        commit(state, rows, env, out);
        let (dr, dc) = match key {
            Key::Enter if mods.shift => (-1, 0),
            Key::Enter => (1, 0),
            Key::Tab if mods.shift => (0, -1),
            Key::Tab => (0, 1),
            Key::ArrowUp => (-1, 0),
            _ => (1, 0),
        };
        advance(state, rows, columns, dr, dc, key == Key::Enter || key == Key::Tab, out);
        return;
    }

    let events = ui.input(|i| i.events.clone());
    for event in &events {
        match event {
            Event::Copy | Event::Cut => {
                let sel = state.selection();
                ui.ctx().copy_text(grid::to_tsv(sel, |c| cell_value(columns, rows, c)));
                if matches!(event, Event::Cut) {
                    state.snapshot(rows);
                    fill_range(columns, rows, sel, "", env.drivers);
                    out.changed = true;
                }
            }
            Event::Paste(text) => paste_text(state, rows, env, text, out),
            Event::Text(text) if !text.chars().all(char::is_control) => {
                start_edit(state, rows, columns, Some(text.clone()));
                // Don't let the new editor also receive this keystroke.
                ui.input_mut(|i| i.events.retain(|e| !matches!(e, Event::Text(_))));
                return;
            }
            _ => {}
        }
        let Some((key, mods)) = key_pressed(event) else { continue };
        let n_rows = rows.len();
        let extend = mods.shift;
        let cmd = mods.command;
        let filled = |c: Cell| !cell_value(columns, rows, c).trim().is_empty();
        let arrow = match key {
            Key::ArrowUp => Some((-1, 0)),
            Key::ArrowDown => Some((1, 0)),
            Key::ArrowLeft => Some((0, -1)),
            Key::ArrowRight => Some((0, 1)),
            _ => None,
        };
        if let Some((dr, dc)) = arrow {
            let to = if cmd {
                grid::jump(state.cursor, dr, dc, n_rows, n_cols, filled)
            } else {
                grid::step(state.cursor, dr, dc, n_rows, n_cols)
            };
            move_cursor(state, to, extend);
            continue;
        }
        match key {
            Key::Tab => advance(state, rows, columns, 0, if mods.shift { -1 } else { 1 }, true, out),
            Key::Enter => advance(state, rows, columns, if mods.shift { -1 } else { 1 }, 0, true, out),
            Key::F2 => {
                start_edit(state, rows, columns, None);
                return;
            }
            Key::Home => {
                let to = if cmd { Cell::new(0, 0) } else { Cell::new(state.cursor.row, 0) };
                move_cursor(state, to, extend);
            }
            Key::End => {
                let to = if cmd { Cell::new(n_rows - 1, n_cols - 1) } else { Cell::new(state.cursor.row, n_cols - 1) };
                move_cursor(state, to, extend);
            }
            Key::PageDown | Key::PageUp => {
                let dr = state.page_rows as isize * if key == Key::PageDown { 1 } else { -1 };
                move_cursor(state, grid::step(state.cursor, dr, 0, n_rows, n_cols), extend);
            }
            Key::A if cmd => {
                state.anchor = Cell::new(0, 0);
                state.cursor = Cell::new(n_rows - 1, n_cols - 1);
            }
            Key::Z if cmd && mods.shift => redo(state, rows, out),
            Key::Z if cmd => undo(state, rows, out),
            Key::Y if cmd => redo(state, rows, out),
            Key::D if cmd => {
                state.snapshot(rows);
                fill_down_range(columns, rows, state.selection(), env.drivers);
                out.changed = true;
            }
            Key::Delete | Key::Backspace => {
                state.snapshot(rows);
                fill_range(columns, rows, state.selection(), "", env.drivers);
                out.changed = true;
            }
            Key::Escape => state.anchor = state.cursor,
            _ => {}
        }
    }
}

/// Enter/Tab movement. Tab wraps to the next row; Enter on the last row adds one.
fn advance(
    state: &mut SheetState,
    rows: &mut Vec<FillRow>,
    columns: &[FillColumn],
    dr: isize,
    dc: isize,
    wrap: bool,
    out: &mut SheetOutput,
) {
    let n_cols = columns.len();
    let mut to = state.cursor;
    if dc != 0 {
        let next = to.col as isize + dc;
        if next >= n_cols as isize && wrap {
            to = Cell::new(to.row + 1, 0);
        } else if next < 0 && wrap {
            to = if to.row > 0 { Cell::new(to.row - 1, n_cols - 1) } else { to };
        } else {
            to.col = next.clamp(0, n_cols as isize - 1) as usize;
        }
    }
    if dr != 0 {
        to.row = (to.row as isize + dr).max(0) as usize;
    }
    if to.row >= rows.len() {
        if !wrap {
            to.row = rows.len() - 1;
        } else {
            state.snapshot(rows);
            rows.push(create_row(columns));
            out.changed = true;
        }
    }
    move_cursor(state, to, false);
}

fn undo(state: &mut SheetState, rows: &mut Vec<FillRow>, out: &mut SheetOutput) {
    if let Some(previous) = state.undo.pop() {
        state.redo.push(std::mem::replace(rows, previous));
        out.changed = true;
    }
}

fn redo(state: &mut SheetState, rows: &mut Vec<FillRow>, out: &mut SheetOutput) {
    if let Some(next) = state.redo.pop() {
        state.undo.push(std::mem::replace(rows, next));
        out.changed = true;
    }
}

/// Paste at the selection: one value fills every selected cell; a block of
/// cells pastes from the top-left (a matching header row maps by name).
fn paste_text(state: &mut SheetState, rows: &mut Vec<FillRow>, env: &SheetEnv, text: &str, out: &mut SheetOutput) {
    let columns = env.columns;
    let grid_text = parse_spreadsheet_text(text);
    if grid_text.is_empty() {
        return;
    }
    let sel = state.selection();
    state.snapshot(rows);
    out.changed = true;
    if grid_text.len() == 1 && grid_text[0].len() == 1 {
        let value = grid_text[0][0].clone();
        fill_range(columns, rows, sel, &value, env.drivers);
        return;
    }
    let has_header = header_index_map(&grid_text[0], columns).is_some();
    *rows = apply_paste(columns, rows, text, sel.start.row, sel.start.col, env.drivers);
    let height = grid_text.len() - usize::from(has_header);
    let width = grid_text.iter().map(Vec::len).max().unwrap_or(1);
    let start = if has_header { Cell::new(sel.start.row, 0) } else { sel.start };
    state.anchor = start;
    state.cursor =
        Cell::new((start.row + height.max(1) - 1).min(rows.len() - 1), (start.col + width - 1).min(columns.len() - 1));
    state.reveal = true;
}

fn autofit(ui: &Ui, state: &mut SheetState, rows: &[FillRow], column: &FillColumn) {
    let font = FontId::proportional(13.0);
    let widest = rows
        .iter()
        .filter_map(|row| row.values.get(&column.key))
        .chain(std::iter::once(&column.title))
        .map(|text| ui.fonts_mut(|f| f.layout_no_wrap(text.clone(), font.clone(), Color32::WHITE).size().x))
        .fold(0.0, f32::max);
    state.widths.insert(column.key.clone(), (widest + 32.0).clamp(MIN_W, 480.0));
}

fn context_menu(ui: &mut Ui, state: &mut SheetState, rows: &mut Vec<FillRow>, env: &SheetEnv, out: &mut SheetOutput) {
    let columns = env.columns;
    let sel = state.selection();
    let (first, last) = (sel.start.row, sel.end.row.min(rows.len() - 1));
    let count = last - first + 1;
    let plural = |n: usize| if n == 1 { String::from("row") } else { format!("{n} rows") };
    let ready: Vec<usize> = (first..=last).filter(|r| (env.status)(&rows[*r]).ready).collect();

    ui.set_min_width(190.0);
    let generate = |ui: &mut Ui, out: &mut SheetOutput| {
        let label =
            if ready.len() == 1 { "Generate this row".to_string() } else { format!("Generate {} rows", ready.len()) };
        if ui.add_enabled(!env.busy && !ready.is_empty(), egui::Button::new(label)).clicked() {
            out.generate = Some(ready.clone());
            ui.close();
        }
    };

    match state.menu.unwrap_or(Menu::Cells) {
        Menu::Col(col) => {
            let column = &columns[col];
            ui.label(egui::RichText::new(&column.title).strong());
            ui.separator();
            if ui.button("Sort A → Z").clicked() {
                state.snapshot(rows);
                sort_rows(rows, &column.key, false);
                out.changed = true;
                ui.close();
            }
            if ui.button("Sort Z → A").clicked() {
                state.snapshot(rows);
                sort_rows(rows, &column.key, true);
                out.changed = true;
                ui.close();
            }
            ui.separator();
            if ui.button("Fit width to contents").clicked() {
                autofit(ui, state, rows, column);
                ui.close();
            }
            if ui.button("Clear column").clicked() {
                state.snapshot(rows);
                let range = Range::new(Cell::new(0, col), Cell::new(rows.len() - 1, col));
                fill_range(columns, rows, range, "", env.drivers);
                out.changed = true;
                ui.close();
            }
        }
        menu @ (Menu::Cells | Menu::Rows) => {
            if matches!(menu, Menu::Cells) {
                if ui.button("Copy").clicked() {
                    ui.ctx().copy_text(grid::to_tsv(sel, |c| cell_value(columns, rows, c)));
                    ui.close();
                }
                if ui.button("Paste").clicked() {
                    if let Ok(text) = arboard::Clipboard::new().and_then(|mut c| c.get_text()) {
                        paste_text(state, rows, env, &text, out);
                    }
                    ui.close();
                }
                if ui.add_enabled(sel.height() > 1, egui::Button::new("Fill down   Ctrl+D")).clicked() {
                    state.snapshot(rows);
                    fill_down_range(columns, rows, sel, env.drivers);
                    out.changed = true;
                    ui.close();
                }
                if ui.button("Clear   Delete").clicked() {
                    state.snapshot(rows);
                    fill_range(columns, rows, sel, "", env.drivers);
                    out.changed = true;
                    ui.close();
                }
                ui.separator();
            }
            generate(ui, out);
            ui.separator();
            if ui.button(format!("Insert {} above", plural(count))).clicked() {
                state.snapshot(rows);
                insert_rows(columns, rows, first, count);
                out.changed = true;
                ui.close();
            }
            if ui.button(format!("Insert {} below", plural(count))).clicked() {
                state.snapshot(rows);
                insert_rows(columns, rows, last + 1, count);
                state.select(Cell::new(last + 1, state.cursor.col));
                out.changed = true;
                ui.close();
            }
            if ui.button(format!("Duplicate {}", plural(count))).clicked() {
                state.snapshot(rows);
                duplicate_rows(rows, first, last);
                out.changed = true;
                ui.close();
            }
            if ui.button(egui::RichText::new(format!("Delete {}", plural(count))).color(theme::DANGER)).clicked() {
                state.snapshot(rows);
                delete_rows(columns, rows, first, last);
                state.select(Cell::new(first.min(rows.len() - 1), state.cursor.col));
                out.changed = true;
                ui.close();
            }
        }
    }
}
