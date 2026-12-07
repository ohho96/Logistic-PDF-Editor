//! The local `ohho96` folder: templates, scripts, drivers and output copies.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use anyhow::{Context, Result, anyhow, bail};

use crate::model::*;

pub struct Workspace {
    pub root: PathBuf,
}

#[derive(Debug, Clone)]
pub struct OutputFile {
    pub file_name: String,
    pub path: PathBuf,
    pub modified: SystemTime,
}

/// Default location: `Documents/ohho96` (falls back to the home folder).
pub fn default_root() -> PathBuf {
    let base = directories::UserDirs::new()
        .and_then(|dirs| dirs.document_dir().map(Path::to_path_buf).or_else(|| Some(dirs.home_dir().to_path_buf())))
        .unwrap_or_else(|| PathBuf::from("."));
    base.join(APP_FOLDER_NAME)
}

/// If the user picked `Documents` instead of `Documents/ohho96`, use the subfolder.
pub fn resolve_root(selected: &Path) -> PathBuf {
    let is_app_folder = selected.file_name().and_then(|name| name.to_str()).is_some_and(|name| name == APP_FOLDER_NAME);
    let has_app_files = selected.join(DRIVERS_FILENAME).exists() || selected.join(DOC_CATALOG_FILENAME).exists();
    if is_app_folder || has_app_files { selected.to_path_buf() } else { selected.join(APP_FOLDER_NAME) }
}

/// Writes via `<name>.tmp` + rename so a crash never leaves a half-written file.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> Result<()> {
    let tmp = path.with_file_name(format!("{}.tmp", path.file_name().and_then(|n| n.to_str()).unwrap_or("file")));
    {
        let mut file = fs::File::create(&tmp).with_context(|| format!("Could not write {}", tmp.display()))?;
        file.write_all(bytes)?;
        file.sync_all().ok();
    }
    fs::rename(&tmp, path).with_context(|| format!("Could not save {}", path.display()))?;
    Ok(())
}

/// Reads `name`, falling back to `name.tmp` left by an interrupted save.
fn read_with_recovery<T>(path: &Path, parse: impl Fn(&str) -> Result<T>) -> Option<T> {
    let tmp = path.with_file_name(format!("{}.tmp", path.file_name()?.to_str()?));
    for candidate in [path, tmp.as_path()] {
        if let Ok(raw) = fs::read_to_string(candidate) {
            if raw.trim().is_empty() {
                continue;
            }
            if let Ok(parsed) = parse(&raw) {
                return Some(parsed);
            }
        }
    }
    None
}

impl Workspace {
    pub fn open(root: PathBuf) -> Result<Workspace> {
        for dir in [&root, &root.join(DOC_FOLDER_NAME), &root.join(SCRIPTS_FOLDER_NAME), &root.join(OUT_FOLDER_NAME)] {
            fs::create_dir_all(dir).with_context(|| format!("Could not create {}", dir.display()))?;
        }
        Ok(Workspace { root })
    }

    pub fn doc_dir(&self) -> PathBuf {
        self.root.join(DOC_FOLDER_NAME)
    }

    pub fn scripts_dir(&self) -> PathBuf {
        self.root.join(SCRIPTS_FOLDER_NAME)
    }

    pub fn out_dir(&self) -> PathBuf {
        self.root.join(OUT_FOLDER_NAME)
    }

    // -- drivers ------------------------------------------------------------

    pub fn load_drivers(&self) -> DriverFile {
        read_with_recovery(&self.root.join(DRIVERS_FILENAME), parse_driver_file)
            .or_else(|| read_with_recovery(&self.root.join(DRIVERS_LEGACY_FILENAME), parse_driver_file))
            .unwrap_or_default()
    }

    pub fn save_drivers(&self, file: &DriverFile) -> Result<()> {
        write_atomic(&self.root.join(DRIVERS_FILENAME), serialize_driver_file(file).as_bytes())
    }

    // -- templates ------------------------------------------------------------

    pub fn load_catalog(&self) -> DocCatalog {
        read_with_recovery(&self.root.join(DOC_CATALOG_FILENAME), parse_doc_catalog).unwrap_or_default()
    }

    pub fn save_catalog(&self, catalog: &DocCatalog) -> Result<()> {
        write_atomic(&self.root.join(DOC_CATALOG_FILENAME), serialize_doc_catalog(catalog).as_bytes())
    }

    pub fn template_path(&self, item: &StoredDocument) -> PathBuf {
        self.doc_dir().join(&item.file_name)
    }

    /// Copies a PDF/JPG into `doc/` and records it in the catalog.
    pub fn add_template(
        &self,
        catalog: &mut DocCatalog,
        name: &str,
        file_name: &str,
        bytes: &[u8],
    ) -> Result<StoredDocument> {
        let extension = extension_of(file_name);
        if !matches!(extension.as_str(), "pdf" | "jpg" | "jpeg") {
            bail!("Only PDF and JPG files can be saved as templates. Use Convert for Word, Excel or PNG.");
        }
        let display = if name.trim().is_empty() {
            file_name.rsplit_once('.').map(|(b, _)| b).unwrap_or(file_name)
        } else {
            name.trim()
        };
        let id = new_id();
        let stored_name = format!("{id}_{}.{extension}", sanitize_file_name(display));
        write_atomic(&self.doc_dir().join(&stored_name), bytes)?;
        let item = StoredDocument {
            id,
            name: display.to_string(),
            description: None,
            file_name: stored_name.clone(),
            content_type: content_type_for(&stored_name).to_string(),
            created_at: now_iso(),
            created_by: "local".into(),
            source_document_id: None,
            script_id: None,
            extra: Default::default(),
        };
        catalog.items.push(item.clone());
        self.save_catalog(catalog)?;
        Ok(item)
    }

    pub fn remove_template(&self, catalog: &mut DocCatalog, id: &str) -> Result<()> {
        let index = catalog.items.iter().position(|item| item.id == id).ok_or_else(|| anyhow!("Template not found"))?;
        let item = catalog.items.remove(index);
        let path = self.template_path(&item);
        if path.exists() {
            fs::remove_file(&path).with_context(|| format!("Could not delete {}", path.display()))?;
        }
        self.save_catalog(catalog)
    }

    // -- scripts --------------------------------------------------------------

    fn script_path(&self, script_id: &str) -> PathBuf {
        self.scripts_dir().join(format!("{script_id}.{SCRIPT_FILE_EXTENSION}"))
    }

    pub fn load_scripts(&self) -> Vec<StoredScript> {
        let mut scripts: Vec<StoredScript> = fs::read_dir(self.scripts_dir())
            .map(|entries| {
                entries
                    .filter_map(|entry| entry.ok().map(|entry| entry.path()))
                    .filter(|path| path.extension().and_then(|ext| ext.to_str()) == Some(SCRIPT_FILE_EXTENSION))
                    .filter_map(|path| read_with_recovery(&path, parse_stored_script))
                    .collect()
            })
            .unwrap_or_default();
        scripts.sort_by(|a, b| b.created_at.cmp(&a.created_at));
        scripts
    }

    pub fn save_script(&self, script: &StoredScript) -> Result<()> {
        write_atomic(&self.script_path(&script.script_id), serialize_stored_script(script).as_bytes())
    }

    pub fn delete_script(&self, script_id: &str) -> Result<()> {
        let path = self.script_path(script_id);
        if path.exists() {
            fs::remove_file(&path)?;
        }
        Ok(())
    }

    pub fn create_script(&self, name: &str, document_id: &str, slots: Vec<ScriptSlot>) -> Result<StoredScript> {
        if name.trim().is_empty() {
            bail!("Script name is required");
        }
        let script = StoredScript {
            version: FILE_VERSION,
            kind: "script".into(),
            script_id: new_id(),
            name: name.trim().to_string(),
            document_id: document_id.to_string(),
            slots,
            created_at: now_iso(),
            created_by: "local".into(),
            extra: Default::default(),
        };
        self.save_script(&script)?;
        Ok(script)
    }

    // -- output copies -----------------------------------------------------------

    /// Saves to `out/`, adding ` (2)`, ` (3)`… instead of overwriting.
    pub fn save_output(&self, file_name: &str, bytes: &[u8]) -> Result<PathBuf> {
        let safe = sanitize_file_name(file_name);
        let (base, ext) = match safe.rsplit_once('.') {
            Some((base, ext)) => (base.to_string(), format!(".{ext}")),
            None => (safe.clone(), String::new()),
        };
        let mut path = self.out_dir().join(&safe);
        let mut counter = 2;
        while path.exists() {
            path = self.out_dir().join(format!("{base}-{counter}{ext}"));
            counter += 1;
        }
        write_atomic(&path, bytes)?;
        Ok(path)
    }

    pub fn list_outputs(&self, limit: usize) -> Vec<OutputFile> {
        let mut files: Vec<OutputFile> = fs::read_dir(self.out_dir())
            .map(|entries| {
                entries
                    .filter_map(Result::ok)
                    .filter_map(|entry| {
                        let meta = entry.metadata().ok()?;
                        if !meta.is_file() || meta.len() == 0 {
                            return None;
                        }
                        let file_name = entry.file_name().to_str()?.to_string();
                        if file_name.ends_with(".tmp") {
                            return None;
                        }
                        Some(OutputFile {
                            file_name,
                            path: entry.path(),
                            modified: meta.modified().unwrap_or(SystemTime::UNIX_EPOCH),
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();
        files.sort_by_key(|file| std::cmp::Reverse(file.modified));
        files.truncate(limit);
        files
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn full_round_trip_in_a_temp_folder() {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::open(resolve_root(dir.path())).unwrap();
        assert!(ws.root.ends_with("ohho96"));

        let mut catalog = ws.load_catalog();
        let doc = ws.add_template(&mut catalog, "BOL", "bol.pdf", b"%PDF-1.4").unwrap();
        assert!(doc.file_name.ends_with("_BOL.pdf"));
        assert_eq!(ws.load_catalog().items.len(), 1);
        assert!(ws.add_template(&mut catalog, "x", "x.png", b"").is_err());

        let slot = ScriptSlot::new(SlotKind::Reference, 1, 1.0, 2.0, 3.0, 4.0, Person::Office);
        let script = ws.create_script("BOL", &doc.id, vec![slot]).unwrap();
        assert!(ws.scripts_dir().join(format!("{}.ohho96", script.script_id)).exists());
        assert_eq!(ws.load_scripts()[0].slots.len(), 1);

        let mut drivers = ws.load_drivers();
        drivers.drivers.push(StoredDriver {
            phone_number: "+15555550100".into(),
            name: "Ann".into(),
            ..Default::default()
        });
        ws.save_drivers(&drivers).unwrap();
        assert_eq!(ws.load_drivers().drivers.len(), 1);

        let first = ws.save_output("BOL #1.pdf", b"a").unwrap();
        let second = ws.save_output("BOL #1.pdf", b"b").unwrap();
        assert_ne!(first, second);
        assert_eq!(ws.list_outputs(10).len(), 2);

        ws.remove_template(&mut catalog, &doc.id).unwrap();
        assert!(ws.load_catalog().items.is_empty());
    }

    #[test]
    fn recovers_from_tmp_file() {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::open(dir.path().join("ohho96")).unwrap();
        fs::write(ws.root.join("Driver.ohho96"), "{ truncated").unwrap();
        fs::write(ws.root.join("Driver.ohho96.tmp"), r#"{"drivers":[{"phoneNumber":"+15555550100","name":"A"}]}"#)
            .unwrap();
        assert_eq!(ws.load_drivers().drivers.len(), 1);
    }

    #[test]
    fn reads_web_app_files() {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::open(dir.path().join("ohho96")).unwrap();
        fs::write(
            ws.scripts_dir().join("abc.ohho96"),
            r#"{"version":1,"kind":"script","scriptId":"abc","name":"BOL","documentId":"d",
               "slots":[{"id":"s","kind":"signature","page":1,"x":10,"y":20,"width":100,"height":30,"label":"Driver 0 Signature","driverIndex":0}],
               "createdAt":"2026-01-01T00:00:00.000Z","createdBy":"local"}"#,
        )
        .unwrap();
        let scripts = ws.load_scripts();
        assert_eq!(scripts[0].slots[0].driver_index, Some(Person::Driver(0)));
    }
}
