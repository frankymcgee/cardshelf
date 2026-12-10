// Real database and HTTP routes. All AI calls below are injected synthetic
// functions. The one HTTP upload contains invalid bytes and cannot reach AI.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import postgres from 'postgres';
import {hashPassword,randomToken,digest} from '../../lib/security.mjs';
import {closeDatabase} from '../../lib/db.mjs';
import {matchLocalCardScan,enqueueCardScan,getCardScan,scanAvailability,confirmCardScan,undoCardScan} from '../../lib/card-scans.mjs';
import {encryptScanSecret,scanTotals} from '../../lib/card-scan-settings.mjs';
import {SCAN_DEFAULTS} from '../../shared/card-scanning.mjs';

const base=process.env.TEST_BASE_URL,url=process.env.DATABASE_URL;
if(process.env.ALLOW_TEST_DATABASE!=='yes'||!base||!new URL(url||'http://invalid').pathname.endsWith('_test')||!/^[a-f0-9]{64}$/i.test(process.env.CARDSHELF_INTEGRATION_KEY||''))throw Error('Use a disposable _test database and a synthetic encryption key.');
const sql=postgres(url,{max:4}),origin=process.env.APP_ORIGIN||base,users=[],ids=[];
const group='ci-local-'+randomUUID().replaceAll('-',''),setId='en:'+group,cardId=setId+'-025',otherSet=setId+'other',otherCard=otherSet+'-025';
const observation={card_count:1,readable:true,card_name:'Local scanner fixture',collector_number:'025',printed_total:'100',set_code:'LOCAL',set_name:null,language:'en'};
const result={observation,input_tokens:2000,output_tokens:100,bounds_exceeded:false};
const prepare=async()=>({image:Buffer.from('synthetic'),identificationImage:Buffer.from('synthetic lower edge')});
function input(){const id=randomUUID();ids.push(id);return {request_id:id,image:'data:image/jpeg;base64,YWJj'};}
function local(overrides={}){const id=randomUUID();ids.push(id);return {request_id:id,observation,duration_ms:75,...overrides};}
const row=id=>sql`SELECT * FROM card_scans WHERE id=${id}`.then(rows=>rows[0]);
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
async function account(){
  const id=randomUUID(),token=randomToken();users.push(id);
  await sql`INSERT INTO app_users(id,email,name,password_hash) VALUES(${id},${id+'@example.test'},'Local scan fixture',${await hashPassword('Synthetic local scanner password 123')})`;
  await sql`DELETE FROM account_access_grants WHERE user_id=${id}`;
  await sql`INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(${digest(token)},${id},now()+interval '1 hour')`;
  await sql`INSERT INTO account_tier_overrides(user_id,tier,reason) VALUES(${id},'complimentary','Synthetic local scanner access')`;
  return {id,cookie:'cardshelf_session='+token};
}
async function request(path,{user,method='GET',body,headers={}}={}){
  const response=await fetch(base+path,{method,redirect:'manual',headers:{Origin:origin,'X-Requested-With':'cardshelf',...(user?{Cookie:user.cookie}:{}),...(body===undefined?{}:{'Content-Type':'application/json'}),...headers},body:body===undefined?undefined:JSON.stringify(body)});
  return {status:response.status,data:await response.json()};
}
await test('local recognition and bounded AI queue',async t=>{
  const previous=await sql`SELECT * FROM card_scan_settings`;
  let owner,other,third,printing,otherPrinting,binder,foreign;
  const expectError=(run,status)=>assert.rejects(run,e=>e.status===status);
  try{
    owner=await account();other=await account();third=await account();
    await sql`INSERT INTO card_sets(id,provider_id,language,name,printed_total,printed_codes)
      VALUES(${setId},${group},'en','Local fixture set',100,${['LOCAL']}),(${otherSet},${group+'other'},'en','Other fixture set',100,${['OTHER']})`;
    await sql`INSERT INTO cards(id,provider_id,set_id,language,local_id,name)
      VALUES(${cardId},${group+'-025'},${setId},'en','25',${observation.card_name}),(${otherCard},${group+'other-025'},${otherSet},'en','25',${observation.card_name})`;
    [printing,otherPrinting]=(await sql`INSERT INTO printings(card_id,key,label,source) VALUES(${cardId},'normal','Normal','tcgdex'),(${otherCard},'normal','Normal','tcgdex') RETURNING id`).map(r=>r.id);
    [binder]=(await sql`INSERT INTO binders(user_id,title,columns,rows,page_count,generation)
      VALUES(${owner.id},'Single-set local context',2,2,1,${sql.json({options:{set_ids:[setId]}})}) RETURNING id`).map(r=>r.id);
    [foreign]=(await sql`INSERT INTO binders(user_id,title,columns,rows,page_count) VALUES(${other.id},'Other owner',2,2,1) RETURNING id`).map(r=>r.id);
    await sql`UPDATE card_scan_settings SET enabled=false,api_secret=null,monthly_budget_micros=0,complimentary_monthly_limit=1 WHERE singleton`;

    await t.test('local matching is available without AI, quota, uploads or automatic inventory writes',async()=>{
      const before=await scanAvailability(owner.id),beforeTotals=await scanTotals();assert.equal(before.available,false);assert.equal(before.local_available,true);
      const body=local({binder_id:binder}),response=await request('/api/scans/local',{user:owner,method:'POST',body});
      assert.equal(response.status,200,JSON.stringify(response.data));const receipt=response.data;
      assert.equal(receipt.matched,true);assert.equal(receipt.status,'ready');assert.equal(receipt.provider,'local');assert.equal(receipt.local_duration_ms,75);
      assert.deepEqual(receipt.candidates.map(c=>c.id),[cardId]);
      const stored=await row(body.request_id);assert.equal(Number(stored.accounted_micros),0);assert.equal(stored.settled,true);assert.equal(stored.input_tokens,0);
      assert.equal((await scanAvailability(owner.id)).used,before.used);assert.equal((await scanTotals()).scans,beforeTotals.scans,'AI administration totals exclude local recognition');
      assert.equal((await sql`SELECT count(*)::integer AS n FROM collection_entries WHERE user_id=${owner.id}`)[0].n,0);
      assert.equal((await matchLocalCardScan(owner.id,body)).id,receipt.id);
      await expectError(()=>matchLocalCardScan(other.id,body),409);
      await expectError(()=>matchLocalCardScan(owner.id,{...body,observation:{...observation,collector_number:'999'}}),409);
      const confirmation={printing_id:printing,condition:'UNKNOWN',quantity:1,entry_revision:0,confirm:true};
      assert.equal((await confirmCardScan(owner.id,receipt.id,confirmation)).status,'added');
      assert.equal((await confirmCardScan(owner.id,receipt.id,confirmation)).status,'added');
      assert.equal((await sql`SELECT quantity FROM collection_entries WHERE user_id=${owner.id} AND printing_id=${printing}`)[0].quantity,1);
      assert.equal((await undoCardScan(owner.id,receipt.id)).status,'undone');
    });
    await t.test('local endpoint validates access, observation shape, binder ownership and mixed-set context',async()=>{
      assert.equal((await request('/api/scans/local',{method:'POST',body:local()})).status,401);
      assert.equal((await request('/api/scans/local',{user:owner,method:'POST',body:local(),headers:{Origin:'https://evil.test'}})).status,403);
      for(const patch of [{image:'data:image/jpeg;base64,YWJj'},{printing_id:printing},{observation:{...observation,card_count:100}},{duration_ms:-1}])
        assert.equal((await request('/api/scans/local',{user:owner,method:'POST',body:{...local(),...patch}})).status,400);
      await expectError(()=>matchLocalCardScan(owner.id,local({binder_id:foreign})),404);
      const missing=local({observation:{...observation,card_name:null,collector_number:'999999'}});
      assert.deepEqual(await matchLocalCardScan(owner.id,missing),{matched:false,candidates:[]});assert.equal(await row(missing.request_id),undefined);
      await sql`INSERT INTO binder_slots(binder_id,position,printing_id) VALUES(${binder},0,${otherPrinting})`;
      const mixed=await matchLocalCardScan(owner.id,local({binder_id:binder,observation:{...observation,set_code:null}}));
      assert.ok(mixed.candidates.some(c=>c.id===cardId));assert.ok(mixed.candidates.some(c=>c.id===otherCard),'Mixed binder must not hide another set');
      await sql`DELETE FROM binder_slots WHERE binder_id=${binder}`;
      await sql`UPDATE account_tier_overrides SET tier='collector' WHERE user_id=${third.id}`;
      const controls=await sql`SELECT * FROM stripe_billing_controls`;
      try{
        await sql`INSERT INTO stripe_billing_controls(id,environment,subscriptions_enabled,enforcement_enabled) VALUES(1,'production',false,true) ON CONFLICT(id) DO UPDATE SET enforcement_enabled=true,environment='production'`;
        await expectError(()=>matchLocalCardScan(third.id,local()),403);
        assert.equal((await scanAvailability(third.id)).local_available,false);
      }finally{await sql`DELETE FROM stripe_billing_controls`;for(const r of controls)await sql`INSERT INTO stripe_billing_controls ${sql(r)}`;await sql`UPDATE account_tier_overrides SET tier='complimentary' WHERE user_id=${third.id}`;}
    });
    await sql`UPDATE card_scan_settings SET enabled=true,api_secret=${encryptScanSecret('sk-synthetic-local-scanner-key')},monthly_budget_micros=5000000,
      complimentary_monthly_limit=0,model=${SCAN_DEFAULTS.model},request_timeout_seconds=45 WHERE singleton`;
    await t.test('two users run concurrently; one user stays sequential; replay never resubmits a photo',async()=>{
      const enteredA=deferred(),releaseA=deferred(),enteredC=deferred(),releaseC=deferred();
      const u1=input(),u2=input(),u3=input();let calls=0;
      const a=await enqueueCardScan(owner.id,u1,{prepare,recognise:async()=>{calls++;enteredA.resolve();await releaseA.promise;return result;}});
      const b=await enqueueCardScan(owner.id,u2,{prepare,recognise:async()=>{calls++;return result;}});
      const c=await enqueueCardScan(other.id,u3,{prepare,recognise:async()=>{calls++;enteredC.resolve();await releaseC.promise;return result;}});
      assert.equal(a.receipt.status,'queued');assert.equal(b.receipt.status,'queued');
      const pa=a.run(),pb=b.run(),pc=c.run();
      try{
        await Promise.all([enteredA.promise,enteredC.promise]);
        assert.equal((await row(u1.request_id)).status,'processing');assert.equal((await row(u2.request_id)).status,'queued');assert.equal((await row(u3.request_id)).status,'processing');
        const replay=await enqueueCardScan(owner.id,u2,{prepare,recognise:async()=>{assert.fail('A replay must not dispatch');}});
        assert.equal(replay.receipt.status,'queued');assert.equal(replay.run,null);assert.equal(calls,2);
        releaseC.resolve();await pc;
        const d=await enqueueCardScan(other.id,input(),{prepare,recognise:async()=>{calls++;return result;}});
        assert.equal((await d.run()).status,'ready','An idle user can run while another user has a blocked queue');
        assert.equal((await row(u2.request_id)).status,'queued');
      }finally{releaseA.resolve();releaseC.resolve();await Promise.all([pa,pb,pc]);}
      assert.equal(calls,4);assert.equal((await row(u2.request_id)).status,'ready');
    });
    await t.test('per-user and global queue limits bound retained photos before dispatch',async()=>{
      const queued=[];
      try{
        for(const user of [owner,other,third])for(let n=0;n<4;n++)queued.push(await enqueueCardScan(user.id,input(),{prepare,recognise:async()=>{assert.fail('No queued job should run');}}));
        await expectError(()=>enqueueCardScan(owner.id,input()),429);
        const fourth=await account();await expectError(()=>enqueueCardScan(fourth.id,input()),429);
        assert.equal((await sql`SELECT count(*)::integer AS n FROM card_scans WHERE status IN ('queued','processing')`)[0].n,12);
      }finally{for(const job of queued)await sql`UPDATE card_scans SET created_at=now()-interval '121 seconds' WHERE id=${job.receipt.id}`;for(const job of queued)assert.equal((await getCardScan((await row(job.receipt.id)).user_id,job.receipt.id)).status,'failed');}
    });
    await t.test('expired and disabled queued work refunds reservations without calling recognition',async()=>{
      const before=(await scanAvailability(owner.id)).used;
      const u=input(),job=await enqueueCardScan(owner.id,u,{prepare,recognise:async()=>assert.fail('Expired work must not reach AI')});
      await sql`UPDATE card_scans SET created_at=now()-interval '121 seconds' WHERE id=${u.request_id}`;
      assert.equal((await job.run()).status,'failed');assert.equal((await row(u.request_id)).error_code,'queue_expired');
      assert.equal(Number((await row(u.request_id)).accounted_micros),0);assert.equal((await scanAvailability(owner.id)).used,before);
      const disabled=input(),pending=await enqueueCardScan(owner.id,disabled,{prepare,recognise:async()=>assert.fail('Disabled work must not reach AI')});
      await sql`UPDATE card_scan_settings SET enabled=false`;
      try{assert.equal((await pending.run()).status,'failed');assert.equal((await row(disabled.request_id)).error_code,'queue_cancelled');assert.equal(Number((await row(disabled.request_id)).accounted_micros),0);}
      finally{await sql`UPDATE card_scan_settings SET enabled=true`;}
    });
    await t.test('account deletion while queued clears private details and releases unused cost',async()=>{
      const departed=await account(),u=input(),pending=await enqueueCardScan(departed.id,u,{prepare,recognise:async()=>assert.fail('Deleted owner must not reach AI')});
      await sql`DELETE FROM app_users WHERE id=${departed.id}`;
      await expectError(()=>pending.run(),404);
      const stored=await row(u.request_id);assert.equal(stored.error_code,'queue_cancelled');assert.equal(Number(stored.accounted_micros),0);assert.equal(stored.image_hash,'0'.repeat(64));assert.equal(stored.observations,null);
    });
    await t.test('HTTP upload returns a queued receipt; invalid image settles without a provider request',async()=>{
      const u=input(),response=await request('/api/scans',{user:owner,method:'POST',body:u});
      assert.equal(response.status,200,JSON.stringify(response.data));assert.equal(response.data.status,'queued');
      let receipt=response.data;
      for(let tries=0;tries<40&&['queued','processing'].includes(receipt.status);tries++){
        await new Promise(resolve=>setTimeout(resolve,50));receipt=(await request('/api/scans/'+u.request_id,{user:owner})).data;
      }
      assert.equal(receipt.status,'failed');const stored=await row(u.request_id);assert.equal(stored.error_code,'image');assert.equal(Number(stored.accounted_micros),0);
    });
  }finally{
    try{
      if(ids.length)await sql`DELETE FROM card_scans WHERE id IN ${sql(ids)}`;
      await sql`DELETE FROM card_scan_settings`;for(const r of previous)await sql`INSERT INTO card_scan_settings ${sql(r)}`;
      if(users.length)await sql`DELETE FROM app_users WHERE id IN ${sql(users)}`;
      await sql`DELETE FROM printings WHERE card_id IN ${sql([cardId,otherCard])}`;
      await sql`DELETE FROM cards WHERE id IN ${sql([cardId,otherCard])}`;
      await sql`DELETE FROM card_sets WHERE id IN ${sql([setId,otherSet])}`;
    }finally{await sql.end();await closeDatabase();}
  }
});
