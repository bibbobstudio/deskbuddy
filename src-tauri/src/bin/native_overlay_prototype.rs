#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! Standalone Win32 layered-window experiment. This deliberately avoids WebView2.
//! Run with `cargo run --bin native_overlay_prototype` from `src-tauri`.

#[cfg(not(windows))]
fn main() {
    eprintln!("The native overlay prototype currently supports Windows only.");
}

#[cfg(windows)]
mod app {
    use std::{ffi::c_void, fs, io::BufReader, mem::size_of, path::PathBuf, ptr, time::Instant};
    use windows::{
        core::w,
        Win32::{
            Foundation::{COLORREF, HWND, LPARAM, LRESULT, POINT, RECT, SIZE, WPARAM},
            Graphics::Gdi::{
                CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, SelectObject,
                BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBITMAP, HGDIOBJ,
            },
            UI::Input::KeyboardAndMouse::{GetDoubleClickTime, ReleaseCapture, SetCapture},
            UI::WindowsAndMessaging::{
                CreateWindowExW, DefWindowProcW, DispatchMessageW, GetCursorPos, GetMessageW,
                GetSystemMetrics, LoadCursorW, RegisterClassW, SetTimer, SetWindowPos,
                SystemParametersInfoW, TranslateMessage, UpdateLayeredWindow, CS_DBLCLKS,
                CS_HREDRAW, CS_VREDRAW, HWND_TOPMOST, IDC_ARROW, MSG, SM_CXSCREEN, SM_CYSCREEN,
                SPI_GETWORKAREA, SWP_NOACTIVATE, SWP_SHOWWINDOW,
                SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS, ULW_ALPHA, UPDATE_LAYERED_WINDOW_FLAGS,
                WINDOW_EX_STYLE, WINDOW_STYLE, WM_DESTROY, WM_LBUTTONDBLCLK, WM_LBUTTONDOWN,
                WM_LBUTTONUP, WM_MOUSEMOVE, WM_MOUSEWHEEL, WM_TIMER, WNDCLASSW, WS_EX_LAYERED,
                WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_POPUP,
            },
        },
    };

    const SCALE: u32 = 2;
    const TIMER_ID: usize = 1;
    const TICK_MS: u32 = 16;
    const GRAVITY: f32 = 550.0;
    const THROW_LIFT: f32 = 350.0;
    const HOLD_TO_DROP_MS: u128 = 250;
    const WHEEL_SLEEP_DELTA: i32 = 3 * 120;
    const WHEEL_SLEEP_WINDOW: std::time::Duration = std::time::Duration::from_secs(2);

    #[derive(Clone)]
    struct Frame {
        pixels: Vec<u8>,
        width: u32,
        height: u32,
    }

    #[derive(Clone, Copy, PartialEq)]
    enum Mode {
        Idle,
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
        Click,
        DoubleClick,
    }
    #[derive(Clone, Copy, Debug)]
    enum Behavior {
        Calm,
        Balanced,
        Hyperactive,
    }

    struct State {
        hwnd: HWND,
        frames: Vec<Frame>,
        idle: Vec<usize>,
        wave: Vec<usize>,
        sleep: Vec<usize>,
        standby_optionals: Vec<Vec<usize>>,
        walk: Vec<usize>,
        run: Vec<usize>,
        move_optionals: Vec<Vec<usize>>,
        drag: Vec<usize>,
        throw_frames: Vec<usize>,
        fall: Vec<usize>,
        landing: Vec<usize>,
        click: Vec<usize>,
        double_click: Vec<usize>,
        mode: Mode,
        frame: usize,
        frame_elapsed: f32,
        optional_index: usize,
        one_shot_loops_remaining: u8,
        x: f32,
        y: f32,
        vx: f32,
        vy: f32,
        direction: f32,
        facing_right: bool,
        floor: f32,
        pressed: bool,
        grabbed: bool,
        pressed_at: Instant,
        grab_offset: (i32, i32),
        last_cursor: (i32, i32),
        mode_elapsed: f32,
        fps: f32,
        behavior: Behavior,
        behavior_step: usize,
        rng_state: u64,
        next_behavior: Instant,
        last_interaction: Instant,
        sleep_started: Option<Instant>,
        pending_click: Option<Instant>,
        wheel_delta: i32,
        wheel_window_started: Instant,
        last_tick: Instant,
        last_move: Instant,
        dc: windows::Win32::Graphics::Gdi::HDC,
        bitmap: HBITMAP,
        old_bitmap: HGDIOBJ,
        dib: *mut c_void,
        width: i32,
        height: i32,
    }

    static mut STATE: Option<State> = None;

    fn assets() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("native-prototype-assets/animations")
    }

    fn load_frames(folder: &str) -> Vec<Frame> {
        let path = assets().join(folder);
        let mut files: Vec<_> = fs::read_dir(path)
            .unwrap_or_else(|e| panic!("Missing prototype animation {folder}: {e}"))
            .filter_map(Result::ok)
            .map(|e| e.path())
            .filter(|p| p.extension().is_some_and(|x| x == "png"))
            .collect();
        files.sort();
        files
            .into_iter()
            .map(|file| {
                let decoder =
                    png::Decoder::new(BufReader::new(fs::File::open(&file).expect("open frame")));
                let mut reader = decoder.read_info().expect("decode frame header");
                let mut bytes = vec![0; reader.output_buffer_size().expect("frame buffer size")];
                let info = reader.next_frame(&mut bytes).expect("decode frame");
                let mut rgba = Vec::with_capacity((info.width * info.height * 4) as usize);
                match info.color_type {
                    png::ColorType::Rgba => rgba.extend_from_slice(&bytes[..info.buffer_size()]),
                    png::ColorType::Rgb => {
                        for p in bytes[..info.buffer_size()].chunks_exact(3) {
                            rgba.extend_from_slice(&[p[0], p[1], p[2], 255]);
                        }
                    }
                    png::ColorType::GrayscaleAlpha => {
                        for p in bytes[..info.buffer_size()].chunks_exact(2) {
                            rgba.extend_from_slice(&[p[0], p[0], p[0], p[1]]);
                        }
                    }
                    png::ColorType::Grayscale => {
                        for v in &bytes[..info.buffer_size()] {
                            rgba.extend_from_slice(&[*v, *v, *v, 255]);
                        }
                    }
                    png::ColorType::Indexed => {
                        panic!("indexed PNG is not supported by the prototype")
                    }
                }
                // GDI's layered-window DIB expects premultiplied BGRA.
                for p in rgba.chunks_exact_mut(4) {
                    let (r, g, b, a) = (p[0] as u16, p[1] as u16, p[2] as u16, p[3] as u16);
                    p[0] = ((b * a) / 255) as u8;
                    p[1] = ((g * a) / 255) as u8;
                    p[2] = ((r * a) / 255) as u8;
                }
                Frame {
                    pixels: rgba,
                    width: info.width,
                    height: info.height,
                }
            })
            .collect()
    }

    fn add_animation(frames: &mut Vec<Frame>, folder: &str) -> Vec<usize> {
        let loaded = load_frames(folder);
        let mut ids = Vec::new();
        for frame in loaded {
            ids.push(frames.len());
            frames.push(frame);
        }
        ids
    }

    fn add_optional_animation(frames: &mut Vec<Frame>, folder: &str) -> Vec<usize> {
        if assets().join(folder).is_dir() {
            add_animation(frames, folder)
        } else {
            Vec::new()
        }
    }

    fn buddy_fps() -> f32 {
        let path = assets().parent().expect("asset root").join("buddy.json");
        fs::read_to_string(path)
            .ok()
            .and_then(|data| serde_json::from_str::<serde_json::Value>(&data).ok())
            .and_then(|json| json.get("fps").and_then(serde_json::Value::as_f64))
            .map(|fps| fps.clamp(1.0, 60.0) as f32)
            .unwrap_or(8.0)
    }

    fn buddy_behavior() -> Behavior {
        let path = assets().parent().expect("asset root").join("buddy.json");
        match fs::read_to_string(path)
            .ok()
            .and_then(|data| serde_json::from_str::<serde_json::Value>(&data).ok())
            .and_then(|json| {
                json.get("behaviorMode")
                    .and_then(serde_json::Value::as_str)
                    .map(str::to_owned)
            })
            .as_deref()
        {
            Some("calm") => Behavior::Calm,
            Some("hyperactive") => Behavior::Hyperactive,
            _ => Behavior::Balanced,
        }
    }

    fn sequence(s: &State) -> &[usize] {
        match s.mode {
            Mode::Idle => &s.idle,
            Mode::Wave => &s.wave,
            Mode::Sleep => &s.sleep,
            Mode::OptionalStandby => &s.standby_optionals[s.optional_index],
            Mode::Walk => &s.walk,
            Mode::Run => &s.run,
            Mode::OptionalMove => &s.move_optionals[s.optional_index],
            Mode::Drag => &s.drag,
            Mode::Throw => &s.throw_frames,
            Mode::Fall => &s.fall,
            Mode::Landing => &s.landing,
            Mode::Click => &s.click,
            Mode::DoubleClick => &s.double_click,
        }
    }

    fn current_frame(s: &State) -> usize {
        let seq = sequence(s);
        seq[s.frame.min(seq.len().saturating_sub(1))]
    }

    fn next_random(s: &mut State) -> u64 {
        let mut x = s.rng_state;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        s.rng_state = x;
        x
    }

    fn start_behavior_action(s: &mut State, now: Instant) {
        let standby = [Mode::Idle, Mode::Wave, Mode::OptionalStandby];
        let movement = [Mode::Walk, Mode::Run, Mode::OptionalMove];
        let order: &[bool] = match s.behavior {
            Behavior::Calm => &[true, true, false],
            Behavior::Balanced => &[true, false],
            Behavior::Hyperactive => &[false, false, true],
        };
        let preferred_standby = order[s.behavior_step % order.len()];
        s.behavior_step += 1;
        let action_choices: Vec<Mode> = if preferred_standby {
            let mut choices = vec![standby[0]];
            if !s.wave.is_empty() {
                choices.push(standby[1]);
            }
            if s.standby_optionals.iter().any(|a| !a.is_empty()) {
                choices.push(standby[2]);
            }
            choices
        } else {
            let mut choices = Vec::new();
            if !s.walk.is_empty() {
                choices.push(movement[0]);
            }
            if !s.run.is_empty() {
                choices.push(movement[1]);
            }
            if s.move_optionals.iter().any(|a| !a.is_empty()) {
                choices.push(movement[2]);
            }
            if choices.is_empty() {
                choices.push(Mode::Idle);
            }
            choices
        };
        let pick = (next_random(s) as usize) % action_choices.len();
        s.mode = action_choices[pick];
        if s.mode == Mode::OptionalStandby {
            let available: Vec<usize> = s
                .standby_optionals
                .iter()
                .enumerate()
                .filter_map(|(i, a)| (!a.is_empty()).then_some(i))
                .collect();
            s.optional_index = available[(next_random(s) as usize) % available.len()];
        } else if s.mode == Mode::OptionalMove {
            let available: Vec<usize> = s
                .move_optionals
                .iter()
                .enumerate()
                .filter_map(|(i, a)| (!a.is_empty()).then_some(i))
                .collect();
            s.optional_index = available[(next_random(s) as usize) % available.len()];
        } else {
            s.mode_elapsed = 0.0;
        }
        s.frame = 0;
        s.frame_elapsed = 0.0;
        s.next_behavior = now + std::time::Duration::from_millis(4500);
    }

    fn sleep_duration(behavior: Behavior) -> std::time::Duration {
        let minutes = match behavior {
            Behavior::Calm => 10,
            Behavior::Balanced => 5,
            Behavior::Hyperactive => 3,
        };
        std::time::Duration::from_secs(minutes * 60)
    }

    fn start_sleep(s: &mut State, now: Instant) {
        s.sleep_started = Some(now);
        s.mode = Mode::Sleep;
        s.frame = 0;
        s.frame_elapsed = 0.0;
        s.mode_elapsed = 0.0;
        s.next_behavior = now + std::time::Duration::from_millis(4500);
    }

    unsafe fn present(s: &mut State) {
        let frame = &s.frames[current_frame(s)];
        let scale = SCALE as usize;
        let w = frame.width as usize * scale;
        let h = frame.height as usize * scale;
        let dst = std::slice::from_raw_parts_mut(s.dib.cast::<u8>(), w * h * 4);
        for y in 0..h {
            for x in 0..w {
                let source_x = if s.facing_right {
                    x / scale
                } else {
                    frame.width as usize - 1 - x / scale
                };
                let src = ((y / scale) * frame.width as usize + source_x) * 4;
                let out = (y * w + x) * 4;
                dst[out..out + 4].copy_from_slice(&frame.pixels[src..src + 4]);
            }
        }
        let dest = POINT {
            x: s.x.round() as i32,
            y: s.y.round() as i32,
        };
        let size = SIZE {
            cx: w as i32,
            cy: h as i32,
        };
        let src = POINT { x: 0, y: 0 };
        let blend = windows::Win32::Graphics::Gdi::BLENDFUNCTION {
            BlendOp: 0,
            BlendFlags: 0,
            SourceConstantAlpha: 255,
            AlphaFormat: 1,
        };
        let _ = UpdateLayeredWindow(
            s.hwnd,
            None,
            Some(&dest),
            Some(&size),
            Some(s.dc),
            Some(&src),
            COLORREF(0),
            Some(&blend),
            UPDATE_LAYERED_WINDOW_FLAGS(ULW_ALPHA.0),
        );
        s.width = w as i32;
        s.height = h as i32;
    }

    unsafe fn taskbar_floor(height: i32) -> f32 {
        let mut work_area = RECT::default();
        if SystemParametersInfoW(
            SPI_GETWORKAREA,
            0,
            Some((&mut work_area as *mut RECT).cast()),
            SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
        )
        .is_ok()
        {
            (work_area.bottom - height).max(work_area.top) as f32
        } else {
            (GetSystemMetrics(SM_CYSCREEN) - height - 48).max(0) as f32
        }
    }

    #[allow(static_mut_refs)]
    unsafe extern "system" fn wndproc(hwnd: HWND, msg: u32, _wp: WPARAM, _lp: LPARAM) -> LRESULT {
        if let Some(s) = STATE.as_mut() {
            match msg {
                WM_TIMER => {
                    let now = Instant::now();
                    let dt = now.duration_since(s.last_tick).as_secs_f32().min(0.05);
                    s.last_tick = now;
                    s.frame_elapsed += dt;
                    s.mode_elapsed += dt;
                    if s.pending_click.is_some_and(|released| {
                        now.duration_since(released).as_millis() >= GetDoubleClickTime() as u128
                    }) {
                        s.pending_click = None;
                        s.mode = Mode::Click;
                        s.frame = 0;
                        s.frame_elapsed = 0.0;
                        s.one_shot_loops_remaining = 3;
                    }
                    if let Some(slept_at) = s.sleep_started {
                        if now.duration_since(slept_at) >= sleep_duration(s.behavior) {
                            s.sleep_started = None;
                            s.last_interaction = now;
                            s.mode = Mode::Idle;
                            s.frame = 0;
                            s.mode_elapsed = 0.0;
                            s.next_behavior = now + std::time::Duration::from_millis(4500);
                        }
                    } else if s.pending_click.is_none()
                        && !s.sleep.is_empty()
                        && !s.pressed
                        && !matches!(s.mode, Mode::Throw | Mode::Fall | Mode::Landing)
                        && now.duration_since(s.last_interaction)
                            >= std::time::Duration::from_secs(5 * 60)
                    {
                        start_sleep(s, now);
                    } else if s.pending_click.is_none()
                        && !s.pressed
                        && !matches!(s.mode, Mode::Throw | Mode::Fall | Mode::Landing)
                        && now >= s.next_behavior
                    {
                        start_behavior_action(s, now);
                    }
                    let seq_len = sequence(s).len();
                    let frame_duration = 1.0 / s.fps;
                    while s.frame_elapsed >= frame_duration {
                        s.frame_elapsed -= frame_duration;
                        let one_shot =
                            matches!(s.mode, Mode::Landing | Mode::Click | Mode::DoubleClick);
                        if seq_len > 0 {
                            if one_shot && s.frame + 1 >= seq_len {
                                if s.one_shot_loops_remaining > 1 {
                                    s.one_shot_loops_remaining -= 1;
                                    s.frame = 0;
                                } else {
                                    s.mode = Mode::Idle;
                                    s.frame = 0;
                                    s.mode_elapsed = 0.0;
                                }
                            } else {
                                s.frame = (s.frame + 1) % seq_len;
                            }
                        }
                    }
                    let mut cursor = POINT::default();
                    let _ = GetCursorPos(&mut cursor);
                    s.floor = taskbar_floor(s.height);
                    if s.pressed
                        && !s.grabbed
                        && (cursor.x - s.last_cursor.0).abs() + (cursor.y - s.last_cursor.1).abs()
                            >= 5
                    {
                        s.grabbed = true;
                        s.mode = Mode::Drag;
                        s.frame = 0;
                    }
                    if s.grabbed {
                        s.x = (cursor.x - s.grab_offset.0) as f32;
                        s.y = (cursor.y - s.grab_offset.1) as f32;
                        let dx = cursor.x - s.last_cursor.0;
                        let dy = cursor.y - s.last_cursor.1;
                        if dx != 0 || dy != 0 {
                            let move_dt = now
                                .duration_since(s.last_move)
                                .as_secs_f32()
                                .clamp(0.008, 0.08);
                            let instant_x = dx as f32 / move_dt;
                            let instant_y = dy as f32 / move_dt;
                            s.vx = s.vx * 0.35 + instant_x * 0.65;
                            s.vy = s.vy * 0.35 + instant_y * 0.65;
                            s.last_move = now;
                        }
                        s.last_cursor = (cursor.x, cursor.y);
                    } else if matches!(s.mode, Mode::Throw | Mode::Fall) {
                        s.vy += GRAVITY * dt;
                        s.x += s.vx * dt;
                        s.y += s.vy * dt;
                        if s.mode == Mode::Throw && s.vy >= 0.0 {
                            s.mode = Mode::Fall;
                            s.frame = 0;
                        }
                        let max_x = GetSystemMetrics(SM_CXSCREEN) - s.width;
                        s.x = s.x.clamp(0.0, max_x.max(0) as f32);
                        if s.y >= s.floor {
                            s.y = s.floor;
                            s.vy = 0.0;
                            s.vx = 0.0;
                            s.mode = Mode::Landing;
                            s.frame = 0;
                            s.one_shot_loops_remaining = 1;
                        }
                    } else if matches!(s.mode, Mode::Walk | Mode::Run) {
                        let right_edge = (GetSystemMetrics(SM_CXSCREEN) - s.width).max(0) as f32;
                        let speed = GetSystemMetrics(SM_CXSCREEN) as f32 * 0.008 * s.fps;
                        s.x += speed * s.direction * dt;
                        if s.x >= right_edge {
                            s.x = right_edge;
                            s.direction = -1.0;
                        }
                        if s.x <= 0.0 {
                            s.x = 0.0;
                            s.direction = 1.0;
                        }
                        s.facing_right = s.direction > 0.0;
                    }
                    present(s);
                    LRESULT(0)
                }
                WM_LBUTTONDOWN => {
                    let mut p = POINT::default();
                    let _ = GetCursorPos(&mut p);
                    let _ = SetCapture(hwnd);
                    s.last_interaction = Instant::now();
                    if s.sleep_started.is_some() {
                        s.sleep_started = None;
                        s.mode = Mode::Idle;
                        s.frame = 0;
                    }
                    s.grab_offset = (p.x - s.x as i32, p.y - s.y as i32);
                    s.last_cursor = (p.x, p.y);
                    s.last_move = Instant::now();
                    s.pressed_at = Instant::now();
                    s.vx = 0.0;
                    s.vy = 0.0;
                    s.pressed = true;
                    s.grabbed = false;
                    s.mode_elapsed = 0.0;
                    LRESULT(0)
                }
                WM_LBUTTONDBLCLK => {
                    s.pending_click = None;
                    s.pressed = false;
                    s.grabbed = false;
                    s.last_interaction = Instant::now();
                    s.mode = Mode::DoubleClick;
                    s.frame = 0;
                    s.frame_elapsed = 0.0;
                    s.mode_elapsed = 0.0;
                    s.one_shot_loops_remaining = 3;
                    LRESULT(0)
                }
                WM_MOUSEWHEEL => {
                    let now = Instant::now();
                    if now.duration_since(s.wheel_window_started) > WHEEL_SLEEP_WINDOW {
                        s.wheel_window_started = now;
                        s.wheel_delta = 0;
                    }
                    let delta = ((_wp.0 >> 16) as u16 as i16 as i32).abs();
                    s.wheel_delta += delta;
                    if s.wheel_delta >= WHEEL_SLEEP_DELTA {
                        s.wheel_delta = 0;
                        s.wheel_window_started = now;
                        if !s.sleep.is_empty()
                            && s.sleep_started.is_none()
                            && !s.pressed
                            && !matches!(s.mode, Mode::Throw | Mode::Fall | Mode::Landing)
                        {
                            start_sleep(s, now);
                        }
                    }
                    LRESULT(0)
                }
                WM_MOUSEMOVE if s.pressed => {
                    let mut p = POINT::default();
                    let _ = GetCursorPos(&mut p);
                    let now = Instant::now();
                    let dx = p.x - s.last_cursor.0;
                    let dy = p.y - s.last_cursor.1;
                    if !s.grabbed && dx.abs() + dy.abs() >= 5 {
                        s.grabbed = true;
                        s.mode = Mode::Drag;
                        s.frame = 0;
                    }
                    if s.grabbed {
                        let dt = now
                            .duration_since(s.last_move)
                            .as_secs_f32()
                            .clamp(0.008, 0.08);
                        s.vx = s.vx * 0.35 + (dx as f32 / dt) * 0.65;
                        s.vy = s.vy * 0.35 + (dy as f32 / dt) * 0.65;
                        if dx.abs() >= 1 {
                            s.facing_right = dx > 0;
                        }
                        s.x = (p.x - s.grab_offset.0) as f32;
                        s.y = (p.y - s.grab_offset.1) as f32;
                        s.last_cursor = (p.x, p.y);
                        s.last_move = now;
                        present(s);
                    }
                    LRESULT(0)
                }
                WM_MOUSEMOVE => LRESULT(0),
                WM_LBUTTONUP if s.grabbed => {
                    let _ = ReleaseCapture();
                    s.pressed = false;
                    s.grabbed = false;
                    s.frame = 0;
                    s.mode_elapsed = 0.0;
                    s.vx = s.vx.clamp(-1000.0, 1000.0);
                    s.vy = s.vy.clamp(-900.0, 550.0);
                    s.mode = Mode::Throw;
                    s.vy = (s.vy.min(0.0) - THROW_LIFT).max(-900.0);
                    if s.vx.abs() > 30.0 {
                        s.facing_right = s.vx > 0.0;
                        s.direction = if s.vx > 0.0 { 1.0 } else { -1.0 };
                    }
                    LRESULT(0)
                }
                WM_LBUTTONUP
                    if s.pressed
                        && Instant::now().duration_since(s.pressed_at).as_millis()
                            >= HOLD_TO_DROP_MS =>
                {
                    let _ = ReleaseCapture();
                    s.pressed = false;
                    s.mode = Mode::Fall;
                    s.frame = 0;
                    s.vx = 0.0;
                    s.vy = 0.0;
                    LRESULT(0)
                }
                WM_LBUTTONUP if s.pressed => {
                    let _ = ReleaseCapture();
                    s.pressed = false;
                    s.pending_click = Some(Instant::now());
                    LRESULT(0)
                }
                WM_LBUTTONUP => LRESULT(0),
                WM_DESTROY => std::process::exit(0),
                _ => DefWindowProcW(hwnd, msg, _wp, _lp),
            }
        } else {
            DefWindowProcW(hwnd, msg, _wp, _lp)
        }
    }

    pub fn run() {
        unsafe {
            let mut frames = Vec::new();
            let idle = add_animation(&mut frames, "standby/idling");
            let wave = add_optional_animation(&mut frames, "standby/waving");
            let sleep = add_optional_animation(&mut frames, "standby/sleep");
            let standby_optionals = (1..=3)
                .map(|i| add_optional_animation(&mut frames, &format!("standby/optional_{i}")))
                .collect();
            let walk = add_animation(&mut frames, "move/walk");
            let run = add_optional_animation(&mut frames, "move/run");
            let move_optionals = (1..=3)
                .map(|i| add_optional_animation(&mut frames, &format!("move/optional_{i}")))
                .collect();
            let drag = add_animation(&mut frames, "interact/drag");
            let throw_frames = add_animation(&mut frames, "interact/throw");
            let fall = add_animation(&mut frames, "interact/fall");
            let landing = add_animation(&mut frames, "interact/landing");
            let click = add_animation(&mut frames, "interact/click");
            let double_click = add_optional_animation(&mut frames, "interact/double_click");
            let fps = buddy_fps();
            let behavior = buddy_behavior();
            let width = frames[0].width as i32 * SCALE as i32;
            let height = frames[0].height as i32 * SCALE as i32;
            let now = Instant::now();
            let floor = taskbar_floor(height);
            let mut s = State {
                hwnd: HWND::default(),
                frames,
                idle,
                wave,
                sleep,
                standby_optionals,
                walk,
                run,
                move_optionals,
                throw_frames,
                drag,
                fall,
                landing,
                click,
                double_click,
                mode: Mode::Idle,
                frame: 0,
                frame_elapsed: 0.0,
                optional_index: 0,
                one_shot_loops_remaining: 1,
                mode_elapsed: 0.0,
                fps,
                behavior,
                behavior_step: 0,
                rng_state: 0x1797850751498,
                next_behavior: now + std::time::Duration::from_millis(4500),
                last_interaction: now,
                sleep_started: None,
                pending_click: None,
                wheel_delta: 0,
                wheel_window_started: now,
                x: 120.0,
                y: floor,
                vx: 0.0,
                vy: 0.0,
                direction: 1.0,
                facing_right: true,
                floor,
                pressed: false,
                grabbed: false,
                pressed_at: now,
                grab_offset: (0, 0),
                last_cursor: (0, 0),
                last_tick: now,
                last_move: now,
                dc: CreateCompatibleDC(None),
                bitmap: HBITMAP::default(),
                old_bitmap: HGDIOBJ::default(),
                dib: ptr::null_mut(),
                width,
                height,
            };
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
            s.bitmap = CreateDIBSection(Some(s.dc), &info, DIB_RGB_COLORS, &mut s.dib, None, 0)
                .expect("CreateDIBSection");
            s.old_bitmap = SelectObject(s.dc, HGDIOBJ(s.bitmap.0));
            let class = WNDCLASSW {
                style: CS_HREDRAW | CS_VREDRAW | CS_DBLCLKS,
                lpfnWndProc: Some(wndproc),
                hCursor: LoadCursorW(None, IDC_ARROW).expect("load arrow cursor"),
                lpszClassName: w!("PixBobNativeBuddyPrototype"),
                ..Default::default()
            };
            RegisterClassW(&class);
            let hwnd = CreateWindowExW(
                WINDOW_EX_STYLE(WS_EX_LAYERED.0 | WS_EX_TOOLWINDOW.0 | WS_EX_TOPMOST.0),
                w!("PixBobNativeBuddyPrototype"),
                w!("Native Buddy Prototype"),
                WINDOW_STYLE(WS_POPUP.0),
                s.x as i32,
                s.y as i32,
                width,
                height,
                None,
                None,
                None,
                None,
            )
            .expect("CreateWindowExW");
            s.hwnd = hwnd;
            STATE = Some(s);
            #[allow(static_mut_refs)]
            if let Some(state) = STATE.as_mut() {
                present(state);
            }
            let _ = SetWindowPos(
                hwnd,
                Some(HWND_TOPMOST),
                0,
                0,
                width,
                height,
                SWP_NOACTIVATE | SWP_SHOWWINDOW,
            );
            SetTimer(Some(hwnd), TIMER_ID, TICK_MS, None);
            eprintln!("Native Buddy Prototype: {fps} FPS, {behavior:?}; buddy behavior follows the app's 4.5 s category cycle. Click/drag; Close exits.");
            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
            #[allow(static_mut_refs)]
            if let Some(state) = STATE.as_mut() {
                let _ = SelectObject(state.dc, state.old_bitmap);
                let _ = DeleteObject(HGDIOBJ(state.bitmap.0));
                let _ = DeleteDC(state.dc);
            }
        }
    }
}

#[cfg(windows)]
fn main() {
    app::run();
}
