/**
 * Finale resolvers. A pack's manifest names a resolver (finale.resolver); the
 * room calls resolve() once the auction, captains and boosters are done.
 *
 * ipl-tournament wraps the existing ball-by-ball league. Gauntlet and
 * scorecard resolvers join this registry as packs need them.
 */
const { simulateTournament } = require("../simulate");
const gauntlet = require("./gauntlet");
const scorecard = require("./scorecard");

const RESOLVERS = {
  "ipl-tournament": {
    family: "tournament",
    resolve(teams, seed, opts) {
      return simulateTournament(teams, seed, { mode: opts && opts.mode });
    },
  },
  gauntlet: gauntlet.resolver,
  scorecard: scorecard.resolver,
};

function getResolver(id) {
  const r = RESOLVERS[id];
  if (!r) throw new Error(`Unknown finale resolver: ${id}`);
  return r;
}

module.exports = { getResolver, RESOLVERS };
