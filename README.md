# Anchrs Cards

Study one flashcard while Claude Code works.

When Claude has been busy for ten seconds, a card about what you're building can
show above the message box:

```
Anchrs · Database indexes · fits this work
You have a B-tree index on (a, b). Does a query that filters only on b use it well?
1: Show answer   2: Not now   Turn off
```

Show the answer, then say how well you knew it: Again, Hard, Good or Easy. Easy
cards come back later than hard ones. When Claude finishes, a card you haven't
opened leaves.

## It stays out of your way

- A card shows only when it fits the work or is due again. If neither is true, nothing shows.
- There are at least ten minutes between cards, and at most 12 cards a day.
- **Not now** rests that card for a day and all cards for 45 minutes.
- After three cards that you don't touch, it stays quiet until tomorrow.
- **Turn off** stops the cards until you type `/cards on`.

## Commands

| Command | What it does |
| --- | --- |
| `/cards` | Shows a card now |
| `/cards make` | Drafts a card from what you just worked on. You choose whether to save it |
| `/cards connect` | Uses the due cards in your Anchrs account, and saves your ratings there |
| `/cards off`, `/cards on` | Turns the cards off or on |

If another plugin already has `/cards`, type `/anchrs-cards` instead.

The 64 starter cards cover Git, SQL, caching, security, React, Python and more.
They need no account. An Anchrs account is free, for ages 18 and up.

## What it reads and what it sends

It reads your requests, the names of the files that Claude opens, and the first
400 characters of each command that it runs, to tell which subject you're
working on. It does that on your computer, and it doesn't save or send them. It
doesn't open your files.

Two things leave your computer, and only after you ask:

- **`/cards make`** sends your last request and Claude's last reply to a small
  Claude model, through your own Claude Code sign-in and usage. Anchrs doesn't
  get them. Anchrs gets the finished card only if you connected your account
  and press **Save**.
- **`/cards connect`** signs in to Anchrs. From then on it asks Anchrs for your
  due cards, and sends the ratings you choose and the cards you save.

Your progress on cards that aren't in your Anchrs account stays on your computer.

## Install

You need Claude Code 2.1.323 or later.

```
/plugin marketplace add anchrs-inc/anchrs-cards
/plugin install anchrs-cards@anchrs-cards
```

To remove it, run `/plugin uninstall anchrs-cards@anchrs-cards`.

## Work on it

```sh
claude plugin validate .
claude plugin test
claude --plugin-dir .
```

[Privacy policy](https://anchrs.com/privacy_policy)

The files in this plugin are under the [MIT License](LICENSE). The Anchrs service
is provided under the [Anchrs terms of use](https://anchrs.com/terms_of_use).
