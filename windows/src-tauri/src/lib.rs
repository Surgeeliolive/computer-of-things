mod secret;
#[cfg(windows)]
mod youtube;

use tauri_plugin_sql::{Migration, MigrationKind};

/// Connection string shared with the frontend (`src/lib/db/tauriDriver.ts`).
/// The SQLite file lives in the app's config directory, e.g.
/// `%APPDATA%\com.computerofthings.desktop\computer_of_things.db` on Windows.
const DB_URL: &str = "sqlite:computer_of_things.db";

fn migrations() -> Vec<Migration> {
    vec![Migration {
        version: 1,
        description: "create_initial_tables",
        // Single source of truth: the browser preview (sql.js) runs this same file.
        sql: include_str!("../migrations/0001_init.sql"),
        kind: MigrationKind::Up,
    }]
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations(DB_URL, migrations())
                .build(),
        )
        // Lets the AI Tutor call OpenAI / Claude / Ollama from Rust, so no CORS issues.
        .plugin(tauri_plugin_http::init())
        // Opens external links (videos, sources, GitHub) in the default browser.
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![secret::seal_key, secret::open_key])
        .setup(|app| {
            use tauri::Manager;
            // Version 1.0.0 kept cookies from AI providers in this file. Nothing uses it any more.
            if let Ok(dir) = app.path().app_cache_dir() {
                let _ = std::fs::remove_file(dir.join(".cookies"));
            }
            #[cfg(windows)]
            {
                let id = app.config().identifier.clone();
                if let Some(window) = app.get_webview_window("main") {
                    // If this fails, videos still work with the general address.
                    window.with_webview(move |view| {
                        if let Err(e) = youtube::identify(view, &id) {
                            eprintln!("could not set the app ID for YouTube: {e}");
                        }
                    })?;
                }
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Computer of Things");
}
