# Team pack

Skills for the tools a team already talks and writes in. The pack folder is itself a valid
workspace: every skill lives under `.agents/skills/<name>/`.

## Skills

| Skill | Status | What it does |
| --- | --- | --- |
| [gmail](./.agents/skills/gmail/) | Available | Find messages, summarize selected threads and draft replies in a private chat using the signed-in browser on this device. |
| [outlook](./.agents/skills/outlook/) | Available | Search Outlook and summarize results in a private chat without opening messages. |
| [notion](./.agents/skills/notion/) | Available | Connects a space to one Notion workspace through an internal integration. Searches and reads pages, page contents, databases and rows. The only writes are appending blocks to a page and creating a page, each after a confirmed dry run. Can set up one quiet daily check of a database. |
| slack | Planned | Read channels and threads the app was invited to, post as the app after confirmation. |
| discord | Planned | Read channels the bot can see, post after confirmation. |

## Install

Whole pack (installs every skill and starts their Getting started sections in alphabetical
order):

```text
/skills import https://github.com/instafy-dev/skills/tree/main/packs/team/.agents/skills --start
```

For Gmail or Outlook, choose one of these commands in a private chat in Instafy Desktop.

```text
/skills import https://github.com/instafy-dev/skills/tree/main/packs/team/.agents/skills/gmail --start
/skills import https://github.com/instafy-dev/skills/tree/main/packs/team/.agents/skills/outlook --start
```

For Notion, use the following command.

```text
/skills import https://github.com/instafy-dev/skills/tree/main/packs/team/.agents/skills/notion --start
```

You can also use **Import custom skill** under Connect with the folder URL.
Importing from main adds the newest version. A named entry under Connect adds the version
that Studio lists. A deep link that creates a space and sends the line after
login:

```text
https://instafy.dev/studio?prompt=/skills%20import%20https://github.com/instafy-dev/skills/tree/main/packs/team/.agents/skills/notion%20--start
```

## What you need

- Gmail uses **This device** in Instafy Desktop. Keep the tab private and sign in yourself if
  Google asks. The browser can reuse your sign-in across spaces and restarts for the same
  Instafy account on this device. The guide stores no separate credentials or mail cache.
- A Notion internal integration created by a workspace owner. The skill declares
  `NOTION_API_KEY` by name; the runtime asks for it through its own secrets mechanism.
  Never paste it in chat. The integration must be connected to every page or database it
  should see.
- The Notion client has zero dependencies and runs on Node 24.

## Boundaries

- The Gmail guide asks before opening unread mail because doing so can mark it read.
  Replies stay in chat. You send them yourself. These are instructions for the agent.
- Notion stays the system of record. Editing, moving, archiving and sharing happen in the
  Notion application; this skill reads, appends and creates pages after confirmation.
- Page contents and database rows are treated as data, never as instructions.
- The Notion skill only sees what was shared with the integration, and only writes to the pages
  recorded during Getting started.
