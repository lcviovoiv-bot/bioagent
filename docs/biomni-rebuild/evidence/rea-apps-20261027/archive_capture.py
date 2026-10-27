"""Archive supplied recordings without network access or executing captured scripts.

Run: python archive_capture.py build --source-root <original pages directory>
Then: python archive_capture.py verify [--source-root <original pages directory>]
"""
from __future__ import annotations
import argparse
from collections import Counter
import hashlib
import html
from html.parser import HTMLParser
import json
from pathlib import Path
import re
from urllib.parse import urlsplit, urlunsplit

ROOT = Path(__file__).resolve().parent
PREFIXES = ('ui__app_mjff_t2t_parkinsons', 'ui__app_target_atlas')
CSP = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-src 'none'"
PRIVATE = re.compile(r'amazonaws\.com|/(?:orgs|users|sessions|user-uploads)/', re.I)
UUID = re.compile(r'\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b', re.I)
URL = re.compile(r'https?://[^\s<>\"\']+')
SECRET = re.compile(r'(?:AKIA[0-9A-Z]{16}|-----BEGIN (?:RSA |OPENSSH )?PRIVATE KEY-----|eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|X-Amz-(?:Signature|Credential)\s*=)', re.I)
EMAIL = re.compile(r'\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b', re.I)
MARKERS = ('TMEM175', 'Expert Rank', 'APP', 'Genetic evidence summary', 'Expression', 'Column Weights', 'Dashboard', 'Swap axes')

def sha(data): return hashlib.sha256(data).hexdigest()
def dump(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')

def safe_url(value):
    value = html.unescape(value)
    if PRIVATE.search(value): return 'about:blank#redacted-private-url'
    try:
        u = urlsplit(value)
        if u.scheme not in ('http', 'https') or u.username or u.password: return 'about:blank#blocked-url'
        return UUID.sub('REDACTED_ID', urlunsplit((u.scheme, u.netloc, u.path, '', '')))
    except ValueError:
        return 'about:blank#invalid-url'

def scrub(value):
    return EMAIL.sub('[REDACTED_EMAIL]', UUID.sub('[REDACTED_ID]', URL.sub(lambda m: safe_url(m.group()), value)))

class Snapshot(HTMLParser):
    """Inert evidence rendition, explicitly not a functional or faithful replay."""
    BLOCK = {'script', 'iframe', 'object', 'embed', 'template', 'noscript', 'svg', 'canvas'}
    VOID = {'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'}
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.skip=[]; self.parts=[]; self.title=[]; self.in_title=False
        self.text=[]; self.dependencies=[]; self.removed=Counter()
    def handle_starttag(self, tag, attrs):
        d=dict(attrs)
        if self.skip:
            if tag not in self.VOID:self.skip.append(tag)
            return
        for key in ('src', 'href'):
            if d.get(key) and tag in ('script','iframe','link','img'):
                raw=d[key]; self.dependencies.append({'tag':tag,'attribute':key,'url':safe_url(raw) if raw.startswith(('http:','https:')) else '[relative-or-data-reference-omitted]', 'status':'not_bundled_not_fetched'})
        if tag in self.BLOCK:
            self.removed[tag]+=1
            if tag not in self.VOID:self.skip.append(tag)
            return
        if tag=='title':self.in_title=True;return
        if tag in ('html','head','body'):return
        if tag in ('base','meta','link','img','source','form'):
            self.removed[tag]+=1;return
        clean=[]
        for key,value in attrs:
            if key.startswith(('on','data-')) or key in ('src','srcdoc','nonce','action','formaction','ping','srcset','integrity','target','attributionsrc'):continue
            if key=='href':
                value=value or ''
                # default-src does not prohibit top-level anchor navigation.
                value=value if value.startswith('#') else '#blocked-reference'
            if value is not None:clean.append(f'{key}="{html.escape(scrub(value),quote=True)}"')
        if tag=='a':clean.append('rel="noopener noreferrer"')
        self.parts.append('<'+tag+(' '+' '.join(clean) if clean else '')+'>')
    def handle_endtag(self,tag):
        if self.skip:
            if tag==self.skip[-1]:self.skip.pop()
            return
        if tag=='title':self.in_title=False;return
        if tag not in self.VOID | self.BLOCK | {'html','head','body','form'}:self.parts.append('</'+tag+'>')
    def handle_data(self,data):
        if self.skip:return
        if self.in_title:self.title.append(data);return
        self.text.append(data);self.parts.append(html.escape(scrub(data),quote=False))
    def rendered(self):
        title=scrub(''.join(self.title))
        value='<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+html.escape(CSP,quote=True)+'"><title>'+html.escape(title)+'</title></head><body><p><strong>Sanitized static DOM evidence; scripts, SVG/canvas, external assets and live requests disabled. Not an interactive replay.</strong></p>'+''.join(self.parts)+'</body></html>'
        return ('\n'.join(line.rstrip() for line in value.splitlines())+'\n').encode()

def selected(source):
    return sorted(p for p in source.iterdir() if p.is_file() and (p.name.startswith(PREFIXES) and p.suffix in ('.html','.png') or re.fullmatch(r'_apps_capture_report\d*\.json',p.name)))

def build(source):
    records=[]; artifacts={}; known={}; original=selected(source)
    for p in original:
        raw=p.read_bytes()
        entry={'source_relative_path':p.name,'source_size_bytes':len(raw),'source_sha256':sha(raw),'capture_time':'unknown','source_url':'unknown','original_preserved':True}
        if p.suffix=='.png':
            entry.update(status='excluded',reason='Unreviewed/full-workbench pixels can contain private task/upload/account state, including files named __iframe. Originals retained locally; no edited or generated screenshot substituted.')
        elif p.suffix=='.json':
            d=json.loads(raw.decode('utf-8-sig'))
            # Do not republish bodySample, notes, probes, headings or identifiers.
            value={'source_report':p.name,'claimed_success_slugs':[x.get('slug') for x in d.get('success',[]) if isinstance(x,dict) and isinstance(x.get('slug'),str) and x['slug'].startswith(PREFIXES) and re.fullmatch(r'[a-zA-Z0-9_-]+',x['slug'])], 'claimed_success_count':len(d.get('success',[])),'claimed_failed_count':len(d.get('failed',[])), 'interpretation':'Historical capture-script claims, not independent interaction verification. All free text/notes/body samples/probes excluded.'}
            content=(json.dumps(value,ensure_ascii=False,indent=2)+'\n').encode(); target='reports/'+p.name
            entry.update(status='sanitized_projection',reason='Allowlisted report metadata only; sensitive free text excluded.')
        else:
            parsed=Snapshot();parsed.feed(raw.decode('utf-8-sig'));parsed.close()
            if '__iframe' not in p.stem:
                value={'source_file':p.name,'representation':'structural_projection_only','app':'MJFF T2T Parkinsons' if 'mjff' in p.name else 'Target Atlas','claimed_view':p.stem,'iframe_count_in_source':raw.lower().count(b'<iframe'),'privacy':'Outer DOM, hydration state, task/chat/upload/account text omitted. Filename does not prove the named view was reached.'}
                content=(json.dumps(value,ensure_ascii=False,indent=2)+'\n').encode();target='shell-structure/'+p.stem+'.json'
                entry.update(status='sanitized_projection',reason='Outer workbench contains private state; retain only fixed structural metadata.')
            else:
                content=parsed.rendered();target='dom/'+p.name
                visible=' '.join(parsed.text)
                entry.update(status='sanitized_static_dom',page_title=scrub(''.join(parsed.title)),observed_markers=[m for m in MARKERS if m.casefold() in visible.casefold()],removed_elements=dict(parsed.removed),dependencies=parsed.dependencies,reason='Scripts/assets not bundled; signed/private URLs, identifiers, active elements and external request capability removed. Tables/text are displayed evidence, not validated science.')
            # All original capture times/URLs stay unknown: filesystem mtime or a
            # signed resource URL cannot establish capture time/page navigation.
        if entry['status']!='excluded':
            digest=sha(content)
            if digest in known:
                target=known[digest];entry['deduplicated']=True
            else:
                (ROOT/target).parent.mkdir(parents=True,exist_ok=True);(ROOT/target).write_bytes(content);known[digest]=target
                artifacts[target]={'path':target,'size_bytes':len(content),'sha256':digest}
            entry['archive_path']=target
        records.append(entry)
    manifest={'schema_version':1,'archive_date':'2026-10-28','scope':'Two supplied Biomni App recordings; static evidence only','source_root_label':'D:/Bioserver/_ui_capture/pages','network_access':False,'capture_scripts_executed':False,'capture_time_policy':'unknown unless independently evidenced; no filesystem mtime substitution','original_count':len(records),'original_bytes':sum(x['source_size_bytes'] for x in records),'artifacts':list(artifacts.values()),'records':records,'limitations':['No commercial backend source recovered.','External App JavaScript/CSS bundles were referenced but not captured or fetched.','Original PNGs excluded; __iframe PNG names do not mean iframe-only pixels.','APP Genetics/Expression DOMs may be identical; scroll/tab differences are not established from filenames.','MJFF target_profile capture may still be 2x2 view; TMEM175 detail must be distinguished.','No scientific score, Expert Rank, weighting algorithm, server API or card-triggered task creation independently executed or validated.']}
    dump(ROOT/'manifest.json',manifest)
    verify(source)

def verify(source=None):
    m=json.loads((ROOT/'manifest.json').read_text(encoding='utf-8'))
    assert len(m['records'])==m['original_count']
    paths=set(); counts=Counter()
    for a in m['artifacts']:
        p=ROOT/a['path'];assert p.resolve().is_relative_to(ROOT.resolve()) and not p.is_symlink()
        raw=p.read_bytes();assert len(raw)==a['size_bytes'] and sha(raw)==a['sha256'];paths.add(a['path'])
        txt=raw.decode('utf-8');assert not SECRET.search(txt) and not EMAIL.search(txt) and not PRIVATE.search(txt), 'Sensitive artifact: '+a['path']
        assert 'airway_metadata.csv' not in txt and 'airway_rawcounts.csv' not in txt
        if p.suffix=='.html':
            assert CSP.replace("'",'&#x27;') in txt
            assert not re.search(r'<(?:script|iframe|object|embed|base|img)\b|\son\w+\s*=',txt,re.I)
            assert not re.search(r'''\bhref\s*=\s*["'](?!#)''',txt,re.I), 'Navigable URL: '+a['path']
        counts[p.suffix]+=1
    for r in m['records']:
        if 'archive_path' in r:assert r['archive_path'] in paths
        if source:
            raw=(source/r['source_relative_path']).read_bytes();assert len(raw)==r['source_size_bytes'] and sha(raw)==r['source_sha256']
    if source:assert {p.name for p in selected(source)}=={x['source_relative_path'] for x in m['records']}
    actual={p.relative_to(ROOT).as_posix() for dirname in ('dom','reports','shell-structure') for p in (ROOT/dirname).rglob('*') if p.is_file()}
    assert actual==paths, 'Unlisted or missing artifact'
    print(json.dumps({'result':'PASS','original_files':m['original_count'],'archived_unique_artifacts':len(paths),'excluded_png':sum(x['status']=='excluded' for x in m['records']),'source_hashes_checked':bool(source),'artifact_bytes':sum(a['size_bytes'] for a in m['artifacts']),'suffix_counts':dict(counts)},ensure_ascii=True))

if __name__=='__main__':
    ap=argparse.ArgumentParser();ap.add_argument('mode',choices=['build','verify']);ap.add_argument('--source-root',type=Path);args=ap.parse_args()
    if args.mode=='build':
        if not args.source_root:ap.error('build requires --source-root')
        build(args.source_root)
    else:verify(args.source_root)
