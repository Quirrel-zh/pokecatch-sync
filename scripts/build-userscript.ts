import fs from "node:fs";
import path from "node:path";
import * as esbuild from "esbuild";

const BANNER = `// ==UserScript==
// @name         Pokecatch Delta Cloud Sync
// @namespace    https://github.com/Quirrel-zh/pokecatch-sync
// @version      0.3.1
// @description  Pokecatch 存档修改与 delta 增量同步助手（仅供学习与技术研究，对游戏存档异常及账号封禁概不负责）
// @license      MIT
// @match        https://pokecatch-online.app/*
// @run-at       document-idle
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// ==/UserScript==
// 免责声明：本脚本仅供个人学习与协议研究，使用前请自行备份存档；因使用导致的存档损坏、数据丢失或账号限制/封禁等后果概不负责。
`;

async function main() {
  const outFile = path.resolve("userscript/pokecatch-sync.user.js");
  fs.mkdirSync(path.dirname(outFile), { recursive: true });

  await esbuild.build({
    entryPoints: [path.resolve("userscript/src/index.ts")],
    outfile: outFile,
    bundle: true,
    format: "iife",
    target: ["es2022"],
    platform: "browser",
    charset: "utf8",
    banner: { js: BANNER },
    minify: false,
  });

  const stat = fs.statSync(outFile);
  console.log(`Built ${path.relative(process.cwd(), outFile)} (${stat.size} bytes)`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
