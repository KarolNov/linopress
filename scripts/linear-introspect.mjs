// Step 0: what does the LIVE API accept for documents? Compare with published schema.graphql.
import { gql } from "./linear-gql.mjs";

const typeQuery = `query($name: String!) {
  __type(name: $name) {
    name kind
    inputFields { name description type { ...TypeRef } }
    fields { name description args { name } type { ...TypeRef } }
  }
}
fragment TypeRef on __Type {
  name kind ofType { name kind ofType { name kind ofType { name kind ofType { name kind } } } }
}`;

const typeName = (t) =>
  t?.name ??
  (t?.ofType
    ? `${t.kind === "NON_NULL" ? "" : t.kind + " "}${typeName(t.ofType)}${t.kind === "NON_NULL" ? "!" : ""}`
    : "?");
const WATCH = [
  "parentDocumentId",
  "parentDocument",
  "teamId",
  "team",
  "initiativeId",
  "projectId",
  "issueId",
  "releaseId",
  "personalUserId",
  "sortOrder",
  "subDocumentSortOrder",
  "content",
  "contentState",
];

for (const name of ["DocumentCreateInput", "DocumentUpdateInput", "DocumentFilter", "Document"]) {
  const { __type: t } = await gql(typeQuery, { name });
  if (!t) {
    console.log(`\n## ${name}: NOT FOUND`);
    continue;
  }
  const fields = t.inputFields ?? t.fields ?? [];
  console.log(`\n## ${name} (${fields.length} fields)`);
  for (const f of fields) {
    const flag = WATCH.includes(f.name) ? "  <==" : "";
    console.log(`  ${f.name}: ${typeName(f.type)}${flag}`);
  }
}

const { __schema } = await gql(`{ __schema { mutationType { fields { name args { name } } } } }`);
console.log("\n## document* mutations");
for (const m of __schema.mutationType.fields.filter((f) => f.name.startsWith("document"))) {
  console.log(`  ${m.name}(${m.args.map((a) => a.name).join(", ")})`);
}

const has = async (type, field) => {
  const { __type } = await gql(typeQuery, { name: type });
  return (__type?.inputFields ?? []).some((f) => f.name === field);
};
console.log("\n## Verdict");
for (const [type, field] of [
  ["DocumentCreateInput", "parentDocumentId"],
  ["DocumentUpdateInput", "parentDocumentId"],
  ["DocumentCreateInput", "teamId"],
  ["DocumentCreateInput", "projectId"],
  ["DocumentCreateInput", "subDocumentSortOrder"],
  ["DocumentUpdateInput", "subDocumentSortOrder"],
  ["DocumentCreateInput", "initiativeId"],
]) {
  console.log(`  ${type}.${field}: ${(await has(type, field)) ? "PRESENT" : "absent"}`);
}
