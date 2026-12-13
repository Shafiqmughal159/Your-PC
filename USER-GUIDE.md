# Your PC — User Guide

Welcome to **Your PC**, the open-source platform that puts your desktop into your pocket.

---

## Getting Started in 3 Steps

### Step 1: Install the Windows PC Agent
1. Download the installer from the release package.
2. In PowerShell or Command Prompt, run:
   ```cmd
   start-agent.bat
   ```
3. The agent connects securely to the relay and generates an **8-character pairing code**.

---

### Step 2: Open the Mobile App or Web Dashboard
- **On Android Phone:** Open the **Your PC** mobile app. Tap **PC SERVER** at the top right to configure your PC's IP address:
  - If connected on the same Wi-Fi / Local Network: use `https://<YOUR_PC_LAN_IP>:3301` (e.g. `https://<YOUR_PC_LAN_IP>:3301`).
  - If connected over the Internet: enter your secure HTTPS public domain (e.g. `https://yourpc.domain.com`).
  - *Note for Android:* `localhost` / `127.0.0.1` on a phone refers to the phone itself. Use the PC's LAN IP and HTTPS port 3301 instead.
- **On PC Web Browser:** Navigate to `https://localhost:3301`.

---

### Step 3: Pair Your Computer
1. Sign in to your account (or register a free account).
2. Click **+ Pair New PC**.
3. Type the 8-character code shown on your Windows agent screen.
4. Your PC is now linked and appears **ONLINE**.

---

## Main Controls & Features

- **📊 Overview:** Monitor live CPU, RAM, primary disk free space, and desktop AC power status.
- **🖱️ Mouse & Keys:** Drag on the virtual trackpad to steer your PC's cursor. Use Left Click, Right Click, Double Click, and Scroll.
- **⌨️ Keyboard:** Type any text or use keys like `Enter`, `Backspace`, `Tab`, `Esc`, and `Space`.
- **⚙️ Task Manager:** View running Windows tasks and safely terminate stuck processes.
- **📁 File Explorer:** Browse only your account's private workspace, manage files, upload small text files, and preview text documents.
- **💻 CMD & PowerShell:** Execute commands safely. High-risk actions require interactive confirmation.
- **⚡ Power Options:** Lock your PC workstation on demand, or restart/shutdown with confirmation.
- **🩺 Connection Doctor:** Run real-time diagnostic checks on your PC connection anytime.
