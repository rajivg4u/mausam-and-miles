import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import ts from 'typescript';

const require=createRequire(import.meta.url);
const source=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
function load(path,imports={},bindings={}){
  const {outputText}=ts.transpileModule(source(path),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}});
  const exports={};
  new Function('exports','require',...Object.keys(bindings),outputText)(exports,name=>{
    if(Object.hasOwn(imports,name))return imports[name];
    return require(name);
  },...Object.values(bindings));return exports;
}
const hourly=load('lib/hourly-weather.ts');
const {forecastLocalHour,selectNextForecastHours,forecastHourLabel,forecastCurrentTimeLabel,isForecastHourStale}=hourly;
const IST=19800;
const morning=Date.parse('2026-12-26T03:06:00Z'); // 08:36 IST
const evening=Date.parse('2026-12-26T15:15:00Z'); // 20:45 IST
function provider(){
  const time=Array.from({length:168},(_,i)=>new Date(Date.UTC(2026,11,26)+i*3600000).toISOString().slice(0,16));
  return {time,temperature_2m:time.map((_,i)=>15+i),precipitation_probability:time.map((_,i)=>i%100),
    weather_code:time.map((_,i)=>i===12?61:0),is_day:time.map((_,i)=>i%24>=7&&i%24<18?1:0)};
}
test('8:36 IST returns the next twelve full-hour forecasts, 9 am to 8 pm',()=>{
  const data=provider();
  const {start,hours}=selectNextForecastHours(data,IST,morning);
  assert.equal(start,'2026-12-26T08:00');
  assert.equal(hours.length,12);assert.equal(hours[0].time,'2026-12-26T09:00');assert.equal(hours.at(-1).time,'2026-12-26T20:00');
  assert.equal(hours[0].temperature,data.temperature_2m[9]);assert.equal(hours[0].rainProbability,data.precipitation_probability[9]);
  assert.equal(hours[3].code,61);assert.equal(hours.at(-1).isDay,false);
});
test('evening crosses midnight into tomorrow without wrapping to past hours',()=>{
  const {start,hours}=selectNextForecastHours(provider(),IST,evening);
  assert.equal(start,'2026-12-26T20:00');assert.equal(hours.length,12);
  assert.equal(hours[3].time,'2026-12-27T00:00');assert.equal(hours.at(-1).time,'2026-12-27T08:00');
  assert.equal(hours[3].temperature,39);assert.equal(hours[3].rainProbability,24);
});
test('same cached provider response rolls forward at the next local hour, even just after midnight',()=>{
  const data=provider(),later=Date.parse('2026-12-26T03:30:00Z');
  assert.equal(selectNextForecastHours(data,IST,later).hours[0].time,'2026-12-26T10:00');
  const midnight=Date.parse('2026-12-26T18:31:00Z');
  const tomorrow=selectNextForecastHours(data,IST,midnight);
  assert.equal(tomorrow.hours[0].time,'2026-12-27T01:00');assert.equal(tomorrow.hours.at(-1).time,'2026-12-27T12:00');
});
test('clock and labels are independent of execution timezone; handle half-hour, negative offset, year boundary',()=>{
  assert.equal(forecastLocalHour(morning,IST),'2026-12-26T08:00');
  assert.equal(forecastLocalHour(morning,-18000),'2026-12-25T22:00');
  assert.equal(forecastLocalHour(Date.parse('2026-12-31T18:31:00Z'),IST),'2027-01-01T00:00');
  assert.equal(forecastHourLabel('2027-01-01T00:00'),'12 am');
  assert.equal(forecastHourLabel('2027-01-01T12:00'),'12 pm');
  assert.equal(forecastHourLabel('2027-01-01T20:00'),'8 pm');
  assert.equal(forecastLocalHour(morning,undefined),null);
  assert.equal(forecastCurrentTimeLabel(morning,IST),'8:36 am');
  assert.equal(forecastCurrentTimeLabel(morning+60000,IST),'8:37 am');
  assert.equal(forecastCurrentTimeLabel(evening,IST),'8:45 pm');
  assert.equal(forecastCurrentTimeLabel(morning,-18000),'10:06 pm');
  assert.equal(forecastCurrentTimeLabel(Date.parse('2026-12-31T18:31:00Z'),IST),'12:01 am');
  assert.equal(forecastCurrentTimeLabel(Date.parse('2026-12-26T06:30:00Z'),IST),'12:00 pm');
  assert.equal(forecastCurrentTimeLabel(morning,undefined),'');
});
test('missing slots or invalid values do not substitute past weather or invent rain or condition',()=>{
  const data=provider();
  data.temperature_2m[8]=null;data.precipitation_probability[9]=null;data.weather_code[9]=null;data.is_day[9]=null;
  data.time[10]='broken';
  const {hours}=selectNextForecastHours(data,IST,morning);
  assert.equal(hours[0].time,'2026-12-26T09:00');
  assert.equal(hours[0].rainProbability,null);assert.equal(hours[0].code,null);assert.equal(hours[0].isDay,null);
  assert.equal(hours.length,11);assert.equal(hours.at(-1).time,'2026-12-26T20:00');
  assert.throws(()=>selectNextForecastHours(data,undefined,morning));
  assert.deepEqual(selectNextForecastHours(data,IST,Date.parse('2027-01-06T00:00:00Z')).hours,[]);
});
test('refresh only when the destination local hour changes; IST boundary is at UTC half-hour',()=>{
  assert.equal(isForecastHourStale('2026-12-26T08:00',IST,morning),false);
  assert.equal(isForecastHourStale('2026-12-26T08:00',IST,Date.parse('2026-12-26T03:29:59Z')),false);
  assert.equal(isForecastHourStale('2026-12-26T08:00',IST,Date.parse('2026-12-26T03:30:00Z')),true);
  assert.equal(isForecastHourStale('2026-12-26T23:00',IST,Date.parse('2026-12-26T18:31:00Z')),true);
  assert.equal(isForecastHourStale('2026-12-26T08:00',IST,Date.parse('2026-12-26T02:00:00Z')),false);
  const page=source('app/page.tsx');
  assert.match(page,/tab !== "discover"/);assert.match(page,/if \(document\.hidden\) return/);
  assert.match(page,/hourlyRefreshAttempt\.current === key/);
  assert.match(page,/clearTimeout\(timer\)/);assert.match(page,/removeEventListener\("visibilitychange", check\)/);
});
test('weather API uses actual request clock, one cached upstream lookup, 12 hours, and existing seven day forecast',async()=>{
  let now=morning,calls=0;
  class FakeDate extends Date {static now(){return now;}}
  const helper=load('lib/hourly-weather.ts',{}, {Date:FakeDate});
  const timing=load('lib/server-timing.ts');
  const daily={time:Array.from({length:7},(_,i)=>'2026-12-'+(26+i)),temperature_2m_max:Array(7).fill(30),temperature_2m_min:Array(7).fill(20),weather_code:Array(7).fill(0),precipitation_probability_max:Array(7).fill(0)};
  const data={utc_offset_seconds:IST,current:{temperature_2m:24,apparent_temperature:25,relative_humidity_2m:60,wind_speed_10m:8,weather_code:0,is_day:1},hourly:provider(),daily};
  const {GET}=load('app/api/weather/route.ts',{
    'next/server':{NextResponse:{json:(body,init)=>new Response(JSON.stringify(body),init)}},
    '@/lib/supabase/require-user':{requireApiUser:async scope=>{assert.equal(scope,'weather');return null;}},
    '@/lib/server-timing':timing,'@/lib/hourly-weather':helper
  },{fetch:async(url,options)=>{
    calls++;assert.equal(options.next.revalidate,900);
    const params=new URL(url).searchParams;
    assert.equal(params.get('timezone'),'auto');assert.equal(params.get('forecast_days'),'7');
    assert.match(params.get('hourly'),/weather_code,is_day/);
    return new Response(JSON.stringify(data));
  }});
  const req={url:'https://example.invalid/api/weather?lat=15&lon=80'};
  const r=await GET(req);assert.equal(r.status,200);assert.equal(r.headers.get('Cache-Control'),'private, no-store');
  const weather=await r.json();assert.equal(weather.hourlyStart,'2026-12-26T08:00');assert.equal(weather.utcOffsetSeconds,IST);assert.equal(weather.hourly.length,12);assert.equal(weather.daily.length,7);
  assert.equal(calls,1);now=evening;
  const later=await (await GET(req)).json();assert.equal(later.hourly[0].time,'2026-12-26T21:00');assert.equal(later.hourly.length,12);assert.equal(calls,2);
});
const current={temperature:24,feelsLike:25,humidity:60,windSpeed:8,code:0,isDay:true};
const Hourly=load('components/HourlyConditions.tsx',{'@/lib/hourly-weather':hourly,'@/lib/recommendations':load('lib/recommendations.ts')}).default;
function render(now,hours=selectNextForecastHours(provider(),IST,now).hours,conditions=current) {
  const weather={current:conditions,hourly:hours,hourlyStart:forecastLocalHour(now,IST),utcOffsetSeconds:IST};
  return renderToStaticMarkup(createElement(Hourly,{weather,temperature:Math.round,now}));
}
test('Now displays actual clock time and current weather separately from 12 upcoming forecasts',()=>{
  const html=render(morning);
  assert.match(html,/NOW \+ NEXT 12 HOURS/);
  const first=html.split('class="hour-card"')[0];
  assert.match(first,/hour-card--current/);
  assert.match(first,/Now<\/span><span>8:36 am/);
  assert.match(first,/>24°<\/strong>/);
  assert.match(first,/Feels like 25°/);
  assert.doesNotMatch(first,/% rain/);
  assert.match(html,/>9 am<\/span>/);
  assert.match(html,/>8 pm<\/span>/);
  assert.doesNotMatch(html,/>8 am<\/span>/);
  assert.doesNotMatch(html,/>12 am<\/span>/);
  assert.match(html,/lucide-cloud-rain/);
  assert.equal((html.match(/class="hour-card"/g)||[]).length,12);
  assert.match(render(morning+60000),/8:37 am/);
});
test('hourly cards cross midnight, distinguish tomorrow and use night icons for night conditions',()=>{
  const html=render(evening,undefined,{...current,isDay:false});
  assert.match(html,/8:45 pm/);assert.match(html,/>9 pm<\/span>/);
  assert.match(html,/>12 am<\/span>/);assert.match(html,/Tomorrow/);assert.match(html,/lucide-moon/);
  assert.match(html,/>8 am<\/span>/);
  assert.equal((html.match(/class="hour-card"/g)||[]).length,12);
});
test('while refreshing at a new hour the Now card advances, expired forecast is hidden and no time is duplicated',()=>{
  const oldHours=selectNextForecastHours(provider(),IST,morning).hours;
  const at9=Date.parse('2026-12-26T03:30:00Z');
  const html=render(at9,oldHours);
  assert.match(html,/9:00 am/);
  assert.doesNotMatch(html,/>9 am<\/span>/);
  assert.match(html,/>10 am<\/span>/);
  assert.equal((html.match(/class="hour-card"/g)||[]).length,11);
  assert.equal((render(at9).match(/class="hour-card"/g)||[]).length,12);
});
test('current conditions are still displayed when no hourly data is available',()=>{
  const html=render(morning,[]);
  assert.match(html,/8:36 am/);
  assert.match(html,/Hourly forecast is temporarily unavailable/);
  assert.equal((html.match(/class="hour-card"/g)||[]).length,0);
});
