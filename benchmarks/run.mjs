import assert from "node:assert/strict";
import { Worker } from "node:worker_threads";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { git, revision } from "../dist/git.js";
import { cleanEnv } from "../dist/isolation.js";
import { version } from "../dist/report.js";
import { digest, hash, inside } from "../dist/safety.js";
import { inspect, limits, measure, save, seed, withClone } from "./driver.mjs";

const root=dirname(import.meta.dirname);
const pin="97633063ffe1b03fd72ffa92da01502c7b7cf02f3c71e0374064050cde344f12";
const mode=process.argv[2];
assert.ok(process.argv.length===3 && ["--check-inputs","--self-test","--all","--repeat"].includes(mode),
  "Use node benchmarks/run.mjs --check-inputs, --self-test, --all or --repeat.");
assert.ok(process.versions.node==="26.15.1" && process.allowedNodeEnvironmentFlags.has("--allow-net"),
  "This protocol pins Node 26.15.1 with network permissions support.");
const repeat=mode==="--repeat";
const output=inside(root,repeat?(".scratch/bench-repeat"+(process.env.MISSEDCASE_FRESH_BATCH==="1"?"-"+version:"")):".scratch/bench");
mkdirSync(output,{recursive:true});
const work=mkdtempSync(join(output,"batch-"));

function isolate() {
  mkdirSync(join(work,"empty"));
  const env=cleanEnv(work,seed);
  const links=process.platform==="win32" ?
    [dirname(execFileSync(join(process.env.SystemRoot,"System32","where.exe"),["git.exe"],{
      encoding:"utf8",windowsHide:true,env:{...env,PATH:process.env.PATH},
    }).trim().split(/\r?\n/)[0])] : ["/usr/local/bin","/opt/homebrew/bin"];
  process.env={
    ...env,PATH:[...links,env.PATH].join(delimiter),
    GIT_CONFIG_COUNT:"1",GIT_CONFIG_KEY_0:"core.autocrlf",GIT_CONFIG_VALUE_0:"false",
    GIT_ALLOW_PROTOCOL:"file",
  };
}

function frozen() {
  const selection=JSON.parse(readFileSync(join(import.meta.dirname,"selection.json"),"utf8"));
  assert.equal(digest(selection),pin,"Restore selection.json from the frozen selection.");
  assert.equal(selection.cases.length,10);
  assert.equal(selection.controls.length,5);
  return selection;
}

function synthetic() {
  const dir=join(work,"fixture");
  mkdirSync(dir);
  git(dir,["init","--quiet","--initial-branch=main",`--template=${join(work,"empty")}`]);
  function commit(files,message) {
    for(const [path,data] of Object.entries(files)) writeFileSync(join(dir,path),data);
    git(dir,["add","--",...Object.keys(files)]);
    git(dir,["-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","-q","-m",message]);
    return revision(dir,"HEAD");
  }
  const probe=`if(process.permission?.has("net")!==false || process.permission.has("child") ||
    process.env.BENCH_SENTINEL || process.env.TZ!=="UTC" || process.env.MISSEDCASE_SEED!=="42") throw new Error();
`;
  const code=(op)=>`${probe}export const accept = (n: number) => n ${op} 18;\n`;
  const first=commit({"package.json":'{"type":"module","license":"MIT"}',
    "a.ts":code("<"),"test.ts":"// Parent examples\n"},"Add a threshold");
  const previous=commit({"a.ts":code("<="),"test.ts":"// Include the exact threshold\n"},"Include the boundary");
  const base=commit({"b.ts":code("<")},"Add another threshold");
  const head=commit({"b.ts":code("<="),"test.ts":"// Both thresholds are inclusive\n"},"Correct the second boundary");
  const docs=commit({"README.md":"This is a test.\n"},"Explain the test");
  const boom=commit({"b.ts":`${probe}export function accept(n: number) {
    if (n === 18) throw new RangeError();
    return n <= 18;
  }\n`,"test.ts":"// Add a failure example\n"},"Exercise a thrown error");
  const common={repo:"synthetic/fixture",license:"MIT",test:"test.ts",export:"accept",args:[18],expected:true,
    requirement:"The boundary at 18 is inclusive.",control:{args:[16],expected:true},
    baseline:[17,19,20].map(n=>({args:[n],expected:n<=18})),boundary:"inclusive",module:"b.ts"};
  return {cases:[
    {...common,id:"prior",module:"a.ts",base:first,head:previous},
    {...common,id:"target",base,head},
    {...common,id:"error",base:docs,head:boom}],
    controls:[{...common,id:"control",base:head,head:docs}]};
}

function fingerprint() {
  const files = readdirSync(join(root,"dist"),{recursive:true})
    .filter(p=>p.endsWith(".js")).map(p=>`dist/${p.replaceAll("\\","/")}`);
  files.push("benchmarks/driver.mjs","benchmarks/run.mjs","benchmarks/row.mjs","package-lock.json","package.json");
  return Object.fromEntries(files.sort().map(p=>[p,hash(readFileSync(join(root,p)))]));
}

function validate(rows) {
  const [prior,target,error,control]=rows;
  assert.equal(prior.generic.check.criterion.verdict,"verified-fix");
  assert.equal(prior.dna.eligible,0);
  assert.equal(target.dna.qualifies,true);
  assert.equal(target.history.matchedVariants,1);
  assert.equal(target.history.trained[0].data.verification,"verified-fix");
  assert.deepEqual(target.dna.eligibleIds,["prior"]);
  assert.equal(target.generic.check.summary.additional,1);
  assert.equal(target.generic.check.variants[0].patchedSha256,target.base.moduleSha256);
  assert.equal(error.generic.check.criterion.verdict,"inconclusive");
  assert.equal(control.generic.check.criterion.verdict,"passed-both");
  assert.equal(control.generic.check.summary.denominator,0);
  assert.equal(control.generic.check.summary.score,null);
  for(const row of rows) {
    assert.equal(row.parent.baseline.status,"passed");
    for(const strategy of ["generic","history"]) {
      assert.equal(row[strategy].replay.matched,true);
      assert.equal(row[strategy].check.baseline.status,"passed");
      assert.equal(row[strategy].check.baseline.outcomes.length,limits.repetitions);
      assert.equal(row[strategy].check.criterion.controls.before.length,limits.repetitions);
    }
  }
}

async function main() {
  const start=performance.now();
  const inputs=fingerprint();
  const self=mode==="--self-test";
  if(self) process.env.BENCH_SENTINEL="check-env-filter";
  isolate();
  const selection=self?synthetic():frozen();
  const source = row=> self ? join(work,"fixture") : inside(root,`.scratch/selection/${row.repo.split("/")[1]}`);
  const all=[...selection.cases,...selection.controls];
  const targets=all.map((row,i)=>withClone(work,source(row),row.head,
    dir=>inspect(dir,row,i>=selection.cases.length,selection.cases)));
  const trainingFor = target => targets.filter(t=> !t.control && target.dna.earlier.includes(t.row.id) && t.dna.qualifies);
  if(mode==="--check-inputs") {
    for(const t of targets) console.log(t.row.id,JSON.stringify({...t.dna,eligible:trainingFor(t).length}));
    return;
  }
  const dest=self?work:output;
  assert.ok(!existsSync(inside(dest,"results.json")),"Archive the previous results before starting another batch.");
  const evidence=inside(dest,"evidence");
  mkdirSync(evidence);
  const rows=new Array(targets.length);
  const concurrency=repeat?2:4;
  let next=0;
  async function consume() {
    while (next<targets.length) {
      const i=next++;
      const target=targets[i];
      console.log(`${i+1}/${targets.length} ${target.row.id}`);
      const workerData=[work,source(target.row),inside(evidence,target.row.id),target,i,trainingFor(target)];
      await new Promise((resolve,reject)=>{
        const worker=new Worker(new URL("./row.mjs",import.meta.url),{workerData,argv:[mode]});
        worker.once("message",row=>{ rows[i]=row; });
        worker.once("error",reject);
        worker.once("exit",code=>code===0 && rows[i] ? resolve() : reject(new Error("Incomplete benchmark row")));
      });
    }
  }
  const workers=await Promise.allSettled(Array.from({length:concurrency},consume));
  for(const worker of workers) if(worker.status==="rejected") throw worker.reason;
  assert.deepEqual(fingerprint(),inputs,"Benchmark or compiled code changed during execution.");
  const result={schemaVersion:1,mode,selectionSha256:digest(selection),inputs,concurrency,
    environment:{node:process.version,git:git(work,["--version"]).toString().trim(),tool:version,
      platform:process.platform,arch:process.arch,timezone:process.env.TZ},seed,limits,
    denominators:{cases:selection.cases.length,controls:selection.controls.length,rows:rows.length,
      withEligible:rows.filter(r=>r.dna.eligible>0).length,
      withMatched:rows.filter(r=>r.history.matchedVariants>0).length,
      replayAttempts:rows.length*2,replayMatches:rows.flatMap(r=>[r.generic,r.history]).filter(a=>a.replay.matched).length},
    wallMs:Math.round(performance.now()-start),rows};
  if(self) validate(rows);
  save(dest,"results.json",result);
  console.log(mode,JSON.stringify(result.denominators),`${result.wallMs} ms`);
}

try {
  await main();
} finally {
  rmSync(work,{recursive:true,force:true,maxRetries:4,retryDelay:100});
}
