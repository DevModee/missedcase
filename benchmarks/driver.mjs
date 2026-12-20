import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { configFile, configSchema } from "../dist/config.js";
import { git, parents, snapshots } from "../dist/git.js";
import { scan, tokens } from "../dist/mutation/operators.js";
import { identity, readReport, reportFile, reportSchema } from "../dist/report.js";
import { assertPublicData, digest, hash, inside } from "../dist/safety.js";

export const seed = 42;
export const limits = {
  timeoutMs: 120000,
  processTimeoutMs: process.argv[2] === "--repeat" ? 20000 : 3000,
  maxProcesses: 160,
  maxMutants: 12,
  maxIterations: 0,
  repetitions: 3,
  maxModelCalls: 0,
  maxTokens: 0,
};

export function save(root, path, value) {
  assertPublicData(value);
  const content = `${JSON.stringify(value, null, 2)}\n`;
  writeFileSync(inside(root,path),content,{flag:"wx",mode:0o600});
  return hash(content);
}

export function configuration(row, parent = false) {
  assert.equal(row.baseline.length,3);
  const target = {module: row.module, export: row.export};
  return configSchema.parse({
    version: 1, profile: parent ? "local" : "standard", seed, dependencies: "none",
    include: [row.module], limits: {...limits, maxMutants:parent ? 0 : limits.maxMutants},
    suite: {
      runner: "probe",
      tests: row.baseline.map(({args,expected}, i)=>({id:`parent-${i+1}`,...target,args,expected})),
    },
    cases: parent ? [] : [{
      id: row.id, criterion:row.requirement, ...target, args:row.args,
      expected:row.expected, control:row.control, ...(row.boundary ? {boundary:row.boundary} : {}),
    }],
  });
}

// Each clone is disposable. Never check out upstream files or run upstream hooks.
export function withClone(work, source, head, action) {
  const folder = mkdtempSync(join(work,"clone-"));
  try {
    git(work,["clone","--quiet","--no-checkout","--local","--no-hardlinks",
      `--template=${join(work,"empty")}`,"--",source,folder]);
    git(folder,["update-ref","--no-deref","HEAD",head]);
    return action(folder);
  } finally {
    rmSync(folder,{recursive:true,force:true,maxRetries:4,retryDelay:100});
  }
}

export function patched(source,candidate) {
  const {fileSha256,from,to,start,end} = candidate;
  assert.equal(hash(source), fileSha256);
  assert.equal(source.slice(start,end),from);
  return source.slice(0,start)+to+source.slice(end);
}

export function inspect(root, row, control, cases) {
  const parent = parents(root,row.head);
  assert.equal(parent[0], row.base, `${row.id} first parent`);
  const pair = snapshots(root,{base:row.base,head:row.head,worktree:false});
  assert.equal(pair.base.revision,row.base);
  const config = configuration(row);
  assertPublicData(config);
  function fingerprints(snap) {
    const module = snap.files.get(row.module);
    const test = snap.files.get(row.test);
    assert.ok(module && test,`${row.id} requires both source and tests`);
    assert.equal(hash(module.toString()),hash(module),"Source must round trip as UTF-8");
    if(row.lockfile) {
      const blob = git(root,["rev-parse",`${snap.revision}:${row.lockfile}`]).toString().trim();
      assert.equal(blob,row.lockBlob);
    }
    const pkg = JSON.parse(snap.files.get("package.json").toString());
    assert.equal(pkg.license,row.license);
    return {revision:snap.revision, tree:snap.tree, moduleSha256:hash(module),
      testSha256:hash(test), packageSha256:hash(snap.files.get("package.json")),
      license:pkg.license, locks:snap.locks};
  }
  const base=fingerprints(pair.base);
  const head=fingerprints(pair.head);
  assert.equal(base.moduleSha256===head.moduleSha256,control);
  assert.equal(base.testSha256===head.testSha256,control);
  const source = pair.head.files.get(row.module).toString();
  const candidates = scan(pair,config,true).list;
  assert.ok(candidates.every(c=>c.file===row.module));
  const typed = candidates.filter(c=>c.operator==="boundary" && c.operandType!=="unknown" && c.callable===row.export);
  const inverses = typed.filter(c=>tokens(c.file,patched(source,c))===tokens(c.file,pair.base.files.get(c.file).toString()));
  const applicable = typed.filter(c=> row.boundary && (row.boundary==="inclusive" ? ["<=",">="] : ["<",">"]).includes(c.from));
  // Strict Git ancestry excludes even a fix which is itself the current parent.
  const earlier = cases.filter(x=>x.repo===row.repo && x.id!==row.id && x.head!==row.base &&
    git(root,["merge-base",x.head,row.base]).toString().trim()===x.head).map(x=>x.id);
  return {
    row, source, config, control, base, head,
    dna:{earlier,typedBoundaries:typed.length,typedInverses:inverses.length,
      declaredBoundary:row.boundary??null, applicable:applicable.length,
      qualifies:parent.length===1 && inverses.length===1 && applicable.includes(inverses[0])},
  };
}

// The CLI is the actual entry point. No attempt strings from saved reports are executed.
function invoke(root,args) {
  const start = performance.now();
  const result = spawnSync(process.execPath,[join(import.meta.dirname,"../dist/cli.js"),...args,"--json"],{
    cwd:root,env:process.env,encoding:"utf8",windowsHide:true,
    timeout:limits.timeoutMs+35000,maxBuffer:16*1024*1024,
  });
  const wallMs = Math.round(performance.now()-start);
  if(result.error || ![0,1,2].includes(result.status)) throw new Error(`CLI ${args[0]} terminated. Check the build and outer timeout.`);
  // Only the validated report is retained. Raw stdout and stderr stay out of artifacts.
  const data = JSON.parse(result.stdout);
  assertPublicData(data);
  return {data,wallMs,code:result.status};
}

function run(root, target, strategy, saved) {
  const parent = strategy==="parent";
  const config = parent ? configuration(target.row,true) : target.config;
  const head = parent ? target.row.base : target.row.head;
  save(root, configFile, config);
  let replayDir;
  if(saved) {
    replayDir=inside(root,`.missedcase/runs/${saved.id}`);
    mkdirSync(replayDir,{recursive:true});
    save(replayDir,reportFile,saved);
  }
  const args = saved ? ["replay",saved.id] :
    ["check","--diff","--head",head,"--base",target.row.base,"--strategy",parent?"generic":strategy];
  const {data,wallMs,code} = invoke(root,args);
  const comparison = saved && existsSync(join(replayDir,"replay.json"))
    ? JSON.parse(readFileSync(join(replayDir,"replay.json"),"utf8")) : null;
  if(data.error && !comparison) throw new Error(`${target.row.id} ${strategy} ${args[0]}: ${data.error}`);
  const report = reportSchema.parse(comparison ? comparison.report : data);
  assert.equal(identity(report),report.id);
  assert.equal(report.environment.configSha256,digest(config));
  assert.equal(report.environment.git.head.tree,parent?target.base.tree:target.head.tree);
  assert.equal(report.environment.git.head.revision,head);
  assert.equal(report.environment.git.base.revision,target.row.base);
  assert.equal(report.environment.git.worktree,false);
  assert.equal(report.settings.diff,true);
  assert.equal(report.settings.strategy,parent?"generic":strategy);
  assert.equal(report.settings.seed,seed);
  assert.deepEqual(report.settings.limits,config.limits);
  assert.equal(report.budget.modelCalls,0);
  assert.equal(report.budget.tokens,0);
  assert.equal(report.baseline.testSha256,digest(config.suite.tests));
  assert.equal(report.cases.length,parent ? 0 : 1);
  if(saved) {
    assert.equal(comparison.matched,saved.id===report.id && saved.exitCode===report.exitCode);
    assert.equal(code,comparison.matched?report.exitCode:2);
    if(comparison.matched) assert.deepEqual(report,data);
  } else {
    assert.equal(code,report.exitCode);
    assert.deepEqual(readReport(root,report.id),report);
  }
  return {report,wallMs,matched:comparison?.matched??null};
}

function summarize(out, name, target, result) {
  const {report,wallMs,matched} = result;
  const {id,status,exitCode,budget,baseline,mutation} = report;
  const path=`${name}.json`;
  const reportSha256=save(out,path,report);
  const variants=(mutation?.results??[]).map(({candidate,origin,status,detectedBy,reason})=>{
    assert.equal(candidate.file,target.row.module);
    const patchedSha256=hash(patched(target.source,candidate));
    return {id:candidate.id,patchedSha256,status,reason,detectedBy,origin:origin?.fix??null};
  });
  return {path,reportSha256,id,status,exitCode,wallMs,budget,matched,baseline,
    criterion:report.cases[0]??null,candidates:mutation?.candidates??null,
    unexecuted:mutation?.unexecuted??null,summary:mutation?.summary??null,variants};
}

export function measure(work,src,out,target,index,training) {
  mkdirSync(out);
  save(out,configFile,target.config);
  save(out,"parent-config.json",configuration(target.row,true));
  const {row,base,head,control,dna}=target;
  const parent = summarize(out,"parent",target,withClone(work,src,row.base,root=>run(root,target,"parent")));
  const order = index%2 ? ["history","generic"] : ["generic","history"];
  const arms={};
  for(const strategy of order) {
    const trained=[];
    const first=withClone(work,src,row.head,root=>{
      if(strategy==="history") for(const prior of training) {
        const file=`learn-${prior.row.id}.json`;
        save(root,file,prior.config);
        const {data,code,wallMs}=invoke(root,["history","--learn",prior.row.head,"--case",prior.row.id,"--config",file]);
        trained.push({id:prior.row.id,code,wallMs,data});
      }
      return run(root,target,strategy);
    });
    const check=summarize(out,strategy,target,first);
    const replay=summarize(out,`${strategy}.replay`,target,
      withClone(work,src,row.head,root=>run(root,target,strategy,first.report)));
    const matched=check.variants.filter(v=>v.origin);
    assert.ok(matched.every(v=>training.some(t=>t.row.head===v.origin)));
    assert.ok(strategy==="history" || !matched.length);
    arms[strategy]={trained,matchedPatterns:new Set(matched.map(v=>v.origin)).size,
      matchedVariants:matched.length,check,replay};
  }
  const result={id:row.id,repo:row.repo,module:row.module,control,base,head,order,
    dna:{...dna,eligible:training.length,eligibleIds:training.map(t=>t.row.id)},
    parent,...arms};
  save(out,"row.json",result);
  return result;
}
