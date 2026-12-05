//! Import/export of robot configuration XML files through native dialogs.

use serde::Serialize;
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

#[derive(Serialize)]
pub struct ImportedFile {
    name: String,
    contents: String,
}

#[tauri::command]
pub async fn import_config(app: AppHandle) -> Result<Option<ImportedFile>, String> {
    let Some(file) = app.dialog().file()
        .add_filter("Robot configuration", &["xml"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };

    let path = file.into_path().map_err(|e| e.to_string())?;
    let contents = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let name = path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();

    Ok(Some(ImportedFile { name, contents }))
}

#[tauri::command]
pub async fn export_config(app: AppHandle, name: String, contents: String) -> Result<bool, String> {
    let Some(file) = app.dialog().file()
        .add_filter("Robot configuration", &["xml"])
        .set_file_name(format!("{name}.xml"))
        .blocking_save_file()
    else {
        return Ok(false);
    };

    let path = file.into_path().map_err(|e| e.to_string())?;
    std::fs::write(path, contents).map_err(|e| e.to_string())?;
    Ok(true)
}
