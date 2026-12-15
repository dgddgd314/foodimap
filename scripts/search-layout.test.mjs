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
    applyView() {}, stopMoving() {}, getZoom: () => 15, getTargetZoom: () => 15, getCenter: () => [37.5, 127],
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

// 레이아웃을 캡처하기 전에 제스처가 예약한 마지막 프레임까지 진행합니다.
function finishSlide(action) {
  const schedule = window.requestAnimationFrame;
  let tick;
  window.requestAnimationFrame = callback => { tick = callback; return 0; };
  try {
    action();
    tick(performance.now() + 1000);
  } finally {
    window.requestAnimationFrame = schedule;
  }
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
  finishSlide(() => pointer("pointerup", 100));
  observed.forward = [$("#place-name").textContent, visible(current())];
  finishSlide(() => detail.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })));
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
  finishSlide(() => detail.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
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

// 페이지 이동·바깥 클릭·검색 전후에 행 순서, 개수, 스크롤과 지도 상태를 비교합니다.
function inspectBrowse() {
  const $ = selector => document.querySelector(selector);
  const toggle = $("#browse-toggle"), panel = $("#browse-panel"), rows = $("#browse-results");
  const filter = $("#search-filter"), filterWord = $(".search-filter-word");
  let cameraMoves = 0;
  map.applyView = () => { cameraMoves++; };
  const observed = {};
  const currentPage = () => $("#browse-pages [aria-current=page]")?.getAttribute("aria-label");
  for (const place of places.slice(0, 4)) {
    place.reviews[0].reviewImage = new URL("./assets/favicon.svg", document.baseURI).href;
  }
  observed.initialCount = $("#browse-count").innerText;
  toggle.click();
  observed.open = [$("#browse-label").textContent, toggle.getAttribute("aria-expanded"), rows.children.length, cardIsAligned(panel)];
  observed.rowOrder = [...rows.firstElementChild.children].map(node => node.className);
  observed.rowOffsets = [...rows.firstElementChild.children].map(node => {
    const shifted = node.getBoundingClientRect().left;
    node.style.left = "0";
    const unshifted = node.getBoundingClientRect().left;
    node.style.removeProperty("left");
    return shifted - unshifted;
  });
  const pager = $(".browse-pagination");
  const pagerTop = pager.getBoundingClientRect().top;
  const fullHeight = panel.getBoundingClientRect().height;
  const mobile = matchMedia("(max-width: 600px)").matches;
  if (mobile) observed.fullFits = rows.scrollHeight === rows.clientHeight;
  // 전환 중간 프레임에서 두 페이지의 이동 방향과 하단 페이지 버튼 위치를 확인합니다.
  function slidesIn(direction) {
    const outgoing = panel.querySelectorAll(".browse-outgoing");
    if (outgoing.length !== 1 || !outgoing[0].inert) return false;
    for (const page of [rows, outgoing[0]]) {
      const [animation] = page.getAnimations();
      if (!animation) return false;
      animation.pause();
      animation.currentTime = animation.effect.getTiming().duration / 2;
    }
    const left = rows.parentElement.getBoundingClientRect().left;
    return direction * (rows.getBoundingClientRect().left - left) > 0
      && direction * (outgoing[0].getBoundingClientRect().left - left) < 0
      && (mobile ? pager.getBoundingClientRect().bottom < panel.getBoundingClientRect().bottom
        : pager.getBoundingClientRect().top === pagerTop);
  }
  observed.first = [$("#browse-prev").disabled, currentPage()];
  $("#browse-next").click();
  observed.slide = [slidesIn(1)];
  rows.scrollTop = 200;
  const position = rows.scrollTop;
  $("#map").click();
  observed.closed = [panel.hidden, $("#browse-label").textContent, $("#browse-count").innerText, toggle.getAttribute("aria-expanded"), $("#place-detail").hidden];
  toggle.click();
  observed.reopened = [rows.scrollTop === position, currentPage(), $(".place-browse .search-result-name").textContent, cameraMoves];
  $("#browse-pages").lastElementChild.click();
  observed.slide.push(slidesIn(1));
  observed.last = [rows.children.length, $("#browse-next").disabled, $(".place-browse .search-result-name").textContent];
  $("#browse-prev").click();
  observed.slide.push(slidesIn(-1));
  observed.previous = currentPage();
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  observed.escape = panel.hidden && document.activeElement === toggle;
  $("#search-toggle").click();
  $("#place-query").value = "식당 2";
  $("#place-query").dispatchEvent(new Event("input"));
  const filteredPins = () => [...markers.values()].filter(({ button }) => !button.hidden).length;
  const before = cameraMoves;
  toggle.click();
  observed.filtered = [rows.children.length, filteredPins(), $("#search-panel").hidden, currentPage()];
  const browseSearch = $(".browse-search");
  const input = $("#place-query");
  observed.filteredHeader = [browseSearch.contains(input), filter.hidden, input.value,
    $("#browse-search-count").textContent, browseSearch.getBoundingClientRect().bottom <= rows.getBoundingClientRect().top];
  input.focus();
  input.value = "식당 40";
  input.dispatchEvent(new Event("input"));
  observed.inlineEdit = [!panel.hidden && $("#search-panel").hidden, document.activeElement === input,
    rows.children.length, filteredPins(), $("#browse-search-count").textContent, cameraMoves === before];
  input.value = "식당 2";
  input.dispatchEvent(new Event("input"));
  if (mobile) {
    $("#browse-pages").lastElementChild.click();
    observed.compact = rows.children.length === 1 && rows.scrollHeight === rows.clientHeight
      && getComputedStyle(rows).scrollbarWidth === "none" && panel.getBoundingClientRect().height < fullHeight;
    $("#browse-pages").firstElementChild.click();
  }
  $("#map").click();
  $("#map").click();
  observed.filteredMap = [filteredPins(), filterWord.textContent, $("#browse-count").innerText,
    cameraMoves === before, !filter.hidden && filter.parentElement.matches(".map-shell") && $("#search-toggle").hidden,
    $("#browse-label").textContent];
  $(".search-filter-edit").click();
  observed.editFilter = [!$("#search-panel").hidden && filter.hidden,
    document.activeElement === $("#place-query"), $("#place-query").value];
  $("#search-toggle").click();
  toggle.click();
  rows.firstElementChild.click();
  observed.detail = [panel.hidden, !$("#place-detail").hidden, $("#place-name").textContent, filteredPins()];
  $("#search-toggle").click();
  $("#place-query").value = "식당 40";
  $("#place-query").dispatchEvent(new Event("input"));
  toggle.click();
  observed.single = [rows.children.length, $(".browse-pagination").hidden, $("#browse-count").textContent];
  $("#search-toggle").click();
  $("#place-query").value = "없는 식당";
  $("#place-query").dispatchEvent(new Event("input"));
  toggle.click();
  observed.empty = [$(".browse-pagination").hidden, rows.textContent, $("#browse-count").textContent];
  const cameraBeforeClear = cameraMoves;
  $(".search-input-clear").click();
  observed.clearBrowse = [!panel.hidden && filter.hidden, rows.children.length, filteredPins(),
    input.value, document.activeElement === rows.firstElementChild, cameraMoves === cameraBeforeClear,
    browseSearch.contains(input), $("#browse-search-count").textContent];
  toggle.click();
  $("#search-toggle").click();
  $("#place-query").value = "식당 40";
  $("#place-query").dispatchEvent(new Event("input"));
  $("#search-toggle").click();
  const cameraBeforeMapClear = cameraMoves;
  $(".search-filter-clear").click();
  observed.clearMap = [panel.hidden && filter.hidden && $("#search-panel").hidden,
    filteredPins(), $("#place-query").value, cameraMoves === cameraBeforeMapClear, document.activeElement === $("#search-toggle")];
  const output = document.createElement("pre");
  output.id = "observed";
  output.textContent = JSON.stringify(observed);
  document.body.replaceChildren(output);
}

// 목록에서 가로·세로 드래그를 구분하고 방문 기록으로 상세를 열기 전 위치를 복원합니다.
async function inspectBrowseHistory() {
  const $ = selector => document.querySelector(selector);
  const rows = $("#browse-results");
  $("#browse-toggle").click();
  // 합성 포인터는 브라우저 캡처를 얻을 수 없으므로 같은 목록에 이동과 해제를 전달합니다.
  rows.setPointerCapture = () => {};
  function drag(dx, dy) {
    const event = (type, x, y) => rows.dispatchEvent(new PointerEvent(type, {
      bubbles: true, pointerId: 3, pointerType: "mouse", isPrimary: true, clientX: x, clientY: y, button: 0,
    }));
    event("pointerdown", 140, 180);
    event("pointermove", 140 + dx, 180 + dy);
    event("pointerup", 140 + dx, 180 + dy);
    rows.firstElementChild.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
  }
  drag(-90, 2);
  drag(4, -40);
  const top = rows.scrollTop;
  rows.children[2].click();
  const selected = $("#place-name").textContent;
  const noCardBack = !$("#place-detail .search-back");
  const popped = () => new Promise(resolve => addEventListener("popstate", resolve, { once: true }));
  const toList = popped();
  history.back();
  await toList;
  const restored = [!$("#browse-panel").hidden && $("#place-detail").hidden,
    top === 0, rows.scrollTop === top, document.activeElement === rows.children[2]];
  const page = $("#browse-pages [aria-current=page]").ariaLabel;
  const toDetail = popped();
  history.forward();
  await toDetail;
  const forward = !$("#place-detail").hidden && $("#place-name").textContent === selected;
  const viaButton = popped();
  $("#browse-toggle").click();
  await viaButton;
  const buttonRestored = !$("#browse-panel").hidden && rows.scrollTop === top && document.activeElement === rows.children[2];
  const toMap = popped();
  history.back();
  await toMap;
  const map = $("#browse-panel").hidden && $("#place-detail").hidden;
  $("#search-toggle").click();
  $("#place-query").value = "식당 2";
  $("#place-query").dispatchEvent(new Event("input"));
  $("#browse-toggle").click();
  $(".search-input-clear").click();
  const clearedQuery = history.state?.foodimapBrowse?.query;
  rows.firstElementChild.click();
  const toUnfilteredList = popped();
  history.back();
  await toUnfilteredList;
  const clearRestored = !$("#browse-panel").hidden && $("#search-filter").hidden
    && rows.firstElementChild.dataset.placeId === "0" && $("#browse-count").textContent === "40개";
  const output = document.createElement("pre");
  output.id = "observed";
  output.textContent = JSON.stringify({ noCardBack, restored, page, forward, buttonRestored, map, clearedQuery, clearRestored });
  document.body.replaceChildren(output);
}

// 두 화면 크기에서 같은 실제 페이지와 로컬 SDK 대역을 사용합니다.
async function captureLayout(t, width, scenario, options = []) {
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
    .replace("</body>", `<script>${cardIsAligned}\n${finishSlide}\naddEventListener("load", ${scenario});</script></body>`);
  const file = path.join(temp, "test.html");
  await writeFile(file, page);
  const { stdout } = await promisify(execFile)(chrome, [
    "--headless=new", "--disable-extensions", "--disable-background-networking", "--no-first-run",
    "--force-prefers-reduced-motion", `--window-size=${width},780`, "--dump-dom", ...options,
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

for (const width of [390, 1280]) {
  const mobile = width === 390;
  test(`${width}px에서 ${mobile ? 4 : 6}곳씩 탐색하고 바깥 클릭 후 페이지·필터·지도를 유지한다`, async t => {
    const observed = await captureLayout(t, width, inspectBrowse);
    if (!observed) return;
    assert.deepEqual(observed, {
      initialCount: "40개", open: ["지도만 보기", "true", mobile ? 4 : 6, true],
      rowOrder: ["result-label", "browse-photo", "place-score"], first: [true, mobile ? "10페이지 중 1페이지" : "7페이지 중 1페이지"],
      rowOffsets: mobile ? [0, -2, -2] : [0, 2, 2], slide: [true, true, true],
      closed: [true, "목록 보기", "40개", "false", true],
      reopened: mobile ? [true, "10페이지 중 2페이지", "식당 5", 0] : [true, "7페이지 중 2페이지", "식당 7", 0],
      last: [4, true, "식당 37"], previous: mobile ? "10페이지 중 9페이지" : "7페이지 중 6페이지", escape: true,
      filtered: mobile ? [4, 13, true, "4페이지 중 1페이지"] : [6, 13, true, "3페이지 중 1페이지"],
      filteredHeader: [true, true, "식당 2", "검색 결과 13곳", true],
      inlineEdit: [true, true, 1, 1, "검색 결과 1곳", true],
      ...(mobile ? { fullFits: true, compact: true } : {}),
      filteredMap: [13, "식당 2", "13개", true, true, "검색 결과"], editFilter: [true, true, "식당 2"],
      detail: [true, true, "식당 2", 13],
      single: [1, true, "1개"], empty: [true, "검색 결과가 없어요.", "0개"],
      clearBrowse: [true, mobile ? 4 : 6, 40, "", true, true, true, "전체 40곳"],
      clearMap: [true, 40, "", true, true],
    });
  });
}

test("모바일 뒤로가기는 같은 목록 행으로, 앞으로 가기는 같은 식당으로 돌아간다", async t => {
  const observed = await captureLayout(t, 390, inspectBrowseHistory, ["--virtual-time-budget=3000"]);
  if (observed) assert.deepEqual(observed, { noCardBack: true, restored: [true, true, true, true],
    page: "10페이지 중 2페이지", forward: true, buttonRestored: true, map: true, clearedQuery: "", clearRestored: true });
});
