//! Serves the studio page and the song files.
//!
//!     sirens-server [--listen 127.0.0.1:8484] [--web DIR] [--songs DIR]
//!
//! Listens on this machine only by default. Browsers allow low-latency audio only over
//! HTTPS, so remote access goes through a proxy such as `tailscale serve`.

use axum::http::{header, HeaderValue, StatusCode};
use axum::{routing::get, Json, Router};
use std::path::{Path, PathBuf};
use tower_http::compression::CompressionLayer;
use tower_http::services::ServeDir;
use tower_http::set_header::SetResponseHeaderLayer;

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let option = |name: &str, default: &str| {
        let i = args.iter().position(|a| a == name);
        i.and_then(|i| args.get(i + 1)).cloned().unwrap_or_else(|| default.into())
    };
    let listen = option("--listen", "127.0.0.1:8484");
    let web = PathBuf::from(option("--web", "studio/web/dist"));
    let songs = PathBuf::from(option("--songs", "assets/songs"));
    for (what, dir) in [("page", &web), ("songs", &songs)] {
        if !dir.is_dir() {
            eprintln!("The {what} folder {} does not exist.", dir.display());
            std::process::exit(1);
        }
    }

    let app = Router::new()
        .route("/api/songs", get({
            let songs = songs.clone();
            move || async move { list(&songs).await.map(Json) }
        }))
        .nest_service("/songs", ServeDir::new(songs))
        .fallback_service(ServeDir::new(web))
        // always ask whether a newer version exists, so a rebuild shows up on reload
        .layer(SetResponseHeaderLayer::overriding(
            header::CACHE_CONTROL,
            HeaderValue::from_static("no-cache"),
        ))
        .layer(CompressionLayer::new());
    let listener = tokio::net::TcpListener::bind(&listen).await.unwrap_or_else(|e| {
        eprintln!("Cannot listen on {listen}: {e}");
        std::process::exit(1);
    });
    println!("Sirens is running at http://{listen}");
    axum::serve(listener, app).await.unwrap();
}

/// Names of the song files, without the extension.
async fn list(dir: &Path) -> Result<Vec<String>, StatusCode> {
    let failed = |_| StatusCode::INTERNAL_SERVER_ERROR;
    let mut entries = tokio::fs::read_dir(dir).await.map_err(failed)?;
    let mut names = Vec::new();
    while let Some(entry) = entries.next_entry().await.map_err(failed)? {
        let path = entry.path();
        if path.extension().is_some_and(|e| e == "json") {
            names.extend(path.file_stem().and_then(|s| s.to_str()).map(String::from));
        }
    }
    names.sort();
    Ok(names)
}
