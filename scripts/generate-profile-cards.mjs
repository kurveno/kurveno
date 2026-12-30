import { mkdir, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";

const username = "kurveno";
const year = new Date().getUTCFullYear();
const today = new Date().toISOString().slice(0, 10);
const githubToken = process.env.GITHUB_TOKEN ?? execFileSync("gh", ["auth", "token"], { encoding: "utf8" }).trim();
const outputDir = new URL("../assets/generated/", import.meta.url);
const palette = {
  background: "#fffaf8",
  border: "#eadde1",
  ink: "#38343a",
  muted: "#776d73",
  rose: "#c87989",
  roseLight: "#e8b8b6",
  blue: "#8faec2",
  blueLight: "#c7dce5",
  leaf: "#8da58a",
  leafLight: "#c6d5bc",
  white: "#ffffff",
};

function escapeXml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&apos;",
  })[character]);
}

function number(value) {
  return new Intl.NumberFormat("en-US").format(value);
}

function card(content) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="684" height="220" viewBox="0 0 684 220" role="img">
  <rect x="1" y="1" width="682" height="218" rx="12" fill="${palette.background}" stroke="${palette.border}" stroke-width="2"/>
  ${content}
</svg>\n`;
}

function text(x, y, value, size, fill, weight = 400, anchor = "start") {
  return `<text x="${x}" y="${y}" fill="${fill}" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,Arial,sans-serif" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}">${escapeXml(value)}</text>`;
}

async function github(path) {
  const headers = {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${githubToken}`,
    "User-Agent": "kurveno-profile-card-builder",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const response = await fetch(`https://api.github.com${path}`, { headers });
  if (!response.ok) throw new Error(`GitHub API ${path}: ${response.status} ${response.statusText}`);
  return response.json();
}

async function yearlyContributionStats() {
  const response = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${githubToken}`,
      "Content-Type": "application/json",
      "User-Agent": "kurveno-profile-card-builder",
    },
    body: JSON.stringify({
      query: `query($login: String!, $from: DateTime!, $to: DateTime!) {
        user(login: $login) {
          contributionsCollection(from: $from, to: $to) {
            totalCommitContributions
            totalIssueContributions
            totalPullRequestContributions
            totalRepositoriesWithContributedCommits
          }
        }
      }`,
      variables: {
        login: username,
        from: `${year}-01-01T00:00:00Z`,
        to: `${today}T23:59:59Z`,
      },
    }),
  });
  if (!response.ok) throw new Error(`GitHub GraphQL: ${response.status} ${response.statusText}`);
  const result = await response.json();
  if (result.errors?.length) throw new Error(`GitHub GraphQL: ${result.errors[0].message}`);
  return result.data.user.contributionsCollection;
}

function parseContributions(html) {
  const tips = new Map();
  for (const match of html.matchAll(/<tool-tip\b([^>]*)>([\s\S]*?)<\/tool-tip>/gi)) {
    const target = match[1].match(/\bfor="([^"]+)"/i)?.[1];
    if (target) tips.set(target, match[2].replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim());
  }

  const monthly = Array(12).fill(0);
  let total = 0;
  const cellPattern = /<td\b([^>]*\bclass="ContributionCalendar-day"[^>]*)>/gi;
  for (const match of html.matchAll(cellPattern)) {
    const attributes = match[1];
    const date = attributes.match(/\bdata-date="(\d{4}-\d{2}-\d{2})"/)?.[1];
    const id = attributes.match(/\bid="([^"]+)"/)?.[1];
    if (!date || !id) continue;
    const tooltip = tips.get(id) ?? "";
    const count = Number((tooltip.match(/([\d,]+)\s+contributions?/i)?.[1] ?? "0").replaceAll(",", ""));
    monthly[Number(date.slice(5, 7)) - 1] += count;
    total += count;
  }
  return { total, monthly };
}

function profileCard(contributions, publicRepos) {
  const max = Math.max(1, ...contributions.monthly);
  const chartX = 34;
  const chartWidth = 616;
  const gap = 10;
  const barWidth = (chartWidth - gap * 11) / 12;
  const baseY = 177;
  const maxHeight = 76;
  const bars = contributions.monthly.map((value, index) => {
    const height = Math.max(value ? 4 : 2, (value / max) * maxHeight);
    const x = chartX + index * (barWidth + gap);
    const fill = index % 3 === 1 ? palette.blue : index % 3 === 2 ? palette.leaf : palette.rose;
    const label = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][index];
    return `<rect x="${x.toFixed(1)}" y="${(baseY - height).toFixed(1)}" width="${barWidth.toFixed(1)}" height="${height.toFixed(1)}" rx="4" fill="${fill}" opacity="${value ? "0.9" : "0.28"}"/>${text(x + barWidth / 2, 198, label, 9, palette.muted, 500, "middle")}`;
  }).join("");

  return card([
    text(28, 39, username, 21, palette.ink, 650),
    text(29, 59, `GITHUB ACTIVITY  ·  ${year}`, 10, palette.muted, 600),
    text(656, 43, number(contributions.total), 25, palette.rose, 700, "end"),
    text(656, 59, `${publicRepos} public repos`, 10, palette.muted, 500, "end"),
    `<line x1="28" y1="79" x2="656" y2="79" stroke="${palette.border}" stroke-width="1"/>`,
    `<line x1="28" y1="178" x2="656" y2="178" stroke="${palette.border}" stroke-width="1"/>`,
    bars,
  ].join("\n"));
}

function languagesCard(languages) {
  const total = languages.reduce((sum, [, repoCount]) => sum + repoCount, 0);
  const colors = [palette.rose, palette.blue, palette.leaf, "#d8b979", "#b5a1bb", "#9babb5", "#d39a7c", "#7d9b89"];
  const title = text(28, 39, "Languages by repo", 20, palette.ink, 650);
  let content = [title, text(28, 59, `${languages.length} languages  ·  share of repo occurrences`, 10, palette.muted, 500)];
  const barX = 28;
  const barY = 72;
  const barWidth = 628;
  let offset = 0;
  for (const [index, [, repoCount]] of languages.entries()) {
    const width = total ? (repoCount / total) * barWidth : 0;
    content.push(`<rect x="${barX + offset}" y="${barY}" width="${width}" height="8" fill="${colors[index % colors.length]}"/>`);
    offset += width;
  }
  if (languages.length) content.push(`<rect x="${barX}" y="${barY}" width="${barWidth}" height="8" rx="4" fill="none" stroke="${palette.border}" stroke-width="1"/>`);

  const rows = Math.max(1, Math.ceil(languages.length / 2));
  const rowGap = Math.min(24, 100 / rows);
  const labelSize = rows > 6 ? 9 : 11;
  languages.forEach(([language, repoCount], index) => {
    const column = Math.floor(index / rows);
    const row = index % rows;
    const x = column === 0 ? 28 : 350;
    const y = 103 + row * rowGap;
    const percent = total ? Math.round((repoCount / total) * 100) : 0;
    const color = colors[index % colors.length];
    content.push(`<circle cx="${x + 5}" cy="${y - 4}" r="5" fill="${color}"/>`);
    content.push(text(x + 16, y, language, labelSize, palette.ink, 550));
    content.push(text(x + 298, y, `${repoCount} ${repoCount === 1 ? "repo" : "repos"}  ·  ${percent}%`, 10, palette.muted, 500, "end"));
  });
  if (!languages.length) content.push(text(28, 118, "No public repository language data", 12, palette.muted));
  return card(content.join("\n"));
}

function statsCard(repos, contributions, contributionStats) {
  const metrics = [
    ["Total stars", repos.reduce((sum, repo) => sum + repo.stargazers_count, 0), palette.rose],
    ["Total commits", contributionStats.totalCommitContributions, palette.blue],
    ["Total PRs", contributionStats.totalPullRequestContributions, palette.leaf],
    ["Total issues", contributionStats.totalIssueContributions, palette.blue],
    ["Contributed to", contributionStats.totalRepositoriesWithContributedCommits, palette.leaf],
    ["Public repos", repos.length, palette.rose],
  ];
  const content = [text(28, 42, "Stats", 21, palette.ink, 650)];
  content.push(`<line x1="28" y1="58" x2="656" y2="58" stroke="${palette.border}" stroke-width="1"/>`);
  metrics.forEach(([label, value, color], index) => {
    const column = index % 3;
    const row = Math.floor(index / 3);
    const x = 28 + column * 207;
    const top = row === 0 ? 112 : 184;
    content.push(text(x, top, number(value), 27, color, 700));
    content.push(text(x, top + 21, label, 11, palette.muted, 500));
  });
  content.push(`<line x1="28" y1="143" x2="656" y2="143" stroke="${palette.border}" stroke-width="1"/>`);
  return card(content.join("\n"));
}

const repos = await github(`/users/${username}/repos?per_page=100&type=owner&sort=updated`);
const contributionStatsPromise = yearlyContributionStats();
const contributionResponse = await fetch(`https://github.com/users/${username}/contributions?to=${today}`, {
  headers: { "User-Agent": "kurveno-profile-card-builder" },
});
if (!contributionResponse.ok) throw new Error(`Contribution page: ${contributionResponse.status}`);
const contributions = parseContributions(await contributionResponse.text());
if (!contributions.monthly.some(Boolean)) throw new Error("Contribution graph did not contain activity data");
const contributionStats = await contributionStatsPromise;

const repoLanguages = await Promise.all(repos.map(async (repo) => [
  repo,
  await github(`/repos/${username}/${repo.name}/languages`),
]));
const languageBytes = new Map();
for (const [, breakdown] of repoLanguages) {
  for (const language of Object.keys(breakdown)) {
    languageBytes.set(language, (languageBytes.get(language) ?? 0) + 1);
  }
}
const languages = [...languageBytes.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
await mkdir(outputDir, { recursive: true });
await Promise.all([
  writeFile(new URL("profile.svg", outputDir), profileCard(contributions, repos.length)),
  writeFile(new URL("languages.svg", outputDir), languagesCard(languages)),
  writeFile(new URL("stats.svg", outputDir), statsCard(repos, contributions, contributionStats)),
]);
console.log(`Generated three profile cards: ${contributions.total} contributions, ${repos.length} repos, ${languages.length} languages.`);
