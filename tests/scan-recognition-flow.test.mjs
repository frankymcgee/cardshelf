import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { recogniseScanPhoto } from '../shared/scan-recognition-flow.mjs';
const observation = { card_count:1, readable:true, card_name:null, collector_number:'123', printed_total:'198', set_code:null, set_name:null, language:'en' };
function options(extra={}) { return { id:randomUUID(), image:'data:image/jpeg;base64,cGhvdG8=', access:{local_available:true,available:true}, recogniseLocal:async()=>({observation,duration_ms:125}), ...extra }; }
test('a local catalogue match uploads only extracted fields, even with no AI allowance', async()=>{
  const calls=[], stages=[];
  const opts=options({access:{local_available:true,available:false},binderId:randomUUID(),onStage:s=>stages.push(s),api:async(path,request)=>{
    calls.push({path,request});return {id:request.body.request_id,status:'ready',provider:'local',matched:true};
  }});
  assert.equal((await recogniseScanPhoto(opts)).provider,'local');
  assert.deepEqual(stages,['local','matching']);assert.equal(calls.length,1);assert.equal(calls[0].path,'/api/scans/local');
  assert.equal(calls[0].request.body.binder_id,opts.binderId);assert.deepEqual(calls[0].request.body.observation,observation);
  assert.equal(JSON.stringify(calls).includes('data:image'),false);assert.equal(calls[0].request.body.duration_ms,125);
});
test('no imported local match uses a single cloud fallback with the original identity',async()=>{
  const calls=[],opts=options({api:async(path,request)=>{calls.push({path,request});return path.endsWith('/local')?{matched:false,candidates:[]}:{id:request.body.request_id,status:'queued'};}});
  assert.equal((await recogniseScanPhoto(opts)).status,'queued');assert.deepEqual(calls.map(c=>c.path),['/api/scans/local','/api/scans']);
  assert.equal(calls[1].request.body.request_id,opts.id);assert.equal(calls[1].request.body.image,opts.image);
});
test('unavailable browser recognition falls back without fabricating catalogue information',async()=>{
  const calls=[],opts=options({recogniseLocal:async()=>{throw new Error('Worker unsupported');},api:async(path,request)=>{calls.push(path);return {id:request.body.request_id,status:'processing'};}});
  assert.equal((await recogniseScanPhoto(opts)).status,'processing');assert.deepEqual(calls,['/api/scans']);
});
test('no local match with exhausted cloud allowance offers manual search without uploading',async()=>{
  const calls=[],opts=options({access:{local_available:true,available:false},recogniseLocal:async()=>({observation:{...observation,readable:false}}),api:async(...args)=>calls.push(args)});
  await assert.rejects(()=>recogniseScanPhoto(opts),/search the catalogue manually/);assert.equal(calls.length,0);
});
test('lost local response recovers the receipt and never initiates a paid fallback',async()=>{
  const paths=[],opts=options({api:async(path,request)=>{paths.push(path);if(request)throw new Error('Lost response');return {id:opts.id,status:'ready',provider:'local'};}});
  assert.equal((await recogniseScanPhoto(opts)).provider,'local');assert.deepEqual(paths,['/api/scans/local','/api/scans/'+opts.id]);
});
test('uncertain local receipt lookup stops instead of sending the image',async()=>{
  const paths=[],opts=options({api:async(path,request)=>{paths.push(path);throw request?new Error('Lost response'):{statusCode:503};}});
  await assert.rejects(()=>recogniseScanPhoto(opts),e=>e.statusCode===503);assert.equal(paths.length,2);assert.ok(!paths.includes('/api/scans'));
});
test('a departed scanner never submits its pending local observation',async()=>{
  let alive=true,called=false;
  await assert.rejects(()=>recogniseScanPhoto(options({alive:()=>alive,recogniseLocal:async()=>{alive=false;return {observation};},api:async()=>{called=true;}})),/stopped/);
  assert.equal(called,false);
});
