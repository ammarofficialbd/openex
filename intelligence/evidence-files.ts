import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { unzipSync, strFromU8 } from 'fflate';

type Attachment = { name: string; mimeType: string; kind: 'text' | 'image' | 'pdf' | 'binary'; content: string };
export type EvidenceDocument = { name: string; text: string; original?: { bytes: Buffer; mimeType: string; extraction: string } };

async function pdfText(bytes: Buffer, signal?: AbortSignal) {
  const root=path.dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
  const task = getDocument({ data: new Uint8Array(bytes), disableFontFace: true, useSystemFonts: false, stopAtErrors: true, standardFontDataUrl:path.join(root,'standard_fonts')+path.sep,cMapUrl:path.join(root,'cmaps')+path.sep,cMapPacked:true });
  const cancel = () => { void task.destroy().catch(()=>{}); };
  signal?.addEventListener("abort",cancel,{once:true});
  try {
    signal?.throwIfAborted();
    const doc = await task.promise;
    const pages: string[] = [];
    const missing: number[] = [];
    let characters = 0;
    for (let i=1;i<=Math.min(doc.numPages,200)&&characters<100000;i++) {
      signal?.throwIfAborted();
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      const text = content.items.map(item=>'str' in item ? `${item.str}${item.hasEOL?'\n':' '}` : '').join('').trim();
      if (text) { pages.push(`[Page ${i}]\n${text}`); characters+=text.length; }
      else missing.push(i);
      page.cleanup();
    }
    return {text:pages.length?`${pages.join('\n\n').slice(0,100000)}${missing.length?`\n[No text layer on pages ${missing.join(', ')}; transcription required.]`:''}`:'',partial:doc.numPages>200||characters>100000||missing.length>0};
  } finally { signal?.removeEventListener("abort",cancel); await task.destroy().catch(()=>{}); }
}

async function extract(attachment:Attachment,signal?:AbortSignal):Promise<EvidenceDocument>{
  const bytes=attachment.kind==='text'?Buffer.from(attachment.content,'utf8'):Buffer.from(attachment.content,'base64');
  const original={bytes,mimeType:attachment.mimeType,extraction:'text'};
  if(!bytes.length)throw new Error(`Empty evidence file: ${attachment.name}`);
  if(attachment.kind==='text'||/\.(txt|md|csv|json|tsv)$/i.test(attachment.name)||attachment.mimeType.startsWith('text/')) {
    return {name:attachment.name,text:bytes.toString('utf8'),original};
  }
  if(/\.docx$/i.test(attachment.name)||attachment.mimeType==='application/vnd.openxmlformats-officedocument.wordprocessingml.document'){
    try{
      const files=unzipSync(new Uint8Array(bytes),{filter:file=>file.name==='word/document.xml'&&file.originalSize<=8*1024*1024});
      if(!files['word/document.xml'])throw Error('Missing or oversized document text');
      const xml=strFromU8(files['word/document.xml']);
      const decode=(value:string)=>value.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi,entity=>{
        if(entity.startsWith('&#')){const number=entity.startsWith('&#x')?parseInt(entity.slice(3,-1),16):parseInt(entity.slice(2,-1),10);return number<=0x10ffff&&number>=0?String.fromCodePoint(number):'';}
        return ({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'"})[entity]||entity;
      });
      const paragraphs=[...xml.matchAll(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g)].map(paragraph=>[...paragraph[0].matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)].map(match=>decode(match[1])).join('')).filter(text=>text.trim());
      const text=paragraphs.map((paragraph,i)=>'[Paragraph '+(i+1)+'] '+paragraph).join('\n');
      if(!text.trim())throw Error('No readable DOCX text');
      return {name:attachment.name,text:text.slice(0,100000)+(text.length>100000?'\n[Partial extraction; consult original.]':''),original:{...original,extraction:text.length>100000?'partial DOCX text':'DOCX text'}};
    }catch{signal?.throwIfAborted();return {name:attachment.name,text:'[Original DOCX archived. Checked transcription required.]',original:{...original,extraction:'needs transcription'}};}
  }
  if(attachment.kind==='pdf'||attachment.mimeType==='application/pdf'||/\.pdf$/i.test(attachment.name)){
    try {
      const extracted=await pdfText(bytes,signal);
      if(!extracted.text.trim()) return {name:attachment.name,text:'[Original PDF archived. No readable text layer was found. OCR or a checked transcription is required before analyzing its contents.]',original:{...original,extraction:'needs transcription'}};
      return {name:attachment.name,text:`${extracted.text}${extracted.partial?'\n[Partial extraction; consult the original PDF for remaining pages.]':''}`,original:{...original,extraction:extracted.partial?'partial PDF text':'PDF text'}};
    } catch {
      signal?.throwIfAborted();
      return {name:attachment.name,text:'[Original PDF archived. Text extraction failed; provide a checked transcription before drawing conclusions.]',original:{...original,extraction:'needs transcription'}};
    }
  }
  return {name:attachment.name,text:'[Original file archived. Its content has not been extracted. Supply a checked transcription or text export before asking the agents to analyze it.]',original:{...original,extraction:'needs transcription'}};
}

// Bounded, owner-scoped cache holds extracted text only; originals remain in MySQL.
const extractionCache = new Map<string,{text:string;extraction:string}>();
export async function extractEvidenceFile(attachment:Attachment,owner?:string,signal?:AbortSignal,onCache?:(hit:boolean)=>void):Promise<EvidenceDocument>{
  signal?.throwIfAborted();
  const key=owner && createHash('sha256').update(owner+'\0'+attachment.kind+'\0'+attachment.mimeType+'\0'+attachment.name+'\0'+attachment.content).digest('hex');
  const cached=key ? extractionCache.get(key) : undefined;
  onCache?.(Boolean(cached));
  if(cached) return {name:attachment.name,text:cached.text,original:{bytes:Buffer.from(attachment.content,attachment.kind==='text'?'utf8':'base64'),mimeType:attachment.mimeType,extraction:cached.extraction}};
  const document=await extract(attachment,signal);
  if(key&&document.original&&document.text.length<=100000&&document.original.extraction!=='needs transcription'){
    extractionCache.set(key,{text:document.text,extraction:document.original.extraction});
    if(extractionCache.size>32) extractionCache.delete(extractionCache.keys().next().value!);
  }
  return document;
}
