import { naverPlace } from "./place-registration.mjs";

// 공개 저장소 소유자가 작성한 열린 이슈를 페이지 순서대로 읽습니다.
export async function fetchPhotoIssues({ repository = "dgddgd314/foodimap", token, fetchImpl = fetch } = {}) {
  const [owner] = repository.split("/");
  const url = new URL(`https://api.github.com/repos/${repository}/issues`);
  url.searchParams.set("creator", owner);
  url.searchParams.set("state", "open");
  url.searchParams.set("per_page", "100");
  url.searchParams.set("sort", "created");
  url.searchParams.set("direction", "asc");
  const issues = [];
  for (let page = 1; ; page++) {
    url.searchParams.set("page", String(page));
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(15000),
      headers: { Accept: "application/vnd.github+json", ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
    if (!response.ok) throw new Error(`GitHub 한줄평을 불러오지 못했습니다 (HTTP ${response.status}).`);
    const batch = await response.json();
    issues.push(...batch.filter(issue => !issue.pull_request && issue.state === "open"
      && issue.user?.login?.toLowerCase() === owner.toLowerCase()));
    if (batch.length < 100) return issues;
  }
}

// 같은 저장소의 사진 등록 양식에서 한줄평과 GitHub 첨부 이미지 한 장을 읽습니다.
function readNote(body) {
  const fields = new Map();
  const sections = body.replaceAll("\r\n", "\n").split(/^### /m).slice(1);
  for (const section of sections) {
    const [label, ...lines] = section.split("\n");
    const value = lines.join("\n").trim();
    if (value && value !== "_No response_") fields.set(label.trim(), value);
  }
  if (!fields.has("한줄평") && !fields.has("식당 사진")) return null;
  const summary = fields.get("한줄평");
  if (!summary) throw new Error("한줄평을 입력해주세요.");
  const photos = (fields.get("식당 사진") || "").match(/https:\/\/github\.com\/user-attachments\/(?:assets\/[\da-f-]+\b|files\/\d+\/[^\s<>"')]+)/gi) || [];
  if (new Set(photos).size !== 1) throw new Error("식당 사진에 GitHub로 업로드한 이미지 한 장을 첨부해주세요.");
  return { fields, summary, photo: photos[0] };
}

// 새 식당에만 위치와 평점을 적용하고 기존 식당은 사진·한줄평만 갱신합니다.
export function applyPhotoIssues(places, issues) {
  const byId = new Map(places.map(place => [place.id, place]));
  const warnings = [];
  for (const issue of issues.toSorted((a, b) => a.number - b.number)) {
    try {
      const note = readNote(issue.body || "");
      if (!note) continue;
      const { fields, summary, photo } = note;
      let id = fields.get("식당 ID");
      let place;
      if (id) {
        place = byId.get(id);
        if (!place) throw new Error("지도에서 기존 식당을 다시 선택해주세요.");
      } else {
        const name = fields.get("식당 이름");
        const score = Number(fields.get("평점"));
        if (!name || !Number.isFinite(score) || score < 0 || score > 5) throw new Error("새 식당의 이름과 0~5점 평점을 확인해주세요.");
        const coords = (fields.get("지도 좌표") || "").split(",").map(text => text.trim() ? Number(text) : NaN);
        const [lat, lng] = coords;
        if (coords.length !== 2 || !coords.every(Number.isFinite) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
          throw new Error("지도에서 식당의 위치를 다시 선택해주세요.");
        }
        const naver = fields.has("네이버 지도 링크") ? naverPlace(fields.get("네이버 지도 링크")) : {};
        id = naver.naverPlaceId ? `naver-${naver.naverPlaceId}` : `note-${issue.number}`;
        place = byId.get(id) || { id, name, score, lat, lng, ...naver };
      }
      byId.set(id, { ...place, summary, photo, noteIssue: issue.number });
    } catch (error) {
      warnings.push(`한줄평 #${issue.number}: ${error.message}`);
    }
  }
  return { places: [...byId.values()], warnings };
}
