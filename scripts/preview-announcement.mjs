// 標準入力のリリース（GitHub の API の JSON）から、お知らせの文面を出すだけ。投稿はしない。
//   gh api repos/petansayu/penyotter-releases/releases/latest | node scripts/preview-announcement.mjs
import { text } from "node:stream/consumers";
import { announcement } from "./announcement.mjs";

console.log(announcement(JSON.parse(await text(process.stdin))));
