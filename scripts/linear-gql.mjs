// Minimal Linear GraphQL client for the dev scripts (no SDK on purpose: we want raw schema truth).
const ENDPOINT = "https://api.linear.app/graphql";

export async function gql(query, variables = {}) {
  const key = process.env.LINEAR_API_KEY;
  if (!key) {
    console.error(
      "LINEAR_API_KEY missing. Put it in .env at the repo root (gitignored): LINEAR_API_KEY=lin_api_...",
    );
    process.exit(1);
  }
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: key },
    body: JSON.stringify({ query, variables }),
  });
  const body = await res.json();
  if (body.errors?.length) {
    const err = new Error(body.errors.map((e) => e.message).join("\n"));
    err.graphQLErrors = body.errors;
    throw err;
  }
  return body.data;
}
