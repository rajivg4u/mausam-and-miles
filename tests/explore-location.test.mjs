// Offline regression tests for the real location resolver and React hook.
// No production user, network, or real GPS access is required.
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';

const source = path => readFileSync(new URL('../'+path,import.meta.url),'utf8');
const point = { latitude: 15.90391, longitude: 80.46741 };
const manual = { name:'Tirupati', state:'Andhra Pradesh', country:'India', latitude:13.63,longitude:79.42 };
const label = { name:'Bāpatla', state:'Andhra Pradesh', country:'India', latitude:15.9,longitude:80.46 };
const same = (a,b) => a && b && a.length===b.length && a.every((v,i)=>Object.is(v,b[i]));
const json = (body,status=200)=>new Response(JSON.stringify(body),{status});
function load(path,imports={},extra={}){
  const out=ts.transpileModule(source(path),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  const exports={};
  new Function('exports','require',...Object.keys(extra),out)(exports,name=>{
    if(Object.hasOwn(imports,name))return imports[name];
    throw Error('Unexpected import '+name);
  },...Object.values(extra));
  return exports;
}
const display=load('lib/city-display.ts');
function harness({account='user-a',enabled=true,supported=true,fetchFailure=false}={}){
  let cursor=0,effects=[],view,actualAccount=account,actualEnabled=enabled;
  const slots=[],timers=new Map(),gps=[],lookups=[];
  let timerId=0;
  const geo=supported?{getCurrentPosition(success,error,options){gps.push({success,error,options});}}:undefined;
  const react={
    useState(initial){
      const i=cursor++;if(!slots[i])slots[i]={value:typeof initial==='function'?initial():initial};
      return [slots[i].value,update=>{slots[i].value=typeof update==='function'?update(slots[i].value):update;}];
    },
    useRef(initial){const i=cursor++;return slots[i]??={current:initial};},
    useCallback(fn,deps){const i=cursor++;if(!same(slots[i]?.deps,deps))slots[i]={fn,deps};return slots[i].fn;},
    useEffect(fn,deps){const i=cursor++;if(!same(slots[i]?.deps,deps))effects.push(()=>{
      slots[i]?.cleanup?.();slots[i]={deps,fn,cleanup:fn()};
    });}
  };
  const resolver=load('lib/explore-location.ts',{'./city-display':display},{
    fetch:(url,options)=>{
      const lookup={url,signal:options.signal,options};lookups.push(lookup);
      if(fetchFailure)return Promise.reject(Error('Provider offline'));
      return new Promise((resolve,reject)=>{
        lookup.respond=(data,status=200)=>resolve(json(data,status));
        options.signal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')),{once:true});
      });
    },
    setTimeout:(callback,ms)=>{const id=++timerId;timers.set(id,{callback,ms});return id;},
    clearTimeout:id=>timers.delete(id)
  });
  const hook=load('lib/use-explore-location.ts',{
    react, './explore-location':resolver
  },{
    navigator:{geolocation:geo},
    setTimeout:(callback,ms)=>{const id=++timerId;timers.set(id,{callback,ms});return id;},
    clearTimeout:id=>timers.delete(id)
  });
  const render=()=>{cursor=0;effects=[];view=hook.useExploreLocation(actualAccount,actualEnabled);for(const run of effects)run();return view;};
  const flush=async()=>{await new Promise(resolve=>setImmediate(resolve));render();render();};
  const fire=(ms=0)=>{for(const [id,t] of [...timers])if(t.ms===ms){timers.delete(id);t.callback();}render();};
  render();render();
  return {gps,lookups,fire,flush,render,point,resolver,get view(){return view;},
    succeed(i=0,coords=point){gps[i].success({coords});},
    fail(code,i=0){gps[i].error({code});},
    changeAccount(id){actualAccount=id;render();render();},
    enable(value){actualEnabled=value;render();render();},
    manual(){view.preferManual();render();},
    choose(city=manual){view.select(city);render();},
    retry(){view.request();render();},
    replayEffects(){const registered=slots.filter(s=>s?.fn&&'cleanup' in s);for(const s of registered)s.cleanup?.();for(const s of registered)s.cleanup=s.fn();render();}
  };
}

test('signed-out and non-Explore screens do not request location, until signed-in Explore is opened',()=>{
  const h=harness({account:null});h.fire();assert.equal(h.view.city,null);assert.equal(h.gps.length,0);
  h.enable(false);h.changeAccount('user-a');h.fire();assert.equal(h.gps.length,0);
  h.enable(true);h.fire();assert.equal(h.gps.length,1);assert.equal(h.view.city,null);
});
test('one initial request survives StrictMode effect replay and never repeats on rerenders or denial',async()=>{
  const h=harness();h.replayEffects();h.fire();h.render();h.fire();
  assert.equal(h.gps.length,1);assert.equal(h.view.status,'locating');assert.equal(h.view.city,null);
  h.fail(1);await h.flush();assert.equal(h.view.status,'denied');assert.equal(h.view.city,null);
  assert.match(h.resolver.locationMessage(h.view.status,false),/Search for a city/);
  h.enable(false);h.enable(true);h.fire();assert.equal(h.gps.length,1);
});
test('GPS grant resolves the label but preserves the exact permitted coordinates',async()=>{
  const h=harness();h.fire();
  assert.equal(h.gps[0].options.timeout,15000);
  h.succeed();await h.flush();
  assert.equal(h.lookups.length,1);assert.equal(h.view.city,null);
  assert.equal(h.lookups[0].url,'/api/reverse-geocode?lat=15.90391&lon=80.46741');
  h.lookups[0].respond(label);await h.flush();
  assert.deepEqual(h.view.city,{name:'Bapatla, Andhra Pradesh',country:'India',...point,sourceName:'Bāpatla'});
  assert.equal(h.view.status,'ready');
});
test('denied, timed out and unavailable GPS show manual search without reverse geocoding',async()=>{
  for(const [code,status] of [[1,'denied'],[2,'unavailable'],[3,'timeout']]){
    const h=harness();h.fire();h.fail(code);await h.flush();
    assert.equal(h.view.status,status);assert.equal(h.view.city,null);assert.equal(h.lookups.length,0);
    h.choose();assert.deepEqual(h.view.city,manual);assert.equal(h.view.status,'ready');
  }
});
test('unsupported geolocation still permits manual location',async()=>{
  const h=harness({supported:false});h.fire();await h.flush();
  assert.equal(h.view.status,'unsupported');assert.equal(h.lookups.length,0);assert.equal(h.view.city,null);
  h.choose();assert.deepEqual(h.view.city,manual);
});
test('reverse geocode failure or timeout preserves exact GPS coordinates without assuming city or country',async()=>{
  for(const failed of [true,false]){
    const h=harness({fetchFailure:failed});h.fire();h.succeed();await h.flush();
    if(!failed){h.fire(8000);await h.flush();assert.equal(h.lookups[0].signal.aborted,true);}
    assert.equal(h.view.status,'ready');
    assert.deepEqual(h.view.city,{name:'15.9039, 80.4674',country:'GPS coordinates',...point});
  }
});
test('manual typing before automatic timer or while permission prompt is pending wins',async()=>{
  const early=harness();early.manual();early.fire();assert.equal(early.gps.length,0);assert.equal(early.view.city,null);
  const h=harness();h.fire();h.manual();h.choose();h.succeed();await h.flush();
  assert.deepEqual(h.view.city,manual);assert.equal(h.lookups.length,0);assert.equal(h.view.status,'ready');
});
test('manual typing during reverse geocoding aborts the old lookup and cannot replace the chosen city',async()=>{
  const h=harness();h.fire();h.succeed();await h.flush();
  h.manual();h.choose();assert.equal(h.lookups[0].signal.aborted,true);
  h.lookups[0].respond(label);await h.flush();
  assert.deepEqual(h.view.city,manual);
});
test('location button can retry explicitly without overlapping duplicate requests and keeps the selected city on failure',async()=>{
  const h=harness();h.fire();h.fail(1);await h.flush();
  h.choose();h.retry();h.retry();assert.equal(h.gps.length,2);
  h.fail(3,1);await h.flush();assert.deepEqual(h.view.city,manual);assert.equal(h.view.status,'timeout');
  h.retry();h.succeed(2);await h.flush();h.lookups[0].respond(label);await h.flush();
  assert.equal(h.view.status,'ready');assert.equal(h.view.city.latitude,point.latitude);
});
test('switching to Journey mode cancels the pending lookup and does not prompt again on return',async()=>{
  const h=harness();h.fire();h.succeed();await h.flush();
  h.enable(false);assert.equal(h.lookups[0].signal.aborted,true);
  h.lookups[0].respond(label);await h.flush();assert.equal(h.view.city,null);
  h.enable(true);h.fire();assert.equal(h.gps.length,1);
});
test('sign-out or account switch cannot reuse another account’s location or late GPS callback',async()=>{
  const h=harness();h.fire();h.choose();assert.deepEqual(h.view.city,manual);
  h.changeAccount(null);h.succeed();await h.flush();assert.equal(h.view.city,null);assert.equal(h.lookups.length,0);
  h.changeAccount('user-b');h.fire();assert.equal(h.gps.length,2);
  h.succeed(1);await h.flush();assert.equal(h.lookups.length,1);
  h.changeAccount('user-c');assert.equal(h.view.city,null);assert.equal(h.lookups[0].signal.aborted,true);
  h.lookups[0].respond(label);await h.flush();assert.equal(h.view.city,null);
  h.fire();assert.equal(h.gps.length,3);
});
test('invalid device coordinates request no reverse lookup',async()=>{
  const h=harness();h.fire();h.succeed(0,{latitude:NaN,longitude:80});await h.flush();
  assert.equal(h.view.status,'unavailable');assert.equal(h.lookups.length,0);assert.equal(h.view.city,null);
});
test('Explore integrations gate weather and places, preserve explicit search, and allow a blank journey origin',()=>{
  const page=source('app/page.tsx'),journey=source('components/JourneyPlanner.tsx');
  assert.doesNotMatch(page,/DEFAULT_CITY|13\.0827|80\.2707|name:\s*"Chennai"/);
  assert.match(page,/useExploreLocation\(\s*authReady && isAuthenticated \? accountId : null,\s*tab === "discover"/);
  assert.equal([...page.matchAll(/if \(!authReady \|\| !isAuthenticated \|\| !city\) return;/g)].length,2);
  assert.match(page,/tab === "discover" && !city && \(/);
  assert.match(page,/tab === "discover" && city && \(/);
  assert.match(page,/exploreLocation\.preferManual\(\);\s*citySearch.edit/);
  assert.match(page,/exploreLocation\.preferManual\(\); void citySearch.submit\(selectCity\)/);
  assert.match(page,/exploreLocation.select\(selected\)/);
  assert.match(page,/city && weatherLocation ===/);
  assert.match(journey,/initialOrigin: City \| null/);
  assert.match(journey,/if\(!origin\|\|!destination\)/);
});
