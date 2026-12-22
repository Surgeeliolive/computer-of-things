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
        // Opens external links (video fallbacks, store page) in the default browser.
        .plugin(tauri_plugin_opener::init())
        .run(tauri::generate_context!())
        .expect("error while running Computer of Things");
}
