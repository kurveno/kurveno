const REFRESH_MS = 10000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const number = new Intl.NumberFormat("en-US").format;

const cardsRoot = document.getElementById("cards");
const artworkImg = document.getElementById("artwork");
const yearsNav = document.getElementById("years");
let signature = "";
let artworkName = "";
let data = null;
let activeYear = null;

function esc(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

function profileUrl(username, params = {}) {
  const query = new URLSearchParams(params).toString();
  return `https://github.com/${username}${query ? `?${query}` : ""}`;
}

function languageUrl(username, language) {
  return `${profileUrl(username, { tab: "repositories" })}&language=${encodeURIComponent(language.toLowerCase())}`;
}

function overviewRangeUrl(username, from, to) {
  return profileUrl(username, { tab: "overview", from, to });
}

function commitsUrl(username, from, to) {
  return `https://github.com/search?q=${encodeURIComponent(`author:${username} author-date:${from}..${to}`)}&type=commits`;
}

function monthRange(year, index) {
  const month = String(index + 1).padStart(2, "0");
  const lastDay = new Date(Date.UTC(Number(year), index + 1, 0)).getUTCDate();
  return [`${year}-${month}-01`, `${year}-${month}-${String(lastDay).padStart(2, "0")}`];
}

function searchUrl(username, kind, year) {
  const range = `created:${year}-01-01..${year}-12-31`;
  return `https://github.com/search?q=${encodeURIComponent(`author:${username} type:${kind} ${range}`)}&type=${kind === "pr" ? "pullrequests" : "issues"}`;
}

function activityCard(data, year, yearData) {
  const { username } = data;
  const { monthly, total, activity } = yearData;
  const max = Math.max(1, ...monthly);
  const yearRange = [`${year}-01-01`, `${year}-12-31`];
  const overviewUrl = overviewRangeUrl(username, ...yearRange);
  const bars = monthly.map((value, index) => {
    const height = Math.max(value ? 5 : 3, Math.round(value * 114 / max));
    const label = `${MONTHS[index]} ${year}: ${number(value)} contribution${value === 1 ? "" : "s"}`;
    const href = commitsUrl(username, ...monthRange(year, index));
    return `<a class="bar-slot tip" href="${href}" data-tip="${esc(label)}" aria-label="${esc(label)}">
        <span class="bar" style="height:${height}px;background:var(--c${index % 3});opacity:${value ? 1 : 0.35}"></span>
        <span class="bar-label">${MONTHS[index]}</span>
      </a>`;
  }).join("");
  const repoCount = activity.totalRepositoriesWithContributedCommits;
  return `<section class="card">
      <div class="card-head">
        <div class="head-left">
          <a class="username" href="${profileUrl(username)}">${esc(username)}</a>
          <a class="sub sub-link" href="${overviewUrl}">${number(repoCount)} ${repoCount === 1 ? "repo" : "repos"} with commits in ${esc(year)}</a>
        </div>
        <div class="head-right">
          <a class="total" href="${overviewUrl}">${number(total)}</a>
          <a class="sub sub-link" href="${overviewUrl}">contributions in ${esc(year)}</a>
        </div>
      </div>
      <hr class="rule">
      <div class="bars">${bars}</div>
    </section>`;
}

function languagesCard(data, year, yearData) {
  const { username } = data;
  const languages = yearData.languages ?? [];
  const total = languages.reduce((sum, [, count]) => sum + count, 0);
  const head = `<div class="card-head">
      <h2 class="card-title">Languages by repo</h2>
      <p class="sub">${languages.length} ${languages.length === 1 ? "language" : "languages"}</p>
    </div>`;
  if (!languages.length) {
    return `<section class="card">${head}<p class="sub">No public language data yet</p></section>`;
  }
  const segments = languages.map(([name, count], index) => {
    const share = Math.round(count * 100 / total);
    const label = `${name}: ${share}% (${number(count)} ${count === 1 ? "repo" : "repos"})`;
    return `<a class="bar-segment tip" style="width:${(count / total * 100).toFixed(3)}%;background:var(--c${index % 8})" href="${languageUrl(username, name)}" data-tip="${esc(label)}" aria-label="${esc(label)}"></a>`;
  }).join("");
  const rowCount = Math.ceil(languages.length / 2);
  const step = Math.min(51, 152 / rowCount);
  const size = Math.min(21, Math.floor(step * 0.73));
  const rows = languages.map(([name, count], index) => {
    const share = Math.round(count * 100 / total);
    const label = `${name}: ${number(count)} ${count === 1 ? "repo" : "repos"}`;
    return `<a class="lang-row" href="${languageUrl(username, name)}" title="${esc(label)}">
        <span class="lang-dot" style="background:var(--c${index % 8})"></span>
        <span class="lang-name">${esc(name)}</span>
        <span class="lang-share">${share}%</span>
      </a>`;
  }).join("");
  return `<section class="card">
      ${head}
      <div class="bar-track">${segments}</div>
      <div class="lang-grid" style="--row-step:${step.toFixed(2)}px;--lang-size:${size}px">${rows}</div>
    </section>`;
}

function statsCard(data, year, yearData) {
  const { username } = data;
  const { activity, stars, ownedRepos, followers, followersRecorded } = yearData;
  const metrics = [
    ["Stars", stars, "var(--rose)", profileUrl(username, { tab: "stars" }), `Stars as of ${year}`],
    ["Owned repos", ownedRepos, "var(--blue)", profileUrl(username, { tab: "repositories" }), `Owned repos as of ${year}`],
    ["Followers", followers, "var(--leaf)", profileUrl(username, { tab: "followers" }), `Followers${followersRecorded ? ` as of ${year}` : " (all-time; GitHub has no follower history)"}`],
    [`Commits in ${year}`, activity.totalCommitContributions, "var(--blue)", commitsUrl(username, `${year}-01-01`, `${year}-12-31`), `Commits in ${year}`],
    [`PRs in ${year}`, activity.totalPullRequestContributions, "var(--leaf)", searchUrl(username, "pr", year), `PRs in ${year}`],
    [`Issues in ${year}`, activity.totalIssueContributions, "var(--rose)", searchUrl(username, "issue", year), `Issues in ${year}`],
  ];
  const renderMetric = ([label, value, color, href, tip]) => `<a class="metric" href="${href}" title="${esc(tip)}: ${number(value)}">
      <span class="metric-value" style="color:${color}">${number(value)}</span>
      <span class="metric-label">${esc(label)}</span>
    </a>`;
  const firstRow = metrics.slice(0, 3).map(renderMetric).join("");
  const secondRow = metrics.slice(3).map(renderMetric).join("");
  return `<section class="card stats">
      <h2 class="card-title">GitHub stats</h2>
      <hr class="rule">
      <div class="metrics">${firstRow}</div>
      <hr class="rule">
      <div class="metrics">${secondRow}</div>
    </section>`;
}

function render() {
  if (!data) return;
  const years = Object.keys(data.years ?? {}).sort((a, b) => Number(b) - Number(a));
  if (!years.length) return;
  if (!activeYear || !years.includes(activeYear)) {
    activeYear = years.includes(String(data.year)) ? String(data.year) : years[0];
  }
  yearsNav.innerHTML = years.map((value) => `<button class="year-pill" type="button" data-year="${value}" aria-pressed="${value === activeYear}">${value}</button>`).join("");
  const yearData = data.years[activeYear];
  cardsRoot.innerHTML = [
    activityCard(data, activeYear, yearData),
    languagesCard(data, activeYear, yearData),
    statsCard(data, activeYear, yearData),
  ].join("");
  if (data.artwork && data.artwork !== artworkName) {
    artworkName = data.artwork;
    artworkImg.src = `./${artworkName}`;
  }
}

yearsNav.addEventListener("click", (event) => {
  const button = event.target.closest(".year-pill");
  if (!button) return;
  activeYear = button.dataset.year;
  render();
});

async function poll() {
  try {
    const response = await fetch(`./profile.json?ts=${Date.now()}`, { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const text = await response.text();
    if (text !== signature) {
      signature = text;
      data = JSON.parse(text);
      render();
    }
  } catch (error) {
    console.warn("Profile refresh failed:", error.message);
  } finally {
    setTimeout(poll, REFRESH_MS);
  }
}

poll();
