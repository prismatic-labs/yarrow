// Validates data/v1 against schema/v1, then runs integrity, evidence, security and style checks.
// Exit code 1 on any problem. Run: npm run validate:data
import { loadData, loadSchemas, schemaProblems, integrityProblems, securityProblems, styleProblems } from "./lib/checks.mjs";

const data = loadData();
const groups = {
  schema: schemaProblems(data, loadSchemas()),
  integrity: integrityProblems(data),
  security: securityProblems(data),
  style: styleProblems(),
};

let total = 0;
for (const [name, problems] of Object.entries(groups)) {
  total += problems.length;
  console.log(`${problems.length === 0 ? "ok  " : "FAIL"} ${name}${problems.length ? ` (${problems.length})` : ""}`);
  for (const p of problems) console.log(`     ${p}`);
}
const counts = Object.fromEntries(
  Object.entries({ sources: data.sources.sources, claims: data.claims.claims, incidents: data.incidents.incidents, entities: data.entities.entities, edges: data.edges.edges, routes: data.routes.routes, steps: data.routes.steps }).map(([k, v]) => [k, v.length]),
);
console.log(JSON.stringify(counts));
process.exit(total ? 1 : 0);
