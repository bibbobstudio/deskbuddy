# PixBob DeskBuddy

A lightweight, open-source pixel-art desktop companion for Windows that hangs out above your taskbar.

> **A small friend on your taskbar.**

<img width="680" height="250" alt="IMG_4604" src="https://github.com/user-attachments/assets/91a05250-290c-4d2d-947b-4105904b00cd" />


## Highlights

- **Lightweight & zero-login:** ~3MB footprint, no account required.
- **Ready-to-import packs:** Drop in `.zip` buddy packs (such as the free **Cat Buddy Starter Pack**).
- **Custom buddy creator:** Build your own companion by uploading PNG frames for each animation state.
- **Interactive taskbar physics:** Supports standby, movement, and mouse interactions.

## Platform Support

- **Windows:** Supported and actively tested.
- **Linux & macOS:** Not officially supported yet (community testers welcome via Issues/Discussions).

## Getting Started

1. Download the latest Windows release from **itch.io** (`pixbob.itch.io`) or **pixbob.com**.
2. Extract/launch **PixBob DeskBuddy**.
3. Import a `.zip` buddy pack from the app menu or you can creat the buddy with your own PNG frames.

## Animation States & Pack Format

Packs are organized around modular PNG frames bundled into a `.zip` archive:

- **Standby:** `idle`, `sleep`, `waving`
- **Movement:** `walk`, `run`, `jump`
- **Interactions:** `click`, `double_click`, `drag`, `throw`, `fall`, `dizzy`
- **Optional / Extras:** `dance` and custom emotes/props


## Custom Buddies & Commissions

- **Free starter assets:** Grab the **Cat Buddy — Free Starter Pack** on itch.io.
- **Custom & YCH commissions:** Want your OC, mascot, or VTuber turned into a DeskBuddy? Check **VGen** or **pixbob.com**.

## Building from Source

```bash
# Clone the repository
git clone [https://github.com/](https://github.com/)bibbobstudio/deskbuddy.git
cd pixbob-deskbuddy

# Install dependencies & run (adjust to your Tauri/Node/Rust setup)
npm install
npm run tauri dev
