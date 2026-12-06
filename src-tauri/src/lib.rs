#[cfg_attr(mobile, tauri::mobile_entry_point)]
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize};

// Jarak overlay dari tepi bawah monitor/taskbar dalam pixel.
// Naikkan nilainya jika overlay masih terlalu rendah pada PC tertentu.
const TASKBAR_SAFE_GAP: i32 = 48;

#[tauri::command]
fn set_overlay_gap(app: AppHandle, gap: i32) -> Result<(), String> {
    let window = app.get_webview_window("overlay").ok_or("Overlay window tidak ditemukan")?;
    let monitor = window.current_monitor().map_err(|error| error.to_string())?.ok_or("Monitor tidak ditemukan")?;
    let height = 120_i32;
    let safe_gap = gap.clamp(0, 300);
    let position = monitor.position();
    let size = monitor.size();
    window.set_size(PhysicalSize::new(size.width, height as u32)).map_err(|error| error.to_string())?;
    window.set_position(PhysicalPosition::new(position.x, position.y + size.height as i32 - height - safe_gap)).map_err(|error| error.to_string())?;
    Ok(())
}

pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![set_overlay_gap])
        .setup(|app| {
            if let Some(window) = app.get_webview_window("overlay") {
                if let Some(monitor) = window.current_monitor()? {
                    let size = monitor.size();
                    let monitor_position = monitor.position();
                    let overlay_height = 120_i32;
                    let x = monitor_position.x;
                    let y = monitor_position.y + size.height as i32 - overlay_height - TASKBAR_SAFE_GAP;
                    window.set_size(PhysicalSize::new(size.width, overlay_height as u32))?;
                    window.set_position(PhysicalPosition::new(x, y))?;
                    window.set_ignore_cursor_events(true)?;
                }
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
