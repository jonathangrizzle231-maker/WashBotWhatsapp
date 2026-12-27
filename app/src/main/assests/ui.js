"use strict";
/* Simulate locally; the only external action is an explicitly selected WhatsApp chat. */
(function () {
  const W = window.WashCore;
  const root = document.getElementById("page");
  const status = document.getElementById("status");
  if (!W) {
    status.hidden = false;
    status.className = "notice error";
    status.textContent = "The simulation engine could not be loaded. Reinstall the supplied app files.";
    return;
  }

  let state;
  try {
    state = W.load();
  } catch (err) {
    status.hidden = false;
    status.className = "notice error";
    status.textContent = "Local data could not be opened. Check that app storage is available. If the local data is corrupted, stop using this app until you have recovered your opt-out records.";
    const resetApproval = document.createElement("label");
    resetApproval.className = "check";
    const approve = document.createElement("input");
    approve.type = "checkbox";
    resetApproval.append(approve, document.createTextNode("I understand that resetting erases contact history but must preserve opt-outs."));
    root.append(resetApproval);
    const resetButton = document.createElement("button");
    resetButton.type = "button";
    resetButton.className = "danger full";
    resetButton.textContent = "Try safe reset (preserve opt-outs)";
    resetButton.disabled = true;
    approve.addEventListener("change",()=>{resetButton.disabled=!approve.checked;});
    resetButton.addEventListener("click", () => {
      if(!approve.checked) return;
      try {
        W.reset();
        location.reload();
      } catch (_) {
        status.textContent = "Storage is still unavailable. Enable local storage in your browser or check the app's storage settings, then reopen the simulator.";
      }
    });
    root.append(resetButton);
    return;
  }
  let currentPage = "dashboard";
  let search = "";
  let campaign = {};
  
  const stateLabels = {AL:"Alabama",AK:"Alaska",AZ:"Arizona",AR:"Arkansas",CA:"California",CO:"Colorado",CT:"Connecticut",DE:"Delaware",DC:"Washington, DC",FL:"Florida",GA:"Georgia",HI:"Hawaii",ID:"Idaho",IL:"Illinois",IN:"Indiana",IA:"Iowa",KS:"Kansas",KY:"Kentucky",LA:"Louisiana",ME:"Maine",MD:"Maryland",MA:"Massachusetts",MI:"Michigan",MN:"Minnesota",MS:"Mississippi",MO:"Missouri",MT:"Montana",NE:"Nebraska",NV:"Nevada",NH:"New Hampshire",NJ:"New Jersey",NM:"New Mexico",NY:"New York",NC:"North Carolina",ND:"North Dakota",OH:"Ohio",OK:"Oklahoma",OR:"Oregon",PA:"Pennsylvania",RI:"Rhode Island",SC:"South Carolina",SD:"South Dakota",TN:"Tennessee",TX:"Texas",UT:"Utah",VT:"Vermont",VA:"Virginia",WA:"Washington",WV:"West Virginia",WI:"Wisconsin",WY:"Wyoming"};
  const stateOptions = W.states.map(s => [s,stateLabels[s] || s]);
  
  const count = x => Array.isArray(x) ? x.length : Number(x || 0);
  let seq = 0;

  function el(tag, className, text) {
    const e = document.createElement(tag);
    if (className) e.className = className;
    if (text !== undefined && text !== null) e.textContent = String(text);
    return e;
  }
  function append(parent, ...children) {
    children.flat().filter(Boolean).forEach(c => parent.append(c));
    return parent;
  }
  function box(className, ...children) { return append(el("div",className),...children); }
  function button(label, className, action) {
    const b = el("button",className || "secondary",label);
    b.type = "button";
    if (action) b.addEventListener("click",action);
    return b;
  }
  function submitButton(label) {
    const b = el("button","primary full",label);
    b.type = "submit";
    return b;
  }
  function heading(title, caption) {return box("section-header",el("h1",null,title),el("p","subtitle",caption));}
  function card(title,...children) {return box("card",box("card-title",el("h2",null,title)),...children);}
  function pill(label, color) {return el("span","badge "+(color||""),label);}
  function empty(title, body) {return box("empty",el("strong",null,title),el("span",null,body));}
  function callout(text, warn) {return el("p","callout"+(warn?" warning":""),text);}
  function detail(label,value) {return box("detail-row",el("span",null,label),el("strong",null,value));}
  function field(label, value, options={}) {
    let input;
    if (options.options) {
      input = el("select","input");
      options.options.forEach(([key, name]) => {
        const opt = el("option",null,name);
        opt.value = key;
        input.append(opt);
      });
      input.value = value || "";
    } else if(options.multiline) {
      input = el("textarea","input");
      input.value = value || "";
      if(options.rows) input.rows=options.rows;
    } else {
      input = el("input","input");
      input.type = options.type || "text";
      input.value = value ?? "";
    }
    input.id = "field-"+(++seq);
    input.name = options.name || input.id;
    if(options.required) input.required = true;
    if(options.placeholder) input.placeholder = options.placeholder;
    if(options.min!==undefined) input.min=options.min;
    if(options.max!==undefined) input.max=options.max;
    if(options.step!==undefined) input.step=options.step;
    if(options.maxLength) input.maxLength=options.maxLength;
    if(options.inputmode) input.inputMode=options.inputmode;
    if(options.readonly) input.readOnly=true;
    const labelNode = el("label",null,label);
    labelNode.htmlFor = input.id;
    return { input, node:box("field"+(options.wide?" wide":""),labelNode,input,options.help?el("span","hint",options.help):null) };
  }
  function checkbox(label, checked=false) {
    const node = el("label","check");
    const input = el("input");
    input.type = "checkbox"; input.checked=checked;
    append(node,input,el("span",null,label));
    return {node,input};
  }
  function notify(text,error=false) {
    status.hidden=false; status.className="notice"+(error?" error":""); status.textContent=text;
    status.scrollIntoView({block:"nearest",behavior:"instant"});
  }
  function perform(fn, text, rerender=true) {
    try {
      const result=fn(); W.save(state);
      if(rerender) render();
      if(text) notify(typeof text==="function"?text(result):text);
      return result;
    } catch(e) {notify(e && e.message?e.message:"That action could not be completed.",true);}
  }
  function go(page) {
    currentPage=page; status.hidden=true; status.textContent="";
    render();
    document.getElementById("main").focus({preventScroll:true});
    window.scrollTo(0,0);
  }
  function contactName(id) {const c=state.contacts.find(x=>x.id===id); return c?c.name:"Unknown demo contact";}
  function tierInfo(c) {
    if(c.suppressed) return ["Unsubscribed","bad"];
    if(!isFictional(c)&&!c.whatsappConsent) return ["WhatsApp consent not recorded","warn"];
    if(!c.verified||!c.consent) return ["Awaiting consent","warn"];
    const t=W.tier(state,c.id);
    return t===1?["Tier 1 · Booked","good"]:t===2?["Tier 2 · Engaged","blue"]:t===3?["Tier 3 · Delivered",""]:["New subscriber","good"];
  }
  function metric(label,value,desc) {return box("metric",el("div","label",label),el("div","number",value),el("div","description",desc));}
  function listRow(name,desc,label,labelType) {return box("list-row",box("name-wrap",el("strong",null,name),el("div","small",desc)),label?pill(label,labelType):null);}
  // Only reserved 202-555-01xx test numbers are eligible for simulations.
  function isFictional(c) {
    const digits=String(c.phone||"").replace(/\D/g,"");
    return /^1?20255501\d{2}$/.test(digits);
  }
  function activeContacts() {return state.contacts.filter(c=>isFictional(c)&&c.consent&&c.verified&&!c.suppressed);}

  function dashboard() {
    const demo=button("Create campaign","primary",()=>go("campaign"));
    const hero=box("hero",el("h1",null,state.settings.businessName||"Your mobile wash"),el("p",null,"Manage local campaigns and bookings entirely on your Android device."),demo);
    const metrics=box("metric-grid",
      metric("Subscribers",activeContacts().length,"Verified, opted in"),
      metric("Messages",count(state.messages),"Simulated only"),
      metric("Bookings",count(state.bookings),"Demo and owner-recorded"),
      metric("Local records",state.contacts.length,"Stored on device")
    );
    const tiers=box("tier-grid");
    for(const [t,label] of [[1,"Booked"],[2,"Engaged"],[3,"Delivered"]]) {
      tiers.append(box("tier",el("strong",null,activeContacts().filter(c=>W.tier(state,c.id)===t).length),el("span",null,label)));
    }
    const population=card("Customer tiers",tiers,el("p","hint","Unranked subscribers and opted-out contacts are not shown in these three engagement tiers."));
    const attempts=state.messages.slice(-4).reverse();
    const activity=card("Recent simulated messages",attempts.length?box("list",attempts.map(m=>listRow(contactName(m.contactId),"Simulated message",m.status||"Simulated",m.status==="delivered"?"good":""))):empty("No messages yet","Add sample data and create a campaign."));
    const setup=card("Get started",el("p","small","Import contacts into your local directory, or add fictional US test contacts to try campaigns. Simulation never contacts anyone. For one real customer, use the manual WhatsApp preview on Send."),box("actions",button("Load sample contacts","secondary",()=>{
      perform(()=>W.sample(state),"Fictional demo contacts loaded.");
      const c=activeContacts()[0];
      if(c) campaign={state:c.state,city:c.city};
    }),button("Add demo contact","secondary",()=>go("customers"))));
    root.append(hero,metrics,box("split",population,activity),setup);
  }

  function campaignPage() {
    root.append(heading("Create campaign","Run an automatic simulation, or prepare one real WhatsApp conversation manually."));
    if(!activeContacts().length) root.append(callout("No verified demo subscribers are available. Add or load sample contacts first.",true));
    const first=activeContacts()[0];
    const defaultName=state.settings.businessName||"Mobile Car Wash";
    const st=field("State",campaign.state||first?.state||"DC",{options:stateOptions,required:true});
    const city=field("City",campaign.city??first?.city??"",{placeholder:"e.g. Washington",maxLength:80});
    const msg=field("Message",campaign.message??defaultName+": We're in your area today! Message us for wash prices and booking availability. Reply STOP to unsubscribe.",{multiline:true,rows:5,required:true,maxLength:1000,wide:true});
    const confirmBox=el("div");
    const form=el("form"); form.id="campaign-form";
    const inputs=[st,city,msg];
    function readCampaign() {
      return {state:st.input.value,city:city.input.value.trim(),message:msg.input.value};
    }
    function clearPreview() {confirmBox.replaceChildren(); campaign=readCampaign();}
    inputs.forEach(x=>x.input.addEventListener("input",clearPreview));
    st.input.addEventListener("change",()=>{
      city.input.value="";
      clearPreview();
    });
    form.addEventListener("submit",e=>{
      e.preventDefault();
      campaign=readCampaign();
      confirmBox.replaceChildren();
      try {
        const p=W.preview(state,campaign);
        const n=count(p.eligible), excluded=Array.isArray(p.excluded)?p.excluded:[];
        const previewCard=card("Campaign preview",
          box("preview-box",el("div",null,campaign.message)),
          detail("Eligible recipients",n),
          detail("Excluded contacts",excluded.length),
          detail("Channel","WhatsApp simulation"),
          callout("Only fictional recipients are included. No WhatsApp messages will be sent.",true)
        );
        const eligibility=el("details"); eligibility.append(el("summary",null,"View recipients and exclusions"));
        eligibility.append(el("h3",null,"Eligible"));
        eligibility.append(p.eligible.length?box("list",p.eligible.map(c=>listRow(c.name,c.phone,"Eligible","good"))):empty("None eligible","Choose a different state or city, or add eligible sample contacts."));
        eligibility.append(el("h3",null,"Excluded"));
        eligibility.append(excluded.length?box("list",excluded.map(x=>listRow(x.contact.name,x.reason,"Skipped","warn"))):el("p","small","No excluded contacts."));
        previewCard.append(eligibility);
        const confirm=checkbox("I approve this preview and understand that this is a fictional campaign.");
        previewCard.append(confirm.node);
        const send=button("Confirm simulated campaign","primary full",()=>{
          if(!confirm.input.checked) {notify("Confirm the simulated campaign before continuing.",true);return;}
          perform(()=>W.send(state,campaign),r=>"Simulation completed: "+count(r.sent)+" messages, "+count(r.skipped)+" skipped. No real WhatsApp messages sent.");
        });
        send.disabled=true;
        confirm.input.addEventListener("change",()=>{send.disabled=!(confirm.input.checked&&n>0);});
        previewCard.append(box("actions",send));
        confirmBox.append(previewCard);
        confirmBox.scrollIntoView({block:"nearest",behavior:"instant"});
      } catch(err){notify(err.message||"Could not preview campaign.",true);}
    });
    form.append(box("form-grid two",inputs.map(x=>x.node)),box("actions",submitButton("Preview campaign")));
    root.append(card("Automatic simulation",form),confirmBox,manualChatCard());
    const history=state.campaigns.slice(-10).reverse();
    root.append(card("Campaign history",history.length?box("list",history.map(c=>listRow([c.city,c.state].filter(Boolean).join(", ")||"Simulated campaign",c.recipientCount==null?"Simulated campaign":c.recipientCount+" simulated recipient(s)",c.status||"Simulated",""))):empty("Nothing sent yet","Approved simulations will appear here.")));
  }

  function manualChatCard() {
    const pane=card("Prepare one WhatsApp chat",
      callout("Only an explicitly opted-in customer may be contacted. This opens regular WhatsApp; you must press Send yourself. Check replies and mark STOP in People before preparing another chat.",true));
    const real=state.contacts.filter(c=>!isFictional(c)&&c.verified&&c.consent&&c.whatsappConsent&&!c.suppressed&&!state.suppression.includes(c.phone));
    if(!real.length){pane.append(empty("No eligible WhatsApp contacts","Import your verified contacts with documented WhatsApp marketing consent, including city and state."));return pane;}
    const region=field("State",real[0].state,{options:stateOptions,required:true});
    const city=field("City",real[0].city,{placeholder:"City",required:true});
    const who=field("Customer","",{options:[["","Select a customer"]]});
    const msg=field("Message",(state.settings.businessName||"Mobile Car Wash")+": Hi {name}, we're in your area today! Reply for prices or to book. Reply STOP to unsubscribe.",{multiline:true,rows:5,maxLength:1000,required:true,help:"Use {name} to personalize the message."});
    const result=el("div");
    function populate(){
      who.input.replaceChildren();
      const placeholder=el("option",null,"Select a customer");placeholder.value="";who.input.append(placeholder);
      for(const c of real.filter(c=>c.state===region.input.value&&c.city.toLowerCase()===city.input.value.trim().toLowerCase())){
        const opt=el("option",null,c.name+" · "+c.phone);opt.value=c.id;who.input.append(opt);
      }
      result.replaceChildren();
    }
    region.input.addEventListener("change",populate);city.input.addEventListener("input",populate);
    who.input.addEventListener("change",()=>result.replaceChildren());msg.input.addEventListener("input",()=>result.replaceChildren());
    populate();
    const draft=()=>({state:region.input.value,city:city.input.value,message:msg.input.value});
    const makePreview=button("Preview this chat","secondary full",()=>{
      result.replaceChildren();
      try{
        const cid=who.input.value;
        const p=W.manualPreview(W.load(),cid,draft());
        const confirm=checkbox("I checked recent WhatsApp replies and this customer has not opted out.");
        const link=el("a","primary full","Open WhatsApp — send manually");
        link.href=p.url;link.setAttribute("aria-disabled","true");link.hidden=true;
        confirm.input.addEventListener("change",()=>{link.hidden=!confirm.input.checked;link.setAttribute("aria-disabled",String(!confirm.input.checked));});
        link.addEventListener("click",e=>{
          try {
            if(!confirm.input.checked)throw Error("Confirm consent check first.");
            const current=W.manualPreview(W.load(),cid,draft());
            if(current.url!==p.url)throw Error("The preview changed. Preview again.");
          }catch(err){e.preventDefault();result.replaceChildren();notify(err.message,true);}
        });
        result.append(box("preview-box",el("strong",null,"Message to "+real.find(c=>c.id===cid).name),el("p",null,p.body)),confirm.node,link,el("p","hint","Opening this chat does not mark it as sent, delivered or replied."));
      }catch(err){notify(err.message,true);}
    });
    pane.append(box("form-grid two",region.node,city.node,who.node,msg.node),box("actions",makePreview),result);
    return pane;
  }

  function spreadsheetImport() {
    const container=el("div");
    const picker=el("input","input");
    picker.type="file";
    picker.accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv";
    picker.id="import-file-"+(++seq);
    const pickerLabel=el("label",null,"Choose spreadsheet (.xlsx or .csv)");
    pickerLabel.htmlFor=picker.id;
    const fileStatus=el("p","hint","Older .xls files must be converted to .xlsx or CSV first.");
    fileStatus.setAttribute("role","status");
    const workbookView=el("div","import-workbook");
    const verified=checkbox("I confirm this list contains phone numbers whose ownership was previously verified. This does not grant marketing consent.");
    const waConsent=checkbox("I confirm that the rows marked opted in explicitly agreed to receive WhatsApp promotional messages from my business. The exact wording must mention WhatsApp.");
    const fields=[
      ["phone","Phone number",["phone","phonenumber","mobile","mobilenumber","cell","cellphone","cellnumber","telephone","contactnumber","contactphone","number","smsnumber"]],
      ["name","Full name",["name","fullname","contactname","customername","customer","clientname","recipientname"]],
      ["state","State",["state","statecode","region","usstate"]],
      ["city","City",["city","town","municipality"]],
      ["verified","Phone verified flag (optional)",["verified","phoneverified","phoneverification","verification","isverified"]],
      ["consent","Marketing consent flag (optional)",["consent","marketingconsent","optin","optedin","smsconsent","marketingoptin"]],
      ["consentSource","Consent source (optional)",["consentsource","optinsource","source"]],
      ["consentWording","Exact consent wording (optional)",["consentwording","consenttext","consentlanguage","optinwording","consentstatement"]]
    ];
    const keyNormalize=value=>String(value||"").trim().toLowerCase().replace(/[^a-z0-9]/g,"");
    let readToken=0;
    function defaultMapping(header) {
      const normalized=header.map(keyNormalize);
      return Object.fromEntries(fields.map(([key,,aliases])=>[key,normalized.findIndex(h=>aliases.includes(h))]));
    }
    function sheetView(sheet) {
      const selected=Array.isArray(sheet.rows)?sheet.rows:[];
      const mapPane=el("div","import-mapping");
      if(selected.length<2) {
        mapPane.append(empty("No data rows","Select a sheet with a header and at least one row."));
        return mapPane;
      }
      const headers=selected[0].map((h,i)=>String(h||"").trim()||"Unnamed column "+(i+1));
      const defaults=defaultMapping(headers);
      const options=[["-1","Not mapped"],...headers.map((h,i)=>[String(i),(i+1)+". "+h])];
      const controls=fields.map(([key,label])=>({key,label,...field(label,String(defaults[key]),{options,required:key==="phone"})}));
      const mapping=()=>Object.fromEntries(controls.map(({key,input})=>[key,Number(input.value)]));
      const preview=el("div");
      const report=el("p","hint");
      report.setAttribute("role","status");
      function paintPreview() {
        preview.replaceChildren();
        const map=mapping();
        const columns=fields.filter(([key])=>map[key]>=0);
        const count=selected.length-1;
        report.textContent=count+" data row"+(count===1?"":"s")+" · "+columns.length+" mapped column"+(columns.length===1?"":"s");
        if(!columns.length){preview.append(empty("No mapped fields","Map your spreadsheet columns to customer fields."));return;}
        const table=el("table","import-table");
        const head=el("thead"),tr=el("tr");
        for(const [,label] of columns) tr.append(el("th",null,label.replace(" (optional)","")));
        head.append(tr);table.append(head);
        const body=el("tbody");
        for(const row of selected.slice(1,6)) {
          const line=el("tr");
          for(const [key] of columns) line.append(el("td",null,String(row[map[key]]??"").trim()||"—"));
          body.append(line);
        }
        table.append(body);
        const wrap=box("table-scroll",table);
        wrap.tabIndex=0;
        wrap.setAttribute("aria-label","Preview up to five mapped spreadsheet rows");
        preview.append(el("h3",null,"Preview (first "+Math.min(5,count)+" rows)"),wrap);
      }
      controls.forEach(f=>f.input.addEventListener("change",paintPreview));
      paintPreview();
      const doImport=button("Import mapped contacts","primary full",()=>{
        const map=mapping();
        if(map.phone<0){notify("Map a phone number column first.",true);return;}
        perform(()=>W.importRows(state,selected,map,{verifiedList:verified.input.checked,whatsappConsent:waConsent.input.checked}),r=>{
          const errs=Array.isArray(r.errors)?r.errors.slice(0,3).join("; "):"";
          return "Imported "+count(r.imported)+"; skipped "+count(r.skipped)+". Real numbers never enter simulations."+(errs?" "+errs:"");
        });
      });
      mapPane.append(el("h3",null,"Map spreadsheet columns"),el("p","hint","Select the matching column for each contact field. The first row is used for column headers. Use two-letter US state codes and city names for geographical targeting."),box("form-grid two",controls.map(f=>f.node)),report,preview,callout("A verified-phone list is not an opted-in list. Importing marketing consent requires its own explicit YES/TRUE flag plus source and exact wording. The record is flagged, not independently verified.",true),verified.node,waConsent.node,box("actions",doImport));
      return mapPane;
    }
    picker.addEventListener("change",async()=>{
      const token=++readToken;
      workbookView.replaceChildren();
      verified.input.checked=false;waConsent.input.checked=false;
      const file=picker.files&&picker.files[0];
      if(!file){fileStatus.textContent="Choose a .xlsx or .csv file.";return;}
      if(/\.xls$/i.test(file.name)) {fileStatus.textContent="Older .xls files are not supported. Convert to .xlsx or CSV and choose again.";return;}
      fileStatus.textContent="Reading "+file.name+" locally…";
      try {
        if(!window.WashExcel||typeof window.WashExcel.read!=="function") throw Error("The local spreadsheet reader is unavailable. Reinstall the app files.");
        const workbook=await window.WashExcel.read(file);
        if(token!==readToken)return;
        if(!workbook||!Array.isArray(workbook.sheets)||!workbook.sheets.length) throw Error("No readable sheets were found.");
        const sheets=workbook.sheets;
        fileStatus.textContent=file.name+" · "+sheets.length+" sheet"+(sheets.length===1?"":"s")+" loaded locally";
        const choose=field("Workbook sheet","0",{options:sheets.map((sheet,i)=>[String(i),sheet.name||"Sheet "+(i+1)])});
        const content=el("div");
        function changeSheet(){verified.input.checked=false;waConsent.input.checked=false;content.replaceChildren(sheetView(sheets[Number(choose.input.value)]));}
        choose.input.addEventListener("change",changeSheet);
        workbookView.append(choose.node,content);
        changeSheet();
      } catch(err) {
        if(token!==readToken)return;
        workbookView.replaceChildren();
        fileStatus.textContent=err.message||"Could not read spreadsheet.";
        notify(fileStatus.textContent,true);
      }
    });
    container.append(box("field",pickerLabel,picker,fileStatus),callout("Files are read on this device. Real phone numbers can be stored as contact records but cannot participate in simulated WhatsApp campaigns. Imported consent flags need separate source and wording and are not independently verified."),workbookView);
    return container;
  }

  function customersPage() {
    root.append(heading("Customers","Manage offline contact records, consent and demo engagement."));
    const form=el("form");
    const name=field("Full name","",{required:true,maxLength:80,placeholder:"Alex Demo"});
    const phone=field("Fictional test phone","",{required:true,type:"tel",placeholder:"202-555-0100",help:"Only reserved 202-555-0100 through 202-555-0199 are accepted."});
    const st=field("State","DC",{options:stateOptions,required:true});
    const city=field("City","",{placeholder:"Washington",maxLength:80,required:true});
    const source=field("Opt-in source","form",{options:[["form","Local signup form"],["qr","QR registration (simulated)"],["whatsapp","WhatsApp link (simulated)"],["in-person","In person"]]});
    const consent=checkbox("I agree to receive promotional WhatsApp messages from "+(state.settings.businessName||"Mobile Car Wash")+" in this simulator only. No real messages are sent. Reply STOP to opt out. Consent is not required to purchase.");
    const verification=checkbox("Simulate verification of this fictional subscriber.");
    form.addEventListener("submit",e=>{
      e.preventDefault();
      if(!consent.input.checked||!verification.input.checked){
        notify("A new simulated subscriber requires explicit consent and verification.",true);return;
      }
      perform(()=>W.addContact(state,{name:name.input.value,phone:phone.input.value,state:st.input.value,city:city.input.value,source:source.input.value,consent:true,verified:true}),"Fictional subscriber added.");
    });
    form.append(box("form-grid two",name.node,phone.node,st.node,city.node,source.node,box("wide",consent.node),box("wide",verification.node)),box("actions",submitButton("Save demo subscriber")));
    const register=el("details");register.open=state.contacts.length===0;register.append(el("summary",null,"Add a simulated subscriber"),form,callout("This is a local form. A publicly hosted sign-up page or QR link will be added only after deployment is approved."));
    const imp=el("details");imp.append(el("summary",null,"Import Excel or CSV contacts"),spreadsheetImport());
    root.append(card("Registration",register,imp,box("actions",button("Load sample contacts","secondary",()=>perform(()=>W.sample(state),"Fictional demo contacts loaded.")))));
    const filter=field("Find a customer",search,{placeholder:"Search name, number, city or state"});
    const customerList=el("div");
    let showLimit=100;
    function filterList() {
      customerList.replaceChildren();
      const needle=search.trim().toLowerCase();
      const contacts=state.contacts.filter(c=>[c.name,c.phone,c.state,c.city].join(" ").toLowerCase().includes(needle));
      const rankings=new Map();
      for(const contact of contacts) rankings.set(contact.id,{tier:4,latest:0,frequency:0});
      for(const e of state.events) {
        if(e.type==="stop") continue;
        const rank=rankings.get(e.contactId);
        if(!rank)continue;
        rank.latest=Math.max(rank.latest,Date.parse(e.at)||0);
        rank.frequency++;
        const tier=e.type==="booked"?1:e.type==="click"||e.type==="reply"?2:e.type==="delivered"?3:4;
        rank.tier=Math.min(rank.tier,tier);
      }
      contacts.sort((a,b)=> {
        const ar=rankings.get(a.id),br=rankings.get(b.id);
        return Number(a.suppressed)-Number(b.suppressed)||ar.tier-br.tier||br.latest-ar.latest||br.frequency-ar.frequency||a.name.localeCompare(b.name);
      });
      if(!contacts.length) {customerList.append(empty("No matching customers","Add a demo subscriber or import a spreadsheet."));return;}
      for(const c of contacts.slice(0,showLimit)) {
        const [badge,color]=tierInfo(c);
        const title=box("card-title",box("name-wrap",el("strong",null,c.name),el("div","small",c.phone+" · "+[c.city,c.state].filter(Boolean).join(", "))),pill(badge,color));
        const recordText=c.imported
          ? (c.verified?"Phone verification recorded. ":"Phone verification not recorded. ")+(c.consent?"Marketing consent flagged with evidence; not independently verified. ":"Marketing consent not established. ")+(!isFictional(c)?"Real customer; excluded from simulations.":"Fictional simulation record.")
          : !isFictional(c)?"Real customer; excluded from simulations."
          : c.verified&&c.consent?"Consent and verification recorded (simulation).":"Unverified or consent not recorded.";
        const a=box("contact-card",title,el("p","small",recordText));
        if(c.consentSource||c.consentWording||c.verificationSource){
          const evidence=el("details");
          evidence.append(el("summary",null,"Consent and verification record"));
          if(c.verificationSource)evidence.append(detail("Verification source",c.verificationSource));
          if(c.consentSource)evidence.append(detail("Consent source",c.consentSource));
          if(c.consentWording)evidence.append(el("p","small",c.consentWording));
          a.append(evidence);
        }
        if(!c.suppressed) {
          const action=(label,type)=>button(label,"secondary",()=>perform(()=>W.event(state,c.id,type),"Simulated "+type+" event recorded."));
          const controls=box("actions");
          if(isFictional(c)&&c.verified&&c.consent) controls.append(action("Delivered","delivered"),action("Link click","click"),action("Reply","reply"),action("Book","booked"));
          if(!isFictional(c)) {
            for(const [label,type] of [["Record delivered","delivered"],["Record reply","reply"],["Record booking","booked"]]){
              controls.append(button(label,"secondary",()=>{
                if(window.confirm("Record "+type+" only if you have personally verified it?"))perform(()=>W.manualEvent(state,c.id,type),"Owner-recorded "+type+".");
              }));
            }
          }
          controls.append(button(isFictional(c)?"Simulate STOP":"Mark unsubscribed","danger",()=>perform(()=>W.suppress(state,c.id),"Number permanently suppressed.")));
          a.append(controls);
        }
        customerList.append(a);
      }
      if(contacts.length>showLimit){
        customerList.append(box("actions",button("Show more ("+showLimit+" of "+contacts.length+")","secondary full",()=>{showLimit+=100;filterList();})));
      }
    }
    filter.input.addEventListener("input",()=>{search=filter.input.value;showLimit=100;filterList();});
    filterList();
    root.append(card("Customer directory ("+state.contacts.length+")",filter.node,customerList));
  }

  function bookingsPage() {
    root.append(heading("Bookings","Local demo requests and manually recorded real bookings."));
    const b=state.bookings.slice().reverse();
    const rows=b.map(item=>listRow(contactName(item.contactId),item.status==="Owner-recorded booking"?"Real appointment":"Demo appointment",item.status||"Requested","good"));
    root.append(card("Requests",rows.length?box("list",rows):empty("No appointments yet","Simulate a booking from the customer directory.")));
    root.append(card("Record a demo booking",el("p","small","Select a verified fictional subscriber to record a booking event and move them to Tier 1.")));
    const active=activeContacts();
    if (active.length) {
      const sel=field("Customer",active[0].id,{options:active.map(c=>[c.id,c.name+" · "+c.phone])});
      root.lastChild.append(sel.node,box("actions",button("Record booking request","primary full",()=>perform(()=>W.event(state,sel.input.value,"booked"),"Demo booking recorded."))));
    } else {
      root.lastChild.append(box("actions",button("View customers","secondary full",()=>go("customers"))));
    }
  }

  function settingsPage() {
    root.append(heading("Settings","Configure your local app. No provider credentials are needed."));
    const form=el("form");
    const name=field("Business name",state.settings.businessName,{required:true,maxLength:80});
    
    form.addEventListener("submit",e=>{
      e.preventDefault();
      if(!name.input.value.trim()) {notify("Enter a business name.",true);return;}
      perform(()=>{
        state.settings.businessName=name.input.value.trim();
        state.settings.provider="whatsapp";
      },"Simulation settings saved.");
    });
    form.append(box("form-grid two",name.node),box("actions",submitButton("Save settings")));
    const safety=card("Safety controls",detail("Automatic sending","Fictional simulation only"),detail("Real WhatsApp chat","Manual send only"),detail("Daytime window","9 AM–6 PM, selected state"),detail("Suppression","Preserved on normal reset"),callout("Contact records are local, not app-encrypted. Check WhatsApp replies and record STOP manually. Clearing browser/app storage removes records, including suppression.",true));
    const wipe=checkbox("I understand this deletes contact and simulation records, but keeps the suppression list.");
    const del=button("Reset simulation data","danger full",()=>{
      if(!wipe.input.checked) {notify("Confirm the reset before continuing.",true);return;}
      try {
        W.reset(); state=W.load(); campaign={}; search="";
        render(); notify("Local records cleared; suppression list retained.");
      } catch(err){notify(err.message||"Reset failed.",true);}
    });
    del.disabled=true;wipe.input.addEventListener("change",()=>del.disabled=!wipe.input.checked);
    root.append(card("Business preferences",form),safety,card("Reset local demo",wipe.node,box("actions",del)));
  }

  function render() {
    root.replaceChildren();
    document.getElementById("business-name").textContent=state.settings.businessName||"Your mobile wash";
    document.querySelectorAll("[data-page]").forEach(b=>{
      const active=b.dataset.page===currentPage;
      b.classList.toggle("active",active);
      if(active) b.setAttribute("aria-current","page");
      else b.removeAttribute("aria-current");
    });
    try {
      ({dashboard,campaign: campaignPage,customers:customersPage,bookings:bookingsPage,settings:settingsPage}[currentPage])();
    } catch(err) {
      root.append(empty("Unable to load this view",err.message||"Open the dashboard and try again."));
      notify(err.message||"Could not load this page.",true);
    }
  }
  document.getElementById("navigation").addEventListener("click",e=>{
    const b=e.target.closest("[data-page]");
    if(b) go(b.dataset.page);
  });
  render();
})();
