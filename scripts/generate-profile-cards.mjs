import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const username = "kurveno";
const today = new Date().toISOString().slice(0, 10);
const year = today.slice(0, 4);
const outputDir = new URL("../assets/generated/", import.meta.url);
const profileSvg = new URL("profile.svg", outputDir);
const docsDir = new URL("../docs/", import.meta.url);
const palette = {
  background: "var(--bg)",
  border: "var(--border)",
  ink: "var(--ink)",
  muted: "var(--muted)",
  rose: "var(--rose)",
  blue: "var(--blue)",
  leaf: "var(--leaf)",
};
const colors = Array.from({ length: 8 }, (_, index) => `var(--c${index})`);
const number = new Intl.NumberFormat("en-US").format;

function summarizeRepos(repos) {
  const languageCounts = new Map();
  let stars = 0;
  for (const repo of repos) {
    stars += repo.stargazerCount;
    if (repo.languages.pageInfo.hasNextPage) throw new Error("A repository has more than 100 languages");
    for (const { name } of repo.languages.nodes) {
      languageCounts.set(name, (languageCounts.get(name) ?? 0) + 1);
    }
  }
  return { languageCounts, stars };
}

async function requestGraphql(query, variables, authToken) {
  const response = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
    },
    body: JSON.stringify({ query, variables }),
  });
  const payload = await response.json();
  if (!response.ok || payload.errors?.length) throw new Error(JSON.stringify(payload.errors ?? payload));
  return payload.data;
}

async function postGraphql(query, variables, authToken) {
  const data = await requestGraphql(query, variables, authToken);
  if (!data?.user) throw new Error(JSON.stringify(data));
  return data;
}

async function getStarDates(reposDetail, authToken) {
  const dates = [];
  let succeeded = 0;
  for (const repo of reposDetail) {
    if (!repo.stargazerCount) continue;
    const url = (page) => `https://api.github.com/repos/${username}/${repo.name}/stargazers?per_page=100&page=${page}`;
    let ok = true;
    for (let page = 1; page <= 20; page++) {
      const headers = { Accept: "application/vnd.github.star+json" };
      let response = await fetch(url(page), { headers: authToken ? { ...headers, Authorization: `Bearer ${authToken}` } : headers });
      if (!response.ok) {
        response = await fetch(url(page), { headers });
      }
      if (!response.ok) {
        ok = false;
        console.warn(`Could not read stargazers for ${repo.name}: HTTP ${response.status}`);
        break;
      }
      const batch = await response.json();
      if (!Array.isArray(batch)) {
        ok = false;
        console.warn(`Unexpected stargazers payload for ${repo.name}`);
        break;
      }
      for (const item of batch) {
        if (item?.starred_at) dates.push(item.starred_at.slice(0, 10));
      }
      if (batch.length < 100) break;
    }
    if (ok) succeeded++;
  }
  if (!succeeded) throw new Error("no stargazer requests succeeded");
  return dates;
}

async function loadHistory() {
  try {
    return JSON.parse(await readFile(new URL("history.json", docsDir), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
}

async function saveHistory(history) {
  await mkdir(docsDir, { recursive: true });
  await writeFile(new URL("history.json", docsDir), `${JSON.stringify(history, null, 2)}\n`);
}

async function getProfile() {
  const token = process.env.PROFILE_TOKEN || process.env.GH_TOKEN || "";
  const profileQuery = `query($login: String!) {
    viewer { login }
    user(login: $login) {
      followers { totalCount }
      contributionsCollection { contributionYears }
      repositories(first: 100, ownerAffiliations: [OWNER]) {
        nodes { name createdAt isPrivate stargazerCount languages(first: 100) { nodes { name } pageInfo { hasNextPage } } }
      }
    }
  }`;
  const fetchProfile = (authToken) => postGraphql(profileQuery, { login: username }, authToken);
  const data = await fetchProfile(token).catch(async (error) => {
    console.warn(`Authenticated GraphQL query failed; using the public profile. ${error.message}`);
    return fetchProfile("");
  });
  const repos = data.user.repositories.nodes;
  const canSeePrivate = data.viewer.login === username && repos.some(repo => repo.isPrivate);
  if (!canSeePrivate) {
    throw new Error(`Set PROFILE_TOKEN to a ${username} token that can read private repositories`);
  }
  const { languageCounts, stars } = summarizeRepos(repos);
  const ownedRepos = repos.length;
  const languages = [...languageCounts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "en"));
  const reposDetail = repos.map((repo) => ({
    name: repo.name,
    createdAt: repo.createdAt.slice(0, 10),
    languages: repo.languages.nodes.map(({ name }) => name),
    stargazerCount: repo.stargazerCount,
  }));

  const followers = data.user.followers.totalCount;
  const history = await loadHistory();
  history.followers = { ...(history.followers ?? {}), [today]: followers };
  const followersAt = (value) => {
    const cutoff = `${value}-12-31`;
    const dates = Object.keys(history.followers).filter((date) => date <= cutoff).sort();
    return dates.length
      ? { value: history.followers[dates[dates.length - 1]], recorded: true }
      : { value: followers, recorded: false };
  };
  const totalStarCount = reposDetail.reduce((sum, repo) => sum + repo.stargazerCount, 0);
  let starDates = [];
  let starHistoryAvailable = false;
  if (Array.isArray(history.starDates) && history.starDates.length === totalStarCount) {
    starDates = history.starDates;
    starHistoryAvailable = true;
  } else {
    try {
      starDates = await getStarDates(reposDetail, token);
      starHistoryAvailable = true;
      history.starDates = starDates;
    } catch (error) {
      console.warn(`Star history unavailable; using current totals for every year. ${error.message}`);
    }
  }
  await saveHistory(history);

  const contributionYears = (data.user.contributionsCollection.contributionYears ?? []).map(String);
  const trackedYears = [...new Set([year, ...contributionYears])]
    .filter((value) => Number(value) <= Number(year))
    .sort((a, b) => Number(b) - Number(a))
    .slice(0, 12);
  const alias = (value) => `y${value}`;
  const calendarFields = `totalCommitContributions
        totalIssueContributions
        totalPullRequestContributions
        totalRepositoriesWithContributedCommits
        contributionCalendar { totalContributions weeks { contributionDays { date contributionCount } } }`;
  const yearsQuery = `query($login: String!) {
    user(login: $login) {
      ${trackedYears.map((value) => `${alias(value)}: contributionsCollection(from: "${value}-01-01T00:00:00Z", to: "${value === year ? today : `${value}-12-31`}T23:59:59Z") {
        ${calendarFields}
      }`).join("\n      ")}
    }
  }`;
  const fetchYears = (authToken) => postGraphql(yearsQuery, { login: username }, authToken);
  const yearData = await fetchYears(token).catch(async (error) => {
    console.warn(`Authenticated multi-year query failed; using the public profile. ${error.message}`);
    return fetchYears("");
  });
  const years = {};
  for (const value of trackedYears) {
    const raw = yearData.user[alias(value)];
    if (!raw) continue;
    const monthly = Array(12).fill(0);
    for (const { contributionDays } of raw.contributionCalendar.weeks) {
      for (const { date, contributionCount } of contributionDays) {
        if (date.startsWith(value)) monthly[Number(date.slice(5, 7)) - 1] += contributionCount;
      }
    }
    const total = raw.contributionCalendar.totalContributions;
    if (monthly.reduce((sum, count) => sum + count, 0) !== total) {
      throw new Error(`Monthly contributions for ${value} do not match the calendar total`);
    }
    const cutoff = `${value}-12-31`;
    const reposAtYear = reposDetail.filter((repo) => repo.createdAt <= cutoff);
    const yearLanguageCounts = new Map();
    for (const repo of reposAtYear) {
      for (const name of repo.languages) {
        yearLanguageCounts.set(name, (yearLanguageCounts.get(name) ?? 0) + 1);
      }
    }
    const yearLanguages = [...yearLanguageCounts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "en"));
    const followerSnapshot = followersAt(value);
    years[value] = {
      total,
      monthly,
      activity: {
        totalCommitContributions: raw.totalCommitContributions,
        totalIssueContributions: raw.totalIssueContributions,
        totalPullRequestContributions: raw.totalPullRequestContributions,
        totalRepositoriesWithContributedCommits: raw.totalRepositoriesWithContributedCommits,
      },
      stars: starHistoryAvailable ? starDates.filter((date) => date <= cutoff).length : stars,
      ownedRepos: reposAtYear.length,
      followers: followerSnapshot.value,
      followersRecorded: followerSnapshot.recorded,
      languages: yearLanguages,
    };
  }
  const current = years[year] ?? years[trackedYears[0]];
  return {
    activity: current.activity,
    currentYear: year,
    followers,
    languages,
    monthly: current.monthly,
    ownedRepos,
    stars,
    total: current.total,
    years,
  };
}

function escapeXml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&apos;",
  })[character]);
}

function text(x, y, value, size, fill = palette.ink, weight = 400, anchor = "start") {
  return `<text x="${x}" y="${y}" style="fill:${fill}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}">${escapeXml(value)}</text>`;
}

function rule(y, x = 30, width = 624) {
  return `<path d="M${x} ${y}H${x + width}" style="stroke:${palette.border}" stroke-width="1.5"/>`;
}

function profileCard({ monthly, total, activity }) {
  const max = Math.max(1, ...monthly);
  const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
  const bars = monthly.map((value, index) => {
    const height = Math.max(value ? 5 : 3, Math.round(value * 114 / max));
    const x = 56 + index * 52;
    return `<rect x="${x - 19}" y="${216 - height}" width="38" height="${height}" rx="5" style="fill:${colors[index % 3]}" opacity="${value ? 1 : 0.35}"/>`
      + text(x, 246, months[index], 18, palette.muted, 500, "middle");
  });
  const count = activity.totalRepositoriesWithContributedCommits;
  return [
    text(30, 43, username, 32, palette.ink, 700),
    text(30, 72, `${number(count)} ${count === 1 ? "repo" : "repos"} with commits in ${year}`, 19, palette.muted),
    text(654, 44, number(total), 39, palette.rose, 700, "end"),
    text(654, 72, `contributions in ${year}`, 19, palette.muted, 500, "end"),
    rule(86),
    ...bars,
  ];
}

function languagesCard({ languages }) {
  const total = languages.reduce((sum, [, count]) => sum + count, 0);
  const content = [
    text(30, 46, "Languages by repo", 29, palette.ink, 650),
    text(654, 45, `${languages.length} ${languages.length === 1 ? "language" : "languages"}`, 19, palette.muted, 500, "end"),
  ];
  if (!languages.length) return [...content, text(30, 142, "No public language data yet", 20, palette.muted)];
  content.push('<clipPath id="bar"><rect x="30" y="69" width="624" height="16" rx="8"/></clipPath>', '<g clip-path="url(#bar)">');
  let offset = 30;
  for (const [index, [, count]] of languages.entries()) {
    const right = offset + count * 624 / total;
    content.push(`<rect x="${offset.toFixed(2)}" y="69" width="${(right - offset).toFixed(2)}" height="16" style="fill:${colors[index % colors.length]}"/>`);
    offset = right;
  }
  content.push("</g>");
  const rows = Math.ceil(languages.length / 2);
  const step = Math.min(51, 152 / rows);
  const size = Math.min(21, Math.floor(step * 0.73));
  languages.forEach(([name, count], index) => {
    const x = 30 + (index % 2) * 326;
    const y = Math.round(104 + (Math.floor(index / 2) + 0.5) * step + size / 3);
    const share = Math.round(count * 100 / total);
    content.push(`<circle cx="${x + 7}" cy="${y - Math.round(size / 3)}" r="${Math.min(7, size / 3)}" style="fill:${colors[index % colors.length]}"/>`);
    content.push(text(x + 24, y, name, Math.min(size, Math.floor(325 / name.length)), palette.ink, 550));
    content.push(text(x + 298, y, `${share}%`, size, palette.muted, 500, "end"));
  });
  return content;
}

function statsCard({ activity, stars, ownedRepos, followers }) {
  const metrics = [
    ["Stars", stars, palette.rose],
    ["Owned repos", ownedRepos, palette.blue],
    ["Followers", followers, palette.leaf],
    [`Commits in ${year}`, activity.totalCommitContributions, palette.blue],
    [`PRs in ${year}`, activity.totalPullRequestContributions, palette.leaf],
    [`Issues in ${year}`, activity.totalIssueContributions, palette.rose],
  ];
  const content = [text(30, 46, "GitHub stats", 29, palette.ink, 650), rule(64), rule(160)];
  metrics.forEach(([label, value, color], index) => {
    const x = 134 + (index % 3) * 208;
    const y = index < 3 ? 110 : 209;
    content.push(text(x, y, number(value), 36, color, 700, "middle"));
    content.push(text(x, y + 28, label, 19, palette.muted, 500, "middle"));
  });
  return content;
}

function renderProfile(profile, artwork) {
  const cardHeight = 270;
  const gap = 15;
  const cards = [profileCard, languagesCard, statsCard];
  const height = cards.length * cardHeight + (cards.length - 1) * gap;
  const stack = cards.map((render, index) => `<g transform="translate(0 ${index * (cardHeight + gap)})">
    <rect x="1" y="1" width="682" height="${cardHeight - 2}" rx="15" style="fill:${palette.background};stroke:${palette.border}" stroke-width="2"/>
    ${render(profile).join("\n    ")}
  </g>`).join("\n  ");
  // The 330 x 900 PNG has 52 transparent rows above the hair and 8 below the shoes.
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1008" height="${height}" viewBox="0 0 1008 ${height}" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,Arial,sans-serif" role="img">
  <title>${username}: GitHub activity, languages and stats</title>
  <style>
    :root { color-scheme: light dark; }
    :root {
      --bg: #fffaf8;
      --border: #eadde1;
      --ink: #38343a;
      --muted: #70656d;
      --rose: #b45e76;
      --blue: #557891;
      --leaf: #5e7c60;
      --c0: #cf8191; --c1: #8faec2; --c2: #90ab8a; --c3: #dfb76f;
      --c4: #b5a1bb; --c5: #8bbdb7; --c6: #d39a7c; --c7: #9babb5;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #211b1f;
        --border: #3d323a;
        --ink: #ece3e8;
        --muted: #a4969f;
        --rose: #e28ca1;
        --blue: #8fb7d1;
        --leaf: #8fae91;
        --c0: #d88fa0; --c1: #9cbdd2; --c2: #9cba97; --c3: #e5c27f;
        --c4: #c3aecb; --c5: #99c9c3; --c6: #dfa88a; --c7: #a8bac7;
      }
    }
  </style>
  ${stack}
  <rect id="backdrop" x="699" width="309" height="${height}" rx="15" style="fill:${palette.background}"/>
  <clipPath id="artwork"><rect x="699" y="0" width="309" height="${height}" rx="15"/></clipPath>
  <image clip-path="url(#artwork)" x="699" y="0" width="309" height="${height}" preserveAspectRatio="xMidYMid meet" href="data:${artwork.mime};base64,${artwork.data}" xlink:href="data:${artwork.mime};base64,${artwork.data}"/>
</svg>\n`;
}

const artworkMimes = new Map([
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".webp", "image/webp"],
  [".gif", "image/gif"],
  [".avif", "image/avif"],
  [".svg", "image/svg+xml"],
]);

async function loadArtwork() {
  const candidates = [];
  if (process.env.PROFILE_ARTWORK) {
    candidates.push(pathToFileURL(resolve(process.env.PROFILE_ARTWORK)));
  }
  for (const name of ["artwork.png", "artwork.jpg", "artwork.jpeg", "artwork.webp", "artwork.gif", "artwork.avif", "reze-cropped.png"]) {
    candidates.push(new URL(`../assets/${name}`, import.meta.url));
  }
  for (const fileUrl of candidates) {
    const extension = fileUrl.pathname.slice(fileUrl.pathname.lastIndexOf(".")).toLowerCase();
    const mime = artworkMimes.get(extension);
    if (!mime) continue;
    try {
      const data = await readFile(fileUrl, "base64");
      if (!data) throw new Error(`${fileUrl.pathname} is empty`);
      return { data, mime, source: fileUrl.pathname, fileUrl, extension };
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  throw new Error("No artwork found; add assets/artwork.png (or .jpg/.webp/.gif/.avif/.svg)");
}

async function writeSiteData(profile, artwork) {
  await mkdir(docsDir, { recursive: true });
  const artworkName = `artwork${artwork.extension}`;
  await copyFile(artwork.fileUrl, new URL(artworkName, docsDir));
  const data = {
    username,
    year,
    currentYear: profile.currentYear,
    followers: profile.followers,
    stars: profile.stars,
    ownedRepos: profile.ownedRepos,
    languages: profile.languages,
    years: profile.years,
    artwork: artworkName,
  };
  await writeFile(new URL("profile.json", docsDir), `${JSON.stringify(data, null, 2)}\n`);
}

const profile = await getProfile();
const artwork = await loadArtwork();
await mkdir(outputDir, { recursive: true });
await writeFile(profileSvg, renderProfile(profile, artwork));
await writeSiteData(profile, artwork);
console.log(`Using artwork: ${artwork.source}`);
console.log(`Generated profile: ${profile.total} contributions, ${profile.stars} stars, ${profile.ownedRepos} owned repos, ${profile.languages.length} languages.`);
