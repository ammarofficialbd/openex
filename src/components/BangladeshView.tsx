import React, { useEffect, useState } from 'react';
import { BookOpen, BriefcaseBusiness, ExternalLink, FileText, Plus, ShieldCheck } from 'lucide-react';
import { BD_CATEGORIES, BD_CURRICULUM, BD_SOURCES } from '../../intelligence/bangladesh';
import { MarkdownRenderer } from './MarkdownRenderer';
import type { ConversationItem } from '../types';

type CaseRecord = {id:string;title:string;category:string;objective:string;agent:string;created_at:string};
type StudyRecord = {id:string;title:string;category:string;source_kind:string;source_url:string;reference_outcome:string;verification_status:string;privacy_review:string;training_eligible:boolean|number;completed_run_id:string|null;review_lesson:string|null;assessment?:string};
type Overview = { cases:CaseRecord[]; studies:StudyRecord[]; sources:typeof BD_SOURCES; curriculum:typeof BD_CURRICULUM };
type Created = {conversation:ConversationItem;prompt:string};
const field = 'w-full rounded-lg border border-zinc-200 bg-white px-3 py-2.5 text-sm text-zinc-900 focus:border-emerald-500 focus:outline-none dark:border-zinc-700 dark:bg-[#14161a] dark:text-zinc-100';
const card = 'rounded-2xl border border-zinc-200/90 bg-white p-5 dark:border-zinc-800 dark:bg-[#17191e]';
const primary = 'inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-emerald-800 disabled:opacity-50';

async function request<T>(url:string,body?:unknown):Promise<T>{
  const r=await fetch(url,body===undefined?undefined:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data=await r.json();
  if(!r.ok) throw new Error(data.error||'Bangladesh workspace request failed.');
  return data as T;
}

function CategoryField({value,onChange}:{value:string;onChange:(value:string)=>void}){
  return <label className="block space-y-1.5 text-sm font-medium">Case category<select className={field} value={value} onChange={e=>onChange(e.target.value)}>{BD_CATEGORIES.map(item=><option key={item}>{item}</option>)}</select></label>;
}

function CaseIntake({onCreated}:{onCreated:(created:Created)=>void}){
  const [title,setTitle]=useState(''); const [category,setCategory]=useState<string>(BD_CATEGORIES[0]); const [objective,setObjective]=useState('');const [authorization,setAuthorization]=useState('');const [scope,setScope]=useState('');const [agent,setAgent]=useState('dual');const [confirmed,setConfirmed]=useState(false);const [busy,setBusy]=useState(false);const [error,setError]=useState('');
  async function submit(e:React.FormEvent){e.preventDefault();setError('');setBusy(true);try{onCreated(await request<Created>('/api/bd/cases',{title,category,objective,authorization,scope,agent,confirmed}));}catch(err){setError(err instanceof Error?err.message:'Unable to create case.');}finally{setBusy(false);}}
  return <form onSubmit={submit} className={`${card} space-y-4`}>
    <h2 className="text-base font-semibold">New investigation <span className="ml-2 text-xs font-normal text-emerald-700 dark:text-emerald-300">Bangladesh jurisdiction</span></h2>
    <label className="block space-y-1.5 text-sm font-medium">Case title<input className={field} value={title} onChange={e=>setTitle(e.target.value)} required minLength={3} maxLength={200} placeholder="e.g. Invoice discrepancy review"/></label>
    <CategoryField value={category} onChange={setCategory}/>
    <label className="block space-y-1.5 text-sm font-medium">Investigation objective<textarea className={field} rows={3} value={objective} onChange={e=>setObjective(e.target.value)} required minLength={10} maxLength={4000} placeholder="What question must the evidence answer?"/></label>
    <label className="block space-y-1.5 text-sm font-medium">Authorization and lawful basis<textarea className={field} rows={2} value={authorization} onChange={e=>setAuthorization(e.target.value)} required minLength={10} maxLength={2000} placeholder="Describe your authority to use the records."/></label>
    <label className="block space-y-1.5 text-sm font-medium">Permitted scope<textarea className={field} rows={2} value={scope} onChange={e=>setScope(e.target.value)} required minLength={10} maxLength={2000} placeholder="Authorized documents, date range and review boundaries"/></label>
    <fieldset><legend className="mb-2 text-sm font-medium">Intelligence mode</legend><div className="grid grid-cols-3 gap-2">{['argus','spectra','dual'].map(item=><button key={item} type="button" aria-pressed={agent===item} onClick={()=>setAgent(item)} className={`rounded-lg border px-2 py-2 text-xs font-semibold uppercase ${agent===item?'border-emerald-600 bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300':'border-zinc-200 dark:border-zinc-700'}`}>{item}</button>)}</div></fieldset>
    <label className="flex gap-2 text-sm text-zinc-600 dark:text-zinc-300"><input type="checkbox" className="mt-1 accent-emerald-700" required checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>I confirm that this is an authorized, lawful document-based investigation. I will obtain human review before consequential action.</label>
    {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
    <button className={primary} disabled={busy||!confirmed}><Plus className="h-4 w-4"/>{busy?'Creating…':'Create investigation'}</button>
  </form>;
}

function StudyIntake({onCreated}:{onCreated:(created:Created)=>void}){
  const [files,setFiles]=useState<File[]>([]);
  const [title,setTitle]=useState('');const [category,setCategory]=useState<string>(BD_CATEGORIES[0]);const [sourceKind,setSourceKind]=useState('public');const [sourceUrl,setSourceUrl]=useState('');const [sourceDate,setSourceDate]=useState('');const [evidence,setEvidence]=useState('');const [referenceOutcome,setOutcome]=useState('');const [appealStatus,setAppealStatus]=useState('unknown');const [rightsConfirmed,setRights]=useState(false);const [redacted,setRedacted]=useState(false);const [busy,setBusy]=useState(false);const [error,setError]=useState('');
  async function submit(e:React.FormEvent){e.preventDefault();setError('');setBusy(true);try{
    if(files.reduce((total,file)=>total+file.size,0)>6*1024*1024) throw new Error('Study files must total no more than 6 MB.');
    const uploads=await Promise.all(files.map(file=>new Promise<{name:string;mimeType:string;kind:string;content:string}>((resolve,reject)=>{
      const reader=new FileReader();reader.onerror=reject;
      reader.onload=()=>resolve({name:file.name,mimeType:file.type||'application/octet-stream',kind:'binary',content:String(reader.result).split(',')[1]});
      reader.readAsDataURL(file);
    })));
    onCreated(await request<Created>('/api/bd/studies',{title,category,sourceKind,sourceUrl,sourceDate,evidence,files:uploads,referenceOutcome,appealStatus,rightsConfirmed,redacted}));
  }catch(err){setError(err instanceof Error?err.message:'Unable to register study.');}finally{setBusy(false);}}
  return <form onSubmit={submit} className={`${card} space-y-4`}>
    <h2 className="text-base font-semibold">Register a case study</h2>
    <label className="block space-y-1.5 text-sm font-medium">Study title<input className={field} value={title} onChange={e=>setTitle(e.target.value)} required minLength={3} maxLength={200}/></label>
    <CategoryField value={category} onChange={setCategory}/>
    <label className="block space-y-1.5 text-sm font-medium">Source type<select className={field} value={sourceKind} onChange={e=>setSourceKind(e.target.value)}><option value="public">Public-source document</option><option value="synthetic">Synthetic training case</option></select></label>
    {sourceKind==='public'&&<label className="block space-y-1.5 text-sm font-medium">Registered source document URL<input type="url" className={field} required value={sourceUrl} onChange={e=>setSourceUrl(e.target.value)} placeholder="https://…"/></label>}
    <div className="grid gap-3 sm:grid-cols-2"><label className="block space-y-1.5 text-sm font-medium">Document date<input className={field} value={sourceDate} onChange={e=>setSourceDate(e.target.value)} placeholder="Date or unknown" maxLength={40}/></label><label className="block space-y-1.5 text-sm font-medium">Appeal status<select className={field} value={appealStatus} onChange={e=>setAppealStatus(e.target.value)}>{['unknown','pending','final','not applicable'].map(x=><option key={x}>{x}</option>)}</select></label></div>
    <label className="block space-y-1.5 text-sm font-medium">De-identified evidence text<textarea className={field} rows={5} required={!files.length} minLength={files.length?0:30} maxLength={60000} value={evidence} onChange={e=>setEvidence(e.target.value)} placeholder="Paste Bangla or English evidence with document identifiers."/></label>
    <label className="block space-y-1.5 text-sm font-medium">Evidence files<input type="file" multiple accept=".pdf,.txt,.md,.csv,.json,.tsv" className={field} onChange={e=>setFiles(Array.from(e.target.files||[]).slice(0,4))}/><span className="block text-xs text-zinc-500">Up to four files, 6 MB total. PDF or text documents.</span></label>
    <label className="block space-y-1.5 text-sm font-medium">Reference outcome / published judgment<textarea className={field} rows={3} required minLength={10} maxLength={5000} value={referenceOutcome} onChange={e=>setOutcome(e.target.value)} placeholder="Record the reference result separately for final comparison."/></label>
    <label className="flex gap-2 text-sm text-zinc-600 dark:text-zinc-300"><input type="checkbox" className="mt-1 accent-emerald-700" checked={rightsConfirmed} onChange={e=>setRights(e.target.checked)} required/>I have permission to use this material for this study.</label>
    <label className="flex gap-2 text-sm text-zinc-600 dark:text-zinc-300"><input type="checkbox" className="mt-1 accent-emerald-700" checked={redacted} onChange={e=>setRedacted(e.target.checked)} required/>I have removed unnecessary identifying and sensitive details.</label>
    {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
    <button className={primary} disabled={busy||!rightsConfirmed||!redacted}><BookOpen className="h-4 w-4"/>{busy?'Registering…':'Register study & open analysis'}</button>
  </form>;
}

function StudyReview({study,onSaved}:{study:StudyRecord;onSaved:()=>void}){
  const [lesson,setLesson]=useState(study.review_lesson||'');const [sourceChecked,setSourceChecked]=useState(false);const [privacyChecked,setPrivacyChecked]=useState(false);const [trainingEligible,setTraining]=useState(Boolean(study.training_eligible));const [busy,setBusy]=useState(false);const [error,setError]=useState('');
  if(!study.completed_run_id)return <p className="mt-3 text-xs text-zinc-500">Complete the Dual Intelligence analysis to review this study.</p>;
  return <details className="mt-3 border-t border-zinc-200 pt-3 dark:border-zinc-800"><summary className="cursor-pointer text-sm font-medium text-emerald-700 dark:text-emerald-300">Human review & learning</summary>
    <form className="mt-3 space-y-3" onSubmit={async e=>{e.preventDefault();setError('');setBusy(true);try{await request(`/api/bd/studies/${study.id}/review`,{runId:study.completed_run_id,lesson,sourceChecked,privacyChecked,trainingEligible});onSaved();}catch(err){setError(err instanceof Error?err.message:'Review failed.');}finally{setBusy(false);}}}>
      <p className="text-xs text-zinc-500">Reference outcome: {study.reference_outcome}</p>
      <label className="block text-sm font-medium">Reviewed reusable method<textarea className={`${field} mt-1`} required minLength={20} maxLength={4000} rows={3} value={lesson} onChange={e=>setLesson(e.target.value)}/></label>
      <label className="flex gap-2 text-sm"><input type="checkbox" checked={sourceChecked} onChange={e=>setSourceChecked(e.target.checked)} required/>I compared the assessment against the source and corrected its errors.</label>
      <label className="flex gap-2 text-sm"><input type="checkbox" checked={privacyChecked} onChange={e=>setPrivacyChecked(e.target.checked)} required/>I checked privacy and the method is safe to reuse.</label>
      <label className="flex gap-2 text-sm"><input type="checkbox" checked={trainingEligible} onChange={e=>setTraining(e.target.checked)}/>I authorize this reviewed example for training dataset export.</label>
      {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
      <button className={primary} disabled={busy||!sourceChecked||!privacyChecked}>Save reviewed lesson</button>
    </form></details>;
}

export function BangladeshView({onCreated,onOpen}:{onCreated:(created:Created)=>void;onOpen:(id:string)=>void}){
  const [tab,setTab]=useState<'investigations'|'academy'|'sources'>(()=>(sessionStorage.getItem('openex-bd-tab') as 'investigations'|'academy'|'sources') || 'investigations');
  useEffect(()=>{sessionStorage.setItem('openex-bd-tab',tab);},[tab]);const [data,setData]=useState<Overview|null>(null);const [error,setError]=useState('');
  function refresh(){request<Overview>('/api/bd').then(value=>{setData(value);setError('');}).catch(err=>setError(err.message));}
  useEffect(refresh,[]);
  return <div className="h-full overflow-y-auto px-4 py-8 sm:px-8"><div className="mx-auto max-w-6xl space-y-6">
    <header className="pr-12"><div className="flex items-center gap-2 text-sm font-medium text-emerald-700 dark:text-emerald-300"><ShieldCheck className="h-4 w-4"/> OX-BD</div><h1 className="mt-2 text-3xl font-semibold tracking-tight">Bangladesh Intelligence</h1><p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">Authorized investigations, local research and a reviewed Bangladesh case-study library.</p></header>
    <div className="grid gap-3 sm:grid-cols-3">{[{label:'Investigations',value:data?.cases.length??0},{label:'Case studies',value:data?.studies.length??0},{label:'Reviewed training examples',value:data?.studies.filter(s=>Boolean(s.training_eligible)).length??0}].map(item=><div className={card} key={item.label}><p className="text-xs text-zinc-500">{item.label}</p><p className="mt-1 text-2xl font-semibold">{item.value}</p></div>)}</div>
    <nav className="flex flex-wrap gap-2 border-b border-zinc-200 dark:border-zinc-800" aria-label="Bangladesh workspace">{([{id:'investigations',label:'Investigations',icon:BriefcaseBusiness},{id:'academy',label:'Academy',icon:BookOpen},{id:'sources',label:'Source registry',icon:FileText}] as const).map(item=><button key={item.id} onClick={()=>setTab(item.id)} aria-pressed={tab===item.id} className={`flex items-center gap-2 border-b-2 px-3 py-3 text-sm font-medium ${tab===item.id?'border-emerald-600 text-emerald-700 dark:text-emerald-300':'border-transparent text-zinc-500'}`}><item.icon className="h-4 w-4"/>{item.label}</button>)}</nav>
    {error&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">{error}</p>}
    {tab==='investigations'&&<div className="grid items-start gap-5 lg:grid-cols-2"><CaseIntake onCreated={onCreated}/><section className={`${card} space-y-3`}><h2 className="font-semibold">Your Bangladesh cases</h2>{!data?.cases.length&&<p className="text-sm text-zinc-500">Create a case to begin a scoped investigation.</p>}{data?.cases.map(item=><button key={item.id} onClick={()=>onOpen(item.id)} className="block w-full rounded-lg border border-zinc-200 p-3 text-left hover:border-emerald-500 dark:border-zinc-800"><p className="font-medium">{item.title}</p><p className="mt-1 text-xs text-zinc-500">{item.category} · {item.agent.toUpperCase()}</p><p className="mt-2 line-clamp-2 text-sm text-zinc-600 dark:text-zinc-300">{item.objective}</p></button>)}</section></div>}
    {tab==='academy'&&<div className="grid items-start gap-5 lg:grid-cols-2"><StudyIntake onCreated={onCreated}/><section className={`${card} space-y-3`}><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">Study library</h2><a className="rounded-lg border border-zinc-200 px-3 py-2 text-xs font-medium dark:border-zinc-700" href="/api/bd/dataset" download>Export reviewed JSONL</a></div>{!data?.studies.length&&<p className="text-sm text-zinc-500">Register an authorized, de-identified study to begin.</p>}{data?.studies.map(study=><article key={study.id} className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800"><button onClick={()=>onOpen(study.id)} className="text-left font-medium hover:text-emerald-700">{study.title}</button><p className="mt-1 text-xs text-zinc-500">{study.category} · {study.source_kind} · {study.verification_status.replaceAll('_',' ')}</p>{study.source_url&&<a href={study.source_url} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex gap-1 text-xs text-emerald-700 dark:text-emerald-300">Source document <ExternalLink className="h-3 w-3"/></a>}<details className="mt-3 text-sm"><summary className="cursor-pointer font-medium">Case outcome and analysis</summary><p className="my-2 whitespace-pre-wrap">{study.reference_outcome}</p>{study.assessment?<MarkdownRenderer content={study.assessment}/>:<p>Analysis pending. Open the study to run Dual Intelligence.</p>}</details><div className="mt-3 text-xs">{data.studies.filter(other=>other.id!==study.id&&other.category===study.category).map(other=><button key={other.id} className="block text-emerald-600 hover:underline" onClick={()=>onOpen(other.id)}>Related study: {other.title}</button>)}</div><StudyReview study={study} onSaved={refresh}/></article>)}</section></div>}
    {tab==='sources'&&<div className="space-y-5"><section className={card}><h2 className="font-semibold">Registered public sources</h2><p className="mt-1 text-sm text-zinc-500">Review source terms and current legal text before importing material. Sources are links for manual research.</p><div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{(data?.sources||BD_SOURCES).map(source=><a key={source.name} href={source.url} target="_blank" rel="noopener noreferrer" className="rounded-lg border border-zinc-200 p-3 hover:border-emerald-500 dark:border-zinc-800"><div className="flex justify-between gap-2 text-sm font-medium">{source.name}<ExternalLink className="h-3.5 w-3.5 shrink-0 text-zinc-400"/></div><p className="mt-2 text-xs text-zinc-500">{source.description}</p></a>)}</div></section><section className={card}><h2 className="font-semibold">Bangladesh legal curriculum</h2><div className="mt-4 divide-y divide-zinc-200 dark:divide-zinc-800">{(data?.curriculum||BD_CURRICULUM).map(item=><a key={item.title} href={item.url} target="_blank" rel="noopener noreferrer" className="flex justify-between gap-3 py-3 text-sm hover:text-emerald-700"><span>{item.title}</span><span className="text-xs text-zinc-500">{item.domain}</span></a>)}</div></section></div>}
  </div></div>;
}
