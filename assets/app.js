const VIEWS = {
  gwanak: { center: [37.4812, 126.9527], naverZoom: 15 },
  nowon: { center: [37.6551, 127.0612], naverZoom: 15 },
  seoul: { bounds: [[37.425, 126.764], [37.702, 127.185]] },
  korea: { bounds: [[33.0, 124.5], [38.7, 132.0]] },
};
const detail = document.querySelector("#place-detail");
const content = document.querySelector("#detail-content");
const status = document.querySelector("#map-message");
const compactDetail = window.matchMedia("(max-width: 600px), (pointer: coarse) and (max-height: 500px)");
const markers = new Map();
let map;
let places = [];
let selectedId = null;
let activeView = "gwanak";
let placeSearch;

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

// 저장된 날짜를 우선하고, 날짜가 빠진 첫 한줄평에는 최초 등록 시각의 한국 날짜를 사용합니다.
function getReviewDate(value, firstRegisteredAt) {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value))) return value;
  const timestamp = Date.parse(firstRegisteredAt);
  return Number.isFinite(timestamp) ? new Date(timestamp).toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" }) : "";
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
    const reviews = entries.map((review, reviewIndex) => {
      if (!review || !Number.isFinite(review.score) || review.score < 0 || review.score > 5
        || (review.reviewUrl != null && review.reviewUrl !== "" && !reviewUrl(review.reviewUrl))) {
        throw new Error(`${index + 1}번째 음식점의 리뷰 점수 또는 주소를 확인해주세요.`);
      }
      return { ...review, reviewUrl: reviewUrl(review.reviewUrl),
        reviewTitle: typeof review.reviewTitle === "string" ? review.reviewTitle.trim() : "",
        reviewDate: getReviewDate(review.reviewDate, !review.reviewUrl && reviewIndex === 0 ? place.geocoding?.resolvedAt : undefined),
        reviewImage: reviewUrl(review.reviewImage, document.baseURI) };
    });
    ids.add(place.id);
    return { ...place, name: place.name.trim(), area: typeof place.area === "string" ? place.area : "",
      summary: typeof place.summary === "string" ? place.summary : "", reviews,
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

// 사진 아래 날짜 줄의 오른쪽에 블로그로 이동하는 표시를 추가합니다.
function makeReviewCard(review, placeName, { showScore, showTitle = true }) {
  const title = review.reviewTitle || (review.reviewUrl ? `${placeName} 리뷰` : "");
  const dateText = review.reviewDate.replaceAll("-", ".");
  const card = review.reviewUrl ? element("a", "review-link") : element("article", "review-note");
  if (review.reviewUrl) {
    card.href = review.reviewUrl;
    card.target = "_blank";
    card.rel = "noopener noreferrer";
    card.setAttribute("aria-label", `${title}, ${review.score.toFixed(1)}점${dateText ? `, ${dateText} 게시` : ""}, 블로그 보기 (새 탭)`);
  }
  if (review.reviewImage) {
    const image = element("img", "review-image");
    image.alt = review.reviewUrl ? "" : `${placeName} 사진`;
    image.width = 216;
    image.height = 216;
    image.decoding = "async";
    image.addEventListener("error", () => image.remove(), { once: true });
    image.src = review.reviewImage;
    card.append(image);
  }
  const text = element("span", "review-text");
  if (showTitle && title) text.append(element("span", "review-title", title));
  if (showScore) {
    const score = element("span", "review-score", `${review.score.toFixed(1)}점`);
    (review.reviewImage ? card : text).append(score);
  }
  const footer = element("span", "review-footer");
  const date = element(review.reviewDate ? "time" : "span", "review-date", dateText || "날짜 미기록");
  if (review.reviewDate) date.dateTime = review.reviewDate;
  footer.append(date);
  if (review.reviewUrl) footer.append(element("span", "review-blog", "블로그 보기 ↗"));
  text.append(footer);
  card.append(text);
  return card;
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

// 같은 네이버 장소를 모바일에서는 주소 옆 링크로, 데스크톱에서는 로고 버튼으로 엽니다.
function makeNaverLink(place, compact) {
  const link = compact ? element("a", "naver-inline", "지도 ↗") : element("a", "naver-link", "네이버 지도 ↗");
  link.href = place.naverUrl;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.setAttribute("aria-label", `${place.name} 네이버 지도에서 보기 (새 탭)`);
  if (!compact) {
    const logo = element("img", "naver-logo");
    logo.src = "./assets/naver-logo-white.svg";
    logo.alt = "";
    logo.width = 48;
    logo.height = 9;
    link.prepend(logo);
  }
  return link;
}

// 모바일에서 이전 리뷰를 필요할 때 펼쳐 최신순으로 읽을 수 있게 합니다.
function makeReviewHistory(reviews, placeName) {
  const history = element("details", "review-history");
  const label = `이전 리뷰 ${reviews.length}개`;
  const toggle = element("summary", "", `${label} 보기`);
  const list = element("div", "review-list");
  for (const review of reviews) list.append(makeReviewCard(review, placeName, { showScore: true }));
  history.append(toggle, list);
  history.addEventListener("toggle", () => {
    toggle.textContent = history.open ? `${label} 접기` : `${label} 보기`;
    updateVisiblePlaces();
  });
  return history;
}

// 상세에 실제로 표시할 기록만 골라 카드와 미리 읽을 사진이 같은 리뷰를 참조하게 합니다.
function hasReviewContent(review) {
  return Boolean(review.reviewUrl || review.reviewTitle || review.reviewImage || review.reviewDate);
}

// 지도에서 연 카드와 스와이프로 들어오는 카드에 같은 식당 상세를 그립니다.
function renderPlaceContent(place, target) {
  const compact = compactDetail.matches;
  target.replaceChildren();
  const heading = element("h1", "place-name", place.name);
  heading.tabIndex = -1;
  const score = element("div", "place-score");
  score.append(scoreMarker(place.score, "score-marker"), document.createTextNode(place.score.toFixed(1)));
  score.setAttribute("aria-label", `총점 ${place.score.toFixed(1)}점, 5점 만점`);
  const titleRow = element("div", "place-title-row");
  const identity = element("div", "place-identity");
  if (place.area) identity.append(element("p", "place-area", place.area));
  identity.append(heading);
  titleRow.append(identity, score);
  target.append(titleRow);
  const actions = element("div", "place-actions");
  const address = element("p", "place-address", [place.address, place.addressDetail].filter(Boolean).join(" "));
  if (place.naverUrl) {
    const link = makeNaverLink(place, compact);
    if (compact) address.append(link);
    else actions.append(link);
  }
  if (address.textContent || address.childElementCount) target.append(address);
  const visibleReviews = place.reviews.filter(hasReviewContent).toReversed();
  const initialReviews = compact ? visibleReviews.slice(0, 1) : visibleReviews;
  const featuredNote = initialReviews.find(review => !review.reviewUrl && review.reviewTitle);
  const showScore = place.reviews.length > 1;
  if (place.summary && place.summary.trim() !== featuredNote?.reviewTitle) {
    target.append(element("p", "place-summary", place.summary));
  }
  if (featuredNote) {
    if (featuredNote.reviewImage) target.append(element("p", "place-summary", featuredNote.reviewTitle));
    else target.append(makeReviewCard(featuredNote, place.name, { showScore }));
  }
  const gallery = element("div", "review-list");
  for (const review of initialReviews) {
    if (review === featuredNote && !review.reviewImage) continue;
    gallery.append(makeReviewCard(review, place.name, { showScore, showTitle: review !== featuredNote }));
  }
  if (gallery.childElementCount) actions.append(gallery);
  if (compact && visibleReviews.length > 1) actions.append(makeReviewHistory(visibleReviews.slice(1), place.name));
  if (actions.childElementCount) target.append(actions);
  if (!visibleReviews.length && !place.summary) target.append(element("p", "review-empty", "아직 등록된 리뷰가 없습니다."));
  return heading;
}

// 선택한 식당과 해당 마커를 활성화하고 검색 경로에서만 결과 탐색을 표시합니다.
function selectPlace(place, fromKeyboard = false) {
  selectedId = place.id;
  const heading = renderPlaceContent(place, content);
  heading.id = "place-name";
  placeSearch?.decorate(content);
  detail.hidden = false;
  content.scrollTop = 0;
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

// 식당 카드만 닫아 데스크톱 검색을 계속 사용할 수 있게 합니다.
function hidePlaceDetail(restoreFocus = false) {
  const previous = markers.get(selectedId)?.button;
  selectedId = null;
  detail.hidden = true;
  updateSelection();
  if (map) updateVisiblePlaces();
  if (restoreFocus && previous && !previous.hidden) previous.focus({ preventScroll: true });
}

// 지도 자체를 탐색할 때는 검색 필터와 상세 카드를 함께 정리합니다.
function closeDetail(restoreFocus = false) {
  placeSearch?.dismiss();
  hidePlaceDetail(restoreFocus);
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
    if (placeSearch?.selectVisibleResult(place, event.detail === 0)) return;
    placeSearch?.dismiss();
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
    const visible = map.contains(place) && (!placeSearch || placeSearch.includes(place));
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
  map.applyView(VIEWS[key]);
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

// 지도와 컨트롤을 초기화하고 화면 폭이 바뀌면 열린 식당의 배치도 갱신합니다.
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
    map.applyView(VIEWS.gwanak, { animated: false });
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
    map.onDrag(() => {
      clearPreset();
      placeSearch?.returnToMap();
    });
    map.onClick(() => {
      if (placeSearch && !placeSearch.returnToMap() && !detail.hidden) placeSearch.openList();
    });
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
    placeSearch = createPlaceSearch();
    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && !placeSearch.escape() && !detail.hidden) closeDetail(true);
    });
    compactDetail.addEventListener("change", () => {
      placeSearch.cancelSwipe();
      const selected = places.find(place => place.id === selectedId);
      if (selected) selectPlace(selected, detail.contains(document.activeElement));
    });
    new ResizeObserver(() => {
      map.resize();
      if (activeView) map.applyView(VIEWS[activeView], { animated: false });
      placeSearch.resize();
      updateVisiblePlaces();
    }).observe(document.querySelector("#map"));
    updateVisiblePlaces();
    if (!places.length) showMessage("등록된 식당이 없습니다.");
  } catch (error) {
    showMessage(error.message || "지도를 불러오지 못했습니다.");
  }
}

init();
