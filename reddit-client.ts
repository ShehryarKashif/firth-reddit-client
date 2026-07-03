/**
 * Firth's complete Reddit integration — the only module in the application
 * that communicates with the Reddit platform. Excerpted verbatim from the
 * private codebase (src/lib/discovery/reddit.ts); the only adaptation for
 * standalone publication is reading configuration from process.env directly
 * and inlining the RawLead type.
 *
 * Behavior summary:
 *  - OAuth 2.0 client_credentials app token, cached until shortly before
 *    expiry, requested with a descriptive User-Agent.
 *  - READ-ONLY search: GET /r/<sub>/search and GET /search on
 *    oauth.reddit.com. No write endpoint exists anywhere in this file or in
 *    the wider application.
 *  - Fixture mode (REDDIT_FIXTURES=1, non-production only) substitutes
 *    clearly-synthetic posts so development never touches Reddit.
 */

export interface RawLead {
  id: string;
  platform: "reddit";
  username: string;
  profileUrl: string;
  postTitle: string;
  postUrl: string;
  postText: string;
  subreddit: string;
  upvotes: number;
  postedAt: string;
}

interface RedditChild {
  data: {
    id: string;
    author: string;
    title: string;
    permalink: string;
    selftext: string;
    subreddit: string;
    score: number;
    created_utc: number;
  };
}

function toLead(d: RedditChild["data"]): RawLead {
  return {
    id: d.id,
    platform: "reddit",
    username: d.author,
    profileUrl: `https://reddit.com/u/${d.author}`,
    postTitle: d.title,
    postUrl: `https://reddit.com${d.permalink}`,
    postText: (d.selftext ?? "").slice(0, 300),
    subreddit: d.subreddit,
    upvotes: d.score,
    postedAt: new Date(d.created_utc * 1000).toISOString(),
  };
}

// App-only OAuth token (client_credentials), cached until shortly before
// expiry. Null when Reddit credentials aren't configured — callers fall back
// to the (heavily blocked) public endpoint, which is dev-only.
let cachedToken: { token: string; expiresAt: number } | null = null;

async function getAppToken(userAgent: string): Promise<string | null> {
  const clientId = process.env.REDDIT_CLIENT_ID;
  const clientSecret = process.env.REDDIT_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;
  if (cachedToken && Date.now() < cachedToken.expiresAt - 60_000) {
    return cachedToken.token;
  }
  try {
    const basic = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
    const res = await fetch("https://www.reddit.com/api/v1/access_token", {
      method: "POST",
      headers: {
        Authorization: `Basic ${basic}`,
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": userAgent,
      },
      body: "grant_type=client_credentials",
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!json.access_token) return null;
    cachedToken = {
      token: json.access_token,
      expiresAt: Date.now() + (json.expires_in ?? 3600) * 1000,
    };
    return cachedToken.token;
  } catch {
    return null;
  }
}

async function fetchJson(
  url: string,
  userAgent: string,
  bearer: string | null,
): Promise<RedditChild[]> {
  try {
    const headers: Record<string, string> = { "User-Agent": userAgent };
    if (bearer) headers.Authorization = `Bearer ${bearer}`;
    const res = await fetch(url, { headers });
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: { children?: RedditChild[] } };
    return json.data?.children ?? [];
  } catch {
    return [];
  }
}

/**
 * Synthetic posts for development while Reddit Data API approval is pending.
 * Clearly fake usernames; never enabled in production — every lead a paying
 * user sees must be a real person.
 */
function fixtureLeads(subreddits: string[]): RawLead[] {
  const posts = [
    {
      title: "GummySearch shut down — what are people using now?",
      text: "I relied on it for finding customers in niche subreddits. The shutdown left me with nothing and I'm actively looking for a replacement. Happy to pay.",
    },
    {
      title: "How do you find early users without spamming Reddit?",
      text: "Launched my SaaS 3 weeks ago. I know my customers hang out here but cold DMing feels gross and I don't want to get banned. What's the workflow?",
    },
    {
      title: "Is there a tool that monitors subreddits for buying intent?",
      text: "I want to know when someone posts 'looking for a tool that does X' in my niche. Manual searching takes me an hour a day.",
    },
    {
      title: "Weekly growth thread — what's working for you?",
      text: "Sharing wins and fails. This week I tried cold email, meh results.",
    },
    {
      title: "Rant: every 'lead gen' tool is spammy garbage",
      text: "Tried three tools this month. All of them just want to blast automated DMs. I want to find conversations, not spam people.",
    },
    {
      title: "Where do you do customer discovery these days?",
      text: "Twitter is dead for this, LinkedIn is all recruiters. Reddit seems right but the search is terrible.",
    },
  ];
  return posts.map((p, i) => ({
    id: `fixture-${i}`,
    platform: "reddit" as const,
    username: `fixture_user_${i + 1}`,
    profileUrl: `https://reddit.com/u/fixture_user_${i + 1}`,
    postTitle: p.title,
    postUrl: `https://reddit.com/r/${subreddits[i % subreddits.length] ?? "startups"}/fixture-${i}`,
    postText: p.text,
    subreddit: subreddits[i % subreddits.length] ?? "startups",
    upvotes: 5 + i * 3,
    postedAt: new Date(Date.now() - i * 3600_000).toISOString(),
  }));
}

export async function searchReddit(
  keywords: string[],
  subreddits: string[],
): Promise<RawLead[]> {
  if (process.env.REDDIT_FIXTURES === "1" && process.env.NODE_ENV !== "production") {
    return fixtureLeads(subreddits);
  }
  const userAgent = process.env.REDDIT_USER_AGENT ?? "Firth/0.1 (dev)";
  const leads: RawLead[] = [];
  const seen = new Set<string>();

  // Authenticated requests go to oauth.reddit.com; the unauthenticated public
  // host is a dev fallback that Reddit blocks from most non-residential IPs.
  const token = await getAppToken(userAgent);
  const host = token ? "https://oauth.reddit.com" : "https://www.reddit.com";
  const suffix = token ? "" : ".json";

  const q = encodeURIComponent(keywords.slice(0, 3).join(" OR "));

  const urls = [
    ...subreddits
      .slice(0, 4)
      .map(
        (sub) =>
          `${host}/r/${encodeURIComponent(
            sub,
          )}/search${suffix}?q=${q}&sort=new&limit=8&restrict_sr=true`,
      ),
    `${host}/search${suffix}?q=${encodeURIComponent(
      keywords.slice(0, 2).join(" "),
    )}&sort=new&limit=10&t=month`,
  ];

  const batches = await Promise.all(urls.map((u) => fetchJson(u, userAgent, token)));

  for (const children of batches) {
    for (const child of children) {
      const d = child.data;
      if (!d.author || d.author === "[deleted]" || seen.has(d.author)) continue;
      seen.add(d.author);
      leads.push(toLead(d));
    }
  }

  return leads;
}
