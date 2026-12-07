//! Driver import, merge and sharing (ported from driver-import.ts and driver-merge.ts).

use std::path::Path;

use anyhow::{Context, Result, anyhow, bail};
use serde_json::Value;

use crate::fill::parse_spreadsheet_text;
use crate::model::{DRIVER_SHARE_KIND, StoredAsset, StoredDriver, new_id, now_iso};
use crate::names::{
    driver_numbers_look_equal, join_driver_name, normalize_phone_number, phones_look_equal, split_driver_name,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Field {
    Phone,
    DriverNumber,
    FirstName,
    LastName,
    Name,
    TruckNumber,
    TruckPlate,
    PartnerNumber,
}

/// Header spellings recognized on import. Add your TMS's names here (lowercase).
const HEADER_ALIASES: &[(&str, Field)] = &[
    ("phonenumber", Field::Phone),
    ("phone number", Field::Phone),
    ("phone", Field::Phone),
    ("mobile", Field::Phone),
    ("cell", Field::Phone),
    ("cellphone", Field::Phone),
    ("cell phone", Field::Phone),
    ("drivernumber", Field::DriverNumber),
    ("driver number", Field::DriverNumber),
    ("driver #", Field::DriverNumber),
    ("driver no", Field::DriverNumber),
    ("unitnumber", Field::DriverNumber),
    ("unit number", Field::DriverNumber),
    ("unit #", Field::DriverNumber),
    ("firstname", Field::FirstName),
    ("first name", Field::FirstName),
    ("first", Field::FirstName),
    ("lastname", Field::LastName),
    ("last name", Field::LastName),
    ("last", Field::LastName),
    ("name", Field::Name),
    ("driver name", Field::Name),
    ("full name", Field::Name),
    ("trucknumber", Field::TruckNumber),
    ("truck number", Field::TruckNumber),
    ("truck #", Field::TruckNumber),
    ("truck", Field::TruckNumber),
    ("truckplate", Field::TruckPlate),
    ("truck plate", Field::TruckPlate),
    ("plate", Field::TruckPlate),
    ("license plate", Field::TruckPlate),
    ("plate #", Field::TruckPlate),
    ("partnernumber", Field::PartnerNumber),
    ("partner number", Field::PartnerNumber),
    ("partner #", Field::PartnerNumber),
    ("partner", Field::PartnerNumber),
];

const POSITIONAL_FIELDS: [Field; 7] = [
    Field::Phone,
    Field::DriverNumber,
    Field::FirstName,
    Field::LastName,
    Field::TruckNumber,
    Field::TruckPlate,
    Field::PartnerNumber,
];

pub const IMPORT_TEMPLATE_HEADERS: [&str; 7] =
    ["Phone Number", "Driver Number", "First Name", "Last Name", "Truck Number", "Truck Plate", "Partner Number"];

#[derive(Debug, Clone, PartialEq)]
pub struct ImportRow {
    pub phone_number: String,
    pub driver_number: String,
    pub first_name: String,
    pub last_name: String,
    pub name: String,
    pub truck_number: Option<String>,
    pub truck_plate: Option<String>,
    pub partner_number: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Skipped {
    pub row: usize,
    pub reason: String,
}

#[derive(Debug, Default, Clone, PartialEq)]
pub struct MergeSummary {
    pub added: usize,
    pub updated: usize,
    pub unchanged: usize,
    pub skipped: Vec<Skipped>,
}

impl MergeSummary {
    pub fn message(&self) -> String {
        let mut parts = Vec::new();
        if self.added > 0 {
            parts.push(format!("added {}", self.added));
        }
        if self.updated > 0 {
            parts.push(format!("updated {}", self.updated));
        }
        if self.unchanged > 0 {
            parts.push(format!("already had {}", self.unchanged));
        }
        let imported = if parts.is_empty() {
            "No drivers were imported".to_string()
        } else {
            format!("Saved to Driver.ohho96 ({})", parts.join(", "))
        };
        if self.skipped.is_empty() {
            return format!("{imported}.");
        }
        let details: Vec<String> =
            self.skipped.iter().take(5).map(|item| format!("row {}: {}", item.row, item.reason)).collect();
        let extra = if self.skipped.len() > 5 { format!(" (+{} more)", self.skipped.len() - 5) } else { String::new() };
        format!("{imported}. Skipped {}: {}{extra}.", self.skipped.len(), details.join("; "))
    }
}

fn canonicalize_header(value: &str) -> String {
    let lowered = value.trim().to_lowercase();
    let mut out = String::new();
    for ch in lowered.chars() {
        match ch {
            '_' | '.' | '/' | '-' => out.push(' '),
            '#' => out.push_str(" #"),
            _ => out.push(ch),
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn field_for_header(value: &str) -> Option<Field> {
    let canonical = canonicalize_header(value);
    if canonical.is_empty() {
        return None;
    }
    let squashed: String = canonical.chars().filter(|ch| !ch.is_whitespace()).collect();
    HEADER_ALIASES
        .iter()
        .find(|(alias, _)| *alias == canonical)
        .or_else(|| HEADER_ALIASES.iter().find(|(alias, _)| *alias == squashed))
        .map(|(_, field)| *field)
}

type Mapping = Vec<(Field, usize)>;

fn map_headers(header: &[String]) -> Option<Mapping> {
    let mut mapping: Mapping = Vec::new();
    for (index, cell) in header.iter().enumerate() {
        if let Some(field) = field_for_header(cell)
            && !mapping.iter().any(|(existing, _)| *existing == field)
        {
            mapping.push((field, index));
        }
    }
    if mapping.is_empty() { None } else { Some(mapping) }
}

fn mapped(cells: &[String], mapping: &Mapping, field: Field) -> Option<String> {
    let index = mapping.iter().find(|(existing, _)| *existing == field)?.1;
    Some(cells.get(index).map(|cell| cell.trim().to_string()).unwrap_or_default())
}

fn is_empty_row(cells: &[String]) -> bool {
    cells.iter().all(|cell| cell.trim().is_empty())
}

fn row_from_cells(cells: &[String], mapping: &Mapping) -> Result<ImportRow, String> {
    let raw_phone = mapped(cells, mapping, Field::Phone).unwrap_or_default();
    if raw_phone.is_empty() {
        return Err("missing phone number".into());
    }
    let phone_number = normalize_phone_number(&raw_phone)?;
    let driver_number = mapped(cells, mapping, Field::DriverNumber).unwrap_or_default();
    if driver_number.is_empty() {
        return Err("missing driver number".into());
    }
    let mut first_name = mapped(cells, mapping, Field::FirstName).unwrap_or_default();
    let mut last_name = mapped(cells, mapping, Field::LastName).unwrap_or_default();
    let name = mapped(cells, mapping, Field::Name).unwrap_or_default();
    if first_name.is_empty() && last_name.is_empty() && !name.is_empty() {
        (first_name, last_name) = split_driver_name(&name);
    }
    let display = join_driver_name(&first_name, &last_name, &name);
    if display.is_empty() {
        return Err("missing name".into());
    }
    let optional = |field| mapped(cells, mapping, field).filter(|value| !value.is_empty());
    Ok(ImportRow {
        phone_number,
        driver_number,
        first_name,
        last_name,
        name: display,
        truck_number: optional(Field::TruckNumber),
        truck_plate: optional(Field::TruckPlate),
        partner_number: optional(Field::PartnerNumber),
    })
}

/// Reads a driver grid: header row (any known spelling) or positional columns.
pub fn parse_import_grid(grid: &[Vec<String>]) -> Result<(Vec<ImportRow>, Vec<Skipped>)> {
    let header_index =
        grid.iter().position(|row| !is_empty_row(row)).ok_or_else(|| anyhow!("That spreadsheet is empty"))?;
    let header = &grid[header_index];
    let named = map_headers(header);
    let mapping = named.clone().unwrap_or_else(|| {
        POSITIONAL_FIELDS.iter().enumerate().filter(|(index, _)| *index < header.len()).map(|(i, f)| (*f, i)).collect()
    });
    let data_start = if named.is_some() { header_index + 1 } else { header_index };

    let mut rows: Vec<ImportRow> = Vec::new();
    let mut skipped = Vec::new();
    for (index, cells) in grid.iter().enumerate().skip(data_start) {
        if is_empty_row(cells) {
            continue;
        }
        match row_from_cells(cells, &mapping) {
            Err(reason) => skipped.push(Skipped { row: index + 1, reason }),
            Ok(row) => {
                let number_key = row.driver_number.trim().to_lowercase();
                let existing = rows.iter().position(|item| {
                    item.phone_number == row.phone_number
                        || (!number_key.is_empty() && item.driver_number.trim().to_lowercase() == number_key)
                });
                match existing {
                    Some(position) => rows[position] = row,
                    None => rows.push(row),
                }
            }
        }
    }
    Ok((rows, skipped))
}

/// Reads CSV/TSV/TXT or Excel (.xlsx/.xls/.xlsm/.ods) into a grid of strings.
pub fn grid_from_spreadsheet(path: &Path) -> Result<Vec<Vec<String>>> {
    let name = path.file_name().and_then(|name| name.to_str()).unwrap_or("").to_lowercase();
    if name.ends_with(".ohho") || name.ends_with(".ohho96") {
        bail!("Use \"Import shared drivers\" for a .ohho96 file. This import is for Excel or CSV.");
    }
    if [".xlsx", ".xls", ".xlsm", ".xlsb", ".ods"].iter().any(|ext| name.ends_with(ext)) {
        let grid = crate::convert::excel_grid(path, Some("drivers"))?;
        if grid.is_empty() {
            bail!("That spreadsheet is empty");
        }
        return Ok(grid);
    }
    let bytes = std::fs::read(path).with_context(|| format!("Could not read {}", path.display()))?;
    let text = String::from_utf8_lossy(&bytes);
    if text.trim().is_empty() {
        bail!("That spreadsheet is empty");
    }
    Ok(parse_spreadsheet_text(&text))
}

pub fn import_template_csv() -> String {
    let mut lines = vec![IMPORT_TEMPLATE_HEADERS.join(",")];
    lines.push("5555550100,44,Ann,Driver,101,ABC1234,".into());
    lines.push(",,,,,,".into());
    lines.join("\n")
}

// ---------------------------------------------------------------------------
// Merge
// ---------------------------------------------------------------------------

fn prefer_text(current: &Option<String>, incoming: &Option<String>) -> Option<String> {
    match incoming.as_deref().map(str::trim).filter(|value| !value.is_empty()) {
        Some(value) => Some(value.to_string()),
        None => current.clone(),
    }
}

pub fn find_matching_driver(drivers: &[StoredDriver], incoming: &StoredDriver) -> Option<usize> {
    if let Some(index) =
        drivers.iter().position(|driver| phones_look_equal(&driver.phone_number, &incoming.phone_number))
    {
        return Some(index);
    }
    let number = incoming.driver_number.as_deref().unwrap_or("");
    if number.trim().is_empty() {
        return None;
    }
    drivers.iter().position(|driver| driver_numbers_look_equal(driver.driver_number.as_deref().unwrap_or(""), number))
}

pub fn merge_assets(current: &[StoredAsset], incoming: &[StoredAsset]) -> Vec<StoredAsset> {
    let mut merged = current.to_vec();
    let mut seen: Vec<String> = merged.iter().map(StoredAsset::merge_key).collect();
    for asset in incoming {
        let key = asset.merge_key();
        if !seen.contains(&key) {
            seen.push(key);
            merged.push(asset.clone());
        }
    }
    merged
}

pub fn apply_incoming(current: &StoredDriver, incoming: &StoredDriver) -> StoredDriver {
    let incoming_name = Some(incoming.name.clone());
    let current_name = Some(current.name.clone());
    StoredDriver {
        phone_number: if incoming.phone_number.trim().is_empty() {
            current.phone_number.clone()
        } else {
            incoming.phone_number.trim().to_string()
        },
        driver_number: prefer_text(&current.driver_number, &incoming.driver_number),
        first_name: prefer_text(&current.first_name, &incoming.first_name),
        last_name: prefer_text(&current.last_name, &incoming.last_name),
        name: prefer_text(&current_name, &incoming_name)
            .filter(|n| !n.is_empty())
            .unwrap_or_else(|| current.name.clone()),
        truck_number: prefer_text(&current.truck_number, &incoming.truck_number),
        truck_plate: prefer_text(&current.truck_plate, &incoming.truck_plate),
        partner_number: prefer_text(&current.partner_number, &incoming.partner_number),
        assets: merge_assets(&current.assets, &incoming.assets),
        ..current.clone()
    }
}

pub fn drivers_look_equal(left: &StoredDriver, right: &StoredDriver) -> bool {
    let keys = |driver: &StoredDriver| {
        let mut keys: Vec<String> = driver.assets.iter().map(StoredAsset::merge_key).collect();
        keys.sort();
        keys
    };
    let text = |value: &Option<String>| value.clone().unwrap_or_default();
    phones_look_equal(&left.phone_number, &right.phone_number)
        && text(&left.driver_number) == text(&right.driver_number)
        && text(&left.first_name) == text(&right.first_name)
        && text(&left.last_name) == text(&right.last_name)
        && left.name == right.name
        && text(&left.truck_number) == text(&right.truck_number)
        && text(&left.truck_plate) == text(&right.truck_plate)
        && text(&left.partner_number) == text(&right.partner_number)
        && keys(left) == keys(right)
}

pub fn collapse_duplicates(drivers: &[StoredDriver]) -> Vec<StoredDriver> {
    let mut result: Vec<StoredDriver> = Vec::new();
    for driver in drivers {
        match find_matching_driver(&result, driver) {
            None => result.push(driver.clone()),
            Some(index) => result[index] = apply_incoming(&result[index], driver),
        }
    }
    result
}

fn merge_into(existing: &[StoredDriver], incoming: Vec<StoredDriver>) -> (Vec<StoredDriver>, MergeSummary) {
    let mut drivers = collapse_duplicates(existing);
    let mut summary = MergeSummary::default();
    for source in incoming {
        match find_matching_driver(&drivers, &source) {
            None => {
                drivers.push(source);
                summary.added += 1;
            }
            Some(index) => {
                let next = apply_incoming(&drivers[index], &source);
                if drivers_look_equal(&drivers[index], &next) {
                    summary.unchanged += 1;
                } else {
                    drivers[index] = next;
                    summary.updated += 1;
                }
            }
        }
    }
    (collapse_duplicates(&drivers), summary)
}

pub fn merge_import_rows(existing: &[StoredDriver], rows: &[ImportRow]) -> (Vec<StoredDriver>, MergeSummary) {
    let now = now_iso();
    let incoming = rows
        .iter()
        .map(|row| StoredDriver {
            phone_number: row.phone_number.clone(),
            user_id: new_id(),
            driver_number: Some(row.driver_number.clone()),
            first_name: Some(row.first_name.clone()),
            last_name: Some(row.last_name.clone()),
            name: if row.name.is_empty() { row.phone_number.clone() } else { row.name.clone() },
            truck_number: row.truck_number.clone(),
            truck_plate: row.truck_plate.clone(),
            partner_number: row.partner_number.clone(),
            created_at: now.clone(),
            created_by: "local".into(),
            assets: Vec::new(),
            extra: Default::default(),
        })
        .collect();
    merge_into(existing, incoming)
}

pub fn merge_shared(existing: &[StoredDriver], incoming: &[StoredDriver]) -> (Vec<StoredDriver>, MergeSummary) {
    let now = now_iso();
    let incoming = collapse_duplicates(incoming)
        .into_iter()
        .map(|mut driver| {
            if driver.user_id.is_empty() {
                driver.user_id = new_id();
            }
            if driver.created_at.is_empty() {
                driver.created_at = now.clone();
            }
            if driver.created_by.is_empty() {
                driver.created_by = "local".into();
            }
            driver
        })
        .collect();
    merge_into(existing, incoming)
}

// ---------------------------------------------------------------------------
// Shared driver files and CSV export
// ---------------------------------------------------------------------------

fn parse_shared_driver(value: &Value) -> Option<StoredDriver> {
    let mut driver: StoredDriver = serde_json::from_value(value.clone()).ok()?;
    driver.phone_number = normalize_phone_number(&driver.phone_number).ok()?;
    driver.assets.retain(|asset| !asset.id.is_empty() && (asset.is_initials() || asset.is_signature()));
    if driver.user_id.is_empty() {
        driver.user_id = driver.phone_number.clone();
    }
    if driver.name.is_empty() {
        driver.name = driver.phone_number.clone();
    }
    Some(driver)
}

/// Reads a shared driver file (or a whole Driver.ohho96).
pub fn parse_shared_driver_file(raw: &str) -> Result<Vec<StoredDriver>> {
    let parsed: Value = serde_json::from_str(raw).map_err(|_| anyhow!("This file is not a shared driver file"))?;
    let record = parsed.as_object().ok_or_else(|| anyhow!("This file is not a shared driver file"))?;
    if matches!(record.get("kind").and_then(Value::as_str), Some("script" | "script-share")) {
        bail!("This is a script file. Import it on Scripts.");
    }
    let drivers: Vec<StoredDriver> = record
        .get("drivers")
        .and_then(Value::as_array)
        .ok_or_else(|| anyhow!("This file has no drivers"))?
        .iter()
        .filter_map(parse_shared_driver)
        .collect();
    if drivers.is_empty() {
        bail!("This file has no drivers");
    }
    Ok(drivers)
}

pub fn serialize_driver_share(drivers: &[StoredDriver]) -> String {
    crate::model::to_pretty_json(&serde_json::json!({ "version": 1, "kind": DRIVER_SHARE_KIND, "drivers": drivers }))
}

pub fn drivers_to_csv(drivers: &[StoredDriver]) -> String {
    let header = "phoneNumber,driverNumber,firstName,lastName,name,truckNumber,truckPlate,partnerNumber,initialsCount,signatureCount";
    let quote = |value: &str| format!("\"{}\"", value.replace('"', "\"\""));
    let mut lines = vec![header.to_string()];
    for driver in drivers {
        let parts =
            crate::names::driver_name_parts(&driver.name, driver.first_name.as_deref(), driver.last_name.as_deref());
        let initials = driver.assets.iter().filter(|a| a.kind == "initials").count();
        let signatures = driver.assets.iter().filter(|a| a.kind == "signature").count();
        let cells = [
            driver.phone_number.clone(),
            driver.driver_number.clone().unwrap_or_default(),
            driver.first_name.clone().unwrap_or_default(),
            driver.last_name.clone().unwrap_or_default(),
            parts.name,
            driver.truck_number.clone().unwrap_or_default(),
            driver.truck_plate.clone().unwrap_or_default(),
            driver.partner_number.clone().unwrap_or_default(),
            initials.to_string(),
            signatures.to_string(),
        ];
        lines.push(cells.iter().map(|cell| quote(cell)).collect::<Vec<_>>().join(","));
    }
    lines.join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn grid(text: &str) -> Vec<Vec<String>> {
        parse_spreadsheet_text(text)
    }

    #[test]
    fn imports_with_header_aliases_and_skips_bad_rows() {
        let (rows, skipped) = parse_import_grid(&grid(
            "Cell Phone,Unit #,Driver Name,Tractor\n(555) 555-0100,44,Ann Driver,x\n123,45,Bad Phone,\n5555550101,,No Number,\n5555550100,44,Ann Updated,",
        ))
        .unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].first_name, "Ann");
        assert_eq!(rows[0].last_name, "Updated");
        assert_eq!(rows[0].phone_number, "+15555550100");
        assert_eq!(skipped.len(), 2);
        assert_eq!(skipped[0].row, 3);
        assert_eq!(skipped[1].reason, "missing driver number");
    }

    #[test]
    fn imports_positional_without_header() {
        let (rows, _) = parse_import_grid(&grid("5555550100,44,Ann,Driver,101,ABC1234,")).unwrap();
        assert_eq!(rows[0].truck_plate.as_deref(), Some("ABC1234"));
        assert_eq!(rows[0].partner_number, None);
    }

    #[test]
    fn merge_updates_and_counts() {
        let (rows, _) = parse_import_grid(&grid("phone,driver #,first,last\n5555550100,44,Ann,Driver")).unwrap();
        let (drivers, summary) = merge_import_rows(&[], &rows);
        assert_eq!(summary.added, 1);
        let (again, summary) = merge_import_rows(&drivers, &rows);
        assert_eq!(again.len(), 1);
        assert_eq!(summary.unchanged, 1);
        let (rows2, _) =
            parse_import_grid(&grid("phone,driver #,first,last,truck\n555-555-0100,44,Ann,Driver,77")).unwrap();
        let (updated, summary) = merge_import_rows(&again, &rows2);
        assert_eq!(summary.updated, 1);
        assert_eq!(updated[0].truck_number.as_deref(), Some("77"));
        assert!(summary.message().starts_with("Saved to Driver.ohho96 (updated 1)"));
    }

    #[test]
    fn shared_file_round_trip_and_script_guard() {
        let (drivers, _) = merge_import_rows(&[], &parse_import_grid(&grid("5555550100,44,Ann,Driver")).unwrap().0);
        let raw = serialize_driver_share(&drivers);
        let parsed = parse_shared_driver_file(&raw).unwrap();
        assert_eq!(parsed[0].driver_number.as_deref(), Some("44"));
        assert!(parse_shared_driver_file(r#"{"kind":"script-share"}"#).unwrap_err().to_string().contains("Scripts"));
    }

    #[test]
    fn csv_export_quotes() {
        let driver =
            StoredDriver { phone_number: "+15555550100".into(), name: "Ann \"A\" Driver".into(), ..Default::default() };
        let csv = drivers_to_csv(&[driver]);
        assert!(csv.lines().nth(1).unwrap().contains("\"Ann \"\"A\"\" Driver\""));
    }
}
