#!/usr/bin/env node
/**
 * Draws the fictional Zombie survivors as flat, stylised head-and-shoulders portraits.
 * Original artwork generated from code (no photos, no AI image model): one SVG per
 * character in art/zombie-fictional/, rendered to transparent PNGs with headless Chrome.
 * scripts/avatar-glow.py then adds the orange theme glow and writes the 256x256 WebPs.
 *
 *   node scripts/zombie-avatars.js [PNG_OUT_DIR]      (default /workspace/zombie-art/fictional-png)
 */
const fs = require("fs");
const path = require("path");

const INK = "#2b1a12";
const SW = 3;
const ol = `stroke="${INK}" stroke-width="${SW}" stroke-linejoin="round" stroke-linecap="round"`;
const SKIN = { tan: ["#cf955f", "#b87c49"], brown: ["#b07040", "#955b30"], light: ["#e0b085", "#c9966a"], deep: ["#8f5732", "#774524"] };

const shoulders = (fill, wide) => (wide
  ? `<path d="M 4 256 C 6 202 54 178 128 178 C 202 178 250 202 252 256 Z" fill="${fill}" ${ol}/>`
  : `<path d="M 22 256 C 22 206 66 182 128 182 C 190 182 234 206 234 256 Z" fill="${fill}" ${ol}/>`);
const neck = (s, wide) => `<path d="M ${wide ? 98 : 106} 146 L ${wide ? 98 : 106} 188 Q 128 206 ${wide ? 158 : 150} 188 L ${wide ? 158 : 150} 146 Z" fill="${s[1]}" ${ol}/>`;
const head = (s) => `<ellipse cx="78" cy="114" rx="8" ry="13" fill="${s[1]}" ${ol}/><ellipse cx="178" cy="114" rx="8" ry="13" fill="${s[1]}" ${ol}/><ellipse cx="128" cy="108" rx="50" ry="58" fill="${s[0]}" ${ol}/>`;
const nose = (s) => `<path d="M 124 112 Q 118 130 126 133 Q 134 135 134 129" fill="none" stroke="${s[1]}" stroke-width="4" stroke-linecap="round"/>`;

function eyes(kind, pupil = INK) {
  const e = (x) => {
    switch (kind) {
      case "tired": return `<ellipse cx="${x}" cy="110" rx="10" ry="7" fill="#fff" ${ol}/><circle cx="${x}" cy="111" r="3.6" fill="${pupil}"/><path d="M ${x - 11} 118 Q ${x} 124 ${x + 11} 118" fill="none" stroke="#7a4a6a" stroke-width="3" stroke-linecap="round"/>`;
      case "wide": return `<ellipse cx="${x}" cy="108" rx="11" ry="13" fill="#fff" ${ol}/><circle cx="${x}" cy="108" r="4" fill="${pupil}"/>`;
      case "squint": return `<path d="M ${x - 10} 110 Q ${x} 102 ${x + 10} 110" fill="none" ${ol}/>`;
      case "happy": return `<path d="M ${x - 10} 112 Q ${x} 100 ${x + 10} 112" fill="none" ${ol}/>`;
      case "hearts": return `<path d="M ${x} 118 C ${x - 14} 107 ${x - 8} 96 ${x} 103 C ${x + 8} 96 ${x + 14} 107 ${x} 118 Z" fill="#e0457b" ${ol}/>`;
      case "stern": return `<ellipse cx="${x}" cy="110" rx="9" ry="8" fill="#fff" ${ol}/><circle cx="${x}" cy="111" r="4" fill="${pupil}"/>`;
      case "spiral": return `<circle cx="${x}" cy="108" r="11" fill="#fff" ${ol}/><path d="M ${x} 108 m -1 0 a 3 3 0 1 1 3 3 a 6 6 0 1 1 -6 -6 a 8.5 8.5 0 1 1 8.5 8.5" fill="none" stroke="${INK}" stroke-width="2"/>`;
      default: return `<ellipse cx="${x}" cy="108" rx="9" ry="10" fill="#fff" ${ol}/><circle cx="${x + 1}" cy="109" r="4.2" fill="${pupil}"/>`;
    }
  };
  return e(108) + e(148);
}
const brows = (kind) => {
  const k = {
    flat: ["M 94 92 L 120 92", "M 136 92 L 162 92"],
    angry: ["M 93 88 L 120 96", "M 163 88 L 136 96"],
    up: ["M 94 90 Q 107 80 120 88", "M 136 88 Q 149 80 162 90"],
    worry: ["M 94 94 L 120 86", "M 162 94 L 136 86"],
    thick: ["M 92 90 Q 107 82 121 90", "M 135 90 Q 149 82 164 90"],
    one: ["M 94 92 L 120 92", "M 136 86 Q 149 76 163 86"],
  }[kind] || ["M 94 92 L 120 92", "M 136 92 L 162 92"];
  const w = kind === "thick" ? 7 : 5;
  return k.map((d) => `<path d="${d}" fill="none" stroke="${INK}" stroke-width="${w}" stroke-linecap="round"/>`).join("");
};
const mouth = (kind) => ({
  smile: `<path d="M 108 148 Q 128 164 148 148" fill="#fff" ${ol}/>`,
  grin: `<path d="M 102 144 Q 128 176 154 144 Z" fill="#fff" ${ol}/><path d="M 108 150 L 148 150" stroke="${INK}" stroke-width="2"/>`,
  smirk: `<path d="M 110 150 Q 128 156 150 144" fill="none" ${ol}/>`,
  flat: `<path d="M 112 152 L 146 152" fill="none" ${ol}/>`,
  frown: `<path d="M 110 156 Q 128 144 148 156" fill="none" ${ol}/>`,
  shout: `<ellipse cx="128" cy="154" rx="16" ry="14" fill="#5a1a1a" ${ol}/><path d="M 114 148 L 142 148" stroke="#fff" stroke-width="4"/>`,
  open: `<ellipse cx="128" cy="152" rx="12" ry="10" fill="#5a1a1a" ${ol}/>`,
  smileSmall: `<path d="M 114 150 Q 128 158 142 150" fill="none" ${ol}/>`,
})[kind];
const stache = (c, big) => big
  ? `<path d="M 128 142 C 116 134 96 138 88 150 C 100 150 112 150 128 146 C 144 150 156 150 168 150 C 160 138 140 134 128 142 Z" fill="${c}" ${ol}/>`
  : `<path d="M 128 142 C 118 138 106 140 102 148 C 112 148 120 148 128 146 C 136 148 144 148 154 148 C 150 140 138 138 128 142 Z" fill="${c}" ${ol}/>`;
const glasses = (kind = "round", c = INK) => (kind === "round"
  ? `<circle cx="108" cy="108" r="15" fill="rgba(255,255,255,0.25)" stroke="${c}" stroke-width="3.5"/><circle cx="148" cy="108" r="15" fill="rgba(255,255,255,0.25)" stroke="${c}" stroke-width="3.5"/><path d="M 123 106 Q 128 102 133 106" fill="none" stroke="${c}" stroke-width="3.5"/><path d="M 93 106 L 78 102 M 163 106 L 178 102" stroke="${c}" stroke-width="3.5"/>`
  : `<rect x="90" y="96" width="32" height="24" rx="6" fill="rgba(255,255,255,0.25)" stroke="${c}" stroke-width="4"/><rect x="134" y="96" width="32" height="24" rx="6" fill="rgba(255,255,255,0.25)" stroke="${c}" stroke-width="4"/><path d="M 122 104 L 134 104" stroke="${c}" stroke-width="4"/>`);
const bag = (parts) => parts.filter(Boolean).join("\n");

// Each character: { id, build() } returning SVG layers, back to front.
const C = {};

C["headshot-hari"] = () => {
  const s = SKIN.tan;
  return bag([
    shoulders("#3f8f5a"), `<path d="M 100 182 Q 128 200 156 182 L 156 196 Q 128 214 100 196 Z" fill="#2f6e44" ${ol}/>`,
    neck(s), head(s),
    `<path d="M 76 100 C 70 50 110 36 134 40 C 170 36 190 64 180 100 C 176 84 166 70 150 66 C 140 78 112 78 100 70 C 88 76 80 88 76 100 Z" fill="#1c1c24" ${ol}/>`,
    eyes("tired"), brows("flat"), nose(s), mouth("smirk"),
    `<path d="M 72 108 C 66 60 100 30 128 30 C 160 30 190 60 184 108" fill="none" stroke="#222" stroke-width="9" stroke-linecap="round"/>`,
    `<rect x="62" y="98" width="20" height="34" rx="9" fill="#e8365d" ${ol}/><rect x="174" y="98" width="20" height="34" rx="9" fill="#e8365d" ${ol}/>`,
    `<path d="M 66 126 Q 72 156 108 160" fill="none" stroke="#222" stroke-width="4" stroke-linecap="round"/><circle cx="110" cy="160" r="5" fill="#222"/>`,
  ]);
};

C["prepper-aunty-lakshmi"] = () => {
  const s = SKIN.brown;
  return bag([
    `<circle cx="128" cy="30" r="22" fill="#241a1a" ${ol}/>`,
    shoulders("#1f8a8a"), `<path d="M 40 238 L 216 188" stroke="#d99a2b" stroke-width="12" stroke-linecap="round"/><rect x="118" y="206" width="22" height="26" rx="4" fill="#9a5a24" ${ol} transform="rotate(-14 129 219)"/>`,
    neck(s), head(s),
    `<path d="M 76 104 C 70 56 100 40 128 42 C 156 40 186 56 180 104 C 172 80 160 64 128 62 C 98 64 84 80 76 104 Z" fill="#241a1a" ${ol}/>`,
    `<circle cx="140" cy="28" r="6" fill="#f4c542" ${ol}/><circle cx="116" cy="26" r="6" fill="#f06a3a" ${ol}/><circle cx="128" cy="40" r="6" fill="#fff0c8" ${ol}/>`,
    eyes("normal"), brows("up"), nose(s), mouth("smile"),
    `<circle cx="128" cy="80" r="5" fill="#d1222b"/>`,
    `<rect x="102" y="52" width="52" height="16" rx="8" fill="#444" ${ol}/><circle cx="128" cy="60" r="8" fill="#ffe27a" ${ol}/>`,
    `<path d="M 100 182 L 110 204 L 128 190 L 146 204 L 156 182" fill="none" stroke="#f0e4d0" stroke-width="3"/><circle cx="128" cy="204" r="7" fill="#f4c542" ${ol}/>`,
  ]);
};

C["dinesh-delivery-rider"] = () => {
  const s = SKIN.brown;
  return bag([
    shoulders("#ef6a1a"), `<path d="M 40 256 L 150 188 M 216 256 L 106 188" stroke="#7a2a0a" stroke-width="10" stroke-linecap="round"/>`,
    neck(s), head(s),
    eyes("normal"), brows("angry"), nose(s), stache("#1c1410"), mouth("smileSmall"),
    `<path d="M 72 108 C 66 40 100 20 128 20 C 158 20 192 40 184 108 L 176 96 C 150 84 106 84 80 96 Z" fill="#e0262c" ${ol}/>`,
    `<path d="M 80 96 C 100 86 156 86 176 96 L 178 106 C 150 94 106 94 78 106 Z" fill="#1c1c24" ${ol}/>`,
    `<path d="M 128 22 L 128 84" stroke="#fff" stroke-width="6" opacity="0.8"/>`,
  ]);
};

C["gym-bro-karthik"] = () => {
  const s = SKIN.tan;
  return bag([
    shoulders("#2a2a30", true), `<path d="M 74 180 L 74 256 M 182 180 L 182 256" stroke="${INK}" stroke-width="3"/>`,
    `<path d="M 30 220 Q 60 186 98 190 M 226 220 Q 196 186 158 190" fill="none" stroke="${s[1]}" stroke-width="3"/>`,
    neck(s, true), head(s),
    `<path d="M 80 84 C 90 58 166 58 176 84 C 164 74 92 74 80 84 Z" fill="#1c1410" ${ol}/>`,
    `<rect x="78" y="76" width="100" height="12" rx="6" fill="#e8365d" ${ol}/>`,
    `<path d="M 94 106 L 164 106" stroke="${INK}" stroke-width="2" opacity="0"/>`,
    `<rect x="90" y="98" width="34" height="18" rx="7" fill="#12121a" ${ol}/><rect x="132" y="98" width="34" height="18" rx="7" fill="#12121a" ${ol}/><path d="M 124 104 L 132 104" stroke="${INK}" stroke-width="4"/><path d="M 96 102 L 108 102" stroke="#6fd0ff" stroke-width="3" stroke-linecap="round"/>`,
    nose(s), mouth("grin"),
    `<path d="M 98 150 Q 128 190 158 150" fill="none" stroke="${s[1]}" stroke-width="0"/>`,
  ]);
};

C["forward-uncle-venkat"] = () => {
  const s = SKIN.light;
  return bag([
    shoulders("#9fc4e8"), `<path d="M 100 182 L 128 214 L 156 182" fill="#eaf3fb" ${ol}/>`,
    `<rect x="170" y="196" width="40" height="58" rx="7" fill="#1d2430" ${ol} transform="rotate(10 190 224)"/><rect x="175" y="202" width="30" height="40" rx="3" fill="#3ddc84" transform="rotate(10 190 224)"/><text x="190" y="228" font-family="Arial Black, Arial" font-size="11" font-weight="900" fill="#0b3a1d" text-anchor="middle" transform="rotate(10 190 224)">FWD</text>`,
    neck(s), head(s),
    `<path d="M 80 98 C 76 78 84 66 94 62 C 90 74 88 86 90 98 Z M 176 98 C 180 78 172 66 162 62 C 166 74 168 86 166 98 Z" fill="#dcdcdc" ${ol}/>`,
    eyes("wide"), glasses("square"), brows("worry"), nose(s), stache("#cfcfcf"), mouth("open"),
    `<path d="M 100 70 Q 128 56 156 70" fill="none" stroke="${s[1]}" stroke-width="3"/>`,
  ]);
};

C["deepa-devops"] = () => {
  const s = SKIN.tan;
  return bag([
    `<path d="M 74 100 C 62 140 70 170 84 176 L 172 176 C 186 170 194 140 182 100 Z" fill="#1c1420" ${ol}/>`,
    shoulders("#7b4fd0"), `<path d="M 100 184 L 98 220 M 156 184 L 158 220" stroke="#f0f0f0" stroke-width="3"/>`,
    `<rect x="108" y="212" width="40" height="30" rx="4" fill="#fff" ${ol}/><rect x="114" y="218" width="12" height="12" fill="#7b4fd0"/><path d="M 130 220 L 142 220 M 130 226 L 142 226" stroke="#555" stroke-width="2"/>`,
    neck(s), head(s),
    `<path d="M 76 106 C 66 50 108 34 134 38 C 172 34 192 60 180 106 C 176 84 162 66 128 64 C 100 66 82 84 76 106 Z" fill="#1c1420" ${ol}/>`,
    `<path d="M 78 100 C 64 130 66 152 74 160" fill="none" stroke="#1c1420" stroke-width="12" stroke-linecap="round"/><path d="M 178 100 C 192 130 190 152 182 160" fill="none" stroke="#1c1420" stroke-width="12" stroke-linecap="round"/>`,
    eyes("normal"), glasses("round", "#2a2a2a"), brows("one"), nose(s), mouth("smirk"),
    `<path d="M 64 150 C 60 120 70 96 92 90 M 192 150 C 196 120 186 96 164 90" fill="none" stroke="#333" stroke-width="9" stroke-linecap="round" opacity="0"/>`,
    `<path d="M 72 150 Q 128 200 184 150" fill="none" stroke="#2c2c2c" stroke-width="9" stroke-linecap="round"/><rect x="62" y="140" width="16" height="26" rx="8" fill="#2c2c2c" ${ol}/><rect x="178" y="140" width="16" height="26" rx="8" fill="#2c2c2c" ${ol}/>`,
  ]);
};

C["auto-anna"] = () => {
  const s = SKIN.deep;
  return bag([
    shoulders("#b9a24a"), `<path d="M 100 182 L 128 208 L 156 182 L 156 192 L 128 218 L 100 192 Z" fill="#8a7630" ${ol}/><path d="M 60 190 C 70 230 110 244 150 214" fill="none" stroke="#fff" stroke-width="16" stroke-linecap="round"/><path d="M 60 190 C 70 230 110 244 150 214" fill="none" stroke="#c9c9c9" stroke-width="2" stroke-dasharray="4 5"/>`,
    neck(s), head(s),
    `<path d="M 78 96 C 74 60 100 46 128 46 C 158 46 182 60 178 96 C 170 72 156 62 128 62 C 100 62 86 72 78 96 Z" fill="#14100e" ${ol}/>`,
    eyes("normal"), brows("one"), nose(s), stache("#14100e", true), mouth("smirk"),
    `<path d="M 168 102 C 178 124 180 138 178 150" fill="none" stroke="${s[1]}" stroke-width="3" opacity="0.6"/>`,
  ]);
};

C["pg-warden-shanthamma"] = () => {
  const s = SKIN.brown;
  return bag([
    `<circle cx="128" cy="34" r="22" fill="#cfcfd6" ${ol}/>`,
    shoulders("#3a7a4a"), `<path d="M 70 190 Q 128 230 186 190" fill="none" stroke="#e8c14a" stroke-width="6"/>`,
    `<circle cx="128" cy="232" r="12" fill="none" stroke="#c9c9c9" stroke-width="5"/><path d="M 118 232 L 118 252 M 128 244 L 128 256 M 138 232 L 138 250" stroke="#d9b13a" stroke-width="6" stroke-linecap="round"/>`,
    neck(s), head(s),
    `<path d="M 76 104 C 70 60 100 44 128 44 C 156 44 186 60 180 104 C 172 80 160 66 128 64 C 98 66 84 80 76 104 Z" fill="#cfcfd6" ${ol}/>`,
    eyes("stern"), brows("angry"), nose(s), mouth("frown"),
    `<circle cx="128" cy="82" r="5" fill="#d1222b"/>`,
    `<path d="M 92 126 L 164 126" stroke="none"/>`,
    `<rect x="90" y="110" width="34" height="22" rx="7" fill="rgba(255,255,255,0.22)" stroke="#555" stroke-width="3.5" transform="translate(0,4)"/><rect x="134" y="110" width="34" height="22" rx="7" fill="rgba(255,255,255,0.22)" stroke="#555" stroke-width="3.5" transform="translate(0,4)"/><path d="M 124 118 L 134 118" stroke="#555" stroke-width="3.5"/>`,
  ]);
};

C["nurse-mercy"] = () => {
  const s = SKIN.light;
  return bag([
    shoulders("#2aa6b0"), `<path d="M 96 184 Q 128 212 160 184" fill="none" stroke="#2b2b34" stroke-width="5"/><path d="M 100 196 Q 96 232 128 240" fill="none" stroke="#2b2b34" stroke-width="5"/><circle cx="130" cy="240" r="8" fill="#9aa0a6" ${ol}/>`,
    neck(s), head(s),
    `<path d="M 74 100 C 62 40 104 24 128 24 C 160 24 196 42 182 100 C 176 76 160 62 128 60 C 100 62 82 76 74 100 Z" fill="#33c1cc" ${ol}/>`,
    eyes("tired"), brows("flat"), nose(s), mouth("flat"),
    `<path d="M 100 158 Q 128 176 156 158 L 150 176 Q 128 190 106 176 Z" fill="#d8f1f5" ${ol}/>`,
    `<path d="M 76 100 C 74 90 78 84 84 82" fill="none" stroke="#4a3a2a" stroke-width="5" stroke-linecap="round"/>`,
    `<rect x="170" y="204" width="34" height="38" rx="6" fill="#f4f4f4" ${ol} transform="rotate(8 187 223)"/><path d="M 176 222 Q 187 214 198 222 L 196 238 L 178 238 Z" fill="#6b3a1a" transform="rotate(8 187 223)"/><path d="M 204 214 Q 214 218 206 230" fill="none" stroke="#f4f4f4" stroke-width="5"/>`,
  ]);
};

C["havildar-govind"] = () => {
  const s = SKIN.brown;
  return bag([
    shoulders("#6c7a3a"), `<rect x="164" y="198" width="14" height="22" fill="#d6b030" ${ol}/><rect x="82" y="200" width="22" height="14" fill="#d6b030" ${ol}/><path d="M 100 182 L 128 206 L 156 182" fill="#555f2c" ${ol}/>`,
    `<circle cx="196" cy="212" r="12" fill="#c9c9c9" ${ol}/><path d="M 196 200 L 196 190" stroke="#ddd" stroke-width="5"/>`,
    neck(s), head(s),
    `<path d="M 82 92 C 80 76 86 66 96 62 L 96 92 Z M 174 92 C 176 76 170 66 160 62 L 160 92 Z" fill="#e0e0e0" ${ol}/>`,
    eyes("stern"), brows("angry"), nose(s), stache("#e8e8e8", true), mouth("flat"),
    `<path d="M 72 90 C 70 46 100 30 128 30 C 158 30 186 46 184 90 C 156 78 100 78 72 90 Z" fill="#6c7a3a" ${ol}/><path d="M 70 90 C 100 80 156 80 186 90 L 186 100 C 156 90 100 90 70 100 Z" fill="#4c5826" ${ol}/><path d="M 118 48 L 128 38 L 138 48 L 128 58 Z" fill="#e8c14a" ${ol}/>`,
  ]);
};

C["ham-radio-ramesh"] = () => {
  const s = SKIN.tan;
  return bag([
    shoulders("#8aa6d6"), `<rect x="164" y="196" width="10" height="26" rx="3" fill="#2f5fd0" ${ol}/><rect x="176" y="196" width="10" height="26" rx="3" fill="#d03a3a" ${ol}/><rect x="158" y="190" width="34" height="36" rx="5" fill="none" stroke="#6a85b8" stroke-width="3"/>`,
    neck(s), head(s),
    `<path d="M 80 96 C 74 54 104 34 130 38 C 164 36 186 58 178 96 C 172 76 162 60 134 62 C 112 62 92 72 80 96 Z" fill="#3a2a22" ${ol}/><path d="M 100 56 C 110 44 130 44 140 52" fill="none" stroke="#3a2a22" stroke-width="6" stroke-linecap="round"/>`,
    eyes("wide"), glasses("round", "#3a3a3a"), brows("up"), nose(s), mouth("grin"),
    `<path d="M 70 112 C 62 40 194 40 186 112" fill="none" stroke="#33333c" stroke-width="9" stroke-linecap="round"/><rect x="58" y="98" width="22" height="36" rx="10" fill="#4a4a58" ${ol}/><rect x="176" y="98" width="22" height="36" rx="10" fill="#4a4a58" ${ol}/>`,
    `<path d="M 66 126 Q 70 158 104 162" fill="none" stroke="#33333c" stroke-width="4" stroke-linecap="round"/><circle cx="108" cy="162" r="6" fill="#33333c"/>`,
    `<path d="M 190 36 L 190 8 M 176 22 L 204 22" stroke="#33333c" stroke-width="3"/><path d="M 208 8 Q 220 20 208 34 M 214 2 Q 232 20 214 40" fill="none" stroke="#ff7a1a" stroke-width="3" stroke-linecap="round"/>`,
  ]);
};

// Unhinged picks
C["livestream-lakshya"] = () => {
  const s = SKIN.light;
  return bag([
    shoulders("#e8365d"), `<path d="M 100 184 Q 128 210 156 184" fill="none" stroke="#ffd34a" stroke-width="5"/><circle cx="128" cy="210" r="7" fill="#ffd34a" ${ol}/>`,
    neck(s), head(s),
    `<path d="M 76 100 C 66 44 112 30 150 40 C 178 46 186 70 180 100 C 172 84 162 74 148 70 C 140 52 102 56 92 70 C 84 78 78 88 76 100 Z" fill="#2a1a3a" ${ol}/><path d="M 124 40 C 138 34 160 36 164 52 C 150 50 136 50 124 40 Z" fill="#37d0ff" ${ol}/>`,
    eyes("wide", "#37d0ff"), brows("up"), nose(s), mouth("grin"),
    `<rect x="190" y="30" width="34" height="58" rx="7" fill="#12121a" ${ol} transform="rotate(14 207 59)"/><rect x="194" y="36" width="26" height="42" rx="3" fill="#2b2b3a" transform="rotate(14 207 59)"/><circle cx="207" cy="45" r="4" fill="#fff" transform="rotate(14 207 59)"/><path d="M 196 230 L 214 84" stroke="#555" stroke-width="5" stroke-linecap="round"/>`,
    `<rect x="170" y="14" width="56" height="20" rx="6" fill="#e0262c" ${ol}/><text x="198" y="29" font-family="Arial Black, Arial" font-size="14" font-weight="900" fill="#fff" text-anchor="middle">LIVE</text>`,
  ]);
};

C["zoya-zombie-petter"] = () => {
  const s = SKIN.tan;
  return bag([
    `<path d="M 168 70 C 214 70 220 130 196 168 C 192 140 184 108 168 96 Z" fill="#2a1a1a" ${ol}/>`,
    shoulders("#f0a6c8"), `<path d="M 100 184 Q 128 210 156 184" fill="none" stroke="#fff" stroke-width="4"/>`,
    neck(s), head(s),
    `<path d="M 76 104 C 66 50 106 32 134 38 C 172 36 190 60 180 100 C 174 78 160 62 130 62 C 100 62 84 80 76 104 Z" fill="#2a1a1a" ${ol}/><circle cx="172" cy="76" r="9" fill="#e0457b" ${ol}/>`,
    eyes("hearts"), brows("up"), nose(s), mouth("smile"),
    `<circle cx="92" cy="134" r="8" fill="#e98a8a" opacity="0.6"/><circle cx="164" cy="134" r="8" fill="#e98a8a" opacity="0.6"/>`,
    `<ellipse cx="206" cy="214" rx="30" ry="28" fill="#7fbf4a" ${ol}/><path d="M 192 206 l 10 8 M 202 206 l -10 8 M 212 206 l 10 8 M 222 206 l -10 8" stroke="${INK}" stroke-width="3" stroke-linecap="round"/><path d="M 194 226 Q 206 236 220 226" fill="none" ${ol}/><path d="M 182 190 C 182 174 190 168 200 176" fill="#7fbf4a" stroke="${INK}" stroke-width="3"/><path d="M 214 160 C 206 150 216 142 220 150 C 224 142 234 150 226 160 L 220 166 Z" fill="#e0457b" ${ol}/>`,
  ]);
};

C["flu-uncle-bhaskar"] = () => {
  const s = SKIN.light;
  return bag([
    shoulders("#8a5a3a"), `<path d="M 90 184 Q 128 220 166 184 L 176 226 Q 128 250 80 226 Z" fill="#d94a4a" ${ol}/><path d="M 100 200 L 100 240 M 116 206 L 116 244 M 132 208 L 132 246 M 148 206 L 148 244" stroke="#f4c542" stroke-width="3" opacity="0.8"/>`,
    neck(s), head(s),
    `<path d="M 70 86 C 60 20 196 20 186 86 L 178 80 C 156 70 100 70 78 80 Z" fill="#6f7a8a" ${ol}/><path d="M 70 78 C 100 68 156 68 186 78 L 188 94 C 156 84 100 84 68 94 Z" fill="#5a6574" ${ol}/><path d="M 84 44 C 104 36 152 36 172 44" fill="none" stroke="#8a95a6" stroke-width="3" opacity="0.7"/><circle cx="128" cy="22" r="9" fill="#d94a4a" ${ol}/>`,
    eyes("squint"), brows("up"), nose(s), stache("#e8e8e8"), mouth("smile"),
    `<path d="M 100 160 Q 128 176 156 160 L 150 178 Q 128 190 106 178 Z" fill="#9fd4e8" ${ol}/>`,
    `<path d="M 168 224 L 168 246 Q 168 252 176 252 L 198 252 Q 206 252 206 246 L 206 224 Z" fill="#f4f4f4" ${ol}/><path d="M 206 230 Q 222 230 222 240 Q 222 248 206 246" fill="none" stroke="${INK}" stroke-width="3"/><path d="M 178 214 Q 172 204 180 196 M 190 214 Q 184 202 192 192" fill="none" stroke="#d8d8d8" stroke-width="3" stroke-linecap="round"/><rect x="170" y="226" width="34" height="8" fill="#6a3a1a"/>`,
  ]);
};

C["jugaad-jagdish"] = () => {
  const s = SKIN.brown;
  return bag([
    shoulders("#d9742a"), `<path d="M 40 250 L 216 196" stroke="#6a4a24" stroke-width="12" stroke-linecap="round"/><rect x="104" y="214" width="16" height="22" rx="3" fill="#bbb" ${ol} transform="rotate(-18 112 225)"/><rect x="132" y="206" width="16" height="22" rx="3" fill="#e0262c" ${ol} transform="rotate(-18 140 217)"/>`,
    neck(s), head(s),
    `<circle cx="104" cy="148" r="4" fill="#3a2a1a" opacity="0.5"/><circle cx="150" cy="140" r="3" fill="#3a2a1a" opacity="0.5"/>`,
    eyes("spiral"), brows("up"), nose(s), mouth("grin"),
    `<path d="M 70 92 C 68 28 188 28 186 92 L 190 100 L 66 100 Z" fill="#f4c20d" ${ol}/><path d="M 118 36 L 138 36 L 138 92 L 118 92 Z" fill="#e0a80a" ${ol}/><path d="M 84 50 L 172 88 M 172 50 L 84 88" stroke="#cfcfd6" stroke-width="9" stroke-linecap="round"/><path d="M 84 50 L 172 88 M 172 50 L 84 88" stroke="#8a8a96" stroke-width="2" stroke-dasharray="3 4"/>`,
    `<path d="M 198 120 l 10 -14 l 2 12 l 12 -6 l -8 14 Z" fill="#ffd34a" ${ol}/><path d="M 52 100 l -10 -14 l -2 12 l -12 -6 l 8 14 Z" fill="#ffd34a" ${ol}/>`,
  ]);
};

C["youtube-black-belt-kishore"] = () => {
  const s = SKIN.tan;
  return bag([
    shoulders("#f2f2f2"), `<path d="M 96 182 L 128 232 L 160 182 L 160 196 L 128 246 L 96 196 Z" fill="#dcdcdc" ${ol}/><path d="M 60 226 Q 128 250 196 226 L 196 244 Q 128 266 60 244 Z" fill="#1c1c24" ${ol}/><path d="M 128 240 L 108 256 M 128 240 L 150 256" stroke="#1c1c24" stroke-width="8" stroke-linecap="round"/>`,
    `<circle cx="38" cy="200" r="20" fill="${s[0]}" ${ol}/><path d="M 28 194 L 48 194 M 28 202 L 48 202" stroke="${s[1]}" stroke-width="2"/><circle cx="218" cy="200" r="20" fill="${s[0]}" ${ol}/><path d="M 208 194 L 228 194 M 208 202 L 228 202" stroke="${s[1]}" stroke-width="2"/>`,
    neck(s), head(s),
    `<path d="M 78 96 C 72 56 100 40 128 40 C 160 40 184 56 178 96 C 172 76 160 62 128 62 C 98 62 84 76 78 96 Z" fill="#1c1410" ${ol}/>`,
    eyes("wide"), brows("angry"), nose(s), mouth("shout"),
    `<rect x="72" y="70" width="112" height="18" rx="8" fill="#fff" ${ol}/><path d="M 184 78 L 206 70 M 184 80 L 208 86" stroke="#fff" stroke-width="7" stroke-linecap="round"/><text x="128" y="84" font-family="Arial Black, Arial" font-size="12" font-weight="900" fill="#e0262c" text-anchor="middle">TUTORIAL</text>`,
  ]);
};

function svg(id) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256">\n${C[id]()}\n</svg>\n`;
}

async function main() {
  const dir = path.join(__dirname, "..", "art", "zombie-fictional");
  fs.mkdirSync(dir, { recursive: true });
  const outPng = process.argv[2] || "/workspace/zombie-art/fictional-png";
  fs.mkdirSync(outPng, { recursive: true });
  const ids = Object.keys(C);
  for (const id of ids) fs.writeFileSync(path.join(dir, `${id}.svg`), svg(id));
  const puppeteer = require("puppeteer-core");
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome-stable", headless: "new", args: ["--no-sandbox", "--disable-gpu"] });
  const page = await browser.newPage();
  await page.setViewport({ width: 512, height: 512, deviceScaleFactor: 1 });
  for (const id of ids) {
    await page.setContent(`<html><body style="margin:0;background:transparent"><div style="width:512px;height:512px">${svg(id).replace('width="256" height="256"', 'width="512" height="512"')}</div></body></html>`);
    await page.screenshot({ path: path.join(outPng, `${id}.png`), omitBackground: true, clip: { x: 0, y: 0, width: 512, height: 512 } });
  }
  await browser.close();
  console.log(ids.length, "portraits ->", dir, "and", outPng);
}
main().catch((e) => { console.error(e); process.exit(1); });
