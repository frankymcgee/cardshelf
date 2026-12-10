// Synthetic data only, against the existing disposable CI database/server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { closeDatabase } from '../../lib/db.mjs';
import { hashPassword, randomToken, digest } from '../../lib/security.mjs';
import { storePricing, priceFailure, priceSummary } from '../../lib/prices.mjs';
import { cardmarketHighlights, priceAvailabilityMessage } from '../../shared/price-display.mjs';

const url=process.env.TEST_BASE_URL, databaseUrl=process.env.DATABASE_URL;
if(process.env.ALLOW_TEST_DATABASE!=='yes'||!url||!new URL(databaseUrl||'http://invalid').pathname.endsWith('_test')) {
  throw new Error('Use the disposable _test database only.');
}
const sql=postgres(databaseUrl,{max:3});
await test('free-feed price references, alias matching and preserved valuation boundaries',async t=>{
  const userId=randomUUID(),token=randomToken(),provider='ci-prices-'+randomUUID().replaceAll('-','');
  const setId='en:'+provider,cardId=setId+'-008',date=new Date().toISOString();
  const cookie='cardshelf_session='+token;
  const savedRates=await sql`SELECT * FROM price_fx_rates`;
  const rateDate=date.slice(0,10);
  function assertComparison(data) {
    for(const printing of data.printings) {
      assert.deepEqual(printing.comparison.raw,printing.estimate,'Raw comparison must preserve the existing estimate, including source, age, approximation and FX.');
      assert.deepEqual(printing.comparison.graded,[8,9,10].map(grade=>({
        grader:'PSA',grade,status:'unavailable',reason:'source_unavailable',quote:null,history:[]
      })),'No graded source means no synthetic PSA prices or history.');
    }
  }
  async function prices(authenticated=true) {
    const response=await fetch(url+'/api/cards/'+encodeURIComponent(cardId)+'/prices',{
      redirect:'manual',headers:authenticated?{Cookie:cookie}:{}
    });
    assert.match(response.headers.get('content-type')||'',/application\/json/);
    const data=await response.json();
    if(response.status===200)assertComparison(data);
    return {status:response.status,data};
  }
  async function assertPublicComparison(privateData) {
    const response=await fetch(url+'/api/public/catalogue/cards/'+encodeURIComponent(cardId)+'/prices',{redirect:'manual'});
    assert.equal(response.status,200);
    assert.match(response.headers.get('content-type')||'',/application\/json/);
    const data=await response.json();assertComparison(data);
    assert.deepEqual(data.printings,privateData.printings,'Public and private comparisons must use the same existing raw estimates.');
    assert.deepEqual(data.history,privateData.history,'Comparison availability must not create or replace price history.');
    if(privateData.last_error)assert.equal(data.last_error,'The latest source refresh failed. Last-known values may be shown.');
  }
  try {
    for(const [currency,rate] of [['EUR',1.7],['USD',1.5]]) await sql`INSERT INTO price_fx_rates(currency,aud_rate,rate_date)
      VALUES(${currency},${rate},${rateDate}) ON CONFLICT(currency) DO UPDATE SET aud_rate=excluded.aud_rate,rate_date=excluded.rate_date`;
    await sql`INSERT INTO app_users(id,email,name,password_hash) VALUES(${userId},${provider+'@example.test'},'Price reference tester',${await hashPassword('Synthetic pricing test password 123')})`;
    await sql`INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(${digest(token)},${userId},now()+interval '1 hour')`;
    await sql`INSERT INTO card_sets(id,provider_id,language,name) VALUES(${setId},${provider},'en','Synthetic price reference set')`;
    await sql`INSERT INTO cards(id,provider_id,set_id,language,local_id,name) VALUES(${cardId},${provider+'-008'},${setId},'en','008','Synthetic Cardmarket-only Holo')`;
    const [holo]=await sql`INSERT INTO printings(card_id,key,label,source) VALUES(${cardId},'holo','Holo','tcgdex') RETURNING id`;
    await sql`INSERT INTO printings(card_id,key,label,source) VALUES(${cardId},'reverse','Reverse holo','tcgdex'),(${cardId},'firstEdition','First edition','tcgdex'),(${cardId},'manual-special','Manual special','manual')`;
    await sql`INSERT INTO collection_entries(user_id,printing_id,condition,quantity) VALUES(${userId},${holo.id},'NM',2)`;

    await t.test('existing price endpoint remains authenticated JSON',async()=>{
      assert.equal((await prices(false)).status,401);
      const response=await prices();assert.equal(response.status,200);
      assert.equal(response.data.fetched_at,null);
      assert.match(priceAvailabilityMessage(response.data),/not been checked yet/);
      assert.ok(response.data.printings.every(p=>p.comparison.raw===null));
      await assertPublicComparison(response.data);
    });
    await t.test('legacy trend-only cache contributes a labelled approximation without a refresh',async()=>{
      const legacy=[{source:'Cardmarket',variant:'card-reference',currency:'EUR',metric:'trend',amount:5,source_updated_at:date}];
      await sql`INSERT INTO card_price_cache(card_id,reference_prices,fetched_at,attempted_at) VALUES(${cardId},${sql.json(legacy)},now(),now())`;
      const {data}=await prices();assert.equal(cardmarketHighlights(data.references)[0].amount,5);
      assert.ok(data.printings.every(p=>p.price===null));
      assert.match(priceAvailabilityMessage(data),/Cardmarket reference prices are available/);
      const summary=await priceSummary(userId);assert.equal(summary.valuation.aud_total,17);assert.equal(summary.valuation.approximate_quantity,2);
      assert.equal(summary.valuation.matched_quantity,0);assert.equal(data.printings.find(p=>p.key==='holo').estimate.approximate,true);
      await assertPublicComparison(data);
    });
    await t.test('average-only values survive persistence and retain their history metric',async()=>{
      await storePricing(cardId,{cardmarket:{unit:'EUR',updated:date,avg30:4,'avg7-holo':7}});
      const {data}=await prices();assert.equal(data.references.length,2);
      assert.deepEqual(cardmarketHighlights(data.references).map(q=>q.metric),['avg30','avg7-holo']);
      assert.ok(data.printings.every(p=>p.price===null));
      const history=await sql`SELECT metric FROM card_price_history WHERE card_id=${cardId} ORDER BY metric`;
      assert.deepEqual(history.map(row=>row.metric),['avg30','avg7-holo']);
      await storePricing(cardId,{cardmarket:{unit:'EUR',updated:date,avg30:4,'avg7-holo':7}});
      assert.equal((await sql`SELECT count(*)::integer AS n FROM card_price_history WHERE card_id=${cardId}`)[0].n,2);
    });
    await t.test('documented holofoil aliases match only the correct imported printing',async()=>{
      await storePricing(cardId,{tcgplayer:{unit:'USD',updated:date,holofoil:{marketPrice:10},'reverse-holofoil':{marketPrice:12}},cardmarket:{unit:'EUR',updated:date,trend:100}});
      const {data}=await prices();
      assert.equal(data.printings.find(p=>p.key==='holo').price.amount,10);
      assert.equal(data.printings.find(p=>p.key==='reverse').price.amount,12);
      assert.equal(data.printings.find(p=>p.key==='firstEdition').price,null);
      assert.equal(data.printings.find(p=>p.key==='manual-special').price,null);
      assert.equal(cardmarketHighlights(data.references)[0].amount,100);
      assert.equal(data.printings.find(p=>p.key==='holo').comparison.raw.approximate,false);
      assert.equal(data.printings.find(p=>p.key==='holo').comparison.raw.aud,15);
      await assertPublicComparison(data);
    });
    await t.test('failed refresh retains labelled Cardmarket approximations instead of counting failed exact quotes',async()=>{
      await priceFailure(cardId,new Error('Synthetic provider outage'));
      const {data}=await prices();assert.equal(data.last_error,'Synthetic provider outage');
      assert.equal(cardmarketHighlights(data.references)[0].fetch_error,true);
      const summary=await priceSummary(userId);assert.equal(summary.valuation.aud_total,340);assert.equal(summary.valuation.failed_reference_quantity,2);
      assert.equal(summary.valuation.matched_quantity,0);assert.equal(summary.valuation.approximate_quantity,2);
      assert.ok(data.printings.every(p=>p.comparison.raw.fetch_error&&p.comparison.raw.approximate));
      await assertPublicComparison(data);
    });
    await t.test('empty pricing retains dated unavailable observations without changing ownership',async()=>{
      await storePricing(cardId,{});
      const {data}=await prices();assert.equal(data.last_error,'');assert.ok(data.references.every(q=>q.retained && q.fetch_error));
      assert.ok(data.printings.filter(p=>p.price).every(p=>p.price.retained && p.price.fetch_error));
      assert.equal(data.providers.TCGplayer.state,'missing');assert.equal(data.providers.Cardmarket.state,'missing');
      assert.equal((await sql`SELECT quantity FROM collection_entries WHERE user_id=${userId} AND printing_id=${holo.id}`)[0].quantity,2);
    });
    await t.test('comparison preserves stale flags and original currency when FX is missing',async()=>{
      await sql`DELETE FROM price_fx_rates`;
      await sql`UPDATE card_price_cache SET fetched_at=now()-interval '5 days' WHERE card_id=${cardId}`;
      const {data}=await prices();
      assert.ok(data.printings.every(p=>p.comparison.raw.stale&&p.comparison.raw.currency==='EUR'&&p.comparison.raw.aud===null&&p.comparison.raw.fx_rate===null));
      assert.equal((await priceSummary(userId)).valuation.fx_missing_quantity,2);
      await assertPublicComparison(data);
    });
  } finally {
    try {
      await sql`DELETE FROM app_users WHERE id=${userId}`;
      await sql`DELETE FROM printings WHERE card_id=${cardId}`;
      await sql`DELETE FROM cards WHERE id=${cardId}`;
      await sql`DELETE FROM card_sets WHERE id=${setId}`;
    } finally {
      await sql`DELETE FROM price_fx_rates`;
      for(const row of savedRates) await sql`INSERT INTO price_fx_rates ${sql(row,'currency','aud_rate','rate_date','fetched_at')}`;
      await closeDatabase();await sql.end();
    }
  }
});
