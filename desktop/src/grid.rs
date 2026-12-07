//! Spreadsheet behavior for the Fill sheet, independent of the UI: selection
//! ranges, keyboard jumps, fill handle, series, copy as TSV and sorting.
//!
//! The interaction model follows desktop spreadsheets (and GridCraft,
//! <https://github.com/storytold/gridcraft>, MIT/Apache-2.0): an active cell plus
//! an anchor define the selection; the fill handle extends it along the
//! dominant drag direction.

use std::cmp::Ordering;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Cell {
    pub row: usize,
    pub col: usize,
}

impl Cell {
    pub fn new(row: usize, col: usize) -> Cell {
        Cell { row, col }
    }
}

/// Inclusive rectangle of cells.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Range {
    pub start: Cell,
    pub end: Cell,
}

impl Range {
    pub fn new(a: Cell, b: Cell) -> Range {
        Range {
            start: Cell::new(a.row.min(b.row), a.col.min(b.col)),
            end: Cell::new(a.row.max(b.row), a.col.max(b.col)),
        }
    }

    pub fn single(cell: Cell) -> Range {
        Range { start: cell, end: cell }
    }

    pub fn contains(&self, cell: Cell) -> bool {
        (self.start.row..=self.end.row).contains(&cell.row) && (self.start.col..=self.end.col).contains(&cell.col)
    }

    pub fn rows(&self) -> std::ops::RangeInclusive<usize> {
        self.start.row..=self.end.row
    }

    pub fn cols(&self) -> std::ops::RangeInclusive<usize> {
        self.start.col..=self.end.col
    }

    pub fn height(&self) -> usize {
        self.end.row - self.start.row + 1
    }

    pub fn width(&self) -> usize {
        self.end.col - self.start.col + 1
    }

    pub fn is_single(&self) -> bool {
        self.start == self.end
    }

    pub fn clamp(&self, rows: usize, cols: usize) -> Range {
        let max = Cell::new(rows.saturating_sub(1), cols.saturating_sub(1));
        let c = |cell: Cell| Cell::new(cell.row.min(max.row), cell.col.min(max.col));
        Range::new(c(self.start), c(self.end))
    }
}

/// Moves `from` by (dr, dc), staying inside `rows`×`cols`.
pub fn step(from: Cell, dr: isize, dc: isize, rows: usize, cols: usize) -> Cell {
    let row = (from.row as isize + dr).clamp(0, rows.saturating_sub(1) as isize) as usize;
    let col = (from.col as isize + dc).clamp(0, cols.saturating_sub(1) as isize) as usize;
    Cell::new(row, col)
}

/// Ctrl+arrow: jump to the edge of the current block of filled cells, or to the
/// next filled cell, or to the end of the sheet (spreadsheet convention).
pub fn jump(from: Cell, dr: isize, dc: isize, rows: usize, cols: usize, filled: impl Fn(Cell) -> bool) -> Cell {
    let next = |c: Cell| {
        let n = step(c, dr, dc, rows, cols);
        (n != c).then_some(n)
    };
    let Some(first) = next(from) else { return from };
    if filled(from) && filled(first) {
        // Run to the last filled cell of this block.
        let mut probe = first;
        loop {
            match next(probe) {
                Some(n) if filled(n) => probe = n,
                _ => return probe,
            }
        }
    }
    // Skip blanks to the next filled cell, or stop at the edge.
    let mut probe = first;
    loop {
        if filled(probe) {
            return probe;
        }
        match next(probe) {
            Some(n) => probe = n,
            None => return probe,
        }
    }
}

/// Where the fill handle reaches: extends `src` toward `pointer` along whichever
/// axis the pointer moved further.
pub fn fill_target(src: Range, pointer: Cell) -> Range {
    let below = pointer.row as isize - src.end.row as isize;
    let above = src.start.row as isize - pointer.row as isize;
    let right = pointer.col as isize - src.end.col as isize;
    let left = src.start.col as isize - pointer.col as isize;
    let vertical = below.max(above);
    let horizontal = right.max(left);
    if vertical <= 0 && horizontal <= 0 {
        return src;
    }
    if vertical >= horizontal {
        if below > 0 {
            Range { start: src.start, end: Cell::new(pointer.row, src.end.col) }
        } else {
            Range { start: Cell::new(pointer.row, src.start.col), end: src.end }
        }
    } else if right > 0 {
        Range { start: src.start, end: Cell::new(src.end.row, pointer.col) }
    } else {
        Range { start: Cell::new(src.start.row, pointer.col), end: src.end }
    }
}

/// Values to write into `target` (which contains `src`), cell by cell.
/// `series = false` repeats the source pattern; `series = true` continues it:
/// dates go up by a day, trailing numbers ("LOAD-9", "42") by one.
pub fn fill_values(src: Range, target: Range, get: impl Fn(Cell) -> String, series: bool) -> Vec<(Cell, String)> {
    let mut out = Vec::new();
    let vertical = target.width() == src.width();
    for row in target.rows() {
        for col in target.cols() {
            let cell = Cell::new(row, col);
            if src.contains(cell) {
                continue;
            }
            // Position relative to the source block, wrapping (pattern repeat).
            let (offset, source) = if vertical {
                let rel = row as isize - src.start.row as isize;
                let h = src.height() as isize;
                let wrapped = rel.rem_euclid(h) as usize;
                let steps = if rel >= 0 { (rel - (h - 1)).max(0) } else { rel };
                let base = if rel >= 0 { src.end.row } else { src.start.row };
                let from = if series { Cell::new(base, col) } else { Cell::new(src.start.row + wrapped, col) };
                (steps, from)
            } else {
                let rel = col as isize - src.start.col as isize;
                let w = src.width() as isize;
                let wrapped = rel.rem_euclid(w) as usize;
                let steps = if rel >= 0 { (rel - (w - 1)).max(0) } else { rel };
                let base = if rel >= 0 { src.end.col } else { src.start.col };
                let from = if series { Cell::new(row, base) } else { Cell::new(row, src.start.col + wrapped) };
                (steps, from)
            };
            let value = get(source);
            out.push((cell, if series { increment(&value, offset as i64) } else { value }));
        }
    }
    out
}

/// "12/06/2026" + 1 day, "LOAD-9" -> "LOAD-10", "042" -> "043". Other text is unchanged.
pub fn increment(value: &str, by: i64) -> String {
    if by == 0 {
        return value.to_string();
    }
    if let Ok(date) = chrono::NaiveDate::parse_from_str(value.trim(), "%m/%d/%Y") {
        return (date + chrono::Duration::days(by)).format("%m/%d/%Y").to_string();
    }
    let trimmed = value.trim_end();
    let digits_start = trimmed.char_indices().rev().take_while(|(_, c)| c.is_ascii_digit()).last().map(|(i, _)| i);
    let Some(start) = digits_start else { return value.to_string() };
    let digits = &trimmed[start..];
    let Ok(number) = digits.parse::<i64>() else { return value.to_string() };
    let next = (number + by).max(0);
    format!("{}{:0width$}", &trimmed[..start], next, width = digits.len())
}

/// Tab-separated text for a range, the format spreadsheets paste.
pub fn to_tsv(range: Range, get: impl Fn(Cell) -> String) -> String {
    range
        .rows()
        .map(|row| {
            range
                .cols()
                .map(|col| get(Cell::new(row, col)).replace(['\t', '\n', '\r'], " "))
                .collect::<Vec<_>>()
                .join("\t")
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// Natural ordering for sorting a column: blanks last, dates and numbers by
/// value, text case-insensitively with numbers inside compared numerically.
pub fn compare_values(a: &str, b: &str) -> Ordering {
    let (a, b) = (a.trim(), b.trim());
    match (a.is_empty(), b.is_empty()) {
        (true, true) => return Ordering::Equal,
        (true, false) => return Ordering::Greater,
        (false, true) => return Ordering::Less,
        _ => {}
    }
    let date = |s: &str| chrono::NaiveDate::parse_from_str(s, "%m/%d/%Y").ok();
    if let (Some(x), Some(y)) = (date(a), date(b)) {
        return x.cmp(&y);
    }
    if let (Ok(x), Ok(y)) = (a.replace(',', "").parse::<f64>(), b.replace(',', "").parse::<f64>()) {
        return x.partial_cmp(&y).unwrap_or(Ordering::Equal);
    }
    natural(&a.to_lowercase(), &b.to_lowercase())
}

fn natural(a: &str, b: &str) -> Ordering {
    let (mut x, mut y) = (a.chars().peekable(), b.chars().peekable());
    loop {
        match (x.peek().copied(), y.peek().copied()) {
            (None, None) => return Ordering::Equal,
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(p), Some(q)) if p.is_ascii_digit() && q.is_ascii_digit() => {
                let take = |it: &mut std::iter::Peekable<std::str::Chars>| {
                    let mut s = String::new();
                    while let Some(c) = it.peek().copied().filter(char::is_ascii_digit) {
                        s.push(c);
                        it.next();
                    }
                    s.trim_start_matches('0').to_string()
                };
                let (m, n) = (take(&mut x), take(&mut y));
                let order = m.len().cmp(&n.len()).then_with(|| m.cmp(&n));
                if order != Ordering::Equal {
                    return order;
                }
            }
            (Some(p), Some(q)) => {
                if p != q {
                    return p.cmp(&q);
                }
                x.next();
                y.next();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn c(row: usize, col: usize) -> Cell {
        Cell::new(row, col)
    }

    #[test]
    fn ranges_normalize_and_clamp() {
        let r = Range::new(c(3, 4), c(1, 2));
        assert_eq!((r.start, r.end), (c(1, 2), c(3, 4)));
        assert!(r.contains(c(2, 3)) && !r.contains(c(0, 3)));
        assert_eq!(r.clamp(2, 3), Range::new(c(1, 2), c(1, 2)));
        assert_eq!(step(c(0, 0), -1, 5, 10, 3), c(0, 2));
    }

    #[test]
    fn ctrl_arrow_jumps_like_a_spreadsheet() {
        // rows 0..=2 filled, 3..=5 blank, 6 filled, 7..=9 blank
        let filled = |cell: Cell| cell.row <= 2 || cell.row == 6;
        assert_eq!(jump(c(0, 0), 1, 0, 10, 1, filled), c(2, 0)); // end of block
        assert_eq!(jump(c(2, 0), 1, 0, 10, 1, filled), c(6, 0)); // next filled
        assert_eq!(jump(c(6, 0), 1, 0, 10, 1, filled), c(9, 0)); // sheet edge
        assert_eq!(jump(c(9, 0), -1, 0, 10, 1, filled), c(6, 0));
    }

    #[test]
    fn fill_target_follows_dominant_direction() {
        let src = Range::new(c(1, 1), c(1, 2));
        assert_eq!(fill_target(src, c(5, 3)), Range::new(c(1, 1), c(5, 2)));
        assert_eq!(fill_target(src, c(2, 6)), Range::new(c(1, 1), c(1, 6)));
        assert_eq!(fill_target(src, c(0, 1)), Range::new(c(0, 1), c(1, 2)));
        assert_eq!(fill_target(src, c(1, 2)), src);
    }

    #[test]
    fn fill_copies_or_continues_series() {
        let get = |cell: Cell| match (cell.row, cell.col) {
            (0, 0) => "12/30/2026".to_string(),
            (0, 1) => "LOAD-9".to_string(),
            (0, 2) => "Fontana Yard".to_string(),
            _ => String::new(),
        };
        let src = Range::new(c(0, 0), c(0, 2));
        let target = Range::new(c(0, 0), c(2, 2));
        let copy = fill_values(src, target, get, false);
        assert!(copy.contains(&(c(2, 1), "LOAD-9".into())));
        let series = fill_values(src, target, get, true);
        assert!(series.contains(&(c(1, 0), "12/31/2026".into())));
        assert!(series.contains(&(c(2, 0), "01/01/2027".into())));
        assert!(series.contains(&(c(2, 1), "LOAD-11".into())));
        assert!(series.contains(&(c(2, 2), "Fontana Yard".into())));
        assert_eq!(series.len(), 6);
    }

    #[test]
    fn fill_repeats_multi_row_patterns_and_fills_upward() {
        let get = |cell: Cell| ["A", "B"][cell.row - 2].to_string();
        let down = fill_values(Range::new(c(2, 0), c(3, 0)), Range::new(c(2, 0), c(6, 0)), get, false);
        let values: Vec<String> = down.into_iter().map(|(_, v)| v).collect();
        assert_eq!(values, ["A", "B", "A"]);
        let up = fill_values(Range::new(c(2, 0), c(3, 0)), Range::new(c(0, 0), c(3, 0)), get, true);
        assert_eq!(up, vec![(c(0, 0), "A".to_string()), (c(1, 0), "A".to_string())]);
    }

    #[test]
    fn increments_keep_padding() {
        assert_eq!(increment("042", 1), "043");
        assert_eq!(increment("BK-77120", 3), "BK-77123");
        assert_eq!(increment("Ontario DC", 1), "Ontario DC");
        assert_eq!(increment("1", -5), "0");
    }

    #[test]
    fn tsv_and_sorting() {
        let get = |cell: Cell| format!("r{}c{}", cell.row, cell.col);
        assert_eq!(to_tsv(Range::new(c(0, 0), c(1, 1)), get), "r0c0\tr0c1\nr1c0\tr1c1");
        let mut values = vec!["10", "", "9", "LOAD-10", "load-9", "12/01/2026"];
        values.sort_by(|a, b| compare_values(a, b));
        assert_eq!(values, ["9", "10", "12/01/2026", "load-9", "LOAD-10", ""]);
        let mut dates = vec!["12/31/2026", "01/02/2027", "12/06/2026"];
        dates.sort_by(|a, b| compare_values(a, b));
        assert_eq!(dates, ["12/06/2026", "12/31/2026", "01/02/2027"]);
    }
}
