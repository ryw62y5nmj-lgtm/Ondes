"""Static and optional isolated Chromium checks for the Ondes Sketch UI.

Run python3 test-sketch-ui.py for contracts; add --browser for layout/navigation
with Playwright and local Chromium. The browser test intentionally stubs app.js:
it does not authenticate, access customer data, or validate live audio.
"""
from collections import Counter
from html.parser import HTMLParser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import argparse
import threading
import functools
import re
import shutil

ROOT = Path(__file__).resolve().parent
REQUIRED_IDS = set("""
clientPreview backToAdmin state source deckA outName outTempo gainA deckB inName
inTempo gainB coverDiagnostics coverDiagnosticsOutput current trackMeta wave
waveB stemLegend stemMeter gmPanel seek elapsed duration prev play next tryMix
mixSummary liveMixInfo feedbackStatus voteGood voteBad gmFeedback gmFeedbackStatus
status mixEnabled playOrder repeatPlaylist grandMix cycleStatus incomingMelodyControl
incomingMelody incomingMelodyInfo mixProgress mixTools djFxMode gmBars strategyName
overlapDuration loopCount mixReason mixGraph graphLabel transitionClock transitionPhase
effectsList tempoRoute planDetail stemStatus pairPick exportClip count reset import
files emptyLibrary queue learnPanel learnEnabled learnShare rankerStatus learnStatus
accountPanel accountStatus stemCacheOpt stemCacheClear stemCacheStatus manageSub logout
adminPanel stemsExp stemsExpStatus stemsCloud stemsCloudStatus stemsQuality prepLog
viewAsClient adminRefresh adminStatus adminUsers adminPayments gate gateTitle gateText
authForm authEmail authPwLabel authPw authLogin authSignup authForgot newPwForm newPw
payBox payConsent payLink payCheck gateLogout gateMsg
""".split())


class Document(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ids = Counter()
        self.attrs = {}
        self.tags = {}
        self.parents = {}
        self.ancestors = {}
        self.stack = []
        self.void = set("area base br col embed hr img input link meta param source track wbr".split())

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        ident = attrs.get("id")
        if ident:
            self.ids[ident] += 1
            self.attrs[ident] = attrs
            self.tags[ident] = tag
            self.parents[ident] = self.stack[-1] if self.stack else None
            self.ancestors[ident] = self.stack[:]
        if tag not in self.void:
            self.stack.append((tag, attrs))

    def handle_endtag(self, tag):
        for i in range(len(self.stack) - 1, -1, -1):
            if self.stack[i][0] == tag:
                del self.stack[i:]
                return


def static_check():
    html = (ROOT / "index.html").read_text()
    doc = Document()
    doc.feed(html)
    assert not REQUIRED_IDS - doc.ids.keys(), f"Missing legacy IDs: {REQUIRED_IDS - doc.ids.keys()}"
    assert not [k for k, n in doc.ids.items() if n > 1], "Duplicate IDs"
    for ident, tag in {"files": "input", "queue": "ul", "mixTools": "details",
                       "gate": "div", "wave": "canvas", "waveB": "canvas", "mixGraph": "canvas",
                       "authForm": "form", "newPwForm": "form"}.items():
        assert doc.tags[ident] == tag, f"Unexpected tag for #{ident}"
    assert doc.attrs["files"].get("type") == "file"
    assert "multiple" in doc.attrs["files"]
    assert doc.parents["files"][1].get("id") == "import", "Native file picker must stay inside its label"
    assert "library-import" in doc.parents["import"][1].get("class", "").split()
    assert doc.parents["accountStatus"][1].get("id") == "accountPanel"
    assert "hidden" in doc.attrs["adminPanel"] and "hidden" in doc.attrs["clientPreview"]
    assert "hidden" not in doc.attrs["gate"], "Auth overlay must start fail-closed"
    assert re.search(r"<main\b[^>]*\binert\b", html), "Main must start inert until account validation completes"
    assert "vue-client" in html
    assert re.search(r"\[hidden\]\s*\{\s*display\s*:\s*none\s*!important", (ROOT / "sketch.css").read_text()), "Explicit hidden CSS required for grid/flex elements"
    for ident in ("play", "mixEnabled", "files", "accountPanel"):
        assert any("ondes-view" in a.get("class", "").split() for _, a in doc.ancestors[ident]), f"#{ident} missing its navigation panel"
        assert any(tag == "main" for tag, _ in doc.ancestors[ident]), f"#{ident} outside inert main"
    assert re.search(r'<script[^>]+src="app\.js\?v=\d+"', html), "Versioned app module missing"
    assert "sketch.css" in html and "sketch-ui.js" in html
    assert (ROOT / "sketch.css").is_file() and (ROOT / "sketch-ui.js").is_file()
    print(f"PASS static: {len(REQUIRED_IDS)} legacy IDs; native file picker, role gate, canvas and script contracts")


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass


def browser_check():
    from playwright.sync_api import sync_playwright
    server = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(QuietHandler, directory=ROOT))
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    base = f"http://127.0.0.1:{server.server_port}/index.html"
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=shutil.which("chromium"), args=["--no-sandbox"]) if shutil.which("chromium") else pw.chromium.launch(args=["--no-sandbox"])
            for width in (320, 390, 768, 1280):
                page = browser.new_page(viewport={"width": width, "height": 844}, reduced_motion="reduce")
                errors = []
                page.on("pageerror", lambda e: errors.append(str(e)))
                page.route("**/app.js?*", lambda route: route.fulfill(status=200, content_type="application/javascript",
                    body="document.querySelector('main').inert=true;window.ondesAuthReady=true;"))
                page.goto(base, wait_until="networkidle")
                assert page.locator("#gate").is_visible()
                assert page.locator("main").evaluate("(el) => el.inert")
                assert page.locator(".ondes-nav").evaluate("(el) => el.closest('main') !== null"), "Nav outside inert main"
                page.evaluate("document.querySelector('main').inert=false; document.querySelector('#gate').hidden=true")
                nav = page.locator(".ondes-nav button")
                assert nav.count() == 4, "Four navigation controls expected"
                panels = page.locator(".ondes-view")
                assert panels.count() == 4
                expected = ["#play", "#mixEnabled", "#files", "#accountPanel"]
                for i, ident in enumerate(expected):
                    nav.nth(i).click()
                    assert page.locator(ident).is_visible(), f"Tab {i} did not expose {ident}"
                    assert page.locator(".ondes-view:not([hidden])").count() == 1, "Multiple selected panels"
                    assert page.locator("html").evaluate("(el) => el.scrollWidth <= el.clientWidth + 2"), f"Overflow at {width}px, tab {i}"
                    assert not page.locator("#adminPanel").is_visible(), "Non-admin panel became visible"
                nav.nth(2).click()
                page.evaluate("""() => {
                  const q=document.querySelector('#queue');
                  q.innerHTML='<li class="track"><div class="name"><button>Étoile du matin</button></div></li><li class="track"><div class="name"><button>Nuit électrique</button></div></li>';
                }""")
                page.locator("#librarySearch").fill("etoile")
                assert page.locator("#queue li").first.is_visible()
                assert not page.locator("#queue li").last.is_visible(), "CSS did not hide nonmatching search row"
                # A role change must remain owned by the core account module.
                nav.nth(1).click()
                assert not page.locator("#mixTools").is_visible()
                page.evaluate("document.body.classList.remove('vue-client')")
                assert page.locator("#mixTools").is_visible()
                page.evaluate("document.body.classList.add('vue-client')")
                assert not page.locator("#mixTools").is_visible()
                nav.nth(0).click()
                assert page.locator("#wave").bounding_box()["width"] > 10
                assert not errors, f"Uncaught UI error: {errors}"
                print(f"PASS browser {width}px: gate, 4 tabs, no horizontal overflow, admin isolation, canvas layout")
                page.close()
            browser.close()
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", action="store_true")
    args = parser.parse_args()
    static_check()
    if args.browser:
        browser_check()
