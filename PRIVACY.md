# Privacy policy

The extension sends text to the OpenAI-compatible API configured in the active profile when you start a text, selection or page translation. Page translation keeps watching for new and edited visible text on the same page. Stop watching to keep the translations, or restore the original page to remove them. A change of page address stops automatic translation. The automatic scan excludes form controls, editable content and text boxes. Manually selected text is translated when you choose the selection command.

Fetching models and testing a connection contact the service entered in the profile editor. A connection test sends the sample “Hello”. The extension has no product backend.

API keys, profiles, and the 30 most recent successful translations entered on the extension's Translate page are stored only in `chrome.storage.local`; they are not synchronized. Translate-page history contains the original text, translated text, selected languages, and creation time. You can delete individual entries or clear history from the Translate tab. Webpage originals and webpage translations are not persisted. A temporary in-memory cache can reuse page translations during the background worker’s lifetime. The extension does not store full API request bodies or collect telemetry, analytics, or usage statistics.

`<all_urls>` is required so you can explicitly translate ordinary pages on any site. Browser-restricted pages, including `chrome://`, `edge://`, extension pages, and the Chrome Web Store, are not supported.
