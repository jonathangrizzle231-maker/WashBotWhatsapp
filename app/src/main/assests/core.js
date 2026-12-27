/* WashBot Personal: offline records and fictional-only campaign simulation. No network or automatic messaging APIs; explicit manual chat URLs only. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.WashCore=api;})(globalThis,function(){
'use strict';
const KEY='washbot.personal.sim.v1', states='AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(' ');
const providers=['whatsapp'];
let memory=null;
const id=()=>globalThis.crypto?.randomUUID?.()||('sim-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2));
const clean=(v,max=100)=>String(v??'').trim().slice(0,max);
const stamp=(v)=>{const d=new Date(v??Date.now());if(!Number.isFinite(+d))throw Error('Invalid simulation date.');return d.toISOString();};
const empty=()=>({version:1,settings:{businessName:'WashBot Personal',provider:'whatsapp'},contacts:[],messages:[],events:[],bookings:[],campaigns:[],suppression:[]});
function load(){const raw=typeof localStorage==='undefined'?memory:localStorage.getItem(KEY);if(!raw)return empty();const s=JSON.parse(raw);if(s.version!==1||!Array.isArray(s.contacts)||!Array.isArray(s.suppression))throw Error('Invalid local data.');minimize(s);if(JSON.stringify(s)!==raw)save(s);return s;}
/* Purge obsolete customer fields, including original consent date. Only app-generated
 * operational event timestamps and local consent recording time remain for audit and ranking. */
function minimize(s){
 s.settings.provider='whatsapp';delete s.settings.monthlyBudgetCents;delete s.settings.perSegmentCents;
 for(const c of s.contacts){
  if(c.consent&&!c.consentRecordedAt)c.consentRecordedAt=stamp();
  for(const k of ['area','neighborhood','neighbourhood','community','zip','zipCode','postalCode','timezone','timeZone','consentDate','consentAt','createdAt','suppressedAt','date','time'])delete c[k];
 }
 for(const m of s.messages)delete m.costCents;
 for(const c of s.campaigns){for(const k of ['area','neighborhood','zip','timezone','estimatedCents','date','time','now'])delete c[k];}
 for(const b of s.bookings){for(const k of ['at','date','time','createdAt'])delete b[k];}
 return s;
}
function save(s){const raw=JSON.stringify(minimize(s));if(typeof localStorage==='undefined')memory=raw;else localStorage.setItem(KEY,raw);return s;}
function reset(){const s=empty();const previous=load();s.suppression=[...new Set(previous.suppression)];save(s);return s;}
function normalizePhone(v){const raw=String(v??'').trim();if(!/^\+?[\d ()-]+$/.test(raw))throw Error('Use a fictional US telephone number.');let n=raw.replace(/\D/g,'');if(n.length===10)n='1'+n;if(!/^120255501\d{2}$/.test(n))throw Error('Simulation only: use 202-555-0100 through 202-555-0199. Real numbers are disabled.');return '+'+n;}
const isFictional=phone=>/^\+120255501\d{2}$/.test(phone);
function normalizeImportedPhone(v){
 let raw=String(v??'').trim();
 if(/^\d+(?:\.\d+)?[eE]\+?\d+$/.test(raw)){const n=Number(raw);if(!Number.isSafeInteger(n))throw Error('Invalid numeric telephone.');raw=String(n);}
 if(/^\d+\.0+$/.test(raw))raw=raw.split('.')[0];
 if(!/^\+?[\d ()-]+$/.test(raw))throw Error('Invalid phone format; use a US/NANP number.');
 let n=raw.replace(/\D/g,'');if(n.length===10)n='1'+n;
 if(!/^1[2-9]\d{2}[2-9]\d{6}$/.test(n))throw Error('Expected a 10-digit US/NANP number or +1 country code.');
 return '+'+n;
}
function contact(s,cid){const c=s.contacts.find(x=>x.id===cid);if(!c)throw Error('Customer not found.');return c;}
function addContact(s,input){
 const phone=normalizePhone(input.phone),name=clean(input.name),st=clean(input.state,2).toUpperCase(),city=clean(input.city);
 if(!name||!states.includes(st)||!city)throw Error('Name, state and city are required.');
 if(s.contacts.some(c=>c.phone===phone))throw Error('This number already exists; duplicates cannot be imported.');
 const c={id:id(),name,phone,state:st,city,consent:input.consent===true,verified:input.verified===true,source:clean(input.source||'simulation form',80),suppressed:s.suppression.includes(phone),consentRecordedAt:input.consent===true?stamp():null,consentWording:input.consent===true?'SIMULATION ONLY: agreed to simulated promotional WhatsApp messages; no real messages; reply STOP to unsubscribe; no purchase required.':null};
 if(c.suppressed){c.consent=false;c.verified=false;c.consentRecordedAt=null;}
 s.contacts.push(c);return c;
}
function suppress(s,cid){const c=contact(s,cid);c.suppressed=true;c.consent=false;c.whatsappConsent=false;if(!s.suppression.includes(c.phone))s.suppression.push(c.phone);s.events.push({id:id(),contactId:cid,type:'stop',at:stamp()});return c;}
/* RFC-style quoted CSV parser; no Excel macros or external dependencies. */
function csvRows(text){let rows=[],row=[],cell='',quoted=false;for(let i=0;i<text.length;i++){const ch=text[i];if(ch==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}else if(!quoted&&(ch===','||ch==='\n')){row.push(cell);cell='';if(ch==='\n'){rows.push(row);row=[];}}else if(ch!=='\r'||quoted)cell+=ch;}if(quoted)throw Error('Unclosed CSV quote.');if(cell||row.length){row.push(cell);rows.push(row);}return rows.filter(r=>r.some(x=>x.trim()));}
const yes=v=>/^(true|yes|y|1|verified)$/i.test(String(v??'').trim());
const yesConsent=v=>/^(true|yes|y|1|opted in|opted-in|consented)$/i.test(String(v??'').trim());
/* Imported numbers can be real records, but not recipients in this simulator. Phone verification is NOT marketing consent. */
function importRows(s,rows,mapping,options={}){
 if(!Array.isArray(rows)||rows.length<1||rows.length>5001)throw Error('Select a worksheet with up to 5,000 data rows.');
 if(!Number.isInteger(mapping.phone)||mapping.phone<0||mapping.phone>=rows[0].length)throw Error('Map the phone-number column.');
 let imported=0,skipped=0,errors=[];
 const keys=['name','phone','state','city','verified','consent','consentSource','consentWording'];
 function value(row,k){const i=mapping[k];return Number.isInteger(i)&&i>=0?String(row[i]??'').trim():'';}
 for(let i=1;i<rows.length;i++){
  const row=rows[i];if(!Array.isArray(row)||!row.some(v=>String(v??'').trim()))continue;
  try{
   const v=Object.fromEntries(keys.map(k=>[k,value(row,k)])),phone=normalizeImportedPhone(v.phone);
   if(s.contacts.some(c=>c.phone===phone))throw Error('Duplicate number; original record preserved.');
   let st=v.state.toUpperCase();if(st&&!states.includes(st))st='';
   let consent=Boolean(yesConsent(v.consent)&&v.consentSource&&v.consentWording&&v.consentWording.length<=4000&&v.consentSource.length<=250);
   const suppressed=s.suppression.includes(phone);
   const c={id:id(),name:clean(v.name)||'Imported contact',phone,state:st,city:clean(v.city),verified:options.verifiedList===true||yes(v.verified),verificationSource:options.verifiedList===true?'Owner-attested company list':yes(v.verified)?'Worksheet verification field':null,consent:consent&&!suppressed,whatsappConsent:consent&&!suppressed&&options.whatsappConsent===true&&/\bwhatsapp\b/i.test(v.consentWording),consentRecordedAt:consent&&!suppressed?stamp():null,consentSource:consent?v.consentSource:null,consentWording:consent?v.consentWording:null,source:'Excel/CSV import',suppressed,imported:true,realRecord:!isFictional(phone)};
   s.contacts.push(c);imported++;
  }catch(e){skipped++;if(errors.length<50)errors.push('Row '+(i+1)+': '+e.message);}
 }
 return {imported,skipped,errors};
}
function importCsv(s,text){
 if(typeof text!=='string'||text.length>200000)throw Error('CSV exceeds 200 KB.');
 const rows=csvRows(text.replace(/^\uFEFF/,''));if(!rows.length)throw Error('CSV is empty.');
 const head=rows[0].map(x=>x.trim().toLowerCase().replace(/[^a-z0-9]/g,''));
 const aliases={phone:['phone','phonenumber','mobile','mobilenumber','cell','cellphone','contactnumber','telephone'],name:['name','fullname','customername'],state:['state','st'],city:['city','town']};
 const mapping=Object.fromEntries(Object.entries(aliases).map(([k,a])=>[k,head.findIndex(x=>a.includes(x))]));
 return importRows(s,rows,mapping,{verifiedList:false});
}
function segmentCount(text){const gsm="@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";const ext="^{}\\[~]|€\f";let units=0;for(const c of text){if(gsm.includes(c))units++;else if(ext.includes(c))units+=2;else return text.length<=70?1:Math.ceil(text.length/67);}return units<=160?1:Math.ceil(units/153);}
const eq=(a,b)=>clean(a).toLowerCase()===clean(b).toLowerCase();
function hourAt(at,tz){return Number(new Intl.DateTimeFormat('en-US',{timeZone:tz,hour:'numeric',hourCycle:'h23'}).format(new Date(at)));}
// Infer conservative state-wide daytime windows without storing a customer's time zone.
const EAST='America/New_York',CENTRAL='America/Chicago',MOUNTAIN='America/Denver',PACIFIC='America/Los_Angeles';
const stateZones={};
for(const st of 'CT DC DE GA MA MD ME NC NH NJ NY OH PA RI SC VA VT WV'.split(' '))stateZones[st]=[EAST];
for(const st of 'AL AR IA IL LA MN MO MS OK WI'.split(' '))stateZones[st]=[CENTRAL];
for(const st of 'CO MT NM UT WY'.split(' '))stateZones[st]=[MOUNTAIN];
for(const st of 'CA NV WA'.split(' '))stateZones[st]=[PACIFIC];
for(const st of 'FL IN KY MI TN'.split(' '))stateZones[st]=[EAST,CENTRAL];
for(const st of 'KS NE ND SD TX'.split(' '))stateZones[st]=[CENTRAL,MOUNTAIN];
for(const st of 'ID OR'.split(' '))stateZones[st]=[MOUNTAIN,PACIFIC];
stateZones.AZ=['America/Phoenix',MOUNTAIN];stateZones.AK=['America/Anchorage','America/Adak'];stateZones.HI=['Pacific/Honolulu'];
// Demo-only clock: fixed safe daytime hour, today's UTC date. Tests may override.
// A future live gateway must use actual recipient local time and compliance checks.
function demoClock(){const d=new Date();d.setUTCHours(19,0,0,0);return d.toISOString();}
function preview(s,filter){
 const at=stamp(filter.now??demoClock()),ms=Date.parse(at),st=clean(filter.state,2).toUpperCase(),city=clean(filter.city),body=clean(filter.message,1000);
 if(!states.includes(st))throw Error('Select a valid state.');
 if(!body)throw Error('Enter your campaign message.');
 if(!/\bSTOP\b/i.test(body))throw Error('Include a STOP unsubscribe instruction.');
 if(!providers.includes(s.settings.provider))throw Error('Choose an available simulated provider.');
 const segments=segmentCount(body);
 const eligible=[],excluded=[];
 for(const c of s.contacts){
  let reason='';
  if(c.state!==st||(city&&!eq(c.city,city)))reason='Outside service area';
  else if(c.suppressed||s.suppression.includes(c.phone))reason='Permanently unsubscribed';
  else if(!isFictional(c.phone))reason='Real customer record — simulation sending disabled';
  else if(!c.consent||!c.verified)reason='No verified marketing consent';
  else if(!c.city||!stateZones[c.state])reason='Missing service location';
  else if(stateZones[c.state].some(tz=>hourAt(at,tz)<9||hourAt(at,tz)>=18))reason='Outside 9 AM–6 PM local time';
  else if(s.messages.some(m=>m.contactId===c.id&&Date.parse(m.at)>ms))reason='Simulation date precedes a previous send';
  if(reason)excluded.push({contact:c,reason});else eligible.push(c);
 }
 return {eligible,excluded,segments,at,body,simulated:true};
}
function send(s,campaign){
 const p=preview(s,campaign),cid=clean(campaign.id,100)||id();
 if(s.campaigns.some(c=>c.id===cid))throw Error('Campaign has already been simulated.');
 const body=p.body,provider=s.settings.provider;
 s.campaigns.push({id:cid,state:campaign.state,city:campaign.city||'',message:body,at:p.at,provider,simulated:true,recipientCount:p.eligible.length});
 for(const c of p.eligible)s.messages.push({id:id(),contactId:c.id,campaignId:cid,at:p.at,segments:p.segments,status:'simulated-sent',provider});
 return {sent:p.eligible.length,skipped:p.excluded.length,campaignId:cid};
}
function event(s,cid,type){const c=contact(s,cid);if(type==='stop')return suppress(s,cid);if(!isFictional(c.phone))throw Error('Engagement simulation is restricted to fictional contacts.');if(!['delivered','click','reply','booked'].includes(type))throw Error('Invalid simulated event.');let e={id:id(),contactId:c.id,type,at:stamp(),simulated:true};s.events.push(e);if(type==='booked')s.bookings.push({id:id(),contactId:c.id,status:'simulated-request',service:'Demo wash'});if(type==='delivered'){let m=[...s.messages].reverse().find(m=>m.contactId===cid);if(m)m.status='simulated-delivered';}return e;}
function tier(s,cid){contact(s,cid);const e=s.events.filter(x=>x.contactId===cid);return e.some(x=>x.type==='booked')?1:e.some(x=>x.type==='click'||x.type==='reply')?2:e.some(x=>x.type==='delivered')?3:null;}

// The live path only prepares a URL for one explicitly selected recipient.
// Never calls WhatsApp, logs delivery, or opens a chat from the core.
function manualPreview(s,cid,filter){
 const c=contact(s,cid),st=clean(filter.state,2).toUpperCase(),city=clean(filter.city);
 const raw=String(filter.message??'').trim();
 if(!raw||raw.length>1000||! /\bSTOP\b/i.test(raw))throw Error('Enter a message up to 1,000 characters with a STOP unsubscribe instruction.');
 if(isFictional(c.phone))throw Error('Fictional contacts are simulation-only.');
 if(c.suppressed||s.suppression.includes(c.phone))throw Error('Permanently unsubscribed.');
 if(!c.verified||!c.consent||!c.whatsappConsent||!c.consentSource||!c.consentWording||!/\bwhatsapp\b/i.test(c.consentWording))throw Error('Documented WhatsApp marketing consent and verified phone are required.');
 if(!states.includes(st)||c.state!==st||!city||!eq(c.city,city))throw Error('Choose the customer’s state and city.');
 const at=stamp(); // Actual current time, never the simulation clock.
 if(!stateZones[st]||stateZones[st].some(tz=>hourAt(at,tz)<9||hourAt(at,tz)>=18))throw Error('Outside 9 AM–6 PM in the selected state.');
 const body=raw.replace(/\{name\}/g,()=>c.name);
 if(body.length>1000)throw Error('Personalized message is too long.');
 const phone=normalizeImportedPhone(c.phone).slice(1);
 return {body,url:'https://wa.me/'+phone+'?text='+encodeURIComponent(body)};
}
function manualEvent(s,cid,type){
 const c=contact(s,cid);
 if(isFictional(c.phone)||!['delivered','reply','booked'].includes(type))throw Error('Choose a real contact and an observed event.');
 const e={id:id(),contactId:cid,type,at:stamp(),simulated:false,source:'owner-recorded'};
 s.events.push(e);
 if(type==='booked')s.bookings.push({id:id(),contactId:cid,status:'Owner-recorded booking',service:'Wash'});
 return e;
}

function sample(s){
 const rows=[['Avery Demo','0101','FL','Orlando',true],['Jordan Demo','0102','FL','Orlando',true],['Morgan Demo','0103','FL','Orlando',false],['Taylor Demo','0104','TN','Nashville',true]];
 for(const [name,suffix,state,city,verified] of rows){if(s.contacts.some(c=>c.phone==='+1202555'+suffix))continue;addContact(s,{name,phone:'202-555-'+suffix,state,city,consent:verified,verified,source:'fictional demo'});}
 return s;
}
return {states,providers,load,save,reset,normalizePhone,normalizeImportedPhone,addContact,importCsv,importRows,suppress,preview,send,event,tier,sample,segmentCount,manualPreview,manualEvent};
});
