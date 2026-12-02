import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile(new URL("../assets/app.js", import.meta.url), "utf8");

// 지도 SDK 없이 팝업에 생성되는 요소와 속성을 관찰합니다.
function node(tagName) {
  return {
    tagName, children: [], attributes: {},
    // 자식 요소를 표시 순서대로 보관합니다.
    append(...children) { this.children.push(...children); },
    // 지도 로고를 링크 맨 앞에 넣습니다.
    prepend(...children) { this.children.unshift(...children); },
    // 팝업을 다시 열면 이전 내용을 비웁니다.
    replaceChildren(...children) { this.children = children; },
    // 접근성 속성을 검사할 수 있도록 기록합니다.
    setAttribute(key, value) { this.attributes[key] = value; },
    // 이미지 로드 이벤트는 실제 네트워크 없이 등록만 허용합니다.
    addEventListener() {},
    // 실제 DOM처럼 현재 자식 수를 반환합니다.
    get childElementCount() { return this.children.length; },
  };
}

// 지정한 화면 모드에서 앱의 데이터 검증과 식당 상세 렌더링을 실행합니다.
function app(compact = false) {
  const elements = new Map();
  const document = {
    baseURI: "https://example.com/foodimap/",
    // 선택한 컨테이너를 반복 조회해도 같은 객체를 반환합니다.
    querySelector(selector) {
      if (!elements.has(selector)) elements.set(selector, node("div"));
      return elements.get(selector);
    },
    createElement: node,
    createElementNS: (_namespace, tag) => node(tag),
    createTextNode: text => ({ textContent: text }),
  };
  const window = { matchMedia: () => ({ matches: compact }) };
  const context = vm.createContext({ document, URL, window });
  vm.runInContext(source.replace(/\ninit\(\);\s*$/, ""), context);
  vm.runInContext("updateVisiblePlaces = () => {};", context);
  return { context, elements };
}

const place = { id: "place", name: "식당", lat: 37.5, lng: 127, score: 3.5 };

test("모바일은 주소에 지도 링크를 붙이고 이전 기록을 접은 채 최신 리뷰를 보여준다", () => {
  const { context, elements } = app(true);
  const naverUrl = "https://map.naver.com/p/entry/place/123";
  const reviews = [
    { score: 4, reviewTitle: "이전 한줄평" },
    { score: 3, reviewUrl: "https://example.com/latest", reviewTitle: "새 블로그 글" },
  ];
  context.selectPlace(context.validatePlaces([{ ...place, address: "서울", naverUrl, reviews }])[0]);
  const children = elements.get("#detail-content").children;
  const address = children.find(child => child.className === "place-address");
  assert.equal(address.children[0].textContent, "지도 ↗");
  assert.equal(address.children[0].href, naverUrl);
  const [latest, history] = children.at(-1).children;
  assert.equal(latest.children.length, 1);
  assert.equal(latest.children[0].href, reviews[1].reviewUrl);
  assert.equal(history.tagName, "details");
  assert.ok(!history.open);
  assert.equal(history.children[0].textContent, "이전 리뷰 1개 보기");
  assert.equal(history.children[1].children[0].children[0].children[0].textContent, "이전 한줄평");
  assert.ok(!children.some(child => child.className === "place-summary"));
});

test("최신 한줄평을 주소 아래에 표시하고 사진마다 해당 방문 점수를 연결한다", () => {
  const { context, elements } = app();
  const reviews = [
    { score: 4.5, reviewTitle: "첫 한줄평", reviewImage: "./assets/photos/meal.jpg" },
    { score: 0, reviewTitle: "둘째 한줄평", reviewImage: "./assets/photos/next.jpg" },
  ];
  context.selectPlace(context.validatePlaces([{ ...place, address: "서울", reviews }])[0]);
  const detail = elements.get("#detail-content").children;
  assert.equal(detail[1].className, "place-address");
  assert.equal(detail[2].textContent, "둘째 한줄평");
  const cards = detail[3].children.find(child => child.className === "review-list").children;
  assert.deepEqual(cards.map(card => card.children[1].textContent), ["0.0점", "4.5점"]);
  const latestFooter = cards[0].children[2].children[0];
  assert.equal(latestFooter.className, "review-footer");
  assert.deepEqual(latestFooter.children.map(child => child.textContent), ["날짜 미기록"]);
  assert.equal(cards[1].children[2].children[0].textContent, "첫 한줄평");
  assert.equal(cards[1].children[0].src, "https://example.com/foodimap/assets/photos/meal.jpg");
  assert.ok(!detail.some(child => child.className === "review-empty" || child.tagName === "a"));
});

test("단일 한줄평은 상단 점수만 쓰고 사진 없는 기록에는 빈 사진 영역을 만들지 않는다", () => {
  const { context, elements } = app();
  for (const reviewImage of ["./assets/photos/meal.jpg", ""]) {
    const review = { score: 3.5, reviewTitle: "담백하다", reviewImage, reviewDate: "2026-11-14" };
    context.selectPlace(context.validatePlaces([{ ...place, naverUrl: "https://map.naver.com", reviews: [review] }])[0]);
    const children = elements.get("#detail-content").children;
    assert.match(children[0].children[1].attributes["aria-label"], /총점 3.5점/);
    const actions = children.at(-1);
    assert.equal(actions.children[0].className, "naver-link");
    if (reviewImage) {
      assert.equal(children[1].textContent, "담백하다");
      const card = actions.children[1].children[0];
      assert.deepEqual(card.children.map(child => child.className), ["review-image", "review-text"]);
      assert.deepEqual(card.children[1].children[0].children.map(child => child.textContent), ["2026.11.14"]);
    } else {
      const [title, footer] = children[1].children[0].children;
      assert.equal(title.textContent, "담백하다");
      assert.deepEqual(footer.children.map(child => child.textContent), ["2026.11.14"]);
      assert.equal(actions.children.length, 1);
    }
  }
});

test("등록 시각은 날짜 없는 첫 한줄평에만 사용하고 한국 자정과 재방문을 구분한다", () => {
  const { context, elements } = app();
  const draft = { ...place, summary: "식당 메모", geocoding: { resolvedAt: "2026-11-13T16:19:09.719Z" } };
  const entries = [{ score: 3 }, { score: 4, reviewTitle: "두 번째 기록" }];
  const normalized = context.validatePlaces([{ ...draft, reviews: entries }])[0];
  assert.equal(normalized.reviews[0].reviewDate, "2026-11-14");
  assert.equal(normalized.reviews[1].reviewDate, "");
  context.selectPlace(context.validatePlaces([{ ...draft, reviews: [entries[0]] }])[0]);
  const gallery = elements.get("#detail-content").children.at(-1).children[0];
  const date = gallery.children[0].children[0].children[0].children[0];
  assert.equal(date.tagName, "time");
  assert.equal(date.dateTime, "2026-11-14");
  const blog = { ...entries[0], reviewUrl: "https://example.com/review" };
  assert.equal(context.validatePlaces([{ ...draft, reviews: [blog] }])[0].reviews[0].reviewDate, "");
});

test("점수 색상은 0점 파랑·2점 초록·3.5점 노랑·5점 빨강과 중간값을 연결한다", () => {
  const { context } = app();
  for (const [score, color] of [[0, "rgb(66,133,244)"], [1, "rgb(53,151,184)"],
    [2, "rgb(39,168,124)"], [3.5, "rgb(246,190,37)"], [5, "rgb(237,96,107)"]]) {
    assert.equal(context.scoreColor(score), color);
  }
});

test("기존 단일 리뷰와 새 리뷰 배열을 읽고 잘못된 리뷰 입력을 거부한다", () => {
  const { context } = app();
  const legacy = context.validatePlaces([{ ...place, reviewUrl: "https://example.com/old" }])[0];
  assert.equal(legacy.reviews.length, 1);
  assert.equal(legacy.reviews[0].score, 3.5);
  assert.equal(legacy.reviews[0].reviewDate, "");
  for (const reviews of [{}, [], [null], [{ score: 6 }], [{ score: 3, reviewUrl: "javascript:alert(1)" }]]) {
    assert.throws(() => context.validatePlaces([{ ...place, reviews }]), /리뷰/);
  }
});

test("팝업은 모든 리뷰 링크를 최근 등록 순으로 표시하고 개별 평점과 누적 평점을 구분한다", () => {
  const { context, elements } = app();
  const entries = [
    { score: 4, reviewUrl: "https://example.com/first", reviewTitle: "첫 리뷰", reviewDate: "2026-11-10" },
    { score: 0, reviewUrl: null },
    { score: 5, reviewUrl: "https://example.com/latest", reviewDate: "2026-11-01" },
  ];
  const validated = context.validatePlaces([{ ...place, reviews: entries }])[0];
  context.selectPlace(validated);
  const content = elements.get("#detail-content");
  const actions = content.children.find(child => child.className === "place-actions");
  const links = actions.children.find(child => child.className === "review-list").children;
  assert.deepEqual(links.map(link => link.href), [entries[2].reviewUrl, entries[0].reviewUrl]);
  assert.match(links[0].attributes["aria-label"], /식당 리뷰, 5.0점/);
  assert.match(links[1].attributes["aria-label"], /첫 리뷰, 4.0점/);
  const footer = links[0].children.at(-1).children.at(-1);
  assert.equal(footer.className, "review-footer");
  assert.deepEqual(footer.children.map(child => child.textContent), ["2026.11.01", "블로그 보기 ↗"]);
  const titleRow = content.children[0];
  assert.match(titleRow.children[1].attributes["aria-label"], /총점 3.5점/);
  assert.equal(validated.reviews[0].reviewUrl, entries[0].reviewUrl);
  context.selectPlace(context.validatePlaces([place])[0]);
  assert.ok(content.children.some(child => child.className === "review-empty"));
});
