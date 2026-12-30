import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";

const username = "kurveno";
const today = new Date().toISOString().slice(0, 10);
const year = today.slice(0, 4);
const outputDir = new URL("../assets/generated/", import.meta.url);
const palette = {
  background: "#fffaf8",
  border: "#eadde1",
  ink: "#38343a",
  muted: "#70656d",
  rose: "#b45e76",
  blue: "#557891",
  leaf: "#5e7c60",
};
const colors = ["#cf8191", "#8faec2", "#90ab8a", "#dfb76f", "#b5a1bb", "#8bbdb7", "#d39a7c", "#9babb5"];
const number = new Intl.NumberFormat("en-US").format;

function getProfile() {
  const query = `query($login: String!, $from: DateTime!, $to: DateTime!, $endCursor: String) {
    viewer { login }
    user(login: $login) {
      followers { totalCount }
      repositories(first: 100, after: $endCursor, ownerAffiliations: [OWNER]) {
        pageInfo { hasNextPage endCursor }
        nodes {
          stargazerCount
          languages(first: 100) { nodes { name } pageInfo { hasNextPage } }
        }
      }
      contributionsCollection(from: $from, to: $to) {
        totalCommitContributions
        totalIssueContributions
        totalPullRequestContributions
        totalRepositoriesWithContributedCommits
        contributionCalendar {
          totalContributions
          weeks { contributionDays { date contributionCount } }
        }
      }
    }
  }`;
  const pages = JSON.parse(execFileSync("gh", [
    "api", "graphql", "--paginate", "--slurp", "-f", `query=${query}`,
    "-f", `login=${username}`, "-f", `from=${year}-01-01T00:00:00Z`, "-f", `to=${today}T23:59:59Z`,
  ], { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 }));
  if (pages[0].data.viewer.login !== username) {
    throw new Error(`Set GH_TOKEN to a ${username} token with private repository access`);
  }
  const { followers, contributionsCollection: activity } = pages[0].data.user;
  const repos = pages.flatMap(page => page.data.user.repositories.nodes);
  const languageCounts = new Map();
  let stars = 0;
  for (const repo of repos) {
    stars += repo.stargazerCount;
    if (repo.languages.pageInfo.hasNextPage) throw new Error("A repository has more than 100 languages");
    for (const { name } of repo.languages.nodes) {
      languageCounts.set(name, (languageCounts.get(name) ?? 0) + 1);
    }
  }
  const languages = [...languageCounts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "en"));
  const monthly = Array(12).fill(0);
  for (const { contributionDays } of activity.contributionCalendar.weeks) {
    for (const { date, contributionCount } of contributionDays) {
      if (date.startsWith(year)) monthly[Number(date.slice(5, 7)) - 1] += contributionCount;
    }
  }
  const total = activity.contributionCalendar.totalContributions;
  if (monthly.reduce((sum, count) => sum + count, 0) !== total) {
    throw new Error("Monthly contributions do not match the calendar total");
  }
  return { activity, monthly, total, languages, stars, ownedRepos: repos.length, followers: followers.totalCount };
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
  return `<text x="${x}" y="${y}" fill="${fill}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}">${escapeXml(value)}</text>`;
}

function rule(y) {
  return `<path d="M30 ${y}H654" stroke="${palette.border}" stroke-width="1.5"/>`;
}

function profileCard({ monthly, total, activity }) {
  const max = Math.max(1, ...monthly);
  const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
  const bars = monthly.map((value, index) => {
    const height = Math.max(value ? 5 : 3, Math.round(value * 114 / max));
    const x = 56 + index * 52;
    return `<rect x="${x - 19}" y="${216 - height}" width="38" height="${height}" rx="5" fill="${colors[index % 3]}" opacity="${value ? 1 : 0.35}"/>`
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
    content.push(`<rect x="${offset.toFixed(2)}" y="69" width="${(right - offset).toFixed(2)}" height="16" fill="${colors[index % colors.length]}"/>`);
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
    content.push(`<circle cx="${x + 7}" cy="${y - Math.round(size / 3)}" r="${Math.min(7, size / 3)}" fill="${colors[index % colors.length]}"/>`);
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

function renderProfile(profile, reze) {
  const cardHeight = 270;
  const gap = 15;
  const cards = [profileCard, languagesCard, statsCard];
  const height = cards.length * cardHeight + (cards.length - 1) * gap;
  const stack = cards.map((render, index) => `<g transform="translate(0 ${index * (cardHeight + gap)})">
    <rect x="1" y="1" width="682" height="${cardHeight - 2}" rx="15" fill="${palette.background}" stroke="${palette.border}" stroke-width="2"/>
    ${render(profile).join("\n    ")}
  </g>`).join("\n  ");
  // The 330 x 900 PNG has 52 transparent rows above the hair and 8 below the shoes.
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1008" height="${height}" viewBox="0 0 1008 ${height}" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,Arial,sans-serif" role="img">
  <title>${username}: GitHub activity, languages and stats with Reze</title>
  <style>@media (prefers-color-scheme: dark) { #backdrop { fill: #f6eef1; } }</style>
  ${stack}
  <rect id="backdrop" x="699" width="309" height="${height}" rx="15" fill="none"/>
  <svg x="688" width="320" height="${height}" viewBox="0 52 320 840" overflow="hidden">
    <image width="330" height="900" xlink:href="data:image/png;base64,${reze}"/>
  </svg>
</svg>\n`;
}

const profile = getProfile();
const reze = await readFile(new URL("../assets/reze-cropped.png", import.meta.url), "base64");
await mkdir(outputDir, { recursive: true });
await writeFile(new URL("profile.svg", outputDir), renderProfile(profile, reze));
console.log(`Generated profile: ${profile.total} contributions, ${profile.stars} stars, ${profile.ownedRepos} owned repos, ${profile.languages.length} languages.`);
