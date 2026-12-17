# Icebirb's Chat Mascots

A customizable, live-updating Twitch chat mascot stream overlay with layered accessories, Still & Animated previews with zoom, directional and looping movement, Twitch role & user rules, OBS Studio integration, and a silent **Windows System Tray** background runner.

---

## 1-Click Setup & Launch (Windows — No Terminal Needed)

1. **1-Click Setup (Run Once):**
   - Double-click **`Setup.bat`**.
   - It automatically checks for Node.js (and installs **Node.js LTS** via `winget` if you don't have it yet), builds the native **`Icebirb's Chat Mascots.exe`** tray app, creates **Desktop** and **Start Menu** shortcuts with the Icebirb icon, and starts the app in your **Windows System Tray**.
2. **1-Click Open (Anytime After Setup):**
   - Click **`Icebirb's Chat Mascots`** on your **Desktop**, in the **Windows Start Menu**, or double-click **`Icebirb's Chat Mascots.exe`** (or **`Start Icebirb's Chat Mascots.vbs`**) in this folder.
   - Runs **100% silently in the background** with **no terminal window** and opens the Config Dashboard (`http://localhost:3000/config`) in your browser.
   - Clicking the shortcut again while it's already running simply re-opens the Config Dashboard.

### System Tray Icon Controls
Look for the **Icebirb icon** in your Windows System Tray (near your clock):
- **Double-click** the tray icon → Opens the **Config Dashboard** (`http://localhost:3000/config`).
- **Right-click** the tray icon for quick stream controls:
  - **Open Config Dashboard**
  - **Copy OBS Browser Source URL** (`http://localhost:3000/overlay`)
  - **Open Overlay Preview in Browser**
  - **Clear Active Mascots** (instantly clears all mascots on stream)
  - **Restart Background Server**
  - **Run Automatically at Windows Startup** (optional toggle so your overlay is always ready when you boot your PC)
  - **Open App Folder** / **View Server Log**
  - **Quit Icebirb's Chat Mascots**

*(Developers who prefer a terminal can still run `npm start` or `PORT=3456 npm start`.)*

---

## Adding to OBS Studio

### 1. Browser Source (Required)
1. In OBS Studio, click **+** under **Sources** → **Browser**.
2. Name it `Icebirb's Chat Mascots` and set **URL** to `http://localhost:3000/overlay`.
3. Recommended dimensions: **Width `1920`**, **Height `1080`**, **FPS `60`**.
4. Leave Custom CSS default/transparent (`body { background-color: rgba(0, 0, 0, 0); margin: 0px auto; overflow: hidden; }`).

### 2. Custom Browser Dock in OBS (Optional)
1. In OBS Studio, go to **Docks → Custom Browser Docks…**.
2. Name it `Icebirb's Chat Mascots` and set **URL** to `http://localhost:3000/config`.
3. Dock it anywhere inside OBS to tweak accessories, movement, triggers, or fire test events without leaving OBS.

### 3. OBS WebSocket v5 Integration (Optional)
1. In OBS Studio, go to **Tools → WebSocket Server Settings** and check **Enable WebSocket Server** (default port `4455`).
2. Open the **OBS Integration** tab in the dashboard, enter your WebSocket URL (`ws://127.0.0.1:4455`) and password, and click **Connect to OBS**.
3. Once connected, you can click **Add Browser Source to Current Scene**, **Refresh OBS Source**, or filter which OBS scenes allow mascots to appear.

---

## Project Structure

```
Icebirb's Chat Mascots/
├── Setup.bat                             # 1-Click installer & shortcut creator
├── Start Icebirb's Chat Mascots.vbs      # 1-Click silent launcher (zero terminal window)
├── package.json
├── src/
│   ├── server/
│   │   └── index.js                      # Zero-dependency HTTP API, SSE sync, asset manager, OBS WebSocket v5
│   └── tray/
│       └── TrayApp.cs                    # Native Windows System Tray controller (compiled by Setup.bat)
├── scripts/
│   ├── setup.ps1                         # Automated Node check, tray app builder, and shortcut installer
│   └── tray-fallback.ps1                 # PowerShell System Tray fallback
├── public/
│   ├── logo.svg                          # Vector app & favicon logo
│   ├── logo.ico                          # Multi-resolution Windows app & tray icon
│   ├── config.html                       # Customization Dashboard UI
│   ├── overlay.html                      # Transparent OBS Browser Source
│   ├── css/                              # Dashboard & overlay stylesheets
│   ├── js/                               # Dashboard UI, movement engine, Twitch/OBS runtime
│   └── vendor/                           # Vendored client library (tmi.min.js)
└── assets/
    ├── bases/                            # Base mascot sprites (base.svg + color variants + custom uploads)
    └── accessories/                      # Layered accessory SVGs, PNGs, GIFs, and WebPs
```
