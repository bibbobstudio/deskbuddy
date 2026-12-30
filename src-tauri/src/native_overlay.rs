//! Native layered windows used by the application overlay. Each visible buddy
//! owns a small Win32 window; no full-screen WebView is used for sprite drawing.

use serde_json::Value;
use std::collections::HashMap;
use std::sync::{mpsc, Mutex};
use tauri::State;

#[derive(Clone, Default)]
pub struct OverlaySettings {
    pub taskbar_gap: i32,
    pub gravity: f32,
    pub buddy_size: i32,
    pub limit_throw_height: bool,
    pub land_on_windows: bool,
    pub shadow_enabled: bool,
    pub shadow_opacity: u8,
}

#[derive(Default)]
pub struct NativeOverlayManager {
    entries: Mutex<HashMap<String, (String, mpsc::Sender<RuntimeMessage>)>>,
    settings: Mutex<OverlaySettings>,
}

enum RuntimeMessage {
    Settings(OverlaySettings),
    Stop,
}

#[tauri::command]
pub fn sync_native_buddies(
    state: State<'_, NativeOverlayManager>,
    buddies: Vec<Value>,
    taskbar_gap: i32,
    gravity: f32,
    buddy_size: i32,
    limit_throw_height: bool,
    land_on_windows: bool,
    shadow_enabled: bool,
    shadow_opacity: u8,
) -> Result<(), String> {
    let settings = OverlaySettings {
        taskbar_gap: taskbar_gap.clamp(0, 300),
        gravity: gravity.clamp(150.0, 1200.0),
        buddy_size: buddy_size.clamp(32, 128),
        limit_throw_height,
        land_on_windows,
        shadow_enabled,
        shadow_opacity: shadow_opacity.min(100),
    };
    *state
        .settings
        .lock()
        .map_err(|_| "native overlay settings lock poisoned")? = settings.clone();
    let mut wanted = HashMap::new();
    for buddy in buddies {
        if buddy.get("isVisibleOnScreen").and_then(Value::as_bool) != Some(true) {
            continue;
        }
        let id = buddy
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned();
        if id.is_empty() {
            continue;
        }
        let fingerprint = serde_json::to_string(&buddy).map_err(|e| e.to_string())?;
        wanted.insert(id, (fingerprint, buddy));
    }
    let mut entries = state
        .entries
        .lock()
        .map_err(|_| "native overlay entries lock poisoned")?;
    let removed: Vec<_> = entries
        .keys()
        .filter(|id| !wanted.contains_key(*id))
        .cloned()
        .collect();
    for id in removed {
        if let Some((_, tx)) = entries.remove(&id) {
            let _ = tx.send(RuntimeMessage::Stop);
        }
    }
    for (id, (fingerprint, buddy)) in wanted {
        if entries.get(&id).is_some_and(|(old, _)| old == &fingerprint) {
            continue;
        }
        if let Some((_, tx)) = entries.remove(&id) {
            let _ = tx.send(RuntimeMessage::Stop);
        }
        let (tx, rx) = mpsc::channel();
        let initial = settings.clone();
        std::thread::Builder::new()
            .name(format!("buddy-overlay-{id}"))
            .spawn(move || runtime::run(buddy, initial, rx))
            .map_err(|e| e.to_string())?;
        entries.insert(id, (fingerprint, tx));
    }
    Ok(())
}

#[tauri::command]
pub fn set_native_overlay_settings(
    state: State<'_, NativeOverlayManager>,
    taskbar_gap: i32,
    gravity: f32,
    buddy_size: i32,
    limit_throw_height: bool,
    land_on_windows: bool,
    shadow_enabled: bool,
    shadow_opacity: u8,
) -> Result<(), String> {
    let settings = OverlaySettings {
        taskbar_gap: taskbar_gap.clamp(0, 300),
        gravity: gravity.clamp(150.0, 1200.0),
        buddy_size: buddy_size.clamp(32, 128),
        limit_throw_height,
        land_on_windows,
        shadow_enabled,
        shadow_opacity: shadow_opacity.min(100),
    };
    *state
        .settings
        .lock()
        .map_err(|_| "native overlay settings lock poisoned")? = settings.clone();
    let entries = state
        .entries
        .lock()
        .map_err(|_| "native overlay entries lock poisoned")?;
    for (_, tx) in entries.values() {
        let _ = tx.send(RuntimeMessage::Settings(settings.clone()));
    }
    Ok(())
}

#[cfg(windows)]
mod runtime {
    use super::{OverlaySettings, RuntimeMessage};
    use base64::Engine;
    use serde_json::Value;
    use std::{
        cell::RefCell,
        collections::HashMap,
        ffi::c_void,
        io::Cursor,
        mem::size_of,
        ptr,
        sync::mpsc::Receiver,
        time::{Duration, Instant},
    };
    use windows::{
        core::w,
        Win32::{
            Foundation::{COLORREF, HWND, LPARAM, LRESULT, POINT, RECT, SIZE, WPARAM},
            Graphics::Gdi::{
                CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, SelectObject,
                BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HDC, HGDIOBJ,
            },
            UI::Input::KeyboardAndMouse::{GetDoubleClickTime, ReleaseCapture, SetCapture},
            UI::WindowsAndMessaging::{
                CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetCursorPos,
                GetSystemMetrics, LoadCursorW, PeekMessageW, RegisterClassW, SetTimer,
                GetForegroundWindow, GetWindowRect, IsIconic, IsWindowVisible, SetWindowPos,
                SystemParametersInfoW, TranslateMessage, UpdateLayeredWindow,
                CS_DBLCLKS, CS_HREDRAW, CS_VREDRAW, HWND_TOPMOST, IDC_ARROW, MSG, PM_REMOVE,
                SM_CXSCREEN, SM_CYSCREEN, SPI_GETWORKAREA, SWP_NOACTIVATE, SWP_SHOWWINDOW,
                SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS, ULW_ALPHA, UPDATE_LAYERED_WINDOW_FLAGS,
                WINDOW_EX_STYLE, WINDOW_STYLE, WM_DESTROY, WM_LBUTTONDBLCLK, WM_LBUTTONDOWN,
                WM_LBUTTONUP, WM_MOUSEMOVE, WM_MOUSEWHEEL, WM_TIMER, WNDCLASSW, WS_EX_LAYERED,
                WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_POPUP,
            },
        },
    };

    const TICK_MS: u32 = 16;
    const DRAG_THRESHOLD: i32 = 5;
    const THROW_LIFT: f32 = 350.0;
    const WHEEL_THRESHOLD: i32 = 360;

    #[derive(Clone)]
    struct Frame {
        pixels: Vec<u8>,
        width: u32,
        height: u32,
        duration: f32,
    }
    #[derive(Clone, Copy, PartialEq)]
    enum Mode {
        Idle,
        Greeting,
        Wave,
        Sleep,
        OptionalStandby,
        Walk,
        Run,
        OptionalMove,
        Drag,
        Throw,
        Fall,
        Landing,
        Triggered,
    }
    #[derive(Clone, Copy)]
    enum Behavior {
        Calm,
        Balanced,
        Hyperactive,
    }
    struct State {
        hwnd: isize,
        frames: HashMap<String, Vec<Frame>>,
        click_trigger: String,
        double_click_trigger: String,
        scroll_trigger: String,
        mode: Mode,
        action: String,
        frame: usize,
        elapsed: f32,
        x: f32,
        y: f32,
        vx: f32,
        vy: f32,
        dir: f32,
        facing_right: bool,
        pressed: bool,
        dragged: bool,
        started: Instant,
        last_cursor: (i32, i32),
        last_sample: Instant,
        last_tick: Instant,
        wheel: i32,
        wheel_started: Instant,
        click_pending: Option<Instant>,
        repeats: u8,
        behavior: Behavior,
        step: usize,
        rng: u64,
        next_action: Instant,
        last_interaction: Instant,
        sleeping: Option<Instant>,
        floor: f32,
        taskbar_floor: f32,
        platform_hwnd: isize,
        platform_left: f32,
        platform_right: f32,
        screen_top: f32,
        size_px: i32,
        settings: OverlaySettings,
        dc: isize,
        bitmap: isize,
        old_bitmap: isize,
        dib: usize,
    }

    unsafe fn foreground_window_platform(s: &State, x: f32) -> Option<(isize, f32, f32, f32)> {
        let target = GetForegroundWindow();
        let own = HWND(s.hwnd as *mut c_void);
        if target.0.is_null()
            || target == own
            || !IsWindowVisible(target).as_bool()
            || IsIconic(target).as_bool()
        {
            return None;
        }
        let mut rect = RECT::default();
        GetWindowRect(target, &mut rect).ok()?;
        let overlaps_x = x + s.size_px as f32 > rect.left as f32 && x < rect.right as f32;
        let floor = rect.top as f32 - s.size_px as f32;
        if overlaps_x && floor >= s.screen_top && floor < s.taskbar_floor {
            Some((
                target.0 as isize,
                rect.left as f32,
                (rect.right - s.size_px).max(rect.left) as f32,
                floor,
            ))
        } else {
            None
        }
    }

    unsafe fn covered_by_other_maximized_window(s: &State, platform: HWND) -> bool {
        let active = GetForegroundWindow();
        let own = HWND(s.hwnd as *mut c_void);
        if active.0.is_null()
            || active == own
            || active == platform
            || !IsWindowVisible(active).as_bool()
            || IsIconic(active).as_bool()
        {
            return false;
        }
        let mut rect = RECT::default();
        if GetWindowRect(active, &mut rect).is_err() {
            return false;
        }
        let covers_buddy = s.x + s.size_px as f32 > rect.left as f32
            && s.x < rect.right as f32
            && s.y + s.size_px as f32 > rect.top as f32
            && s.y < rect.bottom as f32;
        let is_maximized = rect.left <= 1
            && rect.top <= 1
            && rect.right >= GetSystemMetrics(SM_CXSCREEN) - 2
            && rect.bottom >= GetSystemMetrics(SM_CYSCREEN) - 100;
        covers_buddy && is_maximized
    }
    thread_local! {
        static CURRENT_STATE: RefCell<Option<State>> = const { RefCell::new(None) };
    }

    fn with_state<R>(f: impl FnOnce(&mut State) -> R) -> Option<R> {
        CURRENT_STATE.with(|current| {
            let mut current = current.borrow_mut();
            current.as_mut().map(f)
        })
    }

    fn decode_frame(source: &str, fps: f32, duration: Option<f32>) -> Option<Frame> {
        let encoded = source.split_once(",")?.1;
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(encoded)
            .ok()?;
        let mut reader = png::Decoder::new(Cursor::new(bytes)).read_info().ok()?;
        let mut data = vec![0; reader.output_buffer_size()?];
        let info = reader.next_frame(&mut data).ok()?;
        let mut rgba = Vec::with_capacity((info.width * info.height * 4) as usize);
        match info.color_type {
            png::ColorType::Rgba => rgba.extend_from_slice(&data[..info.buffer_size()]),
            png::ColorType::Rgb => {
                for p in data[..info.buffer_size()].chunks_exact(3) {
                    rgba.extend_from_slice(&[p[0], p[1], p[2], 255]);
                }
            }
            png::ColorType::Grayscale => {
                for v in &data[..info.buffer_size()] {
                    rgba.extend_from_slice(&[*v, *v, *v, 255]);
                }
            }
            png::ColorType::GrayscaleAlpha => {
                for p in data[..info.buffer_size()].chunks_exact(2) {
                    rgba.extend_from_slice(&[p[0], p[0], p[0], p[1]]);
                }
            }
            png::ColorType::Indexed => return None,
        }
        for p in rgba.chunks_exact_mut(4) {
            let (r, g, b, a) = (p[0] as u16, p[1] as u16, p[2] as u16, p[3] as u16);
            p[0] = (b * a / 255) as u8;
            p[1] = (g * a / 255) as u8;
            p[2] = (r * a / 255) as u8;
        }
        Some(Frame {
            pixels: rgba,
            width: info.width,
            height: info.height,
            duration: duration.unwrap_or(1000.0 / fps),
        })
    }

    fn parse(buddy: &Value) -> (HashMap<String, Vec<Frame>>, f32, Behavior, [String; 3]) {
        let fps = buddy
            .get("fps")
            .and_then(Value::as_f64)
            .unwrap_or(8.0)
            .clamp(1.0, 60.0) as f32;
        let behavior = match buddy.get("behaviorMode").and_then(Value::as_str) {
            Some("calm") => Behavior::Calm,
            Some("hyperactive") => Behavior::Hyperactive,
            _ => Behavior::Balanced,
        };
        let mut result = HashMap::new();
        if let Some(categories) = buddy.get("animations").and_then(Value::as_object) {
            for (group, actions) in categories {
                if let Some(actions) = actions.as_object() {
                    for (action, data) in actions {
                        let mut list = Vec::new();
                        if let Some(frames) = data.get("frames").and_then(Value::as_array) {
                            for (i, source) in frames.iter().enumerate() {
                                if let Some(source) = source.as_str() {
                                    let d = data
                                        .get("frameDurations")
                                        .and_then(Value::as_array)
                                        .and_then(|x| x.get(i))
                                        .and_then(Value::as_f64)
                                        .map(|x| x as f32);
                                    if let Some(f) = decode_frame(source, fps, d) {
                                        list.push(f);
                                    }
                                }
                            }
                        }
                        if !list.is_empty() {
                            result.insert(format!("{group}.{action}"), list);
                        }
                    }
                }
            }
        }
        let triggers = buddy.get("interactionTriggers");
        let trigger = |key: &str, fallback: &str| {
            triggers
                .and_then(|value| value.get(key))
                .and_then(Value::as_str)
                .unwrap_or(fallback)
                .to_owned()
        };
        (
            result,
            fps,
            behavior,
            [
                trigger("click", "random:standby"),
                trigger("doubleClick", "interact.dizzy"),
                trigger("scroll", "standby.sleep"),
            ],
        )
    }

    fn trigger(s: &mut State, target: &str, now: Instant) {
        let random_standby = target == "random:standby"
            || (target == "interact.dizzy" && !s.frames.contains_key(target));
        let action = if random_standby || target == "random:move" {
            let prefix = if random_standby { "standby." } else { "move." };
            let choices: Vec<String> = s
                .frames
                .keys()
                .filter(|key| key.starts_with(prefix) && !key.ends_with(".sleep"))
                .cloned()
                .collect();
            s.rng ^= s.rng << 13;
            s.rng ^= s.rng >> 7;
            s.rng ^= s.rng << 17;
            choices.get(s.rng as usize % choices.len().max(1)).cloned()
        } else if target == "none" {
            None
        } else {
            Some(target.to_owned())
        };

        s.last_interaction = now;
        s.next_action = now + Duration::from_millis(4500);
        if let Some(action) = action {
            if action == "standby.sleep" && s.frames.contains_key(&action) {
                s.sleeping = Some(now);
                choose(s, &action, Mode::Sleep);
                return;
            }
            if s.frames.contains_key(&action) {
                s.sleeping = None;
                s.action = action;
                s.frame = 0;
                s.elapsed = 0.0;
                if s.action.starts_with("move.") {
                    s.mode = if s.action == "move.run" {
                        Mode::Run
                    } else if s.action == "move.walk" {
                        Mode::Walk
                    } else {
                        Mode::OptionalMove
                    };
                    s.repeats = 0;
                } else {
                    s.mode = Mode::Triggered;
                    s.repeats = 3;
                }
                return;
            }
        }
        s.sleeping = None;
        s.repeats = 0;
        choose(s, "standby.idling", Mode::Idle);
    }

    fn behavior(s: &mut State, now: Instant) {
        let order: &[bool] = match s.behavior {
            Behavior::Calm => &[true, true, false],
            Behavior::Balanced => &[true, false],
            Behavior::Hyperactive => &[false, false, true],
        };
        let standby = order[s.step % order.len()];
        s.step += 1;
        let prefix = if standby { "standby." } else { "move." };
        let choices: Vec<String> = s
            .frames
            .keys()
            .filter(|k| k.starts_with(prefix) && !k.ends_with(".sleep"))
            .cloned()
            .collect();
        let fallback = if standby {
            "standby.idling"
        } else {
            "move.walk"
        };
        s.rng ^= s.rng << 13;
        s.rng ^= s.rng >> 7;
        s.rng ^= s.rng << 17;
        s.action = choices
            .get(s.rng as usize % choices.len().max(1))
            .cloned()
            .unwrap_or_else(|| fallback.into());
        s.mode = if s.action.ends_with("waving") {
            Mode::Wave
        } else if s.action.ends_with("run") {
            Mode::Run
        } else if s.action.contains("optional_") {
            if standby {
                Mode::OptionalStandby
            } else {
                Mode::OptionalMove
            }
        } else if standby {
            Mode::Idle
        } else {
            Mode::Walk
        };
        s.frame = 0;
        s.elapsed = 0.0;
        s.next_action = now + Duration::from_millis(4500);
    }

    fn choose(s: &mut State, action: &str, mode: Mode) {
        if s.frames.contains_key(action) {
            s.action = action.into();
        } else {
            s.action = if mode == Mode::Walk {
                "move.walk"
            } else {
                "standby.idling"
            }
            .into();
        }
        s.mode = mode;
        s.frame = 0;
        s.elapsed = 0.0;
    }

    unsafe fn draw(s: &mut State) {
        let Some(list) = s.frames.get(&s.action) else {
            return;
        };
        if list.is_empty() {
            return;
        }
        let f = &list[s.frame.min(list.len() - 1)];
        let w = s.size_px as usize;
        let h = s.size_px as usize;
        let dst = std::slice::from_raw_parts_mut(s.dib as *mut u8, w * h * 4);
        dst.fill(0);
        let fit =
            (s.size_px as f32 / f.width.max(1) as f32)
                .min(s.size_px as f32 / f.height.max(1) as f32);
        let dw = (f.width as f32 * fit).round() as usize;
        let dh = (f.height as f32 * fit).round() as usize;
        let ox = (w - dw) / 2;
        let oy = (h - dh) / 2;
        let scale_x = f.width as f32 / dw.max(1) as f32;
        let scale_y = f.height as f32 / dh.max(1) as f32;
        let mut sprite = vec![0; w * h * 4];
        for y in 0..dh {
            for x in 0..dw {
                let sx = if s.facing_right {
                    (x as f32 * scale_x) as usize
                } else {
                    f.width as usize - 1 - (x as f32 * scale_x) as usize
                };
                let sy = (y as f32 * scale_y) as usize;
                let si = (sy * f.width as usize + sx.min(f.width as usize - 1)) * 4;
                let di = ((oy + y) * w + ox + x) * 4;
                if let Some(p) = sprite.get_mut(di..di + 4) {
                    p.copy_from_slice(&f.pixels[si..si + 4]);
                }
            }
        }
        if s.settings.shadow_enabled {
            for y in 0..h.saturating_sub(3) {
                for x in 0..w.saturating_sub(3) {
                    let source_alpha = sprite[(y * w + x) * 4 + 3] as u16;
                    let alpha = (source_alpha * s.settings.shadow_opacity as u16 / 100) as u8;
                    let target = ((y + 3) * w + x + 3) * 4;
                    dst[target + 3] = dst[target + 3].max(alpha);
                }
            }
        }
        for (index, pixel) in sprite.chunks_exact(4).enumerate() {
            let target = index * 4;
            let alpha = pixel[3] as u16;
            let inverse = 255 - alpha;
            for channel in 0..3 {
                dst[target + channel] = (pixel[channel] as u16
                    + dst[target + channel] as u16 * inverse / 255)
                    .min(255) as u8;
            }
            dst[target + 3] = (alpha + dst[target + 3] as u16 * inverse / 255).min(255) as u8;
        }
        let p = POINT {
            x: s.x.round() as i32,
            y: s.y.round() as i32,
        };
        let size = SIZE {
            cx: s.size_px,
            cy: s.size_px,
        };
        let src = POINT { x: 0, y: 0 };
        let blend = windows::Win32::Graphics::Gdi::BLENDFUNCTION {
            BlendOp: 0,
            BlendFlags: 0,
            SourceConstantAlpha: 255,
            AlphaFormat: 1,
        };
        let _ = UpdateLayeredWindow(
            HWND(s.hwnd as *mut c_void),
            None,
            Some(&p),
            Some(&size),
            Some(HDC(s.dc as *mut c_void)),
            Some(&src),
            COLORREF(0),
            Some(&blend),
            UPDATE_LAYERED_WINDOW_FLAGS(ULW_ALPHA.0),
        );
    }

    unsafe extern "system" fn wndproc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
        // Capture changes can synchronously re-enter this window procedure.
        // This state is thread-local, so capture callbacks never contend on a global lock.
        if msg == WM_LBUTTONDOWN {
            let _ = SetCapture(hwnd);
        } else if msg == WM_LBUTTONUP {
            let _ = ReleaseCapture();
        }
        let handled = CURRENT_STATE.with(|current| {
            let mut current = current.borrow_mut();
            let s = current.as_mut()?;
            Some(match msg {
                WM_LBUTTONDOWN => {
                    let mut p = POINT::default();
                    let _ = GetCursorPos(&mut p);
                    let now = Instant::now();
                    if s.sleeping.take().is_some() {
                        choose(s, "standby.idling", Mode::Idle);
                    }
                    s.pressed = true;
                    s.dragged = false;
                    s.started = now;
                    s.last_cursor = (p.x, p.y);
                    s.last_sample = s.started;
                    s.last_interaction = now;
                    LRESULT(0)
                }
                WM_LBUTTONDBLCLK => {
                    s.pressed = false;
                    s.click_pending = None;
                    let target = s.double_click_trigger.clone();
                    trigger(s, &target, Instant::now());
                    LRESULT(0)
                }
                WM_MOUSEMOVE if s.pressed => {
                    let mut p = POINT::default();
                    let _ = GetCursorPos(&mut p);
                    let dx = p.x - s.last_cursor.0;
                    let dy = p.y - s.last_cursor.1;
                    if !s.dragged && dx.abs() + dy.abs() >= DRAG_THRESHOLD {
                        s.dragged = true;
                        choose(s, "interact.drag", Mode::Drag);
                    }
                    if s.dragged {
                        let dt = Instant::now()
                            .duration_since(s.last_sample)
                            .as_secs_f32()
                            .clamp(0.008, 0.08);
                        s.vx = s.vx * 0.35 + dx as f32 / dt * 0.65;
                        s.vy = s.vy * 0.35 + dy as f32 / dt * 0.65;
                        s.floor = s.taskbar_floor;
                        s.platform_hwnd = 0;
                        s.x += dx as f32;
                        s.y += dy as f32;
                        if dx != 0 {
                            s.facing_right = dx > 0;
                        }
                        s.last_cursor = (p.x, p.y);
                        s.last_sample = Instant::now();
                        draw(s);
                    }
                    LRESULT(0)
                }
                WM_MOUSEWHEEL => {
                    let now = Instant::now();
                    if now.duration_since(s.wheel_started) > Duration::from_secs(2) {
                        s.wheel = 0;
                        s.wheel_started = now;
                    }
                    s.wheel += ((wp.0 >> 16) as u16 as i16 as i32).abs();
                    if s.wheel >= WHEEL_THRESHOLD {
                        let target = s.scroll_trigger.clone();
                        trigger(s, &target, now);
                        s.wheel = 0;
                    }
                    LRESULT(0)
                }
                WM_LBUTTONUP if s.pressed => {
                    s.pressed = false;
                    if s.dragged {
                        s.repeats = 1;
                        s.floor = s.taskbar_floor;
                        s.platform_hwnd = 0;
                        choose(s, "interact.throw", Mode::Throw);
                        s.vy = (s.vy.min(0.) - THROW_LIFT).max(-900.);
                        if s.settings.land_on_windows {
                            if let Some((_, _, _, window_floor)) =
                                foreground_window_platform(s, s.x)
                            {
                                let height = (s.y - window_floor).max(0.0);
                                if height > 0.0 {
                                    let required_speed =
                                        (2.0 * s.settings.gravity * height).sqrt() * 1.12;
                                    s.vy = s.vy.min(-required_speed);
                                }
                            }
                        }
                    } else if Instant::now().duration_since(s.started) >= Duration::from_millis(250)
                    {
                        s.floor = s.taskbar_floor;
                        s.platform_hwnd = 0;
                        s.vx = 0.;
                        s.vy = 0.;
                        choose(s, "interact.fall", Mode::Fall);
                    } else {
                        s.click_pending = Some(Instant::now());
                    }
                    LRESULT(0)
                }
                WM_TIMER => LRESULT(0),
                WM_DESTROY => LRESULT(0),
                _ => return None,
            })
        });
        handled.unwrap_or_else(|| DefWindowProcW(hwnd, msg, wp, lp))
    }

    pub fn run(buddy: Value, settings: OverlaySettings, rx: Receiver<RuntimeMessage>) {
        let (frames, _fps, bmode, triggers) = parse(&buddy);
        if frames.is_empty() {
            return;
        }
        let buddy_id = buddy.get("id").and_then(Value::as_str).unwrap_or("buddy");
        let position_hash = buddy_id.bytes().fold(2166136261u32, |hash, byte| {
            (hash ^ byte as u32).wrapping_mul(16777619)
        });
        let greeting_wave = frames.contains_key("standby.waving");
        let s = unsafe {
            let width = settings.buddy_size.clamp(32, 128);
            let height = width;
            let mut work = RECT::default();
            let _ = SystemParametersInfoW(
                SPI_GETWORKAREA,
                0,
                Some((&mut work as *mut RECT).cast()),
                SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
            );
            let floor = (work.bottom - height - settings.taskbar_gap).max(work.top) as f32;
            let dc = CreateCompatibleDC(None);
            let info = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: width,
                    biHeight: -height,
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut dib = ptr::null_mut();
            let bitmap = CreateDIBSection(Some(dc), &info, DIB_RGB_COLORS, &mut dib, None, 0)
                .expect("CreateDIBSection");
            let old = SelectObject(dc, HGDIOBJ(bitmap.0));
            let class = WNDCLASSW {
                style: CS_HREDRAW | CS_VREDRAW | CS_DBLCLKS,
                lpfnWndProc: Some(wndproc),
                hCursor: LoadCursorW(None, IDC_ARROW).expect("cursor"),
                lpszClassName: w!("PixBobDeskBuddyNative"),
                ..Default::default()
            };
            let _ = RegisterClassW(&class);
            let screen_width = GetSystemMetrics(SM_CXSCREEN);
            let available = (screen_width - width).max(0);
            let x = (available as u64 * (15 + position_hash as u64 % 71) / 100) as i32;
            let hwnd = CreateWindowExW(
                WINDOW_EX_STYLE(
                    WS_EX_LAYERED.0
                        | WS_EX_TOOLWINDOW.0
                        | WS_EX_TOPMOST.0
                        | WS_EX_NOACTIVATE.0,
                ),
                w!("PixBobDeskBuddyNative"),
                w!("PixBob Buddy"),
                WINDOW_STYLE(WS_POPUP.0),
                x,
                floor as i32,
                width,
                height,
                None,
                None,
                None,
                None,
            )
            .expect("CreateWindowExW");
            let now = Instant::now();
            State {
                hwnd: hwnd.0 as isize,
                frames,
                click_trigger: triggers[0].clone(),
                double_click_trigger: triggers[1].clone(),
                scroll_trigger: triggers[2].clone(),
                mode: if greeting_wave { Mode::Greeting } else { Mode::Idle },
                action: if greeting_wave {
                    "standby.waving".into()
                } else {
                    "standby.idling".into()
                },
                frame: 0,
                elapsed: 0.,
                x: x as f32,
                y: floor,
                vx: 0.,
                vy: 0.,
                dir: 1.,
                facing_right: true,
                pressed: false,
                dragged: false,
                started: now,
                last_cursor: (0, 0),
                last_sample: now,
                last_tick: now,
                wheel: 0,
                wheel_started: now,
                click_pending: None,
                repeats: if greeting_wave { 3 } else { 0 },
                behavior: bmode,
                step: 0,
                rng: 0x1797850751498,
                next_action: now + Duration::from_millis(4500),
                last_interaction: now,
                sleeping: None,
                floor,
                taskbar_floor: floor,
                platform_hwnd: 0,
                platform_left: 0.,
                platform_right: 0.,
                screen_top: work.top as f32,
                size_px: width,
                settings,
                dc: dc.0 as isize,
                bitmap: bitmap.0 as isize,
                old_bitmap: old.0 as isize,
                dib: dib as usize,
            }
        };
        let initial_x = s.x.round() as i32;
        let initial_y = s.y.round() as i32;
        unsafe {
            let hwnd = HWND(s.hwnd as *mut c_void);
            let width = s.size_px;
            let height = width;
            CURRENT_STATE.with(|current| *current.borrow_mut() = Some(s));
            let _ = with_state(|state| draw(state));
            let _ = SetWindowPos(
                hwnd,
                Some(HWND_TOPMOST),
                initial_x,
                initial_y,
                width,
                height,
                SWP_NOACTIVATE | SWP_SHOWWINDOW,
            );
            SetTimer(Some(hwnd), 1, TICK_MS, None);
            let mut msg = MSG::default();
            loop {
                match rx.recv_timeout(Duration::from_millis(TICK_MS as u64)) {
                    Ok(RuntimeMessage::Stop)
                    | Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
                    Ok(RuntimeMessage::Settings(settings)) => {
                        let placement = with_state(|s| {
                            let mut work = RECT::default();
                            let _ = SystemParametersInfoW(
                                SPI_GETWORKAREA,
                                0,
                                Some((&mut work as *mut RECT).cast()),
                                SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
                            );
                            let was_on_taskbar = (s.y - s.taskbar_floor).abs() <= 1.0;
                            let was_on_window = s.platform_hwnd != 0
                                && (s.y - s.floor).abs() <= 1.0
                                && !matches!(s.mode, Mode::Throw | Mode::Fall);
                            s.settings = settings;
                            let new_size = s.settings.buddy_size.clamp(32, 128);
                            if new_size != s.size_px {
                                let info = BITMAPINFO {
                                    bmiHeader: BITMAPINFOHEADER {
                                        biSize: size_of::<BITMAPINFOHEADER>() as u32,
                                        biWidth: new_size,
                                        biHeight: -new_size,
                                        biPlanes: 1,
                                        biBitCount: 32,
                                        biCompression: BI_RGB.0,
                                        ..Default::default()
                                    },
                                    ..Default::default()
                                };
                                let mut dib = ptr::null_mut();
                                if let Ok(bitmap) = CreateDIBSection(
                                    Some(HDC(s.dc as *mut c_void)),
                                    &info,
                                    DIB_RGB_COLORS,
                                    &mut dib,
                                    None,
                                    0,
                                ) {
                                    let dc = HDC(s.dc as *mut c_void);
                                    let _ = SelectObject(dc, HGDIOBJ(s.old_bitmap as *mut c_void));
                                    let _ = DeleteObject(HGDIOBJ(s.bitmap as *mut c_void));
                                    let _ = SelectObject(dc, HGDIOBJ(bitmap.0));
                                    s.bitmap = bitmap.0 as isize;
                                    s.dib = dib as usize;
                                    s.size_px = new_size;
                                }
                            }
                            s.taskbar_floor = (work.bottom - s.size_px - s.settings.taskbar_gap)
                                .max(work.top) as f32;
                            s.screen_top = work.top as f32;
                            if was_on_taskbar {
                                s.floor = s.taskbar_floor;
                                s.y = s.floor;
                                s.platform_hwnd = 0;
                            } else if was_on_window {
                                let platform = HWND(s.platform_hwnd as *mut c_void);
                                let mut rect = RECT::default();
                                if s.settings.land_on_windows
                                    && IsWindowVisible(platform).as_bool()
                                    && !IsIconic(platform).as_bool()
                                    && GetWindowRect(platform, &mut rect).is_ok()
                                {
                                    s.floor = (rect.top - s.size_px) as f32;
                                    s.y = s.floor;
                                    s.platform_left = rect.left as f32;
                                    s.platform_right = (rect.right - s.size_px).max(rect.left) as f32;
                                } else {
                                    s.platform_hwnd = 0;
                                    s.floor = s.taskbar_floor;
                                    s.vx = 0.;
                                    s.vy = 0.;
                                    s.sleeping = None;
                                    s.last_interaction = Instant::now();
                                    choose(s, "interact.fall", Mode::Fall);
                                }
                            } else {
                                if !s.settings.land_on_windows {
                                    s.platform_hwnd = 0;
                                }
                                s.floor = s.taskbar_floor;
                            }
                            let max_x = (GetSystemMetrics(SM_CXSCREEN) - s.size_px).max(0) as f32;
                            s.x = s.x.clamp(0.0, max_x);
                            (s.hwnd, s.x.round() as i32, s.y.round() as i32, s.size_px)
                        });
                        if let Some((window, x, y, size)) = placement {
                            let _ = SetWindowPos(
                                HWND(window as *mut c_void),
                                Some(HWND_TOPMOST),
                                x,
                                y,
                                size,
                                size,
                                SWP_NOACTIVATE | SWP_SHOWWINDOW,
                            );
                            let _ = with_state(|s| draw(s));
                        }
                    }
                    Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
                }
                while PeekMessageW(&mut msg, Some(hwnd), 0, 0, PM_REMOVE).as_bool() {
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
                let _ = with_state(|s| {
                    let now = Instant::now();
                    let dt = now
                        .duration_since(s.last_tick)
                        .as_secs_f32()
                        .clamp(0.001, 0.05);
                    s.last_tick = now;
                    if s.platform_hwnd != 0 {
                        let platform = HWND(s.platform_hwnd as *mut c_void);
                        let supported = (s.y - s.floor).abs() <= 1.0
                            && !matches!(s.mode, Mode::Throw | Mode::Fall);
                        let mut rect = RECT::default();
                        if !s.settings.land_on_windows
                            || !IsWindowVisible(platform).as_bool()
                            || IsIconic(platform).as_bool()
                            || covered_by_other_maximized_window(s, platform)
                            || GetWindowRect(platform, &mut rect).is_err()
                        {
                            s.platform_hwnd = 0;
                            s.floor = s.taskbar_floor;
                            if supported {
                                s.sleeping = None;
                                s.vx = 0.;
                                s.vy = 0.;
                                s.last_interaction = now;
                                choose(s, "interact.fall", Mode::Fall);
                            }
                        } else {
                            let window_floor = (rect.top - s.size_px) as f32;
                            if window_floor < s.screen_top || window_floor >= s.taskbar_floor {
                                s.platform_hwnd = 0;
                                s.floor = s.taskbar_floor;
                                if supported {
                                    s.sleeping = None;
                                    s.vx = 0.;
                                    s.vy = 0.;
                                    s.last_interaction = now;
                                    choose(s, "interact.fall", Mode::Fall);
                                }
                            } else {
                                s.platform_left = rect.left as f32;
                                s.platform_right = (rect.right - s.size_px).max(rect.left) as f32;
                                if supported {
                                    s.floor = window_floor;
                                    s.y = s.floor;
                                }
                            }
                        }
                    }
                    if let Some(t) = s.click_pending {
                        if now.duration_since(t)
                            >= Duration::from_millis(GetDoubleClickTime() as u64)
                        {
                            s.click_pending = None;
                            let target = s.click_trigger.clone();
                            trigger(s, &target, now);
                        }
                    }
                    if s.mode == Mode::Sleep && s.sleeping.is_some_and(|t| {
                        now.duration_since(t)
                            >= Duration::from_secs(match s.behavior {
                                Behavior::Calm => 600,
                                Behavior::Balanced => 300,
                                Behavior::Hyperactive => 180,
                            })
                    }) {
                        s.sleeping = None;
                        s.last_interaction = now;
                        s.next_action = now + Duration::from_millis(4500);
                        choose(s, "standby.idling", Mode::Idle);
                    }
                    if s.sleeping.is_none()
                        && s.frames.contains_key("standby.sleep")
                        && !s.pressed
                        && !matches!(s.mode, Mode::Throw | Mode::Fall | Mode::Landing)
                        && now.duration_since(s.last_interaction) >= Duration::from_secs(300)
                    {
                        s.sleeping = Some(now);
                        s.last_interaction = now;
                        choose(s, "standby.sleep", Mode::Sleep);
                    }
                    if s.sleeping.is_none()
                        && !s.pressed
                        && !matches!(
                            s.mode,
                            Mode::Greeting
                                | Mode::Throw
                                | Mode::Fall
                                | Mode::Landing
                                | Mode::Triggered
                                | Mode::Sleep
                        )
                        && now >= s.next_action
                    {
                        behavior(s, now);
                    }
                    if matches!(s.mode, Mode::Throw | Mode::Fall) {
                        let previous_bottom = s.y + s.size_px as f32;
                        s.vy += s.settings.gravity * dt;
                        s.y += s.vy * dt;
                        s.x += s.vx * dt;
                        if s.settings.limit_throw_height && s.vy < 0. && s.y <= s.screen_top {
                            s.y = s.screen_top;
                            s.vy = 0.;
                            if s.mode == Mode::Throw {
                                choose(s, "interact.fall", Mode::Fall);
                            }
                        }
                        if s.mode == Mode::Throw && s.vy >= 0. {
                            choose(s, "interact.fall", Mode::Fall);
                        }
                        let max = (GetSystemMetrics(SM_CXSCREEN) - s.size_px).max(0) as f32;
                        s.x = s.x.clamp(0., max);
                        if s.settings.land_on_windows && s.vy >= 0. {
                            if let Some((platform, left, right, window_floor)) =
                                foreground_window_platform(s, s.x)
                            {
                                let top = window_floor + s.size_px as f32;
                                let crossed_top = previous_bottom <= top
                                    && s.y + s.size_px as f32 >= top;
                                if crossed_top {
                                    s.floor = window_floor;
                                    s.platform_hwnd = platform;
                                    s.platform_left = left;
                                    s.platform_right = right;
                                }
                            }
                        }
                        if s.y < s.floor && s.vy >= 0. && s.floor - s.y <= 42.0 {
                            let remaining = s.floor - s.y;
                            s.vy = 0.0;
                            s.y += remaining * (dt * 12.0).min(1.0);
                            if s.floor - s.y < 0.5 {
                                s.y = s.floor;
                            }
                        }
                        if s.y >= s.floor {
                            s.y = s.floor;
                            s.vy = 0.;
                            s.vx = 0.;
                            choose(s, "interact.landing", Mode::Landing);
                            s.repeats = 1;
                        }
                    } else if matches!(s.mode, Mode::Walk | Mode::Run | Mode::OptionalMove) {
                        let on_window = s.platform_hwnd != 0
                            && (s.y - s.floor).abs() <= 1.0;
                        let min = if on_window { s.platform_left.max(0.0) } else { 0.0 };
                        let max = if on_window {
                            s.platform_right.min(
                                (GetSystemMetrics(SM_CXSCREEN) - s.size_px).max(0) as f32,
                            )
                        } else {
                            (GetSystemMetrics(SM_CXSCREEN) - s.size_px).max(0) as f32
                        };
                        let speed = if s.mode == Mode::Run { 110.0 } else { 55.0 };
                        s.x += speed * s.dir * dt;
                        if s.x >= max {
                            s.x = max;
                            s.dir = -1.;
                        }
                        if s.x <= min {
                            s.x = min;
                            s.dir = 1.;
                        }
                        s.facing_right = s.dir > 0.;
                    }
                    s.elapsed += dt;
                    let Some(list) = s.frames.get(&s.action) else {
                        draw(s);
                        return;
                    };
                    if let Some(frame) = list.get(s.frame) {
                        if s.elapsed * 1000. >= frame.duration {
                            s.elapsed = 0.;
                            if matches!(
                                s.mode,
                                Mode::Greeting
                                    | Mode::Triggered
                                    | Mode::Landing
                            )
                                && s.frame + 1 >= list.len()
                            {
                                if s.repeats > 1 {
                                    s.repeats -= 1;
                                    s.frame = 0;
                                } else {
                                    choose(s, "standby.idling", Mode::Idle);
                                }
                            } else {
                                s.frame = (s.frame + 1) % list.len();
                            }
                        }
                    }
                    draw(s);
                });
            }
            let _ = DestroyWindow(hwnd);
        }
        let state = CURRENT_STATE.with(|current| current.borrow_mut().take());
        if let Some(s) = state {
            unsafe {
                let _ = SelectObject(
                    HDC(s.dc as *mut c_void),
                    HGDIOBJ(s.old_bitmap as *mut c_void),
                );
                let _ = DeleteObject(HGDIOBJ(s.bitmap as *mut c_void));
                let _ = DeleteDC(HDC(s.dc as *mut c_void));
            }
        }
    }
}

#[cfg(not(windows))]
mod runtime {
    use super::{OverlaySettings, RuntimeMessage};
    use serde_json::Value;
    use std::sync::mpsc::Receiver;
    pub fn run(_: Value, _: OverlaySettings, _: Receiver<RuntimeMessage>) {}
}
