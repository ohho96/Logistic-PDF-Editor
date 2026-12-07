//! Fill sheet columns, paste handling and driver lookup (ported from fill-rows.ts).

use std::collections::BTreeMap;

use crate::fields::{
    default_group_values, default_slot_value, expand_group_values, group_display_name, group_slots,
    group_slots_for_fill, group_types_on_fill, kind_label, placement_label, today,
};
use crate::grid::{Cell, Range, compare_values};
use crate::model::{FillRow, FillSheet, Person, ScriptSlot, SlotKind, StoredDriver, StoredScript, new_id};
use crate::names::{driver_numbers_look_equal, phones_look_equal};

#[derive(Debug, Clone, PartialEq)]
pub struct FillColumn {
    pub key: String,
    pub title: String,
    pub kind: SlotKind,
    pub person: Person,
    /// Typed on Fill even though it belongs to a driver: no Drivers-list lookup.
    pub type_on_fill: bool,
}

const DRIVER_LOOKUP_KINDS: [SlotKind; 10] = [
    SlotKind::Name,
    SlotKind::FirstName,
    SlotKind::LastName,
    SlotKind::Phone,
    SlotKind::DriverNumber,
    SlotKind::TruckNumber,
    SlotKind::TruckPlate,
    SlotKind::PartnerNumber,
    SlotKind::Signature,
    SlotKind::Initials,
];

const DRIVER_AUTOFILL_KINDS: [SlotKind; 9] = [
    SlotKind::Name,
    SlotKind::FirstName,
    SlotKind::LastName,
    SlotKind::Phone,
    SlotKind::TruckNumber,
    SlotKind::TruckPlate,
    SlotKind::PartnerNumber,
    SlotKind::Signature,
    SlotKind::Initials,
];

pub fn columns_for_script(script: &StoredScript) -> Vec<FillColumn> {
    let groups = group_slots_for_fill(&script.slots);
    let columns = groups
        .iter()
        .map(|group| FillColumn {
            key: group.key.clone(),
            title: group_display_name(group, &groups),
            kind: group.kind.clone(),
            person: group.person.clone(),
            type_on_fill: group_types_on_fill(group),
        })
        .collect();
    with_driver_number_columns(columns)
}

/// Every driver with driver fields gets a "Driver #" column used for lookup
/// (unless all of that driver's fields are typed on Fill).
fn with_driver_number_columns(mut columns: Vec<FillColumn>) -> Vec<FillColumn> {
    for person in Person::drivers() {
        let index = person.driver_index().unwrap_or(0);
        let has_lookup = columns.iter().any(|column| column.kind == SlotKind::DriverNumber && column.person == person);
        let has_driver_fields = columns.iter().any(|column| {
            DRIVER_LOOKUP_KINDS.contains(&column.kind) && column.person == person && !column.type_on_fill
        });
        if has_lookup || !has_driver_fields {
            continue;
        }
        let insert_at = columns.iter().position(|column| column.person == person).unwrap_or(columns.len());
        columns.insert(
            insert_at,
            FillColumn {
                key: format!("driverNumber::{index}::"),
                title: placement_label(&SlotKind::DriverNumber, &person),
                kind: SlotKind::DriverNumber,
                person,
                type_on_fill: false,
            },
        );
    }
    columns
}

pub fn create_row(columns: &[FillColumn]) -> FillRow {
    let values = columns
        .iter()
        .map(|column| (column.key.clone(), if column.kind == SlotKind::Date { today() } else { String::new() }))
        .collect();
    FillRow { id: new_id(), values }
}

pub fn sheet_for_script(sheets: &[FillSheet], script_id: &str, columns: &[FillColumn]) -> Vec<FillRow> {
    match sheets.iter().find(|sheet| sheet.script_id == script_id) {
        Some(sheet) if !sheet.rows.is_empty() => sheet.rows.clone(),
        _ => vec![create_row(columns)],
    }
}

pub fn upsert_sheet(sheets: &mut Vec<FillSheet>, script_id: &str, rows: &[FillRow]) {
    let next = FillSheet { script_id: script_id.to_string(), rows: rows.to_vec() };
    match sheets.iter_mut().find(|sheet| sheet.script_id == script_id) {
        Some(sheet) => *sheet = next,
        None => sheets.push(next),
    }
}

pub fn driver_matching_phone<'a>(drivers: &'a [StoredDriver], phone: &str) -> Option<&'a StoredDriver> {
    if phone.trim().is_empty() {
        return None;
    }
    drivers.iter().find(|driver| phones_look_equal(&driver.phone_number, phone))
}

pub fn driver_matching_number<'a>(drivers: &'a [StoredDriver], number: &str) -> Option<&'a StoredDriver> {
    if number.trim().is_empty() {
        return None;
    }
    drivers.iter().find(|driver| driver_numbers_look_equal(driver.driver_number.as_deref().unwrap_or(""), number))
}

/// Looks drivers up by Driver # (or phone) and fills their columns.
/// A Driver # match overwrites driver fields; a phone match only fills blanks.
pub fn apply_driver_prefill(
    columns: &[FillColumn],
    values: &BTreeMap<String, String>,
    drivers: &[StoredDriver],
) -> BTreeMap<String, String> {
    let mut next = values.clone();
    for person in Person::drivers() {
        // Boxes typed on Fill are neither looked up nor used to look up.
        let column_for = |kind: SlotKind| {
            columns.iter().find(|column| column.kind == kind && column.person == person && !column.type_on_fill)
        };
        let by_number = column_for(SlotKind::DriverNumber).and_then(|column| {
            driver_matching_number(drivers, next.get(&column.key).map(String::as_str).unwrap_or(""))
        });
        let by_phone = if by_number.is_none() {
            column_for(SlotKind::Phone).and_then(|column| {
                driver_matching_phone(drivers, next.get(&column.key).map(String::as_str).unwrap_or(""))
            })
        } else {
            None
        };
        let Some(driver) = by_number.or(by_phone) else { continue };
        for column in columns.iter().filter(|column| column.person == person && !column.type_on_fill) {
            if column.kind == SlotKind::DriverNumber {
                continue;
            }
            let filled = default_slot_value(&column.kind, Some(driver));
            if filled.is_empty() {
                continue;
            }
            let current = next.get(&column.key).map(|value| value.trim().to_string()).unwrap_or_default();
            if by_number.is_some() && DRIVER_AUTOFILL_KINDS.contains(&column.kind) {
                next.insert(column.key.clone(), filled);
                continue;
            }
            if current.is_empty() {
                next.insert(column.key.clone(), filled);
            }
        }
    }
    next
}

pub fn normalize_header(value: &str) -> String {
    value.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

/// Parses text copied from Excel / Google Sheets (tabs) or a CSV export.
pub fn parse_spreadsheet_text(text: &str) -> Vec<Vec<String>> {
    let raw = text.trim_start_matches('\u{feff}').replace("\r\n", "\n").replace('\r', "\n");
    let mut lines: Vec<&str> = raw.split('\n').collect();
    while lines.last() == Some(&"") {
        lines.pop();
    }
    if lines.is_empty() {
        return Vec::new();
    }
    if lines.iter().any(|line| line.contains('\t')) {
        return lines.iter().map(|line| line.split('\t').map(unquote_cell).collect()).collect();
    }
    let delimiter = choose_csv_delimiter(lines[0]);
    lines.iter().map(|line| split_csv_line(line, delimiter)).collect()
}

fn unquote_cell(value: &str) -> String {
    let trimmed = value.trim();
    if trimmed.len() >= 2 && trimmed.starts_with('"') && trimmed.ends_with('"') {
        return trimmed[1..trimmed.len() - 1].replace("\"\"", "\"");
    }
    trimmed.to_string()
}

fn choose_csv_delimiter(first_line: &str) -> char {
    let (mut commas, mut semis, mut in_quotes) = (0, 0, false);
    let chars: Vec<char> = first_line.chars().collect();
    let mut index = 0;
    while index < chars.len() {
        let ch = chars[index];
        if ch == '"' {
            if in_quotes && chars.get(index + 1) == Some(&'"') {
                index += 2;
                continue;
            }
            in_quotes = !in_quotes;
        } else if !in_quotes {
            if ch == ',' {
                commas += 1;
            } else if ch == ';' {
                semis += 1;
            }
        }
        index += 1;
    }
    if semis > commas { ';' } else { ',' }
}

fn split_csv_line(line: &str, delimiter: char) -> Vec<String> {
    let mut cells = Vec::new();
    let mut current = String::new();
    let mut in_quotes = false;
    let chars: Vec<char> = line.chars().collect();
    let mut index = 0;
    while index < chars.len() {
        let ch = chars[index];
        if in_quotes {
            if ch == '"' && chars.get(index + 1) == Some(&'"') {
                current.push('"');
                index += 1;
            } else if ch == '"' {
                in_quotes = false;
            } else {
                current.push(ch);
            }
        } else if ch == '"' {
            in_quotes = true;
        } else if ch == delimiter {
            cells.push(current.trim().to_string());
            current.clear();
        } else {
            current.push(ch);
        }
        index += 1;
    }
    cells.push(current.trim().to_string());
    cells
}

fn header_matches_column(cell: &str, column: &FillColumn) -> bool {
    let label = normalize_header(cell);
    if label.is_empty() {
        return false;
    }
    if label == normalize_header(&column.title)
        || label == normalize_header(&crate::fields::legacy_placement_label(&column.kind, &column.person))
    {
        return true;
    }
    column.person == Person::Office && label == normalize_header(kind_label(&column.kind))
}

/// Maps a pasted header row to columns, or `None` if it doesn't look like headers.
pub fn header_index_map(header: &[String], columns: &[FillColumn]) -> Option<Vec<Option<usize>>> {
    let mut map = Vec::with_capacity(header.len());
    let (mut hits, mut labeled) = (0usize, 0usize);
    for cell in header {
        if normalize_header(cell).is_empty() {
            map.push(None);
            continue;
        }
        labeled += 1;
        let index = columns.iter().position(|column| header_matches_column(cell, column));
        if index.is_some() {
            hits += 1;
        }
        map.push(index);
    }
    if hits == 0 {
        return None;
    }
    if hits == labeled || hits >= 2.min(columns.len()) {
        return Some(map);
    }
    None
}

/// Pastes a grid starting at (start_row, start_col). A matching header row
/// places cells by column name instead of position.
pub fn apply_paste(
    columns: &[FillColumn],
    rows: &[FillRow],
    text: &str,
    start_row: usize,
    start_col: usize,
    drivers: &[StoredDriver],
) -> Vec<FillRow> {
    let grid = parse_spreadsheet_text(text);
    let mut next = rows.to_vec();
    if grid.is_empty() || columns.is_empty() {
        return next;
    }
    let header_map = header_index_map(&grid[0], columns);
    let data = if header_map.is_some() { &grid[1..] } else { &grid[..] };
    let start_col = if header_map.is_some() { 0 } else { start_col };

    for (line_index, line) in data.iter().enumerate() {
        let row_index = start_row + line_index;
        while next.len() <= row_index {
            next.push(create_row(columns));
        }
        let row = &mut next[row_index];
        for (cell_index, cell) in line.iter().enumerate() {
            let column = match &header_map {
                Some(map) => map.get(cell_index).copied().flatten().and_then(|index| columns.get(index)),
                None => columns.get(start_col + cell_index),
            };
            if let Some(column) = column {
                row.values.insert(column.key.clone(), cell.clone());
            }
        }
        row.values = apply_driver_prefill(columns, &row.values, drivers);
    }
    next
}

/// Per-slot values ready to stamp, from one fill-sheet row.
pub fn build_fill_values(slots: &[ScriptSlot], row_values: &BTreeMap<String, String>) -> BTreeMap<String, String> {
    let groups = group_slots(slots);
    let mut values = default_group_values(&groups);
    for group in &groups {
        if let Some(typed) = row_values.get(&group.key).map(|value| value.trim()).filter(|value| !value.is_empty()) {
            values.insert(group.key.clone(), typed.to_string());
        }
    }
    expand_group_values(&groups, &values)
}

pub fn row_error(
    script: Option<&StoredScript>,
    columns: &[FillColumn],
    values: &BTreeMap<String, String>,
) -> Option<String> {
    let Some(script) = script else { return Some("Choose a script".into()) };
    if columns.is_empty() {
        return if script.slots.is_empty() { Some("Script has no fields".into()) } else { None };
    }
    let has_value = columns.iter().any(|column| values.get(&column.key).is_some_and(|value| !value.trim().is_empty()));
    if has_value { None } else { Some("Enter or paste values".into()) }
}

/// Fills a column for every row (e.g. today's date or the same location).
pub fn fill_down(rows: &mut [FillRow], key: &str, value: &str) {
    for row in rows {
        row.values.insert(key.to_string(), value.to_string());
    }
}

// ---- Spreadsheet edits on the fill sheet (cells addressed by row/column index) ----

fn is_lookup(kind: &SlotKind) -> bool {
    matches!(kind, SlotKind::DriverNumber | SlotKind::Phone)
}

/// Writes cells, adding rows when a cell is below the last one. Rows whose
/// Driver # or phone changed get their driver details looked up again.
pub fn set_cells(columns: &[FillColumn], rows: &mut Vec<FillRow>, cells: &[(Cell, String)], drivers: &[StoredDriver]) {
    let mut lookup_rows = std::collections::BTreeSet::new();
    for (cell, value) in cells {
        let Some(column) = columns.get(cell.col) else { continue };
        while rows.len() <= cell.row {
            rows.push(create_row(columns));
        }
        rows[cell.row].values.insert(column.key.clone(), value.clone());
        if is_lookup(&column.kind) {
            lookup_rows.insert(cell.row);
        }
    }
    for row in lookup_rows {
        rows[row].values = apply_driver_prefill(columns, &rows[row].values, drivers);
    }
}

pub fn cell_value(columns: &[FillColumn], rows: &[FillRow], cell: Cell) -> String {
    columns.get(cell.col).and_then(|column| rows.get(cell.row)?.values.get(&column.key).cloned()).unwrap_or_default()
}

/// Every cell of `range` set to `value` (blank clears).
pub fn fill_range(
    columns: &[FillColumn],
    rows: &mut Vec<FillRow>,
    range: Range,
    value: &str,
    drivers: &[StoredDriver],
) {
    let cells: Vec<(Cell, String)> =
        range.rows().flat_map(|row| range.cols().map(move |col| (Cell::new(row, col), value.to_string()))).collect();
    set_cells(columns, rows, &cells, drivers);
}

/// Ctrl+D: copies the top row of `range` into the rows below it.
pub fn fill_down_range(columns: &[FillColumn], rows: &mut Vec<FillRow>, range: Range, drivers: &[StoredDriver]) {
    let cells: Vec<(Cell, String)> = range
        .rows()
        .skip(1)
        .flat_map(|row| range.cols().map(move |col| (Cell::new(row, col), Cell::new(range.start.row, col))))
        .map(|(cell, from)| (cell, cell_value(columns, rows, from)))
        .collect();
    set_cells(columns, rows, &cells, drivers);
}

/// Sorts rows by one column; blank values stay at the bottom either way.
pub fn sort_rows(rows: &mut [FillRow], key: &str, descending: bool) {
    let get = |row: &FillRow| row.values.get(key).cloned().unwrap_or_default();
    rows.sort_by(|a, b| {
        let (x, y) = (get(a), get(b));
        let order = compare_values(&x, &y);
        if descending && !x.trim().is_empty() && !y.trim().is_empty() { order.reverse() } else { order }
    });
}

pub fn insert_rows(columns: &[FillColumn], rows: &mut Vec<FillRow>, at: usize, count: usize) {
    let at = at.min(rows.len());
    for _ in 0..count {
        rows.insert(at, create_row(columns));
    }
}

/// Removes rows `first..=last`, keeping at least one (blank) row.
pub fn delete_rows(columns: &[FillColumn], rows: &mut Vec<FillRow>, first: usize, last: usize) {
    if first < rows.len() {
        rows.drain(first..=last.min(rows.len() - 1));
    }
    if rows.is_empty() {
        rows.push(create_row(columns));
    }
}

pub fn duplicate_rows(rows: &mut Vec<FillRow>, first: usize, last: usize) {
    if first >= rows.len() {
        return;
    }
    let last = last.min(rows.len() - 1);
    let copies: Vec<FillRow> =
        rows[first..=last].iter().map(|row| FillRow { id: new_id(), values: row.values.clone() }).collect();
    rows.splice(last + 1..last + 1, copies);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::StoredScript;

    fn bol_script() -> StoredScript {
        let mk = |id: &str, kind: SlotKind, person: Person| {
            let mut slot = ScriptSlot::new(kind, 1, 0.0, 0.0, 80.0, 24.0, person);
            slot.id = id.into();
            slot
        };
        StoredScript {
            version: 1,
            kind: "script".into(),
            script_id: "bol".into(),
            name: "BOL".into(),
            document_id: "doc".into(),
            slots: vec![
                mk("n0", SlotKind::Name, Person::Driver(1)),
                mk("p0", SlotKind::Phone, Person::Driver(1)),
                mk("d", SlotKind::Date, Person::Office),
                mk("r", SlotKind::Reference, Person::Office),
            ],
            created_at: String::new(),
            created_by: String::new(),
            extra: Default::default(),
        }
    }

    fn ann() -> StoredDriver {
        StoredDriver {
            phone_number: "+15555550100".into(),
            name: "Ann Driver".into(),
            driver_number: Some("44".into()),
            truck_number: Some("101".into()),
            ..Default::default()
        }
    }

    #[test]
    fn columns_add_driver_number_lookup() {
        let titles: Vec<String> = columns_for_script(&bol_script()).into_iter().map(|c| c.title).collect();
        assert_eq!(titles, ["Driver 2 #", "Driver 2 Name", "Driver 2 Phone", "Office Date", "Office Reference"]);
    }

    #[test]
    fn paste_with_headers_maps_by_name_and_looks_up_driver() {
        let columns = columns_for_script(&bol_script());
        let rows = vec![create_row(&columns)];
        // "Driver 1 Phone" is the web app's 0-based header for this column; still matches.
        let text = "Driver 1 Phone\tReference\n(555) 555-0100\tLOAD-9\n\tLOAD-10";
        let next = apply_paste(&columns, &rows, text, 0, 0, &[ann()]);
        assert_eq!(next.len(), 2);
        let first = &next[0].values;
        assert_eq!(first["reference::office::"], "LOAD-9");
        assert_eq!(first["name::1::"], "Ann Driver");
        assert_eq!(next[1].values["reference::office::"], "LOAD-10");
    }

    #[test]
    fn paste_without_headers_is_positional() {
        let columns = columns_for_script(&bol_script());
        let next = apply_paste(&columns, &[create_row(&columns)], "44\tWrong Name", 0, 0, &[ann()]);
        assert_eq!(next[0].values["driverNumber::1::"], "44");
        // A Driver # match overwrites the typed name.
        assert_eq!(next[0].values["name::1::"], "Ann Driver");
    }

    #[test]
    fn csv_parsing_handles_quotes_and_semicolons() {
        assert_eq!(parse_spreadsheet_text("a,\"b, c\",\"d \"\"q\"\"\"\n"), vec![vec!["a", "b, c", "d \"q\""]]);
        assert_eq!(parse_spreadsheet_text("a;b;c"), vec![vec!["a", "b", "c"]]);
        assert!(parse_spreadsheet_text("\n\n").is_empty());
    }

    #[test]
    fn build_values_fill_defaults() {
        let script = bol_script();
        let values =
            build_fill_values(&script.slots, &BTreeMap::from([("reference::office::".to_string(), "X1".to_string())]));
        assert_eq!(values["r"], "X1");
        assert_eq!(values["d"], today());
        assert_eq!(values["n0"], "");
    }

    #[test]
    fn row_error_messages() {
        let script = bol_script();
        let columns = columns_for_script(&script);
        assert_eq!(row_error(None, &columns, &BTreeMap::new()).as_deref(), Some("Choose a script"));
        assert_eq!(row_error(Some(&script), &columns, &BTreeMap::new()).as_deref(), Some("Enter or paste values"));
    }

    #[test]
    fn set_cells_grows_rows_and_looks_up_driver() {
        let columns = columns_for_script(&bol_script());
        let mut rows = vec![create_row(&columns)];
        set_cells(&columns, &mut rows, &[(Cell::new(2, 0), "44".into()), (Cell::new(2, 4), "L1".into())], &[ann()]);
        assert_eq!(rows.len(), 3);
        assert_eq!(rows[2].values["name::1::"], "Ann Driver");
        assert_eq!(cell_value(&columns, &rows, Cell::new(2, 4)), "L1");
        assert_eq!(cell_value(&columns, &rows, Cell::new(9, 9)), "");
    }

    #[test]
    fn fill_down_sort_and_row_operations() {
        let columns = columns_for_script(&bol_script());
        let mut rows = vec![create_row(&columns), create_row(&columns), create_row(&columns)];
        set_cells(&columns, &mut rows, &[(Cell::new(0, 4), "B".into()), (Cell::new(2, 4), "a".into())], &[]);
        fill_down_range(&columns, &mut rows, Range::new(Cell::new(0, 4), Cell::new(1, 4)), &[]);
        assert_eq!(cell_value(&columns, &rows, Cell::new(1, 4)), "B");

        fill_range(&columns, &mut rows, Range::single(Cell::new(1, 4)), "", &[]);
        sort_rows(&mut rows, "reference::office::", false);
        let refs: Vec<String> = (0..3).map(|r| cell_value(&columns, &rows, Cell::new(r, 4))).collect();
        assert_eq!(refs, ["a", "B", ""]);
        sort_rows(&mut rows, "reference::office::", true);
        let refs: Vec<String> = (0..3).map(|r| cell_value(&columns, &rows, Cell::new(r, 4))).collect();
        assert_eq!(refs, ["B", "a", ""]);

        duplicate_rows(&mut rows, 0, 0);
        assert_eq!(rows.len(), 4);
        assert_ne!(rows[0].id, rows[1].id);
        assert_eq!(cell_value(&columns, &rows, Cell::new(1, 4)), "B");
        insert_rows(&columns, &mut rows, 1, 2);
        assert_eq!(rows.len(), 6);
        assert_eq!(cell_value(&columns, &rows, Cell::new(1, 4)), "");
        delete_rows(&columns, &mut rows, 0, 99);
        assert_eq!(rows.len(), 1);
    }

    #[test]
    fn fifth_driver_parties_and_type_on_fill_columns() {
        let mut script = bol_script();
        let mk = |id: &str, kind: SlotKind, person: Person| {
            let mut slot = ScriptSlot::new(kind, 1, 0.0, 0.0, 80.0, 24.0, person);
            slot.id = id.into();
            slot
        };
        let mut typed_phone = mk("p4", SlotKind::Phone, Person::Driver(4));
        typed_phone.type_on_fill = true;
        script.slots = vec![
            mk("n4", SlotKind::Name, Person::Driver(4)),
            typed_phone,
            mk("sh", SlotKind::Name, Person::party("Shipper")),
            mk("lu", SlotKind::Phone, Person::party("Lumper")),
        ];
        let columns = columns_for_script(&script);
        let titles: Vec<&str> = columns.iter().map(|c| c.title.as_str()).collect();
        assert_eq!(titles, ["Driver 5 #", "Driver 5 Name", "Driver 5 Phone", "Shipper Name", "Lumper Phone"]);
        assert_eq!(columns[3].key, "name::party:Shipper::");

        let mut row = create_row(&columns).values;
        row.insert("driverNumber::4::".into(), "44".into());
        row.insert("phone::4::".into(), "typed by hand".into());
        let filled = apply_driver_prefill(&columns, &row, &[ann()]);
        assert_eq!(filled["name::4::"], "Ann Driver");
        // Typed on Fill: the Drivers list never overwrites it.
        assert_eq!(filled["phone::4::"], "typed by hand");
        assert_eq!(filled["name::party:Shipper::"], "");
    }

    #[test]
    fn driver_typed_entirely_on_fill_gets_no_lookup_column() {
        let mut script = bol_script();
        for slot in &mut script.slots {
            slot.type_on_fill = crate::fields::slot_person(slot).is_driver();
        }
        let titles: Vec<String> = columns_for_script(&script).into_iter().map(|c| c.title).collect();
        assert_eq!(titles, ["Driver 2 Name", "Driver 2 Phone", "Office Date", "Office Reference"]);
    }
}
