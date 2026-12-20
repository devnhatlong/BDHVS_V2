/*
 * Build phát hành BDHVS V2.
 * - Đọc toàn bộ thư mục extension/ (nguồn, KHÔNG đụng tới).
 * - File .js  -> obfuscate rồi ghi sang dist/.
 * - File khác -> copy nguyên trạng sang dist/.
 *
 * Lưu ý quan trọng: các script dùng chung global scope (background.js
 * importScripts "lib/store.js", popup.js gọi hàm trong store.js, v.v.)
 * => BẮT BUỘC renameGlobals:false để không làm vỡ liên kết giữa các file.
 */
const fs = require("fs");
const path = require("path");
const JavaScriptObfuscator = require("javascript-obfuscator");

const SRC = path.join(__dirname, "extension");
const OUT = path.join(__dirname, "dist");

// Cấu hình obfuscate: mạnh tay để khó đọc/khó sửa, nhưng an toàn cho MV3.
const OBFUSCATE_OPTIONS = {
  compact: true,
  renameGlobals: false,          // BẮT BUỘC false: giữ tên hàm/biến toàn cục dùng chung giữa các file
  identifierNamesGenerator: "hexadecimal",
  stringArray: true,
  stringArrayThreshold: 0.8,
  stringArrayEncoding: ["base64"],
  splitStrings: true,
  splitStringsChunkLength: 8,
  numbersToExpressions: true,
  simplify: true,
  controlFlowFlattening: true,
  controlFlowFlatteningThreshold: 0.6,
  selfDefending: true,
  deadCodeInjection: false,       // tắt cho nhẹ, tránh phình service worker
  debugProtection: false,         // tắt: debugProtection dễ gây treo/khó hỗ trợ người dùng
  disableConsoleOutput: false,
  target: "browser"
};

function rmrf(p) {
  if (fs.existsSync(p)) fs.rmSync(p, { recursive: true, force: true });
}

function walk(dir, base = "") {
  for (const name of fs.readdirSync(dir)) {
    const abs = path.join(dir, name);
    const rel = path.join(base, name);
    const stat = fs.statSync(abs);
    if (stat.isDirectory()) {
      walk(abs, rel);
      continue;
    }
    const outAbs = path.join(OUT, rel);
    fs.mkdirSync(path.dirname(outAbs), { recursive: true });

    if (name.endsWith(".js")) {
      const code = fs.readFileSync(abs, "utf8");
      const result = JavaScriptObfuscator.obfuscate(code, OBFUSCATE_OPTIONS);
      fs.writeFileSync(outAbs, result.getObfuscatedCode(), "utf8");
      console.log("obfuscate  " + rel);
    } else {
      fs.copyFileSync(abs, outAbs);
      console.log("copy       " + rel);
    }
  }
}

rmrf(OUT);
fs.mkdirSync(OUT, { recursive: true });
walk(SRC);
console.log("\nXong. Bản phát hành nằm trong: dist/");
