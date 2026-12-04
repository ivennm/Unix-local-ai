# Unix

A Windows desktop app for running AI models on your own PC: chat, coding help, image and video generation, and voice. Everything runs locally. Nothing you type is sent anywhere, and after setup it works offline. With [Mobile mode](#use-unix-on-your-phone-or-mac), your phone or Mac can use it too, over your own private Tailscale network.

## What it does

- **Chat with local models.** You pick features instead of models. Unix checks your graphics card and memory, and picks the model that runs well on your PC for each one:
  - **Coding**: writes, explains and fixes code
  - **General chat**: everyday questions, writing help, and "what's in this image?"
  - **Max quality**: slower, but the strongest model your PC can run
- **Image generation:** pictures from a text description (Z-Image Turbo).
- **Video / GIF:** short clips from a text description, which can be saved as GIFs (Wan 2.2).
- **Voice:**
  - talk instead of typing (Parakeet speech-to-text)
  - have replies read out loud (Kokoro text-to-speech)
- **Projects:** group chats and give each project its own instructions.

The app starts its AI engines when you open it and stops them when you close it. Nothing keeps running in the background.

## Requirements

- Windows 10 or 11, 64-bit.
- An NVIDIA graphics card is recommended. Unix picks models by video memory:

  | Video memory | What you get |
  |---|---|
  | 16 GB or more | All features. Tested on an RTX 4070 Ti Super. |
  | 8–12 GB | Coding, chat and images with smaller models. Video needs 12 GB. |
  | No usable graphics card | Small chat and coding models on the processor. Voice still works. |

- Image and video generation need **NVIDIA driver 580 or newer**.
- Disk space depends on what you pick: about 15 GB for one chat model, and 60 GB or more for everything.

Picks marked **Experimental** in the app haven't been measured on that kind of hardware yet.

## Install

1. Download `Unix-Setup-<version>.exe` from [Releases](../../releases).
2. Run it. The installer is **not code-signed yet**, so Windows may warn you:
   - **SmartScreen** ("Windows protected your PC"): click **More info**, then **Run anyway**.
   - **Smart App Control** may block it outright. If that happens, download the latest release again later, or turn Smart App Control off.
3. Setup opens when the installer finishes:
   1. Tick the features you want.
   2. Choose a folder for the models. If you already use Ollama, you can point it at your existing models.
   3. Let it download.

   You can add or remove features later in **Settings → Models**.

## Use Unix on your phone or Mac

Mobile mode lets your phone or Mac use Unix while your PC does the work, at home or away. Chats, projects, images, video and voice work the same as on the PC, and every device sees the same chats.

The connection goes through [Tailscale](https://tailscale.com), a free private network between your own devices. Unix is never exposed to the internet, and only devices signed in to your Tailscale account can open it.

### Set it up once

1. Install Tailscale on the PC and on your phone or Mac, and sign in to the **same account** on each.
2. In the [Tailscale admin console](https://login.tailscale.com/admin/dns), under **DNS**, turn on **MagicDNS** and **HTTPS Certificates**. Without these, Unix can't give your phone a secure address, and the phone can't use the microphone.

You don't need to change any access rules, open ports or touch your router.

### Use it

1. On the PC, turn on **Mobile mode**: it's at the bottom of the sidebar and in Settings. Chat on the PC pauses while it's on, so the two don't compete for the graphics card.
2. Scan the QR code on the PC with your phone's camera, or open the address shown under it (`https://<your-pc>.<your-tailnet>.ts.net`).
3. To make it look like an app on an iPhone, tap **Share → Add to Home Screen**.

Good to know:
- Unix has to stay open on the PC. The PC won't go to sleep while Mobile mode is on, but closing Unix stops it. Mobile mode turns itself back on the next time you open Unix.
- Downloading models, changing folders and updates are done on the PC.
- Pull down from the top of the page to reload it, for example after updating Unix on the PC.

## Where things are stored

| What | Where |
|---|---|
| The app | `%LOCALAPPDATA%\Programs\Unix` |
| AI engines (Ollama, ComfyUI, sherpa-onnx) | `%APPDATA%\Unix\runtime` |
| Models | The folder you picked in setup (changeable in Settings) |
| Chats | `Documents\Unix\Chats` (changeable in Settings) |
| Generated images and videos | `Documents\Unix\Images` (changeable in Settings) |

Uninstalling removes the app and its engines. It asks before deleting downloaded models, and never deletes your chats.

## Build from source

You need Node.js 22 or newer. All commands run inside `unix/`.

```powershell
cd unix
npm install
npm run dev        # browser UI at http://127.0.0.1:5173 (uses an Ollama you run yourself on :11434)
npm run app:dev    # desktop window with hot reload
npm run dist       # builds the installer into unix\release\
```

The code is React + Vite inside Electron:
- `unix/src/` is the interface.
- `unix/electron/` holds the main process:
  - starting and stopping the engines
  - hardware scan
  - downloads
  - image/video workflows
  - voice
- `unix/electron/catalog.json` lists every feature and the models offered for each kind of hardware.

## Credits and licences

Unix downloads and runs these projects. Each has its own licence:
- **Engines:**
  - [Ollama](https://github.com/ollama/ollama) (MIT)
  - [ComfyUI](https://github.com/Comfy-Org/ComfyUI) (GPL-3.0)
  - [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) (Apache 2.0)
- **Models:**
  - Qwen 3.6 / 3.8 (Apache 2.0)
  - Gemma 4 (Apache 2.0)
  - Z-Image Turbo (Apache 2.0)
  - Wan 2.2 (Apache 2.0)
  - Parakeet TDT (CC BY 4.0)
  - Kokoro (Apache 2.0)

Each model's licence is linked in **Settings → Models**.
