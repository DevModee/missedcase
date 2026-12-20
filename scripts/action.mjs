import { spawnSync } from "node:child_process";
import { appendFileSync, lstatSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = process.cwd();
const directory = resolve(import.meta.dirname, "..");
const packageRoot = directory === root ? root : join(root,"node_modules","missedcase");
const cli=join(packageRoot,"dist","cli.js");
const { GITHUB_OUTPUT, GITHUB_STEP_SUMMARY, MC_CONFIG, MC_PROFILE, MC_BASE, MC_MIN_SCORE }=process.env;
if (!GITHUB_OUTPUT || !GITHUB_STEP_SUMMARY) throw new Error("Run this script as a GitHub Actions step.");
if (!lstatSync(cli,{throwIfNoEntry:false})?.isFile())throw new Error("Build MissedCase or install its reviewed tarball locally before this step.");

const scan=process.env.MC_SCAN==="true";
const args=[cli,scan?"scan":"check","--ci","--json","--profile",MC_PROFILE||"quick"];
if(!scan||(MC_CONFIG&&MC_CONFIG!=="missedcase.json"))args.push("--config",MC_CONFIG||"missedcase.json");
if(MC_BASE)args.push("--diff","--base",MC_BASE);
if(MC_MIN_SCORE)args.push("--min-score",MC_MIN_SCORE);
const child=spawnSync(process.execPath,args,{cwd:root,encoding:"utf8",windowsHide:true,maxBuffer:32*1024*1024});
if(child.error||![0,1,2].includes(child.status))throw new Error("The verifier could not run. Check the Node version and job logs.");
const report=JSON.parse(child.stdout);
if(report.schemaVersion!==1||!/^MC-[A-F0-9]{20}$/.test(report.id)||report.exitCode!==child.status){
  throw new Error("MissedCase did not produce a valid report. Run missedcase doctor and check the configured Git base.");
}
const evidence=join(root,".missedcase");
const local=JSON.parse(readFileSync(join(evidence,"missedcase-report.json"),"utf8"));
if(local.id!==report.id||local.createdAt!==report.createdAt)throw new Error("Saved evidence does not match this run.");
appendFileSync(GITHUB_STEP_SUMMARY,readFileSync(join(evidence,"summary.md"),"utf8"));
appendFileSync(GITHUB_OUTPUT,`run-id=${report.id}\nexit-code=${child.status}\n`);
console.log(`MissedCase ${report.id} exited with code ${child.status}. See the job summary.`);
