//! Filesystem boundary helpers shared by the desktop application and CLI.

use serde::{Deserialize, Serialize, de::DeserializeOwned};
use sha2::{Digest, Sha256};
use siming_core::{
    DialogueDocument, DialogueIndexEntry, Edge, ExportFormat, ExportLayout,
    MAX_SOURCE_SCHEMA_VERSION, Node, NodeType, Position, ProjectManifest, ProjectPaths,
    ProjectResources, validate_editable_project,
};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs::{self, File},
    io::Write,
    path::{Component, Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use thiserror::Error;
use uuid::Uuid;

mod delivery;
pub use delivery::*;

const PROJECT_FILE: &str = ".siming/project.json";
const PROJECT_MARKER_EXTENSION: &str = "siming";
const DEFAULT_SUPPORTED_LOCALES: [&str; 5] = ["zh-CN", "zh-TW", "en-US", "ja-JP", "ko-KR"];
const MAX_CHARACTER_AVATAR_BYTES: u64 = 5 * 1024 * 1024;
const CHARACTER_AVATAR_EXTENSIONS: [&str; 4] = ["png", "jpg", "jpeg", "webp"];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProjectMarker {
    schema_version: u32,
    project_id: String,
    name: String,
    manifest: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSnapshot {
    pub root_path: String,
    pub manifest: ProjectManifest,
    pub dialogues: Vec<DialogueDocument>,
    pub resources: ProjectResources,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub saved_fingerprint: Option<String>,
}

#[derive(Debug, Error)]
pub enum StorageError {
    #[error("project path must be relative")]
    Absolute,
    #[error("project path cannot escape the project root")]
    EscapesProject,
    #[error("project path cannot be empty")]
    Empty,
    #[error("project already exists at {0}")]
    ProjectExists(String),
    #[error("project manifest not found at {0}")]
    ProjectNotFound(String),
    #[error("project contains invalid editable data: {0}")]
    InvalidProject(String),
    #[error("project requires a newer Siming client: {0}")]
    IncompatibleProject(String),
    #[error("project changed outside Siming since it was opened")]
    ExternalChange { expected: String, actual: String },
    #[error("filesystem operation failed: {0}")]
    Io(#[from] std::io::Error),
    #[error("project JSON is invalid: {0}")]
    Json(#[from] serde_json::Error),
}

pub type StorageResult<T> = Result<T, StorageError>;

/// Normalizes a project-relative path without touching the filesystem.
pub fn normalize_project_relative_path(path: &Path) -> StorageResult<PathBuf> {
    if path.as_os_str().is_empty() {
        return Err(StorageError::Empty);
    }
    if path.is_absolute() {
        return Err(StorageError::Absolute);
    }

    let mut normalized = PathBuf::new();
    for component in path.components() {
        match component {
            Component::Normal(segment) => normalized.push(segment),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(StorageError::EscapesProject);
            }
        }
    }

    if normalized.as_os_str().is_empty() {
        return Err(StorageError::Empty);
    }
    Ok(normalized)
}

pub fn create_project(
    root: &Path,
    name: &str,
    default_locale: &str,
) -> StorageResult<ProjectSnapshot> {
    let root = absolute_path(root)?;
    let project_file = root.join(PROJECT_FILE);
    if project_file.exists() {
        return Err(StorageError::ProjectExists(root.display().to_string()));
    }

    fs::create_dir_all(&root)?;
    fs::create_dir_all(root.join(".siming"))?;
    fs::create_dir_all(root.join("dialogues"))?;
    fs::create_dir_all(root.join("definitions"))?;
    fs::create_dir_all(root.join("exports/runtime"))?;

    let dialogue_id = Uuid::new_v4().to_string();
    let start_id = Uuid::new_v4().to_string();
    let end_id = Uuid::new_v4().to_string();
    let dialogue_path = "dialogues/intro.json".to_owned();
    let mut start_data = BTreeMap::new();
    start_data.insert("hostEvents".to_owned(), serde_json::json!([]));
    let mut end_data = BTreeMap::new();
    end_data.insert("hostEvents".to_owned(), serde_json::json!([]));

    let dialogue = DialogueDocument {
        schema_version: 1,
        id: dialogue_id.clone(),
        key: "intro".to_owned(),
        name: "第一段对话".to_owned(),
        description: String::new(),
        tags: Vec::new(),
        entry_node_id: start_id.clone(),
        nodes: vec![
            Node {
                id: start_id.clone(),
                key: "start".to_owned(),
                alias: None,
                comment: None,
                node_type: NodeType::Start,
                position: Position { x: 100.0, y: 180.0 },
                data: start_data,
            },
            Node {
                id: end_id.clone(),
                key: "end".to_owned(),
                alias: None,
                comment: None,
                node_type: NodeType::End,
                position: Position { x: 520.0, y: 180.0 },
                data: end_data,
            },
        ],
        edges: vec![Edge {
            id: Uuid::new_v4().to_string(),
            source_node_id: start_id,
            source_port: "next".to_owned(),
            target_node_id: end_id,
            target_port: "in".to_owned(),
        }],
    };

    let mut locales = vec![default_locale.to_owned()];
    locales.extend(
        DEFAULT_SUPPORTED_LOCALES
            .iter()
            .filter(|locale| **locale != default_locale)
            .map(|locale| (*locale).to_owned()),
    );

    let manifest = ProjectManifest {
        schema_version: 1,
        project_id: Uuid::new_v4().to_string(),
        name: if name.trim().is_empty() {
            "未命名项目".to_owned()
        } else {
            name.trim().to_owned()
        },
        paths: ProjectPaths {
            dialogues: "dialogues/".to_owned(),
            exports: "exports/runtime/".to_owned(),
        },
        default_export_format: ExportFormat::Json,
        export_layout: ExportLayout::DirectoryChunks,
        default_locale: default_locale.to_owned(),
        locales,
        dialogue_directories: vec!["dialogues".to_owned()],
        character_groups: Vec::new(),
        variable_groups: Vec::new(),
        dialogues: vec![DialogueIndexEntry {
            id: dialogue_id,
            key: "intro".to_owned(),
            path: dialogue_path,
            created_at_unix_ms: unix_millis(SystemTime::now()),
        }],
    };

    let snapshot = ProjectSnapshot {
        root_path: root.display().to_string(),
        manifest,
        dialogues: vec![dialogue],
        resources: ProjectResources::default(),
        saved_fingerprint: None,
    };
    save_project(&snapshot)?;
    let mut snapshot = snapshot;
    snapshot.saved_fingerprint = Some(project_fingerprint(&root, &snapshot.manifest)?);
    Ok(snapshot)
}

pub fn open_project(root: &Path) -> StorageResult<ProjectSnapshot> {
    let root = project_root(root)?;
    recover_pending_transactions(&root)?;
    let manifest_path = root.join(PROJECT_FILE);
    if !manifest_path.exists() {
        return Err(StorageError::ProjectNotFound(
            manifest_path.display().to_string(),
        ));
    }

    let mut manifest = read_project_source(
        &manifest_path,
        |manifest: &ProjectManifest| manifest.schema_version,
        false,
    )?;
    let dialogues = manifest
        .dialogues
        .iter_mut()
        .map(|entry| {
            let path = resolve_project_path(&root, &entry.path)?;
            let dialogue = read_project_source(
                &path,
                |dialogue: &DialogueDocument| dialogue.schema_version,
                true,
            )?;
            if entry.created_at_unix_ms.is_none() {
                entry.created_at_unix_ms = fs::metadata(&path)
                    .and_then(|metadata| metadata.created())
                    .ok()
                    .and_then(unix_millis);
            }
            Ok(dialogue)
        })
        .collect::<StorageResult<Vec<_>>>()?;
    if let Some(diagnostic) = validate_editable_project(&manifest, &dialogues)
        .into_iter()
        .find(|d| d.code == "UNSUPPORTED_VERSION" || d.code == "RICH_TEXT_INVALID")
    {
        return Err(StorageError::InvalidProject(format!(
            "{}: {}",
            diagnostic.code, diagnostic.message
        )));
    }
    // Backfill a marker only after the source format has been accepted.
    let _ = write_project_marker(&root, &manifest);
    let resources = ProjectResources {
        characters: read_definition(&root.join("definitions/characters.json"), "characters")?,
        variables: read_definition(&root.join("definitions/variables.json"), "variables")?,
        events: read_definition(&root.join("definitions/events.json"), "events")?,
        tags: read_definition(&root.join("definitions/tags.json"), "tags")?,
    };

    let fingerprint = project_fingerprint(&root, &manifest)?;
    Ok(ProjectSnapshot {
        root_path: root.display().to_string(),
        manifest,
        dialogues,
        resources,
        saved_fingerprint: Some(fingerprint),
    })
}

fn unix_millis(time: SystemTime) -> Option<u64> {
    time.duration_since(UNIX_EPOCH)
        .ok()?
        .as_millis()
        .try_into()
        .ok()
}

pub fn import_character_avatar(
    root: &Path,
    character_id: &str,
    source: &Path,
) -> StorageResult<String> {
    let root = project_root(root)?;
    let source = absolute_path(source)?;
    let metadata = fs::metadata(&source)?;
    if !metadata.is_file() {
        return Err(StorageError::InvalidProject(
            "角色头像必须是图片文件".to_owned(),
        ));
    }
    if metadata.len() > MAX_CHARACTER_AVATAR_BYTES {
        return Err(StorageError::InvalidProject(
            "角色头像不能超过 5 MB".to_owned(),
        ));
    }
    let extension = source
        .extension()
        .and_then(|value| value.to_str())
        .map(str::to_ascii_lowercase)
        .filter(|value| CHARACTER_AVATAR_EXTENSIONS.contains(&value.as_str()))
        .ok_or_else(|| {
            StorageError::InvalidProject("角色头像仅支持 PNG、JPG、JPEG 和 WebP".to_owned())
        })?;
    let character_id = Uuid::parse_str(character_id)
        .map_err(|_| StorageError::InvalidProject("角色 ID 不是有效 UUID".to_owned()))?;
    let relative = format!(
        "assets/characters/{}-{}.{}",
        character_id,
        Uuid::new_v4(),
        extension
    );
    let target = resolve_project_path(&root, &relative)?;
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::copy(source, target)?;
    Ok(relative)
}

pub fn read_project_asset(root: &Path, relative: &str) -> StorageResult<Vec<u8>> {
    let root = project_root(root)?;
    let path = resolve_project_path(&root, relative)?;
    let metadata = fs::metadata(&path)?;
    if !metadata.is_file() {
        return Err(StorageError::InvalidProject(
            "项目资源不是有效文件".to_owned(),
        ));
    }
    if metadata.len() > MAX_CHARACTER_AVATAR_BYTES {
        return Err(StorageError::InvalidProject(
            "项目图片资源不能超过 5 MB".to_owned(),
        ));
    }
    Ok(fs::read(path)?)
}

pub fn save_project(snapshot: &ProjectSnapshot) -> StorageResult<()> {
    save_project_checked(snapshot).map(|_| ())
}

pub fn save_project_checked(snapshot: &ProjectSnapshot) -> StorageResult<String> {
    let root = absolute_path(Path::new(&snapshot.root_path))?;
    recover_pending_transactions(&root)?;
    if let Some(expected) = &snapshot.saved_fingerprint {
        let manifest_path = root.join(PROJECT_FILE);
        let manifest = read_json::<ProjectManifest>(&manifest_path)?;
        let actual = project_fingerprint(&root, &manifest)?;
        if &actual != expected {
            return Err(StorageError::ExternalChange {
                expected: expected.clone(),
                actual,
            });
        }
    }
    let manifest_path = root.join(PROJECT_FILE);
    let old = if manifest_path.exists() {
        Some(read_json::<ProjectManifest>(&manifest_path)?)
    } else {
        None
    };
    if old.as_ref().is_some_and(|manifest| {
        manifest.schema_version >= 2 && snapshot.manifest.schema_version < 2
    }) {
        return Err(StorageError::InvalidProject(
            "项目已升级为 v2，不能降级保存".to_owned(),
        ));
    }
    let mut upgrading = old
        .as_ref()
        .is_some_and(|manifest| manifest.schema_version == 1)
        && snapshot.manifest.schema_version == 2;
    for entry in &snapshot.manifest.dialogues {
        let path = resolve_project_path(&root, &entry.path)?;
        if path.is_file() {
            let previous: DialogueDocument = read_json(&path)?;
            if let Some(next) = snapshot
                .dialogues
                .iter()
                .find(|dialogue| dialogue.id == entry.id)
            {
                if previous.schema_version > next.schema_version {
                    return Err(StorageError::InvalidProject(
                        "对话已升级，不能降级保存".to_owned(),
                    ));
                }
                upgrading |= previous.schema_version == 1 && next.schema_version == 2;
            }
        }
    }
    if !upgrading {
        save_project_inner(snapshot)?;
        return project_fingerprint(&root, &snapshot.manifest);
    }
    // Snapshot every affected file before the first v2 write. Originals remain recoverable
    // even if a later definition or manifest write fails.
    let backup = root
        .join(".siming/backups")
        .join(format!("rich-text-v2-{}", Uuid::new_v4()));
    let mut paths = BTreeSet::from([
        PROJECT_FILE.to_owned(),
        "definitions/characters.json".to_owned(),
        "definitions/variables.json".to_owned(),
        "definitions/events.json".to_owned(),
        "definitions/tags.json".to_owned(),
    ]);
    for entry in &snapshot.manifest.dialogues {
        paths.insert(entry.path.clone());
    }
    if let Some(old) = &old {
        for entry in &old.dialogues {
            paths.insert(entry.path.clone());
        }
        paths.insert(project_marker_file_name(old));
    }
    paths.insert(project_marker_file_name(&snapshot.manifest));
    let mut originals = Vec::new();
    for relative in paths {
        let path = resolve_project_path(&root, &relative)?;
        let bytes = if path.is_file() {
            Some(fs::read(&path)?)
        } else {
            None
        };
        if let Some(bytes) = &bytes {
            let destination = backup.join(&relative);
            if let Some(parent) = destination.parent() {
                fs::create_dir_all(parent)?;
            }
            fs::write(destination, bytes)?;
        }
        originals.push((path, bytes));
    }
    match save_project_inner(snapshot) {
        Ok(()) => Ok(project_fingerprint(&root, &snapshot.manifest)?),
        Err(error) => {
            for (path, bytes) in originals {
                if let Some(bytes) = bytes {
                    fs::write(path, bytes)?;
                } else if path.is_file() {
                    fs::remove_file(path)?;
                }
            }
            Err(error)
        }
    }
}

fn save_project_inner(snapshot: &ProjectSnapshot) -> StorageResult<()> {
    let root = absolute_path(Path::new(&snapshot.root_path))?;
    let transaction = begin_transaction(&root, snapshot)?;
    match save_project_inner_untransactional(snapshot) {
        Ok(()) => {
            finish_transaction(&transaction)?;
            Ok(())
        }
        Err(error) => {
            let _ = rollback_transaction(&transaction);
            Err(error)
        }
    }
}

fn save_project_inner_untransactional(snapshot: &ProjectSnapshot) -> StorageResult<()> {
    let root = absolute_path(Path::new(&snapshot.root_path))?;
    let diagnostics = validate_editable_project(&snapshot.manifest, &snapshot.dialogues);
    if let Some(diagnostic) = diagnostics.first() {
        return Err(StorageError::InvalidProject(format!(
            "{}: {}",
            diagnostic.code, diagnostic.message
        )));
    }

    let dialogue_by_id: BTreeMap<_, _> = snapshot
        .dialogues
        .iter()
        .map(|dialogue| (dialogue.id.as_str(), dialogue))
        .collect();
    let indexed_ids: BTreeSet<_> = snapshot
        .manifest
        .dialogues
        .iter()
        .map(|entry| entry.id.as_str())
        .collect();
    if dialogue_by_id.len() != indexed_ids.len()
        || dialogue_by_id.keys().any(|id| !indexed_ids.contains(id))
    {
        return Err(StorageError::InvalidProject(
            "对话索引与对话文件集合不一致".to_owned(),
        ));
    }

    let old_manifest = if root.join(PROJECT_FILE).exists() {
        Some(read_json::<ProjectManifest>(&root.join(PROJECT_FILE))?)
    } else {
        None
    };
    let old_paths = if let Some(old) = &old_manifest {
        old.dialogues
            .iter()
            .cloned()
            .map(|entry| (entry.id, entry.path))
            .collect::<BTreeMap<_, _>>()
    } else {
        BTreeMap::new()
    };

    let root_changed = old_manifest.as_ref().is_some_and(|old| {
        old.paths.dialogues.trim_end_matches('/')
            != snapshot.manifest.paths.dialogues.trim_end_matches('/')
    });
    // Preflight every relocated destination before writing any project data.
    for entry in &snapshot.manifest.dialogues {
        if old_paths
            .get(&entry.id)
            .is_some_and(|path| path != &entry.path)
        {
            let destination = resolve_project_path(&root, &entry.path)?;
            if destination.exists() {
                let same_dialogue = destination.is_file()
                    && read_json::<DialogueDocument>(&destination)
                        .is_ok_and(|document| document.id == entry.id);
                if !same_dialogue {
                    return Err(StorageError::InvalidProject(format!(
                        "迁移目标路径已存在，未覆盖：{}",
                        entry.path
                    )));
                }
            }
        }
    }

    for directory in &snapshot.manifest.dialogue_directories {
        let path = resolve_project_path(&root, directory)?;
        fs::create_dir_all(path)?;
    }

    for entry in &snapshot.manifest.dialogues {
        let dialogue = dialogue_by_id
            .get(entry.id.as_str())
            .ok_or_else(|| StorageError::InvalidProject("缺少对话文件".to_owned()))?;
        if dialogue.key != entry.key {
            return Err(StorageError::InvalidProject(format!(
                "对话 {} 的索引 Key 与文件不一致",
                dialogue.id
            )));
        }
        let path = resolve_project_path(&root, &entry.path)?;
        write_json_atomic(&path, dialogue)?;
    }

    write_definition(
        &root.join("definitions/characters.json"),
        "characters",
        &snapshot.resources.characters,
    )?;
    write_definition(
        &root.join("definitions/variables.json"),
        "variables",
        &snapshot.resources.variables,
    )?;
    write_definition(
        &root.join("definitions/events.json"),
        "events",
        &snapshot.resources.events,
    )?;
    write_definition(
        &root.join("definitions/tags.json"),
        "tags",
        &snapshot.resources.tags,
    )?;
    write_json_atomic(&root.join(PROJECT_FILE), &snapshot.manifest)?;
    write_project_marker(&root, &snapshot.manifest)?;

    if let Some(old) = old_manifest {
        let old_marker = root.join(project_marker_file_name(&old));
        let new_marker = root.join(project_marker_file_name(&snapshot.manifest));
        if old_marker != new_marker && old_marker.is_file() {
            fs::remove_file(old_marker)?;
        }
    }

    let new_paths: BTreeSet<_> = snapshot
        .manifest
        .dialogues
        .iter()
        .map(|entry| entry.path.as_str())
        .collect();
    for (id, old_path) in &old_paths {
        let migrated = root_changed
            && snapshot
                .manifest
                .dialogues
                .iter()
                .any(|entry| &entry.id == id && &entry.path != old_path);
        if !migrated && !new_paths.contains(old_path.as_str()) {
            let path = resolve_project_path(&root, old_path)?;
            if path.is_file() {
                fs::remove_file(path)?;
            }
        }
    }

    Ok(())
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TransactionJournal {
    files: Vec<TransactionFile>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TransactionFile {
    relative: String,
    existed: bool,
}

fn transaction_root(root: &Path) -> PathBuf {
    root.join(".siming/transactions")
}

fn begin_transaction(root: &Path, snapshot: &ProjectSnapshot) -> StorageResult<PathBuf> {
    let old_manifest = root.join(PROJECT_FILE);
    let old_manifest = if old_manifest.is_file() {
        Some(read_json::<ProjectManifest>(&old_manifest)?)
    } else {
        None
    };
    let mut paths = BTreeSet::from([
        PROJECT_FILE.to_owned(),
        "definitions/characters.json".to_owned(),
        "definitions/variables.json".to_owned(),
        "definitions/events.json".to_owned(),
        "definitions/tags.json".to_owned(),
    ]);
    for entry in &snapshot.manifest.dialogues {
        paths.insert(entry.path.clone());
    }
    if let Some(manifest) = old_manifest {
        for entry in &manifest.dialogues {
            paths.insert(entry.path.clone());
        }
        paths.insert(project_marker_file_name(&manifest));
    }
    paths.insert(project_marker_file_name(&snapshot.manifest));

    let dir = transaction_root(root).join(Uuid::new_v4().to_string());
    let backup = dir.join("backup");
    fs::create_dir_all(&backup)?;
    let mut files = Vec::new();
    for relative in paths {
        let path = resolve_project_path(root, &relative)?;
        let existed = path.is_file();
        if existed {
            let destination = backup.join(&relative);
            if let Some(parent) = destination.parent() {
                fs::create_dir_all(parent)?;
            }
            fs::copy(&path, destination)?;
        }
        files.push(TransactionFile { relative, existed });
    }
    write_json_atomic(&dir.join("journal.json"), &TransactionJournal { files })?;
    Ok(dir)
}

fn rollback_transaction(dir: &Path) -> StorageResult<()> {
    let journal: TransactionJournal = read_json(&dir.join("journal.json"))?;
    for file in journal.files {
        let target = resolve_project_path(
            dir.parent()
                .and_then(Path::parent)
                .and_then(Path::parent)
                .unwrap_or(dir),
            &file.relative,
        )?;
        let backup = dir.join("backup").join(&file.relative);
        if file.existed {
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent)?;
            }
            fs::copy(backup, target)?;
        } else if target.is_file() {
            fs::remove_file(target)?;
        }
    }
    fs::remove_dir_all(dir)?;
    Ok(())
}

fn finish_transaction(dir: &Path) -> StorageResult<()> {
    fs::remove_dir_all(dir)?;
    Ok(())
}

fn recover_pending_transactions(root: &Path) -> StorageResult<()> {
    let transactions = transaction_root(root);
    if !transactions.is_dir() {
        return Ok(());
    }
    for entry in fs::read_dir(&transactions)? {
        let path = entry?.path();
        if path.is_dir() && path.join("journal.json").is_file() {
            rollback_transaction(&path)?;
        }
    }
    Ok(())
}

pub fn project_fingerprint(root: &Path, manifest: &ProjectManifest) -> StorageResult<String> {
    let root = absolute_path(root)?;
    let mut paths = BTreeSet::from([
        PROJECT_FILE.to_owned(),
        "definitions/characters.json".to_owned(),
        "definitions/variables.json".to_owned(),
        "definitions/events.json".to_owned(),
        "definitions/tags.json".to_owned(),
    ]);
    for entry in &manifest.dialogues {
        paths.insert(entry.path.clone());
    }
    paths.insert(project_marker_file_name(manifest));
    let mut hasher = Sha256::new();
    for relative in paths {
        hasher.update(relative.as_bytes());
        let path = resolve_project_path(&root, &relative)?;
        if path.is_file() {
            hasher.update(fs::read(path)?);
        } else {
            hasher.update([0]);
        }
    }
    Ok(format!("{:x}", hasher.finalize()))
}

fn project_root(path: &Path) -> StorageResult<PathBuf> {
    let path = absolute_path(path)?;
    if path.is_file()
        && path.extension().and_then(|value| value.to_str()) == Some(PROJECT_MARKER_EXTENSION)
    {
        return path
            .parent()
            .map(Path::to_path_buf)
            .ok_or_else(|| StorageError::ProjectNotFound(path.display().to_string()));
    }
    Ok(path)
}

fn write_project_marker(root: &Path, manifest: &ProjectManifest) -> StorageResult<()> {
    let marker = ProjectMarker {
        schema_version: 1,
        project_id: manifest.project_id.clone(),
        name: manifest.name.clone(),
        manifest: PROJECT_FILE.to_owned(),
    };
    write_json_atomic(&root.join(project_marker_file_name(manifest)), &marker)
}

fn project_marker_file_name(manifest: &ProjectManifest) -> String {
    let sanitized = manifest
        .name
        .trim()
        .chars()
        .map(|character| {
            if character.is_control()
                || matches!(
                    character,
                    '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'
                )
            {
                '_'
            } else {
                character
            }
        })
        .collect::<String>();
    let sanitized = sanitized.trim_matches([' ', '.']);
    let stem = if sanitized.is_empty() {
        format!(
            "siming-{}",
            &manifest.project_id[..8.min(manifest.project_id.len())]
        )
    } else {
        sanitized.to_owned()
    };
    format!("{stem}.{PROJECT_MARKER_EXTENSION}")
}

fn absolute_path(path: &Path) -> StorageResult<PathBuf> {
    if path.is_absolute() {
        Ok(path.to_path_buf())
    } else {
        Ok(std::env::current_dir()?.join(path))
    }
}

fn resolve_project_path(root: &Path, relative: &str) -> StorageResult<PathBuf> {
    Ok(root.join(normalize_project_relative_path(Path::new(relative))?))
}

fn read_json<T: DeserializeOwned>(path: &Path) -> StorageResult<T> {
    Ok(serde_json::from_slice(&fs::read(path)?)?)
}

fn read_project_source<T: DeserializeOwned>(
    path: &Path,
    schema_version: impl FnOnce(&T) -> u32,
    dialogue: bool,
) -> StorageResult<T> {
    let bytes = fs::read(path)?;
    let incompatible =
        |detail| StorageError::IncompatibleProject(format!("{}: {detail}", path.display()));
    let error = match serde_json::from_slice::<T>(&bytes) {
        Ok(source) => {
            let version = schema_version(&source);
            if version > MAX_SOURCE_SCHEMA_VERSION {
                return Err(incompatible(format!("source schema v{version}")));
            }
            return Ok(source);
        }
        Err(error) => error,
    };
    if !error.is_data() {
        return Err(error.into());
    }
    let Ok(source) = serde_json::from_slice::<serde_json::Value>(&bytes) else {
        return Err(error.into());
    };
    if let Some(version) = source["schemaVersion"]
        .as_u64()
        .filter(|version| *version > u64::from(MAX_SOURCE_SCHEMA_VERSION))
    {
        return Err(incompatible(format!("source schema v{version}")));
    }
    let unknown_kind = source["nodes"]
        .as_array()
        .filter(|_| dialogue)
        .into_iter()
        .flatten()
        .filter_map(|node| node.get("type").filter(|kind| kind.is_string()))
        .find(|kind| NodeType::deserialize(*kind).is_err());
    if let Some(kind) = unknown_kind {
        return Err(incompatible(format!("unknown node type {kind}")));
    }
    Err(error.into())
}

fn write_json_atomic<T: Serialize>(path: &Path, value: &T) -> StorageResult<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let temp = path.with_extension(format!("{}.tmp", Uuid::new_v4()));
    let mut file = File::create(&temp)?;
    let mut bytes = serde_json::to_vec_pretty(value)?;
    bytes.push(b'\n');
    file.write_all(&bytes)?;
    file.sync_all()?;
    drop(file);

    #[cfg(windows)]
    if path.exists() {
        let backup = path.with_extension(format!("{}.bak", Uuid::new_v4()));
        fs::rename(path, &backup)?;
        if let Err(error) = fs::rename(&temp, path) {
            let _ = fs::rename(&backup, path);
            return Err(StorageError::Io(error));
        }
        fs::remove_file(backup)?;
        return Ok(());
    }

    fs::rename(temp, path)?;
    Ok(())
}

fn read_definition<T: DeserializeOwned>(path: &Path, key: &str) -> StorageResult<Vec<T>> {
    if !path.exists() {
        return Ok(Vec::new());
    }
    let value: serde_json::Value = read_json(path)?;
    Ok(serde_json::from_value(
        value
            .get(key)
            .cloned()
            .unwrap_or_else(|| serde_json::json!([])),
    )?)
}

fn write_definition<T: Serialize>(path: &Path, key: &str, items: &[T]) -> StorageResult<()> {
    let mut definition = serde_json::Map::new();
    definition.insert("schemaVersion".to_owned(), serde_json::json!(1));
    definition.insert(key.to_owned(), serde_json::to_value(items)?);
    write_json_atomic(path, &definition)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dialogue_creation_time_survives_saves_and_backfills_legacy_files() {
        let root = std::env::temp_dir().join(format!("siming-created-{}", Uuid::new_v4()));
        let mut snapshot = create_project(&root, "Created", "zh-CN").unwrap();
        let initial = snapshot.manifest.dialogues[0].created_at_unix_ms;
        assert!(initial.is_some());
        snapshot.dialogues[0].name = "Updated".to_owned();
        save_project(&snapshot).unwrap();
        assert_eq!(
            open_project(&root).unwrap().manifest.dialogues[0].created_at_unix_ms,
            initial
        );

        let manifest_path = root.join(PROJECT_FILE);
        let dialogue_path = root.join(&snapshot.manifest.dialogues[0].path);
        snapshot.manifest.dialogues[0].created_at_unix_ms = None;
        write_json_atomic(&manifest_path, &snapshot.manifest).unwrap();
        let before_open = fs::read(&manifest_path).unwrap();
        let file_created = fs::metadata(dialogue_path)
            .unwrap()
            .created()
            .ok()
            .and_then(unix_millis);
        let mut reopened = open_project(&root).unwrap();
        assert_eq!(
            reopened.manifest.dialogues[0].created_at_unix_ms,
            file_created
        );
        assert_eq!(fs::read(&manifest_path).unwrap(), before_open);
        reopened.dialogues[0].name = "Updated legacy dialogue".to_owned();
        save_project(&reopened).unwrap();
        let saved: ProjectManifest = read_json(&manifest_path).unwrap();
        assert_eq!(saved.dialogues[0].created_at_unix_ms, file_created);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn rich_text_upgrade_backs_up_round_trips_and_rejects_downgrade() {
        let root = std::env::temp_dir().join(format!("siming-rich-{}", Uuid::new_v4()));
        let mut snapshot = create_project(&root, "Rich", "zh-CN").unwrap();
        let original = fs::read(root.join(PROJECT_FILE)).unwrap();
        snapshot.manifest.schema_version = 2;
        snapshot.dialogues[0].schema_version = 2;
        let node = &mut snapshot.dialogues[0].nodes[0];
        node.node_type = siming_core::NodeType::Dialogue;
        node.data.insert("text".to_owned(), serde_json::json!({"zh-CN":{"version":1,"runs":[{"text":"中文\n<text>","style":{"bold":true,"italic":true,"color":"#ABCDEF"}}]}}));
        save_project(&snapshot).unwrap();
        let backup = fs::read_dir(root.join(".siming/backups"))
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .path();
        assert_eq!(fs::read(backup.join(PROJECT_FILE)).unwrap(), original);
        let reopened = open_project(&root).unwrap();
        assert_eq!(
            serde_json::to_value(reopened.dialogues).unwrap(),
            serde_json::to_value(&snapshot.dialogues).unwrap()
        );
        snapshot.manifest.schema_version = 1;
        assert!(save_project(&snapshot).is_err());
        snapshot.manifest.schema_version = 2;
        snapshot.dialogues[0]
            .nodes
            .iter_mut()
            .find(|n| n.node_type == siming_core::NodeType::Dialogue)
            .unwrap()
            .data
            .insert(
                "text".to_owned(),
                serde_json::json!({"zh-CN":{"version":99,"runs":[]}}),
            );
        assert!(save_project(&snapshot).is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn changing_dialogue_root_copies_documents_and_preserves_originals() {
        let root = std::env::temp_dir().join(format!("siming-root-copy-{}", Uuid::new_v4()));
        let mut snapshot = create_project(&root, "Copy", "zh-CN").unwrap();
        let old_path = snapshot.manifest.dialogues[0].path.clone();
        let original = fs::read(root.join(&old_path)).unwrap();
        snapshot.manifest.paths.dialogues = "stories/".to_owned();
        snapshot.manifest.dialogue_directories = vec!["stories".to_owned()];
        snapshot.manifest.dialogues[0].path = "stories/intro.json".to_owned();
        snapshot.dialogues[0].name = "Updated copy".to_owned();
        save_project(&snapshot).unwrap();
        assert_eq!(fs::read(root.join(&old_path)).unwrap(), original);
        let reopened = open_project(&root).unwrap();
        assert_eq!(reopened.dialogues[0].name, "Updated copy");
        save_project(&reopened).unwrap();
        assert_eq!(fs::read(root.join(&old_path)).unwrap(), original);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn root_migration_refuses_to_overwrite_unrelated_destination() {
        let root = std::env::temp_dir().join(format!("siming-root-conflict-{}", Uuid::new_v4()));
        let mut snapshot = create_project(&root, "Copy", "zh-CN").unwrap();
        let original_manifest = fs::read(root.join(PROJECT_FILE)).unwrap();
        fs::create_dir_all(root.join("stories")).unwrap();
        fs::write(root.join("stories/intro.json"), "existing content").unwrap();
        snapshot.manifest.paths.dialogues = "stories/".to_owned();
        snapshot.manifest.dialogues[0].path = "stories/intro.json".to_owned();
        assert!(save_project(&snapshot).is_err());
        assert_eq!(
            fs::read_to_string(root.join("stories/intro.json")).unwrap(),
            "existing content"
        );
        assert_eq!(
            fs::read(root.join(PROJECT_FILE)).unwrap(),
            original_manifest
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn character_groups_and_membership_survive_save_and_reopen() {
        let root = std::env::temp_dir().join(format!("siming-groups-{}", Uuid::new_v4()));
        let mut snapshot = create_project(&root, "Groups", "zh-CN").unwrap();
        let group_id = Uuid::new_v4().to_string();
        snapshot
            .manifest
            .character_groups
            .push(siming_core::CharacterGroup {
                id: group_id.clone(),
                name: "Heroes".to_owned(),
            });
        snapshot.resources.characters.push(serde_json::from_value(serde_json::json!({
            "id": Uuid::new_v4().to_string(), "key": "hero", "name": { "zh-CN": "Hero" }, "groupId": group_id
        })).unwrap());
        save_project(&snapshot).unwrap();
        let reopened = open_project(&root).unwrap();
        assert_eq!(
            reopened.manifest.character_groups,
            snapshot.manifest.character_groups
        );
        assert_eq!(reopened.resources.characters, snapshot.resources.characters);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn variable_groups_and_membership_survive_save_and_reopen() {
        let root = std::env::temp_dir().join(format!("siming-variable-groups-{}", Uuid::new_v4()));
        let mut snapshot = create_project(&root, "Groups", "zh-CN").unwrap();
        let group_id = Uuid::new_v4().to_string();
        snapshot
            .manifest
            .variable_groups
            .push(siming_core::CharacterGroup {
                id: group_id.clone(),
                name: "Story".to_owned(),
            });
        snapshot.resources.variables.push(serde_json::from_value(serde_json::json!({
            "id": Uuid::new_v4().to_string(), "key": "story_flag", "type": "boolean", "defaultValue": false, "groupId": group_id
        })).unwrap());
        save_project(&snapshot).unwrap();
        let reopened = open_project(&root).unwrap();
        assert_eq!(
            reopened.manifest.variable_groups,
            snapshot.manifest.variable_groups
        );
        assert_eq!(reopened.resources.variables, snapshot.resources.variables);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn normalizes_safe_relative_paths() {
        assert_eq!(
            normalize_project_relative_path(Path::new("./dialogues/intro.json")).unwrap(),
            PathBuf::from("dialogues/intro.json")
        );
    }

    #[test]
    fn rejects_parent_traversal() {
        assert!(matches!(
            normalize_project_relative_path(Path::new("../outside.json")),
            Err(StorageError::EscapesProject)
        ));
    }

    #[test]
    fn opening_a_project_distinguishes_incompatible_source_from_invalid_json() {
        let root = std::env::temp_dir().join(format!("siming-storage-{}", Uuid::new_v4()));
        let snapshot = create_project(&root, "兼容性测试", "zh-CN").unwrap();
        let dialogue_path = root.join(&snapshot.manifest.dialogues[0].path);
        let mut dialogue: serde_json::Value = read_json(&dialogue_path).unwrap();

        dialogue["nodes"][1]["type"] = serde_json::json!("future-node");
        write_json_atomic(&dialogue_path, &dialogue).unwrap();
        assert!(matches!(
            open_project(&root),
            Err(StorageError::IncompatibleProject(detail)) if detail.contains("future-node")
        ));

        dialogue["nodes"][1]["type"] = serde_json::json!(42);
        write_json_atomic(&dialogue_path, &dialogue).unwrap();
        assert!(matches!(open_project(&root), Err(StorageError::Json(_))));

        fs::write(&dialogue_path, "{\"nodes\":[").unwrap();
        assert!(matches!(open_project(&root), Err(StorageError::Json(_))));

        let manifest_path = root.join(PROJECT_FILE);
        let mut manifest = snapshot.manifest;
        manifest.schema_version = MAX_SOURCE_SCHEMA_VERSION + 1;
        write_json_atomic(&manifest_path, &manifest).unwrap();
        assert!(matches!(
            open_project(&root),
            Err(StorageError::IncompatibleProject(detail)) if detail.contains("source schema")
        ));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn creates_saves_and_reopens_a_project() {
        let root = std::env::temp_dir().join(format!("siming-storage-{}", Uuid::new_v4()));
        let mut snapshot = create_project(&root, "测试项目", "zh-CN").unwrap();
        assert_eq!(
            snapshot.manifest.locales,
            ["zh-CN", "zh-TW", "en-US", "ja-JP", "ko-KR"]
        );
        assert_eq!(
            snapshot.manifest.export_layout,
            ExportLayout::DirectoryChunks
        );
        let original_marker = root.join("测试项目.siming");
        assert!(original_marker.is_file());
        snapshot
            .manifest
            .dialogue_directories
            .push("dialogues/空目录".to_owned());
        snapshot.manifest.name = "已修改".to_owned();
        save_project(&snapshot).unwrap();
        assert!(root.join("dialogues/空目录").is_dir());
        let renamed_marker = root.join("已修改.siming");
        assert!(renamed_marker.is_file());
        assert!(!original_marker.exists());

        let marker: ProjectMarker = read_json(&renamed_marker).unwrap();
        assert_eq!(marker.project_id, snapshot.manifest.project_id);
        assert_eq!(marker.manifest, PROJECT_FILE);

        fs::remove_file(&renamed_marker).unwrap();
        let reopened = open_project(&root).unwrap();
        assert!(renamed_marker.is_file());
        assert_eq!(reopened.manifest.name, "已修改");
        assert_eq!(reopened.dialogues.len(), 1);

        let reopened_from_marker = open_project(&renamed_marker).unwrap();
        assert_eq!(reopened_from_marker.manifest.name, "已修改");

        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn imports_and_reads_a_character_avatar_inside_the_project() {
        let root = std::env::temp_dir().join(format!("siming-avatar-{}", Uuid::new_v4()));
        let source = std::env::temp_dir().join(format!("siming-avatar-{}.png", Uuid::new_v4()));
        create_project(&root, "头像测试", "zh-CN").unwrap();
        fs::write(&source, b"fake-png").unwrap();
        let character_id = Uuid::new_v4().to_string();

        let relative = import_character_avatar(&root, &character_id, &source).unwrap();

        assert!(relative.starts_with("assets/characters/"));
        assert_eq!(read_project_asset(&root, &relative).unwrap(), b"fake-png");
        fs::remove_file(source).unwrap();
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn save_rejects_external_changes_using_open_baseline() {
        let root = std::env::temp_dir().join(format!("siming-conflict-{}", Uuid::new_v4()));
        create_project(&root, "Conflict", "zh-CN").unwrap();
        let mut opened = open_project(&root).unwrap();
        fs::write(
            root.join("definitions/variables.json"),
            b"{\"schemaVersion\":1,\"variables\":[]}",
        )
        .unwrap();
        opened.manifest.name = "edited in Siming".to_owned();
        let error = save_project_checked(&opened).unwrap_err();
        assert!(matches!(error, StorageError::ExternalChange { .. }));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn opening_project_rolls_back_an_interrupted_transaction() {
        let root = std::env::temp_dir().join(format!("siming-recovery-{}", Uuid::new_v4()));
        let snapshot = create_project(&root, "Recovery", "zh-CN").unwrap();
        let transaction = transaction_root(&root).join("interrupted");
        fs::create_dir_all(transaction.join("backup/dialogues")).unwrap();
        let original = fs::read(root.join("dialogues/intro.json")).unwrap();
        fs::write(transaction.join("backup/dialogues/intro.json"), &original).unwrap();
        fs::write(root.join("dialogues/intro.json"), b"broken").unwrap();
        write_json_atomic(
            &transaction.join("journal.json"),
            &TransactionJournal {
                files: vec![TransactionFile {
                    relative: "dialogues/intro.json".to_owned(),
                    existed: true,
                }],
            },
        )
        .unwrap();
        let reopened = open_project(&root).unwrap();
        assert_eq!(
            reopened.saved_fingerprint,
            Some(project_fingerprint(&root, &snapshot.manifest).unwrap())
        );
        assert!(!transaction.exists());
        fs::remove_dir_all(root).unwrap();
    }
}
