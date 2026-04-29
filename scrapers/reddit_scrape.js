#!/usr/bin/env node

const fs = require("fs");
const path = require("path");
const { request } = require("playwright");

const WEEKLY_SUBREDDITS = [
  "IndianSkincareAddicts",
  "Haircare",
  "HaircareScience",
  "indianhaircareaddicts",
  "IndianHaircare",
  "skincareaddictsindia",
  "30PlusSkinCare",
  "45PlusSkinCare",
  "DermatologyQuestions",
  "DesiSkincareTalk",
  "IndianSkinCareHub",
"BrownSkinCareAddicts",
"IndianDermTalk",
"SkinCareIndia",
"AcneCareIndia",
"IndianRoutineAddicts"
];

const MONTHLY_SUBREDDITS = [
  "SkinCareDesi",
"GlowIndia",
"IndianSkinSecrets",
"DesiSkinClinic",
"IndianHairCareAddicts",
"BudgetSkinCareIndia",
"DesiDermatology",
"IndianBeautyRoutine",
"SkinCareUnder500",
"IndianAcneHelp",
"DesiSkincareReviews",
"IndianGlowTips",
"DesiSkinProblems",
"IndianSkinSolutions",
"HairCareIndia",
"IndianBeautyAddicts",
"DesiSkinGoals",
"IndianSelfCare",
"DesiRoutineHelp",
  "DesiBeautyScience",
  "dandruff",
  "SebDerm",
  "SkincareAddiction",
  "Skincare_Addiction",
  "SkincareAddictionUK",
  "IndianBeautyTalks",
  "IndiaSkincare",
  "DesiGlowUp",
"IndianBeautyLab",
  "BabyBumps",
  "moderatelygranolamoms",
  "beauty",
  "Sephora",
  "bitcheswithtaste",
  "BeautyUnlocked",
  "beautyph",
  "HairSystem",
  "curlyhair",
  "finehair",
  "Naturalhair",
  "TwentiesIndia",
  "indiasocial",
  "india",
  "hyderabad",
  "AsianBeauty",
  "KoreanBeauty",
  "EuroSkincare",
  "CanSkincare",
  "AusSkincare",
  "Skinthusiast",
  "Vitamincserum",
  "bangalore",
  "delhi",
  "DesiHairAndSkin"
];

const MONTHLY_KEYWORDS = [
  "skincare",
  "sunscreen",
  "moisturiser",
  "moisturizer",
  "facewash",
  "cleanser",
  "shampoo",
  "haircare",
  "hair fall",
  "dandruff",
  "salicylic acid",
  "niacinamide",
  "vitamin c",
  "retinol",
  "pigmentation",
  "acne",
  "dark circles",
  "dry skin",
  "oily skin",
  "skin barrier",
  "tretinoin",
  "hyaluronic acid",
  "SPF",
  "serum",
  "hair thinning",
  "scalp care",
  "dark spots",
  "pores",
  "exfoliation",
  "ceramide"
];

const DEFAULTS = {
  maxPostsPerSubreddit: 150,
  minUpvotesForComments: 10,
  commentsLimit: 20,
  pageSize: 100,
  delayPostsMs: 2500,
  delayCommentsMs: 3500,
  delayRetryMs: 6000,
  maxRetries: 5
};

function parseArgs(argv) {
  const args = {
    mode: "weekly",
    outputDir: path.resolve(process.cwd(), "outputs", "reddit"),
    maxPostsPerSubreddit: DEFAULTS.maxPostsPerSubreddit,
    maxTotalPosts: null,
    minUpvotesForComments: DEFAULTS.minUpvotesForComments,
    commentsLimit: DEFAULTS.commentsLimit,
    lookbackDays: 7,
    pageSize: DEFAULTS.pageSize,
    subreddits: null,
    outputFormat: "csv",
    cutoffDate: null
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    const next = argv[i + 1];

    if (token === "--mode" && next) {
      args.mode = next;
      i += 1;
    } else if (token === "--output-dir" && next) {
      args.outputDir = path.resolve(next);
      i += 1;
    } else if (token === "--max-posts" && next) {
      args.maxPostsPerSubreddit = Number(next);
      i += 1;
    } else if (token === "--max-total-posts" && next) {
      args.maxTotalPosts = Number(next);
      i += 1;
    } else if (token === "--min-upvotes" && next) {
      args.minUpvotesForComments = Number(next);
      i += 1;
    } else if (token === "--comments-limit" && next) {
      args.commentsLimit = Number(next);
      i += 1;
    } else if (token === "--lookback-days" && next) {
      args.lookbackDays = Number(next);
      i += 1;
    } else if (token === "--page-size" && next) {
      args.pageSize = Number(next);
      i += 1;
    } else if (token === "--output-format" && next) {
      args.outputFormat = next;
      i += 1;
    } else if (token === "--cutoff-date" && next) {
      args.cutoffDate = next;
      i += 1;
    } else if (token === "--subreddits" && next) {
      args.subreddits = next
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);
      i += 1;
    }
  }

  if (!["weekly", "monthly"].includes(args.mode)) {
    throw new Error(`Unsupported mode: ${args.mode}`);
  }

  return args;
}

function getRunConfig(mode) {
  if (mode === "weekly") {
    return {
      subreddits: WEEKLY_SUBREDDITS,
      listingType: "new",
      query: null,
      timeWindow: "week",
      lookbackDays: 7
    };
  }

  return {
    subreddits: MONTHLY_SUBREDDITS,
    listingType: "search",
    query: MONTHLY_KEYWORDS.join(" OR "),
    timeWindow: "month",
    lookbackDays: 31
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function csvEscape(value) {
  const text = String(value ?? "");
  return `"${text.replace(/"/g, "\"\"")}"`;
}

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function buildOutputPath(outputDir, mode) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return path.join(outputDir, `reddit_scrape_${mode}_${stamp}.csv`);
}

async function fetchJson(api, url, delayRetryMs, retries = DEFAULTS.maxRetries) {
  try {
    const response = await api.get(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
      },
      timeout: 60_000
    });

    if (response.status() === 429) {
      await sleep(delayRetryMs + Math.floor(Math.random() * 4000));
      throw new Error("429 rate limited");
    }

    if (!response.ok()) {
      throw new Error(`Request failed with ${response.status()} for ${url}`);
    }

    return await response.json();
  } catch (error) {
    if (retries <= 0) {
      console.error(`Failed after retries: ${url}`);
      return null;
    }
    console.warn(`Retrying ${url}: ${error.message}`);
    await sleep(delayRetryMs);
    return fetchJson(api, url, delayRetryMs, retries - 1);
  }
}

function buildPostsUrl(subreddit, modeConfig, after, pageSize) {
  if (modeConfig.listingType === "search") {
    const params = new URLSearchParams({
      q: modeConfig.query,
      restrict_sr: "1",
      sort: "new",
      t: modeConfig.timeWindow,
      limit: String(pageSize)
    });
    if (after) {
      params.set("after", after);
    }
    return `https://www.reddit.com/r/${subreddit}/search.json?${params.toString()}`;
  }

  const params = new URLSearchParams({
    limit: String(pageSize)
  });
  if (after) {
    params.set("after", after);
  }
  return `https://www.reddit.com/r/${subreddit}/new.json?${params.toString()}`;
}

async function fetchComments(api, permalink, commentsLimit, delayRetryMs) {
  const url = `https://www.reddit.com${permalink}.json?limit=100&sort=top`;
  const data = await fetchJson(api, url, delayRetryMs);

  if (!data || !Array.isArray(data) || !data[1]?.data?.children) {
    return [];
  }

  const comments = [];

  function extract(children) {
    for (const child of children) {
      if (comments.length >= commentsLimit) {
        return;
      }

      if (child.kind !== "t1") {
        continue;
      }

      const body = child.data?.body;
      if (body && body !== "[deleted]" && body !== "[removed]") {
        comments.push({
          commentAuthor: child.data.author || "",
          comment: body.replace(/\s+/g, " ").trim(),
          commentScore: child.data.score || 0
        });
      }

      const replies = child.data?.replies?.data?.children;
      if (Array.isArray(replies)) {
        extract(replies);
      }
    }
  }

  extract(data[1].data.children);

  return comments
    .sort((a, b) => b.commentScore - a.commentScore)
    .slice(0, commentsLimit);
}

function isWithinLookback(postCreatedUtc, lookbackDays, cutoffDate) {
  const postTimeMs = Number(postCreatedUtc || 0) * 1000;

  // If cutoff date provided, only fetch posts newer than that
  if (cutoffDate) {
    const cutoffMs = new Date(cutoffDate).getTime();
    if (!isNaN(cutoffMs)) {
      return postTimeMs > cutoffMs;
    }
  }

  // Fallback: use lookback window from now
  const ageMs = Date.now() - postTimeMs;
  return ageMs <= lookbackDays * 24 * 60 * 60 * 1000;
}

async function scrapeSubreddit(api, subreddit, modeConfig, options) {
  const rows = [];
  let after = null;
  let scanned = 0;
  let finished = false;

  while (!finished && scanned < options.maxPostsPerSubreddit) {
    const url = buildPostsUrl(subreddit, modeConfig, after, options.pageSize);
    const payload = await fetchJson(api, url, DEFAULTS.delayRetryMs);

    if (!payload?.data?.children?.length) {
      break;
    }

    for (const item of payload.data.children) {
      const post = item.data;
      scanned += 1;

      if (!isWithinLookback(post.created_utc, modeConfig.lookbackDays, options.cutoffDate)) {
        if (modeConfig.listingType === "new") {
          finished = true;
          break;
        }
        continue;
      }

      const base = {
        mode: options.mode,
        subreddit,
        post_id: post.id || "",
        title: post.title || "",
        description: (post.selftext || "").replace(/\s+/g, " ").trim(),
        author: post.author || "",
        post_score: post.score || 0,
        post_created_utc: post.created_utc || "",
        permalink: post.permalink ? `https://reddit.com${post.permalink}` : "",
        post_url: post.url || "",
        listing_type: modeConfig.listingType,
        query_filter: modeConfig.query || "",
        query_time_window: modeConfig.timeWindow
      };

      if ((post.score || 0) > options.minUpvotesForComments) {
        await sleep(DEFAULTS.delayCommentsMs);
        const comments = await fetchComments(
          api,
          post.permalink,
          options.commentsLimit,
          DEFAULTS.delayRetryMs
        );

        if (!comments.length) {
          rows.push({
            ...base,
            comment_author: "",
            comment: "",
            comment_score: ""
          });
        } else {
          for (const comment of comments) {
            rows.push({
              ...base,
              comment_author: comment.commentAuthor,
              comment: comment.comment,
              comment_score: comment.commentScore
            });
          }
        }
      } else {
        rows.push({
          ...base,
          comment_author: "",
          comment: "",
          comment_score: ""
        });
      }

      if (scanned >= options.maxPostsPerSubreddit) {
        break;
      }

      await sleep(DEFAULTS.delayPostsMs);
    }

    after = payload.data.after;
    if (!after) {
      break;
    }
  }

  return rows;
}

function writeCsv(filePath, rows) {
  const headers = [
    "mode",
    "subreddit",
    "post_id",
    "title",
    "description",
    "author",
    "post_score",
    "post_created_utc",
    "permalink",
    "post_url",
    "listing_type",
    "query_filter",
    "query_time_window",
    "comment_author",
    "comment",
    "comment_score"
  ];

  const csvRows = [headers.join(",")];
  for (const row of rows) {
    csvRows.push(headers.map((header) => csvEscape(row[header] ?? "")).join(","));
  }
  fs.writeFileSync(filePath, `${csvRows.join("\n")}\n`, "utf8");
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const modeConfig = getRunConfig(options.mode);
  const runSubreddits = options.subreddits?.length ? options.subreddits : modeConfig.subreddits;

  const api = await request.newContext();
  const allRows = [];

  try {
    for (const subreddit of runSubreddits) {
      if (options.maxTotalPosts !== null && allRows.length >= options.maxTotalPosts) {
        break;
      }
      console.error(`Scraping r/${subreddit} (${options.mode})`);
      const rows = await scrapeSubreddit(api, subreddit, modeConfig, options);
      if (options.maxTotalPosts !== null) {
        const remaining = Math.max(options.maxTotalPosts - allRows.length, 0);
        allRows.push(...rows.slice(0, remaining));
      } else {
        allRows.push(...rows);
      }
    }
  } finally {
    await api.dispose();
  }

  if (options.outputFormat === "json") {
    // Output JSON to stdout for API to capture
    console.log(JSON.stringify(allRows));
  } else {
    // Legacy CSV mode
    ensureDir(options.outputDir);
    const outputPath = buildOutputPath(options.outputDir, options.mode);
    writeCsv(outputPath, allRows);
    console.error(`Saved ${allRows.length} rows to ${outputPath}`);
  }
  console.error(`Total: ${allRows.length} rows`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
