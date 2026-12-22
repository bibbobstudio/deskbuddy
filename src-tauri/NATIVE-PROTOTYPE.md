# Native buddy overlay prototype

This is a separate Windows-only experiment. It renders a small, per-pixel alpha Win32 layered window directly with GDI, without creating a WebView2 window. It uses the Cat Buddy PNGs in `native-prototype-assets` and does not change the production Tauri overlay.

From the `src-tauri` directory, run:

```powershell
cargo run --bin native_overlay_prototype
```

The buddy uses the FPS from `buddy.json` and the app's 4.5 second behavior cycle: Calm prefers standby twice then move, Balanced alternates, and Hyperactive prefers move twice then standby. It randomly picks an available animation in each selected category; sleep follows the app's inactivity and behavior-duration rules. It is rendered at 2× sprite scale and turns at display edges. Single click and double-click each play their animation three times. Scrolling three wheel notches over the buddy within two seconds triggers sleep, which lasts according to the selected behavior. A short click plays click; holding and releasing without moving falls directly; moving at least 5 px and then releasing plays throw, even if the movement was slow. Both falling and throwing settle at the bottom of the Windows work area above the taskbar. Pointer capture keeps drag/release events routed to the buddy, and the cursor is sampled at 16 ms intervals for a more responsive throw. Gravity and maximum downward release velocity are tuned lower.

This prototype currently handles one buddy, the primary display, and the supplied Cat Buddy animation set. It is for evaluating rendering and desktop interaction, not a production integration or installer.
