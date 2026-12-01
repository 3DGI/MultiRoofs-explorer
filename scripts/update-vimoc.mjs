import { spawnSync } from "node:child_process";

const [sha, ...extraArgs] = process.argv.slice(2);
const npmCli = process.env.npm_execpath;

if (!npmCli || !/^[0-9a-f]{40}$/i.test(sha ?? "") || extraArgs.length) {
  console.error("Usage: npm run vimoc:pin -- <40-character commit SHA>");
  process.exit(1);
}

const install = spawnSync(
  process.execPath,
  [
    npmCli,
    "install",
    "--save-prod",
    "--save-exact",
    "--package-lock",
    `vimoc@github:3DGI/vimoc#${sha.toLowerCase()}`,
  ],
  { stdio: "inherit" },
);

if (install.error) {
  console.error(install.error.message);
}
process.exitCode = install.status ?? 1;
