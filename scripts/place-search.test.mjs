import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const search = vm.createContext({});
vm.runInContext(await readFile(new URL("../assets/place-search.js", import.meta.url), "utf8"), search);
const places = [
  { name: "라멘 A", area: "연남동", address: "마포구 동교로", summary: "진한 국물", score: 3 },
  { name: "RAMEN B", area: "노원역", address: "노원구", summary: "깔끔한 라멘", score: 5 },
  { name: "식당 C", area: "연남동", address: "마포구", reviews: [{ reviewTitle: "라멘" }] },
];

test("식당명·지역·주소·한줄평에서 모든 단어를 부분 일치시키고 등록 순서를 유지한다", () => {
  assert.deepEqual(search.findSearchResults(places, "라멘"), places.slice(0, 2));
  assert.deepEqual(search.findSearchResults(places, "  국물   동교  연남 라멘 "), [places[0]]);
  assert.deepEqual(search.findSearchResults(places, "연남 깔끔한"), []);
});

test("영문 대소문자와 한글 조합형을 정규화하고 빈 검색은 결과를 비운다", () => {
  assert.deepEqual(search.findSearchResults(places, "ramEn"), [places[1]]);
  assert.deepEqual(search.findSearchResults(places, "라멘".normalize("NFD")), places.slice(0, 2));
  assert.equal(search.findSearchResults(places, "  ").length, 0);
});

test("검색 결과가 하나·두 개·여러 개일 때 양쪽 끝에서 이웃 카드를 올바르게 선택한다", () => {
  for (const count of [1, 2, 7]) {
    let position = count - 1;
    for (let expected = 0; expected < count; expected++) {
      position = search.adjacentResultIndex(position, 1, count);
      assert.equal(position, expected);
    }
    position = 0;
    for (let expected = count - 1; expected >= 0; expected--) {
      position = search.adjacentResultIndex(position, -1, count);
      assert.equal(position, expected);
    }
  }
});
