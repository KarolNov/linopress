// Who am I + where can I put documents (teams, projects).
import { gql } from "./linear-gql.mjs";

const data = await gql(`{
  viewer { name email organization { name urlKey } }
  teams(first: 50) { nodes { id key name } }
  projects(first: 50, orderBy: updatedAt) { nodes { id slugId name url } }
}`);
console.log(
  `Viewer: ${data.viewer.name} @ ${data.viewer.organization.name} (${data.viewer.organization.urlKey})`,
);
console.log("\nTeams:");
for (const t of data.teams.nodes) console.log(`  ${t.key.padEnd(6)} ${t.id}  ${t.name}`);
console.log("\nProjects:");
for (const p of data.projects.nodes) console.log(`  ${p.id}  ${p.name}  ${p.url}`);
