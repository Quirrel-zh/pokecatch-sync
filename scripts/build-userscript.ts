import fs from "node:fs";
import path from "node:path";
import * as esbuild from "esbuild";

const BANNER = `// ==UserScript==
// @name         Pokecatch Delta Cloud Sync
// @namespace    https://github.com/Quirrel-zh/pokecatch-sync
// @version      0.2.0
// @description  通过 localStorage 修改 Pokecatch 存档并使用官方 fmt:2 + delta 协议同步到云端（含防覆盖写保护）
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
