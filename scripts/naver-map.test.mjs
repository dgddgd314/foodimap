import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile(new URL("../assets/naver-map.js", import.meta.url), "utf8");

// SDK 호출을 기록해 지도 이동과 마커 쌓임 순서를 검사합니다.
function setup({ reducedMotion = false, distant = false, gl = false } = {}) {
  let script;
  let mapsCreated = 0;
  let timeout;
  let mapOptions;
  let zoom = 16;
  const zoomCalls = [];
  const locationMoves = [];
  const boundsMoves = [];
  const flights = [];
  const glMap = {
    stop() {},
    easeTo: options => flights.push(options),
    flyTo: options => flights.push(options),
    fitBounds: (bounds, options) => flights.push({ bounds, ...options }),
  };
  const markers = [];
  const circles = [];
  const listeners = new Set();
  const containerEvents = {};
  const container = { addEventListener: (event, callback) => { containerEvents[event] = callback; } };
  const window = {
    setTimeout(callback) { timeout = callback; return 1; },
    matchMedia() { return { matches: reducedMotion }; },
  };
  const clearTimeout = () => { timeout = null; };
  const document = { createElement: () => ({}), head: { append(node) { script = node; } } };
  vm.runInNewContext(source, { window, document, clearTimeout });
  return {
    start: (config = {}) => window.FoodimapNaverMap.create(container, { naverClientId: "test-id", ...config }, () => {}),
    script: () => script,
    options: () => mapOptions,
    zoomCalls, locationMoves, boundsMoves, flights, markers, circles,
    // SDK 이동 완료를 전달하고 한 번만 실행하는 리스너를 제거합니다.
    idle() {
      for (const listener of [...listeners]) {
        listeners.delete(listener);
        listener();
      }
    },
    interact: event => containerEvents[event](),
    ready: () => window.foodimapNaverReady(),
    loaded: () => script.onload(),
    networkFailure: () => script.onerror(),
    authenticationFailure: () => window.navermap_authFailure(),
    expire: () => timeout(),
    count: () => mapsCreated,
    // 실제 네트워크 없이 지도·마커 API를 제공합니다.
    publishApi() {
      window.naver = { maps: {
        Map: class {
          constructor(_container, options) { mapsCreated += 1; mapOptions = options; }
          stop() {}
          getZoom() { return zoom; }
          // GL 모드에서 전달한 카메라 옵션을 검사할 수 있게 합니다.
          getMapbox() { return gl ? glMap : undefined; }
          // 먼 중심점 여부와 현재 중심을 테스트 조건대로 제공합니다.
          getBounds() { return { hasLatLng: () => !distant }; }
          getCenter() { return mapOptions.center; }
          setZoom(value, effect) { zoom = value; zoomCalls.push({ zoom, effect }); }
          // 좌표 이동의 애니메이션 옵션을 기록합니다.
          morph(position, level, transition) { locationMoves.push({ position, zoom: level, animate: true, transition }); }
          updateBy(position, level) { locationMoves.push({ position, zoom: level, animate: false }); }
          // 영역 이동과 여백을 기록합니다.
          panToBounds(bounds, transition, margin) { boundsMoves.push({ bounds, transition, margin, animate: true }); }
          // 효과 없는 영역 배치를 기록합니다.
          fitBounds(bounds, margin) { boundsMoves.push({ bounds, margin, animate: false }); }
        },
        LatLng: class { constructor(lat, lng) { this.lat = lat; this.lng = lng; } },
        LatLngBounds: class {
          // 전달된 남서·북동 경계를 보관합니다.
          constructor(sw, ne) { this.sw = sw; this.ne = ne; }
          // 경로의 두 좌표를 포함하는 영역을 기록합니다.
          static bounds(sw, ne) { return new this(sw, ne); }
        },
        Event: {
          once: (_map, _event, callback) => { listeners.add(callback); return callback; },
          removeListener: listener => listeners.delete(listener),
        },
        Size: class {}, Point: class {},
        Marker: class {
          constructor(options) { this.options = options; markers.push(this); }
          setPosition(position) { this.options.position = position; }
          // 선택 상태에 따른 최종 표시 순서를 보관합니다.
          setZIndex(zIndex) { this.options.zIndex = zIndex; }
        },
        Circle: class {
          constructor(options) { this.options = options; circles.push(this); }
          setCenter(center) { this.options.center = center; }
          setRadius(radius) { this.options.radius = radius; }
        },
      } };
    },
  };
}

test("준비 콜백이 API 공개보다 먼저 와도 스크립트 실행 후 지도를 만든다", async () => {
  const sdk = setup();
  const result = sdk.start();
  sdk.ready();
  await Promise.resolve();
  assert.equal(sdk.count(), 0);
  sdk.publishApi();
  sdk.loaded();
  assert.equal(typeof (await result).applyView, "function");
  assert.equal(sdk.count(), 1);
});

test("키가 없으면 SDK를 요청하지 않고 설정 오류를 알린다", async () => {
  const sdk = setup();
  await assert.rejects(sdk.start({ naverClientId: "  " }), /Client ID/);
  assert.equal(sdk.script(), undefined);
  assert.equal(sdk.count(), 0);
});

test("스타일 ID가 없으면 기본 지도 설정으로 SDK를 요청한다", async () => {
  const sdk = setup();
  const result = sdk.start();
  sdk.publishApi(); sdk.loaded(); sdk.ready();
  await result;
  assert.equal(sdk.options().mapTypes, undefined);
  assert.equal(sdk.options().mapTypeId, undefined);
  assert.equal(sdk.options().customStyleId, undefined);
  assert.equal(new URL(sdk.script().src).searchParams.get("submodules"), null);
});

test("스타일 ID를 설정하면 GL 모듈과 해당 스타일을 함께 사용한다", async () => {
  const sdk = setup();
  const result = sdk.start({ naverStyleId: " my-published-style " });
  assert.equal(new URL(sdk.script().src).searchParams.get("submodules"), "gl");
  sdk.publishApi(); sdk.loaded(); sdk.ready();
  await result;
  assert.equal(sdk.options().gl, true);
  assert.equal(sdk.options().customStyleId, "my-published-style");
});

test("줌 버튼은 애니메이션을 사용하며 확대·축소 한계를 지킨다", async () => {
  const sdk = setup();
  sdk.publishApi();
  const map = await sdk.start();
  map.zoom(1); map.zoom(1); map.zoom(-1);
  map.zoom(20); map.zoom(-30);
  assert.deepEqual(sdk.zoomCalls, [
    { zoom: 17, effect: true }, { zoom: 18, effect: true }, { zoom: 17, effect: true },
    { zoom: sdk.options().maxZoom, effect: true }, { zoom: sdk.options().minZoom, effect: true },
  ]);
});

test("마커는 평점 순위를 유지하고 선택 해제 후에도 원래 순위로 돌아간다", async () => {
  const sdk = setup();
  sdk.publishApi();
  const map = await sdk.start();
  const high = map.addMarker({ lat: 37.5, lng: 127, score: 5 }, {}, 3);
  const low = map.addMarker({ lat: 37.5, lng: 127, score: 0 }, {}, 1);
  map.addMarker({ lat: 37.5, lng: 127, score: 3.5 }, {}, 2);
  assert.deepEqual(sdk.markers.map(marker => marker.options.zIndex), [3, 1, 2]);
  low.select(true);
  assert.ok(sdk.markers[1].options.zIndex > sdk.markers[0].options.zIndex);
  low.select(false);
  high.select(true);
  high.select(false);
  assert.deepEqual(sdk.markers.map(marker => marker.options.zIndex), [3, 1, 2]);
});

test("GL 이동은 기본으로 애니메이션을 쓰고 초기 배치와 제스처 프레임은 즉시 반영한다", async () => {
  const sdk = setup({ reducedMotion: true, gl: true });
  sdk.publishApi();
  const map = await sdk.start();
  const center = { center: [37.5, 127], naverZoom: 15 };
  const bounds = { bounds: [[33, 124.5], [38.7, 132]], margin: { top: 88, right: 300, bottom: 30, left: 20 } };
  map.applyView(center, { animated: false });
  map.applyView(bounds, { animated: false });
  map.applyView(center);
  map.applyView(bounds);
  assert.equal(sdk.locationMoves[0].animate, false);
  assert.equal(sdk.boundsMoves[0].animate, false);
  assert.deepEqual([...sdk.flights[0].center], [127, 37.5]);
  assert.deepEqual(sdk.flights[1].bounds.map(pair => [...pair]), [[124.5, 33], [132, 38.7]]);
  assert.equal(sdk.flights[1].padding, bounds.margin);
  assert.equal(sdk.flights[1].linear, true);
  assert.ok(sdk.flights.every(flight => flight.essential && flight.duration > 0));
});

test("비행 중 목적지를 바꾸고 연속 확대해도 목표 배율을 이어 가며 직접 조작 시 해제한다", async () => {
  const sdk = setup({ gl: true });
  sdk.publishApi();
  const map = await sdk.start();
  map.applyView({ center: [37.6, 127], naverZoom: 15 });
  assert.equal(map.getZoom(), 16);
  assert.equal(map.getTargetZoom(), 15);
  map.applyView({ center: [37.5, 126.9], naverZoom: map.getTargetZoom() });
  map.zoom(1);
  map.zoom(1);
  assert.deepEqual(sdk.flights.map(flight => flight.zoom), [15, 15, 16, 17]);
  sdk.interact("pointerdown");
  assert.equal(map.getTargetZoom(), map.getZoom());
});

test("같은 배율의 먼 프리셋은 경로를 펼친 뒤 목적지로 확대한다", async () => {
  const sdk = setup({ distant: true });
  sdk.publishApi();
  const map = await sdk.start();
  map.zoom(-1);
  const view = { center: [37.6551, 127.0612], naverZoom: 15 };
  map.applyView(view, { animated: true });
  assert.equal(sdk.locationMoves.length, 0);
  assert.equal(sdk.boundsMoves.length, 1);
  assert.equal(sdk.boundsMoves[0].animate, true);
  sdk.idle();
  assert.equal(sdk.locationMoves[0].position.lat, view.center[0]);
  assert.equal(sdk.locationMoves[0].zoom, view.naverZoom);
  assert.equal(sdk.locationMoves[0].animate, true);
});

test("다른 프리셋이나 직접 조작 후에는 이전 목적지로 되돌아가지 않는다", async () => {
  for (const action of ["preset", "pointerdown", "wheel", "keydown", "zoom", "location"]) {
    const sdk = setup({ distant: true });
    sdk.publishApi();
    const map = await sdk.start();
    map.zoom(-1);
    map.applyView({ center: [37.6551, 127.0612], naverZoom: 15 }, { animated: true });
    if (action === "preset") map.applyView({ bounds: [[33, 124.5], [38.7, 132]] }, { animated: true });
    if (["pointerdown", "wheel", "keydown"].includes(action)) sdk.interact(action);
    if (action === "zoom") map.zoom(1);
    if (action === "location") map.showLocation({ latitude: 35, longitude: 128, accuracy: 10 });
    const previousMoves = sdk.locationMoves.length;
    sdk.idle();
    assert.equal(sdk.locationMoves.length, previousMoves, action);
  }
});

test("위치 버튼은 기존 위치 점·오차 원을 갱신하고 위치로 이동한다", async () => {
  const sdk = setup();
  sdk.publishApi();
  const map = await sdk.start();
  assert.equal(sdk.markers.length, 0);
  map.showLocation({ latitude: 37.5, longitude: 127, accuracy: 50 });
  map.showLocation({ latitude: 37.6, longitude: 127.1, accuracy: 25 });
  assert.equal(sdk.markers.length, 1);
  assert.equal(sdk.circles.length, 1);
  assert.equal(sdk.circles[0].options.radius, 25);
  assert.equal(sdk.circles[0].options.center.lat, 37.6);
  assert.equal(sdk.markers[0].options.position.lng, 127.1);
  assert.equal(sdk.locationMoves.length, 2);
  assert.equal(sdk.locationMoves[1].animate, true);
});

test("직접 요청한 확대와 현재 위치는 동작 줄이기에서도 짧게 전환한다", async () => {
  const sdk = setup({ reducedMotion: true });
  sdk.publishApi();
  const map = await sdk.start();
  map.zoom(1);
  map.showLocation({ latitude: 37.5, longitude: 127, accuracy: 10 });
  assert.equal(sdk.zoomCalls[0].effect, true);
  assert.equal(sdk.locationMoves[0].animate, true);
  assert.ok(sdk.locationMoves[0].transition.duration < 700);
});

test("스크립트 로드 후 준비 콜백이 오는 순서도 처리한다", async () => {
  const sdk = setup();
  const result = sdk.start();
  sdk.publishApi();
  sdk.loaded();
  await Promise.resolve();
  assert.equal(sdk.count(), 0);
  sdk.ready();
  sdk.ready();
  assert.equal(typeof (await result).applyView, "function");
  assert.equal(sdk.count(), 1);
});

test("인증 실패 뒤에 로드가 완료되어도 지도를 생성하지 않는다", async () => {
  const sdk = setup();
  const result = sdk.start();
  const rejected = assert.rejects(result, /인증에 실패/);
  sdk.authenticationFailure();
  sdk.publishApi();
  sdk.ready();
  sdk.loaded();
  await rejected;
  assert.equal(sdk.count(), 0);
});

test("네트워크 실패와 준비 신호 누락을 구분해서 알린다", async () => {
  const network = setup();
  const networkResult = network.start();
  const networkRejected = assert.rejects(networkResult, /다운로드에 실패/);
  network.networkFailure();
  await networkRejected;

  const stalled = setup();
  const stalledResult = stalled.start();
  const stalledRejected = assert.rejects(stalledResult, /응답이 없습니다/);
  stalled.publishApi();
  stalled.loaded();
  stalled.expire();
  await stalledRejected;
  assert.equal(stalled.count(), 0);
});
