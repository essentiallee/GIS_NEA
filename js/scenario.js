// Chapters 6–8 display calculations prepared by Python and DuckDB.
// No allocations, savings decisions, or geographic joins happen in the browser.
export function createScenario(map, maplibregl, data) {
  const floor = data.settings.floor_usd * 100;
  const byId = new Map(data.recipients.map(row => [row.id, row]));
  const visibleCases = data.cases.filter(row=>row.recipient_ids.length>0);
  const cases = new Map(visibleCases.map(row => [row.id, row]));
  const tabs = data.settings.case_ntas;
  const empty = {type:'FeatureCollection',features:[]};
  const cents = value => new Intl.NumberFormat('en-US', {
    style:'currency', currency:'USD', maximumFractionDigits:value % 100 ? 2 : 0
  }).format(value / 100);
  const green = '#73987b';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let current = cases.get(data.settings.default_nta);
  let active = -1, installed = false, raf = 0, popup;
  let selected = null;
  let poolMarker, labels = [];
  let progress = 1;
  let floorNta=null;
  let exploring=false, focusingCase=false;
  const cohortClusters=[];
  const cohortGroups=new Map(data.cohort_groups.map(group=>[group.id,group]));

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function panel(chapter, title) {
    const node = element('section', 'scenario-panel');
    node.setAttribute('aria-label',title);
    node.append(element('h3','scenario-heading',title));
    document.querySelector('#chapter-'+chapter).append(node);
    return node;
  }
  function detail(node, row, includeTransfer=false) {
    node.replaceChildren(element('strong','',row.name));
    for (const [label,value,kind] of [
      ['FY2024 net',row.cents2024,''],
      ['FY2025 net',row.cents2025,''],
      ['Change',row.change_cents,row.change_cents<0?'change-negative':row.change_cents>0?'change-positive':''],
      ['Modeled FY2025 support',row.modeled_support_cents,''],
      ['Assumed-floor shortfall',row.shortfall_cents,row.shortfall_cents?'change-negative':''],
      ...(includeTransfer ? [
        ['Simulated transfer',row.transfer_cents,'change-positive'],
        ['Modeled support after transfer',row.after_cents,'']
      ] : [])
    ]) node.append(element('p',kind,label+': '+cents(value)));
    node.append(element('p','',row.nta_name+' · '+row.nta));
    if(!row.coordinates)node.append(element('p','scenario-note','Location unavailable: this record stays listed but cannot be placed or zoomed to on the map.'));
    node.append(element('p','scenario-note','Grant obligations are not operating budgets or proof of survival.'));
  }

  function contributionDetail(node,row,redistribution=false){
    node.replaceChildren(element('strong','',row.name));
    const index=(redistribution?current.examples:current.donors).indexOf(row.id);
    node.append(element('p','scenario-note',(index>=0?(redistribution?'Recipient ':'Contributor ')+(index+1)+' · ':'')+(redistribution?'FY2025 redistribution scenario':'Simulated '+data.settings.savings_percent+'% set-aside')));
    const table=element('table','contribution-detail-table');
    const head=element('thead'),header=element('tr');
    for(const label of ['Fiscal year','Net NEA obligations','Set aside'])header.append(element('th','',label));
    head.append(header);const body=element('tbody');
    for(const year of data.settings.contribution_years){
      const tr=element('tr');
      tr.append(element('th','','FY'+year),element('td','',cents(row.annual[String(year)])),element('td','',cents(row.contributions[String(year)])));
      body.append(tr);
    }
    table.append(head,body);node.append(table);
    node.append(element('p','contribution-total','FY2022–24 total contributed: '+cents(row.contribution_total_cents)));
    if(redistribution){
      const result=element('table','contribution-detail-table');
      const body=element('tbody');
      for(const [label,value,kind] of [
        ['FY2025 net NEA obligations',row.cents2025,row.cents2025<0?'change-negative':''],
        ['Modeled FY2025 support',row.modeled_support_cents,''],
        ['Assumed support floor',floor,''],
        ['Shortfall before transfer',row.shortfall_cents,''],
        ['Simulated transfer received',row.transfer_cents,'change-positive'],
        ['Support after transfer',row.after_cents,''],
        ['Shortfall remaining',row.remaining_shortfall_cents,row.remaining_shortfall_cents?'change-negative':'']
      ]){
        const tr=element('tr');tr.append(element('th','',label),element('td',kind,cents(value)));body.append(tr);
      }
      result.append(body);node.append(element('p','contribution-total','FY2025 / before and after redistribution'),result);
      node.append(element('p','scenario-note','Transfers come from the shared NTA pool; they are not a refund of this institution’s contributions. Transfers follow the same proportional-shortfall rule. Reaching the assumed floor does not establish survival.'));
    }
    node.append(element('p','',row.nta_name+' · '+row.nta));
    node.append(element('p','scenario-note','Hypothetical contributions to this NTA pool, calculated from positive annual net obligations. These are not verified savings or cash transfers. Negative net amounts contribute $0.'));
  }

  // Chapter 6 includes the complete cohort, grouped in Python/DuckDB.
  const six = panel(6,'FY2024 support / assumed floor / by NTA');
  six.append(element('p','scenario-note',
    'All '+data.stats.eligible+' FY2024-positive records. Select an NTA count on the map or an NTA heading below to zoom to the neighborhood and open its institutions.'));
  six.append(element('p','scenario-note',
    'Chart: NTA color = FY2024 positive net support; gray = amount needed to reach the assumed '+cents(floor)+' floor. Labels show FY2024 support / floor. Map point shades and group counts still describe FY2025 shortfalls.'));
  const floorAxis=element('div','floor-axis');
  floorAxis.append(element('span','','Recipient'),element('span','','$0 → '+cents(floor)+' assumed floor'),element('span','','FY2024 / floor'));
  const list = element('div','floor-rows');
  list.tabIndex=0;list.setAttribute('aria-label','All cohort records, grouped by NTA');
  const detail6=element('div','scenario-detail');
  detail6.setAttribute('role','status');
  detail6.textContent='Select an institution to inspect its recorded funding. Eight unlocated records remain listed; they cannot be zoomed to.';
  six.append(floorAxis,list,detail6);
  six.append(element('p','scenario-note',
    'Bars show the FY2024 baseline, capped visually at the assumed floor. Labels retain full FY2024 support. Open a detail to compare FY2025 support and shortfall. Grant support is not an operating budget or proof of survival.'));
  for (const [index,group] of data.cohort_groups.entries()) {
    const section=element('details','nta-cohort-group');
    section.dataset.nta=group.id;section.open=index===0;
    const heading=element('summary','nta-cohort-heading');
    const swatch=element('span','nta-cohort-swatch');swatch.style.background=group.color;
    swatch.setAttribute('aria-hidden','true');
    const title=element('span','nta-cohort-title',group.name+(group.id==='UNMAPPED'?'':' · '+group.id));
    title.append(element('small','',group.eligible_count+' records · '+group.below_count+' below in FY2025 · '+group.sufficient_count+' at / above in FY2025'));
    heading.append(swatch,title);section.append(heading);
    if(group.coordinates)heading.addEventListener('click',event=>{
      event.preventDefault();
      const wasOpen=section.open;
      focusCohortNta(group.id,false);
      section.open=!wasOpen;
    });
    const rows=element('div','nta-cohort-members');
    for (const id of group.recipient_ids) {
      const row=byId.get(id),button=element('button','floor-row');
      button.type='button';button.dataset.recipient=row.id;
      const label=element('span','floor-name',row.name);
      label.append(element('small','',row.coordinates?'Select to zoom to location':'Location unavailable · detail only'));
      const plot=element('span','floor-plot');
      const support=element('span','floor-support');
      support.style.width=row.baseline_support_fraction*100+'%';support.style.background=row.nta_color;
      const gap=element('span','floor-gap');
      gap.style.left=row.baseline_support_fraction*100+'%';gap.style.width=row.baseline_gap_fraction*100+'%';gap.style.background='#e4e5e0';
      plot.append(support,gap);
      button.append(label,plot,element('span','floor-amount',cents(row.baseline_support_cents)+' / '+cents(floor)));
      button.setAttribute('aria-pressed','false');
      button.setAttribute('aria-label',row.name+': FY2024 support '+cents(row.baseline_support_cents)+', assumed floor '+cents(floor)+', FY2024 gap to floor '+cents(row.baseline_gap_cents)+(row.coordinates?', zoom to location':', location unavailable'));
      button.addEventListener('click',()=>selectRecipient(row,true));
      rows.append(button);
    }
    section.append(rows);list.append(section);
  }

  // Fixed neighborhood groups retain their identity at every zoom level.
  // Counts include this cohort only, not all cultural venues in the NTA.
  function focusCohortNta(id,scrollChart=true) {
    const group=cohortGroups.get(id);
    if(!group?.coordinates)return;
    floorNta=id;selected=null;popup?.remove();
    list.querySelectorAll('button').forEach(button=>button.setAttribute('aria-pressed','false'));
    detail6.textContent=group.name+' · '+group.eligible_count+' cohort records. Select an institution to inspect its support and shortfall.';
    if(installed)map.getSource('scenario-selected').setData(empty);
    const section=Array.from(list.children).find(node=>node.dataset.nta===id);
    if(section){
      section.open=true;
      if(scrollChart)list.scrollTo({top:list.scrollTop+section.getBoundingClientRect().top-list.getBoundingClientRect().top,behavior:reduced?'instant':'smooth'});
    }
    for(const node of list.children)node.dataset.selected=String(node.dataset.nta===id);
    if(!installed)return;
    for(const layer of ['scenario-neighborhood-fill','scenario-neighborhood-line']){
      map.setFilter(layer,['==',['get','nta2020'],id]);setVisible(layer,true);
    }
    map.setPaintProperty('scenario-neighborhood-fill','fill-color',group.color);
    map.setPaintProperty('scenario-neighborhood-line','line-color',group.color);
    updateCohortView();
    const b=group.bounds;
    if(b)map.fitBounds([[b[0],b[1]],[b[2],b[3]]],{padding:55,maxZoom:14,pitch:0,bearing:0,duration:reduced?0:700});
    else map.easeTo({center:group.coordinates,zoom:12,pitch:0,bearing:0,duration:reduced?0:700});
  }
  // Move crowded count labels apart in screen space. Fine links retain the
  // true NTA anchor; no recipient coordinates or neighborhood assignments move.
  function layoutCohortClusters() {
    if(!installed||active!==5||map.getZoom()>=12)return;
    const placed=[],lines=[];
    const items=[...cohortClusters].sort((a,b)=>b.radius-a.radius||a.id.localeCompare(b.id));
    for(const item of items){
      if(item.id===floorNta)continue;
      const anchor=map.project(item.coordinates);
      let x=anchor.x,y=anchor.y,found=false;
      for(let radius=0;radius<=220&&!found;radius+=8){
        const steps=radius?Math.ceil(2*Math.PI*radius/12):1;
        for(let step=0;step<steps;step++){
          const angle=step/steps*2*Math.PI;
          const cx=anchor.x+Math.cos(angle)*radius,cy=anchor.y+Math.sin(angle)*radius;
          if(placed.every(p=>Math.hypot(cx-p.x,cy-p.y)>item.radius+p.radius+3)){
            x=cx;y=cy;found=true;break;
          }
        }
      }
      item.marker.setOffset([x-anchor.x,y-anchor.y]);
      placed.push({x,y,radius:item.radius});
      if(Math.hypot(x-anchor.x,y-anchor.y)>2)lines.push({type:'Feature',geometry:{type:'LineString',coordinates:[item.coordinates,map.unproject([x,y]).toArray()]},properties:{color:item.color}});
    }
    map.getSource('scenario-cluster-links').setData({type:'FeatureCollection',features:lines});
  }
  function updateCohortView() {
    if(!installed)return;
    const close=map.getZoom()>=12;
    setVisible('scenario-cluster-links',active===5&&!close);
    // Selected NTA reveals its recipients even when its full bounds need a
    // wider view. Zooming farther in reveals all nearby recipient locations.
    map.setFilter('scenario-cohort-points',close?null:['==',['get','nta'],floorNta||'']);
    for(const item of cohortClusters){
      const show=active===5&&!close&&item.id!==floorNta;
      item.button.hidden=!show;
      item.button.tabIndex=show?0:-1;
    }
  }

  const seven=panel(7,'Contribution ledger / selected NTA');
  seven.append(element('p','scenario-note','Gray = '+(100-data.settings.savings_percent)+'% retained that year · NTA color = '+data.settings.savings_percent+'% contributed. The reserve is not additional funding.'));
  const ledger=element('div','reserve-ledger');
  const reserveState=element('p','scenario-state');
  const cost=element('p','scenario-note');
  const detail7=element('div','scenario-detail');detail7.setAttribute('role','status');
  detail7.textContent='Select a numbered contributor point on the map to inspect its FY2022–24 set-asides. Every contributor is included; shared addresses have grouped numbers.';
  seven.append(reserveState,ledger,cost,detail7);
  const eight=panel(8,'Same rule / different neighborhoods');
  const tablist=element('div','case-tabs');tablist.setAttribute('role','group');tablist.setAttribute('aria-label','Compare neighborhood cases');
  const shortNames={'BK0203':'Fort Greene','BK0601':'Red Hook-area NTA','MN0502':'Midtown / largest drop','BK1401':'Flatbush / shortfall'};
  for (const id of tabs) {
    const button=element('button','case-tab',shortNames[id]||cases.get(id).name);button.type='button';button.dataset.nta=id;
    button.addEventListener('click',()=>chooseCase(id));tablist.append(button);
  }
  // Citywide exploration is available in both chapters; the three tabs are
  // starting examples, not a restriction on which NTA can be modeled.
  const exploreControls=[];
  function addExplorer(node){
    const controls=element('div','case-tabs');
    const overview=element('button','case-tab','NTAs with data');overview.type='button';
    overview.addEventListener('click',showNtaOverview);
    const label=element('label','scenario-note','Select NTA '),select=element('select','scenario-nta-select');
    select.setAttribute('aria-label','Visualize any NYC NTA');
    for(const c of [...visibleCases].sort((a,b)=>a.name.localeCompare(b.name))){
      const option=element('option','',c.name+' · '+c.id+(c.recipient_ids.length?'':' · no NEA records'));
      option.value=c.id;select.append(option);
    }
    select.value=current.id;select.addEventListener('change',()=>chooseCase(select.value));
    label.append(select);controls.append(overview,label);
    node.insertBefore(controls,node.children[1]);exploreControls.push({select,overview});
  }
  // Both chapters share one selected NTA, so accumulation and redistribution
  // stay consistent when the reader advances or goes back.
  const sevenTabs=tablist.cloneNode(true);
  sevenTabs.setAttribute('aria-label','Compare neighborhood reserve accumulation');
  sevenTabs.querySelectorAll('button').forEach(button=>{
    button.addEventListener('click',()=>chooseCase(button.dataset.nta));
  });
  seven.insertBefore(sevenTabs,seven.children[1]);
  addExplorer(seven);
  const summary=element('p','scenario-state');
  eight.append(tablist,summary,
    element('p','scenario-note','Gray = positive FY2025 net support · green = simulated transfer · reference = assumed '+cents(floor)+' floor. All cases share one dollar scale.'));
  const compare=element('div','transfer-rows');
  const detail8=element('div','scenario-detail');detail8.setAttribute('role','status');
  detail8.textContent='Select a recipient bar to inspect its observed support and simulated transfer.';
  eight.append(compare,detail8);
  const context=element('p','scenario-note');eight.append(context);
  const ntaComparison=element('section','nta-comparison');
  ntaComparison.setAttribute('aria-label','All NTA support before and after Alliance Protocol redistribution');
  ntaComparison.append(element('h3','scenario-heading','NTAs with NEA records / FY2025 before and after'),
    element('p','scenario-note','Lighter NTA color = FY2025 positive net support. Darker NTA color = support after the speculative Alliance Protocol redistribution. Each pair totals all recorded recipients in the NTA; only eligible FY2024 recipients receive top-ups. All bars share one linear dollar scale.'));
  const ntaRows=element('div','nta-comparison-rows');ntaRows.tabIndex=0;
  ntaRows.setAttribute('aria-label',visibleCases.length+' NTA comparisons; select a row to visualize that neighborhood');
  for(const c of [...visibleCases].sort((a,b)=>b.after_support_cents-a.after_support_cents||a.name.localeCompare(b.name))){
    const button=element('button','nta-comparison-row');button.type='button';button.dataset.nta=c.id;
    const title=element('span','nta-comparison-title',c.name+' · '+c.id);
    title.append(element('small','',c.recipient_count+' recorded recipients · simulated addition '+cents(c.transferred_cents)));
    button.append(title);
    for(const [label,value,fraction,kind] of [
      ['FY2025',c.before_support_cents,c.before_support_fraction,'before'],
      ['After protocol',c.after_support_cents,c.after_support_fraction,'after']
    ]){
      const line=element('span','nta-comparison-pair');
      const track=element('span','nta-comparison-track'),bar=element('span','nta-comparison-bar '+kind);
      bar.style.width=fraction*100+'%';bar.style.background=c.color;bar.style.opacity=kind==='before'?'0.4':'1';track.append(bar);
      line.append(element('span','',label),track,element('span','nta-comparison-value',cents(value)));
      button.append(line);
    }
    button.setAttribute('aria-label',c.name+': FY2025 support '+cents(c.before_support_cents)+', after Alliance Protocol '+cents(c.after_support_cents)+', simulated addition '+cents(c.transferred_cents));
    button.addEventListener('click',()=>chooseCase(c.id));ntaRows.append(button);
  }
  ntaComparison.append(ntaRows,element('p','scenario-note',
    visibleCases.length+' NTAs with assigned NEA records. Areas without records are omitted. Unassigned recipients remain outside NTA pooling. Negative annual net adjustments remain in the source ledger; this comparison uses the scenario’s nonnegative support measure. Select an NTA row to update the map and recipient details.'));
  eight.append(ntaComparison);
  addExplorer(eight);
  // The five-second sequence starts automatically when its chapter becomes active.

  function showPopup(row) {
    if(!row.coordinates)return;
    popup?.remove();
    const card=element('div');
    if(active===6||active===7){
      const redistribution=active===7;
      contributionDetail(card,row,redistribution);
      contributionDetail(redistribution?detail8:detail7,row,redistribution);
      // Shared addresses retain separate recipient records in both chapters.
      const ids=redistribution?current.examples:current.donors;
      const colocated=ids.map(id=>byId.get(id)).filter(r=>r.coordinates&&r.coordinates[0]===row.coordinates[0]&&r.coordinates[1]===row.coordinates[1]);
      if(colocated.length>1){
        const label=element('label','scenario-note',(redistribution?'Recipients':'Contributors')+' at this address '),select=element('select','scenario-nta-select');
        for(const r of colocated){const option=element('option','',(ids.indexOf(r.id)+1)+'. '+r.name);option.value=r.id;select.append(option);}
        select.value=row.id;select.addEventListener('change',()=>showPopup(byId.get(select.value)));
        label.append(select);card.append(label);
      }
    }else detail(card,row);
    popup=new maplibregl.Popup({maxWidth:'360px',focusAfterOpen:active<6,className:active>=6?'contributor-popup':''}).setLngLat(row.coordinates).setDOMContent(card).addTo(map);
  }
  function selectRecipient(row, focus=false) {
    if(!row)return;
    selected=row.id;
    if(active===5){
      floorNta=row.nta;updateCohortView();
      const group=cohortGroups.get(row.nta);
      if(installed&&group?.coordinates){
        for(const id of ['scenario-neighborhood-fill','scenario-neighborhood-line']){
          map.setFilter(id,['==',['get','nta2020'],row.nta]);setVisible(id,true);
        }
        map.setPaintProperty('scenario-neighborhood-fill','fill-color',group.color);
        map.setPaintProperty('scenario-neighborhood-line','line-color',group.color);
      }
    }
    if(focus&&!row.coordinates)popup?.remove();
    const group=Array.from(list.children).find(node=>node.dataset.nta===row.nta);
    if(group)group.open=true;
    detail(detail6,row); if(active===7) contributionDetail(detail8,row,true);
    list.querySelectorAll('button').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.recipient===row.id)));
    if(installed){
      const feature=data.cohort_points.features.find(f=>f.properties.id===row.id);
      map.getSource('scenario-selected').setData(feature?{type:'FeatureCollection',features:[feature]}:empty);
      if(focus&&row.coordinates){map.easeTo({center:row.coordinates,zoom:Math.max(map.getZoom(),13.5),duration:reduced?0:650});showPopup(row);}
    }
  }
  function drawLedger() {
    ledger.replaceChildren();
    for (const h of current.history) {
      const row=element('div','ledger-row');
      const bar=element('span','ledger-bar');
      const retained=element('span','ledger-retained');retained.style.width=h.retained_fraction*100+'%';
      const saved=element('span','ledger-saved');saved.style.width=h.saved_fraction*100+'%';saved.style.background=current.color;
      bar.append(retained,saved);
      row.append(element('span','','FY'+h.fiscal_year),bar,element('span','',cents(h.contribution_cents)+' saved'),
        element('small','', 'Cumulative reserve: '+cents(h.cumulative_reserve_cents)+' · '+h.pushed_below_floor+' contributors pushed below the assumed floor by saving'));
      ledger.append(row);
    }
    seven.querySelector('h3').textContent='Contribution ledger / '+current.name;
    const contributors=current.contributors;
    cost.textContent=contributors+' contributing recipients across FY2022–24. All are represented; numbered map points identify mapped contributors ranked by total simulated contribution. Shared addresses have grouped numbers. Select a point for yearly amounts. Counts above compare support before and after the 30% set-aside; they are not closure estimates.';
  }
  function drawTransfers() {
    compare.replaceChildren();
    const axis=element('div','transfer-axis');axis.style.setProperty('--floor-position',data.floor_chart_fraction*100+'%');
    axis.append(element('span','','Recipient'),element('span','',cents(floor)+' assumed floor'),element('span','','After'));
    compare.append(axis);
    for (const id of current.examples) {
      const r=byId.get(id),button=element('button','transfer-row');button.type='button';button.dataset.recipient=id;
      const label=element('span','floor-name',(current.examples.indexOf(id)+1)+'. '+r.name);
      const plot=element('span','transfer-plot');plot.style.setProperty('--floor-position',data.floor_chart_fraction*100+'%');
      const observed=element('span','transfer-observed');observed.style.width=r.chart_support_fraction*100+'%';
      const topup=element('span','transfer-topup');topup.style.left=r.chart_support_fraction*100+'%';topup.dataset.target=r.chart_transfer_fraction;
      plot.append(observed,topup);
      button.append(label,plot,element('span','transfer-amount',cents(r.after_cents)));
      button.setAttribute('aria-label',r.name+': FY2025 modeled support '+cents(r.modeled_support_cents)+', simulated top-up '+cents(r.transfer_cents));
      button.addEventListener('click',()=>{contributionDetail(detail8,r,true);showPopup(r);});compare.append(button);
    }
    if(!current.examples.length)compare.append(element('p','scenario-note',
      'No FY2024-positive cohort recipients in this NTA; no recipient top-ups are modeled.'));
    context.textContent=(current.id==='BK0601'
      ? 'Full NTA: Carroll Gardens–Cobble Hill–Gowanus–Red Hook. These figures cannot be attributed to Red Hook alone. '
      : '')+
      'All FY2024-positive cohort recipients are listed and mapped where coordinates are available. Cohort: '+current.eligible_count+
      '; below floor: '+current.below_count+'. '+(current.unmet_cents
      ? cents(current.unmet_cents)+' remains uncovered. No cross-NTA funds can be used.'
      : cents(current.remaining_cents)+' stays in reserve.');
  }
  function narrative() {
    const set=(chapter,selector,value)=>document.querySelector('#chapter-'+chapter+' '+selector).textContent=value;
    set(6,'.chapter-caption','Assumed grant-support floor · '+data.stats.below+' of '+data.stats.eligible+' FY2024 recipients fall below it in FY2025');
    set(7,'.chapter-metric',data.settings.savings_percent+'% set aside');
    set(7,'.chapter-caption',current.name+' · '+cents(current.pool_cents)+' reserve by the end of FY2024');
    set(8,'h2',current.unmet_cents?'When the neighborhood pool is not enough':'Redistribute within the neighborhood');
    set(8,'.chapter-metric',cents(current.transferred_cents)+' redistributed');
    set(8,'.chapter-caption',current.name+' · '+(current.unmet_cents
      ? Math.round(current.coverage*100)+'% of the assumed-floor need covered; '+cents(current.unmet_cents)+' still missing'
      : current.reached_count+' recipients reach the assumed floor; '+cents(current.remaining_cents)+' remains'));
    summary.textContent='Pool '+cents(current.pool_cents)+' / needed to reach '+cents(floor)+': '+cents(current.need_cents)+' / '+Math.round(current.coverage*100)+'% covered.';
    if(!current.need_cents)summary.textContent='Pool '+cents(current.pool_cents)+' / no assumed-floor shortfall in this cohort. Coverage is not applicable.';
    if(!current.recipient_ids.length){
      set(7,'.chapter-caption',current.name+' · no assigned NEA recipient records in the FY2022–25 dataset');
      set(8,'h2','No cohort allocation to simulate');
      set(8,'.chapter-caption',current.name+' · no assigned NEA recipient records; this does not mean no cultural venues');
    }
    for(const control of exploreControls)control.select.value=current.id;
    ntaRows.querySelectorAll('button').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.nta===current.id)));
    for(const group of [sevenTabs,tablist]) group.querySelectorAll('button').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.nta===current.id)));
  }

  function addLayers() {
    function source(id,value){map.addSource(id,{type:'geojson',data:value});}
    function layer(id,type,sourceId,paint,extra={}){
      map.addLayer({id,type,source:sourceId,paint,layout:{visibility:'none'},...extra});
    }
    const colors=['match',['get','nta2020'],...visibleCases.flatMap(c=>[c.id,c.color]),'#b9bcb4'];
    const withRecords=['in',['get','nta2020'],['literal',visibleCases.map(c=>c.id)]];
    layer('scenario-explore-fill','fill','ntas',{'fill-color':colors,'fill-opacity':.32},{filter:withRecords});
    layer('scenario-explore-lines','line','ntas',{'line-color':'#a1a1a1','line-width':.6},{filter:withRecords});
    map.on('click','scenario-explore-fill',event=>{
      const id=event.features?.[0]?.properties.nta2020;
      if(active>=6&&exploring&&cases.has(id))chooseCase(id);
    });
    map.on('mouseenter','scenario-explore-fill',()=>map.getCanvas().style.cursor='pointer');
    map.on('mouseleave','scenario-explore-fill',()=>map.getCanvas().style.cursor='');
    layer('scenario-neighborhood-fill','fill','ntas',{
      'fill-color':current.color,'fill-opacity':.07
    },{filter:['==',['get','nta2020'],current.id]});
    layer('scenario-neighborhood-line','line','ntas',{
      'line-color':current.color,'line-width':1.1,'line-opacity':.8
    },{filter:['==',['get','nta2020'],current.id]});
    source('scenario-cluster-links',empty);
    layer('scenario-cluster-links','line','scenario-cluster-links',{'line-color':['get','color'],'line-width':.7,'line-opacity':.65});
    source('scenario-cohort',data.cohort_points);source('scenario-selected',empty);
    source('scenario-case',empty);source('scenario-paths',empty);source('scenario-pulses',empty);
    layer('scenario-cohort-points','circle','scenario-cohort',{
      'circle-radius':3.5,'circle-color':['get','cohort_color'],'circle-stroke-width':.4,
      'circle-stroke-color':['get','nta_color']
    });
    layer('scenario-selection','circle','scenario-selected',{
      'circle-radius':6,'circle-color':'#ffffff','circle-opacity':0,'circle-stroke-color':['get','cohort_color'],'circle-stroke-width':1.7
    });
    layer('scenario-case-points','circle','scenario-case',{
      'circle-radius':4,'circle-color':'#ffffff','circle-stroke-width':1.2,'circle-stroke-color':current.color
    });
    layer('scenario-allocation-paths','line','scenario-paths',{
      'line-color':current.color,'line-width':1,'line-opacity':.6,'line-dasharray':[3,4]
    });
    layer('scenario-moving-pulses','circle','scenario-pulses',{
      'circle-color':current.color,'circle-radius':3.5
    });
    for(const id of ['scenario-cohort-points','scenario-case-points']){
      map.on('click',id,event=>{const r=byId.get(event.features[0].properties.id);if(active===5)selectRecipient(r);showPopup(r);});
      map.on('mouseenter',id,()=>map.getCanvas().style.cursor='pointer');
      map.on('mouseleave',id,()=>map.getCanvas().style.cursor='');
    }
    installed=true;
    for(const group of data.cohort_groups){
      if(!group.coordinates)continue;
      const button=element('button','nta-map-cluster',String(group.eligible_count));
      button.type='button';button.dataset.nta=group.id;
      button.style.setProperty('--nta-color',group.color);
      button.style.setProperty('--cluster-size',group.cluster_radius*2+'px');
      button.title=group.name+' · '+group.eligible_count+' cohort institutions';
      button.setAttribute('aria-label',group.name+': '+group.eligible_count+' cohort institutions. Zoom to neighborhood and open chart group.');
      button.addEventListener('click',event=>{event.stopPropagation();focusCohortNta(group.id);});
      const marker=new maplibregl.Marker({element:button}).setLngLat(group.coordinates).addTo(map);
      cohortClusters.push({id:group.id,button,marker,coordinates:group.coordinates,radius:group.cluster_radius,color:group.color});
    }
    map.on('zoom',()=>{
      updateCohortView();
      if(active>=6&&map.getZoom()<11.5&&!exploring&&!focusingCase){
        exploring=true;cancelAnimationFrame(raf);update(1);showScenarioMode();
      }
    });
    map.on('moveend',layoutCohortClusters);
    updateCohortView();
    if(selected)selectRecipient(byId.get(selected));
  }
  function setVisible(id,show){map.setLayoutProperty(id,'visibility',show?'visible':'none');}
  function clearLabels(){labels.forEach(marker=>marker.remove());labels=[];}
  function drawLabels(fc) {
    clearLabels();
    for(const f of fc.features){
      const label=element('span','scenario-map-index',f.properties.label);
      labels.push(new maplibregl.Marker({element:label,offset:[12,-10]}).setLngLat(f.geometry.coordinates).addTo(map));
    }
  }
  const pool=element('div','scenario-pool');
  pool.append(element('strong','pool-neighborhood',current.name),element('span','pool-caption','NTA POOL'),element('strong','pool-value',''),element('small','','Diagram account · not a bank address'));
  function caseMap() {
    popup?.remove();
    for(const id of ['scenario-neighborhood-fill','scenario-neighborhood-line']) map.setFilter(id,['==',['get','nta2020'],current.id]);
    map.setPaintProperty('scenario-neighborhood-fill','fill-color',current.color);
    map.setPaintProperty('scenario-neighborhood-line','line-color',current.color);
    const ids=active===6?current.donors:current.examples;
    map.getSource('scenario-case').setData({
      type:'FeatureCollection',features:current.recipient_points.features.filter(f=>ids.includes(f.properties.id))
    });
    map.getSource('scenario-paths').setData(active===6?current.contribution_paths:current.redistribution_paths);
    map.setPaintProperty('scenario-allocation-paths','line-color',current.color);
    map.setPaintProperty('scenario-case-points','circle-stroke-color',current.color);
    map.setPaintProperty('scenario-moving-pulses','circle-color',active===6?current.color:green);
    drawLabels(active===6?current.donor_labels:current.recipient_labels);
    pool.querySelector('.pool-neighborhood').textContent=current.name;
    pool.style.setProperty('--pool-color',current.color);
    poolMarker?.remove();
    poolMarker=new maplibregl.Marker({element:pool}).setLngLat(current.coordinates).addTo(map);
  }
  function showScenarioMode(){
    if(!installed)return;
    const on=active>=6;
    for(const id of ['scenario-explore-fill','scenario-explore-lines'])setVisible(id,on&&exploring);
    for(const id of ['scenario-neighborhood-fill','scenario-neighborhood-line','scenario-case-points','scenario-allocation-paths','scenario-moving-pulses'])setVisible(id,on&&!exploring);
    pool.hidden=exploring||!on;
    for(const marker of labels)marker.getElement().hidden=exploring||!on;
    for(const control of exploreControls)control.overview.setAttribute('aria-pressed',String(exploring));
    document.dispatchEvent(new CustomEvent('scenario-case-change'));
  }
  function showNtaOverview(){
    if(active<6)return;
    exploring=true;cancelAnimationFrame(raf);update(1);popup?.remove();showScenarioMode();
    map.easeTo({center:[-73.98,40.71],zoom:9.7,pitch:0,bearing:0,duration:reduced?0:800});
  }
  function fitCase(duration=900) {
    if(exploring){map.easeTo({center:[-73.98,40.71],zoom:9.7,pitch:0,bearing:0,duration:reduced?0:duration});return;}
    map.stop();
    focusingCase=true;map.once('moveend',()=>{focusingCase=false;});
    const b=current.bounds,small=map.getContainer().clientWidth<600;
    map.fitBounds([[b[0],b[1]],[b[2],b[3]]],{
      padding:small?{top:60,bottom:130,left:40,right:40}:{top:120,bottom:260,left:90,right:90},
      pitch:0,bearing:0,maxZoom:13.5,duration:reduced?0:duration
    });
  }
  // The paths, transfer amounts and yearly totals are already prepared.
  // Only their visual positions/lengths and displayed counters change here.
  function update(t) {
    progress=t;
    if(active<6)return;
    let reserve=current.pool_cents,features=[];
    if(active===6){
      const stage=Math.min(2,Math.floor(t*3)),part=t===1?1:t*3-stage;
      const h=current.history[stage],previous=stage?current.history[stage-1].cumulative_reserve_cents:0;
      reserve=previous+(h.cumulative_reserve_cents-previous)*part;
      reserveState.textContent='FY'+h.fiscal_year+' · accumulated reserve '+cents(Math.round(reserve));
      [...ledger.children].forEach((row,i)=>row.style.opacity=i<=stage?'1':'0');
      for(const id of current.donors){
        if(!byId.get(id).contributions[String(h.fiscal_year)]||t===1)continue;
        const path=current.motion_paths[id];if(!path)continue;const step=Math.min(40,Math.floor(part*40));
        features.push({type:'Feature',geometry:{type:'Point',coordinates:path[step]},properties:{id}});
      }
    }else{
      const eased=t*t*(3-2*t);
      reserve=current.pool_cents-current.transferred_cents*eased;
      for(const button of compare.querySelectorAll('.transfer-row')){
        const r=byId.get(button.dataset.recipient);
        button.querySelector('.transfer-topup').style.width=r.chart_transfer_fraction*eased*100+'%';
        button.querySelector('.transfer-amount').textContent=cents(Math.round(r.modeled_support_cents+r.transfer_cents*eased));
      }
      if(t<1)for(const id of current.examples){
        if(!byId.get(id).transfer_cents)continue;
        const path=current.motion_paths[id];if(!path)continue;const step=Math.max(0,40-Math.floor(eased*40));
        features.push({type:'Feature',geometry:{type:'Point',coordinates:path[step]},properties:{id}});
      }
    }
    pool.querySelector('.pool-value').textContent=cents(Math.round(reserve));
    map.getSource('scenario-pulses').setData({type:'FeatureCollection',features});
    document.querySelector('#chapter-'+(active+1)+' .scenario-progress').value=t;
  }
  for(const node of [seven,eight]){
    const p=element('progress','scenario-progress');p.max=1;p.value=1;p.setAttribute('aria-label','Five-second scenario animation');
    node.append(p);
  }
  function play() {
    cancelAnimationFrame(raf);
    if(active<6)return;
    const started=performance.now(),duration=reduced?0:data.settings.duration_seconds*1000;
    function frame(now){
      const t=duration?Math.max(0,Math.min(1,(now-started)/duration)):1;
      update(t);
      if(t<1)raf=requestAnimationFrame(frame);
    }
    raf=requestAnimationFrame(frame);
  }
  function chooseCase(id) {
    if(!cases.has(id))return;
    exploring=false;
    current=cases.get(id);narrative();drawLedger();drawTransfers();
    detail8.textContent='Select a recipient bar to inspect its observed support and simulated transfer.';
    detail7.textContent='Select a numbered contributor point on the map to inspect its FY2022–24 set-asides. Every contributor is included; shared addresses have grouped numbers.';
    if(installed&&active>=6){caseMap();fitCase();showScenarioMode();play();}
    document.dispatchEvent(new CustomEvent('scenario-case-change'));
  }
  function activate(index) {
    active=index;cancelAnimationFrame(raf);popup?.remove();poolMarker?.remove();clearLabels();
    if(!installed)return;
    for(const id of ['scenario-neighborhood-fill','scenario-neighborhood-line','scenario-cohort-points','scenario-selection','scenario-case-points','scenario-allocation-paths','scenario-moving-pulses','scenario-explore-fill','scenario-explore-lines'])setVisible(id,false);
    if(index===5){
      setVisible('scenario-cohort-points',true);setVisible('scenario-selection',true);
      if(selected)selectRecipient(byId.get(selected));
    }
    updateCohortView();layoutCohortClusters();
    if(index===5&&floorNta){
      const group=cohortGroups.get(floorNta);
      if(group?.coordinates){
        for(const id of ['scenario-neighborhood-fill','scenario-neighborhood-line']){
          map.setFilter(id,['==',['get','nta2020'],floorNta]);setVisible(id,true);
        }
        map.setPaintProperty('scenario-neighborhood-fill','fill-color',group.color);
        map.setPaintProperty('scenario-neighborhood-line','line-color',group.color);
      }
    }
    if(index>=6){
      for(const id of ['scenario-neighborhood-fill','scenario-neighborhood-line','scenario-case-points','scenario-allocation-paths','scenario-moving-pulses'])setVisible(id,true);
      caseMap();showScenarioMode();if(exploring)update(1);else play();
    }
  }
  narrative();drawLedger();drawTransfers();
  return {addLayers,activate,fitCase,get current(){return current;},get progress(){return progress;},get exploring(){return exploring;},chooseCase,showNtaOverview,play};
}
