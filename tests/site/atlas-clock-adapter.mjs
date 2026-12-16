// The Replay page's real position rule, in the form the Service Atlas
// handoff's clock check asks for:
//
//   node <handoff>/Atlas/checks/clock.mjs tests/site/atlas-clock-adapter.mjs
//
// tests/site/atlas-clock.test.mjs runs the same ten cases, and more, with
// `node --test`.
export {sample} from "../../site/replay-clock.js";
