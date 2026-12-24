#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Write},
    process::{ChildStdin, Command, Stdio},
    sync::{atomic::{AtomicU64, Ordering}, Arc, Mutex},
};
use tauri::{Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tokio::sync::oneshot;

type Reply = Result<Value, String>;
type Pending = Arc<Mutex<Option<HashMap<u64, oneshot::Sender<Reply>>>>>;

struct Backend {
    input: Mutex<ChildStdin>,
    pending: Pending,
    next: AtomicU64,
}

#[tauri::command]
async fn backend(state: State<'_, Backend>, method: String, data: Value) -> Reply {
    let id = state.next.fetch_add(1, Ordering::Relaxed);
    let (sender, receiver) = oneshot::channel();
    state.pending.lock().unwrap().as_mut().ok_or("Desktop backend stopped")?.insert(id, sender);
    let result = writeln!(state.input.lock().unwrap(), "{}", json!({ "id":id, "method":method, "data":data }));
    if let Err(error) = result {
        if let Some(pending) = state.pending.lock().unwrap().as_mut() {
            pending.remove(&id);
        }
        return Err(error.to_string());
    }
    receiver.await.map_err(|_| "Desktop backend disconnected".to_string())?
}

#[tauri::command]
async fn select_path(app: tauri::AppHandle, purpose: String) -> Option<String> {
    let mut dialog = app.dialog().file();
    if purpose == "key" {
        dialog = dialog.set_title("选择 SSH 私钥");
        if let Ok(home) = app.path().home_dir() {
            dialog = dialog.set_directory(home.join(".ssh"));
        }
        dialog.blocking_pick_file().map(|path| path.to_string())
    } else {
        if purpose == "project" {
            dialog = dialog.set_title("选择项目的上级文件夹");
        }
        dialog.blocking_pick_folder().map(|path| path.to_string())
    }
}

#[tauri::command]
fn desktop_info() -> Value {
    json!({ "platform": std::env::consts::OS, "arch": std::env::consts::ARCH })
}

#[tauri::command]
fn workspace(app: tauri::AppHandle) -> Result<String, String> {
    let root = app.path().home_dir().map_err(|error| error.to_string())?.join(".uwa").join("workspace");
    std::fs::create_dir_all(&root).map_err(|error| error.to_string())?;
    Ok(root.to_string_lossy().into_owned())
}

#[tauri::command]
async fn export_view(app: tauri::AppHandle, html: String) -> Result<(), String> {
    if html.len() > 3_000_000 {return Err("内容过大".into());}
    if let Some(file) = app.dialog().file().set_file_name("Uwa.html").add_filter("HTML", &["html"]).blocking_save_file() {
        let path = file.into_path().map_err(|e| e.to_string())?;
        if path.extension().and_then(|s| s.to_str()) != Some("html") {return Err("请使用 .html 后缀".into());}
        std::fs::write(path, html).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn open_source(url: String) -> Result<(), String> {
    let parsed = tauri::Url::parse(&url).map_err(|err| err.to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {return Err("无效的来源链接".into());}
    open::that(parsed.as_str()).map_err(|err| err.to_string())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let folder = app.path().resource_dir()?.join("sidecar");
            let mut command = Command::new(folder.join(if cfg!(windows) { "node.exe" } else { "node" }));
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                command.creation_flags(0x08000000);
            }
            #[cfg(target_os = "macos")]
            {
                let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
                let path = Command::new(shell).args(["-ilc", "printf '\\n%s' \"$PATH\""]).output().ok()
                    .filter(|out| out.status.success())
                    .and_then(|out| String::from_utf8(out.stdout).ok())
                    .and_then(|out| out.lines().last().map(str::to_owned))
                    .filter(|path| !path.is_empty());
                command.env("PATH", path.unwrap_or_else(|| format!("{}:/opt/homebrew/bin:/usr/local/bin", std::env::var("PATH").unwrap_or_default())));
            }
            let mut child = command.arg(folder.join("sidecar.cjs")).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn()?;
            let input = child.stdin.take().ok_or("Backend stdin unavailable")?;
            let output = child.stdout.take().ok_or("Backend stdout unavailable")?;
            let pending: Pending = Arc::new(Mutex::new(Some(HashMap::new())));
            let replies = pending.clone();
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                for line in BufReader::new(output).lines().map_while(Result::ok) {
                    let Ok(event) = serde_json::from_str::<Value>(&line) else { continue };
                    if let Some(key) = event["id"].as_u64() {
                        if let Some(sender) = replies.lock().unwrap().as_mut().and_then(|pending| pending.remove(&key)) {
                            let reply = match event["error"].as_str() {
                                Some(error) => Err(error.to_owned()),
                                None => Ok(event["value"].clone()),
                            };
                            let _ = sender.send(reply);
                        }
                    } else {
                        let _ = handle.emit("backend-output", event);
                    }
                }
                replies.lock().unwrap().take();
                let _ = child.wait();
                let _ = handle.emit("backend-stopped", ());
            });
            app.manage(Backend { input: Mutex::new(input), pending, next: AtomicU64::new(1) });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![backend, select_path, workspace, export_view, open_source, desktop_info])
        .run(tauri::generate_context!())
        .expect("Could not start Uwa");
}
