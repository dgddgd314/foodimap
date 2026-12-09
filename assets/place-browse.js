// 세로 터치는 브라우저에 맡기고 가로 스와이프와 모바일 미리보기의 마우스 드래그를 구분합니다.
function enableBrowseGestures(list, turnPage) {
  let drag = null;
  let blockClick = false;
  list.addEventListener("pointerdown", event => {
    if (!event.isPrimary) { drag = null; blockClick = true; return; }
    blockClick = false;
    if (event.button !== 0 || (event.pointerType === "mouse" && !compactDetail.matches)) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, top: list.scrollTop, axis: null };
  });
  list.addEventListener("pointermove", event => {
    if (drag?.id !== event.pointerId) return;
    const dx = Math.abs(event.clientX - drag.x);
    const dy = Math.abs(event.clientY - drag.y);
    if (!drag.axis) {
      if (Math.max(dx, dy) < 8) return;
      drag.axis = dx > dy * 1.25 ? "x" : "y";
      blockClick = true;
      if (drag.axis === "y" && event.pointerType !== "mouse") { drag = null; return; }
      list.setPointerCapture(event.pointerId);
    }
    if (drag.axis === "y") list.scrollTop = drag.top + drag.y - event.clientY;
  });
  list.addEventListener("pointerup", event => {
    if (drag?.id !== event.pointerId) return;
    const dx = event.clientX - drag.x;
    const horizontal = drag.axis === "x";
    drag = null;
    if (horizontal && Math.abs(dx) >= Math.min(56, list.clientWidth * .16)) turnPage(dx < 0 ? 1 : -1);
  });
  list.addEventListener("pointercancel", () => { drag = null; });
  list.addEventListener("lostpointercapture", event => { if (event.target === list) drag = null; });
  list.addEventListener("pointerleave", event => {
    if (!list.hasPointerCapture(event.pointerId)) drag = null;
  });
  list.addEventListener("click", event => {
    if (blockClick && event.detail) { event.preventDefault(); event.stopPropagation(); }
  }, true);
}

// 보고 있던 스크롤 위치에서 이전 행들을 내보내며 새 페이지를 반대편에서 들입니다.
function createBrowsePageSlide(list, reducedMotion) {
  let cleanup = null;

  // 연속 입력이나 목록 닫기 시 진행 중인 효과와 이전 페이지를 함께 제거합니다.
  function cancel() {
    cleanup?.();
    cleanup = null;
  }

  // 실제 행을 잠시 옮겨 두어 스와이프 중에도 사진과 글자가 한 페이지로 움직입니다.
  function turn(direction, render) {
    cancel();
    const top = list.scrollTop;
    const outgoing = list.cloneNode(false);
    outgoing.removeAttribute("id");
    outgoing.classList.add("browse-outgoing");
    outgoing.inert = true;
    outgoing.append(...list.children);
    list.after(outgoing);
    outgoing.scrollTop = top;
    render();

    const reduced = reducedMotion.matches;
    const distance = direction * (reduced ? 12 : list.parentElement.clientWidth);
    const timing = { duration: reduced ? 140 : 260, easing: "cubic-bezier(.25,.75,.25,1)" };
    const rest = { transform: "translateX(0)", opacity: 1 };
    const edge = x => ({ transform: `translateX(${x}px)`, opacity: reduced ? 0 : 1 });
    const leaving = outgoing.animate([rest, edge(-distance)], { ...timing, fill: "forwards" });
    const entering = list.animate([edge(distance), rest], timing);
    cleanup = () => {
      entering.onfinish = null;
      entering.cancel();
      leaving.cancel();
      outgoing.remove();
    };
    entering.onfinish = cancel;
  }
  return { turn, cancel };
}

// 지도 → 목록 → 상세만 브라우저 방문 기록에 남기고 페이지 넘김과 스크롤은 목록 항목에 보관합니다.
function createBrowseHistory(restore) {
  let unwinding = false;
  let queued = null;

  // 목록을 처음 열면 기록을 추가하고, 같은 목록에서 식당을 고르면 그 위에 상세를 쌓습니다.
  function enter(list, placeId = null) {
    if (unwinding) { queued = { list, placeId }; return; }
    const state = { ...history.state, foodimapBrowse: list };
    if (history.state?.foodimapBrowse) history.replaceState(state, "");
    else history.pushState(state, "");
    if (placeId) history.pushState({ ...state, foodimapBrowse: { ...list, placeId } }, "");
  }

  // 지도나 검색으로 직접 나가면 앱이 추가한 기록만 되감고 사용자가 방금 선택한 화면을 유지합니다.
  function leave() {
    queued = null;
    const item = history.state?.foodimapBrowse;
    if (!item || unwinding) return;
    unwinding = true;
    history.go(item.placeId ? -2 : -1);
  }

  window.addEventListener("popstate", event => {
    if (!unwinding) { restore(event.state?.foodimapBrowse); return; }
    unwinding = false;
    if (queued) {
      const { list, placeId } = queued;
      queued = null;
      enter(list, placeId);
    }
  });
  return { enter, leave };
}
