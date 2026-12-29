# AI-Powered Immersive Translator

[简体中文](README.md) · [English](README.en.md)

A lightweight Manifest V3 translation extension for Chrome and Microsoft Edge. It uses your own OpenAI-compatible API to translate text selections, standalone text, and complete webpages without interrupting your browsing flow.

![Translation workspace with sample data](docs/assets/translator-en.png)

## Features

- **Standalone text translation**: The extension opens on the Translate tab and provides source and target language selectors, character count, copy, clear, and retranslate actions.
- **Translation history**: The 30 most recent successful translations are stored locally with their original text, translated text, source language, and target language.
- **Selection translation**: Select text on a webpage and translate it directly from the context menu.
- **Full-page translation**: Extract visible page content while skipping code, form controls, editable regions, text boxes, buttons, and hidden text.
- **Two display modes**: Replace the original text or preserve it in a bilingual comparison layout.
- **Dynamic content support**: Continue watching for lazy-loaded or newly inserted content and translate it as it appears.
- **Batching**. The first batch holds up to 10 segments and later batches up to 25. Each page request carries up to 6,000 UTF-16 code units of source text. Long segments are split and reassembled in order. Concurrency starts at 5 and adapts between 2 and 8. A 401 or 403 stops dispatching further batches.
- **Reasoning**. For supported models on DeepSeek, Alibaba Cloud Model Studio, SiliconFlow, Z.ai, OpenAI and OpenRouter, all translation requests ask the provider to disable reasoning. Models with mandatory reasoning, unknown models and custom relays retain their provider defaults. The extension is free and your API provider may charge for requests.
- **Request limits**. Each page translation shares a budget of 200 requests across initial translation, dynamic updates and retries. The panel shows usage and monitoring stops at the limit. Start another page translation to continue.
- **Multilingual interface**: Includes 17 interface and target languages, with automatic source-language detection.
- **Local-first design**: No product backend, advertising, or telemetry. Profiles and translation history remain in local browser storage.

## Supported languages

Simplified Chinese, Traditional Chinese, English, Japanese, Korean, French, German, Spanish, Portuguese, Russian, Arabic, Italian, Thai, Vietnamese, Indonesian, Hindi, and Turkish.

## Installation

### Build from source

Install Node.js and npm, then run:

```powershell
npm install
npm run build
```

The production extension is generated in `dist`.

### Load the extension

1. Open `chrome://extensions` or `edge://extensions`.
2. Enable Developer mode.
3. Select **Load unpacked**.
4. Choose the generated `dist` directory.

After rebuilding, reload the extension from the extensions page and refresh any webpages that were already open.

## Usage

### 1. Configure a model

Click the extension icon, open the Settings tab, and provide:

- Profile name
- OpenAI-compatible API Base URL, such as `https://api.example.com/v1`
- API key
- After entering the Base URL and API key, click Get models and select a required model
- Source and target languages
- Translation mode: replace the original or show a bilingual comparison

The Base URL must use HTTPS. HTTP is allowed only for `localhost`, `127.0.0.1`, and `[::1]`. Test connection sends “Hello” and leaves your settings unchanged. Saving a new profile activates it. Viewing another profile leaves the active service unchanged. Choose Activate or use the Translate tab’s profile picker to switch. Unsaved drafts last until you reload or close the options page.

Official APIs and relay services are supported when they implement OpenAI-compatible `GET /models` and `POST /chat/completions` endpoints with Bearer authentication. Enter the full API prefix provided by the service, such as `https://api.openai.com/v1` or `https://example.com/openai/v1`, without the `/chat/completions` suffix. Custom path prefixes are preserved; `/v1` is never added automatically.

### 2. Translate standalone text

The Translate tab is selected when the extension opens. Enter text, choose the languages, and click Translate. The button is enabled only when a complete model profile has been configured and activated.

Use Ctrl + Enter or ⌘ + Enter to translate. Select an explicit source language to swap languages. Editing the source or changing languages cancels the pending result. The history below the editor holds the latest 30 successful translations. Open an entry without a request, copy it, translate again, delete it or clear all history.

### 3. Translate webpages

- **Selection translation**: Select text and choose **Translate selected text** from the context menu.
- **Full-page translation**: Right-click the page and choose **Translate this page**.
- **Task controls**: Collapse the panel, cancel work, retry failed items, or restore the original page. Stop watching to keep translations without sending future changes. Press Esc to close a selection translation.
- **Partial failures**. Page translation leaves standalone punctuation in place. If a batch is incomplete, the extension keeps translations with matching IDs and requests only missing items. If it cannot parse the batch, it tries smaller groups. When you retry failed items and the batch still fails to parse, the extension requests the remaining segments individually. Additional requests may incur charges and count toward the 200-request page limit.

Browser-restricted pages cannot run extension content scripts. Examples include `chrome://`, `edge://`, other extension pages, and the Chrome Web Store.

## Privacy

- Starting page translation enables monitoring of new and edited visible page text until monitoring stops or the page address changes. Manual and selection translations send the requested text to the active API.
- The project has no relay server or product backend.
- API keys, profiles, and the latest 30 successful Translate-tab records are stored in `chrome.storage.local` and are not browser-synchronized.
- Webpage originals, webpage translations, and complete API request bodies are not persisted.
- No telemetry, analytics, or usage statistics are collected.

See [PRIVACY.md](PRIVACY.md) for details.

## License

This project is licensed under the [MIT License](LICENSE). Copyright © 2026 开发阿雷 (qqphp).

## Development

### Commands

```powershell
# Generate and validate localization resources
npm run generate:i18n

# Run unit tests
npm test

# Optional extension regression with a disposable browser profile and local mock API
python -m pip install playwright
python -m playwright install chromium
npm run test:browser
# If Microsoft Edge is installed
npm run test:browser -- --edge

# Run tests in watch mode
npm run test:watch

# Type-check and create a production build
npm run build

# Build, validate, and create the store-ready ZIP
npm run package:release
```

Both `npm test` and `npm run build` automatically generate and validate localization resources.

The release package is written to `release/llm-web-translator-<version>.zip` by default. The script checks that `package.json` and `public/manifest.json` use the same version, verifies that `manifest.json` is at the ZIP root, and prints a SHA-256 checksum. If a package for the same version already exists, run `npm run package:release -- -Force` to replace it.

### Project structure

```text
src/
├─ background.ts                 # Background tasks, context menus, concurrency, and retries
├─ content.ts                    # Page extraction, translated content, and dynamic monitoring
├─ options.ts                    # Translate, settings, history, and about views
└─ shared/
   ├─ api.ts                     # OpenAI-compatible API client and output cleanup
   ├─ batching.ts                # Page-node batching and request limits
   ├─ i18n.ts                    # Base locale catalog
   ├─ i18n-locales.ts            # Additional locale catalog
   ├─ storage.ts                 # Local browser settings storage
   └─ translation-history.ts     # Latest 30 translation records
public/
├─ _locales/                     # Generated browser-native localization resources
└─ manifest.json                 # Manifest V3 configuration
docs/assets/                     # Screenshots and demo
scripts/                         # Localization, icons, build validation, and release packaging
```

## Localization

Maintain localized copy only in:

- `src/shared/i18n.ts` for English, Simplified Chinese, Traditional Chinese, and Japanese.
- `src/shared/i18n-locales.ts` for the other 13 languages.
- `src/shared/ui-messages.ts` for actions, errors and help across all 17 languages.

Do not edit `src/generated/content-locales.ts` or `public/_locales` directly. Running `npm run generate:i18n` regenerates them from the canonical catalog. `public/_locales` remains responsible for browser-native strings such as the extension name, description, toolbar tooltip, and context-menu labels.
