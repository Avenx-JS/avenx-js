import fs from 'node:fs';
import path from 'node:path';

const {
  GITHUB_TOKEN,
  GITHUB_REPOSITORY,
  GITHUB_SERVER_URL = 'https://github.com',
  GITHUB_RUN_ID,
  WORKFLOW_KEY,
  WORKFLOW_NAME,
  LOGS_DIR = 'failure-logs',
} = process.env;

if (!GITHUB_TOKEN || !GITHUB_REPOSITORY || !WORKFLOW_KEY || !WORKFLOW_NAME) {
  console.error('Missing required environment variables.');
  process.exit(1);
}

const [owner, repo] = GITHUB_REPOSITORY.split('/');
const runUrl = `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}`;
const marker = `<!-- nightly-failure:${WORKFLOW_KEY} -->`;
const issueTitle = `[nightly] ${WORKFLOW_NAME} failure`;
const timestamp = new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC';

// Strip ANSI escape codes from terminal output
const stripAnsi = (str) => str.replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '');

function collectLogFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectLogFiles(fullPath));
    } else if (entry.name.endsWith('.log')) {
      results.push(fullPath);
    }
  }
  return results.sort();
}

function extractFailureSummary(rawText) {
  const lines = stripAnsi(rawText).split(/\r?\n/);
  const failurePattern =
    /(AssertionError|Error:|FAIL\b|not ok\b|Property failed|Counterexample|Expected:|Received:|^\s*\d+\)\s+\[)/i;

  const hitIndices = [];
  lines.forEach((line, idx) => {
    if (failurePattern.test(line)) hitIndices.push(idx);
  });

  let snippet;
  if (hitIndices.length > 0) {
    // Capture context around the first failure block (up to 45 lines)
    const start = Math.max(0, hitIndices[0] - 2);
    snippet = lines
      .slice(start, start + 45)
      .join('\n')
      .trim();
  } else {
    // Fallback: last 35 non-empty lines
    snippet = lines
      .filter((l) => l.trim() !== '')
      .slice(-35)
      .join('\n')
      .trim();
  }

  return snippet.slice(0, 3000) || '(No failure output captured in log)';
}

function buildFailureSection() {
  const files = collectLogFiles(LOGS_DIR);
  if (files.length === 0) {
    return '_No failure logs were uploaded._';
  }

  // Group identical failure snippets (e.g. Node 18/20/22 hitting the exact same bug)
  const grouped = new Map();
  for (const file of files) {
    const label = path.basename(file, '.log');
    const summary = extractFailureSummary(fs.readFileSync(file, 'utf8'));
    if (!grouped.has(summary)) {
      grouped.set(summary, [label]);
    } else {
      grouped.get(summary).push(label);
    }
  }

  const sections = [];
  for (const [summary, labels] of grouped.entries()) {
    sections.push(`### ${labels.join(', ')}\n\`\`\`text\n${summary}\n\`\`\``);
  }
  return sections.join('\n\n');
}

async function ghRequest(endpoint, options = {}) {
  const res = await fetch(`https://api.github.com${endpoint}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
      ...options.headers,
    },
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GitHub API ${res.status} on ${endpoint}: ${body}`);
  }
  return res.json();
}

async function main() {
  const failureDetails = buildFailureSection();

  // Find an existing open issue for this workflow
  const openIssues = await ghRequest(`/repos/${owner}/${repo}/issues?state=open&per_page=100`);
  const existing = openIssues.find((issue) => !issue.pull_request && issue.body && issue.body.includes(marker));

  const body = [
    marker,
    `The scheduled **${WORKFLOW_NAME}** workflow failed.`,
    '',
    `- **Latest failed run:** ${runUrl}`,
    `- **Last failed at:** ${timestamp}`,
    '',
    '## Failure excerpt',
    failureDetails,
    '',
    '_This issue is updated in place on consecutive failures to avoid daily notification spam. Close this issue once the underlying failure is resolved._',
  ].join('\n');

  if (existing) {
    await ghRequest(`/repos/${owner}/${repo}/issues/${existing.number}`, {
      method: 'PATCH',
      body: JSON.stringify({ body }),
    });
    console.log(`Updated existing issue #${existing.number} in place (no new notification).`);
  } else {
    const created = await ghRequest(`/repos/${owner}/${repo}/issues`, {
      method: 'POST',
      body: JSON.stringify({
        title: issueTitle,
        body,
      }),
    });
    console.log(`Created new issue #${created.number}.`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
