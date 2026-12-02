---
layout: home

hero:
  name: Linopress
  text: Public and internal API docs from one TypeDoc run
  tagline: >-
    Linopress extends TypeDoc so a single GitHub Action publishes two editions of your docs:
    public Markdown for a site like this one, and internal docs in Linear, @internal APIs included.
  image:
    src: /favicon.svg
    alt: Linopress
  actions:
    - theme: brand
      text: Get started
      link: /guide/getting-started
    - theme: alt
      text: API reference
      link: /api/
    - theme: alt
      text: GitHub
      link: https://github.com/KarolNov/linopress

features:
  - title: Built on TypeDoc
    details: >-
      Uses your typedoc.json and the doc comments you already write. Editions share one TypeDoc
      config and change only what differs, such as excludeInternal for the public one.
  - title: Linear for internal docs
    details: >-
      Each module becomes a Linear document under an index doc, with working links between pages,
      uploaded images and a footer that links to the source. Mention them from any issue.
  - title: One action for both
    details: >-
      Pull requests get a plan of what would change. Pushes to main update Linear and write the
      Markdown for your site. Only pages that changed are touched.
---

<div class="home-notes">

## Why it exists

Linopress started as a way to try out [Linear Documents](https://linear.app/docs/documents):
can a team's internal API reference live there and stay current without anyone copying it over by
hand? The answer turned into a CLI and a GitHub Action.

It documents itself the same way. This site is Linopress's public edition, and its internal edition,
with every module of the codebase, is a set of Linear documents. The [Docs
workflow](https://github.com/KarolNov/linopress/blob/main/.github/workflows/docs.yml) publishes both
on every push to `main`.

</div>
