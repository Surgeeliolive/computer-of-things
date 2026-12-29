fn main() {
    // Naming our own commands here means a window needs a permission in capabilities/ to use them.
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(&["seal_key", "open_key"])),
    )
    .expect("failed to run the Tauri build script")
}
