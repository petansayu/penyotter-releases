// リリースノートから、更新のお知らせの文面を作る。
//
// リリースノートに次のコメントがあれば、その中身をそのまま使う（ページには表示されない）。
//   <!-- お知らせ
//   ・投票を作れるようになりました
//   -->
// なければ、最初の見出しより前の文章を使う。

const plain = (text) =>
  text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\*\*|`/g, "")
    .trim();

function written(body) {
  const match = body.match(/<!--[ \t]*お知らせ[ \t]*\n([\s\S]*?)-->/);
  return match ? match[1].trim() : "";
}

function introduction(body) {
  return plain(body.replace(/<!--[\s\S]*?-->/g, "").split(/^#+\s/m)[0]);
}

/** release は GitHub の API が返すリリース（tag_name・body・html_url）。 */
export function announcement(release) {
  const body = (release.body ?? "").replace(/\r\n/g, "\n");
  const version = release.tag_name.replace(/^v/, "");
  return [
    `ぺにょったー ${version} を公開しました🐇`,
    written(body) || introduction(body),
    release.html_url,
  ]
    .filter(Boolean)
    .join("\n\n");
}
