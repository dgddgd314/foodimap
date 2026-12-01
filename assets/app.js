const VIEWS = {
  gwanak: { center: [37.4812, 126.9527], naverZoom: 15 },
  nowon: { center: [37.6551, 127.0612], naverZoom: 15 },
  seoul: { bounds: [[37.425, 126.764], [37.702, 127.185]] },
  korea: { bounds: [[33.0, 124.5], [38.7, 132.0]] },
};
const detail = document.querySelector("#place-detail");
const content = document.querySelector("#detail-content");
const status = document.querySelector("#map-message");
const markers = new Map();
let map;
let places = [];
let selectedId = null;
let activeView = "gwanak";
const issueBase = "https://github.com/dgddgd314/foodimap/issues/";

// 선택한 식당이나 좌표를 GitHub 사진 등록 폼의 기본값으로 전달합니다.
function noteForm(template, fields) {
  const url = new URL("new", issueBase);
  url.searchParams.set("template", template);
  for (const [key, value] of Object.entries(fields)) url.searchParams.set(key, value);
  return url.href;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// 웹 링크를 검증하고, 기준 주소가 있으면 로컬 이미지의 상대 경로도 해석합니다.
function reviewUrl(value, baseUrl) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value, baseUrl);
    return ["https:", "http:"].includes(url.protocol) ? url.href : null;
  } catch { return null; }
}

// 식당 필수 정보와 각 방문 리뷰를 검증하며 기존 단일 리뷰도 배열로 읽습니다.
function validatePlaces(data) {
  if (!Array.isArray(data)) throw new Error("음식점 데이터는 배열이어야 합니다.");
  const ids = new Set();
  return data.map((place, index) => {
    if (!place || typeof place.id !== "string" || !place.id.trim() || ids.has(place.id)
      || typeof place.name !== "string" || !place.name.trim()
      || !Number.isFinite(place.lat) || Math.abs(place.lat) > 90
      || !Number.isFinite(place.lng) || Math.abs(place.lng) > 180
      || !Number.isFinite(place.score) || place.score < 0 || place.score > 5) {
      throw new Error(`${index + 1}번째 음식점의 ID, 이름, 좌표 또는 점수를 확인해주세요.`);
    }
    const entries = place.reviews ?? [place];
    if (!Array.isArray(entries) || !entries.length) {
      throw new Error(`${index + 1}번째 음식점의 리뷰 목록을 확인해주세요.`);
    }
    const reviews = entries.map(review => {
      if (!review || !Number.isFinite(review.score) || review.score < 0 || review.score > 5
        || (review.reviewUrl != null && review.reviewUrl !== "" && !reviewUrl(review.reviewUrl))) {
        throw new Error(`${index + 1}번째 음식점의 리뷰 점수 또는 주소를 확인해주세요.`);
      }
      return { ...review, reviewUrl: reviewUrl(review.reviewUrl),
        reviewTitle: typeof review.reviewTitle === "string" ? review.reviewTitle.trim() : "",
        reviewDate: typeof review.reviewDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(review.reviewDate)
          && Number.isFinite(Date.parse(review.reviewDate)) ? review.reviewDate : "",
        reviewImage: reviewUrl(review.reviewImage, document.baseURI) };
    });
    ids.add(place.id);
    return { ...place, name: place.name.trim(), area: typeof place.area === "string" ? place.area : "",
      summary: typeof place.summary === "string" ? place.summary : "", reviews,
      photo: reviewUrl(place.photo, document.baseURI),
      address: typeof place.address === "string" ? place.address : "",
      addressDetail: typeof place.addressDetail === "string" ? place.addressDetail : "",
      naverUrl: reviewUrl(place.naverUrl) };
  });
}

// 0점 파랑·2점 초록·3.5점 노랑·5점 빨강 사이의 색상을 선형 보간합니다.
function scoreColor(score) {
  const stops = [[66, 133, 244], [39, 168, 124], [246, 190, 37], [237, 96, 107]];
  const value = Math.max(0, Math.min(5, score));
  const position = value < 2 ? value / 2 : 1 + (value - 2) / 1.5;
  const index = Math.min(2, Math.floor(position));
  const fraction = position - index;
  return `rgb(${stops[index].map((value, i) => Math.round(value + (stops[index + 1][i] - value) * fraction)).join(",")})`;
}

// 대표이미지와 글 제목·방문 평점·게시일을 표시하는 리뷰 링크를 만듭니다.
function makeReviewLink(review, placeName) {
  const title = review.reviewTitle || `${placeName} 리뷰`;
  const dateText = review.reviewDate.replaceAll("-", ".");
  const link = element("a", "review-link");
  link.href = review.reviewUrl;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.setAttribute("aria-label", `${title}, ${review.score.toFixed(1)}점${dateText ? `, ${dateText} 게시` : ""} (새 탭)`);
  if (review.reviewImage) {
    const image = element("img", "review-image");
    image.src = review.reviewImage;
    image.alt = "";
    image.width = 88;
    image.height = 72;
    image.decoding = "async";
    image.addEventListener("error", () => image.remove(), { once: true });
    link.append(image);
  }
  const text = element("span", "review-text");
  text.append(element("span", "review-title", title));
  text.append(element("span", "review-score", `${review.score.toFixed(1)}점`));
  if (review.reviewDate) {
    const date = element("time", "review-date", dateText);
    date.dateTime = review.reviewDate;
    text.append(date);
  }
  link.append(text);
  return link;
}

// 지도와 상세 평점에 같은 모양과 점수 색상의 마커를 만듭니다.
function scoreMarker(score, className = "") {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 40 40");
  svg.setAttribute("aria-hidden", "true");
  if (className) svg.setAttribute("class", className);
  // SVG에는 검증된 점수로 계산한 숫자 색상만 넣습니다.
  svg.innerHTML = `<circle cx="20" cy="20" r="15" fill="${scoreColor(score)}" stroke="#fff" stroke-width="2.5"/><path d="m20 10.5 2.8 5.7 6.3.9-4.6 4.4 1.1 6.3-5.6-3-5.6 3 1.1-6.3-4.6-4.4 6.3-.9Z" fill="#fff" stroke="#fff" stroke-width=".7" stroke-linejoin="round"/>`;
  return svg;
}

// 식당 사진과 한줄평을 먼저 보여주고 연결된 블로그 글은 최근 등록 순으로 표시합니다.
function selectPlace(place, fromKeyboard = false) {
  document.querySelector("#pick-location").hidden = true;
  document.querySelector("#new-place").setAttribute("aria-expanded", "false");
  selectedId = place.id;
  content.replaceChildren();
  const heading = element("h1", "place-name", place.name);
  heading.id = "place-name";
  heading.tabIndex = -1;
  const score = element("div", "place-score");
  score.append(scoreMarker(place.score, "score-marker"), document.createTextNode(place.score.toFixed(1)));
  score.setAttribute("aria-label", `총점 ${place.score.toFixed(1)}점, 5점 만점`);
  const titleRow = element("div", "place-title-row");
  const identity = element("div", "place-identity");
  if (place.area) identity.append(element("p", "place-area", place.area));
  identity.append(heading);
  titleRow.append(identity, score);
  content.append(titleRow);
  if (place.address) content.append(element("p", "place-address", [place.address, place.addressDetail].filter(Boolean).join(" ")));
  if (place.photo) {
    const note = element("figure", "place-note");
    const photo = element("img", "place-photo");
    photo.alt = `${place.name} 방문 사진`;
    photo.decoding = "async";
    photo.addEventListener("error", () => {
      photo.remove();
      if (!place.summary) note.remove();
    }, { once: true });
    photo.src = place.photo;
    note.append(photo);
    if (place.summary) note.append(element("figcaption", "place-summary", place.summary));
    content.append(note);
  } else if (place.summary) content.append(element("p", "place-summary", place.summary));
  const write = element("a", "write-note", place.noteIssue ? "한줄평 수정 ↗" : "한줄평 남기기 ↗");
  write.href = place.noteIssue ? `${issueBase}${place.noteIssue}`
    : noteForm("place-note.yml", { place: place.id, title: `[맛집지도] ${place.name}` });
  content.append(write);
  const actions = element("div", "place-actions");
  if (place.naverUrl) {
    const link = element("a", "naver-link", "네이버 지도 ↗");
    const logo = element("img", "naver-logo");
    logo.src = "./assets/naver-logo-white.svg";
    logo.alt = "";
    logo.width = 48;
    logo.height = 9;
    link.prepend(logo);
    link.href = place.naverUrl;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.setAttribute("aria-label", `${place.name} 네이버 지도에서 보기 (새 탭)`);
    actions.append(link);
  }
  const linkedReviews = place.reviews.filter(review => review.reviewUrl).toReversed();
  if (linkedReviews.length) {
    actions.append(element("hr", "review-divider"));
    for (const review of linkedReviews) actions.append(makeReviewLink(review, place.name));
  }
  if (actions.childElementCount) content.append(actions);
  if (!linkedReviews.length && !place.summary && !place.photo) content.append(element("p", "review-empty", "아직 연결된 리뷰가 없습니다."));
  detail.hidden = false;
  updateSelection();
  updateVisiblePlaces();
  if (fromKeyboard) heading.focus({ preventScroll: true });
}

function updateSelection() {
  markers.forEach(({ button, marker }, id) => {
    const selected = id === selectedId;
    button.setAttribute("aria-pressed", String(selected));
    marker.select(selected);
  });
}

function closeDetail(restoreFocus = false) {
  const previous = markers.get(selectedId)?.button;
  selectedId = null;
  detail.hidden = true;
  updateSelection();
  if (map) updateVisiblePlaces();
  if (restoreFocus && previous && !previous.hidden) previous.focus({ preventScroll: true });
}

// 클릭 영역을 유지한 지도 마커에 식당 이름과 선택 동작을 연결합니다.
function markerButton(place) {
  const button = element("button", "food-marker");
  button.type = "button";
  button.dataset.placeId = place.id;
  button.setAttribute("aria-label", `${place.name}, ${place.score.toFixed(1)}점`);
  button.setAttribute("aria-pressed", "false");
  button.append(scoreMarker(place.score));
  button.append(element("span", "marker-label", place.name));
  const tooltip = element("span", "marker-tooltip", `${place.name} | `);
  const tooltipScore = element("strong", "marker-tooltip-score", place.score.toFixed(1));
  tooltipScore.style.color = scoreColor(place.score);
  tooltip.append(tooltipScore);
  tooltip.setAttribute("aria-hidden", "true");
  button.append(tooltip);
  button.addEventListener("click", event => {
    event.stopPropagation();
    selectPlace(place, event.detail === 0);
  });
  button.addEventListener("pointerdown", event => event.stopPropagation());
  button.addEventListener("dblclick", event => event.stopPropagation());
  return button;
}

// 화면 안의 식당 마커와 이름 표시를 갱신하고 식당 수를 안내합니다.
function updateVisiblePlaces() {
  const visiblePlaces = [];
  places.forEach(place => {
    const visible = map.contains(place);
    markers.get(place.id).button.hidden = !visible;
    if (visible) visiblePlaces.push(place);
  });
  const bounds = document.querySelector("#map").getBoundingClientRect();
  const points = visiblePlaces.map(place => {
    const rect = markers.get(place.id).button.getBoundingClientRect();
    return { id: place.id, score: place.score, x: rect.left + rect.width / 2 - bounds.left,
      y: rect.top + rect.height / 2 - bounds.top };
  });
  const obstacles = [...document.querySelectorAll(".floating-control:not([hidden]), .map-meta")]
    .filter(node => getComputedStyle(node).visibility !== "hidden")
    .map(node => {
      const rect = node.getBoundingClientRect();
      return { left: rect.left - bounds.left - 8, right: rect.right - bounds.left + 8,
        top: rect.top - bounds.top - 8, bottom: rect.bottom - bounds.top + 8 };
    });
  const labels = FoodimapControls.sparseLabels(points, {
    zoom: map.getZoom(), width: bounds.width, height: bounds.height, obstacles,
  });
  markers.forEach(({ button }, id) => { button.dataset.labelVisible = String(labels.has(id)); });
  document.querySelector("#map-status").textContent = `현재 지도에 식당 ${visiblePlaces.length}개`;
}

function clearPreset() {
  activeView = null;
  document.querySelectorAll("[data-view]").forEach(button => button.setAttribute("aria-pressed", "false"));
}

// 선택한 지역으로 부드럽게 이동하고 프리셋 버튼 상태를 갱신합니다.
function applyView(key) {
  activeView = key;
  closeDetail();
  map.applyView(VIEWS[key], { animated: true });
  document.querySelectorAll("[data-view]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.view === key)));
  updateVisiblePlaces();
}

function showMessage(message, reload = true) {
  status.replaceChildren();
  status.hidden = !message;
  if (!message) return;
  status.append(document.createTextNode(message));
  if (!reload) return;
  const retry = element("button", "", "새로고침");
  retry.type = "button";
  retry.addEventListener("click", () => window.location.reload());
  status.append(retry);
}

async function locate() {
  const button = document.querySelector("#locate");
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  button.setAttribute("aria-label", "현재 위치 확인 중");
  showMessage("현재 위치를 확인하고 있습니다…", false);
  try {
    const position = await FoodimapControls.currentLocation(navigator.geolocation, window.isSecureContext);
    clearPreset();
    closeDetail();
    map.showLocation(position);
    showMessage(places.length ? "" : "등록된 식당이 없습니다.", false);
    document.querySelector("#location-status").textContent = "현재 위치로 이동했습니다. 파란 원은 위치의 오차 범위입니다.";
  } catch (error) {
    showMessage(error.message || "현재 위치를 가져오지 못했습니다.", false);
  } finally {
    button.disabled = false;
    button.removeAttribute("aria-busy");
    button.setAttribute("aria-label", "현재 위치로 이동");
    updateVisiblePlaces();
  }
}

// 지도 중심에 표시점을 두고 선택한 위치에서 새 식당 작성으로 이동합니다.
function setupNotePicker() {
  const toggle = document.querySelector("#new-place");
  const picker = document.querySelector("#pick-location");
  const link = document.querySelector("#write-new");
  // 사용자가 지도 중심을 옮기면 폼에 전달할 좌표도 갱신합니다.
  function updatePosition() {
    if (!picker.hidden) link.href = noteForm("new-place-note.yml", { position: map.getCenter().map(n => n.toFixed(6)).join(", ") });
  }
  // 위치 선택을 시작하거나 취소하고 키보드 포커스를 해당 조작으로 돌립니다.
  function setPicking(active) {
    picker.hidden = !active;
    toggle.setAttribute("aria-expanded", String(active));
    if (active) {
      closeDetail();
      updatePosition();
      link.focus();
    } else toggle.focus();
    updateVisiblePlaces();
  }
  toggle.disabled = false;
  toggle.addEventListener("click", () => setPicking(picker.hidden));
  document.querySelector("#cancel-pick").addEventListener("click", () => setPicking(false));
  link.addEventListener("click", updatePosition);
  map.onMove(updatePosition);
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !picker.hidden) setPicking(false);
  });
}

// 블로그 로고와 식당 데이터·지도·키보드·지역 선택·기록 동작을 연결합니다.
async function init() {
  const config = window.FOODIMAP_CONFIG || {};
  if (reviewUrl(config.blogUrl)) {
    document.querySelector("#brand-link").href = config.blogUrl;
  }
  try {
    const response = await fetch(new URL("./data/places.json", document.baseURI));
    if (!response.ok) throw new Error(`음식점 정보를 불러오지 못했습니다. (${response.status})`);
    places = validatePlaces(await response.json());
    map = await FoodimapNaverMap.create(document.querySelector("#map"), config,
      message => showMessage(message || (places.length ? "" : "등록된 식당이 없습니다.")));
    map.applyView(VIEWS.gwanak);
    // 원본 평점을 반올림하지 않고 순위를 매겨 높은 점수의 마커를 앞에 놓습니다.
    places.toSorted((a, b) => a.score - b.score || a.id.localeCompare(b.id)).forEach((place, index) => {
      const button = markerButton(place);
      const marker = map.addMarker(place, button, index + 1);
      markers.set(place.id, { button, marker });
      button.addEventListener("pointerenter", () => marker.select(true));
      button.addEventListener("pointerleave", () => marker.select(selectedId === place.id));
      button.addEventListener("focus", () => marker.select(true));
      button.addEventListener("blur", () => marker.select(selectedId === place.id));
    });
    map.onMove(updateVisiblePlaces);
    map.onDrag(() => { clearPreset(); closeDetail(); });
    map.onClick(() => closeDetail());
    setupNotePicker();
    const locateButton = document.querySelector("#locate");
    locateButton.disabled = false;
    locateButton.addEventListener("click", locate);
    document.querySelectorAll("[data-view]").forEach(button => {
      button.disabled = false;
      button.addEventListener("click", () => applyView(button.dataset.view));
    });
    ["zoom-in", "zoom-out"].forEach((id, index) => {
      const button = document.getElementById(id);
      button.disabled = false;
      button.addEventListener("click", () => { clearPreset(); map.zoom(index === 0 ? 1 : -1); });
    });
    document.addEventListener("keydown", event => { if (event.key === "Escape" && !detail.hidden) closeDetail(true); });
    new ResizeObserver(() => {
      map.resize();
      if (activeView) map.applyView(VIEWS[activeView]);
      updateVisiblePlaces();
    }).observe(document.querySelector("#map"));
    updateVisiblePlaces();
    if (!places.length) showMessage("등록된 식당이 없습니다.");
  } catch (error) {
    showMessage(error.message || "지도를 불러오지 못했습니다.");
  }
}

init();
