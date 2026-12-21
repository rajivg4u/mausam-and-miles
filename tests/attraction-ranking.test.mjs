// Run: node --test tests/attraction-ranking.test.mjs (Node 22.18+)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attractionScore, qualityReview, rankAttractions } from '../lib/attraction-ranking.ts';

const p=(id,name,category,distance)=>({id,name,category,distance,latitude:12.3,longitude:76.64});
const palace=p(1,'Mysore Palace','historic',3.5);
const park=p(2,'Manuvana Park','park',0.2);
const court=p(3,'Mysore Court','park',0.2);
const museum=p(4,'Jaganmohan Palace and Art Gallery','museum',2.2);
const hill=p(5,'Chamundi Hill','viewpoint',7);
const lake=p(6,'Kukkarahalli Lake Park','park',2.7);
const generic=p(7,'View Tower','viewpoint',0.1);
const weather=(code,temperature=26)=>({current:{code,temperature,feelsLike:temperature,humidity:50,windSpeed:10,isDay:true},daily:[],hourly:[]});

test('strong attraction types precede nearby ordinary parks by default',()=>{
 assert.deepEqual(rankAttractions([park,palace,museum,hill], 'recommended').map(x=>x.id),[1,4,5,2]);
});
test('nearest first remains a genuine distance sort, without hiding review candidates',()=>{
 const items=[palace,park,court,generic];
 const sorted=rankAttractions(items,'nearest');
 assert.equal(sorted[0].id,generic.id);
 assert.deepEqual(sorted.map(x=>x.distance),[0.1,0.2,0.2,3.5]);
 assert.equal(sorted.length,items.length);
 assert.equal(items[0],palace);
});
test('generic names and category mismatches are marked for review and placed last in recommended order',()=>{
 assert.equal(qualityReview(court),true);
 assert.equal(qualityReview(generic),true);
 assert.equal(qualityReview(p(8,'Bird Sanctuary','attraction',1)),true);
 assert.equal(qualityReview(p(9,'Court Garden Park','park',1)),false);
 assert.equal(attractionScore(court).reason,'Check place details');
 assert.deepEqual(rankAttractions([generic,park,court,palace],'recommended').slice(0,2).map(x=>x.id),[1,2]);
});
test('no removal, flag or ranking penalty based solely on non-Latin script',()=>{
 const latin=p(10,'Example named attraction','attraction',1);
 const telugu=p(11,'ఉదాహరణ ఆకర్షణ','attraction',1);
 const hebrew=p(12,'הסופר המטורף','attraction',1);
 for(const item of [latin,telugu,hebrew]){
   assert.equal(qualityReview(item),false);
   assert.equal(attractionScore(item).score,attractionScore(latin).score);
 }
});
test('travel preferences improve relevant rankings but do not double-count repeated interests',()=>{
 const neutral=attractionScore(hill).score;
 assert.ok(attractionScore(hill,{preferences:['HILLS']}).score>neutral);
 assert.equal(attractionScore(hill,{preferences:['HILLS','HILLS']}).score,attractionScore(hill,{preferences:['HILLS']}).score);
 assert.equal(attractionScore(hill,{preferences:['HILLS']}).reason,'Matches your travel interests');
 assert.ok(attractionScore(lake,{preferences:['NATURE']}).score>attractionScore(park,{preferences:['NATURE']}).score);
 assert.equal(attractionScore(palace,{preferences:['FOOD']}).score,attractionScore(palace).score);
});
test('rain and high temperatures boost potential indoor museums and reduce outdoor prominence',()=>{
 for(const bad of [weather(61),weather(0,36),weather(95)]){
   assert.ok(attractionScore(museum,{weather:bad}).score>attractionScore(museum).score);
   assert.ok(attractionScore(hill,{weather:bad}).score<attractionScore(hill).score);
   assert.equal(rankAttractions([hill,palace,museum],'recommended',{weather:bad})[0].id,museum.id);
 }
});
test('missing or pleasant weather is neutral, invalid distance does not create NaN',()=>{
 assert.equal(attractionScore(museum,{weather:null}).score,attractionScore(museum,{weather:weather(0)}).score);
 assert.ok(Number.isFinite(attractionScore(p(13,'Test place','museum',NaN)).score));
});
test('sorting never adds, removes, or mutates attraction records',()=>{
 const items=Object.freeze([Object.freeze(court),Object.freeze(hill),Object.freeze(park)]);
 for(const sorting of ['recommended','nearest']){
   const sorted=rankAttractions(items,sorting);
   assert.deepEqual(sorted.map(x=>x.id).sort(),items.map(x=>x.id).sort());
   assert.equal(items[0].id,court.id);
 }
});
