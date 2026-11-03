// 复制 Chrome 最小配置（保留 .phylo.bio 登录态）到独立目录，供调试端口使用
const fs = require("fs");
const path = require("path");

const SRC = path.join(process.env.LOCALAPPDATA, "Google/Chrome/User Data");
const DST = "D:/Bioserver/_ui_capture/profile";

fs.mkdirSync(path.join(DST, "Default"), { recursive: true });

// Local State 里存着 cookie 加密密钥，必须带
for (const f of ["Local State"]) {
  const s = path.join(SRC, f);
  if (fs.existsSync(s)) fs.copyFileSync(s, path.join(DST, f));
}

const items = [
  ["Default/Preferences", "Default/Preferences"],
  ["Default/Secure Preferences", "Default/Secure Preferences"],
  ["Default/Network/Cookies", "Default/Network/Cookies"],
  ["Default/Cookies", "Default/Cookies"],
];

for (const [from, to] of items) {
  const s = path.join(SRC, from);
  const d = path.join(DST, to);
  if (!fs.existsSync(s)) continue;
  fs.mkdirSync(path.dirname(d), { recursive: true });
  fs.copyFileSync(s, d);
  console.log("copied", from, fs.statSync(d).size);
}

// Local Storage（有些站把会话放这里）
for (const sub of ["Local Storage", "Session Storage"]) {
  const s = path.join(SRC, "Default", sub);
  if (!fs.existsSync(s)) continue;
  fs.cpSync(s, path.join(DST, "Default", sub), { recursive: true });
  console.log("copied", sub);
}
console.log("done ->", DST);
