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
  tree=h.render();descendants(tree,n=>n.type==='button'&&childText(n.props.children)==='+ Add stop').at(-1).props.onClick();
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
