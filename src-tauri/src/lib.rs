#[cfg_attr(mobile, tauri::mobile_entry_point)]
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize};

#[cfg(windows)]
use std::collections::HashMap;
#[cfg(windows)]
use std::sync::{Mutex, OnceLock};

#[cfg(windows)]
use windows::Win32::Foundation::{HWND, RECT};
#[cfg(windows)]
use windows::Win32::Graphics::Gdi::{
    CombineRgn, CreateRectRgn, DeleteObject, SetWindowRgn, HGDIOBJ, RGN_OR,
};
#[cfg(windows)]
use windows::Win32::UI::WindowsAndMessaging::GetWindowRect;

#[cfg(windows)]
#[derive(Clone, Copy)]
struct BuddyHitRect {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}

#[cfg(windows)]
#[derive(Default)]
struct OverlayHitState {
    capture_pointer: bool,
    buddies: HashMap<String, BuddyHitRect>,
}

#[cfg(windows)]
static OVERLAY_HIT_STATES: OnceLock<Mutex<HashMap<isize, OverlayHitState>>> = OnceLock::new();

#[cfg(windows)]
fn overlay_hit_states() -> &'static Mutex<HashMap<isize, OverlayHitState>> {
    OVERLAY_HIT_STATES.get_or_init(|| Mutex::new(HashMap::new()))
}

#[cfg(windows)]
fn apply_overlay_region(hwnd: HWND, state: &OverlayHitState) -> Result<(), String> {
    unsafe {
        let mut window_rect = RECT::default();
        GetWindowRect(hwnd, &mut window_rect).map_err(|error| error.to_string())?;
        let region = CreateRectRgn(0, 0, 0, 0);
        if region.0.is_null() {
            return Err("Gagal membuat region overlay".to_string());
        }

        if state.capture_pointer {
            let full_region = CreateRectRgn(
                0,
                0,
                window_rect.right - window_rect.left,
                window_rect.bottom - window_rect.top,
            );
            if full_region.0.is_null() {
                let _ = DeleteObject(HGDIOBJ(region.0));
                return Err("Gagal membuat region drag overlay".to_string());
            }
            CombineRgn(Some(region), Some(region), Some(full_region), RGN_OR);
            let _ = DeleteObject(HGDIOBJ(full_region.0));
        } else {
            for rect in state.buddies.values() {
                let local_left = (rect.left - window_rect.left).max(0);
                let local_top = (rect.top - window_rect.top).max(0);
                let local_right =
                    (rect.right - window_rect.left).min(window_rect.right - window_rect.left);
                let local_bottom =
                    (rect.bottom - window_rect.top).min(window_rect.bottom - window_rect.top);
                if local_right <= local_left || local_bottom <= local_top {
                    continue;
                }
                let buddy_region = CreateRectRgn(local_left, local_top, local_right, local_bottom);
                if buddy_region.0.is_null() {
                    let _ = DeleteObject(HGDIOBJ(region.0));
                    return Err("Gagal membuat region buddy".to_string());
                }
                CombineRgn(Some(region), Some(region), Some(buddy_region), RGN_OR);
                let _ = DeleteObject(HGDIOBJ(buddy_region.0));
            }
        }

        if SetWindowRgn(hwnd, Some(region), true) == 0 {
            let _ = DeleteObject(HGDIOBJ(region.0));
            return Err("Gagal menerapkan region overlay".to_string());
        }
    }
    Ok(())
}

#[tauri::command]
fn set_overlay_buddy_hit_rect(
    app: AppHandle,
    buddy_id: String,
    x: Option<i32>,
    y: Option<i32>,
    width: Option<i32>,
    height: Option<i32>,
) -> Result<(), String> {
    #[cfg(windows)]
    {
        let window = app
            .get_webview_window("overlay")
            .ok_or("Overlay window tidak ditemukan")?;
        let hwnd = window.hwnd().map_err(|error| error.to_string())?;
        let mut states = overlay_hit_states()
            .lock()
            .map_err(|_| "Overlay hit-test state terkunci".to_string())?;
        let state = states.entry(hwnd.0 as isize).or_default();
        if let (Some(x), Some(y), Some(width), Some(height)) = (x, y, width, height) {
            state.buddies.insert(
                buddy_id,
                BuddyHitRect {
                    left: x,
                    top: y,
                    right: x.saturating_add(width.max(1)),
                    bottom: y.saturating_add(height.max(1)),
                },
            );
        } else {
            state.buddies.remove(&buddy_id);
        }
        apply_overlay_region(hwnd, state)?;
    }
    #[cfg(not(windows))]
    let _ = (app, buddy_id, x, y, width, height);
    Ok(())
}

#[tauri::command]
fn set_overlay_drag_capture(app: AppHandle, capturing: bool) -> Result<(), String> {
    #[cfg(windows)]
    {
        let window = app
            .get_webview_window("overlay")
            .ok_or("Overlay window tidak ditemukan")?;
        let hwnd = window.hwnd().map_err(|error| error.to_string())?;
        let mut states = overlay_hit_states()
            .lock()
            .map_err(|_| "Overlay hit-test state terkunci".to_string())?;
        let state = states.entry(hwnd.0 as isize).or_default();
        state.capture_pointer = capturing;
    }
    #[cfg(not(windows))]
    let _ = (app, capturing);
    Ok(())
}

#[tauri::command]
fn set_overlay_gap(app: AppHandle, gap: i32) -> Result<(), String> {
    let _ = (app, gap);
    Ok(())
}

#[tauri::command]
fn set_overlay_dragging(app: AppHandle, dragging: bool, gap: i32) -> Result<(), String> {
    let _ = gap;
    let window = app
        .get_webview_window("overlay")
        .ok_or("Overlay window tidak ditemukan")?;

    #[cfg(windows)]
    {
        let hwnd = window.hwnd().map_err(|error| error.to_string())?;
        let mut states = overlay_hit_states()
            .lock()
            .map_err(|_| "Overlay hit-test state terkunci".to_string())?;
        let state = states.entry(hwnd.0 as isize).or_default();
        state.capture_pointer = dragging;
        apply_overlay_region(hwnd, state)?;
    }

    Ok(())
}

pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            set_overlay_gap,
            set_overlay_dragging,
            set_overlay_buddy_hit_rect,
            set_overlay_drag_capture
        ])
        .setup(|app| {
            let decoder =
                png::Decoder::new(std::io::Cursor::new(include_bytes!("../icons/icon.png")));
            let mut reader = decoder.read_info()?;
            let buffer_size = reader.output_buffer_size().ok_or_else(|| {
                std::io::Error::new(
                    std::io::ErrorKind::InvalidData,
                    "Ukuran buffer ikon tidak valid",
                )
            })?;
            let mut pixels = vec![0; buffer_size];
            let info = reader.next_frame(&mut pixels)?;
            if info.color_type != png::ColorType::Rgba {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::InvalidData,
                    "Ikon jendela harus memakai format RGBA",
                )
                .into());
            }
            let icon = tauri::image::Image::new_owned(
                pixels[..info.buffer_size()].to_vec(),
                info.width,
                info.height,
            );
            if let Some(window) = app.get_webview_window("main") {
                window.set_icon(icon)?;
            }
            if let Some(window) = app.get_webview_window("overlay") {
                window.set_background_color(Some(tauri::utils::config::Color(0, 0, 0, 0)))?;
                if let Some(monitor) = window.current_monitor()? {
                    let size = monitor.size();
                    let monitor_position = monitor.position();
                    let x = monitor_position.x;
                    let y = monitor_position.y;
                    window.set_size(PhysicalSize::new(size.width, size.height))?;
                    window.set_position(PhysicalPosition::new(x, y))?;
                    #[cfg(windows)]
                    {
                        let hwnd = window.hwnd().map_err(|error| error.to_string())?;
                        let mut states = overlay_hit_states().lock().map_err(|_| {
                            std::io::Error::other("Overlay hit-test state terkunci")
                        })?;
                        let state = states.entry(hwnd.0 as isize).or_default();
                        apply_overlay_region(hwnd, state).map_err(std::io::Error::other)?;
                    }
                    // Region native hanya mencakup buddy; area kosong meneruskan klik ke aplikasi di belakang.
                    window.set_ignore_cursor_events(false)?;
                }
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
