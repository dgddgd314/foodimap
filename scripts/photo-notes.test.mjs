import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { applyPhotoIssues, fetchPhotoIssues } from "./photo-notes.mjs";

const photo = "https://github.com/user-attachments/assets/3a513557-623d-4a71-9906-856b884e72f5";
const entry = { id: "naver-123", score: 4, reviews: [{ score: 4, reviewUrl: "https://example.com/review" }] };

// 실제 GitHub 폼의 항목명과 순서로 제출 후 생성되는 Markdown을 구성합니다.
async function formIssue(template, number, values) {
  const yaml = await readFile(new URL(`../.github/ISSUE_TEMPLATE/${template}.yml`, import.meta.url), "utf8");
  const fields = [...yaml.matchAll(/\bid: ([\w-]+)\s+attributes:\s+label: (.+)/g)];
  return { number, body: fields.map(([, id, label]) => `### ${label.trim()}\r\n\r\n${values[id] ?? "_No response_"}`).join("\r\n\r\n") };
}

test("새 식당은 선택한 좌표에 한 번만 나타나고 한줄평 수정은 평점을 바꾸지 않는다", async () => {
  const first = await formIssue("new-place-note", 8, {
    name: "테스트 식당", summary: "첫 기록", photo: `![한 그릇](${photo})`, position: "37.5, 127.1", score: "0",
  });
  const second = await formIssue("place-note", 10, { place: "note-8", summary: "바삭한 식감", photo: `<img src="${photo}" />` });
  const result = applyPhotoIssues([entry], [second, first]);
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(result.places, [entry, { name: "테스트 식당", id: "note-8", lat: 37.5, lng: 127.1,
    score: 0, summary: "바삭한 식감", photo, noteIssue: 10 }]);
});

test("기존 식당 기록에 사진을 합치고 블로그 리뷰와 원본 JSON은 보존한다", async () => {
  const url = "https://github.com/user-attachments/files/1234/food.jpg";
  const issue = await formIssue("place-note", 11, { place: entry.id, summary: "한줄평", photo: `[food.jpg](${url})` });
  const { places, warnings } = applyPhotoIssues([entry], [issue]);
  assert.deepEqual(warnings, []);
  assert.deepEqual(places[0], { ...entry, summary: "한줄평", photo: url, noteIssue: 11 });
  assert.equal(entry.photo, undefined);
});

test("다중 사진과 누락된 좌표·점수는 배포용 데이터에 들어가지 않는다", async () => {
  const newPlace = { name: "식당", summary: "한줄평", photo: `![음식](${photo})`, score: "4", position: "37.5, 127" };
  for (const change of [{ score: undefined }, { position: ", 127" }, { photo: `${photo} ![다른 사진](https://github.com/user-attachments/files/2/b.jpg)` }]) {
    const result = applyPhotoIssues([entry], [await formIssue("new-place-note", 1, { ...newPlace, ...change })]);
    assert.deepEqual(result.places, [entry]);
    assert.equal(result.warnings.length, 1);
  }
});

test("페이지를 넘기며 소유자가 작성한 열린 이슈만 읽고 API 장애를 구분한다", async () => {
  const owner = { number: 1, user: { login: "owner" }, state: "open" };
  const others = Array.from({ length: 100 }, () => ({ ...owner, user: { login: "guest" } }));
  const issues = await fetchPhotoIssues({ repository: "owner/map", fetchImpl: async url => {
    assert.equal(url.searchParams.get("creator"), "owner");
    const batch = url.searchParams.get("page") === "1" ? others : [owner, { ...owner, state: "closed" }, { ...owner, pull_request: {} }];
    return Response.json(batch);
  } });
  assert.deepEqual(issues, [owner]);
  await assert.rejects(() => fetchPhotoIssues({ fetchImpl: async () => new Response(null, { status: 403 }) }), /403/);
});
