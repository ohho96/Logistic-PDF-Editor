//! `.script.ohho96` share packs: a script plus its template, in one file.

use anyhow::{Result, anyhow, bail};
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::model::{SCRIPT_SHARE_EXTENSION, SCRIPT_SHARE_KIND, ScriptSlot, sanitize_file_name};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareTemplate {
    pub name: String,
    pub file_name: String,
    pub content_type: String,
    pub data_url: String,
}

#[derive(Debug, Clone)]
pub struct SharePack {
    pub name: String,
    pub slots: Vec<ScriptSlot>,
    pub template: ShareTemplate,
}

pub fn share_file_name(script_name: &str) -> String {
    format!("{}{SCRIPT_SHARE_EXTENSION}", sanitize_file_name(script_name))
}

pub fn to_data_url(content_type: &str, bytes: &[u8]) -> String {
    let content_type = if content_type.is_empty() { "application/octet-stream" } else { content_type };
    format!("data:{content_type};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes))
}

pub fn decode_data_url(data_url: &str) -> Result<Vec<u8>> {
    let (_, payload) = data_url.split_once(',').ok_or_else(|| anyhow!("Invalid data URL"))?;
    if data_url[..data_url.find(',').unwrap_or(0)].ends_with(";base64") {
        Ok(base64::engine::general_purpose::STANDARD.decode(payload.trim())?)
    } else {
        Ok(payload.as_bytes().to_vec())
    }
}

pub fn build(
    name: &str,
    slots: &[ScriptSlot],
    template_name: &str,
    file_name: &str,
    content_type: &str,
    bytes: &[u8],
) -> Result<String> {
    if name.trim().is_empty() {
        bail!("Script name is required");
    }
    if slots.is_empty() {
        bail!("Mark at least one field before sharing");
    }
    let template = ShareTemplate {
        name: if template_name.trim().is_empty() { name.trim().to_string() } else { template_name.trim().to_string() },
        file_name: file_name.to_string(),
        content_type: content_type.to_string(),
        data_url: to_data_url(content_type, bytes),
    };
    Ok(crate::model::to_pretty_json(&serde_json::json!({
        "version": 1,
        "kind": SCRIPT_SHARE_KIND,
        "name": name.trim(),
        "slots": slots,
        "template": template,
    })))
}

pub fn parse(raw: &str) -> Result<SharePack> {
    let parsed: Value = serde_json::from_str(raw).map_err(|_| anyhow!("This file is not a shared script"))?;
    let record = parsed.as_object().ok_or_else(|| anyhow!("This file is not a shared script"))?;
    match record.get("kind").and_then(Value::as_str) {
        Some("script") => bail!("This is a local script file. Use Share on Scripts so the file includes the template."),
        Some(SCRIPT_SHARE_KIND) => {}
        _ => bail!("This file is not a shared script"),
    }
    let name = record.get("name").and_then(Value::as_str).map(str::trim).unwrap_or("");
    if name.is_empty() {
        bail!("Shared script is missing a name");
    }
    let slots: Vec<ScriptSlot> = record
        .get("slots")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| serde_json::from_value::<ScriptSlot>(item.clone()).ok())
                .filter(|slot| !slot.id.is_empty() && slot.kind.is_known())
                .collect()
        })
        .unwrap_or_default();
    if slots.is_empty() {
        bail!("Shared script has no fields");
    }
    let template: ShareTemplate = record
        .get("template")
        .and_then(|value| serde_json::from_value(value.clone()).ok())
        .filter(|template: &ShareTemplate| template.data_url.starts_with("data:"))
        .ok_or_else(|| anyhow!("Shared script is missing the template file"))?;
    let template = ShareTemplate {
        name: if template.name.trim().is_empty() { name.to_string() } else { template.name.trim().to_string() },
        ..template
    };
    Ok(SharePack { name: name.to_string(), slots, template })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Person, SlotKind};

    #[test]
    fn round_trip() {
        let slots = vec![ScriptSlot::new(SlotKind::Signature, 1, 1.0, 2.0, 3.0, 4.0, Person::Driver(0))];
        let raw = build("BOL", &slots, "", "bol.pdf", "application/pdf", b"%PDF-1.4").unwrap();
        let pack = parse(&raw).unwrap();
        assert_eq!(pack.name, "BOL");
        assert_eq!(pack.template.name, "BOL");
        assert_eq!(decode_data_url(&pack.template.data_url).unwrap(), b"%PDF-1.4");
        assert_eq!(share_file_name("My BOL"), "My-BOL.script.ohho96");
    }

    #[test]
    fn rejects_local_script_files() {
        assert!(parse(r#"{"kind":"script"}"#).unwrap_err().to_string().contains("Share"));
        assert!(parse(r#"{"kind":"script-share","name":"x","slots":[]}"#).is_err());
    }
}
