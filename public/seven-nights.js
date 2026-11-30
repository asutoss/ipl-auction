/**
 * Seven Nights: the night-by-night reveal for a gauntlet finale.
 * Pure HTML builders. The app owns the clock (which night is showing) and
 * wires the buttons; this file only turns a finale result into markup.
 *
 * A finale result has: beats[] (one per night, boss last) with per-team rows
 * { team, pass, damage, hp, lost, alive, out }, positions[] (final ranking
 * with startHp / hp / alive / survived / fellAt) and the deck.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.IplSevenNights = factory();
})(typeof self !== "undefined" ? self : this, function () {
  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function nightCount(t) {
    return t && Array.isArray(t.beats) ? t.beats.length : 0;
  }

  /** Where every team stands after `shown` nights have been revealed. */
  function standingsAfter(t, shown, squadSize) {
    const out = new Map();
    const start = new Map((t.positions || []).map((p) => [p.name, p]));
    for (const [name, p] of start) {
      out.set(name, {
        name,
        startHp: p.startHp,
        hp: p.startHp,
        alive: squadSize,
        out: false,
        fellOn: null,
        row: null,
        prevHp: p.startHp,
        cleared: 0,
      });
    }
    const n = Math.min(shown, nightCount(t));
    for (let i = 0; i < n; i++) {
      const beat = t.beats[i];
      const seen = new Set();
      for (const row of beat.results || []) {
        const s = out.get(row.team);
        if (!s) continue;
        seen.add(row.team);
        s.prevHp = s.hp;
        s.hp = row.hp;
        s.alive = row.alive;
        s.cleared += row.pass ? 1 : 0;
        s.row = i === n - 1 ? row : null;
        if (row.out && s.fellOn == null) {
          s.out = true;
          s.fellOn = i;
        }
      }
      for (const s of out.values()) if (!seen.has(s.name) && i === n - 1) s.row = null;
    }
    return out;
  }

  function fallenThrough(t, shown) {
    const list = [];
    for (let i = 0; i < Math.min(shown, nightCount(t)); i++) {
      for (const row of t.beats[i].results || []) {
        if (row.lost) list.push({ night: i + 1, team: row.team, name: row.lost.name, id: row.lost.id });
      }
    }
    return list;
  }

  function hpPct(hp, startHp) {
    const base = Math.max(1, Number(startHp) || 100);
    return Math.max(0, Math.min(100, Math.round((Number(hp) / base) * 100)));
  }

  function aliveDots(alive, size) {
    let html = "";
    for (let i = 0; i < size; i++) html += `<i class="${i < alive ? "on" : "off"}"></i>`;
    return `<span class="nights-dots" aria-label="${alive} of ${size} alive">${html}</span>`;
  }

  function progressHtml(t, shown) {
    const n = nightCount(t);
    let html = "";
    for (let i = 0; i < n; i++) {
      const boss = t.beats[i].type === "boss";
      html += `<i class="${i < shown ? "done" : ""}${i === shown - 1 ? " now" : ""}${boss ? " boss" : ""}" title="Night ${i + 1}"></i>`;
    }
    return `<div class="nights-progress" role="img" aria-label="Night ${Math.max(1, shown)} of ${n}">${html}</div>`;
  }

  /**
   * One night: the card that came up, then every camp's HP, survivors and who it cost them.
   * ctx: { t, shown, teams: [{name,color,text}], squadSize, mark(team), canSkip }
   */
  function nightHtml(ctx) {
    const { t, shown, teams, squadSize } = ctx;
    const n = nightCount(t);
    const beat = t.beats[shown - 1];
    const stand = standingsAfter(t, shown, squadSize);
    const boss = beat.type === "boss";
    const rows = teams.map((team) => {
      const s = stand.get(team.name);
      if (!s) return "";
      const row = s.row;
      const wasOut = s.out && s.fellOn < shown - 1;
      let chip = "";
      let cls = "";
      if (wasOut) {
        cls = "is-dead";
        chip = `<span class="nights-chip dead">Overrun · night ${s.fellOn + 1}</span>`;
      } else if (row && row.out) {
        cls = "is-dead is-fell";
        chip = `<span class="nights-chip dead">Overrun</span>`;
      } else if (row && row.pass) {
        cls = "is-held";
        chip = `<span class="nights-chip held">Held</span>`;
      } else if (row) {
        cls = "is-hit";
        chip = `<span class="nights-chip hit">-${row.damage} HP</span>`;
      }
      const lost = row && row.lost ? `<p class="nights-lost"><span class="skull-glyph" aria-hidden="true">&#9760;</span> ${row.lost.fate ? `${esc(row.lost.name)} ${esc(row.lost.fate)}` : `Lost ${esc(row.lost.name)}`}</p>` : "";
      const to = hpPct(s.hp, s.startHp);
      const from = wasOut ? 0 : (ctx.settled ? to : hpPct(s.prevHp, s.startHp));
      return `<li class="nights-row ${cls}" data-team-name="${esc(team.name)}" tabindex="0" role="button" style="--c:${esc(team.text || team.color || "#ff7a1a")}">
        <div class="nights-row-head">${ctx.mark ? ctx.mark(team) : ""}<span class="nights-team">${esc(team.name)}</span>${chip}</div>
        <div class="nights-hp" aria-label="${s.hp} HP"><i style="width:${from}%" data-to="${to}"></i><b>${s.hp} HP</b></div>
        <div class="nights-row-foot">${aliveDots(s.alive, squadSize)}${lost}</div>
      </li>`;
    }).join("");
    const fallen = fallenThrough(t, shown);
    const fallenHtml = fallen.length
      ? `<div class="nights-fallen"><p class="kicker">Fallen so far</p><ul>${fallen.map((f) => `<li><span>N${f.night}</span> ${esc(f.name)} <small>${esc(f.team)}</small></li>`).join("")}</ul></div>`
      : "";
    const last = shown >= n;
    return `<section class="nights panel${boss ? " is-boss" : ""}" aria-live="polite" data-scene="${boss ? "boss" : "night"}" data-scenario="${esc(beat.scenario.id || "")}" data-night="${shown}">
      ${progressHtml(t, shown)}
      <p class="kicker nights-kicker">${boss ? "Final night" : `Night ${shown} of ${n}`}</p>
      <h2 class="nights-title">${esc(beat.scenario.name)}</h2>
      <p class="nights-text">${esc(beat.scenario.text || "")}</p>
      <p class="nights-threat">Threat <strong>${esc(beat.scenario.difficulty)}</strong></p>
      <ul class="nights-teams">${rows}</ul>
      ${fallenHtml}
      <div class="actions nights-actions">
        <button class="btn" type="button" id="nights-next">${last ? "See who made it" : (shown + 1 >= n && t.beats[n - 1].type === "boss" ? "Face the horde" : "Next night")}</button>
        ${last ? "" : `<button class="btn secondary" type="button" id="nights-skip">Skip to results</button>`}
      </div>
    </section>`;
  }

  /** The opening card, before night one. */
  function introHtml(ctx) {
    const { t } = ctx;
    const n = nightCount(t);
    return `<section class="nights panel nights-intro" data-scene="intro">
      <p class="kicker">The squads are set</p>
      <h2 class="nights-title">The ${n === 7 ? "Seven" : n} Nights</h2>
      <p class="nights-text">Every camp faces the same horde, one night at a time. HP is what you can lose. Lose every survivor, or all your HP, and the camp is overrun.</p>
      <div class="actions nights-actions">
        <button class="btn" type="button" id="nights-next">Begin night one</button>
        <button class="btn secondary" type="button" id="nights-skip">Skip to results</button>
      </div>
    </section>`;
  }

  function finishText(p, n) {
    if (p.survived) return `Survived · ${p.hp} HP · ${p.alive} alive`;
    if (p.eliminated) return p.title || "Never made it to the gate";
    return `Overrun on night ${(p.fellAt != null ? p.fellAt : 0) + 1} of ${n}`;
  }

  /** The ranking after the last night. ctx: { t, teams, squadSize, mark(team), champion } */
  function finalHtml(ctx) {
    const { t, squadSize } = ctx;
    const n = nightCount(t);
    const byName = new Map(ctx.teams.map((x) => [x.name, x]));
    const champ = (t.positions || [])[0];
    const survivors = (t.positions || []).filter((p) => p.survived);
    const rows = (t.positions || []).map((p) => {
      const team = byName.get(p.name) || { name: p.name, color: p.color, text: p.text };
      const cls = p.survived ? "is-held" : "is-dead";
      const dead = (p.lost || []).length;
      return `<li class="nights-rank ${cls}" data-team-name="${esc(p.name)}" tabindex="0" role="button" style="--c:${esc(team.text || team.color || "#ff7a1a")}">
        <span class="nights-pos">${p.position}</span>
        <div class="nights-rank-body">
          <div class="nights-row-head">${ctx.mark ? ctx.mark(team) : ""}<span class="nights-team">${esc(p.name)}</span></div>
          <p class="nights-rank-line">${esc(finishText(p, n))}</p>
          <div class="nights-hp"><i style="width:${p.survived ? hpPct(p.hp, p.startHp) : 0}%"></i><b>${p.survived ? `${p.hp} HP` : "0 HP"}</b></div>
          <div class="nights-row-foot">${aliveDots(p.alive || 0, squadSize)}<span class="nights-casualties">${dead ? `${dead} lost` : "no losses"}</span></div>
        </div>
      </li>`;
    }).join("");
    const heroName = champ ? esc(champ.name) : "";
    const hero = survivors.length
      ? `<div class="nights-hero" data-team-name="${heroName}" style="--c:${esc((champ && (champ.text || champ.color)) || "#ff7a1a")}">
          <p class="kicker">${survivors.length === 1 ? "Last camp standing" : `${survivors.length} camps saw the dawn`}</p>
          <h2>${heroName}</h2>
          <p class="nights-text">${esc(finishText(champ, n))}</p>
        </div>`
      : `<div class="nights-hero is-wipe">
          <p class="kicker">No dawn</p>
          <h2>Every camp fell</h2>
          <p class="nights-text">${esc(champ ? `${champ.name} lasted longest.` : "")}</p>
        </div>`;
    const total = (t.positions || []).reduce((s, p) => s + (p.lost || []).length, 0);
    return `<section class="nights panel nights-final" data-scene="final" data-dawn="${survivors.length ? "1" : "0"}">
      ${hero}
      <p class="nights-sum">${total} survivor${total === 1 ? "" : "s"} lost across ${n} nights</p>
      <ol class="nights-ranking">${rows}</ol>
      <div class="actions nights-actions">
        <button class="btn secondary" type="button" id="nights-replay">Replay the nights</button>
      </div>
      <p class="lede results-hint">Tap a camp to see its squad.</p>
    </section>`;
  }

  return { nightCount, standingsAfter, fallenThrough, nightHtml, introHtml, finalHtml, hpPct, finishText };
});
