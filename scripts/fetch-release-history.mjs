import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pointerPath = path.join(root, 'src/data/release.json');
const outputPath = path.join(root, 'src/data/generated-releases.json');
const repository = 'maxistar/TextPad';
const stableTagPattern = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

async function getJson(url) {
  const token = process.env.GITHUB_TOKEN;
  const response = await fetch(url, {
    headers: {
      accept: 'application/vnd.github+json',
      'user-agent': 'simple-text-editor-website-release-history',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
  });
  if (!response.ok) throw new Error(`GitHub request failed (${response.status}): ${url}`);
  return response.json();
}

async function getText(url) {
  const response = await fetch(url, { headers: { 'user-agent': 'simple-text-editor-website-release-history' } });
  if (!response.ok) throw new Error(`Release file request failed (${response.status}): ${url}`);
  return response.text();
}

function parseGradleVersion(text, tag) {
  const versionNames = [...text.matchAll(/^\s*versionName\s+["']([^"']+)["']\s*$/gm)].map((match) => match[1]);
  const versionCodes = [...text.matchAll(/^\s*versionCode\s+(\d+)\s*$/gm)].map((match) => Number(match[1]));
  const versionName = tag.slice(1);

  if (
    versionNames.length !== 1 ||
    versionCodes.length !== 1 ||
    versionNames[0] !== versionName ||
    !Number.isSafeInteger(versionCodes[0]) ||
    versionCodes[0] < 1
  ) {
    throw new Error(`Release ${tag} has invalid or mismatched Gradle version metadata`);
  }

  return { versionName, versionCode: versionCodes[0] };
}

function parseChangelog(text, tag) {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines[0] && /^RELEASE NOTES\s*\(/i.test(lines[0])) lines.shift();
  const notes = lines.map((line) => line.replace(/^[-*]\s+/, '').trim()).filter(Boolean);

  if (!notes.length || notes.some((line) => /TODO:?\s*RELEASE[ _]NOTES/i.test(line))) {
    throw new Error(`Release ${tag} has empty or placeholder English release notes`);
  }

  return notes;
}

async function readRelease(githubRelease) {
  const tag = githubRelease.tag_name;
  if (!stableTagPattern.test(tag ?? '')) return null;

  const rawTagRoot = `https://raw.githubusercontent.com/${repository}/${tag}/`;
  const gradle = await getText(`${rawTagRoot}app/build.gradle`);
  const identity = parseGradleVersion(gradle, tag);
  const changelog = await getText(
    `${rawTagRoot}fastlane/metadata/android/en-US/changelogs/${identity.versionCode}.txt`,
  );
  const publishedAt = githubRelease.published_at;
  if (!publishedAt || Number.isNaN(Date.parse(publishedAt))) {
    throw new Error(`Release ${tag} has no valid GitHub publication date`);
  }

  return {
    ...identity,
    tag,
    publishedAt,
    releaseUrl: `https://github.com/${repository}/releases/tag/${tag}`,
    notes: parseChangelog(changelog, tag),
  };
}

async function mapWithLimit(items, limit, mapper) {
  const results = new Array(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(limit, items.length);

  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await mapper(items[index]);
    }
  }));

  return results;
}

async function fetchPublishedReleases() {
  const releases = [];
  for (let page = 1; ; page += 1) {
    const batch = await getJson(`https://api.github.com/repos/${repository}/releases?per_page=100&page=${page}`);
    if (!Array.isArray(batch)) throw new Error('GitHub releases response was not a list');
    releases.push(...batch.filter((release) => !release.draft && !release.prerelease));
    if (batch.length < 100) break;
  }
  return releases;
}

async function main() {
  const pointer = JSON.parse(await readFile(pointerPath, 'utf8'));
  if (!stableTagPattern.test(pointer.currentTag ?? '')) {
    throw new Error(`${path.relative(root, pointerPath)} must contain a stable currentTag such as v1.2.3`);
  }

  const githubReleases = await fetchPublishedReleases();
  const records = (await mapWithLimit(githubReleases, 8, readRelease))
    .filter(Boolean)
    .sort((a, b) => b.versionCode - a.versionCode);

  const seenVersionCodes = new Set();
  for (const release of records) {
    if (seenVersionCodes.has(release.versionCode)) {
      throw new Error(`Duplicate versionCode ${release.versionCode} in published stable releases`);
    }
    seenVersionCodes.add(release.versionCode);
  }

  const current = records.find((release) => release.tag === pointer.currentTag);
  if (!current) throw new Error(`Current release ${pointer.currentTag} was not found among published stable GitHub Releases`);

  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify({ currentTag: pointer.currentTag, current, releases: records }, null, 2)}\n`);
  console.log(`Fetched ${records.length} published stable TextPad releases; current website release is ${current.tag}.`);
}

main().catch((error) => {
  console.error(`Failed to generate TextPad release data: ${error.message}`);
  process.exitCode = 1;
});
