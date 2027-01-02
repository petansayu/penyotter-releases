import assert from "node:assert/strict";
import { test } from "node:test";
import { announcement } from "./announcement.mjs";

const release = (body) => ({
  tag_name: "v9.9.9",
  html_url: "https://example.com/v9.9.9",
  body,
});
const expected = (middle) =>
  `ぺにょったー 9.9.9 を公開しました🐇\n\n${middle}https://example.com/v9.9.9`;

test("お知らせのコメントがあれば、そのまま使う", () => {
  const body = "最初の段落。\r\n\r\n<!-- お知らせ\r\n・一つ目\r\n・二つ目\r\n-->\r\n\r\n## 変わったこと\r\n\r\n- **項目**: 説明";
  assert.equal(announcement(release(body)), expected("・一つ目\n・二つ目\n\n"));
});

test("コメントがなければ、最初の見出しより前の文章を使う", () => {
  const body = "**大事な**`版`です。[説明](https://a.example)\n\n## 変わったこと\n\n- **項目**: 説明";
  assert.equal(announcement(release(body)), expected("大事な版です。説明\n\n"));
});

test("お知らせ以外のコメントは出さず、本文が空でも作れる", () => {
  assert.equal(announcement(release("<!-- メモ -->")), expected(""));
  assert.equal(announcement(release(null)), expected(""));
});
