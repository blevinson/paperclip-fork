import { describe, expect, it } from "vitest";
import { extractGitShas, parseGitHubRepoUrl } from "../sha-verify.js";

describe("extractGitShas", () => {
  it("extracts a 7-char short SHA", () => {
    expect(extractGitShas("committed at abc1234")).toEqual(["abc1234"]);
  });

  it("extracts a full 40-char SHA", () => {
    const sha = "84ccb453f2a1b7d9e6c3a2b1f4e8d7c6b5a4f3e2";
    expect(extractGitShas(`see commit ${sha}`)).toEqual([sha]);
  });

  it("deduplicates repeated SHAs", () => {
    expect(extractGitShas("abc1234 and abc1234 again")).toEqual(["abc1234"]);
  });

  it("filters all-zero strings", () => {
    expect(extractGitShas("ref 0000000")).toEqual([]);
  });

  it("filters pure-decimal strings", () => {
    expect(extractGitShas("version 12345678")).toEqual([]);
  });

  it("returns empty for comment with no SHAs", () => {
    expect(extractGitShas("Completed the work. See PR #42.")).toEqual([]);
  });

  it("extracts multiple distinct SHAs", () => {
    const result = extractGitShas("merged abc1234 and def5678");
    expect(result).toContain("abc1234");
    expect(result).toContain("def5678");
    expect(result).toHaveLength(2);
  });

  it("handles mixed-case by lowercasing", () => {
    expect(extractGitShas("commit ABC1234")).toEqual(["abc1234"]);
  });
});

describe("parseGitHubRepoUrl", () => {
  it("parses HTTPS URL with .git suffix", () => {
    expect(parseGitHubRepoUrl("https://github.com/acme/my-repo.git")).toEqual({
      owner: "acme",
      repo: "my-repo",
    });
  });

  it("parses HTTPS URL without .git suffix", () => {
    expect(parseGitHubRepoUrl("https://github.com/acme/my-repo")).toEqual({
      owner: "acme",
      repo: "my-repo",
    });
  });

  it("parses SSH URL", () => {
    expect(parseGitHubRepoUrl("git@github.com:acme/my-repo.git")).toEqual({
      owner: "acme",
      repo: "my-repo",
    });
  });

  it("returns null for non-GitHub URL", () => {
    expect(parseGitHubRepoUrl("https://gitlab.com/acme/repo.git")).toBeNull();
  });

  it("returns null for empty string", () => {
    expect(parseGitHubRepoUrl("")).toBeNull();
  });

  it("parses paperclipai/paperclip repo URL", () => {
    expect(parseGitHubRepoUrl("https://github.com/paperclipai/paperclip.git")).toEqual({
      owner: "paperclipai",
      repo: "paperclip",
    });
  });
});
