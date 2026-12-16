use serde::Serialize;
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{Manager, RunEvent};

const SERVICE_NAME: &str = "app.orrery.studio";
const BACKEND_ADDR: &str = "127.0.0.1:8000";

struct ManagedBackend(Mutex<Option<Child>>);

#[derive(Serialize)]
struct DesktopRuntimeInfo {
    mode: &'static str,
    platform: &'static str,
    arch: &'static str,
    app_version: &'static str,
    keychain_backend: &'static str,
    backend_url: &'static str,
}

#[derive(Serialize)]
struct BackendHealth {
    ok: bool,
    endpoint: &'static str,
}

fn keychain_label() -> &'static str {
    if cfg!(target_os = "windows") {
        "Windows Credential Manager"
    } else if cfg!(target_os = "macos") {
        "macOS Keychain"
    } else {
        "Linux Secret Service"
    }
}

fn sanitize_provider(provider: &str) -> Result<String, String> {
    let cleaned: String = provider
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .take(48)
        .collect();
    if cleaned.is_empty() {
        return Err("Invalid provider identifier".to_string());
    }
    Ok(format!("api_key:{cleaned}"))
}

fn is_backend_listening() -> bool {
    let addr: SocketAddr = BACKEND_ADDR.parse().unwrap();
    TcpStream::connect_timeout(&addr, Duration::from_millis(350)).is_ok()
}

fn spawn_local_backend_if_needed() -> Option<Child> {
    if is_backend_listening() {
        return None;
    }

    // Locate sibling `backend/` directory relative to workspace or executable
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("backend"));
        if let Some(parent) = cwd.parent() {
            candidates.push(parent.join("backend"));
            if let Some(grand) = parent.parent() {
                candidates.push(grand.join("backend"));
            }
        }
    }

    for backend_dir in candidates {
        let py = if cfg!(target_os = "windows") {
            backend_dir.join(".venv").join("Scripts").join("python.exe")
        } else {
            backend_dir.join(".venv").join("bin").join("python")
        };
        if py.exists() {
            let mut cmd = Command::new(py);
            cmd.current_dir(&backend_dir)
                .args(["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8000"]);
            if let Ok(child) = cmd.spawn() {
                return Some(child);
            }
        }
    }
    None
}

#[tauri::command]
fn get_desktop_runtime_info() -> DesktopRuntimeInfo {
    DesktopRuntimeInfo {
        mode: "tauri_desktop",
        platform: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        app_version: env!("CARGO_PKG_VERSION"),
        keychain_backend: keychain_label(),
        backend_url: "http://127.0.0.1:8000",
    }
}

#[tauri::command]
fn check_backend_health() -> BackendHealth {
    BackendHealth {
        ok: is_backend_listening(),
        endpoint: "http://127.0.0.1:8000/api/health",
    }
}

#[tauri::command]
fn save_api_secret(provider: String, secret: String) -> Result<(), String> {
    let account = sanitize_provider(&provider)?;
    let entry = keyring::Entry::new(SERVICE_NAME, &account).map_err(|e| e.to_string())?;
    entry.set_password(secret.trim()).map_err(|e| e.to_string())
}

#[tauri::command]
fn load_api_secret(provider: String) -> Result<Option<String>, String> {
    let account = sanitize_provider(&provider)?;
    let entry = keyring::Entry::new(SERVICE_NAME, &account).map_err(|e| e.to_string())?;
    match entry.get_password() {
        Ok(val) => Ok(Some(val)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
fn delete_api_secret(provider: String) -> Result<(), String> {
    let account = sanitize_provider(&provider)?;
    let entry = keyring::Entry::new(SERVICE_NAME, &account).map_err(|e| e.to_string())?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .manage(ManagedBackend(Mutex::new(None)))
        .setup(|app| {
            if let Some(child) = spawn_local_backend_if_needed() {
                if let Ok(mut guard) = app.state::<ManagedBackend>().0.lock() {
                    *guard = Some(child);
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_desktop_runtime_info,
            check_backend_health,
            save_api_secret,
            load_api_secret,
            delete_api_secret,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Orrery Desktop application");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            if let Ok(mut guard) = app_handle.state::<ManagedBackend>().0.lock() {
                if let Some(mut child) = guard.take() {
                    let _ = child.kill();
                }
            }
        }
    });
}
