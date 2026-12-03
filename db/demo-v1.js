// Versioned, fictional fixtures for the shared demonstration. Never call intake/provider services.
const { createHash }=require('node:crypto');
const id=(kind,n)=>'d3c00000-0000-4000-8000-'+String(kind).padStart(4,'0')+String(n).padStart(8,'0');
async function seedDemo(tx,actor) {
  const person=await tx('staff_users').where({id:actor.id,active:true,role:'admin'}).first();
  if(!person)throw Error('An active administrator is required for demo data.');
  const when=days=>new Date(Date.now()-days*86400000);
  const leads=[
    ['Maya Collins','Harbor Learning Fund','donor','New','education'],
    ['Evan Reed','Island Bridge Foundation','funder','Contacted','basic-needs'],
    ['Lena Brooks','Pacific Skills Collective','business','In conversation','job-creation'],
    ['Noah Bennett','Individual supporter','donor','Partner/Donor','education'],
    ['Ava Grant','Coastal University Service Team','university','New','basic-needs'],
    ['Owen Clarke','Bright Steps Community Fund','donor','Contacted','education'],
    ['Sofia Hayes','ToolShare Partners','business','In conversation','basic-needs'],
    ['Lucas Turner','Individual supporter','donor','Partner/Donor','job-creation'],
    ['Grace Morgan','Community Volunteering Group','volunteer','New','education'],
    ['Eli Parker','Small Enterprise Network','business','Closed','job-creation'],
    ['Isla Foster','Northshore Alumni Fund','funder','Partner/Donor','basic-needs'],
    ['Theo Martin','Student Project Studio','university','In conversation','job-creation'],
  ];
  for(let n=0;n<leads.length;n++){
    const [name,organization,type,status,pillar]=leads[n],contact=id(1,n+1),created=when(2+n);
    const inserted=await tx('contacts').insert({id:contact,email:'demo.'+name.toLowerCase().replaceAll(' ','.')+'@example.test',display_name:'Demo · '+name,organization,phone:'+120255501'+String(n).padStart(2,'0'),country:n%2?'New Zealand':'United States',type,status,owner_id:actor.id,is_demo:true,auto_email_enabled:false,auto_sms_enabled:false,created_at:created,updated_at:when(n%4)}).onConflict('id').ignore().returning('id');
    if(!inserted.length)continue;
    const inquiry=id(2,n+1),replied=!['New','Closed'].includes(status);
    await tx('inquiries').insert({id:inquiry,contact_id:contact,inquiry_type:type,message:'FICTIONAL DEMO: '+({donor:'I would like to support school supplies or job training. Could you explain how a one-time or monthly gift helps?',funder:'Our community fund is considering a small grant. Please share a practical project plan, reporting schedule and budget.',business:'We may be able to contribute tools, mentoring and training. Can we discuss what the local team needs?',university:'Our student team would like a supervised project with a clear scope, local contact and handoff plan.',volunteer:'I can help with fundraising and remote administration. What would be most useful?'}[type]),source_page:'/demo',consented_at:created,sender_name:'Demo · '+name,sender_email:'demo.'+name.toLowerCase().replaceAll(' ','.')+'@example.test',sender_snapshot_source:'submitted',staff_responded_at:replied?when(n%3+1):null,created_at:created});
    await tx('inquiry_pillars').insert({inquiry_id:inquiry,pillar_id:pillar});
    await tx('contact_notes').insert({id:id(3,n+1),contact_id:contact,author_id:actor.id,body:'Fictional demo relationship. '+(status==='Closed'?'Timing was not a fit; no further follow-up requested.':status==='Partner/Donor'?'Discussed giving priorities; keep updates brief and tied to approved results.':'Next step: confirm the best contact time and the specific support requested.'),created_at:when(n%4)});
    if(replied)await tx('contact_responses').insert({id:id(4,n+1),contact_id:contact,inquiry_id:inquiry,staff_id:actor.id,channel:n%2?'email':'phone',summary:'Demo follow-up: explained the focus area and agreed on the next conversation.',occurred_at:when(n%3+1)});
    if(status==='Partner/Donor')for(let gift=0;gift<2;gift++)await tx('donations').insert({id:id(5,n*2+gift),stripe_session_id:'cs_test_SRCADemo'+n+'Gift'+gift,stripe_reference:'DEMO ONLY',frequency:'once',amount_cents:(n+1)*2500,currency:'usd',donor_name:'Demo · '+name,donor_email:'demo.'+name.toLowerCase().replaceAll(' ','.')+'@example.test',contact_id:contact,livemode:false,is_demo:true,received_at:when(5+gift*28)});
  }
  const projects=[
    ['Demo · School support visits','education','project'],
    ['Demo · Water and shelter visits','basic-needs','project'],
    ['Demo · Employment training','job-creation','project'],
    ['Demo · Monthly business reporting','job-creation','business'],
  ];
  for(let n=0;n<projects.length;n++)await tx('initiatives').insert({id:id(6,n+1),slug:'demo-review-project-'+(n+1),name:projects[n][0],pillar_id:projects[n][1],kind:projects[n][2],summary:'Fictional review-only dataset. Not an operating SRCA site.',locality:'Honiara area · illustrative',active:false,is_demo:true}).onConflict('id').ignore();
  const reports=[
    [0,'education','School-fee support and school-material check-in',24,4,'school_fees'],
    [1,'construction','Water-tank repair and household handover',18,12,null],
    [1,'household','Food-support visit and household follow-up',16,3,'food'],
    [2,'training','Work readiness and basic bookkeeping workshop',14,8,null],
    [2,'check_in','Follow-up on employment placements',8,3,null],
    [0,'education','School attendance and uniform support follow-up',20,4,'supplies'],
    [1,'construction','Home repair progress check',9,6,null],
    [3,null,'Monthly business snapshot',null,160,null],
  ];
  for(let n=0;n<reports.length;n++){
    const [project,kind,summary,people,hours,support]=reports[n],entry=id(7,n+1),status=n===6?'rejected':n===5?'approved':'pending';
    const date=when(n%5+1).toISOString().slice(0,10);
    const inserted=await tx('field_entries').insert({id:entry,initiative_id:id(6,project+1),recorded_by:actor.id,occurred_on:date,entry_type:n===7?'business_metrics':'activity',record_format_version:2,activity_kind:kind,activity_summary:'DEMO: '+summary,support_kind:support,people_served:people,hours,employees:n===7?4:null,monthly_revenue:n===7?12600:null,reporting_month:n===7?date.slice(0,7):null,school_term:kind==='education'?'Term 3, 2026':null,work_status:kind==='construction'?'completed':null,units_completed:kind==='construction'?1:null,households_supported:['construction','household'].includes(kind)?5:null,jobs_started:kind==='training'?2:null,latitude:-9.43+(n%3)*0.002,longitude:159.95+(n%3)*0.002,location_unavailable_reason:'',note:'FICTIONAL DEMO — no real beneficiaries or visit. Supplies and attendance reviewed with the local coordinator. GPS is an illustrative town-level point.',next_steps:'Follow up with the coordinator next week; confirm the remaining supplies and document any changes.',status,reviewed_by:status==='pending'?null:actor.id,reviewed_at:status==='pending'?null:when(0),review_note:status==='rejected'?'Demo review: clarify whether the work was completed during this visit.':status==='approved'?'Demo approved for rehearsal only; excluded from public results.':null,is_demo:true,submission_hash:createHash('sha256').update(entry).digest('hex'),created_at:when(n%5+1)}).onConflict('id').ignore().returning('id');
    if(inserted.length)await tx('entry_assets').insert({id:id(8,n+1),entry_id:entry,alt_text:'Demo illustration — not a photograph of a real event',has_people:false,demo_placeholder:true,uploaded_at:when(n%5+1)});
  }
  await tx('audit_events').insert({actor_id:actor.id,action:'demo.fixtures_loaded',entity_type:'demo',entity_id:'srca-demo-v1',detail:JSON.stringify({contacts:12,field_reports:8,fictional:true})});
}
module.exports={seedDemo,id};
