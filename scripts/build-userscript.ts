import fs from "node:fs";
import path from "node:path";
import * as esbuild from "esbuild";

const BANNER = `// ==UserScript==
// @name         Pokecatch Delta Cloud Sync
// @namespace    https://github.com/Quirrel-zh/pokecatch-sync
// @version      0.3.0
// @description  Pokecatch 存档修改与 delta 增量同步助手（金钱、完整道具列表、649 全图鉴获取与属性定制、仓库宝可梦等级/属性修改、防覆盖写保护）
// @match        https://pokecatch-online.app/*
// @run-at       document-idle
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// ==/UserScript==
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
