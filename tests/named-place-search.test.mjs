import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import {createRequire} from 'node:module';
import {renderToStaticMarkup} from 'react-dom/server';

const require=createRequire(import.meta.url);
const source=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
function load(path,imports={},bindings={}){
  const {outputText}=ts.transpileModule(source(path),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}});const exports={};
  const names=Object.keys(bindings),values=Object.values(bindings);
  new Function('exports','require',...names,outputText)(exports,name=>{
    if(name==='next/server')return {NextResponse:{json:(body,init)=>new Response(JSON.stringify(body),{...init,headers:{'Content-Type':'application/json',...init?.headers}})}};
    if(Object.hasOwn(imports,name))return imports[name];
    if(name==='@/lib/server-timing')return load('lib/server-timing.ts');
    if(name==='@/lib/named-place')return load('lib/named-place.ts');
    return require(name);
  },...values);return exports;
}
const env={GEOAPIFY_API_KEY:'mock-provider-secret',SUPABASE_SERVICE_ROLE_KEY:'mock-service-secret',NEXT_PUBLIC_SUPABASE_URL:'https://example.invalid'};
const {routeSearchWindow,readRouteSearchWindow,routePlaceMatch,routePlaceLabel}=load('lib/named-place.ts');
const centre=[14.82504,79.99291];
const route={geometry:[[14.62504,79.99291],[15.02504,79.99291]],distanceKm:44.478};
const window=routeSearchWindow(route,route.distanceKm/2);
assert.deepEqual(window.centre,centre);
const queryFor=(name='Nellore Grande',scope=window)=>{
  const u=new URL('https://example.invalid/api/recommendations/search');
  u.search=new URLSearchParams({q:name,lat:String(scope.centre[0]),lon:String(scope.centre[1]),route:JSON.stringify(scope.points)});return u;
};
const query=queryFor();
const feature=(id,name='Nellore Grande',lat=14.80,lon=79.99,code='in')=>({
  properties:{place_id:id,name,formatted:`${name}, Test Road, India`,country_code:code,lat,lon},
  geometry:{type:'Point',coordinates:[lon,lat]}
});
const match={id:'one',name:'Nellore Grande',address:'Nellore Grande, Test Road, India',latitude:14.80,longitude:79.99,source:'Geoapify'};
const geo=(id,name='Nellore Grande',lat=14.80,lon=79.99,code='in',type='amenity')=>({
  ...feature(id,name,lat,lon,code).properties,result_type:type
});
function searchHarness({denied=null,budget=true,budgetError=null,provider=u=>u.pathname==='/v1/geocode/search'?json({results:[geo('one')]}):json({features:[feature('one')]}),config=env}={}){
  const calls=[],urls=[];let reservations=0;
  const {GET}=load('app/api/recommendations/search/route.ts',{
    '@/lib/supabase/require-user':{requireApiUser:async scope=>{calls.push(scope);assert.equal(scope,'geocode');return denied;}},
    '@supabase/supabase-js':{createClient:()=>({rpc:async name=>{calls.push(name);assert.equal(name,'reserve_geoapify_credit');const i=reservations++;return {data:Array.isArray(budget)?budget[i]:budget,error:budgetError};}})}
  },{process:{env:config},fetch:async(url,opts)=>{calls.push('provider');urls.push(url);assert.equal(opts.cache,'no-store');assert.ok(opts.signal);return provider(url);}});
  return {calls,urls,run:(nextUrl=query,signal)=>GET({nextUrl,signal})};
}
const isGeo=u=>u.pathname==='/v1/geocode/search';
const emptyProvider=u=>isGeo(u)?json({results:[]}):json({features:[]});
test('named search uses one authorised and budgeted geocoding business-name lookup when it finds a match',async()=>{
  const h=searchHarness();const r=await h.run();
  assert.equal(r.status,200);assert.equal(r.headers.get('Cache-Control'),'private, no-store');
  assert.deepEqual(await r.json(),{places:[match]});assert.deepEqual(h.calls,['geocode','reserve_geoapify_credit','provider']);
  const u=h.urls[0];assert.equal(u.origin,'https://api.geoapify.com');assert.equal(u.pathname,'/v1/geocode/search');
  assert.equal(u.searchParams.get('name'),'Nellore Grande');assert.equal(u.searchParams.get('bias'),'proximity:79.99291,14.82504');assert.equal(u.searchParams.get('filter'),'circle:79.99291,14.82504,20000|countrycode:in');
  assert.equal(u.searchParams.get('limit'),'8');assert.equal(u.searchParams.get('format'),'json');
  assert.equal(u.searchParams.has('categories'),false);
  assert.doesNotMatch(JSON.stringify(await (await h.run()).json()),/mock-provider-secret|mock-service-secret/);
});
test('only an empty or non-matching geocoder result falls back to a second independently budgeted POI lookup',async()=>{
  const h=searchHarness({provider:u=>isGeo(u)?json({results:[geo('city','Nellore Grande',14,79,'in','city')]}):json({features:[feature('one')]})});
  const r=await h.run();assert.equal(r.status,200);assert.deepEqual(await r.json(),{places:[match]});
  assert.deepEqual(h.calls,['geocode','reserve_geoapify_credit','provider','reserve_geoapify_credit','provider']);
  const u=h.urls[1];assert.equal(u.pathname,'/v2/places');assert.match(u.searchParams.get('categories'),/catering/);
  assert.equal(u.searchParams.get('name'),'Nellore Grande');assert.equal(u.searchParams.get('filter'),'circle:79.99291,14.82504,20000');
  assert.equal(u.searchParams.get('bias'),'proximity:79.99291,14.82504');assert.equal(u.searchParams.get('limit'),'8');
});
test('search without valid route context fails closed and does not search all India',async()=>{
  const h=searchHarness({provider:emptyProvider});assert.equal((await h.run(new URL('https://example.invalid/api/recommendations/search?q=Hotel'))).status,400);
  const missing=queryFor();missing.searchParams.delete('route');assert.equal((await h.run(missing)).status,400);
  for(const raw of ['[]','not-json',JSON.stringify([[0,0,0]]),JSON.stringify(Array(84).fill([0,...centre])),JSON.stringify([[0,...centre],[15,15,80]]),JSON.stringify([[0,...centre],[0,...centre]])]){
    const invalid=queryFor();invalid.searchParams.set('route',raw);assert.equal((await h.run(invalid)).status,400);
  }
  assert.ok(!h.calls.includes('provider'));assert.ok(!h.calls.includes('reserve_geoapify_credit'));
});
test('geocoder rejects partial businesses, places outside India, non-amenities, invalid or duplicate results',async()=>{
  const h=searchHarness({provider:()=>json({results:[null,{},geo('wrong','Nellore Grande',14,79,'us'),geo('nameless',''),geo('invalid','Nellore Grande',999,79),geo('city','Nellore Grande',14.82504,79.99291,'in','city'),geo('partial','Nellore'),geo('one'),geo('one'),...Array.from({length:10},(_,i)=>geo('other'+i,'Nellore Grande Branch',14.7+i/100,79.99))]})});
  const r=await h.run(),{places}=await r.json();
  assert.equal(places.length,8);assert.deepEqual(places.find(p=>p.id==='one'),match);assert.equal(new Set(places.map(p=>p.id)).size,8);
  assert.ok(!places.some(p=>['wrong','invalid','nameless','city','partial'].includes(p.id)));
  assert.equal(places[0].id,'one');assert.equal(h.urls.length,1);
});
test('KFC search rejects hundred-kilometre results, beyond-radius and off-route branches; nearest local first',async()=>{
  const h=searchHarness({provider:()=>json({results:[
    geo('far','KFC',12.98,77.58),geo('tirupati','KFC',13.63,79.42),geo('guntur','KFC',16.3,80.44),
    geo('outside','KFC',15.02,79.99),geo('extended','KFC',14.99,79.99),geo('offroute','KFC',14.825,80.06),
    geo('before','kfc',14.73,79.992),geo('after','KFC',14.87,79.99)
  ]})});
  const r=await h.run(queryFor('KFC'));
  const {places}=await r.json();assert.deepEqual(places.map(p=>p.id),['after','before','extended']);assert.equal(h.urls.length,1);
});
test('if every primary result is distant, try only the same local area and never expand the range',async()=>{
  const h=searchHarness({provider:u=>isGeo(u)?json({results:[geo('far','KFC',13.63,79.42)]}):json({features:[feature('distant','KFC',16.3,80.44)]})});
  assert.deepEqual(await (await h.run(queryFor('KFC'))).json(),{places:[]});
  assert.equal(h.urls.length,2);assert.ok(h.urls.every(u=>u.searchParams.get('filter').includes('circle:79.99291,14.82504,20000')));
});
test('route window clips at departure and destination, and reverses the before/after meaning on return',()=>{
  assert.ok(readRouteSearchWindow(window.centre,JSON.stringify(window.points)));
  const start=routeSearchWindow(route,0),end=routeSearchWindow(route,route.distanceKm);
  assert.ok(start.points.every(p=>p[0]>=0));assert.ok(end.points.every(p=>p[0]<=0));
  const back=routeSearchWindow({...route,geometry:[...route.geometry].reverse()},route.distanceKm/2);
  assert.ok(readRouteSearchWindow(back.centre,JSON.stringify(back.points)));
  assert.ok(routePlaceMatch(window,[14.87,79.99]).offsetKm>0);
  assert.ok(routePlaceMatch(back,[14.87,79.99]).offsetKm<0);
  assert.match(routePlaceLabel(window,{...match,latitude:14.87}),/after break along route/);
  assert.match(routePlaceLabel(back,{...match,latitude:14.87}),/before break along route/);
  assert.equal(routePlaceMatch(window,[14.82504,80.07]),null);
  assert.ok(routePlaceMatch(window,[14.99,79.99291]));
  assert.equal(routePlaceMatch(window,[15.02,79.99291]),null);
});
test('20 km window includes both directions between 15 and 20 km, rejects beyond 20 km and preserves 3 km buffer',()=>{
  assert.equal(window.points[0][0],-20);
  assert.equal(window.points.at(-1)[0],20);
  assert.equal(window.points.length,81);
  assert.ok(readRouteSearchWindow(window.centre,JSON.stringify(window.points)));
  const degree=180/(Math.PI*6371);
  for(const sign of [-1,1]){
    assert.ok(routePlaceMatch(window,[centre[0]+sign*19.9*degree,centre[1]]));
    assert.equal(routePlaceMatch(window,[centre[0]+sign*20.1*degree,centre[1]]),null);
  }
  assert.equal(routePlaceMatch(window,[centre[0],centre[1]+4*degree/Math.cos(centre[0]*Math.PI/180)]),null);
  assert.equal(readRouteSearchWindow(centre,JSON.stringify([[0,...centre],[20.5,...centre]])),null);
});
test('local route window follows a bend rather than a straight origin-destination chord',()=>{
  const bent={geometry:[[14.8,79.8],[14.8,79.99],[14.99,79.99]],distanceKm:41};
  const scope=routeSearchWindow(bent,20.5);
  assert.ok(readRouteSearchWindow(scope.centre,JSON.stringify(scope.points)));
  assert.ok(routePlaceMatch(scope,[14.801,79.91]));
  assert.ok(routePlaceMatch(scope,[14.87,79.99]));
  assert.equal(routePlaceMatch(scope,[14.86,79.93]),null);
});
test('Hotel Nellore Grand must not match unrelated Nellore amenities or exact-name city results',async()=>{
  const h=searchHarness({provider:u=>isGeo(u)?json({results:[geo('incorrect','Nellore'),geo('urban','Nellore Urban',14.8,79.99,'in','city'),geo('city','Hotel Nellore Grand',14.8,79.99,'in','city')]}):json({features:[feature('wrong','Nellore')]})});
  const r=await h.run(queryFor('Hotel Nellore Grand'));
  assert.equal(r.status,200);assert.deepEqual(await r.json(),{places:[]});assert.equal(h.urls.length,2);
});
test('matching Hotel Nellore Grand may omit the generic hotel word and match Grande',async()=>{
  const h=searchHarness({provider:()=>json({results:[geo('one','Nellore Grande')]})});
  const r=await h.run(queryFor('Hotel Nellore Grand'));
  assert.deepEqual(await r.json(),{places:[match]});
});
test('fallback POIs must be valid named Indian matches with actual coordinates',async()=>{
  const h=searchHarness({provider:u=>isGeo(u)?json({results:[]}):json({features:[null,{},feature('wrong','Nellore Grande',14,79,'us'),feature('nameless',''),feature('invalid','Nellore Grande',999,79),feature('partial','Nellore'),feature('one'),feature('one')]})});
  assert.deepEqual(await (await h.run()).json(),{places:[match]});
});
test('empty result is distinct from provider failure; key, auth and budget failures never reach provider',async()=>{
  for(const status of [401,429,503]) {
    const h=searchHarness({denied:json({error:'Denied'},status)});
    assert.equal((await h.run()).status,status);assert.deepEqual(h.calls,['geocode']);
  }
  for(const [options,status] of [[{budget:false},429],[{budgetError:{message:'denied'}},503],[{config:{...env,GEOAPIFY_API_KEY:undefined}},503]]){
    const h=searchHarness(options);assert.equal((await h.run()).status,status);assert.ok(!h.calls.includes('provider'));
  }
  const empty=searchHarness({provider:emptyProvider});assert.deepEqual(await (await empty.run()).json(),{places:[]});assert.equal(empty.urls.length,2);
  for(const status of [400,403,429,500]){
    const h=searchHarness({provider:()=>json({error:'secret request URL'},status)});
    const r=await h.run();assert.equal(r.status,status===429?429:503);assert.doesNotMatch((await r.json()).error,/secret request URL|mock-provider-secret/);assert.equal(h.calls.filter(c=>c==='provider').length,1);
  }
  const bad=searchHarness({provider:()=>json({unexpected:[]})});assert.equal((await bad.run()).status,503);assert.equal(bad.urls.length,1);
});
test('second lookup cannot bypass the shared budget or retry a failed provider request',async()=>{
  const h=searchHarness({budget:[true,false],provider:emptyProvider});
  const r=await h.run();assert.equal(r.status,429);assert.deepEqual(h.calls,['geocode','reserve_geoapify_credit','provider','reserve_geoapify_credit']);
  const failed=searchHarness({provider:u=>isGeo(u)?json({results:[]}):json({error:'error'},503)});
  assert.equal((await failed.run()).status,503);assert.equal(failed.urls.length,2);
});
test('cancelled searches do not start or fall back to another paid provider request',async()=>{
  const controller=new AbortController();
  const h=searchHarness({provider:u=>{controller.abort();return emptyProvider(u);}});
  assert.equal((await h.run(query,controller.signal)).status,499);assert.equal(h.urls.length,1);
  const stopped=searchHarness();assert.equal((await stopped.run(query,controller.signal)).status,499);assert.equal(stopped.urls.length,0);
});
test('invalid input does not reserve provider credits',async()=>{
  for(const q of ['q=a','q=','q=!!!','q=abc&lat=15','q=abc&lat=&lon=80','q=abc&lat=999&lon=80','q='+('x'.repeat(161))]){
    const h=searchHarness();assert.equal((await h.run(new URL('https://example.invalid/api/recommendations/search?'+q))).status,400);assert.deepEqual(h.calls,['geocode']);
  }
});

function descendants(root,pred,out=[]){
  if(Array.isArray(root)){root.forEach(n=>descendants(n,pred,out));return out;}
  if(!root||typeof root!=='object'||!root.props)return out;
  if(pred(root))out.push(root);descendants(root.props.children,pred,out);return out;
}
const childText=root=>Array.isArray(root)?root.map(childText).join(''):root==null||typeof root==='boolean'?'':typeof root==='object'?childText(root.props?.children):String(root);
const byClass=(root,cls)=>descendants(root,n=>n.props.className===cls)[0];
const byType=(root,type)=>descendants(root,n=>n.type===type)[0];
const event=value=>({target:{value}});
function hooks(){
  const slots=[];let cursor=0;
  return {reset(){cursor=0;},react:{
    useState(initial){const i=cursor++;if(!(i in slots))slots[i]=typeof initial==='function'?initial():initial;return [slots[i],v=>{slots[i]=typeof v==='function'?v(slots[i]):v;}];},
    useRef(initial){const i=cursor++;if(!(i in slots))slots[i]={current:initial};return slots[i];},
    useEffect(){cursor++;},
    useMemo(fn){cursor++;return fn();}
  }};
}
test('picker only searches explicitly, ignores superseded responses and selects real result coordinates',async()=>{
  const h=hooks(),pending=[],calls=[];let value=null;
  const Picker=load('components/NamedPlacePicker.tsx',{'react':h.react,'next/dynamic':()=>()=>null},{
    fetch:(url,options)=>{calls.push({url,options});return new Promise(resolve=>pending.push(resolve));}
  }).default;
  const render=()=>{h.reset();return Picker({window,value,onSelect:p=>{value=p;},disabled:false});};
  let tree=render();
  assert.equal(byType(tree,'input').props.placeholder,'e.g. KFC');
  assert.equal(byType(tree,'input').props['aria-label'],'Place name');
  assert.doesNotMatch(childText(tree),/Place name/);
  byType(tree,'input').props.onChange(event('Nellore'));
  assert.equal(calls.length,0);
  byClass(render(),'journey-secondary named-place-search').props.onClick();
  byType(render(),'input').props.onChange(event('Nellore Grande'));
  assert.equal(calls[0].options.signal.aborted,true);
  byClass(render(),'journey-secondary named-place-search').props.onClick();
  pending[1](json({places:[match,{...match,id:'far',latitude:13.63,longitude:79.42}]}));await new Promise(resolve=>setImmediate(resolve));
  pending[0](json({places:[{...match,id:'old',name:'Wrong old match'}]}));await new Promise(resolve=>setImmediate(resolve));
  tree=render();
  assert.match(childText(tree),/within 20 km before or after/);
  assert.ok(new URL(calls[1].url,"https://example.invalid").searchParams.has("route"));
  const results=descendants(tree,n=>n.props.className==='named-place-result');
  assert.equal(results.length,1);assert.match(childText(results[0]),/Nellore Grande/);
  results[0].props.onClick();assert.deepEqual(value,match);
  const selected=render();
  assert.match(childText(selected),/Location found by Geoapify/);
  assert.match(renderToStaticMarkup(selected),/View on map/);
  assert.equal(descendants(selected,n=>n.type==='input').length,0);
});
test('map fallback has no guessed pin and requires an explicit actual-point selection',()=>{
  const h=hooks();let value=null,fetches=0;
  const map=()=>null;
  const Picker=load('components/NamedPlacePicker.tsx',{'react':h.react,'next/dynamic':()=>map},{
    fetch:()=>{fetches++;throw Error('Unexpected fetch');}
  }).default;
  const render=()=>{h.reset();return Picker({window,value,onSelect:p=>{value=p;},disabled:false});};
  byType(render(),'input').props.onChange(event('Unknown cafe'));
  byClass(render(),'named-place-fallback').props.onClick();
  let tree=render(),mapNode=descendants(tree,n=>n.type===map)[0];
  assert.equal(mapNode.props.point,null);assert.deepEqual(mapNode.props.centre,[14.82504,79.99291]);
  const use=tree=>descendants(tree,n=>n.type==='button'&&childText(n)==='Use this location')[0];
  assert.equal(use(tree).props.disabled,true);
  mapNode.props.onPick([14.55,79.99]);tree=render();
  assert.equal(use(tree).props.disabled,true);assert.match(childText(tree),/within 20 km/);
  mapNode.props.onPick([14.99,79.99]);tree=render();
  assert.equal(use(tree).props.disabled,false);use(tree).props.onClick();
  assert.deepEqual(value,{id:'map-pin',name:'Unknown cafe',address:'',latitude:14.99,longitude:79.99,source:'Map pin'});
  assert.equal(fetches,0);
});
test('favourite form defaults to private and contextual category, does not ask for coordinates or rating',async()=>{
  const h=hooks(),calls=[],picker=()=>null;let saved=0;
  const Comp=load('components/RecommendPlace.tsx',{
    react:h.react,'./NamedPlacePicker':{default:picker,__esModule:true},
    '@/lib/nearby-batch-types':{isNearbyLookup:()=>true,nearbyCategory:()=> 'dinner'}
  },{
    FormData:function(){return new Map([['rating',''],['cost','not_applicable'],['experience',''],['visited','']]);},
    fetch:async(url,options)=>{calls.push({url,body:JSON.parse(options.body)});return json({saved:true},201);}
  }).default;
  const render=()=>{h.reset();return Comp({route,nearest:centre,stop:{kind:'meal',title:'Dinner',distanceKm:route.distanceKm/2},onSaved:()=>saved++});};
  byType(render(),'button').props.onClick();
  let tree=render(),placePicker=descendants(tree,n=>n.type===picker)[0];
  assert.ok(placePicker);await byType(tree,'form').props.onSubmit({preventDefault(){},currentTarget:{}});
  assert.equal(calls.length,0);
  placePicker.props.onSelect({...match,latitude:13.63,longitude:79.42});
  await byType(render(),'form').props.onSubmit({preventDefault(){},currentTarget:{}});
  assert.equal(calls.length,0);
  placePicker.props.onSelect(match);
  tree=render();assert.ok(byClass(tree,'contribution-details'));assert.equal(byClass(tree,'contribution-details').props.open,undefined);
  assert.equal(descendants(tree,n=>['lat','lon','address','confirm','name'].includes(n.props.name)).length,0);
  assert.match(childText(byClass(tree,'contribution-defaults')),/Dinner · Only me/);
  await byType(tree,'form').props.onSubmit({preventDefault(){},currentTarget:{}});
  assert.equal(saved,1);assert.equal(calls.length,1);assert.equal(calls[0].url,'/api/recommendations');
  assert.deepEqual(calls[0].body,{name:match.name,address:match.address,latitude:match.latitude,longitude:match.longitude,categories:['dinner'],facilities:[],rating:null,cost_band:'not_applicable',experience:'',visited_on:null,visibility:'private',confirmedLocation:true});
});
test('save API accepts unrated or genuine 1–5 ratings but rejects fake ratings and unconfirmed coordinates',async()=>{
  const calls=[];
  const {POST}=load('app/api/recommendations/route.ts',{
    '@/lib/supabase/server':{createClient:async()=>({auth:{getUser:async()=>({data:{user:{id:'trusted-user'}},error:null})}})},
    '@/lib/api-rate-limit':{checkApiRateLimit:async(uid,scope)=>{assert.equal(uid,'trusted-user');assert.equal(scope,'contribution');return null;}},
    '@supabase/supabase-js':{createClient:()=>({rpc:async(name,args)=>{calls.push({name,args});return {error:null};}})}
  },{process:{env}});
  const base={name:match.name,address:match.address,latitude:match.latitude,longitude:match.longitude,categories:['dinner'],facilities:[],rating:null,cost_band:'not_applicable',experience:'',visited_on:null,visibility:'private',confirmedLocation:true};
  const post=body=>POST({headers:new Headers({origin:'https://example.invalid'}),nextUrl:new URL('https://example.invalid/api/recommendations'),text:async()=>JSON.stringify(body)});
  for(const rating of [null,1,5])assert.equal((await post({...base,rating})).status,201);
  assert.deepEqual(calls.map(c=>c.args.p_rating),[null,1,5]);assert.ok(calls.every(c=>c.args.p_user==='trusted-user'));
  for(const rating of [0,6,2.5,'5',undefined])assert.equal((await post({...base,rating})).status,400);
  assert.equal((await post({...base,confirmedLocation:false})).status,400);
  assert.equal((await post({...base,latitude:999})).status,400);
  assert.equal(calls.length,3);
});
