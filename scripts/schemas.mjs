import {mkdirSync, writeFileSync} from "node:fs";
import {z} from "zod";
import {configSchema} from "../dist/config.js";
import {reportSchema} from "../dist/report.js";
import {visualResultSchema} from "../dist/visual.js";

mkdirSync("schemas",{recursive:true});
for(const [name,schema] of [["config",configSchema],["report",reportSchema],["visual",visualResultSchema]]){
  const json=z.toJSONSchema(schema,{target:"draft-2020-12",reused:"ref",io:name==="config"?"input":"output"});
  const filename=`missedcase-${name}.${name==="visual"?"v1":"v1.2"}.schema.json`;
  const doc={$id:`https://raw.githubusercontent.com/DevModee/missedcase/main/schemas/${filename}`,title:`MissedCase ${name} v1`,...json};
  writeFileSync(`schemas/${filename}`,JSON.stringify(doc,null,2)+"\n");
}
