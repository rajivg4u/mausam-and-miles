import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { checkApiRateLimit } from '@/lib/api-rate-limit';
import { createClient as adminClient } from '@supabase/supabase-js';
export const runtime = 'nodejs';
const reply=(body:object,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
const categories=['breakfast','lunch','dinner','tea_coffee','rest','overnight','attraction','fuel','hidden_gem','ev_charging'];
const facilities=['restrooms','parking','vegetarian','non_vegetarian','family_friendly','accessible','ev_charging','open_late'];
const costs=['free','under_100','100_250','250_500','500_1000','over_1000','not_applicable'];
export async function POST(request:NextRequest){
  if(request.headers.get('origin')!==request.nextUrl.origin) return reply({error:'Invalid request origin.'},403);
  const session=await createClient();
  const {data:{user},error:authError}=await session.auth.getUser();
  if(authError||!user)return reply({error:'Authentication required.'},401);
  const denied=await checkApiRateLimit(user.id,'contribution');if(denied)return denied;
  try {
    const raw=await request.text(); if(raw.length>12000)return reply({error:'Request too large.'},413);
    const b=JSON.parse(raw); if(!b||typeof b!=='object')return reply({error:'Invalid contribution.'},400);
    const name=typeof b.name==='string'?b.name.trim().replace(/\s+/g,' '):'';
    const address=typeof b.address==='string'?b.address.trim():'';
    const experience=typeof b.experience==='string'?b.experience.trim():'';
    const validList=(v:unknown,allowed:string[],min:number)=>Array.isArray(v)&&v.length>=min&&v.length<=allowed.length&&v.every(x=>typeof x==='string'&&allowed.includes(x))&&new Set(v).size===v.length;
    if(!name||name.length>160||address.length>500||experience.length>2000||typeof b.latitude!=='number'||!Number.isFinite(b.latitude)||Math.abs(b.latitude)>90||typeof b.longitude!=='number'||!Number.isFinite(b.longitude)||Math.abs(b.longitude)>180||!validList(b.categories,categories,1)||!validList(b.facilities,facilities,0)||(b.rating!==null&&(!Number.isInteger(b.rating)||b.rating<1||b.rating>5))||!costs.includes(b.cost_band)||!['private','public'].includes(b.visibility)||b.confirmedLocation!==true)return reply({error:'Check the place details and confirm its actual location.'},400);
    const visited=b.visited_on||null;
    if(visited!==null&&(typeof visited!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(visited)||!Number.isFinite(Date.parse(visited))||new Date(visited).toISOString().slice(0,10)!==visited||visited>new Date().toISOString().slice(0,10)))return reply({error:'Invalid visit date.'},400);
    const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
    if(!key)return reply({error:'Contribution service unavailable.'},503);
    const db=adminClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,key,{auth:{persistSession:false,autoRefreshToken:false}});
    const {error}=await db.rpc('submit_place_recommendation',{p_user:user.id,p_name:name,p_lat:b.latitude,p_lon:b.longitude,p_address:address,p_categories:b.categories,p_rating:b.rating,p_cost:b.cost_band,p_facilities:b.facilities,p_experience:experience,p_visited:visited,p_visibility:b.visibility});
    if(error){if(error.code==='23505')return reply({error:'You already recommended this place.'},409);console.error('Contribution failed',error.code);return reply({error:'Unable to save recommendation.'},503);}
    return reply({saved:true},201);
  }catch{return reply({error:'Unable to process contribution.'},400);}
}
