import {familyOf,leadEligibility} from './host.mjs';

export const planner='moonshot-director',critic='devils-advocate';
const tiers=['10X','Moonshot','Impossible'];
const fields={
 [planner]:['premise','mechanic','player_choice','hypothesis','falsified_if','experiment','budget'],
 [critic]:['strongest_case','counterexample','risk','change_my_mind','cheapest_test']
};

export function eligiblePlanner(provider,model,env){
 if(provider==='grok')return /^grok-[\w.-]+$/i.test(model??'')&&
  (env.HFGS_MOONSHOT_GROK_MODELS??'').split(',').map(x=>x.trim()).includes(model);
 const lead=leadEligibility(model);
 return lead.eligible&&lead.family===familyOf(provider);
}

export function moonshotSchema(role,base){
 if(!Object.hasOwn(fields,role))return base;
 const object=properties=>({type:'object',additionalProperties:false,required:Object.keys(properties),properties});
 const entry=object(Object.fromEntries(fields[role].map(key=>[key,{type:'string'}])));
 const ideas=object(Object.fromEntries(tiers.map(t=>[t,entry])));
 return object({...base.properties,ideas});
}
export function validateIdeas(role,result){
 if(!Object.hasOwn(fields,role))return;
 const exact=(obj,keys)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&
  Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k));
 if(!exact(result.ideas,tiers))throw Error('10X, Moonshot, Impossible 세 등급 필요');
 for(const t of tiers){
  const row=result.ideas[t];
  if(!exact(row,fields[role])||Object.values(row).some(v=>typeof v!=='string'||!v.trim()))
   throw Error('불완전한 문샷 검토: '+t);
 }
}
