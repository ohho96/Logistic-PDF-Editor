//! Field labels, grouping and default values (ported from script-fields.ts).

use std::collections::BTreeMap;

use crate::model::{MAX_DRIVERS, Person, ScriptSlot, SlotKind, StoredDriver, sanitize_file_name};
use crate::names::{sign_initials, sign_name_parts, split_driver_name};

pub const DEFAULT_SIGN_FONT: &str = "dancing-script";

/// Signature fonts. Ids match the web app so saved choices carry over.
pub const SIGN_FONTS: [(&str, &str); 7] = [
    ("dancing-script", "Dancing Script"),
    ("great-vibes", "Great Vibes"),
    ("allura", "Allura"),
    ("pacifico", "Pacifico"),
    ("georgia", "Serif (Georgia style)"),
    ("times", "Serif (Times style)"),
    ("arial", "Sans (Arial style)"),
];

pub fn kind_label(kind: &SlotKind) -> &str {
    match kind {
        SlotKind::Signature => "Signature",
        SlotKind::Initials => "Initials",
        SlotKind::Name => "Name",
        SlotKind::FirstName => "First name",
        SlotKind::LastName => "Last name",
        SlotKind::Date => "Date",
        SlotKind::Reference => "Reference",
        SlotKind::Location => "Location",
        SlotKind::Phone => "Phone",
        SlotKind::DriverNumber => "Driver #",
        SlotKind::TruckNumber => "Truck #",
        SlotKind::TruckPlate => "Plate",
        SlotKind::PartnerNumber => "Partner #",
        SlotKind::Text => "Other",
        SlotKind::Prefill => "Pre-filled",
        SlotKind::Unknown(raw) => raw,
    }
}

pub fn kind_hint(kind: &SlotKind) -> &'static str {
    match kind {
        SlotKind::Reference => "Container, load #, booking #…",
        SlotKind::Location => "City, yard, address…",
        SlotKind::Signature | SlotKind::Initials => "Type the name to sign",
        _ => "Enter value",
    }
}

/// Field tools shown in the Scripts editor, in toolbar order.
pub const TOOLBAR_KINDS: [SlotKind; 14] = [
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
    SlotKind::Text,
    SlotKind::Prefill,
];

const KEYWORD_KIND_ORDER: [SlotKind; 11] = [
    SlotKind::Reference,
    SlotKind::Location,
    SlotKind::Name,
    SlotKind::FirstName,
    SlotKind::LastName,
    SlotKind::DriverNumber,
    SlotKind::Phone,
    SlotKind::TruckNumber,
    SlotKind::TruckPlate,
    SlotKind::PartnerNumber,
    SlotKind::Text,
];

pub fn is_driver_owned(kind: &SlotKind) -> bool {
    matches!(
        kind,
        SlotKind::Signature
            | SlotKind::Initials
            | SlotKind::Name
            | SlotKind::FirstName
            | SlotKind::LastName
            | SlotKind::Phone
            | SlotKind::DriverNumber
    )
}

pub fn default_person_for(kind: &SlotKind) -> Person {
    if is_driver_owned(kind) { Person::Driver(0) } else { Person::Office }
}

/// Parties offered in the pickers; any other name can be typed as a custom party.
pub const PARTY_PRESETS: [&str; 7] =
    ["Shipper", "Consignee", "Receiver", "Dispatcher", "Other 1", "Other 2", "Other 3"];

pub fn slot_person(slot: &ScriptSlot) -> Person {
    match &slot.driver_index {
        Some(Person::Driver(index)) if *index < MAX_DRIVERS => Person::Driver(*index),
        Some(Person::Party(name)) => Person::party(name),
        _ => Person::Office,
    }
}

/// Every person offered in the pickers, in order: drivers, office, preset parties.
pub fn person_choices() -> Vec<Person> {
    Person::drivers().chain([Person::Office]).chain(PARTY_PRESETS.iter().map(|name| Person::party(name))).collect()
}

/// Drivers are shown 1-based ("Driver 1") but stored 0-based, like the web app.
pub fn person_label(person: &Person) -> String {
    match person {
        Person::Office => "Office".into(),
        Person::Driver(index) => format!("Driver {}", index + 1),
        Person::Party(name) => name.clone(),
    }
}

pub fn person_option_label(person: &Person) -> String {
    match person {
        Person::Office => "Office (dispatcher / CSR)".into(),
        Person::Driver(index) => format!("Driver {} (from Drivers list)", index + 1),
        Person::Party(name) => format!("{name} (type on Fill)"),
    }
}

pub fn placement_label(kind: &SlotKind, person: &Person) -> String {
    if *kind == SlotKind::DriverNumber && person.is_driver() {
        return format!("{} #", person_label(person));
    }
    format!("{} {}", person_label(person), kind_label(kind))
}

/// The label the web app generated ("Driver 0 Name"); still matched on paste.
pub fn legacy_placement_label(kind: &SlotKind, person: &Person) -> String {
    match person {
        Person::Driver(index) => format!("Driver {index} {}", kind_label(kind)),
        _ => placement_label(kind, person),
    }
}

pub fn slot_reference(slot: &ScriptSlot) -> String {
    slot.reference.as_deref().unwrap_or("").trim().to_string()
}

pub fn slot_prefill(slot: &ScriptSlot) -> String {
    slot.prefill.as_deref().unwrap_or("").trim().to_string()
}

/// A column name the user typed in the Scripts editor (so it can match a TMS
/// export header). The web app stored an automatic placement label in the same
/// field, so that value doesn't count as custom.
pub fn custom_label(slot: &ScriptSlot) -> Option<String> {
    let label = slot.label.as_deref()?.trim();
    let person = slot_person(slot);
    if label.is_empty()
        || label == placement_label(&slot.kind, &person)
        || label == legacy_placement_label(&slot.kind, &person)
    {
        return None;
    }
    Some(label.to_string())
}

/// Column / input label for a box. A custom column name wins.
pub fn slot_display_label(slot: &ScriptSlot) -> String {
    if let Some(label) = custom_label(slot) {
        return label;
    }
    if slot.kind == SlotKind::Prefill {
        let value = slot_prefill(slot);
        return if value.is_empty() { "Pre-filled".into() } else { value };
    }
    let value = slot_prefill(slot);
    let base = placement_label(&slot.kind, &slot_person(slot));
    if value.is_empty() { base } else { format!("{base}: {value}") }
}

pub fn slot_group_key(slot: &ScriptSlot) -> String {
    format!("{}::{}::{}", slot.kind.as_str(), slot_person(slot).key_part(), slot_reference(slot))
}

#[derive(Debug, Clone)]
pub struct InputGroup {
    pub key: String,
    pub reference: String,
    pub kind: SlotKind,
    pub person: Person,
    pub slots: Vec<ScriptSlot>,
}

/// Driver boxes in this group are typed on Fill, not filled from the Drivers list.
pub fn group_types_on_fill(group: &InputGroup) -> bool {
    group.slots.iter().any(|slot| slot.type_on_fill)
}

impl InputGroup {
    pub fn prefill(&self) -> String {
        self.slots.iter().map(slot_prefill).find(|value| !value.is_empty()).unwrap_or_default()
    }

    pub fn is_prefill(&self) -> bool {
        self.kind == SlotKind::Prefill || !self.prefill().is_empty()
    }
}

/// Boxes that share kind + person + reference are typed once.
pub fn group_slots(slots: &[ScriptSlot]) -> Vec<InputGroup> {
    let mut groups: Vec<InputGroup> = Vec::new();
    for slot in slots {
        let key = slot_group_key(slot);
        if let Some(group) = groups.iter_mut().find(|group| group.key == key) {
            group.slots.push(slot.clone());
            continue;
        }
        groups.push(InputGroup {
            key,
            reference: slot_reference(slot),
            kind: slot.kind.clone(),
            person: slot_person(slot),
            slots: vec![slot.clone()],
        });
    }
    groups
}

pub fn group_slots_for_fill(slots: &[ScriptSlot]) -> Vec<InputGroup> {
    group_slots(slots).into_iter().filter(|group| !group.is_prefill()).collect()
}

pub fn group_display_name(group: &InputGroup, groups: &[InputGroup]) -> String {
    let base = group.slots.first().map(slot_display_label).unwrap_or_else(|| {
        if group.reference.is_empty() { kind_label(&group.kind).to_string() } else { group.reference.clone() }
    });
    let peers: Vec<&InputGroup> =
        groups.iter().filter(|item| item.kind == group.kind && item.person == group.person).collect();
    if peers.len() <= 1 || group.slots.first().and_then(custom_label).is_some() {
        return base;
    }
    let position = peers.iter().position(|item| item.key == group.key).unwrap_or(0);
    format!("{base} {}", position + 1)
}

pub fn script_driver_indexes(slots: &[ScriptSlot]) -> Vec<u8> {
    let mut used: Vec<u8> = slots.iter().filter_map(|slot| slot_person(slot).driver_index()).collect();
    used.sort_unstable();
    used.dedup();
    used
}

pub fn format_date(date: chrono::NaiveDate) -> String {
    date.format("%m/%d/%Y").to_string()
}

pub fn today() -> String {
    format_date(chrono::Local::now().date_naive())
}

/// Value a box gets from the driver record (or today's date).
pub fn default_slot_value(kind: &SlotKind, driver: Option<&StoredDriver>) -> String {
    if *kind == SlotKind::Date {
        return today();
    }
    let Some(driver) = driver else { return String::new() };
    let first = driver.first_name.as_deref();
    let last = driver.last_name.as_deref();
    let parts = crate::names::driver_name_parts(&driver.name, first, last);
    match kind {
        SlotKind::Name => parts.name,
        SlotKind::Signature => sign_name_parts(&driver.name, first, last).name,
        SlotKind::FirstName => {
            let stored = first.unwrap_or("").trim();
            if stored.is_empty() { split_driver_name(&driver.name).0 } else { stored.to_string() }
        }
        SlotKind::LastName => {
            let stored = last.unwrap_or("").trim();
            if stored.is_empty() { split_driver_name(&driver.name).1 } else { stored.to_string() }
        }
        SlotKind::Initials => sign_initials(&driver.name, first, last),
        SlotKind::Phone => crate::names::format_phone(&driver.phone_number),
        SlotKind::DriverNumber => driver.driver_number.clone().unwrap_or_default(),
        SlotKind::TruckNumber => driver.truck_number.clone().unwrap_or_default(),
        SlotKind::TruckPlate => driver.truck_plate.clone().unwrap_or_default(),
        SlotKind::PartnerNumber => driver.partner_number.clone().unwrap_or_default(),
        _ => String::new(),
    }
}

pub fn default_group_values(groups: &[InputGroup]) -> BTreeMap<String, String> {
    groups
        .iter()
        .map(|group| {
            let prefill = group.prefill();
            let value = if prefill.is_empty() { default_slot_value(&group.kind, None) } else { prefill };
            (group.key.clone(), value)
        })
        .collect()
}

/// Group values -> per-slot values.
pub fn expand_group_values(groups: &[InputGroup], values: &BTreeMap<String, String>) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    for group in groups {
        let value = values.get(&group.key).cloned().unwrap_or_default();
        for slot in &group.slots {
            out.insert(slot.id.clone(), value.clone());
        }
    }
    out
}

/// Output file name built from the most useful filled values.
pub fn generated_file_name(
    script_name: &str,
    slots: &[ScriptSlot],
    values: &BTreeMap<String, String>,
    extension: &str,
) -> String {
    let mut by_kind: Vec<(SlotKind, String)> = Vec::new();
    for slot in slots {
        let value = values.get(&slot.id).map(|value| value.trim()).unwrap_or("");
        if value.is_empty() || slot.kind.is_sign() || slot.kind == SlotKind::Date {
            continue;
        }
        if by_kind.iter().any(|(kind, _)| *kind == slot.kind) {
            continue;
        }
        by_kind.push((slot.kind.clone(), value.to_string()));
    }

    let mut keywords: Vec<String> = KEYWORD_KIND_ORDER
        .iter()
        .filter_map(|kind| by_kind.iter().find(|(k, _)| k == kind).map(|(_, value)| sanitize_file_name(value)))
        .filter(|value| !value.is_empty())
        .take(4)
        .collect();

    if keywords.is_empty() {
        for slot in slots {
            let value = values.get(&slot.id).map(|value| value.trim()).unwrap_or("");
            if value.is_empty() || slot.kind.is_sign() || slot.kind == SlotKind::Date {
                continue;
            }
            keywords.push(sanitize_file_name(value));
            if keywords.len() >= 3 {
                break;
            }
        }
    }

    let script = sanitize_file_name(script_name);
    let mut parts = vec![if script.is_empty() { "document".to_string() } else { script }];
    parts.extend(keywords);
    let base: String = parts.join("-").chars().take(120).collect();
    let ext = extension.trim_start_matches('.').to_lowercase();
    format!("{base}.{}", if ext.is_empty() { "pdf" } else { &ext })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn slot(id: &str, kind: SlotKind, person: Person) -> ScriptSlot {
        let mut slot = ScriptSlot::new(kind, 1, 0.0, 0.0, 80.0, 24.0, person);
        slot.id = id.into();
        slot
    }

    #[test]
    fn auto_placement_label_is_not_custom() {
        let mut legacy = slot("l", SlotKind::Name, Person::Driver(0));
        legacy.label = Some("Driver 0 Name".into());
        assert_eq!(custom_label(&legacy), None);
        let mut a = slot("a", SlotKind::Reference, Person::Office);
        a.label = Some("Office Reference".into());
        a.reference = Some("x".into());
        let mut b = slot("b", SlotKind::Reference, Person::Office);
        b.label = Some("Office Reference".into());
        b.reference = Some("y".into());
        let groups = group_slots(&[a, b]);
        assert_eq!(group_display_name(&groups[1], &groups), "Office Reference 2");
    }

    #[test]
    fn groups_share_kind_person_and_ref() {
        let mut ref_slot = slot("c", SlotKind::Reference, Person::Office);
        ref_slot.reference = Some("cntr".into());
        let slots = vec![
            slot("a", SlotKind::Reference, Person::Office),
            slot("b", SlotKind::Reference, Person::Office),
            ref_slot,
            slot("d", SlotKind::Name, Person::Driver(0)),
        ];
        let groups = group_slots(&slots);
        assert_eq!(groups.len(), 3);
        assert_eq!(groups[0].slots.len(), 2);
        assert_eq!(group_display_name(&groups[0], &groups), "Office Reference 1");
        assert_eq!(group_display_name(&groups[2], &groups), "Driver 1 Name");
    }

    #[test]
    fn user_label_wins_for_column_title() {
        let mut labeled = slot("a", SlotKind::Reference, Person::Office);
        labeled.label = Some("Container #".into());
        let groups = group_slots(&[labeled, slot("b", SlotKind::Reference, Person::Driver(1))]);
        assert_eq!(group_display_name(&groups[0], &groups), "Container #");
    }

    #[test]
    fn prefill_groups_are_hidden_from_fill() {
        let mut fixed = slot("a", SlotKind::Text, Person::Office);
        fixed.prefill = Some("ACME".into());
        let groups = group_slots_for_fill(&[fixed, slot("b", SlotKind::Date, Person::Office)]);
        assert_eq!(groups.len(), 1);
        assert_eq!(groups[0].kind, SlotKind::Date);
    }

    #[test]
    fn default_values_from_driver() {
        let driver = StoredDriver {
            phone_number: "+15555550100".into(),
            name: "Ann Marie Driver".into(),
            driver_number: Some("44".into()),
            ..Default::default()
        };
        assert_eq!(default_slot_value(&SlotKind::Signature, Some(&driver)), "Ann Driver");
        assert_eq!(default_slot_value(&SlotKind::Initials, Some(&driver)), "AD");
        assert_eq!(default_slot_value(&SlotKind::LastName, Some(&driver)), "Marie Driver");
        assert_eq!(default_slot_value(&SlotKind::DriverNumber, Some(&driver)), "44");
        assert_eq!(default_slot_value(&SlotKind::Reference, Some(&driver)), "");
    }

    #[test]
    fn file_name_uses_keyword_order() {
        let slots = vec![
            slot("sig", SlotKind::Signature, Person::Driver(0)),
            slot("loc", SlotKind::Location, Person::Office),
            slot("ref", SlotKind::Reference, Person::Office),
            slot("date", SlotKind::Date, Person::Office),
        ];
        let values: BTreeMap<String, String> =
            [("sig", "Ann Driver"), ("loc", "Long Beach"), ("ref", "MSCU 123"), ("date", "01/02/2026")]
                .into_iter()
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .collect();
        assert_eq!(generated_file_name("BOL", &slots, &values, "PDF"), "BOL-MSCU-123-Long-Beach.pdf");
        assert_eq!(generated_file_name("", &[], &BTreeMap::new(), ""), "file.pdf");
    }
}
