import re, json, sys, html
PH='\x00'
def lits(src):
    """yield (kind, text_with_placeholders) for every string literal, recursing into ${}"""
    i=0; n=len(src); out=[]
    def read_template(i):
        # src[i]=='`'
        i+=1; buf=[]
        while i<n:
            c=src[i]
            if c=='\\': buf.append(src[i:i+2]); i+=2; continue
            if c=='`': return i+1, ''.join(buf)
            if c=='$' and i+1<n and src[i+1]=='{':
                j=i+2; depth=1; start=j
                while j<n and depth:
                    cj=src[j]
                    if cj in '\'"`':
                        j=skip(j)
                        continue
                    if cj=='{': depth+=1
                    elif cj=='}': depth-=1
                    j+=1
                inner=src[start:j-1]
                out.extend(lits(inner))
                buf.append(PH); i=j; continue
            buf.append(c); i+=1
        return i, ''.join(buf)
    def skip(j):
        q=src[j]
        if q=='`': return read_template(j)[0]
        j+=1
        while j<n and src[j]!=q:
            if src[j]=='\\': j+=1
            if src[j]=='\n': break
            j+=1
        return j+1
    while i<n:
        c=src[i]
        if src.startswith('//',i) and (i==0 or src[i-1]!=':' ):
            k=src.find('\n',i); i=n if k<0 else k; continue
        if src.startswith('/*',i):
            k=src.find('*/',i); i=n if k<0 else k+2; continue
        if c=='`':
            i,t=read_template(i); out.append(t); continue
        if c in '\'"':
            j=i+1; buf=[]
            while j<n and src[j]!=c and src[j]!='\n':
                if src[j]=='\\': buf.append(src[j+1] if src[j+1] not in 'nt' else ' '); j+=2; continue
                buf.append(src[j]); j+=1
            out.append(''.join(buf)); i=j+1; continue
        if c=='/' and re.match(r'[=(,:!&|?;{}\[]\s*$', src[max(0,i-3):i].rstrip()[-1:] or '('):
            # regex literal
            j=i+1
            while j<n and src[j]!='/' and src[j]!='\n':
                if src[j]=='\\': j+=1
                elif src[j]=='[':
                    while j<n and src[j]!=']': j+=1
                j+=1
            i=j+1; continue
        i+=1
    return out
FR=re.compile(r'[A-Za-zÀ-ÿ]')
def visible(seg):
    t=re.sub(r'\s+',' ',seg).strip()
    if not FR.search(t.replace(PH,'')): return None
    letters=re.sub(r'[^A-Za-zÀ-ÿ]','',t.replace(PH,''))
    if len(letters)<2: return None
    if re.search(r'[{};=]|=>|\bfunction\b|\.(js|png|css)\b|https?:|^[a-z][\w-]*$|^[\w-]+(\s[\w-]+)*$' ,t) and not re.search(r'[À-ÿ]|^[A-ZÀ-Ý]',t):
        # code-like or lowercase identifiers without accents
        if not (' ' in t and re.search(r'[À-ÿ]',t)): return None
    if re.fullmatch(r'[\w\-]+(\s+[\w\-]+)*', t) and t==t.lower() and not re.search(r'[À-ÿ]',t) and ' ' not in t: return None
    if re.search(r'^(sc_|data-|aria-|var\(|#|\.)',t): return None
    return t
def segments(text):
    # split on html tags (tags may contain placeholders)
    parts=re.split(r'<[^<>]*>', text)
    res=[]
    for p in parts:
        p=html.unescape(p)
        v=visible(p)
        if v: res.append(v)
    # attribute values (placeholder/aria-label/title/alt)
    for m in re.finditer(r'(?:placeholder|aria-label|title|alt)="([^"]*)"', text):
        v=visible(html.unescape(m.group(1)))
        if v: res.append(v)
    return res
src=open(sys.argv[1],encoding='utf-8').read()
if sys.argv[1].endswith('.html'):
    body=src[src.index('<body>'):src.index('<script>\n/* ============ CONFIG')]
    head_title=re.findall(r'<title>(.*?)</title>',src)
    src=src[src.index('<script>\n/* ============ CONFIG')+8:src.rindex('</script>')]
    extra=head_title
else: extra=[]
found=[]
for l in lits(src)+extra:
    found+=segments(l)
seen=[];S=set()
for f in found:
    if f not in S: S.add(f); seen.append(f)
json.dump(seen, open(sys.argv[2],'w',encoding='utf-8'), ensure_ascii=False, indent=0)
print(len(seen), 'segments,', sum(PH in x for x in seen), 'with variables')
