//! On-disk data formats shared with the web app.
//!
//! Every struct keeps unknown keys in `extra`, so a file written by a newer
//! version (web or desktop) survives a round trip through this one.

use std::collections::BTreeMap;
use std::fmt;

use serde::de::{self, Deserializer, Visitor};
use serde::{Deserialize, Serialize, Serializer};
use serde_json::{Map, Value};

pub const FILE_VERSION: u32 = 1;
pub const APP_FOLDER_NAME: &str = "ohho96";
pub const DRIVERS_FILENAME: &str = "Driver.ohho96";
pub const DRIVERS_LEGACY_FILENAME: &str = "drivers.ohho";
pub const DOC_FOLDER_NAME: &str = "doc";
pub const SCRIPTS_FOLDER_NAME: &str = "scripts";
pub const OUT_FOLDER_NAME: &str = "out";
pub const DOC_CATALOG_FILENAME: &str = "doc.ohho96";
pub const SCRIPT_FILE_EXTENSION: &str = "ohho96";
pub const SCRIPT_SHARE_EXTENSION: &str = ".script.ohho96";
pub const SCRIPT_SHARE_KIND: &str = "script-share";
pub const DRIVER_SHARE_KIND: &str = "driver-share";

pub fn now_iso() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

pub fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

// ---------------------------------------------------------------------------
// Slot kinds and people
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum SlotKind {
    Signature,
    Initials,
    Name,
    FirstName,
    LastName,
    Date,
    Reference,
    Location,
    Phone,
    DriverNumber,
    TruckNumber,
    TruckPlate,
    PartnerNumber,
    Text,
    Prefill,
    /// A kind written by a newer version. Kept so saving doesn't lose it.
    Unknown(String),
}

impl SlotKind {
    pub const ALL: [SlotKind; 15] = [
        SlotKind::Signature,
        SlotKind::Initials,
        SlotKind::Name,
        SlotKind::FirstName,
        SlotKind::LastName,
        SlotKind::Date,
        SlotKind::Reference,
        SlotKind::Location,
        SlotKind::Phone,
        SlotKind::DriverNumber,
        SlotKind::TruckNumber,
        SlotKind::TruckPlate,
        SlotKind::PartnerNumber,
        SlotKind::Text,
        SlotKind::Prefill,
    ];

    pub fn as_str(&self) -> &str {
        match self {
            SlotKind::Signature => "signature",
            SlotKind::Initials => "initials",
            SlotKind::Name => "name",
            SlotKind::FirstName => "firstName",
            SlotKind::LastName => "lastName",
            SlotKind::Date => "date",
            SlotKind::Reference => "reference",
            SlotKind::Location => "location",
            SlotKind::Phone => "phone",
            SlotKind::DriverNumber => "driverNumber",
            SlotKind::TruckNumber => "truckNumber",
            SlotKind::TruckPlate => "truckPlate",
            SlotKind::PartnerNumber => "partnerNumber",
            SlotKind::Text => "text",
            SlotKind::Prefill => "prefill",
            SlotKind::Unknown(raw) => raw,
        }
    }

    pub fn parse(raw: &str) -> SlotKind {
        SlotKind::ALL
            .iter()
            .find(|kind| kind.as_str() == raw)
            .cloned()
            .unwrap_or_else(|| SlotKind::Unknown(raw.to_string()))
    }

    pub fn is_known(&self) -> bool {
        !matches!(self, SlotKind::Unknown(_))
    }

    pub fn is_sign(&self) -> bool {
        matches!(self, SlotKind::Signature | SlotKind::Initials)
    }
}

impl fmt::Display for SlotKind {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

impl Serialize for SlotKind {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(self.as_str())
    }
}

impl<'de> Deserialize<'de> for SlotKind {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let raw = String::deserialize(deserializer)?;
        Ok(SlotKind::parse(&raw))
    }
}

/// How many drivers a load can have (stored 0–4, shown as Driver 1–5).
pub const MAX_DRIVERS: u8 = 5;

/// Who fills a box.
/// - `Driver(0..=4)`: looked up from the Drivers list by Driver # (or phone).
/// - `Office`: the dispatcher / CSR types it on Fill.
/// - `Party(name)`: another party (Shipper, Consignee, a custom name…), typed on Fill.
///
/// Stored as `driverIndex`: a number for drivers, `"office"`, or `"party:<name>"`.
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Person {
    Driver(u8),
    Office,
    Party(String),
}

impl Person {
    pub fn drivers() -> impl Iterator<Item = Person> {
        (0..MAX_DRIVERS).map(Person::Driver)
    }

    /// A named party; the name is tidied so it is safe inside column keys.
    pub fn party(name: &str) -> Person {
        let name = name.replace("::", ":").split_whitespace().collect::<Vec<_>>().join(" ");
        if name.is_empty() || name.eq_ignore_ascii_case("office") { Person::Office } else { Person::Party(name) }
    }

    pub fn driver_index(&self) -> Option<u8> {
        match self {
            Person::Driver(index) => Some(*index),
            _ => None,
        }
    }

    pub fn is_driver(&self) -> bool {
        matches!(self, Person::Driver(_))
    }

    /// The person part of a column key ("0", "office", "party:Shipper").
    pub fn key_part(&self) -> String {
        match self {
            Person::Driver(index) => index.to_string(),
            Person::Office => "office".to_string(),
            Person::Party(name) => format!("party:{name}"),
        }
    }

    fn from_index(value: f64) -> Person {
        if value.fract() == 0.0 && (0.0..f64::from(MAX_DRIVERS)).contains(&value) {
            Person::Driver(value as u8)
        } else {
            Person::Office
        }
    }

    fn from_text(value: &str) -> Person {
        match value.trim().strip_prefix("party:") {
            Some(name) => Person::party(name),
            None => Person::Office,
        }
    }
}

impl Serialize for Person {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Person::Driver(index) => serializer.serialize_u8(*index),
            Person::Office | Person::Party(_) => serializer.serialize_str(&self.key_part()),
        }
    }
}

impl<'de> Deserialize<'de> for Person {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct PersonVisitor;
        impl Visitor<'_> for PersonVisitor {
            type Value = Person;
            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("0-4, \"office\" or \"party:<name>\"")
            }
            fn visit_u64<E: de::Error>(self, value: u64) -> Result<Person, E> {
                Ok(Person::from_index(value as f64))
            }
            fn visit_i64<E: de::Error>(self, value: i64) -> Result<Person, E> {
                Ok(Person::from_index(value as f64))
            }
            fn visit_f64<E: de::Error>(self, value: f64) -> Result<Person, E> {
                Ok(Person::from_index(value))
            }
            fn visit_str<E: de::Error>(self, value: &str) -> Result<Person, E> {
                Ok(Person::from_text(value))
            }
            fn visit_unit<E: de::Error>(self) -> Result<Person, E> {
                Ok(Person::Office)
            }
        }
        deserializer.deserialize_any(PersonVisitor)
    }
}

// ---------------------------------------------------------------------------
// Scripts
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScriptSlot {
    pub id: String,
    pub kind: SlotKind,
    /// 1-based page number.
    pub page: u32,
    /// PDF points (or image pixels for JPG templates), origin top-left.
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(default, rename = "ref", skip_serializing_if = "Option::is_none")]
    pub reference: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub driver_index: Option<Person>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prefill: Option<String>,
    /// Driver box typed on Fill instead of filled from the Drivers list.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub type_on_fill: bool,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

impl ScriptSlot {
    pub fn new(kind: SlotKind, page: u32, x: f64, y: f64, width: f64, height: f64, person: Person) -> Self {
        ScriptSlot {
            id: new_id(),
            kind,
            page,
            x,
            y,
            width,
            height,
            label: None,
            reference: None,
            driver_index: Some(person),
            prefill: None,
            type_on_fill: false,
            extra: Map::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredScript {
    #[serde(default = "default_version")]
    pub version: u32,
    #[serde(default = "script_kind")]
    pub kind: String,
    pub script_id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub document_id: String,
    #[serde(default)]
    pub slots: Vec<ScriptSlot>,
    #[serde(default = "now_iso")]
    pub created_at: String,
    #[serde(default)]
    pub created_by: String,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

fn default_version() -> u32 {
    FILE_VERSION
}

fn script_kind() -> String {
    "script".to_string()
}

pub fn parse_stored_script(raw: &str) -> anyhow::Result<StoredScript> {
    let script: StoredScript = serde_json::from_str(raw).map_err(|_| anyhow::anyhow!("Invalid script file format"))?;
    if script.kind != "script" || script.script_id.is_empty() {
        anyhow::bail!("Invalid script file format");
    }
    Ok(script)
}

pub fn serialize_stored_script(script: &StoredScript) -> String {
    let mut copy = script.clone();
    copy.version = FILE_VERSION;
    copy.kind = "script".to_string();
    to_pretty_json(&copy)
}

// ---------------------------------------------------------------------------
// Template catalog
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredDocument {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    pub file_name: String,
    #[serde(default)]
    pub content_type: String,
    #[serde(default = "now_iso")]
    pub created_at: String,
    #[serde(default)]
    pub created_by: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_document_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub script_id: Option<String>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

impl StoredDocument {
    pub fn is_pdf(&self) -> bool {
        extension_of(&self.file_name) == "pdf" || self.content_type.contains("pdf")
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocCatalog {
    #[serde(default = "default_version")]
    pub version: u32,
    #[serde(default = "now_iso")]
    pub updated_at: String,
    pub items: Vec<StoredDocument>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

impl Default for DocCatalog {
    fn default() -> Self {
        DocCatalog { version: FILE_VERSION, updated_at: now_iso(), items: Vec::new(), extra: Map::new() }
    }
}

pub fn parse_doc_catalog(raw: &str) -> anyhow::Result<DocCatalog> {
    serde_json::from_str(raw).map_err(|_| anyhow::anyhow!("Invalid doc catalog format"))
}

pub fn serialize_doc_catalog(catalog: &DocCatalog) -> String {
    let mut copy = catalog.clone();
    copy.version = FILE_VERSION;
    copy.updated_at = now_iso();
    to_pretty_json(&copy)
}

// ---------------------------------------------------------------------------
// Drivers and fill sheets (Driver.ohho96)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredAsset {
    #[serde(default)]
    pub id: String,
    /// "signature" or "initials".
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image_data_url: Option<String>,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub created_by: String,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

impl StoredAsset {
    pub fn initials(value: &str) -> Self {
        StoredAsset {
            id: new_id(),
            kind: "initials".into(),
            label: "Initials".into(),
            value: Some(value.to_string()),
            image_data_url: None,
            created_at: now_iso(),
            created_by: "local".into(),
            extra: Map::new(),
        }
    }

    pub fn signature(image_data_url: String) -> Self {
        StoredAsset {
            id: new_id(),
            kind: "signature".into(),
            label: "Signature".into(),
            value: None,
            image_data_url: Some(image_data_url),
            created_at: now_iso(),
            created_by: "local".into(),
            extra: Map::new(),
        }
    }

    pub fn is_initials(&self) -> bool {
        self.kind == "initials" && self.value.is_some()
    }

    pub fn is_signature(&self) -> bool {
        self.kind == "signature" && self.image_data_url.is_some()
    }

    /// Identity used when merging asset lists (same rule as the web app).
    pub fn merge_key(&self) -> String {
        if self.kind == "initials" {
            format!("initials:{}", self.value.clone().unwrap_or_default())
        } else {
            format!("signature:{}", self.image_data_url.clone().unwrap_or_default())
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct StoredDriver {
    #[serde(default)]
    pub phone_number: String,
    #[serde(default)]
    pub user_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub driver_number: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub first_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_name: Option<String>,
    #[serde(default)]
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub truck_number: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub truck_plate: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub partner_number: Option<String>,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub created_by: String,
    #[serde(default)]
    pub assets: Vec<StoredAsset>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

impl StoredDriver {
    pub fn initials_value(&self) -> Option<String> {
        self.assets.iter().find(|asset| asset.is_initials()).and_then(|asset| asset.value.clone())
    }

    pub fn signature_data_url(&self) -> Option<&str> {
        self.assets.iter().find(|asset| asset.is_signature()).and_then(|asset| asset.image_data_url.as_deref())
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FillRow {
    pub id: String,
    #[serde(default, deserialize_with = "string_values")]
    pub values: BTreeMap<String, String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FillSheet {
    pub script_id: String,
    #[serde(default)]
    pub rows: Vec<FillRow>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriverFile {
    #[serde(default = "default_version")]
    pub version: u32,
    #[serde(default = "now_iso")]
    pub updated_at: String,
    pub drivers: Vec<StoredDriver>,
    #[serde(default)]
    pub fill_script_id: String,
    #[serde(default, deserialize_with = "lenient_fill_sheets")]
    pub fills: Vec<FillSheet>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

impl Default for DriverFile {
    fn default() -> Self {
        DriverFile {
            version: FILE_VERSION,
            updated_at: now_iso(),
            drivers: Vec::new(),
            fill_script_id: String::new(),
            fills: Vec::new(),
            extra: Map::new(),
        }
    }
}

pub fn parse_driver_file(raw: &str) -> anyhow::Result<DriverFile> {
    serde_json::from_str(raw).map_err(|_| anyhow::anyhow!("Invalid .ohho file format"))
}

pub fn serialize_driver_file(file: &DriverFile) -> String {
    let mut copy = file.clone();
    copy.version = FILE_VERSION;
    copy.updated_at = now_iso();
    to_pretty_json(&copy)
}

/// Keeps only string values, like `parseStringRecord` in the web app.
fn string_values<'de, D: Deserializer<'de>>(deserializer: D) -> Result<BTreeMap<String, String>, D::Error> {
    let value = Value::deserialize(deserializer)?;
    let mut out = BTreeMap::new();
    if let Value::Object(map) = value {
        for (key, item) in map {
            if let Value::String(text) = item {
                out.insert(key, text);
            }
        }
    }
    Ok(out)
}

/// Drops malformed sheets/rows instead of failing the whole file.
fn lenient_fill_sheets<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Vec<FillSheet>, D::Error> {
    let value = Value::deserialize(deserializer)?;
    let Value::Array(items) = value else { return Ok(Vec::new()) };
    let mut sheets = Vec::new();
    for item in items {
        let Some(record) = item.as_object() else { continue };
        let Some(script_id) = record.get("scriptId").and_then(Value::as_str).filter(|id| !id.is_empty()) else {
            continue;
        };
        let rows = record
            .get("rows")
            .and_then(Value::as_array)
            .map(|rows| {
                rows.iter()
                    .filter_map(|row| {
                        let id = row.get("id")?.as_str().filter(|id| !id.is_empty())?;
                        let values = row
                            .get("values")
                            .and_then(Value::as_object)
                            .map(|map| {
                                map.iter()
                                    .filter_map(|(key, value)| {
                                        value.as_str().map(|text| (key.clone(), text.to_string()))
                                    })
                                    .collect()
                            })
                            .unwrap_or_default();
                        Some(FillRow { id: id.to_string(), values })
                    })
                    .collect()
            })
            .unwrap_or_default();
        sheets.push(FillSheet { script_id: script_id.to_string(), rows });
    }
    Ok(sheets)
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

pub fn to_pretty_json<T: Serialize>(value: &T) -> String {
    serde_json::to_string_pretty(value).expect("in-memory data always serializes")
}

pub fn extension_of(file_name: &str) -> String {
    match file_name.rfind('.') {
        Some(dot) => file_name[dot + 1..].to_lowercase(),
        None => String::new(),
    }
}

/// Same rule as the web app: keep `[A-Za-z0-9._-]`, collapse the rest to `-`.
pub fn sanitize_file_name(file_name: &str) -> String {
    let trimmed = file_name.trim();
    let source = if trimmed.is_empty() { "file" } else { trimmed };
    let mut out = String::with_capacity(source.len());
    let mut in_run = false;
    for ch in source.chars() {
        if ch.is_ascii_alphanumeric() || ch == '.' || ch == '_' || ch == '-' {
            out.push(ch);
            in_run = false;
        } else if !in_run {
            out.push('-');
            in_run = true;
        }
    }
    let cleaned = out.trim_matches('-').to_string();
    if cleaned.is_empty() { "file".to_string() } else { cleaned }
}

pub fn content_type_for(file_name: &str) -> &'static str {
    match extension_of(file_name).as_str() {
        "pdf" => "application/pdf",
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slot_round_trip_keeps_unknown_fields_and_kinds() {
        let raw = r#"{"id":"a","kind":"chassisNumber","page":1,"x":1.5,"y":2,"width":3,"height":4,"driverIndex":"office","ref":"r1","future":true}"#;
        let slot: ScriptSlot = serde_json::from_str(raw).unwrap();
        assert_eq!(slot.kind, SlotKind::Unknown("chassisNumber".into()));
        assert_eq!(slot.driver_index, Some(Person::Office));
        assert_eq!(slot.reference.as_deref(), Some("r1"));
        let back = serde_json::to_value(&slot).unwrap();
        assert_eq!(back["kind"], "chassisNumber");
        assert_eq!(back["future"], true);
        assert_eq!(back["ref"], "r1");
    }

    #[test]
    fn person_parses_numbers_and_office() {
        let slot: ScriptSlot = serde_json::from_str(
            r#"{"id":"a","kind":"name","page":1,"x":0,"y":0,"width":1,"height":1,"driverIndex":2}"#,
        )
        .unwrap();
        assert_eq!(slot.driver_index, Some(Person::Driver(2)));
        assert_eq!(serde_json::to_value(Person::Driver(1)).unwrap(), 1);
        assert_eq!(serde_json::to_value(Person::Office).unwrap(), "office");
    }

    #[test]
    fn person_handles_five_drivers_parties_and_type_on_fill() {
        let parse = |value: &str| -> Option<Person> {
            let raw = format!(
                r#"{{"id":"a","kind":"name","page":1,"x":0,"y":0,"width":1,"height":1,"driverIndex":{value}}}"#
            );
            serde_json::from_str::<ScriptSlot>(&raw).unwrap().driver_index
        };
        assert_eq!(parse("4"), Some(Person::Driver(4)));
        assert_eq!(parse("5"), Some(Person::Office));
        assert_eq!(parse(r#""party:Shipper""#), Some(Person::Party("Shipper".into())));
        assert_eq!(parse(r#""party:  Lumper   crew ""#), Some(Person::Party("Lumper crew".into())));
        assert_eq!(parse(r#""party:""#), Some(Person::Office));
        assert_eq!(parse(r#""somethingElse""#), Some(Person::Office));
        assert_eq!(serde_json::to_value(Person::party("Consignee")).unwrap(), "party:Consignee");
        assert_eq!(Person::party("a::b").key_part(), "party:a:b");

        let mut slot = ScriptSlot::new(SlotKind::Name, 1, 0.0, 0.0, 1.0, 1.0, Person::Driver(3));
        assert!(serde_json::to_value(&slot).unwrap().get("typeOnFill").is_none());
        slot.type_on_fill = true;
        let back = serde_json::to_value(&slot).unwrap();
        assert_eq!(back["typeOnFill"], true);
        assert_eq!(back["driverIndex"], 3);
    }

    #[test]
    fn driver_file_drops_bad_fill_rows_and_non_string_values() {
        let raw = r#"{"drivers":[{"phoneNumber":"+15555550100","name":"Ann Driver","assets":[]}],
            "fills":[{"scriptId":"s","rows":[{"id":"r","values":{"a":"1","b":2}},{"values":{}}]},{"rows":[]}]}"#;
        let file = parse_driver_file(raw).unwrap();
        assert_eq!(file.fills.len(), 1);
        assert_eq!(file.fills[0].rows.len(), 1);
        assert_eq!(file.fills[0].rows[0].values.get("a").map(String::as_str), Some("1"));
        assert!(!file.fills[0].rows[0].values.contains_key("b"));
    }

    #[test]
    fn driver_file_requires_drivers_array() {
        assert!(parse_driver_file(r#"{"fills":[]}"#).is_err());
    }

    #[test]
    fn script_requires_kind_and_id() {
        assert!(parse_stored_script(r#"{"kind":"script","scriptId":"x","slots":[]}"#).is_ok());
        assert!(parse_stored_script(r#"{"kind":"other","scriptId":"x"}"#).is_err());
        assert!(parse_stored_script(r#"{"kind":"script","scriptId":""}"#).is_err());
    }

    #[test]
    fn sanitize_matches_web_rule() {
        assert_eq!(sanitize_file_name("  BOL #12 / Long Beach "), "BOL-12-Long-Beach");
        assert_eq!(sanitize_file_name("***"), "file");
        assert_eq!(sanitize_file_name(""), "file");
        assert_eq!(sanitize_file_name("a.pdf"), "a.pdf");
    }
}
