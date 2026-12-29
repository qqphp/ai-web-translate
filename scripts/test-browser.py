"""Run the built extension in a fresh Chromium profile against a loopback API."""
import json
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

DIST = Path(__file__).resolve().parents[1] / "dist"
requests = []
article = """<!doctype html><meta charset="utf-8"><p id="article">Go <b>here</b> now.</p>
<div contenteditable role="textbox"><p>Unsent draft</p></div>
<section style="opacity:0"><span>Invisible</span></section>
<span style="position:fixed;bottom:5px;right:5px" id="edge">Edge</span>"""


class Service(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def reply(self, payload, status=200, mime="application/json"):
        data = (json.dumps(payload) if mime == "application/json" else payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass  # Editing the source cancels the request.

    def do_GET(self):
        if self.path == "/v1/models":
            self.reply({"data": [{"id": "test-model"}]})
        else:
            self.reply(article, mime="text/html")

    def do_POST(self):
        data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        assert sorted(data) == ["messages", "model", "stream"]
        body = data["messages"][-1]["content"]
        batch = "\nItems:\n" in body
        items = json.loads(body.split("\nItems:\n")[1]) if batch else [{"text": body.split("\n\n", 1)[1]}]
        requests.append([item["text"] for item in items])
        if batch and "plain-only" in body:
            self.reply({"choices": [{"message": {"content": "not a JSON array"}}]})
            return
        if "slow" in body:
            time.sleep(0.8)
        if "unauthorized" in body:
            self.reply({}, 401)
            return

        def translate(text):
            return {"Hello": "你好", "Go": "Allez", "here": "ici", "now.": "maintenant.",
                    "Edge": "这是在右下角选中的文字，用来检查浮层和关闭按钮。"}.get(text.strip(), "[" + text.strip() + "]")

        result = (json.dumps([{"id": item["id"], "translation": translate(item["text"])} for item in items])
                  if batch else translate(items[0]["text"]))
        self.reply({"choices": [{"message": {"content": result}}]})


def run(context, url):
    context.set_default_timeout(7000)
    worker = context.service_workers[0] if context.service_workers else context.wait_for_event("serviceworker")
    options = worker.url.rsplit("/", 1)[0] + "/options.html"
    print("Running", context.browser.version)
    errors = []
    context.on("weberror", lambda error: errors.append(str(error.error)))
    page = context.new_page()
    # Intercept the whole test page locally while exercising a non-secure HTTP context.
    page.route("http://test.invalid/**", lambda route: route.fulfill(body=article, content_type="text/html"))
    page.goto("http://test.invalid/")
    assert not page.evaluate("isSecureContext")

    def send(kind="preparePage", **params):
        # Send the context-menu handler's message to the actual isolated content script.
        message = {"kind": kind, "uiLocale": "zh-CN", "maxRequests": 200, "mode": "replace", **params}
        worker.evaluate("""async ([url, message]) => {
          const [tab] = await chrome.tabs.query({url});
          await chrome.tabs.sendMessage(tab.id, message);
        }""", [page.url, message])

    def storage():
        return worker.evaluate("chrome.storage.local.get(null)")

    def translate(text):
        ui.fill("#translation-input", text)
        ui.press("#translation-input", "Control+Enter")

    send("taskError", error="No active model profile.")
    with context.expect_page() as opened:
        page.get_by_role("button", name="打开设置").click()
    ui = opened.value
    expect(ui.locator("#profile-form")).to_be_visible()
    ui.fill("[name=name]", "Demo")
    ui.fill("[name=baseUrl]", url + "/v1")
    ui.fill("[name=apiKey]", "test-only")
    ui.click("#fetch-models")
    ui.select_option("[name=model]", "test-model")
    ui.click("#about-tab")
    ui.click("#settings-tab")
    expect(ui.locator("[name=name]")).to_have_value("Demo")
    expect(ui.locator("[name=model]")).to_have_value("test-model")
    ui.click("#test")
    expect(ui.locator("#connection-status")).to_contain_text("连接成功")
    assert not storage().get("settings", {}).get("profiles")
    ui.click("button[type=submit]")
    ui.click(".dialog-confirm")
    ui.click("#translate-tab")
    translate("slow response")
    ui.wait_for_timeout(150)
    ui.fill("#translation-input", "Good night")
    ui.select_option("#translation-target", "ja")
    ui.wait_for_timeout(900)
    assert not storage().get("translationHistory")
    expect(ui.locator(".translation-output")).not_to_contain_text("[slow response]")
    ui.select_option("#translation-source", "en")
    ui.select_option("#translation-target", "zh-CN")
    translate("Hello")
    expect(ui.locator(".translation-output")).to_have_text("你好")
    ui.click("#swap")
    expect(ui.locator("#translation-input")).to_have_value("你好")
    expect(ui.locator("#translation-target")).to_have_value("en")
    count = len(requests)
    ui.click(".history-open")
    expect(ui.locator("#translation-input")).to_have_value("Hello")
    assert len(requests) == count
    ui.click('[data-history-action="delete"]')
    expect(ui.locator(".history-card")).to_have_count(0)
    translate("Hello")
    ui.click("#clear-history")
    ui.click(".dialog-confirm")
    expect(ui.locator(".history-card")).to_have_count(0)
    assert storage()["translationHistory"] == []
    print("PASS options, settings entry, drafts, cancellation and history")

    panel = page.locator(".llmwt-panel")
    output = page.locator("#article")
    requests.clear()
    send()
    expect(output).to_have_text("Allez ici maintenant.")
    page.locator("[contenteditable]").fill("Private reply")
    page.wait_for_timeout(550)
    assert requests == [["Go ", "here", " now.", "Edge"]], requests
    expect(page.locator("[contenteditable]")).to_have_text("Private reply")
    ui.click("#settings-tab")
    ui.click(".profile.active")
    expect(output).to_have_text("Allez ici maintenant.")
    panel.locator(".llmwt-toggle").click()
    expect(panel.locator(".llmwt-panel-actions")).to_be_hidden()
    panel.locator(".llmwt-toggle").click()
    panel.get_by_text("停止监听").click()
    expect(output).to_have_text("Allez ici maintenant.")
    panel.get_by_text("恢复原文").click()
    expect(output).to_have_text("Go here now.")
    page.evaluate('getSelection().selectAllChildren(document.querySelector("#edge"))')
    send("translateSelectionFromMenu", text="Edge")
    expect(page.locator(".llmwt-popover")).to_contain_text("右下角")
    box = page.locator(".llmwt-popover").bounding_box()
    assert box["x"] >= 0 and box["y"] >= 0 and box["x"] + box["width"] <= 1366 and box["y"] + box["height"] <= 768
    page.keyboard.press("Escape")
    expect(page.locator(".llmwt-popover")).to_have_count(0)
    print("PASS editor privacy, whitespace, panel controls and selection boundaries")

    ui.select_option("[name=mode]", "preserve")
    ui.click("button[type=submit]")
    ui.click(".dialog-confirm")
    send(mode="preserve")
    expect(output.locator(".llmwt-translation")).to_have_text("[Go here now.]")
    page.evaluate("document.querySelector('b').firstChild.data = 'there'")
    expect(output.locator(".llmwt-translation")).to_have_text("[Go there now.]")
    count = len(requests)
    page.evaluate("""history.pushState({}, '', '/next'); document.body.innerHTML='<p>Next route</p>'""")
    page.wait_for_timeout(650)
    assert len(requests) == count
    expect(panel).to_have_count(0)

    ui.select_option("[name=mode]", "replace")
    ui.click("button[type=submit]")
    ui.click(".dialog-confirm")
    page.evaluate("document.body.innerHTML='<p>slow update</p>'")
    send()
    page.wait_for_selector(".llmwt-progress-panel")
    page.evaluate("document.querySelector('p').firstChild.data='Latest'")
    expect(page.locator("p")).to_have_text("[Latest]")
    panel.get_by_text("恢复原文").click()
    expect(page.locator("p")).to_have_text("Latest")
    print("PASS dynamic paragraphs, navigation and stale DOM results")

    page.evaluate("document.body.innerHTML='<p>unauthorized</p>'")
    send()
    expect(panel.locator(".llmwt-panel-error")).to_contain_text("401")
    page.evaluate("document.body.appendChild(document.createElement('p')).textContent = 'Another'")
    expect(page.locator("p").last).to_have_text("[Another]")
    expect(panel.get_by_text("重试失败项")).to_be_visible()
    panel.get_by_text("恢复原文").click()
    page.evaluate("document.body.innerHTML='<p>'+'x'.repeat(7200)+'</p>'")
    requests.clear()
    send()
    expect(panel.locator(".llmwt-usage")).to_contain_text("2 / 200")
    assert sorted(len(batch[0]) for batch in requests) == [1200, 6000]
    assert len(page.locator("p").inner_text()) == 7204
    print("PASS failure retention and long segments")

    # Some relays translate single prompts correctly but never return a JSON array.
    page.evaluate("""document.body.innerHTML = "<p>’</p>" + Array.from({length: 11},
      (_, i) => "<p>plain-only " + i + "</p>").join("")""")
    requests.clear()
    send()
    expect(panel.locator(".llmwt-panel-error")).to_contain_text("批量译文")
    assert all("’" not in batch for batch in requests)
    completed = [text for batch in requests if len(batch) == 1 for text in batch]
    requests.clear()
    panel.get_by_role("button", name="重试失败项").click()
    expect(page.locator("p")).to_have_text(["’"] + [f"[plain-only {i}]" for i in range(11)])
    expect(panel.locator(".llmwt-panel-error")).to_have_count(0)
    assert all(text not in completed for batch in requests for text in batch)
    panel.get_by_text("恢复原文").click()
    expect(page.locator("p")).to_have_text(["’"] + [f"plain-only {i}" for i in range(11)])
    print("PASS relay recovery and manual retry without resending successful text")

    # Exercise the old single-key format before opening a second options tab.
    worker.evaluate("""async () => {
      const {settings} = await chrome.storage.local.get("settings");
      await chrome.storage.local.remove(["translationHistory", "uiLocale"]);
      settings.uiLocale = "zh-CN";
      settings.translationHistory = [{id:"legacy", sourceText:"Previous", translatedText:"旧译文",
        sourceLanguage:"en", targetLanguage:"zh-CN", createdAt:1}];
      await chrome.storage.local.set({settings});
    }""")
    stale = context.new_page()
    stale.goto(options)
    expect(stale.locator(".history-translation")).to_have_text("旧译文")
    stale.click("#clear-history")
    stale.click(".dialog-confirm")
    expect(stale.locator(".history-card")).to_have_count(0)
    migrated = storage()
    assert "translationHistory" not in migrated["settings"] and migrated["translationHistory"] == []
    assert migrated["uiLocale"] == "zh-CN"
    stale.fill("#translation-input", "Do not send")
    expect(stale.locator("#translate-text")).to_be_enabled()
    ui.click("#delete")
    ui.click(".dialog-confirm")
    expect(stale.locator("#translate-text")).to_be_disabled()
    count = len(requests)
    stale.press("#translation-input", "Control+Enter")
    stale.select_option("#ui-locale", "de")
    expect(stale.locator("html")).to_have_attribute("lang", "de")
    assert storage()["settings"]["profiles"] == [] and len(requests) == count
    for lang in ["de", "zh-CN", "ar", "fr", "en"]:
        stale.select_option("#ui-locale", lang)
        expect(stale.locator("html")).to_have_attribute("lang", lang)
        for width in [320, 390, 768, 1366]:
            stale.set_viewport_size({"width": width, "height": 768})
            for tab in ["translate", "settings", "about"]:
                stale.click("#" + tab + "-tab")
                assert stale.evaluate("document.documentElement.scrollWidth <= innerWidth"), (lang, width, tab)
    assert not errors, errors
    print("PASS cross-tab deletion and responsive layouts")


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 0), Service) as server, sync_playwright() as playwright:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        context = playwright.chromium.launch_persistent_context(
            "", channel="msedge" if "--edge" in sys.argv else "chromium", headless=True, locale="zh-CN",
            args=[f"--disable-extensions-except={DIST}", f"--load-extension={DIST}"],
            viewport={"width": 1366, "height": 768},
        )
        try:
            run(context, f"http://127.0.0.1:{server.server_port}")
        finally:
            context.close()
            server.shutdown()
