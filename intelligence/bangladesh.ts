export const BD_CATEGORIES = [
  'Financial fraud', 'Corporate investigation', 'Land and property', 'Document authenticity',
  'Public-sector integrity', 'Court judgment', 'Digital evidence', 'Forensic evidence',
  'Insurance claims', 'Commercial dispute', 'Investigation methodology', 'Criminal procedure', 'Civil litigation', 'Constitutional rights', 'Human rights', 'Appeals and judicial review', 'Evidence admissibility', 'Witness testimony', 'Cybercrime', 'Data protection', 'Money laundering', 'Banking disputes', 'Tax and customs', 'Procurement', 'Employment disputes', 'Consumer protection', 'Environmental law', 'Family law', 'Intellectual property', 'Medical negligence', 'Contract disputes', 'Regulatory compliance', 'Accident review', 'Other',
] as const;

export const BD_SOURCES = [
  { name: 'Bangladesh Laws', url: 'https://bdlaws.minlaw.gov.bd/', host: 'bdlaws.minlaw.gov.bd', description: 'Statutes, amendments and official legal texts' },
  { name: 'Legislative and Parliamentary Affairs Division', url: 'https://legislativediv.gov.bd/pages/static-pages/694032f135ce18e1c05647f4', host: 'legislativediv.gov.bd', description: 'Official legal publications' },
  { name: 'Supreme Court of Bangladesh', url: 'https://www.supremecourt.gov.bd/web/?menu=10&page=bulletin.php', host: 'supremecourt.gov.bd', description: 'Published judgments and online law bulletin' },
  { name: 'Bangladesh Bank', url: 'https://www.bb.org.bd/en/index.php/publication/puball', host: 'bb.org.bd', description: 'Public financial publications and circulars' },
  { name: 'Bangladesh Financial Intelligence Unit', url: 'https://www.bfiu.org.bd/index.php/publication/index/0/1', host: 'bfiu.org.bd', description: 'Public financial integrity reports' },
  { name: 'Anti-Corruption Commission', url: 'https://acc.org.bd/', host: 'acc.org.bd', description: 'Public notices and annual reports; portal availability requires manual check' },
  { name: 'Bangladesh Bureau of Statistics', url: 'https://bbs.gov.bd/', host: 'bbs.gov.bd', description: 'Official statistics; portal availability requires manual check' },
  { name: 'Department of Printing and Publications', url: 'https://dpp.gov.bd/', host: 'dpp.gov.bd', description: 'Government Gazette and publications' },
  { name: 'Bangladesh Police', url: 'https://www.police.gov.bd/', host: 'police.gov.bd', description: 'Public reports and statistics; portal availability requires manual check' },
  { name: 'Transparency International Bangladesh', url: 'https://www.ti-bangladesh.org/', host: 'ti-bangladesh.org', description: 'Public integrity research' },
  { name: 'UNODC', url: 'https://www.unodc.org/', host: 'unodc.org', description: 'Public international research and methodological resources' },
] as const;

export const BD_CURRICULUM = [
  { title: 'Constitution — trial and punishment', url: 'https://bdlaws.minlaw.gov.bd/act-367/section-24583.html', domain: 'Rights and jurisdiction' },
  { title: 'Penal Code, 1860', url: 'https://bdlaws.minlaw.gov.bd/act-11.html', domain: 'Criminal law' },
  { title: 'Code of Criminal Procedure, 1898', url: 'https://bdlaws.minlaw.gov.bd/act-details-75.html?lang=en', domain: 'Procedure' },
  { title: 'Evidence Act, 1872', url: 'https://bdlaws.minlaw.gov.bd/act-24/act-part-print-1.html', domain: 'Evidence' },
  { title: 'Civil procedure and contract law', url: 'https://legislativediv.gov.bd/pages/static-pages/694032f135ce18e1c05647f4', domain: 'Civil and property matters' },
  { title: 'Financial regulation and integrity', url: 'https://www.bb.org.bd/en/index.php/publication/puball', domain: 'Financial records' },
  { title: 'Cyber protection and personal data legislation', url: 'https://bdlaws.minlaw.gov.bd/', domain: 'Check current text and amendments' },
  { title: 'Gazette and judgment comparison', url: 'https://www.supremecourt.gov.bd/web/?menu=10&page=bulletin.php', domain: 'Judgment research' },
] as const;

export function isRegisteredBangladeshSource(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && BD_SOURCES.some(source => url.hostname === source.host || url.hostname === `www.${source.host}`);
  } catch { return false; }
}

export const BD_JURISDICTION_POLICY = `Jurisdiction: Bangladesh. Use Bangladesh-specific terminology and distinguish Bengali and Gregorian dates; preserve original dates and numbers beside any normalized interpretation. Do not silently apply another country's law. Do not assume a law is current or an official document establishes truth. Use only supplied official legal texts, their dates and section references; identify missing amendments, appeal status, and jurisdictional uncertainty. Clearly separate recorded authorization from legal verification and avoid conclusions about an individual's guilt. Review public or authorized documents only, without surveillance, targeting or personal dossiers. Use Bangla or English depending on the user's language.`;

export function banglaNumberNotes(text:string) {
  const numbers=[...new Set(text.match(/[০-৯]+(?:[.,/:-][০-৯]+)*/g)||[])].slice(0,20);
  const mapped=numbers.map(value=>`${value} = ${value.replace(/[০-৯]/g,digit=>String('০১২৩৪৫৬৭৮৯'.indexOf(digit)))}`);
  return mapped.length?`\nDigit normalization (calendar not converted): ${mapped.join('; ')}`:'';
}
