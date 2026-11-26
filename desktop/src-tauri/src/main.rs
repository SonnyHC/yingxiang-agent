#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde_json::{json, Value};
use std::{collections::HashMap, fs, io::{self, Write}, path::Path, process::Stdio, sync::Mutex, time::Duration};
use tauri::{ipc::{Channel, InvokeBody, Request}, AppHandle, Manager, State};
use tokio::{io::{AsyncBufReadExt, AsyncWriteExt, BufReader}, process::Command, sync::oneshot};
use uuid::Uuid;

struct Desktop {
    install_id: String,
    jobs: Mutex<HashMap<String, Option<oneshot::Sender<()>>>>,
}

fn install_id(directory: &Path) -> io::Result<String> {
    fs::create_dir_all(directory)?;
    let path = directory.join("installation-id");
    if !path.exists() {
        let mut pending = tempfile::NamedTempFile::new_in(directory)?;
        write!(pending, "{}", Uuid::new_v4())?;
        if let Err(e) = pending.persist_noclobber(&path) {
            if e.error.kind() != io::ErrorKind::AlreadyExists { return Err(e.error); }
        }
    }
    let id = Uuid::parse_str(fs::read_to_string(path)?.trim())
        .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "安装标识文件损坏。"))?;
    Ok(id.to_string())
}

async fn run_sidecar(app: &AppHandle, payload: Vec<u8>, events: &Channel<Value>) -> Result<Value, String> {
    let executable = std::env::current_exe().map_err(|_| "未找到程序目录。")?;
    let node = executable.with_file_name(if cfg!(windows) { "yuepian-node.exe" } else { "yuepian-node" });
    let script = app.path().resource_dir().map_err(|_| "未找到安装资源。")?.join("agent.mjs");
    let mut command = Command::new(node);
    command.env_clear();
    for name in ["SystemRoot", "WINDIR", "TEMP", "TMP", "TMPDIR", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy"] {
        if let Some(value) = std::env::var_os(name) { command.env(name, value); }
    }
    command.env("NODE_USE_ENV_PROXY", "1").arg(script)
        .kill_on_drop(true).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
    #[cfg(windows)]
    command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    let mut child = command.spawn().map_err(|_| "启动本地判读进程失败，请检查安装包。")?;
    let mut stdin = child.stdin.take().ok_or("未连接本地判读进程。")?;
    stdin.write_all(&payload).await.map_err(|_| "传输检查资料失败。")?;
    drop(stdin);
    let mut lines = BufReader::new(child.stdout.take().ok_or("未连接判读结果通道。")?).lines();
    let mut terminal = None;
    while let Some(line) = lines.next_line().await.map_err(|_| "本地结果通道已关闭。")? {
        let event: Value = serde_json::from_str(&line).map_err(|_| "本地判读输出格式有误。")?;
        match event["type"].as_str() {
            Some("progress") if terminal.is_none() => events.send(event).map_err(|_| "工作台已关闭。")?,
            Some("result" | "error") if terminal.is_none() => terminal = Some(event),
            _ => return Err("接收到无效判读事件。".into()),
        }
    }
    if !child.wait().await.map_err(|_| "读取判读进程状态失败。")?.success() {
        return Err("本地判读意外中断。".into());
    }
    terminal.ok_or_else(|| "本地判读未返回结果。".into())
}

#[tauri::command]
async fn run_operation(app: AppHandle, state: State<'_, Desktop>, id: String, method: String, input: Value, events: Channel<Value>) -> Result<Value, String> {
    if Uuid::parse_str(&id).is_err() || !matches!(method.as_str(), "status" | "analyze" | "chat") { return Err("请求格式有误。".into()); }
    let payload = serde_json::to_vec(&json!({"method": method, "input": input, "installId": state.install_id})).map_err(|_| "输入格式有误。")?;
    if payload.len() > 12_001_024 { return Err("检查资料超过大小限制。".into()); }
    let (stop, cancelled) = oneshot::channel();
    {
        let mut jobs = state.jobs.lock().map_err(|_| "工作台忙，请重试。")?;
        if jobs.len() >= 4 || jobs.contains_key(&id) { return Err("已有操作正在处理，请稍后重试。".into()); }
        jobs.insert(id.clone(), Some(stop));
    }
    let result = if events.send(json!({"type": "ready"})).is_err() {
        Err("工作台已关闭。".into())
    } else {
        tokio::select! {
            _ = cancelled => Ok(json!({"type": "error", "status": 499, "code": "REQUEST_CANCELLED", "error": "请求已取消。"})),
            result = tokio::time::timeout(Duration::from_secs(610), run_sidecar(&app, payload, &events)) =>
                result.unwrap_or_else(|_| Ok(json!({"type":"error", "status":504, "code":"ANALYSIS_TIMEOUT", "error":"本次判读已超时。"})))
        }
    };
    if let Ok(mut jobs) = state.jobs.lock() { jobs.remove(&id); }
    result
}

#[tauri::command]
fn cancel_operation(state: State<'_, Desktop>, id: String) {
    if let Ok(mut jobs) = state.jobs.lock() {
        if let Some(stop) = jobs.get_mut(&id).and_then(Option::take) { let _ = stop.send(()); }
    }
}

#[tauri::command]
async fn save_file(request: Request<'_>) -> Result<bool, String> {
    let (name, bytes) = {
        let encoded = request.headers().get("x-report-filename").and_then(|v| v.to_str().ok()).ok_or("缺少报告文件名。")?;
        let name = percent_encoding::percent_decode_str(encoded).decode_utf8().map_err(|_| "文件名格式有误。")?.into_owned();
        if name.len() > 230 || name.contains('/') || name.contains('\\') || !["pdf", "txt"].contains(&name.rsplit('.').next().unwrap_or("")) { return Err("报告文件名无效。".into()); }
        let InvokeBody::Raw(bytes) = request.body() else { return Err("报告内容格式有误。".into()); };
        if bytes.len() > 64 * 1024 * 1024 { return Err("导出内容超过大小限制。".into()); }
        (name, bytes.clone())
    };
    let extension = if name.ends_with(".pdf") { "pdf" } else { "txt" };
    let Some(file) = rfd::AsyncFileDialog::new().set_file_name(name).add_filter("报告", &[extension]).save_file().await else { return Ok(false); };
    let path = file.path().to_path_buf();
    tauri::async_runtime::spawn_blocking(move || -> io::Result<()> {
        let mut temp = tempfile::NamedTempFile::new_in(path.parent().ok_or(io::ErrorKind::InvalidInput)?)?;
        temp.write_all(&bytes)?;
        temp.persist(path)?;
        Ok(())
    }).await.map_err(|_| "保存任务已中断。")?.map_err(|_| "报告保存失败，请检查文件夹权限和可用空间。")?;
    Ok(true)
}

#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    let link = tauri::Url::parse(&url).map_err(|_| "链接格式无效。")?;
    if link.scheme() != "https" || link.host_str().is_none() || !link.username().is_empty() || link.password().is_some() { return Err("仅支持 HTTPS 资料链接。".into()); }
    open::that_detached(link.as_str()).map_err(|_| "打开资料链接失败。".into())
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let directory = app.path().app_local_data_dir()?;
            app.manage(Desktop { install_id: install_id(&directory)?, jobs: Mutex::default() });
            tauri::WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?
                .on_navigation(|url| (url.scheme() == "tauri" && url.host_str() == Some("localhost"))
                    || (matches!(url.scheme(), "http" | "https") && url.host_str() == Some("tauri.localhost")))
                .build()?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                if let Some(state) = window.try_state::<Desktop>() {
                    if let Ok(mut jobs) = state.jobs.lock() {
                        for stop in jobs.drain().filter_map(|(_, stop)| stop) { let _ = stop.send(()); }
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![run_operation, cancel_operation, save_file, open_external])
        .run(tauri::generate_context!())
        .expect("desktop startup failed");
}
