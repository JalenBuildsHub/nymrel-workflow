import { mkdir,readFile,writeFile } from 'node:fs/promises';
import { dirname,resolve } from 'node:path';
import { append,create,digest,validate } from './core.mjs';
try {
  const [command, path='.workflow/demo.json']=process.argv.slice(2);
  const file=resolve(path);
  if(command==='verify') {
    const raw=await readFile(file); if(raw.length>8_000_000) throw Error('packet exceeds limit');
    console.log(JSON.stringify(validate(JSON.parse(raw)),null,2));
  } else if(command==='demo') {
    const revision='a'.repeat(40), host='https://example.com';
    let run=create({revision,host,providers:['sim-a','sim-b'],allowPublish:true});
    const step=(k,v)=>{run=append(run,k,v);console.log(k+': '+validate(run).stage)};
    step('route',{provider:'sim-a',model:'simulator',disclosure:'synthetic-only',costMicros:0});
    step('quota',{provider:'sim-a',resetAt:null});
    run=JSON.parse(JSON.stringify(run)); // simulate a fresh worker reading only the packet
    step('route',{provider:'sim-b',model:'simulator',disclosure:'synthetic-only',costMicros:0});
    const logDigest=digest('simulated passing tests'), artifactDigest=digest('simulated build');
    step('tested',{revision,logDigest}); step('built',{revision,testDigest:logDigest,artifactDigest});
    step('intent',{key:'sample-release',artifactDigest});
    run=JSON.parse(JSON.stringify(run)); // reconcile rather than creating a new effect
    step('deployed',{key:'sample-release',artifactDigest,deployment:'simulated-deploy'});
    step('observed',{host,artifactDigest,deployment:'simulated-deploy',probeDigest:digest('simulated destination probe')});
    await mkdir(dirname(file),{recursive:true}); await writeFile(file,JSON.stringify(run,null,2)+'\n',{flag:'wx'});
    console.log('Synthetic proof packet saved. No providers or sites contacted.');
  } else throw Error('Usage: node src/cli.mjs demo|verify [packet.json]');
} catch(e) {console.error(e.message);process.exitCode=1}
