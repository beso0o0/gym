// PreToolUse hook: protects the main and develop branches.
// Blocks (exit 2, reason on stderr):
//   - file edits while on main/master/develop
//   - git commit/merge/rebase/cherry-pick/revert/am/reset --hard while on main/master/develop
//   - any git push that targets main/master/develop, or any push while on one of them
//   - any force push (-f, --force, --force-with-lease, --force-if-includes, +refspec)
// Pattern-based guardrail only. Real enforcement is GitHub branch protection.
// On any internal error it allows the call (exit 0) so a broken hook never bricks the session.
import { execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import path from "node:path";

const PROTECTED = new Set(["main", "master", "develop"]);
const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const SHELL_TOOLS = new Set(["Bash", "PowerShell"]);
const HISTORY_CMDS = new Set(["commit", "merge", "rebase", "cherry-pick", "revert", "am"]);

function block(reason) {
  process.stderr.write(`[protect-main] BLOCKED: ${reason}\n`);
  process.exit(2);
}

function nearestDir(p) {
  let dir = p;
  while (dir && !existsSync(dir)) {
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  if (!dir) return null;
  return statSync(dir).isDirectory() ? dir : path.dirname(dir);
}

function currentBranch(cwd) {
  if (!cwd) return null;
  try {
    return execFileSync("git", ["branch", "--show-current"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null; // not a git repo, or git unavailable
  }
}

const isProtectedRef = (t) =>
  /^(?:refs\/heads\/)?(?:main|master|develop)$/.test(t) ||
  /:(?:refs\/heads\/)?(?:main|master|develop)$/.test(t);

const isForceFlag = (t) =>
  /^(?:-f|--force|--force-with-lease(?:=.*)?|--force-if-includes|--mirror)$/.test(t) ||
  /^-[a-zA-Z]*f[a-zA-Z]*$/.test(t) ||
  /^\+./.test(t);

function checkShell(command, cwd) {
  const branch = currentBranch(cwd);
  const onProtected = branch !== null && PROTECTED.has(branch);
  const segments = command.split(/&&|\|\||[;|\n]/);

  for (const seg of segments) {
    const m = seg.match(
      /\bgit(?:\.exe)?\s+(?:(?:-C|-c)\s+(?:"[^"]*"|'[^']*'|\S+)\s+|--[\w-]+(?:=\S+)?\s+)*([a-z][\w-]*)(.*)$/i,
    );
    if (!m) continue;
    const sub = m[1].toLowerCase();
    const args = m[2].trim().split(/\s+/).filter(Boolean).map((t) => t.replace(/^["']|["']$/g, ""));

    if (sub === "push") {
      if (args.some(isForceFlag)) block("force push is not allowed.");
      if (args.includes("--all")) block("`git push --all` would push protected branches.");
      if (args.some(isProtectedRef)) block("pushing to main/master/develop is not allowed. Open a PR from a feat/* branch into develop.");
      if (onProtected) block(`push while on '${branch}' is not allowed.`);
    }
    if (onProtected && HISTORY_CMDS.has(sub)) {
      block(`\`git ${sub}\` on '${branch}' is not allowed. Create a feat/* branch first.`);
    }
    if (onProtected && sub === "reset" && args.includes("--hard")) {
      block(`\`git reset --hard\` on '${branch}' is not allowed.`);
    }
  }
}

function checkEdit(toolInput, cwd) {
  const target = toolInput.file_path ?? toolInput.notebook_path;
  const dir = target ? nearestDir(path.resolve(cwd ?? ".", target)) : cwd;
  const branch = currentBranch(dir);
  if (branch !== null && PROTECTED.has(branch)) {
    block(`editing files on '${branch}' is not allowed. Create a feat/* branch first.`);
  }
}

let raw = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => (raw += c));
process.stdin.on("end", () => {
  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    process.exit(0);
  }
  const { tool_name: tool, tool_input: toolInput = {}, cwd } = input;
  if (EDIT_TOOLS.has(tool)) checkEdit(toolInput, cwd);
  else if (SHELL_TOOLS.has(tool) && typeof toolInput.command === "string") checkShell(toolInput.command, cwd);
  process.exit(0);
});
