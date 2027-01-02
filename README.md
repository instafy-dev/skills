# Instafy skill packs

Official skill packs for [Instafy](https://github.com/instafy-dev). A skill is a folder with
a `SKILL.md` and companion files that an Instafy agent installs into a workspace and follows.
A pack is a folder of such skills that belong together. Studio and `docs/Plugins.md` in
`instafy-dev/instafy` call one skill folder a plugin.

## Layout

```text
packs/
  <pack>/
    README.md
    .agents/
      skills/
        <skill>/
          SKILL.md
          .instafy-pack.json
          ...companion files, relative paths only
```

Rules:

- Every pack folder is a valid Instafy workspace on its own: skills live under
  `.agents/skills/<skill>/` and nothing in a skill depends on files outside its folder.
- `SKILL.md` carries frontmatter (`name` and `description`) and, when the skill needs onboarding,
  an H2 titled exactly `## Getting started` written as an ordered checklist for the agent.
- `.instafy-pack.json` is the small file Studio's Connect list is made from: the name, the
  version, what the skill does in plain sentences of at most 200 characters together, the
  settings it asks for (the same names as in its table) and what it can change outside the
  space. An empty list means none. The reviewed `connector` fields describe the Connect row.
  `capabilities` describes personal browsing, API access and interactive views. These fields
  grant no permissions. A personal browser guide should name its `skill` on browser requests.
  Instafy's `docs/Plugins.md` describes every line, and `node scripts/plugins.mjs check
  <skill folder>` in the `instafy-dev/instafy` repository says what is wrong with one.
- Optional `routing_keywords` help the runtime suggest a skill. Prefer specific requests such
  as `bank transactions` over a country or a generic word like `docs`. Optional
  `routing_exclusions` mask phrases with a different meaning, for example
  `routing_exclusions: [notion of, database migration]`. A separate mention of the tool
  in the same request still counts. Older runtimes ignore this field.
- Commands start at the root of the space, so a guide writes the whole path:
  `node .agents/skills/<skill>/<script>.mjs`.
- Companion scripts prefer zero dependencies. When a skill does need packages, its script puts
  them in a cache outside the skill folder on first use, as Spatial's does, and the guide says
  that setup skips the separate install. An update replaces the whole folder.
- Secrets are referenced by their exact Project Secret name, with what they are and where to
  get them, never a value.
- The "What it is" cell opens with the provider's own on-screen name for the value, in the
  provider's capitalisation, as the first noun phrase after the article. That phrase is what
  a person reads in the provider's UI, so it is what the setup calls the value too.
- The first sentence of the "What it is" cell, and the first sentence of the "Where the user
  gets it" cell, must be safe to render verbatim beside an input: plain words, no links, no
  markup, no backticks, no em dash, under 200 characters. Anything that needs formatting goes
  in the sentences after it. An agent shows those first sentences to the person while setup
  waits on the value, so a sentence written at the agent rather than at the person reads as
  a leak.
- A pack that asks for a human login credential (a password, a passphrase, a PIN, a card
  number, a recovery phrase) will be refused by the product, so do not declare one. Ask for
  the machine credential the provider issues instead.
- The secrets table is read by the product, not only by the agent. Keep exactly this header
  row, in this order: `| Name | Sensitive | What it is | Where the user gets it |`. A row
  whose cell count does not match the header is skipped whole.
- Name cells hold the exact variable inside a code span. Sensitive cells open with `Yes` or
  `No`; anything else is read as unsaid and the value is hidden by default.
- Only the FIRST sentence of "What it is" and of "Where the user gets it" ever reaches a
  person. A trailing clause carrying a link, a host or a code span is cut at the comma before
  it, so "The Installation access token of an internal connection, starting with `ntn_`."
  still reads; a first sentence that cannot be recovered that way is dropped entirely, and
  the card falls back to its own wording. Later sentences are never promoted, so a
  terminology footnote in sentence two cannot end up on a card.
- A "## Getting started" walkthrough is spoken to the person in the chat, so it is the place
  to be as thorough as the reader needs. Assume someone who has never made an API token and
  has never seen the provider's developer screens: name the screens, say what to click, and
  say what to do when the menu the provider documents is not there. The card beside the chat
  carries one sentence, which is an address, not a lesson.
- Write provider addresses in a walkthrough as a backticked host with no scheme, like
  `app.notion.com/developers/connections`. The chat renders a backticked host as inert text,
  while a full `https://` address becomes a link the person can click. A link a pack wrote
  is a link a reader of that pack chose, so the product writes the real host out beside any
  label it does not recognise. Never write a link and tell the person to click it.
- Where-to-get first sentences are refused, not shortened, past 160 characters. Put the
  screen the value sits on in that sentence, and the caveats, recovery steps and naming
  disputes after it.
- Per-skill caps: 256 files and 8 MiB.

## Packs

| Pack | Skills | Notes |
| --- | --- | --- |
| [bookkeeping](./packs/bookkeeping/) | freefinance (books-at planned) | Austrian small-business books with FreeFinance as the system of record |
| [spatial](./packs/spatial/) | instafy-spatial | Create interactive Spark websites, guided tours and editable room layouts from scans and Blender models |
| [team](./packs/team/) | gmail, outlook, notion (slack, discord planned) | Gmail and Outlook in a personal browser and Notion pages and databases |

## Using a skill with an interactive artifact

FreeFinance and Notion work from chat without a website. The **Installed** badge confirms local files.
Use the setup checks for account access. For a dashboard, run the client in the workspace and
choose which results to include for the intended audience. An editable site can present those
values without embedding the client, the response body or any credentials. An action in a
site can propose a change. Obtain explicit confirmation in chat for the exact dry run before
using a write command.

## Install a skill or a pack

In Studio, once the pack is live, choose the tool under Connect. The confirm sheet sends the
import line for you.

Any time, in any Instafy chat, paste the import line yourself. A folder URL to one skill
installs that skill; a folder URL to `.agents/skills` installs every skill in the pack:

```text
/skills import https://github.com/instafy-dev/skills/tree/main/packs/bookkeeping/.agents/skills/freefinance --start
/skills import https://github.com/instafy-dev/skills/tree/main/packs/bookkeeping/.agents/skills --start
```

`--start` runs each installed skill's Getting started right after the import. Later,
`/skills start <name>` runs one skill's Getting started again.

From Connect, use "Import custom skill" with the same folder URL.

A link can also open Studio with the line prefilled. Replace `<studio host>` with your
Instafy host and URL-encode the folder URL:

```text
https://<studio host>/studio?prompt=/skills%20import%20<encoded folder url>%20--start
```

## Versioning

Each skill says its version in its `.instafy-pack.json`, and nowhere else. Raise it with every
change to the folder. Connect installs the one commit Studio lists. An import line with `main`
installs the newest files; put a full commit in its place when you need a fixed version.

## Contributing

This repository holds the official packs maintained by instafy-dev. Community packs live in
their authors' own public repositories; any public git repo or folder with `SKILL.md` files
can be imported with the same `/skills import` line, so there is no registry to apply to.
Issues and pull requests against the official packs are welcome. Keep copy in sentence case,
keep fixtures obviously fake, and never commit a secret or a real record.

The [Plugin tests](.github/workflows/plugin-tests.yml) check runs on every pull request to
`main`. To repeat it from the repository root with Node 24, run the following commands.
The tests use local fixtures and need no account credentials.

```sh
(cd packs/spatial/.agents/skills/instafy-spatial && npm ci --ignore-scripts --no-audit --no-fund)
node --test \
  packs/bookkeeping/.agents/skills/freefinance/test/*.test.mjs \
  packs/team/.agents/skills/notion/test/*.test.mjs \
  packs/spatial/tests/*.test.mjs
```

## License

MIT, see [LICENSE](./LICENSE).
