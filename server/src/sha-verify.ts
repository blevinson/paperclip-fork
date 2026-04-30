/**
 * SHA verification utilities for close-comment enforcement (FIN-744).
 *
 * When an agent posts a close-comment (status→done) containing a git SHA,
 * the server verifies that SHA exists in the configured repo before accepting
 * the comment. This prevents phantom-commit claims from closing tickets.
 */

import { eq } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { executionWorkspaces, projectWorkspaces } from "@paperclipai/db";

/** Matches 7–40 lowercase hex chars at word boundaries (git short and full SHAs). */
const GIT_SHA_RE = /\b([0-9a-f]{7,40})\b/gi;

/**
 * Extract all candidate git SHA strings from a comment body.
 * Filters out trivially non-SHA patterns (all-zeros, all-digits).
 */
export function extractGitShas(text: string): string[] {
  const seen = new Set<string>();
  for (const match of text.matchAll(GIT_SHA_RE)) {
    const sha = match[1].toLowerCase();
    // Skip all-zero and pure-decimal strings
    if (/^0+$/.test(sha) || /^[0-9]+$/.test(sha)) continue;
    seen.add(sha);
  }
  return [...seen];
}

interface GitHubRepo {
  owner: string;
  repo: string;
}

/**
 * Parse a GitHub remote URL (HTTPS or SSH) into { owner, repo }.
 * Returns null for non-GitHub URLs.
 */
export function parseGitHubRepoUrl(url: string): GitHubRepo | null {
  // https://github.com/owner/repo[.git]
  const httpsMatch = url.match(/github\.com[/:]([^/]+)\/([^/.]+?)(?:\.git)?$/);
  if (httpsMatch) return { owner: httpsMatch[1], repo: httpsMatch[2] };

  // git@github.com:owner/repo[.git]
  const sshMatch = url.match(/git@github\.com:([^/]+)\/([^/.]+?)(?:\.git)?$/);
  if (sshMatch) return { owner: sshMatch[1], repo: sshMatch[2] };

  return null;
}

/**
 * Check whether a commit SHA exists in a GitHub repo via the Commits API.
 *
 * Fail-open: returns true on network errors or unexpected HTTP status codes
 * to avoid blocking legitimate close-comments when GitHub is unreachable.
 *
 * Returns false only on unambiguous 404/422 (commit not found).
 */
export async function verifyShaInGitHub(
  sha: string,
  owner: string,
  repo: string,
): Promise<boolean> {
  try {
    const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${encodeURIComponent(sha)}`;
    const token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN;
    const headers: Record<string, string> = {
      "Accept": "application/vnd.github+json",
      "User-Agent": "paperclipai-sha-verify/1.0",
      "X-GitHub-Api-Version": "2022-11-28",
    };
    if (token) headers["Authorization"] = `Bearer ${token}`;

    const response = await fetch(url, { method: "GET", headers });

    if (response.status === 200) return true;
    if (response.status === 404 || response.status === 422) return false;
    // 401/403/429/5xx → fail-open
    return true;
  } catch {
    // Network error → fail-open
    return true;
  }
}

/**
 * Resolve the primary git repo URL for an issue by checking, in order:
 *   1. Its execution workspace (if any)
 *   2. Its project workspace (if any)
 *
 * Returns null when neither workspace has a repoUrl configured.
 */
export async function resolveIssueRepoUrl(
  issue: { executionWorkspaceId?: string | null; projectWorkspaceId?: string | null },
  db: Db,
): Promise<string | null> {
  if (issue.executionWorkspaceId) {
    const [ws] = await db
      .select({ repoUrl: executionWorkspaces.repoUrl })
      .from(executionWorkspaces)
      .where(eq(executionWorkspaces.id, issue.executionWorkspaceId))
      .limit(1);
    if (ws?.repoUrl) return ws.repoUrl;
  }
  if (issue.projectWorkspaceId) {
    const [ws] = await db
      .select({ repoUrl: projectWorkspaces.repoUrl })
      .from(projectWorkspaces)
      .where(eq(projectWorkspaces.id, issue.projectWorkspaceId))
      .limit(1);
    if (ws?.repoUrl) return ws.repoUrl;
  }
  return null;
}
