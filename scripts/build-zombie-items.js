#!/usr/bin/env node
/**
 * Builds packs/zombie/items.json: 80 survivors with five stats each.
 * Deterministic: the same table always gives the same stats.
 *
 * Each row is [id, name, role, tier (1 to 5), signature stats (extra strengths)].
 * Tier sets the survivor's best stat; the role sets which stat that is; signature
 * stats are strengths outside the role (a Fighter who is also very tough, say).
 * Tier 5 survivors are marquee lots.
 */
const fs = require("fs");
const path = require("path");

const STATS = ["combat", "stealth", "medic", "tech", "grit"];
const PRIMARY = { FGT: "combat", SCT: "stealth", MED: "medic", ENG: "tech" };
const SECOND = { FGT: "grit", SCT: "combat", MED: "grit", ENG: "stealth" };
const TOP = { 1: 58, 2: 67, 3: 76, 4: 85, 5: 93 };

const PEOPLE = [
  ["dwayne-johnson", "Dwayne Johnson", "FGT", 5, []],
  ["jackie-chan", "Jackie Chan", "FGT", 5, ["stealth"]],
  ["arnold-schwarzenegger", "Arnold Schwarzenegger", "FGT", 5, ["grit"]],
  ["keanu-reeves", "Keanu Reeves", "FGT", 4, ["grit", "stealth"]],
  ["mike-tyson", "Mike Tyson", "FGT", 5, []],
  ["bruce-lee", "Bruce Lee", "FGT", 5, ["stealth"]],
  ["jason-statham", "Jason Statham", "FGT", 4, ["stealth"]],
  ["vin-diesel", "Vin Diesel", "FGT", 4, ["tech"]],
  ["sunny-deol", "Sunny Deol", "FGT", 4, []],
  ["rajinikanth", "Rajinikanth", "FGT", 4, ["grit"]],
  ["vidyut-jammwal", "Vidyut Jammwal", "FGT", 4, ["stealth"]],
  ["tiger-shroff", "Tiger Shroff", "FGT", 3, ["stealth"]],
  ["khabib-nurmagomedov", "Khabib Nurmagomedov", "FGT", 5, ["grit"]],
  ["sylvester-stallone", "Sylvester Stallone", "FGT", 4, []],
  ["donnie-yen", "Donnie Yen", "FGT", 4, ["stealth"]],
  ["gerard-butler", "Gerard Butler", "FGT", 3, ["grit"]],
  ["tom-cruise", "Tom Cruise", "SCT", 5, ["grit"]],
  ["usain-bolt", "Usain Bolt", "SCT", 5, []],
  ["neeraj-chopra", "Neeraj Chopra", "SCT", 4, ["grit"]],
  ["lionel-messi", "Lionel Messi", "SCT", 5, []],
  ["cristiano-ronaldo", "Cristiano Ronaldo", "SCT", 4, ["grit"]],
  ["simone-biles", "Simone Biles", "SCT", 5, ["grit"]],
  ["hrithik-roshan", "Hrithik Roshan", "SCT", 4, ["combat"]],
  ["ranveer-singh", "Ranveer Singh", "SCT", 3, ["grit"]],
  ["akshay-kumar", "Akshay Kumar", "SCT", 4, ["combat"]],
  ["mirabai-chanu", "Mirabai Chanu", "SCT", 3, ["grit"]],
  ["pv-sindhu", "PV Sindhu", "SCT", 3, ["grit"]],
  ["eliud-kipchoge", "Eliud Kipchoge", "SCT", 5, ["grit"]],
  ["daniel-craig", "Daniel Craig", "SCT", 4, ["combat"]],
  ["allu-arjun", "Allu Arjun", "SCT", 3, ["combat"]],
  ["sonu-sood", "Sonu Sood", "MED", 4, ["grit", "combat"]],
  ["boman-irani", "Boman Irani", "MED", 3, []],
  ["hugh-laurie", "Hugh Laurie", "MED", 4, ["tech"]],
  ["sanjay-gupta", "Dr Sanjay Gupta", "MED", 4, []],
  ["devi-shetty", "Dr Devi Shetty", "MED", 5, ["grit"]],
  ["naresh-trehan", "Dr Naresh Trehan", "MED", 4, ["tech"]],
  ["anupam-kher", "Anupam Kher", "MED", 3, ["grit"]],
  ["sushmita-sen", "Sushmita Sen", "MED", 3, ["grit"]],
  ["priyanka-chopra", "Priyanka Chopra", "MED", 3, ["grit"]],
  ["shah-rukh-khan", "Shah Rukh Khan", "MED", 4, ["grit"]],
  ["elon-musk", "Elon Musk", "ENG", 5, []],
  ["robert-downey-jr", "Robert Downey Jr", "ENG", 4, ["combat"]],
  ["bill-gates", "Bill Gates", "ENG", 5, ["medic"]],
  ["ratan-tata", "Ratan Tata", "ENG", 4, ["grit"]],
  ["sundar-pichai", "Sundar Pichai", "ENG", 4, []],
  ["satya-nadella", "Satya Nadella", "ENG", 4, []],
  ["mark-zuckerberg", "Mark Zuckerberg", "ENG", 3, ["stealth"]],
  ["mark-rober", "Mark Rober", "ENG", 4, ["grit"]],
  ["marques-brownlee", "Marques Brownlee", "ENG", 3, []],
  ["aamir-khan", "Aamir Khan", "ENG", 3, ["grit"]],
  ["narayana-murthy", "Narayana Murthy", "ENG", 4, []],
  ["neil-degrasse-tyson", "Neil deGrasse Tyson", "ENG", 3, ["medic"]],
  ["jeff-bezos", "Jeff Bezos", "ENG", 4, ["grit"]],
  ["steve-wozniak", "Steve Wozniak", "ENG", 4, ["stealth"]],
  ["mrbeast", "MrBeast", "DRF", 4, ["grit", "tech"]],
  ["carryminati", "CarryMinati", "DRF", 3, ["tech"]],
  ["bhuvan-bam", "Bhuvan Bam", "DRF", 2, ["stealth"]],
  ["zakir-khan", "Zakir Khan", "DRF", 2, ["grit"]],
  ["kapil-sharma", "Kapil Sharma", "DRF", 3, ["grit"]],
  ["johnny-depp", "Johnny Depp", "DRF", 3, ["stealth"]],
  ["will-smith", "Will Smith", "DRF", 4, ["combat"]],
  ["gordon-ramsay", "Gordon Ramsay", "DRF", 3, ["combat", "grit"]],
  ["danny-devito", "Danny DeVito", "DRF", 2, ["stealth"]],
  ["snoop-dogg", "Snoop Dogg", "DRF", 3, ["stealth"]],
  ["eminem", "Eminem", "DRF", 3, ["grit"]],
  ["ryan-reynolds", "Ryan Reynolds", "DRF", 3, ["combat"]],
  ["gal-gadot", "Gal Gadot", "DRF", 4, ["combat"]],
  ["pedro-pascal", "Pedro Pascal", "DRF", 3, ["combat"]],
  ["nawazuddin-siddiqui", "Nawazuddin Siddiqui", "DRF", 4, ["stealth"]],
  ["pankaj-tripathi", "Pankaj Tripathi", "DRF", 3, ["medic"]],
  ["diljit-dosanjh", "Diljit Dosanjh", "DRF", 3, ["grit"]],
  ["bear-grylls", "Bear Grylls", "DRF", 5, ["stealth", "grit", "medic"]],
  ["ranbir-kapoor", "Ranbir Kapoor", "DRF", 3, ["stealth"]],
  ["deepika-padukone", "Deepika Padukone", "DRF", 3, ["grit"]],
  ["rowan-atkinson", "Rowan Atkinson", "DRF", 3, ["tech"]],
  ["jim-carrey", "Jim Carrey", "DRF", 3, ["stealth"]],
  ["tom-hanks", "Tom Hanks", "DRF", 4, ["medic", "grit"]],
  ["paresh-rawal", "Paresh Rawal", "DRF", 3, ["tech"]],
  ["rajpal-yadav", "Rajpal Yadav", "DRF", 2, ["stealth"]],
  ["hugh-jackman", "Hugh Jackman", "DRF", 4, ["combat"]],
];

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (n) => Math.max(15, Math.min(97, Math.round(n)));

function statsFor(id, role, tier, sig) {
  const r = rng(hash(id));
  const top = TOP[tier] + Math.round((r() - 0.5) * 6);
  const out = {};
  if (role === "DRF") {
    // Drifters have no specialty: every stat sits in a narrow band, grit leads.
    for (const s of STATS) out[s] = clamp(top - 20 + (r() - 0.5) * 12);
    out.grit = clamp(top - 8 + (r() - 0.5) * 6);
    for (const s of sig) out[s] = clamp(top - 4 + (r() - 0.5) * 4);
    return out;
  }
  for (const s of STATS) out[s] = clamp(top - 44 + r() * 20);
  out[PRIMARY[role]] = clamp(top);
  out[SECOND[role]] = clamp(top - 16 + (r() - 0.5) * 6);
  for (const s of sig) if (s !== PRIMARY[role]) out[s] = clamp(Math.max(out[s], top - 10 + (r() - 0.5) * 6));
  return out;
}

const players = PEOPLE.map(([id, name, role, tier, sig]) => ({
  id,
  name,
  role,
  marquee: tier === 5,
  stats: statsFor(id, role, tier, sig),
  photo: `/packs/zombie/${id}.webp`,
}));

const ids = new Set(players.map((p) => p.id));
if (ids.size !== players.length) throw new Error("duplicate id");
const out = {
  meta: {
    ratingsNote: "Survivor stats (0-100) are made-up game-balance numbers, not real abilities. Every name is a real public figure used for fun in a private friends game.",
    updated: "2026-11",
  },
  players,
};
const file = path.join(__dirname, "..", "packs", "zombie", "items.json");
fs.writeFileSync(file, JSON.stringify(out, null, 1) + "\n");
const counts = players.reduce((m, p) => ((m[p.role] = (m[p.role] || 0) + 1), m), {});
console.log(players.length, "survivors", counts, "marquee", players.filter((p) => p.marquee).length);
