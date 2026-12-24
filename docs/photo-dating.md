# Dating photos

When was this taken? **Research → To review → Photo dates** puts every photo on one timeline, with the years it can be from and the
evidence for them. It works without an AI, from what the tree and the photo files say, and better with one.

The AI is started on **Admin → Overview**, which says how many photos it has not looked at, or on one photo's page.

## The timeline

| mark | meaning |
|---|---|
| faint band | the years that are possible at all: everyone in it was alive, and it was not uploaded yet |
| bar | when it was probably taken: green is confirmed, amber probable, purple possible |
| dot | the best year |
| ◆ | the date the source gives (hollow when that is the date of a scan) |
| │ | when it was uploaded |

Filter by confidence, sort by uncertainty, and zoom. Tick several photos to approve or reject their dates in one go (Shift-click
ticks a range, *Select all* the whole list). A rejected estimate is not used again unless new evidence gives another one.

## One photo

Click a photo for its own page:

- Drag a box around a face and say who it is; move and resize boxes; confirm or correct the ones the AI suggests. The family sees
  them as names in the photo viewer. A tag from the source that is wrong is marked *not in photo*.
- On the right are the date, every piece of evidence with its span and whether it was used, and what the AI saw.
- Accept or reject the estimate, or set a date by hand.

## How a date is worked out

1. **The AI observes.** Who is who and where, apparent ages, dates written on it, whether it is a copy of an older print, the kind of
   print, clothes and setting, the occasion. It does not decide the date.
2. **Rules deduce**, each with a strength:
   - facts that must hold: everyone in it was born and nobody had died, and it was taken before it was uploaded;
   - dates written on it, and the camera's date;
   - a person's birth year and apparent age;
   - who is missing: *a family photo without the youngest children was probably taken before the first of them was born*;
   - weddings and confirmations, the source's date, the kind of print and the setting.

   The years with the most weight win. Evidence that disagrees is shown, not hidden.
3. **A date set by hand always wins.**

The instructions for the AI are in `server/dating/prompt.md`, the rules in `server/dating/rules.mjs`.

## Asking the AI

Use the button on the page, or the command line:

```sh
familykeeper ai-date --undated        # photos without a date, or that it has not looked at yet
familykeeper ai-date --uncertain      # also the ones with only a possible date;  --all, --key <photo>, --limit 20
familykeeper faces                    # how often "Who is this?" offers the right name (numbers only)
```

It asks for `--yes` when there are more than five photos. Tell it where the family lived, in a sentence or two, with the setting
`ai.familyContext`.

Without Claude on the server, Claude Code on your own computer can do it from files:

```sh
familykeeper make-tasks --undated     # writes a task file for each photo, and says where
familykeeper import-answers           # stores the answers
```

## Connecting Claude

Photo dating and [finding places](data.md#places-on-the-map) ask Claude in one of two ways:

- **On a Claude plan, through Claude Code.** It counts towards the plan's limits.
  - *With Docker*, Claude Code is in the image. Run `claude setup-token` on your own computer and put the token in `.env` as
    `CLAUDE_CODE_OAUTH_TOKEN=…`, then `docker compose up -d`.
  - *Without Docker*, install Claude Code on the server (on Windows with its own installer, not npm) and sign in with `claude auth login`,
    or set `CLAUDE_CODE_OAUTH_TOKEN`. `FAMILYKEEPER_CLAUDE` is the path to `claude` when it is not on the PATH.
- **On the Claude API**, which is paid by use: set `ANTHROPIC_API_KEY` (with Docker in `.env`), or sign in with `ant auth login`. Expect
  roughly $0.05–0.20 per photo.

With both, the API is used. The setting `ai.backend` (`auto`, `api` or `claude-code`) chooses, and `ai.model` sets the model.

**What is sent to Anthropic**, and only when an admin asks for it:

- *for a photo:* the picture, its title, dates and camera data, and the names, sex and birth and death years of the people tagged in it
  and their close family, living people included;
- *for places:* the place names, with the kind of events and the years they are used for. No names of people.
