import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

// 실제 화면에서 목록과 상세가 모두 넘치도록 긴 리뷰 한 건과 식당 40곳을 제공합니다.
function installFixture() {
  const places = Array.from({ length: 40 }, (_, i) => ({
    id: String(i), name: `식당 ${i + 1}`, area: "서울", score: 4, lat: 37.5 + i / 1000, lng: 127,
    reviews: [{ score: 4, reviewTitle: i === 0 ? "여러 번 다시 찾은 식당입니다. ".repeat(120) : "" }],
  }));
  window.fetch = async () => ({ ok: true, json: async () => places });
  window.FoodimapNaverMap = { create: async () => ({
    applyView() {}, getZoom: () => 15, getCenter: () => [37.5, 127],
    centerForPlace: p => [p.lat, p.lng], addMarker: () => ({ select() {} }), contains: () => true,
    onMove() {}, onClick(callback) { document.querySelector("#map").addEventListener("click", callback); },
    onDrag() {}, resize() {},
  }) };
}

// 손잡이 중심이 오른쪽 코너의 중간에 있고 각 줄의 좌우 여백이 같은지 확인합니다.
function cardIsAligned(frame) {
  const outer = frame.getBoundingClientRect();
  const scroller = frame.querySelector(".card-scroll");
  const style = getComputedStyle(frame);
  const inset = parseFloat(style.paddingLeft) + frame.clientLeft;
  const gap = outer.right - parseFloat(style.borderRightWidth) - scroller.getBoundingClientRect().right;
  const thumbWidth = parseFloat(getComputedStyle(scroller, "::-webkit-scrollbar").width);
  return Math.abs(gap + thumbWidth / 2 - parseFloat(style.borderTopRightRadius) / 2) < 1
    && [...scroller.children].every(row => {
      const rect = row.getBoundingClientRect();
      return Math.abs(rect.left - outer.left - inset) < 1 && Math.abs(outer.right - rect.right - inset) < 1;
    });
}

// 실제 검색 경로에서 점 위치, 스와이프 캡처 이동, 순환 전환, 검색 밖의 카드를 관찰합니다.
function inspectCards() {
  const observed = {};
  const detail = document.querySelector("#place-detail");
  const $ = selector => document.querySelector(selector);
  $("#search-toggle").click();
  const input = $("#place-query");
  input.value = "서울";
  input.dispatchEvent(new Event("input"));
  const rows = document.querySelectorAll(".search-result");
  const panel = $("#search-panel").getBoundingClientRect();
  const toggle = $("#search-toggle").getBoundingClientRect();
  observed.aligned = [cardIsAligned($("#search-panel"))];
  observed.searchPlacement = toggle.right > innerWidth - 20 && Math.abs(toggle.right - panel.right) < 1 && panel.top >= toggle.bottom;
  rows[19].click();
  const card = detail.getBoundingClientRect();
  observed.aligned.push(cardIsAligned(detail));
  observed.cardPlacement = card.left < 20 && card.left < innerWidth - card.right && $("#search-panel").hidden;
  const strip = detail.querySelector(".search-dots");
  const dots = [...strip.children];
  // 점 전체가 스크롤 영역 안에 들어왔는지 CSS 픽셀 반올림을 고려해 검사합니다.
  function visible(dot) {
    const rect = dot.getBoundingClientRect();
    const viewport = dot.parentElement.getBoundingClientRect();
    return rect.left >= viewport.left - 1 && rect.right <= viewport.right + 1;
  }
  observed.many = [dots.length, strip.scrollWidth > strip.clientWidth, dots.every(d => d.offsetTop === dots[0].offsetTop)];
  observed.middle = [dots[19].getAttribute("aria-current"), visible(dots[19])];
  observed.spacing = [dots[1].offsetLeft - dots[0].offsetLeft, getComputedStyle(dots[0], "::after").width];
  dots.at(-1).click();
  const current = () => detail.querySelector('[aria-current="true"]');
  observed.last = [$("#place-name").textContent, visible(current())];

  // JS로 보낸 포인터에는 브라우저 캡처가 없어 자식에서 카드로 캡처가 넘어가는 이벤트를 재현합니다.
  const child = $("#place-name");
  detail.setPointerCapture = id => child.dispatchEvent(new PointerEvent("lostpointercapture", { bubbles: true, pointerId: id }));
  const pointer = (type, x) => child.dispatchEvent(new PointerEvent(type, {
    bubbles: true, isPrimary: true, pointerId: 7, button: 0, clientX: x, clientY: 200,
  }));
  pointer("pointerdown", 300);
  pointer("pointermove", 100);
  const incoming = $(".is-swiping[aria-hidden]");
  observed.aligned.push(cardIsAligned(incoming));
  observed.dragging = [incoming.querySelector(".place-name").textContent, visible(incoming.querySelector('[aria-current="true"]'))];
  pointer("pointerup", 100);
  observed.forward = [$("#place-name").textContent, visible(current())];
  detail.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
  observed.reverse = [$("#place-name").textContent, visible(current())];
  detail.querySelector(".search-back").click();
  observed.restored = input.value;
  $("#search-results").lastElementChild.click();
  markers.get("0").button.click();
  observed.mapCard = !detail.querySelector(".search-context") && detail.getBoundingClientRect().left < 20;
  const output = document.createElement("pre");
  output.id = "observed";
  output.textContent = JSON.stringify(observed);
  document.body.replaceChildren(output);
}

// 데스크톱에서 검색 목록을 보면서 왼쪽 카드를 교체하고 다시 검색하는 과정을 검사합니다.
function inspectDesktop() {
  const observed = {};
  const $ = selector => document.querySelector(selector);
  const panel = $("#search-panel"), detail = $("#place-detail"), toggle = $("#search-toggle"), input = $("#place-query");
  toggle.click();
  input.value = "서울";
  input.dispatchEvent(new Event("input"));
  $(".search-result").click();
  const search = panel.getBoundingClientRect(), card = detail.getBoundingClientRect(), button = toggle.getBoundingClientRect();
  observed.sides = !panel.hidden && !detail.hidden && card.left < 20 && card.right < search.left
    && button.right > innerWidth - 20 && search.right === button.right && search.top >= button.bottom;
  observed.anchors = [toggle.getAttribute("aria-expanded"), $(".search-result[aria-current]").textContent.includes("식당 1")];
  const content = $("#detail-content"), list = $("#search-results");
  observed.titleFirst = content.firstElementChild.matches(".place-title-row") && !detail.querySelector(".search-context");
  // 끝까지 내려도 바깥 카드의 네 모서리와 안쪽 손잡이의 여백이 유지되어야 합니다.
  function scrollToEnd(frame, scroller) {
    scroller.scrollTop = scroller.scrollHeight;
    const outer = frame.getBoundingClientRect(), inner = scroller.getBoundingClientRect();
    const corners = [outer.left + 1, outer.right - 1].flatMap(x =>
      [outer.top + 1, outer.bottom - 1].map(y => document.elementFromPoint(x, y)));
    return scroller.scrollTop > 0 && Math.abs(scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop) <= 1
      && frame.scrollTop === 0 && inner.right < outer.right && inner.top > outer.top && inner.bottom < outer.bottom
      && corners.every(corner => corner && !frame.contains(corner));
  }
  observed.scroll = [scrollToEnd(detail, content), scrollToEnd(panel, list)];
  observed.aligned = [cardIsAligned(detail), cardIsAligned(panel)];
  detail.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  observed.aligned.push(cardIsAligned(detail));
  observed.newCard = [$("#place-name").textContent, content.scrollTop];
  $("#search-results").lastElementChild.click();
  observed.next = [$("#place-name").textContent, $("#search-results").lastElementChild.getAttribute("aria-current")];
  markers.get("1").button.click();
  observed.pinInSearch = !panel.hidden && $("#place-name").textContent === "식당 2"
    && $("#search-results").children[1].getAttribute("aria-current") === "true";
  $("#map").click();
  observed.closed = detail.hidden && !panel.hidden && input.value === "서울";
  $(".search-result").click();
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  observed.escape = detail.hidden && !panel.hidden && document.activeElement === $(".search-result");
  $(".search-result").click();
  input.value = "없는식당";
  input.dispatchEvent(new Event("input"));
  observed.edited = detail.hidden && !panel.hidden && !$(".search-result") && $("#search-count").textContent === "검색 결과가 없어요.";
  toggle.click();
  markers.get("0").button.click();
  observed.pin = !detail.hidden && detail.getBoundingClientRect().left < 20 && panel.hidden && !detail.querySelector(".search-context");
  const output = document.createElement("pre");
  output.id = "observed";
  output.textContent = JSON.stringify(observed);
  document.body.replaceChildren(output);
}

// 두 화면 크기에서 같은 실제 페이지와 로컬 SDK 대역을 사용합니다.
async function captureLayout(t, width, scenario) {
  const chrome = process.env.CHROME_BIN || [
    path.join(process.env.ProgramFiles ?? "", "Google/Chrome/Application/chrome.exe"),
    "/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].find(existsSync);
  if (!chrome) return t.skip("Chrome/Chromium을 설치하거나 CHROME_BIN에 실행 경로를 지정하세요.");
  const root = new URL("../", import.meta.url);
  const temp = await mkdtemp(path.join(os.tmpdir(), "foodimap-search-test-"));
  t.after(() => rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const page = (await readFile(new URL("index.html", root), "utf8"))
    .replace("<head>", `<head><base href="${root.href}">`)
    .replace('<script src="./assets/naver-map.js" defer></script>', `<script>(${installFixture})();</script>`)
    .replace("</body>", `<script>${cardIsAligned}\naddEventListener("load", ${scenario});</script></body>`);
  const file = path.join(temp, "test.html");
  await writeFile(file, page);
  const { stdout } = await promisify(execFile)(chrome, [
    "--headless=new", "--disable-extensions", "--disable-background-networking", "--no-first-run",
    "--force-prefers-reduced-motion", `--window-size=${width},780`, "--dump-dom",
    `--user-data-dir=${path.join(temp, "profile")}`, pathToFileURL(file).href,
  ], { windowsHide: true, timeout: 30000 });
  const captured = stdout.match(/<pre id="observed">([^<]*)<\/pre>/);
  assert.ok(captured, "검색 → 상세 → 스와이프 → 지도 카드 시나리오를 완료해야 합니다.");
  return JSON.parse(captured[1]);
}

test("좁은 화면은 오른쪽 위 검색에서 왼쪽 카드로 전환하고 40개 점과 순환을 유지한다", async t => {
  const observed = await captureLayout(t, 390, inspectCards);
  if (!observed) return;
  assert.deepEqual(observed, {
    searchPlacement: true, cardPlacement: true, aligned: [true, true, true],
    many: [40, true, true], middle: ["true", true], spacing: [18, "9px"],
    last: ["식당 40", true], dragging: ["식당 1", true], forward: ["식당 1", true],
    reverse: ["식당 40", true], restored: "서울", mapCard: true,
  });
});

test("넓은 화면은 오른쪽 목록과 왼쪽 상세를 함께 열고 선택·닫기·재검색을 처리한다", async t => {
  const observed = await captureLayout(t, 1280, inspectDesktop);
  if (!observed) return;
  assert.deepEqual(observed, {
    sides: true, anchors: ["true", true], titleFirst: true, scroll: [true, true], aligned: [true, true, true], newCard: ["식당 2", 0],
    next: ["식당 40", "true"], pinInSearch: true, closed: true, escape: true, edited: true, pin: true,
  });
});
