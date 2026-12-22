# Native overlay integration

The main Tauri window remains the DeskBuddy editor. Buddy sprites are rendered by small per-buddy Win32 layered windows; the full-screen overlay WebView has been removed from the app window config. The editor syncs visible buddy JSON and settings to Rust when the buddy list changes.

Windows runtime only. Existing imported frame data URLs are decoded and used directly. Each buddy gets its own native window and animation/interaction loop.
