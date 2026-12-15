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

#[tauri::command]
fn set_overlay_dragging(app: AppHandle, dragging: bool, gap: i32) -> Result<(), String> {
    let window = app
        .get_webview_window("overlay")
        .ok_or("Overlay window tidak ditemukan")?;
    let monitor = window
        .current_monitor()
        .map_err(|error| error.to_string())?
        .ok_or("Monitor tidak ditemukan")?;
    let position = monitor.position();
    let size = monitor.size();
    let (target_position, target_size) = if dragging {
        (
            PhysicalPosition::new(position.x, position.y),
            PhysicalSize::new(size.width, size.height),
        )
    } else {
        let height = 120_i32;
        let safe_gap = gap.clamp(0, 300);
        (
            PhysicalPosition::new(
                position.x,
                position.y + size.height as i32 - height - safe_gap,
            ),
            PhysicalSize::new(size.width, height as u32),
        )
    };

    #[cfg(windows)]
    unsafe {
        use windows::Win32::UI::WindowsAndMessaging::{
            SetWindowPos, SWP_NOACTIVATE, SWP_NOZORDER,
        };

        SetWindowPos(
            window.hwnd().map_err(|error| error.to_string())?,
            None,
            target_position.x,
            target_position.y,
            target_size.width as i32,
            target_size.height as i32,
            SWP_NOACTIVATE | SWP_NOZORDER,
        )
        .map_err(|error| error.to_string())?;
    }

    #[cfg(not(windows))]
    {
        window
            .set_size(target_size)
            .map_err(|error| error.to_string())?;
        window
            .set_position(target_position)
            .map_err(|error| error.to_string())?;
    }

    Ok(())
}

pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![set_overlay_gap, set_overlay_dragging])
        .setup(|app| {
            let decoder = png::Decoder::new(std::io::Cursor::new(include_bytes!("../icons/icon.png")));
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
                if let Some(monitor) = window.current_monitor()? {
                    let size = monitor.size();
                    let monitor_position = monitor.position();
                    let overlay_height = 120_i32;
                    let x = monitor_position.x;
                    let y = monitor_position.y + size.height as i32 - overlay_height - TASKBAR_SAFE_GAP;
                    window.set_size(PhysicalSize::new(size.width, overlay_height as u32))?;
                    window.set_position(PhysicalPosition::new(x, y))?;
                    // Overlay harus menerima klik karakter agar animasi interact dapat dipicu.
                    window.set_ignore_cursor_events(false)?;
                }
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
