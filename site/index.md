# Linopress

Turn TypeScript doc comments into **editions**: a public Markdown docs site like this one, and an
internal reference synced into Linear Documents. `@internal` APIs appear only in the internal
edition.

```bash
npx linopress-cli plan --all
```

This site is Linopress's own public edition: on every push to `main`, `linopress push public`
writes the [API Reference](/api/) from the `linopress-cli` source, and the internal edition, with
every module and `@internal` API, goes to Linear Documents in the same run.

See the [README on GitHub](https://github.com/KarolNov/linopress#readme) for setup, the config and
the GitHub Action.
