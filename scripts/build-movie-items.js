#!/usr/bin/env node
/**
 * Builds packs/movie/items.json: the Movie Cast starter pool with five stats each.
 * Deterministic: the same table always gives the same stats.
 *
 * This table IS the cast list. To swap someone, edit their row (or add one), run
 *   node scripts/build-movie-items.js
 * and add a photo (see packs/movie/README.md). Nothing else needs to change.
 *
 * Each row is [id, name, role, tier (1 to 5), signature stats, industry].
 * Tier sets the actor's best stat; the role sets which stat that is; signature
 * stats are extra strengths outside the role. Tier 5 actors are marquee lots.
 *
 * QUIRKY (below) holds the "bad on purpose" meme picks and the unhinged wildcards. Their
 * stats are written by hand (low acting, odd strengths) and each has a one-line blurb.
 * kind "bad" gets the "Meme pick" tag, kind "unhinged" the "Unhinged" tag. Keep the jokes
 * on screen work and public personas only.
 * Stats are made-up game-balance numbers, not real measures of anyone.
 */
const fs = require("fs");
const path = require("path");

const STATS = ["star", "acting", "action", "comedy", "boxoffice"];
const PRIMARY = { LED: "star", COL: "acting", VIL: "acting", CMD: "comedy", SUP: "acting" };
const SECOND = { LED: "boxoffice", COL: "star", VIL: "action", CMD: "boxoffice", SUP: "comedy" };
const TOP = { 1: 58, 2: 67, 3: 76, 4: 85, 5: 93 };

const YT = "YouTube", NET = "Internet";
const BW = "Bollywood", TL = "Tollywood", KD = "Sandalwood", KW = "Kollywood", ML = "Mollywood", HW = "Hollywood";
const PEOPLE = [
  // Lead
  ["shah-rukh-khan", "Shah Rukh Khan", "LED", 5, ["acting", "comedy"], BW],
  ["aamir-khan", "Aamir Khan", "LED", 5, ["acting"], BW],
  ["hrithik-roshan", "Hrithik Roshan", "LED", 4, ["action"], BW],
  ["ranbir-kapoor", "Ranbir Kapoor", "LED", 4, ["acting"], BW],
  ["ranveer-singh", "Ranveer Singh", "LED", 4, ["comedy"], BW],
  ["akshay-kumar", "Akshay Kumar", "LED", 4, ["action", "comedy"], BW],
  ["rajinikanth", "Rajinikanth", "LED", 5, ["action"], KW],
  ["kamal-haasan", "Kamal Haasan", "LED", 5, ["acting", "comedy"], KW],
  ["yash", "Yash", "LED", 4, ["action"], KD],
  ["allu-arjun", "Allu Arjun", "LED", 4, ["action"], TL],
  ["jr-ntr", "Jr NTR", "LED", 4, ["action", "acting"], TL],
  ["mahesh-babu", "Mahesh Babu", "LED", 4, [], TL],
  ["rishab-shetty", "Rishab Shetty", "LED", 3, ["acting", "action"], KD],
  ["tom-cruise", "Tom Cruise", "LED", 5, ["action"], HW],
  ["leonardo-dicaprio", "Leonardo DiCaprio", "LED", 5, ["acting"], HW],
  ["robert-downey-jr", "Robert Downey Jr", "LED", 5, ["comedy", "action"], HW],
  // Co-lead
  ["deepika-padukone", "Deepika Padukone", "COL", 5, ["star"], BW],
  ["priyanka-chopra", "Priyanka Chopra", "COL", 4, ["action"], BW],
  ["alia-bhatt", "Alia Bhatt", "COL", 4, ["comedy"], BW],
  ["katrina-kaif", "Katrina Kaif", "COL", 3, ["action"], BW],
  ["rashmika-mandanna", "Rashmika Mandanna", "COL", 4, ["comedy", "boxoffice"], KD],
  ["samantha", "Samantha", "COL", 4, ["action"], TL],
  ["sai-pallavi", "Sai Pallavi", "COL", 3, [], TL],
  ["nayanthara", "Nayanthara", "COL", 4, ["boxoffice"], KW],
  ["anushka-shetty", "Anushka Shetty", "COL", 3, ["action"], TL],
  ["gal-gadot", "Gal Gadot", "COL", 4, ["action"], HW],
  ["scarlett-johansson", "Scarlett Johansson", "COL", 5, ["action"], HW],
  ["zendaya", "Zendaya", "COL", 4, [], HW],
  ["margot-robbie", "Margot Robbie", "COL", 4, ["comedy"], HW],
  ["emma-stone", "Emma Stone", "COL", 4, ["comedy"], HW],
  // Villain
  ["prakash-raj", "Prakash Raj", "VIL", 4, ["comedy"], KD],
  ["kichcha-sudeep", "Kichcha Sudeep", "VIL", 4, ["star", "action"], KD],
  ["nawazuddin-siddiqui", "Nawazuddin Siddiqui", "VIL", 4, [], BW],
  ["sanjay-dutt", "Sanjay Dutt", "VIL", 4, ["star", "action"], BW],
  ["bobby-deol", "Bobby Deol", "VIL", 3, ["action"], BW],
  ["vijay-sethupathi", "Vijay Sethupathi", "VIL", 4, ["comedy"], KW],
  ["saif-ali-khan", "Saif Ali Khan", "VIL", 3, ["comedy"], BW],
  ["joaquin-phoenix", "Joaquin Phoenix", "VIL", 4, [], HW],
  ["tom-hiddleston", "Tom Hiddleston", "VIL", 3, ["star"], HW],
  ["anthony-hopkins", "Anthony Hopkins", "VIL", 4, [], HW],
  // Comic relief
  ["kapil-sharma", "Kapil Sharma", "CMD", 4, ["star"], BW],
  ["rajpal-yadav", "Rajpal Yadav", "CMD", 3, ["acting"], BW],
  ["paresh-rawal", "Paresh Rawal", "CMD", 4, ["acting"], BW],
  ["johnny-lever", "Johnny Lever", "CMD", 4, ["star"], BW],
  ["brahmanandam", "Brahmanandam", "CMD", 4, ["boxoffice"], TL],
  ["sadhu-kokila", "Sadhu Kokila", "CMD", 3, ["acting"], KD],
  ["jim-carrey", "Jim Carrey", "CMD", 4, ["acting"], HW],
  ["rowan-atkinson", "Rowan Atkinson", "CMD", 4, ["boxoffice"], HW],
  ["jack-black", "Jack Black", "CMD", 3, ["boxoffice"], HW],
  ["kevin-hart", "Kevin Hart", "CMD", 4, ["boxoffice"], HW],
  // Supporting
  ["anupam-kher", "Anupam Kher", "SUP", 4, ["comedy"], BW],
  ["boman-irani", "Boman Irani", "SUP", 4, ["comedy"], BW],
  ["pankaj-tripathi", "Pankaj Tripathi", "SUP", 4, ["comedy"], BW],
  ["manoj-bajpayee", "Manoj Bajpayee", "SUP", 4, ["action"], BW],
  ["naseeruddin-shah", "Naseeruddin Shah", "SUP", 4, [], BW],
  ["anil-kapoor", "Anil Kapoor", "SUP", 4, ["action", "comedy"], BW],
  ["jackie-shroff", "Jackie Shroff", "SUP", 3, ["action", "star"], BW],
  ["mohanlal", "Mohanlal", "SUP", 5, ["action"], ML],
  ["mammootty", "Mammootty", "SUP", 4, [], ML],
  ["fahadh-faasil", "Fahadh Faasil", "SUP", 4, ["comedy"], ML],
  ["shiva-rajkumar", "Shiva Rajkumar", "SUP", 4, ["action", "star"], KD],
  ["morgan-freeman", "Morgan Freeman", "SUP", 4, [], HW],
  ["samuel-l-jackson", "Samuel L. Jackson", "SUP", 4, ["action", "boxoffice"], HW],
  ["tom-hanks", "Tom Hanks", "SUP", 5, ["comedy", "boxoffice"], HW],
  // Cameo (flex): balanced, can step into more than one role
  ["dwayne-johnson", "Dwayne Johnson", "CAM", 5, ["action", "boxoffice", "comedy"], HW],
  ["jackie-chan", "Jackie Chan", "CAM", 5, ["action", "comedy"], HW],
  ["arnold-schwarzenegger", "Arnold Schwarzenegger", "CAM", 4, ["action", "star"], HW],
  ["keanu-reeves", "Keanu Reeves", "CAM", 4, ["action"], HW],
  ["hugh-jackman", "Hugh Jackman", "CAM", 4, ["action", "star"], HW],
  ["ryan-reynolds", "Ryan Reynolds", "CAM", 4, ["comedy", "boxoffice"], HW],
  ["will-smith", "Will Smith", "CAM", 4, ["comedy", "star"], HW],
  ["johnny-depp", "Johnny Depp", "CAM", 4, ["acting", "star"], HW],
  ["sunny-deol", "Sunny Deol", "CAM", 3, ["action"], BW],
  ["diljit-dosanjh", "Diljit Dosanjh", "CAM", 3, ["comedy", "star"], BW],
  ["sonu-sood", "Sonu Sood", "CAM", 3, ["action"], BW],
  ["daniel-craig", "Daniel Craig", "CAM", 4, ["action"], HW],
];

// [id, name, role, kind, industry, [star, acting, action, comedy, boxoffice], blurb]
const QUIRKY = [
  // Bad on purpose: meme-famous screen work and YouTubers
  ["tommy-wiseau", "Tommy Wiseau", "CMD", "bad", HW, [45, 14, 18, 78, 20], "Wrote, directed and starred in The Room, the greatest worst film ever made. Oh hi, bargain."],
  ["nicolas-cage", "Nicolas Cage", "CAM", "bad", HW, [84, 55, 72, 70, 60], "About a hundred films and one acting volume: eleven. The bees scene is undefeated."],
  ["tusshar-kapoor", "Tusshar Kapoor", "CMD", "bad", BW, [45, 36, 28, 66, 52], "The silent Lucky of Golmaal: a whole comedy franchise without a single line."],
  ["uday-chopra", "Uday Chopra", "CMD", "bad", BW, [42, 34, 40, 60, 58], "Ali from Dhoom: the sidekick who outlasted every villain in the franchise."],
  ["kamaal-r-khan", "Kamaal R Khan", "VIL", "bad", BW, [40, 20, 22, 66, 8], "Starred in and directed Deshdrohi, a film remembered mostly as a meme."],
  ["himesh-reshammiya", "Himesh Reshammiya", "LED", "bad", BW, [62, 30, 28, 40, 48], "Composer turned leading man with Aap Ka Surroor. The cap and the nasal hook came too."],
  ["mrbeast", "MrBeast", "CAM", "bad", YT, [92, 18, 35, 52, 80], "Has never headlined a film, but would give the whole budget to the extras."],
  ["bhuvan-bam", "Bhuvan Bam", "CMD", "bad", YT, [60, 30, 20, 72, 50], "Plays mum, dad and the principal himself. The casting budget is zero."],
  ["carryminati", "CarryMinati", "VIL", "bad", YT, [70, 24, 30, 62, 52], "The roast king: every scene turns into a roast, whatever the script says."],
  ["ashish-chanchlani", "Ashish Chanchlani", "CMD", "bad", YT, [62, 34, 18, 76, 56], "Plays the whole sketch cast himself, from hero to hero's mother."],
  // Unhinged wildcards
  ["dhinchak-pooja", "Dhinchak Pooja", "CMD", "unhinged", NET, [58, 8, 8, 74, 12], "One song, Selfie Maine Leli Aaj, and the internet has never let it end."],
  ["taher-shah", "Taher Shah", "CAM", "unhinged", NET, [52, 10, 10, 62, 8], "Angel: a music video so earnest it travelled the world."],
  ["hindustani-bhau", "Hindustani Bhau", "VIL", "unhinged", NET, [48, 28, 52, 58, 20], "Bigg Boss contestant whose only stage direction is shout louder."],
  ["gordon-ramsay", "Gordon Ramsay", "VIL", "unhinged", NET, [78, 46, 40, 66, 38], "Will tell the director the scene is raw, then cook the craft services."],
  ["elon-musk", "Elon Musk", "CAM", "unhinged", NET, [90, 20, 20, 45, 55], "One Iron Man 2 cameo, and now he expects to rewrite the script on set."],
  ["the-great-khali", "The Great Khali", "VIL", "unhinged", HW, [52, 22, 85, 40, 30], "Plays the villain by standing in the doorway. Nobody argues."],
  ["mike-tyson", "Mike Tyson", "CAM", "unhinged", HW, [80, 35, 90, 55, 45], "The Hangover's tiger owner, and the only cameo who can punch through the fourth wall."],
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
  if (role === "CAM") {
    // Cameos have no specialty: every stat sits in a narrow band, star power leads.
    for (const s of STATS) out[s] = clamp(top - 20 + (r() - 0.5) * 12);
    out.star = clamp(top - 8 + (r() - 0.5) * 6);
    for (const s of sig) out[s] = clamp(top - 4 + (r() - 0.5) * 4);
    return out;
  }
  for (const s of STATS) out[s] = clamp(top - 44 + r() * 20);
  out[PRIMARY[role]] = clamp(top);
  out[SECOND[role]] = clamp(top - 16 + (r() - 0.5) * 6);
  for (const s of sig) if (s !== PRIMARY[role]) out[s] = clamp(Math.max(out[s], top - 10 + (r() - 0.5) * 6));
  return out;
}

const players = PEOPLE.map(([id, name, role, tier, sig, industry]) => ({
  id,
  name,
  role,
  marquee: tier === 5,
  country: industry,
  stats: statsFor(id, role, tier, sig),
  photo: `/packs/movie/${id}.webp`,
}));

for (const [id, name, role, kind, industry, st, blurb] of QUIRKY) {
  const [star, acting, action, comedy, boxoffice] = st;
  players.push({
    id,
    name,
    role,
    marquee: false,
    country: industry,
    stats: { star, acting, action, comedy, boxoffice },
    photo: `/packs/movie/${id}.webp`,
    blurb,
    ...(kind === "unhinged" ? { unhinged: true } : { tag: "Meme pick" }),
  });
}

const ids = new Set(players.map((p) => p.id));
if (ids.size !== players.length) throw new Error("duplicate id");
const out = {
  meta: {
    ratingsNote: "Actor stats (0-100) are made-up game-balance numbers, not real measures of anyone. Every name is a real public figure used for fun in a private friends game. Starter list: swap names via scripts/build-movie-items.js.",
    updated: "2026-11",
  },
  players,
};
const file = path.join(__dirname, "..", "packs", "movie", "items.json");
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, JSON.stringify(out, null, 1) + "\n");
const counts = players.reduce((m, p) => ((m[p.role] = (m[p.role] || 0) + 1), m), {});
console.log(players.length, "actors", counts, "marquee", players.filter((p) => p.marquee).length);
