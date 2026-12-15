// 공백으로 나눈 검색어가 모두 포함된 식당을 원래 등록 순서대로 반환합니다.
function findSearchResults(places, query) {
  const words = query.normalize("NFC").trim().toLocaleLowerCase().split(/\s+/);
  if (!words[0]) return [];
  return places.filter(place => {
    const text = [place.name, place.area, place.address, place.summary].join(" ").normalize("NFC").toLocaleLowerCase();
    return words.every(word => text.includes(word));
  });
}

// 스와이프와 사진 미리 읽기에서 같은 양방향 순환 순서를 사용합니다.
function adjacentResultIndex(index, direction, count) {
  return (index + direction + count) % count;
}

// 현재 또는 들어오는 카드에 긴 점 목록을 배치한 뒤 선택된 점을 보이는 영역에 둡니다.
function centerSearchDot(card, index) {
  const dots = card.querySelector(".search-dots");
  if (!dots) return;
  const activeDot = dots.children[index];
  dots.scrollLeft = activeDot.offsetLeft - dots.children[0].offsetLeft + (activeDot.offsetWidth - dots.clientWidth) / 2;
}

// 텍스트 검색, 결과 목록, 그 목록에서 연 상세 카드의 순환 탐색을 연결합니다.
function createPlaceSearch() {
  const toggle = document.querySelector("#search-toggle");
  const panel = document.querySelector("#search-panel");
  const input = document.querySelector("#place-query");
  const searchField = input.parentElement;
  const inputClear = searchField.querySelector(".search-input-clear");
  const list = document.querySelector("#search-results");
  const count = document.querySelector("#search-count");
  const filter = document.querySelector("#search-filter");
  const filterEdit = filter.querySelector(".search-filter-edit");
  const filterWord = filter.querySelector(".search-filter-word");
  const filterClear = filter.querySelector(".search-filter-clear");
  const browseToggle = document.querySelector("#browse-toggle");
  const browseLabel = document.querySelector("#browse-label");
  const browseCount = document.querySelector("#browse-count");
  const browsePanel = document.querySelector("#browse-panel");
  const browseSearch = browsePanel.querySelector(".browse-search");
  const browseSearchCount = document.querySelector("#browse-search-count");
  const browseList = document.querySelector("#browse-results");
  const pagination = browsePanel.querySelector("nav");
  const pageDots = document.querySelector("#browse-pages");
  const previousPage = document.querySelector("#browse-prev");
  const nextPage = document.querySelector("#browse-next");
  const nav = document.querySelector(".map-navigation");
  const splitView = window.matchMedia("(min-width: 1024px)");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const browseSlide = createBrowsePageSlide(browseList, reducedMotion);
  const mobileBrowse = window.matchMedia("(max-width: 600px), (pointer: coarse) and (max-width: 1023px)");
  let pageSize = mobileBrowse.matches ? 4 : 6;
  let active = false;
  let results = [];
  let matchingIds = null;
  let renderedBrowsePlaces = null;
  let browsePage = 0;
  let index = -1;
  let pointer = null;
  let slide = null;
  let frame = 0;
  let suppressClick = false;
  let browseDetailId = null;
  const browseHistory = createBrowseHistory(restoreBrowse);

  // 패널이 차지하는 영역을 제외한 지도 안에 마커가 들어오도록 여백을 계산합니다.
  function mapMargins(card) {
    const margin = { top: nav.getBoundingClientRect().bottom + 16, bottom: 30, left: 20, right: 20 };
    const obstacles = card !== panel && !panel.hidden ? [panel, card] : [card];
    for (const obstacle of obstacles) {
      const rect = obstacle.getBoundingClientRect();
      if (rect.left < innerWidth / 2 && rect.right > innerWidth / 2) {
        if (obstacle === panel) margin.top = Math.max(margin.top, rect.bottom + 14);
        else margin.bottom = Math.max(margin.bottom, innerHeight - rect.top + 14);
      } else if (rect.right <= innerWidth / 2) margin.left = Math.max(margin.left, rect.right + 14);
      else margin.right = Math.max(margin.right, innerWidth - rect.left + 14);
    }
    return margin;
  }

  // 지정한 식당이 카드 옆이나 위의 빈 지도 중앙에 보일 때의 지도 중심을 구합니다.
  function centerBeside(place, card, zoom) {
    const m = mapMargins(card);
    return map.centerForPlace(place, (m.left + innerWidth - m.right) / 2, (m.top + innerHeight - m.bottom) / 2, zoom);
  }

  // 같은 식당을 다시 선택하거나 다른 식당으로 넘어갈 때도 목적 배율로 한 번만 이동합니다.
  function focusBeside(place, card, zoom = map.getTargetZoom(), options) {
    map.applyView({ center: centerBeside(place, card, zoom), naverZoom: zoom }, options);
  }

  // 검색 결과 범위에 맞춰 지도를 배치하고 빈 검색은 현재 지도를 유지합니다.
  function fitResults(options) {
    if (!results.length) { map.stopMoving(); return; }
    clearPreset();
    const lat = results.map(p => p.lat);
    const lng = results.map(p => p.lng);
    const bounds = [[Math.min(...lat), Math.min(...lng)], [Math.max(...lat), Math.max(...lng)]];
    const card = detail.hidden ? panel : detail;
    if (bounds[0][0] === bounds[1][0] && bounds[0][1] === bounds[1][1]) {
      focusBeside(results[0], card, 15, options);
    } else {
      map.applyView({ bounds, margin: mapMargins(card) }, options);
    }
  }

  // 검색과 전체 목록에서 같은 이름, 지역, 평점을 표시합니다.
  function resultRow(place) {
    const row = element("button", "search-result");
    row.type = "button";
    const label = element("span", "result-label");
    label.append(element("span", "search-result-name", place.name), element("span", "place-area", place.area));
    const score = element("span", "place-score");
    score.append(scoreMarker(place.score, "score-marker"), document.createTextNode(place.score.toFixed(1)));
    row.append(label, score);
    return row;
  }

  // 목록과 전환 버튼의 상태를 동시에 변경합니다.
  function setBrowseOpen(open) {
    if (!open) browseSlide.cancel();
    browsePanel.hidden = !open;
    browseToggle.setAttribute("aria-expanded", String(open));
    syncSearchControls();
  }

  // 상세로 들어가기 직전의 검색 조건과 읽던 행 위치를 저장합니다.
  function browseSnapshot(focusId = null) {
    return { query: matchingIds ? input.value.trim() : "", page: browsePage, pageSize, top: browseList.scrollTop, focusId };
  }

  // 같은 페이지에서 스크롤하거나 다른 페이지로 넘겨도 뒤로가기 단계는 추가하지 않습니다.
  function rememberBrowse() {
    const item = history.state?.foodimapBrowse;
    if (!browsePanel.hidden && item && !item.placeId) {
      history.replaceState({ ...history.state, foodimapBrowse: browseSnapshot(item.page === browsePage ? item.focusId : null) }, "");
    }
  }

  // 목록을 벗어나 다른 지도 기능을 사용하면 이 목록에서 시작한 방문 기록을 정리합니다.
  function leaveBrowse() {
    browseDetailId = null;
    browseHistory.leave();
  }

  // 뒤로·앞으로 가기나 새로고침 시 저장된 목록 또는 해당 식당 상세를 복원합니다.
  function restoreBrowse(item) {
    browseSlide.cancel();
    if (!item) {
      if (browsePanel.hidden && !browseDetailId) return;
      browseDetailId = null;
      setBrowseOpen(false);
      hidePlaceDetail();
      updateVisiblePlaces();
      browseToggle.focus({ preventScroll: true });
      return;
    }
    if (item.query !== (matchingIds ? input.value.trim() : "")) {
      input.value = item.query;
      setSearchFilter(item.query);
    }
    openBrowse();
    const focusedIndex = renderedBrowsePlaces.findIndex(place => place.id === (item.placeId ?? item.focusId));
    const start = focusedIndex < 0 ? item.page * (item.pageSize ?? 6) : focusedIndex;
    const page = Math.min(Math.floor(start / pageSize), Math.max(0, Math.ceil(renderedBrowsePlaces.length / pageSize) - 1));
    if (page !== browsePage) showBrowsePage(page);
    browseList.scrollTop = item.top;
    const place = item.placeId && renderedBrowsePlaces.find(place => place.id === item.placeId);
    if (place) showBrowseDetail(place);
    else {
      const row = Array.from(browseList.children).find(row => row.dataset.placeId === item.focusId);
      (row ?? browseToggle).focus({ preventScroll: true });
    }
  }

  // 목록에서 선택한 식당에 기존 상세 카드와 지도 이동을 적용합니다.
  function showBrowseDetail(place) {
    browseDetailId = place.id;
    setBrowseOpen(false);
    selectPlace(place, true);
    clearPreset();
    focusBeside(place, detail);
  }

  // 검색창은 열린 목록으로 옮기고, 지도만 볼 때는 적용된 검색어를 표시합니다.
  function syncSearchControls() {
    const total = matchingIds?.size ?? places.length;
    const browsing = !browsePanel.hidden;
    const fieldParent = browsing ? browseSearch : panel;
    if (searchField.parentElement !== fieldParent) {
      fieldParent.prepend(searchField);
      input.setAttribute("aria-controls", browsing ? "browse-results" : "search-results");
    }
    inputClear.hidden = !input.value;
    const showFilter = matchingIds !== null && panel.hidden && !browsing;
    filter.hidden = !showFilter;
    toggle.hidden = showFilter;
    browseLabel.textContent = browsing ? "지도만 보기" : matchingIds ? "검색 결과" : "목록 보기";
    browseCount.textContent = `${total}개`;
    browseSearchCount.textContent = `${matchingIds ? "검색 결과" : "전체"} ${total}곳`;
    if (!showFilter) return;

    const query = input.value.trim();
    filterWord.textContent = query;
    filterEdit.setAttribute("aria-label", `검색어 수정: ${query}`);
    filterClear.setAttribute("aria-label", `검색어 지우기: ${query}`);
  }

  // 검색 입력창을 접어도 적용된 검색어는 지도에 표시합니다.
  function collapseSearch() {
    cancelSwipe();
    index = -1;
    active = false;
    panel.hidden = true;
    toggle.setAttribute("aria-expanded", "false");
    syncSearchControls();
  }

  // 현재 페이지의 행만 표시하고 지도 중심과 핀은 그대로 둡니다.
  function showBrowsePage(page) {
    browsePage = page;
    const start = page * pageSize;
    browseList.replaceChildren();
    for (const place of renderedBrowsePlaces.slice(start, start + pageSize)) {
      const row = resultRow(place);
      row.dataset.placeId = place.id;
      const photo = place.reviews.findLast(review => review.reviewImage)?.reviewImage;
      if (photo) {
        const image = element("img", "browse-photo");
        image.alt = "";
        image.loading = "lazy";
        image.draggable = false;
        image.addEventListener("error", () => image.remove(), { once: true });
        image.src = photo;
        row.querySelector(".place-score").before(image);
      }
      row.addEventListener("click", () => {
        if (mobileBrowse.matches || history.state?.foodimapBrowse) browseHistory.enter(browseSnapshot(place.id), place.id);
        showBrowseDetail(place);
      });
      browseList.append(row);
    }
    if (!renderedBrowsePlaces.length) browseList.append(element("p", "search-count", matchingIds ? "검색 결과가 없어요." : "등록된 식당이 없어요."));
    browseList.scrollTop = 0;
    previousPage.disabled = page === 0;
    nextPage.disabled = start + pageSize >= renderedBrowsePlaces.length;
    if (!pagination.hidden) {
      for (const [i, dot] of Array.from(pageDots.children).entries()) dot.setAttribute("aria-current", i === page ? "page" : "false");
      centerSearchDot(browsePanel, page);
    }
    updateVisiblePlaces();
  }

  // 화면 크기와 결과 수에 맞춰 페이지 버튼을 다시 만들고 해당 목록을 표시합니다.
  function rebuildBrowsePages(currentPage) {
    const pages = Math.ceil(renderedBrowsePlaces.length / pageSize);
    pagination.hidden = pages < 2;
    pageDots.replaceChildren();
    if (!pagination.hidden) {
      for (let page = 0; page < pages; page++) {
        const dot = element("button", "search-dot");
        dot.type = "button";
        dot.setAttribute("aria-label", `${pages}페이지 중 ${page + 1}페이지`);
        dot.addEventListener("click", () => changeBrowsePage(page));
        pageDots.append(dot);
      }
    }
    showBrowsePage(currentPage);
  }

  // 같은 목록은 보던 페이지와 스크롤을 유지하고, 새 결과는 첫 페이지부터 표시합니다.
  function renderBrowseResults() {
    const items = matchingIds ? results : places;
    if (renderedBrowsePlaces !== items) {
      browseSlide.cancel();
      renderedBrowsePlaces = items;
      rebuildBrowsePages(0);
    } else {
      updateVisiblePlaces();
    }
  }

  function openBrowse() {
    browseDetailId = null;
    collapseSearch();
    hidePlaceDetail();
    setBrowseOpen(true);
    renderBrowseResults();
  }

  // 경계에서는 현재 페이지를 유지하고 이동한 경우에만 스크롤을 맨 위로 돌립니다.
  function changeBrowsePage(page) {
    if (page === browsePage || page < 0 || page * pageSize >= renderedBrowsePlaces.length) return;
    browseSlide.turn(Math.sign(page - browsePage), () => showBrowsePage(page));
    rememberBrowse();
  }

  // 검색 입력과 방문 기록 복원에서 동일한 결과 집합과 핀 필터를 사용합니다.
  function setSearchFilter(query) {
    results = findSearchResults(places, query);
    matchingIds = query ? new Set(results.map(place => place.id)) : null;
    syncSearchControls();
  }

  // 검색어의 단어들이 식당 이름·지역·주소·한줄평에 포함되는 결과를 보여줍니다.
  function refresh() {
    if (index >= 0) {
      cancelSwipe();
      index = -1;
      hidePlaceDetail();
    }
    const query = input.value.trim();
    setSearchFilter(query);
    if (!browsePanel.hidden) {
      renderBrowseResults();
      rememberBrowse();
      return;
    }
    count.textContent = query ? (results.length ? `검색 결과 ${results.length}곳` : "검색 결과가 없어요.") : "";
    list.replaceChildren();
    results.forEach((place, position) => {
      const row = resultRow(place);
      row.addEventListener("click", () => openResult(position));
      list.append(row);
    });
    fitResults();
    updateVisiblePlaces();
  }

  // 검색 목록을 열고 상세에서 돌아올 때는 같은 검색어와 선택 위치를 복원합니다.
  function openList() {
    leaveBrowse();
    const previous = index;
    setBrowseOpen(false);
    cancelSwipe();
    index = -1;
    hidePlaceDetail();
    active = true;
    panel.hidden = false;
    toggle.setAttribute("aria-expanded", "true");
    refresh();
    (list.children[previous] ?? input).focus();
  }

  // 검색 결과에서 연 상세에만 검색 복귀 버튼과 위치 표시를 붙입니다.
  function decorate(target, position = index) {
    if (!active || position < 0 || splitView.matches) return;
    const bar = element("div", "search-context");
    const back = element("button", "search-back", "‹ 검색 결과");
    back.type = "button";
    back.addEventListener("click", openList);
    bar.append(back);
    if (results.length > 1) {
      const dots = element("div", "search-dots");
      dots.setAttribute("role", "group");
      dots.setAttribute("aria-label", "검색 결과 위치");
      results.forEach((place, i) => {
        const dot = element("button", "search-dot");
        dot.type = "button";
        dot.setAttribute("aria-label", `${results.length}곳 중 ${i + 1}번째, ${place.name}`);
        dot.setAttribute("aria-current", String(i === position));
        dot.addEventListener("click", () => { if (i !== index) openResult(i); });
        dots.append(dot);
      });
      bar.append(dots);
    }
    target.prepend(bar);
  }

  // 검색을 펼쳐 둘 수 있는 화면에서는 선택 행과 왼쪽 상세 카드를 함께 표시합니다.
  function syncResultLayout() {
    panel.hidden = !splitView.matches;
    toggle.setAttribute("aria-expanded", String(!panel.hidden));
    syncSearchControls();
    for (const [i, row] of Array.from(list.children).entries()) {
      if (i === index) row.setAttribute("aria-current", "true");
      else row.removeAttribute("aria-current");
    }
    if (!panel.hidden) list.children[index].scrollIntoView({ block: "nearest" });
  }

  // 선택한 식당에 맞춰 목록이나 점 표시를 갱신하고 가려지지 않는 지도 영역을 사용합니다.
  function openResult(position, fromSwipe = false) {
    cancelSwipe();
    index = position;
    syncResultLayout();
    selectPlace(results[index], true);
    centerSearchDot(detail, index);
    if (splitView.matches && !fromSwipe) fitResults();
    else if (!fromSwipe) focusBeside(results[index], detail);
    // 다음 제스처가 시작되기 전에 양옆 카드의 대표 사진을 브라우저 캐시에 준비합니다.
    const neighbors = new Set([1, -1].map(step => adjacentResultIndex(index, step, results.length)));
    neighbors.delete(index);
    for (const neighbor of neighbors) {
      const latest = results[neighbor].reviews.findLast(hasReviewContent);
      if (latest?.reviewImage) new Image().src = latest.reviewImage;
    }
  }

  // 전체 카드 하나를 진행 방향에 이어 붙이고 양 끝에서는 반대쪽 끝 결과를 사용합니다.
  function prepareSlide(direction) {
    map.stopMoving();
    const next = adjacentResultIndex(index, direction, results.length);
    const incoming = element("section", "place-detail floating-control is-swiping");
    incoming.inert = true;
    incoming.setAttribute("aria-hidden", "true");
    const body = element("div", "card-scroll");
    renderPlaceContent(results[next], body);
    decorate(body, next);
    incoming.append(body);
    detail.after(incoming);
    centerSearchDot(incoming, next);
    const width = detail.offsetWidth;
    const distance = width < innerWidth * 0.7 ? width + 12 : innerWidth;
    detail.classList.add("is-swiping");
    return { incoming, direction, next, distance, progress: 0, start: map.getCenter(),
      end: centerBeside(results[next], incoming), zoom: map.getZoom() };
  }

  // 두 카드와 지도를 함께 이동시키고 좁은 카드 영역을 지나는 단면도 둥글게 그립니다.
  function paint(progress) {
    slide.progress = progress;
    const shift = slide.direction * slide.distance;
    for (const [node, x] of [[detail, -shift * progress], [slide.incoming, shift * (1 - progress)]]) {
      node.style.transform = `translate3d(${x}px,0,0)`;
      if (slide.distance < innerWidth * 0.8) {
        node.style.clipPath = `inset(0 ${Math.max(0, x)}px 0 ${Math.max(0, -x)}px round var(--card-radius))`;
      }
    }
    const center = slide.start.map((value, i) => value + (slide.end[i] - value) * progress);
    map.applyView({ center, naverZoom: slide.zoom }, { animated: false });
  }

  // 진행 중인 제스처와 예약된 프레임을 정리합니다.
  function cancelSwipe() {
    cancelAnimationFrame(frame);
    frame = 0;
    if (pointer && detail.hasPointerCapture(pointer.id)) detail.releasePointerCapture(pointer.id);
    pointer = null;
    if (!slide) return;
    slide.incoming.remove();
    detail.style.removeProperty("transform");
    detail.style.removeProperty("clip-path");
    detail.classList.remove("is-swiping");
    slide = null;
  }

  // 손을 놓은 위치에서 다음 식당이나 원래 식당으로 남은 거리를 마무리합니다.
  function settle(commit) {
    const target = Number(commit);
    const from = slide.progress;
    const start = performance.now();
    const duration = reducedMotion.matches ? 120 : 200;
    // 마지막 프레임에서만 실제 선택을 바꿔 짧은 스와이프는 출발점으로 복귀합니다.
    function tick(now) {
      const t = Math.min(1, (now - start) / duration);
      paint(from + (target - from) * (1 - (1 - t) ** 3));
      if (t < 1) frame = requestAnimationFrame(tick);
      else if (commit) openResult(slide.next, true);
      else cancelSwipe();
    }
    tick(start);
  }

  detail.addEventListener("pointerdown", event => {
    suppressClick = false;
    if (index < 0 || results.length < 2 || frame || !event.isPrimary || event.button !== 0) return;
    const dots = event.target.closest(".search-dots");
    if (dots && dots.scrollWidth > dots.clientWidth) return;
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
  });
  detail.addEventListener("pointermove", event => {
    if (!pointer || event.pointerId !== pointer.id) return;
    const dx = event.clientX - pointer.x;
    const dy = event.clientY - pointer.y;
    if (!slide) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
      if (Math.abs(dx) <= Math.abs(dy)) { pointer = null; return; }
      detail.setPointerCapture(pointer.id);
      suppressClick = true;
    }
    const direction = dx < 0 ? 1 : -1;
    if (slide && slide.direction !== direction) {
      paint(0);
      slide.incoming.remove();
      slide = null;
    }
    slide ??= prepareSlide(direction);
    paint(Math.min(1, Math.abs(dx) / slide.distance));
  });
  // 터치 취소와 정상 종료를 구분해 의도한 카드만 넘깁니다.
  function finishPointer(event) {
    if (event.pointerId !== pointer?.id) return;
    pointer = null;
    if (slide) settle(event.type === "pointerup" && slide.progress >= 0.18);
  }
  window.addEventListener("pointerup", finishPointer);
  detail.addEventListener("pointercancel", finishPointer);
  detail.addEventListener("lostpointercapture", event => {
    // 자식에서 카드로 캡처를 넘길 때도 자식의 해제 이벤트가 버블링됩니다.
    if (event.target === detail) finishPointer(event);
  });
  detail.addEventListener("dragstart", event => { if (index >= 0) event.preventDefault(); });
  detail.addEventListener("click", event => {
    if (suppressClick && event.detail) { event.preventDefault(); event.stopPropagation(); }
  }, true);
  detail.addEventListener("keydown", event => {
    if (index < 0 || results.length < 2 || slide || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    slide = prepareSlide(event.key === "ArrowRight" ? 1 : -1);
    settle(true);
  });

  // 지도 직접 선택이나 지역 이동 시 검색 상태와 핀 필터를 함께 해제합니다.
  function dismiss() {
    leaveBrowse();
    input.value = "";
    matchingIds = null;
    collapseSearch();
    setBrowseOpen(false);
  }

  // 검색어를 지운 뒤 현재 화면에서 탐색을 계속할 수 있도록 초점을 옮깁니다.
  function clearSearchFilter() {
    input.value = "";
    if (browsePanel.hidden && panel.hidden) leaveBrowse();
    refresh();
    if (!browsePanel.hidden) {
      (browseList.querySelector(".search-result") ?? browseToggle).focus({ preventScroll: true });
    } else {
      (panel.hidden ? toggle : input).focus({ preventScroll: true });
    }
  }

  previousPage.addEventListener("click", () => changeBrowsePage(browsePage - 1));
  nextPage.addEventListener("click", () => changeBrowsePage(browsePage + 1));
  mobileBrowse.addEventListener("change", () => {
    const firstRow = browsePage * pageSize;
    pageSize = mobileBrowse.matches ? 4 : 6;
    if (!renderedBrowsePlaces) return;
    browseSlide.cancel();
    rebuildBrowsePages(Math.floor(firstRow / pageSize));
    rememberBrowse();
  });
  enableBrowseGestures(browseList, step => changeBrowsePage(browsePage + step));
  browseList.addEventListener("scrollend", rememberBrowse);
  syncSearchControls();
  browseToggle.disabled = false;
  browseToggle.addEventListener("click", () => {
    if (browseDetailId && history.state?.foodimapBrowse?.placeId) { history.back(); return; }
    if (browsePanel.hidden) {
      openBrowse();
      if (mobileBrowse.matches) browseHistory.enter(browseSnapshot());
    } else { leaveBrowse(); setBrowseOpen(false); updateVisiblePlaces(); }
  });
  document.addEventListener("click", event => {
    if (browsePanel.hidden || browsePanel.contains(event.target) || browseToggle.contains(event.target)) return;
    leaveBrowse();
    setBrowseOpen(false);
    updateVisiblePlaces();
  }, true);
  toggle.disabled = false;
  toggle.addEventListener("click", () => {
    if (panel.hidden) openList();
    else {
      collapseSearch();
      hidePlaceDetail();
      updateVisiblePlaces();
      if (toggle.hidden) filterEdit.focus();
    }
  });
  filterEdit.addEventListener("click", () => { openList(); input.focus(); });
  filterClear.addEventListener("click", clearSearchFilter);
  inputClear.addEventListener("click", clearSearchFilter);
  input.addEventListener("input", refresh);
  input.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.isComposing) {
      (browsePanel.hidden ? list : browseList).querySelector(".search-result")?.focus();
    }
  });
  // 앱이 검색 컨트롤러를 연결한 뒤 저장된 목록이나 상세를 복원합니다.
  if (history.state?.foodimapBrowse) queueMicrotask(() => restoreBrowse(history.state.foodimapBrowse));
  return {
    decorate, dismiss, cancelSwipe, openList,
    // 검색창을 벗어나 지도만 볼 때 적용된 검색어와 카메라 위치를 보존합니다.
    returnToMap() {
      leaveBrowse();
      if (active && splitView.matches) return false;
      if (active) collapseSearch();
      setBrowseOpen(false);
      hidePlaceDetail();
      updateVisiblePlaces();
      return true;
    },
    includes: place => !matchingIds || matchingIds.has(place.id),
    selectVisibleResult(place, fromKeyboard) {
      if (!active) {
        leaveBrowse();
        setBrowseOpen(false);
        selectPlace(place, fromKeyboard);
        return true;
      }
      if (!active || !splitView.matches) return false;
      const position = results.indexOf(place);
      if (position < 0) return false;
      openResult(position);
      return true;
    },
    // Escape로 검색 상세, 목록, 지도 순서대로 복귀합니다.
    escape() {
      if (browseDetailId && history.state?.foodimapBrowse?.placeId) { history.back(); return true; }
      if (!browsePanel.hidden) {
        leaveBrowse();
        setBrowseOpen(false);
        updateVisiblePlaces();
        browseToggle.focus();
        return true;
      }
      if (!active && matchingIds && !detail.hidden) {
        hidePlaceDetail(true);
        return true;
      }
      if (!active) return false;
      if (index >= 0) openList();
      else {
        collapseSearch();
        hidePlaceDetail();
        updateVisiblePlaces();
        (toggle.hidden ? filterEdit : toggle).focus();
      }
      return true;
    },
    // 화면 크기가 바뀐 뒤 새 카드 위치에 맞춰 지도 중심을 잡습니다.
    resize() {
      cancelSwipe();
      if (index >= 0) {
        if (panel.hidden === splitView.matches) {
          syncResultLayout();
          selectPlace(results[index], detail.contains(document.activeElement));
        }
        centerSearchDot(detail, index);
        focusBeside(results[index], detail, map.getZoom(), { animated: false });
      }
      else if (active) fitResults({ animated: false });
    },
  };
}
