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
  const list = document.querySelector("#search-results");
  const count = document.querySelector("#search-count");
  const nav = document.querySelector(".map-navigation");
  const splitView = window.matchMedia("(min-width: 1024px)");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let active = false;
  let results = [];
  let matchingIds = null;
  let index = -1;
  let pointer = null;
  let slide = null;
  let frame = 0;
  let suppressClick = false;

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
  function centerBeside(place, card) {
    const m = mapMargins(card);
    return map.centerForPlace(place, (m.left + innerWidth - m.right) / 2, (m.top + innerHeight - m.bottom) / 2);
  }

  // 검색 결과 범위에 맞춰 지도를 배치하고 빈 검색은 현재 지도를 유지합니다.
  function fitResults() {
    if (!results.length) return;
    clearPreset();
    const lat = results.map(p => p.lat);
    const lng = results.map(p => p.lng);
    const bounds = [[Math.min(...lat), Math.min(...lng)], [Math.max(...lat), Math.max(...lng)]];
    const card = detail.hidden ? panel : detail;
    if (bounds[0][0] === bounds[1][0] && bounds[0][1] === bounds[1][1]) {
      map.applyView({ center: bounds[0], naverZoom: 15 });
      map.applyView({ center: centerBeside(results[0], card), naverZoom: 15 });
    } else {
      map.applyView({ bounds, margin: mapMargins(card) });
    }
  }

  // 검색어의 단어들이 식당 이름·지역·주소·한줄평에 포함되는 결과를 보여줍니다.
  function refresh() {
    if (index >= 0) {
      cancelSwipe();
      index = -1;
      hidePlaceDetail();
    }
    const query = input.value.trim();
    results = findSearchResults(places, query);
    matchingIds = query ? new Set(results.map(place => place.id)) : null;
    count.textContent = query ? (results.length ? `검색 결과 ${results.length}곳` : "검색 결과가 없어요.") : "";
    list.replaceChildren();
    results.forEach((place, position) => {
      const row = element("button", "search-result");
      row.type = "button";
      const label = element("span");
      label.append(element("span", "search-result-name", place.name), element("span", "place-area", place.area));
      const score = element("span", "place-score");
      score.append(scoreMarker(place.score, "score-marker"), document.createTextNode(place.score.toFixed(1)));
      row.append(label, score);
      row.addEventListener("click", () => openResult(position));
      list.append(row);
    });
    fitResults();
    updateVisiblePlaces();
  }

  // 검색 목록을 열고 상세에서 돌아올 때는 같은 검색어와 선택 위치를 복원합니다.
  function openList() {
    const previous = index;
    cancelSwipe();
    index = -1;
    hidePlaceDetail();
    active = true;
    panel.hidden = false;
    toggle.setAttribute("aria-expanded", "true");
    refresh();
    (list.children[previous] ?? input).focus();
  }

  // 결과에서 선택한 카드에 검색으로 돌아가는 버튼과 위치 표시를 붙입니다.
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
    else map.applyView({ center: centerBeside(results[index], detail), naverZoom: map.getZoom() });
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
    map.applyView({ center, naverZoom: slide.zoom });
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
    const duration = reducedMotion.matches ? 0 : 200;
    // 마지막 프레임에서만 실제 선택을 바꿔 짧은 스와이프는 출발점으로 복귀합니다.
    function tick(now) {
      const t = duration ? Math.min(1, (now - start) / duration) : 1;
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
    cancelSwipe();
    active = false;
    index = -1;
    matchingIds = null;
    panel.hidden = true;
    toggle.setAttribute("aria-expanded", "false");
  }

  toggle.disabled = false;
  toggle.addEventListener("click", () => { if (panel.hidden) openList(); else closeDetail(); });
  input.addEventListener("input", refresh);
  input.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.isComposing && results.length) list.firstElementChild.focus();
  });
  return {
    decorate, dismiss, cancelSwipe, openList,
    includes: place => !matchingIds || matchingIds.has(place.id),
    // 넓은 화면에서 지도와 검색 목록을 함께 탐색할 때는 같은 검색 상태를 유지합니다.
    keepsListOpen: () => active && splitView.matches,
    selectVisibleResult(place) {
      if (!active || !splitView.matches) return false;
      const position = results.indexOf(place);
      if (position < 0) return false;
      openResult(position);
      return true;
    },
    // Escape로 검색 상세, 목록, 지도 순서대로 복귀합니다.
    escape() {
      if (!active) return false;
      if (index >= 0) openList();
      else { closeDetail(); toggle.focus(); }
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
        map.applyView({ center: centerBeside(results[index], detail), naverZoom: map.getZoom() });
      }
      else if (active) fitResults();
    },
  };
}
