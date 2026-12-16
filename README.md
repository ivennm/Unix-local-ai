# Unix

A Windows desktop app for running AI models on your own PC: chat, coding help, image and video generation, and voice. Everything runs locally. Nothing you type is sent anywhere unless you turn on [web search](#web-search). Then only the search words the AI writes are sent to search engines, never your chat. After setup it works offline. With [Mobile mode](#use-unix-on-your-phone-or-mac), your phone or Mac can use it too, over your own private Tailscale network.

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
- **Files:** add PDFs, Word, Excel and PowerPoint files, code, photos or audio recordings to a chat. The AI reads them, and it can make finished files for you (PDF, Word, Excel, text and code), including completed homework.
- **Projects:** group chats and give each project its own instructions. A project, or a single chat, can have a working folder on your PC, where the AI can read, write and run code. It asks before it deletes anything or runs a command, and every change can be undone.
- **Folders:** sort chats into folders in the sidebar. Right-click the list (or hold it on a phone) to add one, and drag chats in. A folder can have a password, which hides its chats in Unix until the password is typed.
- **Backup chats:** a deleted chat is copied to a backup folder first, with its files, so it can be brought back from **Settings → Backup chats**. Backups are only deleted when you delete them there.
- **Experimental: uncensored** (off unless you turn it on): Qwen4 35B-A3B with its refusals removed, for adults who want a model that doesn't turn requests down. It can write harmful, offensive or false things, shows a warning before it downloads, and is only used in chats where you pick it. Needs an NVIDIA card with 16 GB and 24 GB of RAM; the download is 31 GB, with about 62 GB free needed while it installs.
- **Themes:** Default, Cute Pompompurin, Sakura, Night Sakura and Tokyo Night, each with a light and a dark mode. Tokyo Night draws a rainy city with lit windows and neon signs on the new-chat screen, a skyline with a passing train in the sidebar, and a little train while a reply is written. Themes can show GIFs too: reactions under replies and one in the sidebar, picked by words in their file names (Settings → Appearance).
- **Web search** (off until you turn it on): the AI looks up current information and reads the pages before it answers. See [Web search](#web-search).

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

## Web search

Models only know what they learned in training. With web search on, the AI can look things up when it needs current information (news, prices, versions, anything that changes) and read the pages before it answers.

- **Turn it on** with the globe button in the message box. The first time, Unix downloads its own private search engine (about 110 MB, once). After that, the globe is remembered for each chat.
- **What you see:** each reply shows what it searched ("Searched 2 times · read 3 pages", click for the steps) and links to the pages it used, with their dates.
- **What leaves the PC:** only the search words the AI writes, sent to Bing, Yahoo, Brave and DuckDuckGo from your PC with no account or cookies, and visits to the pages it reads. Your chat, your files and who you are stay on the PC.
- **No account, no limits:** the search engine is [SearXNG](https://github.com/searxng/searxng), running on your PC where only Unix can reach it. It asks several free search engines at once. If one refuses searches for a while (it can happen after many searches in a few minutes), the others keep working.
- **Settings → Internet:** turn search off, see which engines are answering, switch engines off, try a search, or remove the search engine.
- Small models that run on the processor search once for each message instead of deciding for themselves.
- On a phone or Mac in Mobile mode, the globe works the same; the searching happens on the PC.

## Use Unix on your phone or Mac

Mobile mode lets your phone or Mac use Unix while your PC does the work, at home or away. Chats, projects, images, video and voice work the same as on the PC, and every device sees the same chats.

The connection goes through [Tailscale](https://tailscale.com), a free private network between your own devices. Unix is never exposed to the internet, and only devices signed in to your Tailscale account can open it.

### Set it up once

1. Install Tailscale on the PC and on your phone or Mac, and sign in to the **same account** on each.
2. In the [Tailscale admin console](https://login.tailscale.com/admin/dns), under **DNS**, turn on **MagicDNS** and **HTTPS Certificates**. Without these, Unix can't give your phone a secure address, and the phone can't use the microphone.

You don't need to change any access rules, open ports or touch your router.

### Use it

1. On the PC, click **Mobile mode**: it's at the bottom of the sidebar and in Settings.
2. Scan the QR code on the PC with your phone's camera, or open the address shown under it (`https://<your-pc>.<your-tailnet>.ts.net`).
3. To make it look like an app on an iPhone, tap **Share → Add to Home Screen**.

Good to know:
- It works whenever Unix is open on the PC; there's nothing to turn on. With Tailscale connected, the PC won't go to sleep by itself while Unix is open. Closing Unix stops it.
- You can use the PC and several devices at the same time. The graphics card makes one reply at a time, so other messages wait in a queue, in the order they were sent, and each shows its number. A chat that finishes while you're looking at another one is highlighted in the sidebar.
- Keep Unix open on the phone until its reply is done: locking the phone stops the reply. A message that is still waiting is skipped while the phone is away and takes its turn when it's back.
- Downloading models, changing folders and updates are done on the PC.
- Pull down from the top of the page to reload it, for example after updating Unix on the PC.

## Where things are stored

| What | Where |
|---|---|
| The app | `%LOCALAPPDATA%\Programs\Unix` |
| AI engines (Ollama, ComfyUI, sherpa-onnx) and the search engine (SearXNG) | `%APPDATA%\Unix\runtime` |
| Models | The folder you picked in setup (changeable in Settings) |
| Chats, projects and folders | `Documents\Unix\Chats` (changeable in Settings) |
| Chats in a folder with a password, and their backups | `Locked chats` inside the chats folder (kept apart, not encrypted) |
| Backups of deleted chats | `Backup chats` inside the chats folder |
| Files added to chats, and files the AI made | `Documents\Unix\Files` (changeable in Settings) |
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
  - [SearXNG](https://github.com/searxng/searxng) (AGPL-3.0), downloaded unmodified when web search is turned on
- **Reading web pages:** [Readability](https://github.com/mozilla/readability) (Apache 2.0), included in the app
- **Models:**
  - Qwen 3.6 / 3.8 (Apache 2.0)
  - Qwen4 35B-A3B Uncensored by [Atomic Chat](https://huggingface.co/AtomicChat/Qwen4-35B-A3B-Uncensored-GGUF) (Apache 2.0), the Experimental feature
  - Gemma 4 (Apache 2.0)
  - Z-Image Turbo (Apache 2.0)
  - Wan 2.2 (Apache 2.0)
  - Parakeet TDT (CC BY 4.0)
  - Kokoro (Apache 2.0)

Each model's licence is linked in **Settings → Models**.

The pixel-art GIFs of Tokyo Night (a neko), Sakura (a bunny) and Night Sakura (a fox) are drawn by code in this repository (`unix/scripts/make-tokyo-night-gifs.py`, `unix/scripts/make-sakura-gifs.py`, `unix/scripts/make-sakura-night-gifs.py`). Any GIFs from elsewhere are listed with their licences in `unix/build/theme-gifs/tokyo-night/CREDITS.md`.
