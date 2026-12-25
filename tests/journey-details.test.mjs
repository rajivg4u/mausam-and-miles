// Test the actual planner's event handlers and state transitions with a small
// hook harness. Real React elements and SSR verify the disclosure markup; no
// live providers or browser globals are used.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { renderToStaticMarkup } from 'react-dom/server';

const source=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const require=createRequire(import.meta.url);
const js=ts.transpileModule(source('components/JourneyPlanner.tsx'),{
  compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}
}).outputText;
const city=(name,latitude=15,longitude=80)=>({name,country:'India',latitude,longitude});
const origin=city('Bapatla');
const destination=city('Bengaluru',12.97,77.59);
const stop=city('Guntur',16.3,80.4);
const departureIn=days=>new Date(Date.now()+330*60000+days*86400000).toISOString().slice(0,16);
const response=(body,status=200)=>new Response(JSON.stringify(body),{status});
const route={outbound:{geometry:[[15,80],[12.97,77.59]],distanceKm:500,drivingSeconds:21600,departure:'2027-01-01T00:00:00Z',arrival:'2027-01-01T06:00:00Z',stops:[],checkpoints:[]},inbound:null,notices:[]};
const preventDefault=()=>{};
const event=value=>({target:{value}});
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
function descendants(root,predicate,out=[]){
  if(Array.isArray(root)) {root.forEach(x=>descendants(x,predicate,out));return out;}
  if(!root||typeof root!=='object'||!root.props)return out;
  if(predicate(root))out.push(root);
  descendants(root.props.children,predicate,out);
  return out;
}
const childText=root=>Array.isArray(root)?root.map(childText).join(''):root==null||typeof root==='boolean'?'':typeof root==='object'?childText(root.props?.children):String(root);
const byLabel=(root,label)=>descendants(root,n=>n.type==='label'&&Array.isArray(n.props.children)&&n.props.children[0]===label)[0];
const select=(root,label)=>descendants(byLabel(root,label),n=>n.type==='select')[0];
const input=(root,label)=>descendants(byLabel(root,label),n=>n.type==='input')[0];
const button=(root,label)=>descendants(root,n=>n.type==='button'&&childText(n.props.children)===label)[0];
const place=(root,label)=>descendants(root,n=>typeof n.type==='function'&&n.props.label===label)[0];
const summary=root=>descendants(root,n=>n.props.className==='journey-details-toggle')[0];
const form=root=>descendants(root,n=>n.type==='form')[0];
function harness(fetcher){
  let cursor=0;const slots=[],calls=[],results=[];
  const hooks={
    useState(initial){const index=cursor++;if(!(index in slots))slots[index]=typeof initial==='function'?initial():initial;return [slots[index],next=>{slots[index]=typeof next==='function'?next(slots[index]):next;}];},
    useRef(value){const index=cursor++;if(!(index in slots))slots[index]={current:value};return slots[index];},
    useEffect(){cursor++;} // Mount/scroll effects need a real browser; tested structurally below.
  };
  const exports={};
  const mockedRequire=name=>name==='react'?hooks:name==='@/lib/city-display'?{toDisplayCity:x=>x}:name==='@/lib/use-city-search'?{useCitySearch:()=>({results:[],status:'idle',clear(){}})}:require(name);
  new Function('exports','require','fetch',js)(exports,mockedRequire,async(url,options)=>{
    assert.equal(url,'/api/journey/route');assert.equal(options.method,'POST');
    const draft=JSON.parse(options.body);calls.push(draft);return fetcher(draft);
  });
  const render=()=>{cursor=0;return exports.default({initialOrigin:origin,onResult:r=>results.push(r)});};
  const prepare=()=>{let tree=render();place(tree,'Destination').props.onChange(destination);tree=render();input(tree,'Departure date and time').props.onChange(event(departureIn(1)));return render();};
  const submit=()=>form(render()).props.onSubmit({preventDefault});
  return {render,prepare,submit,calls,results};
}
test('successful calculation collapses only after the response, preserving the form and route',async()=>{
  const pending=deferred(),h=harness(()=>pending.promise);
  let tree=h.prepare();assert.equal(form(tree).props.hidden,false);assert.equal(summary(tree),undefined);
  const request=h.submit();tree=h.render();assert.equal(form(tree).props.hidden,false);
  assert.ok(button(tree,'Calculating journey…'));assert.equal(summary(tree),undefined);
  pending.resolve(response(route));await request;
  tree=h.render();assert.equal(form(tree).props.hidden,true);
  const toggle=summary(tree);assert.equal(toggle.props['aria-controls'],form(tree).props.id);
  assert.equal(toggle.props['aria-expanded'],false);
  const markup=renderToStaticMarkup(toggle);
  assert.match(markup,/Journey details/);assert.match(markup,/Bapatla/);
  assert.match(markup,/Bengaluru/);assert.match(markup,/One way/);
  assert.match(markup,/0 planned stops/);assert.match(markup,/Edit details/);
  assert.deepEqual(h.results,[null,null,route]);assert.equal(h.calls.length,1);
  toggle.props.onClick();tree=h.render();
  assert.equal(form(tree).props.hidden,false);assert.equal(summary(tree).props['aria-expanded'],true);
  assert.equal(place(tree,'Starting place').props.value.name,'Bapatla');
  assert.equal(place(tree,'Destination').props.value.name,'Bengaluru');
  assert.equal(input(tree,'Travellers').props.value,2);
  summary(tree).props.onClick();tree=h.render();
  assert.equal(form(tree).props.hidden,true);
  assert.deepEqual(h.results,[null,null,route]);assert.equal(h.calls.length,1);
});
test('editing an expanded form invalidates the old result; replanning collapses it again',async()=>{
  const h=harness(()=>response(route));h.prepare();await h.submit();
  summary(h.render()).props.onClick();let tree=h.render();
  input(tree,'Travellers').props.onChange(event('3'));form(tree).props.onChange();
  tree=h.render();assert.equal(summary(tree),undefined);assert.equal(form(tree).props.hidden,false);
  assert.equal(h.results.at(-1),null);assert.equal(input(tree,'Travellers').props.value,3);
  await h.submit();tree=h.render();assert.equal(form(tree).props.hidden,true);
  assert.equal(h.calls.length,2);assert.equal(h.calls[1].travellers,3);assert.deepEqual(h.results.at(-1),route);
});
test('a failed route leaves the inputs visible, and retry can collapse successfully',async()=>{
  let attempts=0;const h=harness(()=>++attempts===1?response({error:'Route unavailable'},503):response(route));
  h.prepare();await h.submit();
  let tree=h.render();assert.equal(form(tree).props.hidden,false);assert.equal(summary(tree),undefined);
  assert.match(childText(tree),/Route unavailable/);assert.equal(place(tree,'Destination').props.value.name,'Bengaluru');
  assert.equal(h.results.at(-1),null);
  await h.submit();tree=h.render();assert.equal(form(tree).props.hidden,true);assert.equal(h.calls.length,2);
});
test('validation and stale in-flight responses never collapse an unplanned form',async()=>{
  const pending=deferred(),h=harness(()=>pending.promise);
  await h.submit();assert.match(childText(h.render()),/Select both places/);assert.equal(h.calls.length,0);
  h.prepare();const req=h.submit();let tree=h.render();
  input(tree,'Travellers').props.onChange(event('4'));form(tree).props.onChange();
  pending.resolve(response(route));await req;tree=h.render();
  assert.equal(form(tree).props.hidden,false);assert.equal(summary(tree),undefined);assert.equal(h.results.at(-1),null);
});
test('round-trip details count return stops and retain the return plan after reopening',async()=>{
  const h=harness(()=>response({...route,inbound:route.outbound}));
  let tree=h.prepare();select(tree,'Journey type').props.onChange(event('round'));
  tree=h.render();input(tree,'Return departure (IST)').props.onChange(event(departureIn(3)));
  tree=h.render();select(tree,'Return journey stops').props.onChange(event('custom'));
  tree=h.render();button(tree,'+ Add return stop').props.onClick();
  tree=h.render();place(tree,'Stop location').props.onChange(stop);
  await h.submit();tree=h.render();
  const toggle=summary(tree);
  assert.equal(form(tree).props.hidden,true);assert.match(childText(toggle),/Round trip/);
  assert.match(childText(toggle),/1 planned stop(?!s)/);assert.equal(h.calls[0].returnStops.length,1);
  toggle.props.onClick();tree=h.render();assert.equal(form(tree).props.hidden,false);
  assert.equal(select(tree,'Journey type').props.value,'round');
  assert.equal(select(tree,'Return journey stops').props.value,'custom');
  assert.equal(place(tree,'Stop location').props.value.name,'Guntur');
  assert.equal(h.calls.length,1);
});
test('weather advisory must be accepted before calculation; its form stays visible',async()=>{
  const h=harness(()=>response(route));
  let tree=h.prepare();
  // get the native departure handler without waiting for the advisory debounce.
  input(tree,'Departure date and time').props.onChange(event(departureIn(20)));
  await h.submit();tree=h.render();
  assert.equal(form(tree).props.hidden,false);assert.equal(summary(tree),undefined);
  assert.equal(h.calls.length,0);assert.match(childText(tree),/Outbound travel dates are beyond/);
  button(tree,'Continue planning').props.onClick();
  await new Promise(resolve=>setImmediate(resolve));tree=h.render();
  assert.equal(form(tree).props.hidden,true);assert.equal(h.calls.length,1);
});
test('collapsed card removes the large hero gap, preserves hidden form, and leaves weather and smart stops independent',()=>{
  const css=source('app/globals.css'),page=source('app/page.tsx'),planner=source('components/JourneyPlanner.tsx');
  assert.match(css,/\.journey-form\[hidden\]\s*\{\s*display:\s*none/);
  assert.match(css,/\.hero\.journey-hero\.journey-planned\s*\{[\s\S]*?background:\s*none/);
  assert.match(page,/tab === "journey" && journeyResult \? " journey-planned"/);
  assert.match(planner,/detailsButton\.current\?\.scrollIntoView/);
  assert.match(page,/loadJourneyWeather\(routes,controller\.signal,apply\)/);
  assert.match(page,/<StopRecommendations journey=\{journeyResult\}/);
});

// V4.4.6: exercise both stop editors through the actual planner handlers.
const cards=(tree,leg)=>descendants(tree,n=>n.props.className==='journey-stop journey-stop-card'&&n.props['aria-label'].startsWith(leg+' stop '));
const fields=card=>descendants(card,n=>n.props.className==='journey-grid journey-stop-fields')[0];
const action=(card,label)=>descendants(card,n=>n.type==='button'&&n.props['aria-label']===label)[0];
const selectStop=(h,leg,index,location)=>place(cards(h.render(),leg)[index],'Stop location').props.onChange(location);
const addStop=(h,leg)=>button(h.render(),'+ Add '+leg+' stop').props.onClick();
const roundTrip=h=>{
  let tree=h.prepare();select(tree,'Journey type').props.onChange(event('round'));
  tree=h.render();input(tree,'Return departure (IST)').props.onChange(event(departureIn(3)));
  select(h.render(),'Return journey stops').props.onChange(event('custom'));
};
const kurnool=city('Kurnool',15.83,78.04);
const anantapur=city('Anantapur',14.68,77.6);
for(const leg of ['outbound','return']){
  test(leg+' editor: add below existing cards, collapse complete stops, keep values on expansion and submit',async()=>{
    const h=harness(()=>response(route));roundTrip(h);
    if(leg==='return'){addStop(h,'outbound');selectStop(h,'outbound',0,stop);}
    else {addStop(h,'return');selectStop(h,'return',0,stop);}
    addStop(h,leg);selectStop(h,leg,0,kurnool);
    let [first]=cards(h.render(),leg);
    select(first,'Purpose').props.onChange(event('overnight'));
    first=cards(h.render(),leg)[0];
    input(first,'Number of nights').props.onChange(event('2'));
    input(first,'Resume journey at (IST)').props.onChange(event('07:15'));
    addStop(h,leg);
    let tree=h.render(),[a,b]=cards(tree,leg);
    assert.equal(fields(a).props.hidden,true);
    assert.equal(fields(b).props.hidden,false);
    assert.match(childText(a),/Kurnool/);
    assert.match(childText(a),/Overnight stay · 2 nights · Resume 07:15 IST/);
    assert.equal(a.props.tabIndex,-1);assert.notEqual(a.props.id,b.props.id);
    const editor=descendants(tree,n=>n.props.className==='journey-stop-editor'&&n.props['aria-label']=== (leg==='outbound'?'Outbound stops':'Return stops'))[0];
    const children=descendants(editor,n=>n.props.className==='journey-stop journey-stop-card'||n.props.className==='journey-secondary journey-add-stop');
    assert.equal(children.at(-1),button(tree,'+ Add '+leg+' stop'));
    const before=h.results.length;
    const expand=action(a,'Expand '+leg+' stop 1');
    assert.equal(expand.props['aria-expanded'],false);
    assert.equal(expand.props['aria-controls'],fields(a).props.id);
    expand.props.onClick();a=cards(h.render(),leg)[0];
    assert.equal(fields(a).props.hidden,false);
    assert.equal(place(a,'Stop location').props.value.name,'Kurnool');
    assert.equal(input(a,'Number of nights').props.value,2);
    assert.equal(input(a,'Resume journey at (IST)').props.value,'07:15');
    action(a,'Collapse '+leg+' stop 1').props.onClick();
    assert.equal(h.results.length,before);assert.equal(h.calls.length,0);
    selectStop(h,leg,1,anantapur);
    await h.submit();
    const draft=h.calls[0],stops=draft[leg==='outbound'?'stops':'returnStops'];
    assert.equal(stops.length,2);
    assert.deepEqual(stops.map(s=>s.location.name),['Kurnool','Anantapur']);
    assert.equal(stops[0].nights,2);assert.equal(stops[0].resumeTime,'07:15');
  });
  test(leg+' editor: incomplete/invalid fields remain visible when adding another stop',()=>{
    const h=harness(()=>response(route));roundTrip(h);
    addStop(h,leg);addStop(h,leg);
    let [a,b]=cards(h.render(),leg);
    assert.equal(fields(a).props.hidden,false);
    assert.equal(fields(b).props.hidden,false);
    assert.equal(action(a,'Collapse '+leg+' stop 1'),undefined);
    selectStop(h,leg,0,kurnool);
    a=cards(h.render(),leg)[0];
    input(a,'Duration (minutes)').props.onChange(event('12')); // step mismatch
    selectStop(h,leg,1,anantapur);
    addStop(h,leg);
    [a,b]=cards(h.render(),leg);
    assert.equal(fields(a).props.hidden,false);
    assert.equal(fields(b).props.hidden,true);
    assert.equal(action(a,'Collapse '+leg+' stop 1'),undefined);
    input(a,'Duration (minutes)').props.onChange(event('15'));
    a=cards(h.render(),leg)[0];
    select(a,'Purpose').props.onChange(event('overnight'));
    a=cards(h.render(),leg)[0];
    input(a,'Resume journey at (IST)').props.onChange(event(''));
    addStop(h,leg);
    a=cards(h.render(),leg)[0];
    assert.equal(fields(a).props.hidden,false);
  });
  test(leg+' editor: icon controls respect boundaries, reorder/remove by stable ID, keep other leg intact',()=>{
    const h=harness(()=>response(route));roundTrip(h);
    const other=leg==='outbound'?'return':'outbound';
    addStop(h,other);selectStop(h,other,0,stop);
    addStop(h,leg);selectStop(h,leg,0,kurnool);
    addStop(h,leg);selectStop(h,leg,1,anantapur);
    let [a,b]=cards(h.render(),leg);
    assert.equal(action(a,'Move '+leg+' stop 1 up').props.disabled,true);
    assert.equal(action(b,'Move '+leg+' stop 2 down').props.disabled,true);
    const aId=a.props.id,bId=b.props.id;
    action(b,'Move '+leg+' stop 2 up').props.onClick();
    [a,b]=cards(h.render(),leg);
    assert.equal(a.props.id,bId);assert.equal(b.props.id,aId);
    assert.equal(fields(b).props.hidden,true);
    assert.equal(place(a,'Stop location').props.value.name,'Anantapur');
    action(a,'Remove '+leg+' stop 1').props.onClick();
    assert.equal(cards(h.render(),leg).length,1);
    assert.equal(cards(h.render(),leg)[0].props.id,aId);
    assert.equal(cards(h.render(),other).length,1);
    assert.equal(place(cards(h.render(),other)[0],'Stop location').props.value.name,'Guntur');
  });
}
test('reverse return copies stops independently; direct return clears only return stops',async()=>{
  const h=harness(()=>response(route));roundTrip(h);
  addStop(h,'outbound');selectStop(h,'outbound',0,kurnool);
  addStop(h,'outbound');selectStop(h,'outbound',1,anantapur);
  select(h.render(),'Return journey stops').props.onChange(event('reverse'));
  let tree=h.render(),out=cards(tree,'outbound'),back=cards(tree,'return');
  assert.deepEqual(back.map(c=>place(c,'Stop location').props.value.name),['Anantapur','Kurnool']);
  assert.equal(new Set([...out,...back].map(c=>c.props.id)).size,4);
  assert.ok(back.every(c=>fields(c).props.hidden));
  action(back[0],'Expand return stop 1').props.onClick();
  selectStop(h,'return',0,stop);
  assert.equal(place(cards(h.render(),'outbound')[1],'Stop location').props.value.name,'Anantapur');
  await h.submit();
  assert.deepEqual(h.calls[0].stops.map(s=>s.location.name),['Kurnool','Anantapur']);
  assert.deepEqual(h.calls[0].returnStops.map(s=>s.location.name),['Guntur','Kurnool']);
  select(h.render(),'Return journey stops').props.onChange(event('direct'));
  assert.equal(cards(h.render(),'return').length,0);
  assert.equal(cards(h.render(),'outbound').length,2);
  await h.submit();assert.equal(h.calls[1].returnMode,'direct');assert.deepEqual(h.calls[1].returnStops,[]);
});
test('stop limit still allows 20 for each direction, independently',()=>{
  const h=harness(()=>response(route));roundTrip(h);
  for(const leg of ['outbound','return']){
    for(let i=0;i<20;i++)addStop(h,leg);
    assert.equal(cards(h.render(),leg).length,20);
    assert.equal(button(h.render(),'+ Add '+leg+' stop').props.disabled,true);
    addStop(h,leg);assert.equal(cards(h.render(),leg).length,20);
  }
});
test('newly added stop is focused and scrolled after rendering; reduced-motion and hidden-field styling are respected',()=>{
  const planner=source('components/JourneyPlanner.tsx'),css=source('app/globals.css');
  assert.match(planner,/requestAnimationFrame\(\(\)=>\{\s*const card=document\.getElementById\(`journey-stop-\$\{newStopId\}`\)/);
  assert.match(planner,/card\.focus\(\{preventScroll:true\}\)/);
  assert.match(planner,/card\.scrollIntoView\([\s\S]*?prefers-reduced-motion: reduce/);
  assert.match(planner,/setNewStopId\(id\)/);
  assert.match(css,/\.journey-stop-fields\[hidden\]\s*\{\s*display: none/);
  assert.match(css,/\.journey-stop-action\s*\{[^}]*width: 44px;[^}]*height: 44px;/);
});
