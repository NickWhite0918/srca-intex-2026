const v = require('./validation');
const KINDS = ['education','household','construction','training','check_in'];
const SUPPORT = { education:['school_fees','supplies','mentoring'], household:['food','essentials','other'] };
const fail = message => Object.assign(new Error(message),{status:400});
function validate(body, type, date) {
  if (body.formVersion !== 2) { if(type==='activity')throw fail('Refresh the field app before recording an activity.'); return {}; }
  const extra = { formVersion:2, activityKind:null, activitySummary:null, supportKind:null, schoolTerm:null, workStatus:null,
    unitsCompleted:null, householdsSupported:null, jobsStarted:null, reportingMonth:null, nextSteps:null };
  if (type === 'business_metrics') {
    const month = v.text(body.reportingMonth,'reporting month',7);
    if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||month>date.slice(0,7))throw fail('Choose a reporting month on or before the report date.');
    extra.reportingMonth=month;
    return extra;
  }
  if(type!=='activity')throw fail('Choose an activity or monthly business report.');
  extra.activityKind=v.choice(body.activityKind,KINDS,'activity');
  extra.activitySummary=v.text(body.activitySummary,'what happened',1000);
  extra.nextSteps=v.text(body.nextSteps||'','next steps',500,false)||null;
  if(SUPPORT[extra.activityKind])extra.supportKind=v.choice(body.supportKind,SUPPORT[extra.activityKind],'support provided');
  if(extra.activityKind==='education')extra.schoolTerm=v.text(body.schoolTerm||'','school term or year',80,false)||null;
  if(['household','construction'].includes(extra.activityKind))extra.householdsSupported=v.number(body.householdsSupported,'households supported',{integer:true,optional:true,max:1000000});
  if(extra.activityKind==='construction'){
    extra.workStatus=v.choice(body.workStatus,['in_progress','completed'],'work progress');
    extra.unitsCompleted=v.number(body.unitsCompleted,'units completed this time',{integer:true,optional:true,max:1000000});
  }
  if(extra.activityKind==='training')extra.jobsStarted=v.number(body.jobsStarted,'confirmed job starts',{integer:true,optional:true,max:100000});
  return extra;
}
const extraColumns = entry => entry.formVersion===2 ? {
  record_format_version:2,activity_kind:entry.activityKind,activity_summary:entry.activitySummary,support_kind:entry.supportKind,school_term:entry.schoolTerm,
  work_status:entry.workStatus,units_completed:entry.unitsCompleted,households_supported:entry.householdsSupported,jobs_started:entry.jobsStarted,
  reporting_month:entry.reportingMonth,next_steps:entry.nextSteps
} : {};
module.exports={KINDS,SUPPORT,validate,extraColumns};
