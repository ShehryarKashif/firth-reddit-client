# Firth — Reddit Data API integration (source excerpt)

This repository contains the **complete Reddit-facing code** of
[Firth](https://github.com/ShehryarKashif), a B2B SaaS web application that
helps founders and small marketing teams find public Reddit conversations
relevant to their product, so they can read them and — if they choose —
engage **manually as ordinary Reddit users**.

It is published as a source excerpt for Reddit's Data API access review.
The rest of the application (accounts, billing, UI) is a private codebase
and never touches Reddit; `reddit-client.ts` here is the only module that
communicates with the Reddit platform.

## What this code does

- Authenticates with **OAuth 2.0 `client_credentials`** against
  `www.reddit.com/api/v1/access_token`, caching the app token until expiry.
- Performs **read-only search** requests against `oauth.reddit.com`:
  a handful of `GET /r/<subreddit>/search` and `GET /search` calls per
  customer discovery run (~5 requests), with a proper descriptive
  `User-Agent`.
- Maps public post results (title, excerpt, permalink, author username,
  subreddit, score) into our internal lead format. Every result shown to a
  customer links back to the original post on reddit.com.

## What this code never does

- **No write access of any kind**: no posting, commenting, voting, flairing,
  or DM sending. No write endpoint appears anywhere in this module — or in
  the rest of the application.
- **No automation on behalf of Reddit accounts**: we never use
  user-delegated OAuth. Customers who decide to reply do so themselves,
  logged into their own Reddit account, on reddit.com.
- **No scraping**: outside this authenticated client there is a legacy
  unauthenticated fallback used only in local development, and a fixture
  mode (`REDDIT_FIXTURES=1`, blocked in production builds) that substitutes
  synthetic posts so development doesn't touch Reddit at all.
- **No redistribution**: post excerpts are displayed only to the single
  customer whose search surfaced them, stored alongside a permalink to the
  canonical post, and never resold, aggregated, or exposed publicly.

## Request volume

Search results are cached per (customer product, day) in Redis inside the
main application, and per-customer rate limits sit in front of every
discovery run — a repeat view the same day performs **zero** Reddit
requests. Expected total volume at current scale is hundreds of requests
per day, far below standard rate limits.

## License

Copyright © 2026 Muhammad Shehryar. Published for review and transparency;
all rights reserved.
