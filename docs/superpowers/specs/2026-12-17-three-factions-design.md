# Three Powers — Human, Machine Intelligence and Tyranid Hive — Design

Date: 2026-12-17
Status: implemented; updated for first-contact requirement ("none should know about each other until meeting")

## Intent

Replace the ten-civilization starting roster of new EPOCH galaxies with a
three-power struggle: the Terran Union (humanity), one Machine Intelligence,
and one ravenous Hive in the spirit of Tyranids/Terminids. There are no
rebellions, breakaway states, crisis factions or god-spawned empires in a new
galaxy: the galaxy has these three powers and never gains a fourth. The Hive
is a full Tyranid-style threat, not just flavor.

## Goals

- Every fresh galaxy (`createNewGalaxy`) starts with exactly 3 factions:
  0 Terran Union (human), 1 Machine Intelligence, 2 The Great Hive.
- Three widely separated home star systems chosen by the existing graph-aware
  home sampler, using reserved names Sol, Arcturus and Vega.
- Initial diplomacy (first-contact requirement): all three powers begin
  unaware of one another in 2200. There are no relations, war records or
  opening Hive wars. A chain-only first-contact review creates a pair's
  relation once operating ports of both powers come within diplomatic range:
  Terran ↔ Machine start neutral with a recorded "First contact" event and can
  later open normal accords/rivalries; any first contact involving the Hive
  immediately opens war ("falls upon ... without warning or terms") with a
  WarRecord and Almanac entry. Until that meeting there is no trade,
  hostility, mobilization, relation display or War Room war between them.
  Pairwise contacts are independent: one pair may meet while another remains
  unaware.
- No new civilizations can ever appear in a chain galaxy: automatic
  independence foundings, occupation revolts, periphery breakaways, endgame
  crisis faction spawns, and the god tools "Spawn alien empire" / "Grant
  independence" are disabled. Occupations may still integrate or persist, but
  never rebel or break away.
- **Machine Intelligence**: "Cogitum Collective", Scientific disposition,
  developed homeworld, forced Machine Collective identity (elite/scientific
  machine card), normal diplomacy/trade/accord rules with the Terran Union.
  No human population.
- **The Great Hive** (full Tyranid):
  - Forced Hive Ascendancy identity with Swarm doctrine. The Hive card is a
    **closed card**: it uses exclusive hive card parts (registered for display
    and modifier computation but excluded from the legacy random origin/civic/
    trait pools) so old identity rolls stay bit-for-bit unchanged. Its derived
    modifiers hit the clamp caps for growth (1.5), garrison cap (1.4),
    aggression (1.5) and expansion (1.5), while keeping the Swarm doctrine's
    cheaper-but-weaker swarm trade-off.
  - Begins unaware like the other powers; on its first contact with a power
    it immediately falls upon them without warning. Once at war with a power
    it can never leave war: no truce, armistice, accord, trade, rivalry or
    neutrality involving the Hive. War exhaustion/stalemate reviews never end
    a war that includes the Hive; the Hive cannot receive or open trade.
  - **Devouring**: whenever the Hive captures an enemy system through ground
    battle, it devours 25% of the remaining **civilian** population (excluding
    the newly landed Hive garrison); the devoured population is added to
    `sim.civilianWarDeaths`, a dedicated event records the devouring, and a
    quarter of the devoured amount (kt) is produced as food in the captured
    system's operating port through the normal ledger `produce` path. If the
    system has no operating port, the population is still devoured with no
    stockpile gain. The capture summary event remains, with the devouring in
    its own event so stat lines and ledger stay consistent.
- All new galaxies are chain hyperlane-web galaxies; the old legacy
  `createSimulation` 160-star ten-civ behavior remains untouched for old
  saves/tests.
- Existing old saves load unchanged. In any `galaxy === "chain"` save, the
  no-new-foundings/crisis rules apply (an old ten-civ chain save keeps its
  existing ten factions but gains no more); hive-only rules apply to factions
  carrying the hive archetype.

## Non-goals

- Do not remove or rewrite the legacy `createSimulation` ten-civ galaxy, the
  legacy alien roster functions used by it, or old save formats.
- Do not add a new resource, new ship class, or full biological tech tree.
- Do not redesign the economy, war planner, or UI layout beyond copy,
  faction data, hidden god buttons, and the devouring capture effect.
- Do not make the Hive or Machine playable in a new sandbox mode; observer
  and existing god tools (other than founding buttons) continue to work.

## Approaches

1. **Flavor-only third faction** — keep normal diplomacy/wars and only rename
   the roster. Rejected: user chose the full Tyranid threat.
2. **Full Tyranid using existing systems plus two small targeted rules**
   *(chosen)* — reuse identity/doctrine modifiers for swarm growth/armies,
   gate diplomacy/war termination by a hive archetype, add one devouring
   effect on capture, and disable all automatic founding paths for chain
   galaxies. Lowest risk, preserves simulation determinism and legacy paths.
3. **Separate hive subsystem** — new biomass resource, brood production and
   custom AI. Rejected for scope: much larger change and higher regression
   risk for a single observer faction.

## Data and Simulation Contract

- Add optional `Faction.archetype?: "human" | "machine" | "hive"` (new chain
  factions set; old saves/factions leave it undefined). Helpers:
  - `isHiveFaction(faction)` → `archetype === "hive"`.
  - `isThreePowerGalaxy(sim)` / chain rule gate where needed
    (`sim.galaxy === "chain"` for no-founding/crisis rules).
- `initialGalaxy.ts`: keep `startingAlienSpecies()` (nine legacy aliens) and
  `initialAlienRoster()` unchanged for legacy `createSimulation`. Add a
  dedicated chain roster with exactly two entries:
  - "Cogitum Collective": color `#7dd3fc`, disposition `Scientific`, drive
    `0.26`, population `5200`, defense `115`, developed true, archetype
    `machine`, description: cold machine intelligence.
  - "The Great Hive": color `#c084fc`, disposition `Militarist`, drive
    `0.25`, population `6000`, defense `125`, developed true, archetype
    `hive`, description: ravenous Tyranid-style hive-mind.
- `identity.ts`: add fixed `MACHINE_IDENTITY` and `HIVE_IDENTITY` cards and
  expose their modifier derivation; new chain factions receive them instead
  of random origin rolls. Keep all existing identities untouched.
- `chainGalaxy.ts`: `HOME_SLOTS = 3`; `RESERVED_HOME_NAMES = ["Sol",
  "Arcturus", "Vega"]`; home sampling/well-connected filter/shuffle stays the
  same, now choosing 3 spread homes. Adjust tests for 3 homes/spread.
- `sim.ts` `createChainSimulation`: create Terran + machine + hive (3
  factions, 3 pairs of relations: neutral 0–1, war 0–2, war 1–2), three
  homes, opening events/logs. Keep TSS Peregrine opening colony launch, Sol
  development, ledger snapshot, and determinism/no-RNG contract.
- No-founding gates (chain galaxies only):
  - `reviewIndependence` returns false immediately for chain galaxies.
  - `homefront.ts` revolt/breakaway loops are skipped entirely for chain
    galaxies (occupation integration/policy still runs; no revolts/new
    factions).
  - `reviewCrisis`/`reviewEndgame` skips crisis spawn and warnings for chain
    galaxies; eras/seasons otherwise still progress.
  - `intervene("seed" | "independence")` rejects chain galaxies with a plain
    message; App God tools menu hides those two options in chain games.
- Hive rules (`isHiveFaction`):
  - `reviewDiplomacy`: existing relations involving the Hive are skipped
    except for keeping the war status (no accord/rivalry/trade/neutral
    transitions); absent relations are not created here (first contact owns
    creation).
  - `reviewWar`: war termination/truce logic skips any relation involving the
    Hive (no armistice exhaustion/stalemate truce).
  - Devouring on Hive capture in the ground-battle capture path: 25% of
    remaining `star.population` removed, 25% of devoured amount produced as
    food via existing `produce` into the captured star's port (if present),
    with a logged event.
- Persistence/migration: preserve `archetype` and hive rules across save/load;
  old saves without `archetype` load as before. Chain compact save keeps
  working; fields are small.

## UI and Copy

- Settings/new-galaxy copy, Field guide, helper text, Almanac empire counts,
  Observation deck and Civilizations headings reflect the three powers and
  mention no rebellions; "nine alien" wording replaced with dynamic/current
  three-power copy.
- God tools menu hides Spawn alien empire / Grant independence in 3-power
  chain games.
- Faction profile/Almanac shows machine/hive names, descriptions, colors,
  dispositions and origin cards (Machine Collective / Hive Ascendancy).
- README/index meta describe three powers and the Hive (optional docs update).

## Verification

- Update chain-specific tests (`initialGalaxy`, `chainGalaxy`,
  `chainTravel`, `galaxyIntegration`, persistence) to expect 3 factions,
  3 homes, zero initial relations/wars/contact events, machine/hive cards,
  first-contact neutral relations + Almanac entry for Terran/Machine,
  immediate Hive war with WarRecord/Almanac on meeting, the unmet third power
  staying relationless, no factions added over long runs, Hive relations
  never truce/accord, god founding rejected, and Hive devour-on-capture
  behavior with ledger check.
- Keep all legacy tests for `createSimulation`, old v5/v6 saves, and 10-civ
  legacy behavior green (update only tests that intentionally pinned the old
  chain starting roster).
- Full suite + production build + live preview browser check (fresh seed
  shows 3 powers, 0 wars / peaceful War Room, no first-contact relations at
  2200; forced nearby port triggers first contact; no new factions;
  save/load round-trip).
