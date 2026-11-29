/**
 * Scorecard: the beat-by-beat reveal for a scorecard finale (Movie Cast).
 * Pure HTML builders, same shape as Seven Nights: the app owns the clock (which
 * reveal is showing) and wires the buttons; this file only turns a finale result
 * into markup.
 *
 * A finale result has: genre { name, text, weights }, beats[] (opening Friday,
 * the critics, the weekend, the final gross) with per-team rows
 * { team, value, display, pct, rank, event, verdict, detail }, and positions[]
 * (final ranking with gross, rating, verdict).
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.IplScorecard = factory();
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

  const NEXT = ["Read the reviews", "Count the weekend", "See the final gross", "See the ranking"];

  function progressHtml(t, shown) {
    const n = nightCount(t);
    let html = "";
    for (let i = 0; i < n; i++) {
      html += `<i class="${i < shown ? "done" : ""}${i === shown - 1 ? " now" : ""}" title="${esc(t.beats[i].title)}"></i>`;
    }
    return `<div class="nights-progress" role="img" aria-label="Reveal ${Math.max(1, shown)} of ${n}">${html}</div>`;
  }

  function statName(ctx, id) {
    const def = (ctx.stats || []).find((s) => s.id === id);
    return def ? def.label : id;
  }

  function genreCard(ctx) {
    const g = ctx.t.genre || {};
    const weights = Object.entries(g.weights || {}).sort((a, b) => b[1] - a[1]);
    const top = weights.filter(([, w]) => w >= (weights[0] ? weights[0][1] : 0)).map(([id]) => statName(ctx, id));
    const rest = weights.filter(([, w]) => weights[0] && w < weights[0][1]).map(([id]) => statName(ctx, id));
    return `<div class="sc-genre">
      <p class="kicker">This week's genre</p>
      <h3 class="sc-genre-name">${esc(g.name)}</h3>
      <p class="nights-text">${esc(g.text)}</p>
      <p class="sc-counts"><strong>Counts most:</strong> ${esc(top.join(" · "))}${rest.length ? ` <span>Also: ${esc(rest.join(" · "))}</span>` : ""}</p>
    </div>`;
  }

  function eventHtml(ev) {
    if (!ev) return "";
    return `<p class="sc-event is-${esc(ev.tone || "good")}"><strong>${esc(ev.name)}</strong>${ev.text ? ` <span>${esc(ev.text)}</span>` : ""}</p>`;
  }

  /** One reveal: every film's number for this beat, ranked. */
  function nightHtml(ctx) {
    const { t, shown, teams } = ctx;
    const n = nightCount(t);
    const beat = t.beats[shown - 1];
    const byName = new Map(teams.map((x) => [x.name, x]));
    const rows = [...(beat.results || [])].sort((a, b) => a.rank - b.rank).map((r) => {
      const team = byName.get(r.team) || { name: r.team };
      const to = Math.max(2, Math.min(100, Number(r.pct) || 0));
      const from = ctx.settled ? to : 0;
      const chip = beat.type === "verdict" && r.verdict
        ? `<span class="nights-chip ${r.rank === 1 ? "held" : "hit"}">${esc(r.verdict)}</span>`
        : `<span class="nights-chip ${r.rank === 1 ? "held" : "hit"}">#${r.rank}</span>`;
      return `<li class="nights-row sc-row ${r.rank === 1 ? "is-held" : ""}" data-team-name="${esc(r.team)}" tabindex="0" role="button" style="--c:${esc(team.text || team.color || "#e9b949")}">
        <div class="nights-row-head">${ctx.mark ? ctx.mark(team) : ""}<span class="nights-team">${esc(r.team)}</span>${chip}</div>
        <div class="nights-hp" aria-label="${esc(r.display)}"><i style="width:${from}%" data-to="${to}"></i><b>${esc(r.display)}</b></div>
        ${r.detail ? `<p class="sc-detail">${esc(r.detail)}</p>` : ""}
        ${r.note ? `<p class="sc-detail">${esc(r.note)}</p>` : ""}
        ${eventHtml(r.event)}
      </li>`;
    }).join("");
    const last = shown >= n;
    return `<section class="nights panel sc-beat sc-${esc(beat.type)}${last ? " is-boss" : ""}" aria-live="polite">
      ${progressHtml(t, shown)}
      <p class="kicker nights-kicker">${last ? "The verdict" : `Reveal ${shown} of ${n}`}</p>
      <h2 class="nights-title">${esc(beat.title)}</h2>
      <p class="nights-text">${esc(beat.text || "")}</p>
      <ul class="nights-teams">${rows}</ul>
      <div class="actions nights-actions">
        <button class="btn" type="button" id="nights-next">${esc(NEXT[Math.min(shown - 1, NEXT.length - 1)])}</button>
        ${last ? "" : `<button class="btn secondary" type="button" id="nights-skip">Skip to results</button>`}
      </div>
    </section>`;
  }

  /** The opening card, before the first reveal: tonight's genre. */
  function introHtml(ctx) {
    return `<section class="nights panel nights-intro sc-intro">
      <p class="kicker">The casts are locked</p>
      <h2 class="nights-title">Release Weekend</h2>
      <p class="nights-text">Every studio's film opens the same weekend, under the same genre. Opening Friday, the critics, the weekend and the final gross decide who made the hit.</p>
      ${genreCard(ctx)}
      <div class="actions nights-actions">
        <button class="btn" type="button" id="nights-next">Open the film</button>
        <button class="btn secondary" type="button" id="nights-skip">Skip to results</button>
      </div>
    </section>`;
  }

  /** The ranking after the last reveal. */
  function finalHtml(ctx) {
    const { t } = ctx;
    const byName = new Map(ctx.teams.map((x) => [x.name, x]));
    const champ = (t.positions || [])[0];
    const topGross = Math.max(1, ...(t.positions || []).map((p) => Number(p.gross) || 0));
    const rows = (t.positions || []).map((p) => {
      const team = byName.get(p.name) || { name: p.name, color: p.color, text: p.text };
      const pct = Math.max(2, Math.round(((Number(p.gross) || 0) / topGross) * 100));
      return `<li class="nights-rank ${p.position === 1 ? "is-held" : ""}" data-team-name="${esc(p.name)}" tabindex="0" role="button" style="--c:${esc(team.text || team.color || "#e9b949")}">
        <span class="nights-pos">${p.position}</span>
        <div class="nights-rank-body">
          <div class="nights-row-head">${ctx.mark ? ctx.mark(team) : ""}<span class="nights-team">${esc(p.name)}</span></div>
          <p class="nights-rank-line">${esc(p.verdict || "")} · ${Number(p.rating || 0).toFixed(1)}/10 critics</p>
          <div class="nights-hp"><i style="width:${pct}%"></i><b>${esc(p.gross)} cr</b></div>
          ${p.event ? `<div class="nights-row-foot">${eventHtml(p.event)}</div>` : ""}
        </div>
      </li>`;
    }).join("");
    const g = t.genre || {};
    const hero = champ
      ? `<div class="nights-hero" data-team-name="${esc(champ.name)}" style="--c:${esc(champ.text || champ.color || "#e9b949")}">
          <p class="kicker">Top grosser · ${esc(g.name || "")}</p>
          <h2>${esc(champ.name)}</h2>
          <p class="nights-text">${esc(champ.verdict || "")} · ${esc(champ.gross)} cr</p>
        </div>`
      : "";
    return `<section class="nights panel nights-final sc-final">
      ${hero}
      <p class="nights-sum">${esc(g.name || "")} · opening Friday to final gross</p>
      <ol class="nights-ranking">${rows}</ol>
      <div class="actions nights-actions">
        <button class="btn secondary" type="button" id="nights-replay">Replay the reveal</button>
      </div>
      <p class="lede results-hint">Tap a studio to see its cast.</p>
    </section>`;
  }

  return { nightCount, nightHtml, introHtml, finalHtml, genreCard };
});
